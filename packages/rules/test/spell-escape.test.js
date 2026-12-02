// #1169: a Restrained creature escapes a spell's hold. Entangle, Web, Black Tentacles and Ensnaring Strike give the Restrained condition and say "can take an action to make a Strength (Athletics)
// check against your spell save DC" (SRD 5.2.1). A `condition` step may carry `escape: { skill: 'athletics', ends: 'condition' | 'spell' }`; the part keeps it with the DC as cast, the `escape` action
// (engine/features.js) rolls it, in a fight takes the action, and a success ends the condition on the creature or the whole spell. Docs: docs/specs/rules-expansion.md, "Build notes: escape from a spell's hold".
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../src/ai.js";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { breakConcentration, effectsOf } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { view, viewEvents } from "../src/view.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (s, a, re) => { const before = JSON.stringify(s), r = apply(s, a, DM); assert.equal(r.ok, false, "refused"); if (re) assert.match(r.error, re); assert.equal(JSON.stringify(s), before, "a refusal changes nothing"); };
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const lint = (d) => lintEntry("spells", d, { strict: false });

// The wizard (Intelligence 30: a high DC) and the cleric, with the fighter beside it, on grass; a fight is not begun yet.
function field(seed, gob = { q: 9, r: 0 }, monster = "goblin-warrior") {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, [q, r]] of Object.entries({ wizard: [-2, 0], fighter: [-4, 0], rogue: [-6, -3], cleric: [-3, 0] })) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const w = s.entities.wizard;
  Object.assign(w, { slots: { 1: 4, 2: 3, 3: 3 }, slotsMax: { 1: 4, 2: 3, 3: 3 } }); w.abil.int = 30; w.spells.push("entangle", "web", "ensnaring-strike");
  for (const e of Object.values(s.entities)) { e.hp = e.maxHp = 400; }
  for (const id of ["cleric", "fighter", "rogue"]) s.entities[id].abil.str = 1;
  const g = ok(apply(s, { type: "spawn", monster, at: gob }, DM)).events.find((e) => e.type === "spawned").id;
  s.gob = g;
  return s;
}
// A cast is made in a fight (one begins here), on the wizard's turn.
function cast(s, spell, hex, extra = {}) {
  if (!s.encounter) ok(apply(s, { type: "startEncounter", center: { q: -3, r: 0 }, radius: 14 }, DM));
  turnOf(s, "wizard");
  return apply(s, { type: "cast", actor: "wizard", spell, hex, ...extra }, DM);
}
// A field in which the cleric is Restrained by the wizard's Entangle (the seed is searched: the save is the cleric's to fail).
function entangled(fight = true) {
  for (let seed = 1; seed < 80; seed++) {
    const s = field(seed);
    ok(cast(s, "entangle", { q: -3, r: 0 }));
    if (s.entities.cleric.cond.restrained) { if (!fight) ok(apply(s, { type: "endEncounter" }, DM)); return s; }
  }
  assert.fail("no seed restrained the cleric");
}
const partOf = (s, id) => effectsOf(s).flatMap((fx) => fx.parts.map((p) => ({ fx, p }))).find(({ p }) => p.target === id && p.cond === "restrained" && !p.ended);
const checks = (r) => r.events.filter((e) => e.type === "check");

test("the entries carry the key, lint clean, and are tiered honestly", () => {
  for (const [id, ends, tier] of [["entangle", "condition", "auto"], ["web", "condition", "assist"], ["black-tentacles", "condition", "assist"], ["ensnaring-strike", "spell", "assist"]]) {
    const d = SPELLS[id].def, hits = [];
    (function walk(l) { for (const st of l ?? []) { if (st.escape) hits.push(st); for (const b of ["onFail", "onSuccess"]) walk(st[b]); } })(d.effects);
    assert.equal(hits.length, 1, id);
    assert.deepEqual(hits[0].escape, { skill: "athletics", ends }, id);
    assert.equal(d.tier, tier, id);
    assert.deepEqual(lint(d), [], id);
  }
});

test("the linter holds the key to what it is", () => {
  const mk = (escape, condition = "restrained") => ({ ...SPELLS.entangle.def, effects: [{ save: "str", onFail: [{ condition, escape }] }] });
  assert.deepEqual(lint(mk({ skill: "athletics", ends: "spell" })), []);
  assert.match(lint(mk({ skill: "acrobatics", ends: "condition" })).join(), /escape/);
  assert.match(lint(mk({ skill: "athletics", ends: "never" })).join(), /escape/);
  assert.match(lint(mk({ skill: "athletics", ends: "condition", dc: 5 })).join(), /escape/);
  assert.match(lint(mk({ skill: "athletics", ends: "condition" }, "prone")).join(), /restrained/);
  assert.match(lint({ ...mk({ skill: "athletics", ends: "condition" }), duration: "instant", concentration: false }).join(), /lasts/);
});

test("Entangle: the part keeps the DC as cast; a success frees the creature and the spell goes on for the others", () => {
  let s, both = null;
  for (let seed = 1; seed < 200 && !both; seed++) {                 // a seed that restrains the cleric and the fighter
    s = field(seed);
ok(cast(s, "entangle", { q: -3, r: 0 }));
    if (s.entities.cleric.cond.restrained && s.entities.fighter.cond.restrained) both = s;
  }
  assert.ok(both, "two restrained");
  const fx = partOf(s, "cleric").fx, dc = fx.escapeDc;
  assert.equal(dc, 8 + 10 + s.entities.wizard.prof, "the wizard's spell save DC");
  s.entities.cleric.abil.str = 30;
  partOf(s, "cleric").fx.escapeDc = 1;                              // a success is certain
  turnOf(s, "cleric");
  const r = ok(apply(s, { type: "escape", actor: "cleric" }, DM));
  const c = checks(r)[0];
  assert.deepEqual([c.id, c.skill, c.success, c.dc, c.effect], ["cleric", "athletics", true, 1, "Entangle"]);
  assert.equal(s.entities.cleric.cond.restrained, undefined);
  assert.ok(s.entities.fighter.cond.restrained, "the other creature is still held");
  assert.ok(effectsOf(s).includes(fx), "the spell goes on");
  assert.ok(r.events.some((e) => e.type === "condEnd" && e.id === "cleric"));
});

test("Entangle: a failure keeps the condition; in a fight it costs the action, out of one nothing", () => {
  const s = entangled();
  s.entities.cleric.abil.str = 1;
  partOf(s, "cleric").fx.escapeDc = 40;                             // a failure is certain
  turnOf(s, "cleric");
  const left = s.encounter.budget.action;
  const r = ok(apply(s, { type: "escape", actor: "cleric" }, DM));
  assert.equal(checks(r)[0].success, false);
  assert.ok(s.entities.cleric.cond.restrained);
  assert.equal(s.encounter.budget.action, left - 1);
  assert.ok(partOf(s, "cleric"), "still held");
  no(s, { type: "escape", actor: "cleric" }, /action/i);            // no action left
  ok(apply(s, { type: "endEncounter" }, DM));                       // out of a fight an attempt costs nothing
  ok(apply(s, { type: "escape", actor: "cleric" }, DM));
  assert.ok(s.entities.cleric.cond.restrained);
});

test("refused out of turn, with no action left, when not held by such a spell, or when it names the wrong thing; nothing changes", () => {
  const s = entangled();
  no(s, { type: "escape", actor: "cleric" }, /turn/);
  no(s, { type: "escape", actor: "wizard" }, /Grappled/);           // not Restrained by a spell: the grapple path's own refusal, as before
  turnOf(s, "cleric");
  no(s, { type: "escape", actor: "cleric", skill: "acrobatics" }, /Athletics/);
  no(s, { type: "escape", actor: "cleric", effect: "nope" }, /isn't held by that spell/);
  no(s, { type: "escape", actor: "cleric", effect: partOf(s, "cleric").fx.id, from: "wizard" }, /not both/);
  s.encounter.budget.action = 0;
  no(s, { type: "escape", actor: "cleric" }, /action/i);
  // Restrained by the DM's hand, with no spell behind it: nothing to escape.
  const t = field(3);
  ok(apply(t, { type: "condition", actor: "cleric", condition: "restrained", on: true }, DM));
  ok(apply(t, { type: "startEncounter", center: { q: -3, r: 0 }, radius: 14 }, DM));
  turnOf(t, "cleric");
  no(t, { type: "escape", actor: "cleric" }, /Grappled/);
});

test("a creature held by a grapple and a spell must say which; the grapple path is as it was", () => {
  const s = entangled(false);
  s.entities.cleric.cond.grappled = { source: "fighter", holds: [{ by: "fighter", with: "hand", escape: 1, range: 5 }] };
  no(s, { type: "escape", actor: "cleric" }, /which/);
  s.entities.cleric.abil.str = 30;
  const r = ok(apply(s, { type: "escape", actor: "cleric", from: "fighter" }, DM));
  const c = checks(r)[0];
  assert.equal(c.escape, "fighter");
  assert.equal(c.effect, undefined);
  assert.equal(s.entities.cleric.cond.grappled, undefined);
  assert.ok(s.entities.cleric.cond.restrained, "the spell still holds it");
});

test("Web: the zone's Restrained part has the escape, and a success frees the creature", () => {
  let s = null;
  for (let seed = 1; seed < 200 && !s; seed++) {
    const t = field(seed);
    ok(cast(t, "web", { q: -3, r: 0 }, { slot: 2 }));
    for (let i = 0; i < 8 && !t.entities.cleric.cond.restrained; i++) ok(apply(t, { type: "endTurn", actor: current(t) }, DM));       // it starts its turn in the webs
    if (t.entities.cleric.cond.restrained) s = t;
  }
  assert.ok(s, "restrained by the webs");
  const { p, fx } = partOf(s, "cleric");
  assert.deepEqual([p.escape, fx.escapeDc], [{ skill: "athletics", ends: "condition" }, 8 + 10 + s.entities.wizard.prof]);
  s.entities.cleric.abil.str = 30; fx.escapeDc = 1;
  turnOf(s, "cleric");
  ok(apply(s, { type: "escape", actor: "cleric" }, DM));
  assert.equal(s.entities.cleric.cond.restrained, undefined);
});

test("Ensnaring Strike: a success ends the whole spell", () => {
  let s = null;
  for (let seed = 1; seed < 200 && !s; seed++) {
    const t = field(seed, { q: -1, r: 0 });
    Object.assign(t.entities.fighter, { pos: { q: -2, r: 1, z: 0 } });
    t.entities.fighter.spells = ["ensnaring-strike"]; t.entities.fighter.slots = { 1: 4 }; t.entities.fighter.slotsMax = { 1: 4 };
    t.entities.fighter.abil.str = 30; t.entities.wizard.abil.int = 10; t.entities.fighter.abil.wis = 30; t.entities.fighter.abil.cha = 30;
    Object.assign(t.entities[t.gob], { ac: 1, hp: 900, maxHp: 900 });
    ok(apply(t, { type: "startEncounter", center: { q: -2, r: 0 }, radius: 14 }, DM));
    turnOf(t, "fighter");
    const att = t.entities.fighter.attacks.find((a) => a.type === "melee");
    const r = apply(t, { type: "attack", actor: "fighter", target: t.gob, attack: att.id, onHit: [{ spell: "ensnaring-strike" }] }, DM);
    if (r.ok && t.entities[t.gob].cond.restrained) s = t;
  }
  assert.ok(s, "the goblin is Restrained by Ensnaring Strike");
  const { fx, p } = partOf(s, s.gob);
  assert.equal(p.escape.ends, "spell");
  s.entities[s.gob].abil.str = 30; fx.escapeDc = 1;
  turnOf(s, s.gob);
  const r = ok(apply(s, { type: "escape", actor: s.gob }, DM));
  assert.ok(!effectsOf(s).includes(fx), "the spell is over");
  assert.ok(r.events.some((e) => e.type === "effectEnd"));
  assert.equal(s.entities[s.gob].cond.restrained, undefined);
});

test("an AI monster Restrained by Web tries to escape", () => {
  let s = null;
  for (let seed = 1; seed < 300 && !s; seed++) {
    const t = field(seed, { q: 6, r: 0 }, "zombie");
    ok(cast(t, "web", { q: 6, r: 0 }, { slot: 3 }));
    turnOf(t, t.gob);                                               // it starts its turn in the webs
    if (t.entities[t.gob].cond.restrained) s = t;
  }
  assert.ok(s, "the goblin is Restrained by the webs");
  const step = aiStep(s, s.gob);
  assert.deepEqual([step.type, step.actor], ["escape", s.gob]);
  assert.equal(step.effect, partOf(s, s.gob).fx.id);
  ok(apply(s, step, DM));
});

// A goblin (a foe the party has no sight of: it stays out of the view) casts Entangle on the cleric, whose seed is searched.
function castByFoe() {
  for (let seed = 1; seed < 80; seed++) {
    const s = field(seed, { q: 3, r: 0 });
    const g = s.entities[s.gob];
    Object.assign(g, { spells: ["entangle"], slots: { 1: 4 }, slotsMax: { 1: 4 }, prof: 14 });
    ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }, DM));
    turnOf(s, s.gob);
    ok(apply(s, { type: "cast", actor: s.gob, spell: "entangle", hex: { q: -3, r: 0 } }, DM));
    if (s.entities.cleric.cond.restrained) return s;
  }
  assert.fail("no seed restrained the cleric");
}

test("a monster's spell: the player is sent no escapeDc on the effect and no dc on the check, and the check still tells the roll", () => {
  const s = castByFoe(), fx = partOf(s, "cleric").fx;
  assert.ok(fx.escapeDc >= 22, "the DC is kept in the game");
  const viewer = { role: "player", userId: "u1" };
  const v = view(s, viewer, { userId: "u1" });
  const sent = (v.effects ?? []).find((x) => x.parts.some((p) => p.target === "cleric" && p.escape));
  assert.ok(sent, "the party's own Restrained creature has the part");
  assert.equal(sent.escapeDc, undefined);
  assert.ok(!JSON.stringify(v).includes("escapeDc"));
  turnOf(s, "cleric");
  const r = ok(apply(s, { type: "escape", actor: "cleric" }, DM));
  const told = viewEvents(r.events, s, viewer).filter((e) => e.type === "check");
  assert.equal(told.length, 1);
  assert.equal(told[0].dc, undefined, "the DC is not sent");
  assert.equal(typeof told[0].total === "number" || typeof told[0].roll === "number", true, "the roll is");
  assert.equal(r.events.find((e) => e.type === "check").dc, fx.escapeDc, "the DM's event has it");
});

test("the caster's Concentration ending ends the restraint it gave", () => {
  const s = entangled();
  const fx = partOf(s, "cleric").fx;
  breakConcentration(s, [], "wizard", "test");
  assert.ok(!effectsOf(s).includes(fx), "the spell is over");
  assert.equal(s.entities.cleric.cond.restrained, undefined);
});

test("an escape with ends: 'condition' leaves the Restrained that another lasting effect also holds in place", () => {
  const s = entangled();
  const { fx, p } = partOf(s, "cleric");
  s.entities.cleric.abil.str = 30; fx.escapeDc = 1;
  const other = { id: "fx-other", name: "Other", spell: "web", source: "wizard", conc: false, lasts: null, until: null, parts: [{ target: "cleric", cond: "restrained" }] };
  s.effects.push(other);
  turnOf(s, "cleric");
  const r = ok(apply(s, { type: "escape", actor: "cleric" }, DM));
  assert.equal(r.events.find((e) => e.type === "check").success, true);
  assert.ok(p.ended, "Entangle's part is ended");
  assert.ok(s.entities.cleric.cond.restrained, "still Restrained");
  assert.equal(s.entities.cleric.cond.restrained.effect, "fx-other");
  assert.ok(!r.events.some((e) => e.type === "condEnd"), "no end of the condition is told");
  assert.ok(effectsOf(s).includes(fx), "Entangle goes on");
});
