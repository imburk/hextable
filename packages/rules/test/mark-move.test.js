// A mark or curse moved to a new creature (`again: { time: "bonus", aim: "new", moves: true }`, #1173; docs/specs/rules-expansion.md, "Moving a mark"): Hunter's Mark and Hex.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { concentrating, effectsOf } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { modifiers } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const bad = (s, a, re, who = DM) => { const before = JSON.stringify(s), r = apply(s, a, who); assert.equal(r.ok, false, "should be refused"); assert.match(r.error, re); assert.equal(JSON.stringify(s), before, "a refusal changes nothing"); };
function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -2, 0], ["rogue", -4, 4], ["cleric", -1, 1]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3 }, slotsMax: { 1: 4, 2: 3 }, owner: "pat" });
  s.entities.wizard.spells.push("hunters-mark", "hex", "fire-bolt");
  return s;
}
const spawn = (s, monster, q, r) => { const e = s.entities[ok(apply(s, { type: "spawn", monster, at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 300; e.ac = 1; return e; };
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const later = (s, id) => { ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); turnOf(s, id); };
const fresh = (s) => { s.encounter.budget.action = 1; s.encounter.budget.bonus = 1; s.encounter.flags = {}; delete s.encounter.budget.attacks; };
const drop = (e) => { e.hp = 0; e.dead = true; };
const extra = (s, t, dtype) => { let ev = null; for (let i = 0; i < 12 && !ev?.some((x) => x.type === "damage"); i++) { fresh(s); ev = ok(apply(s, { type: "cast", actor: "wizard", spell: "fire-bolt", target: t.id }, DM)).events; } return ev.filter((x) => x.type === "damage" && x.dtype === dtype).length; };
const mv = (to, extra_ = {}) => ({ type: "again", actor: "wizard", effect: effectsOf(S).find((x) => x.spell === extra_.spell)?.id, target: to.id });
let S;

test("lint: `moves` is a Bonus Action at a new aim for a one-creature spell of modifier steps", () => {
  const base = { ...SPELLS.hex.def, id: "hb-m-curse", name: "Mild Curse", source: "homebrew:m", tier: "assist", checked: false };
  const lint = (e) => JSON.stringify(lintEntry("spells", e, { strict: true, pack: "m" }));
  assert.equal(lint({ ...base, again: { time: "bonus", aim: "new", moves: true } }), "[]");
  assert.match(lint({ ...base, again: { time: "action", moves: true } }), /bonus/);
  assert.match(lint({ ...base, again: { time: "bonus", aim: "same", moves: true } }), /new aim/);
  assert.match(lint({ ...base, again: { time: "bonus", moves: "yes" } }), /moves|boolean|true/);
  assert.match(lint({ ...base, target: { creature: { count: 2 } }, again: { time: "bonus", moves: true } }), /exactly one creature/);
  assert.match(lint({ ...base, effects: [...base.effects, { damage: "1d4", type: "fire" }], again: { time: "bonus", moves: true } }), /modifier/);
  for (const id of ["hex", "hunters-mark"]) assert.deepEqual(SPELLS[id].def.again, { time: "bonus", aim: "new", moves: true });
});

test("Hunter's Mark: refused while the target lives; once it is down a Bonus Action on a later turn moves the mark, Concentration and slot as cast", () => {
  const s = S = field(), a = spawn(s, "goblin-warrior", 3, 0), b = spawn(s, "goblin-warrior", 3, 2);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "hunters-mark", target: a.id }, DM));
  const fx = effectsOf(s).find((x) => x.spell === "hunters-mark"), slots = s.entities.wizard.slots[1];
  assert.equal(extra(s, a, "force"), 1);
  fresh(s);
  bad(s, { type: "again", actor: "wizard", effect: fx.id, target: b.id }, /dropped to 0/);                      // it lives
  drop(a);
  later(s, "wizard");
  const act = { type: "again", actor: "wizard", effect: fx.id, target: b.id };
  s.encounter.budget.bonus = 0;
  bad(s, act, /Bonus Action|no .*left|spent/i);                                                                   // no Bonus Action left
  fresh(s);
  bad(s, { ...act, target: a.id }, /./);                                                                          // not the old one
  bad(s, { ...act, actor: "fighter" }, /./, DM);                                                                  // not its caster
  const r = ok(apply(s, act, DM));
  assert.ok(r.events.some((e) => e.type === "act" && e.action === "again:hunters-mark"));
  assert.equal(s.encounter.budget.bonus, 0, "it cost the Bonus Action");
  assert.equal(s.entities.wizard.slots[1], slots, "no new slot");
  assert.equal(effectsOf(s).filter((x) => x.spell === "hunters-mark").length, 1, "the same effect");
  assert.equal(effectsOf(s).find((x) => x.spell === "hunters-mark").id, fx.id);
  assert.equal(concentrating(s, "wizard").length, 1, "Concentration kept");
  assert.deepEqual(fx.aimed, [b.id]);
  assert.equal(extra(s, b, "force"), 1, "the new target takes the extra 1d6 force");
  a.hp = 5; a.dead = false;
  assert.equal(extra(s, a, "force"), 0, "the old one none");
  bad(s, { ...act, target: b.id }, /./);                                                                          // the new target lives again: no second move
});

test("Hunter's Mark: a target out of range, one not on the map, and a turn that is not the caster's change nothing", () => {
  const s = S = field();
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -12, r: 0 } }, DM));
  const a = spawn(s, "goblin-warrior", -9, 0), b = spawn(s, "goblin-warrior", -9, 2), far = spawn(s, "goblin-warrior", 12, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "hunters-mark", target: a.id }, DM));
  const fx = effectsOf(s).find((x) => x.spell === "hunters-mark");
  drop(a); later(s, "wizard");
  bad(s, { type: "again", actor: "wizard", effect: fx.id, target: far.id }, /range|reach|far/i);
  bad(s, { type: "again", actor: "wizard", effect: fx.id }, /./);                                                  // nobody named
  turnOf(s, "fighter");
  bad(s, { type: "again", actor: "wizard", effect: fx.id, target: b.id }, /turn/i);
});

test("Hex: the chosen ability's Disadvantage and the extra necrotic damage move with the curse", () => {
  const s = S = field(), a = spawn(s, "goblin-warrior", 3, 0), b = spawn(s, "goblin-warrior", 3, 2);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "hex", target: a.id, choice: "str" }, DM));
  const fx = effectsOf(s).find((x) => x.spell === "hex");
  bad(s, { type: "again", actor: "wizard", effect: fx.id, target: b.id, choice: "dex" }, /dropped to 0/);
  drop(a); later(s, "wizard");
  ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, target: b.id, choice: "dex" }, DM));            // a choice sent is not read: the curse keeps its ability
  assert.equal(modifiers(s, b, "check", { ability: "str" }).disadvantage.length, 1);
  assert.equal(modifiers(s, b, "check", { ability: "dex" }).disadvantage.length, 0);
  assert.equal(modifiers(s, a, "check", { ability: "str" }).disadvantage.length, 0, "the old target is free of it");
  assert.equal(extra(s, b, "necrotic"), 1);
  a.hp = 5; a.dead = false;
  assert.equal(extra(s, a, "necrotic"), 0);
  assert.equal(concentrating(s, "wizard").length, 1);
  // and once more, from the second target to a third
  const c = spawn(s, "goblin-warrior", 2, 3);
  drop(b); later(s, "wizard");
  ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, target: c.id }, DM));
  assert.equal(modifiers(s, c, "check", { ability: "str" }).disadvantage.length, 1);
});

test("a player: the move is refused with the same words for a hidden old target, dead or alive; the DM is told exactly", () => {
  const run = (state) => {
    const s = S = field(), a = spawn(s, "goblin-warrior", 3, 0), b = spawn(s, "goblin-warrior", 3, 2);
    fight(s); turnOf(s, "wizard");
    ok(apply(s, { type: "cast", actor: "wizard", spell: "hunters-mark", target: a.id }, DM));
    const fx = effectsOf(s).find((x) => x.spell === "hunters-mark");
    a.hidden = true;
    if (state === "dead") drop(a); if (state === "gone") delete s.entities[a.id];
    later(s, "wizard");
    return { s, a, b, fx, r: apply(s, { type: "again", actor: "wizard", effect: fx.id, target: b.id }, PAT) };
  };
  const out = ["alive", "dead", "gone"].map((x) => run(x).r);
  for (const r of out) assert.equal(r.ok, false);
  assert.deepEqual(out.map((r) => r.error), [out[0].error, out[0].error, out[0].error]);
  const dm = run("dead"); ok(apply(dm.s, { type: "again", actor: "wizard", effect: dm.fx.id, target: dm.b.id }, DM));
  assert.match(apply(run("alive").s, { type: "again", actor: "wizard", effect: effectsOf(S).find((x) => x.spell === "hunters-mark").id, target: S.entities && Object.values(S.entities).find((e) => e.side !== "party" && !e.hidden).id }, DM).error, /still up/);
});

test("a player who owns the caster moves Hunter's Mark off a known dead goblin still on the map, and the 1d6 lands on the new one", () => {
  const s = S = field(), a = spawn(s, "goblin-warrior", 3, 0), b = spawn(s, "goblin-warrior", 3, 2);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "hunters-mark", target: a.id }, PAT));
  const fx = effectsOf(s).find((x) => x.spell === "hunters-mark");
  drop(a); later(s, "wizard");
  ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, target: b.id }, PAT));
  assert.deepEqual(fx.aimed, [b.id]);
  assert.equal(extra(s, b, "force"), 1);
});
