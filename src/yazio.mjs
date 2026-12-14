import { interval } from './dates.mjs';
import { json } from './http.mjs';

const base = 'https://yzapi.yazio.com/v15';
const mealTypes = new Set(['BREAKFAST', 'LUNCH', 'DINNER', 'SNACK']);

function number(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`YAZIO: invalid or missing ${label}`);
  }
  return value;
}

export function toRecord(date, item, product, kind) {
  const mealType = typeof item.daytime === 'string' && item.daytime.toUpperCase();
  if (typeof item.id !== 'string' || !item.id || !mealTypes.has(mealType)) {
    throw new Error(`YAZIO ${date}: missing diary item ID or unrecognized meal type`);
  }
  const name = product?.name;
  if (typeof name !== 'string' || !name.trim()) throw new Error(`YAZIO ${date}: missing food name`);
  if (!['g', 'gram', 'grams', undefined].includes(product.base_unit)) {
    throw new Error(`YAZIO ${date}: unsupported product base unit`);
  }
  // Quick entries already report nutrients for the whole portion.
  const amount = kind === 'simple_products' ? 1 : number(item.amount, 'portion weight');
  const quantity = (key) => number(number(product.nutrients?.[key], key) * amount, key);
  return {
    key: JSON.stringify([date, kind, item.id]),
    payload: {
      nutritionLog: {
        interval: interval(date, item.date, mealType),
        foodDisplayName: name.trim(),
        mealType,
        energy: { kcal: quantity('energy.energy') },
        totalCarbohydrate: { grams: quantity('nutrient.carb') },
        totalFat: { grams: quantity('nutrient.fat') },
        nutrients: [{ nutrient: 'PROTEIN', quantity: { grams: quantity('nutrient.protein') } }],
      },
    },
  };
}

function groups(response, date) {
  if (Array.isArray(response)) return [['products', response]];
  const keys = ['products', 'recipe_portions', 'simple_products'];
  if (!response || typeof response !== 'object' || !keys.every((key) => Object.hasOwn(response, key))) {
    throw new Error(`YAZIO ${date}: unrecognized diary response`);
  }
  return keys.map((key) => {
    const entries = response[key];
    if (!Array.isArray(entries)) throw new Error(`YAZIO ${date}: invalid ${key} collection`);
    return [key, entries];
  });
}

export async function connectYazio(env, fetcher = fetch) {
  const token = await json(fetcher, 'YAZIO login', `${base}/oauth/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'password', username: env.YAZIO_EMAIL, password: env.YAZIO_PASSWORD,
      client_id: env.YAZIO_CLIENT_ID, client_secret: env.YAZIO_CLIENT_SECRET,
    }),
  });
  if (typeof token?.access_token !== 'string' || !token.access_token) throw new Error('YAZIO: missing access token');
  const get = (path) => json(fetcher, 'YAZIO', `${base}${path}`, {
    headers: { Authorization: `Bearer ${token.access_token}` },
  });
  const profile = await get('/user');
  const id = profile?.id ?? profile?.user_id ?? profile?.email?.trim?.().toLowerCase();
  if (typeof id !== 'string' || !id) throw new Error('YAZIO: missing user ID');
  const products = new Map();
  return {
    id,
    async readDay(date) {
      const response = await get(`/user/consumed-items?date=${encodeURIComponent(date)}`);
      const records = [];
      for (const [kind, entries] of groups(response, date)) {
        for (const item of entries) {
          if (!item || typeof item !== 'object') throw new Error(`YAZIO ${date}: invalid diary item`);
          let product = item.product ?? (item.nutrients && item.name ? item : undefined);
          if (!product && typeof item.product_id === 'string' && item.product_id) {
            if (!products.has(item.product_id)) {
              products.set(item.product_id, await get(`/products/${encodeURIComponent(item.product_id)}`));
            }
            product = products.get(item.product_id);
          }
          records.push(toRecord(date, item, product, kind));
        }
      }
      if (new Set(records.map(({ key }) => key)).size !== records.length) {
        throw new Error(`YAZIO ${date}: repeated diary item IDs`);
      }
      return records;
    },
  };
}
