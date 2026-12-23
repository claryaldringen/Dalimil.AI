import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  PAYMENTS_OFF,
  billingIn,
  memoryPurchases,
  purchase,
} from "@/application/billing/__tests__/fake-billing";
import { CHRONICLE_PRICE_HALER, EXTRA_PART_PRICE_HALER } from "@/lib/pricing";
import { formatKc } from "@/lib/money";

const entries: Record<string, { id: string; municipalityId: string }> = {
  e1: { id: "e1", municipalityId: "m1" },
  e2: { id: "e2", municipalityId: "m2" },
};
let memberOf = ["m1"];
let billing: object = PAYMENTS_OFF;
type Entry = (typeof entries)[string];
const storedEntry = async (id: string): Promise<Entry | null> =>
  entries[id] ?? null;
let findEntry = storedEntry;
const turnDone = Promise.resolve();
const runChronicleChat = vi.fn(
  async (_container: unknown, _input: Record<string, unknown>) => ({
    stream: new ReadableStream(),
    done: turnDone,
  }),
);
const after = vi.hoisted(() => vi.fn());
const usageRecorded = vi.hoisted(() => vi.fn(async () => {}));
// What the GET asked, in order.
const asked = vi.hoisted(() => [] as string[]);
vi.mock("next/server", async (original) => ({
  ...(await original<object>()),
  after,
}));
vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => ({ user: { id: "u1" } }),
}));
vi.mock("@/application/use-cases/run-chronicle-chat", async (original) => {
  const real = await original<{
    isChronicleTurnRunning: (id: string) => boolean;
  }>();
  return {
    ...real,
    runChronicleChat,
    isChronicleTurnRunning: (id: string) => {
      asked.push("running");
      return real.isChronicleTurnRunning(id);
    },
  };
});
vi.mock("@/container", () => ({
  getContainer: () => ({
    ...billing,
    usageRecorded,
    chronicleEntryRepository: {
      findById: (id: string) => findEntry(id),
    },
    municipalityMemberRepository: {
      isMember: async (_u: string, m: string) => memberOf.includes(m),
    },
    chronicleMessageRepository: {
      findByEntry: async () => (
        asked.push("messages"),
        [
          {
            id: "m1",
            message: {
              id: "m1",
              role: "user",
              parts: [{ type: "text", text: "Ahoj" }],
            },
          },
        ]
      ),
    },
  }),
}));

const { GET, POST } = await import("../route");

const get = (id: string) =>
  GET(new Request(`http://localhost/api/chronicle/entries/${id}/chat`), {
    params: Promise.resolve({ id }),
  });

describe("GET /api/chronicle/entries/[id]/chat", () => {
  beforeEach(() => {
    memberOf = ["m1"];
  });

  it("returns the stored conversation", async () => {
    const res = await get("e1");
    expect(res.status).toBe(200);
    expect((await res.json()).messages).toEqual([
      { id: "m1", role: "user", parts: [{ type: "text", text: "Ahoj" }] },
    ]);
  });

  it("says whether Dalimil is still answering", async () => {
    asked.length = 0;
    expect((await (await get("e1")).json()).turnRunning).toBe(false);
    // Asked first: a turn ending meanwhile then shows in the messages, so
    // its stored reply never looks broken off.
    expect(asked).toEqual(["running", "messages"]);
  });

  it("does not show a chronicle of another municipality", async () => {
    expect((await get("e2")).status).toBe(404);
    expect((await get("missing")).status).toBe(404);
  });
});

describe("POST /api/chronicle/entries/[id]/chat", () => {
  const hello = {
    id: "x",
    role: "user",
    parts: [{ type: "text", text: "Ahoj" }],
  };
  const paymentReceived = {
    id: "p",
    role: "user",
    parts: [{ type: "data-trigger", data: { kind: "payment-received" } }],
  };
  const post = (id: string, message: object = hello) =>
    POST(
      new Request(`http://localhost/api/chronicle/entries/${id}/chat`, {
        method: "POST",
        body: JSON.stringify({ message }),
      }),
      { params: Promise.resolve({ id }) },
    );
  /** What the chat does once the turn has taken its message. */
  const accepted = (message: object) =>
    (
      runChronicleChat.mock.calls[0][1] as {
        onAccepted: (message: object) => Promise<void>;
      }
    ).onAccepted(message);

  beforeEach(() => {
    memberOf = ["m1"];
    billing = PAYMENTS_OFF;
    findEntry = storedEntry;
    runChronicleChat.mockClear();
    after.mockClear();
    usageRecorded.mockClear();
  });

  it("does not let a closed page end the turn, and keeps the server on until it ends", async () => {
    expect((await post("e1")).status).toBe(200);
    // Only the user's Stop ends a turn, not the request going away.
    expect(runChronicleChat.mock.calls[0][1]).not.toHaveProperty("abortSignal");
    // Until the turn has ended and the usage of its model calls is written.
    expect(after).toHaveBeenCalledTimes(1);
    await after.mock.calls[0][0];
    expect(usageRecorded).toHaveBeenCalled();
  });

  it("answers 409 while Dalimil is still answering the previous message", async () => {
    const { TurnInProgressError } =
      await import("@/application/chat/running-turns");
    runChronicleChat.mockRejectedValueOnce(new TurnInProgressError());
    const res = await post("e1");
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toMatch(/ještě odpovídá/);
    // The page tells it from other errors and waits for the turn.
    expect(body.code).toBe("turn-running");
  });

  it("answers 404 when the user is no longer a member", async () => {
    memberOf = [];
    expect((await post("e1")).status).toBe(404);
    expect(runChronicleChat).not.toHaveBeenCalled();
  });

  it("runs the chat for a member without a municipality from the session", async () => {
    expect((await post("e1")).status).toBe(200);
    expect(runChronicleChat).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ entryId: "e1", userId: "u1" }),
    );
    expect(runChronicleChat.mock.calls[0][1]).not.toHaveProperty(
      "municipalityId",
    );
  });

  it.each([
    [
      "needs-payment",
      "unpaid",
      CHRONICLE_PRICE_HALER,
      `Kronika je připravená k napsání. Napsání kroniky stojí ${formatKc(CHRONICLE_PRICE_HALER)}.`,
    ],
    [
      "exhausted",
      "exhausted",
      EXTRA_PART_PRICE_HALER,
      `Úpravy kroniky vyčerpaly, co zaplacená cena pokrývá. Další úpravy stojí ${formatKc(EXTRA_PART_PRICE_HALER)}.`,
    ],
  ] as const)(
    "answers 402 when the chronicle is %s, and starts no turn",
    async (state, reason, priceHaler, error) => {
      billing = billingIn(state);
      const res = await post("e1");
      expect(res.status).toBe(402);
      const body = await res.json();
      // The page shows the payment from it without asking again.
      expect(body).toMatchObject({
        code: "payment-required",
        reason,
        priceHaler,
      });
      // Shown as it is until the page knows the code.
      expect(body.error).toBe(error);
      // Nothing is saved, no turn begins, nothing is kept alive.
      expect(runChronicleChat).not.toHaveBeenCalled();
      expect(after).not.toHaveBeenCalled();
      const { isChronicleTurnRunning } =
        await import("@/application/use-cases/run-chronicle-chat");
      expect(isChronicleTurnRunning("e1")).toBe(false);
    },
  );

  it.each(["free", "paid"] as const)(
    "runs the chat when the chronicle is %s",
    async (state) => {
      billing = billingIn(state);
      expect((await post("e1")).status).toBe(200);
      expect(runChronicleChat).toHaveBeenCalledTimes(1);
    },
  );

  it("answers 404 when the chronicle is deleted before its payment is checked", async () => {
    billing = billingIn("paid");
    // The session still found it; when the gate looks, it is gone.
    let lookups = 0;
    findEntry = async (id) => (lookups++ === 0 ? storedEntry(id) : null);
    const res = await post("e1");
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("Kronika nenalezena");
    expect(lookups).toBe(2);
    expect(runChronicleChat).not.toHaveBeenCalled();
  });

  it("does not tell a non-member whether the chronicle is paid", async () => {
    memberOf = [];
    billing = billingIn("needs-payment");
    expect((await post("e1")).status).toBe(404);
  });

  describe("going on after a payment", () => {
    const paidWorld = (continuedAt: Date | null = null) => {
      const purchases = memoryPurchases([purchase({ continuedAt })]);
      billing = {
        ...billingIn("paid"),
        chroniclePurchaseRepository: purchases,
      };
      return purchases;
    };

    it("marks the payment once the chat takes the payment-received trigger", async () => {
      const purchases = paidWorld();
      expect((await post("e1", paymentReceived)).status).toBe(200);
      // Not before the turn has taken the message (a 409 takes nothing).
      expect(purchases.rows[0].continuedAt).toBeNull();

      await accepted(paymentReceived);
      expect(purchases.rows[0].continuedAt).not.toBeNull();
    });

    it("marks nothing for another message", async () => {
      const purchases = paidWorld();
      expect((await post("e1")).status).toBe(200);
      await accepted(hello);
      expect(purchases.rows[0].continuedAt).toBeNull();
      expect(purchases.markContinued).not.toHaveBeenCalled();
    });

    it("lets the turn run when nothing is left to mark or marking fails", async () => {
      const purchases = paidWorld(new Date());
      expect((await post("e1", paymentReceived)).status).toBe(200);
      await expect(accepted(paymentReceived)).resolves.toBeUndefined();

      purchases.listByChronicle.mockRejectedValueOnce(new Error("db down"));
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      await expect(accepted(paymentReceived)).resolves.toBeUndefined();
      expect(error).toHaveBeenCalled();
      error.mockRestore();
    });
  });
});
