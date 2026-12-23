import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { formatKc } from "@/lib/money";
import type { PurchaseView } from "@/application/billing/purchase-chronicle";
import {
  PURCHASE_POLL_MS,
  pastPaymentRequest,
  paymentRequest,
} from "@/hooks/use-chronicle-purchase";
import { PaymentCard } from "../payment-card";

/**
 * The payment card in the chat: what writing costs, how to pay, and – once
 * the money is there – the chat goes on (once) or the card just goes away.
 */

/** As Testing Library reads the page: the price's no-break space is a space. */
const shown = (text: string) => text.replace(/\s+/g, " ");
const UNPAID = shown(
  `Kronika je připravená k napsání. Napsání kroniky stojí ${formatKc(19900)}.`,
);
const EXHAUSTED = shown(
  `Úpravy kroniky vyčerpaly, co zaplacená cena pokrývá. Další úpravy stojí ${formatKc(9900)}.`,
);

const pending: PurchaseView = {
  status: "pending",
  amountHaler: 19900,
  variableSymbol: "2100000007",
  account: "2803462929/2010",
  iban: "CZ6520100000002803462929",
  // The app serves the QR; the browser never talks to the payment service.
  qrUrl: "/api/chronicle/entries/e1/purchase/qr?vs=2100000007",
  cardUrl: null,
  retryAfterSeconds: null,
  access: "free",
  continue: false,
};
const paid = (continues: boolean): PurchaseView => ({
  ...pending,
  status: "paid",
  account: null,
  iban: null,
  qrUrl: null,
  access: "paid",
  continue: continues,
});

type Answer = () => Response | Promise<Response>;
type Status = {
  access: string;
  priceHaler: number | null;
  purchase: PurchaseView | null;
};

const status =
  (s: Status): Answer =>
  () =>
    Response.json(s);
const view =
  (v: PurchaseView): Answer =>
  () =>
    Response.json(v);

/** Answers of the purchase routes, one per request; the last one repeats. */
let gets: Answer[] = [];
let posts: Answer[] = [];
let checks: Answer[] = [];

function next(queue: Answer[]): Response | Promise<Response> {
  const answer = queue.length > 1 ? queue.shift()! : queue[0];
  if (!answer) throw new Error("unexpected request");
  return answer();
}

const requests = (method: string, path: string) =>
  vi
    .mocked(fetch)
    .mock.calls.filter(
      ([url, init]) => url === path && (init?.method ?? "GET") === method,
    );

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  gets = [status({ access: "free", priceHaler: 19900, purchase: null })];
  posts = [view(pending)];
  checks = [view({ ...pending, retryAfterSeconds: 30 })];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (url.endsWith("/purchase/check")) return next(checks);
      if (url.endsWith("/purchase")) {
        return method === "POST" ? next(posts) : next(gets);
      }
      throw new Error(`unexpected request ${url}`);
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  // Back to jsdom's own (visible) tab.
  Reflect.deleteProperty(document, "visibilityState");
});

function renderCard(
  options: {
    id?: string;
    request?: ReturnType<typeof paymentRequest> | null;
    onContinue?: (purchase: PurchaseView) => void;
  } = {},
) {
  const onContinue = options.onContinue ?? vi.fn();
  const props = {
    chronicleId: options.id ?? "e1",
    onContinue,
  };
  const request =
    options.request === undefined
      ? paymentRequest({ reason: "unpaid", priceHaler: 19900 })
      : options.request;
  const result = render(<PaymentCard {...props} request={request} />);
  return { ...result, onContinue, props };
}

async function settle() {
  await act(() => vi.advanceTimersByTimeAsync(0));
}

async function clickPay() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Zaplatit" }));
  });
  await settle();
}

describe("PaymentCard", () => {
  it("says what writing the chronicle costs", async () => {
    renderCard();
    await settle();
    expect(screen.getByText(UNPAID)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Zaplatit" })).toBeTruthy();
  });

  it("comes into sight when it shows and when it shows how to pay", async () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    try {
      renderCard();
      await settle();
      expect(scrolled).toHaveBeenCalledTimes(1);
      await clickPay();
      expect(scrolled).toHaveBeenCalledTimes(2);
    } finally {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    }
  });

  it("says what further changes cost once the paid part is used up", async () => {
    gets = [status({ access: "exhausted", priceHaler: 9900, purchase: null })];
    // Nothing asked in this page: the chronicle's state on load shows it.
    renderCard({ request: null });
    await settle();
    expect(screen.getByText(EXHAUSTED)).toBeTruthy();
  });

  it("shows how to pay after Zaplatit, without a card button when there is no card payment", async () => {
    renderCard();
    await settle();
    await clickPay();

    expect(requests("POST", "/api/chronicle/entries/e1/purchase")).toHaveLength(
      1,
    );
    expect(screen.getByText("2803462929/2010")).toBeTruthy();
    expect(screen.getByText("2100000007")).toBeTruthy();
    expect(screen.getByText(shown(formatKc(19900)))).toBeTruthy();
    expect(screen.getByRole("img", { name: /QR/ }).getAttribute("src")).toBe(
      pending.qrUrl,
    );
    expect(screen.queryByRole("link", { name: "Zaplatit kartou" })).toBeNull();
    expect(screen.getByRole("button", { name: /Ověřit platbu/ })).toBeTruthy();
  });

  it("links to the card payment when there is one", async () => {
    posts = [view({ ...pending, cardUrl: "https://uctarna.test/karta" })];
    renderCard();
    await settle();
    await clickPay();
    expect(
      screen
        .getByRole("link", { name: "Zaplatit kartou" })
        .getAttribute("href"),
    ).toBe("https://uctarna.test/karta");
  });

  it("counts down before the bank may be asked again", async () => {
    renderCard();
    await settle();
    await clickPay();
    gets = [status({ access: "free", priceHaler: 19900, purchase: pending })];
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Ověřit platbu/ }));
    });
    await settle();

    const verify = screen.getByRole("button", { name: /Ověřit platbu/ });
    expect((verify as HTMLButtonElement).disabled).toBe(true);
    expect(verify.textContent).toContain("30 s");
    expect(screen.getByText("Platba zatím nedorazila.")).toBeTruthy();

    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(
      (
        screen.getByRole("button", {
          name: /Ověřit platbu/,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("goes on in the chat exactly once, even when two polls say so", async () => {
    let releaseFirst: (r: Response) => void = () => {};
    const { onContinue } = renderCard();
    await settle();
    await clickPay();
    gets = [
      // The first poll's answer comes late, after the second one.
      () => new Promise<Response>((resolve) => (releaseFirst = resolve)),
      status({ access: "paid", priceHaler: null, purchase: paid(true) }),
    ];

    await act(() => vi.advanceTimersByTimeAsync(PURCHASE_POLL_MS * 2));
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(UNPAID)).toBeNull();

    await act(async () => {
      releaseFirst(
        Response.json({
          access: "paid",
          priceHaler: null,
          purchase: paid(true),
        }),
      );
    });
    await settle();
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(vi.mocked(onContinue).mock.calls[0][0].variableSymbol).toBe(
      "2100000007",
    );
    expect(screen.queryByText(UNPAID)).toBeNull();
  });

  it("just goes away when the chronicle is paid without going on here", async () => {
    const { onContinue } = renderCard();
    await settle();
    await clickPay();
    gets = [
      status({ access: "paid", priceHaler: null, purchase: paid(false) }),
    ];

    await act(() => vi.advanceTimersByTimeAsync(PURCHASE_POLL_MS));
    expect(screen.queryByText(UNPAID)).toBeNull();
    expect(screen.queryByRole("button", { name: /Ověřit platbu/ })).toBeNull();
    expect(onContinue).not.toHaveBeenCalled();

    // Closed: no more asking.
    const asked = requests("GET", "/api/chronicle/entries/e1/purchase").length;
    await act(() => vi.advanceTimersByTimeAsync(PURCHASE_POLL_MS * 3));
    expect(requests("GET", "/api/chronicle/entries/e1/purchase")).toHaveLength(
      asked,
    );
  });

  it("shows a later purchase's own QR, also after an earlier one failed to load", async () => {
    renderCard();
    await settle();
    await clickPay();
    fireEvent.error(screen.getByRole("img", { name: /QR/ }));
    expect(screen.queryByRole("img", { name: /QR/ })).toBeNull();

    const later: PurchaseView = {
      ...pending,
      variableSymbol: "2100000008",
      qrUrl: "/api/chronicle/entries/e1/purchase/qr?vs=2100000008",
    };
    gets = [status({ access: "exhausted", priceHaler: 9900, purchase: later })];
    await act(() => vi.advanceTimersByTimeAsync(PURCHASE_POLL_MS));
    expect(screen.getByRole("img", { name: /QR/ }).getAttribute("src")).toBe(
      later.qrUrl,
    );
  });

  it("keeps the payment data when a poll could not get it", async () => {
    posts = [view({ ...pending, cardUrl: "https://uctarna.test/karta" })];
    renderCard();
    await settle();
    await clickPay();
    // Účtárna did not answer: the stored purchase comes without payment
    // data (the QR stays: the app asks Účtárna for it when it is loaded).
    gets = [
      status({
        access: "free",
        priceHaler: 19900,
        purchase: {
          ...pending,
          account: null,
          iban: null,
          cardUrl: null,
        },
      }),
    ];

    await act(() => vi.advanceTimersByTimeAsync(PURCHASE_POLL_MS));
    expect(requests("GET", "/api/chronicle/entries/e1/purchase").length).toBe(
      2,
    );
    expect(screen.getByText("2803462929/2010")).toBeTruthy();
    expect(screen.getByRole("img", { name: /QR/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Zaplatit kartou" })).toBeTruthy();
  });

  it("follows the chronicle's state when it turns out paid already", async () => {
    posts = [
      () =>
        Response.json({ error: "Kronika je už zaplacená." }, { status: 409 }),
    ];
    const { onContinue } = renderCard();
    await settle();
    gets = [status({ access: "paid", priceHaler: null, purchase: paid(true) })];
    await clickPay();

    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(UNPAID)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows why paying could not be prepared", async () => {
    posts = [
      () =>
        Response.json(
          {
            error:
              "Platbu se teď nepodařilo připravit ani ověřit. Zkuste to prosím za chvíli.",
          },
          { status: 503 },
        ),
    ];
    renderCard();
    await settle();
    await clickPay();
    expect(screen.getByRole("alert").textContent).toContain(
      "Platbu se teď nepodařilo připravit",
    );
    expect(screen.getByRole("button", { name: "Zaplatit" })).toBeTruthy();
  });

  it("goes on with a payment that arrived while the page was closed", async () => {
    // Paid by card: the payment service stored it before the page came back.
    gets = [status({ access: "paid", priceHaler: null, purchase: paid(true) })];
    const { onContinue } = renderCard({
      request: pastPaymentRequest({ reason: "unpaid", priceHaler: 19900 }),
    });
    await settle();
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(UNPAID)).toBeNull();
  });

  it("shows a payment begun earlier with its data and asks about it", async () => {
    gets = [status({ access: "free", priceHaler: 19900, purchase: pending })];
    renderCard({ request: null });
    await settle();
    expect(screen.getByText(UNPAID)).toBeTruthy();
    expect(screen.getByText("2100000007")).toBeTruthy();

    await act(() => vi.advanceTimersByTimeAsync(PURCHASE_POLL_MS));
    expect(requests("GET", "/api/chronicle/entries/e1/purchase")).toHaveLength(
      2,
    );
  });

  it("does not ask while nothing is being paid or the tab is hidden", async () => {
    renderCard();
    await settle();
    // Nothing paid yet: no asking.
    await act(() => vi.advanceTimersByTimeAsync(PURCHASE_POLL_MS * 2));
    expect(requests("GET", "/api/chronicle/entries/e1/purchase")).toHaveLength(
      1,
    );

    await clickPay();
    Object.defineProperty(document, "visibilityState", {
      value: "hidden",
      configurable: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
    await act(() => vi.advanceTimersByTimeAsync(PURCHASE_POLL_MS * 2));
    expect(requests("GET", "/api/chronicle/entries/e1/purchase")).toHaveLength(
      1,
    );

    // Back on the tab: asked at once.
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await settle();
    expect(requests("GET", "/api/chronicle/entries/e1/purchase")).toHaveLength(
      2,
    );
  });

  it("shows nothing and asks nothing more when payments are off", async () => {
    gets = [
      () => Response.json({ error: "Platby nejsou zapnuté" }, { status: 404 }),
    ];
    const { rerender, props } = renderCard({ id: "no-payments" });
    await settle();
    expect(screen.queryByText(UNPAID)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    // Asked again by the chat: no more requests for this chronicle.
    rerender(
      <PaymentCard
        {...props}
        request={paymentRequest({ reason: "unpaid", priceHaler: 19900 })}
      />,
    );
    await act(() => vi.advanceTimersByTimeAsync(PURCHASE_POLL_MS * 2));
    expect(screen.queryByText(UNPAID)).toBeNull();
    expect(vi.mocked(fetch).mock.calls).toHaveLength(1);
  });
});
