// #2057 (dress rehearsal KT51, finding 2): an area spell cast with no fight on started a fight of the party alone, was lost without a
// word, and its targets stayed out; later the fight was "won" with hurt foes standing. The rule: a cast that starts a fight brings into
// it every creature it catches or targets, however far; a cast that catches no foe starts no fight; under the SRD's way (the table's
// `strikeFirst` off) it is not cast, as a weapon attack is not made, the caster is told so and nothing is spent; and a foe hurt in a
// fight keeps the fight from being won while it stands.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const named = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const inOrder = (s, id) => !!s.encounter?.order.some((o) => o.id === id);
const types = (r) => r.events.map((e) => e.type);

// An open field, the wizard at 0,0 with Fireball and Magic Missile, the other heroes beside them.
function table({ strikeFirst, foes = [["Armor 1", 10, 0], ["Armor 2", 10, 1]], hide = false } = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  lv.tiles = {};
  for (let q = -8; q <= 40; q++) for (let r = -8; r <= 8; r++) lv.tiles[`${q},${r}`] = { t: "grass" };
  s.map.walls = []; s.map.objects = []; s.map.regions = [];
  if (strikeFirst) must(s, { type: "setting", key: "strikeFirst", value: strikeFirst });
  must(s, { type: "setting", key: "autoEngage", value: false });
  for (const [id, to] of [["wizard", { q: 0, r: 0 }], ["fighter", { q: -1, r: 1 }], ["rogue", { q: -2, r: 0 }], ["cleric", { q: -3, r: 1 }]]) must(s, { type: "place", actor: id, to });
  for (const [name, q, r] of foes) must(s, { type: "spawn", monster: "animated-armor", at: { q, r }, name, ...(hide ? { hidden: true } : {}) });
  const w = s.entities.wizard;
  w.spells.push("fireball"); w.slots = { ...w.slots, 3: 2 };
  return s;
}
const fireball = (s, q = 10, r = 0) => must(s, { type: "cast", actor: "wizard", spell: "fireball", slot: 3, hex: { q, r } }, DM);
const turnOf = (s, id) => { for (let i = 0; i < 40 && s.encounter.order[s.encounter.turn].id !== id; i++) must(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }); assert.equal(s.encounter.order[s.encounter.turn].id, id); };

test("KT51: Fireball at foes 50 ft away with no fight on brings them into the fight, spends nothing and says so", () => {
  const s = table();
  const r = fireball(s);
  assert.ok(s.encounter, "a fight");
  for (const n of ["Armor 1", "Armor 2"]) assert.ok(inOrder(s, named(s, n).id), `${n} is in the order`);
  assert.ok(inOrder(s, "wizard"));
  assert.equal(s.entities.wizard.slots[3], 2, "the slot is kept");
  assert.ok(!types(r).includes("cast"));
  const told = viewEvents(r.events, s, PAT).filter((e) => e.type === "note" && e.id === "wizard");
  assert.deepEqual(told.map((e) => e.text), ["Fireball was not cast: Initiative comes first. Nothing was spent; cast it on your turn"]);
  turnOf(s, "wizard");
  fireball(s);
  assert.equal(s.entities.wizard.slots[3], 1);
  for (const n of ["Armor 1", "Armor 2"]) assert.ok(named(s, n).hp < named(s, n).maxHp, `${n} is burnt`);
});

test("a single target beyond the arena's reach, and every other creature the cast names, are in the fight", () => {
  const s = table({ foes: [["Armor 1", 3, 0], ["Armor 2", 14, 0]] });
  const [a, b] = ["Armor 1", "Armor 2"].map((n) => named(s, n).id);
  must(s, { type: "cast", actor: "wizard", spell: "magic-missile", slot: 1, targets: [a, b, b] }, DM);
  assert.ok(inOrder(s, a) && inOrder(s, b) && inOrder(s, "wizard"));
});

test("with strikeFirst 'all' the spell lands first, and everything it caught is in the fight, however far", () => {
  const s = table({ strikeFirst: "all" });
  const r = fireball(s);
  assert.ok(types(r).includes("cast"));
  assert.equal(s.entities.wizard.slots[3], 1);
  for (const n of ["Armor 1", "Armor 2"]) assert.ok(inOrder(s, named(s, n).id), `${n} is in the order`);
});

test("a cast that catches no foe starts no fight and is cast", () => {
  for (const strikeFirst of [undefined, "all"]) {
    const s = table({ strikeFirst });
    const r = fireball(s, 25, 0);
    assert.equal(s.encounter, null, "no fight");
    assert.ok(types(r).includes("cast"));
    assert.equal(s.entities.wizard.slots[3], 1);
  }
});

test("a hidden foe the cast catches: the spell is cast (it cannot be probed for free), and then the fight starts with it", () => {
  const s = table({ foes: [["Armor 1", 10, 0]], hide: true });
  const r = fireball(s);
  assert.ok(types(r).includes("cast"));
  assert.equal(s.entities.wizard.slots[3], 1, "spent, as over empty ground");
  assert.ok(inOrder(s, named(s, "Armor 1").id));
});

test("a foe in a place not shown: the cast goes as over empty ground, so the players are sent nothing of it", () => {
  const shut = (s) => { s.map.regions.push({ id: "shut", name: "Shut", level: s.map.levels[0].id, hexes: ["10,0", "10,1"], revealed: false }); return s; };
  const worlds = [shut(table()), shut(table({ foes: [] }))];
  const sent = worlds.map((s) => { const r = fireball(s); assert.equal(s.encounter, null); assert.ok(types(r).includes("cast")); return viewEvents(r.events, s, PAT).map((e) => e.type); });
  assert.deepEqual(sent[0], sent[1]);
});

test("a foe hurt in a fight and still standing outside it keeps the fight from being won, and the DM can bring it in", () => {
  const s = table({ foes: [["Armor 1", 3, 0]] });
  must(s, { type: "startEncounter", center: { q: 0, r: 0 } });
  must(s, { type: "spawn", monster: "ogre", at: { q: 12, r: 0 }, name: "Armor 2" });
  const far = named(s, "Armor 2");
  assert.ok(!inOrder(s, far.id) && !s.encounter.arena["12,0"]);
  turnOf(s, "wizard");
  fireball(s, 12, 0);
  assert.ok(named(s, "Armor 2").hp < far.maxHp && !named(s, "Armor 2").dead, "hurt, and standing");
  const r = must(s, { type: "harm", actor: named(s, "Armor 1").id, amount: 500 });
  assert.ok(s.encounter, "not won");
  assert.ok(r.events.some((e) => e.type === "manual" && e.name === "Foes still stand" && e.text.includes("Armor 2")));
  assert.ok(!JSON.stringify(viewEvents(r.events, s, PAT)).includes("Foes still stand"));
  assert.ok(view(s, PAT).encounter.arena["12,0"], "the arena holds it");
  assert.equal(view(s, PAT).encounter.hurt, undefined);
  must(s, { type: "joinFight", foes: [far.id] });
  assert.ok(inOrder(s, far.id));
});

test("a foe nobody hurt, outside the arena, does not hold a fight open", () => {
  const s = table({ foes: [["Armor 1", 3, 0]] });
  must(s, { type: "startEncounter", center: { q: 0, r: 0 } });
  must(s, { type: "spawn", monster: "animated-armor", at: { q: 12, r: 0 }, name: "Armor 2" });
  must(s, { type: "harm", actor: named(s, "Armor 1").id, amount: 500 });
  assert.equal(s.encounter, null);
});

test("a hiding foe the cast catches is not hurt for free: the spell is cast and the fight starts with it, near or far", () => {
  for (const q of [5, 14]) {
    const s = table({ foes: [["Armor 1", q, 0]] });
    named(s, "Armor 1").hiding = { total: 30 };
    const r = fireball(s, q, 0), a = named(s, "Armor 1");
    assert.ok(types(r).includes("cast"));
    assert.ok(a.hp < a.maxHp, "burnt");
    assert.ok(s.encounter, "a fight");
    assert.ok(a.dead || inOrder(s, a.id), "with it");
  }
});

test("a creature the DM hid beyond the arena's usual reach, not caught, stays out of a fight whose arena is widened", () => {
  const s = table({ foes: [["Armor 1", 22, 0]] });
  must(s, { type: "spawn", monster: "animated-armor", at: { q: -8, r: -8 }, name: "Ambusher", hidden: true });
  const amb = named(s, "Ambusher").id;
  fireball(s, 22, 0);
  assert.ok(inOrder(s, named(s, "Armor 1").id));
  assert.ok(!inOrder(s, amb) && named(s, "Ambusher").hidden, "left as it was");
});

test("a pack or a guardian laid beside a foe starts the fight first; laid away from every foe it is cast", () => {
  for (const [spell, level] of [["conjure-animals", 3], ["guardian-of-faith", 4]]) {
    for (const strikeFirst of [undefined, "all"]) {
      const s = table({ strikeFirst, foes: [["Armor 1", 6, 0]] });
      const w = s.entities.wizard; w.spells.push(spell); w.slots = { ...w.slots, [level]: 1 };
      const r = must(s, { type: "cast", actor: "wizard", spell, slot: level, hex: { q: 4, r: 0 } });
      assert.ok(s.encounter && inOrder(s, named(s, "Armor 1").id), `${spell}: a fight with the foe beside it`);
      assert.equal(types(r).includes("cast"), strikeFirst === "all", spell);
      assert.equal(w.slots[level] ?? s.entities.wizard.slots[level], strikeFirst === "all" ? 0 : 1);
    }
    const s = table({ foes: [["Armor 1", 30, 0]] });
    const w = s.entities.wizard; w.spells.push(spell); w.slots = { ...w.slots, [level]: 1 };
    const r = must(s, { type: "cast", actor: "wizard", spell, slot: level, hex: { q: 4, r: 0 } });
    assert.ok(types(r).includes("cast") && !s.encounter, `${spell}: cast, no fight`);
  }
});
