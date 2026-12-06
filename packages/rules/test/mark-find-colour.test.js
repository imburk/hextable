// #1358 (docs/specs/rules-expansion.md, "Build notes: Hunter's Mark finds, Faerie Fire's colour"):
// A. Hunter's Mark: "You also have Advantage on any Wisdom (Perception or Survival) check you make to find it." The caster's Search is one check; against the marked creature alone the higher of its two d20s counts.
// B. Faerie Fire: "outlined in blue, green, or violet light (your choice)": a `choice` of colour, carried to `outlined.colour`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { CHOICES, lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { effectsOf } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { finds, modifiers } from "../src/modifiers.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const refused = (s, a, re, who = DM) => { const before = JSON.stringify(s), r = apply(s, a, who); assert.equal(r.ok, false, "should be refused"); assert.match(r.error, re); assert.equal(JSON.stringify(s), before, "a refusal changes nothing"); };
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const fresh = (s) => { s.encounter.budget.action = 1; s.encounter.budget.bonus = 1; };
const checkOf = (r) => r.events.find((e) => e.type === "check" && e.search);

// ---------- A ----------
// The wizard (the caster of the mark) and the fighter stand in a field in daylight with two goblins in plain view, A and B. `mark: false` leaves the mark out.
function field(seed, { mark = true } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -2, 0], ["rogue", -4, 4], ["cleric", -1, 1]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 1: 4 }, slotsMax: { 1: 4 } });
  s.entities.wizard.spells.push("hunters-mark");
  const spawn = (q, r) => { const e = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 300; return e.id; };
  const a = spawn(3, 0), b = spawn(3, 2);
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
  turnOf(s, "wizard");
  if (mark) ok(apply(s, { type: "cast", actor: "wizard", spell: "hunters-mark", slot: 1, target: a }, DM));
  else { s.entities.wizard.slots[1]--; s.encounter.budget.bonus--; }      // what the cast spends, so the two games stand alike but for the mark
  return { s, a, b };
}
// The first seed whose search by `who` shows dice that `want` accepts, read from a throw-away copy: the dice follow from the seed, not from the DCs set afterwards.
function seedWhere(want, who = "wizard", setup = () => {}) {
  for (let seed = 1; seed <= 60; seed++) {
    const w = field(seed);
    setup(w);
    if (who !== "wizard") turnOf(w.s, who);
    const ev = checkOf(ok(apply(structuredClone(w.s), { type: "search", actor: who }, DM)));
    if (want(ev)) return { ...w, probe: ev, seed };
  }
  assert.fail("no seed gave the dice the test needs");
}

test("the entry and the linter: Hunter's Mark carries the find scope; `scope.find` is only that one modifier step, held against the target", () => {
  const sp = SPELLS["hunters-mark"].def, step = { modifier: { on: "check", op: "advantage", scope: { skill: "perception", find: true }, against: "target" }, to: "caster" };
  assert.deepEqual(sp.effects[1], step);
  assert.equal(sp.tier, "assist", "a Survival check to track it is still the DM's");
  assert.match(sp.text, /Survival/);
  const base = { ...structuredClone(sp), id: "hb-t-mark", name: "T mark", source: "homebrew:t", checked: false };
  const lint = (m, to = "caster") => lintEntry("spells", { ...base, effects: [base.effects[0], { modifier: m, ...(to ? { to } : {}) }] }, { pack: "t" });
  assert.deepEqual(lint(step.modifier), []);
  const { against, ...loose } = step.modifier;
  assert.equal(against, "target");
  assert.ok(lint(loose).some((x) => /scope\.find/.test(x)), "it needs `against`");
  assert.ok(lint({ ...step.modifier, scope: { skill: "survival", find: true } }).some((x) => /scope\.find/.test(x)), "no engine check to find a creature is a Survival check");
  assert.ok(lint({ ...step.modifier, scope: { find: true } }).some((x) => /scope\.find/.test(x)));
  assert.ok(lint({ ...step.modifier, op: "disadvantage" }).some((x) => /scope\.find/.test(x)));
  assert.ok(lint({ ...step.modifier, on: "save" }).some((x) => /scope/.test(x)));
  assert.ok(lint({ ...step.modifier, scope: { skill: "perception", find: false } }).some((x) => /scope\.find/.test(x)));
  assert.ok(lint(step.modifier, null).some((x) => /caster/.test(x)), "put on the caster");
  const read = JSON.stringify(readEntry("spells", structuredClone(sp)));
  assert.ok(/Search action/.test(read) && /higher of its two d20s/.test(read), "the reader says what the scope does");
  assert.ok(!/cannot read|unknown/i.test(read), "and reads the entry whole");
});

test("the caster's search for the hidden marked creature is made with Advantage: two d20s, the higher counting for it alone", () => {
  // The second d20 is the higher: a marked creature whose DC only the higher total reaches is found; an unmarked one with the same DC, searched for by the same check, is not.
  const { s, a, b, probe } = seedWhere((ev) => ev.find.rolls[1] > ev.find.rolls[0]);
  assert.equal(probe.find.mode, "adv");
  assert.deepEqual(probe.find.why, ["Hunter's Mark"]);
  assert.equal(probe.find.roll, Math.max(...probe.find.rolls), "the higher of the two");
  assert.equal(probe.find.total, probe.find.roll + probe.bonus);
  assert.equal(probe.roll, probe.find.rolls[0], "the check's own d20 is the first of the pair");
  assert.equal(probe.total, probe.find.rolls[0] + probe.bonus);
  assert.equal(probe.mode, undefined, "the check itself is a plain roll");
  assert.deepEqual(probe.dice, [{ sides: 20, value: probe.find.rolls[0] }], "and shows the one d20 it counts");
  assert.ok(probe.find.total > probe.total);
  s.entities[a].hiding = { dc: probe.find.total }; s.entities[b].hiding = { dc: probe.find.total };
  fresh(s);
  const r = ok(apply(s, { type: "search", actor: "wizard" }, DM)), ev = checkOf(r);
  assert.deepEqual(ev, { ...probe, found: 1 }, "the same dice as the probe");
  assert.equal(s.entities[a].hiding, undefined, "the marked creature is found by the higher d20");
  assert.ok(s.entities[b].hiding, "the other hidden creature is not: the first d20 counts for it");
  assert.deepEqual(r.events.filter((e) => e.type === "unhidden").map((e) => e.id), [a]);
  assert.ok(!JSON.stringify(ev.find).includes(a), "the event names no creature");
});

test("the higher d20 counts whichever of the two it is, and a DC above it finds nothing", () => {
  const { s, a, probe } = seedWhere((ev) => ev.find.rolls[0] > ev.find.rolls[1]);
  assert.equal(probe.find.roll, probe.find.rolls[0]);
  assert.equal(probe.find.total, probe.total, "the first was the higher: the mark adds nothing this time");
  s.entities[a].hiding = { dc: probe.find.total + 1 };
  fresh(s);
  assert.equal(checkOf(ok(apply(s, { type: "search", actor: "wizard" }, DM))).found, 0);
  assert.ok(s.entities[a].hiding);
});

test("another searcher's check against the marked creature has no Advantage", () => {
  const { s, a, probe } = seedWhere(() => true, "fighter");
  assert.equal(probe.find, undefined, "no mark of its own: nothing is said of one");
  assert.equal(probe.mode, undefined);
  assert.equal(probe.dice.length, 1, "one d20");
  s.entities[a].hiding = { dc: probe.total + 1 };
  fresh(s);
  const ev = checkOf(ok(apply(s, { type: "search", actor: "fighter" }, DM)));
  assert.equal(ev.found, 0);
  assert.ok(s.entities[a].hiding, "judged by its one d20");
  s.entities[a].hiding = { dc: 1 };
  assert.deepEqual(finds(s, s.entities.fighter, { skill: "perception" }), []);
  assert.deepEqual(finds(s, s.entities.wizard, { skill: "perception" }), [{ id: a, name: "Hunter's Mark" }]);
  assert.deepEqual(finds(s, s.entities.wizard, { skill: "survival" }), [], "the scope names Perception");
});

test("the mark changes neither the dice the search uses nor anything else the check shows", () => {
  for (const seed of [3, 4, 9]) {
    const w = field(seed), plain = field(seed, { mark: false });
    for (const g of [w, plain]) { g.s.entities[g.a].hiding = { dc: 99 }; fresh(g.s); }
    const ev = checkOf(ok(apply(w.s, { type: "search", actor: "wizard" }, DM))), ev0 = checkOf(ok(apply(plain.s, { type: "search", actor: "wizard" }, DM)));
    const { find, ...rest } = ev;
    assert.ok(find, "the mark's pair is shown");
    assert.deepEqual(rest, ev0, "the rest of the event is the one a search without the mark makes");
    assert.deepEqual(w.s.rng, plain.s.rng, "the same dice were used");
    assert.deepEqual(find.rolls?.[0] ?? find.roll, ev0.roll);
  }
});

test("what the event says of the mark does not hang on the marked creature: hiding near, in plain view, far off, dead or gone, it is the same", () => {
  const events = [];
  for (const state of ["hiding", "plain", "far", "dead", "gone"]) {
    const { s, a } = field(4);
    const g = s.entities[a];
    if (state !== "plain") g.hiding = { dc: 99 };
    if (state === "far") g.pos = { q: 40, r: 40, z: 0 };
    if (state === "dead") Object.assign(g, { hp: 0, dead: true });
    if (state === "gone") delete s.entities[a];
    fresh(s);
    events.push(JSON.stringify(checkOf(ok(apply(s, { type: "search", actor: "wizard" }, DM)))));
  }
  assert.ok(/"find":\{"why":\["Hunter's Mark"\],"mode":"adv"/.test(events[0]));
  for (const e of events) assert.equal(e, events[0]);
});

test("Disadvantage on the check cancels the mark's Advantage: for the marked creature the first d20 counts, for the rest the lower", () => {
  const poison = (w) => ok(apply(w.s, { type: "condition", actor: "wizard", condition: "poisoned" }, DM));
  const { s, a, b, probe } = seedWhere((ev) => ev.rolls && ev.rolls[0] > ev.rolls[1], "wizard", poison);
  assert.equal(probe.mode, "dis");
  assert.equal(probe.roll, probe.rolls[1], "the check has Disadvantage: the lower d20");
  assert.deepEqual(probe.find, { why: ["Hunter's Mark"], mode: "normal", roll: probe.rolls[0], total: probe.rolls[0] + probe.bonus }, "Advantage and Disadvantage cancel: the first d20, not the higher by rule");
  s.entities[a].hiding = { dc: probe.find.total }; s.entities[b].hiding = { dc: probe.find.total };
  fresh(s);
  assert.equal(checkOf(ok(apply(s, { type: "search", actor: "wizard" }, DM))).found, 1);
  assert.equal(s.entities[a].hiding, undefined);
  assert.ok(s.entities[b].hiding);
});

test("in Dim Light the mark's Advantage cancels the dimness: the first d20 counts for the marked creature, the lower for another seen dimly", () => {
  const dim = (w) => { ok(apply(w.s, { type: "setting", key: "sight", value: "light" }, DM)); ok(apply(w.s, { type: "mapEdit", ops: [{ op: "level", level: { id: w.s.map.levels[0].id, light: "dim" } }] }, DM)); };
  // The first d20 is the higher: the dim total (Disadvantage) is the second, the marked creature's is the first, and the mark's own pair would pick the first too.
  const { s, a, b, probe } = seedWhere((ev) => ev.find.rolls[0] > ev.find.rolls[1], "wizard", dim);
  const dimTotal = probe.find.rolls[1] + probe.bonus;
  s.entities[a].hiding = { dc: probe.total }; s.entities[b].hiding = { dc: dimTotal + 1 };
  fresh(s);
  assert.equal(checkOf(ok(apply(s, { type: "search", actor: "wizard" }, DM))).found, 1);
  assert.equal(s.entities[a].hiding, undefined, "the marked creature: Advantage and the dimness cancel, the first d20");
  assert.ok(s.entities[b].hiding, "the other: Disadvantage in Dim Light, the lower d20");
  // The second d20 is the higher: the marked creature seen dimly is judged by the first, not by the higher.
  const w2 = seedWhere((ev) => ev.find.rolls[1] > ev.find.rolls[0], "wizard", dim);
  w2.s.entities[w2.a].hiding = { dc: w2.probe.total + 1 };
  fresh(w2.s);
  assert.equal(checkOf(ok(apply(w2.s, { type: "search", actor: "wizard" }, DM))).found, 0, "no Advantage is left in Dim Light");
  assert.ok(w2.s.entities[w2.a].hiding);
});

test("the mark's find Advantage is no part of any other check, and ends with the spell", () => {
  const { s, a } = field(5);
  const w = s.entities.wizard;
  assert.deepEqual(modifiers(s, w, "check", { target: w, skill: "perception", ability: "wis" }, "").advantage, [], "an ordinary Perception check has none");
  const r = ok(apply(s, { type: "check", actor: "wizard", skill: "perception" }, DM)).events.find((e) => e.type === "check");
  assert.equal(r.mode, undefined);
  assert.equal(r.find, undefined, "a check the DM calls for is the DM's to give Advantage on");
  ok(apply(s, { type: "endEffect", effect: effectsOf(s).find((x) => x.spell === "hunters-mark").id }, DM));
  assert.deepEqual(finds(s, w, { skill: "perception" }), []);
  s.entities[a].hiding = { dc: 99 };
  fresh(s);
  assert.equal(checkOf(ok(apply(s, { type: "search", actor: "wizard" }, DM))).find, undefined);
});

test("a player is sent the mark's pair with the check of their own creature, and nothing that names the marked creature", () => {
  const { s, a } = field(4);
  s.entities.wizard.owner = "pat";
  s.entities[a].hiding = { dc: 99 };
  fresh(s);
  const r = ok(apply(s, { type: "search", actor: "wizard" }, { role: "player", userId: "pat" }));
  const sent = viewEvents(r.events, s, { role: "player", userId: "pat" }).find((e) => e.type === "check");
  assert.deepEqual(Object.keys(sent.find).sort(), ["mode", "roll", "rolls", "total", "why"]);
  assert.ok(!JSON.stringify(sent).includes(a));
});

// ---------- B ----------
function yard(objects = [], second = false) {
  const tiles = {};
  for (let q = -6; q <= 12; q++) for (let r = -6; r <= 6; r++) tiles[`${q},${r}`] = { t: "grass" };
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard" && !(second && id === "cleric")) delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: newMap({ id: "field", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }] }) }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: 0 }, slots: { 1: 4 }, slotsMax: { 1: 4 }, hp: 500, maxHp: 500 });
  s.entities.wizard.spells.push("faerie-fire");
  if (second) Object.assign(s.entities.cleric, { pos: { q: 1, r: 1, z: 0 }, slots: { 1: 4 }, slotsMax: { 1: 4 }, hp: 500, maxHp: 500, spells: ["faerie-fire"] });
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -5, r: 5 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[g], { hp: 5000, maxHp: 5000 });
  s.map.objects.push(...objects);
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }, DM));
  turnOf(s, "wizard");
  return s;
}
const crate = (id, q, r) => ({ id, def: "crate", level: "g", at: { q, r }, state: "standing" });
const fire = (choice, more = {}) => ({ type: "cast", actor: "wizard", spell: "faerie-fire", slot: 1, hex: { q: 4, r: 0 }, ...(choice === undefined ? {} : { choice }), ...more });
const get = (s, id) => s.map.objects.find((o) => o.id === id);

test("the entry and the linter: Faerie Fire's choice is a colour (blue, green, violet), which its outline step takes", () => {
  const sp = SPELLS["faerie-fire"].def;
  assert.deepEqual(CHOICES.colour, ["blue", "green", "violet"]);
  assert.deepEqual(sp.choice, { of: "colour" });
  assert.deepEqual(sp.effects.find((st) => st.objects).objects, { outline: { dim: 10, colour: "chosen" } });
  const base = { ...structuredClone(sp), id: "hb-t-ff", name: "T ff", source: "homebrew:t", checked: false };
  const lint = (o) => lintEntry("spells", { ...base, ...o }, { pack: "t" });
  const { choice, ...unchosen } = base;
  assert.deepEqual(choice, { of: "colour" });
  const withStep = (op) => ({ effects: base.effects.map((st) => (st.objects ? { objects: op } : st)) });
  assert.deepEqual(lint({}), []);
  assert.ok(lintEntry("spells", unchosen, { pack: "t" }).some((m) => /chosen colour/.test(m)), "a chosen colour needs the choice");
  assert.ok(lint(withStep({ outline: { dim: 10 } })).some((m) => /choice that no step uses/.test(m)), "and the choice a step that takes it");
  assert.ok(lint(withStep({ outline: { dim: 10, colour: "red" } })).some((m) => /objects/.test(m)), "the step says \"chosen\", never a colour of its own");
  assert.ok(lint({ choice: { of: "colour", from: ["blue", "red"] } }).some((m) => /choice\.from/.test(m)));
  assert.deepEqual(lint({ choice: { of: "colour", from: ["green", "violet"] } }), []);
  const read = JSON.stringify(readEntry("spells", structuredClone(sp)));
  assert.ok(/the caster chooses the colour of its light \(blue, green or violet/.test(read), "the reader names the choice");
  assert.ok(/in the colour the caster chose/.test(read) && !/cannot read/i.test(read));
});

for (const colour of ["blue", "green", "violet"]) {
  test(`Faerie Fire cast in ${colour} outlines the objects of the cube in ${colour}, whatever the caster's own colour`, () => {
    const s = yard([crate("a", 4, 0), crate("b", 5, 1), crate("far", 10, 0)]);
    s.entities.wizard.look = { color: "#8844cc" };
    ok(apply(s, fire(colour), DM));
    const fx = s.effects.find((x) => x.spell === "faerie-fire");
    assert.deepEqual(get(s, "a").outlined, { colour, dim: 10, fx: [fx.id] });
    assert.deepEqual(get(s, "b").outlined, { colour, dim: 10, fx: [fx.id] });
    assert.equal(get(s, "far").outlined, undefined, "beyond the cube");
    assert.equal(SPELLS["faerie-fire"].def.effects.find((st) => st.objects).objects.outline.colour, "chosen", "the entry is not written on");
    ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
    assert.equal(get(s, "a").outlined, undefined, "the outline goes with the spell");
  });
}

test("a colour that is not one of the three is refused, and nothing changes", () => {
  const s = yard([crate("a", 4, 0)]);
  for (const choice of ["red", "#8844cc", "Blue", "", 3, null, ["blue"]]) refused(s, fire(choice), /colour of Faerie Fire's light: blue, green or violet/);
  assert.equal(get(s, "a").outlined, undefined);
  assert.equal(s.entities.wizard.slots[1], 4, "no slot was spent");
});

test("a cast that names no colour is not refused, as a cast without any other choice is: it keeps the old default, the caster's own colour, else blue", () => {
  assert.deepEqual(SPELLS["faerie-fire"].def.choice, { of: "colour" }, "the spell has a choice, and the cast below names none");
  const s = yard([crate("a", 4, 0)]);
  s.entities.wizard.look = { color: "#8844cc" };
  ok(apply(s, fire(undefined), DM));
  assert.equal(get(s, "a").outlined.colour, "#8844cc");
  const t = yard([crate("a", 4, 0)]);
  delete t.entities.wizard.look;
  ok(apply(t, fire(undefined), DM));
  assert.equal(get(t, "a").outlined.colour, "blue");
});

test("a second Faerie Fire in another colour recolours what it reaches; the mark still stays while either spell holds it", () => {
  const s = yard([crate("a", 4, 0)], true);
  ok(apply(s, fire("green"), DM));
  const first = s.effects.find((x) => x.spell === "faerie-fire");
  assert.equal(get(s, "a").outlined.colour, "green");
  turnOf(s, "cleric");
  ok(apply(s, { ...fire("violet"), actor: "cleric" }, DM));
  const second = s.effects.find((x) => x.spell === "faerie-fire" && x !== first);
  assert.deepEqual(get(s, "a").outlined, { colour: "violet", dim: 10, fx: [first.id, second.id] }, "in both cubes: the later colour, held by both spells");
  ok(apply(s, { type: "endEffect", effect: second.id }, DM));
  assert.deepEqual(get(s, "a").outlined, { colour: "violet", dim: 10, fx: [first.id] }, "the first spell still holds it, in the colour last put on it");
  ok(apply(s, { type: "endEffect", effect: first.id }, DM));
  assert.equal(get(s, "a").outlined, undefined);
});
