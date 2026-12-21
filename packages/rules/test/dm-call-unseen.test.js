// #1719 (the Cliff Keep finale): the DM's own call for initiative leaves out the foes standing where the party has not been shown (the rule of #1449, as for every way a fight starts), and tells the DM alone who
// stays out and where, so a fight that ends at once as won is no mystery. Nothing is brought in or shown.
// #1749 (playtest E1) changed one case of it: where the arena holds no foe the party can know of, the foes on ground not shown are the fight the DM called, and are in the initiative order unseen (every
// participant rolls Initiative). The tests below that had only such foes now give the yard a foe in plain sight ("Near") to keep the #1719 case, and the new case has its own tests at the end and a twin
// in packages/server/test/twin-worlds.test.js ("initiative with every foe unshown").
// #2024 changed the end: a fight is no longer closed as won while such a foe stands in its arena; it stays open and the DM is asked ("Foes still stand"). The three tests below that pinned the old close say so,
// and packages/rules/test/fight-left-out.test.js holds the new rule.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { splitWords } from "../src/todo.js";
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
  const s = table({ foes: 3, near: { q: 4, r: 0 } });
  const r = must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  for (const n of ["Ledge 1", "Ledge 2", "Ledge 3"]) assert.equal(inFight(s, n), false, `${n} stays out`);
  assert.equal(s.encounter.order.length, 5, "the four heroes and the foe in the yard");
  assert.equal(s.map.regions.find((x) => x.id === "ledge").revealed, false, "the ledge is not shown");
  const notes = r.events.filter((e) => e.type === "manual");
  assert.equal(notes.length, 1);
  assert.equal(notes[0].partial, true);
  assert.equal(notes[0].text, "3 creatures stay out of this fight, where the party has not been shown. They are: Ledge 1, Ledge 2, Ledge 3 (The ledge). Show The ledge (Map, sight and light) and they join the fight at once.");
  assert.ok(viewEvents(r.events, s, DM).includes(notes[0]), "the DM is sent it");
  const told = viewEvents(r.events, s, PAT);
  assert.ok(!told.some((e) => e.type === "manual" || e.type === "region"));
  assert.ok(!JSON.stringify(told).includes("where the party has not been shown"));
  assert.ok(!JSON.stringify(told).includes("Ledge"), "a player is sent nothing of them or their place");
  assert.ok(!JSON.stringify(view(s, PAT)).includes("Ledge"));
});

test("one foe, and a foe in the yard in plain sight: the line names only what stays out, in the singular", () => {
  const s = table({ foes: 1, near: { q: 4, r: 0 } });
  const r = must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  assert.ok(inFight(s, "Near") && !inFight(s, "Ledge 1"));
  const note = r.events.find((e) => e.type === "manual");
  assert.equal(note.text, "One creature stays out of this fight, where the party has not been shown. It is: Ledge 1 (The ledge). Show The ledge (Map, sight and light) and it joins the fight at once.");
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
  assert.match(r.events.find((e) => e.type === "manual").text, /^One creature stays out of this fight, where the party has not been shown\. It is: Ledge 2 /, "the hidden one is the DM's own");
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
  const s = table({ foes: 3, near: { q: 4, r: 0 } });
  named(s, "Ledge 3").hidden = true;
  must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  assert.ok(!inFight(s, "Ledge 1") && !inFight(s, "Ledge 2"));
  const r = must(s, { type: "revealRegion", region: "ledge" });
  assert.ok(inFight(s, "Ledge 1") && inFight(s, "Ledge 2"), "both are in the running fight");
  assert.ok(!inFight(s, "Ledge 3"), "the hidden one stays the DM's own");
  assert.ok(r.events.some((e) => e.type === "region"));
});

// A fight won with a foe left standing outside the order (#1719): the DM alone is told, naming them.
// The foe in the yard ("Near"), where there is one, is the fight; it is struck down and the turns go on until the fight ends.
const won = (s) => {
  must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  const events = [], near = named(s, "Near");
  if (near && inFight(s, "Near")) events.push(...must(s, { type: "harm", actor: near.id, amount: 500 }).events);
  for (let i = 0; i < 12 && s.encounter; i++) events.push(...must(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }).events);
  assert.equal(s.encounter, null, "the fight is over");
  return events;
};
const wonNote = (events) => events.filter((e) => e.type === "manual" && e.name === "Fight won");
const heldNote = (events) => events.filter((e) => e.type === "manual" && e.name === "Foes still stand");
// The fight the DM called is won with the foes outside it standing (#2024): it is not closed; the turns go on with the heroes and the DM is asked once.
const heldOpen = (s) => {
  must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  const events = [], near = named(s, "Near");
  if (near && inFight(s, "Near")) events.push(...must(s, { type: "harm", actor: near.id, amount: 500 }).events);
  for (let i = 0; i < 12; i++) events.push(...must(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }).events);
  assert.ok(s.encounter, "the fight is still on");
  return events;
};

test("a won fight with foes standing on the unshown ledge stays open and asks the DM alone, naming them and the place (#2024: it used to close with a note)", () => {
  const s = table({ foes: 2, near: { q: 4, r: 0 } });
  const events = heldOpen(s);
  assert.ok(!events.some((e) => e.type === "encounterEnd"), "no end, no rewards");
  const notes = heldNote(events);
  assert.equal(notes.length, 1, "asked once, not at every turn");
  assert.equal(notes[0].partial, true);
  assert.equal(notes[0].text, "Foes still stand: 2 are outside the initiative order, so the fight is not over. Ledge 1, Ledge 2 (not shown to the party: The ledge). Bring them in (the desk's Show it shows the room and rolls Initiative), or end the fight.");
  assert.ok(viewEvents(events, s, DM).includes(notes[0]), "the DM is sent it");
  const told = viewEvents(events, s, PAT);
  assert.ok(!told.some((e) => e.type === "manual"));
  assert.ok(!JSON.stringify(told).includes("Foes still stand") && !JSON.stringify(told).includes("Ledge"), "a player is sent nothing of them");
  assert.ok(!JSON.stringify(view(s, PAT)).includes("Ledge") && !JSON.stringify(view(s, PAT)).includes("outAsked"));
});

test("a foe in sight but outside the order (a late spawn, or kept out) holds the fight open too, named without a place to show", () => {
  const s = table({ foes: 0, near: { q: 4, r: 0 } });
  must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  const near = named(s, "Near");
  s.encounter.order = s.encounter.order.filter((o) => o.id !== near.id);   // outside the order, in a shown yard and in the arena
  s.encounter.turn = Math.min(s.encounter.turn, s.encounter.order.length - 1);
  const events = [];
  for (let i = 0; i < 12; i++) events.push(...must(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }).events);
  assert.ok(s.encounter, "still on");
  const notes = heldNote(events);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].text, "Foes still stand: one is outside the initiative order, so the fight is not over. Near. Bring it in (the desk's Show it shows them and rolls Initiative), or end the fight.");
  assert.ok(!viewEvents(events, s, PAT).some((e) => e.type === "manual"));
});

test("a won fight says nothing of a foe that is hidden, dead, out of range, melded or asleep, nor when the foe in the order was beaten with none outside", () => {
  const s = table({ foes: 4, near: { q: 4, r: 0 } });
  named(s, "Ledge 1").hidden = true;
  Object.assign(named(s, "Ledge 2"), { hp: 0, dead: true });
  named(s, "Ledge 3").melded = true;
  named(s, "Ledge 4").cond.unconscious = {};
  // One more awake foe, in a shown place but beyond the arena (a radius of 8 round (2,0)).
  const lv = s.map.levels[0], faraway = Object.keys(lv.tiles).map((k) => k.split(",").map(Number)).find(([q, r]) => Math.max(Math.abs(q - 2), Math.abs(r), Math.abs(q - 2 + r)) > 12);
  assert.ok(faraway, "the map has room beyond the arena");
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: faraway[0], r: faraway[1] }, name: "Far" });
  const events = won(s);
  assert.equal(events.find((e) => e.type === "encounterEnd")?.result, "victory", "the fight closed as won: none of them holds it open (#2024)");
  assert.deepEqual(heldNote(events), [], "and no \"Foes still stand\" card is made");
  assert.deepEqual(wonNote(events), [], "nor the old \"Fight won\" note");
});

test("a fight lost, or ended by the DM, says nothing of foes outside it", () => {
  const s = table({ foes: 2, near: { q: 4, r: 0 } });
  must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  const r = must(s, { type: "endEncounter" });
  assert.deepEqual(wonNote(r.events), []);
});

// ---- #1749 (playtest E1): the DM's call where every foe of the arena stands on ground not shown ----
// By the rules every participant of a combat rolls Initiative, seen or not. The fight the DM called is with them, so they are in the order, unseen: it used to start with the heroes alone and end as
// won at the first turn's end. The players are sent what they are of any creature in a fight that the party does not know of: no entry, no roll, no name; "someone" acts, or nothing is said.
const turnTo = (s, pred) => { const events = []; for (let i = 0; i < 12 && s.encounter && !pred(s.entities[s.encounter.order[s.encounter.turn].id]); i++) events.push(...must(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }).events); return events; };

test("every foe unshown: the DM's call puts them in the initiative order, unseen, and tells the DM alone in words that stand whole on the card", () => {
  const s = table({ foes: 3 });
  const r = must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  for (const n of ["Ledge 1", "Ledge 2", "Ledge 3"]) assert.equal(inFight(s, n), true, `${n} is in the order`);
  assert.equal(s.encounter.order.length, 7, "the four heroes and the three on the ledge");
  assert.equal(s.map.regions.find((x) => x.id === "ledge").revealed, false, "the ledge is not shown");
  const notes = r.events.filter((e) => e.type === "manual");
  assert.equal(notes.length, 1);
  assert.equal(notes[0].partial, true);
  assert.equal(notes[0].text, "Every foe of this fight stands where the party has not been shown. They are in the initiative order unseen: Ledge 1, Ledge 2, Ledge 3 (The ledge). The players are told only that someone they cannot see acts, or nothing (the table's setting for unseen turns), never who or how many. Show The ledge (Map, sight and light) when the party sees them.");
  assert.equal(splitWords(notes[0].text).happened, "Every foe of this fight stands where the party has not been shown.", "the card's first line is a whole sentence");
  assert.ok(s.todo.cards.some((c) => c.kind === "manual" && c.text === notes[0].text), "and the card holds the whole of it");
  // The players: the fight has begun, with the heroes in its order and nothing of the three.
  const told = viewEvents(r.events, s, PAT), start = told.find((e) => e.type === "encounterStart");
  assert.equal(start.order.length, 4);
  assert.ok(!told.some((e) => e.type === "manual" || e.type === "region"));
  const sent = view(s, PAT);
  assert.ok(!JSON.stringify(told).includes("Ledge") && !JSON.stringify(sent).includes("Ledge"), "a player is sent nothing of them or their place");
  for (const n of ["Ledge 1", "Ledge 2", "Ledge 3"]) assert.equal(sent.entities[named(s, n).id], undefined);
  assert.equal(sent.encounter.order.filter((o) => o.id).length, 4);
});

test("every foe unshown: the fight is not won at the first turn's end, and an unseen turn is told as someone's, never whose", () => {
  const s = table({ foes: 2 });
  must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  const events = turnTo(s, (e) => e.side === "foe");
  assert.ok(s.encounter, "the fight goes on");
  const foe = s.entities[s.encounter.order[s.encounter.turn].id];
  assert.match(foe.name, /^Ledge/);
  const sent = view(s, PAT);
  assert.deepEqual(sent.encounter.order[sent.encounter.turn], { someone: true }, "the order shows someone's turn");
  assert.ok(!JSON.stringify(sent).includes("Ledge"));
  const told = viewEvents(events, s, PAT);
  assert.ok(told.some((e) => e.type === "turn" && e.someone === true && e.id === undefined), "and the turn is told as someone's");
  assert.ok(!JSON.stringify(told).includes(foe.id));
  // Through a whole round and more: still no victory.
  for (let i = 0; i < 9; i++) must(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id });
  assert.ok(s.encounter && s.encounter.round >= 2);
  // Under the table's quiet setting nothing is said of the turn.
  must(s, { type: "setting", key: "unseenTurns", value: "quiet" });
  const quiet = turnTo(s, (e) => e.side === "foe");
  assert.ok(!viewEvents(quiet, s, PAT).some((e) => e.type === "turn" && e.someone));
  assert.equal(view(s, PAT).encounter.turn, -1);
});

test("every foe unshown: showing the ledge then shows them where they are in the order, with no second roll", () => {
  const s = table({ foes: 2 });
  must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  const before = JSON.stringify(s.encounter.order);
  const r = must(s, { type: "revealRegion", region: "ledge" });
  assert.equal(JSON.stringify(s.encounter.order), before, "the order is as it was");
  assert.ok(!r.events.some((e) => e.type === "joined"));
  assert.equal(view(s, PAT).encounter.order.filter((o) => o.id).length, 6, "the players now see them in it");
});

test("every foe unshown: one the DM hid stays the DM's own, and a fight with nobody to bring in starts as before", () => {
  const s = table({ foes: 2 });
  named(s, "Ledge 1").hidden = true;
  const r = must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  assert.ok(inFight(s, "Ledge 2") && !inFight(s, "Ledge 1"));
  assert.equal(named(s, "Ledge 1").hidden, true, "and it is not revealed");
  assert.match(r.events.find((e) => e.type === "manual").text, /^Every foe of this fight stands where the party has not been shown\. It is in the initiative order unseen: Ledge 2 \(The ledge\)\./);
  const alone = table({ foes: 1 });
  named(alone, "Ledge 1").hidden = true;
  const q = must(alone, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  assert.equal(alone.encounter.order.length, 4, "the heroes alone, as before");
  assert.ok(!q.events.some((e) => e.type === "manual"));
});

test("the DM's lines about foes outside a fight open with a sentence that stands whole on the card, however many are named", () => {
  const big = () => { const s = table({ foes: 4, near: { q: 4, r: 0 } }); for (const e of Object.values(s.entities)) if (/^Ledge/.test(e.name)) e.name = `${e.name}, the long-named sentinel of the drowned gate`; return s; };
  const s = big(), r = must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  const out = r.events.find((e) => e.type === "manual");
  assert.ok(out.text.length > 160);
  assert.equal(splitWords(out.text).happened, "4 creatures stay out of this fight, where the party has not been shown.");
  const events = [...must(s, { type: "harm", actor: named(s, "Near").id, amount: 500 }).events];
  for (let i = 0; i < 12; i++) events.push(...must(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }).events);
  assert.equal(splitWords(heldNote(events)[0].text).happened, "Foes still stand: 4 are outside the initiative order, so the fight is not over.");
  const t = table({ foes: 4 });
  for (const e of Object.values(t.entities)) if (/^Ledge/.test(e.name)) e.name = `${e.name}, the long-named sentinel of the drowned gate`;
  const all = must(t, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 }).events.find((e) => e.type === "manual");
  assert.ok(!splitWords(all.text).happened.endsWith("…"));
});
