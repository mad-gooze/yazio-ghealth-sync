import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectGoogle } from '../src/google-health.mjs';

const name = 'users/account-id/dataTypes/nutrition-log/dataPoints/point-id';
const nutritionLog = { foodDisplayName: 'Example meal' };

test('uses Google Health v4 and scoped pagination; rejects a foreign deletion target', async () => {
  const requests = [];
  const api = await connectGoogle({ GOOGLE_CLIENT_ID: 'test-id', GOOGLE_CLIENT_SECRET: 'test-secret' }, 'test-refresh', async (url, options) => {
    const target = new URL(url);
    requests.push([target, options]);
    if (target.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'test-access' });
    if (target.pathname.endsWith('/identity')) return Response.json({ healthUserId: 'account-id' });
    if (target.pathname.endsWith(':batchDelete')) return Response.json({ done: true });
    if (options.method === 'POST') return Response.json({ done: true, response: { name } });
    if (target.searchParams.has('pageToken')) return Response.json({ dataPoints: [{ name, nutritionLog }] });
    return Response.json({ nextPageToken: 'next' });
  });
  assert.deepEqual(await api.list('2026-11-29'), [{ name, nutritionLog }]);
  assert.equal(requests[2][0].searchParams.get('dataSourceFamily'), 'users/me/dataSourceFamilies/self-sources');
  assert.match(requests[2][0].searchParams.get('filter'), /2026-11-30/);
  assert.equal(requests[3][0].searchParams.get('pageToken'), 'next');
  assert.deepEqual(await api.create({ nutritionLog }), { done: true, response: { name } });
  assert.throws(() => api.delete(name.replace('account-id', 'different-account')), /invalid nutrition record/);
  await api.delete(name);
  assert.deepEqual(JSON.parse(requests.at(-1)[1].body), { names: [name] });
});
