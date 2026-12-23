// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const after = vi.hoisted(() => vi.fn());
vi.mock("next/server", () => ({ after }));

/** Usage rows still being written until `written()`. */
let written = () => {};
const usageRecorded = vi.fn(
  () => new Promise<void>((resolve) => (written = resolve)),
);
vi.mock("@/container", () => ({ getContainer: () => ({ usageRecorded }) }));

const { keepAlive, afterResponse } = await import("../keep-alive");

/** Whether `promise` has settled by now. */
async function settled(promise: Promise<unknown>): Promise<boolean> {
  let done = false;
  promise.then(
    () => (done = true),
    () => (done = true),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  return done;
}

beforeEach(() => {
  after.mockReset();
  usageRecorded.mockClear();
});

describe("keepAlive", () => {
  it("keeps the function alive until the work is done and its usage is written", async () => {
    let finish = () => {};
    const work = new Promise<void>((resolve) => (finish = resolve));
    keepAlive(work);
    const kept = after.mock.calls[0][0] as Promise<unknown>;

    expect(await settled(kept)).toBe(false);
    finish();
    // The work is done; a usage row of its last call is still being written.
    expect(await settled(kept)).toBe(false);
    expect(usageRecorded).toHaveBeenCalledTimes(1);
    written();
    expect(await settled(kept)).toBe(true);
  });

  it("waits for the usage also when the work fails, and still fails", async () => {
    const work = Promise.reject(new Error("boom"));
    keepAlive(work);
    const kept = after.mock.calls[0][0] as Promise<unknown>;
    kept.catch(() => {});
    expect(await settled(kept)).toBe(false);
    written();
    await expect(kept).rejects.toThrow("boom");
  });

  it("lets the work run on outside a request", async () => {
    after.mockImplementation(() => {
      throw new Error("outside a request scope");
    });
    expect(() => keepAlive(Promise.resolve())).not.toThrow();
  });
});

describe("afterResponse", () => {
  it("runs the task after the response and waits for its usage", async () => {
    const task = vi.fn(async () => {});
    afterResponse(task);
    expect(task).not.toHaveBeenCalled();

    const run = (after.mock.calls[0][0] as () => Promise<unknown>)();
    expect(task).toHaveBeenCalledTimes(1);
    expect(await settled(run)).toBe(false);
    written();
    expect(await settled(run)).toBe(true);
  });
});
