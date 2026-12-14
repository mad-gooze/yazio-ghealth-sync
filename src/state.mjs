import { mkdirSync, openSync, closeSync, writeFileSync, renameSync, fsyncSync, readFileSync, rmSync, linkSync, statSync, utimesSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

export function writePrivate(path, value) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    const fd = openSync(temp, 'wx', 0o600);
    try {
      writeFileSync(fd, JSON.stringify(value));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, path);
    const dir = openSync(dirname(path), 'r');
    try {
      fsyncSync(dir);
    } finally {
      closeSync(dir);
    }
  } finally {
    rmSync(temp, { force: true });
  }
}

// Runs live in fresh containers, so a recorded PID cannot prove the holder is gone; a lease the holder
// keeps refreshing can. A run that crashes, is killed or hits a full disk blocks others for one lease at most.
const LEASE_MS = 120_000;
const HEARTBEAT_MS = 30_000;

export function lock(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, 'sync.lock');
  const temp = `${path}.${randomUUID()}.tmp`;
  let ino;
  try {
    writeFileSync(temp, `${JSON.stringify({ pid: process.pid, host: hostname(), started: new Date().toISOString() })}\n`, { mode: 0o600, flag: 'wx' });
    ino = statSync(temp).ino;
    if (!tryLink(temp, path)) {
      removeStale(path);
      if (!tryLink(temp, path)) throw held(path);
    }
  } finally {
    rmSync(temp, { force: true });
  }
  const owned = () => statSync(path, { throwIfNoEntry: false })?.ino === ino;
  const heartbeat = setInterval(() => {
    if (!owned()) throw new Error('Sync lock lost to another run; stopping');
    const now = new Date();
    utimesSync(path, now, now);
  }, HEARTBEAT_MS).unref();
  return () => {
    clearInterval(heartbeat);
    if (owned()) rmSync(path);
  };
}

function tryLink(from, to) {
  try {
    linkSync(from, to);
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
}

// Two runs may judge the same lock stale at once; renaming before removal and comparing inodes keeps
// the slower one from deleting the lock the faster one has just taken.
function removeStale(path) {
  const found = statSync(path, { throwIfNoEntry: false });
  if (!found) return;
  if (Date.now() - found.mtimeMs < LEASE_MS) throw held(path);
  const aside = `${path}.${randomUUID()}.stale`;
  try {
    renameSync(path, aside);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  if (statSync(aside).ino !== found.ino) tryLink(aside, path);
  rmSync(aside);
}

function held(path) {
  let holder = 'unknown run';
  try {
    holder = readFileSync(path, 'utf8').trim() || holder;
  } catch {}
  return new Error(`Sync lock is held by ${holder}; it expires ${LEASE_MS / 1000}s after the last refresh`);
}

export function readPrivate(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw new Error(`Cannot read ${path}`);
  }
}

export function readState(dir) {
  const path = join(dir, 'state.json');
  const state = readPrivate(path, { version: 1, days: {}, retired: [] });
  if (state?.version !== 1 || !state.days || typeof state.days !== 'object' || Array.isArray(state.days) || !Array.isArray(state.retired)) {
    throw new Error('Unsupported sync state; restore the journal from backup');
  }
  return { state, save: () => writePrivate(path, state) };
}
