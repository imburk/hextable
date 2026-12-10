// #1612 (DEBT T345 (2)): a creature takes an action to shake another awake. `ends: { on: "damaged", shake: true }` (or `on: "turnEnd"`) on a condition step says the part also ends so; `{ type: 'use', actor, shake: id }`
// (engine/features.js `shakeAwake`) ends every such part on a creature within 5 feet, as damage ends it (durations.js `shaken`). docs/specs/rules-expansion.md, "Build notes: shaking a creature awake".
// The numbers are those of reference/srd52/srd52-flow.txt (Sleep, Hypnotic Pattern, Eyebite, the Pseudodragon's Sting).
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { effectsOf } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const bad = (s, action, re, who = DM) => { const before = JSON.stringify(s), r = apply(s, action, who); assert.equal(r.ok, false, "should be refused"); assert.match(r.error, re); assert.equal(JSON.stringify(s), before, "a refused shake changes nothing"); };
const shake = (actor, target) => ({ type: "use", actor, shake: target });
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };

// Open ground; the wizard (900 Hit Points, a Constitution save it always fails) at the centre, the fighter beside it (`gap` hexes away), a monster on its other side.
function field(monster, gap = 1) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  s.settings.legendaryWindows = false;
  apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM);
  apply(s, { type: "place", actor: "fighter", to: { q: -gap, r: 0 } }, DM);
  Object.assign(s.entities.wizard, { hp: 900, maxHp: 900, ac: 0, saveBonus: { con: -100, wis: -100 } });
  const m = s.entities[ok(apply(s, { type: "spawn", monster, at: { q: 1, r: 0 } }, DM)).events[0].id];
  Object.assign(m, { hp: 900, maxHp: 900 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  return { s, m, w: s.entities.wizard, f: s.entities.fighter };
}
const sting = (s, m, w) => { turnOf(s, m.id); return ok(apply(s, { type: "act", actor: m.id, action: "sting", target: w.id }, DM)); };
const parts = (s, id, c) => effectsOf(s).flatMap((x) => x.parts).filter((p) => p.target === id && p.cond === c && !p.ended);

// ---------- the data, the linter and the reader ----------

test("the entries that say a shake ends them lint clean, and the reader says so", () => {
  const read = (kind, d) => JSON.stringify(readEntry(kind, d, { strict: false }));
  for (const [kind, table, id] of [["spell", CONTENT.spells, "hypnotic-pattern"], ["spell", CONTENT.spells, "eyebite"], ["spell", CONTENT.spells, "sleep"], ["monster", CONTENT.monsters, "pseudodragon"]]) {
    const d = table[id];
    assert.deepEqual(lintEntry(kind === "spell" ? "spells" : "monsters", d, { strict: false }), [], id);
    assert.deepEqual(readEntry(kind, d, { strict: false }).problems, [], id);
    assert.match(JSON.stringify(d), /"shake":\s*true/, `${id}: the data says it`);
    assert.match(read(kind, d), /takes an action to shake it awake/, `${id}: the reader says it`);
  }
  assert.equal(CONTENT.monsters.pseudodragon.tier, "auto", "nothing of the Pseudodragon is the DM's now");
  assert.ok(!JSON.stringify(CONTENT.spells.eyebite.effects).includes("shake it awake, which the DM judges"), "Eyebite's manual line for the shake is gone");
});

test("lint: `shake` is true, on a condition step that ends on damage or at the end of a turn", () => {
  const base = structuredClone(SPELLS["hypnotic-pattern"].def);
  const bad2 = (onFail) => lintEntry("spells", { ...base, effects: [{ save: "wis", onFail }] }, { strict: false }).filter((m) => /shake/.test(m));
  assert.deepEqual(bad2([{ condition: "charmed", ends: { on: "damaged", shake: true } }]), []);
  assert.deepEqual(bad2([{ condition: "charmed", ends: { on: "turnEnd", shake: true } }]), []);
  assert.ok(bad2([{ condition: "charmed", ends: { on: "damaged", shake: false } }]).length, "false is not a value");
  assert.ok(bad2([{ condition: "charmed", ends: { shake: true } }]).length, "an ending of its own to go with");
  assert.ok(bad2([{ condition: "charmed", ends: { on: "turnStart", shake: true } }]).length, "not at the start of a turn");
  assert.ok(bad2([{ modifier: { on: "speed", op: "set", value: 0 }, ends: { on: "damaged", shake: true } }]).length, "a condition step only");
  const pd = structuredClone(CONTENT.monsters.pseudodragon);
  pd.actions.find((a) => a.id === "sting").effects[0].onFail.find((x) => x.condition === "unconscious").ends.shake = "yes";
  assert.ok(lintEntry("monsters", pd, { strict: false }).some((m) => /shake/.test(m)));
});

// ---------- the Pseudodragon's Unconscious ----------

test("a creature within 5 feet shakes a sleeper awake with its action; the Poisoned stays", () => {
  const { s, m, w, f } = field("pseudodragon");
  sting(s, m, w);
  assert.ok(w.cond.unconscious && w.cond.poisoned, "the Sting failed by 5 or more");
  assert.equal(parts(s, w.id, "unconscious").length, 1);
  turnOf(s, f.id);
  const left = s.encounter.budget.action;
  const r = ok(apply(s, shake(f.id, w.id), DM));
  assert.ok(!w.cond.unconscious && w.cond.poisoned, "it wakes, still Poisoned");
  assert.equal(parts(s, w.id, "unconscious").length, 0);
  assert.equal(s.encounter.budget.action, left - 1, "the shaker's action");
  assert.ok(r.events.some((e) => e.type === "std" && e.id === f.id && e.action === "Shake awake"));
  assert.ok(r.events.some((e) => e.type === "condEnd" && e.id === w.id && e.cond === "unconscious"));
  assert.ok(!r.events.some((e) => e.type === "manual" && /wake|shake/.test(e.text)), "the DM is told nothing to do");
  bad(s, shake(f.id, w.id), /Nothing on .* ends when it is shaken|has already used an action/);
});

test("refused from 10 feet, by the sleeper itself, by an Incapacitated or Unconscious shaker, out of turn, with nothing to shake off, or at a creature that is not there; nothing changes", () => {
  const far = field("pseudodragon", 2);
  sting(far.s, far.m, far.w);
  assert.ok(far.w.cond.unconscious);
  turnOf(far.s, far.f.id);
  bad(far.s, shake(far.f.id, far.w.id), /out of reach.*within 5 feet/);
  const { s, m, w, f } = field("pseudodragon");
  sting(s, m, w);
  turnOf(s, f.id);
  bad(s, shake(w.id, w.id), /can't shake itself/);
  bad(s, shake("wizard", "nobody"), /No such creature/);
  bad(s, shake(f.id, "__proto__"), /No such creature/);
  bad(s, { ...shake(f.id, w.id), verb: "open" }, /no object, item or verb/);
  turnOf(s, "cleric");
  bad(s, shake(f.id, w.id), /isn't .*turn/);
  turnOf(s, f.id);
  ok(apply(s, { type: "condition", actor: f.id, condition: "incapacitated", on: true }, DM));
  bad(s, shake(f.id, w.id), /Incapacitated and can't act/);
  ok(apply(s, { type: "condition", actor: f.id, condition: "incapacitated", on: false }, DM));
  ok(apply(s, { type: "condition", actor: f.id, condition: "unconscious", on: true }, DM));
  bad(s, shake(f.id, w.id), /can't act/);
  ok(apply(s, { type: "condition", actor: f.id, condition: "unconscious", on: false }, DM));
  ok(apply(s, shake(f.id, w.id), DM));
  assert.ok(!w.cond.unconscious);
});

test("a player is refused a creature the party does not know of, in the words for one that does not exist; nothing changes", () => {
  const { s, m, w, f } = field("pseudodragon");
  f.owner = "pat";
  ok(apply(s, { type: "endEncounter" }, DM));      // the DM can hide a creature only outside a fight
  // A monster the DM hid, asleep by the DM's hand, and the Pseudodragon after the DM hid it: both beside the fighter.
  const ogre = ok(apply(s, { type: "spawn", monster: "ogre", at: { q: -2, r: 1 }, hidden: true }, DM)).events[0].id;
  ok(apply(s, { type: "condition", actor: ogre, condition: "unconscious", on: true }, DM));
  const gone = apply(structuredClone(s), shake(f.id, "nobody"), PAT);
  assert.equal(gone.ok, false);
  bad(s, shake(f.id, ogre), new RegExp(`^${gone.error}$`), PAT);
  ok(apply(s, { type: "reveal", actor: m.id, hidden: true }, DM));
  assert.ok(s.entities[m.id].hidden, "the Pseudodragon is hidden now");
  bad(s, shake(f.id, m.id), new RegExp(`^${gone.error}$`), PAT);
  // The husk a companion that vanished unseen leaves (engine/companionsteps.js `vanishUnseen`): on the party's side, dead, hidden and marked `vanished`. `unknown()` does not cover a party creature; the guard's `hidden` part does.
  Object.assign(s.entities.cleric, { hidden: true, vanished: "x", dead: true, hp: 0 });
  bad(s, shake(f.id, "cleric"), new RegExp(`^${gone.error}$`), PAT);
  // The DM, who knows of it, is told the truth (nothing the engine holds on the ogre).
  bad(s, shake(f.id, ogre), /Nothing on/, DM);
});

test("a sleep the DM laid by hand has nothing the engine can end: the shake is refused and says the DM wakes it", () => {
  const { s, w, f } = field("pseudodragon");
  ok(apply(s, { type: "condition", actor: w.id, condition: "unconscious", on: true }, DM));
  turnOf(s, f.id);
  bad(s, shake(f.id, w.id), /Nothing on .* ends when it is shaken.*the DM ends/);
  assert.ok(w.cond.unconscious);
});

test("out of a fight it costs no action and needs no turn; a player shakes with a creature of their own, not another's", () => {
  const { s, m, w, f } = field("pseudodragon");
  sting(s, m, w);
  ok(apply(s, { type: "endEncounter" }, DM));
  assert.ok(w.cond.unconscious, "still under the Sting after the fight");
  f.owner = "pat";
  bad(s, shake("cleric", w.id), /isn't yours|not yours|control/i, PAT);
  ok(apply(s, shake(f.id, w.id), PAT));
  assert.ok(!w.cond.unconscious && w.cond.poisoned);
});

test("undo puts the sleeper back to sleep and gives the action back; redo wakes it again", () => {
  const { s, m, w, f } = field("pseudodragon");
  sting(s, m, w);
  turnOf(s, f.id);
  const h = createHistory(), start = JSON.stringify(s), action = shake(f.id, w.id), before = mark(s);
  const r = ok(apply(s, action, DM));
  h.record(before, s, describeStep(action, r.events, before, s));
  const end = JSON.stringify(s);
  assert.notEqual(end, start);
  assert.ok(h.undo(s));
  assert.equal(JSON.stringify(s), start);
  assert.ok(w.cond.unconscious);
  assert.ok(h.redo(s));
  assert.equal(JSON.stringify(s), end);
});

// ---------- Hypnotic Pattern, Eyebite, Sleep ----------
// (#1615: Sleep's second save and the Unconscious after it are the engine's now; the Sleep test below lays one by hand to show a shake does not reach what no effect holds.)

function caster(spells) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (!["wizard", "rogue"].includes(id)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM);
  apply(s, { type: "place", actor: "rogue", to: { q: -4, r: 0 } }, DM);
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 3, 6: 3 };
  Object.assign(s.entities.wizard, { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.spells.push(...spells);
  s.entities.wizard.abil.int = 30;
  return s;
}
const fight = (s) => { ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM)); turnOf(s, "wizard"); };
const wolf = (s, at) => { const w = s.entities[ok(apply(s, { type: "spawn", monster: "dire-wolf", at }, DM)).events[0].id]; w.hp = w.maxHp = 400; w.abil.wis = -100; return w; };

test("Hypnotic Pattern: a shake ends it for that creature only (Charmed, Incapacitated and Speed 0), the spell goes on for the other", () => {
  const s = caster(["hypnotic-pattern"]), a = wolf(s, { q: 2, r: 0 }), b = wolf(s, { q: 2, r: 3 }), speed = a.speed;
  fight(s);
  ok(apply(s, { type: "cast", actor: "wizard", spell: "hypnotic-pattern", slot: 3, hex: { q: 2, r: 0 } }, DM));
  for (const w of [a, b]) assert.ok(w.cond.charmed && w.cond.incapacitated, `${w.id} is held`);
  ok(apply(s, { type: "place", actor: "rogue", to: { q: 1, r: 0 } }, DM));      // beside the first wolf, after the cast: it is no target of its own
  turnOf(s, "rogue");
  bad(s, shake("rogue", b.id), /out of reach/);
  ok(apply(s, shake("rogue", a.id), DM));
  assert.ok(!a.cond.charmed && !a.cond.incapacitated, "free of it");
  assert.deepEqual(a.speed, speed);
  assert.ok(b.cond.charmed && b.cond.incapacitated, "the other is still held");
  assert.ok(effectsOf(s).some((x) => x.name === "Hypnotic Pattern"), "the spell goes on");
  bad(s, shake("rogue", a.id), /Nothing on/);
});

test("Eyebite's Asleep: a shake wakes the creature and the spell goes on", () => {
  const s = caster(["eyebite"]), g = wolf(s, { q: 3, r: 0 });
  fight(s);
  ok(apply(s, { type: "cast", actor: "wizard", spell: "eyebite", slot: 6, target: g.id, choice: "unconscious" }, DM));
  assert.ok(g.cond.unconscious);
  ok(apply(s, { type: "place", actor: "rogue", to: { q: 2, r: 0 } }, DM));
  turnOf(s, "rogue");
  ok(apply(s, shake("rogue", g.id), DM));
  assert.ok(!g.cond.unconscious, "awake");
  assert.ok(effectsOf(s).some((x) => x.name === "Eyebite"), "`ends.keeps`: the spell goes on");
});

test("Sleep: the Incapacitated ends with a shake (the spell ends on the target); an Unconscious the DM laid by hand is the DM's, and a shake of it is refused (the engine's own second save: sleep-second-save.test.js)", () => {
  const s = caster(["sleep"]), g = wolf(s, { q: 3, r: 0 });
  fight(s);
  ok(apply(s, { type: "cast", actor: "wizard", spell: "sleep", slot: 1, hex: { q: 3, r: 0 } }, DM));
  assert.ok(g.cond.incapacitated);
  ok(apply(s, { type: "place", actor: "rogue", to: { q: 2, r: 0 } }, DM));
  turnOf(s, "rogue");
  ok(apply(s, shake("rogue", g.id), DM));
  assert.ok(!g.cond.incapacitated, "the spell ends on it");
  ok(apply(s, { type: "condition", actor: g.id, condition: "unconscious", on: true }, DM));      // what the DM lays after the second save
  bad(s, shake("rogue", g.id), /Nothing on .*the DM ends/);
});
