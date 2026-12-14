import process, { loadEnvFile } from 'node:process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { authorize } from './auth.mjs';
import { connectGoogle } from './google-health.mjs';
import { connectYazio } from './yazio.mjs';
import { calendarDay, day, nextDay } from './dates.mjs';
import { lock, readPrivate, readState, writePrivate } from './state.mjs';
import { sync } from './sync.mjs';

const dir = fileURLToPath(new URL('../.data/', import.meta.url));

async function main() {
  const args = process.argv.slice(2);
  const auth = args[0] === 'auth';
  const { values } = parseArgs({ args: auth ? args.slice(1) : args, options: {
    from: { type: 'string' }, 'last-synced': { type: 'string' }, 'dry-run': { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('Usage: npm run auth | npm run sync -- [--from YYYY-MM-DD | --last-synced YYYY-MM-DD] [--dry-run]');
    return;
  }
  if (values.from !== undefined && values['last-synced'] !== undefined) throw new Error('Choose either --from or --last-synced');
  if (auth && Object.keys(values).length) throw new Error('Auth takes no arguments');
  const firstDay = values.from !== undefined ? day(values.from) : values['last-synced'] !== undefined ? nextDay(values['last-synced']) : undefined;
  try {
    loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url)));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const env = process.env;
  const required = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'];
  if (!auth) required.push('YAZIO_EMAIL', 'YAZIO_PASSWORD', 'YAZIO_CLIENT_ID', 'YAZIO_CLIENT_SECRET');
  for (const key of required) if (!env[key]) throw new Error(`Set ${key} in .env`);
  const zone = new Intl.DateTimeFormat('en', { timeZone: env.DIARY_TIME_ZONE || undefined }).resolvedOptions().timeZone;
  env.TZ = zone;
  const release = lock(dir);
  try {
    const tokenPath = join(dir, 'google-token.json');
    if (auth) {
      const refreshToken = await authorize(env);
      await connectGoogle(env, refreshToken);
      writePrivate(tokenPath, { refreshToken });
      console.log('Google Health authorization saved');
      return;
    }
    const { state, save } = readState(dir);
    if (!firstDay && !state.firstDay) throw new Error('First run requires --from or --last-synced');
    const token = readPrivate(tokenPath, null);
    if (typeof token?.refreshToken !== 'string' || !token.refreshToken) throw new Error('Run npm run auth first');
    const [yazio, google] = await Promise.all([connectYazio(env), connectGoogle(env, token.refreshToken)]);
    const binding = createHash('sha256').update(JSON.stringify([yazio.id, google.id, env.GOOGLE_CLIENT_ID, zone])).digest('hex');
    await sync({ state, save, yazio, google, binding, firstDay, today: calendarDay(), dryRun: values['dry-run'],
      report(date, { add, replace, delete: removed, awaiting }) {
        if (values['dry-run'] || add || replace || removed || awaiting) {
          console.log(`${date}: add=${add} replace=${replace} delete=${removed} awaiting=${awaiting}`);
        }
      },
    });
  } finally {
    release();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
