import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { UIMessage } from "ai";
import { CHAT_TOOL_LABELS } from "@/lib/chronicle-chat";
import { ChatPanel, TURN_POLL_MS } from "../chat-panel";

/**
 * A turn runs on on the server when the page loses its answer (the
 * connection dropped, or the server was still answering): the page waits
 * for it and shows what it stored instead of asking again, which would
 * drop the stored answer and do its work twice.
 */

const API = "/api/chronicle/entries/e1/chat";
const WAITING = "Dalimil ještě dokončuje odpověď…";

const question: UIMessage = {
  id: "u1",
  role: "user",
  parts: [{ type: "text", text: "Přepiš úvod." }],
};
const reply: UIMessage = {
  id: "a1",
  role: "assistant",
  parts: [{ type: "text", text: "Úvod jsem přepsal." }],
};

type Loaded = {
  messages: UIMessage[];
  turnRunning?: boolean;
  movedTo?: { entryId: string; messageId: string } | null;
};
type Reload = () => Promise<Loaded | null>;

const turnRunning = () =>
  Response.json(
    {
      error:
        "Dalimil ještě odpovídá na předchozí zprávu. Počkejte, až ji dopíše.",
      code: "turn-running",
    },
    { status: 409 },
  );

/** Dalimil answers at once. */
function answer(text: string): Response {
  const chunks = [
    { type: "start", messageId: "a2" },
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

/** Dalimil starts answering, then the server fails (an error chunk). */
function brokenAnswer(text: string): Response {
  const chunks = [
    { type: "start", messageId: "a2" },
    { type: "start-step" },
    { type: "text-start", id: "x" },
    { type: "text-delta", id: "x", delta: text },
    { type: "error", errorText: "Omlouvám se, něco se pokazilo." },
  ];
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const c of chunks) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(c)}\n\n`));
        }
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

/** What the chat endpoint answers, one per request. */
let chatAnswers: ((signal?: AbortSignal) => Response | Promise<Response>)[] =
  [];
/** What the stop endpoint says it did. */
let stopOutcome = "turn";

/** The message is on its way: no answer has started until it is aborted. */
const onItsWay = (signal?: AbortSignal) =>
  new Promise<Response>((_, reject) =>
    signal?.addEventListener("abort", () =>
      reject(new DOMException("Aborted", "AbortError")),
    ),
  );

const chatPosts = () =>
  vi.mocked(fetch).mock.calls.filter(([url]) => url === API);
const stopPosts = () =>
  vi.mocked(fetch).mock.calls.filter(([url]) => url === `${API}/stop`);
const postedText = (i: number) =>
  JSON.stringify(JSON.parse(String(chatPosts()[i][1]?.body)).message);

function renderPanel(
  initialMessages: UIMessage[],
  reloadMessages: Reload,
  options: {
    onConversationMoved?: (entryId: string) => void;
    onTurnSettled?: () => void;
    turnRunning?: boolean;
    uploadsEnabled?: boolean;
  } = {},
) {
  return render(
    <ChatPanel
      api={API}
      initialMessages={initialMessages}
      uploadsEnabled={options.uploadsEnabled ?? false}
      toolLabels={CHAT_TOOL_LABELS}
      reloadMessages={reloadMessages}
      onConversationMoved={options.onConversationMoved}
      onTurnSettled={options.onTurnSettled}
      turnRunning={options.turnRunning}
    />,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  sessionStorage.clear();
  chatAnswers = [];
  stopOutcome = "turn";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === API) {
        const next = chatAnswers.shift();
        if (!next) throw new Error("unexpected chat request");
        return next(init?.signal ?? undefined);
      }
      if (url === `${API}/stop`) return Response.json({ stopped: stopOutcome });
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

describe("ChatPanel when the server goes on without the page", () => {
  it("waits for the turn the server is still answering and shows its reply", async () => {
    chatAnswers = [turnRunning];
    const reload = vi
      .fn<Reload>()
      .mockResolvedValueOnce({ messages: [question], turnRunning: true })
      .mockResolvedValue({ messages: [question, reply], turnRunning: false });
    renderPanel([question], reload);

    expect(await screen.findByText(WAITING)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();

    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS * 2));
    expect(screen.getByText("Úvod jsem přepsal.")).toBeTruthy();
    expect(screen.queryByText(WAITING)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(chatPosts()).toHaveLength(1);
  });

  it("waits for the turn when the connection dropped and keeps its stored reply", async () => {
    chatAnswers = [
      () => {
        throw new TypeError("Failed to fetch");
      },
    ];
    const reload = vi
      .fn<Reload>()
      .mockResolvedValue({ messages: [question, reply], turnRunning: false });
    renderPanel([question], reload);

    expect(await screen.findByText(WAITING)).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    expect(screen.getByText("Úvod jsem přepsal.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(chatPosts()).toHaveLength(1);
  });

  it("asks again once the turn has ended without a reply", async () => {
    chatAnswers = [turnRunning, () => answer("Úvod jsem přepsal.")];
    const reload = vi
      .fn<Reload>()
      .mockResolvedValue({ messages: [question], turnRunning: false });
    renderPanel([question], reload);

    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    expect(await screen.findByText("Úvod jsem přepsal.")).toBeTruthy();
    expect(chatPosts()).toHaveLength(2);
  });

  it("sends a message refused while the last turn wound down once it has ended", async () => {
    chatAnswers = [turnRunning, () => answer("Ano, doplním ho.")];
    const reload = vi
      .fn<Reload>()
      .mockResolvedValueOnce({
        messages: [question, reply],
        turnRunning: true,
      })
      .mockResolvedValue({ messages: [question, reply], turnRunning: false });
    renderPanel([question, reply], reload);

    fireEvent.change(screen.getByLabelText("Zpráva pro Dalimila"), {
      target: { value: "Doplň i výročí." },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Odeslat" }));
    });
    expect(await screen.findByText(WAITING)).toBeTruthy();

    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS * 2));
    expect(await screen.findByText("Ano, doplním ho.")).toBeTruthy();
    expect(chatPosts()).toHaveLength(2);
    expect(postedText(1)).toContain("Doplň i výročí.");
    expect(screen.getByText("Úvod jsem přepsal.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("goes where the waited turn moved the conversation", async () => {
    chatAnswers = [turnRunning];
    const moved = vi.fn();
    const reload = vi.fn<Reload>().mockResolvedValue({
      messages: [],
      turnRunning: false,
      movedTo: { entryId: "e9", messageId: "u1" },
    });
    renderPanel([question], reload, { onConversationMoved: moved });

    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    expect(moved).toHaveBeenCalledWith("e9");
    expect(chatPosts()).toHaveLength(1);
  });

  it("tells the page when the turn it waited for has ended", async () => {
    chatAnswers = [turnRunning];
    const settled = vi.fn();
    const reload = vi
      .fn<Reload>()
      .mockResolvedValueOnce({ messages: [question], turnRunning: true })
      .mockResolvedValue({ messages: [question, reply], turnRunning: false });
    renderPanel([question], reload, { onTurnSettled: settled });

    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    expect(settled).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    // What the turn changed (the chronicle text) never reached this page.
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it("does not follow a move by an earlier turn", async () => {
    // The kickoff of a new conversation never reached the server; the last
    // turn there moved the previous conversation into a chronicle.
    const kickoff: UIMessage = {
      id: "k2",
      role: "user",
      parts: [{ type: "data-trigger", data: { kind: "kickoff" } }],
    };
    chatAnswers = [
      () => {
        throw new TypeError("Failed to fetch");
      },
      () => answer("Dobrý den, jsem Dalimil."),
    ];
    const moved = vi.fn();
    const reload = vi.fn<Reload>().mockResolvedValue({
      messages: [],
      turnRunning: false,
      movedTo: { entryId: "e1", messageId: "u0" },
    });
    renderPanel([kickoff], reload, { onConversationMoved: moved });

    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    expect(await screen.findByText("Dobrý den, jsem Dalimil.")).toBeTruthy();
    expect(moved).not.toHaveBeenCalled();
    expect(chatPosts()).toHaveLength(2);
    expect(postedText(1)).toContain('"id":"k2"');
  });

  describe("Zkusit znovu", () => {
    const badGateway = () => new Response("Bad gateway", { status: 502 });

    it("shows a reply stored meanwhile instead of asking again", async () => {
      chatAnswers = [badGateway];
      const reload = vi
        .fn<Reload>()
        .mockResolvedValue({ messages: [question, reply], turnRunning: false });
      renderPanel([question], reload);

      const retry = await screen.findByRole("button", {
        name: "Zkusit znovu",
      });
      await act(async () => retry.click());

      expect(await screen.findByText("Úvod jsem přepsal.")).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(chatPosts()).toHaveLength(1);
    });

    it("waits for a turn still running", async () => {
      chatAnswers = [badGateway];
      const reload = vi
        .fn<Reload>()
        .mockResolvedValueOnce({ messages: [question], turnRunning: true })
        .mockResolvedValue({ messages: [question, reply], turnRunning: false });
      renderPanel([question], reload);

      const retry = await screen.findByRole("button", {
        name: "Zkusit znovu",
      });
      await act(async () => retry.click());
      expect(screen.getByText(WAITING)).toBeTruthy();

      await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
      expect(screen.getByText("Úvod jsem přepsal.")).toBeTruthy();
      expect(chatPosts()).toHaveLength(1);
    });

    it("asks again when nothing was stored", async () => {
      chatAnswers = [badGateway, () => answer("Úvod jsem přepsal.")];
      const reload = vi
        .fn<Reload>()
        .mockResolvedValue({ messages: [question], turnRunning: false });
      renderPanel([question], reload);

      const retry = await screen.findByRole("button", {
        name: "Zkusit znovu",
      });
      await act(async () => retry.click());

      expect(await screen.findByText("Úvod jsem přepsal.")).toBeTruthy();
      expect(chatPosts()).toHaveLength(2);
    });

    it("asks again after a server error when the stored reply got no further", async () => {
      chatAnswers = [
        () => brokenAnswer("Úvod jsem"),
        () => answer("Úvod jsem přepsal."),
      ];
      // The server stored the reply as far as it got.
      const cutOff: UIMessage = {
        id: "a2",
        role: "assistant",
        parts: [{ type: "text", text: "Úvod jsem" }],
      };
      const reload = vi.fn<Reload>().mockResolvedValue({
        messages: [question, cutOff],
        turnRunning: false,
      });
      renderPanel([question], reload);

      const retry = await screen.findByRole("button", {
        name: "Zkusit znovu",
      });
      await act(async () => retry.click());

      expect(await screen.findByText("Úvod jsem přepsal.")).toBeTruthy();
      expect(chatPosts()).toHaveLength(2);
    });
  });
});

describe("ChatPanel's Stop for a turn it only waits for", () => {
  it("stops the turn on the server and does not ask again", async () => {
    const reload = vi
      .fn<Reload>()
      .mockResolvedValueOnce({ messages: [question], turnRunning: true })
      .mockResolvedValue({ messages: [question], turnRunning: false });
    renderPanel([question], reload, { turnRunning: true });

    const stop = screen.getByRole("button", { name: "Zastavit" });
    await act(async () => stop.click());
    expect(stopPosts()).toEqual([[`${API}/stop`, { method: "POST" }]]);
    expect(screen.getByText("Dalimil se zastavuje…")).toBeTruthy();

    // Once the stopped turn has wound down, the page shows what it stored.
    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS * 2));
    expect(screen.queryByText("Dalimil se zastavuje…")).toBeNull();
    expect(screen.getByRole("button", { name: "Odeslat" })).toBeTruthy();
    expect(chatPosts()).toHaveLength(0);
  });

  it("puts a message the server refused back into the box", async () => {
    chatAnswers = [turnRunning];
    const reload = vi
      .fn<Reload>()
      .mockResolvedValueOnce({ messages: [question, reply], turnRunning: true })
      .mockResolvedValue({ messages: [question, reply], turnRunning: false });
    renderPanel([question, reply], reload);

    const box = screen.getByLabelText("Zpráva pro Dalimila");
    fireEvent.change(box, { target: { value: "Doplň i výročí." } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Odeslat" }));
    });
    const stop = await screen.findByRole("button", { name: "Zastavit" });
    await act(async () => stop.click());

    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS * 2));
    expect((box as HTMLTextAreaElement).value).toBe("Doplň i výročí.");
    expect(chatPosts()).toHaveLength(1);
  });

  it("puts the files of a refused message back too", async () => {
    // A file attached earlier and not sent yet.
    sessionStorage.setItem(
      `dalimil:unsent-files:${API}`,
      JSON.stringify([
        {
          localId: "l1",
          fileName: "Zapis-zastupitelstva.pdf",
          mimeType: "application/pdf",
          fileSize: 1000,
          uploadId: "up1",
          state: "uploaded",
          error: null,
        },
      ]),
    );
    chatAnswers = [turnRunning, () => answer("Zápis jsem přečetl.")];
    const reload = vi
      .fn<Reload>()
      .mockResolvedValueOnce({ messages: [question, reply], turnRunning: true })
      .mockResolvedValue({ messages: [question, reply], turnRunning: false });
    renderPanel([question, reply], reload, { uploadsEnabled: true });
    expect(await screen.findByText("Zapis-zastupitelstva.pdf")).toBeTruthy();

    const box = screen.getByLabelText("Zpráva pro Dalimila");
    fireEvent.change(box, { target: { value: "Tady je zápis." } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Odeslat" }));
    });
    const stop = await screen.findByRole("button", { name: "Zastavit" });
    await act(async () => stop.click());
    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS * 2));

    // Text and file are back, ready to be sent again.
    expect((box as HTMLTextAreaElement).value).toBe("Tady je zápis.");
    expect(screen.getByText("Zapis-zastupitelstva.pdf")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Odeslat" }));
    });
    expect(await screen.findByText("Zápis jsem přečetl.")).toBeTruthy();
    expect(postedText(1)).toContain('"uploadId":"up1"');
    expect(postedText(1)).toContain("Tady je zápis.");
  });
});

describe("ChatPanel's Stop, without making the user wait", () => {
  it("shows the stopped turn's end soon after Stop", async () => {
    const reload = vi
      .fn<Reload>()
      .mockResolvedValue({ messages: [question], turnRunning: false });
    renderPanel([question], reload, { turnRunning: true });

    const stop = screen.getByRole("button", { name: "Zastavit" });
    await act(async () => stop.click());
    expect(screen.getByText("Dalimil se zastavuje…")).toBeTruthy();

    // Checked soon, not only after the usual interval.
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(screen.queryByText("Dalimil se zastavuje…")).toBeNull();
    expect(chatPosts()).toHaveLength(0);
  });

  it("puts the message back at once when another message's turn runs", async () => {
    // Another tab's turn runs, so this message's turn has not begun: the
    // Stop is only noted, and the message would be refused.
    stopOutcome = "other-turn";
    chatAnswers = [onItsWay];
    const reload = vi
      .fn<Reload>()
      .mockResolvedValue({ messages: [question, reply], turnRunning: true });
    renderPanel([question, reply], reload);

    const box = screen.getByLabelText("Zpráva pro Dalimila");
    fireEvent.change(box, { target: { value: "Doplň i výročí." } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Odeslat" }));
    });
    const stop = await screen.findByRole("button", { name: "Zastavit" });
    await act(async () => stop.click());
    expect(String(stopPosts()[0][1]?.body)).toContain("messageId");
    await act(() => vi.advanceTimersByTimeAsync(50));

    expect((box as HTMLTextAreaElement).value).toBe("Doplň i výročí.");
    expect(screen.queryByText("Dalimil se zastavuje…")).toBeNull();
    expect(screen.getByRole("button", { name: "Odeslat" })).toBeTruthy();
    // Not shown as sent, and nothing to wait for.
    const sent = screen
      .queryAllByText("Doplň i výročí.")
      .filter((el) => el.tagName !== "TEXTAREA");
    expect(sent).toHaveLength(0);
    expect(reload).not.toHaveBeenCalled();
  });

  it("waits for a message whose turn begins stopped", async () => {
    // Nothing runs yet: the message's turn begins stopped and keeps it.
    stopOutcome = "early";
    chatAnswers = [onItsWay];
    // The server stores the message sent, marked stopped.
    const reload = vi.fn<Reload>().mockImplementation(async () => {
      const body = JSON.parse(String(chatPosts()[0][1]?.body));
      const sent = { ...body.message, metadata: { stopped: true } };
      return { messages: [question, reply, sent], turnRunning: false };
    });
    renderPanel([question, reply], reload);

    const box = screen.getByLabelText("Zpráva pro Dalimila");
    fireEvent.change(box, { target: { value: "Doplň i výročí." } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Odeslat" }));
    });
    const stop = await screen.findByRole("button", { name: "Zastavit" });
    await act(async () => stop.click());
    expect(screen.getByText("Dalimil se zastavuje…")).toBeTruthy();

    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(screen.queryByText("Dalimil se zastavuje…")).toBeNull();
    expect((box as HTMLTextAreaElement).value).toBe("");
    expect(chatPosts()).toHaveLength(1);
  });

  /** Sends "Doplň i výročí." and presses Stop before any answer comes. */
  async function sendAndStopEarly(reload: Reload) {
    stopOutcome = "early";
    chatAnswers = [onItsWay];
    renderPanel([question, reply], reload);
    const box = screen.getByLabelText("Zpráva pro Dalimila");
    fireEvent.change(box, { target: { value: "Doplň i výročí." } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Odeslat" }));
    });
    const stop = await screen.findByRole("button", { name: "Zastavit" });
    await act(async () => stop.click());
    return box as HTMLTextAreaElement;
  }

  it("does not put back a message whose request reaches the server late", async () => {
    // The message's request comes after the first checks; its turn then
    // begins stopped and stores it.
    let arrived = false;
    const reload = vi.fn<Reload>().mockImplementation(async () => {
      if (!arrived) return { messages: [question, reply], turnRunning: false };
      const body = JSON.parse(String(chatPosts()[0][1]?.body));
      const sent = { ...body.message, metadata: { stopped: true } };
      return { messages: [question, reply, sent], turnRunning: false };
    });
    const box = await sendAndStopEarly(reload);

    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(box.value).toBe("");
    expect(screen.getByText("Dalimil se zastavuje…")).toBeTruthy();

    arrived = true;
    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    expect(screen.queryByText("Dalimil se zastavuje…")).toBeNull();
    expect(box.value).toBe("");
    const shown = screen
      .getAllByText("Doplň i výročí.")
      .filter((el) => el.tagName !== "TEXTAREA");
    expect(shown).toHaveLength(1);
    expect(chatPosts()).toHaveLength(1);
  });

  it("puts the message back once its request can no longer come", async () => {
    const reload = vi
      .fn<Reload>()
      .mockResolvedValue({ messages: [question, reply], turnRunning: false });
    const box = await sendAndStopEarly(reload);

    await act(() => vi.advanceTimersByTimeAsync(9_000));
    expect(box.value).toBe("");
    expect(screen.getByText("Dalimil se zastavuje…")).toBeTruthy();

    // Past the server's 10 s for a stop that came first: settled as before.
    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS + 1_000));
    expect(screen.queryByText("Dalimil se zastavuje…")).toBeNull();
    expect(box.value).toBe("Doplň i výročí.");
    expect(chatPosts()).toHaveLength(1);
  });
});

describe("ChatPanel when the conversation cannot be loaded", () => {
  it("gives up waiting after a few failed loads and offers Zkusit znovu", async () => {
    const reload = vi.fn<Reload>().mockResolvedValue(null);
    renderPanel([question], reload, { turnRunning: true });

    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS * 5));
    expect(reload).toHaveBeenCalledTimes(5);
    expect(screen.queryByText(WAITING)).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain(
      "Zkontrolujte připojení",
    );

    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS * 3));
    expect(reload).toHaveBeenCalledTimes(5);

    // Still nothing to load: the error stays, nothing is asked again.
    const retry = screen.getByRole("button", { name: "Zkusit znovu" });
    await act(async () => retry.click());
    expect(screen.getByRole("button", { name: "Zkusit znovu" })).toBeTruthy();
    expect(chatPosts()).toHaveLength(0);

    // Loaded at last: the turn's reply.
    reload.mockResolvedValue({
      messages: [question, reply],
      turnRunning: false,
    });
    await act(async () =>
      screen.getByRole("button", { name: "Zkusit znovu" }).click(),
    );
    expect(screen.getByText("Úvod jsem přepsal.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(chatPosts()).toHaveLength(0);
  });

  it("keeps the user's Stop over a wait it gave up", async () => {
    const reload = vi.fn<Reload>().mockResolvedValue(null);
    renderPanel([question], reload, { turnRunning: true });
    const stop = screen.getByRole("button", { name: "Zastavit" });
    await act(async () => stop.click());
    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS * 5));
    expect(screen.getByRole("button", { name: "Zkusit znovu" })).toBeTruthy();

    // The stopped turn stored no reply: it is not asked again.
    reload.mockResolvedValue({ messages: [question], turnRunning: false });
    await act(async () =>
      screen.getByRole("button", { name: "Zkusit znovu" }).click(),
    );
    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(chatPosts()).toHaveLength(0);
  });

  it("stops checking after a server error when the conversation cannot be loaded", async () => {
    chatAnswers = [() => new Response("Bad gateway", { status: 502 })];
    const reload = vi.fn<Reload>().mockResolvedValue(null);
    renderPanel([question], reload, { onConversationMoved: vi.fn() });
    await screen.findByRole("button", { name: "Zkusit znovu" });

    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS * 8));
    expect(reload).toHaveBeenCalledTimes(5);
  });
});

describe("ChatPanel opened while a turn continues Dalimil's reply", () => {
  it("waits for it although his reply is the last message", async () => {
    // The user clicked a choice; the turn goes on with the same reply.
    const asked: UIMessage = {
      id: "a1",
      role: "assistant",
      parts: [{ type: "text", text: "Kterou variantu chcete?" }],
    };
    const continued: UIMessage = {
      ...asked,
      parts: [...asked.parts, { type: "text", text: "Beru první variantu." }],
    };
    const reload = vi.fn<Reload>().mockResolvedValue({
      messages: [question, continued],
      turnRunning: false,
    });
    renderPanel([question, asked], reload, { turnRunning: true });

    expect(screen.getByText(WAITING)).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));
    expect(screen.getByText("Beru první variantu.")).toBeTruthy();
    expect(chatPosts()).toHaveLength(0);
  });
});

describe("ChatPanel given the stored conversation again", () => {
  it("does not ask again a message it is still getting the answer to", async () => {
    // Dalimil's answer has started and goes on.
    chatAnswers = [
      () => {
        const chunks = [
          { type: "start", messageId: "a2" },
          { type: "start-step" },
          { type: "text-start", id: "x" },
          { type: "text-delta", id: "x", delta: "Hledám výročí." },
        ];
        const encoder = new TextEncoder();
        return new Response(
          new ReadableStream({
            start(controller) {
              for (const c of chunks) {
                controller.enqueue(
                  encoder.encode(`data: ${JSON.stringify(c)}\n\n`),
                );
              }
            },
          }),
          {
            headers: {
              "content-type": "text/event-stream",
              "x-vercel-ai-ui-message-stream": "v1",
            },
          },
        );
      },
    ];
    const reload = vi.fn<Reload>().mockResolvedValue({
      messages: [question, reply],
      turnRunning: false,
    });
    const panel = (initialMessages: UIMessage[]) => (
      <ChatPanel
        api={API}
        initialMessages={initialMessages}
        uploadsEnabled={false}
        toolLabels={CHAT_TOOL_LABELS}
        reloadMessages={reload}
      />
    );
    const { rerender } = render(panel([question, reply]));

    fireEvent.change(screen.getByLabelText("Zpráva pro Dalimila"), {
      target: { value: "Doplň i výročí." },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Odeslat" }));
    });
    expect(await screen.findByText("Hledám výročí.")).toBeTruthy();

    // The page is rendered again from the server meanwhile: the stored
    // conversation ends with the message, its reply not stored yet.
    const sent = JSON.parse(String(chatPosts()[0][1]?.body))
      .message as UIMessage;
    rerender(panel([question, reply, sent]));
    await act(() => vi.advanceTimersByTimeAsync(TURN_POLL_MS));

    expect(chatPosts()).toHaveLength(1);
    expect(screen.getByText("Hledám výročí.")).toBeTruthy();
  });
});
