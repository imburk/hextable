// #1187: a drained ability score reaches what was worked out from it. A character's attacks and Armor Class are made again from its sheet with the reduction taken off (derive's `lost`, sheets.js
// `redrain`/`remake`); a monster's save and skill bonuses move by the change of modifier. Docs: docs/specs/rules-expansion.md, "Build notes: a drained score reaches what was worked out from it".
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT } from "../src/content/index.js";
import { derive } from "../src/derive.js";
import { apply, current } from "../src/engine.js";
import { KIT } from "../src/engine/resolve.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const mod = (n) => Math.floor((n - 10) / 2);
const atk = (e, id) => e.attacks.find((a) => a.id === id);

// A real Shadow's Draining Swipe on the Fighter, after `prep(sheet)` has changed its sheet and it was made again from it. Tries seeds until the Swipe lands.
function swipe(prep) {
  for (let seed = 1; seed < 60; seed++) {
    const s = newGame(seed);
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
    ok(apply(s, { type: "place", actor: "fighter", to: { q: 0, r: 0 } }, DM));
    ok(apply(s, { type: "place", actor: "wizard", to: { q: -6, r: 0 } }, DM));
    const sheet = structuredClone(s.entities.fighter.sheet);
    prep?.(sheet);
    ok(apply(s, { type: "setSheet", actor: "fighter", sheet }, DM));
    const id = ok(apply(s, { type: "spawn", monster: "shadow", at: { q: 1, r: 0 } }, DM)).events[0].id;
    s.entities.fighter.ac = -50;      // so the Swipe lands; the drain then makes the creature's numbers again from its sheet
    const before = structuredClone(s.entities.fighter);
    ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
    for (let i = 0; i < 20 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
    const r = ok(apply(s, { type: "act", actor: id, action: "draining-swipe", target: "fighter" }, DM));
    if (r.events.some((e) => e.type === "abilDrop")) return { s, r, f: s.entities.fighter, before };
  }
  assert.fail("no seed landed the Swipe");
}
const sheetOf = (f) => ({ ...structuredClone(f.sheet) });

test("a Strength weapon: the Swipe lowers the attack bonus and the damage with the modifier; Hit Points are not touched", () => {
  const { r, f, before } = swipe();
  const n = r.events.find((e) => e.type === "abilDrop").amount, str = before.abil.str - n;
  assert.equal(f.abil.str, str);
  const d = mod(before.abil.str) - mod(str), a = atk(f, "longsword"), b = atk(before, "longsword");
  assert.equal(a.bonus, b.bonus - d);
  assert.equal(a.damage, mod(str) === 0 ? "1d8" : `1d8${mod(str) > 0 ? "+" : ""}${mod(str)}`);
  assert.equal(f.maxHp, before.maxHp); assert.ok(f.hp <= before.hp && f.hp > 0, "Hit Points: the damage stands, nothing more");
  assert.equal(f.sheet.abilities.str, before.sheet.abilities.str, "the sheet is the sheet");
  assert.deepEqual(f.abilLost, { str: n });
  assert.equal(f.ac, derive(f.sheet).record.ac, "chain mail: no Dexterity in it, Armor Class is the sheet's");
});

test("Greater Restoration puts all back: the score, the attacks, the record of the loss", () => {
  const { s, f, before } = swipe();
  const c = s.entities.cleric;
  Object.assign(c, { slots: { 5: 2 }, slotsMax: { 5: 2 } }); c.spells.push("greater-restoration");
  ok(apply(s, { type: "endEncounter" }, DM));
  ok(apply(s, { type: "place", actor: "cleric", to: { q: -1, r: 0 } }, DM));
  ok(apply(s, { type: "cast", actor: "cleric", spell: "greater-restoration", target: "fighter", slot: 5, choice: "ability-score" }, DM));
  assert.equal(f.abil.str, before.abil.str);
  assert.equal(f.abilLost, undefined);
  assert.deepEqual(f.attacks, before.attacks);
});

test("a rebuild (a level, a gear edit) keeps the lowered numbers, and the reference the caller holds stays the creature", () => {
  const { s, f, before } = swipe();
  const lost = f.abilLost.str, low = atk(f, "longsword").bonus;
  const sheet = sheetOf(f); sheet.level = 2;
  ok(apply(s, { type: "setSheet", actor: "fighter", sheet }, DM));
  const g = s.entities.fighter, want = derive(g.sheet, { lost: g.abilLost }).record;
  assert.deepEqual(g.abilLost, { str: lost });
  assert.equal(g.abil.str, before.abil.str - lost);
  assert.equal(atk(g, "longsword").bonus, want.attacks.find((a) => a.id === "longsword").bonus);
  assert.equal(atk(g, "longsword").bonus, low, "proficiency is the same at level 2: only the drain moves it");
  const e2 = structuredClone(g.sheet); e2.gear = [...(e2.gear ?? []), "Rope"];
  ok(apply(s, { type: "setSheet", actor: "fighter", sheet: e2 }, DM));
  assert.equal(atk(s.entities.fighter, "longsword").bonus, low);
});

test("a Finesse weapon takes Dexterity when it is now the better score", () => {
  const { f } = swipe((sh) => { sh.weapons = ["rapier"]; sh.abilities.str = 14; sh.abilities.dex = 12; });
  const a = atk(f, "rapier"), str = f.abil.str;
  assert.equal(a.abil, str > 12 ? "str" : "dex", "Strength while it is the better score");
  // drain by hand until Dexterity is the better one
  const k = swipe((sh) => { sh.weapons = ["rapier"]; sh.abilities.str = 14; sh.abilities.dex = 14; sh.abilities.con = 14; });
  const t = k.f;
  assert.equal(atk(t, "rapier").abil, "dex", "Dexterity 14 beats a Strength drained below it");
  assert.equal(atk(t, "rapier").bonus, derive(t.sheet, { lost: t.abilLost }).record.attacks.find((x) => x.id === "rapier").bonus);
  assert.equal(atk(t, "rapier").bonus, 2 + mod(14), "Proficiency and the Dexterity modifier");
});

test("a Dexterity drain lowers Armor Class that adds Dexterity, and not armour that does not", () => {
  const s = newGame(3), ev = [];
  const sheet = structuredClone(s.entities.fighter.sheet); sheet.armour = "leather-armor"; sheet.shield = false; sheet.abilities.dex = 16;
  ok(apply(s, { type: "setSheet", actor: "fighter", sheet }, DM));
  const f = s.entities.fighter, ac0 = f.ac;
  assert.equal(ac0, 11 + 3);
  const held = f;
  let tries = 0;
  while (f.abil.dex > 11 && tries++ < 20) KIT.abilityDrop(s, s.entities.fighter, { ability: "dex", dice: "1d4" }, ev);
  assert.equal(s.entities.fighter, held, "changed in place");
  assert.equal(f.ac, 11 + mod(f.abil.dex));
  assert.ok(f.ac < ac0);
  assert.equal(f.acBase, f.ac - 0, "the base follows");
  // a creature in heavy armour (no Dexterity in its Armor Class) keeps its AC
  const h = newGame(3), g = h.entities.fighter, ac1 = g.ac;
  KIT.abilityDrop(h, g, { ability: "dex", dice: "1d4" }, ev);
  assert.equal(g.ac, ac1);
});

test("a Dexterity drain given back by Greater Restoration restores Armor Class", () => {
  const s = newGame(3), ev = [];
  const sheet = structuredClone(s.entities.fighter.sheet); sheet.armour = "leather-armor"; sheet.shield = false; sheet.abilities.dex = 16;
  ok(apply(s, { type: "setSheet", actor: "fighter", sheet }, DM));
  const f = s.entities.fighter, ac0 = f.ac;
  KIT.abilityDrop(s, f, { ability: "dex", dice: "1d4" }, ev);
  assert.ok(f.ac < ac0 || f.abilLost.dex === 1 && f.ac === ac0 - (mod(16) - mod(15)));
  KIT.cure(s, f, ["abilityScore"], ev);
  assert.equal(f.ac, ac0); assert.equal(f.abilLost, undefined);
});

test("a monster: its save bonus and skills for the drained ability move by the change of modifier, and come back", () => {
  const s = newGame(9), ev = [];
  const id = ok(apply(s, { type: "spawn", monster: "shadow", at: { q: 3, r: 3 } }, DM)).events[0].id, m = s.entities[id];
  m.abil.str = 14; m.saveBonus = { str: 4, wis: 1 }; m.skillBonus = { athletics: 4, stealth: 6 };
  const sb = { ...m.saveBonus };
  let n = 0;
  while (m.abil.str > 8 && n++ < 10) KIT.abilityDrop(s, m, { ability: "str", dice: "1d4" }, ev);
  const d = mod(14) - mod(m.abil.str);
  assert.ok(d > 0);
  assert.equal(m.saveBonus.str, sb.str - d); assert.equal(m.saveBonus.wis, sb.wis);
  assert.equal(m.skillBonus.athletics, 4 - d); assert.equal(m.skillBonus.stealth, 6, "another ability's skill");
  KIT.cure(s, m, ["abilityScore"], ev);
  assert.equal(m.saveBonus.str, sb.str); assert.equal(m.skillBonus.athletics, 4);
});

test("a drain changes only what is worked out from scores: size, a hand-set maximum and Aid's added maximum stand", () => {
  const s = newGame(3), ev = [], f = s.entities.fighter, c = s.entities.cleric;
  ok(apply(s, { type: "place", actor: "cleric", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 1, r: 0 } }, DM));
  f.size = "large";                                    // as Enlarge leaves it
  f.maxHp += 7; f.hp += 7;                             // the DM's own number
  const hp = f.hp, max = f.maxHp;
  Object.assign(c, { slots: { 2: 2 }, slotsMax: { 2: 2 } }); c.spells.push("aid");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "aid", target: "fighter", slot: 2 }, DM));
  const aided = { hp: f.hp, max: f.maxHp };
  assert.ok(aided.max > max, "Aid raised the maximum");
  KIT.abilityDrop(s, f, { ability: "str", dice: "1d4" }, ev);
  assert.ok(f.abilLost?.str);
  assert.equal(f.size, "large"); assert.equal(f.maxHp, aided.max); assert.equal(f.hp, aided.hp);
  KIT.abilityDrop(s, f, { ability: "dex", dice: "1d4" }, ev);
  assert.equal(f.maxHp, aided.max);
  assert.ok(hp === f.hp - (aided.hp - hp));
  const fx = (s.effects ?? []).find((x) => x.spell === "aid") ?? Object.values(s.effects ?? {}).find((x) => x.spell === "aid");
  assert.ok(fx, "Aid is up");
  ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
  assert.equal(f.maxHp, max, "Aid's end takes back exactly what Aid added");
});
