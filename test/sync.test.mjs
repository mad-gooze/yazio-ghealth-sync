import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sync } from '../src/sync.mjs';

const date = '2026-11-29';
function entry(key, kcal = 200) {
  return { key, payload: { nutritionLog: {
    foodDisplayName: 'Example food', mealType: 'LUNCH',
    interval: { startTime: `${date}T12:00:00Z`, endTime: `${date}T12:00:01Z` },
    energy: { kcal }, totalCarbohydrate: { grams: 10 }, totalFat: { grams: 5 }, nutrients: [],
  } } };
}

function fixture() {
  let saved = { days: {}, retired: [] };
  const diary = new Map();
  const points = new Map([['other-app', { name: 'other-app', ...entry('foreign').payload }]]);
  const calls = { created: 0, deleted: [], read: [] };
  const google = {
    owns: (name) => /^own-\d+$/.test(name),
    list: async () => [...points.values()],
    poll: async () => null,
    async create(payload) {
      const name = `own-${++calls.created}`;
      points.set(name, { name, ...payload });
      return { done: true, response: { name } };
    },
    async delete(name) {
      calls.deleted.push(name);
      const point = points.get(name);
      points.delete(name);
      return { done: true, response: { dataPoints: point ? [point] : [] } };
    },
  };
  return {
    google, diary, points, calls, state: () => structuredClone(saved),
    async run(opts = {}) {
      const state = structuredClone(saved);
      await sync({ state, save: () => { saved = structuredClone(state); }, google, binding: 'test', firstDay: date, today: date,
        yazio: { readDay: async (day) => {
          calls.read.push(day);
          const value = diary.get(day);
          if (value instanceof Error) throw value;
          return value ?? [];
        } }, ...opts });
    },
  };
}

test('dry run, replay, replacement, and missing-entry deletion protect unrelated data', async () => {
  const f = fixture();
  f.diary.set(date, [entry('a'), entry('b')]);
  await f.run({ dryRun: true });
  assert.equal(f.calls.created, 0);
  assert.equal(f.state().firstDay, undefined);
  await f.run();
  await f.run();
  assert.equal(f.calls.created, 2);
  f.diary.set(date, [entry('a', 201)]);
  await f.run();
  assert.deepEqual(f.calls.deleted, ['own-1']);
  f.diary.set(date, new Error('source unavailable'));
  await assert.rejects(f.run(), /source unavailable/);
  assert.deepEqual(f.calls.deleted, ['own-1']);
  f.diary.set(date, [entry('a', 201)]);
  await f.run();
  assert.deepEqual(f.calls.deleted, ['own-1', 'own-2']);
  assert.deepEqual([...f.points.keys()], ['other-app', 'own-3']);
});

test('recovers a create received by the destination before a lost reply, without resending', async () => {
  const f = fixture();
  f.diary.set(date, [entry('a')]);
  const original = f.google.create;
  f.google.create = async (payload) => { await original(payload); throw new Error('timeout'); };
  await assert.rejects(f.run(), /timeout/);
  await f.run();
  assert.equal(f.calls.created, 1);
  assert.equal(f.state().pending, undefined);
});

test('does not resend an unresolved creation with no visible result', async () => {
  const f = fixture();
  f.diary.set(date, [entry('a')]);
  f.google.create = async () => { f.calls.created++; throw new Error('timeout'); };
  await assert.rejects(f.run(), /timeout/);
  await assert.rejects(f.run(), /unresolved/);
  assert.equal(f.calls.created, 1);
});

test('catches up after several skipped days and refuses a different account binding', async () => {
  const f = fixture();
  await f.run({ firstDay: '2026-11-27' });
  assert.deepEqual(f.calls.read, ['2026-11-27', '2026-11-28', '2026-11-29']);
  assert.equal(f.state().lastScanned, date);
  await assert.rejects(f.run({ binding: 'other', firstDay: undefined }), /different accounts/);
});
