// #2231: a push that moves a creature is said in the log, with how far, to whoever may see that creature; and a rider and mount that set out together arrive still mounted (DEBT T422).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";
import { indexOf, nodeMapOf } from "../src/worldpack.js";
import { riverPack } from "./fixtures/world-pack.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" }, PARTY = ["fighter", "rogue", "cleric", "wizard"];
const ok = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, `${a.type}: ${r.error}`); return r.events; };
const lines = (events) => events.filter((x) => x.type === "note" && /pushed|pulled/.test(x.text)).map((x) => x.text);

// Open grass, the wizard at 0,0, a goblin at 2,0 that cannot make the save: Thunderwave pushes it 10 feet.
function wave({ unseen = false, rock = [] } = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const tiles = s.map.levels[0].tiles;
  for (const k of Object.keys(tiles)) tiles[k] = { t: "grass" };
  for (const k of rock) tiles[k] = { t: "rock" };
  s.map.walls = []; s.map.objects = [];
  ok(s, { type: "setting", key: "autoEngage", value: false });
  ok(s, { type: "setting", key: "sight", value: "light" });
  [["wizard", 0, 0], ["fighter", -6, 0], ["rogue", -6, 2], ["cleric", -6, 4]].forEach(([id, q, r]) => ok(s, { type: "place", actor: id, to: { q, r } }));
  Object.assign(s.entities.wizard, { slots: { 1: 4 }, slotsMax: { 1: 4 }, owner: "pat" });
  s.entities.wizard.spells.push("thunderwave");
  const g = s.entities[ok(s, { type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Foe" }).find((e) => e.type === "spawned").id];
  g.hp = g.maxHp = 200; g.saveBonus = { con: -40 };
  if (unseen) ok(s, { type: "condition", actor: g.id, condition: "invisible" });
  ok(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
  for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(s, { type: "endTurn", actor: current(s) });
  const events = ok(s, { type: "cast", actor: "wizard", spell: "thunderwave", hex: { q: 1, r: 0 } });
  return { s, g, events, told: viewEvents(events, s, PAT) };
}

test("a push is one line naming who is pushed and how far, to the DM and to a player who sees the creature", () => {
  const { events, told } = wave();
  assert.deepEqual(lines(events), ["Foe is pushed 10 ft."]);
  assert.deepEqual(lines(told), ["Foe is pushed 10 ft."]);
});

test("a push cut short keeps its one line that says why", () => {
  const { events } = wave({ rock: ["4,0", "4,-1", "3,1"] });
  assert.equal(lines(events).length, 1);
  assert.match(lines(events)[0], /^Foe is pushed only 5 of 10 ft: /);
});

test("a push of a creature the party does not know of gives a player no line", () => {
  const { events, told } = wave({ unseen: true });
  assert.deepEqual(lines(events), ["Foe is pushed 10 ft."]);
  assert.deepEqual(lines(told), []);
  assert.ok(!JSON.stringify(told).includes("Foe"));
});

// The river country, the party at the keep, the fighter on a warhorse of the party's beside it.
function mounted() {
  const pack = riverPack();
  pack.tables[0].rows = [{ range: [1, 20] }];
  const s = newGame(5);
  s.world = indexOf(pack); s.place = null; s.parked = {}; s.journey = null;
  const dm = { ...DM, nodeMap: (id) => nodeMapOf(s, id, pack) };
  const run = (a) => ok(s, a, dm);
  run({ type: "loadMap", node: "keep", map: pack.maps["keep-map"] });
  const f = s.entities.fighter;
  let horse = null;
  for (const [dq, dr] of [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1], [2, 0], [-2, 0], [0, 2], [0, -2]]) {
    const r = apply(s, { type: "spawn", monster: "warhorse", at: { q: f.pos.q + dq, r: f.pos.r + dr } }, dm);
    if (!r.ok) continue;
    const id = r.events.find((e) => e.type === "spawned").id;
    s.entities[id].side = "party";
    if (apply(s, { type: "mount", actor: "fighter", mount: id }, dm).ok) { horse = id; break; }
    run({ type: "remove", actor: id });
  }
  assert.ok(horse, "the fighter found a horse to mount");
  return { s, run, horse };
}
const stillRiding = (s, horse, events) => {
  assert.equal(s.entities.fighter.riding?.on, horse);
  assert.equal(s.entities[horse].rider, "fighter");
  assert.deepEqual(s.entities.fighter.pos, s.entities[horse].pos);
  assert.ok(!events.some((e) => e.type === "dismounted" || e.name === "Mounted combat"));
};

test("a rider and mount that set out on a journey are still mounted on the road, and at its end", () => {
  const { s, run, horse } = mounted();
  stillRiding(s, horse, run({ type: "journey", route: "road" }));
  stillRiding(s, horse, run({ type: "journeyEnd", arrive: "now" }));
  assert.equal(s.place, "port");
  const spots = PARTY.filter((id) => id !== "fighter").concat(horse).map((id) => `${s.entities[id].pos.q},${s.entities[id].pos.r}`);
  assert.equal(new Set(spots).size, spots.length, "everyone else has a cell of their own");
});

test("a rider and mount the DM places at another place arrive still mounted", () => {
  const { s, run, horse } = mounted();
  run({ type: "journey", route: "road" });
  run({ type: "journeyEnd", arrive: "now" });
  stillRiding(s, horse, run({ type: "loadMap", node: "keep" }));
  const events = run({ type: "place", who: [...PARTY, horse], node: "port" });
  assert.equal(s.parked.port.entities.fighter.riding?.on, horse);
  assert.deepEqual(s.parked.port.entities.fighter.pos, s.parked.port.entities[horse].pos);
  assert.ok(!events.some((e) => e.type === "dismounted"));
});

test("a grappler's drag writes no pull line of its own", () => {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  ok(s, { type: "setting", key: "autoEngage", value: false });
  [["fighter", 0, 0], ["rogue", -6, 2], ["cleric", -6, 4], ["wizard", -6, 0]].forEach(([id, q, r]) => ok(s, { type: "place", actor: id, to: { q, r } }));
  const g = s.entities[ok(s, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 } }).find((e) => e.type === "spawned").id];
  g.cond.grappled = { holds: [{ by: "fighter", with: "hand", escape: 10, range: 5 }] };
  const events = ok(s, { type: "move", actor: "fighter", to: { q: -2, r: 0 } });
  assert.ok(events.some((e) => e.type === "moved" && e.id === g.id && e.forced), "it was dragged");
  assert.deepEqual(lines(events), []);
});
