// Map objects hit by area spells, part 4a (#1265): Faerie Fire ("Objects in a 20-foot Cube within range are outlined in blue, green, or violet light ... objects and affected creatures shed Dim Light in a 10-foot radius").
// `objects: { outline: { dim } }`: each object the party knows of in the area, not worn or carried, is marked `outlined` for as long as the spell lasts; the marks come off when its effect ends.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { newGame } from "../src/scenario.js";
import { newMap, lintMap } from "../src/map.js";
import { lightAt } from "../src/sight.js";
import { playerView } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

function field() {
  const tiles = {};
  for (let q = -6; q <= 12; q++) for (let r = -6; r <= 6; r++) tiles[`${q},${r}`] = { t: "grass" };
  return newMap({ id: "field", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }] });
}
const obj = (id, def, q, r, state, more = {}) => ({ id, def, level: "g", at: { q, r }, state, ...more });
function yard(objects = [], withBard = false) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard" && !(withBard && id === "cleric")) delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: field() }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: 0 }, slots: { 1: 4 }, slotsMax: { 1: 4 }, hp: 500, maxHp: 500 });
  s.entities.wizard.spells.push("faerie-fire", "bless");
  if (withBard) Object.assign(s.entities.cleric, { pos: { q: 1, r: 1, z: 0 }, slots: { 1: 4 }, slotsMax: { 1: 4 }, hp: 500, maxHp: 500, spells: ["faerie-fire"] });
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -5, r: 5 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[g], { hp: 5000, maxHp: 5000 });
  s.map.objects.push(...objects);
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }, DM));
  for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "wizard");
  return s;
}
const fire = (s, q = 4, r = 0, ctx = DM) => apply(s, { type: "cast", actor: "wizard", spell: "faerie-fire", slot: 1, hex: { q, r } }, ctx);
const get = (s, id) => s.map.objects.find((o) => o.id === id);
const notes = (r) => r.events.filter((e) => e.type === "manual" && e.partial && /Faerie Fire/.test(e.text));
const live = (s) => s.effects.find((x) => x.spell === "faerie-fire");

test("the entry: Faerie Fire carries the step, lints, is read, and its manual line is the Advantage against objects alone", () => {
  const sp = SPELLS["faerie-fire"].def;
  assert.deepEqual(sp.effects.find((st) => st.objects)?.objects, { outline: { dim: 10, colour: "chosen" } });      // #1358: the colour is the cast's choice (packages/rules/test/mark-find-colour.test.js)
  assert.equal(sp.tier, "assist");
  assert.deepEqual(lintEntry("spells", { ...structuredClone(sp), id: "hb-t-ff", name: "T ff", source: "homebrew:t", checked: false }, { pack: "t" }), []);
  const man = sp.effects.filter((st) => "manual" in st);
  assert.equal(man.length, 1);
  assert.ok(/Advantage/.test(man[0].manual) && !/outlined in blue/.test(man[0].manual) && !/10-foot/.test(man[0].manual), "only the Advantage is left to the DM");
  assert.ok(/outlined in light/.test(JSON.stringify(readEntry("spells", structuredClone(sp)))), "the reader says what the step does");
});

test("the linter: outline is for a Concentration spell with no zone and one area; one op per step; the dim is a multiple of 5", () => {
  const base = { ...structuredClone(SPELLS["faerie-fire"].def), id: "hb-t-ff", name: "T ff", source: "homebrew:t", checked: false };
  const lint = (o) => lintEntry("spells", { ...base, ...o }, { pack: "t" });
  const at = (op) => ({ effects: [{ objects: op }] });
  assert.deepEqual(lint({}), []);
  assert.ok(lint({ concentration: false }).some((m) => /outline/.test(m)), "no Concentration");
  assert.ok(lint({ duration: "instant", concentration: false }).some((m) => /outline/.test(m)), "an instant spell");
  assert.ok(lint({ target: { creature: { count: 1 } } }).some((m) => /outline/.test(m)), "no area");
  assert.ok(lint(at({ outline: { dim: 7 } })).some((m) => /objects/.test(m)), "dim in fives");
  assert.ok(lint(at({ outline: { dim: 10 }, ignite: true })).some((m) => /objects/.test(m)), "one op per step");
  assert.ok(lint(at({ outline: {} })).some((m) => /objects/.test(m)));
  assert.ok(lint(at({ outline: { dim: 500 } })).some((m) => /500/.test(m)), "the homebrew ceiling");
  assert.ok(lint({ zone: { on: ["enter"] } }).some((m) => /outline/.test(m) || /zone/.test(m)), "no zone");
});

test("the cast outlines the objects of the cube: the caster's colour, the dim light, the effect's record; one beyond the cube is left", () => {
  const s = yard([obj("a", "crate", 4, 0, "standing"), obj("b", "chest", 5, 1, "closed", { magical: true }), obj("far", "crate", 10, 0, "standing")]);
  s.entities.wizard.look = { color: "#8844cc" };
  const r = ok(fire(s));
  const fx = live(s);
  assert.deepEqual(get(s, "a").outlined, { colour: "#8844cc", dim: 10, fx: [fx.id] });
  assert.deepEqual(get(s, "b").outlined, { colour: "#8844cc", dim: 10, fx: [fx.id] }, "a magical object is outlined too: the spell says objects");
  assert.equal(get(s, "far").outlined, undefined, "beyond the cube");
  assert.deepEqual(fx.outlined, { map: "field", ids: ["a", "b"] });
  assert.deepEqual(notes(r), [], "nothing is left to say");
  assert.deepEqual(lintMap(s.map), [], "the map still lints");
  assert.equal(get(s, "a").state, "standing", "nothing else about it changed");
});

test("with no caster colour the outline is blue", () => {
  const s = yard([obj("a", "crate", 4, 0, "standing")]);
  delete s.entities.wizard.look;
  ok(fire(s));
  assert.equal(get(s, "a").outlined.colour, "blue");
});

test("an object that is worn or carried is left, with a note to the DM; one the party has not found is left, and the DM alone is told", () => {
  const HIDDEN = { id: "t-hidden-crate", name: "Crate", kind: "thing", source: "Hextable", tier: "auto", checked: false, initial: "hidden", find: { to: "there" }, use: [], text: "A crate the party has not found.",
    states: { hidden: { name: "unnoticed", blocks: [], hidden: true }, there: { name: "there", blocks: [] } } };
  CONTENT.objects[HIDDEN.id] = HIDDEN;
  try {
    const s = yard([obj("held", "crate", 4, 0, "standing", { held: true }), obj("hid", HIDDEN.id, 4, 1, "hidden"), obj("ok", "crate", 5, 0, "standing")]);
    const r = ok(fire(s));
    assert.equal(get(s, "held").outlined, undefined);
    assert.equal(get(s, "hid").outlined, undefined, "marking it would show it, through its light");
    assert.ok(get(s, "ok").outlined);
    assert.deepEqual(live(s).outlined.ids, ["ok"]);
    const t = notes(r).map((e) => e.text).join("\n");
    assert.ok(/worn or carried/.test(t) && /not found yet/.test(t), t);
    const seen = playerView(s, { role: "player", userId: "ana" });
    const sent = (v, id) => v.map.objects.find((o) => o.id === id);
    assert.deepEqual(sent(seen, "ok").outlined, { colour: "#5b6fb5" }, "the colour of a sent object, nothing more");
    assert.ok(!sent(seen, "hid") && !JSON.stringify(seen).includes("dim\":10"), "a hidden-state object is not sent at all, and nowhere is dim sent");
  } finally { delete CONTENT.objects[HIDDEN.id]; }
});

test("the marks come off when Concentration is broken, when the effect is dismissed and when its time runs out", () => {
  const mk = () => { const s = yard([obj("a", "crate", 4, 0, "standing"), obj("b", "crate", 4, 1, "standing")]); ok(fire(s)); assert.ok(get(s, "a").outlined && get(s, "b").outlined); return s; };
  const gone = (s) => { assert.equal(get(s, "a").outlined, undefined); assert.equal(get(s, "b").outlined, undefined); assert.equal(live(s), undefined); assert.deepEqual(lintMap(s.map), []); };
  let s = mk();
  for (let i = 0; i < 30 && (i === 0 || current(s) !== "wizard"); i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  ok(apply(s, { type: "cast", actor: "wizard", spell: "bless", slot: 1, targets: ["wizard"] }, DM));      // a new Concentration spell ends the old one
  gone(s);
  s = mk();
  ok(apply(s, { type: "endEffect", effect: live(s).id }, DM));
  gone(s);
  s = mk();
  for (let i = 0; i < 8; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.ok(live(s) && get(s, "a").outlined, "four rounds in, it still lasts");
  for (let i = 0; i < 60 && live(s); i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));      // a minute is ten rounds
  gone(s);
});

test("two Faerie Fires on one object: the mark stays while either lasts, and goes with the last", () => {
  const s = yard([obj("a", "crate", 4, 0, "standing")], true);
  ok(fire(s));
  const first = live(s).id;
  for (let i = 0; i < 30 && (i === 0 || current(s) !== "cleric"); i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "cleric");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "faerie-fire", slot: 1, hex: { q: 4, r: 0 } }, DM));
  const second = s.effects.find((x) => x.id !== first && x.spell === "faerie-fire").id;
  assert.deepEqual(get(s, "a").outlined.fx, [first, second]);
  ok(apply(s, { type: "endEffect", effect: first }, DM));
  assert.deepEqual(get(s, "a").outlined.fx, [second], "still outlined by the other");
  ok(apply(s, { type: "endEffect", effect: second }, DM));
  assert.equal(get(s, "a").outlined, undefined);
});

test("an object the DM took off the map before the spell ended is skipped", () => {
  const s = yard([obj("a", "crate", 4, 0, "standing"), obj("b", "crate", 4, 1, "standing")]);
  ok(fire(s));
  s.map.objects = s.map.objects.filter((o) => o.id !== "a");
  ok(apply(s, { type: "endEffect", effect: live(s).id }, DM));
  assert.equal(get(s, "b").outlined, undefined);
});

test("a cast that is refused changes nothing: no slot, no marks, no effect", () => {
  const s = yard([obj("a", "crate", 4, 0, "standing")]);
  s.entities.wizard.slots = { 1: 0 };
  const before = JSON.stringify(s);
  const r = fire(s);
  assert.equal(r.ok, false);
  assert.equal(JSON.stringify(s), before);
});

test("the marks lint: a well-formed outline passes, a malformed one is refused", () => {
  const map = field();
  const bad = (more) => lintMap({ ...map, objects: [obj("c", "crate", 1, 1, "standing", more)] });
  assert.deepEqual(bad({ outlined: { colour: "blue", dim: 10, fx: ["fx1"] } }), []);
  assert.ok(bad({ outlined: { colour: "blue", dim: 10, fx: [] } }).some((m) => /outline/.test(m)));
  assert.ok(bad({ outlined: { dim: "10", fx: ["fx1"] } }).some((m) => /outline/.test(m)));
  assert.ok(bad({ outlined: true }).some((m) => /outline/.test(m)));
});

// The light: an outlined object sheds Dim Light 10 feet like a lit object state does (sight.js `lightSources`), and it goes out with the spell.
test("an outlined object sheds Dim Light 10 feet, and nothing beyond", () => {
  const s = yard([obj("a", "crate", 4, 0, "standing")]);
  s.map.levels[0].light = "dark";
  ok(fire(s));
  assert.equal(lightAt(s, { q: 5, r: 0, z: 0 }), "dim");
  assert.equal(lightAt(s, { q: 8, r: 0, z: 0 }), "dark");
  ok(apply(s, { type: "endEffect", effect: live(s).id }, DM));
  assert.equal(lightAt(s, { q: 5, r: 0, z: 0 }), "dark", "out with the spell");
});

test("an object outlined and then put in a hidden state sheds no light: the lit cells are a bare cell's", () => {
  const HIDDEN = { id: "t-hide-crate", name: "Crate", kind: "thing", source: "Hextable", tier: "auto", checked: false, initial: "there", use: [], text: "A crate.",
    states: { there: { name: "there", blocks: [] }, hidden: { name: "unnoticed", blocks: [], hidden: true } } };
  CONTENT.objects[HIDDEN.id] = HIDDEN;
  try {
    const s = yard([obj("a", HIDDEN.id, 4, 0, "there")]);
    s.map.levels[0].light = "dark";
    ok(fire(s));
    assert.ok(get(s, "a").outlined);
    assert.equal(lightAt(s, { q: 5, r: 0, z: 0 }), "dim");
    get(s, "a").state = "hidden";
    assert.equal(lightAt(s, { q: 5, r: 0, z: 0 }), "dark", "its light would show where it is");
    assert.equal(lightAt(s, { q: 5, r: 0, z: 0 }), lightAt(s, { q: -5, r: 0, z: 0 }), "the same as a bare cell");
  } finally { delete CONTENT.objects[HIDDEN.id]; }
});

// #1285: an outline is light everyone can see. Its colour is sent with an object the party is sent, only while it is in view, never `dim` or the spell.
const P = { role: "player", userId: "ana" };
const sentObj = (s, id) => playerView(s, P).map.objects.find((o) => o.id === id);
test("players are sent an outline's colour on an object in view; it changes with the colour and goes with the spell", () => {
  const s = yard([obj("a", "crate", 4, 0, "standing"), obj("plain", "crate", 12, 5, "standing")]);
  assert.equal(sentObj(s, "a").outlined, undefined, "nothing before the spell");
  ok(fire(s));
  assert.deepEqual(sentObj(s, "a").outlined, { colour: "#5b6fb5" }, "the colour alone: no dim, no spell");
  assert.equal(sentObj(s, "plain").outlined, undefined, "an object the spell did not reach");
  get(s, "a").outlined.colour = "#8844cc";
  assert.deepEqual(sentObj(s, "a").outlined, { colour: "#8844cc" }, "a change of colour is not served from the cache");
  ok(apply(s, { type: "endEffect", effect: live(s).id }, DM));
  assert.equal(sentObj(s, "a").outlined, undefined, "gone with the spell");
});

test("under the light rule an object remembered but not in view is sent without its outline, and one never seen is not sent", () => {
  const s = yard([obj("a", "crate", 4, 0, "standing"), obj("unseen", "crate", 9, 3, "standing")]);
  s.map.levels[0].light = "dark"; s.settings.sight = "light";
  s.map.seen = { tiles: { g: ["4,0"] }, objects: { a: "standing" } };
  get(s, "a").outlined = { colour: "#5b6fb5", dim: 0, fx: ["x"] };
  get(s, "unseen").outlined = { colour: "#5b6fb5", dim: 0, fx: ["x"] };
  const a = sentObj(s, "a");
  assert.ok(a, "remembered, so sent");
  assert.equal(a.outlined, undefined, "but not its outline: it may have ended unseen");
  assert.equal(sentObj(s, "unseen"), undefined);
});

test("a foe's outline is sent in the default blue, the party's own in its caster's colour", () => {
  const s = yard([obj("a", "crate", 4, 0, "standing")]);
  ok(fire(s));
  get(s, "a").outlined.colour = "#8844cc";
  assert.deepEqual(sentObj(s, "a").outlined, { colour: "#8844cc" }, "a party caster's colour");
  const fx = live(s); fx.source = "someone-else"; s.entities["someone-else"] = { id: "someone-else", side: "foe", name: "Foe", pos: { q: 30, r: 30, z: 0 }, hp: 1, maxHp: 1, cond: {} };
  assert.deepEqual(sentObj(s, "a").outlined, { colour: "blue" }, "any other caster's: the real colour stays with the DM");
  assert.equal(get(s, "a").outlined.colour, "#8844cc");
});
