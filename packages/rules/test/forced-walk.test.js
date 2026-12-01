// #1117: Command's Approach and Flee and Confusion's roll of 1 walk the creature at the start of its turn, by the ordinary walk.
// Built to docs/specs/rules-expansion.md, "Build notes: #1117, forced walks". Every test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { gridOf } from "../src/grid.js";
import { apart } from "../src/space.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const SPOTS = { wizard: [-6, 3], fighter: [-6, 0], rogue: [-6, -3], cleric: [0, 0] };
// Open grass with the party's cleric at the origin and the others well away (so none of them has the goblin in reach).
function field(grid = "hex", seed = 5) {
  const s = newGame(seed, { grid });
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, [q, r]] of Object.entries(SPOTS)) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2 };
  for (const id of ["wizard", "cleric"]) Object.assign(s.entities[id], { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.cleric.spells.push("command"); s.entities.wizard.spells.push("confusion");
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  return s;
}
const spawn = (s, monster, q, r) => { const e = s.entities[ok(apply(s, { type: "spawn", monster, at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 300; e.abil.wis = -20; return e; };
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
const turnOf = (s, id, events = []) => { for (let i = 0; i < 40 && current(s) !== id; i++) events.push(...ok(apply(s, { type: "endTurn", actor: current(s) }, DM)).events); assert.equal(current(s), id); return events; };
const at = (e) => ({ q: e.pos.q, r: e.pos.r });
const dist = (s, a, b) => apart(s, a, b) * 5;
// The goblin commanded with `word`, run to the start of its turn. Returns the events of the turn change.
function commanded(word, { grid, g: [gq, gr] = [4, 0], edit } = {}) {
  const s = field(grid), g = spawn(s, "goblin-warrior", gq, gr);
  edit?.(s, g);
  fight(s); turnOf(s, "cleric");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "command", target: g.id, choice: word }, DM));
  const events = turnOf(s, g.id);
  return { s, g, events };
}
const told = (events) => events.filter((e) => e.type === "manual" && e.name === "Command" && e.partial);

test("Command, Approach: it walks to within 5 feet of the caster along the shortest way, and its turn ends", () => {
  for (const grid of ["hex", "square"]) {
    const { s, g, events } = commanded("approach", { grid });
    assert.equal(dist(s, g, s.entities.cleric), 5, grid);
    assert.deepEqual([s.encounter.budget.move, s.encounter.budget.action, s.encounter.budget.bonus], [0, 0, 0], `${grid}: its turn ends`);
    const moved = events.filter((e) => e.type === "moved" && e.id === g.id);
    assert.equal(moved.length, 1, "one walk");
    assert.equal(moved[0].path.length, 3, "three steps of the four apart");
    assert.match(told(events).map((e) => e.text).join(" "), /toward Wren|toward .* within 5 feet of it, so its turn ends/);
  }
});

test("Command, Approach: short of 5 feet it keeps its action; the walk is as far as its Speed goes", () => {
  const { s, g, events } = commanded("approach", { g: [11, 0] });
  assert.equal(dist(s, g, s.entities.cleric), 11 * 5 - 30, "30 feet of Speed");
  assert.equal(s.encounter.budget.move, 0);
  assert.equal(s.encounter.budget.action, 1, "the SRD ends its turn only within 5 feet");
  assert.match(told(events).map((e) => e.text).join(" "), /keeps its action/);
});

test("Command, Approach: it walks round what is in the way, by the ordinary walk (no ground to stand on is no way through)", () => {
  const holes = [[2, 0], [3, 0], [2, 1], [3, -1]];
  const { s, g } = commanded("approach", { edit: (s2) => { for (const [q, r] of holes) delete s2.map.levels[0].tiles[`${q},${r}`]; } });
  assert.equal(dist(s, g, s.entities.cleric), 5);
  assert.ok(!holes.some(([q, r]) => g.pos.q === q && g.pos.r === r));
});

test("Command, Approach: leaving an enemy's reach provokes an Opportunity Attack, as any walk does", () => {
  const { s, g, events } = commanded("approach", { g: [-5, 0], edit: (s2) => { s2.entities.fighter.pos = { q: -6, r: 0, z: 0 }; } });
  // The goblin starts beside the fighter and the caster is across the field: whichever way round, it leaves the fighter's reach.
  assert.ok(events.some((e) => e.type === "reaction" && e.id === "fighter" && e.name === "Opportunity Attack"), JSON.stringify(events.map((e) => e.type)));
  assert.ok(events.findIndex((e) => e.type === "reaction") < events.findIndex((e) => e.type === "moved"), "it is attacked as it leaves");
  assert.ok(dist(s, g, s.entities.cleric) < 25);
});

test("Command, Flee: it Dashes and walks as far from the caster as its movement goes, and its turn ends", () => {
  for (const grid of ["hex", "square"]) {
    const { s, g, events } = commanded("flee", { grid, g: [3, 0] });
    assert.ok(dist(s, g, s.entities.cleric) >= 60, `${grid}: 15 feet away, then 30 feet and a Dash's 30 more, held in by the arena's 60 feet (${dist(s, g, s.entities.cleric)})`);
    assert.ok(Math.max(...[g.pos.q, g.pos.r].map(Math.abs)) <= 12, "inside the arena");
    assert.equal(s.encounter.budget.dashes, 1);
    assert.deepEqual([s.encounter.budget.move, s.encounter.budget.action, s.encounter.budget.bonus], [0, 0, 0]);
    assert.ok(events.some((e) => e.type === "std" && e.id === g.id && e.action === "Dash"));
    assert.match(told(events).map((e) => e.text).join(" "), /Dashed and moved/);
  }
});

test("Command, Flee: the same game replays to the same state", () => {
  const a = commanded("flee").s, b = commanded("flee").s;
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test("Command works on a player's character too: Flee walks the fighter away from the cleric", () => {
  const s = field();
  s.entities.fighter.abil.wis = -20; s.entities.fighter.saveBonus = { wis: -20 };
  s.entities.fighter.pos = { q: 2, r: 0, z: 0 };
  spawn(s, "goblin-warrior", 8, -8);                             // a fight needs a foe
  fight(s); turnOf(s, "cleric");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "command", target: "fighter", choice: "flee" }, DM));
  const was = dist(s, s.entities.fighter, s.entities.cleric);
  turnOf(s, "fighter");
  assert.ok(dist(s, s.entities.fighter, s.entities.cleric) > was);
  assert.equal(s.encounter.budget.action, 0);
});

// ---------- Confusion ----------
// The wizard casts Confusion on a goblin; the seed is searched until its d10 is 1 and its d4 is `way`.
function confusedWalking(way, { grid, g = [0, 0], edit } = {}) {
  for (let seed = 1; seed < 4000; seed++) {
    const s = field(grid, 5);
    s.entities.wizard.pos = { q: -6, r: 6, z: 0 }; s.entities.cleric.pos = { q: -7, r: 3, z: 0 }; s.entities.fighter.pos = { q: 0, r: -10, z: 0 };
    const sk = spawn(s, "goblin-warrior", g[0], g[1]);
    edit?.(s, sk);
    fight(s); turnOf(s, "wizard");
    ok(apply(s, { type: "cast", actor: "wizard", spell: "confusion", hex: { q: g[0], r: g[1] }, slot: 4 }, DM));
    s.rng = seed;
    const events = [];
    try { turnOf(s, sk.id, events); } catch { continue; }
    const m = events.find((e) => e.type === "manual" && e.partial && /rolled 1 on the d10/.test(e.text));
    if (m && new RegExp(`move ${way}\\b`).test(m.text)) return { s, sk, events, text: m.text };
  }
  assert.fail(`no seed rolled a 1 and ${way}`);
}
const start = (sk) => ({ q: sk.pos.q, r: sk.pos.r });

test("Confusion, 1: on squares each of the four directions is a straight line for its whole movement (30 feet: 6 squares)", () => {
  for (const [way, d] of Object.entries({ north: [0, -6], east: [6, 0], south: [0, 6], west: [-6, 0] })) {
    const { s, sk } = confusedWalking(way, { grid: "square" });
    assert.deepEqual(at(sk), { q: d[0], r: d[1] }, way);
    assert.deepEqual([s.encounter.budget.move, s.encounter.budget.action, s.encounter.budget.bonus], [0, 0, 0]);
  }
});

test("Confusion, 1: on hexes east and west are the row; north and south alternate the two hexes that lean that way, so it keeps to its column", () => {
  const want = { north: { q: 3, r: -6 }, east: { q: 6, r: 0 }, south: { q: -3, r: 6 }, west: { q: -6, r: 0 } };
  for (const way of Object.keys(want)) {
    const { s, sk, events } = confusedWalking(way);
    assert.deepEqual(at(sk), want[way], way);
    assert.equal(events.filter((e) => e.type === "moved" && e.id === sk.id).length, 1, "one walk to the players");
    assert.match(events.find((e) => /rolled 1 on the d10/.test(e.text ?? "")).text, /The engine walked it 6 steps \(30 ft\)/);
    assert.equal(s.encounter.budget.move, 0);
  }
});

test("Confusion, 1: a creature in the way stops it; a wall of the map's edge too", () => {
  const blocked = confusedWalking("east", { edit: (s) => { spawn(s, "wolf", 3, 0); } });
  assert.deepEqual(at(blocked.sk), { q: 2, r: 0 });
  const edge = confusedWalking("west", { g: [-11, 0], grid: "square", edit: (s) => { for (let r = -11; r <= 11; r++) delete s.map.levels[0].tiles[`-13,${r}`]; delete s.map.levels[0].tiles["-12,0"]; } });
  assert.deepEqual(at(edge.sk), { q: -11, r: 0 }, "no ground to the west: it does not move, and the DM is told it went no distance");
  assert.match(edge.text, /no distance/);
});

test("Confusion, 1: the same dice give the same walk", () => {
  const a = confusedWalking("south"), b = confusedWalking("south");
  assert.equal(JSON.stringify(a.s), JSON.stringify(b.s));
  assert.ok(gridOf(a.s.map).kind === "hex" && start(a.sk).r === 6);
});

// ---------- what the party may know ----------
test("a party creature's forced walk is laid out on what the party knows: it does not bend round a creature the party cannot see, it stops short of it, as `move` does", () => {
  const s = field();
  ok(apply(s, { type: "setting", key: "sight", value: "light" }, DM));
  const lurker = spawn(s, "goblin-warrior", 4, 0);
  ok(apply(s, { type: "condition", actor: lurker.id, condition: "invisible" }, DM));
  const f = s.entities.fighter;
  f.abil.wis = -20; f.saveBonus = { wis: -20 };
  f.pos = { q: 9, r: 0, z: 0 };
  spawn(s, "goblin-warrior", 10, -9);                                 // a foe the party knows of keeps the fight going
  fight(s);
  const ev = turnOf(s, "cleric");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "command", target: "fighter", choice: "approach" }, DM));
  turnOf(s, "fighter", ev);
  assert.deepEqual(at(f), { q: 5, r: 0 }, "straight on, and short of the creature in its way");
  assert.ok(s.encounter.budget.action > 0, "not within 5 feet of the caster: it keeps its action");
});

test("a forced walk that provokes an Opportunity Attack its owner is asked about waits for the answer, and then is walked (the turn change is the action that waits)", () => {
  const PAT = { role: "player", userId: "pat" };
  const s = field(), g = spawn(s, "goblin-warrior", -5, 0);
  ok(apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT));
  s.entities.fighter.pos = { q: -6, r: 0, z: 0 };
  ok(apply(s, { type: "reactions", actor: "fighter", set: { "opportunity-attack": "ask" } }, PAT));
  fight(s); turnOf(s, "cleric");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "command", target: g.id, choice: "approach" }, DM));
  let asked = null;
  for (let i = 0; i < 40 && !asked && current(s) !== g.id; i++) { const r = ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); if (r.events.some((e) => e.type === "reactionAsked")) asked = r; }
  assert.ok(asked, "its owner is asked");
  assert.deepEqual(at(s.entities[g.id]), { q: -5, r: 0 }, "nothing has moved while the question waits");
  const done = ok(apply(s, { type: "react", prompt: s.pending.n, take: "opportunity-attack" }, PAT));
  assert.ok(done.events.some((e) => e.type === "attack" && e.actor === "fighter"), "the Opportunity Attack was made");
  assert.deepEqual(at(s.entities[g.id]), { q: -1, r: 0 }, "and it walked on, to beside the caster");
  assert.equal(current(s), g.id);
});

test("Command, Approach: a creature already within 5 feet does not move, keeps its action, and the DM is told that (not that its turn ends)", () => {
  const { s, g, events } = commanded("approach", { g: [1, 0] });
  assert.deepEqual(at(g), { q: 1, r: 0 });
  assert.ok(s.encounter.budget.action > 0 && s.encounter.budget.move > 0);
  const text = told(events).map((e) => e.text).join(" ");
  assert.match(text, /already within 5 feet/);
  assert.doesNotMatch(text, /walked 0|turn ends/);
});

test("Command, Flee: a creature with no Speed cannot be walked, but it has spent its turn trying; the DM is told", () => {
  const { s, events } = commanded("flee", { edit: (s2, g) => { g.cond.grappled = {}; g.speed = { walk: 0 }; } });
  assert.deepEqual([s.encounter.budget.move, s.encounter.budget.action], [0, 0]);
  assert.match(told(events).map((e) => e.text).join(" "), /DM moves it/);
});
