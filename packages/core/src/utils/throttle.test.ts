import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { throttle } from "./throttle";

describe("throttle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-02T00:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("emits the latest trailing call with emitLast", () => {
    const fn = vi.fn();
    const throttled = throttle(fn, 1000);

    throttled("first");
    throttled("second");
    throttled("third");

    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenLastCalledWith("first");

    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenLastCalledWith("third");
  });

  it("cancels a pending trailing call", () => {
    const fn = vi.fn();
    const throttled = throttle(fn, 1000);

    throttled("first");
    throttled("second");
    throttled.cancel();

    vi.advanceTimersByTime(5000);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("flushes a pending trailing call immediately with the latest args", () => {
    const fn = vi.fn();
    const throttled = throttle(fn, 1000);

    throttled("first");
    throttled("second");
    throttled("third");
    throttled.flush();

    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenLastCalledWith("third");

    vi.advanceTimersByTime(5000);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("does nothing when flushing without a pending call", () => {
    const fn = vi.fn();
    const throttled = throttle(fn, 1000);

    throttled("only");
    throttled.flush();

    expect(fn).toHaveBeenCalledTimes(1);
  });
});
