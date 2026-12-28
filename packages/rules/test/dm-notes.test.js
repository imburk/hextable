// Two notes to the DM (#2271, the sixth play): a hero set aside who is hit is told of as the DM needs it, and only where the reaction would have changed something; a change of the water makes one
// note naming everyone the engine cannot judge for breath, and none for a creature suffocation can do nothing to. Both are the DM's alone.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" }, KIM = { role: "player", userId: "kim" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const manual = (r, name) => r.events.filter((e) => e.type === "manual" && e.name === name);
function toNobody(s, r, words) {
  for (const who of [PAT, KIM]) {
    assert.deepEqual(viewEvents(r.events, s, who).filter((e) => e.type === "manual"), [], "the note is the DM's alone");
    assert.doesNotMatch(JSON.stringify(view(s, who)), words);
  }
}

// ---------- a hero set aside is hit ----------

// Pat's wizard beside a goblin whose Scimitar bonus is set so that the total is `over` above the wizard's Armor Class, whatever the die shows bar a 1 and a 20.
function hit(over, { seed = 7, how = "dodge", claimed = true, companion = false } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (!["wizard", "fighter", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.wizard.spells.push("shield");
  if (claimed) ok(apply(s, { type: "claim", entity: companion ? "fighter" : "wizard", user: "pat", userName: "Pat" }, PAT));
  s.entities.wizard.reactions = { shield: "ask" };
  for (const [actor, q] of [["wizard", 0], ["m1", 1], ["fighter", -3]]) ok(apply(s, { type: "place", actor, to: { q, r: 0 } }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  ok(apply(s, { type: "stepAway", actor: companion ? "fighter" : "wizard", how }, DM));
  if (companion) s.entities.wizard.bond = { to: "fighter", kind: "companion" };
  for (let i = 0; i < 20 && current(s) !== "m1"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const strike = s.entities.m1.actions.find((a) => a.id === "scimitar").effects[0];
  // One swing on a copy tells the die and the Armor Class it is judged against; the bonus then puts the total where the test wants it.
  const probe = structuredClone(s);
  probe.entities.m1.actions.find((a) => a.id === "scimitar").effects[0].bonus = 40;
  probe.encounter.budget.action = 1;
  const seen = ok(apply(probe, { type: "act", actor: "m1", action: "scimitar", target: "wizard" }, DM)).events.find((e) => e.type === "attack");
  strike.bonus = seen.ac + over - seen.nat;
  s.encounter.budget.action = 1;
  return { s, r: ok(apply(s, { type: "act", actor: "m1", action: "scimitar", target: "wizard" }, DM)), nat: seen.nat, ac: seen.ac };
}

test("a set-aside hero is hit and Shield would have turned it: the note says who was hit by what, why nobody was asked, the total against the Armor Class with it, and what to do by hand", () => {
  for (const claimed of [true, false]) for (const over of [0, 4]) {
    const { s, r, ac, nat } = hit(over, { claimed });
    assert.ok(nat > 1 && nat < 20, "the seed's die is a plain one");
    const n = manual(r, "Shield"), w = s.entities.wizard.name, g = s.entities.m1.name;
    assert.equal(n.length, 1);
    assert.equal(n[0].partial, true);
    assert.equal(n[0].text, `${w} is hit by ${g}'s Scimitar (${ac + over} against Armor Class ${ac}). Nobody was asked about Shield: ${w} is set aside. Shield would turn it: ${ac + over} misses Armor Class ${ac + 5} (${ac} + 5). To use it by hand, take back this hit (its damage and whatever came with it), and count a level 1 spell slot and ${w}'s Reaction as spent. Shield's +5 then lasts until the start of ${w}'s next turn.`);
    assert.equal(s.pending, undefined);
    toNobody(s, r, /Nobody was asked/);
  }
});

test("a companion of a set-aside master gets the same words, naming the master", () => {
  const { s, r } = hit(0, { companion: true });
  const n = manual(r, "Shield"), w = s.entities.wizard.name;
  assert.equal(n.length, 1);
  assert.ok(n[0].text.includes(`Nobody was asked about Shield: ${s.entities.fighter.name}, ${w}'s master, is set aside. Shield would turn it:`), n[0].text);
  assert.deepEqual(manual(hit(8, { companion: true }).r, "Shield"), []);
});

test("a set-aside hero is hit and Shield would not have changed it: no card", () => {
  for (const over of [5, 12]) {
    const { s, r } = hit(over);
    assert.ok(r.events.some((e) => e.type === "attack" && e.hit));
    assert.deepEqual(manual(r, "Shield"), [], `total ${over} over`);
    assert.equal((s.todo?.cards ?? []).filter((c) => c.name === "Shield").length, 0);
  }
});

test("a monster on `ask` keeps its own line, whether or not the reaction would turn the hit", () => {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["fighter", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  Object.assign(s.entities.m1, { spells: ["shield"], slots: { 1: 2 }, slotsMax: { 1: 2 }, reactions: { shield: "ask" }, ac: 1, hp: 500, maxHp: 500 });
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== "fighter"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  s.entities.fighter.attacks[0].bonus = 40;
  const r = ok(apply(s, { type: "attack", actor: "fighter", target: "m1", attack: s.entities.fighter.attacks[0].id }, DM));
  const g = s.entities.m1.name;
  assert.deepEqual(manual(r, "Shield").map((e) => e.text), [`${g} is hit by ${s.entities.fighter.name}'s attack. ${g}'s instruction for Shield is to ask the DM: if you want it taken, apply it by hand and mark ${g}'s Reaction used.`]);
});

// ---------- rising water ----------

const POOL = ["0,0", "1,0", "2,0", "-1,0"];
// A dry room and, round it, creatures of kinds the SRD does not say breathe or not: an Elemental and a Fiend (Azer, Bearded Devil) that can gain Exhaustion, and a Construct and an Elemental (Flying Sword, Gargoyle) that cannot.
function cave(monsters) {
  const s = newGame(3);
  for (const id of Object.keys(s.entities)) if (id !== "fighter") delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) { t.t = "grass"; delete t.h; delete t.depth; }
  s.settings.autoEngage = false;
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -1, r: 0 } }, DM));
  const ids = monsters.map((monster, i) => ok(apply(s, { type: "spawn", monster, at: { q: i, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id);
  // Off the floor, so that rising water goes over them: one standing on the floor is carried up with the surface and is not under it.
  for (const id of ids) s.entities[id].pos = { ...s.entities[id].pos, z: 5 };
  return { s, ids };
}
const rise = (s) => ok(apply(s, { type: "water", level: s.map.levels[0].id, cells: POOL, surface: 20 }, DM));
const names = (s, ids) => ids.map((id) => s.entities[id].name);

test("rising water over several creatures the engine cannot judge makes one card naming them, none for one immune to Exhaustion, and it is not said again", () => {
  const { s, ids } = cave(["animated-flying-sword", "azer-sentinel", "gargoyle"]);
  const [sword, azer, gargoyle] = names(s, ids);
  const r = rise(s);
  const n = manual(r, "Breath");
  assert.equal(n.length, 1, JSON.stringify(n));
  assert.equal(n[0].actor, ids[1], "one creature alone is said as before");
  assert.equal(n[0].text, `${azer} is under water. The SRD does not say whether a creature of its kind breathes, so the engine does not count its breath. The DM decides, and gives it Exhaustion by hand if it needs air (once the DM says it does, once is all it is told).`);
  assert.doesNotMatch(n[0].text, new RegExp(`${sword}|${gargoyle}`));
  toNobody(s, r, /does not say whether/);

  const t = cave(["azer-sentinel", "bearded-devil", "azer-sentinel", "gargoyle"]);
  const who = names(t.s, t.ids), up = rise(t.s);
  const card = manual(up, "Breath");
  assert.equal(card.length, 1);
  assert.equal(card[0].partial, true);
  assert.equal(card[0].actor, null);
  assert.equal(card[0].text, `${who[0]}, ${who[1]} and ${who[2]} are under water. The SRD does not say whether creatures of their kinds breathe, so the engine does not count their breath. The DM decides, and gives Exhaustion by hand to any that needs air (this is said once of each).`);
  assert.equal(t.s.todo.cards.filter((c) => c.name === "Breath").length, 1);
  assert.equal(JSON.stringify(view(t.s, PAT)).includes("does not say whether"), false);
  toNobody(t.s, up, /does not say whether/);
  // Nothing more of them: not as the clock moves, not when the water changes again.
  assert.deepEqual(manual(ok(apply(t.s, { type: "advanceTime", minutes: 1 }, DM)), "Breath"), []);
  assert.deepEqual(manual(ok(apply(t.s, { type: "water", level: t.s.map.levels[0].id, cells: POOL, by: 5 }, DM)), "Breath"), []);
});

test("a tide in a fight: the round that brings the water over them makes one card", () => {
  const { s, ids } = cave(["couatl", "succubus"]);      // flyers: nothing drops them before the water comes
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  ok(apply(s, { type: "water", level: s.map.levels[0].id, cells: POOL, surface: 0, rise: { by: 20, to: 20 } }, DM));
  const out = [];
  const round = s.encounter.round;
  for (let i = 0; i < 20 && s.encounter.round === round; i++) out.push(...ok(apply(s, { type: "endTurn", actor: current(s) }, DM)).events);
  const card = out.filter((e) => e.type === "manual" && e.name === "Breath");
  assert.equal(card.length, 1, JSON.stringify(card));
  for (const name of names(s, ids)) assert.match(card[0].text, new RegExp(name));
});

test("creatures already under water when the clock next moves are named in one card too", () => {
  const { s, ids } = cave([]);
  rise(s);
  const two = ["azer-sentinel", "bearded-devil"].map((monster, i) => ok(apply(s, { type: "spawn", monster, at: { q: 6 + i, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id);
  two.forEach((id, i) => { s.entities[id].pos = { q: i, r: 0, z: 0 }; });
  const card = manual(ok(apply(s, { type: "advanceTime", minutes: 1 }, DM)), "Breath");
  assert.equal(card.length, 1);
  for (const name of names(s, two)) assert.match(card[0].text, new RegExp(name));
});

test("a creature that goes under by itself is said as before", () => {
  const { s } = cave([]);
  rise(s);
  const id = ok(apply(s, { type: "spawn", monster: "azer-sentinel", at: { q: 6, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  s.entities[id].pos = { q: 0, r: 0, z: 0 };                  // it has swum down
  const later = ok(apply(s, { type: "advanceTime", minutes: 1 }, DM));
  const n = manual(later, "Breath");
  assert.equal(n.length, 1);
  assert.equal(n[0].actor, id);
  assert.match(n[0].text, /is under water/);
});
