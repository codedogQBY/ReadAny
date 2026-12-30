import { describe, expect, it } from "vitest";
import { Remote, replica, type Replica } from "./replica-lab";
import { syncReadingJournal } from "../reading-journal";

const SCOPE = "qa-abc12345";
const JOURNAL_DIR = "/readany/sync/reading-journal-v1";
type Backend = ReturnType<Remote["backend"]>;

function sync(r: Remote, db: Replica, receiveOnly = false) {
  return syncReadingJournal(db, r.backend(), SCOPE, receiveOnly);
}
function note(db: Replica, id: string, content: string, stamp: number, book = "book") {
  db.raw
    .prepare(
      "INSERT INTO notes(id,book_id,title,content,created_at,updated_at) VALUES(?,?,?,?,1,?) ON CONFLICT(id) DO UPDATE SET content=excluded.content,updated_at=excluded.updated_at",
    )
    .run(id, book, "t-" + id, content, stamp);
}
function bookmark(db: Replica, id: string, label: string, book = "book") {
  db.raw
    .prepare(
      "INSERT INTO bookmarks(id,book_id,cfi,label,created_at) VALUES(?,?,?,?,1) ON CONFLICT(id) DO UPDATE SET label=excluded.label",
    )
    .run(id, book, "cfi-" + label, label);
}
function group(db: Replica, id: string, name = id) {
  db.raw
    .prepare(
      "INSERT INTO book_groups(id,name,sort_order,created_at,updated_at,sync_version,last_modified_by) VALUES(?,?,0,1,1,0,'lab')",
    )
    .run(id, name);
}
function dump(db: Replica) {
  const all = (sql: string) => db.raw.prepare(sql).all();
  return {
    books: all("SELECT id,title,progress,current_cfi,group_id,tags FROM books ORDER BY id"),
    groups: all("SELECT id,name FROM book_groups ORDER BY id"),
    notes: all("SELECT id,book_id,title,content FROM notes ORDER BY id"),
    highlights: all("SELECT id,book_id,color,text FROM highlights ORDER BY id"),
    bookmarks: all("SELECT id,book_id,label FROM bookmarks ORDER BY id"),
    tags: all("SELECT id,name FROM tags ORDER BY id"),
    bookTags: all("SELECT id,book_id,tag_id FROM book_tags ORDER BY id"),
    tombstones: all("SELECT id,table_name,book_id FROM sync_tombstones ORDER BY table_name,id"),
  };
}
function batches(r: Remote) {
  return [...r.files.keys()].filter((p) => p.startsWith(JOURNAL_DIR + "/") && p.endsWith(".json"));
}
describe("reading-journal candidate fix: P0 progress never regresses from stale state", () => {
  it("prefers the further position regardless of timestamps or clock skew", async () => {
    for (const order of ["AB", "BA"] as const) {
      const a = await replica("A"), b = await replica("B"), r = new Remote();
      a.seed("book", 0.85, 1000);
      b.seed("book", 0.42, 9_000_000_000_000);
      if (order === "AB") { await sync(r, a); await sync(r, b); }
      else { await sync(r, b); await sync(r, a); }
      await sync(r, a); await sync(r, b); await sync(r, a);
      expect(a.rows("SELECT progress,current_cfi FROM books")).toEqual([{ progress: 0.85, current_cfi: "cfi-0.85" }]);
      expect(b.rows("SELECT progress,current_cfi FROM books")).toEqual([{ progress: 0.85, current_cfi: "cfi-0.85" }]);
      expect(dump(a)).toEqual(dump(b));
    }
  });

  it("allows a deliberate rewind only after the device observed the newer revision", async () => {
    const a = await replica("A"), b = await replica("B"), r = new Remote();
    a.seed("book", 0.28, 100);
    await sync(r, a); await sync(r, b);
    b.location(0.85, 200); await sync(r, b); await sync(r, a);
    expect(a.rows("SELECT progress FROM books")).toEqual([{ progress: 0.85 }]);
    a.location(0.42, 300); await sync(r, a); await sync(r, b);
    expect(b.rows("SELECT progress FROM books")).toEqual([{ progress: 0.42 }]);
    expect(dump(a)).toEqual(dump(b));
  });

  it("rejects an offline stale rewind concurrent with a newer forward position", async () => {
    const a = await replica("A"), b = await replica("B"), r = new Remote();
    a.seed("book", 0.28, 100);
    await sync(r, a); await sync(r, b);
    a.location(0.42, 999_999); b.location(0.85, 5);
    await sync(r, a); await sync(r, b); await sync(r, a); await sync(r, b);
    expect(b.rows("SELECT progress FROM books")).toEqual([{ progress: 0.85 }]);
    expect(dump(a)).toEqual(dump(b));
  });
});

describe("reading-journal candidate fix: P0 note edits are never overwritten", () => {
  it("keeps both concurrent modifications, deterministically, without duplicates", async () => {
    for (const order of ["AB", "BA"] as const) {
      const a = await replica("A"), b = await replica("B"), r = new Remote();
      a.seed(); b.seed();
      note(a, "n", "base", 100); note(b, "n", "base", 100);
      await sync(r, a); await sync(r, b);
      note(a, "n", "A-edit", 200);
      note(b, "n", "B-edit", 999_999_999);
      if (order === "AB") { await sync(r, a); await sync(r, b); }
      else { await sync(r, b); await sync(r, a); }
      await sync(r, a); await sync(r, b); await sync(r, a); await sync(r, b);
      const snapA = dump(a), snapB = dump(b);
      expect(snapA).toEqual(snapB);
      const contents = (snapA.notes as { content: string }[]).map((x) => x.content).sort();
      expect(contents).toEqual(["A-edit", "B-edit"]);
      const primary = (snapA.notes as { id: string; content: string }[]).find((x) => x.id === "n");
      expect(primary).toBeDefined();
      const copy = (snapA.notes as { id: string; title: string; content: string }[]).find((x) => x.id !== "n");
      expect(copy!.id).toMatch(/^n-conflict-[0-9a-f-]{36}$/);
      expect(copy!.title).toContain("[Conflict]");
      // another round must not create further copies
      await sync(r, a); await sync(r, b);
      expect((dump(a).notes as unknown[]).length).toBe(2);
    }
  });

  it("converges concurrent edits of the same note to the same primary on all devices", async () => {
    const a = await replica("A"), b = await replica("B"), c = await replica("C"), r = new Remote();
    for (const d of [a, b, c]) { d.seed(); note(d, "n", "base", 100); }
    await sync(r, a); await sync(r, b); await sync(r, c);
    note(a, "n", "from-A", 10_000);
    note(b, "n", "from-B", 10_001);
    await sync(r, a); await sync(r, b);
    await sync(r, c); await sync(r, a); await sync(r, b); await sync(r, c);
    expect(dump(a)).toEqual(dump(b));
    expect(dump(b)).toEqual(dump(c));
    expect((dump(a).notes as { content: string }[]).map((x) => x.content).sort()).toEqual(["from-A", "from-B"]);
  });
});

describe("reading-journal candidate fix: P0/P1 multi-device concurrency and new notes", () => {
  it("concurrent fresh devices keep both books and never overwrite a shared index", async () => {
    const a = await replica("A"), b = await replica("B"), r = new Remote();
    a.seed("one"); b.seed("two");
    const [ra, rb] = await Promise.all([sync(r, a), sync(r, b)]);
    expect(ra.published).toBeGreaterThan(0);
    expect(rb.published).toBeGreaterThan(0);
    expect(batches(r)).toHaveLength(2);
    expect(r.files.has("/readany/sync/index.json")).toBe(false);
    await Promise.all([sync(r, a), sync(r, b)]);
    await sync(r, a); await sync(r, b);
    const ids = (d: Replica) => (d.rows("SELECT id FROM books ORDER BY id") as { id: string }[]).map((x) => x.id);
    expect(ids(a)).toEqual(["one", "two"]);
    expect(ids(b)).toEqual(["one", "two"]);
    expect(dump(a)).toEqual(dump(b));
  });

  it("both devices that list an empty journal before either writes still keep their books", async () => {
    const a = await replica("A"), b = await replica("B"), r = new Remote();
    a.seed("one"); b.seed("two");
    const base = r.backend();
    let arrived = 0, release!: () => void;
    const both = new Promise<void>((resolve) => { release = resolve; });
    const wrap = (): Backend => {
      let first = true;
      return {
        ...base,
        listDir: async (path: string) => {
          const result = await base.listDir(path);
          if (first) { first = false; if (++arrived === 2) release(); await both; }
          return result;
        },
      };
    };
    const [ra, rb] = await Promise.all([
      syncReadingJournal(a, wrap(), SCOPE),
      syncReadingJournal(b, wrap(), SCOPE),
    ]);
    expect(ra.published).toBeGreaterThan(0);
    expect(rb.published).toBeGreaterThan(0);
    expect(batches(r)).toHaveLength(2);
    await sync(r, a); await sync(r, b); await sync(r, a);
    for (const d of [a, b]) {
      expect((d.rows("SELECT id FROM books ORDER BY id") as { id: string }[]).map((x) => x.id)).toEqual(["one", "two"]);
    }
    expect(dump(a)).toEqual(dump(b));
  });

  it("concurrent sync of the same book keeps both independent notes", async () => {
    const a = await replica("A"), b = await replica("B"), r = new Remote();
    a.seed(); b.seed(); note(a, "n", "base", 100); note(b, "n", "base", 100);
    await sync(r, a); await sync(r, b);
    note(a, "unique-A", "A", 200);
    note(b, "unique-B", "B", 200);
    const [ra, rb] = await Promise.all([sync(r, a), sync(r, b)]);
    expect(ra.published).toBeGreaterThan(0);
    expect(rb.published).toBeGreaterThan(0);
    await Promise.all([sync(r, a), sync(r, b)]);
    await sync(r, a); await sync(r, b);
    for (const d of [a, b]) {
      expect((dump(d).notes as { id: string }[]).map((x) => x.id)).toEqual(["n", "unique-A", "unique-B"]);
    }
    expect(dump(a)).toEqual(dump(b));
  });

  it("delivers independently added notes in both directions even with repeated A/B passes", async () => {
    const a = await replica("A"), b = await replica("B"), r = new Remote();
    a.seed(); b.seed();
    await sync(r, a); await sync(r, b);
    note(a, "unique-A", "A", 500);
    note(b, "unique-B", "B", 10);
    await sync(r, a); await sync(r, b); await sync(r, a); await sync(r, b);
    for (const d of [a, b]) {
      expect((dump(d).notes as { id: string }[]).map((x) => x.id)).toEqual(["unique-A", "unique-B"]);
    }
    expect(dump(a)).toEqual(dump(b));
  });
});

  it("a fresh device receives a complete book with its group, tags, notes, highlights and bookmarks", async () => {
    const a = await replica("A"), b = await replica("B"), r = new Remote();
    a.seed("book", 0.64, 10);
    group(a, "g1", "Fiction");
    a.raw.prepare("UPDATE books SET group_id='g1', tags=? WHERE id='book'").run(JSON.stringify(["demo", "sci"]));
    note(a, "n1", "hello", 5);
    bookmark(a, "bm1", "mark");
    a.raw.prepare("INSERT INTO highlights(id,book_id,cfi,text,color,created_at,updated_at) VALUES('h1','book','cfi-1','txt','blue',1,1)").run();
    await sync(r, a);
    const pulled = await syncReadingJournal(b, r.backend(), SCOPE, true);
    expect(pulled.published).toBe(0);
    expect(dump(b)).toEqual(dump(a));
    expect(b.rows("SELECT progress,group_id,tags FROM books")).toEqual([
      { progress: 0.64, group_id: "g1", tags: '["demo","sci"]' },
    ]);
  });

describe("reading-journal candidate fix: P1 tombstones and group relations", () => {
  it("propagates note and bookmark deletions on the next sync, not only after another book edit", async () => {
    const a = await replica("A"), b = await replica("B"), r = new Remote();
    for (const d of [a, b]) { d.seed(); note(d, "n1", "one", 1); note(d, "n2", "two", 1); bookmark(d, "bm", "mark"); }
    await sync(r, a); await sync(r, b);
    const before = batches(r).length;
    b.remove("notes", "n2", 10);
    b.remove("bookmarks", "bm", 10);
    await sync(r, b);
    expect(batches(r).length).toBe(before + 1);
    await sync(r, a);
    expect(a.rows("SELECT id FROM notes ORDER BY id")).toEqual([{ id: "n1" }]);
    expect(a.rows("SELECT id FROM bookmarks")).toEqual([]);
    expect(dump(a)).toEqual(dump(b));
    // receive-only pull after convergence must not publish
    const pulled = await sync(r, a, true);
    expect(pulled.published).toBe(0);
  });

  it("an old device cannot resurrect a note by re-uploading it, even as a child or root", async () => {
    // child of the historical revision
    {
      const a = await replica("A"), b = await replica("B"), r = new Remote();
      for (const d of [a, b]) { d.seed(); note(d, "n", "old", 1); }
      await sync(r, a); await sync(r, b);
      b.remove("notes", "n", 10); await sync(r, b);
      note(a, "n", "edited-after-delete", 99_999); await sync(r, a);
      await sync(r, b); await sync(r, a); await sync(r, b);
      for (const d of [a, b]) {
        expect(d.rows("SELECT id FROM notes")).toEqual([]);
        expect(d.rows("SELECT table_name FROM sync_tombstones WHERE id='n'")).toEqual([{ table_name: "notes" }]);
      }
    }
    // completely stale database with no journal state (root revision)
    {
      const a = await replica("A"), b = await replica("B"), c = await replica("C"), r = new Remote();
      for (const d of [a, b, c]) { d.seed(); note(d, "n", "old", 1); }
      await sync(r, a); await sync(r, b);
      c.raw.prepare("DELETE FROM sync_metadata").run();
      b.remove("notes", "n", 10); await sync(r, b);
      await sync(r, c);
      await sync(r, a); await sync(r, b); await sync(r, c); await sync(r, a);
      for (const d of [a, b, c]) expect(d.rows("SELECT id FROM notes")).toEqual([]);
    }
  });

  it("preserves book group membership, group rows and tags across devices and later edits", async () => {
    const a = await replica("A"), b = await replica("B"), r = new Remote();
    a.seed(); group(a, "g1", "Fiction"); group(a, "g2", "Notes");
    a.raw.prepare("UPDATE books SET group_id='g1', tags=? WHERE id='book'").run(JSON.stringify(["demo"]));
    b.seed();
    await sync(r, a); await sync(r, b);
    expect(b.rows("SELECT id,name FROM book_groups ORDER BY id")).toEqual([
      { id: "g1", name: "Fiction" }, { id: "g2", name: "Notes" },
    ]);
    expect(b.rows("SELECT group_id,tags FROM books")).toEqual([{ group_id: "g1", tags: '["demo"]' }]);
    expect(dump(a)).toEqual(dump(b));
    // unrelated edit on B must not drop the group on either side
    b.raw.prepare("UPDATE books SET title='Renamed', progress=0.9, updated_at=50 WHERE id='book'").run();
    await sync(r, b); await sync(r, a);
    expect(a.rows("SELECT title,group_id FROM books")).toEqual([{ title: "Renamed", group_id: "g1" }]);
    expect(dump(a)).toEqual(dump(b));
    // membership change propagates
    b.raw.prepare("UPDATE books SET group_id='g2', updated_at=60 WHERE id='book'").run();
    await sync(r, b); await sync(r, a);
    expect(a.rows("SELECT group_id FROM books")).toEqual([{ group_id: "g2" }]);
    expect(dump(a)).toEqual(dump(b));
  });
});

describe("reading-journal candidate fix: P2 offline re-upload and atomic publish", () => {
  it("buffers offline edits and converges after reconnecting, reporting failures", async () => {
    const a = await replica("A"), b = await replica("B"), r = new Remote();
    a.seed(); b.seed();
    await sync(r, a); await sync(r, b);
    const online = { onRead: r.onRead, onWrite: r.onWrite, onMoved: r.onMoved };
    const offline = async () => { throw new Error("simulated offline"); };
    r.onRead = offline; r.onWrite = offline; r.onMoved = offline;
    a.location(0.5, 100); note(a, "offline-A", "A", 100);
    b.location(0.7, 90); bookmark(b, "offline-B", "B");
    await expect(sync(r, a)).rejects.toThrow();
    await expect(sync(r, b)).rejects.toThrow();
    expect(batches(r)).toHaveLength(1);
    r.onRead = online.onRead; r.onWrite = online.onWrite; r.onMoved = online.onMoved;
    await sync(r, a); await sync(r, b); await sync(r, a); await sync(r, b);
    for (const d of [a, b]) {
      expect(d.rows("SELECT progress FROM books")).toEqual([{ progress: 0.7 }]);
      expect((dump(d).notes as { id: string }[]).map((x) => x.id)).toEqual(["offline-A"]);
      expect((dump(d).bookmarks as { id: string }[]).map((x) => x.id)).toEqual(["offline-B"]);
    }
    expect(dump(a)).toEqual(dump(b));
    expect(a.rows("SELECT value FROM sync_metadata WHERE key='reading-journal-v1'")[0].value).not.toContain("pending");
  });

  it("publishes a multi-entity change atomically; failure before MOVE leaves no partial journal entry", async () => {
    const a = await replica("A"), b = await replica("B"), r = new Remote();
    a.seed(); b.seed();
    await sync(r, a); await sync(r, b);
    a.location(0.75, 200); note(a, "atomic-note", "together", 200);
    const base = r.backend();
    let failMove = true;
    const flaky: Backend = {
      ...base,
      move: async (src: string, dst: string) => {
        if (failMove) throw new Error("cut before publish");
        return base.move(src, dst);
      },
    };
    await expect(syncReadingJournal(a, flaky, SCOPE)).rejects.toThrow("cut before publish");
    // only a staging .part file exists; it is invisible to readers and does not list as a batch
    expect(batches(r)).toHaveLength(1);
    expect([...r.files.keys()].some((p) => p.endsWith(".part"))).toBe(true);
    await sync(r, b);
    expect(b.rows("SELECT progress FROM books")).toEqual([{ progress: 0.28 }]);
    expect(b.rows("SELECT id FROM notes")).toEqual([]);
    // retry publishes all changes in one immutable file
    failMove = false;
    await syncReadingJournal(a, flaky, SCOPE);
    expect(batches(r)).toHaveLength(2);
    expect([...r.files.keys()].filter((p) => p.endsWith(".part"))).toHaveLength(0);
    await sync(r, b);
    expect(b.rows("SELECT progress FROM books")).toEqual([{ progress: 0.75 }]);
    expect(b.rows("SELECT id FROM notes")).toEqual([{ id: "atomic-note" }]);
  });

  it("treats an ambiguous MOVE response as success on retry with the same batch id", async () => {
    const a = await replica("A"), r = new Remote();
    a.seed();
    const base = r.backend();
    let dropped = false;
    const lossy: Backend = {
      ...base,
      move: async (src: string, dst: string) => {
        await base.move(src, dst);
        if (!dropped) { dropped = true; throw new Error("response lost after move"); }
      },
    };
    await expect(syncReadingJournal(a, lossy, SCOPE)).rejects.toThrow("response lost after move");
    expect(batches(r)).toHaveLength(1);
    await syncReadingJournal(a, lossy, SCOPE);
    expect(batches(r)).toHaveLength(1);
    expect(a.rows("SELECT value FROM sync_metadata WHERE key='reading-journal-v1'")[0].value).not.toContain("pending");
  });

  it("rejects unsafe scopes and receive-only runs with local edits", async () => {
    const a = await replica("A"), r = new Remote();
    a.seed();
    await expect(syncReadingJournal(a, r.backend(), "production")).rejects.toThrow("QA WebDAV scope");
    await expect(syncReadingJournal(a, r.backend(), SCOPE, true)).rejects.toThrow("refusing destructive download");
  });
});
