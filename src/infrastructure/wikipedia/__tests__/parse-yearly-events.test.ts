import { describe, it, expect } from "vitest";
import { parseYearlyEvents } from "../parse-yearly-events";

// From cs.wikipedia.org/wiki/2024, "Události → Česko".
const EXTRACT = `== Události ==
=== Česko ===
07.–8. června – Volby do Evropského parlamentu v Česku.
13. července – Tenistka Barbora Krejčíková se stala čtvrtou českou wimbledonskou vítězkou ve dvouhře.
13. září
Česko zasáhla ničivá povodeň způsobená tlakovou níží Boris.
V Praze došlo kvůli povodním k zastavení provozu lanové dráhy na Petřín.
20.– 21. září – V Česku proběhly krajské a senátní volby.
26. října – České aerolinie přestaly provozovat vlastní lety.
== Narození ==`;

const dated = () =>
  parseYearlyEvents(EXTRACT).map((e) => [e.day, e.month, e.text.slice(0, 20)]);

describe("parseYearlyEvents", () => {
  it("dates the events under a date of September", () => {
    expect(dated()).toContainEqual([13, "září", "Česko zasáhla ničivá"]);
    expect(dated()).toContainEqual([13, "září", "V Praze došlo kvůli "]);
  });

  it("reads a range of days written with a space after the dash", () => {
    expect(dated()).toContainEqual([20, "září", "V Česku proběhly kra"]);
  });

  it("keeps the other dates", () => {
    expect(dated()).toEqual([
      [7, "červen", "Volby do Evropského "],
      [13, "červenec", "Tenistka Barbora Kre"],
      [13, "září", "Česko zasáhla ničivá"],
      [13, "září", "V Praze došlo kvůli "],
      [20, "září", "V Česku proběhly kra"],
      [26, "říjen", "České aerolinie přes"],
    ]);
  });
});
