import assert from "node:assert/strict";
import test from "node:test";
import { EMOJI_COUNT, emojiLabel, isEmoji, searchEmoji } from "../emoji.js";

test("the complete catalog can be browsed and includes variants and older OneMore icons", () => {
  const all = searchEmoji("");
  assert.ok(EMOJI_COUNT >= 3900);
  assert.equal(all.length, EMOJI_COUNT);
  assert.equal(new Set(all.map(([icon]) => icon)).size, EMOJI_COUNT);
  assert.equal(all[0][0], "✨");
  assert.ok(isEmoji("⏱️"));
  assert.ok(isEmoji("☀️"));
  assert.ok(isEmoji("🏃🏿‍♀️"));
  assert.ok(isEmoji("🇬🇧"));
  assert.equal(isEmoji("<img>"), false);
  assert.equal(isEmoji("😀😀"), false);
});

test("emoji search matches names, flexible keyword queries, aliases and pasted glyphs", () => {
  assert.equal(searchEmoji("  WINE GLASS ")[0][0], "🍷");
  assert.ok(searchEmoji("alcohol").some(([icon]) => icon === "🍷"));
  assert.ok(searchEmoji("athletic_shoe").some(([icon]) => icon === "👟"));
  assert.ok(searchEmoji("dark skin woman running").some(([icon]) => icon === "🏃🏿‍♀️"));
  assert.equal(searchEmoji("❤")[0][0], "❤️");
  assert.equal(emojiLabel("👟"), "running shoe");
  assert.deepEqual(searchEmoji("zxyxxyyz-no-results"), []);
});
