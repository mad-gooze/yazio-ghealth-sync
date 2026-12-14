import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectYazio } from '../src/yazio.mjs';

const date = '2026-11-29';
const item = { id: 'food-1', product_id: 'product-1', date: `${date} 08:30:00`, daytime: 'breakfast', amount: 150 };
const product = {
  name: 'Example food', base_unit: 'g',
  nutrients: { 'energy.energy': 2, 'nutrient.carb': 0.2, 'nutrient.fat': 0.04, 'nutrient.protein': 0.1 },
};

function mock(diary) {
  return async (url) => {
    const { pathname, searchParams } = new URL(url);
    switch (pathname) {
      case '/v15/oauth/token': return Response.json({ access_token: 'test-token' });
      case '/v15/user': return Response.json({ email: 'example@example.invalid' });
      case '/v15/user/consumed-items':
        assert.equal(searchParams.get('date'), date);
        return Response.json(diary);
      case '/v15/products/product-1': return Response.json(product);
      default: throw new Error('Unexpected fixture endpoint');
    }
  };
}

test('loads product details and scales per-gram nutrients to the portion', async () => {
  const source = await connectYazio({}, mock([item]));
  const [entry] = await source.readDay(date);
  assert.equal(entry.payload.nutritionLog.mealType, 'BREAKFAST');
  assert.equal(entry.payload.nutritionLog.serving, undefined);
  assert.deepEqual(entry.payload.nutritionLog.energy, { kcal: 300 });
  assert.deepEqual(entry.payload.nutritionLog.totalCarbohydrate, { grams: 30 });
  assert.deepEqual(entry.payload.nutritionLog.totalFat, { grams: 6 });
  assert.deepEqual(entry.payload.nutritionLog.nutrients, [{ nutrient: 'PROTEIN', quantity: { grams: 15 } }]);
});

test('uses quick-entry totals directly even without a portion weight', async () => {
  const quick = { id: 'quick-1', name: 'Example quick entry', daytime: 'snack', date, nutrients: {
    'energy.energy': 247, 'nutrient.carb': 20, 'nutrient.fat': 11, 'nutrient.protein': 17,
  } };
  const source = await connectYazio({}, mock({ products: [], recipe_portions: [], simple_products: [quick] }));
  const [entry] = await source.readDay(date);
  assert.deepEqual(entry.payload.nutritionLog.energy, { kcal: 247 });
  assert.deepEqual(entry.payload.nutritionLog.nutrients, [{ nutrient: 'PROTEIN', quantity: { grams: 17 } }]);
});

test('rejects partial diary objects rather than treating missing groups as empty', async () => {
  const source = await connectYazio({}, mock({ products: [] }));
  await assert.rejects(source.readDay(date), /unrecognized diary response/);
});

test('accepts a complete empty diary', async () => {
  const source = await connectYazio({}, mock({ products: [], recipe_portions: [], simple_products: [] }));
  assert.deepEqual(await source.readDay(date), []);
});
