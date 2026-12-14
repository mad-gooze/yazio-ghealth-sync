import { setTimeout as delay } from 'node:timers/promises';
import { nextDay } from './dates.mjs';
import { HttpError, json } from './http.mjs';

const base = 'https://health.googleapis.com/v4';
const points = '/users/me/dataTypes/nutrition-log/dataPoints';
export const scope = 'https://www.googleapis.com/auth/googlehealth.nutrition.writeonly';

export function exchange(env, params, fetcher = fetch) {
  return json(fetcher, 'Google OAuth', 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, ...params }),
  });
}

export async function connectGoogle(env, refreshToken, fetcher = fetch) {
  let token;
  try {
    token = await exchange(env, { grant_type: 'refresh_token', refresh_token: refreshToken }, fetcher);
  } catch (error) {
    if ([400, 401].includes(error.status)) throw new Error('Google OAuth: refresh rejected; run npm run auth');
    throw error;
  }
  if (!token?.access_token) throw new Error('Google OAuth: missing access token');
  const call = (path, body) => json(fetcher, 'Google Health', `${base}${path}`, {
    headers: { Authorization: `Bearer ${token.access_token}`, ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
  });
  const id = (await call('/users/me/identity'))?.healthUserId;
  if (typeof id !== 'string' || !/^[A-Za-z0-9-]{1,63}$/.test(id)) throw new Error('Google Health: missing user ID');
  const owns = (name) => typeof name === 'string' && name.startsWith(`users/${id}/dataTypes/nutrition-log/dataPoints/`)
    && /^[A-Za-z0-9_~=-][A-Za-z0-9_~.=-]*$/.test(name.split('/').at(-1)) && name.split('/').length === 6;

  return {
    id, owns,
    create: (payload) => call(points, payload),
    delete: (name) => {
      if (!owns(name)) throw new Error('Google Health: invalid nutrition record name');
      return call(`${points}:batchDelete`, { names: [name] });
    },
    async poll(name) {
      if (typeof name !== 'string' || !/^(?:[\w~-]+\/)*operations\/[\w~=-]+$/.test(name)) {
        throw new Error('Google Health: invalid operation name');
      }
      for (let i = 0; i < 4; i++) {
        try {
          const op = await call(`/${name}`);
          if (op?.done === true) return op;
        } catch (error) {
          if (error instanceof HttpError && [404, 405, 501].includes(error.status)) return null;
          throw error;
        }
        if (i < 3) await delay(1000);
      }
      return null;
    },
    async list(date) {
      const filter = `nutrition_log.interval.civil_start_time >= "${date}" AND nutrition_log.interval.civil_start_time < "${nextDay(date)}"`;
      const items = [];
      const seen = new Set();
      let pageToken;
      do {
        const query = new URLSearchParams({ filter, dataSourceFamily: 'users/me/dataSourceFamilies/self-sources' });
        if (pageToken) query.set('pageToken', pageToken);
        const page = await call(`${points}?${query}`);
        if (!page || typeof page !== 'object' || Array.isArray(page)) throw new Error('Google Health: invalid list response');
        const batch = page.dataPoints ?? [];
        if (!Array.isArray(batch) || batch.some((item) => !owns(item?.name) || !item.nutritionLog)) {
          throw new Error('Google Health: invalid nutrition point');
        }
        items.push(...batch);
        pageToken = page.nextPageToken;
        if (pageToken != null && (typeof pageToken !== 'string' || seen.has(pageToken))) throw new Error('Google Health: invalid pagination');
        seen.add(pageToken);
      } while (pageToken);
      return items;
    },
  };
}

export function matches(point, payload) {
  const a = point.nutritionLog;
  const b = payload.nutritionLog;
  const protein = (n) => n.nutrients?.find((x) => x.nutrient === 'PROTEIN')?.quantity?.grams ?? 0;
  const near = (x, y) => Math.abs((x ?? 0) - (y ?? 0)) < 1e-4;
  return a.foodDisplayName === b.foodDisplayName && a.mealType === b.mealType
    && ['startTime', 'endTime'].every((field) => Date.parse(a.interval?.[field]) === Date.parse(b.interval[field]))
    && near(a.energy?.kcal, b.energy?.kcal) && near(a.totalCarbohydrate?.grams, b.totalCarbohydrate?.grams)
    && near(a.totalFat?.grams, b.totalFat?.grams) && near(protein(a), protein(b));
}
