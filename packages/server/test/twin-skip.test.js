// #1770: the DM's Skip turn on a creature a player plays is told ("The DM skipped X's turn", the `skipped` event). A creature the party does not know of is never named: where the DM skips such a creature's turn
// (one that is claimed by a player's seat, which a table may do by hand, as a plain foe's turn is not a skip at all), players are sent what they are sent when it is not claimed, and the plain foe's skip says nothing.
// The scenario skips every turn of a round: the party's own (told), and the creature the party does not know of, in a room it has not seen. The hidden world claims it for Pat's seat.
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -12, r: 10 };
const base = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["wizard", -8, 3], ["cleric", 0, 0]]) { w.must({ type: "place", actor: id, to: { q, r } }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; }
  s.map.regions.push({ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: ["-12,10", "-11,10", "-12,11", "-13,11"], revealed: false });
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker" });
};
const into = (w) => {                   // the Lurker is in the order, after whoever's turn it is
  const e = byName(w, "Lurker"), enc = w.state.encounter, last = enc.order.length - 1;
  enc.order = enc.order.filter((x) => x.id !== e.id);
  enc.order.push({ id: e.id, init: enc.order.at(-1).init, dex: enc.order.at(-1).dex });
  assert.ok(unknown(w.state, e), "the party does not know of it");
};
const claim = (w) => { Object.assign(byName(w, "Lurker"), { owner: w.ids.Pat, ownerName: "Pat" }); };
const skipRound = (w) => {
  const r = w.state.encounter.round;
  for (let i = 0; i < 40 && w.state.encounter.round === r; i++) w.must({ type: "endTurn", actor: current(w.state), skip: true });
};
// The hidden case happened: the claimed Lurker's turn was skipped (in the DM's record), and the party was not told.
const happened = (w) => {
  const l = byName(w, "Lurker"), said = w.state.timeline.some((e) => e.type === "skipped" && e.id === l.id);
  assert.equal(said, w.variant === "hidden", "the engine records the skip of the claimed Lurker, and only there");
};
test("the DM skips the turns of a round, one of them a creature the party does not know of: players are sent the same with it claimed as not", () => {
  twin({
    players: ["Pat"],
    setup: base,
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: -4, r: 0 }, radius: 14 } },
      into,
      skipRound,
      happened,
      skipRound,
    ],
  }, { hide: claim, plain: () => {}, at: 1 });
});
