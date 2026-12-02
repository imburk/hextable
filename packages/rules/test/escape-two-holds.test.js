// Escaping one of two holds (DEBT T161, #1185). A creature Restrained by two lasting effects may escape either by `effect` (the part, not `cond.effect`, decides), must say which when two hold,
// and the monster brain takes the lower DC. A success ends that spell's part only. A grapple's `whileHeld` Restrained, when its last grapple ends under a live Web, is pointed at Web instead of ending.
// Every cast goes through apply(). docs/specs/rules-expansion.md, "Build notes: escaping one of two holds (#1185)".
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../src/ai.js";
import { breakConcentration, effectsOf } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const at = { q: 2, r: 0 };

function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, [q, r]] of Object.entries({ wizard: [-2, 0], fighter: [-4, 0], rogue: [-6, -3], cleric: [-3, 1] })) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 400;
  const w = s.entities.wizard, c = s.entities.cleric;
  Object.assign(w, { slots: { 1: 4, 2: 3, 3: 3 }, slotsMax: { 1: 4, 2: 3, 3: 3 } }); w.abil.int = 30; w.spells.push("web");
  Object.assign(c, { slots: { 1: 4, 2: 3, 3: 3 }, slotsMax: { 1: 4, 2: 3, 3: 3 } }); c.abil.wis = 30; c.spells.push("entangle");
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[g], { hp: 900, maxHp: 900 }); Object.assign(s.entities[g].abil, { str: 1, con: 1, dex: 1 });
  s.gob = g;
  ok(apply(s, { type: "startEncounter", center: { q: -3, r: 0 }, radius: 14 }, DM));
  return s;
}
const cast = (s, who, spell, extra = {}) => { turnOf(s, who); return ok(apply(s, { type: "cast", actor: who, spell, hex: at, ...extra }, DM)); };
const fxOf = (s, spell) => effectsOf(s).find((x) => x.spell === spell);
const live = (s) => effectsOf(s).filter((fx) => fx.parts.some((p) => p.target === s.gob && p.cond === "restrained" && !p.ended)).map((x) => x.spell).sort();
const webbed = (s) => { cast(s, "wizard", "web", { slot: 2 }); turnOf(s, s.gob); assert.ok(s.entities[s.gob].cond.restrained, "Web holds it"); };
function both(order = ["entangle", "web"]) {
  const s = field();
  for (const sp of order) { if (sp === "entangle") cast(s, "cleric", "entangle"); else webbed(s); }
  assert.deepEqual(live(s), ["entangle", "web"]);
  return s;
}
// Out of a fight an attempt costs no action; the DC is the test's, and the goblin's Strength makes it certain (30) or hopeless (1 against 99).
const easy = (s) => { fxOf(s, "entangle").escapeDc = 1; fxOf(s, "web").escapeDc = 1; s.entities[s.gob].abil.str = 30; ok(apply(s, { type: "endEncounter" }, DM)); };

for (const [name, other] of [["entangle", "web"], ["web", "entangle"]]) {
  test(`held by Entangle and Web: escape ${name} by effect, whichever cond.effect names; the other still holds`, () => {
    const s = both(); easy(s);
    const g = s.entities[s.gob];
    assert.equal(g.cond.restrained.effect, fxOf(s, "entangle").id, "cond.effect names Entangle, the first");
    ok(apply(s, { type: "escape", actor: s.gob, effect: fxOf(s, name).id }, DM));
    assert.deepEqual(live(s), [other]);
    assert.ok(g.cond.restrained, "still Restrained");
    assert.equal(g.cond.restrained.effect, fxOf(s, other).id, "pointed at the one left");
    assert.ok(fxOf(s, name), "the spell goes on for others");
  });
}

test("with two holds, escape without effect is refused and changes nothing", () => {
  const s = both(); easy(s);
  const before = JSON.stringify(s);
  const r = apply(s, { type: "escape", actor: s.gob }, DM);
  assert.ok(!r.ok); assert.match(r.error, /more than one thing/);
  assert.equal(JSON.stringify(s), before);
  const bad = apply(s, { type: "escape", actor: s.gob, effect: "nope" }, DM);
  assert.ok(!bad.ok);
});

test("the brain escapes the lower DC, even when cond.effect names the other", () => {
  for (const [dcE, dcW, want] of [[15, 10, "web"], [10, 15, "entangle"]]) {
    const s = both();
    fxOf(s, "entangle").escapeDc = dcE; fxOf(s, "web").escapeDc = dcW;
    Object.assign(s.entities[s.gob], { attacks: [], actions: [] });
    turnOf(s, s.gob);
    const step = aiStep(s, s.gob);
    assert.deepEqual([step.type, step.actor], ["escape", s.gob]);
    assert.equal(step.effect, fxOf(s, want).id);
    ok(apply(s, step, DM));
  }
});

test("a success ends only that part; the other's end then frees it", () => {
  const s = both(); easy(s);
  ok(apply(s, { type: "escape", actor: s.gob, effect: fxOf(s, "web").id }, DM));
  assert.ok(s.entities[s.gob].cond.restrained);
  const ev = [];
  breakConcentration(s, ev, "cleric", "test");
  assert.equal(s.entities[s.gob].cond.restrained, undefined);
  assert.ok(ev.some((e) => e.type === "condEnd" && e.id === s.gob && e.cond === "restrained"));
});

// A grapple's `whileHeld` Restrained (a marilith's Constrict) under Web as well: the grapple's end points the condition at Web.
function grapplerThenWeb() {
  const s = field();
  const m = ok(apply(s, { type: "spawn", monster: "marilith", at: { q: 3, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  s.entities[s.gob].ac = 1; s.mar = m;
  for (let i = 0; i < 60 && !s.entities[s.gob].cond.restrained; i++) { turnOf(s, m); s.encounter.budget.action = 1; ok(apply(s, { type: "act", actor: m, action: "constrict", target: s.gob }, DM)); }
  const c = s.entities[s.gob].cond;
  assert.ok(c.grappled && c.restrained?.grapples, "the marilith holds it, and the Restrained is tied to the grapple");
  cast(s, "wizard", "web", { slot: 2 }); turnOf(s, s.gob);
  assert.deepEqual(live(s), ["web"], "Web has its part");
  assert.deepEqual(c.restrained.grapples, [m], "still tied to the grapple, which it names first");
  return s;
}

test("a grapple's tied Restrained under Web: the grapple ends, Restrained stays, pointed at Web; Web's end frees it", () => {
  const s = grapplerThenWeb();
  const g = s.entities[s.gob], web = fxOf(s, "web");
  const r = ok(apply(s, { type: "letGo", actor: s.mar, target: s.gob }, DM));
  assert.equal(g.cond.grappled, undefined);
  assert.ok(g.cond.restrained, "Web holds it");
  assert.equal(g.cond.restrained.effect, web.id);
  assert.equal(g.cond.restrained.grapples, undefined, "no longer tied to a grapple");
  assert.ok(!r.events.some((e) => e.type === "condEnd" && e.id === s.gob && e.cond === "restrained"), "no condEnd for Restrained");
  assert.ok(r.events.some((e) => e.type === "condEnd" && e.id === s.gob && e.cond === "grappled"));
  const ev = [];
  breakConcentration(s, ev, "wizard", "test");
  assert.equal(g.cond.restrained, undefined);
  assert.ok(ev.some((e) => e.type === "condEnd" && e.id === s.gob && e.cond === "restrained"));
});

test("the grappler dying (settleHolds) leaves the Restrained under Web, and the goblin escapes Web by effect", () => {
  const s = grapplerThenWeb();
  const g = s.entities[s.gob];
  s.entities[s.mar].hp = 0;
  ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(g.cond.grappled, undefined);
  assert.equal(g.cond.restrained?.effect, fxOf(s, "web").id);
  fxOf(s, "web").escapeDc = 1; g.abil.str = 30; ok(apply(s, { type: "endEncounter" }, DM));
  ok(apply(s, { type: "escape", actor: s.gob, effect: fxOf(s, "web").id }, DM));
  assert.equal(g.cond.restrained, undefined);
});

test("a grapple's tied Restrained with no other holder still ends with the grapple", () => {
  const s = field();
  const m = ok(apply(s, { type: "spawn", monster: "marilith", at: { q: 3, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  s.entities[s.gob].ac = 1;
  for (let i = 0; i < 60 && !s.entities[s.gob].cond.restrained; i++) { turnOf(s, m); s.encounter.budget.action = 1; ok(apply(s, { type: "act", actor: m, action: "constrict", target: s.gob }, DM)); }
  const r = ok(apply(s, { type: "letGo", actor: m, target: s.gob }, DM));
  assert.equal(s.entities[s.gob].cond.restrained, undefined);
  assert.ok(r.events.some((e) => e.type === "condEnd" && e.cond === "restrained"));
});

// ---- the reverse: a spell first, then a grapple's `whileHeld` Restrained on a creature Web already holds (#1192, T161) ----
// The record is { source: caster, effect, grapples: [grappler] }; Web's end leaves { source: grappler, grapples }, the grapple's end then frees it.
function webThenGrab() {
  const s = field();
  cast(s, "wizard", "web", { slot: 2 }); turnOf(s, s.gob);
  const g = s.entities[s.gob];
  assert.ok(g.cond.restrained?.effect, "Web holds it");
  const m = ok(apply(s, { type: "spawn", monster: "marilith", at: { q: 3, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  s.entities[s.gob].ac = 1; s.mar = m;
  for (let i = 0; i < 60 && !g.cond.grappled; i++) { turnOf(s, m); s.encounter.budget.action = 1; ok(apply(s, { type: "act", actor: m, action: "constrict", target: s.gob }, DM)); }
  assert.ok(g.cond.grappled, "the marilith holds it");
  return s;
}

test("Web first, then a Constrict grab: the grapple is a second holder, cond keeps naming Web", () => {
  const s = webThenGrab(), r = s.entities[s.gob].cond.restrained;
  assert.equal(r.effect, fxOf(s, "web").id);
  assert.equal(r.source, "wizard");
  assert.deepEqual(r.grapples, [s.mar]);
});

test("Web ends first: still Restrained, held by the grapple alone, no condEnd; the grapple's end then frees it", () => {
  const s = webThenGrab(), g = s.entities[s.gob], ev = [];
  breakConcentration(s, ev, "wizard", "test");
  assert.ok(!ev.some((e) => e.type === "condEnd" && e.cond === "restrained"));
  assert.deepEqual(g.cond.restrained, { source: s.mar, grapples: [s.mar] });
  const r = ok(apply(s, { type: "letGo", actor: s.mar, target: s.gob }, DM));
  assert.equal(g.cond.restrained, undefined);
  assert.ok(r.events.some((e) => e.type === "condEnd" && e.id === s.gob && e.cond === "restrained"));
});

test("the grapple ends first: Restrained stays with Web, the grapple dropped from the record", () => {
  const s = webThenGrab(), g = s.entities[s.gob];
  const r = ok(apply(s, { type: "letGo", actor: s.mar, target: s.gob }, DM));
  assert.equal(g.cond.restrained.effect, fxOf(s, "web").id);
  assert.equal(g.cond.restrained.source, "wizard");
  assert.equal(g.cond.restrained.grapples, undefined);
  assert.ok(!r.events.some((e) => e.type === "condEnd" && e.cond === "restrained"));
});

test("escape Web while grabbed: still Restrained by the grab; escape the grab while webbed: Web holds", () => {
  let s = webThenGrab(); easyGrab(s);
  ok(apply(s, { type: "escape", actor: s.gob, effect: fxOf(s, "web").id }, DM));
  assert.deepEqual(s.entities[s.gob].cond.restrained, { source: s.mar, grapples: [s.mar] });
  s = webThenGrab(); easyGrab(s);
  ok(apply(s, { type: "escape", actor: s.gob, from: s.mar }, DM));
  assert.ok(s.entities[s.gob].cond.restrained?.effect);
  assert.equal(s.entities[s.gob].cond.restrained.grapples, undefined);
  assert.equal(s.entities[s.gob].cond.grappled, undefined);
});
function easyGrab(s) { fxOf(s, "web").escapeDc = 1; for (const h of s.entities[s.gob].cond.grappled.holds) h.escape = 1; s.entities[s.gob].abil.str = 30; ok(apply(s, { type: "endEncounter" }, DM)); }

test("the DM's removal ends Restrained for both holders (a cure takes the same end, letGo); Web's later end changes nothing", () => {
  const s = webThenGrab(), g = s.entities[s.gob];
  ok(apply(s, { type: "condition", actor: s.gob, condition: "restrained", on: false }, DM));
  assert.equal(g.cond.restrained, undefined);
  assert.deepEqual(live(s), [], "Web's part let go");
  assert.ok(g.cond.grappled, "the grapple itself is not the Restrained's to end");
  const ev = [];
  breakConcentration(s, ev, "wizard", "test");
  assert.equal(g.cond.restrained, undefined);
  assert.ok(!ev.some((e) => e.type === "condEnd" && e.cond === "restrained"));
});

test("a second grapple joins the list and the first one's end keeps source on Web", () => {
  const s = webThenGrab(), g = s.entities[s.gob];
  const m2 = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 1 } }, DM)).events.find((e) => e.type === "spawned").id;
  g.cond.grappled.holds.push({ by: m2, with: "grab", escape: 15, range: 10 });
  g.cond.restrained.grapples.push(m2);
  ok(apply(s, { type: "letGo", actor: s.mar, target: s.gob }, DM));
  assert.deepEqual(g.cond.restrained.grapples, [m2]);
  assert.equal(g.cond.restrained.source, "wizard", "still Web's caster");
  assert.equal(g.cond.restrained.effect, fxOf(s, "web").id);
});
