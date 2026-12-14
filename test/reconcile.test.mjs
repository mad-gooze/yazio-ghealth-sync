import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daysToScan, reconcileDay } from '../src/reconcile.mjs';

function entry(key, kcal = 100) {
  return { key, payload: { nutritionLog: { energy: { kcal } } } };
}

function tracked(...entries) {
  return reconcileDay(entries, [], 'initial').upserts.map(({ key, digest }) => ({ key, digest, name: `demo/${key}` }));
}

test('replays unchanged records without writing and preserves distinct identical portions', () => {
  const a = entry('a');
  const b = entry('b');
  const first = reconcileDay([a, b], [], 'first');
  assert.deepEqual(first.upserts.map(({ key }) => key), ['a', 'b']);
  assert.deepEqual(reconcileDay([a, b], tracked(a, b), 'second'), { upserts: [], removed: [], observations: [] });
});

test('only deletes a tracked name after two different complete scans', () => {
  const [a, b] = tracked(entry('a'), entry('b'));
  const first = reconcileDay([entry('b')], [a, b], 'first');
  assert.deepEqual(first.removed, []);
  assert.deepEqual(first.observations, [{ key: 'a', missingSince: 'first' }]);
  a.missingSince = first.observations[0].missingSince;
  assert.deepEqual(reconcileDay([entry('b')], [a, b], 'first').removed, []);
  assert.deepEqual(reconcileDay([entry('b')], [a, b], 'second').removed, [{ key: 'a', name: a.name }]);
});

test('a returned entry clears the missing observation; an edit plans a replacement', () => {
  const [a] = tracked(entry('a'));
  a.missingSince = 'first';
  const result = reconcileDay([entry('a', 200)], [a], 'second');
  assert.deepEqual(result.removed, []);
  assert.equal(result.upserts[0].replaces, a.name);
  assert.deepEqual(result.observations, [{ key: 'a', missingSince: null }]);
});

test('invalid and duplicate snapshots never become an empty day', () => {
  const owned = tracked(entry('a'));
  assert.throws(() => reconcileDay(null, owned, 'first'), /complete diary snapshot/);
  assert.throws(() => reconcileDay([entry('a'), entry('a')], owned, 'first'), /duplicate diary record/);
});

test('scans today and backlog, then rotates through older days including empty days', () => {
  const common = { firstDay: '2026-11-20', today: '2026-11-29', hotDays: 3, trackedDays: ['2026-11-20', '2026-11-21'] };
  const { dates } = daysToScan({ ...common, lastScanned: '2026-11-23', auditAfter: '2026-11-20' });
  assert.deepEqual(dates, ['2026-11-21', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29']);
  const next = daysToScan({ ...common, lastScanned: '2026-11-29', auditAfter: '2026-11-21' });
  assert.deepEqual(next.dates, ['2026-11-20', '2026-11-27', '2026-11-28', '2026-11-29']);
});
