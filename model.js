import { isEmoji } from "./emoji.js";

export const STORAGE_KEY = "onemore.v1";
export const LEGACY_STORAGE_KEY = "daymark.v1";
export const MAX_AMOUNT = Number.MAX_SAFE_INTEGER;
export const MAX_GROUP_NAME = 40;
export const MAX_NOTE = 500;

export const COLORS = {
  violet: { name: "Violet", ink: "#6044c0", tint: "#eee8ff", bar: "#8567ef" },
  mint: { name: "Mint", ink: "#166447", tint: "#def5e9", bar: "#279773" },
  blue: { name: "Blue", ink: "#275798", tint: "#e5f0ff", bar: "#4386dc" },
  amber: { name: "Amber", ink: "#86500f", tint: "#fff0d6", bar: "#ce851c" },
  rose: { name: "Rose", ink: "#a33b62", tint: "#fce7f0", bar: "#cf608e" },
  slate: { name: "Slate", ink: "#495671", tint: "#e8edf5", bar: "#6d7f9f" },
  coral: { name: "Coral", ink: "#a14634", tint: "#ffece5", bar: "#da765e" },
  teal: { name: "Teal", ink: "#1d656e", tint: "#def4f5", bar: "#34939e" },
};

export const PERIODS = { day: "Daily", week: "Weekly", month: "Monthly" };
export const TARGET_TYPES = { goal: "Goal", limit: "Limit" };
export const RANGES = { "7d": "Last 7 days", "30d": "Last 30 days", "90d": "Last 90 days", "12m": "Last 12 months" };
export const emptyState = () => ({ version: 1, groups: {}, activities: [], logs: [], notes: [] });
export const groupName = (groups, color) => groups[color] ?? COLORS[color].name;
export const isAmount = (value, max = MAX_AMOUNT) => Number.isSafeInteger(value) && value >= 1 && value <= max;
const isColor = (color) => typeof color === "string" && Object.hasOwn(COLORS, color);
const isId = (id) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(id);
const isTimestamp = (value) => Number.isSafeInteger(value) && Math.abs(value) <= 8.64e15;
const isNoteText = (text) => typeof text === "string" && text === text.trim() && text.length > 0 && text.length <= MAX_NOTE;

export function localDate(date = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${String(date.getFullYear()).padStart(4, "0")}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function isLocalDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

export function dateFromLocal(value) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

export function validNote(note, activityIds) {
  return note && isId(note.id) && isLocalDate(note.date) && isNoteText(note.text) && isTimestamp(note.at)
    && (note.activityId === undefined || (isId(note.activityId) && (!activityIds || activityIds.has(note.activityId))));
}

function parseNotes(notes, activityIds) {
  if (notes === undefined) return [];
  const error = "The backup has invalid notes.";
  if (!Array.isArray(notes)) throw new Error(error);
  const noteIds = new Set();
  const seen = new Set();
  const parsed = [];
  for (const note of notes) {
    if (!validNote(note, activityIds) || noteIds.has(note.id)) throw new Error(error);
    const key = `${note.activityId ?? ""}:${note.date}`;
    if (seen.has(key)) throw new Error(error);
    noteIds.add(note.id);
    seen.add(key);
    parsed.push(note.activityId === undefined
      ? { id: note.id, date: note.date, text: note.text, at: note.at }
      : { id: note.id, activityId: note.activityId, date: note.date, text: note.text, at: note.at });
  }
  return parsed;
}

export function noteOnDate(notes, date, activityId) {
  return notes.find((note) => note.date === date && note.activityId === activityId);
}

export function notesInBucket(notes, bucket, activityIds) {
  const ids = activityIds ? new Set(activityIds) : null;
  return notes.filter((note) => {
    const day = dateFromLocal(note.date);
    if (day < bucket.start || day >= bucket.end) return false;
    return note.activityId === undefined || !ids || ids.has(note.activityId);
  });
}

function parseGroups(groups = {}) {
  const error = "The backup has invalid group names.";
  if (!groups || typeof groups !== "object" || Array.isArray(groups)) throw new Error(error);
  const pairs = Object.entries(groups);
  if (pairs.some(([color, name]) => !isColor(color) || typeof name !== "string"
    || !name || name !== name.trim() || name.length > MAX_GROUP_NAME)) throw new Error(error);
  return Object.fromEntries(pairs);
}

export function validActivity(activity) {
  return activity && isId(activity.id)
    && typeof activity.name === "string" && activity.name === activity.name.trim() && activity.name.length > 0 && activity.name.length <= 60
    && isColor(activity.color)
    && isEmoji(activity.icon)
    && isAmount(activity.step, 100) && isAmount(activity.target)
    && typeof activity.period === "string" && Object.hasOwn(PERIODS, activity.period)
    && (activity.targetType === undefined || (typeof activity.targetType === "string" && Object.hasOwn(TARGET_TYPES, activity.targetType)))
    && (activity.createdAt === undefined || isTimestamp(activity.createdAt));
}

export function targetStatus(activity, total) {
  const target = BigInt(activity.target);
  if (activity.targetType !== "limit") return total >= target ? "met" : "in-progress";
  if (total < target) return "under";
  return total === target ? "at" : "over";
}

export function parseBackup(text) {
  const data = JSON.parse(text);
  if (!data || data.version !== 1 || !Array.isArray(data.activities) || !Array.isArray(data.logs)) {
    throw new Error("This isn’t a supported OneMore backup.");
  }
  const activityIds = new Set();
  for (const activity of data.activities) {
    if (!validActivity(activity) || activityIds.has(activity.id)) throw new Error("The backup has invalid activities.");
    activityIds.add(activity.id);
  }
  const logIds = new Set();
  const firstLogs = new Map();
  for (const log of data.logs) {
    if (!log || !isId(log.id) || logIds.has(log.id) || !activityIds.has(log.activityId)
      || !isAmount(log.amount) || !isTimestamp(log.at)) {
      throw new Error("The backup has invalid activity entries.");
    }
    logIds.add(log.id);
    const first = firstLogs.get(log.activityId);
    if (first === undefined || log.at < first) firstLogs.set(log.activityId, log.at);
  }
  return {
    version: 1,
    groups: parseGroups(data.groups),
    activities: data.activities.map(({ id, name, color, icon, step, target, period, targetType = "goal", createdAt }) => {
      const activity = { id, name, color, icon, step, target, period, targetType };
      const started = createdAt ?? firstLogs.get(id);
      if (started !== undefined) activity.createdAt = started;
      return activity;
    }),
    logs: data.logs.map(({ id, activityId, amount, at }) => ({ id, activityId, amount, at })),
    notes: parseNotes(data.notes, activityIds),
  };
}

const weekdayIndex = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function zonedParts(date, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone, weekday: "short", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(date).map(({ type, value }) => [type, value]));
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    weekday: weekdayIndex[parts.weekday], hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second),
  };
}

function zonedMidnight(year, month, day, timeZone) {
  let utc = Date.UTC(year, month - 1, day);
  for (let i = 0; i < 4; i++) {
    const parts = zonedParts(new Date(utc), timeZone);
    const delta = Date.UTC(year, month - 1, day) - Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    if (!delta) break;
    utc += delta;
  }
  return new Date(utc);
}

export function startOfDay(date, timeZone) {
  if (!timeZone) {
    const result = new Date(date);
    result.setHours(0, 0, 0, 0);
    return result;
  }
  const { year, month, day } = zonedParts(new Date(date), timeZone);
  return zonedMidnight(year, month, day, timeZone);
}

function addDays(date, count, timeZone) {
  if (!timeZone) {
    const result = new Date(date);
    result.setDate(result.getDate() + count);
    return startOfDay(result);
  }
  const { year, month, day } = zonedParts(startOfDay(date, timeZone), timeZone);
  const shifted = new Date(Date.UTC(year, month - 1, day + count));
  return zonedMidnight(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate(), timeZone);
}

function addMonths(date, count, timeZone) {
  if (!timeZone) {
    const result = new Date(date);
    result.setDate(1);
    result.setMonth(result.getMonth() + count);
    return startOfDay(result);
  }
  const { year, month } = zonedParts(startOfDay(date, timeZone), timeZone);
  const shifted = new Date(Date.UTC(year, month - 1 + count, 1));
  return zonedMidnight(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 1, timeZone);
}

export function periodBounds(period, now = new Date(), timeZone) {
  const day = startOfDay(now, timeZone);
  if (period === "week") {
    const weekday = timeZone ? zonedParts(day, timeZone).weekday : day.getDay();
    const start = addDays(day, -((weekday + 6) % 7), timeZone);
    return [start, addDays(start, 7, timeZone)];
  }
  if (period === "month") return [addMonths(day, 0, timeZone), addMonths(day, 1, timeZone)];
  return [day, addDays(day, 1, timeZone)];
}

export function totalsInRange(logs, start, end) {
  const totals = new Map();
  for (const { activityId, amount, at } of logs) {
    if (at >= +start && at < +end) totals.set(activityId, (totals.get(activityId) ?? 0n) + BigInt(amount));
  }
  return totals;
}

export function chartBuckets(range, now = new Date()) {
  const today = startOfDay(now);
  const end = addDays(today, 1);
  const buckets = [];
  if (range === "12m") {
    for (let offset = -11; offset <= 0; offset++) {
      buckets.push({ start: addMonths(today, offset), end: offset === 0 ? end : addMonths(today, offset + 1) });
    }
  } else {
    const windowDays = range === "90d" ? 90 : range === "30d" ? 30 : 7;
    const start = addDays(end, -windowDays);
    for (let next = start; next < end;) {
      const after = range === "90d"
        ? addDays(next, 7 - ((next.getDay() + 6) % 7))
        : addDays(next, 1);
      const stop = after < end ? after : end;
      buckets.push({ start: next, end: stop });
      next = stop;
    }
  }
  return buckets;
}

export function chartSeries(logs, activityIds, range, now = new Date()) {
  const buckets = chartBuckets(range, now).map((bucket) => ({ ...bucket, amounts: new Map(), total: 0n }));
  const ids = new Set(activityIds);
  for (const { activityId, amount, at } of logs) {
    if (!ids.has(activityId) || at < +buckets[0].start || at >= +buckets.at(-1).end) continue;
    let low = 0;
    let high = buckets.length - 1;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (at < +buckets[mid].end) high = mid;
      else low = mid + 1;
    }
    const bucket = buckets[low];
    bucket.amounts.set(activityId, (bucket.amounts.get(activityId) ?? 0n) + BigInt(amount));
    bucket.total += BigInt(amount);
  }
  return buckets;
}

export function activitiesInScope(activities, scope) {
  if (!scope) return activities;
  const [type, key] = scope.split(":");
  if (type === "group") return activities.filter(({ color }) => color === key);
  if (type === "activity") return activities.filter(({ id }) => id === key);
  return [];
}

export function groupChartAmounts(buckets, activities) {
  const colors = new Map(activities.map(({ id, color }) => [id, color]));
  return buckets.map(({ amounts }) => {
    const groups = new Map();
    for (const [id, amount] of amounts) {
      const color = colors.get(id);
      if (color) groups.set(color, (groups.get(color) ?? 0n) + amount);
    }
    return groups;
  });
}

function firstLogAt(logs, activityId) {
  let first;
  for (const log of logs) {
    if (log.activityId === activityId && (first === undefined || log.at < first)) first = log.at;
  }
  return first;
}

function activityStartDay(activity, logs, now, timeZone) {
  if (isTimestamp(activity.createdAt)) return startOfDay(activity.createdAt, timeZone);
  const first = firstLogAt(logs, activity.id);
  return startOfDay(first ?? now, timeZone);
}

function loggedOnDay(logs, activityId, day, timeZone) {
  const start = +day;
  const end = +addDays(day, 1, timeZone);
  return logs.some((log) => log.activityId === activityId && log.at >= start && log.at < end);
}

function dayKind(activity, logs, day, today, timeZone) {
  if (loggedOnDay(logs, activity.id, day, timeZone)) return "hit";
  if (activity.targetType !== "limit" && +day === +today) return "pending";
  return "miss";
}

export function missedDayStreaks(activity, logs, now = new Date(), timeZone) {
  const today = startOfDay(now, timeZone);
  const start = activityStartDay(activity, logs, now, timeZone);
  const windowStart = addDays(today, -29, timeZone);
  let current = 0;
  for (let day = today; day >= start; day = addDays(day, -1, timeZone)) {
    const kind = dayKind(activity, logs, day, today, timeZone);
    if (kind === "pending") continue;
    if (kind === "hit") break;
    current++;
  }
  let longest = 0;
  let run = 0;
  for (let day = start > windowStart ? start : windowStart; day <= today; day = addDays(day, 1, timeZone)) {
    if (dayKind(activity, logs, day, today, timeZone) === "miss") {
      run++;
      if (run > longest) longest = run;
    } else run = 0;
  }
  return { current, longest };
}

function weekHasLog(logs, activityId, weekStart, timeZone) {
  const weekEnd = addDays(weekStart, 7, timeZone);
  return logs.some((log) => log.activityId === activityId && log.at >= +weekStart && log.at < +weekEnd);
}

export function loggedWeekStreak(activity, logs, now = new Date(), timeZone) {
  const startDay = activityStartDay(activity, logs, now, timeZone);
  let [weekStart] = periodBounds("week", now, timeZone);
  if (!weekHasLog(logs, activity.id, weekStart, timeZone)) weekStart = addDays(weekStart, -7, timeZone);
  let streak = 0;
  while (addDays(weekStart, 7, timeZone) > startDay) {
    if (!weekHasLog(logs, activity.id, weekStart, timeZone)) break;
    streak++;
    weekStart = addDays(weekStart, -7, timeZone);
  }
  return streak;
}

export function parseLocalDateTime(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const date = new Date(value);
  if (year < 1 || date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day
    || date.getHours() !== hour || date.getMinutes() !== minute) return null;
  return +date;
}
