// #1620 (DEBT T359): the Chuul's Paralyzing Tentacles is "one creature Grappled by the chuul" (reference/srd52/srd52-flow.txt, Chuul): `target.creature.held`.
// docs/specs/rules-expansion.md, "Build notes: a target the actor holds".
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../src/ai.js";
import { CONTENT } from "../src/content/index.js";
import { readEntry } from "../src/content/reader.js";
import { lintEntry } from "../src/content/schema.js";
import { apply, current } from "../src/engine.js";
import * as H from "../src/hex.js";
import { newGame } from "../src/scenario.js";
import { footprint } from "../src/space.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const HOLD = (by) => ({ source: by, holds: [{ by, with: "pincer", escape: 14, range: 10 }] });

// A Chuul on open ground with two heroes standing beside it (the rest far away), in a fight, on the Chuul's turn.
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.settings.legendaryWindows = false;
  const m = s.entities[ok(apply(s, { type: "spawn", monster: "chuul", at: { q: 0, r: 0 } }, DM)).events[0].id];
  const taken = (h) => Object.values(s.entities).some((o) => o.pos && footprint(o, o.pos).some((f) => H.col(f) === H.col(h)));
  const next = footprint(m, m.pos).flatMap((f) => H.neighbors(f)).filter((h, i, all) => !taken(h) && all.findIndex((x) => H.col(x) === H.col(h)) === i);
  ok(apply(s, { type: "place", actor: "wizard", to: next[0] }, DM));
  ok(apply(s, { type: "place", actor: "rogue", to: next[1] }, DM));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -8, r: 6 } }, DM));
  ok(apply(s, { type: "place", actor: "cleric", to: { q: -7, r: 6 } }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== m.id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), m.id);
  return { s, m, w: s.entities.wizard, r: s.entities.rogue };
}
const tentacles = (s, m, target) => apply(s, { type: "act", actor: m.id, action: "paralyzing-tentacles", target }, DM);

test("Paralyzing Tentacles is refused at a creature the Chuul does not hold, and nothing is changed", () => {
  const { s, m, w } = field();
  const before = JSON.stringify(s);
  const r = tentacles(s, m, w.id);
  assert.equal(r.ok, false);
  assert.match(r.error, /is not Grappled by Chuul/);
  assert.equal(JSON.stringify(s), before, "a refused action changes nothing");
  assert.equal(w.cond.poisoned, undefined);
});

test("it is refused when another creature holds the target, or the Grappled has no holds listed (the DM judges those)", () => {
  const { s, m, w, r } = field();
  w.cond.grappled = HOLD(r.id);
  assert.match(tentacles(s, m, w.id).error, /is not Grappled by Chuul/);
  w.cond.grappled = { source: "dm" };                       // put on by hand: who holds is not known (#1628, T363: the refusal says the DM applies it by hand)
  assert.match(tentacles(s, m, w.id).error, /is Grappled by a hold the engine does not keep.*The DM applies it by hand\./);
  assert.equal(w.cond.poisoned, undefined);
});

test("it is made at the creature the Chuul holds, by a Multiattack too; the other creature beside it is still refused", () => {
  const { s, m, w, r } = field();
  w.cond.grappled = HOLD(m.id);
  ok(apply(s, { type: "act", actor: m.id, action: "multiattack" }, DM));
  const bad = tentacles(s, m, r.id);
  assert.equal(bad.ok, false);
  assert.equal(s.encounter.budget.attacks[0].find((x) => x.action === "paralyzing-tentacles").left, 1, "the refused attack is still to be made");
  const good = ok(tentacles(s, m, w.id));
  assert.ok(good.events.some((e) => e.type === "save" && e.id === w.id));
});

test("the monster AI never aims it at a creature the Chuul does not hold, and does at one it does", () => {
  const turn = (hold) => {
    const { s, m, w, r } = field();
    w.ac = r.ac = 999;                                       // both Pincers miss: nothing is grappled by the turn itself
    if (hold) w.cond.grappled = HOLD(m.id);
    const acts = [];
    for (let i = 0; i < 12 && current(s) === m.id; i++) {
      const a = aiStep(s, m.id);
      if (!a) break;
      acts.push(a);
      ok(apply(s, a, DM));
      if (a.type === "endTurn") break;
    }
    return { acts, w, r };
  };
  const loose = turn(false), held = turn(true);
  assert.ok(loose.acts.some((a) => a.action === "pincer"), "it attacked");
  assert.deepEqual(loose.acts.filter((a) => a.action === "paralyzing-tentacles"), [], "no one is held: no Tentacles");
  assert.equal(loose.w.cond.poisoned, undefined);
  assert.deepEqual(held.acts.filter((a) => a.action === "paralyzing-tentacles").map((a) => a.target), ["wizard"]);
});

test("the entry says it, lints clean, and the key is a creature's action's only", () => {
  const d = CONTENT.monsters.chuul, tent = d.actions.find((a) => a.id === "paralyzing-tentacles");
  assert.equal(tent.target.creature.held, true);
  assert.deepEqual(lintEntry("monsters", d, { strict: false }), []);
  assert.ok(readEntry("monsters", d).lines.some((l) => /only at a creature the user holds Grappled/.test(l)));
  const pincer = d.actions.find((a) => a.id === "pincer");
  assert.equal(pincer.target.creature.held, undefined, "the Pincer is aimed at any creature in reach");
  const bad = (target, base = d) => lintEntry("monsters", { ...structuredClone(base), actions: [{ ...structuredClone(tent), target }] }, { strict: false }).filter((m) => /held/.test(m));
  assert.deepEqual(bad({ creature: { reach: 5, held: true } }), []);
  assert.equal(bad({ creature: { reach: 5, held: false } }).length, 1, "true or left out");
  assert.equal(bad({ creature: { reach: 5, held: 1 } }).length, 1);
  const spell = structuredClone(CONTENT.spells["hold-person"]);
  spell.target = { creature: { range: [30, 30], held: true } };
  assert.ok(lintEntry("spells", spell, { strict: false }).some((m) => /held/.test(m)), "a spell is never aimed by what it holds");
});
