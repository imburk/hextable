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

// KT54 (#2093): the party at the hall's doors in the yard, the hall not yet shown, the encounter's own creatures hidden inside it. The DM's Start the fight (past the card's "Starting shows the hidden ones") used to start a
// fight of the heroes alone, telling the DM the foes would join when the hall was shown; showing it did not bring them in. The staged start now shows the rooms the encounter's own stand in and takes them in the same action.
function atTheDoors() {
  const s = table();
  for (const [id, to] of [["wizard", { q: 3, r: 0 }], ["fighter", { q: 3, r: 1 }], ["rogue", { q: 3, r: -1 }], ["cleric", { q: 2, r: 1 }]]) must(s, { type: "place", actor: id, to });
  for (const n of ["Armor 1", "Armor 2"]) must(s, { type: "place", actor: named(s, n).id, to: n === "Armor 1" ? { q: 4, r: 0 } : { q: 4, r: -1 } });
  s.map.regions.find((x) => x.id === "hall").revealed = false;           // the hall's doors are shut: nothing of it is shown (this test map has no walls, and the party's look above showed it)
  return s;
}
const hall = (s) => s.map.regions.find((x) => x.id === "hall");

test("KT54: from the doors, a staged start shows the hall and takes the encounter's own hidden creatures in the same action; the yard's armors and the barracks stay out", () => {
  const s = atTheDoors();
  const r = start(s);
  assert.equal(hall(s).revealed, true, "the room they stand in is shown");
  for (const n of ["Gargoyle 1", "Gargoyle 2", "Gargoyle 3"]) { assert.ok(inOrder(s, n), `${n} rolls`); assert.ok(!named(s, n).hidden, `${n} is shown`); }
  for (const n of ["Armor 1", "Armor 2", "Skeleton 1", "Skeleton 2"]) assert.ok(!inOrder(s, n), `${n} is not of this fight`);
  assert.deepEqual([...s.encounter.apart].sort(), ["Armor 1", "Armor 2", "Skeleton 1", "Skeleton 2"].map((n) => named(s, n).id).sort(), "apart is only the creatures neither its own nor of its rooms");
  for (const id of ["wizard", "fighter", "rogue", "cleric"]) assert.ok(s.encounter.order.some((o) => o.id === id));
  assert.ok(!r.events.some((e) => e.type === "manual" && e.name === "Initiative"), "no 'they stay out' note: nobody stays out");
  const at = (t) => r.events.findIndex((e) => e.type === t);
  assert.ok(at("region") >= 0 && at("region") < at("encounterStart"), "the hall is shown before the fight starts");
  assert.equal(s.map.regions.find((x) => x.id === "barracks").revealed, false);
  const t = told(r, s);
  assert.ok(t.includes("Gargoyle 1") && !t.includes("Skeleton") && !t.includes("Barracks"), "players are sent the gargoyles, nothing of the barracks");
});

test("KT54: one of its own on another level (a gallery over the hall, not shown) comes in too, and its room is shown; a room of the module's list with none of its own in it stays as it is", () => {
  const s = atTheDoors();
  const lv = s.map.levels[0];
  s.map.levels.push({ id: "gallery", name: "Gallery", z: 20, tiles: { "-1,1": { t: "stone" }, "-2,1": { t: "stone" } } });
  s.map.regions.push({ id: "gallery", name: "4a. Gallery", level: "gallery", hexes: ["-1,1", "-2,1"], revealed: false });
  s.map.regions.push({ id: "pantry", name: "5. Pantry", level: lv.id, hexes: ["-4,0", "-4,1"], revealed: false });
  named(s, "Gargoyle 3").pos = { q: -1, r: 1, z: 20 };
  start(s, { rooms: ["hall", "pantry"] });
  assert.ok(inOrder(s, "Gargoyle 3") && !named(s, "Gargoyle 3").hidden);
  assert.equal(s.map.regions.find((x) => x.id === "gallery").revealed, true);
  assert.equal(s.map.regions.find((x) => x.id === "pantry").revealed, false, "nothing of its own stands there");
});

test("KT54: a refused staged start shows nothing (no party creature in range: the hall stays as it was)", () => {
  const s = atTheDoors();
  for (const id of ["wizard", "fighter", "rogue", "cleric"]) s.entities[id].pos = { ...s.entities[id].pos, q: s.entities[id].pos.q + 40 };
  const before = JSON.stringify(s);
  const r = apply(s, { type: "startEncounter", center: CENTER, radius: RADIUS, encounters: ["cliff/e2"], rooms: ["hall"] }, DM);
  assert.equal(r.ok, false);
  assert.equal(JSON.stringify(s), before);
  assert.equal(hall(s).revealed, false);
});

test("KT54: a plain call leaves the hidden staged foes of a room not shown out and says they join when it is shown; showing it brings them in. One the DM hid himself stays his own", () => {
  const s = atTheDoors();
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: -1, r: 0 }, name: "Lurker", hidden: true });
  const r = must(s, { type: "startEncounter", center: CENTER, radius: RADIUS });
  const note = r.events.find((e) => e.type === "manual" && e.name === "Initiative");
  assert.ok(note && note.text.includes("Gargoyle 1") && /4\. Great hall.*join the fight at once\.$/.test(note.text), note?.text);
  assert.ok(!inOrder(s, "Gargoyle 1"));
  const shown = must(s, { type: "revealRegion", region: "hall", revealed: true });
  for (const n of ["Gargoyle 1", "Gargoyle 2", "Gargoyle 3"]) { assert.ok(inOrder(s, n), `${n} joins as the note said`); assert.ok(!named(s, n).hidden); }
  assert.equal(shown.events.filter((e) => e.type === "joined").length, 3);
  assert.ok(!inOrder(s, "Lurker") && named(s, "Lurker").hidden, "the DM's own hidden creature is not brought in by the room");
  assert.ok(!inOrder(s, "Skeleton 1"), "the barracks is still not shown");
});

test("#2093 (review): a staged foe the DM hid again himself stays his own when its room is shown, by hand or by the party walking in; Reveal takes the mark off", () => {
  for (const how of ["by hand", "walking in"]) {
    const s = atTheDoors();
    const g1 = named(s, "Gargoyle 1");
    must(s, { type: "reveal", actor: g1.id, hidden: false });
    assert.ok(!g1.hidden && !g1.dmHid);
    must(s, { type: "reveal", actor: g1.id, hidden: true });
    assert.ok(g1.hidden && g1.dmHid, "hidden by the DM himself");
    const call = must(s, { type: "startEncounter", center: CENTER, radius: RADIUS });
    const note = call.events.find((e) => e.type === "manual" && e.name === "Initiative");
    assert.ok(note && note.text.includes("Gargoyle 2") && !note.text.includes("Gargoyle 1"), `the note does not promise the DM's own will join: ${note?.text}`);
    assert.ok(!standingOut(s).some((e) => e.id === g1.id), "the desk does not offer it as a foe left out");
    if (how === "by hand") must(s, { type: "revealRegion", region: "hall", revealed: true });
    else must(s, { type: "place", actor: "wizard", to: { q: 2, r: 0 } });
    assert.equal(hall(s).revealed, true, how);
    assert.ok(inOrder(s, "Gargoyle 2") && inOrder(s, "Gargoyle 3"), `the module's hidden ones join (${how})`);
    assert.ok(!inOrder(s, "Gargoyle 1") && g1.hidden, `the one the DM hid again stays his (${how})`);
    assert.ok(!JSON.stringify(view(s, PAT)).includes("dmHid"), "players are not sent the mark");
    must(s, { type: "reveal", actor: g1.id, hidden: false });
    assert.ok(!g1.dmHid, "Reveal takes the mark off");
  }
});

test("#2093 (review): a staged start leaves a hidden creature of a newly shown room that is not the encounter's own hidden and out (the card counted only its own)", () => {
  const s = atTheDoors();
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: -1, r: 0 }, name: "Lurker", hidden: true });
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: -1, r: 1 }, name: "Cook" });
  const r = start(s);
  assert.ok(inOrder(s, "Gargoyle 1") && inOrder(s, "Cook"), "its own and the room's seen creature fight");
  const lurker = named(s, "Lurker");
  assert.ok(!inOrder(s, "Lurker") && lurker.hidden, "the hidden one is left as it was");
  assert.ok(!r.events.some((e) => e.type === "revealed" && e.id === lurker.id));
  assert.ok(!told(r, s).includes("Lurker"));
});

// #2180 (dress rehearsal 25 Dec, m3): the rewards card and the log named the room one hero stood in ("1. Gate passage") for a fight the yard's encounter began.
test("a fight begun from a staged encounter goes by that encounter's room, not the room most of the party stands in", () => {
  const s = table();
  s.map.regions.push({ id: "passage", name: "1. Gate passage", level: s.map.levels[0].id, hexes: ["-3,0", "-3,1", "-2,0", "-2,1"], revealed: true });
  s.map.regions[0].hexes = HALL.filter((h) => !["-3,0", "-3,1", "-2,0", "-2,1"].includes(h));
  const r = start(s);
  assert.equal(s.encounter.where, "4. Great hall");
  assert.equal(viewEvents(r.events, s, PAT).find((e) => e.type === "encounterStart").where, "4. Great hall");
  const plain = table();
  plain.map.regions.push({ id: "passage", name: "1. Gate passage", level: plain.map.levels[0].id, hexes: ["-3,0", "-3,1", "-2,0", "-2,1"], revealed: true });
  plain.map.regions[0].hexes = HALL.filter((h) => !["-3,0", "-3,1", "-2,0", "-2,1"].includes(h));
  must(plain, { type: "startEncounter", center: CENTER, radius: RADIUS });
  assert.equal(plain.encounter.where, "1. Gate passage", "a plain call is filed as before");
});

test("a staged encounter's room the party has not been shown never names the fight", () => {
  const s = table();
  s.map.regions[0].revealed = false;
  s.map.holding = false;
  for (const n of ["Gargoyle 1", "Gargoyle 2", "Gargoyle 3"]) named(s, n).hidden = true;
  must(s, { type: "startEncounter", center: CENTER, radius: RADIUS, encounters: ["cliff/e2"], rooms: ["barracks"] });
  assert.notEqual(s.encounter.where, "2. Barracks");
});
