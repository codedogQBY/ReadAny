import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { closeDB, initDatabase } from "../../db/db-core";
import { setPlatformService, type IDatabase, type IPlatformService } from "../../services/platform";
import type { ISyncBackend } from "../sync-backend";

export class Replica implements IDatabase {
  raw = new DatabaseSync(":memory:");
  constructor(public readonly name: string) {}
  async execute(sql: string, values: unknown[] = []) {
    this.raw.prepare(sql).run(...values as SQLInputValue[]);
  }
  async select<T>(sql: string, values: unknown[] = []): Promise<T[]> {
    return this.raw.prepare(sql).all(...values as SQLInputValue[]) as T[];
  }
  async close() {} // the harness owns the connection across simulated restarts
  rows(sql: string) { return this.raw.prepare(sql).all(); }
  seed(id = "book", progress = 0.28, stamp = 100) {
    this.raw.prepare("INSERT INTO books(id,title,file_path,added_at,updated_at,progress,current_cfi) VALUES(?,?,?,1,?,?,?)")
      .run(id, id, "books/"+id+".epub", stamp, progress, "cfi-"+progress);
  }
  note(id: string, body: string, stamp: number) {
    this.raw.prepare("INSERT INTO notes(id,book_id,content,created_at,updated_at) VALUES(?,'book',?,1,?) ON CONFLICT(id) DO UPDATE SET content=excluded.content,updated_at=excluded.updated_at")
      .run(id,body,stamp);
  }
  location(n: number, stamp: number) {
    this.raw.prepare("UPDATE books SET progress=?,current_cfi=?,updated_at=? WHERE id='book'").run(n,"cfi-"+n,stamp);
  }
  remove(table: "bookmarks"|"notes", id: string, stamp: number) {
    this.raw.prepare("INSERT OR REPLACE INTO sync_tombstones VALUES (?,?,?,?,'book')").run(id,table,stamp,this.name);
    this.raw.prepare("DELETE FROM "+table+" WHERE id=?").run(id);
  }
}
const localByDb = new WeakMap<Replica, Replica>();

export async function replica(name: string) {
  const db = new Replica(name);
  const local = new Replica(name+"-local");
  localByDb.set(db, local);
  await closeDB();
  setPlatformService({
    isDesktop: true, getAppDataDir: async()=>"/test", joinPath:(...s:string[])=>s.join("/"),
    exists:async()=>false,kvGetItem:async()=>name,kvSetItem:async()=>{},
    loadDatabase: async(path:string)=>path.includes("_local") ? local : db,
  } as unknown as IPlatformService);
  await initDatabase();
  await closeDB();
  return db;
}

/** Make db the active platform database so real db-core helpers use it. */
export async function activate(db: Replica) {
  const local = localByDb.get(db) ?? new Replica(db.name+"-local");
  localByDb.set(db, local);
  setPlatformService({
    isDesktop: true, getAppDataDir: async()=>"/test", joinPath:(...s:string[])=>s.join("/"),
    exists:async()=>false,
    kvGetItem:async(key:string)=>key==="sync_device_id" ? db.name : null,
    kvSetItem:async()=>{},
    loadDatabase: async(path:string)=>path.includes("_local") ? local : db,
  } as unknown as IPlatformService);
  await closeDB();
}

export class Remote {
  files = new Map<string,unknown>();
  onRead = async (_path:string) => {};
  onWrite = async (_path:string) => {};
  onMoved = async () => {};
  backend(): ISyncBackend {
    return {
      type: "webdav",
      ensureDirectory: async()=>{},
      getJSON: async (path:string) => {
        const copy = structuredClone(this.files.get(path) ?? null);
        await this.onRead(path);
        return copy;
      },
      putJSON: async (path:string, data:unknown) => {
        await this.onWrite(path);
        this.files.set(path,structuredClone(data));
      },
      listDir: async (dir:string) => [...this.files.keys()].filter(p=>p.startsWith(dir+"/")&&!p.slice(dir.length+1).includes("/"))
        .map(p=>({path:p,name:p.split("/").pop(),isDirectory:false})),
      move: async (src:string,dst:string) => {
        if(this.files.has(dst)||!this.files.has(src)) throw Error("MOVE precondition");
        this.files.set(dst,this.files.get(src));this.files.delete(src);
        await this.onMoved();
      },
    } as unknown as ISyncBackend;
  }
}
export function barrier(count: number) {
  let go!:()=>void;
  const waiting = new Promise<void>(resolve=>{go=resolve});
  return async () => { if (--count===0) go(); await waiting; };
}
