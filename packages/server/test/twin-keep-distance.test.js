// A monster keeps its distance with a Bonus Action teleport (issue #1545, DEBT T295 (1); docs/specs/ai-casting.md, "Build notes: keeping distance (#1545)").
// Cliff Keep's Warden (the SRD Archmage), beside a hero the party sees, casts Misty Step and lands out of the hero's reach. Twin worlds through the table
// server, differing in a creature the DM has hidden: in one case it stands on the place the Warden would otherwise land on (the engine would refuse the cast
// there, so the AI names another place: the players are sent where the Warden lands, which then differs), in the other it stands somewhere irrelevant and
// nothing differs. The Warden's turn is played as the DM's auto-play plays it. The DM's stream is exempt.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../../rules/src/ai.js";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const base = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", 0, 0], ["rogue", -6, 4], ["cleric", -6, 5], ["wizard", -6, 6]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
  w.must({ type: "spawn", monster: "archmage", at: { q: 1, r: 0 }, name: "Warden" });
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
};
// To the Warden's turn.
function toWarden(w) {
  for (let i = 0; i < 30 && current(w.state) !== byName(w, "Warden").id; i++) w.must({ type: "endTurn", actor: current(w.state) });
  assert.equal(current(w.state), byName(w, "Warden").id);
}
// The Warden's turn, played as the auto-play plays it: a refusal ends the turn. Returns what was sent.
function play(w, sent) {
  const id = byName(w, "Warden").id;
  for (let i = 0; i < 25 && w.state.encounter && current(w.state) === id; i++) {
    const a = aiStep(w.state, id) ?? { type: "endTurn", actor: id };
    sent.push(a);
    if (w.act("dm", a) !== undefined) w.must({ type: "endTurn", actor: id });
  }
}
// The place the Warden would land on, from the world as it stands (the hidden world's creature is not in yet).
const landing = (w) => { const a = aiStep(w.state, byName(w, "Warden").id); assert.equal(a.type, "cast"); return a.hex; };
// Spawned hidden outside the arena (so it does not join the fight, as `burn` spawns it), then stood where it is wanted by hand.
const FAR = { q: 12, r: -8 };
const goblin = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: FAR, name: "Lurker", hidden: true }); };
const burn = (w) => { goblin(w); delete w.state.entities[byName(w, "Lurker").id]; };

function run(where) {
  const sent = [];
  twin({
    players: ["Pat"],
    setup: base,
    steps: [
      { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 } },
      toWarden,
      (w) => play(w, w.variant === "hidden" ? sent : []),
    ],
  }, {
    at: 2,
    hide: (w) => {
      const at = where === "landing" ? landing(w) : { q: -3, r: 3 };      // within the teleport's 30 feet of the Warden, and nowhere near the place it picks
      goblin(w);
      Object.assign(byName(w, "Lurker"), { pos: { q: at.q, r: at.r, z: 0 }, hidden: true });
      assert.ok(unknown(w.state, byName(w, "Lurker")), "the party does not know of it");
    },
    plain: burn,
  });
  return sent;
}

test("a hidden creature somewhere irrelevant: the Warden teleports as it would, and players are sent the same bytes", () => {
  const sent = run("elsewhere");
  assert.equal(sent[0].spell, "misty-step", "the hidden case happened: it teleported");
  assert.ok(!sent.some((a) => a.type === "move"), "and did not walk");
});

test("a hidden creature on the place the Warden would land: the Warden still teleports, to a place the engine allows", { todo: "leak: #1546 (T305 (1))" }, () => {
  const sent = run("landing");
  assert.equal(sent[0].spell, "misty-step", "the hidden case happened: it still teleported");
});
