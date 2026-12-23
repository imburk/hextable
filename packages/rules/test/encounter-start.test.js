// #2078 (KT51 finding 5, KT52's small thing): a fight started from a staged encounter's card is that encounter's: its own creatures and those of its room join, with the party; the creatures of the
// next room (another encounter, staged or not fought) are left as they were, are not named to the DM, and do not hold the fight open or fill the "Fight won" note; one whose room the party comes to see during the
// fight does not join by that, it is offered to the DM. Its own hidden ones are shown as every call shows them (hidden-information.md section 5; the card says so first). And (KT53) the party members of the fight are
// those on its rooms' levels: one on another level is not pulled in.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";
import { standingOut } from "../src/engine/encounter.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const named = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const inOrder = (s, name) => !!s.encounter?.order.some((o) => o.id === named(s, name).id);
const HALL = ["0,0", "0,1", "1,0", "1,1", "2,0", "2,-1", "-1,0", "-1,1", "-2,0", "-2,1", "-3,0", "-3,1"];
const YARD = ["3,0", "4,0", "3,1", "4,-1", "5,0", "5,-1"];
const BARRACKS = ["6,0", "6,-1", "7,0", "7,-1"];

// A great hall shown to the party with three gargoyles the module staged hidden in it (`cliff/e2`), a yard beside it (shown: the party came through it) with two animated armors of an encounter not fought
// (`cliff/e1`, not hidden), and a barracks not shown with two more of `cliff/e1` (hidden). The module's record says both were staged.
function table() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  s.map.regions.push({ id: "hall", name: "4. Great hall", level: lv.id, hexes: HALL, revealed: true });
  s.map.regions.push({ id: "yard", name: "2. Gatehouse yard", level: lv.id, hexes: YARD, revealed: true });
  s.map.regions.push({ id: "barracks", name: "2. Barracks", level: lv.id, hexes: BARRACKS, revealed: false });
  must(s, { type: "setting", key: "autoEngage", value: false });
  for (const [id, to] of [["wizard", { q: -3, r: 0 }], ["fighter", { q: -3, r: 1 }], ["rogue", { q: -2, r: 0 }], ["cleric", { q: -2, r: 1 }]]) must(s, { type: "place", actor: id, to });
  const put = (name, at, enc, hidden) => { must(s, { type: "spawn", monster: "goblin-warrior", at, name, ...(hidden ? { hidden: true } : {}) }); named(s, name).enc = enc; };
  put("Gargoyle 1", { q: 0, r: 0 }, "cliff/e2", true);
  put("Gargoyle 2", { q: 1, r: 0 }, "cliff/e2", true);
  put("Gargoyle 3", { q: 2, r: -1 }, "cliff/e2", true);
  put("Armor 1", { q: 4, r: 0 }, "cliff/e1", false);
  put("Armor 2", { q: 4, r: -1 }, "cliff/e1", false);
  put("Skeleton 1", { q: 6, r: 0 }, "cliff/e1", true);
  put("Skeleton 2", { q: 7, r: -1 }, "cliff/e1", true);
  s.campaign.order.push("cliff");
  s.campaign.modules.cliff = { alias: "cliff", id: "cliff", version: 1, hash: `sha256:${"0".repeat(64)}`, title: "Cliff Keep", by: "Test", licence: { name: "CC-BY-4.0", attribution: "Test" },
    status: "begun", added: 0, begun: 0, retired: null, missing: false, staged: { e1: 1, e2: 1 }, entered: [], opened: [], delta: { maps: {}, prep: {} } };
  return s;
}
const CENTER = { q: 1, r: 0 }, RADIUS = 8;
const start = (s, more = {}) => must(s, { type: "startEncounter", center: CENTER, radius: RADIUS, encounters: ["cliff/e2"], rooms: ["hall"], ...more });
const turns = (s, n) => { const ev = []; for (let i = 0; i < n && s.encounter; i++) ev.push(...must(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }).events); return ev; };
const told = (r, s) => JSON.stringify(viewEvents(r.events, s, PAT)) + JSON.stringify(view(s, PAT));

test("before: a plain call pulls the yard's armors into the hall's fight and shows every hidden gargoyle", () => {
  const s = table();
  const r = must(s, { type: "startEncounter", center: CENTER, radius: RADIUS });
  assert.ok(inOrder(s, "Armor 1") && inOrder(s, "Armor 2"));
  assert.equal(r.events.filter((e) => e.type === "revealed").length, 3);
});

test("from the staged card: only the encounter's own and the party fight; the yard's armors and the barracks' skeletons stay where they were, unnamed", () => {
  const s = table();
  const r = start(s);
  for (const n of ["Gargoyle 1", "Gargoyle 2", "Gargoyle 3"]) { assert.ok(inOrder(s, n), `${n} rolls`); assert.ok(!named(s, n).hidden, `${n} is shown`); }
  assert.equal(r.events.filter((e) => e.type === "revealed").length, 3, "the gargoyles are shown, as every call shows a hidden creature that joins");
  for (const n of ["Armor 1", "Armor 2", "Skeleton 1", "Skeleton 2"]) assert.ok(!inOrder(s, n), `${n} is not of this fight`);
  for (const id of ["wizard", "fighter", "rogue", "cleric"]) assert.ok(s.encounter.order.some((o) => o.id === id));
  assert.deepEqual([...s.encounter.apart].sort(), ["Armor 1", "Armor 2", "Skeleton 1", "Skeleton 2"].map((n) => named(s, n).id).sort());
  assert.ok(!r.events.some((e) => e.type === "manual" && e.name === "Initiative"), "the other rooms' creatures are not named to the DM");
  assert.equal(named(s, "Skeleton 1").hidden, true);
  assert.equal(s.map.regions.find((x) => x.id === "barracks").revealed, false);
  const t = told(r, s);
  for (const word of ["Skeleton", "Barracks"]) assert.ok(!t.includes(word), `players are told nothing of ${word}`);
});

test("the fight is won when the encounter's own fall: no 'Foes still stand' for the yard, no 'Fight won' note naming other rooms", () => {
  const s = table();
  start(s);
  const ev = [];
  for (const n of ["Gargoyle 1", "Gargoyle 2", "Gargoyle 3"]) ev.push(...must(s, { type: "harm", actor: named(s, n).id, amount: 500 }).events);
  ev.push(...turns(s, 6));
  assert.equal(s.encounter, null, "won");
  assert.ok(ev.some((e) => e.type === "encounterEnd" && e.result === "victory"));
  assert.ok(!ev.some((e) => e.type === "manual" && (e.name === "Foes still stand" || e.name === "Fight won")), JSON.stringify(ev.filter((e) => e.type === "manual").map((e) => e.text)));
});

test("the room counts: a creature the DM put in the hall (no encounter) joins; one the encounter staged elsewhere brings its room", () => {
  const s = table();
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: -1, r: 0 }, name: "Cook" });
  named(s, "Armor 2").enc = "cliff/e2";            // one of the encounter's own, standing in the yard: the yard is its room too
  start(s, { rooms: [] });
  assert.ok(inOrder(s, "Cook"), "of the hall, by the gargoyles' room");
  assert.ok(inOrder(s, "Armor 2") && inOrder(s, "Armor 1"), "the yard is the room of one of its own");
  assert.ok(!inOrder(s, "Skeleton 1"));
});

test("KT53: a hero on another level (the cellar under the hall) is not pulled in (the desk offers the party outside a fight, #671)", () => {
  const s = table();
  const lv = s.map.levels[0];
  s.map.levels.push({ ...structuredClone(lv), id: "cellar", name: "Cellar", z: -30 });
  s.entities.wizard.pos = { q: -3, r: 0, z: -30 };
  assert.equal(s.entities.wizard.pos.z, -30, "the wizard is in the cellar, straight under the hall");
  start(s);
  assert.ok(!s.encounter.order.some((o) => o.id === "wizard"), "not pulled in from below");
  for (const id of ["fighter", "rogue", "cleric"]) assert.ok(s.encounter.order.some((o) => o.id === id));
  assert.ok(!(s.encounter.apart ?? []).includes("wizard"), "a party member is not another room's creature");
  const plain = table();
  plain.map.levels.push({ ...structuredClone(lv), id: "cellar", name: "Cellar", z: -30 });
  plain.entities.wizard.pos = { q: -3, r: 0, z: -30 };
  must(plain, { type: "startEncounter", center: CENTER, radius: RADIUS });
  assert.ok(plain.encounter.order.some((o) => o.id === "wizard"), "where a plain call takes it");
});

test("a creature of another room whose room the party comes to see during the fight does not join by that: the desk offers it (a foe left out), and Bring them in adds it", () => {
  const s = table();
  s.map.regions.find((x) => x.id === "yard").revealed = false;
  start(s);
  const a1 = named(s, "Armor 1");
  assert.ok(s.encounter.apart.includes(a1.id));
  const r = must(s, { type: "revealRegion", region: "yard", revealed: true });
  assert.ok(!r.events.some((e) => e.type === "joined"), "nobody joined by being seen");
  assert.ok(!inOrder(s, "Armor 1") && !inOrder(s, "Armor 2"));
  assert.ok(!s.encounter.apart.includes(a1.id), "no longer another room's: a foe left out");
  assert.ok(s.encounter.apart.includes(named(s, "Skeleton 1").id), "the barracks' still are");
  const out = new Set(standingOut(s).map((e) => e.name));
  assert.ok(out.has("Armor 1") && out.has("Armor 2") && !out.has("Skeleton 1"), "what the desk's card lists (adventurepanel.js `foesOut`)");
  must(s, { type: "joinFight", foes: [a1.id] });
  assert.ok(inOrder(s, "Armor 1"));
});

test("a hidden creature of another room whose room is shown in the fight is a foe left out the desk offers, hidden as it is; showing it does not bring it in", () => {
  const s = table();
  start(s);
  const k = named(s, "Skeleton 1");
  assert.ok(s.encounter.apart.includes(k.id) && k.hidden);
  must(s, { type: "revealRegion", region: "barracks", revealed: true });
  assert.ok(!s.encounter.apart.includes(k.id), "out of apart");
  assert.ok(k.hidden && !inOrder(s, "Skeleton 1"), "still hidden, not in the fight");
  assert.ok(standingOut(s).some((e) => e.id === k.id), "a staged foe left out: the desk's card offers it");
  must(s, { type: "reveal", actor: k.id, hidden: false });
  assert.ok(!inOrder(s, "Skeleton 1") && standingOut(s).some((e) => e.id === k.id));
});

test("the DM's Reveal of a hidden creature of another room takes it out of apart: a foe left out the desk offers, and Bring them in adds it", () => {
  const s = table();
  start(s);
  const k = named(s, "Skeleton 1");
  const r = must(s, { type: "reveal", actor: k.id, hidden: false });
  assert.ok(r.events.some((e) => e.type === "revealed"));
  assert.ok(!(s.encounter.apart ?? []).includes(k.id), "out of apart");
  assert.ok(!inOrder(s, "Skeleton 1"), "not in the fight by that");
  assert.ok(standingOut(s).some((e) => e.id === k.id), "the desk's card offers it");
  must(s, { type: "joinFight", foes: [k.id] });
  assert.ok(inOrder(s, "Skeleton 1"));
});

test("the DM may still add a creature of another room: joinFight with foes takes it", () => {
  const s = table();
  start(s);
  must(s, { type: "joinFight", foes: [named(s, "Armor 1").id] });
  assert.ok(inOrder(s, "Armor 1"));
});

test("a refused start changes nothing: an encounter not staged or not of the campaign, rooms not of the map, rooms without encounters, a player", () => {
  const s = table();
  const before = JSON.stringify(s);
  for (const more of [{ encounters: ["cliff/e9"] }, { encounters: ["other/e1"] }, { encounters: [] }, { encounters: "cliff/e2" }, { rooms: ["nowhere"] }, { rooms: "hall" }, { encounters: undefined, rooms: ["hall"] }]) {
    const a = { type: "startEncounter", center: CENTER, radius: RADIUS, encounters: ["cliff/e2"], rooms: ["hall"], ...more };
    if (more.encounters === undefined && "encounters" in more) delete a.encounters;
    assert.equal(apply(s, a, DM).ok, false, JSON.stringify(more));
  }
  assert.equal(apply(s, { type: "startEncounter", center: CENTER, radius: RADIUS, encounters: ["cliff/e2"] }, PAT).ok, false);
  assert.equal(JSON.stringify(s), before);
});
