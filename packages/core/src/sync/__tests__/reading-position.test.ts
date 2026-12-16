import { describe, expect, it } from "vitest";
import { Remote, replica } from "./replica-lab";
import { syncReadingJournal } from "../reading-journal";
import {
  readReadingPosition,
  saveReadingPosition,
  type ReadingPosition,
} from "../reading-position";

const SCOPE = "qa-abc12345";
const sync = (r: Remote, db: Parameters<typeof syncReadingJournal>[0]) =>
  syncReadingJournal(db, r.backend(), SCOPE);
const pos = (db: Parameters<typeof syncReadingJournal>[0]) =>
  db.select<{ progress: number; current_cfi: string | null }>(
    "SELECT progress,current_cfi FROM books WHERE id='book'",
  );

describe("guarded reading-position writes", () => {
  it("rejects a delayed in-memory flush after sync moved the book forward", async () => {
    const a = await replica("A"), b = await replica("B"), r = new Remote();
    a.seed("book", 0.28, 100); b.seed("book", 0.28, 100);
    await sync(r, a); await sync(r, b);
    const base = await readReadingPosition(a, "book"); // reader opened at 28%
    const pending: ReadingPosition = { progress: 0.42, currentCfi: "cfi-0.42" }; // user turn, throttle still pending
    b.location(0.85, 200);
    await sync(r, b); await sync(r, a);
    expect(await pos(a)).toEqual([{ progress: 0.85, current_cfi: "cfi-0.85" }]);
    const res = await saveReadingPosition(a, "book", pending, base!);
    expect(res.applied).toBe(false);
    expect(res.current).toEqual({ progress: 0.85, currentCfi: "cfi-0.85" });
    expect(await pos(a)).toEqual([{ progress: 0.85, current_cfi: "cfi-0.85" }]);
    await sync(r, a); await sync(r, b);
    expect(await pos(b)).toEqual([{ progress: 0.85, current_cfi: "cfi-0.85" }]);
  });

  it("applies legitimate turns and deliberate rewinds, and propagates them", async () => {
    const a = await replica("A"), b = await replica("B"), r = new Remote();
    a.seed("book", 0.28, 100); b.seed("book", 0.28, 100);
    await sync(r, a); await sync(r, b);
    let base = (await readReadingPosition(a, "book"))!;
    let res = await saveReadingPosition(a, "book", { progress: 0.42, currentCfi: "cfi-0.42" }, base);
    expect(res.applied).toBe(true);
    base = res.current!;
    await sync(r, a); await sync(r, b);
    expect(await pos(b)).toEqual([{ progress: 0.42, current_cfi: "cfi-0.42" }]);
    res = await saveReadingPosition(a, "book", { progress: 0.1, currentCfi: "cfi-0.1" }, base);
    expect(res.applied).toBe(true);
    await sync(r, a); await sync(r, b);
    expect(await pos(b)).toEqual([{ progress: 0.1, current_cfi: "cfi-0.1" }]);
  });

  it("returns the current position on rejection so the session can rebase", async () => {
    const a = await replica("A"), r = new Remote();
    a.seed("book", 0.28, 100);
    await sync(r, a);
    const base = (await readReadingPosition(a, "book"))!;
    a.raw.prepare("UPDATE books SET progress=0.85, current_cfi='cfi-0.85' WHERE id='book'").run();
    const rejected = await saveReadingPosition(a, "book", { progress: 0.42, currentCfi: "cfi-0.42" }, base);
    expect(rejected.applied).toBe(false);
    const rebased = rejected.current!;
    const next = await saveReadingPosition(a, "book", { progress: 0.9, currentCfi: "cfi-0.9" }, rebased);
    expect(next.applied).toBe(true);
    expect(await pos(a)).toEqual([{ progress: 0.9, current_cfi: "cfi-0.9" }]);
  });

  it("handles missing books and invalid progress", async () => {
    const a = await replica("A"), r = new Remote();
    a.seed();
    await sync(r, a);
    expect(
      await saveReadingPosition(a, "absent", { progress: 0.5, currentCfi: "x" }, { progress: 0, currentCfi: null }),
    ).toEqual({ applied: false, current: null });
    await expect(
      saveReadingPosition(a, "book", { progress: 2, currentCfi: "x" }, { progress: 0.28, currentCfi: "cfi-0.28" }),
    ).rejects.toThrow("Invalid reading position");
  });

  it("diagnostic: the unguarded stale flush reproduces the rollback that the guard blocks", async () => {
    const a = await replica("A"), b = await replica("B"), r = new Remote();
    a.seed("book", 0.28, 100); b.seed("book", 0.28, 100);
    await sync(r, a); await sync(r, b);
    b.location(0.85, 200);
    await sync(r, b); await sync(r, a); // A DB now 85%
    // old reader code path: unconditional write of delayed in-memory 42%
    a.raw
      .prepare("UPDATE books SET progress=0.42, current_cfi='cfi-0.42', updated_at=999 WHERE id='book'")
      .run();
    await sync(r, a); await sync(r, b);
    expect(await pos(b)).toEqual([{ progress: 0.42, current_cfi: "cfi-0.42" }]);
  });
});
