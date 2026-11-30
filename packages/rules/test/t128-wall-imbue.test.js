// #1054, DEBT T128 (2): an attack at a wall (`hitWall`) with an imbued weapon (Elemental Weapon, Flame Arrows) adds the imbue's extra dice to the wall's damage and spends a use,
// as a hit on a creature does (resolve.js `spendExtras`). The spells are invented for the test, as in imbue-extra.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { spellProfile } from "../src/effects.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const paladin = { name: "Ka", class: "paladin", level: 9, subclass: "devotion", abilities: { str: 16, dex: 14, con: 14, int: 8, wis: 12, cha: 16 },
  skills: ["athletics", "religion"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword", "longbow"] };
const spellDef = (id, over) => { const d = { ...structuredClone(CONTENT.spells["magic-weapon"]), id, name: id, source: "homebrew:test", level: 3, classes: ["paladin"], range: "touch", duration: "1 hour", concentration: false, tier: "auto", checked: false, ...over }; delete d.higher; return d; };
const FLAME = spellDef("hb-flame-arrows", { effects: [{ imbue: { weapons: ["longbow", "shortbow"], extra: "1d6", extraType: "fire", uses: 3, per: "attack" } }] });
const ELEMENTAL = spellDef("hb-elemental-weapon", { choice: { of: "damageType", from: ["acid", "cold", "fire", "lightning", "thunder"] }, effects: [{ imbue: { melee: true, extra: "1d4", extraType: "chosen" } }] });

// The hero at (3,0), 5 feet from a wall down x = 20 feet. `panel`: the wall has Hit Points and an Armor Class; otherwise it is a plain wall.
function field(panel = true, seed = 3) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (id !== "m1") delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  const hero = s.entities.hero = makeEntity(derive(paladin).record, { id: "hero", kind: "pc", side: "party", pos: { q: 3, r: 0, z: 0 } });
  ok(apply(s, { type: "place", actor: "m1", to: { q: -4, r: 4 } }, DM));
  ok(apply(s, { type: "place", actor: "hero", to: { q: 3, r: 0 } }, DM));
  for (const d of [FLAME, ELEMENTAL]) { SPELLS[d.id] = spellProfile(d); hero.spells.push(d.id); }
  hero.slots = { 3: 3, 5: 1 }; hero.slotsMax = { 3: 3, 5: 1 };
  s.map = { ...s.map, walls: [{ id: "w1", level: "ground", kind: "wall", a: [20, -20], b: [20, 20], ...(panel ? { hp: 500, maxHp: 500, ac: 1 } : {}) }] };
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 8 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  return s;
}
const imbue = (s) => (s.effects ?? []).flatMap((fx) => fx.parts.filter((p) => p.imbue && !p.ended)).map((p) => p.imbue)[0];
const freshTurn = (s) => { for (let i = 0; i < 20; i++) { ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); if (current(s) === "hero") return; } assert.fail("no turn"); };
const strike = (s, attack) => ok(apply(s, { type: "hitWall", actor: "hero", at: { x: 20, y: 1 }, attack }, DM)).events;
const sure = (s, id) => Object.assign(s.entities.hero.attacks.find((a) => a.id === id), { bonus: 100, damage: "+7" });
const wallHp = (s) => s.map.walls[0]?.hp;

test("Elemental Weapon: an attack at a panel adds the extra die (of the chosen type) to the wall's damage", () => {
  const s = field(); sure(s, "longsword");
  ok(apply(s, { type: "cast", actor: "hero", spell: "hb-elemental-weapon", target: "hero", slot: 3, weapon: "longsword", choice: "cold" }, DM));
  freshTurn(s);
  const taken = [];
  for (let i = 0; i < 4; i++) {
    const before = wallHp(s), ev = strike(s, "longsword");
    const a = ev.find((e) => e.type === "attack");
    if (!a.hit) { freshTurn(s); continue; }
    assert.match(ev.find((e) => e.type === "note" && /hb-elemental-weapon/.test(e.text))?.text ?? "", /\+1d4 cold/);
    taken.push(before - wallHp(s));
    freshTurn(s);
  }
  assert.ok(taken.length >= 2);
  for (const n of taken) assert.ok(n >= 8, `7 plus at least 1d4: ${n}`);
  assert.ok(taken.some((n) => n > 7), "more than the weapon alone");
});

test("Flame Arrows: a shot at a panel spends a use, hit or miss, adds 1d6 on a hit, and the imbue ends at 0", () => {
  const s = field(); sure(s, "longbow");
  ok(apply(s, { type: "cast", actor: "hero", spell: "hb-flame-arrows", target: "hero", slot: 3, weapon: "longbow" }, DM));
  assert.equal(imbue(s).uses, 3);
  const left = [];
  for (let i = 0; i < 3; i++) {
    freshTurn(s);
    const before = wallHp(s), ev = strike(s, "longbow"), a = ev.find((e) => e.type === "attack");
    if (a.hit) assert.ok(before - wallHp(s) >= 8, "the extra die is in the damage");
    left.push(imbue(s)?.uses ?? 0);
  }
  assert.deepEqual(left, [2, 1, 0]);
  assert.equal(imbue(s), undefined, "ended with the last use");
});

test("a miss at a panel spends a Flame Arrows use but adds no damage; a per-hit use is not spent", () => {
  const s = field(); sure(s, "longbow"); s.entities.hero.attacks.find((a) => a.id === "longbow").bonus = -100;
  ok(apply(s, { type: "cast", actor: "hero", spell: "hb-flame-arrows", target: "hero", slot: 3, weapon: "longbow" }, DM));
  freshTurn(s);
  const before = wallHp(s), ev = strike(s, "longbow");
  assert.equal(ev.find((e) => e.type === "attack").hit, false);
  assert.equal(wallHp(s), before);
  assert.equal(imbue(s).uses, 2, "per attack: spent by the miss");
});

test("a wall with no Armor Class: the extra dice are in the damage the DM is told and the use is spent", () => {
  const s = field(false); sure(s, "longbow");
  ok(apply(s, { type: "cast", actor: "hero", spell: "hb-flame-arrows", target: "hero", slot: 3, weapon: "longbow" }, DM));
  freshTurn(s);
  const ev = strike(s, "longbow");
  const m = ev.find((e) => e.type === "manual" && /attacked a wall/.test(e.text));
  assert.ok(m, "the DM is told");
  assert.match(m.text, /fire/);
  assert.equal(imbue(s).uses, 2);
});

test("a weapon with no imbue is as it was: no note, no use", () => {
  const s = field(); sure(s, "longsword");
  ok(apply(s, { type: "cast", actor: "hero", spell: "hb-flame-arrows", target: "hero", slot: 3, weapon: "longbow" }, DM));
  freshTurn(s);
  const before = wallHp(s), ev = strike(s, "longsword");
  if (ev.find((e) => e.type === "attack").hit) assert.equal(before - wallHp(s), 7);
  assert.equal(imbue(s).uses, 3);
  assert.ok(!ev.some((e) => e.type === "note" && /hb-flame-arrows/.test(e.text)));
});
