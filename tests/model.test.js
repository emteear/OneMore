import assert from "node:assert/strict";
import test from "node:test";
import {
  emptyState, validActivity, validNote, parseBackup, periodBounds, totalsInRange, chartBuckets, chartSeries, parseLocalDateTime, targetStatus,
  groupName, activitiesInScope, groupChartAmounts, missedDayStreaks, loggedWeekStreak, localDate, isLocalDate, noteOnDate, notesInBucket,
} from "../model.js";

process.env.TZ = "America/New_York";
const activity = { id: "water", name: "Water", icon: "💧", color: "blue", step: 1, target: 8, period: "day", targetType: "goal", createdAt: +new Date(2026, 0, 1) };
const log = (id, activityId, amount, at) => ({ id, activityId, amount, at: +at });
const local = (year, month, day, hour = 0) => new Date(year, month - 1, day, hour);

test("validates activity settings, including both ends of the tap range", () => {
  assert.ok(validActivity(activity));
  assert.ok(validActivity({ ...activity, step: 100, period: "month", targetType: "limit", icon: "🍷" }));
  for (const patch of [
    { step: 0 }, { step: 101 }, { step: 1.5 }, { step: "2" }, { target: 0 }, { target: 2.5 },
    { name: "" }, { name: "  " }, { period: "year" }, { icon: "missing" }, { color: "constructor" }, { color: {} },
    { targetType: "constructor" }, { targetType: null }, { createdAt: "yesterday" }, { createdAt: 1.5 },
  ]) assert.equal(validActivity({ ...activity, ...patch }), false);
});

test("backups round-trip exact amounts and timestamps, including activities with the same icon", () => {
  const backup = {
    version: 1,
    groups: { blue: "Wellness", mint: "Outdoors", teal: "An unused group" },
    activities: [activity, { ...activity, id: "other", name: "Plants", color: "mint", step: 10, period: "week", targetType: "limit" },
      { ...activity, id: "alcohol", name: "Alcohol units", icon: "🍷", targetType: "limit" }],
    logs: [log("a", "water", 3, 1723010940123), log("b", "other", 12, 1723000000123)],
    notes: [
      { id: "day-note", date: "2026-12-07", text: "Skipping day due to plague", at: 1723010940123 },
      { id: "water-note", activityId: "water", date: "2026-12-07", text: "Upped target as getting too easy", at: 1723010941123 },
    ],
  };
  assert.deepEqual(parseBackup(JSON.stringify(backup)), backup);
  assert.deepEqual(parseBackup(JSON.stringify(emptyState())), emptyState());
});

test("legacy backups keep activities and entries and use defaults for groups and targets", () => {
  const legacy = { id: "water", name: "Water", icon: "⏱️", color: "blue", step: 1, target: 8, period: "day" };
  const entry = log("1", legacy.id, 4, 1723010940123);
  const restored = parseBackup(JSON.stringify({ version: 1, activities: [legacy], logs: [entry] }));
  assert.deepEqual(restored.activities, [{ ...legacy, targetType: "goal", createdAt: entry.at }]);
  assert.deepEqual(restored.logs, [entry]);
  assert.deepEqual(restored.groups, {});
  assert.deepEqual(restored.notes, []);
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
    { version: 1, activities: [activity], logs: [entry], notes: [{ id: "n", date: "2026-12-07", text: "  padded  ", at: 1 }] },
    { version: 1, activities: [activity], logs: [entry], notes: [{ id: "n", activityId: "missing", date: "2026-12-07", text: "Gone", at: 1 }] },
    { version: 1, activities: [activity], logs: [entry], notes: [
      { id: "n1", date: "2026-12-07", text: "One", at: 1 },
      { id: "n2", date: "2026-12-07", text: "Two", at: 2 },
    ] },
  ]) assert.throws(() => parseBackup(JSON.stringify(payload)), /backup/i);
});

test("notes keep one day note and one activity note per local date", () => {
  const dayNote = { id: "day", date: "2026-12-07", text: "Skipping day due to plague", at: 1 };
  const activityNote = { id: "act", activityId: "water", date: "2026-12-07", text: "Upped target as getting too easy", at: 2 };
  assert.ok(validNote(dayNote));
  assert.ok(validNote(activityNote, new Set(["water"])));
  assert.equal(validNote({ ...dayNote, text: "" }), false);
  assert.equal(validNote({ ...dayNote, date: "2026-02-29" }), false);
  assert.equal(isLocalDate("2026-12-07"), true);
  assert.equal(localDate(local(2026, 12, 7, 23)), "2026-12-07");
  const notes = [dayNote, activityNote, { ...activityNote, id: "other", activityId: "read", date: "2026-12-08" }];
  assert.equal(noteOnDate(notes, "2026-12-07"), dayNote);
  assert.equal(noteOnDate(notes, "2026-12-07", "water"), activityNote);
  const bucket = { start: local(2026, 12, 7), end: local(2026, 12, 8) };
  assert.deepEqual(notesInBucket(notes, bucket, ["water"]), [dayNote, activityNote]);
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

test("goal miss streaks skip an unfinished today and ignore days that have any log", () => {
  const now = local(2026, 12, 10, 15);
  const water = { ...activity, createdAt: +local(2026, 12, 6) };
  const logs = [
    log("1", water.id, 8, local(2026, 12, 6)),
    log("2", water.id, 8, local(2026, 12, 7)),
    log("3", water.id, 3, local(2026, 12, 8)),
  ];
  assert.deepEqual(missedDayStreaks(water, logs, now), { current: 1, longest: 1 });
  assert.deepEqual(missedDayStreaks(water, [...logs, log("4", water.id, 1, now)], now), { current: 0, longest: 1 });
});

test("limit miss streaks count days with nothing logged, including today", () => {
  const now = local(2026, 12, 10, 15);
  const drinks = { ...activity, id: "drinks", name: "Drinks", icon: "🍷", target: 2, targetType: "limit", createdAt: +local(2026, 12, 4) };
  const logs = [
    log("1", drinks.id, 2, local(2026, 12, 6)),
    log("2", drinks.id, 1, local(2026, 12, 8)),
  ];
  assert.deepEqual(missedDayStreaks(drinks, logs, now), { current: 2, longest: 2 });
  assert.deepEqual(missedDayStreaks(drinks, [...logs, log("3", drinks.id, 1, now)], now), { current: 0, longest: 2 });
});

test("longest missed streak looks only at the last 30 days and ignores days before the activity existed", () => {
  const now = local(2026, 12, 31, 12);
  const water = { ...activity, createdAt: +local(2026, 12, 10) };
  const logs = [log("1", water.id, 8, local(2026, 12, 20))];
  assert.deepEqual(missedDayStreaks(water, logs, now), { current: 10, longest: 10 });
  const older = { ...activity, createdAt: +local(2026, 11, 1) };
  const olderLogs = [log("2", older.id, 8, local(2026, 11, 20)), log("3", older.id, 8, local(2026, 12, 15))];
  assert.equal(missedDayStreaks(older, olderLogs, now).longest, 15);
});

test("weekly activities still count missed calendar days with nothing logged", () => {
  const walk = { ...activity, id: "walk", name: "Walk", period: "week", target: 3, createdAt: +local(2026, 11, 30) };
  const logs = [log("1", walk.id, 3, local(2026, 12, 2))];
  assert.deepEqual(missedDayStreaks(walk, logs, local(2026, 12, 9, 12)), { current: 6, longest: 6 });
  assert.deepEqual(missedDayStreaks(walk, logs, local(2026, 12, 14, 12)), { current: 11, longest: 11 });
});

test("gap streaks use the requested time zone rather than the runtime zone", () => {
  const timeZone = "America/Los_Angeles";
  const now = new Date("2026-12-25T07:30:00Z");
  const water = { ...activity, createdAt: Date.parse("2026-12-20T20:00:00Z") };
  const logs = [log("1", water.id, 8, Date.parse("2026-12-24T07:30:00Z"))];
  assert.equal(new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now), "2026-12-24");
  assert.deepEqual(missedDayStreaks(water, logs, now, timeZone), { current: 0, longest: 3 });
  assert.deepEqual(periodBounds("day", now, timeZone), [new Date("2026-12-24T08:00:00Z"), new Date("2026-12-25T08:00:00Z")]);
});

test("logged week streaks count consecutive Monday weeks with at least one day logged", () => {
  const water = { ...activity, createdAt: +local(2026, 11, 16) };
  const logs = [
    log("1", water.id, 1, local(2026, 11, 18)),
    log("2", water.id, 1, local(2026, 11, 24)),
    log("3", water.id, 1, local(2026, 12, 2)),
    log("4", water.id, 1, local(2026, 12, 8)),
  ];
  assert.equal(loggedWeekStreak(water, logs, local(2026, 12, 10, 12)), 4);
  assert.equal(loggedWeekStreak(water, logs.slice(0, 3), local(2026, 12, 10, 12)), 3);
  assert.equal(loggedWeekStreak(water, [logs[0], logs[2], logs[3]], local(2026, 12, 10, 12)), 2);
});

test("manual entries parse local time and reject invalid dates and skipped DST times", () => {
  assert.equal(parseLocalDateTime("2026-12-07T04:05"), +new Date(2026, 11, 7, 4, 5));
  assert.equal(parseLocalDateTime("2024-02-29T04:05"), +new Date(2024, 1, 29, 4, 5));
  for (const value of ["", "2026-02-29T04:05", "2026-03-08T02:30", "2026-01-01T24:00", "2026-01-01T00:00Z"]) {
    assert.equal(parseLocalDateTime(value), null, value);
  }
});
