import assert from "node:assert/strict";
import test from "node:test";
import {
  emptyState, validActivity, parseBackup, periodBounds, totalsInRange, chartBuckets, chartSeries, parseLocalDateTime, targetStatus,
  groupName, activitiesInScope, groupChartAmounts,
} from "../model.js";

process.env.TZ = "America/New_York";
const activity = { id: "water", name: "Water", icon: "💧", color: "blue", step: 1, target: 8, period: "day", targetType: "goal" };
const log = (id, activityId, amount, at) => ({ id, activityId, amount, at: +at });
const local = (year, month, day, hour = 0) => new Date(year, month - 1, day, hour);

test("validates activity settings, including both ends of the tap range", () => {
  assert.ok(validActivity(activity));
  assert.ok(validActivity({ ...activity, step: 100, period: "month", targetType: "limit", icon: "🍷" }));
  for (const patch of [
    { step: 0 }, { step: 101 }, { step: 1.5 }, { step: "2" }, { target: 0 }, { target: 2.5 },
    { name: "" }, { name: "  " }, { period: "year" }, { icon: "missing" }, { color: "constructor" }, { color: {} },
    { targetType: "constructor" }, { targetType: null },
  ]) assert.equal(validActivity({ ...activity, ...patch }), false);
});

test("backups round-trip exact amounts and timestamps, including activities with the same icon", () => {
  const backup = {
    version: 1,
    groups: { blue: "Wellness", mint: "Outdoors", teal: "An unused group" },
    activities: [activity, { ...activity, id: "other", name: "Plants", color: "mint", step: 10, period: "week", targetType: "limit" },
      { ...activity, id: "alcohol", name: "Alcohol units", icon: "🍷", targetType: "limit" }],
    logs: [log("a", "water", 3, 1723010940123), log("b", "other", 12, 1723000000123)],
  };
  assert.deepEqual(parseBackup(JSON.stringify(backup)), backup);
  assert.deepEqual(parseBackup(JSON.stringify(emptyState())), emptyState());
});

test("legacy backups keep activities and entries and use defaults for groups and targets", () => {
  const legacy = { ...activity, icon: "⏱️", targetType: undefined };
  const entry = log("1", legacy.id, 4, 1723010940123);
  const restored = parseBackup(JSON.stringify({ version: 1, activities: [legacy], logs: [entry] }));
  assert.deepEqual(restored.activities, [{ ...legacy, targetType: "goal" }]);
  assert.deepEqual(restored.logs, [entry]);
  assert.deepEqual(restored.groups, {});
  assert.equal(groupName(restored.groups, legacy.color), "Blue");
  assert.equal(groupName({ blue: "Wellness" }, legacy.color), "Wellness");
});

test("backups reject malformed group names or colours", () => {
  for (const groups of [null, [], { notAColor: "Fitness" }, { blue: 1 }, { blue: "" }, { blue: " Padded " },
    { blue: "x".repeat(41) }, JSON.parse('{"__proto__":"A group"}')]) {
    assert.throws(() => parseBackup(JSON.stringify({ ...emptyState(), groups })), /group names/i);
  }
});

test("a goal is met at its target, but a limit requires staying strictly below", () => {
  assert.equal(targetStatus(activity, 7n), "in-progress");
  assert.equal(targetStatus(activity, 8n), "met");
  assert.equal(targetStatus(activity, 9n), "met");
  const limit = { ...activity, targetType: "limit" };
  assert.deepEqual([0n, 7n, 8n, 9n].map((total) => targetStatus(limit, total)), ["under", "under", "at", "over"]);

  const monday = local(2026, 12, 7);
  const weekly = { ...limit, period: "week" };
  const entries = [log("1", weekly.id, 8, monday)];
  assert.equal(targetStatus(weekly, totalsInRange(entries, ...periodBounds("week", monday)).get(weekly.id)), "at");
  assert.equal(targetStatus(weekly, totalsInRange(entries, ...periodBounds("week", local(2026, 12, 14))).get(weekly.id) ?? 0n), "under");
});

test("rejects malformed, unsupported, duplicate, or orphaned backup data", () => {
  const entry = log("a", "water", 3, 1723010940123);
  assert.throws(() => parseBackup("{"), SyntaxError);
  for (const payload of [
    null, { version: 2, activities: [], logs: [] },
    { version: 1, activities: [activity, activity], logs: [] },
    { version: 1, activities: [activity], logs: [entry, entry] },
    { version: 1, activities: [], logs: [entry] },
    { version: 1, activities: [activity], logs: [{ ...entry, at: "yesterday" }] },
    { version: 1, activities: [activity], logs: [{ ...entry, amount: -1 }] },
  ]) assert.throws(() => parseBackup(JSON.stringify(payload)), /backup/i);
});

test("goals use local calendar days, Monday-based weeks and whole months", () => {
  const sunday = local(2026, 3, 8, 12);
  const monday = local(2026, 3, 9, 12);
  assert.deepEqual(periodBounds("day", sunday), [local(2026, 3, 8), local(2026, 3, 9)]);
  assert.deepEqual(periodBounds("week", sunday), [local(2026, 3, 2), local(2026, 3, 9)]);
  assert.deepEqual(periodBounds("week", monday), [local(2026, 3, 9), local(2026, 3, 16)]);
  assert.deepEqual(periodBounds("month", local(2026, 12, 31)), [local(2026, 12, 1), local(2027, 1, 1)]);
  assert.equal((+periodBounds("day", sunday)[1] - +periodBounds("day", sunday)[0]) / 3600000, 23);
});

test("totals count saved amounts, include the start, and exclude the next period", () => {
  const [start, end] = periodBounds("day", local(2026, 12, 7));
  const logs = [
    log("0", "water", 9, +start - 1), log("1", "water", 1, start), log("2", "water", 4, +end - 1),
    log("3", "other", 20, start), log("4", "water", 50, end),
  ];
  assert.deepEqual([...totalsInRange(logs, start, end)], [["water", 5n], ["other", 20n]]);
});

test("chart windows have contiguous buckets and end at the next local midnight", () => {
  const now = local(2026, 3, 9, 12);
  const todayEnd = local(2026, 3, 10);
  for (const [range, start] of [
    ["7d", local(2026, 3, 3)], ["30d", local(2026, 2, 8)], ["90d", local(2025, 12, 10)], ["12m", local(2025, 4, 1)],
  ]) {
    const buckets = chartBuckets(range, now);
    assert.deepEqual(buckets[0].start, start, range);
    assert.deepEqual(buckets.at(-1).end, todayEnd, range);
    buckets.slice(1).forEach(({ start }, i) => assert.deepEqual(start, buckets[i].end, range));
    if (range === "90d") buckets.slice(1).forEach(({ start }) => assert.equal(start.getDay(), 1));
  }
  assert.equal(chartBuckets("7d", now).length, 7);
  assert.equal(chartBuckets("30d", now).length, 30);
  assert.equal(chartBuckets("12m", now).length, 12);
});

test("chart sums selected activities separately as well as together", () => {
  const now = local(2026, 12, 7, 14);
  const logs = [
    log("a", "water", 3, local(2026, 12, 1)), log("b", "water", 2, now), log("c", "read", 10, now),
    log("d", "read", 8, local(2026, 11, 30, 23)), log("e", "water", 7, local(2026, 12, 8)),
  ];
  const all = chartSeries(logs, ["water", "read"], "7d", now);
  assert.deepEqual(all.map(({ total }) => total), [3n, 0n, 0n, 0n, 0n, 0n, 12n]);
  assert.deepEqual([...all.at(-1).amounts], [["water", 2n], ["read", 10n]]);
  const individual = chartSeries(logs, ["read"], "7d", now);
  assert.deepEqual(individual.map(({ total }) => total), [0n, 0n, 0n, 0n, 0n, 0n, 10n]);
});

test("charts aggregate activities by their current colour without changing individual logs", () => {
  const now = local(2026, 12, 7, 14);
  const reading = { ...activity, id: "read", color: "violet" };
  const walking = { ...activity, id: "walk" };
  const activities = [activity, reading, walking];
  const logs = [
    log("a", "water", 3, now), log("b", "read", 30, now), log("c", "walk", 5, now),
    log("d", "walk", 1, local(2026, 12, 6, 14)), log("e", "water", 60, local(2026, 11, 28)),
  ];
  assert.deepEqual(activitiesInScope(activities, ""), activities);
  assert.deepEqual(activitiesInScope(activities, "activity:read"), [reading]);
  assert.deepEqual(activitiesInScope(activities, "group:blue"), [activity, walking]);
  assert.deepEqual(activitiesInScope(activities, "group:mint"), []);

  const all = chartSeries(logs, activities.map(({ id }) => id), "7d", now);
  assert.deepEqual(groupChartAmounts(all, activities).at(-1), new Map([["blue", 8n], ["violet", 30n]]));
  assert.deepEqual(all.at(-1).amounts, new Map([["water", 3n], ["read", 30n], ["walk", 5n]]));
  const blue = chartSeries(logs, activitiesInScope(activities, "group:blue").map(({ id }) => id), "7d", now);
  assert.equal(blue.reduce((sum, { total }) => sum + total, 0n), 9n);

  const moved = [activity, reading, { ...walking, color: "violet" }];
  assert.deepEqual(groupChartAmounts(all, moved).at(-1), new Map([["blue", 3n], ["violet", 35n]]));
});

test("valid entry amounts sum exactly even beyond the safe integer range", () => {
  const now = local(2026, 12, 7, 14);
  const logs = [log("a", "water", Number.MAX_SAFE_INTEGER, now), log("b", "water", 2, now)];
  const expected = 9007199254740993n;
  assert.equal(totalsInRange(logs, ...periodBounds("day", now)).get("water"), expected);
  assert.equal(chartSeries(logs, ["water"], "7d", now).at(-1).total, expected);
});

test("manual entries parse local time and reject invalid dates and skipped DST times", () => {
  assert.equal(parseLocalDateTime("2026-12-07T04:05"), +new Date(2026, 11, 7, 4, 5));
  assert.equal(parseLocalDateTime("2024-02-29T04:05"), +new Date(2024, 1, 29, 4, 5));
  for (const value of ["", "2026-02-29T04:05", "2026-03-08T02:30", "2026-01-01T24:00", "2026-01-01T00:00Z"]) {
    assert.equal(parseLocalDateTime(value), null, value);
  }
});
