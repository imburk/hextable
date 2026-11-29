// hitWall (#976, DEBT W72): an attack at a map wall, built to docs/specs/rules-expansion.md, C2 "Build notes (hitWall)". Every game test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { HIT_ON, nearestSegment } from "../src/walls.js";

const seg = (id, a, b) => ({ id, kind: "wall", a, b });

test("nearest wall: the segment passing nearest the point, within 2.5 feet, the first of a tie, none if none is near", () => {
  const list = [seg("far", [0, 20], [10, 20]), seg("near", [0, 2], [10, 2]), seg("twin", [0, 2], [10, 2])];
  assert.equal(HIT_ON, 2.5);
  assert.equal(nearestSegment(list, [5, 0]).seg.id, "near", "the nearest, and the earlier of two that tie");
  assert.equal(nearestSegment(list, [5, 0]).d, 2);
  assert.equal(nearestSegment(list, [5, -0.4]).seg.id, "near");
  assert.equal(nearestSegment(list, [5, -0.6]), null, "2.6 feet away is not within 2.5");
  assert.equal(nearestSegment(list, [5, -0.5]).seg.id, "near", "2.5 feet exactly is");
  assert.equal(nearestSegment(list, [30, 2]), null, "past the end the distance is to the end point");
  assert.equal(nearestSegment(list, [12, 2]).seg.id, "near", "2 feet past the end is near the end point");
  assert.equal(nearestSegment([], [0, 0]), null);
  assert.equal(nearestSegment(list, [5, 18], 5).seg.id, "far", "a wider window can be asked for");
});

// ---- the action ----
import { apply } from "../src/engine.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { newGame } from "../src/scenario.js";
import { barriers } from "../src/walls.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const bad = (s, a, re, ctx = DM) => { const before = JSON.stringify(s), r = apply(s, a, ctx); assert.ok(!r.ok, "refused"); if (re) assert.match(r.error, re); assert.equal(JSON.stringify(s), before, "and nothing changed"); return r; };
// Open grass, a Wall of Stone of ten panels down the line x = 20 feet (the east side of (3,0)), the fighter standing at (3,0) beside it, 5 feet from the line.
function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", 3, 0], ["rogue", -4, 4], ["cleric", -1, 1]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  s.entities.wizard.spells.push("wall-of-stone");
  Object.assign(s.entities.wizard, { slots: { 5: 3 }, slotsMax: { 5: 3 } });
  ok(apply(s, { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, hex: { q: 4, r: 0 } }, DM));
  return s;
}
const panels = (s) => s.map.walls.filter((w) => w.from);
const hit = (extra = {}) => ({ type: "hitWall", actor: "fighter", at: { x: 20, y: 1 }, attack: "longsword", ...extra });
// Make the fighter's longsword surely hit (a natural 1 still misses), and give it a fixed dice-free damage.
const sure = (s, over = {}) => Object.assign(s.entities.fighter.attacks.find((a) => a.id === "longsword"), { bonus: 100, damage: "+7", ...over });
// A seed whose first d20 is not a 1 or a 20, so the tests that need a plain hit or miss do not depend on luck.
const seedWhere = (ok20) => { for (let n = 1; n < 400; n++) { const s = field(n), r = apply(s, hit(), DM); const a = r.events?.find((e) => e.type === "attack"); if (a && ok20(a.nat)) return n; } throw new Error("no seed"); };
const plain = seedWhere((n) => n > 1 && n < 20);

test("a hit on a panel lowers its Hit Points and says so; the roll is against the panel's AC; the panel stays, the rest are untouched", () => {
  const s = field(plain); sure(s);
  const r = ok(apply(s, hit(), DM)), a = r.events.find((e) => e.type === "attack");
  assert.equal(a.target, null); assert.equal(a.wall, true); assert.equal(a.ac, 15); assert.equal(a.hit, true); assert.equal(a.actor, "fighter");
  assert.deepEqual(panels(s).map((w) => w.hp).sort((x, y) => x - y), [173, ...Array(9).fill(180)], "7 damage to one panel");
  assert.ok(r.events.some((e) => e.type === "note" && e.id === "fighter" && /7 damage/.test(e.text)));
  assert.equal(panels(s).length, 10);
  assert.equal(s.map.walls.find((w) => w.hp === 173).id, panels(s).find((w) => w.a[1] <= 1 && w.b[1] >= 1).id, "the panel the point was on");
});

test("0 Hit Points removes the panel by the map's own unwall: movement and sight through the gap open, the other panels and the lasting effect stay", () => {
  const s = field(plain); sure(s);
  const id = panels(s).find((w) => w.a[1] <= 1 && w.b[1] >= 1).id;
  s.map.walls.find((w) => w.id === id).hp = 5;
  const fx = s.effects.find((x) => x.spell === "wall-of-stone");
  const r = ok(apply(s, hit(), DM));
  assert.equal(s.map.walls.some((w) => w.id === id), false, "gone");
  assert.equal(panels(s).length, 9);
  assert.ok(r.events.some((e) => e.type === "mapEdit"));
  const B = barriers(s.map);
  assert.equal(B.blocked("ground", { q: 3, r: 1 }, { q: 4, r: 1 }, "move"), false, "the step through it is open");
  assert.equal(B.blocked("ground", { q: 3, r: 1 }, { q: 4, r: 1 }, "sight"), false, "and the look");
  assert.ok(s.effects.find((x) => x.id === fx.id) && !s.effects.find((x) => x.id === fx.id).ended, "the lasting effect stays while other panels stand");
  // Ending the effect later skips the id that is already gone.
  ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
  assert.equal(s.map.walls.length, 0);
});

test("Poison and Psychic damage does nothing to a panel; any other type lowers it", () => {
  for (const dtype of ["poison", "psychic"]) {
    const s = field(plain); sure(s, { dtype }); const before = JSON.stringify(panels(s).map((w) => w.hp));
    const r = ok(apply(s, hit(), DM));
    assert.equal(JSON.stringify(panels(s).map((w) => w.hp)), before, dtype);
    assert.ok(r.events.some((e) => e.type === "note" && /does nothing/.test(e.text)));
  }
  const s = field(plain); sure(s, { dtype: "fire" });
  ok(apply(s, hit(), DM));
  assert.equal(Math.min(...panels(s).map((w) => w.hp)), 173);
});

test("a miss changes nothing but the dice", () => {
  const s = field(plain); sure(s, { bonus: -100 });
  const snap = () => JSON.stringify({ ...s, rng: 0, timeline: 0 }), before = snap(), r = ok(apply(s, hit(), DM)), a = r.events.find((e) => e.type === "attack");
  assert.equal(a.hit, false);
  assert.ok(!r.events.some((e) => e.type === "note" || e.type === "mapEdit"));
  assert.ok(snap() === before, "the map and the creatures are as they were");
});

test("a natural 20 hits whatever the Armor Class and doubles the damage dice; a natural 1 misses whatever the bonus", () => {
  let twenty = null, one = null;
  for (let n = 1; n < 600 && !(twenty && one); n++) { const s = field(n); sure(s, { bonus: -50, damage: "1d8+3" }); s.map.walls.forEach((w) => { w.ac = 100; }); const a = apply(s, hit(), DM).events?.find((e) => e.type === "attack"); if (a?.nat === 20) twenty ??= [n, s, a]; }
  for (let n = 1; n < 600 && !one; n++) { const s = field(n); sure(s); const a = apply(s, hit(), DM).events?.find((e) => e.type === "attack"); if (a?.nat === 1) one = [n, s, a]; }
  assert.ok(twenty && one);
  assert.equal(twenty[2].hit, true); assert.equal(twenty[2].crit, true);
  assert.ok(Math.min(...panels(twenty[1]).map((w) => w.hp)) < 180);
  assert.equal(one[2].hit, false); assert.equal(one[2].crit, false);
  assert.equal(Math.min(...panels(one[1]).map((w) => w.hp)), 180);
});

test("a wall with no Hit Points is rolled at and the DM is told to judge it; nothing in the map changes", () => {
  const s = field(plain); sure(s);
  s.map.walls.push({ id: "plain", level: "ground", kind: "wall", a: [12, -3], b: [12, 3] });
  const before = JSON.stringify(s.map);
  const r = ok(apply(s, hit({ at: { x: 12, y: 0 } }), DM)), a = r.events.find((e) => e.type === "attack"), m = r.events.find((e) => e.type === "manual");
  assert.ok(a && a.hit === undefined && a.ac === undefined && a.wall === true);
  assert.ok(m && m.partial === true && /no Armor Class or Hit Points/.test(m.text) && /7 slashing/.test(m.text));
  assert.equal(JSON.stringify(s.map), before);
});

test("refused, and nothing changes: no wall near the point, out of reach, an unknown attack, a window, fields of an attack at a creature, a player naming a wall", () => {
  const s = field(plain), player = { role: "player", userId: "u1" };
  s.entities.fighter.owner = "u1";
  s.map.walls.push({ id: "win", level: "ground", kind: "window", a: [-30, 0], b: [-30, 10] });
  bad(s, hit({ at: { x: 25, y: 1 } }), /No such wall/);                                   // 5 feet from the line: not within 2.5
  bad(s, hit({ at: { x: 20 } }), /Pick a point/);
  bad(s, hit({ attack: "nope" }), /Unknown attack/);
  bad(s, hit({ attack: undefined }), /Choose an attack/);
  bad(s, hit({ level: "nowhere" }), /No such wall/);
  bad(s, hit({ at: { x: -30, y: 5 } }), /No such wall/);                                  // a window is not a wall
  bad(s, hit({ target: "rogue" }), /not at a wall/);
  bad(s, hit({ option: "grapple" }), /not at a wall/);
  bad(s, hit({ adv: "advantage" }), /Only the DM grants/, player);                        // a player's `adv` is refused as `attack` refuses it
  bad(s, hit({ wall: panels(s)[0].id }), /not the wall/, player);                           // a player never names a wall by id
  bad(s, hit({ wall: "no-such" }), /No such wall/);                                         // the DM may, and is refused for one that is not there
  ok(apply(s, hit({ at: undefined, wall: panels(s)[5].id }), DM));                          // but is reached from here? the fighter is 5 feet from every panel's line
  s.entities.rogue.pos = { ...s.entities.rogue.pos };
  bad(s, { ...hit({ actor: "rogue", attack: s.entities.rogue.attacks[0].id }) }, /out of reach/);       // the rogue is far from the wall
  s.entities.fighter.hp = 0;
  bad(s, hit(), /down/);
});

test("reach: a melee attack reaches a wall within its reach of the creature's space; a thrown javelin reaches its long range", () => {
  const s = field(plain); sure(s);
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 2, r: 0 } }, DM));              // 10 feet from the line: 7.5 from the edge of its space
  bad(s, hit(), /out of reach/);
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 2, r: 1 } }, DM));              // 7.5 feet from the line: 5 from the edge of its space, the reach of a sword
  ok(apply(s, hit(), DM));
  const t = field(plain);
  ok(apply(t, { type: "place", actor: "fighter", to: { q: -3, r: 0 } }, DM));
  bad(t, hit(), /out of reach/);
  const r = ok(apply(t, hit({ attack: "javelin-thrown" }), DM));
  assert.ok(r.events.some((e) => e.type === "attack" && e.wall));
});

test("a player names a point and is sent the attack; a wall the party is not sent is no wall", () => {
  const s = field(plain), player = { role: "player", userId: "u1" };
  s.entities.fighter.owner = "u1"; sure(s);
  ok(apply(s, hit(), player));
  assert.equal(Math.min(...panels(s).map((w) => w.hp)), 173);
});

test("in a fight it costs one attack: the action, then the attacks Extra Attack left; with none left it is refused", () => {
  const s = field(plain); sure(s);
  s.entities.fighter.features.extraAttack = 1;
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -6, r: 4 }, name: "Gob" }, DM));
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  const turn = (x) => x.encounter.order[x.encounter.turn].id;
  while (turn(s) !== "fighter") ok(apply(s, { type: "endTurn", actor: turn(s) }, DM));
  const b = s.encounter.budget;
  assert.equal(b.action, 1);
  ok(apply(s, hit(), DM));
  assert.equal(b.action, 0, "the Attack action is spent");
  ok(apply(s, hit(), DM));
  assert.equal(s.encounter.budget.attacks, undefined, "and the one attack Extra Attack left");
  bad(s, hit(), /action/);
  // Not its turn.
  const t = field(plain); sure(t);
  ok(apply(t, { type: "spawn", monster: "goblin-warrior", at: { q: -6, r: 4 }, name: "Gob" }, DM));
  ok(apply(t, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  const other = ["fighter", "wizard", "rogue", "cleric"].find((id) => t.encounter.order.some((o) => o.id === id) && id !== t.encounter.order[t.encounter.turn].id);
  bad(t, hit({ actor: other, attack: t.entities[other].attacks[0].id }), /turn/);
});

test("undo puts the state back byte for byte, and redo repeats it", () => {
  const s = field(plain); sure(s); s.map.walls.find((w) => w.id === panels(s).find((x) => x.a[1] <= 1 && x.b[1] >= 1).id).hp = 4;
  const h = createHistory(), before = JSON.stringify(s), m0 = mark(s), a = hit(), r = ok(apply(s, a, DM));
  h.record(m0, s, describeStep(a, r.events, m0, s));
  const after = JSON.stringify(s);
  assert.equal(panels(s).length, 9);
  assert.ok(h.undo(s));
  assert.equal(JSON.stringify(s), before, "byte for byte");
  assert.ok(h.redo(s));
  assert.equal(JSON.stringify(s), after);
  assert.match(describeStep(a, r.events, m0, s).label ?? describeStep(a, r.events, m0, s), /attacked a wall/);
});

test("a monster's own weapon action is made at a wall as it is at a creature: its first damage, the rest told to the DM", () => {
  const s = field(plain);
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 1 }, name: "Gob" }, DM));
  const g = Object.values(s.entities).find((e) => e.name === "Gob");
  g.actions.find((x) => x.id === "scimitar").effects[0].bonus = 100;
  const r = ok(apply(s, { type: "hitWall", actor: g.id, at: { x: 20, y: 1 }, attack: "scimitar" }, DM));
  assert.ok(r.events.some((e) => e.type === "attack" && e.actor === g.id && e.wall));
  assert.ok(r.events.some((e) => e.type === "manual" && /does more on a hit/.test(e.text)), "the Advantage rider is the DM's");
  bad(s, { type: "hitWall", actor: g.id, at: { x: 20, y: 1 }, attack: "nope" }, /Unknown attack|not a weapon attack/);
});

test("the hit is a copy-on-write: the walls array and the record the restore copy holds are never written to", () => {
  const s = field(plain); sure(s);
  const walls = s.map.walls, recs = JSON.stringify(walls);
  ok(apply(s, hit(), DM));
  assert.notEqual(s.map.walls, walls, "a new array");
  assert.equal(JSON.stringify(walls), recs, "the old one is as it was");
});

// ---------- #989: the DM's adv, underwater weapons, another wall in the way ----------
const att = (r) => r.events.find((e) => e.type === "attack");
const wet = (s, z = -10) => { for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "water", depth: 40 }; s.entities.fighter.pos = { ...s.entities.fighter.pos, z }; };

test("the DM's adv applies to the roll at a wall (two dice, the reason told); a bad value is refused; no roll made is told, not dropped", () => {
  const s = field(plain); sure(s);
  const a = att(ok(apply(s, hit({ adv: "advantage" }), DM)));
  assert.equal(a.mode, "adv"); assert.deepEqual(a.why, ["DM grants Advantage"]); assert.equal(a.rolls.length, 2);
  const d = att(ok(apply(field(plain), hit({ adv: "disadvantage" }), DM)));
  assert.equal(d.mode, "dis"); assert.deepEqual(d.why, ["DM grants Disadvantage"]);
  bad(field(plain), hit({ adv: "lots" }), /'advantage' or 'disadvantage'/);
  const s2 = field(plain); s2.entities.fighter.attacks.find((x) => x.id === "longsword").bonus = null;
  const r = ok(apply(s2, hit({ adv: "advantage" }), DM));
  assert.ok(r.events.some((e) => e.type === "manual" && /no attack roll was made/.test(e.text)));
});

test("under water: a melee weapon without Piercing has Disadvantage; a Swim Speed, a Piercing weapon, an Unarmed Strike or dry land do not", () => {
  const why = (setup, id = "longsword") => { const s = field(plain); sure(s); wet(s); setup?.(s); return att(ok(apply(s, hit({ attack: id }), DM))); };
  assert.deepEqual(why().why, ["weapon underwater"]); assert.equal(why().mode, "dis");
  assert.equal(why((s) => { s.entities.fighter.speeds = { ...s.entities.fighter.speeds, swim: 30 }; }).mode, "normal", "a Swim Speed");
  assert.equal(why(null, "javelin").mode, "normal", "Piercing");
  assert.equal(why(null, "unarmed-strike").mode, "normal", "an Unarmed Strike is no weapon attack");
  const s = field(plain); sure(s); assert.equal(att(ok(apply(s, hit(), DM))).mode, "normal", "dry land");
});

test("under water: a ranged weapon attack has Disadvantage within normal range and automatically misses beyond it, a panel unharmed", () => {
  const s = field(plain); wet(s);
  const f = s.entities.fighter, jav = f.attacks.find((x) => x.id === "javelin-thrown");
  Object.assign(jav, { bonus: 100, damage: "+7" });
  const a = att(ok(apply(s, hit({ attack: "javelin-thrown" }), DM)));
  assert.deepEqual([a.mode, a.why], ["dis", ["ranged weapon underwater"]]);
  const s2 = field(plain); wet(s2); Object.assign(s2.entities.fighter.attacks.find((x) => x.id === "javelin-thrown"), { bonus: 100, damage: "+7", range: [1, 60] });
  const r = ok(apply(s2, hit({ attack: "javelin-thrown" }), DM)), m = att(r);
  assert.deepEqual(m.why, ["beyond normal range underwater"]); assert.equal(m.hit, false); assert.equal(m.crit, false);
  assert.ok(panels(s2).every((w) => w.hp === 180), "nothing hurt");
});

test("another wall between the attacker and the struck wall: refused as Total Cover, nothing changes; a wall that only touches the end, or a window, does not", () => {
  const s = field(plain); sure(s);
  s.map.walls.push({ id: "win", level: "ground", kind: "window", a: [17.5, -10], b: [17.5, 10] });
  ok(apply(structuredClone(s), hit(), DM));                                                          // a window blocks no sight: not cover
  s.map.walls.push({ id: "block", level: "ground", kind: "wall", a: [17.5, -10], b: [17.5, 10] });
  bad(s, hit(), /Another wall is in the way/);
});

test("Sneak Attack is not applied to a wall: it is not a creature (a finesse attack with Advantage, which would add it at a creature)", () => {
  const mk = () => { const s = field(plain); Object.assign(s.entities.fighter.features, { sneak: "1d6" }); s.entities.fighter.attacks.push({ id: "rapier", name: "Rapier", type: "melee", reach: 5, bonus: 100, damage: "+7", dtype: "piercing", finesse: true }); return s; };
  const s = mk(), r = ok(apply(s, hit({ attack: "rapier", adv: "advantage" }), DM));
  assert.equal(att(r).mode, "adv");
  assert.ok(r.events.some((e) => e.type === "note" && /: 7 damage/.test(e.text)), "7 and no more");
  assert.deepEqual(panels(s).map((w) => w.hp).sort((x, y) => x - y), [173, ...Array(9).fill(180)]);
});

test("Rage is not renewed by an attack at a wall: it is not an enemy", () => {
  const s = field(plain); sure(s);
  const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 7, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[id], { hp: 5000, maxHp: 5000 });
  ok(apply(s, { type: "startEncounter", center: { q: 3, r: 0 }, radius: 12 }, DM));
  for (let i = 0; i < 60 && s.encounter.order[s.encounter.turn ?? 0]?.id !== "fighter"; i++) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn ?? 0].id }, DM));
  const fx = { id: "rage-fx", name: "Rage", source: "fighter", renew: true, conc: false, parts: [{ target: "fighter", ends: { on: "turnEnd" }, born: "stale" }] };
  s.effects.push(fx);
  ok(apply(s, hit(), DM));
  assert.equal(s.effects.find((x) => x.id === "rage-fx").parts[0].born, "stale", "not renewed");
  // The same effect is renewed by an attack at an enemy, so the check above can fail.
  Object.assign(s.entities[id], { pos: { q: 2, r: 0, z: 0 } }); s.encounter.budget.action = 1;
  ok(apply(s, { type: "attack", actor: "fighter", target: id, attack: "javelin" }, DM));
  assert.notEqual(s.effects.find((x) => x.id === "rage-fx").parts[0].born, "stale", "but an attack at an enemy renews it");
});

// ---------- #1003, W86 (b): a solid object that blocks sight and fills its hex is Total Cover ----------
// The fighter throws a javelin from (0,0) at the panels along x = 20 feet; a thing that fills hex (q, r), as a hidden or plain one.
const farHit = (s, ctx = DM) => { Object.assign(s.entities.fighter.attacks.find((x) => x.id === "javelin-thrown"), { bonus: 100, damage: "+7" }); return apply(s, hit({ attack: "javelin-thrown" }), ctx); };
const farField = () => { const s = field(plain); ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 3 } }, DM)); ok(apply(s, { type: "place", actor: "fighter", to: { q: 0, r: 0 } }, DM)); s.entities.fighter.owner = "u1"; return s; };
const PL = { role: "player", userId: "u1" };
const solid = (s, id, q, r, state = "closed", def = "door-wooden") => s.map.objects.push({ id, def, level: "ground", at: { q, r }, state });
test("a solid sight-blocking object in a hex on the line is Total Cover; one beside the line, an open one and the attacker's own hex are not", () => {
  ok(farHit(farField()));
  const beside = farField(); solid(beside, "crate-a", 1, -3); ok(farHit(beside));
  const open = farField(); solid(open, "crate-b", 1, 0, "open"); ok(farHit(open));
  const own = farField(); solid(own, "crate-c", 0, 0); ok(farHit(own));
  const s = farField(); solid(s, "crate", 1, 0);
  bad(s, hit({ attack: "javelin-thrown" }), /Another wall is in the way/);
  const p = farField(); solid(p, "crate", 1, 0);
  bad(p, hit({ attack: "javelin-thrown" }), /Another wall is in the way/, PL);                                       // a player sent the object is refused too
});
test("an object the party is not sent does not refuse a player's attack, it stops it (#1006: nothing is rolled at the wall); the DM is refused by it", () => {
  const h = farField(); solid(h, "sec", 1, 0, "secret", "secret-door");
  const r = farHit(h, PL); assert.ok(r.ok, r.error);
  assert.ok(!r.events.some((e) => e.type === "attack"), "stopped by the object: no roll at the wall");
  const d = farField(); solid(d, "sec", 1, 0, "secret", "secret-door");
  bad(d, hit({ attack: "javelin-thrown" }), /Another wall is in the way/);
});
test("a line that only grazes a hex corner is not cover", () => {
  // The javelin line runs along y = 0 from the fighter's centre; a thing in hex (1, -1) touches it only at a corner or not at all, one in (1, 0) lies on it.
  const g = farField(); solid(g, "crate", 1, -1); ok(farHit(g));
  const g2 = farField(); solid(g2, "crate", 2, -1); ok(farHit(g2));
});
