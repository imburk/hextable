// #1516 (DEBT T218 (1) and (3)): two notes for the DM alone about a fall and a floor players are not sent. Nothing moves differently and no die changes: every game test goes through apply().
// (1) The gravity pass's note for a fall the dice refuse (#1422, engine.js `gravity`) said "the engine has put X on the surface below" for every creature. A creature the party does not know of that is
//     level with a floor players are not sent and loses its flight stays where it is (DEBT T217), so the note now says where the creature is: put below only when it was.
// (3) Reverse Gravity's `upfall` (resolve.js) reads the real map for the ceiling a creature strikes (the lead's ruling, V082, as T252's: a creature cannot rise through a floor). The probe: a creature the
//     players are sent, on the ground under a loft in a room not revealed, stops under the loft and takes the dice of that distance, where with no loft it rises to the top unhurt. The DM alone is told
//     (world.js `underFloorNote`).
// #1517 (DEBT T268; the lead's ruling, V082, as T252's): a rider the party knows of that comes off its mount (`putOff`, resolve.js) is set down where the real map has room, on a floor players are not sent
//     if that is where (it cannot fall through a floor), and standing there it is unseen to them as any creature on such a floor is. The DM alone is told, naming it and where (world.js `floorNote`, `known`).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";
import { unknown } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const manual = (r) => r.events.filter((e) => e.type === "manual");
const shape = (n) => ({ ...n, text: null });
// No player is sent a word of it: not in the events, not in the view.
const dmAlone = (s, r, re) => {
  assert.ok(viewEvents(r.events, s, DM).some((e) => e.type === "manual" && re.test(e.text)), "the DM is sent it");
  assert.equal(viewEvents(r.events, s, PAT).some((e) => re.test(e.text ?? "")), false, "no player is sent it");
  assert.equal(JSON.stringify(viewEvents(r.events, s, PAT)).includes("has not made out"), false);
  assert.equal(JSON.stringify(view(s, PAT)).includes("has not made out"), false);
};

// ---------- (1) the note of a fall the dice refuse ----------

const CELLS = ["5,0", "6,0", "4,0", "5,1", "5,-1", "6,-1", "4,1"];
const BROKEN = [{ name: "Warding", modifiers: [{ on: "damage.taken", op: "add", value: "1d5000" }] }];      // a record that skipped the checker: `roll` refuses these dice
// An open field, a flying sword that cannot hover `z` feet up over 5,0 with a record whose fall cannot be rolled, and a loft `lz` feet up over CELLS in a room not revealed (`loft`: "none", "hidden").
// `hide`: the DM hid the foe, so the party does not know of it.
function field({ z = 30, lz = 30, loft = "hidden", hide = false } = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: [...CELLS, "3,0"], revealed: true });
  if (loft !== "none") {
    s.map.levels.push({ id: "loft", name: "Loft", z: lz, tiles: Object.fromEntries(CELLS.map((k) => [k, { t: "stone" }])) });
    s.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: CELLS, revealed: false });
  }
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  for (const [id, to] of [["wizard", { q: 0, r: 0 }], ["fighter", { q: 5, r: 5 }], ["rogue", { q: -4, r: 4 }], ["cleric", { q: -3, r: 1 }]]) ok(apply(s, { type: "place", actor: id, to }, DM));
  Object.assign(s.entities.fighter, { owner: "pat", ownerName: "Pat" });
  ok(apply(s, { type: "spawn", monster: "animated-flying-sword", at: { q: 2, r: -3 }, name: "Foe" }, DM));      // clear of the loft
  const foe = Object.values(s.entities).find((e) => e.name === "Foe");
  foe.pos = { q: 5, r: 0, z };
  delete foe.hover;
  foe.feats = BROKEN;
  if (hide) foe.hidden = true;
  return { s, id: foe.id, hp: foe.hp };
}
const prone = (t) => ok(apply(t.s, { type: "condition", actor: t.id, condition: "prone", on: true }, DM));
const REFUSED = /could not roll the fall: "1d5000" has dice of 5,000 sides/;
const refused = (r) => manual(r).filter((n) => REFUSED.test(n.text));

test("(1) a fall the dice refuse, in the open: the creature is on the surface below, and the note says so, as before", () => {
  const t = field({ loft: "none" }), r = prone(t), foe = t.s.entities[t.id];
  assert.deepEqual(foe.pos, { q: 5, r: 0, z: 0 });
  assert.equal(foe.hp, t.hp, "no damage");
  assert.equal(refused(r).length, 1);
  assert.equal(refused(r)[0].text, 'Foe fell 30 feet, but the engine could not roll the fall: "1d5000" has dice of 5,000 sides; the most is 1,000. The engine has put Foe on the surface below and dealt no damage. The DM works out the fall (1d6 bludgeoning damage for each 10 feet, up to 20d6, and Prone if that hurt) and mends the record that holds those dice.');
  assert.deepEqual(shape(refused(r)[0]), { type: "manual", actor: null, name: "Falling", partial: true, text: null });
});

test("(1) T217's creature, hidden and level with a loft not revealed, stays where it is when the dice refuse: the note says it was left there, not put on the surface below", () => {
  const t = field({ hide: true }), r = prone(t), foe = t.s.entities[t.id];
  assert.ok(unknown(t.s, foe), "the party does not know of it");
  assert.deepEqual(foe.pos, { q: 5, r: 0, z: 30 }, "it has not moved: it rests on the loft");
  assert.equal(foe.hp, t.hp, "no damage");
  assert.ok(!r.events.some((e) => e.type === "fell" || e.type === "damage"), "nothing of the fall is in the events");
  const notes = manual(r).filter((n) => n.name === "Falling");
  assert.equal(notes.length, 2, "the note of where it is (`rolledOnSent`), then the note of the dice");
  assert.match(notes[0].text, /^Foe can no longer stay in the air, and it is on a level the party has not made out .* It is still there\./);
  assert.equal(refused(r).length, 1);
  const text = notes[1].text;
  assert.equal(notes[1], refused(r)[0]);
  assert.match(text, /^The engine was to roll a fall of 30 feet for Foe, which stays where it is \(the note before this one says why\), but the engine could not roll the fall: "1d5000"/);
  assert.match(text, /The engine has left Foe where it is and dealt no damage, and by the rules there was no fall to work out\. The DM mends the record that holds those dice\.$/);
  assert.doesNotMatch(text, /on the surface below|Foe fell/);
  assert.deepEqual(shape(notes[1]), { type: "manual", actor: null, name: "Falling", partial: true, text: null });
  dmAlone(t.s, r, REFUSED);
  // The same dice and the same events for the players as with no loft, where it does fall and is put below.
  const u = field({ hide: true, loft: "none" }), ru = prone(u);
  assert.deepEqual(u.s.entities[u.id].pos, { q: 5, r: 0, z: 0 });
  assert.match(refused(ru)[0].text, /^Foe fell 30 feet, but .* The engine has put Foe on the surface below/);
  assert.deepEqual(t.s.rng, u.s.rng, "no die is drawn on either table");
  assert.deepEqual(viewEvents(r.events, t.s, PAT), viewEvents(ru.events, u.s, PAT));
});

test("(1) a hidden creature over such a loft comes down onto it: the note gives the distance it fell and the distance rolled, and says it was put below", () => {
  const t = field({ z: 20, lz: 8, hide: true }), r = prone(t), foe = t.s.entities[t.id];
  assert.deepEqual(foe.pos, { q: 5, r: 0, z: 8 }, "it rests on the real map: on the loft");
  assert.equal(foe.hp, t.hp);
  assert.equal(refused(r).length, 1);
  assert.match(refused(r)[0].text, /^Foe fell 12 feet \(rolled as a fall of 20 feet, as the note before this one says\), but the engine could not roll the fall: .* The engine has put Foe on the surface below and dealt no damage\. The DM works out the fall/);
  assert.match(manual(r).filter((n) => n.name === "Falling")[0].text, /^Foe fell 12 feet onto a level the party has not made out/);
  dmAlone(t.s, r, REFUSED);
});

test("(1) a creature the players are sent, level with such a loft, falls to the floor they are sent: put on the surface below, and the note says so", () => {
  const t = field(), r = prone(t), foe = t.s.entities[t.id];
  assert.equal(unknown(t.s, { ...foe, pos: { q: 5, r: 0, z: 30 }, cond: {} }), false, "a flyer level with the loft is known");
  assert.deepEqual(foe.pos, { q: 5, r: 0, z: 0 }, "the engine worked its fall out on the floor players are sent");
  assert.match(refused(r)[0].text, /^Foe fell 30 feet, but the engine could not roll the fall: .* The engine has put Foe on the surface below and dealt no damage\./);
});

// ---------- (3) Reverse Gravity under a floor players are not sent ----------

// Ground from q -16 to 30 and r -12 to 12, all of it revealed; a loft `lz` feet up over q 4 to 6, r -1 to 1, in a room not revealed or revealed (`loft`: "none", "hidden", "shown"). The wizard is far
// west, outside the 50-foot Cylinder cast at 0,0; Pat's fighter stands outside it too unless `fighter` puts it somewhere; a goblin with 5,000 Hit Points stands at 5,0 under the loft (`shed`: the ground under the loft is a room not revealed, so the party does not know of the goblin in it).
function yard({ loft = "hidden", lz = 40, shed = false, fighter = null } = {}) {
  const tiles = {}, roof = {};
  for (let q = -16; q <= 30; q++) for (let r = -12; r <= 12; r++) tiles[`${q},${r}`] = { t: "grass" };
  for (let q = 4; q <= 6; q++) for (let r = -1; r <= 1; r++) roof[`${q},${r}`] = { t: "stone" };
  const levels = [{ id: "g", name: "G", z: 0, tiles }], regions = [{ id: "yard", name: "Yard", level: "g", hexes: Object.keys(tiles).filter((k) => !shed || !Object.hasOwn(roof, k)), revealed: true }];
  if (shed) regions.push({ id: "shed", name: "Shed", level: "g", hexes: Object.keys(roof), revealed: false });
  if (loft !== "none") {
    levels.push({ id: "loft", name: "Loft", z: lz, tiles: roof });
    regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: Object.keys(roof), revealed: loft === "shown" });
  }
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard" && id !== "fighter") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: newMap({ id: "yard", name: "Yard", starts: [{ q: -15, r: 0 }], levels, regions, objects: [] }) }, DM));
  s.settings.autoEngage = false;
  const w = s.entities.wizard;
  Object.assign(w, { pos: { q: -15, r: 0, z: 0 }, slots: { 7: 2 }, slotsMax: { 7: 2 }, hp: 500, maxHp: 500 });
  w.abil.int = 30;
  w.spells.push("reverse-gravity");
  Object.assign(s.entities.fighter, { owner: "pat", ownerName: "Pat", pos: fighter ?? { q: -14, r: 1, z: 0 }, hp: 5000, maxHp: 5000 });
  const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 8 }, name: "Gob" }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[id], { pos: { q: 5, r: 0, z: 0 }, hp: 5000, maxHp: 5000 });
  return { s, id };
}
const cast = (t) => ok(apply(t.s, { type: "cast", actor: "wizard", spell: "reverse-gravity", hex: { q: 0, r: 0 }, slot: 7 }, DM));
const UNDER = /a floor the party has not made out \(Loft, \d+ feet up\)/;
const under = (r) => manual(r).filter((n) => UNDER.test(n.text));
const told = (r) => r.events.filter((e) => !(e.type === "manual" && e.partial));
const fellOf = (r, id) => r.events.find((e) => e.type === "fell" && e.id === id);
const diceOf = (r, id) => r.events.find((e) => e.type === "damage" && (e.id ?? e.target) === id)?.dice?.length ?? 0;

test("(3) the probe: a seen creature on the ground under a loft not revealed stops under it and takes the dice of that distance, where with no loft it rises to the top unhurt; what players are sent differs", () => {
  const a = yard(), b = yard({ loft: "none" });
  assert.equal(unknown(a.s, a.s.entities[a.id]), false, "the players are sent it");
  const ra = cast(a), rb = cast(b);
  assert.deepEqual(a.s.entities[a.id].pos, { q: 5, r: 0, z: 35 }, "under the loft, by the real map");
  assert.equal(fellOf(ra, a.id).feet, 35);
  assert.equal(diceOf(ra, a.id), 3);
  assert.deepEqual(b.s.entities[b.id].pos, { q: 5, r: 0, z: 100 }, "the top of the Cylinder");
  assert.equal(fellOf(rb, b.id), undefined);
  const moved = (t, r) => viewEvents(r.events, t.s, PAT).find((e) => e.type === "moved" && e.id === t.id).path.at(-1).z;
  assert.deepEqual([moved(a, ra), moved(b, rb)], [35, 100], "the stop is sent");
  assert.ok(viewEvents(ra.events, a.s, PAT).some((e) => e.type === "fell" && e.id === a.id), "and so is the fall");
  assert.equal(view(a.s, PAT).map.regions.find((x) => x.id === "loftroom")?.revealed ?? false, false, "the loft's room is still not revealed");
});

test("(3) the DM alone is told that a creature the players are sent stopped under a floor they are not sent", () => {
  const t = yard(), r = cast(t);
  assert.equal(under(r).length, 1);
  const n = under(r)[0];
  assert.deepEqual(shape(n), { type: "manual", actor: t.id, name: "Gob", partial: true, text: null });
  assert.equal(n.text, "Gob, which the party sees, fell upward 35 feet and was stopped under a floor the party has not made out (Loft, 40 feet up). The engine stopped it where the real map does (a creature cannot rise through a floor) and worked out the fall of that distance, so the players are sent where it stopped and what the fall did with no floor over it, where with no such floor it rises on unhurt; the DM settles what they are told of that floor.");
  dmAlone(t.s, r, UNDER);
  assert.ok(r.events.indexOf(n) > r.events.findIndex((e) => e.type === "fell" && e.id === t.id), "after the fall it speaks of");
});

test("(3) nothing moves differently and no die changes: a loft not revealed and the same loft revealed give the same game but for the note", () => {
  const a = yard(), b = yard({ loft: "shown" });
  const ra = cast(a), rb = cast(b);
  assert.equal(under(ra).length, 1);
  assert.equal(under(rb).length, 0, "a ceiling players are sent needs no note");
  assert.deepEqual(a.s.rng, b.s.rng);
  assert.deepEqual(a.s.entities, b.s.entities);
  assert.deepEqual(a.s.effects, b.s.effects);
  assert.deepEqual(ra.events.filter((e) => !under(ra).includes(e) && !/part of its area lies under or over ground/.test(e.text ?? "")), rb.events);
});

test("(3) no note with no loft, for a loft over the top of the Cylinder, or for a creature the party does not know of", () => {
  const none = yard({ loft: "none" });
  assert.equal(under(cast(none)).length, 0);
  const high = yard({ lz: 110 }), rh = cast(high);
  assert.equal(high.s.entities[high.id].pos.z, 100, "it stops at the top, short of the loft");
  assert.equal(under(rh).length, 0, "the loft did not stop it");
  const hid = yard({ shed: true });
  assert.ok(unknown(hid.s, hid.s.entities[hid.id]));
  const r = cast(hid);
  assert.equal(hid.s.entities[hid.id].pos.z, 35, "it stops under the loft all the same");
  assert.ok(unknown(hid.s, hid.s.entities[hid.id]), "and the party still does not know of it");
  assert.equal(under(r).length, 0, "players are sent nothing of it, so there is nothing to tell");
  assert.equal(viewEvents(r.events, hid.s, PAT).some((e) => e.id === hid.id), false);
  // Its dice are the real map's (the ruling leaves where it stops and what it takes alone).
  assert.equal(diceOf(r, hid.id), 3);
});

test("(3) a creature of the party stopped under such a loft is told of too, in its own words, and no room is revealed", () => {
  const t = yard({ fighter: { q: 4, r: 0, z: 0 } }), r = cast(t);
  assert.equal(t.s.entities.fighter.pos.z, 35);
  const mine = under(r).filter((n) => n.actor === "fighter");
  assert.equal(mine.length, 1);
  assert.equal(mine[0].text.startsWith(`${t.s.entities.fighter.name} fell upward 35 feet and was stopped under a floor the party has not made out (Loft, 40 feet up).`), true, "no \"which the party sees\" for one of its own");
  assert.equal(under(r).length, 2, "one for each creature stopped");
  assert.equal(t.s.map.regions.find((x) => x.id === "loftroom").revealed, false);
  dmAlone(t.s, r, UNDER);
});

test("(3) a creature the loft is close over does not rise at all, where with no loft it rises: the DM alone is told, in other words", () => {
  const a = yard({ lz: 5 }), b = yard({ loft: "none" });
  const ra = cast(a), rb = cast(b);
  assert.deepEqual(a.s.entities[a.id].pos, { q: 5, r: 0, z: 0 }, "the floor is within its headroom");
  assert.equal(b.s.entities[b.id].pos.z, 100);
  assert.equal(ra.events.some((e) => e.type === "moved" && e.id === a.id), false);
  assert.equal(under(ra).length, 1);
  assert.equal(under(ra)[0].text, "Gob, which the party sees, was to fall upward and is held where it is by a floor the party has not made out (Loft, 5 feet up) close over it. The engine left it where the real map has it (a creature cannot rise through a floor), so the players are sent a creature that did not rise with no floor over it, where with no such floor it rises; the DM settles what they are told of that floor.");
  dmAlone(a.s, ra, UNDER);
  assert.equal(under(rb).length, 0);
});

test("(3) a rise of less than 10 feet draws no dice and is told all the same; the note draws none either", () => {
  const a = yard({ lz: 12 }), b = yard({ lz: 12, loft: "shown" });
  const ra = cast(a), rb = cast(b);
  assert.equal(a.s.entities[a.id].pos.z, 7);
  assert.equal(diceOf(ra, a.id), 0);
  assert.equal(under(ra).length, 1);
  assert.match(under(ra)[0].text, /fell upward 7 feet and was stopped under a floor the party has not made out \(Loft, 12 feet up\)/);
  assert.deepEqual(a.s.rng, b.s.rng);
  assert.deepEqual(told(ra), told(rb));
});

// ---------- T268: a rider set down on a floor players are not sent ----------

// Open grass, all of it revealed; Jock, a goblin that cannot make the save to stay on, rides Eagle, a Giant Eagle flying `lz` feet up over 4,0. A loft `lz` feet up over 4,0 and the cells round it, in a room
// not revealed or revealed (`loft`: "none", "hidden", "shown"). `hide`: the DM hid the pair, so the party knows of neither. `wiz`: where the party's wizard stands.
const LOFT = ["5,0", "6,0", "4,0", "5,1", "5,-1", "6,-1", "4,1", "3,0", "3,1"];
function ridden({ loft = "hidden", lz = 8, hide = false, wiz = { q: 0, r: 0 } } = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: Object.keys(lv.tiles), revealed: true });
  s.settings.autoEngage = false;
  for (const [id, to] of [["wizard", wiz], ["fighter", { q: -6, r: 0 }], ["rogue", { q: -6, r: 2 }], ["cleric", { q: -6, r: 4 }]]) ok(apply(s, { type: "place", actor: id, to }, DM));
  Object.assign(s.entities.fighter, { owner: "pat", ownerName: "Pat" });
  const spawn = (monster, at, name) => ok(apply(s, { type: "spawn", monster, at, name }, DM)).events.find((e) => e.type === "spawned").id;
  const mid = spawn("giant-eagle", { q: 2, r: -3 }, "Eagle"), rid = spawn("goblin-warrior", { q: -2, r: -5 }, "Jock");
  const m = s.entities[mid], r = s.entities[rid];
  Object.assign(m, { pos: { q: 4, r: 0, z: lz }, hp: 500, maxHp: 500, rider: rid });
  Object.assign(r, { pos: { q: 4, r: 0, z: lz }, hp: 500, maxHp: 500, saveBonus: { dex: -40 }, riding: { on: mid, controlled: false, size: m.size } });
  if (hide) m.hidden = r.hidden = true;
  if (loft !== "none") {
    s.map.levels.push({ id: "loft", name: "Loft", z: lz, tiles: Object.fromEntries(LOFT.map((k) => [k, { t: "stone" }])) });
    s.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: LOFT, revealed: loft === "shown" });
  }
  assert.equal(unknown(s, r), hide, hide ? "the party knows of neither" : "the party knows of the rider, held up by its mount");
  return { s, mid, rid };
}
const SET = /^Jock, which the party saw, (.+) at (-?\d+),(-?\d+) on a floor the party has not made out \(Loft, (\d+) feet up\)\. The engine put it where the real map has it, so standing there it is unseen to the players, as any creature on a floor they are not sent is, and they are sent nothing more of it; the DM settles what they are told of it\.$/;
const setDown = (r) => manual(r).filter((n) => SET.test(n.text));
const knock = (t) => ok(apply(t.s, { type: "condition", actor: t.rid, condition: "prone", on: true }, DM));
// The mount shrinks to Small, so its Small rider no longer fits and is set down on its feet (`putOff` with `prone` false, why "size"), after any action.
const shrink = (t) => { t.s.entities[t.mid].size = "small"; return ok(apply(t.s, { type: "check", actor: "wizard", skill: "athletics" }, DM)); };
const rest = (r) => r.events.filter((e) => !setDown(r).includes(e));

for (const [how, act, words, prone] of [["knocked Prone", knock, "fell off Eagle and was set down, Prone,", true], ["no longer fits, and is set down on its feet", shrink, "could no longer ride Eagle and was set down", false]]) {
  test(`T268: a rider the party knows of that ${how} on a flying mount level with a loft not revealed is set down on the loft, and the DM alone is told, naming it and where`, () => {
    const t = ridden(), r = act(t), jock = t.s.entities[t.rid];
    assert.equal(jock.riding, undefined, "it rides no more");
    assert.equal(!!jock.cond.prone, prone);
    assert.equal(jock.pos.z, 8, "on the loft, where the real map has room");
    assert.ok(unknown(t.s, jock), "standing there it is unseen to the players");
    assert.equal(setDown(r).length, 1, "one note");
    const n = setDown(r)[0], [, said, q, rr, z] = n.text.match(SET);
    assert.deepEqual(shape(n), { type: "manual", actor: t.rid, name: "Jock", partial: true, text: null });
    assert.equal(said, words);
    assert.deepEqual([+q, +rr, +z], [jock.pos.q, jock.pos.r, 8], "where it was set down");
    assert.ok(r.events.indexOf(n) > r.events.findIndex((e) => e.type === "dismounted" && e.id === t.rid), "after the dismount it speaks of");
    dmAlone(t.s, r, SET);
    assert.equal(viewEvents(r.events, t.s, PAT).some((e) => e.id === t.rid || e.actor === t.rid), false, "players are sent nothing of the rider");
  });

  test(`T268: nothing moves differently and no die changes for a rider that ${how}: a loft not revealed and the same loft revealed give the same game but for the note`, () => {
    const a = ridden(), b = ridden({ loft: "shown" }), ra = act(a), rb = act(b);
    assert.equal(setDown(ra).length, 1);
    assert.equal(setDown(rb).length, 0, "a floor players are sent needs no note");
    assert.ok(!unknown(b.s, b.s.entities[b.rid]), "on a revealed loft the rider is seen");
    assert.deepEqual(a.s.rng, b.s.rng);
    assert.deepEqual(a.s.entities, b.s.entities);
    assert.deepEqual(rest(ra), rb.events);
  });
}

test("T268: no note for a rider the party does not know of, nor with no loft (the rider falls, or stays on with no room)", () => {
  const h = ridden({ hide: true }), rh = shrink(h);
  assert.equal(h.s.entities[h.rid].pos.z, 8, "set down on the loft all the same");
  assert.equal(setDown(rh).length, 0, "players were sent nothing of it, so there is nothing to tell");
  const f = ridden({ loft: "none" }), rf = knock(f);
  assert.equal(f.s.entities[f.rid].pos.z, 0, "it fell to the ground");
  assert.equal(setDown(rf).length, 0);
  const n = ridden({ loft: "none" }), rn = shrink(n);
  assert.ok(n.s.entities[n.rid].riding, "no room: it stays on");
  assert.equal(setDown(rn).length, 0);
});

// A rider off a pushed mount (`push` hands `putOff` where the mount stood): the Eagle, standing on the loft by the real map, is pushed by the wizard's Thunderwave along it; Jock fails the save to stay on
// and is set down on the loft beside where the Eagle stood. Pushed inside the action, so the gravity pass that follows reads the rider as players were told of it, in the air (#1452, `comeDown`): it falls
// through to the ground they are sent and the DM is told by that pass's own note. No word of the rider set down on the loft is left: `putOff` asks after the mount has moved, when the rider left level with
// the loft is already one the party does not know of, and a note there would be taken back by the fall's own `floorNote` (an earlier note for the same creature in the action). It ends known, on the ground.
test("T268: a rider off a pushed mount level with a loft not revealed comes down to the ground players are sent, and is not told of as set down on the loft", () => {
  const t = ridden({ wiz: { q: 2, r: 0 } }), s = t.s;
  Object.assign(s.entities.wizard, { slots: { 1: 4 }, slotsMax: { 1: 4 } });
  s.entities.wizard.spells.push("thunderwave");
  s.entities[t.mid].saveBonus = { con: -40 };
  ok(apply(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 12 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "thunderwave", hex: { q: 3, r: 0 } }, DM)), jock = s.entities[t.rid];
  assert.ok(r.events.some((e) => e.type === "dismounted" && e.id === t.rid && e.why === "pushed"), "it came off the pushed mount");
  assert.equal(jock.pos.z, 0, "on the ground players are sent");
  assert.ok(!unknown(s, jock), "known");
  assert.ok(manual(r).some((n) => /^Jock can no longer stay in the air, and it is level with a floor the party has not made out/.test(n.text)), "the gravity pass's note");
  assert.equal(setDown(r).length, 0, "no note of a rider set down on the loft");
});
