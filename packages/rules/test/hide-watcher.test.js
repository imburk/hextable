// #1496 (DEBT T253 (5), the Hide probe): the Hide action with a watcher the party does not know of for another reason than the DM hiding it (out of the party's sight under `los`, or in the dark under
// `light`). Each case is held to the same table with the watcher dead and with nobody there: the refusal (none), the check's event and the dice left in the seed.
//   - A goblin the party sees, behind Three-Quarters Cover from those who see it, in plain view of a creature of a third side behind a pillar from the party: by the rules, every creature counted, the Hide
//     is refused; `hideProblem` leaves that creature out (modifiers.js `countsFor`, #1474), so the check is rolled as with nobody there. Where it succeeds that creature finds it at once on the real
//     state (`spotter`; DEBT T247 (1), kept). Fails with `countsFor` out of `hideProblem`.
//   - Pat's rogue in the dark under `light`, a goblin with Darkvision watching her: she cannot see it, so it is not counted by the rules either; where she succeeds it finds her at once (T247 (1)).
//   - The control: a goblin the party does not know of either hides in view of such a creature: the real state, refused, no d20 (DEBT T238: a roll between creatures nobody at the table sees).
// The twins are packages/server/test/twin-hide-watcher.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, hideProblem } from "../src/engine.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { realState } from "../src/modifiers.js";
import { die } from "../src/rng.js";
import { newGame } from "../src/scenario.js";
import { unknown } from "../src/vision.js";
import { edgeSegment } from "../src/walls.js";

const DM = { role: "dm", userId: "dm" };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const WHO = ["alive", "dead", "nobody"];
const PARTY = ["fighter", "rogue", "cleric", "wizard"];
const at = (q, r) => ({ q, r, z: 0 });
// The table's dice are drawn until the next d20 is as wanted (the same number in every world).
const settle = (s, ok) => { for (let i = 0; i < 4000; i++) { const g = { rng: structuredClone(s.rng) }; if (ok(die(g, 20))) return; die(s, 20); } assert.fail("no such dice"); };
// A hall of stone with solid pillars at `pillars`, under the `sight` rule (`dark`: no light, a party with no Darkvision); the party at `party`; "Gob" at `gob`; "Lurker" (`who`) at `lurk`, not hidden by the DM.
function hall({ who, pillars, sight, dark, party, gob, lurk, side }) {
  const s = newGame(5);
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 10).map((h) => [H.col(h), { t: "stone" }]));
  const walls = pillars.flatMap((p, j) => [0, 1, 2, 3, 4, 5].map((i) => { const [a, b] = edgeSegment(p, i); return { id: `p${j}-${i}`, level: "ground", a, b, kind: "wall" }; }));
  must(s, { type: "loadMap", map: newMap({ id: "h", name: "Hall", starts: [{ q: -8, r: 0 }], levels: [{ id: "ground", name: "G", z: 0, tiles }], walls }) });
  must(s, { type: "setting", key: "autoEngage", value: false });
  must(s, { type: "setting", key: "sight", value: sight });
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  PARTY.forEach((id, i) => { s.entities[id].pos = at(party[i].q, party[i].r); });
  if (dark) { s.map.levels[0].light = "dark"; for (const id of PARTY) { s.entities[id].senses = {}; delete s.entities[id].light; } }
  if (gob) must(s, { type: "spawn", monster: "goblin-warrior", at: gob, name: "Gob" });
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: -9, r: 9 }, name: "Lurker" });
  const l = byName(s, "Lurker");
  Object.assign(l, { pos: at(lurk.q, lurk.r) });
  if (side) l.side = side;
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else assert.ok(unknown(s, l), "the party does not know of the creature");
  return s;
}
const seen = { pillars: [at(0, 0)], sight: "los", party: [at(-6, 0), at(-6, 1), at(-7, 1), at(-7, 0)], gob: at(3, 0), lurk: at(1, 0), side: "wild", hider: (s) => byName(s, "Gob") };
const rogue = { pillars: [], sight: "light", dark: true, party: [at(-6, 0), at(0, 0), at(-7, 1), at(-7, 0)], lurk: at(3, 0), hider: (s) => s.entities.rogue };
const unseen = { pillars: [-3, -2, -1, 0, 1, 2, 3].map((r) => at(0, r)), sight: "los", party: seen.party, gob: at(3, 0), lurk: at(5, 0), side: "wild", hider: (s) => byName(s, "Gob") };
// One Hide in a world: what the rules say (every creature counted), what the engine reads, the outcome, the check's event, what else it sent and the seed after it.
function hide(c, who, roll) {
  const s = hall({ ...c, who }), h = c.hider(s);
  settle(s, roll);
  const byRules = realState(() => hideProblem(s, h)), counted = hideProblem(s, h);
  const r = apply(s, { type: "hide", actor: h.id }, DM);
  const events = r.ok ? r.events : [];
  return { s, h, byRules, counted, ok: r.ok, error: r.error, check: events.find((e) => e.type === "check") ?? null, rest: events.filter((e) => e.type !== "check"), rng: s.rng };
}
const FAIL = (d) => d <= 2, SUCCEED = (d) => d >= 15;

for (const who of WHO) test(`a goblin the party sees hides in view of a creature out of the party's sight (${who}): as with nobody there`, () => {
  const w = hide(seen, who, FAIL), plain = hide(seen, "nobody", FAIL);
  assert.equal(unknown(w.s, w.h), false, "the party knows of the goblin");
  assert.equal(/Lurker can see Gob/.test(w.byRules), who === "alive", "the hidden case: by the rules the Hide is refused for the creature");
  assert.equal(w.counted, "");
  assert.ok(w.ok, w.error);
  assert.equal(w.check.success, false);
  assert.deepEqual([w.check, w.rest, w.rng], [plain.check, plain.rest, plain.rng], "the same check, the same events, the same dice left");
});
test("a goblin the party sees hides in view of a creature out of the party's sight, and that creature finds it at once (DEBT T247 (1))", () => {
  const w = hide(seen, "alive", SUCCEED), plain = hide(seen, "nobody", SUCCEED);
  assert.ok(w.ok && w.check.success);
  assert.deepEqual(w.check, plain.check);
  assert.deepEqual(plain.rest.map((e) => e.type), ["hid"]);
  assert.deepEqual(w.rest.filter((e) => e.type === "unhidden").map((e) => [e.why, e.by]), [["found", byName(w.s, "Lurker").id]]);
  assert.equal(w.h.hiding, undefined); assert.ok(plain.h.hiding);
  assert.deepEqual(w.rng, plain.rng);
});
for (const who of WHO) test(`Pat's rogue hides in the dark, a goblin with Darkvision watching (${who}): as with nobody there`, () => {
  const w = hide(rogue, who, FAIL), plain = hide(rogue, "nobody", FAIL);
  assert.equal(w.byRules, "", "she cannot see it: the rules do not count it either");
  assert.ok(w.ok, w.error);
  assert.equal(w.check.success, false);
  assert.deepEqual([w.check, w.rest, w.rng], [plain.check, plain.rest, plain.rng]);
});
test("Pat's rogue hides in the dark, and the goblin watching finds her at once (DEBT T247 (1))", () => {
  const w = hide(rogue, "alive", SUCCEED), plain = hide(rogue, "nobody", SUCCEED);
  assert.ok(w.ok && w.check.success);
  assert.deepEqual(w.check, plain.check);
  assert.deepEqual(w.rest.filter((e) => e.type === "unhidden").map((e) => [e.why, e.by]), [["found", byName(w.s, "Lurker").id]]);
  assert.ok(plain.s.entities.rogue.hiding);
});
for (const who of WHO) test(`the control: a goblin the party does not know of either hides in view of such a creature (${who}): the real state (DEBT T238)`, () => {
  const w = hide(unseen, who, FAIL), plain = hide(unseen, "nobody", FAIL);
  assert.equal(unknown(w.s, w.h), true, "the party does not know of the goblin");
  assert.equal(w.ok, who !== "alive", "refused where the creature sees it");
  if (who === "alive") { assert.match(w.error, /Lurker can see Gob/); assert.notDeepEqual(w.rng, plain.rng, "no d20 drawn: the seed differs (T238)"); }
  else assert.deepEqual([w.check, w.rng], [plain.check, plain.rng]);
});
