// #1830: `say` takes `narration: true` from the DM with no speaker; the event carries it, who hears the line does not change, and the chronicle reads it as the words alone.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm-user" }, PAT = { role: "player", userId: "pat" }, SAM = { role: "player", userId: "sam" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const table = () => {
  const s = newGame(3);
  ok(apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT));
  ok(apply(s, { type: "claim", entity: "rogue", user: "sam", userName: "Sam" }, SAM));
  return s;
};

test("narration is refused unless it is the DM, no speaker and exactly true, and a refusal changes nothing", () => {
  const s = table();
  ok(apply(s, { type: "scene", scene: { title: "Study" } }, DM));
  ok(apply(s, { type: "sceneNpc", npc: { name: "Ostrin" } }, DM));
  const before = JSON.stringify(s);
  const tries = [
    [{ type: "say", as: null, narration: true, text: "x" }, PAT, /Only the DM/],
    [{ type: "say", as: "fighter", narration: true, text: "x" }, PAT, /Only the DM/],
    [{ type: "say", as: "npc1", narration: true, text: "x" }, DM, /no speaker/],
    [{ type: "say", as: "fighter", narration: true, text: "x" }, DM, /no speaker/],
    [{ type: "say", as: null, narration: false, text: "x" }, DM, /true or left out/],
    [{ type: "say", as: null, narration: "yes", text: "x" }, DM, /true or left out/],
    [{ type: "say", as: null, narration: false, text: "x" }, PAT, /true or left out/],
  ];
  for (const [act, who, re] of tries) { const r = apply(s, act, who); assert.equal(r.ok, false); assert.match(r.error, re); assert.equal(JSON.stringify(s), before); }
});

test("the event carries narration for every viewer who hears the line; a typed DM line does not", () => {
  const s = table();
  ok(apply(s, { type: "scene", scene: { title: "Study" } }, DM));
  const aloud = ok(apply(s, { type: "say", as: null, narration: true, text: "Rain taps the glass." }, DM)).events;
  const typed = ok(apply(s, { type: "say", as: null, text: "Ten minutes." }, DM)).events;
  assert.equal(aloud[0].narration, true);
  assert.equal("narration" in typed[0], false);
  for (const who of [DM, PAT, SAM]) {
    assert.equal(viewEvents(aloud, s, who).length, 1);
    assert.equal(viewEvents(aloud, s, who)[0].narration, true);
    assert.equal("narration" in viewEvents(typed, s, who)[0], false);
  }
});

test("the chronicle reads narration as the words alone, a DM line as DM, an old line as DM, a player out of character as that", () => {
  const s = table();
  ok(apply(s, { type: "scene", scene: { title: "Study" } }, DM));
  ok(apply(s, { type: "say", as: null, narration: true, text: "Rain." }, DM));
  ok(apply(s, { type: "say", as: null, text: "Ruling." }, DM));
  ok(apply(s, { type: "say", as: null, userName: "Pat", text: "brb" }, PAT));
  s.timeline.push({ type: "say", from: "dm", as: null, name: "DM", text: "Old.", scene: "sc1", line: 4 });      // saved before the field
  s.scene.said = 4;
  const c = ok(apply(s, { type: "sceneChronicle", title: "Night", lines: [1, 4] }, DM)).events[0];
  assert.equal(c.text, "Rain.\nDM: Ruling.\n(Pat, out of character): brb\nDM: Old.");
});
