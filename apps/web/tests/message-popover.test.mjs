import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { messagePopoverBounds, messagePopoverPlacement } from "../src/lib/workspace/message-popover.ts";

const screen = { left: 0, right: 900, top: 0, bottom: 750 };
const history = { left: 250, right: 900, top: 60, bottom: 650 };
const usable = messagePopoverBounds(history, screen, 110, 44);

test("opens below at the top of the history and flips above the composer at the bottom", () => {
  assert.deepEqual(messagePopoverPlacement({ right: 890, top: 113, bottom: 143 }, 256, 400, usable, 44),
    { left: 634, top: 150, maxHeight: 400 });
  assert.deepEqual(messagePopoverPlacement({ right: 894, top: 612, bottom: 642 }, 256, 400, usable, 44),
    { left: 636, top: 205, maxHeight: 400 });
});

test("scrolls on the larger side in short windows and clamps both edges", () => {
  const viewport = { left: 0, right: 320, top: 0, bottom: 340 };
  const timeline = { left: 50, right: 320, top: 84, bottom: 270 };
  const bounds = messagePopoverBounds(timeline, viewport, 84, 44);
  assert.deepEqual(messagePopoverPlacement({ right: 320, top: 127, bottom: 157 }, 256, 420, bounds, 44),
    { left: 56, top: 164, maxHeight: 106 });
  assert.equal(messagePopoverPlacement({ right: 90, top: 127, bottom: 157 }, 256, 420, bounds, 44).left, 50);
});

test("keeps the picker below the header when neither side alone fits its controls", () => {
  assert.deepEqual(messagePopoverPlacement({ right: 700, top: 330, bottom: 360 }, 350, 410, usable, 220),
    { left: 350, top: 367, maxHeight: 283 });
  const compact = messagePopoverBounds({ ...history, bottom: 335 }, { ...screen, bottom: 450 }, 110, 220);
  assert.deepEqual(messagePopoverPlacement({ right: 700, top: 195, bottom: 225 }, 350, 410, compact, 220),
    { left: 350, top: 110, maxHeight: 225 });
});

test("relaxes only the composer boundary when the timeline is too short", () => {
  const viewport = { left: 36, right: 356, top: 60, bottom: 340 };
  const bounds = messagePopoverBounds({ left: 0, right: 900, top: 70, bottom: 115 }, viewport, 102, 220);
  assert.deepEqual(bounds, { left: 44, right: 348, top: 102, bottom: 332 });
  assert.deepEqual(messagePopoverPlacement({ right: 350, top: 99, bottom: 113 }, 300, 410, bounds, 220),
    { left: 48, top: 102, maxHeight: 230 });
});

test("the server's Unicode catalogue covers the installed picker categories and tone variants", () => {
  const require = createRequire(import.meta.url);
  const { emojis } = require("emoji-picker-react/dist/data/emojis-en.json");
  const canonical = new Set(readFileSync(new URL("../../api/internal/service/reaction-emoji.txt", import.meta.url), "utf8")
    .split(/\r?\n/).filter(line => line && line !== "#" && !line.startsWith("# ")).map(emoji => emoji.replaceAll("\ufe0f", "")));
  const choices = Object.values(emojis).flat();
  assert.ok(choices.length > 1000);
  for (const { u, v = [] } of choices) {
    for (const sequence of [u, ...v]) {
      const emoji = String.fromCodePoint(...sequence.split("-").map(point => Number.parseInt(point, 16)));
      assert.ok(canonical.has(emoji.replaceAll("\ufe0f", "")), sequence + " must be accepted by the reaction API");
    }
  }
});
