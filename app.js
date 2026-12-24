import {
  STORAGE_KEY, LEGACY_STORAGE_KEY, COLORS, PERIODS, TARGET_TYPES, RANGES, MAX_AMOUNT, MAX_GROUP_NAME, MAX_NOTE, emptyState, validActivity, validNote, groupName,
  parseBackup, periodBounds, totalsInRange, chartSeries, parseLocalDateTime, targetStatus,
  activitiesInScope, groupChartAmounts, missedDayStreaks, loggedWeekStreak, localDate, isLocalDate, noteOnDate, notesInBucket, dateFromLocal,
} from "./model.js";
import { emojiLabel, searchEmoji } from "./emoji.js";
import { BACKUP_SETTINGS_KEY, BackupError, createAutoBackup, parseBackupUrl, validBackupKey } from "./auto-backup.js";

const paths = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  chart: '<path d="M4 4v16h16M8 15l4-4 3 2 5-6"/>',
  settings: '<path d="M10 3h4l.5 2.4 2 .9 2.1-.9 2 3.4-1.6 1.7v3l1.6 1.7-2 3.4-2.1-.9-2 .9L14 21h-4l-.5-2.4-2-.9-2.1.9-2-3.4L5 13.5v-3L3.4 8.8l2-3.4 2.1.9 2-.9L10 3Z"/><circle cx="12" cy="12" r="3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  arrow: '<path d="M19 12H5m7-7-7 7 7 7"/>',
  right: '<path d="M5 12h14m-7-7 7 7-7 7"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4"/>',
  phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
  trash: '<path d="M3 6h18M8 6V3h8v3m3 0-1 15H6L5 6m5 4v7m4-7v7"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  spark: '<path d="M12 2c0 6 4 10 10 10-6 0-10 4-10 10 0-6-4-10-10-10 6 0 10-4 10-10Z"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  warning: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 4h.01"/>',
  note: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
};

const glyph = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
const html = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const number = new Intl.NumberFormat();
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const friendlyDate = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });
const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const monthName = new Intl.DateTimeFormat(undefined, { month: "short" });
const recordDate = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const clockTime = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const fmt = (value) => number.format(value);
const windowNames = { day: "today", week: "this week", month: "this month" };
const limitLabels = { under: "Under limit", at: "At limit", over: "Over limit" };
const targetHints = { goal: "Reach at least this amount.", limit: "Keep your total strictly below this amount." };
const suggestions = [
  { name: "Drink water", icon: "💧", color: "blue", step: 1, target: 8, period: "day" },
  { name: "Read", icon: "📚", color: "violet", step: 10, target: 30, period: "day" },
  { name: "Go for a walk", icon: "👟", color: "mint", step: 1, target: 3, period: "week" },
];
const blankActivity = { name: "", icon: "✨", color: "violet", step: 1, target: 1, period: "day" };
const main = document.querySelector("#content");
const dialog = document.querySelector("#dialog");
const dialogContent = document.querySelector("#dialog-content");
const toast = document.querySelector("#toast");
const announcement = document.querySelector("#announcement");
let state = emptyState();
let readError = "";
let progress = { scope: "", range: "7d" };
let restoreFocus = null;
let installPrompt = null;
let toastTimer;
let renderedDay;
let backupConfig = null;
let backupStatus = "Off";
const autoBackup = createAutoBackup({
  readSnapshot() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_STORAGE_KEY);
      return saved === null ? null : JSON.stringify({
        ...parseBackup(saved), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
    } catch {
      throw new BackupError("Couldn’t read the data on this device. The remote backup hasn’t been changed.");
    }
  },
  onStatus(message) {
    backupStatus = message;
    for (const node of dialog.querySelectorAll("[data-backup-status]")) node.textContent = message;
  },
});

function refreshBackupConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem(BACKUP_SETTINGS_KEY));
    const url = parseBackupUrl(saved?.url);
    backupConfig = url && validBackupKey.test(saved.token) ? { url, token: saved.token } : null;
  } catch {
    backupConfig = null;
  }
  autoBackup.configure(backupConfig);
}

function withCreatedAt(snapshot, now = Date.now()) {
  let changed = false;
  const firstLogs = new Map();
  for (const log of snapshot.logs) {
    const first = firstLogs.get(log.activityId);
    if (first === undefined || log.at < first) firstLogs.set(log.activityId, log.at);
  }
  const activities = snapshot.activities.map((activity) => {
    if (activity.createdAt !== undefined) return activity;
    changed = true;
    return { ...activity, createdAt: firstLogs.get(activity.id) ?? now };
  });
  return changed ? { ...snapshot, activities } : snapshot;
}

function readState() {
  const current = localStorage.getItem(STORAGE_KEY);
  const saved = current ?? localStorage.getItem(LEGACY_STORAGE_KEY);
  if (saved === null) return emptyState();
  const parsed = parseBackup(saved);
  const snapshot = withCreatedAt(parsed);
  if (current === null || snapshot.activities.some((activity, index) => activity.createdAt !== JSON.parse(saved).activities[index]?.createdAt)) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot)); } catch { /* Keep the in-memory start dates if storage is unavailable. */ }
  }
  return snapshot;
}

function refreshState() {
  try {
    state = readState();
    readError = "";
  } catch {
    readError = "OneMore couldn’t read the data on this device. Existing data hasn’t been changed. Check your browser’s storage settings or restore a backup.";
  }
}

function save(change, replacement) {
  try {
    const next = replacement ?? change(readState());
    if (!next) return false;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    state = next;
    readError = "";
  } catch {
    const message = "Couldn’t save your changes. Check whether browser storage is available and has free space.";
    const error = dialog.open && dialog.querySelector(".form-error");
    if (error) error.textContent = message;
    else showToast(message);
    return false;
  }
  autoBackup.queue();
  return true;
}

function newId() {
  return globalThis.crypto?.randomUUID?.() ?? [...crypto.getRandomValues(new Uint8Array(16))]
    .map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function route() {
  const hash = location.hash.slice(1);
  if (hash === "progress") return { page: "progress" };
  if (hash.startsWith("history/")) {
    const activity = state.activities.find(({ id }) => id === hash.slice(8));
    if (activity) return { page: "history", activity };
  }
  return { page: "today" };
}

const theme = (color) => `--accent:${COLORS[color].ink};--tint:${COLORS[color].tint};--bar:${COLORS[color].bar}`;
const token = (activity) => `<span class="activity-icon" style="${theme(activity.color)}" aria-hidden="true">${activity.icon}</span>`;
const swatch = (color) => `<span class="group-swatch" style="${theme(color)}" aria-hidden="true"></span>`;
const palette = Object.keys(COLORS);
const nameForGroup = (color) => groupName(state.groups, color);
const groupOption = (color) => {
  const name = nameForGroup(color);
  return name === COLORS[color].name ? name : `${name} (${COLORS[color].name})`;
};
const usedColors = (activities) => {
  const colors = new Set(activities.map(({ color }) => color));
  return palette.filter((color) => colors.has(color));
};
const focusAttr = (key) => `data-focus="${key}"`;

function iconButton(icon, label, action, id = "", key = action) {
  return `<button type="button" class="icon-button" aria-label="${html(label)}" title="${html(label)}" data-action="${action}" data-id="${id}" ${focusAttr(id ? `${key}-${id}` : key)}>${glyph(icon)}</button>`;
}

function addButton(activity, className = "button log-button") {
  return `<button type="button" class="${className}" data-action="log" data-id="${activity.id}" ${focusAttr(`log-${activity.id}`)}
    aria-label="${html(`Log ${activity.step} for ${activity.name}`)}">${glyph("plus")}${fmt(activity.step)}<span class="log-text"> Log</span></button>`;
}

function dayCount(count) {
  return `${fmt(count)} ${count === 1 ? "day" : "days"}`;
}

function notePreview(note) {
  return note ? `<p class="note-preview">${glyph("note")}<span>${html(note.text)}</span></p>` : "";
}

function activityCard(activity, amount, now) {
  const isLimit = activity.targetType === "limit";
  const status = targetStatus(activity, amount);
  const full = status !== "under" && status !== "in-progress";
  const width = full ? 100 : Number(amount) / activity.target * 100;
  const targetName = isLimit ? "limit" : "goal";
  const valueText = isLimit
    ? `${fmt(amount)} logged ${windowNames[activity.period]}; limit ${fmt(activity.target)}. ${limitLabels[status]}.`
    : `${fmt(amount)} of ${fmt(activity.target)} ${windowNames[activity.period]}`;
  const statusBadge = isLimit
    ? `<span class="limit-status">${status === "under" ? "" : glyph("warning")}${limitLabels[status]}</span>`
    : full ? `<span class="goal-hit">${glyph("check")} Goal met</span>` : `<span class="muted">${Math.floor(width)}%</span>`;
  const { current, longest } = missedDayStreaks(activity, state.logs, now);
  const streakNow =  `Gap ${dayCount(current)}`;
  const streakBest = `Longest gap ${dayCount(longest)}`;
  const weeks = loggedWeekStreak(activity, state.logs, now);
  const weekLabel = `${fmt(weeks)} consecutive ${weeks === 1 ? "week" : "weeks"} with at least one day logged`;
  const badge = current >= 7
    ? `<span class="streak-badge ${isLimit ? "streak-badge-clear" : "streak-badge-miss"}" title="${html(isLimit ? "7 or more days with nothing logged" : "7 or more missed days")}" aria-label="${html(isLimit ? "Gold star: 7 or more days with nothing logged" : "Frown: 7 or more missed days")}">${isLimit ? "⭐" : "☹️"}</span>`
    : "";
  const note = noteOnDate(state.notes, localDate(now), activity.id);
  return `<article class="activity-card" data-target-status="${status}" style="${theme(activity.color)}">
    <div class="tile-top">
      ${token(activity)}
      <div class="tile-title"><h3>${html(activity.name)}</h3><span>${PERIODS[activity.period]} ${targetName} · ${html(nameForGroup(activity.color))}</span></div>
      <div class="tile-actions">
        ${badge}
        <span class="week-streak" title="${html(weekLabel)}" aria-label="${html(weekLabel)}">${glyph("flame")}<strong>${fmt(weeks)}</strong></span>
        <a class="icon-button" href="#history/${activity.id}" aria-label="${html(`${activity.name} history`)}" title="History" ${focusAttr(`history-${activity.id}`)}>${glyph("list")}</a>
        ${iconButton("settings", `${activity.name} settings`, "edit", activity.id)}
      </div>
    </div>
    <div class="tile-progress">
      <div class="progress-label"><span><strong>${fmt(amount)}</strong> <span class="muted">/ ${fmt(activity.target)}</span></span>
        ${statusBadge}
      </div>
      <div class="meter" role="${isLimit ? "meter" : "progressbar"}" aria-label="${html(`${activity.name} ${targetName}`)}" aria-valuemin="0" aria-valuemax="${activity.target}"
        aria-valuenow="${full ? activity.target : amount}" aria-valuetext="${html(valueText)}"><span style="width:${width}%"></span></div>
      ${notePreview(note)}
    </div>
    <p class="tile-streaks"><span>${html(streakNow)}</span><span>${html(streakBest)}</span></p>
    <div class="tile-bottom">${addButton(activity)}${iconButton("note", note ? `${activity.name} note` : `Add a note for ${activity.name}`, "activity-note", activity.id)}</div>
  </article>`;
}

function renderToday(now) {
  const totals = Object.fromEntries(Object.keys(PERIODS).map((period) => [period, totalsInRange(state.logs, ...periodBounds(period, now))]));
  const amountFor = (activity) => totals[activity.period].get(activity.id) ?? 0n;
  const hasLimits = state.activities.some(({ targetType }) => targetType === "limit");
  const onTrack = state.activities.filter((item) => {
    const status = targetStatus(item, amountFor(item));
    return status === "met" || status === "under";
  }).length;
  const [start, end] = periodBounds("day", now);
  const entries = state.logs.filter(({ at }) => at >= +start && at < +end).length;
  const today = localDate(now);
  const dayNote = noteOnDate(state.notes, today);
  return `<section class="hero" aria-label="Today’s summary">
    <time class="eyebrow" datetime="${today}">${glyph("calendar")} ${html(friendlyDate.format(now))}</time>
    <div class="hero-stats">
      <div><strong>${fmt(entries)}</strong><span>${entries === 1 ? "entry" : "entries"} today</span></div>
      <div><strong>${fmt(onTrack)} <small>/ ${fmt(state.activities.length)}</small></strong><span>${hasLimits ? "targets on track" : "goals met"}</span></div>
    </div>
    ${dayNote ? `<p class="hero-note">${glyph("note")}<span>${html(dayNote.text)}</span></p>` : ""}
  </section>
  <section class="activities" aria-labelledby="activity-heading">
    <div class="section-head">
      <div><span class="eyebrow section-kicker">Your routine</span><h1 id="activity-heading">Activities</h1></div>
      <div class="section-actions">
        <button type="button" class="button secondary" data-action="day-note" ${focusAttr("day-note")}>${glyph("plus")} Log</button>
        <button type="button" class="button primary" data-action="new" ${focusAttr("new")}>${glyph("plus")} New activity</button>
      </div>
    </div>
    ${state.activities.length ? `<div class="tile-grid">${state.activities.map((item) => activityCard(item, amountFor(item), now)).join("")}</div>` : `
      <div class="empty-card">
        <div class="empty-icon">${glyph("spark")}</div>
        <h3>Start with one small thing</h3>
        <p>Choose an activity below to get started, or make one of your own.</p>
        <div class="suggestions">${suggestions.map((item, index) => `<button type="button" class="suggestion" data-action="preset" data-id="${index}" ${focusAttr(`preset-${index}`)}><span aria-hidden="true">${item.icon}</span>${item.name}${glyph("right")}</button>`).join("")}</div>
      </div>`}
  </section>`;
}

function dateSpan(bucket, range) {
  if (range === "12m") return `${monthName.format(bucket.start)} ${bucket.start.getFullYear()}`;
  if (range !== "90d") return shortDate.format(bucket.start);
  const last = new Date(+bucket.end - 1);
  return last.getDate() === bucket.start.getDate() ? shortDate.format(bucket.start) : `${shortDate.format(bucket.start)} – ${shortDate.format(last)}`;
}

function chart(activities, buckets) {
  const range = progress.range;
  const max = Math.max(1, ...buckets.map(({ total }) => Number(total)));
  const power = 10 ** Math.floor(Math.log10(Math.max(1, max / 4)));
  const tick = Math.ceil(max / (4 * power)) * power;
  const scale = 4 * tick;
  const byGroup = !progress.scope.startsWith("activity:");
  const groupedColors = byGroup ? usedColors(activities) : [];
  const series = byGroup ? groupedColors.map((color) => {
    const name = nameForGroup(color);
    const duplicate = groupedColors.some((other) => other !== color && nameForGroup(other) === name);
    return { id: color, color, name: duplicate ? groupOption(color) : name };
  }) : activities;
  const stacks = byGroup ? groupChartAmounts(buckets, activities) : buckets.map(({ amounts }) => amounts);
  const summed = new Map(series.map(({ id }) => [id, 0n]));
  for (const stack of stacks) {
    for (const [id, amount] of stack) summed.set(id, summed.get(id) + amount);
  }
  const total = buckets.reduce((sum, bucket) => sum + bucket.total, 0n);
  const title = progress.scope.startsWith("group:") ? `${nameForGroup(activities[0].color)} totals` : "Activity totals";
  const description = !progress.scope && series.length > 1 ? "Amounts are stacked by group."
    : activities.length > 1 ? "Amounts from the selected activities are added together."
    : "Amount logged over the selected time frame.";
  const labelIndices = new Set([0, ...[1, 2, 3].map((i) => Math.round(i * (buckets.length - 1) / 3))]);
  const activityIds = activities.map(({ id }) => id);
  const names = new Map(activities.map(({ id, name }) => [id, name]));
  const bucketNotes = buckets.map((bucket) => notesInBucket(state.notes, bucket, activityIds));
  const hasNotes = bucketNotes.some((notes) => notes.length);
  const noteLine = (note) => note.activityId
    ? `${html(names.get(note.activityId) ?? "Activity")}: ${html(note.text)}`
    : html(note.text);
  return `<section class="chart-card" aria-labelledby="chart-heading">
    <div class="chart-header"><div><h2 id="chart-heading">${html(title)}</h2><p>${description}</p></div>
      <div class="chart-total"><strong>${fmt(total)}</strong><span>Total logged</span></div></div>
    <div class="plot" aria-hidden="true">
      <div class="plot-scale">${[4, 3, 2, 1, 0].map((i) => `<span>${compact.format(i * tick)}</span>`).join("")}</div>
      <div class="plot-graph">
        <div class="plot-lines"><i></i><i></i><i></i><i></i><i></i></div>
        <div class="plot-bars">${buckets.map((bucket, index) => {
          const notes = bucketNotes[index];
          return `<div class="bar-slot${notes.length ? " has-note" : ""}" title="${html(`${dateSpan(bucket, range)}: ${fmt(bucket.total)}${notes.length ? ` · ${notes.length} ${notes.length === 1 ? "note" : "notes"}` : ""}`)}">
          ${notes.length ? `<span class="bar-note">${glyph("note")}</span>` : ""}
          <div class="bar-stack">
          ${series.map(({ id, color }) => stacks[index].has(id) ? `<span style="height:${(Number(stacks[index].get(id)) / scale) * 100}%;background:${COLORS[color].bar}"></span>` : "").join("")}
        </div></div>`;
        }).join("")}</div>
        <div class="plot-dates">${buckets.map((bucket, index) => labelIndices.has(index)
          ? `<span style="--label-position:${((index + 0.5) / buckets.length) * 100}%">${html(range === "12m" ? monthName.format(bucket.start) : shortDate.format(bucket.start))}</span>` : "").join("")}</div>
      </div>
    </div>
    ${total || hasNotes ? "" : '<p class="chart-empty">No entries in this time frame yet.</p>'}
    <ul class="legend">${series.map(({ id, name, color }) => `<li><span style="background:${COLORS[color].bar}"></span>${html(name)} <strong>${fmt(summed.get(id))}</strong></li>`).join("")}</ul>
    <details class="chart-data"><summary>View chart data</summary><ul>${buckets.map((bucket, index) => `<li><div><strong>${html(dateSpan(bucket, range))}</strong><strong>${fmt(bucket.total)}</strong></div>
      ${activities.length > 1 && bucket.total ? `<span>${activities.filter(({ id }) => bucket.amounts.has(id)).map(({ id, name }) => `${html(name)}: ${fmt(bucket.amounts.get(id))}`).join(" · ")}</span>` : ""}
      ${bucketNotes[index].length ? `<span class="chart-notes">${bucketNotes[index].map((note) => `${glyph("note")}${noteLine(note)}`).join(" · ")}</span>` : ""}</li>`).join("")}</ul></details>
  </section>`;
}

function renderProgress(now) {
  let activities = activitiesInScope(state.activities, progress.scope);
  if (!activities.length) {
    progress.scope = "";
    activities = state.activities;
  }
  const scopeOption = (value, label) => `<option value="${value}" ${value === progress.scope ? "selected" : ""}>${html(label)}</option>`;
  return `<div class="page-head"><span class="eyebrow section-kicker">${glyph("chart")} The bigger picture</span><h1>Progress<span>.</span></h1>
    <p>See what you’ve logged and how it adds up over time.</p></div>
  ${activities.length ? `<div class="filters">
    <label>Activity or group<select id="scope-filter" ${focusAttr("scope-filter")}>${scopeOption("", "All activities")}
      <optgroup label="Groups">${usedColors(state.activities).map((color) => scopeOption(`group:${color}`, groupOption(color))).join("")}</optgroup>
      <optgroup label="Activities">${state.activities.map(({ id, name }) => scopeOption(`activity:${id}`, name)).join("")}</optgroup></select></label>
    <label>Time frame<select id="range-filter" ${focusAttr("range-filter")}>${Object.entries(RANGES).map(([id, label]) => `<option value="${id}" ${id === progress.range ? "selected" : ""}>${label}</option>`).join("")}</select></label>
  </div>
  ${chart(activities, chartSeries(state.logs, activities.map(({ id }) => id), progress.range, now))}
  <section class="quick-section" aria-labelledby="quick-heading"><div class="section-head"><div><span class="eyebrow section-kicker">Keep it going</span><h2 id="quick-heading">Quick log</h2></div></div>
    <div class="quick-list">${activities.map((item) => {
      const note = noteOnDate(state.notes, localDate(now), item.id);
      return `<div class="quick-row" style="${theme(item.color)}">
      ${token(item)}<a href="#history/${item.id}" ${focusAttr(`history-${item.id}`)}>${html(item.name)}${note ? ` ${glyph("note")}` : ""}</a>
      ${iconButton("note", note ? `${item.name} note` : `Add a note for ${item.name}`, "activity-note", item.id)}
      ${addButton(item, "button log-button small")}
    </div>`;
    }).join("")}</div>
  </section>` : `<div class="empty-card"><div class="empty-icon">${glyph("chart")}</div><h2>No activities to graph yet</h2>
    <p>Add an activity and your progress will show up here.</p><button class="button primary" type="button" data-action="new" ${focusAttr("new")}>${glyph("plus")} New activity</button></div>`}`;
}

function renderHistory(activity) {
  const logs = state.logs.filter(({ activityId }) => activityId === activity.id).sort((a, b) => b.at - a.at);
  const notes = state.notes.filter(({ activityId }) => activityId === activity.id);
  const groups = new Map();
  for (const log of logs) {
    const date = localDate(new Date(log.at));
    if (!groups.has(date)) groups.set(date, { logs: [], note: null });
    groups.get(date).logs.push(log);
  }
  for (const note of notes) {
    if (!groups.has(note.date)) groups.set(note.date, { logs: [], note });
    else groups.get(note.date).note = note;
  }
  const days = [...groups].sort(([left], [right]) => right.localeCompare(left));
  return `<a class="back-link" href="#${historyFrom}">${glyph("arrow")} Back to ${historyFrom === "progress" ? "progress" : "activities"}</a>
  <div class="page-head history-head"><div>${token(activity)}<span class="eyebrow section-kicker">Activity history</span></div><h1>${html(activity.name)}</h1>
    <p>${fmt(logs.length)} ${logs.length === 1 ? "entry" : "entries"} · ${fmt(logs.reduce((sum, log) => sum + BigInt(log.amount), 0n))} total logged</p></div>
  <section aria-labelledby="entries-heading"><div class="section-head"><h2 id="entries-heading">Entries</h2>
    <div class="section-actions">
      <button type="button" class="button secondary" data-action="activity-note" data-id="${activity.id}" ${focusAttr(`activity-note-${activity.id}`)}>${glyph("note")} Note</button>
      <button type="button" class="button primary" data-action="manual" data-id="${activity.id}" ${focusAttr(`manual-${activity.id}`)}>${glyph("plus")} Add entry</button>
    </div></div>
    ${days.length ? `<div class="history-list">${days.map(([date, { logs: items, note }]) => {
      const label = recordDate.format(dateFromLocal(date));
      return `<section class="day-group"><h3>${html(label)}${note ? ` ${glyph("note")}` : ""}</h3>
      ${notePreview(note)}
      ${items.length ? `<ul>${items.map((item) => `<li>
      <span class="history-time">${glyph("clock")} ${html(clockTime.format(item.at))}</span><strong>+${fmt(item.amount)}</strong>
      ${iconButton("trash", `Delete entry from ${label} at ${clockTime.format(item.at)}`, "remove-log", item.id)}</li>`).join("")}</ul>` : `<p class="history-empty">No entries this day.</p>`}</section>`;
    }).join("")}</div>`
      : `<div class="empty-card"><div class="empty-icon">${glyph("list")}</div><h3>No entries yet</h3><p>Log from the activity tile, or use Add entry to fill in a missed day.</p></div>`}
  </section>`;
}

let historyFrom = "today";
let previousPage = "today";

function render({ focusMain = false, focusKey } = {}) {
  const now = new Date();
  renderedDay = +periodBounds("day", now)[0];
  const { page, activity } = route();
  if (page === "history" && previousPage !== "history") historyFrom = previousPage;
  previousPage = page;
  main.innerHTML = `${readError ? `<p class="notice" role="alert">${html(readError)}</p>` : ""}
    ${page === "progress" ? renderProgress(now) : page === "history" ? renderHistory(activity) : renderToday(now)}`;
  for (const tab of document.querySelectorAll("[data-tab]")) {
    if (tab.dataset.tab === (page === "history" ? historyFrom : page)) tab.setAttribute("aria-current", page === "history" ? "true" : "page");
    else tab.removeAttribute("aria-current");
  }
  if (focusMain) {
    window.scrollTo(0, 0);
    (main.querySelector("h1") ?? main).setAttribute("tabindex", "-1");
    (main.querySelector("h1") ?? main).focus({ preventScroll: true });
  } else if (focusKey) {
    focusControl(focusKey);
  }
}

function focusControl(key) {
  document.querySelector(`[data-focus="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}

function showDialog(title, body) {
  if (!dialog.open) {
    const source = document.activeElement;
    restoreFocus = source.dataset.focus ?? source;
  }
  dialogContent.innerHTML = `<div class="dialog-head"><h2 id="dialog-title" tabindex="-1">${html(title)}</h2>
    ${iconButton("close", "Close dialog", "close")}</div>${body}`;
  if (!dialog.open) dialog.showModal();
  (dialog.querySelector("[data-initial]") ?? dialog.querySelector("h2")).focus();
}

const fieldError = '<p class="form-error" role="alert"></p>';

function emojiPicker(icon) {
  return `<fieldset><legend>Icon</legend>
    <input type="hidden" name="icon" value="${html(icon)}">
    <details class="emoji-chooser">
      <summary class="emoji-trigger"><span class="emoji-preview" aria-hidden="true">${html(icon)}</span>
        <span class="emoji-name">${html(emojiLabel(icon))}</span><span class="emoji-change">Choose emoji ${glyph("chevron")}</span></summary>
      <div class="emoji-panel">
        <label>Search emoji<input type="search" class="emoji-search" placeholder="e.g. wine, running, cat" maxlength="100" autocomplete="off"></label>
        <div class="emoji-results" role="group" aria-label="Emoji results"></div>
        <div class="emoji-pages">
          <button type="button" class="button secondary" data-page="previous">Previous</button>
          <span class="emoji-count" role="status" aria-atomic="true"></span>
          <button type="button" class="button secondary" data-page="next">Next</button>
        </div>
      </div>
    </details>
  </fieldset>`;
}

function mountEmojiPicker(form) {
  const chooser = form.querySelector(".emoji-chooser");
  const search = chooser.querySelector(".emoji-search");
  const grid = chooser.querySelector(".emoji-results");
  const count = chooser.querySelector(".emoji-count");
  const previous = chooser.querySelector("[data-page='previous']");
  const next = chooser.querySelector("[data-page='next']");
  const field = form.elements.icon;
  const pageSize = 32;
  let page = 0;
  let results = searchEmoji("");
  function draw() {
    const start = page * pageSize;
    const end = Math.min(start + pageSize, results.length);
    grid.innerHTML = results.slice(start, end).map(([icon, label]) => `
      <button class="emoji-option" type="button" title="${html(label)}" aria-label="${html(label)}"
        aria-pressed="${icon === field.value}" data-emoji="${html(icon)}"><span aria-hidden="true">${html(icon)}</span></button>`).join("");
    count.textContent = results.length ? `${fmt(start + 1)}–${fmt(end)} of ${fmt(results.length)}` : "No matching emoji";
    previous.disabled = page === 0;
    next.disabled = end >= results.length;
  }
  search.addEventListener("input", () => {
    results = searchEmoji(search.value);
    page = 0;
    draw();
  });
  search.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      grid.querySelector("button")?.focus();
    }
  });
  previous.addEventListener("click", () => {
    page--;
    draw();
    if (previous.disabled) (next.disabled ? search : next).focus();
  });
  next.addEventListener("click", () => {
    page++;
    draw();
    if (next.disabled) previous.focus();
  });
  grid.addEventListener("click", (event) => {
    const selected = event.target.closest("[data-emoji]");
    if (!selected) return;
    field.value = selected.dataset.emoji;
    chooser.querySelector(".emoji-preview").textContent = field.value;
    chooser.querySelector(".emoji-name").textContent = emojiLabel(field.value);
    chooser.open = false;
    chooser.querySelector("summary").focus();
    draw();
  });
  draw();
}

function openEditor(activity = blankActivity, isNew = true) {
  const targetType = activity.targetType ?? "goal";
  showDialog(isNew ? "New activity" : "Activity settings", `
    <form id="activity-form" data-id="${isNew ? "" : activity.id}">
      <label>Activity name<input name="name" maxlength="60" placeholder="e.g. Read 10 pages" value="${html(activity.name)}" required data-initial></label>
      <label>Group<span class="group-select">${swatch(activity.color)}<select name="color" aria-describedby="group-hint">${palette.map((color) =>
        `<option value="${color}" ${color === activity.color ? "selected" : ""}>${html(groupOption(color))}</option>`).join("")}</select></span></label>
      <p class="field-hint" id="group-hint">The group sets the tile colour. Rename groups in App settings.</p>
      ${emojiPicker(activity.icon)}
      <div class="form-grid"><label>Count per tap<input name="step" type="number" inputmode="numeric" min="1" max="100" step="1" value="${activity.step}" required></label>
      <label>Target amount<input name="target" type="number" inputmode="numeric" min="1" max="${MAX_AMOUNT}" step="1" value="${activity.target}" required></label></div>
      <div class="form-grid"><label>Target type<select name="targetType" aria-describedby="target-hint">${Object.entries(TARGET_TYPES).map(([type, label]) =>
        `<option value="${type}" ${type === targetType ? "selected" : ""}>${label}</option>`).join("")}</select></label>
      <label>Target period<select name="period">${Object.entries(PERIODS).map(([period, label]) => `<option value="${period}" ${period === activity.period ? "selected" : ""}>${label}</option>`).join("")}</select></label></div>
      <p class="field-hint" id="target-hint">${targetHints[targetType]}</p>
      ${fieldError}<div class="dialog-actions">
        ${isNew ? "" : `<button type="button" class="button danger quiet" data-action="remove-activity" data-id="${activity.id}">Delete activity</button>`}
        <button type="submit" class="button primary">${isNew ? "Add activity" : "Save changes"}</button>
      </div>
    </form>`);
  const form = dialog.querySelector("#activity-form");
  mountEmojiPicker(form);
  form.elements.color.addEventListener("change", (event) => {
    form.querySelector(".group-swatch").setAttribute("style", theme(event.target.value));
  });
  form.elements.targetType.addEventListener("change", (event) => {
    form.querySelector("#target-hint").textContent = targetHints[event.target.value];
  });
}

function localInput(date) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${String(date.getFullYear()).padStart(4, "0")}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function openManual(activity) {
  const [date, time] = localInput(new Date()).split("T");
  showDialog("Add an entry", `<p class="dialog-intro">Fill in a missed entry for ${html(activity.name)}. Times use this device’s time zone.</p>
    <form id="manual-form" data-id="${activity.id}">
      <label>Amount<input name="amount" type="number" inputmode="numeric" min="1" max="${MAX_AMOUNT}" step="1" value="${activity.step}" required></label>
      <div class="form-grid"><label>Date<input name="date" type="date" value="${date}" max="${date}" required></label>
      <label>Time<input name="time" type="time" value="${time}" required></label></div>
      ${fieldError}<div class="dialog-actions"><button type="submit" class="button primary">Add entry</button></div>
    </form>`);
}

function openNote(activity, date = localDate()) {
  const existing = noteOnDate(state.notes, date, activity?.id);
  const today = localDate();
  showDialog(activity ? `${activity.name} note` : "Day note", `
    <p class="dialog-intro">${activity
      ? `Explain this activity’s log or a missed day. The note is saved with ${html(activity.name)}.`
      : "Add context for the day, such as why you skipped logging. ChatGPT can read these notes with your activity."}</p>
    <form id="note-form" data-id="${existing?.id ?? ""}" data-activity="${activity?.id ?? ""}">
      <label>Date<input name="date" type="date" value="${date}" max="${today}" required></label>
      <label>Note<textarea name="text" maxlength="${MAX_NOTE}" rows="4" required data-initial
        placeholder="${activity ? "e.g. Upped target as getting too easy" : "e.g. Skipping day due to plague"}">${html(existing?.text ?? "")}</textarea></label>
      ${fieldError}<div class="dialog-actions">
        ${existing ? `<button type="button" class="button danger quiet" data-action="remove-note" data-id="${existing.id}">Delete note</button>` : ""}
        <button type="submit" class="button primary">${existing ? "Save note" : "Add note"}</button>
      </div>
    </form>`);
  const form = dialog.querySelector("#note-form");
  form.elements.date.addEventListener("change", () => {
    const next = form.elements.date.value;
    if (isLocalDate(next) && next <= today) openNote(activity, next);
  });
}

function openSettings() {
  const installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  showDialog("App settings", `<p class="dialog-intro">Your data is saved in this browser. Download a backup to keep a copy or move to another device.</p>
    <div class="settings-list">
      <button type="button" class="setting-row" data-action="edit-groups">${glyph("grid")}<span><strong>Activity groups</strong><small>Name the groups associated with each colour.</small></span>${glyph("right")}</button>
      <button type="button" class="setting-row" data-action="download" ${readError ? "disabled" : ""}>${glyph("download")}<span><strong>Download backup</strong><small>Save all groups, activities, entries, and notes as one JSON file.</small></span>${glyph("right")}</button>
      <button type="button" class="setting-row" data-action="auto-backup">${glyph("upload")}<span><strong>Automatic backup</strong><small data-backup-status>${html(backupStatus)}</small></span>${glyph("right")}</button>
      <label class="setting-row file-setting">${glyph("upload")}<span><strong>Restore from backup</strong><small>Choose a backup file and review it before replacing data.</small></span>${glyph("right")}
        <input id="backup-file" class="sr-only" type="file" accept=".json,application/json" aria-label="Restore from backup"></label>
      ${installed ? "" : `<button type="button" class="setting-row" data-action="install">${glyph("phone")}<span><strong>Install OneMore</strong><small>Add OneMore to your home screen for easy access.</small></span>${glyph("right")}</button>`}
    </div>${fieldError}<p class="form-status" role="status"></p>`);
}

function openAutoBackup() {
  const back = '<button type="button" class="button secondary" data-action="back-from-backup">Back</button>';
  showDialog("Automatic backup", `<div id="auto-backup-panel">${backupConfig ? `
    <p class="dialog-intro">OneMore backs up this browser’s data to ${html(new URL(backupConfig.url).hostname)} while the app is open. It won’t import remote changes.</p>
    <p class="form-status" role="status" data-backup-status>${html(backupStatus)}</p>
    <p class="form-status" role="status" data-cloud-download></p>
    ${fieldError}<div class="dialog-actions">
      <button type="button" class="button quiet" data-action="disable-backup">Turn off</button>
      ${back}
      <button type="button" class="button secondary" data-action="download-cloud-backup">Download cloud copy</button>
      <button type="button" class="button primary" data-action="backup-now">Back up now</button>
    </div>` : `
    <p class="dialog-intro">Enter the address and upload key for your OneMore backup Worker. Use a separate Worker and storage namespace for each browser you want to back up.</p>
    <p class="dialog-intro">The upload key stays in this browser. Connect ChatGPT to the separate MCP address, not the upload endpoint.</p>
    <form id="auto-backup-form">
      <label>Backup Worker URL<input name="url" type="url" placeholder="https://onemore.your-name.workers.dev" required data-initial></label>
      <label>Upload key<input name="token" type="password" autocomplete="off" required></label>
      ${fieldError}<div class="dialog-actions">${back}
        <button type="submit" class="button primary">Enable backup</button>
      </div>
    </form>`}</div>`);
}

function openGroupSettings() {
  showDialog("Activity groups", `<p class="dialog-intro">Activities with the same colour belong to the same group. Leave a name blank to use the colour name.</p>
    <form id="groups-form">
      <div class="group-fields">${palette.map((color) => `<label>
        <span class="group-colour">${swatch(color)}${COLORS[color].name}</span>
        <input name="${color}" value="${html(state.groups[color] ?? "")}" placeholder="${COLORS[color].name}" maxlength="${MAX_GROUP_NAME}">
      </label>`).join("")}</div>
      ${fieldError}<div class="dialog-actions">
        <button type="button" class="button secondary" data-action="back-settings">Cancel</button>
        <button type="submit" class="button primary">Save groups</button>
      </div>
    </form>`);
}

function confirmAction(title, message, button, onConfirm, onCancel, danger = false) {
  showDialog(title, `<p class="dialog-intro">${html(message)}</p>${fieldError}<div class="dialog-actions">
    <button type="button" class="button secondary" id="cancel-confirm" data-initial>Cancel</button>
    <button type="button" class="button ${danger ? "danger" : "primary"}" id="accept-confirm">${button}</button></div>`);
  dialog.querySelector("#accept-confirm").onclick = onConfirm;
  dialog.querySelector("#cancel-confirm").onclick = onCancel ?? (() => dialog.close());
}

function showToast(message, undo) {
  clearTimeout(toastTimer);
  announcement.textContent = "";
  toast.hidden = false;
  toast.innerHTML = `<span>${html(message)}</span>${undo ? '<button type="button">Undo</button>' : ""}`;
  if (undo) toast.querySelector("button").onclick = undo;
  announcement.textContent = undo ? `${message} An Undo button is available.` : message;
  toastTimer = setTimeout(() => {
    if (toast.contains(document.activeElement)) return;
    toast.hidden = true;
  }, undo ? 10000 : 4500);
}

function logActivity(activityId, manualEntry) {
  const id = newId();
  let amount, name;
  if (!save((latest) => {
    const activity = latest.activities.find((item) => item.id === activityId);
    if (!activity) {
      showToast("This activity no longer exists.");
      return null;
    }
    name = activity.name;
    amount = manualEntry?.amount ?? activity.step;
    return { ...latest, logs: [...latest.logs, { id, activityId, amount, at: manualEntry?.at ?? Date.now() }] };
  })) return;
  if (manualEntry) dialog.close();
  render({ focusKey: manualEntry ? undefined : `log-${activityId}` });
  showToast(`Logged ${fmt(amount)} for ${name}.`, () => {
    const focusKey = `log-${activityId}`;
    if (save((latest) => ({ ...latest, logs: latest.logs.filter((log) => log.id !== id) }))) {
      render();
      const target = document.querySelector(`[data-focus="${CSS.escape(focusKey)}"]`);
      (target ?? main.querySelector("[data-action='manual']") ?? main).focus({ preventScroll: true });
      showToast("Entry undone.");
    }
  });
}

function saveBackupFile(snapshot) {
  const backup = new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(backup);
  const link = document.createElement("a");
  link.href = url;
  link.download = `onemore-${localInput(new Date()).split("T")[0]}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadBackup() {
  try {
    saveBackupFile(readState());
    dialog.querySelector(".form-error").textContent = "";
    dialog.querySelector(".form-status").textContent = "Backup saved to your browser’s downloads.";
  } catch {
    dialog.querySelector(".form-error").textContent = "Couldn’t read the saved data to make a backup.";
  }
}

async function downloadCloudBackup(button) {
  const config = backupConfig;
  if (!config) return;
  button.disabled = true;
  dialog.querySelector(".form-error").textContent = "";
  const status = dialog.querySelector("[data-cloud-download]");
  status.textContent = "Downloading…";
  try {
    const response = await fetch(config.url, {
      headers: { Authorization: `Bearer ${config.token}` },
      cache: "no-store", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(20_000),
    });
    if (response.status === 404) throw new BackupError("No cloud backup was found yet.");
    if (!response.ok) throw new Error();
    const snapshot = parseBackup(await response.text());
    if (!button.isConnected || !dialog.open || config !== backupConfig) return;
    saveBackupFile(snapshot);
    status.textContent = "Cloud copy saved to your browser’s downloads.";
  } catch (error) {
    if (button.isConnected && dialog.open) {
      status.textContent = "";
      dialog.querySelector(".form-error").textContent = error instanceof BackupError
        ? error.message : "Couldn’t download the cloud copy. Check the connection and upload key.";
    }
  } finally {
    button.disabled = false;
  }
}

async function restoreBackup(input) {
  const [file] = input.files;
  if (!file) return;
  input.value = "";
  try {
    const backup = parseBackup(await file.text());
    if (!input.isConnected || !dialog.open) return;
    confirmAction("Replace local data?",
      `This backup contains ${fmt(backup.activities.length)} ${backup.activities.length === 1 ? "activity" : "activities"}, ${fmt(backup.logs.length)} ${backup.logs.length === 1 ? "entry" : "entries"}, and ${fmt(backup.notes.length)} ${backup.notes.length === 1 ? "note" : "notes"}. Restoring it will replace all group names, activities, entries, and notes on this device.`,
      "Restore backup", () => {
        if (save(null, backup)) {
          dialog.close();
          render();
          showToast("Backup restored.");
        }
      }, openSettings);
  } catch (error) {
    if (input.isConnected && dialog.open) dialog.querySelector(".form-error").textContent =
      error instanceof SyntaxError ? "Choose a valid OneMore JSON backup." : error.message;
  }
}

document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const { action, id } = button.dataset;
  const activity = state.activities.find((item) => item.id === id);
  if (action === "new") openEditor();
  if (action === "preset") openEditor(suggestions[Number(id)]);
  if (action === "edit" && activity) openEditor(activity, false);
  if (action === "manual" && activity) openManual(activity);
  if (action === "log" && activity) logActivity(id);
  if (action === "day-note") openNote();
  if (action === "activity-note" && activity) openNote(activity);
  if (action === "close") dialog.close();
  if (action === "edit-groups") openGroupSettings();
  if (action === "back-settings") {
    openSettings();
    dialog.querySelector("[data-action='edit-groups']").focus();
  }
  if (action === "download") downloadBackup();
  if (action === "auto-backup") openAutoBackup();
  if (action === "back-from-backup") {
    openSettings();
    dialog.querySelector("[data-action='auto-backup']").focus();
  }
  if (action === "backup-now") autoBackup.queue({ manual: true, immediate: true });
  if (action === "download-cloud-backup") await downloadCloudBackup(button);
  if (action === "disable-backup") {
    try {
      localStorage.removeItem(BACKUP_SETTINGS_KEY);
      refreshBackupConfig();
      openAutoBackup();
    } catch {
      dialog.querySelector(".form-error").textContent = "Couldn’t remove the backup settings from this browser.";
    }
  }
  if (action === "install") {
    if (installPrompt) {
      const prompt = installPrompt;
      installPrompt = null;
      try {
        await prompt.prompt();
      } catch {
        if (button.isConnected) showInstallHelp();
      }
    } else showInstallHelp();
  }
  if (action === "remove-activity" && activity) {
    const count = state.logs.filter(({ activityId }) => activityId === id).length;
    confirmAction("Delete this activity?", `${activity.name} and its ${fmt(count)} ${count === 1 ? "entry" : "entries"} will be permanently deleted from this device.`,
      "Delete activity", () => {
        if (save((latest) => ({
          ...latest,
          activities: latest.activities.filter((item) => item.id !== id),
          logs: latest.logs.filter((log) => log.activityId !== id),
          notes: latest.notes.filter((note) => note.activityId !== id),
        }))) {
          restoreFocus = "new";
          dialog.close();
          render();
          showToast("Activity deleted.");
        }
      }, () => openEditor(activity, false), true);
  }
  if (action === "remove-log") {
    const log = state.logs.find((item) => item.id === id);
    if (!log) return;
    confirmAction("Delete this entry?", `Remove the entry of ${fmt(log.amount)} from ${recordDate.format(log.at)} at ${clockTime.format(log.at)}?`,
      "Delete entry", () => {
        if (save((latest) => ({ ...latest, logs: latest.logs.filter((item) => item.id !== id) }))) {
          restoreFocus = `manual-${log.activityId}`;
          dialog.close();
          render();
          showToast("Entry deleted.");
        }
      }, undefined, true);
  }
  if (action === "remove-note") {
    const note = state.notes.find((item) => item.id === id);
    if (!note) return;
    const activityForNote = note.activityId ? state.activities.find((item) => item.id === note.activityId) : null;
    confirmAction("Delete this note?", `Remove the note from ${recordDate.format(dateFromLocal(note.date))}?`,
      "Delete note", () => {
        if (save((latest) => ({ ...latest, notes: latest.notes.filter((item) => item.id !== id) }))) {
          restoreFocus = note.activityId ? `activity-note-${note.activityId}` : "day-note";
          dialog.close();
          render();
          showToast("Note deleted.");
        }
      }, () => openNote(activityForNote, note.date), true);
  }
});

function showInstallHelp() {
  showDialog("Install OneMore", `<p class="dialog-intro">On Android, open your browser menu and choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.
    On iPhone, open the site in Safari and use <strong>Share → Add to Home Screen</strong>.</p>
    <p class="dialog-intro">On desktop Chrome or Edge, look for the install icon in the address bar or use the browser menu.</p>
    <div class="dialog-actions"><button class="button secondary" type="button" id="back-settings">Back to settings</button></div>`);
  dialog.querySelector("#back-settings").onclick = openSettings;
}

dialog.addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.target;
  const data = new FormData(form);
  const error = form.querySelector(".form-error");
  if (form.id === "auto-backup-form") {
    const url = parseBackupUrl(data.get("url").trim());
    const token = data.get("token").trim();
    if (!url || !validBackupKey.test(token)) {
      error.textContent = "Enter the Worker URL and its 64-character hexadecimal upload key.";
      return;
    }
    try {
      localStorage.setItem(BACKUP_SETTINGS_KEY, JSON.stringify({ url, token }));
      refreshBackupConfig();
      openAutoBackup();
    } catch {
      error.textContent = "Couldn’t save the backup settings in this browser.";
    }
    return;
  }
  if (form.id === "groups-form") {
    const edits = [];
    for (const color of palette) {
      const input = form.elements.namedItem(color);
      const name = input.value.trim();
      if (name.length > MAX_GROUP_NAME) {
        error.textContent = `Group names must be ${MAX_GROUP_NAME} characters or fewer.`;
        input.focus();
        return;
      }
      if (name !== input.defaultValue) edits.push([color, name]);
    }
    if (save((latest) => {
      const groups = { ...latest.groups };
      for (const [color, name] of edits) {
        if (!name || name === COLORS[color].name) delete groups[color];
        else groups[color] = name;
      }
      return { ...latest, groups };
    })) {
      dialog.close();
      render();
      showToast("Groups updated.");
    }
  }
  if (form.id === "activity-form") {
    const id = form.dataset.id;
    const draft = {
      id: id || newId(), name: data.get("name").trim(), color: data.get("color"), icon: data.get("icon"),
      step: Number(data.get("step")), target: Number(data.get("target")), period: data.get("period"), targetType: data.get("targetType"),
    };
    if (!validActivity(draft)) {
      error.textContent = "Enter a name, a count per tap from 1 to 100, and a positive whole-number target.";
      return;
    }
    if (save((latest) => {
      const previous = id ? latest.activities.find((item) => item.id === id) : null;
      if (id && !previous) {
        error.textContent = "This activity was deleted in another tab.";
        return null;
      }
      const activity = { ...draft, createdAt: previous?.createdAt ?? Date.now() };
      return { ...latest, activities: id ? latest.activities.map((item) => item.id === id ? activity : item) : [...latest.activities, activity] };
    })) {
      if (!id) restoreFocus = `log-${draft.id}`;
      dialog.close();
      render();
      showToast(id ? "Activity updated." : "Activity added.");
    }
  }
  if (form.id === "manual-form") {
    const at = parseLocalDateTime(`${data.get("date")}T${data.get("time")}`);
    const amount = Number(data.get("amount"));
    if (at === null || at > Date.now()) {
      error.textContent = "Enter a valid local date and time that isn’t in the future.";
      return;
    }
    if (!Number.isSafeInteger(amount) || amount < 1) {
      error.textContent = "Enter a positive whole-number amount.";
      return;
    }
    logActivity(form.dataset.id, { amount, at });
  }
  if (form.id === "note-form") {
    const date = data.get("date");
    const text = String(data.get("text") ?? "").trim();
    const activityId = form.dataset.activity || undefined;
    const draft = { id: form.dataset.id || newId(), date, text, at: Date.now(), ...(activityId ? { activityId } : {}) };
    if (!isLocalDate(date) || date > localDate() || !validNote(draft)) {
      error.textContent = `Enter a date that isn’t in the future and a note of 1 to ${MAX_NOTE} characters.`;
      return;
    }
    if (save((latest) => {
      if (activityId && !latest.activities.some((item) => item.id === activityId)) {
        error.textContent = "This activity was deleted in another tab.";
        return null;
      }
      const previous = noteOnDate(latest.notes, date, activityId);
      const note = { ...draft, id: previous?.id ?? draft.id };
      return {
        ...latest,
        notes: [...latest.notes.filter((item) => item.id !== note.id && !(item.date === date && item.activityId === activityId)), note],
      };
    })) {
      dialog.close();
      render();
      showToast("Note saved.");
    }
  }
});

dialog.addEventListener("close", () => {
  if (dialog.open) return;
  if (typeof restoreFocus === "string") {
    focusControl(restoreFocus);
    if (document.activeElement === document.body) main.focus({ preventScroll: true });
  } else if (restoreFocus?.isConnected) restoreFocus.focus({ preventScroll: true });
  restoreFocus = null;
});

document.addEventListener("change", (event) => {
  const { id, value } = event.target;
  if (id === "backup-file") restoreBackup(event.target);
  if (id === "scope-filter" || id === "range-filter") {
    progress = { ...progress, [id === "scope-filter" ? "scope" : "range"]: value };
    render({ focusKey: id });
  }
});

for (const node of document.querySelectorAll("[data-glyph]")) node.innerHTML = glyph(node.dataset.glyph);
document.querySelector("#app-settings").addEventListener("click", openSettings);
document.querySelector(".skip-link").addEventListener("click", (event) => {
  event.preventDefault();
  main.focus();
});
window.addEventListener("hashchange", () => render({ focusMain: true }));
window.addEventListener("storage", (event) => {
  if (event.key === null || event.key === BACKUP_SETTINGS_KEY) {
    refreshBackupConfig();
    if (dialog.open && dialog.querySelector("#auto-backup-panel")) openAutoBackup();
  }
  if (event.key !== null && event.key !== STORAGE_KEY) return;
  const focusKey = document.activeElement.dataset.focus;
  refreshState();
  render({ focusKey: dialog.open ? undefined : focusKey });
  autoBackup.queue();
});
window.addEventListener("online", autoBackup.resume);
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
});
window.addEventListener("appinstalled", () => { installPrompt = null; });

function refreshDay() {
  if (renderedDay !== +periodBounds("day")[0]) render({ focusKey: dialog.open ? undefined : document.activeElement.dataset.focus });
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshDay();
  autoBackup.resume();
});
setInterval(refreshDay, 30000);

refreshState();
refreshBackupConfig();
render();
const localHost = location.hostname === "localhost" || location.hostname === "127.0.0.1" || location.hostname === "[::1]";
const allowLocalWorker = new URLSearchParams(location.search).has("sw");
if ("serviceWorker" in navigator) {
  if (localHost && !allowLocalWorker) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    Promise.all([
      navigator.serviceWorker.getRegistrations().then((regs) => Promise.all(regs.map((reg) => reg.unregister()))),
      caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith("onemore:") || key.startsWith("daymark:")).map((key) => caches.delete(key)))),
    ]).then(() => {
      if (hadController) location.reload();
    }).catch((error) => console.warn("OneMore offline setup failed:", error));
  } else {
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (hadController) location.reload();
    });
    navigator.serviceWorker.register("./sw.js").catch((error) => console.warn("OneMore offline setup failed:", error));
  }
}
