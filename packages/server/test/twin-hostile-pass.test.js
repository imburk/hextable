// #1503 (DEBT T261 (3)): the DM alone is told where a walk went through the space of a creature hostile to the walker that its ways were laid out past (world.js `passNote`). Rules test of the same:
// `packages/rules/test/hostile-pass.test.js`. The hidden thing is `Lurker`, a goblin of a side of its own (so the walker, a goblin, does not take it for an ally), alive, dead, or nobody (the plain world
// burns its id, DEBT T11), on the walker's straight way. A room not revealed covers every cell from column 4 on.
// (a) `Walker`, a goblin the party sees in the yard at 3,0, in a fight and on its turn, is walked by the DM to -1,0; the DM hid the creature on 1,0.
// (b) `Walker`, a goblin the party does not know of in the room at 6,0, is walked by the DM into the yard, to 1,0, outside a fight; the creature stands in the room on 4,0, unknown for where it stands
//     (one the DM hid is found by the walk's own rule as a foe comes this close, movement.js `walk`: twin-whole-move.test.js has that case).
// Every case is a twin for the whole run: the walk is the same, and the note is the DM's alone.
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const key = (h) => `${h.q},${h.r}`;
const hex = (k) => { const [q, r] = k.split(",").map(Number); return { q, r }; };
const AWAY = { q: -9, r: 0 };
const PARTY = ["wizard", "fighter", "rogue", "cleric"];
const WHO = ["alive", "dead", "nobody"];
const NOTE = /^Walker moved through the space where Lurker stands, which the party does not know of\. .* by the rules it can't move through the space of a creature hostile to it, so the DM settles what comes of it\.$/;
// The DM's events that carry the note (the DM is also sent a to-do card for it: not counted).
const told = (world) => world.raw.dm.flatMap((m) => m.events ?? []).filter((e) => e.type === "manual" && NOTE.test(e.text ?? "")).length;
// The cells Pat is sent of the walker's moves.
const walked = (world) => world.raw.Pat.flatMap((m) => m.events ?? []).filter((x) => x.type === "moved" && x.id === byName(world.w, "Walker").id).flatMap((x) => x.path.map(key));

const field = (w) => {
  const s = w.state, lv = s.map.levels[0];
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  [{ q: -6, r: 0 }, { q: -6, r: -2 }, { q: -6, r: 2 }, { q: -6, r: 4 }].forEach((to, i) => { w.must({ type: "place", actor: PARTY[i], to }); s.entities[PARTY[i]].owner = w.ids.Pat; s.entities[PARTY[i]].ownerName = "Pat"; });
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => hex(k).q < 4), revealed: true });
  s.map.regions.push({ id: "room", name: "Room", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => hex(k).q >= 4), revealed: false });
};
// `hid`: the DM hid it (else it is unknown only for where it stands: it is spawned hidden, so that Pat is sent nothing of its spawn, and the mark is taken off by hand once it stands in the room).
const lurker = (who, at, hid) => (w) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { ...hex(at), z: 0 };
  o.side = "neutral";
  if (!hid) o.hidden = false;
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete w.state.entities[o.id];
  else assert.ok(unknown(w.state, o), "the party does not know of it");
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };
const check = { by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } };
const turnOf = (name) => (w) => { const id = byName(w, name).id; for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id, "the turn"); };
const move = (to) => ({ by: "dm", act: (w) => ({ type: "move", actor: byName(w, "Walker").id, to: hex(to) }) });
const after = (w) => { w.at = key(byName(w, "Walker").pos); w.noted = told(w); };

// ---------- (a) a walker the party sees, in a fight ----------
const seen = (who) => [{
  players: ["Pat"],
  setup(w) {
    field(w);
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Walker" });
    assert.ok(!unknown(w.state, byName(w, "Walker")), "the party sees the walker");
  },
  steps: [
    { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 } },
    turnOf("Walker"),
    move("-1,0"), after,
    check,
    { by: "dm", act: (w) => ({ type: "endTurn", actor: byName(w, "Walker").id }) },
    check,
  ],
}, { hide: lurker(who, "1,0", true), plain: burn, at: 2 }];

// ---------- (b) a walker the party does not know of, outside a fight ----------
const stranger = (who) => [{
  players: ["Pat"],
  setup(w) {
    field(w);
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Walker" });
    assert.ok(unknown(w.state, byName(w, "Walker")), "the party does not know of the goblin in the room");
  },
  steps: [
    check,
    move("1,0"), after,
    check,
  ],
}, { hide: lurker(who, "4,0", false), plain: burn, at: 1 }];

const CASES = [
  ["a goblin the party sees walks through the space of a creature hostile to it that the DM hid", seen, "1,0", "-1,0", ["2,0", "1,0", "0,0", "-1,0"]],
  // #1506 (DEBT T261 (1)): Pat is sent the walk from where it comes into the yard, not the room's cells 5,0 and 4,0 (view-events.js `moved`: a creature not the party's is told of only where players may know of it).
  ["a goblin the party does not know of walks out of a room through the space of a creature hostile to it", stranger, "4,0", "1,0", ["3,0", "2,0", "1,0"]],
];
for (const [name, scenario, at, end, path] of CASES) for (const who of WHO) test(`${name} (${who}): players are sent the same bytes as with none there${who === "alive" ? ", and the DM alone is told of the pass" : ""}`, () => {
  const res = twin(...scenario(who));
  assert.equal(res.hidden.w.at, end, "the walker ends where it was sent");
  assert.equal(res.plain.w.at, end);
  assert.deepEqual(walked(res.hidden), path, "Pat is sent the straight walk");
  assert.equal(res.plain.w.noted, 0);
  const pat = JSON.stringify(res.hidden.raw.Pat);
  assert.ok(!pat.includes("Lurker") && !pat.includes("moved through the space"), "Pat is sent nothing of the creature, nor of the note");
  if (who !== "alive") return void assert.equal(res.hidden.w.noted, 0, "nothing to tell the DM of");
  const l = byName(res.hidden.w, "Lurker");
  assert.ok(key(l.pos) === at && unknown(res.hidden.w.state, l) && l.hidden === (scenario === seen), "the hidden case happened: the creature stood on the walker's way, and the party still does not know of it");
  assert.equal(res.hidden.w.noted, 1, "the DM is told of the pass, once");
});
