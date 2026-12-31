import { describe, expect, it, vi } from "vitest";

import {
  createNavigationQueue,
  retireSearchGenerator,
} from "../../../../app/src/components/reader/search-navigation";

describe("desktop reader search generator retirement", () => {
  it("waits for generator.return() to settle before clearing search marks", async () => {
    let finishReturn!: (value: IteratorResult<unknown>) => void;
    const generator = {
      return: vi.fn(
        () =>
          new Promise<IteratorResult<unknown>>((resolve) => {
            finishReturn = resolve;
          }),
      ),
    } as unknown as Pick<AsyncGenerator, "return">;
    const clearSearch = vi.fn();

    const retired = retireSearchGenerator(generator, () => true, clearSearch);

    expect(generator.return).toHaveBeenCalledWith(undefined);
    expect(clearSearch).not.toHaveBeenCalled();

    finishReturn({ done: true, value: undefined });
    await retired;
    expect(clearSearch).toHaveBeenCalledTimes(1);
  });

  it("does not clear a newer search when the retired generator belonged to an older session", async () => {
    let finishReturn!: (value: IteratorResult<unknown>) => void;
    const generator = {
      return: vi.fn(
        () =>
          new Promise<IteratorResult<unknown>>((resolve) => {
            finishReturn = resolve;
          }),
      ),
    } as unknown as Pick<AsyncGenerator, "return">;
    const clearSearch = vi.fn();

    const retired = retireSearchGenerator(generator, () => false, clearSearch);
    finishReturn({ done: true, value: undefined });
    await retired;

    expect(clearSearch).not.toHaveBeenCalled();
  });

  it("returns a real in-flight async generator and clears marks only after it closes", async () => {
    let releaseScan!: () => void;
    let committedLateResult = false;
    const clearSearch = vi.fn();
    const generator = (async function* () {
      yield "first";
      await new Promise<void>((resolve) => {
        releaseScan = resolve;
      });
      committedLateResult = true;
      yield "late";
    })();

    await generator.next();
    const pendingNext = generator.next();
    const retired = retireSearchGenerator(generator, () => true, clearSearch);

    expect(committedLateResult).toBe(false);
    expect(clearSearch).not.toHaveBeenCalled();

    releaseScan();
    await pendingNext;
    await retired;

    expect(committedLateResult).toBe(true);
    expect(clearSearch).toHaveBeenCalledTimes(1);
  });
});

describe("desktop reader navigation queue", () => {
  it("lets a close restore finish after an immediate in-flight result navigation", async () => {
    const order: string[] = [];
    let releaseResult!: () => void;
    const queue = createNavigationQueue();

    const resultNavigation = queue.enqueue(async () => {
      order.push("result:start");
      await new Promise<void>((resolve) => {
        releaseResult = resolve;
      });
      order.push("result:end");
    });
    const restoreNavigation = queue.enqueue(() => {
      order.push("restore:start");
      order.push("restore:end");
    });

    await Promise.resolve();
    expect(order).toEqual(["result:start"]);

    releaseResult();
    await Promise.all([resultNavigation, restoreNavigation]);

    expect(order).toEqual(["result:start", "result:end", "restore:start", "restore:end"]);
  });

  it("keeps the queue usable after one navigation rejects", async () => {
    const queue = createNavigationQueue();
    const second = vi.fn();

    await queue.enqueue(() => Promise.reject(new Error("navigation failed")));
    await queue.enqueue(second);

    expect(second).toHaveBeenCalledTimes(1);
  });
});
