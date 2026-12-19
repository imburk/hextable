// #613: the DM makes a monster again from its stat block (`refresh` with a monster for `actor`). The monster is one the party does not know of (hidden, in a room it has not seen, dead), or a foe it sees; the
// worlds differ only in the refresh, which changes what is stored of the creature (an old save: no bow, another Armor Class). Every player is sent the same bytes in both: no event, no history line, no patch.
import assert from "node:assert/strict";
import { test } from "node:test";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -12, r: 10 };
const base = (kind) => (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  w.must({ type: "setting", key: "autoEngage", value: false });
  for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["wizard", -8, 3], ["cleric", -7, 0]]) { w.must({ type: "place", actor: id, to: { q, r } }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; }
  s.map.regions.push({ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: ["-12,10", "-11,10", "-12,11", "-13,11"], revealed: false });
  w.must({ type: "spawn", monster: "goblin-warrior", at: kind === "seen" ? { q: -6, r: 1 } : AWAY, name: "Lurker", ...(kind === "hidden" ? { hidden: true } : {}) });
  const e = byName(w, "Lurker");
  Object.assign(e, { ac: 11, hp: 7, maxHp: 7 });                                         // as an older game made it
  e.actions = e.actions.filter((a) => a.id !== "shortbow");
  if (kind === "dead") { e.dead = true; e.hp = 0; }
};
const refreshIt = (w) => { w.must({ type: "refresh", actor: byName(w, "Lurker").id }); };
const happened = (w) => {
  const l = byName(w, "Lurker");
  assert.equal(l.actions.some((a) => a.id === "shortbow"), w.variant === "hidden", "the engine made the Lurker again from its block, in the hidden world only");
  assert.equal(l.ac, w.variant === "hidden" ? 15 : 11);
};
const run = (kind, unknownToo = true) => twin({
  players: ["Pat", "Sam"],
  setup: base(kind),
  steps: [
    (w) => { if (unknownToo) assert.ok(unknown(w.state, byName(w, "Lurker")), "the party does not know of it"); },
    happened,
    { by: "Pat", send: { type: "sync" } },
    { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -7, r: 1 } }, allowError: true },
    { by: "dm", act: { type: "advanceTime", minutes: 5 } },
  ],
}, { hide: refreshIt, plain: () => {} });

test("refresh of a monster in a room the party has not seen: players are sent the same with it made again as not", () => { run("away"); });
test("refresh of a monster the DM hid: the same", () => { run("hidden"); });
test("refresh of a dead monster the party does not know of: the same", () => { run("dead"); });
test("refresh of a foe the party sees: the event is the DM's alone, so the same", () => { run("seen", false); });
