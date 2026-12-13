// #1719 (the Cliff Keep finale): the DM's own call for initiative leaves out the foes standing where the party has not been shown (the rule of #1449, as for every way a fight starts), and tells the DM alone who
// stays out and where, so a fight that ends at once as won is no mystery. Nothing is brought in or shown.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const LEDGE = ["5,0", "6,0", "5,1", "6,-1"];

// An open field. The party stands at the west end, in a yard the party has been shown; a ledge east of it is a region not shown, `foes` of them standing on it (2 to 6 hexes from the nearest hero).
function table({ foes = 2, shown = false, near = null } = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: ["-6,0", "-5,0", "-5,1", "-4,0", "-4,1", "-3,0", "-3,1", "-2,0", "-2,1", "-1,0", "-1,1", "0,0", "0,1", "1,0", "1,1", "2,0", "3,0", "4,0"], revealed: true });
  s.map.regions.push({ id: "ledge", name: "The ledge", level: lv.id, hexes: LEDGE, revealed: shown });
  must(s, { type: "setting", key: "autoEngage", value: false });
  for (const [id, to] of [["wizard", { q: 0, r: 0 }], ["fighter", { q: -1, r: 1 }], ["rogue", { q: -2, r: 0 }], ["cleric", { q: -3, r: 1 }]]) must(s, { type: "place", actor: id, to });
  for (let i = 0; i < foes; i++) must(s, { type: "spawn", monster: "goblin-warrior", at: { q: LEDGE[i].split(",")[0] * 1, r: LEDGE[i].split(",")[1] * 1 }, name: `Ledge ${i + 1}` });
  if (near) must(s, { type: "spawn", monster: "goblin-warrior", at: near, name: "Near" });
  return s;
}
const named = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const inFight = (s, name) => !!s.encounter?.order.some((o) => o.id === named(s, name).id);
const call = (s, ctx = DM) => apply(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 }, ctx);

test("the DM's call names the foes it leaves out, and the places, to the DM alone; nobody joins and nothing is shown", () => {
  const s = table({ foes: 3 });
  const r = must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  for (const n of ["Ledge 1", "Ledge 2", "Ledge 3"]) assert.equal(inFight(s, n), false, `${n} stays out`);
  assert.equal(s.encounter.order.length, 4, "the four heroes");
  assert.equal(s.map.regions.find((x) => x.id === "ledge").revealed, false, "the ledge is not shown");
  const notes = r.events.filter((e) => e.type === "manual");
  assert.equal(notes.length, 1);
  assert.equal(notes[0].partial, true);
  assert.equal(notes[0].text, "Ledge 1, Ledge 2, Ledge 3 stand where the party has not been shown (The ledge) and stay out of the fight. Show The ledge (Map, sight and light) and they join the fight at once.");
  assert.ok(viewEvents(r.events, s, DM).includes(notes[0]), "the DM is sent it");
  const told = viewEvents(r.events, s, PAT);
  assert.ok(!told.some((e) => e.type === "manual" || e.type === "region"));
  assert.ok(!JSON.stringify(told).includes("stand where the party has not been shown"));
  assert.ok(!JSON.stringify(told).includes("Ledge"), "a player is sent nothing of them or their place");
  assert.ok(!JSON.stringify(view(s, PAT)).includes("Ledge"));
});

test("one foe, and a foe in the yard in plain sight: the line names only what stays out, in the singular", () => {
  const s = table({ foes: 1, near: { q: 4, r: 0 } });
  const r = must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  assert.ok(inFight(s, "Near") && !inFight(s, "Ledge 1"));
  const note = r.events.find((e) => e.type === "manual");
  assert.equal(note.text, "Ledge 1 stands where the party has not been shown (The ledge) and stays out of the fight. Show The ledge (Map, sight and light) and it joins the fight at once.");
});

test("showing the ledge and calling again brings them in (a second call, after the fight is ended)", () => {
  const s = table({ foes: 2 });
  must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  must(s, { type: "endEncounter" });
  must(s, { type: "revealRegion", region: "ledge" });
  const r = must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  assert.ok(inFight(s, "Ledge 1") && inFight(s, "Ledge 2"));
  assert.ok(!r.events.some((e) => e.type === "manual"), "nothing is left out, nothing is said");
});

test("a ledge already shown, a foe the DM hid, a foe out of range, and a dead one: nothing is said", () => {
  const shown = table({ foes: 2, shown: true });
  assert.ok(!must(shown, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 }).events.some((e) => e.type === "manual"));
  const hid = table({ foes: 2, near: { q: 4, r: 0 } });
  named(hid, "Ledge 1").hidden = true;
  const r = must(hid, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  assert.match(r.events.find((e) => e.type === "manual").text, /^Ledge 2 stands/, "the hidden one is the DM's own");
  const far = table({ foes: 2, near: { q: 1, r: 0 } });
  assert.ok(!must(far, { type: "startEncounter", center: { q: -2, r: 0 }, radius: 4 }).events.some((e) => e.type === "manual"));
  const dead = table({ foes: 1, near: { q: 4, r: 0 } });
  Object.assign(named(dead, "Ledge 1"), { hp: 0, dead: true });
  assert.ok(!must(dead, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 }).events.some((e) => e.type === "manual"));
});

test("a walk that begins a fight says nothing of the ledge, and leaves it out as before", () => {
  const s = table({ foes: 2, near: { q: 3, r: 0 } });
  must(s, { type: "setting", key: "autoEngage", value: true });
  const r = must(s, { type: "move", actor: "wizard", to: { q: 1, r: 0 } });
  assert.ok(s.encounter && inFight(s, "Near"));
  assert.equal(inFight(s, "Ledge 1"), false);
  assert.ok(!r.events.some((e) => e.type === "manual"));
});

test("a player cannot call for initiative, and a fight under way cannot be called again", () => {
  const s = table({ foes: 2 });
  assert.equal(call(s, PAT).ok, false);
  must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  assert.match(call(s).error, /already under way/);
});

// "Show The ledge and they join the fight at once": the claim in the line, held to a running fight.
test("showing the ledge during the fight brings its foes into the order at once, the foe the DM hid excepted", () => {
  const s = table({ foes: 3 });
  named(s, "Ledge 3").hidden = true;
  must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  assert.ok(!inFight(s, "Ledge 1") && !inFight(s, "Ledge 2"));
  const r = must(s, { type: "revealRegion", region: "ledge" });
  assert.ok(inFight(s, "Ledge 1") && inFight(s, "Ledge 2"), "both are in the running fight");
  assert.ok(!inFight(s, "Ledge 3"), "the hidden one stays the DM's own");
  assert.ok(r.events.some((e) => e.type === "region"));
});

// A fight won with a foe left standing outside the order (#1719): the DM alone is told, naming them.
const won = (s) => {
  must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  const events = [];
  for (let i = 0; i < 12 && s.encounter; i++) events.push(...must(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }).events);
  assert.equal(s.encounter, null, "the fight is over");
  return events;
};
const wonNote = (events) => events.filter((e) => e.type === "manual" && e.name === "Fight won");

test("a won fight with foes standing on the unshown ledge tells the DM alone, naming them and the place", () => {
  const s = table({ foes: 2 });
  const events = won(s);
  assert.equal(events.find((e) => e.type === "encounterEnd").result, "victory");
  const notes = wonNote(events);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].partial, true);
  assert.equal(notes[0].text, "The fight is won, but Ledge 1, Ledge 2 still stand in its arena, outside the initiative order (not shown to the party: The ledge), and were not fought. Show The ledge (Map, sight and light), then call for initiative again to fight them.");
  assert.ok(viewEvents(events, s, DM).includes(notes[0]), "the DM is sent it");
  const told = viewEvents(events, s, PAT);
  assert.ok(!told.some((e) => e.type === "manual"));
  assert.ok(!JSON.stringify(told).includes("Fight won") && !JSON.stringify(told).includes("Ledge"), "a player is sent nothing of them");
});

test("a won fight with a foe in sight but outside the order (a late spawn, or kept out) is named too, without a place to show", () => {
  const s = table({ foes: 0, near: { q: 4, r: 0 } });
  must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  const near = named(s, "Near");
  s.encounter.order = s.encounter.order.filter((o) => o.id !== near.id);   // outside the order, in a shown yard and in the arena
  s.encounter.turn = Math.min(s.encounter.turn, s.encounter.order.length - 1);
  const events = [];
  for (let i = 0; i < 12 && s.encounter; i++) events.push(...must(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }).events);
  const notes = wonNote(events);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].text, "The fight is won, but Near still stands in its arena, outside the initiative order, and was not fought. Call for initiative again to fight them, or deal with them as you see fit.");
  assert.ok(!viewEvents(events, s, PAT).some((e) => e.type === "manual"));
});

test("a won fight says nothing of a foe that is hidden, dead, out of range, melded or asleep, nor when the foe in the order was beaten with none outside", () => {
  const s = table({ foes: 4 });
  named(s, "Ledge 1").hidden = true;
  Object.assign(named(s, "Ledge 2"), { hp: 0, dead: true });
  named(s, "Ledge 3").melded = true;
  named(s, "Ledge 4").cond.unconscious = {};
  // One more awake foe, in a shown place but beyond the arena (a radius of 8 round (2,0)).
  const lv = s.map.levels[0], faraway = Object.keys(lv.tiles).map((k) => k.split(",").map(Number)).find(([q, r]) => Math.max(Math.abs(q - 2), Math.abs(r), Math.abs(q - 2 + r)) > 12);
  assert.ok(faraway, "the map has room beyond the arena");
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: faraway[0], r: faraway[1] }, name: "Far" });
  const events = won(s);
  assert.deepEqual(wonNote(events), [], "nothing is said");
  assert.ok(!events.some((e) => e.type === "manual" && e.name === "Fight won"));
});

test("a fight lost, or ended by the DM, says nothing of foes outside it", () => {
  const s = table({ foes: 2 });
  must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  const r = must(s, { type: "endEncounter" });
  assert.deepEqual(wonNote(r.events), []);
});
