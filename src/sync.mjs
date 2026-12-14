import { randomUUID } from 'node:crypto';
import { daysToScan, reconcileDay } from './reconcile.mjs';
import { matches } from './google-health.mjs';

function finishCreate(state, google, save, name) {
  const { date, key, digest, replaces, before } = state.pending;
  const tracked = state.days[date] ??= [];
  if (!google.owns(name) || before.includes(name) || tracked.some((item) => item.name === name)) {
    throw new Error(`Google returned an unexpected record name for ${date}; no retry was sent`);
  }
  state.days[date] = tracked.filter((item) => item.key !== key);
  state.days[date].push({ key, name, digest });
  if (replaces) state.retired.push({ date, name: replaces });
  delete state.pending;
  save();
}

async function recoverCreate(state, google, save, result) {
  const pending = state.pending;
  if (result?.name && result.done !== true) {
    pending.operation = result.name;
    save();
  }
  const op = result?.done === true ? result : pending.operation ? await google.poll(pending.operation) : null;
  if (op?.done === true && op.error) {
    delete state.pending;
    save();
    throw new Error(`Google rejected creation for ${pending.date} (operation code ${Number(op.error.code) || 'unknown'})`);
  }
  if (op?.done === true && google.owns(op.response?.name)) {
    finishCreate(state, google, save, op.response.name);
    return;
  }
  const before = new Set(pending.before);
  const candidates = (await google.list(pending.date)).filter((item) => !before.has(item.name) && matches(item, pending.payload));
  if (candidates.length !== 1) {
    throw new Error(`Google creation for ${pending.date} is unresolved; inspect the journal and Google Health before retrying`);
  }
  finishCreate(state, google, save, candidates[0].name);
}

async function create(state, google, save, date, entry) {
  const before = (await google.list(date)).map((item) => item.name);
  state.pending = { date, ...entry, before };
  save();
  let response;
  try {
    response = await google.create(entry.payload);
  } catch (error) {
    if ([400, 401, 403, 404, 429].includes(error.status)) {
      delete state.pending;
      save();
    }
    throw error;
  }
  await recoverCreate(state, google, save, response);
}

async function deleteRetired(state, google, save) {
  while (state.retired.length) {
    const item = state.retired[0];
    if (!google.owns(item.name)) throw new Error('Journal contains an invalid deletion target');
    let op;
    if (item.operation) {
      op = await google.poll(item.operation);
    } else {
      try {
        op = await google.delete(item.name);
      } catch (error) {
        if (error.status !== 404) throw error;
      }
      if (op?.name && op.done !== true) {
        item.operation = op.name;
        save();
        op = await google.poll(op.name);
      }
    }
    if (op?.done !== true || op.error || !op.response?.dataPoints?.some((point) => point.name === item.name)) {
      if ((await google.list(item.date)).some((point) => point.name === item.name)) {
        delete item.operation;
        save();
        throw new Error(`Google deletion for ${item.date} is not confirmed; the same record will be checked again`);
      }
    }
    state.retired.shift();
    save();
  }
}

export async function sync({ state, save, yazio, google, firstDay, today, binding, dryRun = false, report = () => {} }) {
  if (state.binding && state.binding !== binding) throw new Error('The journal belongs to different accounts, OAuth client or diary time zone');
  if (!state.firstDay && !firstDay) throw new Error('First run requires --from or --last-synced');
  if (state.firstDay && firstDay && firstDay !== state.firstDay) throw new Error('The first date is already pinned to the journal');
  const start = state.firstDay ?? firstDay;
  if (start > today) throw new Error('First sync day is in the future');
  const { dates, auditDay } = daysToScan({
    firstDay: start, today, lastScanned: state.lastScanned, trackedDays: Object.keys(state.days), auditAfter: state.auditAfter,
  });
  if (!dryRun) {
    state.binding = binding;
    state.firstDay = start;
    save();
    if (state.pending) await recoverCreate(state, google, save);
    await deleteRetired(state, google, save);
  }
  const scanId = randomUUID();
  for (const date of [...dates.filter((value) => value !== auditDay), ...auditDay ? [auditDay] : []]) {
    const snapshot = await yazio.readDay(date);
    const tracked = state.days[date] ?? [];
    const plan = reconcileDay(snapshot, tracked, scanId);
    const counts = {
      add: plan.upserts.filter((item) => !item.replaces).length,
      replace: plan.upserts.filter((item) => item.replaces).length,
      delete: plan.removed.length,
      awaiting: plan.observations.filter((item) => item.missingSince).length,
    };
    if (!dryRun) {
      state.days[date] = tracked;
      for (const observation of plan.observations) {
        tracked.find((item) => item.key === observation.key).missingSince = observation.missingSince;
      }
      save();
      for (const entry of plan.upserts) {
        await create(state, google, save, date, entry);
        await deleteRetired(state, google, save);
      }
      if (plan.removed.length) {
        const keys = new Set(plan.removed.map((item) => item.key));
        state.days[date] = state.days[date].filter((item) => !keys.has(item.key));
        state.retired.push(...plan.removed.map(({ name }) => ({ date, name })));
        save();
        await deleteRetired(state, google, save);
      }
      if (date === auditDay) state.auditAfter = date;
      else if (!state.lastScanned || date > state.lastScanned) state.lastScanned = date;
      save();
    }
    report(date, counts);
  }
}
