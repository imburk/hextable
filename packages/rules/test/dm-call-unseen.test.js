// #1719 (the Cliff Keep finale): the DM's own call for initiative brings in the foes standing where the party has not been shown, and shows them; a call with no foe in it is refused.
// Every other way a fight starts (a walk with `autoEngage`, an attack, a cast) keeps the rule of #1449: what is somewhere not shown stays out.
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

test("the DM's call brings in the foes standing on a ledge not shown, and shows it to the party", () => {
  const s = table({ foes: 3 });
  assert.equal(s.map.regions.find((r) => r.id === "ledge").revealed, false);
  const r = must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  for (const n of ["Ledge 1", "Ledge 2", "Ledge 3"]) assert.ok(inFight(s, n), `${n} is in the order`);
  assert.equal(s.encounter.order.length, 4 + 3, "four heroes and three foes");
  assert.equal(s.map.regions.find((x) => x.id === "ledge").revealed, true, "the ledge is shown because the fight began");
  assert.ok(r.events.some((e) => e.type === "region" && e.region === "ledge"));
  assert.deepEqual(r.events.filter((e) => e.type === "encounterStart").length, 1);
  // after the first round of turns the fight is not won: the foes stand
  assert.ok(!r.events.some((e) => e.type === "encounterEnd"));
  assert.ok(Object.values(s.entities).filter((e) => e.side !== "party" && !e.dead).every((e) => inFight(s, e.name)));
});

test("the DM alone is told which foes joined from a place not shown", () => {
  const s = table({ foes: 2, near: { q: 4, r: 0 } });
  const r = must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  const notes = r.events.filter((e) => e.type === "manual" && /had not been shown/.test(e.text ?? ""));
  assert.equal(notes.length, 1);
  assert.equal(notes[0].partial, true);
  assert.match(notes[0].text, /Ledge 1, Ledge 2 were somewhere the party had not been shown/);
  assert.doesNotMatch(notes[0].text, /Near/, "the foe in the yard was seen all along");
  assert.ok(viewEvents(r.events, s, DM).includes(notes[0]), "the DM is sent it");
  const told = viewEvents(r.events, s, PAT);
  assert.ok(!told.some((e) => e.type === "manual"), "a player is sent no such line");
  assert.ok(!JSON.stringify(told).includes("had not been shown"));
  assert.ok(told.some((e) => e.type === "region"), "they are told of the region, as with any region shown");
  const seen = view(s, PAT).entities;
  for (const n of ["Ledge 1", "Ledge 2", "Near"]) assert.ok(seen[named(s, n).id], `${n} is in the player's view`);
});

test("a ledge already shown is no news: nothing is said, and the foes join as they always did", () => {
  const s = table({ foes: 2, shown: true });
  const r = must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  assert.ok(inFight(s, "Ledge 1") && inFight(s, "Ledge 2"));
  assert.ok(!r.events.some((e) => e.type === "manual"));
});

test("a foe the DM hid, standing on the ledge, keeps the rule it had: it stays out while the ledge is not shown, and the others come", () => {
  const s = table({ foes: 3 });
  named(s, "Ledge 1").hidden = true;
  const r = must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  assert.equal(inFight(s, "Ledge 1"), false);
  assert.equal(named(s, "Ledge 1").hidden, true, "still the DM's to bring out");
  assert.ok(inFight(s, "Ledge 2") && inFight(s, "Ledge 3"));
  assert.ok(!r.events.some((e) => e.type === "revealed"));
  assert.doesNotMatch(r.events.find((e) => e.type === "manual").text, /Ledge 1/);
  assert.ok(!JSON.stringify(view(s, PAT)).includes(named(s, "Ledge 1").id), "a player is sent nothing of it");
  // with only hidden foes on the ledge nothing comes, and nothing is shown
  const t = table({ foes: 1 });
  named(t, "Ledge 1").hidden = true;
  const u = must(t, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  assert.equal(t.map.regions.find((x) => x.id === "ledge").revealed, false);
  assert.ok(!u.events.some((e) => e.type === "manual" || e.type === "region"));
});

test("a foe on the ledge beyond the radius of the call stays out of it, and the ledge stays unshown", () => {
  const s = table({ foes: 2, near: { q: 1, r: 0 } });
  must(s, { type: "startEncounter", center: { q: -2, r: 0 }, radius: 4 });
  assert.ok(inFight(s, "Near"));
  assert.equal(inFight(s, "Ledge 1"), false);
  assert.equal(s.map.regions.find((r) => r.id === "ledge").revealed, false);
});

// (b) of the issue, not built: it needs edits to about thirty scenarios of packages/server/test/twin-worlds.test.js that call for initiative with no foe in range (outside this issue's files). It waits for the lead; the
// refusal is `if (opts?.dm && !who.some((e) => e.side !== 'party' && !e.object)) fail('No foe is in range of the fight.')` in resolve.js `startEncounter`, after the check for a party creature.
test("a call with no foe in it is refused, and changes nothing", { todo: "#1719 (b): twin-worlds.test.js holds calls with no foe" }, () => {
  for (const foes of [0, 2]) {
    const s = table({ foes }), before = JSON.stringify(s);
    const r = apply(s, { type: "startEncounter", center: { q: -3, r: 0 }, radius: 2 }, DM);   // the party's end of the yard: the ledge is out of range
    assert.equal(r.ok, false);
    assert.equal(r.error, "No foe is in range of the fight.");
    assert.equal(JSON.stringify(s), before, "a refusal changes nothing");
    assert.ok(!s.encounter);
  }
});

test("only the DM's call brings in what is not shown: a walk that begins a fight leaves the ledge out", () => {
  const s = table({ foes: 2, near: { q: 3, r: 0 } });
  must(s, { type: "setting", key: "autoEngage", value: true });
  must(s, { type: "move", actor: "wizard", to: { q: 1, r: 0 } });
  assert.ok(s.encounter, "the walk began a fight with the foe in the yard");
  assert.ok(inFight(s, "Near"));
  assert.equal(inFight(s, "Ledge 1"), false);
  assert.equal(inFight(s, "Ledge 2"), false);
  assert.equal(s.map.regions.find((r) => r.id === "ledge").revealed, false);
});

test("a player cannot call for initiative, and a fight under way cannot be called again", () => {
  const s = table({ foes: 2 });
  assert.equal(call(s, PAT).ok, false);
  must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  assert.match(call(s).error, /already under way/);
});
