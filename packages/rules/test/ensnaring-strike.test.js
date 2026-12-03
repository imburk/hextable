// #1205: Ensnaring Strike is `auto`. A Large or larger target has Advantage on the save (`target.largeOrLarger`), a success on the cast's own save ends the spell (`endSpell` in an
// `onSuccess` of a spell that lasts), and a creature within reach of the Restrained target may take the Escape action naming it (`escape: { helpers: "reach" }`, `of`).
// Docs: docs/specs/on-hit.md (O2 build notes), docs/specs/rules-expansion.md, "Build notes: escape from a spell's hold".
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { judge } from "../src/modifiers.js";
import { effectsOf } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const lint = (d) => lintEntry("spells", d, { strict: false });
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const held = (s, id) => effectsOf(s).flatMap((fx) => fx.parts.map((p) => ({ fx, p }))).find(({ p }) => p.target === id && p.cond === "restrained" && !p.ended);

// The fighter, beside a foe, casts Ensnaring Strike on a weapon hit. `strong`: the foe's Strength is huge and the fighter's casting scores are 1, so its save is sure to succeed; otherwise its Strength is 1 against a DC of 20 or more and it fails.
function strike(monster, strong, { q = -2, cleric = [-2, 1] } = {}) {
  for (let seed = 1; seed < 300; seed++) {
    const s = newGame(seed);
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    s.settings.autoEngage = false;
    for (const [id, [x, y]] of Object.entries({ wizard: [-2, 3], fighter: [-3, 0], rogue: [-6, -3], cleric })) ok(apply(s, { type: "place", actor: id, to: { q: x, r: y } }, DM));
    for (const e of Object.values(s.entities)) e.hp = e.maxHp = 400;
    const f = s.entities.fighter;
    Object.assign(f, { spells: ["ensnaring-strike"], slots: { 1: 4 }, slotsMax: { 1: 4 } }); f.abil.str = 30; f.prof = strong ? 2 : 14;
    s.entities.cleric.abil.str = 30;
    const g = ok(apply(s, { type: "spawn", monster, at: { q, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
    Object.assign(s.entities[g], { ac: 1, hp: 900, maxHp: 900 }); s.entities[g].abil.str = strong ? 30 : 1; s.gob = g;
    ok(apply(s, { type: "startEncounter", center: { q: -2, r: 0 }, radius: 14 }, DM));
    turnOf(s, "fighter");
    const att = f.attacks.find((a) => a.type === "melee");
    const r = apply(s, { type: "attack", actor: "fighter", target: g, attack: att.id, onHit: [{ spell: "ensnaring-strike" }] }, DM);
    if (r.ok && r.events.some((e) => e.type === "save" && e.id === g)) return { s, r, g };
  }
  assert.fail("no seed gave a hit");
}
const saveOf = (r, g) => r.events.find((e) => e.type === "save" && e.id === g);

test("the entry is auto and lints clean; the lint holds endSpell and helpers to what they are", () => {
  const d = SPELLS["ensnaring-strike"].def;
  assert.equal(d.tier, "auto");
  assert.deepEqual(lint(d), []);
  assert.ok(!JSON.stringify(d.effects).includes("manual"), "nothing is left to the DM");
  const mk = (over, e = {}) => ({ ...d, ...e, effects: [{ save: "str", onFail: [{ condition: "restrained", escape: { skill: "athletics", ends: "spell", ...over } }], onSuccess: [{ endSpell: true }] }] });
  assert.deepEqual(lint(mk({})), []);
  assert.deepEqual(lint(mk({ helpers: "reach" })), []);
  assert.ok(lint(mk({ helpers: "sight" })).some((m) => /helpers/.test(m)), "only reach");
  assert.ok(lint(mk({ helpers: true })).some((m) => /helpers/.test(m)));
  // an instant spell has no lasting effect to end: refused; an endSpell outside a save's onSuccess still is
  const inst = { ...SPELLS["thunderwave"].def, effects: [{ save: "con", onFail: [{ damage: "1d6", type: "thunder" }], onSuccess: [{ endSpell: true }] }] };
  assert.ok(lint(inst).some((m) => /endSpell/.test(m)), "an instant spell refuses endSpell");
  const onFail = { ...d, effects: [{ save: "str", onFail: [{ endSpell: true }] }] };
  assert.ok(lint(onFail).some((m) => /endSpell/.test(m)), "a failure does not end it");
  const area = { ...d, hit: undefined, target: { area: { shape: "cube", size: 20 } }, effects: [{ save: "str", onFail: [{ damage: "1d6", type: "fire" }], onSuccess: [{ endSpell: true }] }] };
  delete area.hit;
  assert.ok(lint(area).some((m) => /endSpell/.test(m)), "an area spell refuses endSpell on a success");
  const many = { ...area, target: { creature: { count: 3, within: 30 } } };
  assert.ok(lint(many).some((m) => /endSpell/.test(m)), "a many-target spell too");
  assert.deepEqual(lint({ ...many, target: { creature: { count: 1, within: 30 } } }).filter((m) => /endSpell/.test(m)), [], "one creature is fine");
  const bare = { ...d, effects: [{ endSpell: true }] };
  assert.ok(lint(bare).some((m) => /endSpell/.test(m)), "not at the top");
  assert.ok(lint({ ...mk({ helpers: "reach" }), duration: "instant", concentration: false }).some((m) => /escape|endSpell/.test(m)));
});

test("target.largeOrLarger: Large, Huge and Gargantuan, by the creature's size or its stat block's", () => {
  const s = newGame(3);
  const t = { size: "medium" };
  assert.equal(judge("target.largeOrLarger", { target: t }, s), false);
  for (const z of ["large", "huge", "gargantuan"]) assert.equal(judge("target.largeOrLarger", { target: { size: z } }, s), true, z);
  for (const z of ["tiny", "small", "medium"]) assert.equal(judge("target.largeOrLarger", { target: { size: z } }, s), false, z);
  assert.equal(judge("target.largeOrLarger", { target: { tpl: "ogre" } }, s), true, "from the stat block");
  assert.equal(judge("target.largeOrLarger", {}, s), null, "no target: cannot tell");
});

test("a Large target saves with Advantage; a Medium one does not", () => {
  const big = strike("ogre", false, { cleric: [-5, 1] }), small = strike("goblin-warrior", false);
  const a = saveOf(big.r, big.g), b = saveOf(small.r, small.g);
  assert.ok(a.rolls?.length === 2 || a.mode === "adv" || a.adv, `the ogre rolled twice: ${JSON.stringify(a)}`);
  assert.ok(!(b.rolls?.length === 2 || b.mode === "adv" || b.adv), `the goblin rolled once: ${JSON.stringify(b)}`);
  assert.ok(!big.r.events.some((e) => e.type === "manual" && /Advantage/.test(e.text)), "the engine judged it; the DM is not told");
});

test("a success on the save ends the spell and everything it put on anyone", () => {
  const { s, r, g } = strike("goblin-warrior", true);
  assert.equal(saveOf(r, g).success, true);
  assert.equal(s.entities[g].cond.restrained, undefined);
  assert.ok(r.events.some((e) => e.type === "effectEnd"), "the spell is over");
  assert.equal(effectsOf(s).filter((fx) => fx.spell === "ensnaring-strike").length, 0);
  assert.equal(s.entities.fighter.concentration ?? null, null, "its Concentration is released");
});

test("a failure Restrains it with the escape marked for helpers", () => {
  const { s, g } = strike("goblin-warrior", false);
  const { fx, p } = held(s, g);
  assert.deepEqual(p.escape, { skill: "athletics", ends: "spell", helpers: "reach" });
  assert.ok(Number.isFinite(fx.escapeDc));
});

test("a creature within reach frees it: its own Athletics, its own action, the spell ends", () => {
  const { s, g } = strike("goblin-warrior", false);
  const { fx } = held(s, g);
  fx.escapeDc = 1;
  s.entities.cleric.abil.str = 30;
  turnOf(s, "cleric");
  const used = s.encounter.budget.action;
  const r = ok(apply(s, { type: "escape", actor: "cleric", of: g }, DM));
  const c = r.events.find((e) => e.type === "check");
  assert.equal(c.id, "cleric");
  assert.equal(c.success, true);
  assert.equal(s.encounter.budget.action, used - 1, "it took the helper's action");
  assert.ok(!effectsOf(s).includes(fx), "the spell is over");
  assert.equal(s.entities[g].cond.restrained, undefined);
});

test("a helper that fails changes only its action; one out of reach, down, out of turn or with no action is refused and nothing changes", () => {
  const { s, g } = strike("goblin-warrior", false);
  const { fx } = held(s, g);
  const before = () => JSON.stringify(s);
  const no = (a, re) => { const b = before(), r = apply(s, a, DM); assert.equal(r.ok, false); if (re) assert.match(r.error, re); assert.equal(before(), b, "a refusal changes nothing"); return r.error; };
  fx.escapeDc = 99;
  turnOf(s, "rogue");
  no({ type: "escape", actor: "rogue", of: g }, /can't free/);                                   // out of reach (far away)
  no({ type: "escape", actor: "wizard", of: g }, /can't free/);                                   // two hexes off
  no({ type: "escape", actor: "cleric", of: g }, /turn/);                                         // in reach, but it is the rogue's turn
  turnOf(s, "cleric");
  no({ type: "escape", actor: "cleric", of: g, from: "x" });
  no({ type: "escape", actor: "cleric", of: g, skill: "acrobatics" }, /Athletics/);
  const used = s.encounter.budget.action;
  const r = ok(apply(s, { type: "escape", actor: "cleric", of: g }, DM));
  assert.equal(r.events.find((e) => e.type === "check").success, false);
  assert.equal(s.encounter.budget.action, used - 1);
  assert.ok(effectsOf(s).includes(fx), "a failed check ends nothing");
  assert.ok(s.entities[g].cond.restrained);
  no({ type: "escape", actor: "cleric", of: g }, /action/);                                     // no action left
});

test("the refusal for a creature that is missing, dead, itself, not held or held with no helpers is one sentence", () => {
  const { s, g } = strike("goblin-warrior", false);
  turnOf(s, "cleric");
  const say = (a) => { const r = apply(s, a, DM); assert.equal(r.ok, false); return r.error; };
  const missing = say({ type: "escape", actor: "cleric", of: "nobody" });
  assert.equal(say({ type: "escape", actor: "cleric", of: "wizard" }), missing, "not held");
  assert.equal(say({ type: "escape", actor: "cleric", of: "cleric" }), missing, "itself");
  assert.equal(say({ type: "escape", actor: "cleric", of: 7 }), missing, "not an id");
  assert.equal(say({ type: "escape", actor: "cleric", of: "__proto__" }), missing, "not an own id");
  held(s, g).p.escape = { skill: "athletics", ends: "spell" };                                    // a hold that welcomes no helper (Entangle's)
  assert.equal(say({ type: "escape", actor: "cleric", of: g }), missing);
  held(s, g).p.escape.helpers = "reach";
  s.entities[g].hidden = true;                                                                     // the party does not know of it
  assert.equal(say({ type: "escape", actor: "cleric", of: g }), missing, "a hidden creature");
});

test("the Restrained creature's own Escape is unchanged", () => {
  const { s, g } = strike("goblin-warrior", false);
  const { fx } = held(s, g);
  fx.escapeDc = 1; s.entities[g].abil.str = 30;
  turnOf(s, g);
  ok(apply(s, { type: "escape", actor: g }, DM));
  assert.ok(!effectsOf(s).includes(fx));
});

test("reach is measured to the nearest part of a Large held creature", () => {
  const { s, g } = strike("ogre", false, { cleric: [-6, 1] });
  const { fx } = held(s, g);
  fx.escapeDc = 1;
  const c = s.entities.cleric, o = s.entities[g];
  const far = { q: o.pos.q + 3, r: o.pos.r };
  c.pos = { ...far, z: 0 };
  turnOf(s, "cleric");
  const bad = apply(s, { type: "escape", actor: "cleric", of: g }, DM);
  assert.equal(bad.ok, false, "three hexes off is out of reach");
  // a hex touching the far side of its footprint, found by trying hexes until the engine's own reach accepts one
  let freed = false;
  for (let dq = -3; dq <= 3 && !freed; dq++) for (let dr = -3; dr <= 3 && !freed; dr++) {
    if (!dq && !dr) continue;
    c.pos = { q: o.pos.q + dq, r: o.pos.r + dr, z: 0 };
    if (Math.max(Math.abs(dq), Math.abs(dr)) < 2) continue;                    // beyond the anchor's own neighbours: only the big body's other hexes can reach it
    const r = apply(s, { type: "escape", actor: "cleric", of: g }, DM);
    if (r.ok) freed = true;
  }
  assert.ok(freed, "a helper two hexes from the anchor but beside another part of the body frees it");
});
