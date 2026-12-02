// DEBT T156: Befuddlement bars a spell's later action when that action is a Magic action (`again` with time `action`: Moonbeam's move), and not one that is a Bonus Action (Heat Metal).
import assert from "node:assert/strict";
import { test } from "node:test";
import { castBar } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -2, 0], ["rogue", -4, 4], ["cleric", -1, 1]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 8: 2 };
  for (const id of ["wizard", "cleric"]) Object.assign(s.entities[id], { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.spells.push("moonbeam", "heat-metal");
  s.entities.cleric.spells.push("befuddlement", "greater-restoration");
  s.entities.cleric.abil.int = 30;
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  s.goblin = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 } }, DM)).events[0].id;
  s.entities[s.goblin].hp = s.entities[s.goblin].maxHp = 300;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
  return s;
}
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const later = (s, id) => { ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); turnOf(s, id); };
const fxOf = (s, name) => s.effects.find((x) => x.name === name);
// The wizard concentrates on a spell, the cleric befuddles it, and it is the wizard's turn again.
function befuddled(spell, cast) {
  const s = field();
  turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell, slot: 3, ...(cast.target ? { target: s.goblin } : cast) }, DM));
  const id = fxOf(s, spell === "moonbeam" ? "Moonbeam" : "Heat Metal").id;
  turnOf(s, "cleric");
  Object.assign(s.entities.wizard.abil, { int: -20, con: 100 });      // its Concentration holds through the psychic damage
  ok(apply(s, { type: "cast", actor: "cleric", spell: "befuddlement", target: "wizard", slot: 8 }, DM));
  assert.ok(castBar(s, s.entities.wizard), "befuddled");
  assert.ok(fxOf(s, spell === "moonbeam" ? "Moonbeam" : "Heat Metal"), "still concentrating");
  later(s, "wizard");
  return { s, id };
}

test("a befuddled caster cannot move a Moonbeam (refused, nothing spent), and can once Befuddlement ends", () => {
  const { s, id } = befuddled("moonbeam", { hex: { q: 3, r: 0 } });
  const before = JSON.stringify(s), r = apply(s, { type: "again", actor: "wizard", effect: id, hex: { q: 5, r: 0 } }, DM);
  assert.equal(r.ok, false);
  assert.match(r.error, /can't take the Magic action: Befuddlement/);
  assert.equal(JSON.stringify(s), before, "a refused action changes nothing");
  // The cleric's Greater Restoration ends it (the cleric spent its turn befuddling: it is the cleric's next turn).
  later(s, "cleric");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "greater-restoration", target: "wizard", slot: 5, choice: "curse" }, DM));
  assert.equal(castBar(s, s.entities.wizard), undefined, "Befuddlement has ended");
  later(s, "wizard");
  ok(apply(s, { type: "again", actor: "wizard", effect: id, hex: { q: 5, r: 0 } }, DM));
});

test("a Bonus Action later action (Heat Metal) is not barred by Befuddlement", () => {
  const { s, id } = befuddled("heat-metal", { target: "GOBLIN" });
  ok(apply(s, { type: "again", actor: "wizard", effect: id }, DM));
});
