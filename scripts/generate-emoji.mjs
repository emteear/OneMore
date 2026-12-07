import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const source = process.argv[2];
if (!source) throw new Error("Pass the path to the installed emojibase-data package.");
const read = (file) => JSON.parse(readFileSync(resolve(source, file), "utf8"));
const { version } = read("package.json");
const githubNames = read("en/shortcodes/github.json");
const dataset = read("en/data.json");
const byIcon = new Map();
const add = ({ emoji, label, tags = [], hexcode }, baseTags = []) => {
  const shortcodes = [githubNames[hexcode] ?? []].flat();
  const keywords = [...new Set([...tags, ...baseTags, ...shortcodes])].join(" ");
  if (!byIcon.has(emoji)) byIcon.set(emoji, [emoji, label, keywords]);
};

for (const entry of dataset.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))) {
  add(entry);
  for (const skin of entry.skins ?? []) add(skin, entry.tags);
}

const rows = [...byIcon.values()];
if (rows.length < 3500 || rows.some(([icon, label]) => !icon || !label)) {
  throw new Error("The generated catalog is incomplete.");
}
writeFileSync(new URL("../emoji-data.js", import.meta.url),
  `// Generated from emojibase-data ${version}. See THIRD-PARTY-NOTICES.txt.\nexport default [\n${rows.map((row) => `  ${JSON.stringify(row)},`).join("\n")}\n];\n`);
const emojiVersion = Math.max(...dataset.map((item) => item.version ?? 0));
console.log(`Generated ${rows.length} emoji from Emojibase ${version} (through Emoji ${emojiVersion}).`);
