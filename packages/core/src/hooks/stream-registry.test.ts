import { describe, expect, it, vi } from "vitest";
import { ChatStreamRegistry, shouldFinalizeCancelledStream } from "./stream-registry";

function begin(registry: ChatStreamRegistry, key: string) {
  const request = registry.begin(key);
  if (!request) throw new Error(`Expected to begin stream request for ${key}`);
  return request;
}

describe("ChatStreamRegistry", () => {
  it("rejects duplicate sends while a request is pending", () => {
    const registry = new ChatStreamRegistry();
    const request = begin(registry, "book:1");
    expect(registry.begin("book:1")).toBeNull();

    expect(registry.releaseRequest("book:1", request)).toBe(true);
    expect(registry.begin("book:1")).not.toBeNull();
  });

  it("cancels pending requests and aborts active streams for the stopped key only", () => {
    const registry = new ChatStreamRegistry();
    const pending = registry.begin("book:1");
    const pendingOther = registry.begin("book:2");
    const active = { abort: vi.fn() };
    const activeOther = { abort: vi.fn() };
    registry.setActive("book:1", active);
    registry.setActive("book:2", activeOther);

    registry.stop("book:1");

    expect(pending?.cancelled).toBe(true);
    expect(active.abort).toHaveBeenCalledTimes(1);
    expect(pendingOther?.cancelled).toBe(false);
    expect(activeOther.abort).not.toHaveBeenCalled();
  });

  it("never lets an old stream or request release a newer owner", () => {
    const registry = new ChatStreamRegistry();
    const oldRequest = begin(registry, "book:1");
    registry.releaseRequest("book:1", oldRequest);
    const newRequest = registry.begin("book:1");

    expect(registry.releaseRequest("book:1", oldRequest)).toBe(false);
    expect(registry.pendingRequests.get("book:1")).toBe(newRequest);

    const oldStream = { abort: vi.fn() };
    const newStream = { abort: vi.fn() };
    registry.setActive("book:1", oldStream);
    registry.setActive("book:1", newStream);

    registry.releaseActive("book:1", oldStream);
    expect(registry.isActive("book:1", newStream)).toBe(true);
    expect(registry.isActive("book:1", oldStream)).toBe(false);
  });

  it("leaves manual stops of a started stream to its onAbort handler", () => {
    const registry = new ChatStreamRegistry();
    const request = begin(registry, "book:1");
    registry.stop("book:1");

    // Cancelled before starting: the sendMessage finally block must finalize.
    expect(shouldFinalizeCancelledStream(request, false)).toBe(true);
    // Cancelled after starting: onAbort persists and cleans up, avoiding a race.
    expect(shouldFinalizeCancelledStream(request, true)).toBe(false);
  });
});
