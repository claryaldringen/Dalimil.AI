// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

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

describe("warnAboutPaymentSetup", () => {
  it("says nothing while payments are off", async () => {
    const warnAbout = await load();
    warnAbout({ enabled: false, webhookConfigured: false });
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns once per process when payments are on without a webhook secret", async () => {
    const warnAbout = await load();
    warnAbout({ enabled: true, webhookConfigured: false });
    warnAbout({ enabled: true, webhookConfigured: false });
    expect(warn.mock.calls).toEqual([
      [
        "[payments] UCTARNA_WEBHOOK_SECRET is not set: every Účtárna webhook is refused, and a payment is learnt only when a page asks for it.",
      ],
    ]);
  });

  it("says nothing of the webhook when its secret is set", async () => {
    const warnAbout = await load();
    warnAbout({ enabled: true, webhookConfigured: true });
    expect(warn).not.toHaveBeenCalledWith(
      expect.stringContaining("UCTARNA_WEBHOOK_SECRET"),
    );
  });
});
