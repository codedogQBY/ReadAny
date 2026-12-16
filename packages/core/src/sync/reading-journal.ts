/**
 * Opt-in laboratory transport for reading metadata. Never run against a v2
 * library. A single completed DAV MOVE publishes an immutable changeset.
 * Device clocks are metadata only. Parents identify exactly the versions
 * visible to the editor, not the versions seen on its next connection.
 */
import type { IDatabase } from "../services/platform";
import { generateId } from "../utils/generate-id";
import { runSerializedDbTask } from "../db/write-retry";
import { upsertRecord } from "./simple-sync";
import type { ISyncBackend } from "./sync-backend";

const tables = ["book_groups","tags","books","highlights","notes","bookmarks","book_tags"] as const;
const parts = [...tables,"position","membership","labels"] as const;
type Part = typeof parts[number];
type Row = Record<string, unknown>;
type Value = {part:Part; id:string; row:Row|null; deletedAt?:number; bookId?:string};
type Change = Value & {parents:string[]};
type Batch = {version:1; id:string; changes:Change[]};
type Cell = {value:Value; heads:string[]};
type State = {cells:Record<string,Cell>; seen:string[]; pending?:Batch};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const dir = "/readany/sync/reading-journal-v1";
const key = (v: Pick<Value,"part"|"id">) => v.part+":"+v.id;
const json = (x:unknown) => JSON.stringify(x,(_k,v)=>
  v && typeof v==="object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v);
const same = (a:unknown,b:unknown)=>json(a)===json(b);
const metaKey = "reading-journal-v1";

async function snapshot(db:IDatabase) {
  const result: Record<string,Value> = {};
  function add(v:Value){result[key(v)]=v;}
  for(const part of tables){
    for(const row of await db.select<Row>("SELECT * FROM "+part+" ORDER BY id")){
      const id=String(row.id);
      if(part==="books"){
        const {progress,current_cfi,group_id,tags}=row;
        add({part:"position",id,row:{progress,current_cfi}});
        add({part:"membership",id,row:{group_id}});
        add({part:"labels",id,row:{tags}});
        for(const col of ["progress","current_cfi","group_id","tags","sync_status",
          "is_vectorized","vectorize_progress","last_opened_at","updated_at","sync_version","last_modified_by"])
          delete row[col];
      }
      add({part,id,row});
    }
  }
  for(const r of await db.select<Row>("SELECT * FROM sync_tombstones")){
    const part=r.table_name as typeof tables[number];
    if(!tables.includes(part))continue;
    const id=String(r.id);
    if(part==="books")throw Error("Hard book deletion requires separate review");
    add({part,id,row:null,deletedAt:Number(r.deleted_at),bookId:String(r.book_id??"")});
  }
  return result;
}

function validate(batch:Batch|null,id:string): asserts batch is Batch {
  if (!batch || batch.version!==1 || batch.id!==id || !uuid.test(id) || !Array.isArray(batch.changes))
    throw Error("Missing or malformed changeset "+id);
  const seen = new Set<string>();
  for(const c of batch.changes){
    if(!parts.includes(c.part)||typeof c.id!=="string"||!c.id||seen.has(key(c))||
       !Array.isArray(c.parents)||c.parents.some(p=>!uuid.test(p)||p===id)||
       (c.row===null ? !Number.isFinite(c.deletedAt)||["books","position","membership","labels"].includes(c.part) :
        !c.row || typeof c.row!=="object" || Array.isArray(c.row) ||
        (tables.some(t=>t===c.part)&&c.row.id!==c.id)))
      throw Error("Invalid change in "+id);
    if(c.part==="position" && (!Number.isFinite(c.row?.progress)||Number(c.row?.progress)<0||Number(c.row?.progress)>1))
      throw Error("Invalid position");
    seen.add(key(c));
  }
}

function resolve(batches:Batch[]){
  const history=new Map<string,Map<string,Change>>();
  for(const batch of batches){
    for(const c of batch.changes){
      const k=key(c);
      if(!history.has(k))history.set(k,new Map());
      history.get(k)!.set(batch.id,c);
    }
  }
  const cells:Record<string,Cell>={};
  const conflicts:Value[]=[];
  for(const [k,revs] of history){
    const heads=new Set(revs.keys());
    for(const c of revs.values()){
      for(const p of c.parents){
        if(!revs.has(p))throw Error("Missing causal parent, retry");
        heads.delete(p);
      }
    }
    if(!heads.size)throw Error("Invalid revision history");
    // Concurrent positions prefer the further location. A deliberate rewind
    // after observing an earlier revision supersedes it by parentage.
    const ids=[...heads].sort((a,b)=>{
      const l=revs.get(a)!,r=revs.get(b)!;
      const deleted=Number(r.row===null)-Number(l.row===null);
      if(deleted)return deleted;
      if(l.part==="position"){
        const diff=Number(r.row?.progress)-Number(l.row?.progress);
        if(diff)return diff;
      }
      if(l.part==="membership"){
        // An unset default on a device that never saw the assignment must not
        // erase the relation; a deliberate clear is a child and still wins.
        const diff=Number(r.row?.group_id!=null)-Number(l.row?.group_id!=null);
        if(diff)return diff;
      }
      return a<b?-1:a>b?1:0;
    });
    const {parents:_,...picked}=revs.get(ids[0])!;
    let winner=picked;
    if(winner.part==="labels" && winner.row && ids.length>1){
      const merged=new Set<string>();
      let valid=true;
      for(const id of ids){
        const rev=revs.get(id)!;
        if(!rev.row)continue;
        try{
          const tags=JSON.parse(String(rev.row.tags??"[]"));
          if(!Array.isArray(tags)){valid=false;break;}
          for(const t of tags)if(typeof t==="string")merged.add(t);
        }catch{valid=false;break;}
      }
      if(valid)winner={...winner,row:{...winner.row,tags:JSON.stringify([...merged].sort())}};
    }
    cells[k]={value:winner,heads:ids};
    if(winner.part==="notes" && winner.row){
      const bodies=new Set([json(winner.row)]);
      for(const rev of ids.slice(1)){
        const item=revs.get(rev)!;
        if(!item.row||bodies.has(json(item.row)))continue;
        bodies.add(json(item.row));
        const id=item.id+"-conflict-"+rev;
        conflicts.push({part:"notes",id,row:{...item.row,id,title:"[Conflict] "+(item.row.title??"")}});
      }
    }
  }
  // Promote a conflict to an independent note on the next push. Explicit
  // edits and tombstones for an existing copy always outrank this projection.
  for(const v of conflicts)cells[key(v)]??={value:v,heads:[]};
  return cells;
}

async function transaction<T>(db:IDatabase,fn:()=>Promise<T>){
  return runSerializedDbTask(async()=>{
    await db.execute("BEGIN IMMEDIATE");
    try{const answer=await fn();await db.execute("COMMIT");return answer;}
    catch(e){await db.execute("ROLLBACK");throw e;}
  });
}

async function apply(db:IDatabase, cells:Record<string,Cell>, local:Record<string,Value>){
  const values=Object.values(cells).map(c=>c.value);
  for(const part of tables){
    for(const v of values.filter(x=>x.part===part && x.row)){
      if(same(local[key(v)],v))continue;
      if(part==="books"&&local[key(v)]){
        // Do not replace device-local file status or a local absolute path.
        const preserved=(await db.select<Row>("SELECT * FROM books WHERE id=?",[v.id]))[0];
        await upsertRecord(db,part,{...preserved,...v.row},"id");
        await db.execute("UPDATE books SET sync_status=?, file_path=? WHERE id=?",
          [preserved.sync_status,preserved.file_path,v.id]);
      }else await upsertRecord(db,part,v.row!,"id");
    }
  }
  for(const v of values){
    if(!v.row)continue;
    if(v.part==="position"){
      await db.execute("UPDATE books SET progress=?,current_cfi=? WHERE id=?",
        [v.row.progress,v.row.current_cfi??null,v.id]);
    }else if(v.part==="membership"){
      const gid=v.row.group_id;
      const group=gid?cells["book_groups:"+gid]:undefined;
      if(gid&&!group)throw Error("Missing group, refusing a partial import");
      await db.execute("UPDATE books SET group_id=? WHERE id=?",[group?.value.row?gid:null,v.id]);
    }else if(v.part==="labels"){
      await db.execute("UPDATE books SET tags=? WHERE id=?",[v.row.tags,v.id]);
    }
  }
  for(const v of values.filter(v=>!v.row)){
    // validate() restricts table names. Record the tombstone even if this
    // device has never downloaded the row it deletes.
    await db.execute("DELETE FROM "+v.part+" WHERE id=?",[v.id]);
    await db.execute("INSERT OR REPLACE INTO sync_tombstones(id,table_name,deleted_at,device_id,book_id) VALUES(?,?,?,?,?)",
      [v.id,v.part,v.deletedAt,"journal",v.bookId||null]);
  }
}

async function publish(remote:ISyncBackend,batch:Batch){
  const target=dir+"/"+batch.id+".json";
  const existing=await remote.getJSON<Batch>(target);
  if(!existing){
    const temp=dir+"/"+batch.id+".part";
    await remote.putJSON(temp,batch);
    if(!same(await remote.getJSON(temp),batch))throw Error("Staging readback mismatch");
    await remote.move(temp,target);
  }
  if(!same(existing??await remote.getJSON(target),batch))throw Error("Commit readback mismatch");
}

const busy=new WeakSet<IDatabase>();
export async function syncReadingJournal(db:IDatabase,remote:ISyncBackend,scope:string,receiveOnly=false){
  if(!/^qa-[a-f0-9]{8}$/.test(scope)||remote.type!=="webdav")throw Error("QA WebDAV scope required");
  if(busy.has(db))throw Error("Sync already running");
  busy.add(db);
  try{
    const save=(state:State)=>db.execute("INSERT OR REPLACE INTO sync_metadata(key,value) VALUES(?,?)",
      [metaKey,json({scope,state})]);
    const stored=(await db.select<{value:string}>("SELECT value FROM sync_metadata WHERE key=?",[metaKey]))[0];
    const data=stored?JSON.parse(stored.value):{scope,state:{cells:{},seen:[]}};
    if(data.scope!==scope)throw Error("Different library; use a fresh database");
    const state:State=data.state;
    await remote.ensureDirectory?.(dir);
    const before=await snapshot(db);
    // Keep the exact ID and batch across crashes, including an ambiguous
    // MOVE response. New edits made during an outage become its children.
    async function flush(){
      const batch=state.pending!;
      validate(batch,batch.id);
      await publish(remote,batch);
      for(const {parents:_,...value} of batch.changes)
        state.cells[key(value)]={value,heads:[batch.id]};
      state.seen.push(batch.id);
      delete state.pending;
      await save(state);
    }
    if(state.pending){
      if(receiveOnly)throw Error("Pending edits, run bidirectional sync first");
      await flush();
    }
    async function readRemote(){
      const files=await remote.listDir(dir);
      const ids=files.filter(f=>!f.isDirectory&&f.name.endsWith(".json")).map(f=>f.name.slice(0,-5)).sort();
      if(state.seen.some(id=>!ids.includes(id)))throw Error("Incomplete remote listing, retry");
      const batches:Batch[]=[];
      for(const id of ids){
        if(!uuid.test(id))throw Error("Unknown journal filename");
        const batch=await remote.getJSON<Batch>(dir+"/"+id+".json");
        validate(batch,id);
        batches.push(batch);
      }
      return {ids,cells:resolve(batches)};
    }
    // Pull first so a device joining an existing journal adopts identical
    // revisions instead of forking duplicate roots beside them.
    const remoteNow=await readRemote();
    const changes:Change[]=[];
    for(const [k,v] of Object.entries(before)){
      const old=state.cells[k];
      if(old){
        if(old.value.row===null&&v.row)continue;
        if(!same(v,old.value)||!old.heads.length)
          changes.push({...v,parents:old.heads});
        continue;
      }
      const existing=remoteNow.cells[k];
      if(!existing){changes.push({...v,parents:[]});continue;}
      if(existing.value.row===null){
        // A stale row must not be re-uploaded against a known tombstone.
        if(v.row)continue;
        if(!same(v,existing.value))changes.push({...v,parents:existing.heads});
        continue;
      }
      if(v.row===null){changes.push({...v,parents:existing.heads});continue;}
      if(same(v,existing.value))continue;
      // With no recorded state this device's view is concurrent with the
      // journal, never a causal successor of it.
      changes.push({...v,parents:[]});
    }
    if(changes.length){
      if(receiveOnly)throw Error("Local edits, refusing destructive download");
      state.pending={version:1,id:generateId(),changes};
      await save(state);
      await flush();
    }
    const {ids,cells}=await readRemote();
    await transaction(db,async()=>{
      if(!same(before,await snapshot(db)))throw Error("Local edits during sync, retry");
      await apply(db,cells,before);
      const actual=await snapshot(db);
      for(const [k,cell] of Object.entries(cells)){
        if(!actual[k])throw Error("Missing row after merge: "+k);
        cell.value=actual[k];
      }
      await save({cells,seen:ids});
    });
    return {published:changes.length,commits:ids.length};
  }finally{busy.delete(db);}
}

