// Gust of Wind disperses gas clouds (#1398; docs/specs/rules-expansion.md, "Build notes: Gust of Wind disperses gas clouds (#1398)"). SRD 5.2.1, Gust of Wind: "The gust disperses gas or vapor"; Fog Cloud,
// Stinking Cloud, Cloudkill and Incendiary Cloud each last "until a strong wind (such as the one created by Gust of Wind) disperses it". A cloud (`terrain.gas`) ends, whole, when a cell of a Line that says
// `terrain.disperses: "gas"` is a cell of its area: at the Gust's cast, when the Line turns, when it goes with its caster, when the cloud moves into it, and when a cloud is cast onto it. Every test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { concentrating, effectsOf } from "../src/durations.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";
import { obscuredAt } from "../src/terrain.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const lint = (def) => lintEntry("spells", def, { strict: false });
const CLOUDS = ["fog-cloud", "stinking-cloud", "cloudkill", "incendiary-cloud"];

function field(grid) {
  const tiles = {};
  for (let q = -16; q <= 20; q++) for (let r = -16; r <= 16; r++) tiles[`${q},${r}`] = { t: "grass" };
  return newMap({ id: "field", name: "Field", ...(grid ? { grid } : {}), starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }] });
}
const turnOf = (s, id) => { for (let i = 0; i < 60 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
// The wizard at (0,0) holds Gust of Wind; the cleric, far to the south-west, the clouds, Moonbeam and Wind Wall; the fighter and the rogue a Concentration each. A goblin far away keeps the fight going. Nobody is hurt by anything here.
function yard({ grid, seed = 7 } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (!["wizard", "cleric", "fighter", "rogue"].includes(id)) delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: field(grid) }, DM));
  s.settings.autoEngage = false;
  const slots = () => ({ slots: { 1: 9, 2: 9, 3: 9, 5: 9, 8: 9 }, slotsMax: { 1: 9, 2: 9, 3: 9, 5: 9, 8: 9 }, hp: 9000, maxHp: 9000 });
  Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: 0 }, ...slots() });
  Object.assign(s.entities.cleric, { pos: { q: -6, r: 12, z: 0 }, ...slots() });
  Object.assign(s.entities.fighter, { pos: { q: -8, r: 12, z: 0 }, ...slots() });
  Object.assign(s.entities.rogue, { pos: { q: -10, r: 12, z: 0 }, ...slots() });
  s.entities.wizard.spells.push("gust-of-wind");
  for (const id of ["cleric", "fighter", "rogue"]) (s.entities[id].spells ??= []).push(...CLOUDS, "moonbeam", "wind-wall", "thunderwave");
  const gid = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 18, r: -14 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[gid], { hp: 5000, maxHp: 5000 });
  ok(apply(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 16 }, DM));
  return { s, gid };
}
const SLOT = { "fog-cloud": 1, "stinking-cloud": 3, cloudkill: 5, "incendiary-cloud": 8, moonbeam: 2, "wind-wall": 3 };
// `who` casts a cloud (or Moonbeam) centred on `at`; hands back the cast's result and the effect.
function cloud(s, spell, at, who = "cleric") {
  turnOf(s, who);
  const r = ok(apply(s, { type: "cast", actor: who, spell, slot: SLOT[spell], hex: at }, DM));
  return { r, fx: effectsOf(s).find((x) => x.spell === spell && x.source === who) };
}
const gust = (s, hex = { q: 1, r: 0 }) => { turnOf(s, "wizard"); return ok(apply(s, { type: "cast", actor: "wizard", spell: "gust-of-wind", slot: 2, hex }, DM)); };
const line = (s) => effectsOf(s).find((x) => x.spell === "gust-of-wind");
const lasts = (s, fx) => effectsOf(s).includes(fx);
const overlap = (s, fx) => fx.terrain.hexes.some((k) => line(s).zone.hexes.includes(k));
const ends = (events, fx) => events.filter((e) => e.type === "effectEnd" && e.fx === fx.id);
const at = (q, r) => ({ q, r, z: 0 });

test("the data: Gust of Wind says it disperses gas, lints and reads; no other spell says so (Wind Wall keeps gas at bay and disperses nothing); the linter takes the key only as \"gas\", on a lasting Line, not on a cloud", () => {
  const d = SPELLS["gust-of-wind"].def;
  assert.equal(d.terrain.disperses, "gas");
  assert.deepEqual(lint(d), []);
  const read = readEntry("spells", d, { pack: "t" });
  assert.deepEqual(read.problems, []);
  assert.match(read.lines.map((l) => l.text ?? l).join("\n"), /strong wind that disperses gas/);
  assert.deepEqual(Object.values(SPELLS).filter((sp) => sp.def.terrain?.disperses !== undefined).map((sp) => sp.id), ["gust-of-wind"]);
  assert.equal(SPELLS["wind-wall"].def.terrain?.disperses, undefined);
  for (const id of CLOUDS) { assert.equal(SPELLS[id].def.terrain.gas, true, id); assert.deepEqual(lint(SPELLS[id].def), [], id); }
  const no = (base, change, why) => { const x = structuredClone(SPELLS[base].def); change(x); assert.ok(lint(x).some((m) => /terrain\.disperses/.test(m)), `${why}: ${JSON.stringify(lint(x))}`); };
  no("gust-of-wind", (x) => { x.terrain.disperses = true; }, "not \"gas\"");
  no("gust-of-wind", (x) => { x.terrain.disperses = "fog"; }, "another word");
  no("gust-of-wind", (x) => { x.duration = "instant"; x.concentration = false; }, "instant");
  no("fog-cloud", (x) => { x.terrain.disperses = "gas"; }, "on a cloud, a sphere");
  // The texts no longer leave Gust's dispersal to the DM; the flames stay the DM's.
  assert.match(d.text, /ends a cloud of gas or fog the line overlaps/);
  assert.match(d.text, /The DM handles the flames/);
  for (const id of CLOUDS) assert.match(SPELLS[id].def.text, /The engine ends it when a Gust of Wind's Line overlaps it/, id);
});

test("Gust of Wind cast with its Line over a Fog Cloud: the cloud ends, its caster concentrates on nothing, the obscurement is gone, and one event says Gust of Wind dispersed it", () => {
  const { s } = yard();
  const { fx } = cloud(s, "fog-cloud", { q: 6, r: 0 });
  assert.equal(obscuredAt(s, at(6, 0)), "heavy");
  assert.deepEqual(concentrating(s, "cleric").map((x) => x.spell), ["fog-cloud"]);
  const r = gust(s);
  assert.ok(!lasts(s, fx), "the cloud is gone");
  assert.deepEqual(concentrating(s, "cleric"), [], "its caster's Concentration is released");
  assert.equal(obscuredAt(s, at(6, 0)), null);
  assert.equal(obscuredAt(s, at(6, 3)), null, "the whole cloud, not only the cells in the Line");
  const e = ends(r.events, fx);
  assert.equal(e.length, 1);
  assert.equal(e[0].why, "Gust of Wind dispersed it");
  assert.equal(e[0].name, "Fog Cloud");
  assert.ok(lasts(s, line(s)), "the Gust goes on");
  assert.deepEqual(concentrating(s, "wizard").map((x) => x.spell), ["gust-of-wind"]);
});

test("a partial overlap disperses the whole cloud; a Line that misses the cloud leaves it", () => {
  const { s } = yard();
  // Centred four spaces off the Line's row: only the cloud's rim reaches the Line.
  const rim = cloud(s, "fog-cloud", { q: 6, r: 4 }).fx;
  const far = cloud(s, "stinking-cloud", { q: 4, r: 9 }, "fighter").fx;
  assert.ok(!rim.terrain.hexes.includes("6,-1") && rim.terrain.hexes.includes("6,0"));
  const r = gust(s);
  assert.ok(overlap(s, { terrain: { hexes: ["6,0"] } }), "the Line runs through (6,0)");
  assert.ok(!lasts(s, rim), "the rim was in the Line");
  assert.ok(lasts(s, far) && !overlap(s, far), "the cloud the Line misses stays");
  assert.equal(obscuredAt(s, at(4, 9)), "heavy");
  assert.deepEqual(concentrating(s, "fighter").map((x) => x.spell), ["stinking-cloud"]);
  assert.equal(r.events.filter((e) => e.type === "effectEnd").length, 1);
});

test("turning the Line onto a Stinking Cloud ends it; a refused turn changes nothing", () => {
  const { s } = yard();
  const { fx } = cloud(s, "stinking-cloud", { q: 0, r: 7 });
  gust(s);
  assert.ok(lasts(s, fx) && !overlap(s, fx));
  // On the turn of the cast the Bonus Action is refused: nothing changes, the cloud stays.
  const before = JSON.stringify(s);
  const no = apply(s, { type: "again", actor: "wizard", effect: line(s).id, hex: { q: 0, r: 1 } }, DM);
  assert.equal(no.ok, false);
  assert.equal(JSON.stringify(s), before, "a refused action changes nothing");
  assert.ok(lasts(s, fx));
  ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
  turnOf(s, "wizard");
  assert.ok(lasts(s, fx), "a round on, still there");
  const r = ok(apply(s, { type: "again", actor: "wizard", effect: line(s).id, hex: { q: 0, r: 1 } }, DM));
  assert.ok(!lasts(s, fx), "the turned Line dispersed it");
  assert.equal(ends(r.events, fx)[0].why, "Gust of Wind dispersed it");
  assert.deepEqual(concentrating(s, "cleric"), []);
});

test("the caster steps so that the Line sweeps a cloud: it ends; so does one the Line is laid onto when the DM places the caster", () => {
  const { s } = yard();
  // Rows 6 to 14 hold the cloud; the Line runs east along the wizard's row.
  const { fx } = cloud(s, "fog-cloud", { q: 4, r: 8 });
  gust(s);
  assert.ok(lasts(s, fx));
  ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
  turnOf(s, "wizard");
  const r = ok(apply(s, { type: "move", actor: "wizard", to: { q: 0, r: 4 } }, DM));
  assert.ok(!lasts(s, fx), "the Line swept it");
  assert.equal(ends(r.events, fx).length, 1);
  assert.equal(ends(r.events, fx)[0].why, "Gust of Wind dispersed it");
  // The DM placing the caster: the Line goes with it, onto a second cloud.
  const two = cloud(s, "fog-cloud", { q: 6, r: -8 }).fx;
  assert.ok(lasts(s, two));
  const p = ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: -7 } }, DM));
  assert.ok(!lasts(s, two));
  assert.equal(ends(p.events, two).length, 1);
});

test("Cloudkill drifting into a standing Line ends; Incendiary Cloud moved into it by its caster ends; a cloud cast onto a standing Line is dispersed at once", () => {
  const { s } = yard();
  gust(s);
  // The cleric stands south of the Line; its Cloudkill is laid just short of the Line and drifts north, away from it, at the start of its turn.
  s.entities.cleric.pos = at(6, 12);
  const { fx } = cloud(s, "cloudkill", { q: 6, r: 6 });
  assert.ok(lasts(s, fx) && !overlap(s, fx), "laid clear of the Line");
  ok(apply(s, { type: "endTurn", actor: "cleric" }, DM));
  let evs = [];
  for (let i = 0; i < 60 && current(s) !== "cleric"; i++) evs.push(...ok(apply(s, { type: "endTurn", actor: current(s) }, DM)).events);
  assert.ok(!lasts(s, fx), "it drifted into the Line");
  assert.equal(ends(evs, fx).length, 1);
  assert.equal(ends(evs, fx)[0].why, "Gust of Wind dispersed it");
  assert.deepEqual(concentrating(s, "cleric"), []);
  // Incendiary Cloud: the fighter chooses its move, into the Line.
  s.entities.fighter.pos = at(10, 12);
  const inc = cloud(s, "incendiary-cloud", { q: 10, r: 6 }, "fighter").fx;
  assert.ok(lasts(s, inc) && !overlap(s, inc));
  ok(apply(s, { type: "endTurn", actor: "fighter" }, DM));
  turnOf(s, "fighter");
  assert.ok(lasts(s, inc) && inc.zone.due, "its move is due");
  const m = ok(apply(s, { type: "moveZone", actor: "fighter", effect: inc.id, to: { q: 10, r: 4 }, drift: true }, DM));
  assert.ok(!lasts(s, inc));
  assert.equal(ends(m.events, inc).length, 1);
  // A cloud cast onto the Line.
  const c = cloud(s, "fog-cloud", { q: 5, r: 0 });
  assert.equal(c.fx, undefined, "it did not last");
  assert.equal(c.r.events.filter((e) => e.type === "effectEnd" && e.name === "Fog Cloud" && e.why === "Gust of Wind dispersed it").length, 1);
  assert.equal(s.entities.cleric.slots[1], 8, "the slot is spent");
  assert.deepEqual(concentrating(s, "cleric"), []);
});

test("Wind Wall is not dispersed and disperses nothing; Moonbeam, which is no gas, is left alone by the Line", () => {
  const { s } = yard();
  // A wall of wind through a Fog Cloud: the cloud stays (kept at bay there, #1364), and the Gust's Line over the wall leaves the wall.
  const fog = cloud(s, "fog-cloud", { q: -8, r: -6 }).fx;
  turnOf(s, "fighter");
  s.entities.fighter.pos = at(-8, 2);
  ok(apply(s, { type: "cast", actor: "fighter", spell: "wind-wall", slot: 3, path: Array.from({ length: 10 }, (_, i) => ({ q: -8, r: i - 9 })) }, DM));
  const wall = effectsOf(s).find((x) => x.spell === "wind-wall");
  assert.ok(wall.zone.hexes.some((k) => fog.terrain.hexes.includes(k)), "the wall stands in the fog");
  assert.ok(lasts(s, fog), "a wall of wind does not disperse it");
  const moon = cloud(s, "moonbeam", { q: 5, r: 0 }, "rogue").fx;
  assert.ok(lasts(s, fog) && lasts(s, wall));
  const r = gust(s);
  assert.ok(line(s).zone.hexes.includes("5,0"));
  assert.ok(lasts(s, moon), "Moonbeam is no gas");
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -8, r: 6 } }, DM));
  ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
  turnOf(s, "wizard");
  ok(apply(s, { type: "again", actor: "wizard", effect: line(s).id, hex: { q: -8, r: 5 } }, DM));      // north, along the wall and into the fog
  assert.ok(line(s).zone.hexes.some((k) => wall.zone.hexes.includes(k)), "the Line runs over the wall");
  assert.ok(lasts(s, wall), "the wall is not dispersed");
  assert.ok(!lasts(s, fog), "the fog it reaches is");
  assert.equal(r.events.filter((e) => e.type === "effectEnd").length, 0);
});

test("on squares as on hexes: the Line over a cloud ends it, a Line that misses leaves it", () => {
  const { s } = yard({ grid: "square" });
  const hit = cloud(s, "stinking-cloud", { q: 6, r: 1 }).fx;
  const miss = cloud(s, "fog-cloud", { q: 4, r: 10 }, "fighter").fx;
  const r = gust(s);
  assert.ok(!lasts(s, hit));
  assert.ok(lasts(s, miss) && !overlap(s, miss));
  assert.equal(ends(r.events, hit)[0].why, "Gust of Wind dispersed it");
  assert.equal(obscuredAt(s, at(6, 1)), null);
  assert.equal(obscuredAt(s, at(4, 10)), "heavy");
});

test("a hidden caster's Line: the engine does not disperse by where it went (the players were not shown that Line), the DM is told once which clouds are theirs to end; a cloud that drifts into the Line as shown is dispersed, by \"a strong wind\", and the DM told", () => {
  const { s, gid } = yard();
  gust(s);
  const L = line(s), gh = s.entities[gid];
  // The Line is handed to the goblin, which is then hidden (as test/gust-follows.test.js does: a foe the party does not know of that holds a Gust of Wind).
  gh.pos = at(0, -3); L.source = gid; L.line.at = { ...gh.pos }; L.line.dir = { q: 1, r: 0 };
  ok(apply(s, { type: "place", actor: gid, to: { q: 0, r: -4 } }, DM));
  ok(apply(s, { type: "place", actor: gid, to: { q: 0, r: -3 } }, DM));
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -10, r: -10 } }, DM));
  gh.hidden = true;
  const shown = [...L.zone.hexes];
  assert.ok(shown.includes("5,-3"));
  s.entities.cleric.pos = at(6, 16);
  const { fx } = cloud(s, "cloudkill", { q: 6, r: 9 });
  assert.ok(lasts(s, fx));
  // The hidden caster walks to where its Line would run through the cloud: nothing is dispersed, the Line stays, the DM is told once.
  const ev = ok(apply(s, { type: "place", actor: gid, to: { q: 0, r: 8 } }, DM)).events;
  assert.deepEqual(L.zone.hexes, shown);
  assert.ok(lasts(s, fx), "the engine does not end it by a Line the players were not shown");
  assert.ok(!ev.some((e) => e.type === "effectEnd"));
  const told = (list) => list.filter((e) => e.type === "manual" && e.partial && /The DM ends by hand/.test(e.text) && /Cloudkill/.test(e.text));
  assert.equal(told(ev).length, 1, "the DM is told the gas is theirs");
  assert.equal(told(ok(apply(s, { type: "place", actor: gid, to: { q: 0, r: 8 } }, DM)).events).length, 0, "once for the place");
  // Back out of the way; the Line as shown still runs along row -3, and nothing reaches it yet.
  ok(apply(s, { type: "place", actor: gid, to: { q: 0, r: -6 } }, DM));
  assert.ok(lasts(s, fx));
  // The cloud's caster stands south of it: each of its turns the cloud drifts 10 feet north, and in time into the Line as the players were shown it.
  let evs = [];
  for (let i = 0; i < 400 && lasts(s, fx); i++) evs = ok(apply(s, { type: "endTurn", actor: current(s) }, DM)).events;
  assert.ok(!lasts(s, fx), "it drifted into the Line as shown");
  assert.equal(ends(evs, fx)[0].why, "a strong wind dispersed it", "the reason names no spell of a caster the party does not know of");
  assert.ok(evs.some((e) => e.type === "manual" && e.partial && /judged on the Line as the players were last shown it/.test(e.text)), "and the DM is told it was the old Line");
});
