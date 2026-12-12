// DEBT T396: "a creature you can see". `target.creature.see` (Compulsion, Mass Suggestion): every creature a cast names must be one the caster can see when it is cast
// (sight.js `canSee`), checked in engine/world.js `creatures` before anything is spent. Built to docs/specs/rules-expansion.md, "Build notes: a creature you can see".
// Every test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { targetsFor } from "../src/engine/world.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const lint = (d) => lintEntry("spells", d, { strict: false });
const slots = { 1: 9, 2: 9, 3: 9, 4: 9, 5: 9, 6: 9 };
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (!["wizard", "cleric"].includes(id)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  ok(apply(s, { type: "place", actor: "cleric", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -3, r: 0 } }, DM));
  for (const id of ["cleric", "wizard"]) Object.assign(s.entities[id], { slots: { ...slots }, slotsMax: { ...slots }, hp: 300, maxHp: 300, senses: {} });
  s.entities.cleric.spells.push("compulsion", "mass-suggestion", "hold-person", "darkness");
  s.entities.wizard.spells.push("compulsion", "mass-suggestion", "darkness");
  return s;
}
const spawn = (s, q, r, name) => { const e = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r }, name }, DM)).events[0].id]; e.hp = e.maxHp = 300; e.abil.wis = -20; return e; };
const cast = (s, spell, ids, actor = "cleric", slot = 6, ctx = DM) => apply(s, { type: "cast", actor, spell, targets: ids, slot }, ctx);
const SPELL_IDS = ["compulsion", "mass-suggestion"];
const snap = (s) => JSON.stringify(s);

test("the entry: Compulsion and Mass Suggestion carry `see`, and the linter and reader agree", () => {
  for (const id of SPELL_IDS) {
    const d = SPELLS[id].def;
    assert.equal(d.target.creature.see, true, id);
    assert.deepEqual(lint(d), [], id);
    assert.match(JSON.stringify(readEntry("spell", d, {})), /must be one the caster can see/, id);
  }
  assert.ok(SPELL_IDS.every((id) => Object.keys(SPELLS).filter((k) => SPELLS[k].def.target?.creature?.see !== undefined).includes(id)));      // the rest of the sweep (T400) is pinned by seen-targets-sweep.test.js
  assert.match(lint({ ...SPELLS.compulsion.def, target: { creature: { count: 20, see: false } } }).join(), /`see` on a creature target is `true`/);
  assert.match(lint({ ...SPELLS.compulsion.def, target: { creature: { count: 20, see: "yes" } } }).join(), /`see` on a creature target is `true`/);
});

for (const id of SPELL_IDS) {
  test(`${id}: refuses an Invisible creature the caster cannot see, and changes nothing`, () => {
    const s = field(), a = spawn(s, 2, 0, "Seen"), b = spawn(s, 3, 1, "Ghost");
    b.cond.invisible = true;
    const before = snap(s), r = cast(s, id, [a.id, b.id]);
    assert.equal(r.ok, false);
    assert.match(r.error, /Cleric can't see Ghost|can't see Ghost/);
    assert.equal(snap(s), before, "state is byte-identical after a refusal");
    assert.ok(ok(cast(s, id, [a.id])).events.length, "the visible one alone is taken");
  });

  test(`${id}: takes the Invisible creature when the caster has See Invisibility or Truesight`, () => {
    const s = field(), b = spawn(s, 3, 1, "Ghost");
    b.cond.invisible = true;
    assert.equal(cast(s, id, [b.id]).ok, false);
    s.entities.cleric.senses = { truesight: 60 };
    ok(cast(s, id, [b.id]));
    const t = field(), c = spawn(t, 3, 1, "Ghost");
    c.cond.invisible = true;
    t.entities.cleric.spells.push("see-invisibility");
    ok(apply(t, { type: "cast", actor: "cleric", spell: "see-invisibility", slot: 2 }, DM));
    ok(cast(t, id, [c.id]));
  });

  test(`${id}: takes a visible creature, and a creature of the party's own`, () => {
    const s = field(), a = spawn(s, 2, 0, "Seen");
    ok(cast(s, id, [a.id, "wizard"]));
  });

  test(`${id}: refuses a creature in magical Darkness the caster cannot see into; Blindsight and Truesight see into it`, () => {
    const mk = () => {
      const s = field(), a = spawn(s, 3, 0, "Dark");
      ok(apply(s, { type: "cast", actor: "wizard", spell: "darkness", hex: { q: 3, r: 0 }, slot: 2 }, DM));
      return { s, a };
    };
    const { s, a } = mk();
    const before = snap(s), r = cast(s, id, [a.id]);
    assert.equal(r.ok, false, "magical Darkness hides it");
    assert.match(r.error, /can't see Dark/);
    assert.equal(snap(s), before);
    s.entities.cleric.senses = { darkvision: 120 };
    assert.equal(cast(s, id, [a.id]).ok, false, "Darkvision does not see through magical Darkness");
    s.entities.cleric.senses = { blindsight: 30 };
    ok(cast(s, id, [a.id]));
    const m = mk();
    m.s.entities.cleric.senses = { truesight: 60 };
    ok(cast(m.s, id, [m.a.id]));
  });

  test(`${id}: a blinded caster sees nobody, so any target is refused`, () => {
    const s = field(), a = spawn(s, 2, 0, "Seen");
    s.entities.cleric.cond.blinded = true;
    const r = cast(s, id, [a.id]);
    assert.equal(r.ok, false);
    assert.match(r.error, /can't see Seen/);
  });

  test(`${id}: targetsFor leaves out a creature the caster cannot see`, () => {
    const s = field(), a = spawn(s, 2, 0, "Seen"), b = spawn(s, 3, 1, "Ghost");
    b.cond.invisible = true;
    assert.deepEqual(targetsFor(s, s.entities.cleric, { spell: id }).filter((x) => [a.id, b.id].includes(x)), [a.id]);
  });
}

test("a spell without `see` is unchanged: Vicious Mockery (sight or hearing) takes an Invisible creature", () => {
  assert.equal(SPELLS["vicious-mockery"].def.target.creature.see, undefined);
  const s = field(), b = spawn(s, 3, 1, "Ghost");
  s.entities.cleric.spells.push("vicious-mockery");
  b.cond.invisible = true;
  const r = apply(s, { type: "cast", actor: "cleric", spell: "vicious-mockery", targets: [b.id] }, DM);
  assert.ok(r.ok, r.error);
});
