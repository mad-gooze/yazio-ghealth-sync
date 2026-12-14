import { loadEnvFile } from 'node:process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { calendarDay, nextDay } from './dates.mjs';
import { daysToScan } from './reconcile.mjs';
import { connectYazio } from './yazio.mjs';

async function main() {
  const { values } = parseArgs({ options: {
    from: { type: 'string' }, 'last-synced': { type: 'string' }, help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('Usage: npm run preview -- (--from YYYY-MM-DD | --last-synced YYYY-MM-DD)');
    return;
  }
  if ((values.from === undefined) === (values['last-synced'] === undefined)) {
    throw new Error('Specify exactly one of --from or --last-synced');
  }
  try {
    loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url)));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const env = process.env;
  if (env.DIARY_TIME_ZONE) {
    new Intl.DateTimeFormat('en', { timeZone: env.DIARY_TIME_ZONE });
    env.TZ = env.DIARY_TIME_ZONE;
  }
  const firstDay = values.from ?? nextDay(values['last-synced']);
  const { dates } = daysToScan({ firstDay, today: calendarDay() });
  if (!dates.length) {
    console.log('No days to preview');
    return;
  }
  for (const key of ['YAZIO_EMAIL', 'YAZIO_PASSWORD', 'YAZIO_CLIENT_ID', 'YAZIO_CLIENT_SECRET']) {
    if (!env[key]) throw new Error(`Set ${key} in .env`);
  }
  const yazio = await connectYazio(env);
  for (const date of dates) console.log(`${date}: ${(await yazio.readDay(date)).length} entries`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
