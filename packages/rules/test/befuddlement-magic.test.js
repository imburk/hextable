// DEBT T156(1): Befuddlement bars the Magic action as well as a cast ("can't cast spells or take the Magic action"). Every Magic action that is not a cast reads
// `castBar` through engine/shared.js `magicBar`: using a magic item whose use is a Magic action, a master's `command` of a Mage Hand, and a creature's own feature that takes
// the action. Rage's `noSpells` bars a cast and not the Magic action. Docs: docs/specs/rules-expansion.md, "Build notes: T156(1)".
import assert from "node:assert/strict";
import { test } from "node:test";
import { castBar } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { DM, ok } from "./ai-casting-kit.js";
import { SHEETS } from "./fixtures/sheets.js";

// The valley's wizard befuddles a wizard from a sheet (Intelligence 1), who calls a Mage Hand, has a feature that takes the action and holds Iron Bands (a Magic-action use).
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, [q, r]] of Object.entries({ wizard: [-2, 0], fighter: [-4, 0], rogue: [-6, -3], cleric: [-5, 2] })) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const w = s.entities.wizard;
  Object.assign(w, { slots: { 1: 4, 5: 2, 8: 2 }, slotsMax: { 1: 4, 5: 2, 8: 2 } }); w.abil.int = 30; w.spells.push("befuddlement", "greater-restoration");
  const id = ok(apply(s, { type: "setSheet", sheet: { ...SHEETS.wizard, level: 1, spells: ["fire-bolt", "mage-hand", "light", "magic-missile", "find-familiar"] } }, DM)).events.find((e) => e.type === "spawned").id;
  ok(apply(s, { type: "place", actor: id, to: { q: -3, r: 0 } }, DM));
  ok(apply(s, { type: "give", actor: id, item: "iron-bands" }, DM));
  const arm = s.entities[id].sheet.items.find((x) => x.item === "iron-bands").id;
  const c = s.entities[id]; c.abil.int = -20;      // after the sheet is last remade
  c.feats.push({ id: "zeal", name: "Zeal", action: { time: "action", target: { self: true }, effects: [{ manual: "Zeal does a thing." }] } });
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 400;
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 9, r: 0 } }, DM));      // a foe far off, so the fight goes on
  return { s, arm, id };
}
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
// It calls its Mage Hand, then is befuddled, and it is its turn again.
function befuddled() {
  const { s, arm, id } = field();
  ok(apply(s, { type: "startEncounter", center: { q: -3, r: 0 }, radius: 14 }, DM));
  turnOf(s, id);
  const hand = ok(apply(s, { type: "cast", actor: id, spell: "mage-hand", slot: 0, summon: { at: [{ q: -3, r: 2 }] } }, DM)).events.find((e) => e.type === "summoned");
  assert.equal(s.entities[hand.id].bond.cost, "magic", "the Mage Hand is bonded with a Magic-action command");
  turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "befuddlement", target: id, slot: 8 }, DM));
  assert.ok(castBar(s, s.entities[id]), "befuddled");
  turnOf(s, id);
  return { s, arm, id, hand: hand.id };
}
const refused = (s, action, words) => {
  const before = JSON.stringify(s), r = apply(s, action, DM);
  assert.equal(r.ok, false, `${action.type} should be refused`);
  assert.match(r.error, words);
  assert.equal(JSON.stringify(s), before, "a refused action changes nothing");
};
const magic = (id, arm, hand) => [
  { type: "use", actor: id, item: arm },
  { type: "command", actor: id, ids: [hand], order: "go" },
  { type: "feature", actor: id, feature: "zeal" }
];

test("a befuddled creature is refused a Magic-action item, a Mage Hand command and a Magic-action feature, each changing nothing", () => {
  const { s, arm, id, hand } = befuddled();
  for (const a of magic(id, arm, hand)) refused(s, a, /can't take the Magic action: Befuddlement/);
  assert.equal(s.encounter.budget.action, 1, "its action is whole");
});

test("a raging creature (noSpells, no noCast) can still take a Magic action", () => {
  const { s, id } = befuddled();
  s.effects = s.effects.filter((fx) => !fx.parts.some((p) => p.noCast));
  assert.equal(castBar(s, s.entities[id]), undefined);
  s.effects.push({ id: 999, name: "Rage", source: id, feature: "rage", noSpells: true, parts: [] });
  ok(apply(s, { type: "feature", actor: id, feature: "zeal" }, DM));
});

test("after Greater Restoration ends the bar, the same actions work again", () => {
  const { s, arm, id, hand } = befuddled();
  turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "greater-restoration", target: id, slot: 5, choice: "curse" }, DM));
  assert.equal(castBar(s, s.entities[id]), undefined);
  turnOf(s, id);
  ok(apply(s, { type: "command", actor: id, ids: [hand], order: "go" }, DM));
  turnOf(s, "wizard"); turnOf(s, id);
  ok(apply(s, { type: "use", actor: id, item: arm }, DM));
  turnOf(s, "wizard"); turnOf(s, id);
  ok(apply(s, { type: "feature", actor: id, feature: "zeal" }, DM));
});
