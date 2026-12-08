// #1474 (DEBT T239): what the monster brain asks the engine is asked as if the creatures the party does not know of were not there (ai.js `asked`, and `hideProblem` through modifiers.js `countsFor`),
// for a creature the party knows of that is not the party's. Each fixed case is played through the table server with the creature the DM hid alive, dead, or nobody there (put in, hidden, once the
// fight is on, so it is not in it; the plain world burns its id, DEBT T11). The foe's turn is played as the DM's auto-play plays it: the brain's action is sent, and a refusal ends the turn.
//   - Opening by hiding, with an enemy of a third side in plain view of the goblin: a twin through and through on a seed whose Stealth check fails, with Pat's check and eight more turns after it.
//     On a seed whose check succeeds the creature finds the goblin at once on the real state (`spotter`): Pat is sent the same bytes up to the Hide, then that the goblin was found, by nobody
//     named (`twinRun`; DEBT T247).
//   - A goblin held by Brenna, holding the creature: it escapes as with nobody there; a twin through and through.
//   - A goblin held by the creature alone: players are sent that someone holds it (heldBy), so the views differ from the start by the rules; what is compared is every event Pat is sent, which
//     before the fix carried the escape the brain sent. Dead and nobody are twins.
//   - A vampire whose Grave Strike holds Pip and the creature: its Multiattack and its legendary action choose as with nobody there; the real state refuses the Grave Strike at Brenna, to the DM
//     alone. With the creature alive Pat is sent the same bytes up to that refusal (`twinRun`; the turn then ends, the window waits on the DM: DEBT T247). Dead and nobody are twins.
//   - Pat's rogue hides in sight of the creature: the Hide is taken, never refused with its name (`twinRun`).
// With the fixes out the `alive` ones fail on the choice; `dead` and `nobody` pass then too, as controls.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep, legendaryPick } from "../../rules/src/ai.js";
import { current, hideProblem } from "../../rules/src/engine.js";
import * as H from "../../rules/src/hex.js";
import { newMap } from "../../rules/src/map.js";
import { realState } from "../../rules/src/modifiers.js";
import { unknown } from "../../rules/src/vision.js";
import { edgeSegment } from "../../rules/src/walls.js";
import { describe, twin, twinRun } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -9, r: 9 };
const WHO = ["alive", "dead", "nobody"];
const at = (q, r) => ({ q, r, z: 0 });
const hold = (by, t, w, escape) => { t.cond.grappled = { source: t.cond.grappled?.source ?? by.id, holds: [...(t.cond.grappled?.holds ?? []), { by: by.id, with: w, escape, range: 5 }] }; };
// The creature the party does not know of, at `to` (on `side` if given); `then(w, o)` with it alive (a hold).
const lurker = (who, to, side, then) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = at(to.q, to.r);
  if (side) o.side = side;
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else assert.ok(unknown(s, o) && !s.encounter?.order.some((x) => x.id === o.id), "the party does not know of it, and it is not in the fight");
  if (who === "alive") then?.(w, o);
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
const check = { by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } };
// One step of the turn in play, as the DM's auto-play: the brain's action for a foe (a refusal ends its turn), the end of turn for a party creature; between turns a legendary creature's pick, else done.
const brain = (w) => {
  const s = w.state;
  if (!s.encounter) return void w.act("Pat", { type: "check", actor: "cleric", skill: "athletics" });
  if (s.encounter.between) {
    const id = s.encounter.between.offered.find((x) => !s.encounter.between.done.includes(x)), p = id ? legendaryPick(s, id) : null;
    if (p && !p.dm) { const { why, ...a } = p; if (!w.act("dm", a)) return; }
    return void w.act("dm", { type: "legendary", done: true });
  }
  const id = current(s), a = s.entities[id].side === "party" ? null : aiStep(s, id);
  if (!a || w.act("dm", a)) w.act("dm", { type: "endTurn", actor: id });
};
const turns = (n) => Array.from({ length: n }, () => brain);
const turnOf = (id) => (w) => { for (let i = 0; i < 30 && current(w.state) !== id(w); i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id(w), "the turn"); };
const events = (world, who) => world.raw[who].flatMap((m) => m.events ?? []);
const quiet = (res) => { const o = byName(res.hidden.w, "Lurker"); assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("Lurker") && (!o || !JSON.stringify(res.hidden.raw.Pat).includes(`"${o.id}"`)), "Pat is told nothing of the creature"); };
const own = (w) => { for (const id of ["fighter", "rogue", "cleric", "wizard"]) Object.assign(w.state.entities[id], { owner: w.ids.Pat, ownerName: "Pat", hp: 300, maxHp: 300 }); };

// ---------- opening by hiding ----------
// A hall with a solid pillar at 2,0; the party to the west; a goblin (Stealth, Nimble Escape) behind the pillar from all of them; the creature, of a third side, at 9,0 in plain view of it.
const hallSetup = (w) => {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 10).map((h) => [H.col(h), { t: "stone" }]));
  const walls = [0, 1, 2, 3, 4, 5].map((i) => { const [a, b] = edgeSegment({ q: 2, r: 0 }, i); return { id: `p${i}`, level: "ground", a, b, kind: "wall" }; });
  w.must({ type: "loadMap", map: newMap({ id: "h", name: "Hall", starts: [{ q: -8, r: 0 }], levels: [{ id: "ground", name: "G", z: 0, tiles }], walls }) });
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const id of Object.keys(w.state.entities)) if (w.state.entities[id].side !== "party") delete w.state.entities[id];
  for (const [id, q, r] of [["fighter", -6, 0], ["rogue", -4, 0], ["cleric", -8, 3], ["wizard", -7, 3]]) w.state.entities[id].pos = at(q, r);
  own(w);
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Gob" });
};
const gob = (w) => byName(w, "Gob").id;
const hideScript = (who, seed, after) => [{
  players: ["Pat"], seed, setup: hallSetup,
  steps: [
    check,
    { by: "dm", act: { type: "startEncounter", center: at(0, 0), radius: 6 } },
    turnOf(gob),
    (w) => { const s = w.state, g = s.entities[gob(w)]; w.byRules = /Lurker can see/.test(realState(() => hideProblem(s, g))); w.chose = aiStep(s, g.id); w.before = w.raw.Pat.length; },
    { by: "dm", act: (w) => w.chose, allowError: true },
    (w) => { const mine = events(w, "dm").filter((e) => e.type === "check" && e.hide); w.check = mine[mine.length - 1]; },
    ...(after ? [check, ...turns(8), check] : []),
  ],
}, { hide: lurker(who, { q: 9, r: 0 }, "wild"), plain: burn, at: 2 }];
const FAILS = 4, SUCCEEDS = 1;      // seeds on which the goblin's Stealth check fails, and succeeds
for (const who of WHO) test(`a goblin the party knows of opens by hiding, a creature the DM hid watching it (${who}): as with nobody there, and the rolls after it`, () => {
  const res = twin(...hideScript(who, FAILS, true));
  assert.equal(res.hidden.w.byRules, who === "alive", "the hidden case: by the rules, every creature counted, the creature can see the goblin");
  assert.deepEqual(res.hidden.w.chose, { type: "hide", actor: gob(res.hidden.w) });
  assert.deepEqual(res.hidden.w.chose, res.plain.w.chose);
  assert.equal(res.hidden.w.check.success, false, "the seed's check fails");
  assert.deepEqual(res.hidden.w.check, res.plain.w.check);
  quiet(res);
});
test("a goblin the party knows of hides as with nobody there, and the creature the DM hid finds it at once on the real state (alive)", () => {
  const res = twinRun(...hideScript("alive", SUCCEEDS, false));
  assert.ok(res.hidden.w.byRules && res.hidden.w.check.success);
  assert.deepEqual(res.hidden.w.check, res.plain.w.check, "the same check, the same dice");
  assert.equal(res.diffs.length, 1);
  assert.ok(res.diffs[0].index >= res.plain.w.before, `nothing differs before the Hide: ${describe(res.diffs)}`);
  const after = (world) => world.raw.Pat.slice(world.w.before).flatMap((m) => m.events ?? []);
  assert.deepEqual(after(res.hidden).filter((e) => e.type === "unhidden"), [{ type: "unhidden", id: gob(res.hidden.w), why: "found" }], "Pat is told it was found, by nobody named");
  assert.equal(after(res.plain).filter((e) => e.type === "unhidden").length, 0);
  quiet(res);
});

// ---------- open field: escaping, and the vampire's holds ----------
const fieldSetup = (party, foe, prep, legendary = false) => (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  w.must({ type: "setting", key: "legendaryWindows", value: legendary });
  ["fighter", "rogue", "cleric", "wizard"].forEach((id, i) => w.must({ type: "place", actor: id, to: party[i] }));
  own(w);
  w.must({ type: "spawn", monster: foe, at: { q: 4, r: 0 }, name: "Foe" });
  Object.assign(byName(w, "Foe"), { hp: 500, maxHp: 500 });
  prep(s, byName(w, "Foe"));
};
const foeId = (w) => byName(w, "Foe").id;
const fieldScript = (c, who, after) => [{
  players: ["Pat"], setup: fieldSetup(c.party, c.foe, c.prep, c.legendary),
  steps: [
    check,
    { by: "dm", act: { type: "startEncounter", center: { q: 3, r: 0 }, radius: 9 } },
    c.legendary
      ? (w) => { for (let i = 0; i < 30 && w.state.encounter && !w.state.encounter.between; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.ok(w.state.encounter?.between, "a window is open"); }
      : (w) => { w.state.encounter.round = 2; turnOf(foeId)(w); },
    (w) => { w.before = w.raw.Pat.length; },
    c.legendary
      ? (w) => { const { why, dm, ...a } = legendaryPick(w.state, foeId(w)) ?? {}; w.chose = a; w.why = why; w.dm = dm; w.refused = w.act("dm", a) ?? null; if (w.refused) w.act("dm", { type: "legendary", done: true }); }
      : (w) => { w.chose = []; for (let i = 0; i < 6; i++) { const a = aiStep(w.state, foeId(w)); w.chose.push(a); const err = w.act("dm", a); if (err) { w.refused = err; w.act("dm", { type: "endTurn", actor: foeId(w) }); break; } if (a.type === "endTurn") break; } },
    ...(after ? [check, ...turns(8), check] : []),
  ],
}, { hide: lurker(who, c.to, c.side, c.then), plain: burn, at: 2 }];

const WAYS = {
  // A goblin with nothing to hit with, held by Brenna beside it, holding the creature (beside it at 5,0).
  "a goblin held by Brenna, holding a creature the DM hid, escapes": {
    party: [{ q: 3, r: 0 }, { q: -4, r: 1 }, { q: -5, r: 1 }, { q: -5, r: 0 }], foe: "goblin-warrior", to: { q: 5, r: 0 },
    prep: (s, e) => { e.actions = []; hold(s.entities.fighter, e, "grapple", 10); },
    then: (w, o) => hold(byName(w, "Foe"), o, "grapple", 10),
    chose: (w) => [{ type: "escape", actor: foeId(w), from: "fighter" }, { type: "endTurn", actor: foeId(w) }],
  },
  // The same goblin, the party far off, held by the creature alone (of a third side).
  "a goblin held only by a creature the DM hid sends no escape": {
    party: [{ q: -3, r: 0 }, { q: -4, r: 1 }, { q: -5, r: 1 }, { q: -5, r: 0 }], foe: "goblin-warrior", to: { q: 5, r: 0 }, side: "wild", seen: true,
    prep: (s, e) => { e.actions = []; },
    then: (w, o) => hold(o, byName(w, "Foe"), "grapple", 8),
    chose: (w) => [{ type: "endTurn", actor: foeId(w) }],
  },
  // A vampire with Brenna beside it; its Grave Strike (two hands) holds Pip and, alive, the creature.
  "a vampire whose Grave Strike holds a creature the DM hid takes its Multiattack": {
    party: [{ q: 3, r: 0 }, { q: 5, r: -1 }, { q: -5, r: 1 }, { q: -5, r: 0 }], foe: "vampire", to: { q: 5, r: 0 }, refused: true,
    prep: (s, e) => hold(e, s.entities.rogue, "grave-strike", 14),
    then: (w, o) => hold(byName(w, "Foe"), o, "grave-strike", 14),
    chose: (w, who) => (who === "alive" ? [{ type: "act", actor: foeId(w), action: "multiattack" }, { type: "act", actor: foeId(w), action: "grave-strike", target: "fighter" }] : null),
  },
  "a vampire whose Grave Strike holds a creature the DM hid takes a legendary action": {
    party: [{ q: 3, r: 0 }, { q: 5, r: -1 }, { q: -5, r: 1 }, { q: -5, r: 0 }], foe: "vampire", to: { q: 5, r: 0 }, refused: true, legendary: true,
    prep: (s, e) => hold(e, s.entities.rogue, "grave-strike", 14),
    then: (w, o) => hold(byName(w, "Foe"), o, "grave-strike", 14),
    chose: (w) => ({ type: "legendary", actor: foeId(w), option: "deathless-strike", target: "fighter" }),
  },
};
for (const [name, c] of Object.entries(WAYS)) for (const who of WHO) {
  const full = who !== "alive" || (!c.seen && !c.refused);
  test(`${name} (${who}): as with nobody there${full ? ", and the rolls after it" : ""}`, () => {
    const script = fieldScript(c, who, full);
    const res = full ? twin(...script) : twinRun(...script);
    const want = c.chose(res.plain.w, who);
    if (want) assert.deepEqual(c.legendary ? res.plain.w.chose : res.plain.w.chose.slice(0, want.length), want, `with nobody there: ${JSON.stringify(res.plain.w.chose)}`);
    if (c.refused && who === "alive") {
      // The same choices up to the strike, which the real state refuses for the creature (to the DM alone, who sent it): Pat is sent the same bytes up to then.
      assert.deepEqual(res.hidden.w.chose, c.legendary ? res.plain.w.chose : res.plain.w.chose.slice(0, res.hidden.w.chose.length));
      assert.match(res.hidden.w.refused, /Grave Strike holds .*Lurker/, "the hidden case: the real state refuses it for the creature");
      if (c.legendary) { assert.match(res.hidden.w.why, /the DM decides/); assert.equal(res.hidden.w.dm, true); }
      const first = res.diffs[0];
      assert.ok(!first || first.index >= res.plain.w.before + (c.legendary ? 0 : 1), `nothing differs before the strike: ${describe(res.diffs)}`);
      assert.ok(res.diffs.length, "and then the turn goes as the rules allow");
    } else if (c.seen && who === "alive") {
      // Players are sent that someone holds it (by the rules), so the views differ; every event Pat is sent is the same, and the brain sends no escape.
      assert.deepEqual(res.hidden.w.chose, res.plain.w.chose);
      assert.deepEqual(events(res.hidden, "Pat"), events(res.plain, "Pat"));
      assert.ok(res.hidden.w.state.entities[foeId(res.hidden.w)].cond.grappled, "the hidden case: it is held");
    } else {
      assert.deepEqual(res.hidden.w.chose, res.plain.w.chose);
      assert.equal(res.hidden.w.refused ?? null, res.plain.w.refused ?? null);
    }
    quiet(res);
  });
}

// ---------- a character hides (#1474, review) ----------
// Pat's Pip behind the pillar (at 1,0) from the goblin, outside a fight; the creature the DM hid, a goblin of the foes' side, stands at 1,-4 in plain view of her. By the rules she cannot hide;
// before #1474 the refusal named it ("Lurker can see Pip"). Now she takes the check, and with the creature alive it finds her at once on the real state. Whatever the world, nothing Pat is sent
// carries the creature's name or id; with it dead or nobody there the worlds are twins.
const PIP_HIDES = 5;      // a seed on which Pip's Stealth check succeeds
for (const who of WHO) test(`Pat's rogue hides in sight of a creature the DM hid (${who}): no refusal names it, and Pat is told nothing of it`, () => {
  const res = twinRun({
    players: ["Pat"], seed: PIP_HIDES, setup: hallSetup,
    steps: [
      check,
      { by: "dm", act: { type: "place", actor: "rogue", to: at(1, 0) } },
      (w) => { w.byRules = /Lurker can see Pip/.test(realState(() => hideProblem(w.state, w.state.entities.rogue))); w.before = w.raw.Pat.length; },
      (w) => { w.refused = w.act("Pat", { type: "hide", actor: "rogue" }) ?? null; w.hid = !!w.state.entities.rogue.hiding; w.check = events(w, "dm").findLast((e) => e.type === "check" && e.hide); },
      check,
    ],
  }, { hide: lurker(who, { q: 1, r: -4 }), plain: burn, at: 2 });
  assert.equal(res.hidden.w.byRules, who === "alive", "the hidden case: by the rules, every creature counted, the creature can see Pip");
  assert.equal(res.plain.w.byRules, false);
  assert.equal(res.hidden.w.refused, null, "the Hide is taken, not refused");
  assert.equal(res.plain.w.refused, null);
  assert.ok(res.plain.w.check?.success && res.plain.w.hid, "the seed's check succeeds: with nobody there she hides");
  assert.deepEqual(res.hidden.w.check, res.plain.w.check, "the same check, the same dice");
  if (who === "alive") assert.equal(res.hidden.w.hid, false, "the creature sees her: she is found at once");
  else assert.deepEqual(res.diffs, [], `a twin: ${describe(res.diffs)}`);
  quiet(res);
});
