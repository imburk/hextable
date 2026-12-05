// Mirror Image (#1336, docs/specs/rules-expansion.md, "Build notes: #1336"): twin worlds for a creature the party does not know of that has duplicates.
// "Ghost", a creature the DM has hidden, has Mirror Image in the hidden world and has not in the plain one; a visible goblin of the DM's attacks it (they are of different sides),
// and the hit is turned aside by a duplicate in the hidden world (its d6s are rolled, its note is told, and with one duplicate the effect ends) and lands in the plain one.
// Every player must be sent the same bytes in both. The note carries the creature (`id`) and the attacker (`actor`) so a player's view drops it with the creature's own events.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../../rules/src/engine.js";
import { startEffect } from "../../rules/src/durations.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const turnOf = (w, id) => { for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); };

function field(w) {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -8, 0], ["cleric", -8, 1], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Ghost", hidden: true });
  Object.assign(byName(w, "Ghost"), { hp: 900, maxHp: 900, ac: 1, side: "rival" });      // hostile to the goblin, and not to the party's side: nothing of the party's attacks it
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Wolf" });
  Object.assign(byName(w, "Wolf"), { hp: 900, maxHp: 900 });
  w.putIn();
  w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 });
  byName(w, "Ghost").hidden = true;                  // the fight's start reveals a creature the DM hid; it is hidden again in the fight, as the DM can do
  assert.ok(!w.state.entities.fighter.hidden);
}
const images = (n) => (w) => {
  const g = byName(w, "Ghost"), fx = startEffect(w.state, { name: "Mirror Image", spell: "mirror-image", source: g.id, duration: "1 minute" });
  fx.parts.push({ target: g.id, modifier: { on: "attack.received", op: "duplicates", value: n } });
};
const steps = [
  (w) => turnOf(w, byName(w, "Wolf").id),
  { by: "dm", act: (w) => ({ type: "act", actor: byName(w, "Wolf").id, action: "scimitar", target: byName(w, "Ghost").id }) },
];

for (const [label, n, seed] of [["nine duplicates (one is hit and the effect stays)", 9, 7], ["one duplicate (it is hit and the effect ends)", 1, 7]]) {
  test(`mirror image: a hidden creature with ${label} is sent the same as one with none`, () => {
    let found = null;
    for (const sd of [seed, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]) {
      const r = twin({ players: ["Pat"], seed: sd, setup: field, steps }, { hide: images(n), plain: () => {} });
      const left = r.hidden.w.state.effects.find((x) => x.spell === "mirror-image");
      if (n === 9 ? left?.parts[0].modifier.value === 8 : !left) { found = r; break; }
    }
    assert.ok(found, "the hidden case happened: a duplicate was hit instead of the creature");
    const { hidden, plain } = found;
    assert.equal(byName(hidden.w, "Ghost").hp, 900, "no damage in the hidden world");
    assert.ok(byName(plain.w, "Ghost").hp < 900, "the same hit landed in the plain one");
    for (const secret of ["Mirror Image", "duplicate", "turned"]) assert.ok(!JSON.stringify(hidden.raw.Pat).includes(secret), `a player is told nothing of ${secret}`);
  });
}
