import { isEmoji } from "./emoji.js";

export const STORAGE_KEY = "onemore.v1";
export const MAX_AMOUNT = Number.MAX_SAFE_INTEGER;
export const MAX_GROUP_NAME = 40;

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
export const emptyState = () => ({ version: 1, groups: {}, activities: [], logs: [] });
export const groupName = (groups, color) => groups[color] ?? COLORS[color].name;
export const isAmount = (value, max = MAX_AMOUNT) => Number.isSafeInteger(value) && value >= 1 && value <= max;
const isColor = (color) => typeof color === "string" && Object.hasOwn(COLORS, color);
const isId = (id) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(id);
const isTimestamp = (value) => Number.isSafeInteger(value) && Math.abs(value) <= 8.64e15;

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
    && (activity.targetType === undefined || (typeof activity.targetType === "string" && Object.hasOwn(TARGET_TYPES, activity.targetType)));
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
  for (const log of data.logs) {
    if (!log || !isId(log.id) || logIds.has(log.id) || !activityIds.has(log.activityId)
      || !isAmount(log.amount) || !isTimestamp(log.at)) {
      throw new Error("The backup has invalid activity entries.");
    }
    logIds.add(log.id);
  }
  return {
    version: 1,
    groups: parseGroups(data.groups),
    activities: data.activities.map(({ id, name, color, icon, step, target, period, targetType = "goal" }) =>
      ({ id, name, color, icon, step, target, period, targetType })),
    logs: data.logs.map(({ id, activityId, amount, at }) => ({ id, activityId, amount, at })),
  };
}

export function startOfDay(date) {
  const result = new Date(date);
  result.setHours(0, 0, 0, 0);
  return result;
}

function addDays(date, count) {
  const result = new Date(date);
  result.setDate(result.getDate() + count);
  return startOfDay(result);
}

function addMonths(date, count) {
  const result = new Date(date);
  result.setDate(1);
  result.setMonth(result.getMonth() + count);
  return startOfDay(result);
}

export function periodBounds(period, now = new Date()) {
  const day = startOfDay(now);
  if (period === "week") {
    const start = addDays(day, -((day.getDay() + 6) % 7));
    return [start, addDays(start, 7)];
  }
  if (period === "month") return [addMonths(day, 0), addMonths(day, 1)];
  return [day, addDays(day, 1)];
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

export function parseLocalDateTime(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const date = new Date(value);
  if (year < 1 || date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day
    || date.getHours() !== hour || date.getMinutes() !== minute) return null;
  return +date;
}
