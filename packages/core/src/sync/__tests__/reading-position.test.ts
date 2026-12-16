import { describe, expect, it } from "vitest";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IDatabase } from "../../services/platform";
import { Remote, replica } from "./replica-lab";
import { syncReadingJournal } from "../reading-journal";
import {
  readReadingPosition,
  ReadingPositionSession,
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

describe("ReadingPositionSession lifecycle", () => {
  it("rejects a pending 42% write after the database moved to 85% and rebases the UI", async () => {
    const a = await replica("A"), b = await replica("B"), r = new Remote();
    a.seed("book", 0.28, 100); b.seed("book", 0.28, 100);
    await sync(r, a); await sync(r, b);
    const rebased: ReadingPosition[] = [];
    const saved: ReadingPosition[] = [];
    const session = new ReadingPositionSession(a, "book", {
      throttleMs: 5000,
      onRebase: (p) => rebased.push(p),
      onSaved: (p) => saved.push(p),
    });
    await session.init();
    session.update({ progress: 0.28, currentCfi: "cfi-0.28" }); // primes the throttle window
    await session.flush();
    session.update({ progress: 0.42, currentCfi: "cfi-0.42" }); // pending in memory
    b.location(0.85, 200);
    await sync(r, b); await sync(r, a);
    const result = await session.flush();
    expect(result).toEqual({ applied: false, current: { progress: 0.85, currentCfi: "cfi-0.85" } });
    expect(saved).toEqual([{ progress: 0.28, currentCfi: "cfi-0.28" }]);
    expect(rebased).toEqual([{ progress: 0.85, currentCfi: "cfi-0.85" }]);
    expect(await pos(a)).toEqual([{ progress: 0.85, current_cfi: "cfi-0.85" }]);
    await sync(r, a); await sync(r, b);
    expect(await pos(b)).toEqual([{ progress: 0.85, current_cfi: "cfi-0.85" }]);
  });

  it("does not let a delayed throttle callback overwrite a synced position", async () => {
    const a = await replica("A"), b = await replica("B"), r = new Remote();
    a.seed("book", 0.28, 100); b.seed("book", 0.28, 100);
    await sync(r, a); await sync(r, b);
    const session = new ReadingPositionSession(a, "book", { throttleMs: 25 });
    await session.init();
    session.update({ progress: 0.3, currentCfi: "cfi-0.3" }); // immediate save, sets lastRunAt
    await session.flush();
    session.update({ progress: 0.42, currentCfi: "cfi-0.42" }); // scheduled trailing save
    b.location(0.85, 200);
    await sync(r, b); await sync(r, a);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(await pos(a)).toEqual([{ progress: 0.85, current_cfi: "cfi-0.85" }]);
    await sync(r, a); await sync(r, b);
    expect(await pos(b)).toEqual([{ progress: 0.85, current_cfi: "cfi-0.85" }]);
  });

  it("protects pagehide and unmount flushes while memory still holds a stale value", async () => {
    for (const mode of ["pagehide", "unmount"] as const) {
      const a = await replica("A"), b = await replica("B"), r = new Remote();
      a.seed("book", 0.28, 100); b.seed("book", 0.28, 100);
      await sync(r, a); await sync(r, b);
      const session = new ReadingPositionSession(a, "book", { throttleMs: 5000 });
      await session.init();
      session.update({ progress: 0.28, currentCfi: "cfi-0.28" });
      await session.flush();
      session.update({ progress: 0.42, currentCfi: "cfi-0.42" });
      b.location(0.85, 200);
      await sync(r, b); await sync(r, a);
      if (mode === "pagehide") {
        await session.flush();
        session.dispose();
      } else {
        void session.flush();
        session.dispose();
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(await pos(a)).toEqual([{ progress: 0.85, current_cfi: "cfi-0.85" }]);
    }
  });

  it("allows normal turns and a deliberate rewind after seeing the synced position", async () => {
    const a = await replica("A"), b = await replica("B"), r = new Remote();
    a.seed("book", 0.28, 100); b.seed("book", 0.28, 100);
    await sync(r, a); await sync(r, b);
    const rebased: ReadingPosition[] = [];
    const session = new ReadingPositionSession(a, "book", {
      throttleMs: 0,
      onRebase: (p) => rebased.push(p),
    });
    await session.init();
    session.update({ progress: 0.3, currentCfi: "cfi-0.3" });
    await session.flush();
    session.update({ progress: 0.31, currentCfi: "cfi-0.31" });
    await session.flush();
    expect(await pos(a)).toEqual([{ progress: 0.31, current_cfi: "cfi-0.31" }]);

    await session.flush(); // drain
    b.location(0.85, 500);
    await sync(r, b); await sync(r, a); // A pulls the newer 85% revision
    await session.refresh();
    expect(rebased).toEqual([{ progress: 0.85, currentCfi: "cfi-0.85" }]);
    session.update({ progress: 0.1, currentCfi: "cfi-0.1" });
    await session.flush();
    expect(await pos(a)).toEqual([{ progress: 0.1, current_cfi: "cfi-0.1" }]);
    await sync(r, a); await sync(r, b);
    expect(await pos(b)).toEqual([{ progress: 0.1, current_cfi: "cfi-0.1" }]);
  });

  it("serializes two async saves so the later update is not lost", async () => {
    const a = await replica("A");
    a.seed("book", 0.28, 100);
    const saved: ReadingPosition[] = [];
    const session = new ReadingPositionSession(a, "book", {
      throttleMs: 5000,
      onSaved: (p) => saved.push(p),
    });
    await session.init();
    session.update({ progress: 0.42, currentCfi: "cfi-0.42" });
    session.update({ progress: 0.5, currentCfi: "cfi-0.5" });
    await session.flush();
    expect(await pos(a)).toEqual([{ progress: 0.5, current_cfi: "cfi-0.5" }]);
    expect(saved[saved.length - 1]).toEqual({ progress: 0.5, currentCfi: "cfi-0.5" });
  });

  it("reports concurrent direct writes without corruption and lets the stale one rebase", async () => {
    const a = await replica("A");
    a.seed("book", 0.28, 100);
    const base = { progress: 0.28, currentCfi: "cfi-0.28" };
    const [first, second] = await Promise.all([
      saveReadingPosition(a, "book", { progress: 0.42, currentCfi: "cfi-0.42" }, base),
      saveReadingPosition(a, "book", { progress: 0.5, currentCfi: "cfi-0.5" }, base),
    ]);
    const applied = [first, second].filter((r) => r.applied);
    const rejected = [first, second].filter((r) => !r.applied);
    expect(applied).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const current = (await readReadingPosition(a, "book"))!;
    expect(rejected[0].current).toEqual(current);
    const retry = await saveReadingPosition(
      a,
      "book",
      { progress: 0.6, currentCfi: "cfi-0.6" },
      rejected[0].current!,
    );
    expect(retry.applied).toBe(true);
    expect(await pos(a)).toEqual([{ progress: 0.6, current_cfi: "cfi-0.6" }]);
  });

  it("persists the last valid position across an application restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "readany-position-"));
    const file = join(dir, "readany.db");
    const open = (): { db: IDatabase; raw: DatabaseSync } => {
      const raw = new DatabaseSync(file);
      const db: IDatabase = {
        execute: async (sql: string, values: unknown[] = []) => {
          raw.prepare(sql).run(...(values as SQLInputValue[]));
        },
        select: async <T,>(sql: string, values: unknown[] = []) =>
          raw.prepare(sql).all(...(values as SQLInputValue[])) as T[],
        close: async () => raw.close(),
      } as IDatabase;
      return { db, raw };
    };
    try {
      const first = open();
      await first.db.execute(
        "CREATE TABLE books(id TEXT PRIMARY KEY, progress REAL, current_cfi TEXT, updated_at INTEGER)",
      );
      await first.db.execute(
        "INSERT INTO books(id,progress,current_cfi,updated_at) VALUES('book',0.28,'cfi-0.28',1)",
      );
      const session1 = new ReadingPositionSession(first.db, "book", { throttleMs: 0 });
      await session1.init();
      session1.update({ progress: 0.42, currentCfi: "cfi-0.42" });
      await session1.flush();
      session1.dispose();
      await first.db.close();

      const second = open();
      expect(await readReadingPosition(second.db, "book")).toEqual({
        progress: 0.42,
        currentCfi: "cfi-0.42",
      });
      const session2 = new ReadingPositionSession(second.db, "book", { throttleMs: 0 });
      await session2.init();
      expect(session2.getBase()).toEqual({ progress: 0.42, currentCfi: "cfi-0.42" });
      await second.db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
