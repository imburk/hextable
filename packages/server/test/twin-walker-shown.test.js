// #1498 (DEBT T250 (2)): a walker the party knows of that stepped onto the cell of a creature the party does not know of, before its own drag showed the room, is now told of to the DM. Rules test of the
// same: `packages/rules/test/left-in-space.test.js` ("the frog that stepped onto the creature's cell before the room was shown").
// The frog at 3,0, which the party sees, holds the party's wizard at 2,0 and is sent to 5,0. A room not revealed begins at column 4, and a goblin nobody has seen stands on 4,0 (the hidden thing: alive,
// dead, or nobody; the plain world burns its id, DEBT T11). The frog steps onto 4,0 as if the goblin were not there; the wizard pulled to 3,0 shows the room, and with it the goblin, which joins the fight.
// With the goblin alive that is no twin after the room is shown (the room's own reveal shows it, as it would show it wherever it stood): every message up to it is compared, and the DM's new note is
// asserted never to reach Pat. Dead, the goblin is not in the way and the walk is the same; its body is shown with the room, so that too is compared up to
// the move, then the walk. Gone (the control), the whole run is a twin.
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { twin, twinRun, describe } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const key = (h) => `${h.q},${h.r}`;
const hex = (k) => { const [q, r] = k.split(",").map(Number); return { q, r }; };
const AWAY = { q: -9, r: 0 };
const PARTY = ["wizard", "fighter", "rogue", "cleric"];
const NOTE = /Frog ended its move in the space where Lurker stands, which the party did not know of when the move began/;
// The DM's events that carry the note (the DM is also sent a to-do card for it: not counted).
const told = (world, re) => world.raw.dm.flatMap((m) => m.events ?? []).filter((e) => e.type === "manual" && re.test(e.text ?? "")).length;

const setup = (w) => {
  const s = w.state, lv = s.map.levels[0];
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  [{ q: 2, r: 0 }, { q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }].forEach((to, i) => { w.must({ type: "place", actor: PARTY[i], to }); s.entities[PARTY[i]].owner = w.ids.Pat; s.entities[PARTY[i]].ownerName = "Pat"; });
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => hex(k).q < 4), revealed: true });
  s.map.regions.push({ id: "room", name: "Room", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => hex(k).q >= 4), revealed: false });
  w.must({ type: "spawn", monster: "giant-frog", at: { q: 3, r: 0 }, name: "Frog" });
  const frog = byName(w, "Frog");
  s.entities.wizard.cond.grappled = { source: frog.id, holds: [{ by: frog.id, with: "bite", escape: 11, range: 5 }] };
};
// The goblin, unknown for where it stands (the room not revealed), not hidden by the DM.
const lurker = (who) => (w) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker" });
  const o = byName(w, "Lurker");
  o.pos = { q: 4, r: 0, z: 0 };
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete w.state.entities[o.id];
  else assert.ok(unknown(w.state, o) && !w.state.encounter?.order.some((x) => x.id === o.id), "the party does not know of it, and it is not in the fight");
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker" }); delete w.state.entities[byName(w, "Lurker").id]; };
const turnOf = (who) => (w) => { const id = who(w); for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id, "the turn"); };
const scenario = (who) => [{
  players: ["Pat"],
  setup,
  steps: [
    { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
    turnOf((w) => byName(w, "Frog").id),
    (w) => { w.before = w.raw.Pat.length; },
    { by: "dm", act: (w) => ({ type: "move", actor: byName(w, "Frog").id, to: hex("5,0") }) },
    (w) => { w.frogAt = key(byName(w, "Frog").pos); w.noted = told(w, NOTE); },
    ...(who === "alive" ? [] : [{ by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } }]),
  ],
}, { hide: lurker(who), plain: burn, at: 2 }];

const moves = (world, at) => world.raw.Pat.slice(at).flatMap((m) => m.events ?? []).filter((e) => e.type === "moved");
test("the frog drags the wizard toward a room, nobody on its way: the twin's control (the plain world burns the id)", () => {
  const res = twin(...scenario("nobody"));
  assert.equal(res.hidden.w.frogAt, "5,0", "with nobody there the frog goes all the way");
  assert.equal(res.hidden.w.noted + res.plain.w.noted, 0);
});
// A dead goblin is not in the way and the frog goes all the way, as with nobody there; the room's reveal shows its body, which it would wherever it lay in the room: every message up to the move is
// compared, then the moves.
test("the frog drags the wizard toward a room, a dead goblin on its way: the same walk as with none there, and the DM is told nothing", () => {
  const res = twinRun(...scenario("dead"));
  const at = res.plain.w.before;
  assert.equal(res.hidden.w.before, at);
  assert.ok(res.diffs.every((d) => d.index >= at), `nothing differs before the frog's move: ${describe(res.diffs)}`);
  assert.equal(res.hidden.w.frogAt, "5,0");
  assert.deepEqual(moves(res.hidden, at), moves(res.plain, at), "Pat is sent the same walk and drag");
  assert.equal(res.hidden.w.noted + res.plain.w.noted, 0);
});

test("the frog drags the wizard toward a room and steps onto a goblin nobody has seen (alive): the same bytes until the room shows it, and the DM alone is told of the shared space", () => {
  const res = twinRun(...scenario("alive"));
  const at = res.plain.w.before, a = res.plain.streams.Pat, b = res.hidden.streams.Pat;
  assert.equal(res.hidden.w.before, at);
  assert.equal(res.hidden.w.frogAt, "4,0", "the hidden case happened: the frog stands on the goblin's cell");
  assert.ok(!unknown(res.hidden.w.state, byName(res.hidden.w, "Lurker")), "and the room's reveal showed the goblin");
  assert.equal(res.diffs.length, 1, "Pat's stream differs once the room shows the goblin");
  assert.ok(res.diffs[0].index >= at, `nothing differs before the frog's move: ${describe(res.diffs)}`);
  for (let i = 0; i < at; i++) assert.equal(b[i].text, a[i].text);
  const mine = (world) => world.raw.Pat.slice(at).flatMap((m) => m.events ?? []);
  const there = mine(res.hidden), bare = mine(res.plain), shown = there.findIndex((e) => e.type === "joined");
  assert.ok(shown > 0 && there.slice(0, shown).some((e) => e.type === "region"), "the goblin joined the fight as the room was shown");
  assert.deepEqual(there.slice(0, shown), bare.slice(0, shown), "until then Pat is sent the same as with nobody there");
  assert.equal(res.hidden.w.noted, 1, "the DM is told of the shared space, once");
  assert.equal(res.plain.w.noted, 0);
  assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("did not know of"), "Pat is sent nothing of the note");
  assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("ended its move in the space"), "nor its words");
});
