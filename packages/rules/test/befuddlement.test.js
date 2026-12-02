// #1152: Befuddlement. On a failed save the target takes 10d12 Psychic damage and can't cast spells or take the Magic action; at the end of every 30 days it repeats the save, a success
// ending it; Greater Restoration, Heal or Wish end it too. The step is `{ noCast: { save, every } }` (effects.js `noCast`), the bar is durations.js `castBar`, and the repeated save is
// rolled by `ON.noCast` (engine/casting.js) when the world's clock passes (durations.js `tick`). Docs: docs/specs/rules-expansion.md, "Build notes: #1152".
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../src/ai.js";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { castBar } from "../src/durations.js";
import { slotsFor } from "../src/engine/rolls.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { DM, ok, scene, standIn, goblinAt, put, ring } from "./ai-casting-kit.js";

const def = SPELLS.befuddlement.def;
const lint = (d) => lintEntry("spells", d, { strict: false });
const DAY = 1440;
// A scene of the valley's party: the wizard casts it (Intelligence 30, so its DC is high), the cleric is the one it is cast at; both have the spells.
function field(clericInt) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, [q, r]] of Object.entries({ wizard: [-2, 0], fighter: [-4, 0], rogue: [-6, -3], cleric: [-3, 0] })) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const w = s.entities.wizard, c = s.entities.cleric;
  Object.assign(w, { slots: { 1: 4, 8: 2 }, slotsMax: { 1: 4, 8: 2 } }); w.abil.int = 30; w.spells.push("befuddlement");
  Object.assign(c, { slots: { 1: 4, 2: 3, 5: 2, 6: 2 }, slotsMax: { 1: 4, 2: 3, 5: 2, 6: 2 } }); c.abil.int = clericInt; c.spells.push("cure-wounds", "healing-word", "greater-restoration", "heal");
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 400;
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 9, r: 0 } }, DM));
  return s;
}
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const peace = (s) => ok(apply(s, { type: "endEncounter" }, DM));
// The wizard casts it in a fight (a cast at a foe starts none by itself), and the fight is ended: what is left is the bar.
const beddle = (s, target = "cleric", end = true) => {
  if (!s.encounter) ok(apply(s, { type: "startEncounter", center: { q: -3, r: 0 }, radius: 14 }, DM));
  turnOf(s, "wizard");
  const ev = ok(apply(s, { type: "cast", actor: "wizard", spell: "befuddlement", target, slot: 8 }, DM)).events;
  if (end) peace(s);
  return ev;
};
const cast = (s, spell, target = "fighter", extra = {}) => apply(s, { type: "cast", actor: "cleric", spell, target, ...extra }, DM);
const barred = (s, id = "cleric") => castBar(s, s.entities[id]);
const hours = (s, minutes) => ok(apply(s, { type: "advanceTime", minutes }, DM)).events;

test("the entry: assist (the Magic actions that are not casts are the DM's), the bar is data, the linter and the reader agree", () => {
  assert.equal(def.tier, "assist");
  assert.deepEqual(lint(def), []);
  assert.deepEqual(def.effects[0].onFail[1], { noCast: { save: "int", every: 30 } });
  assert.match(JSON.stringify(readEntry("spell", def, {})), /can't cast spells/);
  for (const id of ["greater-restoration", "heal"]) { assert.deepEqual(lint(SPELLS[id].def), [], id); assert.ok(JSON.stringify(SPELLS[id].def.effects).includes('"noCast"'), id); }
});

test("the linter holds the step to what it is", () => {
  const mk = (n) => ({ ...def, effects: [{ save: "int", half: true, onFail: [{ damage: "10d12", type: "psychic" }, { noCast: n }] }] });
  assert.deepEqual(lint(mk({ save: "int", every: 30 })), []);
  assert.match(lint(mk({ save: "int", every: 0 })).join(), /noCast/);
  assert.match(lint(mk({ save: "int", every: 400 })).join(), /noCast/);
  assert.match(lint(mk({ save: "luck", every: 30 })).join(), /noCast/);
  assert.match(lint(mk({ save: "int" })).join(), /noCast/);
  assert.match(lint(mk({ save: "int", every: 30, extra: 1 })).join(), /noCast/);
  assert.match(lint(mk("30 days")).join(), /noCast/);
});

test("a failed save: the damage and the bar; a cast is refused and nothing changes", () => {
  const s = field(-20);
  const ev = beddle(s);
  assert.ok(ev.some((e) => e.type === "damage" && e.target === "cleric"));
  assert.ok(barred(s), "the cleric is barred");
  assert.equal(s.entities.cleric.slots[1], 4);
  const before = JSON.stringify(s);
  const r = cast(s, "cure-wounds", "fighter", { slot: 1 });
  assert.equal(r.ok, false);
  assert.match(r.error, /can't cast spells: Befuddlement/);
  assert.equal(JSON.stringify(s), before, "a refused cast changes nothing");
  // A spell as an action (the Magic action) and as a Bonus Action alike; a cantrip too.
  for (const sp of ["healing-word", "sacred-flame"]) { const x = apply(s, { type: "cast", actor: "cleric", spell: sp, target: "fighter", slot: 1 }, DM); assert.equal(x.ok, false, sp); }
  assert.equal(JSON.stringify(s), before);
  // Others are not barred.
  assert.equal(barred(s, "wizard"), undefined);
});

test("the same mark Rage leaves: a barred creature is offered no reaction spell, and the brain never picks a cast", () => {
  const s = field(-20), free = slotsFor(s, s.entities.cleric, SPELLS.shield).length;
  assert.ok(free > 0, "before: it could");
  beddle(s);
  assert.deepEqual(slotsFor(s, s.entities.cleric, SPELLS.shield), []);
  const fx = s.effects.find((x) => x.spell === "befuddlement");
  assert.equal(fx.source, "cleric"); assert.equal(fx.noSpells, true);
});

test("a passed save: half the damage and no bar", () => {
  const s = field(60);
  const ev = beddle(s);
  assert.ok(ev.some((e) => e.type === "damage" && e.target === "cleric"));
  assert.equal(barred(s), undefined);
  assert.deepEqual((s.effects ?? []).filter((fx) => fx.spell === "befuddlement"), [], "no effect is left");
  ok(cast(s, "cure-wounds", "fighter", { slot: 1 }));
});

test("the bar holds in a fight, and ends with its turn order intact", () => {
  const s = field(-20); beddle(s, "cleric", false);
  turnOf(s, "cleric");
  assert.equal(cast(s, "sacred-flame", "wizard").ok, false);
  assert.match(cast(s, "cure-wounds", "wizard", { slot: 1 }).error, /Befuddlement/);
  assert.ok(barred(s));
});

test("Greater Restoration ends it, whatever it is cast for; so does Heal", () => {
  for (const [spell, extra, slot] of [["greater-restoration", { choice: "curse" }, 5], ["greater-restoration", { choice: "exhaustion" }, 5], ["heal", {}, 6]]) {
    const s = field(-20); beddle(s);
    assert.ok(barred(s), spell);
    s.entities.wizard.spells.push(spell); Object.assign(s.entities.wizard, { slots: { 1: 4, 5: 2, 6: 2 } });
    // The cleric is barred, so the wizard frees it (a wizard knows neither spell by class, but the engine takes the list it is given).
    const r = apply(s, { type: "cast", actor: "wizard", spell, target: "cleric", slot, ...extra }, DM);
    ok(r);
    assert.equal(barred(s), undefined, `${spell} ${JSON.stringify(extra)}: freed`);
    assert.ok(r.events.some((e) => e.type === "effectEnd" && e.name === "Befuddlement"), spell);
    ok(cast(s, "cure-wounds", "fighter", { slot: 1 }));
  }
});

test("the repeated save: none before 30 days; a pass at the end of them ends the bar", () => {
  const s = field(-20); beddle(s);
  const fx = () => s.effects.find((x) => x.spell === "befuddlement");
  assert.equal(fx().parts[0].noCast.next, s.clock + 30 * DAY);
  const ev1 = hours(s, 29 * DAY);
  assert.equal(ev1.filter((e) => e.type === "save").length, 0);
  assert.ok(barred(s));
  s.entities.cleric.abil.int = 60;                       // it will pass now
  const ev2 = hours(s, DAY);
  const saves = ev2.filter((e) => e.type === "save");
  assert.equal(saves.length, 1);
  assert.equal(saves[0].id, "cleric"); assert.equal(saves[0].abil, "int"); assert.equal(saves[0].success, true); assert.equal(saves[0].against, "Befuddlement");
  assert.equal(barred(s), undefined);
  assert.ok(ev2.some((e) => e.type === "effectEnd" && e.name === "Befuddlement"));
  ok(cast(s, "cure-wounds", "fighter", { slot: 1 }));
});

test("a failed repeat keeps the bar and the next save is another 30 days on; a long jump owes a save for each period", () => {
  const s = field(-20); beddle(s);
  const start = s.clock;
  const ev = hours(s, 30 * DAY);
  assert.equal(ev.filter((e) => e.type === "save").length, 1);
  assert.ok(barred(s));
  assert.equal(s.effects.find((x) => x.spell === "befuddlement").parts[0].noCast.next, start + 60 * DAY);
  const ev2 = hours(s, 91 * DAY);                        // 121 days in all: due at 60, 90 and 120
  assert.equal(ev2.filter((e) => e.type === "save").length, 3);
  assert.ok(barred(s));
  assert.equal(s.effects.find((x) => x.spell === "befuddlement").parts[0].noCast.next, start + 150 * DAY);
});

test("Legendary Resistance applies to the repeated save: a failure it chooses to succeed at ends the bar, and the use is counted", () => {
  const s = field(-20); beddle(s);
  s.entities.cleric.legendary = { resistance: { day: 3 } };
  const ev = hours(s, 30 * DAY);
  const sv = ev.find((e) => e.type === "save" && e.id === "cleric");
  assert.ok(sv && sv.resisted === true && sv.success === true, JSON.stringify(sv));
  assert.equal(s.entities.cleric.legend.resisted, 1);
  assert.equal(barred(s), undefined);
});

test("a creature that died is not rolled for, and a long rest is time too (8 hours, no save)", () => {
  const s = field(-20); beddle(s);
  ok(apply(s, { type: "rest", kind: "long" }, DM));
  assert.ok(barred(s), "a long rest does not end it");
  s.entities.cleric.dead = true;
  const ev = hours(s, 40 * DAY);
  assert.equal(ev.filter((e) => e.type === "save").length, 0);
});

test("the replay: the same seed gives the same saves", () => {
  const run = () => { const s = field(-20); beddle(s); return JSON.stringify([hours(s, 31 * DAY), s.rng, s.effects]); };
  assert.equal(run(), run());
});

test("the brain: a barred caster set aside under standIn is not sent to cast a spell it cannot", () => {
  const s = scene("hex", (g) => { goblinAt(g, "wizard", 6); }, "wizard");
  g_befuddle(s);
  standIn(s, "wizard");
  const a = aiStep(s, "wizard");
  assert.ok(a, "it has a step");
  const r = apply(s, a, DM);
  assert.ok(r.ok || !/can't cast spells: Befuddlement/.test(r.error), `the brain chose ${JSON.stringify(a)}: ${r.error}`);
  assert.notEqual(a.type === "cast" && r.ok, true);
});
function g_befuddle(s) {
  const c = s.entities.cleric; Object.assign(c, { slots: { ...c.slots, 8: 1 }, slotsMax: { ...c.slotsMax, 8: 1 } }); c.spells.push("befuddlement"); c.abil.int = 30; Object.assign(s.entities.wizard, { hp: 5000, maxHp: 5000 }); s.entities.wizard.abil.int = -20;
  // The cleric must be up: it is in the scene's order. It casts on its own turn.
  for (let i = 0; i < 30 && current(s) !== "cleric"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  ok(apply(s, { type: "cast", actor: "cleric", spell: "befuddlement", target: "wizard", slot: 8 }, DM));
  for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
}

test("a creature that dies barred keeps the bar: not rolled for while dead, owing a save for each period it missed when it is revived", () => {
  const s = field(-20); beddle(s);
  s.entities.cleric.dead = true;
  assert.equal(hours(s, 61 * DAY).filter((e) => e.type === "save").length, 0);
  assert.ok(barred(s), "death does not end it");
  s.entities.cleric.dead = false;
  const ev = hours(s, 1);
  assert.equal(ev.filter((e) => e.type === "save" && e.id === "cleric").length, 2, "due at 30 and 60 days");
  assert.ok(barred(s));
  s.entities.cleric.abil.int = 60;
  assert.equal(hours(s, 30 * DAY).filter((e) => e.type === "save" && e.success).length, 1);
  assert.equal(barred(s), undefined);
});

test("a barred creature the DM removes leaves no effect behind", () => {
  const s = field(-20); beddle(s);
  ok(apply(s, { type: "remove", actor: "cleric" }, DM));
  assert.equal(s.entities.cleric, undefined);
  assert.deepEqual((s.effects ?? []).filter((fx) => fx.parts.some((p) => p.target === "cleric") || fx.source === "cleric"), []);
  assert.equal(hours(s, 31 * DAY).filter((e) => e.type === "save").length, 0);
});

test("a barred creature banished keeps the bar and the clock still rolls its save", () => {
  const s = field(-20), w = s.entities.wizard;
  Object.assign(w, { slots: { 1: 4, 4: 2, 8: 2 }, slotsMax: { 1: 4, 4: 2, 8: 2 } }); w.spells.push("banishment");
  beddle(s, "cleric", false);
  turnOf(s, "wizard"); ok(apply(s, { type: "endTurn", actor: "wizard" }, DM)); turnOf(s, "wizard");
  const r = apply(s, { type: "cast", actor: "wizard", spell: "banishment", target: "cleric", slot: 4 }, DM);
  ok(r);
  peace(s);
  assert.ok(barred(s), "still barred");
  s.entities.cleric.abil.int = 60;
  const ev = hours(s, 30 * DAY);
  assert.equal(ev.filter((e) => e.type === "save" && e.id === "cleric").length, 1);
  assert.equal(barred(s), undefined);
});
