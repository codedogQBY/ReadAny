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
