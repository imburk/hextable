// #1206 (docs/specs/rules-expansion.md, "Build notes: #1206"): Invisibility ends for a creature when it acts (`ends: { on: "acts" }`), and Fly lends hovering (`hover: true` on a `speed.fly` modifier).
// Every test goes through apply() or the engine's own seams.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { endActs } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { damage } from "../src/engine/resolve.js";
import { aloft } from "../src/engine/world.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const lint = (def) => lintEntry("spells", def, { strict: false });
function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -1, 0], ["rogue", 0, 1], ["cleric", -3, 0]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2 };
  for (const id of ["wizard", "cleric"]) Object.assign(s.entities[id], { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.spells.push("invisibility", "greater-invisibility", "fly", "thunderwave");
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  return s;
}
const spawn = (s, monster, q, r) => { const e = s.entities[ok(apply(s, { type: "spawn", monster, at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 300; return e; };
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const invisible = (s, id) => !!s.entities[id].cond.invisible;
const fxNamed = (s, name) => (s.effects ?? []).find((x) => x.name === name);

test("Invisibility is auto and lints; Greater Invisibility has no such ending", () => {
  const inv = SPELLS.invisibility.def, gi = SPELLS["greater-invisibility"].def;
  assert.equal(inv.tier, "auto");
  assert.ok(!JSON.stringify(inv.effects).includes("manual"));
  assert.deepEqual(inv.effects[0], { condition: "invisible", ends: { on: "acts" } });
  assert.deepEqual(lint(inv), []);
  assert.deepEqual(gi.effects, [{ condition: "invisible" }]);
  assert.ok(readEntry("spells", inv), "the reader reads it");
});

test("Invisibility's ending: lint refusals", () => {
  const base = structuredClone(SPELLS.invisibility.def);
  const withEffects = (effects, extra = {}) => lint({ ...base, ...extra, effects });
  assert.deepEqual(withEffects([{ condition: "invisible", ends: { on: "acts" } }]), []);
  assert.ok(withEffects([{ condition: "invisible", ends: { on: "acts", at: "turnEnd" } }]).length, "nothing else in the ending");
  assert.ok(withEffects([{ modifier: { on: "speed", op: "add", value: 5 }, ends: { on: "acts" } }]).length, "a modifier step cannot end on acts");
  assert.ok(lint({ ...base, duration: "instant", concentration: false, effects: [{ condition: "invisible", ends: { on: "acts" } }], higher: undefined }).length, "a spell that does not last has nothing for it to hang on");
  assert.ok(withEffects([{ condition: "invisible", ends: { on: "acts", save: "wis" } }]).length);
});

test("Fly's hover: lint refusals", () => {
  const base = structuredClone(SPELLS.fly.def);
  assert.equal(base.tier, "auto");
  assert.ok(!JSON.stringify(base.effects).includes("manual"));
  assert.deepEqual(lint(base), []);
  const mod = (m) => lint({ ...base, effects: [{ modifier: m }] });
  assert.deepEqual(mod({ on: "speed.fly", op: "set", value: 60, hover: true }), []);
  assert.ok(mod({ on: "speed.fly", op: "set", value: 60, hover: false }).length, "hover is true or left out");
  assert.ok(mod({ on: "speed", op: "set", value: 60, hover: true }).length, "only on speed.fly");
  assert.ok(mod({ on: "speed.fly", op: "add", value: 10, hover: true }).length, "only with set");
  assert.ok(mod({ on: "speed.fly", op: "set", value: 60, hover: "yes" }).length);
});

test("an attack roll ends Invisibility for that creature only; the effect stays for the other target of an upcast", () => {
  const s = field(), g = spawn(s, "goblin-warrior", -1, 1);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "invisibility", slot: 3, targets: ["fighter", "rogue"] }, DM));
  assert.ok(invisible(s, "fighter") && invisible(s, "rogue"));
  turnOf(s, "fighter");
  const atk = ok(apply(s, { type: "attack", actor: "fighter", target: g.id, attack: s.entities.fighter.attacks[0].id }, DM));
  assert.ok(atk.events.some((e) => e.type === "attack"));
  assert.ok(!invisible(s, "fighter"), "the attacker is seen again");
  assert.ok(invisible(s, "rogue"), "the other target is still Invisible");
  const fx = fxNamed(s, "Invisibility");
  assert.ok(fx, "the spell goes on for the rogue");
  assert.ok(fx.parts.find((p) => p.target === "fighter").ended);
  assert.ok(!fx.parts.find((p) => p.target === "rogue").ended);
});

test("the attack that ends Invisibility is rolled with its Advantage, as Greater Invisibility's is", () => {
  const modes = {};
  for (const spell of ["invisibility", "greater-invisibility"]) {
    const s = field(), g = spawn(s, "goblin-warrior", -1, 1);
    fight(s); turnOf(s, "wizard");
    ok(apply(s, { type: "cast", actor: "wizard", spell, target: "fighter" }, DM));
    turnOf(s, "fighter");
    const r = ok(apply(s, { type: "attack", actor: "fighter", target: g.id, attack: s.entities.fighter.attacks[0].id }, DM));
    const a = r.events.find((e) => e.type === "attack");
    modes[spell] = [a.mode, a.why];
    assert.equal(invisible(s, "fighter"), spell === "greater-invisibility");
  }
  assert.equal(modes.invisibility[0], "adv", JSON.stringify(modes));
  assert.deepEqual(modes.invisibility, modes["greater-invisibility"]);
});

test("a spell attack made from Invisibility has its Advantage too (the attack step of a spell), and the effect then ends", () => {
  const s = field(), g = spawn(s, "goblin-warrior", 3, 0);
  s.entities.wizard.spells.push("fire-bolt");
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "invisibility", target: "wizard" }, DM));
  ok(apply(s, { type: "endTurn", actor: "wizard" }, DM)); turnOf(s, "wizard");
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "fire-bolt", target: g.id }, DM));
  const a = r.events.find((e) => e.type === "attack");
  assert.equal(a.mode, "adv", JSON.stringify(a));
  assert.ok(!invisible(s, "wizard"));
});

test("casting a spell ends the caster's own Invisibility (not the casting that gave it), and the spell with it", () => {
  const s = field(), g = spawn(s, "goblin-warrior", 3, 0);
  fight(s); turnOf(s, "wizard");
  const given = ok(apply(s, { type: "cast", actor: "wizard", spell: "invisibility", target: "wizard" }, DM));
  assert.ok(invisible(s, "wizard"), "casting it does not end it at once: " + JSON.stringify(given.events.map((e) => e.type)));
  assert.ok(fxNamed(s, "Invisibility"));
  ok(apply(s, { type: "endTurn", actor: "wizard" }, DM)); turnOf(s, "wizard");
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "thunderwave", slot: 1, hex: { q: 1, r: 0 } }, DM));
  assert.ok(!invisible(s, "wizard"), "the next spell it casts ends it");
  assert.ok(!fxNamed(s, "Invisibility"), "nothing is left of the spell");
  assert.ok(r.events.some((e) => e.type === "effectEnd" && e.name === "Invisibility" && /cast a spell|dealt damage/.test(e.why)), JSON.stringify(r.events.filter((e) => e.type === "effectEnd")));
  assert.ok(!s.entities.wizard.conc, "its Concentration is over with the spell");
  void g;
});

test("damage dealt ends it, and damage dealt by another does not", () => {
  const s = field(), g = spawn(s, "goblin-warrior", 1, -1);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "invisibility", slot: 3, targets: ["fighter", "rogue"] }, DM));
  const ev = [];
  damage(s, g, [{ amount: 3, type: "fire", by: "cleric" }], "fire", ev);
  assert.ok(invisible(s, "fighter") && invisible(s, "rogue"), "someone else's damage changes nothing");
  damage(s, g, [{ amount: 3, type: "fire", by: "fighter" }], "fire", ev);
  assert.ok(!invisible(s, "fighter"), "damage ends it");
  assert.ok(invisible(s, "rogue"));
  damage(s, g, [{ amount: 0, type: "fire", by: "rogue" }], "fire", ev);
  assert.ok(invisible(s, "rogue"), "no damage dealt, no ending");
});

test("Greater Invisibility is not ended by acting", () => {
  const s = field(), g = spawn(s, "goblin-warrior", 1, -1);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "greater-invisibility", target: "fighter" }, DM));
  endActs(s, [], "fighter", "acted");
  damage(s, g, [{ amount: 3, type: "fire", by: "fighter" }], "fire", []);
  assert.ok(invisible(s, "fighter"));
  assert.ok(fxNamed(s, "Greater Invisibility"));
});

test("Fly lends hovering: a Prone or Incapacitated flyer stays aloft, and falls when Fly ends", () => {
  const s = field(); spawn(s, "goblin-warrior", 6, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "fly", target: "fighter" }, DM));
  const f = s.entities.fighter;
  f.pos = { ...f.pos, z: 3 };
  assert.ok(!f.hover, "nothing is written to the creature");
  assert.ok(aloft(s, f));
  f.cond.prone = {};
  assert.ok(aloft(s, f), "Prone and hovering");
  delete f.cond.prone; f.cond.incapacitated = {};
  assert.ok(aloft(s, f), "Incapacitated and hovering");
  const fx = fxNamed(s, "Fly");
  ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
  assert.ok(!aloft(s, f), "Fly has ended, so has the hovering");
});

test("a flyer with Fly Speed from another source and no hover still falls when Prone", () => {
  const s = field();
  const f = s.entities.fighter;
  f.speeds = { ...(f.speeds ?? {}), fly: 30 }; f.pos = { ...f.pos, z: 3 };
  assert.ok(aloft(s, f));
  f.cond.prone = {};
  assert.ok(!aloft(s, f));
});

test("Wind Walk lends hovering too", () => {
  assert.equal(SPELLS["wind-walk"].def.effects.find((x) => x.modifier?.on === "speed.fly").modifier.hover, true);
  assert.deepEqual(lint(SPELLS["wind-walk"].def), []);
});
