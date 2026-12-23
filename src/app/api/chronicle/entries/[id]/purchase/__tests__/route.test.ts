import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  purchase,
  purchaseWorld,
  QR_PNG,
} from "@/application/billing/__tests__/fake-billing";
import { CHRONICLE_PRICE_HALER } from "@/lib/pricing";

let world = purchaseWorld();
let signedIn: string | null = "u1";
vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => (signedIn ? { user: { id: signedIn } } : null),
}));
vi.mock("@/container", () => ({ getContainer: () => world }));

const { GET, POST } = await import("../route");
const { POST: CHECK } = await import("../check/route");
const { GET: QR } = await import("../qr/route");

const url = (id: string, path = "purchase") =>
  `https://dalimilai.cz/api/chronicle/entries/${id}/${path}`;
const context = (id: string) => ({ params: Promise.resolve({ id }) });

const routes = {
  "GET purchase": (id: string) => GET(new Request(url(id)), context(id)),
  "POST purchase": (id: string) =>
    POST(new Request(url(id), { method: "POST" }), context(id)),
  "POST purchase/check": (id: string) =>
    CHECK(
      new Request(url(id, "purchase/check"), { method: "POST" }),
      context(id),
    ),
  "GET purchase/qr": (id: string) =>
    QR(new Request(url(id, "purchase/qr")), context(id)),
};

beforeEach(() => {
  world = purchaseWorld();
  signedIn = "u1";
});

describe.each(Object.entries(routes))("%s", (_name, call) => {
  it("answers 401 to a visitor who is not signed in", async () => {
    signedIn = null;
    const res = await call("e1");
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
  });

  it("does not show a chronicle of another municipality", async () => {
    for (const id of ["e2", "missing"]) {
      const res = await call(id);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "Kronika nenalezena" });
    }
    expect(world.paymentGateway.create).not.toHaveBeenCalled();
    expect(world.paymentGateway.check).not.toHaveBeenCalled();
    expect(world.chroniclePurchaseRepository.rows).toHaveLength(0);
  });

  it("is not there while payments are off", async () => {
    world.paymentGateway.enabled = false;
    expect((await call("e1")).status).toBe(404);
    expect(world.paymentGateway.create).not.toHaveBeenCalled();
    expect(
      world.chroniclePurchaseRepository.findPending,
    ).not.toHaveBeenCalled();
  });
});

describe("GET /api/chronicle/entries/[id]/purchase", () => {
  it("says the state of the chronicle and its price", async () => {
    const res = await routes["GET purchase"]("e1");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      access: "free",
      priceHaler: CHRONICLE_PRICE_HALER,
      purchase: null,
    });
  });
});

describe("POST /api/chronicle/entries/[id]/purchase", () => {
  it("creates the payment, coming back to the chronicle's page after a card payment", async () => {
    const res = await routes["POST purchase"]("e1");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: "pending",
      amountHaler: CHRONICLE_PRICE_HALER,
      variableSymbol: "1100000001",
      continue: false,
    });
    expect(world.paymentGateway.create).toHaveBeenCalledWith(
      expect.objectContaining({
        returnUrl: "https://dalimilai.cz/chronicle/e1",
      }),
    );
  });

  it("answers 409 when the chronicle is paid", async () => {
    world = purchaseWorld({ purchases: [purchase()] });
    const res = await routes["POST purchase"]("e1");
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("Kronika je už zaplacená.");
  });

  it("answers 503 when Účtárna does not answer", async () => {
    world.paymentGateway.create.mockRejectedValueOnce(
      new Error("Účtárna answered 502."),
    );
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await routes["POST purchase"]("e1");
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/Zkuste to prosím za chvíli/);
    error.mockRestore();
  });
});

describe("POST /api/chronicle/entries/[id]/purchase/check", () => {
  it("checks the pending payment", async () => {
    await routes["POST purchase"]("e1");
    const res = await routes["POST purchase/check"]("e1");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: "pending",
      retryAfterSeconds: 31,
    });
  });

  it("answers 404 when nothing was bought", async () => {
    const res = await routes["POST purchase/check"]("e1");
    expect(res.status).toBe(404);
    expect(world.paymentGateway.check).not.toHaveBeenCalled();
  });

  it("answers 503 when Účtárna does not answer", async () => {
    await routes["POST purchase"]("e1");
    world.paymentGateway.check.mockRejectedValueOnce(
      new Error("Účtárna answered 502."),
    );
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await routes["POST purchase/check"]("e1")).status).toBe(503);
    error.mockRestore();
  });
});

describe("GET /api/chronicle/entries/[id]/purchase/qr", () => {
  /** The QR address as the page has it: the purchase named by its variable symbol. */
  const qrFor = (id: string, query = "?vs=1100000001") =>
    QR(new Request(`${url(id, "purchase/qr")}${query}`), context(id));

  it("serves the QR of the pending purchase, asked for by its stored request", async () => {
    await routes["POST purchase"]("e1");
    // Whatever else the page asks for, the chronicle's own purchase is served.
    const res = await qrFor("e1", "?vs=1100000001&id=pr9");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=300");
    // The browser takes it as the PNG it says it is, never as anything else.
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(QR_PNG);
    expect(world.paymentGateway.qr).toHaveBeenCalledWith("pr1");
  });

  it("answers 404 for an address of another purchase or of none", async () => {
    await routes["POST purchase"]("e1");
    // An earlier purchase's address (the browser may still have it) or none.
    for (const query of ["?vs=1100000009", ""]) {
      expect((await qrFor("e1", query)).status).toBe(404);
    }
    expect(world.paymentGateway.qr).not.toHaveBeenCalled();
  });

  it("answers 404 when nothing is being paid", async () => {
    expect((await qrFor("e1")).status).toBe(404);
    world = purchaseWorld({ purchases: [purchase()] });
    expect((await qrFor("e1", "?vs=1000001")).status).toBe(404);
    expect(world.paymentGateway.qr).not.toHaveBeenCalled();
  });

  it("answers 404 when Účtárna has no QR for it", async () => {
    await routes["POST purchase"]("e1");
    world.paymentGateway.qr.mockResolvedValueOnce(null);
    expect((await qrFor("e1")).status).toBe(404);
  });

  it("does not ask Účtárna for another municipality's chronicle", async () => {
    world = purchaseWorld({
      purchases: [
        purchase({
          chronicleEntryId: "e2",
          status: "pending",
          paymentRequestId: "pr1",
        }),
      ],
    });
    expect((await qrFor("e2", "?vs=1000001")).status).toBe(404);
    expect(world.paymentGateway.qr).not.toHaveBeenCalled();
  });

  it("answers 503 when Účtárna does not answer", async () => {
    await routes["POST purchase"]("e1");
    world.paymentGateway.qr.mockRejectedValueOnce(
      new Error("Účtárna answered 502."),
    );
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await qrFor("e1")).status).toBe(503);
    error.mockRestore();
  });
});
