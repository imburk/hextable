// #1501 (DEBT T260 (1)(2); the lead's ruling): moves asked beforehand plan as if the creatures players are not sent were not there, as the pattern since #1444 holds for the moves themselves.
// (1) A drag's step asked beforehand (`dragStep`, asked by `moveOptions` and movement.js `dragCheck`): a held creature the party does not know of that the pull brings into its view is judged with the set
//     the pull itself passes over (`passedOver`), so the grappler's ways are those of the table with nobody there; the DM is told where the held creature is left sharing a space.
// (2) A creature the party does not know of (`unknownTo`) lays its ways out as if the other creatures the party does not know of were not there (not its rider or mount, not what it holds); where it may
//     stop stays the real map's (the lead's refinement), so it ends in no other creature's space.
// The twins of both are in packages/server/test/twin-whole-move.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../src/ai.js";
import { apply, current, moveOptions } from "../src/engine.js";
import { unknownTo } from "../src/engine/world.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";
import { unknown } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const key = (h) => `${h.q},${h.r}`;
const hex = (k) => { const [q, r] = k.split(",").map(Number); return { q, r }; };
const turnOf = (s, id) => { for (let i = 0; i < 30 && current(s) !== id; i++) must(s, { type: "endTurn", actor: current(s) }); assert.equal(current(s), id); };
const PARTY = ["wizard", "fighter", "rogue", "cleric"];
const WHO = ["alive", "dead", "nobody"];

// Open grass with the party far to the west, all Pat's; a yard (revealed) west of column 4 and a room not revealed from column 4 on.
function field(party) {
  const s = newGame(5), lv = s.map.levels[0];
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  PARTY.forEach((id, i) => { must(s, { type: "place", actor: id, to: party[i] }); s.entities[id].owner = "pat"; });
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => hex(k).q < 4), revealed: true });
  s.map.regions.push({ id: "room", name: "Room", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => hex(k).q >= 4), revealed: false });
  return s;
}
// The creature players are not sent, a goblin of a side of its own put on `at` by hand. `who`: "alive", "dead", "nobody". `hid`: the DM hid it (else it is unknown only for where it stands).
function lurk(s, who, at, hid = true) {
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: -9, r: 0 }, name: "Lurker", ...(hid ? { hidden: true } : {}) });
  const l = byName(s, "Lurker");
  l.pos = { ...hex(at), z: 0 };
  l.side = "neutral";
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else assert.ok(unknown(s, l), "the party does not know of it");
}
const paths = (r, id) => r.events.filter((x) => x.type === "moved" && x.id === id).flatMap((x) => x.path.map(key));
const shared = (r) => r.events.filter((x) => x.type === "manual" && x.partial && /the space where Lurker stands/.test(x.text ?? ""));

// ---------- (1) a drag's step asked beforehand ----------
// A Giant Frog the party sees at 2,0 holds (10 ft) a goblin in the room at 4,0 and steps to 1,1: the goblin is pulled one step, to 3,0 (3,1 is rock). The creature players are not sent stands on 3,0.
function drag(who) {
  const s = field([{ q: -6, r: 0 }, { q: -6, r: -2 }, { q: -6, r: 2 }, { q: -6, r: 4 }]);
  s.map.levels[0].tiles["3,1"] = { t: "rock" };
  must(s, { type: "spawn", monster: "giant-frog", at: { q: 2, r: 0 }, name: "Frog" });
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 }, name: "Held" });
  const frog = byName(s, "Frog"), held = byName(s, "Held");
  held.cond.grappled = { source: frog.id, holds: [{ by: frog.id, with: "bite", escape: 11, range: 10 }] };
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
  s.map.regions.find((r) => r.id === "room").revealed = false;      // the DM's call shows a room whose foe it brings in (#1719); the drag is asked of a party that has not seen it
  turnOf(s, frog.id);
  lurk(s, who, "3,0");
  assert.ok(!unknown(s, frog) && unknown(s, held), "the party sees the frog and not the goblin it holds");
  const r = must(s, { type: "move", actor: frog.id, to: hex("1,1") });
  return { s, r, frog: byName(s, "Frog"), held: byName(s, "Held") };
}
for (const who of WHO) test(`a frog drags a goblin the party does not see out of a room onto a creature players are not sent (${who}): one step, as with nobody there (DEBT T260 (1))`, () => {
  const { s, r, frog, held } = drag(who);
  assert.deepEqual(paths(r, frog.id), ["1,1"], "the frog steps straight to 1,1: its ways were not laid round the creature");
  assert.equal(key(frog.pos), "1,1");
  assert.equal(key(held.pos), "3,0", "the goblin is pulled to 3,0");
  const n = shared(r);
  if (who !== "alive") return void assert.equal(n.length, 0);
  assert.equal(n.length, 1, "the DM is told once where the goblin was left");
  assert.match(n[0].text, /^Held, which Frog holds and drags, is in the space where Lurker stands/);
  assert.equal(viewEvents(r.events, s, PAT).filter((x) => x.type === "manual" && /Lurker/.test(x.text ?? "")).length, 0, "Pat is told nothing of it");
});

// ---------- (2) a creature the party does not know of ----------
// A goblin in the room at 6,0 that the party does not know of, walked by the DM toward the yard. The creature players are not sent stands on 4,0, on its straight way, unknown for where it stands.
function walker(who, to) {
  const s = field([{ q: -2, r: 3 }, { q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }]);
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Walker" });
  lurk(s, who, "4,0", false);
  const w = byName(s, "Walker");
  assert.ok(unknown(s, w), "the party does not know of the goblin in the room");
  const r = must(s, { type: "move", actor: w.id, to: hex(to) });
  return { s, r, w: byName(s, "Walker") };
}
for (const who of WHO) test(`a goblin the party does not know of walks out of a room past a creature players are not sent (${who}): straight on, as with nobody there (DEBT T260 (2))`, () => {
  const { r, w } = walker(who, "1,0");
  assert.deepEqual(paths(r, w.id), ["5,0", "4,0", "3,0", "2,0", "1,0"], "it was not turned aside in the room");
  // Since #1503 (DEBT T261 (3)) the DM is told that the walk went through the space of a creature hostile to the walker (`Lurker` is of a side of its own): that note alone, none of a shared space.
  // Until then this asked for no note at all.
  const n = shared(r);
  assert.equal(n.filter((x) => !/^Walker moved through the space where Lurker stands/.test(x.text)).length, 0, "it ended in nobody's space");
  assert.equal(n.length, who === "alive" ? 1 : 0);
});
// The lead's refinement (#1501): an unknown walker's ways are laid out past the others it does not know of, but where it may stop stays the real map's.
test("a goblin the party does not know of may pass through the cell of a creature players are not sent, but not stop there: the DM's move onto it is refused", () => {
  const { s, r, w } = walker("alive", "5,0");
  assert.ok(unknown(s, w), "still in the room");
  const ways = moveOptions(s, w);
  assert.equal(ways.get("3,0")?.cost, 10, "its ways pass straight through 4,0");
  assert.equal(ways.get("4,0")?.canStop, false, "the creature's cell is no place to stop");
  assert.equal(apply(s, { type: "move", actor: w.id, to: hex("4,0") }, DM).ok, false);
  assert.equal(shared(r).length, 0);
});
// A fight: the party's wizard at 2,0; `Goblin`, in the fight, put in the room at 6,0 and hid by the DM once the fight is on; the creature players are not sent hid by the DM on 3,0, the cell beside the wizard on the goblin's straight way.
function brain(who) {
  const s = field([{ q: 2, r: 0 }, { q: -6, r: -2 }, { q: -6, r: 2 }, { q: -6, r: 4 }]);
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 0, r: 3 }, name: "Goblin" });
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
  const g = byName(s, "Goblin");
  Object.assign(g, { pos: { q: 6, r: 0, z: 0 }, hidden: true });
  turnOf(s, g.id);
  lurk(s, who, "3,0");
  assert.ok(unknown(s, g), "the party does not know of the goblin");
  const events = [];
  for (let i = 0; i < 4 && current(s) === g.id; i++) { const a = aiStep(s, g.id); if (!a || a.type === "endTurn") break; events.push(...must(s, a).events); }
  return { s, g: byName(s, "Goblin"), events };
}
test("the brain of a goblin the party does not know of picks a stop it can take: not the cell of a creature players are not sent, no shared space, no note", () => {
  const none = brain("nobody"), a = brain("alive");
  assert.equal(key(none.g.pos), "3,0", "with nobody there it stops beside the wizard on 3,0");
  assert.notEqual(key(a.g.pos), "3,0", "with the creature there it stops elsewhere");
  assert.ok(!Object.values(a.s.entities).some((o) => o.id !== a.g.id && !o.dead && o.pos && key(o.pos) === key(a.g.pos)), "it shares no space");
  assert.equal(a.events.filter((x) => x.type === "manual" && /the space where/.test(x.text ?? "")).length, 0, "no note");
});
test("what a creature the party does not know of passes over is not itself or what it holds: only the other creatures the party does not know of", () => {
  const s = field([{ q: -2, r: 3 }, { q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }]);
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Walker" });
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 7, r: 0 }, name: "Held" });
  lurk(s, "alive", "5,2", false);
  const w = byName(s, "Walker"), held = byName(s, "Held"), l = byName(s, "Lurker");
  held.cond.grappled = { source: w.id, holds: [{ by: w.id, with: "grapple", escape: 11, range: 5 }] };
  assert.deepEqual([...unknownTo(s, w)], [l.id]);
  delete s.entities[l.id];
  assert.equal(unknownTo(s, w), null, "none left: nothing is passed over");
});
