import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { UIMessage } from "ai";
import { ChatPanel } from "../chat-panel";

const API = "/api/chronicle/entries/e1/chat";
const KEY = `dalimil:unsent-files:${API}`;

const answered: UIMessage[] = [
  { id: "u1", role: "user", parts: [{ type: "text", text: "Začněte" }] },
  {
    id: "a1",
    role: "assistant",
    parts: [{ type: "text", text: "Máte starší kroniku? Přiložte ji." }],
  },
];

const kept = {
  localId: "l1",
  fileName: "Kronika2024.pdf",
  mimeType: "application/pdf",
  fileSize: 1000,
  uploadId: "up1",
  state: "uploaded",
  error: null,
};

const fetchMock = vi.fn();
const chatBodies = () =>
  fetchMock.mock.calls
    .filter(([url]) => url === API)
    .map(([, init]) => JSON.parse((init as RequestInit).body as string));

beforeEach(() => {
  sessionStorage.clear();
  fetchMock.mockReset();
  fetchMock.mockImplementation((url: string) =>
    url === API
      ? new Promise<Response>(() => {})
      : url === "/api/uploads/up1"
        ? Promise.resolve(
            Response.json({
              upload: { status: "completed", itemsCreated: 117 },
            }),
          )
        : Promise.resolve(Response.json({ uploads: [] })),
  );
  vi.stubGlobal("fetch", fetchMock);
  Element.prototype.scrollTo = () => {};
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderPanel() {
  return render(
    <ChatPanel
      api={API}
      initialMessages={answered}
      uploadsEnabled
      toolLabels={{}}
    />,
  );
}

describe("ChatPanel with a file not sent yet", () => {
  it("keeps the file when the page reloads and says how to send it", async () => {
    sessionStorage.setItem(KEY, JSON.stringify([kept]));
    renderPanel();
    expect(await screen.findByText("Kronika2024.pdf")).toBeTruthy();
    expect(
      screen.getByText(
        "Soubor odešlete šipkou, teprve pak si ho Dalimil přečte.",
      ),
    ).toBeTruthy();
  });

  it("sends the kept file with the next message", async () => {
    sessionStorage.setItem(KEY, JSON.stringify([kept]));
    renderPanel();
    await screen.findByText("Kronika2024.pdf");
    fireEvent.click(screen.getByRole("button", { name: "Odeslat" }));

    await waitFor(() => expect(chatBodies()).toHaveLength(1));
    expect(chatBodies()[0].message.parts).toContainEqual({
      type: "data-attachments",
      data: {
        files: [
          {
            uploadId: "up1",
            fileName: "Kronika2024.pdf",
            mimeType: "application/pdf",
            fileSize: 1000,
          },
        ],
      },
    });
    await waitFor(() => expect(sessionStorage.getItem(KEY)).toBeNull());
  });

  it("sends the chronicle year with an attached file", async () => {
    const { container } = render(
      <ChatPanel
        api={API}
        initialMessages={answered}
        uploadsEnabled
        uploadMunicipalityId="m1"
        uploadYear={2024}
        toolLabels={{}}
      />,
    );
    const input = container.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    fireEvent.change(input, {
      target: {
        files: [new File(["x"], "zapis.pdf", { type: "application/pdf" })],
      },
    });
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => url === "/api/uploads")).toBe(
        true,
      ),
    );
    const [, init] = fetchMock.mock.calls.find(
      ([url]) => url === "/api/uploads",
    )!;
    const body = (init as RequestInit).body as FormData;
    expect(body.get("year")).toBe("2024");
    expect(body.get("municipalityId")).toBe("m1");
  });
});
