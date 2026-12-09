// #1555 (DEBT T307 (1)): a creature the party does not know of at the bottom of a pit, or climbing out of one. The pit is dug and open in both worlds (a hex 10 feet down, `sunk`), in a hall the party sees.
// The same script runs through the real table server in a world with the hidden creature and one without; every player must be sent the same bytes (views, patches, events, errors, message counts, sequence
// numbers). The DM tries to walk it out of the pit with no Climb Speed (refused, to the DM alone), gives it one and walks it out and back to the rim, and Pat's own rolls are made at the start and the end so that the
// dice of later rolls are compared. The creature alive, dead and gone are all played. What this checks: the smooth-walls rule (engine/world.js `moveOptions`, `pitFloors`) and its refusal read only the mover, never
// the party's view; a creature in the pit is no more sent than one on the floor.
// What cannot arise here: a creature the party does not know of falling into a pit by walking. A creature that is not the party's never steps on a trap it knows of (world.js `moveOptions`, `onHazard`: "a lair's own
// never step on its traps"), so the DM's `move` of one onto the pit's hex is refused as any move is, and a pit that is still closed is sprung only by a creature the party sees or by a state change the table is sent
// (the lid and the sunken ground are in the map in a hall the party sees: the family of T272 (5), DEBT T310). A creature pushed into the pit is forced movement, which falls as it always has (`fall` to the surface).
import assert from "node:assert/strict";
import { test } from "node:test";
import * as H from "../../rules/src/hex.js";
import { newMap } from "../../rules/src/map.js";
import { newGame } from "../../rules/src/scenario.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -9, r: 0 };
const PIT = { q: 3, r: 0 }, RIM = { q: 2, r: 0 };
const WHO = ["alive", "dead", "nobody"];
function hall(w) {
  const s = w.state, lv = s.map.levels[0];
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  lv.tiles["3,0"] = { t: "grass", h: -10 };
  s.map.walls = [];
  s.map.objects = [{ id: "pit", def: "spiked-pit", level: lv.id, at: PIT, state: "open", sunk: 10 }];
  w.must({ type: "setting", key: "autoEngage", value: false });
  [["fighter", { q: 0, r: 0 }], ["wizard", { q: 3, r: 2 }], ["rogue", { q: 4, r: -2 }], ["cleric", { q: -3, r: 3 }]].forEach(([id, to]) => { w.must({ type: "place", actor: id, to }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; });
}
const lurker = (who) => (w) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { ...PIT, z: -10 };
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete w.state.entities[o.id];
  else assert.ok(unknown(w.state, o), "the party does not know of it");
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
const id = (w) => byName(w, "Lurker")?.id ?? "nobody";
const check = { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } };
const dm = (f) => ({ by: "dm", allowError: true, act: (w) => f(id(w)) });

for (const who of WHO) test(`a creature the party does not know of in the pit (${who}): stuck by the smooth walls, then climbing out: Pat is sent the same as with none there`, () => {
  const res = twin({
    players: ["Pat"],
    setup: hall,
    steps: [
      check,
      dm((l) => ({ type: "move", actor: l, to: RIM })),                                       // refused: no Climb Speed (the DM alone is told)
      dm((l) => ({ type: "setSpeed", actor: l, mode: "climb", feet: 30 })),
      dm((l) => ({ type: "move", actor: l, to: RIM })),                                       // out of the pit
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -1, r: 1 } } },
      check,
    ],
  }, { hide: lurker(who), plain: burn });
  const o = byName(res.hidden.w, "Lurker");
  if (who === "nobody") return assert.equal(o, undefined);
  assert.ok(o && unknown(res.hidden.w.state, o), "still unknown");
  if (who === "dead") assert.deepEqual([o.pos.z, o.dead], [-10, true], "a body stays where it lies");
  else {
    assert.equal(o.pos.z, 0, "the hidden case happened: it climbed out");
    assert.match(JSON.stringify(res.hidden.raw.dm), /bottom of a pit whose smooth walls/, "the DM was refused, with the reason");
  }
  assert.ok(!/smooth walls|Lurker/.test(JSON.stringify(res.hidden.raw.Pat)), "Pat is told none of it");
});

// #1561 (DEBT T310 (2)): a party creature that falls onto a bottom where a creature the party does not know of stands is not stopped by it (`resolve.js` `intoPit`: only a creature its own side knows of takes a space, as
// `arrival` reads it), is put in the same space, and the DM alone is told. NO twin() scenario can hold that back through the table server, because nothing sent to it reaches that fall: a walk onto the pit's hex
// finds the creature first (a bump: it is revealed and the walk stops on the rim, by design, as swim.test.js and the note at twin-worlds.test.js "a creature in the very place asked for is found by the bump"), a pit that
// is closed has no bottom to stand in, and no push, teleport, `place` or `setObject` springs a pit. The one place a fall onto a taken bottom is run is `fall` itself (pit-place.test.js plays it with the creature hidden and
// not). This test holds the other half: through the table's own actions the walk never gets as far as the fall, so there is nothing more to send.
import { apply } from "../../rules/src/engine.js";
test("a walk onto a pit whose bottom holds a creature the party does not know of is a bump: the creature is found, the party creature stays on the rim, and no fall is run", () => {
  const PAT = { role: "player", userId: "pat" };
  const s = twinState();
  const r = apply(s, { type: "move", actor: "fighter", to: PIT }, PAT);
  assert.ok(r.ok, r.error);
  assert.ok(!r.events.some((e) => e.type === "fell" || e.type === "damage"), "no fall");
  assert.ok(r.events.some((e) => e.type === "revealed"), "the creature is found");
  assert.equal(s.entities.fighter.pos.z, 0, "on the rim");
});
function twinState() {
  const s = newGame(8);
  assert.ok(apply(s, { type: "loadMap", map: newMap({ id: "p", name: "Pit", starts: [{ q: -4, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles: Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "grass", ...(H.col(h) === "3,0" ? { h: -10 } : {}) }])) }], objects: [{ id: "pit", def: "spiked-pit", level: "g", at: PIT, state: "open", sunk: 10 }] }) }, { role: "dm", userId: "dm" }).ok);
  apply(s, { type: "setting", key: "autoEngage", value: false }, { role: "dm", userId: "dm" });
  apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, { role: "player", userId: "pat" });
  apply(s, { type: "place", actor: "fighter", to: RIM }, { role: "dm", userId: "dm" });
  apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Lurker", hidden: true }, { role: "dm", userId: "dm" });
  const o = byName({ state: s }, "Lurker");
  o.pos = { ...PIT, z: -10 };
  assert.ok(unknown(s, o));
  return s;
}
