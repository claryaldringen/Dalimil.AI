import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { ChronicleUIMessage } from "@/lib/chronicle-chat";
import { formatKc } from "@/lib/money";
import type { PurchaseView } from "@/application/billing/purchase-chronicle";
import {
  InvalidChatMessageError,
  mergeIncomingMessage,
} from "@/application/chat/merge-incoming-message";
import { TURN_POLL_MS } from "../chat-panel";

/**
 * The chronicle chat with payments on: a refused message brings up the
 * payment card (never an error), and once the money is there Dalimil goes
 * on – exactly once, and never over a question waiting for an answer.
 */

vi.mock("../chronicle-list-context", () => ({
  useChronicleList: () => ({ refresh: async () => {} }),
}));
vi.mock("../chronicle-document", () => ({ ChronicleDocument: () => null }));
vi.mock("../app-sidebar", () => ({ SidebarToggle: () => null }));

const { ChronicleWorkspace } = await import("../chronicle-workspace");

const CHAT = "/api/chronicle/entries/e1/chat";
const PURCHASE = "/api/chronicle/entries/e1/purchase";
/** The card's sentence; the 402 carries the same one. */
const UNPAID_SENTENCE = `Kronika je připravená k napsání. Napsání kroniky stojí ${formatKc(19900)}.`;
/** As Testing Library reads the page: the price's no-break space is a space. */
const UNPAID = UNPAID_SENTENCE.replace(/\s+/g, " ");
const WAITING = "Dalimil ještě dokončuje odpověď…";

const entry = {
  id: "e1",
  year: 2025,
  period: null,
  status: "draft",
  content: "",
  municipalityId: "m1",
} as unknown as Parameters<typeof ChronicleWorkspace>[0]["initialEntry"];

const question: ChronicleUIMessage = {
  id: "u1",
  role: "user",
  parts: [{ type: "text", text: "Co už o roce víme?" }],
};
const reply: ChronicleUIMessage = {
  id: "a1",
  role: "assistant",
  parts: [{ type: "text", text: "Víme o třech akcích." }],
};
const refusedWriting: ChronicleUIMessage = {
  id: "a2",
  role: "assistant",
  parts: [
    {
      type: "tool-writeChronicle",
      toolCallId: "w1",
      state: "output-available",
      input: {},
      output: { paymentRequired: true, reason: "unpaid", priceHaler: 19900 },
    } as unknown as ChronicleUIMessage["parts"][number],
    { type: "text", text: "Kronika je připravená, psaní je placené." },
  ],
};

const paidView: PurchaseView = {
  status: "paid",
  amountHaler: 19900,
  variableSymbol: "2100000007",
  account: null,
  iban: null,
  qrUrl: null,
  cardUrl: null,
  retryAfterSeconds: null,
  access: "paid",
  continue: true,
};

const refused = () =>
  Response.json(
    {
      error: UNPAID_SENTENCE,
      code: "payment-required",
      reason: "unpaid",
      priceHaler: 19900,
    },
    { status: 402 },
  );

/** Dalimil answers at once. */
function answer(text: string, messageId = "a9"): Response {
  const chunks = [
    { type: "start", messageId },
    { type: "start-step" },
    { type: "text-start", id: "x" },
    { type: "text-delta", id: "x", delta: text },
    { type: "text-end", id: "x" },
    { type: "finish-step" },
    { type: "finish" },
  ];
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const c of chunks) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(c)}\n\n`));
        }
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      },
    }),
    {
      headers: {
        "content-type": "text/event-stream",
        "x-vercel-ai-ui-message-stream": "v1",
      },
    },
  );
}

type Answer = () => Response | Promise<Response>;
/** One answer per request; the last one repeats. */
let chatPostAnswers: Answer[] = [];
let chatGetAnswers: Answer[] = [];
let purchaseAnswers: Answer[] = [];
let checkAnswers: Answer[] = [];

function next(queue: Answer[]): Response | Promise<Response> {
  const answer = queue.length > 1 ? queue.shift()! : queue[0];
  if (!answer) throw new Error("unexpected request");
  return answer();
}

const calls = (url: string, method: string) =>
  vi
    .mocked(fetch)
    .mock.calls.filter(
      ([u, init]) => u === url && (init?.method ?? "GET") === method,
    );
const chatPosts = () =>
  calls(CHAT, "POST").map(([, init]) => JSON.parse(String(init?.body)).message);
const triggerPosts = (kind: string) =>
  chatPosts().filter((m) =>
    m.parts.some(
      (p: { type: string; data?: { kind?: string } }) =>
        p.type === "data-trigger" && p.data?.kind === kind,
    ),
  );

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  sessionStorage.clear();
  chatPostAnswers = [];
  chatGetAnswers = [
    () => Response.json({ messages: [question, reply], turnRunning: false }),
  ];
  purchaseAnswers = [
    () => Response.json({ access: "free", priceHaler: 19900, purchase: null }),
  ];
  checkAnswers = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (url === CHAT) {
        return method === "POST" ? next(chatPostAnswers) : next(chatGetAnswers);
      }
      if (url === PURCHASE && method === "GET") return next(purchaseAnswers);
      if (url === `${PURCHASE}/check`) return next(checkAnswers);
      if (url === "/api/chronicle/entries/e1/website") {
        return Response.json({ status: "completed", pages: 40 });
      }
      return Response.json({ uploads: [] });
    }),
  );
  Element.prototype.scrollTo = () => {};
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function renderWorkspace(
  initialMessages: ChronicleUIMessage[],
  turnRunning = false,
) {
  return render(
    <ChronicleWorkspace
      initialEntry={entry}
      initialMessages={initialMessages}
      turnRunning={turnRunning}
    />,
  );
}

async function sendText(text: string) {
  fireEvent.change(screen.getByLabelText("Zpráva pro Dalimila"), {
    target: { value: text },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Odeslat" }));
  });
}

describe("ChronicleWorkspace with payments", () => {
  it("does not show refused writing as written, and offers the payment", async () => {
    renderWorkspace([question, refusedWriting]);
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(screen.queryByText("Kronika napsána")).toBeNull();
    expect(screen.getByText("Psaní kroniky čeká na zaplacení")).toBeTruthy();
    expect(screen.getByText(UNPAID)).toBeTruthy();
  });

  it("shows the card, not an error, when a message is refused for a payment", async () => {
    chatPostAnswers = [refused];
    renderWorkspace([question, reply]);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.queryByText(UNPAID)).toBeNull();

    await sendText("Napiš kroniku.");
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(screen.getAllByText(UNPAID)).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
    // The message goes back into the box, as one the server did not take.
    expect(
      (screen.getByLabelText("Zpráva pro Dalimila") as HTMLTextAreaElement)
        .value,
    ).toBe("Napiš kroniku.");
    expect(
      screen.queryByText("Napiš kroniku.", { selector: "div" }),
    ).toBeNull();
    expect(chatPosts()).toHaveLength(1);
  });

  it("waits for a turn still running when the refusal came first", async () => {
    chatPostAnswers = [refused];
    const later: ChronicleUIMessage = {
      id: "a3",
      role: "assistant",
      parts: [{ type: "text", text: "Doplnil jsem počasí." }],
    };
    chatGetAnswers = [
      () => Response.json({ messages: [question, reply], turnRunning: true }),
      () =>
        Response.json({
          messages: [question, reply, later],
          turnRunning: false,
        }),
    ];
    renderWorkspace([question, reply]);
    await act(() => vi.advanceTimersByTimeAsync(0));

    await sendText("Napiš kroniku.");
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText(WAITING)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();

    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    expect(screen.queryByText(WAITING)).toBeNull();
    expect(screen.getByText("Doplnil jsem počasí.")).toBeTruthy();
    expect(
      (screen.getByLabelText("Zpráva pro Dalimila") as HTMLTextAreaElement)
        .value,
    ).toBe("Napiš kroniku.");
    expect(screen.getAllByText(UNPAID)).toHaveLength(1);
    // Refused, so not sent again after the turn.
    expect(chatPosts()).toHaveLength(1);
  });

  it("goes on once after a payment that arrived while the page was away", async () => {
    // The server says so until it takes the payment-received trigger.
    purchaseAnswers = [
      () =>
        Response.json({ access: "paid", priceHaler: null, purchase: paidView }),
    ];
    chatPostAnswers = [() => answer("Děkuji. Píšu kroniku.")];
    renderWorkspace([question, refusedWriting]);
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(await screen.findByText("Děkuji. Píšu kroniku.")).toBeTruthy();
    expect(triggerPosts("payment-received")).toHaveLength(1);
    expect(screen.queryByText(UNPAID)).toBeNull();

    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS * 5));
    expect(triggerPosts("payment-received")).toHaveLength(1);
  });

  it("goes on after a reload when the chat had not gone on yet", async () => {
    const openChoice: ChronicleUIMessage = {
      id: "a2",
      role: "assistant",
      parts: [
        {
          type: "tool-offerChoices",
          toolCallId: "c1",
          state: "input-available",
          input: {
            question: "Kterou kapitolu?",
            options: [{ id: "uvod", label: "Úvod" }],
          },
        } as unknown as ChronicleUIMessage["parts"][number],
      ],
    };
    purchaseAnswers = [
      () =>
        Response.json({ access: "paid", priceHaler: null, purchase: paidView }),
    ];
    // The page learns of the payment while a question waits, and is reloaded.
    const first = renderWorkspace([question, openChoice]);
    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    expect(triggerPosts("payment-received")).toHaveLength(0);
    first.unmount();

    // The server still says to go on: the reloaded page does.
    chatPostAnswers = [() => answer("Děkuji. Píšu kroniku.")];
    renderWorkspace([question, refusedWriting]);
    expect(await screen.findByText("Děkuji. Píšu kroniku.")).toBeTruthy();
    expect(triggerPosts("payment-received")).toHaveLength(1);
  });

  it("goes on only after the question waiting for an answer is answered", async () => {
    const choice: ChronicleUIMessage = {
      id: "a2",
      role: "assistant",
      parts: [
        {
          type: "tool-offerChoices",
          toolCallId: "c1",
          state: "input-available",
          input: {
            question: "Kterou kapitolu?",
            options: [{ id: "uvod", label: "Úvod" }],
          },
        } as unknown as ChronicleUIMessage["parts"][number],
      ],
    };
    purchaseAnswers = [
      () =>
        Response.json({ access: "paid", priceHaler: null, purchase: paidView }),
    ];
    chatPostAnswers = [
      () => answer("Dobře, úvod.", "a8"),
      () => answer("Děkuji. Píšu kroniku."),
    ];
    renderWorkspace([question, choice]);
    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    expect(chatPosts()).toHaveLength(0);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Úvod" }));
    });
    expect(await screen.findByText("Děkuji. Píšu kroniku.")).toBeTruthy();
    expect(chatPosts()).toHaveLength(2);
    expect(triggerPosts("payment-received")).toHaveLength(1);
    expect(chatPosts()[1].parts[0].data.kind).toBe("payment-received");
  });

  it("does not send a refused trigger again and again", async () => {
    const readingOn: ChronicleUIMessage = {
      id: "a2",
      role: "assistant",
      parts: [
        {
          type: "tool-readWebsite",
          toolCallId: "r1",
          state: "output-available",
          input: {},
          output: { ok: true, finished: false, pages: 3 },
        } as unknown as ChronicleUIMessage["parts"][number],
        { type: "text", text: "Web se ještě čte." },
      ],
    };
    purchaseAnswers = [
      () =>
        Response.json({
          access: "needs-payment",
          priceHaler: 19900,
          purchase: null,
        }),
    ];
    chatPostAnswers = [refused];
    chatGetAnswers = [
      () =>
        Response.json({ messages: [question, readingOn], turnRunning: false }),
    ];
    renderWorkspace([question, readingOn]);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(triggerPosts("website-read")).toHaveLength(1);

    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(triggerPosts("website-read")).toHaveLength(1);
    expect(screen.getAllByText(UNPAID)).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("goes on after a payment in a chronicle without a conversation", async () => {
    // Written only over MCP or by the eval script: nothing stored to chat
    // about, the chronicle needs paying, and paying has begun.
    const waiting: PurchaseView = {
      ...paidView,
      status: "pending",
      account: "2803462929/2010",
      qrUrl: "/api/chronicle/entries/e1/purchase/qr?vs=2100000007",
      access: "needs-payment",
      continue: false,
    };
    purchaseAnswers = [
      () =>
        Response.json({
          access: "needs-payment",
          priceHaler: 19900,
          purchase: waiting,
        }),
    ];
    checkAnswers = [() => Response.json(paidView)];
    // The chat route takes the message as the server merges it into the
    // stored conversation – here none.
    const routeOthers = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (input !== CHAT || init?.method !== "POST") {
        return routeOthers(input, init);
      }
      try {
        mergeIncomingMessage([], JSON.parse(String(init.body)).message, {
          clientTools: ["offerChoices"],
        });
      } catch (error) {
        if (!(error instanceof InvalidChatMessageError)) throw error;
        return Response.json({ error: "Neplatná zpráva" }, { status: 400 });
      }
      return answer("Děkuji. Co chcete s kronikou dělat dál?");
    });

    renderWorkspace([]);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText(UNPAID)).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Ověřit platbu/ }));
    });
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(triggerPosts("payment-received")).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      await screen.findByText("Děkuji. Co chcete s kronikou dělat dál?"),
    ).toBeTruthy();
    expect(screen.queryByText(UNPAID)).toBeNull();
  });
});
