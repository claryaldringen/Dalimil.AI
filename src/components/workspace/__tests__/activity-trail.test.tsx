import { describe, it, expect, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ActivityTrail } from "../activity-trail";
import type { ActivityItem } from "@/lib/activity";

afterEach(cleanup);

const items: ActivityItem[] = [
  {
    label: "Výsledky voleb (ČSÚ)",
    href: "https://www.volby.cz/",
    state: "done",
    note: "12 položek",
  },
  { label: "Počasí (ČHMÚ)", href: "https://www.chmi.cz/", state: "running" },
  {
    label: "Hlášení obce (Munipolis)",
    state: "failed",
    note: "Služba neodpovídá.",
  },
];

describe("ActivityTrail", () => {
  it("lists items live with their state and links", () => {
    render(<ActivityTrail items={items} live summary="Stahuji veřejná data" />);
    const link = screen.getByRole("link", { name: "Výsledky voleb (ČSÚ)" });
    expect(link).toHaveAttribute("href", "https://www.volby.cz/");
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.getByText("12 položek")).toBeInTheDocument();
    expect(screen.getByText("Služba neodpovídá.")).toBeInTheDocument();
    expect(screen.getByLabelText("probíhá")).toBeInTheDocument();
    expect(screen.getByLabelText("nepovedlo se")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("collapses a finished trail into one line that expands", () => {
    render(
      <ActivityTrail
        items={items.map((i) => ({ ...i, state: "done" as const }))}
        summary="Veřejná data stažena"
      />,
    );
    const toggle = screen.getByRole("button", {
      name: /Veřejná data stažena – 3 zdroje/,
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Počasí (ČHMÚ)")).not.toBeInTheDocument();

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const link = screen.getByRole("link", { name: "Počasí (ČHMÚ)" });
    expect(link).toHaveAttribute("href", "https://www.chmi.cz/");
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.getByText("Hlášení obce (Munipolis)")).toBeInTheDocument();
  });

  it("uses the Czech plural for the count", () => {
    const one = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        label: `Zdroj ${i}`,
        state: "done" as const,
      }));
    const { rerender } = render(
      <ActivityTrail items={one(1)} summary="Hotovo" />,
    );
    expect(screen.getByRole("button")).toHaveTextContent("Hotovo – 1 zdroj");
    rerender(<ActivityTrail items={one(3)} summary="Hotovo" />);
    expect(screen.getByRole("button")).toHaveTextContent("Hotovo – 3 zdroje");
    rerender(<ActivityTrail items={one(5)} summary="Hotovo" />);
    expect(screen.getByRole("button")).toHaveTextContent("Hotovo – 5 zdrojů");
  });
});
