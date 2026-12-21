// #2024 (Isaac's Cliff Keep rehearsal, 20 Dec): a fight the DM calls names the foes it leaves out to the DM alone, and `joinFight` with `foes` is what the desk's Show it does, in one action.
// Five skeletons stayed in a barracks the party had not been shown (staged by the module, so hidden); the fight closed with rewards when the one in the order died. A foe the party does not know of never changes
// what players are sent, so the fight still closes then, and the DM is told (naming it and its room). A fight is held open ("Foes still stand") only for a foe the party knew of at the call and that stands outside the order.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const BARRACKS = ["5,0", "6,0", "5,1", "6,-1"];
const named = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const inOrder = (s, name) => !!s.encounter?.order.some((o) => o.id === named(s, name).id);

// A yard shown to the party, one skeleton in it, and a barracks beside it that is not shown with `staged` foes in it (hidden and tagged `enc`, as a module stages them).
function table({ staged = 3, tag = true, hide = true } = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: ["-6,0", "-5,0", "-5,1", "-4,0", "-4,1", "-3,0", "-3,1", "-2,0", "-2,1", "-1,0", "-1,1", "0,0", "0,1", "1,0", "1,1", "2,0", "3,0", "4,0"], revealed: true });
  s.map.regions.push({ id: "barracks", name: "Barracks", level: lv.id, hexes: BARRACKS, revealed: false });
  must(s, { type: "setting", key: "autoEngage", value: false });
  for (const [id, to] of [["wizard", { q: 0, r: 0 }], ["fighter", { q: -1, r: 1 }], ["rogue", { q: -2, r: 0 }], ["cleric", { q: -3, r: 1 }]]) must(s, { type: "place", actor: id, to });
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 }, name: "Skeleton 4" });
  for (let i = 0; i < staged; i++) {
    const [q, r] = BARRACKS[i].split(",").map(Number);
    must(s, { type: "spawn", monster: "goblin-warrior", at: { q, r }, name: `Skeleton ${i + 5}`, ...(hide ? { hidden: true } : {}) });
    if (tag) named(s, `Skeleton ${i + 5}`).enc = "cliff/E1";
  }
  return s;
}
const call = (s) => must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
const turns = (s, n) => { const ev = []; for (let i = 0; i < n && s.encounter; i++) ev.push(...must(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }).events); return ev; };
const killNear = (s) => must(s, { type: "harm", actor: named(s, "Skeleton 4").id, amount: 500 }).events;
const held = (events) => events.filter((e) => e.type === "manual" && e.name === "Foes still stand");

test("the call names the staged foes it left out, and the room, to the DM alone; nothing is shown or brought in", () => {
  const s = table();
  const r = call(s);
  assert.ok(inOrder(s, "Skeleton 4"));
  for (const n of ["Skeleton 5", "Skeleton 6", "Skeleton 7"]) assert.ok(!inOrder(s, n), `${n} is out`);
  assert.equal(s.map.regions.find((x) => x.id === "barracks").revealed, false);
  const note = r.events.find((e) => e.type === "manual" && e.name === "Initiative");
  assert.equal(note.text, "3 creatures stay out of this fight, where the party has not been shown. They are: Skeleton 5, Skeleton 6, Skeleton 7 (Barracks). Show Barracks (Map, sight and light) and they join the fight at once.");
  assert.ok(s.todo.cards.some((c) => c.text === note.text), "a card on the DM's desk");
  const told = JSON.stringify(viewEvents(r.events, s, PAT)) + JSON.stringify(view(s, PAT));
  assert.ok(!told.includes("Skeleton 5") && !told.includes("Barracks") && !told.includes("stay out"));
});

test("a foe the DM hid with no module is the DM's own: not named at the call, and it does not hold a fight open", () => {
  const s = table({ tag: false });
  const r = call(s);
  assert.ok(!r.events.some((e) => e.type === "manual" && e.name === "Initiative"));
  const ev = [...killNear(s), ...turns(s, 12)];
  assert.equal(s.encounter, null, "the fight ended as before");
  assert.ok(ev.some((e) => e.type === "encounterEnd" && e.result === "victory"));
});

test("staged foes the party does not know of: the fight closes as it always did, and the DM alone is told who stands in which room", () => {
  const s = table();
  call(s);
  const ev = [...killNear(s), ...turns(s, 3)];
  assert.equal(s.encounter, null, "closed as won");
  assert.ok(ev.some((e) => e.type === "encounterEnd" && e.result === "victory"));
  assert.equal(held(ev).length, 0, "no question: it would show players that something is there");
  const note = ev.find((e) => e.type === "manual" && e.name === "Fight won");
  assert.equal(note.partial, true);
  assert.equal(note.text, "The fight is won, but 3 foes still stand in its arena and were not fought. Outside the initiative order: Skeleton 5, Skeleton 6, Skeleton 7 (not shown to the party: Barracks). Show Barracks (Map, sight and light), then call for initiative again to fight them.");
  assert.ok(!JSON.stringify(viewEvents(ev, s, PAT)).includes("Barracks"));
});

test("joinFight with foes does what Show it does: the hidden are shown, the room is shown, all roll Initiative; the fight ends when they fall", () => {
  const s = table();
  call(s);
  const ids = ["Skeleton 5", "Skeleton 6", "Skeleton 7"].map((n) => named(s, n).id);
  const r = must(s, { type: "joinFight", foes: ids });
  for (const n of ["Skeleton 5", "Skeleton 6", "Skeleton 7"]) { assert.ok(inOrder(s, n)); assert.ok(!named(s, n).hidden, `${n} is shown`); }
  assert.equal(s.map.regions.find((x) => x.id === "barracks").revealed, true);
  assert.equal(r.events.filter((e) => e.type === "joined").length, 3);
  assert.equal(r.events.filter((e) => e.type === "region").length, 1, "the room once");
  killNear(s);
  assert.ok(s.encounter, "the fight goes on");
  for (const id of ids) must(s, { type: "harm", actor: id, amount: 500 });
  assert.equal(s.encounter, null, "and is won when none is left");
});

test("a refused joinFight changes nothing: not a foe left out, a party member, a name not there", () => {
  const s = table();
  call(s);
  const before = JSON.stringify(s);
  for (const foes of [[named(s, "Skeleton 4").id], ["wizard"], ["nobody"], [], "x", [7]]) assert.equal(apply(s, { type: "joinFight", foes }, DM).ok, false, JSON.stringify(foes));
  assert.equal(apply(s, { type: "joinFight", foes: [named(s, "Skeleton 5").id] }, PAT).ok, false, "a player cannot");
  assert.equal(JSON.stringify(s), before);
});

// A foe the party knew of at the call and that stands outside the order (here: the DM's own doing, as the test of a late spawn in dm-call-unseen.test.js): the one case a won fight is held open for.
const known = () => {
  const s = table({ staged: 0 });
  call(s);
  const near = named(s, "Skeleton 4");
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Skeleton 9" });
  const nine = named(s, "Skeleton 9");
  s.encounter.knew.push(nine.id);
  s.encounter.order = s.encounter.order.filter((o) => o.id !== nine.id);
  return { s, near, nine };
};

test("a foe the party knew of at the call, outside the order, holds a won fight open: the DM is asked once, and may end it", () => {
  const { s } = known();
  const ev = [...killNear(s), ...turns(s, 14)];
  assert.ok(s.encounter && s.encounter.round >= 2, "still on after more than a round");
  assert.ok(!ev.some((e) => e.type === "encounterEnd"));
  const asks = held(ev);
  assert.equal(asks.length, 1, "asked once");
  assert.equal(asks[0].partial, true);
  assert.equal(asks[0].text, "Foes still stand: one is outside the initiative order, so the fight is not over. Skeleton 9. Bring it in (the desk's Show it shows them and rolls Initiative), or end the fight.");
  assert.ok(s.todo.cards.some((c) => c.name === "Foes still stand"));
  const r = must(s, { type: "endEncounter" });
  assert.equal(s.encounter, null);
  assert.ok(r.events.some((e) => e.type === "encounterEnd"));
});

test("joinFight brings the held foe in, and the fight then ends when it falls; struck down while out, it leaves nothing to ask", () => {
  const { s, nine } = known();
  killNear(s);
  must(s, { type: "joinFight", foes: [nine.id] });
  assert.ok(inOrder(s, "Skeleton 9") && s.encounter);
  must(s, { type: "harm", actor: nine.id, amount: 500 });
  assert.equal(s.encounter, null);
  const k = known();
  killNear(k.s);
  must(k.s, { type: "harm", actor: k.nine.id, amount: 500 });
  assert.equal(k.s.encounter, null, "none is left: the fight closes as won");
});

test("showing the room by hand during the fight brings in the foes waiting there, and the fight then closes as any other", () => {
  const s = table({ hide: false });
  call(s);
  assert.ok(!inOrder(s, "Skeleton 5"));
  must(s, { type: "revealRegion", region: "barracks" });
  assert.ok(inOrder(s, "Skeleton 5"));
  killNear(s);
  assert.ok(s.encounter, "they fight on");
});

test("a defeat is not held: the party down ends the fight whoever stands outside it", () => {
  const s = table();
  call(s);
  for (const id of ["wizard", "fighter", "rogue", "cleric"]) must(s, { type: "harm", actor: id, amount: 500 });
  assert.equal(s.encounter, null);
});

test("a creature that takes no turn (a foe's Unseen Servant, bond.turn none) does not hold a fight open", () => {
  const s = table({ staged: 0 });
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Servant" });
  const servant = named(s, "Servant");
  servant.bond = { to: named(s, "Skeleton 4").id, turn: "none" };
  call(s);
  assert.ok(!inOrder(s, "Servant") && s.encounter.knew.includes(servant.id), "the hidden case happened: known, in the arena, no turn of its own");
  const ev = [...killNear(s), ...turns(s, 2)];
  assert.equal(s.encounter, null, "the fight closed as won");
  assert.ok(ev.some((e) => e.type === "encounterEnd" && e.result === "victory"));
  assert.equal(held(ev).length, 0);
});

// #2051 (the Cliff Keep rehearsal, finding 4): "Bring them in" left a hero out and every screen said only that he "can't get to the fight". The note says why, and what to do. The 60 ft rule is as it was.
test("a hero too far to be brought in is told why, and to walk in; the 60 ft rule stays, and players are sent the one note as it stands", () => {
  const s = table({ staged: 0 });
  for (const [id, q, r] of [["fighter", -12, 1], ["wizard", -11, 0], ["cleric", -11, 1], ["rogue", 13, -5]]) must(s, { type: "place", actor: id, to: { q, r } });
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: -8, r: 1 } });
  must(s, { type: "startEncounter", center: { q: -12, r: 1 }, radius: 6 });
  assert.ok(!s.encounter.order.some((o) => o.id === "rogue"));
  const r = must(s, { type: "joinFight", who: ["rogue"] });
  const notes = r.events.filter((e) => e.type === "note" && e.why === "joinFight");
  assert.equal(notes.length, 1);
  assert.deepEqual(Object.keys(notes[0]).sort(), ["id", "text", "type", "why"], "no new field");
  assert.equal(notes[0].id, "rogue");
  assert.equal(notes[0].text, `${s.entities.rogue.name} is too far to be brought in: walk into the fight to join.`);
  assert.ok(!s.encounter.order.some((o) => o.id === "rogue"), "still out: the rule is unchanged");
  assert.deepEqual(viewEvents(r.events, s, PAT).filter((e) => e.type === "note"), notes, "a player is sent the same note");
});

test("a hero who cannot act is told that, not that the fight is too far", () => {
  const s = table({ staged: 0 });
  for (const [id, q, r] of [["fighter", -12, 1], ["wizard", -11, 0], ["cleric", -11, 1], ["rogue", 13, -5]]) must(s, { type: "place", actor: id, to: { q, r } });
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: -8, r: 1 } });
  must(s, { type: "startEncounter", center: { q: -12, r: 1 }, radius: 6 });
  s.entities.rogue.hp = 0; s.entities.rogue.cond = { ...s.entities.rogue.cond, stable: true };
  const r = must(s, { type: "joinFight", who: ["rogue"] });
  const note = r.events.find((e) => e.type === "note" && e.why === "joinFight");
  assert.equal(note.text, `${s.entities.rogue.name} can't act, so can't be brought into the fight.`);
});
