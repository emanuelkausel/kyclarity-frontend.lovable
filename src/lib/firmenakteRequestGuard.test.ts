import { describe, expect, it } from "vitest";
import { createFirmenakteRequestGuard } from "./firmenakteRequestGuard";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("manual Firmenakte UI request generation", () => {
  it("never exposes a stale response after an in-flight target switch", async () => {
    const guard = createFirmenakteRequestGuard();
    const oldRequest = guard.begin();
    expect(oldRequest).not.toBeNull();
    const oldResponse = deferred<string>();
    let visibleResult: string | null = null;
    const commitOldResponse = oldResponse.promise.then((value) => {
      if (oldRequest && guard.isCurrent(oldRequest)) visibleResult = value;
    });

    // The resetKey effect performs this invalidation before initializing the
    // newly selected target.
    guard.invalidate();
    expect(oldRequest?.signal.aborted).toBe(true);
    const newRequest = guard.begin();
    expect(newRequest).not.toBeNull();

    oldResponse.resolve("stale-target-result");
    await commitOldResponse;
    expect(visibleResult).toBeNull();

    if (newRequest && guard.isCurrent(newRequest)) visibleResult = "active-target-result";
    expect(visibleResult).toBe("active-target-result");
  });

  it("invalidates an in-flight response when editable request input changes", async () => {
    const guard = createFirmenakteRequestGuard();
    const request = guard.begin();
    expect(request).not.toBeNull();
    guard.invalidate();

    expect(request?.signal.aborted).toBe(true);
    expect(request && guard.isCurrent(request)).toBe(false);
    expect(request && guard.settle(request)).toBe(false);
  });

  it("prevents two simultaneous requests and permits a new run after settle", () => {
    const guard = createFirmenakteRequestGuard();
    const first = guard.begin();
    expect(first).not.toBeNull();
    expect(guard.begin()).toBeNull();
    expect(first && guard.settle(first)).toBe(true);
    expect(guard.begin()).not.toBeNull();
  });
});
