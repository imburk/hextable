// Map objects hit by spells, part 3 (#1263): Disintegrate aimed at a map object ("the target can also be a nonmagical object ... A Large or smaller object ... is automatically disintegrated; a Huge or larger one has a
// 10-foot Cube portion disintegrated"). `objects: { disintegrate: true }`; the target is a creature or a map object (the cast names it, as Dispel Magic names a glyph). A nonmagical, unheld, Large-or-smaller object that is
// found is removed; everything else the DM is told, and nothing is changed. A player cannot name an object the party has not found (the refusal is that of an object that is not there).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";
import { playerView } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, ANA = { role: "player", userId: "ana" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

function field() {
  const tiles = {};
  for (let q = -6; q <= 12; q++) for (let r = -6; r <= 6; r++) tiles[`${q},${r}`] = { t: "grass" };
  return newMap({ id: "field", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }] });
}
const obj = (id, def, q, r, state, more = {}) => ({ id, def, level: "g", at: { q, r }, state, ...more });
function yard(objects = []) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: field() }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: 0 }, slots: { 6: 3 }, slotsMax: { 6: 3 }, hp: 500, maxHp: 500, owner: "ana" });
  s.entities.wizard.spells.push("disintegrate");
  s.map.objects.push(...objects);
  return s;
}
const zap = (s, object, ctx = DM, more = {}) => apply(s, { type: "cast", actor: "wizard", spell: "disintegrate", slot: 6, object, ...more }, ctx);
const get = (s, id) => s.map.objects.find((o) => o.id === id);
const lines = (r) => r.events.filter((e) => e.type === "object");
const notes = (r) => r.events.filter((e) => e.type === "manual" && e.partial && /Disintegrate/.test(e.text));

test("the entry: Disintegrate carries the step and a creature-or-object target, lints, and is read", () => {
  const sp = SPELLS.disintegrate.def;
  assert.ok(sp.effects.some((st) => st.objects?.disintegrate === true));
  assert.deepEqual(sp.target, { creature: { count: 1, see: true }, object: {} });
  assert.equal(sp.checked, true);
  assert.deepEqual(lintEntry("spells", { ...structuredClone(sp), id: "hb-t-dis", name: "T dis", source: "homebrew:t", checked: false }, { pack: "t" }), []);
  assert.equal(SPELLS.disintegrate.aim, "creature");
  assert.equal(SPELLS.disintegrate.orObject, "disintegrate");
  const text = JSON.stringify(readEntry("spells", structuredClone(sp)));
  assert.ok(/disintegrated outright/.test(text), "the reader says what the step does");
  assert.ok(/map object/.test(text) && !/Symbol\)/.test(text), "and describes a map object, not a glyph");
});

test("the linter: the op needs a creature-or-object target, an instant spell, one op per step", () => {
  const base = { ...structuredClone(SPELLS.disintegrate.def), id: "hb-t-dis", name: "T dis", source: "homebrew:t", checked: false };
  const lint = (o) => lintEntry("spells", { ...base, ...o }, { pack: "t" });
  assert.deepEqual(lint({}), []);
  assert.ok(lint({ target: { creature: { count: 1 } } }).some((m) => /disintegrate/.test(m)), "a creature alone");
  assert.ok(lint({ target: { object: {} } }).length > 0, "an object alone has no set step");
  assert.ok(lint({ effects: [{ objects: { disintegrate: true, push: 10 } }] }).some((m) => /objects/.test(m)), "one op per step");
});

test("a nonmagical Medium object is removed: the event says so, the caster is not hurt, the slot is spent", () => {
  const s = yard([obj("a", "crate", 4, 0, "standing"), obj("b", "crate", 5, 0, "standing")]);
  const r = ok(zap(s, "a"));
  assert.equal(get(s, "a"), undefined, "gone");
  assert.ok(get(s, "b"), "only the one named");
  assert.deepEqual(lines(r).map((e) => [e.object, e.verb, e.gone, e.seen]), [["a", "disintegrated", true, true]]);
  assert.equal(s.entities.wizard.hp, 500, "its save and damage are for a creature");
  assert.equal(s.entities.wizard.slots[6], 2);
  assert.deepEqual(notes(r), []);
  assert.ok(!r.events.some((e) => e.type === "save" || e.type === "damage"), "no save or damage was rolled");
});

test("Large is removed; Huge and bigger is the DM's: a note, nothing changed (a size on the placed object wins over the definition's)", () => {
  const s = yard([obj("l", "crate", 4, 0, "standing", { size: "large" }), obj("h", "crate", 4, 1, "standing", { size: "huge" }), obj("g", "crate", 5, 1, "standing", { size: "gargantuan" })]);
  ok(zap(s, "l"));
  assert.equal(get(s, "l"), undefined);
  for (const id of ["h", "g"]) {
    const before = JSON.stringify(s.map.objects), r = ok(zap(s, id));
    assert.equal(JSON.stringify(s.map.objects), before, `${id} unchanged`);
    assert.equal(lines(r).length, 0);
    assert.equal(notes(r).length, 1);
    assert.ok(/10-foot cube/.test(notes(r)[0].text));
  }
});

test("a definition's size counts too: a Huge definition is left", () => {
  CONTENT.objects["test-colossus"] = { id: "test-colossus", name: "Colossus", kind: "thing", source: "Hextable", tier: "auto", checked: false, initial: "there", size: "huge", use: [], text: "t", states: { there: { name: "there", blocks: ["move"] } } };
  try {
    const s = yard([obj("c", "test-colossus", 4, 0, "there")]);
    const r = ok(zap(s, "c"));
    assert.ok(get(s, "c"));
    assert.equal(notes(r).length, 1);
  } finally { delete CONTENT.objects["test-colossus"]; }
});

test("a magical object, a glyph and a worn or carried one are not valid targets: a note, nothing changed", () => {
  const s = yard([obj("m", "crate", 4, 0, "standing", { magical: true }), obj("h", "crate", 4, 1, "standing", { held: true }), obj("gl", "crate", 5, 1, "standing", { glyph: { fx: "x" } })]);
  for (const id of ["m", "h", "gl"]) {
    const r = ok(zap(s, id));
    assert.ok(get(s, id), id);
    assert.equal(lines(r).length, 0);
    assert.equal(notes(r).length, 1);
  }
});

test("an object linked to another is left whole and the DM is told; a pile too", () => {
  const s = yard([obj("lv", "lever", 4, 0, "up", { links: [{ object: "gate", when: "down", sets: "raised" }] }), obj("gate", "portcullis", 6, 0, "lowered"), obj("p", "pile", 4, 1, "lying")]);
  for (const id of ["lv", "p"]) {
    const r = ok(zap(s, id));
    assert.ok(get(s, id), id);
    assert.equal(notes(r).length, 1, id);
  }
  assert.ok(get(s, "gate"));
});

test("an object linked to nothing that exists, and one that others link to, is removed", () => {
  const s = yard([obj("lv", "lever", 4, 0, "up", { links: [{ object: "nowhere", when: "down", sets: "raised" }] }), obj("gate", "portcullis", 6, 0, "lowered")]);
  ok(zap(s, "lv"));
  assert.equal(get(s, "lv"), undefined);
  ok(zap(s, "gate"));
  assert.equal(get(s, "gate"), undefined);
});

test("an object in a hidden state, named by the DM: left as it was, the DM is told, and the players are sent nothing of it", () => {
  CONTENT.objects["test-hidden"] = { id: "test-hidden", name: "Crate", kind: "thing", source: "Hextable", tier: "auto", checked: false, initial: "hid", find: { to: "there" }, use: [], text: "t", states: { hid: { name: "unnoticed", blocks: [], hidden: true }, there: { name: "there", blocks: [] } } };
  try {
    const s = yard([obj("x", "test-hidden", 4, 0, "hid")]);
    const r = ok(zap(s, "x"));
    assert.equal(get(s, "x").state, "hid");
    assert.equal(lines(r).length, 0);
    assert.equal(notes(r).length, 1);
    assert.ok(/not found yet/.test(notes(r)[0].text));
  } finally { delete CONTENT.objects["test-hidden"]; }
});

test("a player cannot name an object the party has not found: the same refusal as for an id that is nothing, and nothing is spent", () => {
  CONTENT.objects["test-hidden"] = { id: "test-hidden", name: "Crate", kind: "thing", source: "Hextable", tier: "auto", checked: false, initial: "hid", find: { to: "there" }, use: [], text: "t", states: { hid: { name: "unnoticed", blocks: [], hidden: true }, there: { name: "there", blocks: [] } } };
  try {
    const s = yard([obj("x", "test-hidden", 4, 0, "hid")]);
    const before = JSON.stringify(s);
    const a = zap(s, "x", ANA), b = zap(s, "nothing-here", ANA);
    assert.equal(a.ok, false);
    assert.equal(a.error, b.error, "no tell that one is there");
    assert.equal(JSON.stringify(s), before, "a rejected cast changes nothing");
  } finally { delete CONTENT.objects["test-hidden"]; }
});

test("a rejected cast changes nothing: out of range, an object and a creature together, neither", () => {
  const s = yard([obj("far", "crate", 12, 0, "standing"), obj("a", "crate", 4, 0, "standing")]);
  s.entities.wizard.pos = { q: -6, r: 0, z: 0 };
  const before = JSON.stringify(s);
  assert.equal(zap(s, "far", ANA).ok, false);
  assert.equal(zap(s, "a", ANA, { target: "wizard" }).ok, false);
  assert.equal(zap(s, "a", ANA, { hex: { q: 4, r: 0 } }).ok, false, "a place is not a target of this spell");
  assert.equal(apply(s, { type: "cast", actor: "wizard", spell: "disintegrate", slot: 6 }, ANA).ok, false);
  assert.equal(JSON.stringify(s), before);
});

test("cast at a creature it is still the creature's spell: the objects on the map are untouched", () => {
  const s = yard([obj("a", "crate", 4, 0, "standing")]);
  const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }, DM));
  for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "disintegrate", slot: 6, target: id }, DM));
  assert.ok(get(s, "a"));
  assert.equal(lines(r).length, 0);
  assert.ok(r.events.some((e) => e.type === "save" || e.type === "damage"));
});

test("what the players are sent: the event for an object they could see go, never a mark; the map no longer holds it", () => {
  const s = yard([obj("a", "crate", 4, 0, "standing", { magical: false, loose: true }), obj("b", "crate", 5, 0, "standing", { magical: true })]);
  const r = ok(zap(s, "a", ANA));
  const v = playerView(s, "ana");
  assert.ok(!v.map.objects.some((o) => o.id === "a"));
  assert.ok(v.map.objects.some((o) => o.id === "b"));
  const ev = JSON.stringify(r.events.filter((e) => e.type === "object"));
  assert.ok(!/magical|loose|held/.test(ev));
});

test("an object that others link to is removed, and the DM is told the link leads nowhere (nothing else changes)", () => {
  const s = yard([obj("lv", "lever", 4, 1, "up", { links: [{ object: "gate", when: "down", sets: "raised" }] }), obj("gate", "portcullis", 6, 0, "lowered")]);
  const r = ok(zap(s, "gate"));
  assert.equal(get(s, "gate"), undefined);
  assert.equal(get(s, "lv").state, "up");
  assert.equal(get(s, "lv").links.length, 1);
  const n = notes(r);
  assert.equal(n.length, 1);
  assert.ok(/Lever/.test(n[0].text) && /leads nowhere|lead nowhere/.test(n[0].text));
  assert.ok(n[0].partial);
});
