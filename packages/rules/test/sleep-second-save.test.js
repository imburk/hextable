// #1615 (DEBT T353): `ends.second`, a save repeated once when a condition's ending at a turn's end falls due, and what a failure lays (`onFails`). Sleep ("until the end of its next turn, at which point it must repeat the save.
// If the target fails the second save, the target has the Unconscious condition for the duration"), the brass dragons' Sleep Breath ("Second Failure: ... Unconscious for 1 minute" or "10 minutes") and the Incubus's Nightmare
// ("If the target has 20 Hit Points or fewer, it has the Unconscious condition for 1 hour, until it takes damage, or until a creature within 5 feet of it takes an action to wake it. Otherwise ... 18 (4d8) Psychic damage").
// The numbers are those of reference/srd52/srd52-flow.txt. docs/specs/rules-expansion.md, "Build notes: the second save of Sleep".
// Checked by reverting packages/rules/src to the base of the branch: all 14 tests here fail without the change, as do the brass-dragon tests added to monster-repeat-saves.test.js and reader-truth.test.js and the one in reader.test.js
// (the `numbersIn` change in reader-kinds.test.js only matters with the Incubus's data, and no test there fails without it on the old data).
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { effectsOf } from "../src/durations.js";
import { modifiers } from "../src/modifiers.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const shake = (actor, target) => ({ type: "use", actor, shake: target });
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const round = (s) => s.encounter.round;
const playRounds = (s, n) => { const to = round(s) + n; for (let i = 0; i < 6000 && s.encounter && round(s) < to; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(round(s), to); };
const parts = (s, id, c) => effectsOf(s).flatMap((x) => x.parts).filter((p) => p.target === id && p.cond === c && !p.ended);
const saves = (r, id) => r.events.filter((e) => e.type === "save" && e.id === id);

// ---------- Sleep ----------

function caster() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (!["wizard", "rogue"].includes(id)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  s.settings.legendaryWindows = false;
  apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM);
  apply(s, { type: "place", actor: "rogue", to: { q: -4, r: 0 } }, DM);
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 3, 6: 3 };
  Object.assign(s.entities.wizard, { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.spells.push("sleep");
  s.entities.wizard.abil.int = 30;
  return s;
}
const wolf = (s, at) => { const w = s.entities[ok(apply(s, { type: "spawn", monster: "dire-wolf", at }, DM)).events[0].id]; w.hp = w.maxHp = 400; w.abil.wis = -100; return w; };
// The wizard has cast Sleep on a wolf that failed the first save, in a fight; the wolf is Incapacitated and its turn has not come.
function slept() {
  const s = caster(), g = wolf(s, { q: 3, r: 0 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
  turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "sleep", slot: 1, hex: { q: 3, r: 0 } }, DM));
  assert.ok(g.cond.incapacitated && !g.cond.unconscious, "the first save failed: Incapacitated only");
  return { s, g, fx: effectsOf(s).find((x) => x.name === "Sleep") };
}
const endItsTurn = (s, g) => { turnOf(s, g.id); return ok(apply(s, { type: "endTurn", actor: g.id }, DM)); };

test("the entries lint clean, the manual lines for the second save are gone, and the reader says what the engine does", () => {
  const sleepBreath = ["brass-dragon-wyrmling", "young-brass-dragon", "adult-brass-dragon", "ancient-brass-dragon"];
  for (const [table, kind, id] of [["spells", "spell", "sleep"], ["monsters", "monster", "incubus"], ...sleepBreath.map((x) => ["monsters", "monster", x])]) {
    const d = CONTENT[table][id];
    assert.deepEqual(lintEntry(table, d, { strict: false }), [], id);
    const r = readEntry(kind, d, { strict: false });
    assert.deepEqual(r.problems, [], id);
    if (id !== "incubus") assert.match(r.lines.join("\n"), /repeats a (Wisdom|Constitution) saving throw against (the caster's spell save DC|DC \d+), once/, `${id}: the reader says the second save`);
    assert.ok(!JSON.stringify(d).includes("The repeat is once"), `${id}: no manual line for the second save`);
  }
  const rd = readEntry("monster", CONTENT.monsters.incubus, { strict: false }).lines.join("\n");
  assert.match(rd, /only if the target has 20 Hit Points or fewer/);
  assert.match(rd, /only if the target has more than 20 Hit Points/);
  assert.match(rd, /it ends after 1 hour/);
  assert.match(readEntry("spell", CONTENT.spells.sleep, { strict: false }).lines.join("\n"), /Any damage it takes or another creature within 5 feet taking an action to shake it awake before then ends it with no second save/);
  // the numbers: the SRD's DCs and lengths
  const breath = (id) => { const a = CONTENT.monsters[id].actions.find((x) => x.id === "sleep-breath"), st = a.effects[0], e = st.onFail[0].ends; return { dc: st.dc, saveDc: e.dc, save: e.save, size: a.target.area.size, after: e.onFails[0].ends.after }; };
  assert.deepEqual(breath("brass-dragon-wyrmling"), { dc: 11, saveDc: 11, save: "con", size: 15, after: "1 minute" });
  assert.deepEqual(breath("young-brass-dragon"), { dc: 14, saveDc: 14, save: "con", size: 30, after: "1 minute" });
  assert.deepEqual(breath("adult-brass-dragon"), { dc: 18, saveDc: 18, save: "con", size: 60, after: "10 minutes" });
  assert.deepEqual(breath("ancient-brass-dragon"), { dc: 21, saveDc: 21, save: "con", size: 90, after: "10 minutes" });
});

test("lint: `second` is true, on a condition step ending `on: turnEnd`, with `save` and `onFails`; `onFails` may carry an ending; `after` goes with `damaged`", () => {
  const base = structuredClone(SPELLS.sleep.def);
  const lint = (onFail, def = base) => lintEntry("spells", { ...def, effects: [{ save: "wis", onFail }] }, { strict: false });
  const good = { condition: "incapacitated", ends: { on: "turnEnd", second: true, save: "wis", onFails: [{ condition: "unconscious", ends: { on: "damaged", shake: true } }] } };
  assert.deepEqual(lint([good]), []);
  const w = (patch) => lint([{ ...good, ends: { ...good.ends, ...patch } }]);
  assert.ok(w({ second: false }).some((m) => /second/.test(m)), "true only");
  assert.ok(w({ on: "turnStart" }).some((m) => /second/.test(m)), "the end of a turn");
  assert.ok(w({ save: "luck" }).some((m) => /second/.test(m)), "an ability");
  assert.ok(w({ at: "turnEnd" }).some((m) => /second/.test(m)), "no `at`");
  assert.ok(w({ tally: 2 }).length > 0, "no tally with it");
  assert.ok(w({ onFails: [] }).some((m) => /onFails/.test(m)), "at least one step to lay");
  assert.ok(w({ onFails: [{ condition: "unconscious" }, { condition: "prone" }, { condition: "blinded" }] }).some((m) => /onFails/.test(m)), "at most two");
  assert.ok(w({ onFails: [{ damage: "1d4", type: "fire" }] }).some((m) => /onFails/.test(m)), "conditions only");
  assert.ok(w({ onFails: [{ condition: "unconscious", when: ["target.prone"] }] }).some((m) => /onFails/.test(m)), "no `when` in it");
  assert.ok(w({ onFails: [{ condition: "unconscious", ends: { on: "turnEnd", second: true, save: "wis", onFails: [{ condition: "prone" }] } }] }).some((m) => /onFails/.test(m)), "no second save inside a second save");
  assert.ok(w({ onFails: [{ condition: "unconscious", ends: { on: "damaged", shake: "yes" } }] }).some((m) => /shake/.test(m)), "what it carries is linted too");
  assert.ok(w({ stays: true }).some((m) => /stays/.test(m)), "`stays` is for a tally");
  assert.deepEqual(w({ orDamaged: true }), [], "damage may end it with no second save");
  assert.ok(lint([{ condition: "incapacitated", ends: { on: "turnEnd", orDamaged: true } }]).some((m) => /orDamaged/.test(m)), "`orDamaged` is for a save, or a second save");
  assert.ok(lint([{ condition: "incapacitated", ends: { on: "turnEnd", onFails: [{ condition: "unconscious" }] } }]).some((m) => /onFails/.test(m)), "`onFails` goes with a tally or a second save");
  // `after` beside `damaged`: for a creature's action (and an instant spell), not a spell that lasts
  const inc = structuredClone(CONTENT.monsters.incubus), step = () => inc.actions.find((a) => a.id === "nightmare").effects[0].onFail[0];
  assert.deepEqual(lintEntry("monsters", inc, { strict: false }), []);
  step().ends.on = "turnEnd";
  assert.ok(lintEntry("monsters", inc, { strict: false }).some((m) => /after/.test(m)), "`after` stands alone or goes with a save or damage");
  assert.ok(lint([{ condition: "unconscious", ends: { on: "damaged", after: "1 hour" } }]).some((m) => /after/.test(m)), "a spell that lasts times its conditions out already");
});

test("Sleep: the second save passes at the end of its next turn: Incapacitated ends, nothing more, and the spell goes on", () => {
  const { s, g, fx } = slept();
  const dc = fx.parts.find((p) => p.target === g.id && p.cond === "incapacitated").dc;
  g.abil.wis = 100;
  const r = endItsTurn(s, g);
  const sv = saves(r, g.id);
  assert.equal(sv.length, 1, "one save, the repeat");
  assert.equal(sv[0].abil, "wis");
  assert.equal(sv[0].dc, dc, "the spell's save DC");
  assert.equal(sv[0].success, true);
  assert.ok(!g.cond.incapacitated && !g.cond.unconscious, "free");
  assert.equal(parts(s, g.id, "unconscious").length, 0);
  assert.ok(!effectsOf(s).some((x) => x.name === "Sleep"), "nothing of the spell is left on anyone, so it is over (as any lasting effect with no part left)");
  // once, not every turn
  playRounds(s, 2);
  assert.ok(!g.cond.incapacitated && !g.cond.unconscious);
});

test("Sleep: the second save fails: Unconscious for the spell's duration, in the spell's effect; the Incapacitated is gone", () => {
  const { s, g, fx } = slept();
  const dc = fx.parts.find((p) => p.target === g.id && p.cond === "incapacitated").dc;
  assert.ok(Number.isFinite(dc), "the part keeps the spell's DC");
  const r = endItsTurn(s, g);
  assert.equal(saves(r, g.id).length, 1);
  assert.equal(saves(r, g.id)[0].dc, dc);
  assert.equal(saves(r, g.id)[0].success, false);
  assert.ok(g.cond.unconscious, "asleep");
  assert.equal(parts(s, g.id, "incapacitated").length, 0, "the Incapacitated part has ended");
  const u = parts(s, g.id, "unconscious");
  assert.equal(u.length, 1);
  assert.equal(g.cond.unconscious.effect, fx.id, "held by the spell itself, so it lasts as long as the spell");
  assert.ok(effectsOf(s).includes(fx));
  assert.equal(u[0].ends.on, "damaged");
  // the rest of the minute: still asleep, and no more saves
  playRounds(s, 5);
  assert.ok(g.cond.unconscious, "five rounds on");
  // a minute is ten rounds: the spell's time runs out and the Unconscious with it
  playRounds(s, 6);
  assert.ok(!g.cond.unconscious && !g.cond.incapacitated, "the minute is over");
  assert.ok(!effectsOf(s).some((x) => x.name === "Sleep"));
});

test("Sleep: damage ends the Unconscious; damage before the second save ends the Incapacitated, with no second save", () => {
  let { s, g } = slept();
  endItsTurn(s, g);
  assert.ok(g.cond.unconscious);
  ok(apply(s, { type: "harm", actor: g.id, amount: 1, dtype: "slashing" }, DM));
  assert.ok(!g.cond.unconscious && !g.cond.incapacitated, "woken by damage");
  ({ s, g } = slept());
  ok(apply(s, { type: "harm", actor: g.id, amount: 1, dtype: "slashing" }, DM));
  assert.ok(!g.cond.incapacitated, "the spell ended on it");
  const r = endItsTurn(s, g);
  assert.equal(saves(r, g.id).length, 0, "no second save: the spell had ended on it");
  assert.ok(!g.cond.unconscious);
});

test("Sleep: a shake from within 5 feet wakes the Unconscious (and the Incapacitated before it)", () => {
  let { s, g } = slept();
  endItsTurn(s, g);
  assert.ok(g.cond.unconscious);
  ok(apply(s, { type: "place", actor: "rogue", to: { q: 2, r: 0 } }, DM));
  turnOf(s, "rogue");
  ok(apply(s, shake("rogue", g.id), DM));
  assert.ok(!g.cond.unconscious && !g.cond.incapacitated, "awake");
  ({ s, g } = slept());
  ok(apply(s, { type: "place", actor: "rogue", to: { q: 2, r: 0 } }, DM));
  turnOf(s, "rogue");
  ok(apply(s, shake("rogue", g.id), DM));
  assert.ok(!g.cond.incapacitated, "the Incapacitated too");
  const r = endItsTurn(s, g);
  assert.equal(saves(r, g.id).length, 0, "no second save for a creature already awake");
});

test("Sleep: the caster losing Concentration ends the Unconscious; so does the Incapacitated before its second save", () => {
  let { s, g, fx } = slept();
  endItsTurn(s, g);
  assert.ok(g.cond.unconscious);
  ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
  assert.ok(!g.cond.unconscious && !g.cond.incapacitated, "the spell is over");
  ({ s, g, fx } = slept());
  ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
  assert.ok(!g.cond.incapacitated);
  const r = endItsTurn(s, g);
  assert.equal(saves(r, g.id).length, 0, "no save for a spell that is over");
  assert.ok(!g.cond.unconscious);
});

test("Sleep: the fight ends before the second save: the Incapacitated ends and the DM is told what is left to roll", () => {
  const { s, g } = slept();
  const r = ok(apply(s, { type: "endEncounter" }, DM));
  assert.ok(!g.cond.incapacitated && !g.cond.unconscious);
  assert.ok(r.events.some((e) => e.type === "manual" && e.partial === true && /save at the end of its next turn.*still to come/.test(e.text)), "told");
});

// ---------- Sleep Breath ----------

const DMs = DM;
function field(monster, gap = 1, at = { q: 1, r: 0 }) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  apply(s, { type: "setting", key: "autoEngage", value: false }, DMs);
  s.settings.legendaryWindows = false;
  apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DMs);
  apply(s, { type: "place", actor: "fighter", to: { q: -gap, r: 0 } }, DMs);
  Object.assign(s.entities.wizard, { hp: 900, maxHp: 900, ac: 0, saveBonus: { con: -100, wis: -100 } });
  const m = s.entities[ok(apply(s, { type: "spawn", monster, at }, DMs)).events[0].id];
  Object.assign(m, { hp: 900, maxHp: 900 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DMs));
  return { s, m, w: s.entities.wizard, f: s.entities.fighter };
}
const breathe = (s, m) => { turnOf(s, m.id); return ok(apply(s, { type: "act", actor: m.id, action: "sleep-breath", hex: { q: -3, r: 0 } }, DM)); };

test("Sleep Breath: Incapacitated until the end of its next turn, then the repeat save; on a failure Unconscious for 1 minute, ended by damage or a shake", () => {
  let { s, m, w, f } = field("brass-dragon-wyrmling");
  breathe(s, m);
  assert.ok(w.cond.incapacitated && !w.cond.unconscious, "failed the first save");
  const p = parts(s, w.id, "incapacitated")[0];
  assert.deepEqual([p.ends.on, p.ends.second, p.ends.save, p.dc], ["turnEnd", true, "con", 11], "the SRD's DC 11, kept on the part");
  const r = (turnOf(s, w.id), ok(apply(s, { type: "endTurn", actor: w.id }, DM)));
  assert.equal(saves(r, w.id).length, 1);
  assert.equal(saves(r, w.id)[0].dc, 11);
  assert.ok(w.cond.unconscious && !parts(s, w.id, "incapacitated").length, "the second failure");
  const fx = effectsOf(s).find((x) => x.parts.some((q) => q.target === w.id && q.cond === "unconscious" && !q.ended));
  assert.equal(fx.lasts, "1 minute");
  assert.equal(fx.timed, true);
  playRounds(s, 9);
  assert.ok(w.cond.unconscious, "nine rounds on");
  playRounds(s, 2);
  assert.ok(!w.cond.unconscious, "a minute on");
  // damage
  ({ s, m, w, f } = field("brass-dragon-wyrmling"));
  breathe(s, m); turnOf(s, w.id); ok(apply(s, { type: "endTurn", actor: w.id }, DM));
  assert.ok(w.cond.unconscious);
  ok(apply(s, { type: "harm", actor: w.id, amount: 1, dtype: "slashing" }, DM));
  assert.ok(!w.cond.unconscious, "damage wakes it");
  // a shake
  ({ s, m, w, f } = field("brass-dragon-wyrmling"));
  breathe(s, m); turnOf(s, w.id); ok(apply(s, { type: "endTurn", actor: w.id }, DM));
  assert.ok(w.cond.unconscious);
  turnOf(s, f.id);
  ok(apply(s, shake(f.id, w.id), DM));
  assert.ok(!w.cond.unconscious, "a shake from within 5 feet wakes it");
});

test("Sleep Breath: the second save passes: nothing more; out of a fight the minute is world time", () => {
  let { s, m, w } = field("brass-dragon-wyrmling");
  breathe(s, m);
  assert.ok(w.cond.incapacitated);
  w.saveBonus.con = 100;
  turnOf(s, w.id); const r = ok(apply(s, { type: "endTurn", actor: w.id }, DM));
  assert.equal(saves(r, w.id)[0].success, true);
  assert.ok(!w.cond.incapacitated && !w.cond.unconscious, "free");
  assert.equal(effectsOf(s).filter((x) => x.parts.some((q) => !q.ended)).length, 0, "nothing of the breath is left on anyone");
  ({ s, m, w } = field("brass-dragon-wyrmling"));
  breathe(s, m); turnOf(s, w.id); ok(apply(s, { type: "endTurn", actor: w.id }, DM));
  assert.ok(w.cond.unconscious);
  ok(apply(s, { type: "endEncounter" }, DM));
  assert.ok(w.cond.unconscious, "the fight ending leaves it");
  ok(apply(s, { type: "advanceTime", minutes: 2 }, DM));
  assert.ok(!w.cond.unconscious, "the minute is up");
});

test("Sleep Breath: the adult's second failure is 10 minutes", () => {
  const { s, m, w } = field("adult-brass-dragon", 1, { q: 3, r: 0 });
  breathe(s, m);
  assert.ok(w.cond.incapacitated, "DC 18 against a Constitution save it fails");
  turnOf(s, w.id); ok(apply(s, { type: "endTurn", actor: w.id }, DM));
  assert.ok(w.cond.unconscious);
  const fx = effectsOf(s).find((x) => x.parts.some((q) => q.target === w.id && q.cond === "unconscious" && !q.ended));
  assert.equal(fx.lasts, "10 minutes");
  ok(apply(s, { type: "endEncounter" }, DM));
  ok(apply(s, { type: "advanceTime", minutes: 9 }, DM));
  assert.ok(w.cond.unconscious, "9 minutes on");
  ok(apply(s, { type: "advanceTime", minutes: 2 }, DM));
  assert.ok(!w.cond.unconscious, "10 minutes on");
});

test("Sleep Breath: the second save is rolled for each creature: one that passes it is not put to sleep with the one that fails", () => {
  const { s, m, w, f } = field("brass-dragon-wyrmling");
  Object.assign(f, { hp: 900, maxHp: 900, ac: 0, saveBonus: { con: -100 } });
  breathe(s, m);
  assert.ok(w.cond.incapacitated && f.cond.incapacitated, "both in the cone failed the first save");
  f.saveBonus.con = 100;
  turnOf(s, w.id); ok(apply(s, { type: "endTurn", actor: w.id }, DM));
  turnOf(s, f.id); ok(apply(s, { type: "endTurn", actor: f.id }, DM));
  assert.ok(w.cond.unconscious, "failed");
  assert.ok(!f.cond.unconscious && !f.cond.incapacitated, "passed");
});

// ---------- the Incubus's Nightmare ----------

const nightmare = (s, m, w) => { turnOf(s, m.id); return ok(apply(s, { type: "act", actor: m.id, action: "nightmare", target: w.id }, DM)); };

test("Incubus Nightmare: a target with 20 Hit Points or fewer is Unconscious for an hour; 21 takes 4d8 Psychic damage instead", () => {
  let { s, m, w } = field("incubus");
  w.hp = 20;
  nightmare(s, m, w);
  assert.ok(w.cond.unconscious, "20 Hit Points: asleep");
  assert.equal(w.hp, 20, "and no damage");
  const fx = effectsOf(s).find((x) => x.parts.some((q) => q.target === w.id && q.cond === "unconscious" && !q.ended));
  assert.equal(fx.lasts, "1 hour");
  assert.equal(fx.timed, true);
  ok(apply(s, { type: "endEncounter" }, DM));
  ok(apply(s, { type: "advanceTime", minutes: 59 }, DM));
  assert.ok(w.cond.unconscious, "59 minutes on");
  ok(apply(s, { type: "advanceTime", minutes: 2 }, DM));
  assert.ok(!w.cond.unconscious, "an hour on");
  ({ s, m, w } = field("incubus"));
  w.hp = 21;
  const r = nightmare(s, m, w);
  assert.ok(!w.cond.unconscious, "21 Hit Points: awake");
  const d = r.events.find((e) => e.type === "damage" && e.target === w.id);
  assert.equal(d.dtype, "psychic");
  assert.equal(d.dice?.length ?? 4, 4, "four dice");
  assert.ok(d.amount >= 4 && d.amount <= 32, "4d8");
  assert.equal(w.hp, 21 - d.amount);
});

test("Incubus Nightmare: a save passed does nothing; damage and a shake wake the sleeper", () => {
  let { s, m, w, f } = field("incubus");
  w.hp = 20; w.saveBonus.wis = 100;
  nightmare(s, m, w);
  assert.ok(!w.cond.unconscious && w.hp === 20, "the save passed");
  ({ s, m, w, f } = field("incubus"));
  w.hp = 20;
  nightmare(s, m, w);
  assert.ok(w.cond.unconscious);
  ok(apply(s, { type: "harm", actor: w.id, amount: 1, dtype: "slashing" }, DM));
  assert.ok(!w.cond.unconscious, "damage wakes it");
  ({ s, m, w, f } = field("incubus"));
  w.hp = 20;
  nightmare(s, m, w);
  turnOf(s, f.id);
  ok(apply(s, shake(f.id, w.id), DM));
  assert.ok(!w.cond.unconscious, "a shake wakes it");
});

// ---------- the automatic success (#1617, DEBT T358) ----------
// "Creatures that don't sleep, such as elves, or that have Immunity to the Exhaustion condition automatically succeed on saves against this spell." (Sleep) and "magic can't put you to sleep" (the elf's Trance).
// docs/specs/rules-expansion.md, "Build notes: sleep". A save step's `sleep` and a modifier's `scope: { sleep: true }`.

const sheet = (name, species) => ({ name, class: "fighter", level: 1, abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 1, cha: 8 }, skills: ["athletics", "perception"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"], species });
const sheeted = (s, name, species, at) => s.entities[ok(apply(s, { type: "setSheet", sheet: sheet(name, species), at: { ...at, z: 0 } }, DM)).events.find((e) => e.type === "spawned").id];
const ELF = { id: "elf", lineage: "high-elf", ability: "int", choices: { "keen-senses": "insight" } };
// The wizard (DC 20 or more) casts Sleep at (3,0); an elf stands there, a dwarf beside it, a clay golem (immune to Exhaustion) beside both, and a wolf (neither) too. Every one of them has a Wisdom it cannot save with.
function sphere() {
  const s = caster();
  const elf = sheeted(s, "Elara", ELF, { q: 3, r: 0 }), man = sheeted(s, "Hob", { id: "dwarf" }, { q: 4, r: 0 });
  const golem = s.entities[ok(apply(s, { type: "spawn", monster: "clay-golem", at: { q: 2, r: 1 } }, DM)).events[0].id];
  const wolfy = s.entities[ok(apply(s, { type: "spawn", monster: "wolf", at: { q: 2, r: 0 } }, DM)).events[0].id];
  Object.assign(wolfy, { hp: 400, maxHp: 400 });
  wolfy.abil.wis = -100;
  Object.assign(golem, { hp: 400, maxHp: 400 });
  golem.abil.wis = -100;
  return { s, elf, man, golem, wolfy };
}
const castSleep = (s) => { ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM)); turnOf(s, "wizard"); return ok(apply(s, { type: "cast", actor: "wizard", spell: "sleep", slot: 1, hex: { q: 3, r: 0 } }, DM)); };

test("Sleep: an elf (its Trance) and a creature immune to Exhaustion succeed on the save without a roll; a dwarf and a wolf fail and are Incapacitated", () => {
  const { s, elf, man, golem, wolfy } = sphere();
  assert.ok(golem.conditionImmune.includes("exhaustion"), "the golem's own immunity");
  assert.ok(!wolfy.conditionImmune?.includes("exhaustion"));
  const r = castSleep(s);
  for (const c of [elf, golem]) {
    const [sv] = saves(r, c.id);
    assert.ok(sv, `${c.name} saved`);
    assert.deepEqual([sv.success, sv.roll], [true, 0], `${c.name}: an automatic success, no d20`);
    assert.ok(!c.cond.incapacitated, `${c.name} is not Incapacitated`);
    assert.equal(parts(s, c.id, "incapacitated").length, 0);
  }
  for (const c of [man, wolfy]) {
    const [sv] = saves(r, c.id);
    assert.equal(sv.success, false, `${c.name} failed`);
    assert.ok(sv.roll >= 1 && sv.roll <= 20, "and rolled");
    assert.ok(c.cond.incapacitated, `${c.name} is Incapacitated`);
  }
  assert.ok(!r.events.some((e) => e.type === "manual" && /automatically|do not sleep|Exhaustion/i.test(e.text)), "nothing is left to the DM");
});

test("Sleep: the entry is auto, its save says `sleep: spell`, the reader says who succeeds, and the Trance is the species' own modifier", () => {
  const d = CONTENT.spells.sleep;
  assert.equal(d.tier, "auto");
  assert.equal(d.effects[0].sleep, "spell");
  assert.ok(!JSON.stringify(d.effects).includes("manual"), "no manual line");
  assert.match(readEntry("spell", d, { strict: false }).lines.join("\n"), /magic that puts a creature to sleep.*elf's Trance.*Immunity to the Exhaustion condition/);
  const trance = CONTENT.species.elf.features.find((f) => f.id === "trance");
  assert.deepEqual(trance.grants.modifiers, [{ on: "save", op: "autoSucceed", scope: { sleep: true } }]);
  assert.deepEqual(lintEntry("species", CONTENT.species.elf, { strict: false }), []);
  const lint = (st) => lintEntry("spells", { ...structuredClone(d), effects: [st] }, { strict: false });
  assert.deepEqual(lint({ save: "wis", sleep: "magic", onFail: [{ condition: "incapacitated" }] }), []);
  assert.ok(lint({ save: "wis", sleep: true, onFail: [{ condition: "incapacitated" }] }).some((m) => /sleep/.test(m)), "a word, not a flag");
  assert.ok(lint({ save: "wis", sleep: "always", onFail: [{ condition: "incapacitated" }] }).some((m) => /sleep/.test(m)));
  const sp = structuredClone(CONTENT.species.elf);
  sp.features.find((f) => f.id === "trance").grants.modifiers[0].scope = { sleep: false };
  assert.ok(lintEntry("species", sp, { strict: false }).some((m) => /scope\.sleep/.test(m)), "the scope is true");
});

test("Sleep: the Trance holds only against a save that says `sleep`; Exhaustion immunity only against the Sleep spell's own (`spell`), not a Symbol's (`magic`)", () => {
  const { s, elf, golem } = sphere();
  const sv = (c, sit) => ["save.wis", "save"].some((h) => modifiers(s, c, h, sit).autoSucceed);
  assert.equal(sv(elf, { ability: "wis", sleep: "magic" }), true, "the Trance against sleep magic");
  assert.equal(sv(elf, { ability: "wis", sleep: "spell" }), true);
  assert.equal(sv(elf, { ability: "wis" }), false, "not against another save");
  assert.equal(sv(elf, { ability: "wis", conditions: ["incapacitated"] }), false, "nor another spell's Incapacitated");
  assert.equal(sv(golem, { ability: "wis", sleep: "spell" }), true, "the Sleep spell: Immunity to Exhaustion");
  assert.equal(sv(golem, { ability: "wis", sleep: "magic" }), false, "a Symbol of Sleep: the spell's clause is not its");
  assert.equal(sv(golem, { ability: "wis" }), false);
});

// ---------- the second save keeps the save's `sleep` (#1620, review of #1617) ----------
// The save repeated at the end of the next turn is a save against the same magic: a creature that has come to be immune to Exhaustion since the first save (a spell, an aura) succeeds on it without a roll, as on the first.

test("Sleep: a creature that is immune to Exhaustion by the end of its next turn succeeds on the second save without a roll, and stays Incapacitated no longer", () => {
  const { s, g } = slept();
  g.conditionImmune = [...(g.conditionImmune ?? []), "exhaustion"];            // given it after the first save
  const r = endItsTurn(s, g);
  const [sv] = saves(r, g.id);
  assert.ok(sv, "the second save was made");
  assert.deepEqual([sv.success, sv.roll], [true, 0], "an automatic success, no d20");
  assert.ok(!g.cond.incapacitated && !g.cond.unconscious, "it is awake");
  assert.equal(parts(s, g.id, "unconscious").length, 0);
});

test("Sleep: the second save is still rolled for a creature that is not immune (the Wisdom it cannot save with: Unconscious)", () => {
  const { s, g } = slept();
  const r = endItsTurn(s, g);
  const [sv] = saves(r, g.id);
  assert.equal(sv.success, false);
  assert.ok(sv.roll >= 1 && sv.roll <= 20, "rolled");
  assert.ok(g.cond.unconscious, "asleep");
});
