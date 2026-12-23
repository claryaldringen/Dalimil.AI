// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PRICES_ARE_PLACEHOLDERS } from "@/lib/pricing";

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  // A fresh module is a fresh process: it has warned about nothing yet.
  vi.resetModules();
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  warn.mockRestore();
});

const load = async () =>
  (await import("../payment-warnings")).warnAboutPaymentSetup;

const NO_SECRET =
  "[payments] UCTARNA_WEBHOOK_SECRET is not set: every Účtárna webhook is refused, and a payment is learnt only when a page asks for it.";
const PLACEHOLDER_PRICES =
  "[payments] the prices in src/lib/pricing.ts are still placeholders (PRICES_ARE_PLACEHOLDERS): set them from yarn usage:report before taking money.";

describe("warnAboutPaymentSetup", () => {
  it("says nothing while payments are off", async () => {
    const warnAbout = await load();
    warnAbout({ enabled: false, webhookConfigured: false }, true);
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns once per process when payments are on without a webhook secret", async () => {
    const warnAbout = await load();
    warnAbout({ enabled: true, webhookConfigured: false }, false);
    warnAbout({ enabled: true, webhookConfigured: false }, false);
    expect(warn.mock.calls).toEqual([[NO_SECRET]]);
  });

  it("warns once per process when payments are on with placeholder prices", async () => {
    const warnAbout = await load();
    warnAbout({ enabled: true, webhookConfigured: true }, true);
    warnAbout({ enabled: true, webhookConfigured: true }, true);
    expect(warn.mock.calls).toEqual([[PLACEHOLDER_PRICES]]);
  });

  it("gives both warnings together, once", async () => {
    const warnAbout = await load();
    warnAbout({ enabled: true, webhookConfigured: false }, true);
    warnAbout({ enabled: true, webhookConfigured: false }, true);
    expect(warn.mock.calls).toEqual([[NO_SECRET], [PLACEHOLDER_PRICES]]);
  });

  it("says nothing when the secret is set and the prices are real", async () => {
    const warnAbout = await load();
    warnAbout({ enabled: true, webhookConfigured: true }, false);
    expect(warn).not.toHaveBeenCalled();
  });

  it("takes the prices' state from pricing.ts", async () => {
    const warnAbout = await load();
    warnAbout({ enabled: true, webhookConfigured: true });
    expect(warn.mock.calls).toEqual(
      PRICES_ARE_PLACEHOLDERS ? [[PLACEHOLDER_PRICES]] : [],
    );
  });
});
