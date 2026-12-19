// A guided game's cues to the DM become cards on the DM's to-do tray when their turn comes (docs/specs/guided-scenario.md, G7; the owner's answer
// to question 3, 19 December 2026). The module is the worked example's mill, with two starter heroes as its pregens and a guide whose round 1
// has a cue for the cellar rats.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { readAdventureJson, startAdventure } from "../src/adventure.js";
import { apply } from "../src/engine.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { view } from "../src/view.js";
import { PREGEN_SHEETS } from "../src/content/index.js";

const FIXTURE = readFileSync(new URL("./fixtures/adventure-flooded-mill.json", import.meta.url), "utf8");
const HASH = "sha256:" + "5".repeat(64);
const DM = { role: "dm", userId: "dm" };
const CUE = "The rats swarm the nearest hero.";

function mill() {
  const r = readAdventureJson(FIXTURE);
  assert.ok(r.ok, r.problems?.join("; "));
  const u = r.unpacked;
  u.data.pregens = [{ id: "bran", sheet: { ...structuredClone(PREGEN_SHEETS.fighter), name: "Bran" } }, { id: "isolt", sheet: { ...structuredClone(PREGEN_SHEETS.wizard), name: "Isolt" } }];
  u.data.guide = {
    scripted: 2,
    turns: [
      { id: "r1-bran", round: 1, actor: "bran", do: "Attack the nearest rat." },
      { id: "r1-rats", round: 1, dm: true, encounter: "cellar-rats", cue: CUE },
      { id: "r2-isolt", round: 2, actor: "isolt", do: "Cast a cantrip at a rat." },
    ],
  };
  return u;
}
const guideCards = (s) => (s.todo?.cards ?? []).filter((c) => c.kind === "guide");
const ratsOf = (s) => Object.values(s.entities).filter((e) => e.enc?.endsWith("/cellar-rats")).map((e) => e.id);

// The mill's rats start in its cellar, a level below the party: the DM brings them up beside it, so the fight takes them in.
function upstairs(s) {
  let n = 0;
  for (const id of ratsOf(s)) { const e = s.entities[id]; if (apply(s, { type: "place", actor: id, to: { q: e.pos.q + 3, r: e.pos.r + 2, z: 0 } }, DM).ok) n++; }
  assert.ok(n >= 2, "at least two rats come up");
}

// Start the fight round the party, then end turns until `stop(s)` says so or the round passes `last`.
function play(s, stop, last = 1) {
  upstairs(s);
  const at = Object.values(s.entities).find((e) => e.side === "party").pos;
  const r = apply(s, { type: "startEncounter", center: { q: at.q, r: at.r }, radius: 30 }, DM);
  assert.ok(r.ok, r.error);
  for (let i = 0; i < 200 && s.encounter && s.encounter.round <= last; i++) {
    if (stop?.(s)) return;
    const cur = s.encounter.order[s.encounter.turn].id;
    const e = apply(s, { type: "endTurn", actor: cur }, DM);
    assert.ok(e.ok, e.error);
  }
}

test("the guided game keeps the guide's cues to the DM, and an unguided one keeps none", () => {
  const g = startAdventure(mill(), 5, { hash: HASH, party: "pregens", guided: true });
  assert.deepEqual(g.guide.cues, [{ id: "r1-rats", round: 1, enc: `${Object.values(g.entities).find((e) => e.enc)?.enc.split("/")[0]}/cellar-rats`, text: CUE }]);
  assert.deepEqual(g.guide.shown, []);
  assert.equal(startAdventure(mill(), 5, { hash: HASH, party: "pregens" }).guide, undefined);
});

test("a cue to the DM becomes one card when the first of its encounter's creatures begins its turn in that round", () => {
  const s = startAdventure(mill(), 5, { hash: HASH, party: "pregens", guided: true });
  assert.ok(ratsOf(s).length >= 2, "the mill's cellar has rats");
  play(s, (x) => guideCards(x).length > 0);
  const [c, ...more] = guideCards(s);
  assert.equal(more.length, 0);
  assert.equal(c.text, CUE);
  assert.equal(c.name, "Guide, round 1");
  assert.equal(c.cue, "r1-rats");
  assert.ok(ratsOf(s).includes(c.actor), "the rat whose turn it is");
  assert.equal(s.encounter.order[s.encounter.turn].id, c.actor);
  assert.deepEqual(c.ids, ratsOf(s).filter((id) => !s.entities[id].dead).slice(0, 8));
  assert.deepEqual(s.guide.shown, ["r1-rats"]);
});

test("the cue comes up once: the other rats' turns, and round 2 with no cue for them, add no card", () => {
  const s = startAdventure(mill(), 5, { hash: HASH, party: "pregens", guided: true });
  play(s, null, 2);
  assert.equal(guideCards(s).length, 1);
});

test("an unguided game of the same module gets no guide card", () => {
  const s = startAdventure(mill(), 5, { hash: HASH, party: "pregens" });
  play(s, null, 2);
  assert.equal(guideCards(s).length, 0);
});

test("undo takes the card back with the turn that brought it, and the cue comes up again", () => {
  const s = startAdventure(mill(), 5, { hash: HASH, party: "pregens", guided: true });
  const h = createHistory();
  upstairs(s);
  const step = (action) => { const m = mark(s), r = apply(s, action, DM); assert.ok(r.ok, r.error); h.record(m, s, describeStep(action, r.events, m, s)); };
  const at = Object.values(s.entities).find((e) => e.side === "party").pos;
  step({ type: "startEncounter", center: { q: at.q, r: at.r }, radius: 30 });
  for (let i = 0; i < 100 && !guideCards(s).length; i++) step({ type: "endTurn", actor: s.encounter.order[s.encounter.turn].id });
  assert.equal(guideCards(s).length, 1);
  assert.ok(h.undo(s), "the step can be undone");
  assert.equal(guideCards(s).length, 0);
  assert.deepEqual(s.guide.shown, []);
  assert.ok(h.redo(s), "and redone");
  assert.equal(guideCards(s).length, 1);
  assert.deepEqual(s.guide.shown, ["r1-rats"]);
});

test("no player is sent the guide or its cards", () => {
  const s = startAdventure(mill(), 5, { hash: HASH, party: "pregens", guided: true });
  play(s, (x) => guideCards(x).length > 0);
  const v = view(s, { role: "player", userId: "pat" });
  assert.equal(v.guide, undefined);
  assert.equal(v.todo, undefined);
  assert.ok(!JSON.stringify(v).includes(CUE));
});
