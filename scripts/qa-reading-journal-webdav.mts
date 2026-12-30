// Stage 3 QA harness: exercises Reading Journal against the real SFTPGo WebDAV
// at sync.xins.dev using only a unique /readany/qa-reading-journal-<run>/ tree.
// The WebDAV secret is read from stdin and never written to stdout or disk.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { fileURLToPath } from "node:url";
import * as dbApi from "../packages/core/src/db/database.ts";
import { closeDB, initDatabase } from "../packages/core/src/db/db-core.ts";
import {
  type FetchOptions,
  type IDatabase,
  type IPlatformService,
  setPlatformService,
} from "../packages/core/src/services/platform.ts";
import { READING_JOURNAL_DIR, READING_JOURNAL_SCOPE_PATTERN } from "../packages/core/src/sync/reading-journal-policy.ts";
import { syncReadingJournal } from "../packages/core/src/sync/reading-journal.ts";
import { runReadingJournalSync } from "../packages/core/src/sync/reading-journal-sync.ts";
import type { ISyncBackend } from "../packages/core/src/sync/sync-backend.ts";
import { WebDavBackend } from "../packages/core/src/sync/webdav-backend.ts";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(SCRIPT_PATH), "..");
const URL_BASE = "https://sync.xins.dev";
const USERNAME = "readany-sync";
const require = createRequire(import.meta.url);
const TSX_CLI = path.join(path.dirname(require.resolve("tsx/package.json")), "dist", "cli.mjs");

let SECRET = "";
let BASE_ROOT = "";
function sanitize(text: string): string {
  return SECRET ? text.split(SECRET).join("***") : text;
}
function fmt(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
function out(...parts: unknown[]): void {
  const line = sanitize(parts.map(fmt).join(" ")) + "\n";
  fs.writeSync(1, line);
}
console.log = () => {};
console.warn = (...args: unknown[]) => out("WARN", ...args.slice(0, 3));
console.error = (...args: unknown[]) => out("ERROR", ...args.slice(0, 3));

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8").trim();
}

function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}
function shortPath(p: string): string {
  return BASE_ROOT && p.includes(BASE_ROOT) ? p.slice(p.indexOf(BASE_ROOT) + BASE_ROOT.length) || "/" : p;
}

interface ReqRecord {
  method: string;
  path: string;
  status: number;
  ms: number;
  cfRay: string | null;
  op: string;
  error?: string;
}
interface OpState {
  name: string;
  requests: ReqRecord[];
}
let currentOp: OpState | null = null;
const allRequests: ReqRecord[] = [];
function trackRequest(rec: ReqRecord): void {
  allRequests.push(rec);
  if (currentOp) currentOp.requests.push(rec);
}
function startOp(name: string) {
  const op: OpState = { name, requests: [] };
  currentOp = op;
  return {
    name,
    t0: performance.now(),
    cpu0: process.cpuUsage(),
    mem0: process.memoryUsage(),
  };
}
function endOp(m: ReturnType<typeof startOp>, extra: Record<string, unknown> = {}) {
  const requests = currentOp?.requests ?? [];
  const methods: Record<string, number> = {};
  const statuses: Record<string, number> = {};
  for (const r of requests) {
    methods[r.method] = (methods[r.method] ?? 0) + 1;
    statuses[String(r.status)] = (statuses[String(r.status)] ?? 0) + 1;
  }
  const cpu = process.cpuUsage(m.cpu0);
  const mem = process.memoryUsage();
  currentOp = null;
  return {
    name: m.name,
    durationMs: Math.round(performance.now() - m.t0),
    requests: requests.length,
    methods,
    statuses,
    cpuUserMs: Math.round(cpu.user / 1000),
    cpuSystemMs: Math.round(cpu.system / 1000),
    rssBeforeMB: Number((m.mem0.rss / 1048576).toFixed(1)),
    rssAfterMB: Number((mem.rss / 1048576).toFixed(1)),
    heapUsedBeforeMB: Number((m.mem0.heapUsed / 1048576).toFixed(1)),
    heapUsedAfterMB: Number((mem.heapUsed / 1048576).toFixed(1)),
    ...extra,
  };
}

function guardPath(method: string, pathname: string): void {
  const decoded = decodeURIComponent(pathname).replace(/\/{2,}/g, "/");
  const base = `/${BASE_ROOT}`;
  if (decoded === base || decoded === `${base}/` || decoded.startsWith(`${base}/`)) return;
  // WebDavClient.ensureDirectory probes these ancestors read-only.
  if (method === "PROPFIND" && (decoded === "/" || decoded === "/readany" || decoded === "/readany/")) {
    return;
  }
  throw new Error(`Refusing ${method} outside QA root: ${decoded}`);
}

async function platformFetch(url: string, options: FetchOptions = {}): Promise<Response> {
  const method = String(options.method ?? "GET").toUpperCase();
  const parsed = new URL(url);
  guardPath(method, parsed.pathname);
  const t0 = performance.now();
  const {
    allowInsecure: _allowInsecure,
    timeoutMs,
    responseType: _responseType,
    onDownloadProgress: _onDownloadProgress,
    ...rest
  } = options as FetchOptions & Record<string, unknown>;
  const init: RequestInit = {
    method,
    headers: rest.headers as HeadersInit,
    body: rest.body as BodyInit | undefined,
    redirect: "error",
  };
  if (timeoutMs) init.signal = AbortSignal.timeout(Number(timeoutMs));
  else if (rest.signal) init.signal = rest.signal as AbortSignal;
  try {
    const resp = await fetch(url, init);
    trackRequest({
      method,
      path: parsed.pathname,
      status: resp.status,
      ms: Math.round(performance.now() - t0),
      cfRay: resp.headers.get("cf-ray"),
      op: currentOp?.name ?? "-",
    });
    return resp;
  } catch (error) {
    trackRequest({
      method,
      path: parsed.pathname,
      status: 0,
      ms: Math.round(performance.now() - t0),
      cfRay: null,
      op: currentOp?.name ?? "-",
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

class SqlDb implements IDatabase {
  private conn: DatabaseSync | null = null;
  private readonly persistent: boolean;
  constructor(private readonly filePath: string) {
    this.persistent = filePath !== ":memory:";
    this.conn = new DatabaseSync(filePath);
  }
  private get db(): DatabaseSync {
    if (!this.conn) this.conn = new DatabaseSync(this.filePath);
    return this.conn;
  }
  async execute(sql: string, values: unknown[] = []): Promise<void> {
    this.db.prepare(sql).run(...(values as SQLInputValue[]));
  }
  async select<T>(sql: string, values: unknown[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...(values as SQLInputValue[])) as unknown as T[];
  }
  async close(): Promise<void> {
    if (!this.persistent) return;
    if (this.conn) {
      try {
        this.conn.close();
      } catch {
        // ignore close failures during teardown
      }
      this.conn = null;
    }
  }
}

class Device {
  db: SqlDb;
  local: SqlDb;
  kv = new Map<string, string>();
  constructor(
    public readonly name: string,
    options: { file?: string } = {},
  ) {
    this.db = new SqlDb(options.file ?? ":memory:");
    this.local = new SqlDb(":memory:");
    this.kv.set("sync_device_id", name);
  }
}

let activeDevice: Device | null = null;

function installPlatform(): void {
  const platform = {
    platformType: "desktop",
    isDesktop: true,
    isMobile: false,
    getAppDataDir: async () => "/qa-stage3",
    getDataDir: async () => "/qa-stage3",
    joinPath: async (...parts: string[]) => parts.join("/"),
    exists: async () => false,
    getLocale: async () => "en-US",
    readTextFile: async () => "",
    writeTextFile: async () => {},
    ensureDir: async () => {},
    mkdir: async () => {},
    removeFile: async () => {},
    loadDatabase: async (p: string) =>
      p.includes("_local") ? activeDevice!.local : activeDevice!.db,
    kvGetItem: async (key: string) => activeDevice!.kv.get(key) ?? null,
    kvSetItem: async (key: string, value: string) => {
      activeDevice!.kv.set(key, value);
    },
    kvRemoveItem: async (key: string) => {
      activeDevice!.kv.delete(key);
    },
    kvGetAllKeys: async () => [...activeDevice!.kv.keys()],
    fetch: platformFetch,
  };
  setPlatformService(platform as unknown as IPlatformService);
}

async function useDevice(device: Device): Promise<void> {
  activeDevice = device;
  await closeDB();
}

async function createDevice(name: string, options: { file?: string } = {}): Promise<Device> {
  const device = new Device(name, options);
  activeDevice = device;
  await closeDB();
  await initDatabase();
  await closeDB();
  return device;
}

function authHeader(): string {
  return `Basic ${Buffer.from(`${USERNAME}:${SECRET}`, "utf8").toString("base64")}`;
}

async function dav(
  method: string,
  requestPath: string,
  options: { body?: string | Uint8Array; headers?: Record<string, string>; label?: string } = {},
): Promise<Response> {
  guardPath(method, requestPath);
  const encoded = requestPath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  const headers: Record<string, string> = {
    Authorization: authHeader(),
    ...(options.headers ?? {}),
  };
  const t0 = performance.now();
  try {
    const resp = await fetch(URL_BASE + encoded, {
      method,
      headers,
      body: options.body as BodyInit | undefined,
      redirect: "error",
      signal: AbortSignal.timeout(60000),
    });
    const rec: ReqRecord = {
      method,
      path: decodeURIComponent(requestPath),
      status: resp.status,
      ms: Math.round(performance.now() - t0),
      cfRay: resp.headers.get("cf-ray"),
      op: currentOp?.name ?? "raw",
    };
    trackRequest(rec);
    if (options.label) {
      out("DAV", method, shortPath(requestPath), resp.status, `${rec.ms}ms`, options.label);
    }
    return resp;
  } catch (error) {
    const rec: ReqRecord = {
      method,
      path: decodeURIComponent(requestPath),
      status: 0,
      ms: Math.round(performance.now() - t0),
      cfRay: null,
      op: currentOp?.name ?? "raw",
      error: error instanceof Error ? error.message : String(error),
    };
    trackRequest(rec);
    if (options.label) out("DAV", method, shortPath(requestPath), "ERR", options.label);
    throw error;
  }
}

async function rawGet(requestPath: string, label?: string): Promise<Uint8Array> {
  const resp = await dav("GET", requestPath, { label });
  assert.equal(resp.status, 200, `GET ${shortPath(requestPath)} expected 200, got ${resp.status}`);
  return new Uint8Array(await resp.arrayBuffer());
}

const PROPFIND_BODY =
  '<?xml version="1.0"?><D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/><D:getcontentlength/><D:getlastmodified/><D:etag/></D:prop></D:propfind>';

async function ensureDirPath(dirPath: string): Promise<void> {
  const segments = dirPath.split("/").filter(Boolean);
  let current = "";
  for (let i = 0; i < segments.length; i++) {
    current += `/${segments[i]}`;
    if (i === 0) continue; // /readany already exists and is outside this run's root
    const probe = await dav("PROPFIND", `${current}/`, {
      headers: { Depth: "0" },
      body: PROPFIND_BODY,
    });
    if (probe.status === 207) continue;
    const resp = await dav("MKCOL", `${current}/`);
    assert.ok([201, 405].includes(resp.status), `MKCOL ${shortPath(current)} -> ${resp.status}`);
  }
}

function makeConfig(remoteRoot: string) {
  return {
    type: "webdav" as const,
    url: URL_BASE,
    username: USERNAME,
    remoteRoot,
    allowInsecure: false,
    autoSync: false,
    concurrency: 2,
    syncIntervalMins: 30,
    wifiOnly: false,
    notifyOnComplete: false,
  };
}

function backendFor(remoteRoot: string): WebDavBackend {
  return new WebDavBackend(makeConfig(remoteRoot), SECRET);
}

function wrapBackend(
  inner: ISyncBackend,
  overrides: Record<string, unknown>,
): ISyncBackend {
  return new Proxy(inner, {
    get(target, prop) {
      if (Object.prototype.hasOwnProperty.call(overrides, prop)) return overrides[prop as string];
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as ISyncBackend;
}

function makeBook(id: string, title: string, progress = 0.28, currentCfi = "cfi-0.28", groupId?: string, tags = ["demo"]) {
  return {
    id,
    filePath: `books/${id}.epub`,
    format: "epub" as const,
    meta: { title, author: "Stage3", publisher: "QA" },
    groupId,
    addedAt: 1,
    updatedAt: 1,
    progress,
    currentCfi,
    isVectorized: false,
    vectorizeProgress: 0,
    tags,
    syncStatus: "local" as const,
  };
}

async function seedFullLibrary(device: Device, bookId = "book-1"): Promise<void> {
  await useDevice(device);
  await dbApi.insertGroup({ id: "g1", name: "Fiction" });
  await dbApi.insertBook(makeBook(bookId, "Stage3 Book", 0.28, "cfi-28", "g1", ["demo", "qa"]));
  await dbApi.insertHighlight({
    id: "h1",
    bookId,
    cfi: "cfi-h1",
    text: "Underlined words",
    color: "yellow",
    note: "highlight-note",
    chapterTitle: "Chapter 1",
    createdAt: 10,
    updatedAt: 10,
  });
  await dbApi.insertNote({
    id: "n1",
    bookId,
    highlightId: "h1",
    cfi: "cfi-n1",
    title: "Note 1",
    content: "hello-from-A",
    chapterTitle: "Chapter 1",
    tags: ["tag-a"],
    createdAt: 10,
    updatedAt: 10,
  });
  await dbApi.insertBookmark({
    id: "bm1",
    bookId,
    cfi: "cfi-bm1",
    label: "mark-1",
    chapterTitle: "Chapter 1",
    createdAt: 10,
  });
}

async function addNote(device: Device, id: string, bookId: string, content: string, extra: Record<string, unknown> = {}) {
  await useDevice(device);
  await dbApi.insertNote({
    id,
    bookId,
    title: extra.title !== undefined ? String(extra.title) : id,
    content,
    cfi: `cfi-${id}`,
    tags: ["stage3"],
    createdAt: 100,
    updatedAt: 100,
  });
}

async function journalFiles(backend: ISyncBackend) {
  const files = await backend.listDir(READING_JOURNAL_DIR);
  return files
    .filter((f) => !f.isDirectory)
    .map((f) => ({ name: f.name, size: f.size }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function readJournalState(device: Device) {
  const rows = await device.db.select<{ value: string }>(
    "SELECT value FROM sync_metadata WHERE key = 'reading-journal-v1'",
  );
  return rows[0] ? JSON.parse(rows[0].value) : null;
}

function newScope(): string {
  return `qa-${randomBytes(4).toString("hex")}`;
}

function makeBarrier(count: number) {
  let remaining = count;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return async () => {
    if (--remaining === 0) release();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("stage3 barrier timeout")), 30000);
      timer.unref?.();
    });
    try {
      await Promise.race([gate, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
}

const scenarioResults: Array<{ name: string; status: "PASS" | "FAIL"; ms: number; error?: string; metrics?: unknown }> = [];
async function scenario(name: string, fn: () => Promise<unknown>): Promise<void> {
  out("=== TEST", name, "START", new Date().toISOString());
  const t0 = performance.now();
  try {
    const metrics = await fn();
    const ms = Math.round(performance.now() - t0);
    scenarioResults.push({ name, status: "PASS", ms, metrics });
    out("=== PASS", name, `${ms}ms`, metrics ? fmt(metrics) : "");
  } catch (error) {
    const ms = Math.round(performance.now() - t0);
    const message = error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error);
    scenarioResults.push({ name, status: "FAIL", ms, error: message });
    out("=== FAIL", name, `${ms}ms`, message);
  }
}

async function protocolScenario() {
  const root = `${BASE_ROOT}/protocol`;
  const dir = `/${root}/`;
  const m = startOp("protocol");
  let resp = await dav("MKCOL", dir, { label: "MKCOL new collection" });
  assert.equal(resp.status, 201, `MKCOL expected 201 got ${resp.status}`);
  resp = await dav("PROPFIND", dir, {
    headers: { Depth: "1" },
    body: PROPFIND_BODY,
    label: "PROPFIND Depth 1",
  });
  assert.equal(resp.status, 207);
  const xml = await resp.text();
  assert.ok(xml.includes("protocol"), "PROPFIND response should describe collection");

  const draftPath = `${dir}draft-${randomUUID().slice(0, 8)}.part`;
  const payload = Buffer.from(JSON.stringify({ stage3: true, nonce: randomUUID(), bytes: "x".repeat(2048) }));
  const payloadHash = sha256(payload);
  resp = await dav("PUT", draftPath, {
    body: payload,
    headers: { "Content-Type": "application/json" },
    label: "PUT .part",
  });
  assert.equal(resp.status, 201, `PUT expected 201 got ${resp.status}`);

  let bytes = await rawGet(draftPath);
  assert.equal(sha256(bytes), payloadHash, "GET readback SHA-256 mismatch");

  const finalPath = draftPath.replace(/\.part$/, ".json");
  resp = await dav("MOVE", draftPath, {
    headers: { Destination: URL_BASE + finalPath, Overwrite: "F" },
    label: "MOVE publish",
  });
  assert.ok([201, 204].includes(resp.status), `MOVE expected 201/204 got ${resp.status}`);
  resp = await dav("GET", draftPath, { label: "GET old draft after MOVE" });
  assert.equal(resp.status, 404);
  bytes = await rawGet(finalPath);
  assert.equal(sha256(bytes), payloadHash, "MOVE target SHA-256 mismatch");

  const duplicateDraft = `${dir}duplicate-${randomUUID().slice(0, 8)}.part`;
  const duplicatePayload = Buffer.from(JSON.stringify({ duplicate: true }));
  resp = await dav("PUT", duplicateDraft, { body: duplicatePayload, label: "PUT duplicate .part" });
  assert.equal(resp.status, 201);
  resp = await dav("MOVE", duplicateDraft, {
    headers: { Destination: URL_BASE + finalPath, Overwrite: "F" },
    label: "MOVE over existing (Overwrite F)",
  });
  const duplicateMoveStatus = resp.status;
  assert.ok(![200, 201, 204].includes(duplicateMoveStatus), `duplicate MOVE should be refused, got ${duplicateMoveStatus}`);
  bytes = await rawGet(finalPath);
  assert.equal(sha256(bytes), payloadHash, "duplicate submit changed target content");
  resp = await dav("DELETE", duplicateDraft, { label: "DELETE duplicate draft" });
  assert.ok([200, 204, 404].includes(resp.status));

  const [readA, readB] = await Promise.all([rawGet(finalPath), rawGet(finalPath)]);
  assert.equal(sha256(readA), payloadHash);
  assert.equal(sha256(readB), payloadHash);

  const pubA = `${dir}concurrent-a-${randomUUID().slice(0, 8)}`;
  const pubB = `${dir}concurrent-b-${randomUUID().slice(0, 8)}`;
  const bytesA = Buffer.from(JSON.stringify({ concurrent: "a", random: randomUUID() }));
  const bytesB = Buffer.from(JSON.stringify({ concurrent: "b", random: randomUUID() }));
  const [putA, putB] = await Promise.all([
    dav("PUT", `${pubA}.part`, { body: bytesA, label: "PUT concurrent A .part" }),
    dav("PUT", `${pubB}.part`, { body: bytesB, label: "PUT concurrent B .part" }),
  ]);
  assert.equal(putA.status, 201);
  assert.equal(putB.status, 201);
  const [moveA, moveB] = await Promise.all([
    dav("MOVE", `${pubA}.part`, {
      headers: { Destination: URL_BASE + `${pubA}.json`, Overwrite: "F" },
      label: "MOVE concurrent A",
    }),
    dav("MOVE", `${pubB}.part`, {
      headers: { Destination: URL_BASE + `${pubB}.json`, Overwrite: "F" },
      label: "MOVE concurrent B",
    }),
  ]);
  assert.ok([201, 204].includes(moveA.status));
  assert.ok([201, 204].includes(moveB.status));
  assert.equal(sha256(await rawGet(`${pubA}.json`)), sha256(bytesA));
  assert.equal(sha256(await rawGet(`${pubB}.json`)), sha256(bytesB));

  resp = await dav("DELETE", `${pubA}.json`, { label: "DELETE test file" });
  assert.ok([200, 204].includes(resp.status));
  resp = await dav("GET", `${pubA}.json`, { label: "GET deleted file" });
  assert.equal(resp.status, 404);

  return endOp(m, {
    duplicateMoveStatus,
    sha256: payloadHash,
    concurrentPublishHashes: [sha256(bytesA), sha256(bytesB)],
  });
}

async function basicJournalScenario() {
  const root = `${BASE_ROOT}/basic`;
  const dir = `/${root}`;
  await ensureDirPath(`${dir}/sync/reading-journal-v1`);
  const sentinelPath = `${dir}/sync/index.json`;
  const sentinelBody = Buffer.from(JSON.stringify({ schemaVersion: 2, sentinel: "stage3-v2-untouched" }));
  const sentinelHash = sha256(sentinelBody);
  let resp = await dav("PUT", sentinelPath, {
    body: sentinelBody,
    headers: { "Content-Type": "application/json" },
    label: "PUT v2 sentinel index.json",
  });
  assert.equal(resp.status, 201);

  const scope = newScope();
  const a = await createDevice("stage3-basic-A");
  const b = await createDevice("stage3-basic-B");
  await seedFullLibrary(a);
  const real = backendFor(root);

  await useDevice(a);
  const runA = await runReadingJournalSync(real, scope, undefined, {
    remoteRoot: root,
    syncBookFiles: false,
    deviceId: "stage3-basic-A",
  });
  assert.equal(runA.success, true, `A first sync failed: ${runA.error}`);
  assert.ok(runA.changes > 0);
  let files = await journalFiles(real);
  assert.equal(files.length, 1);
  assert.ok(files[0].name.endsWith(".json"));
  assert.equal(sha256(await rawGet(sentinelPath)), sentinelHash, "v2 sentinel changed");

  await useDevice(b);
  const pullB = await runReadingJournalSync(real, scope, undefined, {
    remoteRoot: root,
    syncBookFiles: false,
    deviceId: "stage3-basic-B",
    receiveOnly: true,
  });
  assert.equal(pullB.success, true, `B pull failed: ${pullB.error}`);
  await useDevice(b);
  const booksB = await dbApi.getBooks();
  assert.equal(booksB.length, 1);
  assert.equal(booksB[0].id, "book-1");
  assert.equal(booksB[0].progress, 0.28);
  assert.equal(booksB[0].currentCfi, "cfi-28");
  assert.equal(booksB[0].groupId, "g1");
  assert.deepEqual(booksB[0].tags.sort(), ["demo", "qa"]);
  const groupsB = await dbApi.getGroups();
  assert.equal(groupsB.length, 1);
  assertObjectContains(groupsB[0] as unknown as Record<string, unknown>, { id: "g1", name: "Fiction" }, "group");
  const highlightsB = await dbApi.getHighlights("book-1");
  assert.equal(highlightsB.length, 1);
  assert.deepEqual(
    { id: highlightsB[0].id, text: highlightsB[0].text, color: highlightsB[0].color, note: highlightsB[0].note, chapterTitle: highlightsB[0].chapterTitle },
    { id: "h1", text: "Underlined words", color: "yellow", note: "highlight-note", chapterTitle: "Chapter 1" },
  );
  const notesB = await dbApi.getNotes("book-1");
  assert.equal(notesB.length, 1);
  assert.deepEqual(
    { id: notesB[0].id, highlightId: notesB[0].highlightId, content: notesB[0].content, cfi: notesB[0].cfi, tags: notesB[0].tags },
    { id: "n1", highlightId: "h1", content: "hello-from-A", cfi: "cfi-n1", tags: ["tag-a"] },
  );
  const bookmarksB = await dbApi.getBookmarks("book-1");
  assert.equal(bookmarksB.length, 1);
  assert.deepEqual(
    { id: bookmarksB[0].id, cfi: bookmarksB[0].cfi, label: bookmarksB[0].label },
    { id: "bm1", cfi: "cfi-bm1", label: "mark-1" },
  );

  await useDevice(b);
  await dbApi.updateBook("book-1", { progress: 0.64, currentCfi: "cfi-64" });
  await dbApi.updateNote("n1", { content: "from-B" });
  await dbApi.insertNote({
    id: "n2",
    bookId: "book-1",
    title: "Note 2",
    content: "added-on-B",
    cfi: "cfi-n2",
    tags: ["b"],
    createdAt: 200,
    updatedAt: 200,
  });
  await dbApi.deleteBookmark("bm1");
  const runB = await runReadingJournalSync(real, scope, undefined, {
    remoteRoot: root,
    syncBookFiles: false,
    deviceId: "stage3-basic-B",
  });
  assert.equal(runB.success, true, `B sync failed: ${runB.error}`);
  assert.ok(runB.changes > 0);
  files = await journalFiles(real);
  assert.equal(files.length, 2);

  await useDevice(a);
  const runA2 = await runReadingJournalSync(real, scope, undefined, {
    remoteRoot: root,
    syncBookFiles: false,
    deviceId: "stage3-basic-A",
  });
  assert.equal(runA2.success, true, `A second sync failed: ${runA2.error}`);
  await useDevice(a);
  const bookA = (await dbApi.getBooks())[0];
  assert.equal(bookA.progress, 0.64);
  assert.equal(bookA.currentCfi, "cfi-64");
  assert.equal(bookA.groupId, "g1");
  assert.deepEqual(bookA.tags.sort(), ["demo", "qa"]);
  assert.equal((await dbApi.getNotes("book-1")).find((n) => n.id === "n1")?.content, "from-B");
  assert.equal((await dbApi.getNotes("book-1")).find((n) => n.id === "n2")?.content, "added-on-B");
  assert.equal((await dbApi.getBookmarks("book-1")).length, 0);
  const tombstones = await a.db.select<{ id: string; table_name: string }>(
    "SELECT id, table_name FROM sync_tombstones WHERE table_name = 'bookmarks' AND id = 'bm1'",
  );
  assert.equal(tombstones.length, 1);

  const filesBeforeIdempotent = (await journalFiles(real)).map((f) => f.name);
  const runA3 = await runReadingJournalSync(real, scope, undefined, {
    remoteRoot: root,
    syncBookFiles: false,
    deviceId: "stage3-basic-A",
  });
  assert.equal(runA3.success, true);
  assert.equal(runA3.changes, 0, "idempotent repeat should publish no new changeset");
  const filesAfterIdempotent = (await journalFiles(real)).map((f) => f.name);
  assert.deepEqual(filesAfterIdempotent, filesBeforeIdempotent);
  assert.equal(filesAfterIdempotent.length, 2);
  assert.equal(sha256(await rawGet(sentinelPath)), sentinelHash, "v2 sentinel changed after syncs");
  assert.ok(files.every((f) => f.name.endsWith(".json")));
  // No v2 metadata files were created by the journal.
  const v2BooksResp = await dav("PROPFIND", `${dir}/data/`, {
    headers: { Depth: "1" },
    body: PROPFIND_BODY,
  });
  assert.equal(v2BooksResp.status, 404);
  return {
    scope,
    changesA: runA.changes,
    changesB: runB.changes,
    remoteFiles: filesAfterIdempotent,
    v2SentinelUnchanged: true,
  };
}

function assertObjectContains(actual: Record<string, unknown>, expected: Record<string, unknown>, label: string) {
  for (const [key, value] of Object.entries(expected)) {
    assert.deepEqual(actual[key], value, `${label}.${key}`);
  }
}

async function faultAScenario() {
  const root = `${BASE_ROOT}/fault-a`;
  const scope = newScope();
  await ensureDirPath(`/${root}/sync/reading-journal-v1`);
  const a = await createDevice("stage3-fault-a");
  await useDevice(a);
  await dbApi.insertBook(makeBook("book-a", "Fault A"));
  await addNote(a, "note-a", "book-a", "before-fault-a");
  const real = backendFor(root);
  const failing = wrapBackend(real, {
    move: async () => {
      throw new Error("stage3 simulated network disconnect before MOVE");
    },
  });
  let failed = false;
  try {
    await syncReadingJournal(a.db, failing, scope, false, "stage3-fault-a");
  } catch (error) {
    failed = true;
    assert.match(String(error), /simulated network disconnect/);
  }
  assert.ok(failed, "sync must fail when MOVE is interrupted");
  const state = await readJournalState(a);
  const batchId = state?.state?.pending?.id;
  assert.ok(batchId, "pending changeset must be retained after MOVE failure");
  let files = await journalFiles(real);
  assert.deepEqual(files.map((f) => f.name), [`${batchId}.part`]);
  let resp = await dav("GET", `/${root}/sync/reading-journal-v1/${batchId}.json`);
  assert.equal(resp.status, 404);
  resp = await dav("GET", `/${root}/sync/reading-journal-v1/${batchId}.part`);
  assert.equal(resp.status, 200);
  const retry = await syncReadingJournal(a.db, real, scope, false, "stage3-fault-a");
  assert.equal(retry.published, 0);
  assert.equal(retry.commits, 1);
  files = await journalFiles(real);
  assert.deepEqual(files.map((f) => f.name), [`${batchId}.json`]);
  const finalState = await readJournalState(a);
  assert.equal(finalState.state.pending, undefined);
  const committed = await real.getJSON<{ id: string }>(`${READING_JOURNAL_DIR}/${batchId}.json`);
  assert.equal(committed?.id, batchId);
  return { batchId, retry, remoteFiles: files.map((f) => f.name) };
}

async function faultBScenario() {
  const root = `${BASE_ROOT}/fault-b`;
  const scope = newScope();
  await ensureDirPath(`/${root}/sync/reading-journal-v1`);
  const a = await createDevice("stage3-fault-b");
  await useDevice(a);
  await dbApi.insertBook(makeBook("book-b", "Fault B"));
  await addNote(a, "note-b", "book-b", "before-fault-b");
  const real = backendFor(root);
  const failing = wrapBackend(real, {
    move: async (from: string, to: string) => {
      await real.move(from, to);
      throw new Error("stage3 simulated lost MOVE response");
    },
  });
  let failed = false;
  try {
    await syncReadingJournal(a.db, failing, scope, false, "stage3-fault-b");
  } catch (error) {
    failed = true;
    assert.match(String(error), /simulated lost MOVE response/);
  }
  assert.ok(failed);
  const state = await readJournalState(a);
  const batchId = state?.state?.pending?.id;
  assert.ok(batchId);
  let files = await journalFiles(real);
  assert.deepEqual(files.map((f) => f.name), [`${batchId}.json`]);
  const retry = await syncReadingJournal(a.db, real, scope, false, "stage3-fault-b");
  assert.equal(retry.published, 0);
  assert.equal(retry.commits, 1);
  files = await journalFiles(real);
  assert.deepEqual(files.map((f) => f.name), [`${batchId}.json`]);
  const finalState = await readJournalState(a);
  assert.equal(finalState.state.pending, undefined);
  return { batchId, retry, remoteFiles: files.map((f) => f.name) };
}

async function faultCScenario() {
  const root = `${BASE_ROOT}/fault-c`;
  const scope = newScope();
  await ensureDirPath(`/${root}/sync/reading-journal-v1`);
  const a = await createDevice("stage3-fault-c-A");
  const b = await createDevice("stage3-fault-c-B");
  await useDevice(a);
  await dbApi.insertBook(makeBook("book-c", "Fault C", 0.28, "cfi-28"));
  await addNote(a, "note-base", "book-c", "base");
  const real = backendFor(root);
  await syncReadingJournal(a.db, real, scope, false, "stage3-fault-c-A");
  await syncReadingJournal(b.db, real, scope, true, "stage3-fault-c-B");

  await useDevice(a);
  await dbApi.updateBook("book-c", { progress: 0.85, currentCfi: "cfi-85" });
  await dbApi.insertNote({
    id: "unique-A",
    bookId: "book-c",
    title: "Unique A",
    content: "only-A",
    cfi: "cfi-A",
    tags: ["a"],
    createdAt: 300,
    updatedAt: 300,
  });
  await useDevice(b);
  await dbApi.updateBook("book-c", { progress: 0.42, currentCfi: "cfi-42" });
  await dbApi.insertNote({
    id: "unique-B",
    bookId: "book-c",
    title: "Unique B",
    content: "only-B",
    cfi: "cfi-B",
    tags: ["b"],
    createdAt: 300,
    updatedAt: 300,
  });

  const arrive = makeBarrier(2);
  const wrap = (inner: ISyncBackend) =>
    wrapBackend(inner, {
      move: async (from: string, to: string) => {
        if (from.endsWith(".part") && to.endsWith(".json")) await arrive();
        await inner.move(from, to);
      },
    });
  const m = startOp("concurrent-publish");
  const [ra, rb] = await Promise.all([
    syncReadingJournal(a.db, wrap(real), scope, false, "stage3-fault-c-A"),
    syncReadingJournal(b.db, wrap(real), scope, false, "stage3-fault-c-B"),
  ]);
  const metrics = endOp(m, { ra, rb });
  assert.ok(ra.published > 0 && rb.published > 0);
  let files = await journalFiles(real);
  assert.equal(files.length, 3);
  assert.ok(files.every((f) => f.name.endsWith(".json")));

  await syncReadingJournal(a.db, real, scope, false, "stage3-fault-c-A");
  await syncReadingJournal(b.db, real, scope, false, "stage3-fault-c-B");
  files = await journalFiles(real);
  assert.equal(files.length, 3, "concurrent pull must not create duplicate changesets");

  for (const [name, device] of [["A", a], ["B", b]] as const) {
    const notes = await device.db.select<{ id: string; content: string }>(
      "SELECT id, content FROM notes ORDER BY id",
    );
    assert.deepEqual(
      notes.map((n) => [n.id, n.content]),
      [
        ["note-base", "base"],
        ["unique-A", "only-A"],
        ["unique-B", "only-B"],
      ],
      `device ${name} notes`,
    );
    const book = (
      await device.db.select<{ progress: number; current_cfi: string }>(
        "SELECT progress, current_cfi FROM books WHERE id = 'book-c'",
      )
    )[0];
    assert.equal(book.progress, 0.85, `device ${name} progress`);
    assert.equal(book.current_cfi, "cfi-85", `device ${name} cfi`);
  }
  return { metrics, remoteFiles: files.map((f) => f.name) };
}

async function spawnChild(args: string[]) {
  const child = spawn(process.execPath, [TSX_CLI, SCRIPT_PATH, ...args], {
    cwd: REPO_ROOT,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (d) => {
    stdout += String(d);
  });
  child.stderr.on("data", (d) => {
    stderr += String(d);
  });
  child.stdin.end(SECRET);
  const result = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.on("close", (code, signal) => resolve({ code, signal }));
  });
  return { ...result, stdout, stderr };
}

async function faultDScenario() {
  const root = `${BASE_ROOT}/fault-d`;
  const scope = newScope();
  await ensureDirPath(`/${root}/sync/reading-journal-v1`);
  const tmpDir = path.join(os.tmpdir(), `readany-stage3-${randomUUID().slice(0, 8)}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  const dbFile = path.join(tmpDir, "device.db");
  try {
    const kill = await spawnChild([
      "--child-kill",
      dbFile,
      BASE_ROOT,
      root,
      scope,
      "stage3-fault-d",
    ]);
    out("CHILD-KILL", JSON.stringify({ code: kill.code, signal: kill.signal, stdout: kill.stdout.trim(), stderr: kill.stderr.trim().slice(0, 300) }));
    assert.equal(kill.code, 42, `child should be killed with code 42, got ${kill.code}`);
    const match = kill.stdout.match(/KILLED_BATCH ([0-9a-f-]+)/);
    assert.ok(match, "child should print killed batch id");
    const batchId = match[1];
    const real = backendFor(root);
    let files = await journalFiles(real);
    assert.deepEqual(files.map((f) => f.name), [`${batchId}.part`]);
    let resp = await dav("GET", `/${root}/sync/reading-journal-v1/${batchId}.json`);
    assert.equal(resp.status, 404);
    resp = await dav("GET", `/${root}/sync/reading-journal-v1/${batchId}.part`);
    assert.equal(resp.status, 200);
    const staged = await real.getJSON<{ id: string; changes: unknown[] }>(
      `${READING_JOURNAL_DIR}/${batchId}.part`,
    );
    assert.equal(staged?.id, batchId);

    let raw = new DatabaseSync(dbFile);
    let rows = raw.prepare("SELECT value FROM sync_metadata WHERE key = 'reading-journal-v1'").all() as Array<{ value: string }>;
    raw.close();
    assert.equal(rows.length, 1);
    const beforeRestart = JSON.parse(rows[0].value);
    assert.equal(beforeRestart.state.pending.id, batchId);

    const resume = await spawnChild([
      "--child-resume",
      dbFile,
      BASE_ROOT,
      root,
      scope,
      "stage3-fault-d",
    ]);
    out("CHILD-RESUME", JSON.stringify({ code: resume.code, signal: resume.signal, stdout: resume.stdout.trim(), stderr: resume.stderr.trim().slice(0, 300) }));
    assert.equal(resume.code, 0, `resume child failed: ${resume.stderr}`);
    assert.match(resume.stdout, /CHILD_RESULT \{"published":0,"commits":1\}/);
    files = await journalFiles(real);
    assert.deepEqual(files.map((f) => f.name), [`${batchId}.json`]);

    raw = new DatabaseSync(dbFile);
    rows = raw.prepare("SELECT value FROM sync_metadata WHERE key = 'reading-journal-v1'").all() as Array<{ value: string }>;
    const noteRows = (raw.prepare("SELECT id, content FROM notes").all() as Array<{ id: string; content: string }>).map(
      (row) => ({ id: row.id, content: row.content }),
    );
    raw.close();
    const afterRestart = JSON.parse(rows[0].value);
    assert.equal(afterRestart.state.pending, undefined);
    assert.ok(afterRestart.state.seen.includes(batchId));
    assert.deepEqual(noteRows, [{ id: "note-d", content: "before-fault-d" }]);
    return { batchId, killStdout: kill.stdout.trim(), resumeStdout: resume.stdout.trim(), remoteFiles: files.map((f) => f.name) };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function perfNotesScenario(noteCount: number) {
  const root = `${BASE_ROOT}/perf-${noteCount}`;
  await ensureDirPath(`/${root}/sync/reading-journal-v1`);
  const scope = newScope();
  const a = await createDevice(`stage3-perf-${noteCount}-A`);
  const bookId = `book-${noteCount}`;
  await useDevice(a);
  await dbApi.insertBook(makeBook(bookId, `Perf ${noteCount}`, 0.28, "cfi-28"));
  for (let i = 0; i < noteCount; i++) {
    await dbApi.insertNote({
      id: `note-${String(i).padStart(4, "0")}`,
      bookId,
      title: `Note ${i}`,
      content: `performance-content-${i}-${"x".repeat(64)}`,
      cfi: `cfi-${i}`,
      tags: [`tag-${i % 5}`],
      createdAt: 1000 + i,
      updatedAt: 1000 + i,
    });
  }
  const real = backendFor(root);
  const upOp = startOp(`upload-${noteCount}-notes`);
  const up = await syncReadingJournal(a.db, real, scope, false, `stage3-perf-${noteCount}-A`);
  const files = await journalFiles(real);
  assert.equal(files.length, 1);
  const jsonName = files[0].name;
  assert.ok(jsonName.endsWith(".json"));
  const rawBytes = await rawGet(`/${root}/sync/reading-journal-v1/${jsonName}`);
  const batch = JSON.parse(Buffer.from(rawBytes).toString("utf8")) as { changes: Array<{ part: string }> };
  const uploadMetrics = endOp(upOp, {
    remoteFiles: files.length,
    batchBytes: rawBytes.length,
    changes: batch.changes.length,
    noteChanges: batch.changes.filter((c) => c.part === "notes").length,
  });
  assert.equal(uploadMetrics.noteChanges, noteCount);
  assert.equal(batch.changes.length, noteCount + 4);

  const b = await createDevice(`stage3-perf-${noteCount}-B`);
  const downOp = startOp(`pull-${noteCount}-notes`);
  const down = await syncReadingJournal(b.db, real, scope, true, `stage3-perf-${noteCount}-B`);
  const downloadMetrics = endOp(downOp, { commits: down.commits });
  const countB = (await b.db.select<{ c: number }>("SELECT COUNT(*) AS c FROM notes"))[0].c;
  assert.equal(countB, noteCount);
  const rowsA = await a.db.select<{ id: string; content: string; title: string; tags: string }>(
    "SELECT id, content, title, tags FROM notes ORDER BY id",
  );
  const rowsB = await b.db.select<{ id: string; content: string; title: string; tags: string }>(
    "SELECT id, content, title, tags FROM notes ORDER BY id",
  );
  assert.equal(rowsA.length, noteCount);
  assert.equal(sha256(JSON.stringify(rowsA)), sha256(JSON.stringify(rowsB)));
  const bookB = (
    await b.db.select<{ progress: number; current_cfi: string }>(
      "SELECT progress, current_cfi FROM books WHERE id = ?",
      [bookId],
    )
  )[0];
  assert.equal(bookB.progress, 0.28);
  return {
    noteCount,
    batchBytes: rawBytes.length,
    changes: batch.changes.length,
    uploadMetrics,
    downloadMetrics,
    integritySha256: sha256(JSON.stringify(rowsA)),
    remoteFiles: files.length,
  };
}

async function perfMultiBookScenario() {
  const root = `${BASE_ROOT}/perf-multi`;
  await ensureDirPath(`/${root}/sync/reading-journal-v1`);
  const scope = newScope();
  const a = await createDevice("stage3-multi-A");
  const b = await createDevice("stage3-multi-B");
  await useDevice(a);
  for (let i = 0; i < 5; i++) {
    await dbApi.insertBook(makeBook(`book-${i}`, `Multi ${i}`, 0.1, "cfi-10"));
    await addNote(a, `base-${i}`, `book-${i}`, `base-${i}`);
  }
  const real = backendFor(root);
  await syncReadingJournal(a.db, real, scope, false, "stage3-multi-A");
  await syncReadingJournal(b.db, real, scope, true, "stage3-multi-B");

  await useDevice(a);
  for (let i = 0; i < 3; i++) {
    await dbApi.updateBook(`book-${i}`, { progress: 0.85, currentCfi: "cfi-85" });
  }
  await addNote(a, "multi-A-1", "book-0", "from-A");
  await addNote(a, "multi-A-2", "book-1", "from-A");
  await useDevice(b);
  for (let i = 3; i < 5; i++) {
    await dbApi.updateBook(`book-${i}`, { progress: 0.42, currentCfi: "cfi-42" });
  }
  await addNote(b, "multi-B-1", "book-3", "from-B");

  const arrive = makeBarrier(2);
  const wrap = (inner: ISyncBackend) =>
    wrapBackend(inner, {
      move: async (from: string, to: string) => {
        if (from.endsWith(".part") && to.endsWith(".json")) await arrive();
        await inner.move(from, to);
      },
    });
  const op = startOp("multi-book-concurrent");
  const [ra, rb] = await Promise.all([
    syncReadingJournal(a.db, wrap(real), scope, false, "stage3-multi-A"),
    syncReadingJournal(b.db, wrap(real), scope, false, "stage3-multi-B"),
  ]);
  const metrics = endOp(op, { ra, rb });
  await syncReadingJournal(a.db, real, scope, false, "stage3-multi-A");
  await syncReadingJournal(b.db, real, scope, false, "stage3-multi-B");
  const files = await journalFiles(real);
  assert.equal(files.length, 3);
  for (const [label, device] of [["A", a], ["B", b]] as const) {
    const books = await device.db.select<{ id: string; progress: number; current_cfi: string }>(
      "SELECT id, progress, current_cfi FROM books ORDER BY id",
    );
    assert.equal(books.length, 5);
    for (const book of books) {
      const idx = Number(book.id.split("-")[1]);
      if (idx < 3) {
        assert.equal(book.progress, 0.85, `${label} ${book.id} progress`);
        assert.equal(book.current_cfi, "cfi-85");
      } else {
        assert.equal(book.progress, 0.42, `${label} ${book.id} progress`);
        assert.equal(book.current_cfi, "cfi-42");
      }
    }
    const noteIds = (
      await device.db.select<{ id: string }>("SELECT id FROM notes ORDER BY id")
    ).map((r) => r.id);
    assert.deepEqual(noteIds, [
      "base-0",
      "base-1",
      "base-2",
      "base-3",
      "base-4",
      "multi-A-1",
      "multi-A-2",
      "multi-B-1",
    ]);
  }
  return { metrics, remoteFiles: files.length };
}

async function perfHistoryScenario() {
  const root = `${BASE_ROOT}/perf-history`;
  await ensureDirPath(`/${root}/sync/reading-journal-v1`);
  const scope = newScope();
  const real = backendFor(root);
  const historyCount = 100;
  const bookId = "hist-book";
  const fixtureOp = startOp("history-fixture-create");
  let previousId: string | null = null;
  for (let j = 1; j <= historyCount; j++) {
    const id = randomUUID();
    const changes: Array<Record<string, unknown>> = [];
    if (j === 1) {
      changes.push({
        part: "books",
        id: bookId,
        row: {
          id: bookId,
          file_path: `books/${bookId}.epub`,
          format: "epub",
          title: "History Book",
          author: "Stage3",
          added_at: 1,
          updated_at: 1,
          last_opened_at: 1,
        },
        parents: [],
      });
      changes.push({ part: "position", id: bookId, row: { progress: 0.5, current_cfi: "cfi-hist" }, parents: [] });
      changes.push({ part: "membership", id: bookId, row: { group_id: null }, parents: [] });
      changes.push({
        part: "labels",
        id: bookId,
        row: { tags: JSON.stringify(["hist-1"]) },
        parents: [],
      });
    } else {
      changes.push({
        part: "labels",
        id: bookId,
        row: { tags: JSON.stringify([`hist-${j}`]) },
        parents: [previousId],
      });
      changes.push({
        part: "notes",
        id: `hist-note-${j}`,
        row: {
          id: `hist-note-${j}`,
          book_id: bookId,
          title: `History Note ${j}`,
          content: `history content ${j}`,
          tags: "[]",
          created_at: j,
          updated_at: j,
        },
        parents: [],
      });
    }
    const batch = {
      schemaVersion: 1,
      id,
      deviceId: "stage3-history",
      createdAt: Date.now(),
      changes,
    };
    await real.putJSON(`${READING_JOURNAL_DIR}/${id}.json`, batch);
    previousId = id;
  }
  const fixtureMetrics = endOp(fixtureOp, { historyCount });
  const before = await journalFiles(real);
  assert.equal(before.length, historyCount);
  const device = await createDevice("stage3-history-B");
  const scanOp = startOp("history-100-scan");
  const result = await syncReadingJournal(device.db, real, scope, true, "stage3-history-B");
  const scanMetrics = endOp(scanOp, { commits: result.commits });
  const after = await journalFiles(real);
  assert.equal(after.length, historyCount, "history scan must not delete changesets");
  assert.equal(result.commits, historyCount);
  const book = (
    await device.db.select<{ progress: number; tags: string }>(
      "SELECT progress, tags FROM books WHERE id = ?",
      [bookId],
    )
  )[0];
  assert.equal(book.progress, 0.5);
  assert.deepEqual(JSON.parse(book.tags), ["hist-100"]);
  const noteCount = (await device.db.select<{ c: number }>("SELECT COUNT(*) AS c FROM notes"))[0].c;
  assert.equal(noteCount, historyCount - 1);
  const lastNote = (
    await device.db.select<{ content: string }>("SELECT content FROM notes WHERE id = 'hist-note-100'")
  )[0];
  assert.equal(lastNote.content, "history content 100");
  return { historyCount, fixtureMetrics, scanMetrics, remoteFilesBefore: before.length, remoteFilesAfter: after.length, noteCount };
}

async function incrementalRecoveryScenario() {
  const root = `${BASE_ROOT}/perf-incremental`;
  const scope = newScope();
  await ensureDirPath(`/${root}/sync/reading-journal-v1`);
  const a = await createDevice("stage3-inc-A");
  await useDevice(a);
  await dbApi.insertBook(makeBook("book-inc", "Incremental"));
  for (let i = 0; i < 50; i++) {
    await addNote(a, `inc-base-${i}`, "book-inc", `base-${i}`);
  }
  const real = backendFor(root);
  await syncReadingJournal(a.db, real, scope, false, "stage3-inc-A");
  await useDevice(a);
  for (let i = 0; i < 5; i++) {
    await addNote(a, `inc-new-${i}`, "book-inc", `new-${i}`);
  }
  const failing = wrapBackend(real, {
    move: async () => {
      throw new Error("stage3 simulated link loss after incremental edits");
    },
  });
  let failed = false;
  try {
    await syncReadingJournal(a.db, failing, scope, false, "stage3-inc-A");
  } catch (error) {
    failed = true;
    assert.match(String(error), /simulated link loss/);
  }
  assert.ok(failed);
  const state = await readJournalState(a);
  const pending = state.state.pending;
  assert.ok(pending);
  assert.equal(pending.changes.length, 5, "pending changeset must contain only the 5 new edits");
  assert.ok(pending.changes.every((c: { part: string; id: string }) => c.part === "notes" && c.id.startsWith("inc-new-")));
  const retryOp = startOp("incremental-retry");
  const retry = await syncReadingJournal(a.db, real, scope, false, "stage3-inc-A");
  const retryMetrics = endOp(retryOp, { retry });
  const files = await journalFiles(real);
  assert.equal(files.length, 2);
  const committed = await real.getJSON<{ id: string; changes: unknown[] }>(
    `${READING_JOURNAL_DIR}/${pending.id}.json`,
  );
  assert.equal(committed?.id, pending.id);
  assert.equal(committed?.changes.length, 5);
  const b = await createDevice("stage3-inc-B");
  const pullOp = startOp("incremental-pull-55");
  const pull = await syncReadingJournal(b.db, real, scope, true, "stage3-inc-B");
  const pullMetrics = endOp(pullOp, { pull });
  const count = (await b.db.select<{ c: number }>("SELECT COUNT(*) AS c FROM notes"))[0].c;
  assert.equal(count, 55);
  assert.equal(retry.published, 0);
  return {
    pendingChanges: pending.changes.length,
    retryMetrics,
    pullMetrics,
    remoteFiles: files.length,
    notesOnB: count,
  };
}

async function cleanupRemoteRoot(): Promise<void> {
  if (!BASE_ROOT) return;
  assert.match(BASE_ROOT, /^readany\/qa-reading-journal-[A-Za-z0-9._-]+$/);
  const rootPath = `/${BASE_ROOT}`;
  guardPath("DELETE", `${rootPath}/`);
  const t0 = performance.now();
  const resp = await dav("DELETE", `${rootPath}/`, { label: "DELETE own QA test root" });
  out("CLEANUP", rootPath, resp.status, `${Math.round(performance.now() - t0)}ms`);
  assert.ok([200, 204, 404].includes(resp.status), `cleanup DELETE status ${resp.status}`);
  const after = await dav("PROPFIND", `${rootPath}/`, {
    headers: { Depth: "0" },
    body: PROPFIND_BODY,
    label: "PROPFIND after cleanup",
  });
  out("CLEANUP-PROPFIND", rootPath, after.status);
  assert.equal(after.status, 404);
}

async function runChildMode(mode: string, args: string[]): Promise<never> {
  const [dbFile, runRoot, root, scope, deviceId] = args;
  assert.ok(dbFile && runRoot && root && scope && deviceId, "missing child args");
  assert.match(scope, READING_JOURNAL_SCOPE_PATTERN);
  BASE_ROOT = runRoot;
  installPlatform();
  const device = await createDevice(deviceId, { file: dbFile });
  const real = backendFor(root);
  if (mode === "--child-kill") {
    await useDevice(device);
    await dbApi.insertBook(makeBook("book-d", "Fault D", 0.2, "cfi-20"));
    await dbApi.insertNote({
      id: "note-d",
      bookId: "book-d",
      title: "Note D",
      content: "before-fault-d",
      cfi: "cfi-d",
      tags: ["d"],
      createdAt: 10,
      updatedAt: 10,
    });
    const failing = wrapBackend(real, {
      putJSON: async (p: string, data: unknown) => {
        await real.putJSON(p, data);
        if (p.endsWith(".part")) {
          const batchId = (data as { id?: string })?.id;
          out("KILLED_BATCH", batchId);
          process.exit(42);
        }
      },
    });
    try {
      await syncReadingJournal(device.db, failing, scope, false, deviceId);
    } catch (error) {
      out("CHILD_ERROR", error instanceof Error ? error.message : String(error));
      process.exit(3);
    }
    out("CHILD_UNEXPECTED_SUCCESS");
    process.exit(4);
  }
  if (mode === "--child-resume") {
    const result = await syncReadingJournal(device.db, real, scope, false, deviceId);
    out("CHILD_RESULT", JSON.stringify({ published: result.published, commits: result.commits }));
    await closeDB();
    process.exit(0);
  }
  out("UNKNOWN_CHILD_MODE", mode);
  process.exit(5);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  SECRET = await readStdin();
  assert.match(SECRET, /^[A-Za-z0-9_-]{40}$/, "WebDAV credential from stdin has unexpected format");
  if (argv[0] === "--child-kill" || argv[0] === "--child-resume") {
    await runChildMode(argv[0], argv.slice(1));
    return;
  }
  if (argv[0] === "--cleanup-only") {
    BASE_ROOT = argv[1] ?? "";
    installPlatform();
    await cleanupRemoteRoot();
    return;
  }
  const runToken = randomBytes(4).toString("hex");
  const runDay = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  BASE_ROOT = `readany/qa-reading-journal-${runDay}-${runToken}`;
  installPlatform();
  out("RUN", BASE_ROOT, "date", new Date().toISOString());
  out("CREDENTIAL", "format-ok length", SECRET.length);
  try {
    await ensureDirPath(`/${BASE_ROOT}`);
    await scenario("protocol", protocolScenario);
    await scenario("journal-basic-roundtrip", basicJournalScenario);
    await scenario("fault-a-move-before-disconnect", faultAScenario);
    await scenario("fault-b-move-response-lost", faultBScenario);
    await scenario("fault-c-concurrent-publish", faultCScenario);
    await scenario("fault-d-force-exit-resume", faultDScenario);
    await scenario("perf-100-notes", () => perfNotesScenario(100));
    await scenario("perf-1000-notes", () => perfNotesScenario(1000));
    await scenario("perf-multi-book-concurrent", perfMultiBookScenario);
    await scenario("perf-history-100-scan", perfHistoryScenario);
    await scenario("perf-incremental-recovery", incrementalRecoveryScenario);
  } finally {
    try {
      await cleanupRemoteRoot();
    } catch (error) {
      out("CLEANUP_FAILED", error instanceof Error ? error.message : String(error));
    }
  }
  const methodStatus: Record<string, number> = {};
  for (const r of allRequests) {
    const k = `${r.method} ${r.status}`;
    methodStatus[k] = (methodStatus[k] ?? 0) + 1;
  }
  const failed = scenarioResults.filter((r) => r.status === "FAIL");
  out("SUMMARY", JSON.stringify({
    baseRoot: BASE_ROOT,
    date: new Date().toISOString(),
    scenarios: scenarioResults.map((r) => ({ name: r.name, status: r.status, ms: r.ms, ...(r.error ? { error: r.error.slice(0, 400) } : {}) })),
    requestCounts: methodStatus,
    totalRequests: allRequests.length,
    failed: failed.length,
  }));
  if (failed.length) process.exitCode = 1;
}

await main();
