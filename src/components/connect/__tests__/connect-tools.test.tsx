import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { ConnectTools } from "../connect-tools";

const APP_URL = "http://localhost:3007";
type Row = {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
};
let rows: Row[];
let calls: { method: string; url: string }[];

beforeEach(() => {
  rows = [
    {
      id: "t1",
      name: "Starý notebook",
      prefix: "dlm_AbCdEfGh",
      createdAt: "2026-12-01T10:00:00.000Z",
      lastUsedAt: null,
    },
  ];
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ method, url });
      if (method === "POST") {
        const { name } = JSON.parse(String(init!.body));
        rows.unshift({
          id: "t2",
          name,
          prefix: "dlm_NewToken1",
          createdAt: "2026-12-08T10:00:00.000Z",
          lastUsedAt: null,
        });
        return Response.json(
          { token: "dlm_NewToken1secret", id: "t2" },
          { status: 201 },
        );
      }
      if (method === "DELETE") {
        rows = rows.filter((r) => !url.endsWith(`/${r.id}`));
        return new Response(null, { status: 204 });
      }
      return Response.json({ tokens: rows });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ConnectTools", () => {
  it("shows the install commands and the app address", async () => {
    render(<ConnectTools appUrl={APP_URL} />);
    expect(
      screen.getByText(
        "claude plugin marketplace add claryaldringen/Dalimil.AI",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("claude plugin install dalimil@dalimil"),
    ).toBeTruthy();
    expect(screen.getAllByText(new RegExp(`${APP_URL}/api/mcp`)).length).toBe(
      2,
    );
    expect(await screen.findByText("Starý notebook")).toBeTruthy();
    expect(screen.getByText(/ještě nepoužit/)).toBeTruthy();
  });

  it("creates a token, shows it once and puts it into the command", async () => {
    render(<ConnectTools appUrl={APP_URL} />);
    fireEvent.change(screen.getByLabelText("Název tokenu"), {
      target: { value: "Pracovní Mac" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Vytvořit token" }));

    expect(
      await screen.findByText("Token se zobrazí jen teď. Uložte si ho."),
    ).toBeTruthy();
    expect(screen.getAllByText(/dlm_NewToken1secret/).length).toBeGreaterThan(
      0,
    );
    expect(
      screen.getByText(
        `claude mcp add --transport http dalimil ${APP_URL}/api/mcp --header "Authorization: Bearer dlm_NewToken1secret"`,
      ),
    ).toBeTruthy();
    expect(await screen.findByText("Pracovní Mac")).toBeTruthy();
  });

  it("gives the plugin the new token and the app address", async () => {
    render(<ConnectTools appUrl={APP_URL} />);
    expect(
      screen.getByText(
        `echo '{"token":"<token>","url":"${APP_URL}"}' | claude plugin configure dalimil@dalimil --values-stdin`,
      ),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Název tokenu"), {
      target: { value: "Pracovní Mac" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Vytvořit token" }));
    expect(
      await screen.findByText(
        `echo '{"token":"dlm_NewToken1secret","url":"${APP_URL}"}' | claude plugin configure dalimil@dalimil --values-stdin`,
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/Plugin se zeptá/)).toBeNull();
  });

  it("does not show a token after reloading the list", async () => {
    render(<ConnectTools appUrl={APP_URL} />);
    await screen.findByText("Starý notebook");
    expect(screen.queryByText(/secret/)).toBeNull();
    expect(screen.getAllByText(/<token>/).length).toBeGreaterThan(0);
  });

  it("revokes a token", async () => {
    render(<ConnectTools appUrl={APP_URL} />);
    const row = (await screen.findByText("Starý notebook")).closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: "Zrušit" }));
    await waitFor(() =>
      expect(screen.queryByText("Starý notebook")).toBeNull(),
    );
    expect(calls).toContainEqual({ method: "DELETE", url: "/api/tokens/t1" });
  });
});
