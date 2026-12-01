// Sent home for good (#1119, docs/specs/rules-expansion.md, "Build notes: #1119, sent home for good"): twin worlds for a creature the party does not know of that Divine Word catches.
// The hidden world has a Fiend in a region the party has not explored (the DM did not hide it: the region does); the plain world has a Humanoid with many Hit Points there instead, which Divine Word
// leaves alone. The Fiend is sent home for good (removed from the game after the action), the Humanoid stays. Every player must be sent the same bytes in both. The control (`twinRun`) shows the
// test can fail: with the removal's `known` mark taken off, the Fiend is told of as a creature the party saw vanish.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../../rules/src/engine.js";
import { twin, twinRun } from "./twin.js";

const DM = { role: "dm", userId: "dm" };
const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const put = (w, monster, name, hp) => {
  const r = apply(w.state, { type: "spawn", monster, at: { q: -3, r: 2 }, name }, DM);
  assert.ok(r.ok, r.error);
  const g = byName(w, name);
  Object.assign(g, { hp, maxHp: hp });
  g.abil.cha = 1; g.initBonus = 0; g.abil.dex = 10;          // the same place in the order in both worlds
  // An Invisible creature (sight: "light"): the fight puts it in the order, and the party still does not know of it.
  const c = apply(w.state, { type: "condition", actor: g.id, condition: "invisible" }, DM);
  assert.ok(c.ok, c.error);
  return g;
};

const scenario = (steps = []) => ({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    s.map.regions.push({ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= -5), revealed: false });
    w.must({ type: "setting", key: "autoEngage", value: false });
    w.must({ type: "setting", key: "sight", value: "light" });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2], ["wizard", -8, 3]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
    Object.assign(s.entities.cleric, { slots: { 7: 2 }, slotsMax: { 7: 2 }, hp: 300, maxHp: 300 });
    s.entities.cleric.abil.wis = 30;
    s.entities.cleric.spells.push("divine-word");
    // A foe the party sees, out of the word's reach, so the fight does not end with the creature that is sent home (the party would be told of the victory, which is the fight's own rule, not a leak of the creature).
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 2 }, name: "Guard" });
    Object.assign(byName(w, "Guard"), { hp: 500, maxHp: 500 });
    w.putIn();                       // the creature the party does not know of is in the fight's order
    w.must({ type: "startEncounter", center: { q: -5, r: 2 }, radius: 14 });
  },
  steps: [
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -7, r: 0 } } },
    ...steps,
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -6, r: 0 } } },
  ],
});
const word = (w) => {
  for (let i = 0; i < 30 && w.state.encounter.order[w.state.encounter.turn].id !== "cleric"; i++) w.must({ type: "endTurn", actor: w.state.encounter.order[w.state.encounter.turn].id });
  w.must({ type: "cast", actor: "cleric", spell: "divine-word", slot: 7 });
};
const hidden = (name) => ({
  hide: (w) => { put(w, "quasit", name, 40); },
  plain: (w) => { put(w, "bandit", name, 400); },
});

test("divine word: a Fiend in an unexplored region sent home for good, and a Humanoid there left alone, are sent the same to every player", () => {
  const r = twin(scenario([(w) => { word(w); const g = byName(w, "Imp"); if (g.tpl === "quasit") assert.ok(g.vanished, "the Fiend is gone (a husk the players are never sent)"); else assert.ok(!g.vanished, "the Humanoid stays"); }]), hidden("Imp"));
  assert.ok(r);
});

test("divine word: the DM hid the Fiend itself, it is sent home for good, and a hidden Humanoid there is not told of either", () => {
  twin(scenario([word]), {
    hide: (w) => { put(w, "quasit", "Imp", 40).hidden = true; },
    plain: (w) => { put(w, "bandit", "Imp", 400).hidden = true; },
  });
});

// The control: the same two worlds with the Fiend in plain sight (not Invisible). The party sees it go, so the worlds must differ: the test above passes because the creature was unknown, not because
// the harness cannot see the removal.
test("control: a Fiend the party can see, sent home, is sent differently from a Humanoid that stays", () => {
  const seen = (w, monster, hp) => { const g = put(w, monster, "Imp", hp); delete g.cond.invisible; };
  const r = twinRun(scenario([word]), { hide: (w) => seen(w, "quasit", 40), plain: (w) => seen(w, "bandit", 400) });
  assert.ok(r.diffs.length > 0, "the worlds differ when the creature is seen");
});
