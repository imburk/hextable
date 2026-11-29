// hitWall and Total Cover the party is not sent (#1006, DEBT W86 a and the hidden-object half of b): docs/specs/rules-expansion.md, C2 "Build notes (hitWall)".
// A player's attack at a remembered wall is refused by a barrier the party is sent; a barrier it is not sent stops the attack instead (a refusal would betray it), and the DM is refused by every barrier.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PL = { role: "player", userId: "u1" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const bad = (s, a, re, ctx = DM) => { const before = JSON.stringify(s), r = apply(s, a, ctx); assert.ok(!r.ok, "refused"); if (re) assert.match(r.error, re); assert.equal(JSON.stringify(s), before, "and nothing changed"); return r; };
// Open grass, a Wall of Stone down x = 20 feet, the fighter (a player's) at (0,0) with a javelin that surely hits; the line to the wall runs along y = 0.
function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", 3, 0], ["rogue", -4, 4], ["cleric", -1, 1]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  s.entities.wizard.spells.push("wall-of-stone");
  Object.assign(s.entities.wizard, { slots: { 5: 3 }, slotsMax: { 5: 3 } });
  ok(apply(s, { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, hex: { q: 4, r: 0 } }, DM));
  for (const [id, q, r] of [["wizard", 0, 3], ["fighter", 0, 0]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  s.entities.fighter.owner = "u1";
  Object.assign(s.entities.fighter.attacks.find((x) => x.id === "javelin-thrown"), { bonus: 100, damage: "+7" });
  return s;
}
const hit = (extra = {}) => ({ type: "hitWall", actor: "fighter", at: { x: 20, y: 1 }, attack: "javelin-thrown", ...extra });
const panels = (s) => s.map.walls.filter((w) => w.from);
const hps = (s) => panels(s).map((w) => w.hp).join();
// The hexes of a stretch between the fighter and the wall are in a region the party has not seen: nothing there is sent.
const unseen = (s) => { const hexes = []; for (const q of [1, 2]) for (let r = -4; r <= 4; r++) if (s.map.levels[0].tiles[`${q},${r}`]) hexes.push(`${q},${r}`); s.map.regions.push({ id: "dark", name: "Dark", level: "ground", hexes, revealed: false }); };
const wall = (s) => s.map.walls.push({ id: "mid", level: "ground", kind: "wall", a: [7.5, -10], b: [7.5, 10] });
const door = (s, id = "crate") => s.map.objects.push({ id, def: "door-wooden", level: "ground", at: { q: 1, r: 0 }, state: "closed" });
const secret = (s) => s.map.objects.push({ id: "sec", def: "secret-door", level: "ground", at: { q: 1, r: 0 }, state: "secret" });
const FIXED = "Brenna's attack is stopped by something in the way.";

test("a player's shot through a wall the party is not sent is accepted: it is stopped, the wall behind takes nothing, no roll is made", () => {
  const s = field(); wall(s); unseen(s);
  const before = hps(s), r = ok(apply(s, hit(), PL));
  assert.equal(hps(s), before, "the remembered wall is unchanged");
  assert.ok(!r.events.some((e) => e.type === "attack"), "nothing rolled");
  assert.ok(r.events.some((e) => e.type === "note" && /stopped by something in the way\.$/.test(e.text)));
  const m = r.events.find((e) => e.type === "manual");
  assert.ok(m?.partial === true && /mid|7.5/.test(m.text), "the DM alone is told what stopped it");
});

test("the same wall, sent to the party, still refuses a player", () => {
  const s = field(); wall(s);
  bad(s, hit(), /Another wall is in the way/, PL);
});

test("a known hex-filling object refuses a player; one the party does not know of stops it", () => {
  const k = field(); door(k);
  bad(k, hit(), /Another wall is in the way/, PL);
  const u = field(); secret(u);
  const before = hps(u), r = ok(apply(u, hit(), PL));
  assert.equal(hps(u), before);
  assert.ok(!r.events.some((e) => e.type === "attack"));
  assert.ok(r.events.some((e) => e.type === "note" && /stopped by something/.test(e.text)));
});

test("the DM is refused by all three: a wall, a known object and an unknown one", () => {
  const a = field(); wall(a); unseen(a); bad(a, hit(), /Another wall is in the way/);
  const b = field(); door(b); bad(b, hit(), /Another wall is in the way/);
  const c = field(); secret(c); bad(c, hit(), /Another wall is in the way/);
});

test("in a fight the stopped attack costs the action; the events name no wall, object or kind to anyone", () => {
  const s = field();
  const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 9, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[id], { hp: 5000, maxHp: 5000 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
  for (let i = 0; i < 60 && s.encounter.order[s.encounter.turn ?? 0]?.id !== "fighter"; i++) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn ?? 0].id }, DM));
  secret(s);
  const had = s.encounter.budget.action, r = ok(apply(s, hit(), PL));
  assert.equal(s.encounter.budget.action, had - 1, "the action was spent");
  const note = r.events.find((e) => e.type === "note" && /stopped/.test(e.text));
  assert.equal(note.text, FIXED);
  assert.ok(!/sec|door|wall/i.test(note.text.replace("something in the way", "")), "fixed words, naming nothing");
});

// ---- a wall sent only in part ----
// The wall stands at x = 7.5 from y = -10 to 10. A region of the far side (rows -4 to -2) is not sent, so the wall is sent in part; the line to the panel runs along y = 0.
const farSide = (s) => { const hexes = []; for (const q of [0, 1, 2, 3]) for (let r = -4; r <= -2; r++) if (s.map.levels[0].tiles[`${q},${r}`]) hexes.push(`${q},${r}`); s.map.regions.push({ id: "far", name: "Far", level: "ground", hexes, revealed: false }); };
test("a wall sent in part whose sent piece crosses the line refuses a player; one whose unsent part alone crosses it stops the attack", () => {
  const sentPart = field(); wall(sentPart); farSide(sentPart);
  bad(sentPart, hit(), /Another wall is in the way/, PL);
  // The same wall short of the line's sent stretch: it runs from y = -10 to -1 along a stretch no sent hex is near the line, so only an unsent part crosses.
  const hiddenPart = field(); unseen(hiddenPart); hiddenPart.map.walls.push({ id: "mid", level: "ground", kind: "wall", a: [7.5, -10], b: [7.5, 10] });
  const before = hps(hiddenPart), r = ok(apply(hiddenPart, hit(), PL));
  assert.equal(hps(hiddenPart), before);
  assert.ok(r.events.some((e) => e.type === "note" && e.text === FIXED));
});

// ---- what a stopped attack does and does not do ----
test("a stopped attack makes no attack roll: a hiding attacker stays hidden and a Sanctuary ward stays", () => {
  const warded = (s) => s.effects.some((fx) => fx.parts.some((p) => p.ward && p.target === "fighter" && !p.ended));
  const s = field(); secret(s);
  s.entities.fighter.hiding = { dc: 30 };
  const r = ok(apply(s, hit(), PL));
  assert.ok(r.events.some((e) => e.type === "note" && e.text === FIXED));
  assert.ok(s.entities.fighter.hiding, "still hiding");
  const w = field(); secret(w);
  Object.assign(w.entities.cleric, { slots: { 1: 4 }, slotsMax: { 1: 4 } }); w.entities.cleric.spells.push("sanctuary");
  ok(apply(w, { type: "cast", actor: "cleric", spell: "sanctuary", target: "fighter" }, DM));
  assert.ok(warded(w), "warded before");
  const r2 = ok(apply(w, hit(), PL));
  assert.ok(r2.events.some((e) => e.type === "note" && e.text === FIXED));
  assert.ok(warded(w), "still warded");
  // An attack that is made does end the ward, so the check above can fail.
  const x = field(); Object.assign(x.entities.cleric, { slots: { 1: 4 }, slotsMax: { 1: 4 } }); x.entities.cleric.spells.push("sanctuary");
  ok(apply(x, { type: "cast", actor: "cleric", spell: "sanctuary", target: "fighter" }, DM));
  ok(apply(x, hit(), PL));
  assert.ok(!warded(x), "an attack roll at the wall ends it");
});

const fightOf = (s) => {
  const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 9, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[id], { hp: 5000, maxHp: 5000 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
  for (let i = 0; i < 60 && s.encounter.order[s.encounter.turn ?? 0]?.id !== "fighter"; i++) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn ?? 0].id }, DM));
};
test("a stopped attack spends Extra Attack as an unstopped one does; outside a fight it costs nothing and the note is sent", () => {
  const run = (stopFirst) => {
    const s = field(); s.entities.fighter.features.extraAttack = 1;
    if (stopFirst) secret(s);
    fightOf(s);
    ok(apply(s, hit(), PL));
    const mid = JSON.stringify(s.encounter.budget);
    if (stopFirst) s.map.objects = s.map.objects.filter((o) => o.id !== "sec");
    ok(apply(s, hit(), PL));
    return [mid, JSON.stringify(s.encounter.budget)];
  };
  const [stoppedMid, stoppedEnd] = run(true), [plainMid, plainEnd] = run(false);
  assert.equal(stoppedMid, plainMid, "the action is spent and one attack is left, as for an attack that was made");
  assert.equal(stoppedEnd, plainEnd, "and none after the second");
  const o = field(); secret(o);
  assert.ok(!o.encounter, "no fight, no budget");
  const r = ok(apply(o, hit(), PL));
  assert.ok(r.events.some((e) => e.type === "note" && e.text === FIXED));
});
