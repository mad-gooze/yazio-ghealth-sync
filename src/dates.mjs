export function day(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error('Expected a date in YYYY-MM-DD format');
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) {
    throw new Error('Invalid calendar date');
  }
  return value;
}

export function nextDay(value, delta = 1) {
  const date = new Date(`${day(value)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return day(date.toISOString().slice(0, 10));
}

export function calendarDay(date = new Date()) {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const number = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${number}`;
}

export function interval(date, value, meal) {
  const defaults = { BREAKFAST: '08', LUNCH: '12', DINNER: '19', SNACK: '16' };
  const source = value ?? date;
  if (typeof source !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(source)) {
    throw new Error(`YAZIO ${date}: unrecognized diary timestamp`);
  }
  const local = source.length === 10;
  const start = new Date(local ? `${source}T${defaults[meal]}:00:00` : source.replace(' ', 'T'));
  if (!Number.isFinite(+start) || calendarDay(start) !== date) {
    throw new Error(`YAZIO ${date}: timestamp outside the requested day; verify DIARY_TIME_ZONE`);
  }
  const end = new Date(+start + 1000);
  return {
    startTime: start.toISOString(), startUtcOffset: `${-start.getTimezoneOffset() * 60}s`,
    endTime: end.toISOString(), endUtcOffset: `${-end.getTimezoneOffset() * 60}s`,
  };
}
