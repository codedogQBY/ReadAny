/**
 * Guarded editor write for reading position. A reader session passes the
 * position it last observed; if sync or another writer moved the row since
 * then, the delayed in-memory flush is rejected instead of becoming a newer
 * revision. A user rewind after observing the latest position still applies.
 */
import type { IDatabase } from "../services/platform";
import { runSerializedDbTask } from "../db/write-retry";

export interface ReadingPosition {
  progress: number;
  currentCfi: string | null;
}
export interface PositionWriteResult {
  applied: boolean;
  current: ReadingPosition | null;
}

export async function saveReadingPosition(
  db: IDatabase,
  bookId: string,
  next: ReadingPosition,
  base: ReadingPosition,
): Promise<PositionWriteResult> {
  if (!Number.isFinite(next.progress) || next.progress < 0 || next.progress > 1)
    throw Error("Invalid reading position");
  return runSerializedDbTask(async () => {
    await db.execute("BEGIN IMMEDIATE");
    try {
      const row = (
        await db.select<{ progress: number | null; current_cfi: string | null }>(
          "SELECT progress, current_cfi FROM books WHERE id=?",
          [bookId],
        )
      )[0];
      if (!row) {
        await db.execute("COMMIT");
        return { applied: false, current: null };
      }
      const current: ReadingPosition = {
        progress: Number(row.progress ?? 0),
        currentCfi: row.current_cfi ?? null,
      };
      if (
        current.progress !== Number(base.progress) ||
        current.currentCfi !== (base.currentCfi ?? null)
      ) {
        await db.execute("COMMIT");
        return { applied: false, current };
      }
      await db.execute(
        "UPDATE books SET progress=?, current_cfi=?, updated_at=MAX(COALESCE(updated_at,0)+1,?) WHERE id=?",
        [next.progress, next.currentCfi ?? null, Date.now(), bookId],
      );
      await db.execute("COMMIT");
      return { applied: true, current: { progress: next.progress, currentCfi: next.currentCfi ?? null } };
    } catch (error) {
      await db.execute("ROLLBACK");
      throw error;
    }
  });
}

export async function readReadingPosition(
  db: IDatabase,
  bookId: string,
): Promise<ReadingPosition | null> {
  const row = (
    await db.select<{ progress: number | null; current_cfi: string | null }>(
      "SELECT progress, current_cfi FROM books WHERE id=?",
      [bookId],
    )
  )[0];
  if (!row) return null;
  return { progress: Number(row.progress ?? 0), currentCfi: row.current_cfi ?? null };
}

export interface ReadingPositionSessionOptions {
  /** Trailing save interval in ms. 0 saves every update immediately. */
  throttleMs?: number;
  /** Called when the database position wins and the session must rebase. */
  onRebase?: (position: ReadingPosition) => void;
  /** Called after a guarded write was applied. */
  onSaved?: (position: ReadingPosition) => void;
  onError?: (error: unknown) => void;
}

/**
 * Per-reader-session guarded position writes. Saves are serialized so two
 * async saves cannot lose an update; a rejected stale flush rebases the
 * session to the database position and notifies the UI.
 */
export class ReadingPositionSession {
  private base: ReadingPosition | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pending: ReadingPosition | null = null;
  private disposed = false;
  private lastRunAt = 0;

  constructor(
    private readonly db: IDatabase,
    private readonly bookId: string,
    private readonly options: ReadingPositionSessionOptions = {},
  ) {}

  getBase(): ReadingPosition | null {
    return this.base;
  }

  init(): Promise<ReadingPosition | null> {
    return this.enqueue(async () => {
      const current = await readReadingPosition(this.db, this.bookId);
      this.base = current;
      return current;
    });
  }

  update(next: ReadingPosition): void {
    if (this.disposed) return;
    this.pending = next;
    const interval = this.options.throttleMs ?? 5000;
    if (interval <= 0) {
      this.scheduleImmediateFlush();
      return;
    }
    const remaining = interval - (Date.now() - this.lastRunAt);
    if (remaining <= 0) {
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
      }
      this.scheduleImmediateFlush();
    } else if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.scheduleImmediateFlush();
      }, remaining);
    }
  }

  /** Flush the latest pending position (pagehide/beforeunload/unmount/background). */
  flush(): Promise<PositionWriteResult | null> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    return this.enqueue(async () => {
      const next = this.pending;
      if (!next) return null;
      this.pending = null;
      if (!this.base) {
        const current = await readReadingPosition(this.db, this.bookId);
        this.base = current;
        if (!current) return { applied: false, current: null };
        if (current.progress === next.progress && current.currentCfi === next.currentCfi) {
          return { applied: true, current };
        }
        this.pending = null;
        this.options.onRebase?.(current);
        return { applied: false, current };
      }
      const result = await saveReadingPosition(this.db, this.bookId, next, this.base);
      if (result.applied) {
        this.lastRunAt = Date.now();
        this.base = result.current;
        this.options.onSaved?.(result.current!);
      } else if (result.current) {
        this.base = result.current;
        this.pending = null;
        this.options.onRebase?.(result.current);
      }
      return result;
    });
  }

  /** Pick up a position written outside this session (for example by sync). */
  refresh(): Promise<ReadingPosition | null> {
    return this.enqueue(async () => {
      const current = await readReadingPosition(this.db, this.bookId);
      if (!current) return null;
      if (
        !this.base ||
        current.progress !== this.base.progress ||
        current.currentCfi !== this.base.currentCfi
      ) {
        this.base = current;
        this.pending = null;
        if (this.timer) {
          clearTimeout(this.timer);
          this.timer = null;
        }
        this.options.onRebase?.(current);
      }
      return current;
    });
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private scheduleImmediateFlush(): void {
    void this.flush().catch((error) => {
      this.options.onError?.(error);
    });
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}
