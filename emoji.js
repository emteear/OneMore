import catalog from "./emoji-data.js";

const starterIcons = [
  "✨", "💧", "📚", "👟", "🧘", "💪", "🌿", "☕", "✍️", "🎨", "🎵", "🚲",
  "🥗", "💊", "🌙", "☀️", "⏱️", "💻", "🎯", "❤️", "🔥", "⚡", "📌", "🏆",
];
const canonical = (icon) => icon.replace(/[\uFE0E\uFE0F]/g, "");
const byIcon = new Map(catalog.map((entry) => [canonical(entry[0]), entry]));
const validIcons = new Set([...starterIcons, ...catalog.map(([icon]) => icon)]);
const first = starterIcons.map((icon) => byIcon.get(canonical(icon))).filter(Boolean);
const starters = new Set(first);
const browse = [...first, ...catalog.filter((entry) => !starters.has(entry))];
const normalize = (text) => text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "")
  .replace(/[\p{P}\p{S}]+/gu, " ").trim().replace(/\s+/g, " ");
let searchIndex;

export const EMOJI_COUNT = browse.length;
export const emojiLabel = (icon) => byIcon.get(canonical(icon))?.[1] ?? "Emoji";
export const isEmoji = (icon) => validIcons.has(icon);

export function searchEmoji(query) {
  const raw = query.trim();
  if (!raw) return browse;
  const exact = byIcon.get(canonical(raw));
  if (exact) return [exact];
  const phrase = normalize(raw);
  if (!phrase) return [];
  const terms = phrase.split(" ");
  searchIndex ??= browse.map((entry) => {
    const name = normalize(entry[1]);
    return { entry, name, text: `${name} ${normalize(entry[2])}` };
  });
  const ranked = [[], [], [], []];
  for (const { entry, name, text } of searchIndex) {
    if (name === phrase) ranked[0].push(entry);
    else if (name.startsWith(phrase)) ranked[1].push(entry);
    else if (terms.every((term) => name.includes(term))) ranked[2].push(entry);
    else if (terms.every((term) => text.includes(term))) ranked[3].push(entry);
  }
  return ranked.flat();
}
