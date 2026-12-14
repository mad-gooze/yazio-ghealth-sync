import { createHash } from 'node:crypto';
import { day, nextDay } from './dates.mjs';

export function daysToScan({ firstDay, lastScanned, today, trackedDays, auditAfter, hotDays = 7 }) {
  day(firstDay);
  day(today);
  if (!Number.isSafeInteger(hotDays) || hotDays < 1) throw new Error('Expected a positive lookback window');
  const hotStart = nextDay(today, 1 - hotDays);
  const backlogStart = lastScanned ? nextDay(lastScanned) : firstDay;
  const start = [firstDay, [backlogStart, hotStart].sort()[0]].sort()[1];
  const dates = [];
  const older = [...new Set(trackedDays ?? [])].map(day).filter((value) => value < start && value <= today).sort();
  const auditDay = older.find((value) => !auditAfter || value > auditAfter) ?? older[0];
  if (auditDay) dates.push(auditDay);
  for (let date = start; date <= today; date = nextDay(date)) dates.push(date);
  return { dates, auditDay };
}

function digest(payload) {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function reconcileDay(snapshot, tracked, scanId) {
  if (!Array.isArray(snapshot) || !Array.isArray(tracked) || typeof scanId !== 'string' || !scanId) {
    throw new Error('Reconciliation requires a complete diary snapshot, tracked records and a scan ID');
  }
  const source = new Map();
  for (const entry of snapshot) {
    if (!entry?.key || typeof entry.key !== 'string' || !entry.payload?.nutritionLog || source.has(entry.key)) {
      throw new Error('Invalid or duplicate diary record');
    }
    source.set(entry.key, { ...entry, digest: digest(entry.payload) });
  }
  const owned = new Map();
  const names = new Set();
  for (const record of tracked) {
    if (!record?.key || typeof record.key !== 'string' || !record.name || typeof record.name !== 'string'
        || typeof record.digest !== 'string' || owned.has(record.key) || names.has(record.name)) {
      throw new Error('Invalid or duplicate tracked record');
    }
    owned.set(record.key, record);
    names.add(record.name);
  }
  const upserts = [];
  const removed = [];
  const observations = [];
  for (const [key, entry] of source) {
    const record = owned.get(key);
    if (record?.digest !== entry.digest) upserts.push({ ...entry, replaces: record?.name });
    if (record?.missingSince) observations.push({ key, missingSince: null });
  }
  for (const [key, record] of owned) {
    if (source.has(key)) continue;
    if (!record.missingSince) observations.push({ key, missingSince: scanId });
    else if (record.missingSince !== scanId) removed.push({ key, name: record.name });
  }
  return { upserts, removed, observations };
}
