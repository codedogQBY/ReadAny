import { AsyncLocalStorage } from "node:async_hooks";
import { describe, expect, it, vi } from "vitest";
import { Remote, replica, type Replica, barrier } from "./replica-lab";
import { runPerBookSync } from "../per-book-sync";
const current = new AsyncLocalStorage<Replica>();
vi.mock("../../db/database", async () => ({
  ...await vi.importActual<typeof import("../../db/database")>("../../db/database"),
  getDB: async()=>current.getStore()!,
  getDeviceId: async()=>current.getStore()!.name,
  ensureNoTransaction:async()=>{},
}));
vi.mock("../sync-files",()=>({syncFiles:async()=>({filesUploaded:0,filesDownloaded:0,filesUploadFailed:0,filesDownloadFailed:0})}));
const sync=(r:Remote,d:Replica,force=false)=>current.run(d,()=>runPerBookSync(r.backend(),undefined,{receiveOnly:force,forceApply:force}));
const index="/readany/sync/index.json";
const book="/readany/sync/books/book.json";
const empty=()=>({schemaVersion:2,books:{},threads:{},updatedAt:0});
describe("V2 diagnostic: passing means the stated defect was observed",()=>{
  it("concurrent fresh index reads lose one of two book references",async()=>{
    const a=await replica("A"),b=await replica("B"),r=new Remote();
    a.seed("one");b.seed("two");r.files.set(index,empty());
    const wait=barrier(2);let reads=0;
    r.onRead=async path=>{if(path===index && ++reads>2)await wait()};
    const both=await Promise.all([sync(r,a),sync(r,b)]);
    expect(both.every(x=>x.success)).toBe(true);
    expect([...r.files.keys()].filter(x=>x.includes("/sync/books/"))).toHaveLength(2);
    expect(Object.keys((r.files.get(index) as ReturnType<typeof empty>).books)).toHaveLength(1);
  });
  it("concurrent same-book read/merge/write drops an independent note",async()=>{
    const a=await replica("A"),b=await replica("B"),r=new Remote();
    for(const d of [a,b]){d.seed();d.note(d.name,d.name,102)}
    r.files.set(index,empty());
    const wait=barrier(2);r.onRead=async path=>{if(path===book)await wait()};
    expect((await Promise.all([sync(r,a),sync(r,b)])).every(x=>x.success)).toBe(true);
    expect((r.files.get(book) as {notes:unknown[]}).notes).toHaveLength(1);
  });
  it("failure before index PUT strands a committed book invisible to a fresh reader",async()=>{
    const a=await replica("A"),b=await replica("B"),r=new Remote();a.seed();r.files.set(index,empty());
    r.onWrite=async path=>{if(path===index)throw Error("cut before index")};
    expect((await sync(r,a)).success).toBe(false);expect(r.files.has(book)).toBe(true);
    expect((await sync(r,b,true)).success).toBe(true);expect(b.rows("select id from books")).toHaveLength(0);
  });
  it("clock skew, equal timestamps and forced download have different failure modes",async()=>{
    const a=await replica("A"),b=await replica("B"),r=new Remote();a.seed("book",0.85,1000);b.seed("book",0.42,1000);
    await sync(r,a);await sync(r,b);
    expect(b.rows("select progress from books")[0].progress).toBe(0.42);
    b.location(0.42,301000);await sync(r,b);await sync(r,a);
    expect(a.rows("select progress from books")[0].progress).toBe(0.42);
    a.location(0.97,401000);await sync(r,a,true);
    expect(a.rows("select progress from books")[0].progress).toBe(0.42);
  });
  it("stale row is reinserted when a faster device timestamp defeats a tombstone",async()=>{
    const a=await replica("A"),b=await replica("B"),r=new Remote();
    a.seed();a.note("n","old",301000);await sync(r,a);await sync(r,b);
    b.remove("notes","n",120);b.location(0.5,302000);await sync(r,b);
    a.location(0.65,303000);await sync(r,a);await sync(r,b);
    expect(b.rows("select content from notes")).toEqual([{content:"old"}]);
  });
  it("book upload failure can still report success and advance the local sync mark",async()=>{
    const a=await replica("A"),r=new Remote();a.seed();r.files.set(index,empty());
    r.onWrite=async path=>{if(path===book)throw Error("offline")};
    expect((await sync(r,a)).success).toBe(true);expect(r.files.has(book)).toBe(false);
    expect(a.rows("select * from sync_metadata where key like '%last_sync%'").length).toBeGreaterThan(0);
  });
});
