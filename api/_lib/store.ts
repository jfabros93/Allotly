/**
 * Where the saved state lives. One private file in Vercel Blob, written with
 * "only if nobody changed it since I read it" (an ETag check), so two writers
 * - say the app and a bot - can never silently overwrite each other.
 */
import { BlobPreconditionFailedError, del, get, list, put } from "@vercel/blob";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { addDays, todayInTz } from "../../shared/dates.js";
import { normalizeState, prune, type State } from "../../shared/model.js";

// A separate folder from the old version's files, so a deployment still running
// the old code never picks up a file in the new format.
const STATE_PATH = "allotly-v2/state.json";
const BACKUP_PREFIX = "allotly-v2/backup-";
const LEGACY_PREFIX = "allotly/state-";
const KEEP_BACKUPS = 7;

class Conflict extends Error {}

type Raw = { text: string; etag: string | null; uploadedAt?: Date };
interface Backend {
  read(): Promise<Raw | null>;
  /** etag null = create only if the file doesn't exist yet. Throws Conflict when someone else got there first. */
  write(text: string, etag: string | null): Promise<void>;
  readLegacy?(): Promise<Raw | null>;
  backup?(day: string, text: string): Promise<void>;
}

const streamText = async (stream: ReadableStream<Uint8Array>): Promise<string> => new Response(stream).text();

const blobBackend: Backend = {
  async read() {
    const r = await get(STATE_PATH, { access: "private", useCache: false });
    if (!r || r.statusCode !== 200) return null;
    return { text: await streamText(r.stream), etag: r.blob.etag, uploadedAt: r.blob.uploadedAt };
  },
  async write(text, etag) {
    try {
      await put(STATE_PATH, text, {
        access: "private",
        contentType: "application/json",
        addRandomSuffix: false,
        ...(etag ? { ifMatch: etag } : { allowOverwrite: false }),
      });
    } catch (e) {
      // A changed file, or (on first write) a file that now exists, both mean "read again and retry".
      if (e instanceof BlobPreconditionFailedError || (!etag && e instanceof Error && /already exists/i.test(e.message))) throw new Conflict();
      throw e;
    }
  },
  /** The newest file written by the old /api/data endpoint, if there is one. */
  async readLegacy() {
    const { blobs } = await list({ prefix: LEGACY_PREFIX });
    if (blobs.length === 0) return null;
    const newest = [...blobs].sort((a, b) => b.uploadedAt.getTime() - a.uploadedAt.getTime())[0];
    const r = await get(newest.pathname, { access: "private", useCache: false });
    if (!r || r.statusCode !== 200) return null;
    return { text: await streamText(r.stream), etag: null, uploadedAt: newest.uploadedAt };
  },
  async backup(day, text) {
    await put(`${BACKUP_PREFIX}${day}.json`, text, { access: "private", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true });
    const { blobs } = await list({ prefix: BACKUP_PREFIX });
    const old = blobs.map((b) => b.pathname).sort().reverse().slice(KEEP_BACKUPS);
    if (old.length) await del(old);
  },
};

/**
 * Local development and tests: a JSON file (ALLOTLY_DEV_FILE) or plain memory.
 * Reads and writes are synchronous so the "has it changed?" check and the write
 * can't be interleaved, which is the guarantee the real store gives.
 */
let memory: { text: string; etag: string } | null = null;
const devRead = (): Raw | null => {
  const file = process.env.ALLOTLY_DEV_FILE;
  if (!file) return memory ? { ...memory } : null;
  try {
    const text = readFileSync(file, "utf-8");
    return { text, etag: createHash("sha1").update(text).digest("hex") };
  } catch { return null; }
};
const devBackend: Backend = {
  async read() { return devRead(); },
  async write(text, etag) {
    if ((devRead()?.etag ?? null) !== etag) throw new Conflict();
    const file = process.env.ALLOTLY_DEV_FILE;
    if (file) writeFileSync(file, text, "utf-8");
    else memory = { text, etag: createHash("sha1").update(text).digest("hex") };
  },
};

const backend = (): Backend => (process.env.BLOB_READ_WRITE_TOKEN ? blobBackend : devBackend);

/** For tests. */
export const resetDevStore = (text?: string) => { memory = text === undefined ? null : { text, etag: "seed" }; };

export const todayFor = (state: State, now: Date = new Date()): string => todayInTz(state.settings.tz, now);

type Loaded = { state: State; etag: string | null; raw: string | null };

async function load(): Promise<Loaded> {
  const b = backend();
  const cur = await b.read();
  if (cur) {
    const parsed: unknown = JSON.parse(cur.text);
    return { state: normalizeState(parsed, todayInTz(undefined)), etag: cur.etag, raw: cur.text };
  }
  // Nothing saved in the new format yet: pick up the old format once, if it's there.
  const legacy = b.readLegacy ? await b.readLegacy().catch(() => null) : null;
  if (legacy) {
    const parsed: unknown = JSON.parse(legacy.text);
    // Old weekday totals had no dates; the week they were last saved in is the best guess.
    return { state: normalizeState(parsed, todayInTz(undefined, legacy.uploadedAt ?? new Date())), etag: null, raw: null };
  }
  return { state: normalizeState(null, todayInTz(undefined)), etag: null, raw: null };
}

export const readState = async (): Promise<State> => (await load()).state;

/**
 * Read, change, save. If someone else saved in between, read again and re-apply
 * the change to their version, so nothing is lost.
 */
export async function mutate<T>(change: (state: State, today: string) => { state: State; result: T }): Promise<{ state: State; result: T }> {
  const b = backend();
  for (let attempt = 0; attempt < 6; attempt++) {
    const { state: before, etag, raw } = await load();
    const today = todayFor(before);
    const { state: changed, result } = change(before, today);
    if (changed === before && etag) return { state: before, result };
    const needsBackup = !!b.backup && !!raw && before.backupDay !== today;
    const next: State = { ...prune(changed, today), rev: before.rev + 1, backupDay: b.backup ? today : before.backupDay };
    try {
      await b.write(JSON.stringify(next), etag);
    } catch (e) {
      if (e instanceof Conflict) { await new Promise((r) => setTimeout(r, 40 * (attempt + 1))); continue; }
      throw e;
    }
    // Once a day, keep yesterday's copy. A failed backup never fails the save.
    if (needsBackup && raw) await b.backup!(addDays(today, -1), raw).catch((e) => console.warn("Backup failed:", e));
    return { state: next, result };
  }
  throw new Error("Could not save: the data kept changing. Try again.");
}
