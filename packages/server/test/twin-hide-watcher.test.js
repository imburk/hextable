// #1496 (DEBT T253 (5), the Hide probe): the Hide action with a watcher the party does not know of for another reason than the DM hiding it (out of the party's sight under `los`, or in the dark under
// `light`), played through the table server with the watcher alive, dead and gone (put in once everyone is seated, so after the table's own; the plain world burns its id, DEBT T11). After the Hide, Pat's
// check twice, so that the dice of later rolls are compared. A watcher the DM hid is #1474's (`twin-brain-asks.test.js`).
//   - A goblin the party sees (Three-Quarters Cover from the two who see it, behind a pillar from the rest) hides, under `los`, with a creature of a third side behind the pillar from the party in plain view
//     of it. By the rules, every creature counted, the Hide is refused (that creature can see it); `hideProblem` leaves it out (modifiers.js `countsFor`, #1474), so the check is rolled as with nobody
//     there: a twin through and through on a seed whose check fails. On a seed whose check succeeds that creature finds the goblin at once on the real state (`spotter`): Pat is sent the same bytes up to
//     the Hide, then that the goblin was found, by nobody named (`twinRun`; DEBT T247 (1), kept).
//   - Pat's rogue hides in the dark under `light`, a goblin with Darkvision watching her from the dark: she cannot see it, so it is not counted by the rules either (a creature is judged against the
//     enemies it can see). A twin on a seed whose check fails; where it succeeds the goblin finds her at once (`twinRun`; DEBT T247 (1)).
//   - A goblin the party does not know of either (behind a wall from the party under `los`) hides in plain view of a creature of a third side the party does not know of: the real state refuses it (to
//     the DM alone) and draws no d20, where with nobody there the check is rolled. Players are sent nothing of either, but the next roll they are sent differs: the alive one is the `todo` (DEBT T238,
//     a roll between creatures nobody at the table sees: it waits on the ruling on the dice stream).
// The rules test is packages/rules/test/hide-watcher.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { hideProblem } from "../../rules/src/engine.js";
import * as H from "../../rules/src/hex.js";
import { newMap } from "../../rules/src/map.js";
import { realState } from "../../rules/src/modifiers.js";
import { canSee } from "../../rules/src/sight.js";
import { unknown } from "../../rules/src/vision.js";
import { edgeSegment } from "../../rules/src/walls.js";
import { describe, twin, twinRun } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -9, r: 9 };
const WHO = ["alive", "dead", "nobody"];
const at = (q, r) => ({ q, r, z: 0 });
const events = (world, who) => world.raw[who].flatMap((m) => m.events ?? []);
const check = { by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } };
// A hall of stone, radius 10, with solid pillars at `pillars`; the party at `party` (fighter, rogue, cleric, wizard), all Pat's; `sight` the rule; "Gob" (a goblin warrior of the foes) at `gob` if given.
const hall = ({ pillars, sight, party, gob, dark }) => (w) => {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 10).map((h) => [H.col(h), { t: "stone" }]));
  const walls = pillars.flatMap((p, j) => [0, 1, 2, 3, 4, 5].map((i) => { const [a, b] = edgeSegment(p, i); return { id: `p${j}-${i}`, level: "ground", a, b, kind: "wall" }; }));
  w.must({ type: "loadMap", map: newMap({ id: "h", name: "Hall", starts: [{ q: -8, r: 0 }], levels: [{ id: "ground", name: "G", z: 0, tiles }], walls }) });
  w.must({ type: "setting", key: "autoEngage", value: false });
  w.must({ type: "setting", key: "sight", value: sight });
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  ["fighter", "rogue", "cleric", "wizard"].forEach((id, i) => { s.entities[id].pos = at(party[i].q, party[i].r); Object.assign(s.entities[id], { owner: w.ids.Pat, ownerName: "Pat" }); });
  if (dark) { s.map.levels[0].light = "dark"; for (const id of ["fighter", "rogue", "cleric", "wizard"]) { s.entities[id].senses = {}; delete s.entities[id].light; } }
  if (gob) w.must({ type: "spawn", monster: "goblin-warrior", at: gob, name: "Gob" });
};
// The watcher: a goblin warrior at `to` (of `side` if given), not hidden by the DM; the party does not know of it all the same.
const lurker = (who, to, side) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  Object.assign(o, { pos: at(to.q, to.r) });
  delete o.hidden;
  if (side) o.side = side;
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else assert.ok(unknown(s, o), "the party does not know of it, though the DM did not hide it");
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
const quiet = (res) => { const o = byName(res.hidden.w, "Lurker"), sent = JSON.stringify(res.hidden.raw.Pat); assert.ok(!sent.includes("Lurker") && (!o || !sent.includes(`"${o.id}"`)), "Pat is told nothing of the creature"); };
// One Hide (`by`, of `hider`), with Pat's check before it and, with `after`, twice after it. What is noted in each world: `byRules` (the real state, every creature counted, refuses it for the watcher),
// `counted` (the refusal as the engine reads it), `spots` (the watcher sees the hider where it stands, its hiding not counted), the check, and whether it is hiding after.
const script = (c, who, seed, after) => [{
  players: ["Pat"], seed, setup: hall(c),
  steps: [
    check,
    (w) => {
      const s = w.state, h = c.hider(w), o = byName(w, "Lurker");
      w.byRules = /Lurker/.test(realState(() => hideProblem(s, h)));
      w.counted = hideProblem(s, h);
      w.spots = !!o && !o.dead && canSee(s, o, h, { ignoreHiding: true }) !== "no";
      w.before = w.raw.Pat.length;
    },
    { by: c.by, act: (w) => ({ type: "hide", actor: c.hider(w).id }), allowError: true },
    (w) => { w.check = events(w, "dm").findLast((e) => e.type === "check" && e.hide) ?? null; w.hid = !!c.hider(w).hiding; },
    ...(after ? [check, check] : []),
  ],
}, { hide: lurker(who, c.lurk, c.side), plain: burn, at: 0 }];

// ---------- a goblin the party sees ----------
const seen = { pillars: [at(0, 0)], sight: "los", party: [at(-6, 0), at(-6, 1), at(-7, 1), at(-7, 0)], gob: at(3, 0), lurk: at(1, 0), side: "wild", by: "dm", hider: (w) => byName(w, "Gob") };
const GOB_FAILS = 4, GOB_SUCCEEDS = 5;      // seeds on which the goblin's Stealth check fails, and succeeds
for (const who of WHO) test(`a goblin the party sees hides in plain view of a creature out of the party's sight under los (${who}): as with nobody there, and the rolls after it`, () => {
  const res = twin(...script(seen, who, GOB_FAILS, true));
  const h = res.hidden.w;
  assert.equal(unknown(h.state, byName(h, "Gob")), false, "the party knows of the goblin");
  assert.equal(h.byRules, who === "alive", "the hidden case: by the rules, every creature counted, the creature can see the goblin and the Hide is refused");
  assert.equal(h.counted, "", "the engine reads it as with nobody there");
  assert.equal(h.check?.success, false, "the seed's check fails");
  assert.deepEqual(h.check, res.plain.w.check);
  quiet(res);
});
test("a goblin the party sees hides with a creature out of the party's sight watching, and that creature finds it at once on the real state (alive; DEBT T247 (1))", () => {
  const res = twinRun(...script(seen, "alive", GOB_SUCCEEDS, false));
  assert.ok(res.hidden.w.byRules && res.hidden.w.spots && res.hidden.w.check?.success);
  assert.deepEqual(res.hidden.w.check, res.plain.w.check, "the same check, the same dice");
  assert.equal(res.hidden.w.hid, false); assert.equal(res.plain.w.hid, true);
  assert.equal(res.diffs.length, 1);
  assert.ok(res.diffs[0].index >= res.plain.w.before, `nothing differs before the Hide: ${describe(res.diffs)}`);
  const after = (world) => world.raw.Pat.slice(world.w.before).flatMap((m) => m.events ?? []);
  const gob = byName(res.hidden.w, "Gob").id;
  assert.deepEqual(after(res.hidden).filter((e) => e.type === "unhidden"), [{ type: "unhidden", id: gob, why: "found" }], "Pat is told it was found, by nobody named");
  assert.equal(after(res.plain).filter((e) => e.type === "unhidden").length, 0);
  quiet(res);
});

// ---------- Pat's rogue, in the dark ----------
const rogue = { pillars: [], sight: "light", dark: true, party: [at(-6, 0), at(0, 0), at(-7, 1), at(-7, 0)], lurk: at(3, 0), by: "Pat", hider: (w) => w.state.entities.rogue };
const ROGUE_FAILS = 4, ROGUE_SUCCEEDS = 5;
for (const who of WHO) test(`Pat's rogue hides in the dark, watched by a goblin with Darkvision out of the party's sight (${who}): as with nobody there, and the rolls after it`, () => {
  const res = twin(...script(rogue, who, ROGUE_FAILS, true));
  const h = res.hidden.w;
  assert.equal(h.spots, who === "alive", "the hidden case: the goblin sees her where she stands");
  assert.equal(h.byRules, false, "she cannot see it, so the rules do not count it either");
  assert.equal(h.check?.success, false, "the seed's check fails");
  assert.deepEqual(h.check, res.plain.w.check);
  quiet(res);
});
test("Pat's rogue hides in the dark, and the goblin watching finds her at once on the real state (alive; DEBT T247 (1))", () => {
  const res = twinRun(...script(rogue, "alive", ROGUE_SUCCEEDS, false));
  assert.ok(res.hidden.w.spots && res.hidden.w.check?.success);
  assert.equal(res.hidden.w.hid, false); assert.equal(res.plain.w.hid, true);
  assert.equal(res.diffs.length, 1);
  assert.ok(res.diffs[0].index >= res.plain.w.before, `nothing differs before the Hide: ${describe(res.diffs)}`);
  const after = (world) => world.raw.Pat.slice(world.w.before).flatMap((m) => m.events ?? []);
  assert.deepEqual(after(res.hidden).filter((e) => e.type === "unhidden"), [{ type: "unhidden", id: "rogue", why: "found" }], "Pat is told she was found, by nobody named");
  quiet(res);
});

// ---------- a goblin the party does not know of either ----------
const wall = [-3, -2, -1, 0, 1, 2, 3].map((r) => at(0, r));
const unseen = { pillars: wall, sight: "los", party: [at(-6, 0), at(-6, 1), at(-7, 1), at(-7, 0)], gob: at(3, 0), lurk: at(5, 0), side: "wild", by: "dm", hider: (w) => byName(w, "Gob") };
for (const who of WHO) test(`a goblin the party does not know of hides in plain view of a creature of a third side it does not know of either (${who}): the rolls after it`, { todo: who === "alive" ? "DEBT T238: a roll players are not sent draws from the table's seed" : false }, () => {
  const run = twinRun(...script(unseen, who, GOB_FAILS, true)), h = run.hidden.w;
  assert.equal(unknown(h.state, byName(h, "Gob")), true, "the party does not know of the goblin");
  assert.equal(h.byRules, who === "alive", "the hidden case: the creature can see the goblin and the Hide is refused");
  assert.equal(h.counted !== "", who === "alive", "the engine reads it on the real state: refused");
  assert.equal(h.check === null, who === "alive", "no check is rolled where it is refused");
  assert.ok(!run.diffs.length || /^step 5 /.test(run.diffs[0].step), `nothing differs up to the Hide; the first difference is Pat's check after it: ${describe(run.diffs)}`);
  quiet(run);
  twin(...script(unseen, who, GOB_FAILS, true));
});
