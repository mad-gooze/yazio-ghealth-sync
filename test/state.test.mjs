import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync, utimesSync, existsSync, readdirSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lock } from '../src/state.mjs';

function dir() {
  return mkdtempSync(join(tmpdir(), 'nutrition-lock-'));
}

function age(path, seconds) {
  const then = new Date(Date.now() - seconds * 1000);
  utimesSync(path, then, then);
}

test('a held lock blocks another run until released', () => {
  const data = dir();
  const release = lock(data);
  assert.throws(() => lock(data), /Sync lock is held by \{"pid":/);
  release();
  assert.deepEqual(readdirSync(data), []);
  lock(data)();
});

test('a lock left by a crashed run is taken over once its lease expires', () => {
  const data = dir();
  const path = join(data, 'sync.lock');
  writeFileSync(path, '');
  assert.throws(() => lock(data), /held by unknown run/);
  age(path, 121);
  const release = lock(data);
  assert.ok(existsSync(path));
  release();
  assert.deepEqual(readdirSync(data), []);
});

test('release keeps a lock that another run has taken over', () => {
  const data = dir();
  const path = join(data, 'sync.lock');
  const release = lock(data);
  renameSync(path, join(data, 'old'));
  writeFileSync(path, 'other');
  release();
  assert.ok(existsSync(path));
});
