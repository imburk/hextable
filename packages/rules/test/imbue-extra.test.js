// #1048, part 2: an imbue that adds a die of a damage type to each hit (`extra`, `extraType`: Elemental Weapon) and may carry a count of uses (`uses`, `per`: Flame Arrows),
// spent one per hit or one per attack, the imbue ending at 0. The spells here are invented for the test; neither is in the SRD.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { armed, extrasOf } from "../src/imbue.js";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { lintPack } from "../src/content/schema.js";
import { spellProfile } from "../src/effects.js";
import { readEntry } from "../src/content/reader.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const paladin = { name: "Ka", class: "paladin", level: 9, subclass: "devotion", abilities: { str: 16, dex: 14, con: 14, int: 8, wis: 12, cha: 16 },
  skills: ["athletics", "religion"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword", "longbow"] };
const spellDef = (id, over) => { const d = { ...structuredClone(CONTENT.spells["magic-weapon"]), id, name: id, source: "homebrew:test", level: 3, classes: ["paladin"], range: "touch", duration: "1 hour", concentration: false, tier: "auto", checked: false, ...over }; delete d.higher; return d; };
const FLAME = spellDef("hb-flame-arrows", { effects: [{ imbue: { weapons: ["longbow", "shortbow"], extra: "1d6", extraType: "fire", uses: 3, per: "attack" } }] });
const ELEMENTAL = spellDef("hb-elemental-weapon", { choice: { of: "damageType", from: ["acid", "cold", "fire", "lightning", "thunder"] }, effects: [{ imbue: { melee: true, plus: { bySlot: { 3: 1, 5: 2 } }, extra: { bySlot: { 3: "1d4", 5: "2d4" } }, extraType: "chosen" } }] });

function field(seed = 3) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (id !== "m1") delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  const hero = s.entities.hero = makeEntity(derive(paladin).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  Object.assign(s.entities.m1, { hp: 900, maxHp: 900, ac: 1 });
  for (const d of [FLAME, ELEMENTAL]) { SPELLS[d.id] = spellProfile(d); hero.spells.push(d.id); }
  hero.slots = { 3: 3, 5: 1 }; hero.slotsMax = { 3: 3, 5: 1 };
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 8 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  return s;
}
const imbues = (s) => (s.effects ?? []).filter((fx) => fx.parts.some((p) => p.imbue && !p.ended));
const bow = (s, a = "longbow") => ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack: a }, DM)).events;
const freshTurn = (s) => { for (let i = 0; i < 20; i++) { ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); if (current(s) === "hero") return; } assert.fail("no turn"); };
// A shot: tried again for a nat-1-free run: AC 1 means only a natural 1 misses.
const armedOf = (s, id = "longsword") => armed(s, s.entities.hero, s.entities.hero.attacks.find((a) => a.id === id));
const types = (ev) => ev.filter((e) => e.type === "damage").map((e) => e.dtype);

test("lint: extra and extraType go together, uses needs extra, per needs uses", () => {
  const bad = (imbue) => lintPack({ format: "hextable-pack", v: 1, pack: { id: "x", name: "X", version: 1, license: "CC0", attribution: "T" }, spells: [{ ...spellDef("hb-x-t", { effects: [{ imbue }] }), id: "hb-x-t", source: "homebrew:x" }] }, { strict: true }).join(" | ");
  assert.equal(bad({ extra: "1d6", extraType: "fire", uses: 12, per: "hit" }), "");
  assert.match(bad({ extra: "1d6" }), /go together/);
  assert.match(bad({ extraType: "fire", plus: 1 }), /go together/);
  assert.match(bad({ plus: 1, uses: 3 }), /imbue\.uses/);
  assert.match(bad({ extra: "1d6", extraType: "fire", per: "hit" }), /imbue\.per/);
  assert.match(bad({ extra: "1d6", extraType: "fire", uses: 101 }), /imbue\.uses|101/);
  assert.match(bad({ extra: "1d6+2", extraType: "fire" }), /imbue\.extra/);
  assert.match(bad({ extra: "1d6", extraType: "sparkle" }), /imbue\.extraType/);
  assert.match(bad({ extra: "1d6", extraType: "chosen" }), /choice/i, "a chosen type needs the spell's choice");
});

test("Flame Arrows: +1d6 fire on a bow's hits, a use spent by every shot, hit or miss, and the imbue ends at 0", () => {
  const s = field();
  ok(apply(s, { type: "cast", actor: "hero", spell: "hb-flame-arrows", target: "hero", slot: 3, weapon: "longbow" }, DM));
  const part = () => imbues(s)[0]?.parts.find((p) => p.imbue)?.imbue;
  assert.equal(part().uses, 3);
  assert.equal(extrasOf(s, s.entities.hero, s.entities.hero.attacks.find((a) => a.id === "longbow")).length, 1);
  assert.deepEqual(extrasOf(s, s.entities.hero, s.entities.hero.attacks.find((a) => a.id === "longsword")), [], "not the sword");
  assert.ok(armedOf(s, "longbow").imbued?.length, "an imbued bow: its damage counts as magical (resolve.js, `attack.nonmagical`), though it is no magic weapon for Magic Weapon");
  assert.equal(armedOf(s, "longsword").magic, undefined);
  const left = [];
  for (let i = 0; i < 3; i++) {
    if (i) freshTurn(s);
    const ev = bow(s);
    const hit = ev.find((e) => e.type === "attack").hit;
    assert.equal(types(ev).includes("fire"), hit, `shot ${i + 1}: fire exactly on a hit`);
    left.push(part()?.uses ?? 0);
  }
  assert.deepEqual(left, [2, 1, 0]);
  assert.equal(imbues(s).length, 0, "the effect ended with the last arrow");
  freshTurn(s);
  assert.ok(!types(bow(s)).includes("fire"), "no fire after it ended");
});

test("a use spent per hit is not spent by a miss", () => {
  const s = field();
  ok(apply(s, { type: "cast", actor: "hero", spell: "hb-flame-arrows", target: "hero", slot: 3, weapon: "longbow" }, DM));
  imbues(s)[0].parts.find((p) => p.imbue).imbue.per = "hit";
  s.entities.m1.ac = 60;                                   // only a natural 20 hits
  let misses = 0;
  for (let i = 0; i < 6 && imbues(s).length; i++) { if (i) freshTurn(s); const ev = bow(s); if (!ev.find((e) => e.type === "attack").hit) { misses++; assert.equal(imbues(s)[0].parts.find((p) => p.imbue).imbue.uses, 3 - (i - misses + 1), "a miss spends none"); } }
  assert.ok(misses > 0, "some shots missed");
});

test("Elemental Weapon: the chosen type, more dice with a higher slot, and its damage counts as magical", () => {
  for (const [slot, dice] of [[3, "1d4"], [5, "2d4"]]) {
    const s = field();
    ok(apply(s, { type: "cast", actor: "hero", spell: "hb-elemental-weapon", target: "hero", slot, weapon: "longsword", choice: "cold" }, DM));
    const i = imbues(s)[0].parts.find((p) => p.imbue).imbue;
    assert.deepEqual([i.extra, i.extraType, i.uses], [dice, "cold", undefined]);
    const ev = ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, DM)).events;
    if (ev.find((e) => e.type === "attack").hit) assert.deepEqual(types(ev), ["slashing", "cold"]);
    assert.equal(imbues(s).length, 1, "no uses: it stays");
    assert.ok(armedOf(s).imbued?.length, "imbued: its damage counts as magical");
  }
});

test("a critical hit doubles the extra dice (the dice rolled, not the bonus), and a target that resists the type takes half", () => {
  const rolled = (crit) => {
    for (let seed = 1; seed < 400; seed++) {
      const s = field(seed);
      ok(apply(s, { type: "cast", actor: "hero", spell: "hb-elemental-weapon", target: "hero", slot: 5, weapon: "longsword", choice: "cold" }, DM));
      const ev = ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, DM)).events;
      const a = ev.find((e) => e.type === "attack");
      if (!a.hit || !!a.crit !== crit) continue;
      const d = ev.find((e) => e.type === "damage" && e.dtype === "cold");
      return d.dice?.length ?? d.rolled?.length ?? null;
    }
    assert.fail("no such hit");
  };
  assert.equal(rolled(false), 2, "2d4 on a hit");
  assert.equal(rolled(true), 4, "4d4 on a critical hit");
  const s = field(11);
  ok(apply(s, { type: "cast", actor: "hero", spell: "hb-elemental-weapon", target: "hero", slot: 5, weapon: "longsword", choice: "cold" }, DM));
  s.entities.m1.resist = ["cold"];
  let seen = null;
  for (let i = 0; i < 60 && !seen; i++) { if (i) freshTurn(s); const ev = ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, DM)).events; if (ev.find((e) => e.type === "attack").hit) { const d = ev.find((e) => e.type === "damage" && e.dtype === "cold"); if (d.note === "resisted") seen = d; } }
  assert.ok(seen, "the cold damage was resisted");
});

test("the reader says what the extra dice and the uses are", () => {
  const r = readEntry("spell", FLAME);
  assert.match(r.lines.join("\n"), /each hit with it deals 1d6 more fire damage; the extra dice last for 3 attacks, hit or miss, and the change ends with the last/);
  const e = readEntry("spell", ELEMENTAL).lines.join("\n");
  assert.match(e, /extra damage of a type the caster chooses, in dice that grow with the spell slot \(1d4 from a level 3 slot, 2d4 from a level 5 slot\)/);
});
