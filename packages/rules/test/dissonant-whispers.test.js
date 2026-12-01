// #1149: Dissonant Whispers. On a failed save the target takes 3d6 Psychic damage and must use its Reaction, if available, to move as far from the caster as it can. The step is
// `{ move: "speed", dir: "away", reaction: true }` (engine/resolve.js `runFrom`, engine/movement.js `forcedWalk` with `react`). Docs: docs/specs/rules-expansion.md, "Build notes: #1149".
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { apply, current } from "../src/engine.js";
import { KIT } from "../src/engine/resolve.js";
import { newGame } from "../src/scenario.js";
import { apart } from "../src/space.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const def = SPELLS["dissonant-whispers"].def;
const lint = (d) => lintEntry("spells", d, { strict: false });
const SPOTS = { wizard: [-6, 3], fighter: [-6, 0], rogue: [-6, -3], cleric: [0, 0] };
function field(grid = "hex") {
  const s = newGame(5, { grid });
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, [q, r]] of Object.entries(SPOTS)) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.cleric, { slots: { 1: 4, 2: 3 }, slotsMax: { 1: 4, 2: 3 } });
  s.entities.cleric.spells.push("dissonant-whispers");
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  return s;
}
// A goblin that fails its save (Wisdom -20) or passes it (Wisdom 40).
const spawn = (s, q, r, wis = -20) => { const e = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 300; e.abil.wis = wis; return e; };
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const whisper = (s, target) => ok(apply(s, { type: "cast", actor: "cleric", spell: "dissonant-whispers", target, slot: 1 }, DM)).events;
const dist = (s, a, b) => apart(s, a, b) * 5;
const text = (ev) => ev.filter((e) => e.type === "manual" && e.partial).map((e) => e.text).join(" | ");
// The goblin two hexes from the caster, in a fight, the caster to act.
function scene({ wis, at: [q, r] = [2, 0], edit } = {}) {
  const s = field(), g = spawn(s, q, r, wis);
  edit?.(s, g);
  fight(s); turnOf(s, "cleric");
  return { s, g };
}

test("the entry: auto, the run is data, and the linter and reader agree", () => {
  assert.equal(def.tier, "auto");
  assert.deepEqual(lint(def), []);
  assert.deepEqual(def.effects[0].onFail[1], { move: "speed", dir: "away", reaction: true });
  assert.match(JSON.stringify(readEntry("spell", def, {})), /must use its Reaction, if it has one, to run as far from the caster as it can/);
});

test("the linter holds the run to what it is", () => {
  const mk = (step) => ({ ...def, effects: [{ save: "wis", half: true, onFail: [{ damage: "3d6", type: "psychic" }, step] }] });
  assert.deepEqual(lint(mk({ move: "speed", dir: "away", reaction: true })), []);
  assert.match(lint(mk({ move: "speed", dir: "away" })).join(), /goes with `reaction: true`/);
  assert.match(lint(mk({ move: 30, dir: "away", reaction: true })).join(), /goes with `reaction: true`/);
  assert.match(lint(mk({ move: "speed", dir: "toward", reaction: true })).join(), /`dir: "away"`/);
  assert.match(lint(mk({ move: "speed", dir: "away", reaction: true, largest: "large" })).join(), /no `largest`/);
  assert.match(lint(mk({ move: "speed", dir: "away", reaction: 1 })).join(), /reaction/);
  assert.deepEqual(lint(mk({ move: 10, dir: "away" })), [], "a push of feet is as it was");
});

test("a failed save: the damage, the Reaction spent, and a walk of its Speed straight away from the caster", () => {
  for (const grid of ["hex", "square"]) {
    const s = field(grid), g = spawn(s, 2, 0);
    fight(s); turnOf(s, "cleric");
    const ev = whisper(s, g.id);
    assert.ok(ev.some((e) => e.type === "damage" && e.target === g.id), grid);
    assert.equal(g.reactionUsed, true, `${grid}: its Reaction is spent`);
    assert.ok(ev.some((e) => e.type === "reaction" && e.id === g.id && e.name === "Dissonant Whispers"), grid);
    assert.equal(dist(s, g, s.entities.cleric), 10 + 30, `${grid}: it ran its Speed of 30 feet (from 10 feet to 40)`);
    const moved = ev.filter((e) => e.type === "moved" && e.id === g.id);
    assert.equal(moved.length, 1, "one walk");
    assert.ok(ev.findIndex((e) => e.type === "damage") < ev.findIndex((e) => e.type === "reaction") && ev.findIndex((e) => e.type === "reaction") < ev.findIndex((e) => e.type === "moved"), "damage, then the Reaction, then the walk");
    assert.ok(!ev.some((e) => e.type === "std" && e.action === "Dash"), "a Reaction gives no Dash");
    assert.match(text(ev), /used its Reaction to run \d+ steps? \(30 ft\) away from the caster/);
    assert.equal(s.encounter.budget.move, 30, "the caster's own turn's movement is untouched");
  }
});

test("a successful save: half the damage and nobody runs; the Reaction is kept", () => {
  const { s, g } = scene({ wis: 40 });
  const ev = whisper(s, g.id);
  assert.ok(ev.some((e) => e.type === "damage" && e.target === g.id));
  assert.equal(g.reactionUsed, false);
  assert.deepEqual({ q: g.pos.q, r: g.pos.r }, { q: 2, r: 0 });
  assert.ok(!ev.some((e) => e.type === "moved" && e.id === g.id) && !ev.some((e) => e.type === "reaction" && e.id === g.id));
});

test("a Reaction already spent: the damage lands, nothing moves, and the DM is told", () => {
  const { s, g } = scene({ edit: (s2, g2) => { g2.reactionUsed = true; } });
  g.reactionUsed = true;
  const ev = whisper(s, g.id);
  assert.ok(ev.some((e) => e.type === "damage" && e.target === g.id));
  assert.deepEqual({ q: g.pos.q, r: g.pos.r }, { q: 2, r: 0 });
  assert.ok(!ev.some((e) => e.type === "moved"));
  assert.match(text(ev), /has no Reaction available/);
});

test("Incapacitated (no Reaction) does not run; a Confused creature has none either", () => {
  const { s, g } = scene({});
  g.cond.stunned = {};
  const ev = whisper(s, g.id);
  assert.deepEqual({ q: g.pos.q, r: g.pos.r }, { q: 2, r: 0 });
  assert.match(text(ev), /has no Reaction available/);
});

test("a creature the engine cannot walk (Speed 0 by a Grapple) spends its Reaction and the DM moves it", () => {
  const { s, g } = scene({ edit: (s2, g2) => { g2.cond.grappled = {}; g2.speed = { walk: 0 }; } });
  const ev = whisper(s, g.id);
  assert.equal(g.reactionUsed, true, "it must use its Reaction on it");
  assert.deepEqual({ q: g.pos.q, r: g.pos.r }, { q: 2, r: 0 });
  assert.ok(!ev.some((e) => e.type === "moved"));
  assert.match(text(ev), /The engine could not walk it .*the DM moves it/);
});

test("a creature killed or dropped by the damage does not run, and its Reaction is not touched", () => {
  const { s, g } = scene({ edit: (s2, g2) => { g2.hp = 1; } });
  g.hp = 1;
  const ev = whisper(s, g.id);
  assert.ok(g.dead || g.hp <= 0);
  assert.ok(!ev.some((e) => e.type === "moved" && e.id === g.id) && !ev.some((e) => e.type === "reaction" && e.id === g.id));
});

test("the run provokes Opportunity Attacks, as the SRD's exemption is for movement that spends no Reaction of the mover's", () => {
  const { s, g } = scene({ at: [-5, 0] });                              // beside the fighter at (-6, 0), the caster at the origin
  const ev = whisper(s, g.id);
  assert.ok(ev.some((e) => e.type === "reaction" && e.id === "fighter" && e.name === "Opportunity Attack"), JSON.stringify(ev.map((e) => e.type)));
  assert.ok(ev.findIndex((e) => e.type === "reaction" && e.id === g.id) < ev.findIndex((e) => e.type === "reaction" && e.id === "fighter"), "its own Reaction is spent first");
});

test("a party creature is told by a note that names neither the caster nor the way it went", () => {
  const s = field();
  spawn(s, 9, 0, 40);                                                   // a foe, so that there is a fight
  Object.assign(s.entities.fighter, { abil: { ...s.entities.fighter.abil, wis: -20 } });
  s.entities.fighter.pos = { q: 2, r: 0, z: 0 };
  fight(s); turnOf(s, "cleric");
  const ev = whisper(s, "fighter");
  assert.equal(s.entities.fighter.reactionUsed, true);
  assert.equal(dist(s, s.entities.fighter, s.entities.cleric), 40);
  const note = ev.find((e) => e.type === "note" && e.id === "fighter" && /runs/.test(e.text));
  assert.ok(note, JSON.stringify(ev.map((e) => e.type)));
  assert.doesNotMatch(note.text, /Wren|cleric|\bq\b/i);
});

test("out of a fight there are no Reactions to count: nothing is walked and the DM is told, the Reaction untouched", () => {
  const s = field(), g = spawn(s, 2, 0);
  assert.equal(s.encounter, null);
  const ev = [];
  KIT.runFrom(s, g, def.effects[0].onFail[1], { src: { name: "Dissonant Whispers", spell: "dissonant-whispers" }, actor: "cleric" }, ev, s.entities.cleric);
  assert.deepEqual({ q: g.pos.q, r: g.pos.r }, { q: 2, r: 0 });
  assert.equal(g.reactionUsed, false);
  assert.match(text(ev), /There is no fight/);
  assert.ok(!ev.some((e) => e.type === "moved" || e.type === "reaction"));
});

test("the run replays alike: the same game gives the same walk", () => {
  const go = () => { const { s, g } = scene({}); whisper(s, g.id); return JSON.stringify([g.pos, g.hp, s.entities.cleric.hp]); };
  assert.equal(go(), go());
});
