// Map objects hit by area spells, part 4b (#1271): Flaming Sphere ("A flammable object that isn't being worn or carried starts burning if it touches the sphere"; "The sphere sheds Bright Light in a 20-foot radius and Dim Light for an
// additional 20 feet"). `zone.touch: { objects: { ignite: true } }` runs when the sphere appears and after each roll over its cells and the cells it passed; `zone.light: { bright, dim }` is read by sight.js `lightSources`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";
import { lightAt, lightSources } from "../src/sight.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

function field() {
  const tiles = {};
  for (let q = -6; q <= 14; q++) for (let r = -6; r <= 6; r++) tiles[`${q},${r}`] = { t: "grass" };
  return newMap({ id: "field", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }] });
}
const obj = (id, def, q, r, state, more = {}) => ({ id, def, level: "g", at: { q, r }, state, ...more });
function yard(objects = []) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: field() }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: 0 }, slots: { 2: 4 }, slotsMax: { 2: 4 }, hp: 500, maxHp: 500 });
  s.entities.wizard.spells.push("flaming-sphere");
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -5, r: 5 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[g], { hp: 5000, maxHp: 5000 });
  s.map.objects.push(...objects);
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }, DM));
  for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "wizard");
  return s;
}
const sphere = (s, q = 3, r = 0) => apply(s, { type: "cast", actor: "wizard", spell: "flaming-sphere", slot: 2, hex: { q, r } }, DM);
const roll = (s, q, r = 0) => apply(s, { type: "moveZone", actor: "wizard", to: { q, r } }, DM);
const state = (s, id) => s.map.objects.find((o) => o.id === id).state;
const notes = (r) => r.events.filter((e) => e.type === "manual" && e.partial && /Flaming Sphere/.test(e.text));
const live = (s) => s.effects.find((x) => x.spell === "flaming-sphere");
const nextTurn = (s) => { for (let i = 0; i < 30; i++) { ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); if (current(s) === "wizard") return; } assert.fail("no turn"); };
const HIDDEN = { id: "t-hide-brazier", name: "Brazier", kind: "thing", source: "Hextable", tier: "auto", checked: false, initial: "hidden", use: [], text: "A brazier nobody has found.",
  states: { hidden: { name: "unnoticed", blocks: [], hidden: true }, lit: { name: "burning", blocks: [], hidden: true, light: { bright: 20, dim: 20 } } } };

test("the entry: Flaming Sphere carries touch and light, lints, is read; its text keeps the barrier and pit rule for the DM", () => {
  const sp = SPELLS["flaming-sphere"].def;
  assert.deepEqual(sp.zone.touch, { objects: { ignite: true } });
  assert.deepEqual(sp.zone.light, { bright: 20, dim: 20 });
  assert.deepEqual(lintEntry("spells", { ...structuredClone(sp), id: "hb-t-fs", name: "T fs", source: "homebrew:t", checked: false }, { pack: "t" }), []);
  const said = JSON.stringify(readEntry("spells", structuredClone(sp)));
  assert.ok(/set alight/.test(said) && /Bright Light in a 20-foot radius/.test(said), "the reader says both");
  assert.ok(/barriers/.test(sp.text) && /pits/.test(sp.text));
});

test("the linter: touch is { objects: { ignite: true } } on a rolling zone; light is feet in fives, one above 0, not on an Emanation", () => {
  const base = { ...structuredClone(SPELLS["flaming-sphere"].def), id: "hb-t-fs", name: "T fs", source: "homebrew:t", checked: false };
  const lint = (zone) => lintEntry("spells", { ...base, zone: { ...base.zone, ...zone } }, { pack: "t" });
  assert.deepEqual(lint({}), []);
  for (const bad of [{ touch: true }, { touch: { objects: { ignite: false } } }, { touch: { objects: { push: 10 } } }, { touch: { objects: { ignite: true }, extra: 1 } }]) assert.ok(lint(bad).some((m) => /zone\.touch/.test(m)), JSON.stringify(bad));
  assert.ok(lintEntry("spells", { ...base, zone: { on: ["turnEnd"], touch: { objects: { ignite: true } } } }, { pack: "t" }).some((m) => /zone\.touch/.test(m)), "no roll, no touch");
  for (const bad of [{ light: { bright: 0, dim: 0 } }, { light: { bright: 7 } }, { light: { bright: -5, dim: 5 } }, { light: { bright: 20, dim: 20, far: 5 } }, { light: 20 }, { light: { bright: 200 } }]) assert.ok(lint(bad).some((m) => /zone\.light/.test(m)), JSON.stringify(bad));
  assert.deepEqual(lint({ light: { dim: 10 } }), []);
});

test("the cast sets alight an object on the sphere's cells (and its neighbours); one beyond is left; the burning shows in the events", () => {
  const s = yard([obj("near", "brazier", 4, 0, "out"), obj("far", "brazier", 6, 0, "out")]);
  const r = ok(sphere(s));
  assert.equal(state(s, "near"), "lit");
  assert.equal(state(s, "far"), "out");
  assert.ok(r.events.some((e) => e.type === "object" && e.object === "near"), "an object event");
});

test("a roll sets alight what the sphere passed over, not only where it stopped; one not reached is left", () => {
  const s = yard([obj("path", "brazier", 5, 0, "out"), obj("off", "brazier", 5, 4, "out")]);
  ok(sphere(s));
  assert.equal(state(s, "path"), "out", "not yet");
  nextTurn(s);
  ok(roll(s, 8));
  assert.deepEqual([...live(s).zone.hexes].sort().includes("5,0"), false, "it is not in the cells it stopped on");
  assert.equal(state(s, "path"), "lit");
  assert.equal(state(s, "off"), "out");
});

test("an object worn or carried is left alone with a note to the DM; the others in the same place burn", () => {
  const s = yard([obj("worn", "brazier", 4, 0, "out", { held: true }), obj("loose", "brazier", 4, -1, "out")]);
  const r = ok(sphere(s));
  assert.equal(state(s, "worn"), "out");
  assert.equal(state(s, "loose"), "lit");
  assert.ok(notes(r).some((n) => /worn or carried/.test(n.text) && /Brazier/.test(n.text)));
});

test("an object with no burning state is named to the DM and left", () => {
  const s = yard([obj("ch", "chest", 4, 0, "closed")]);
  const r = ok(sphere(s));
  assert.equal(state(s, "ch"), "closed");
  assert.ok(notes(r).some((n) => /no burning state/.test(n.text)));
});

test("an object the party has not found (a hidden state) is left, and only the DM is told; no object event names it", () => {
  CONTENT.objects[HIDDEN.id] = HIDDEN;
  try {
    const s = yard([obj("h", HIDDEN.id, 4, 0, "hidden")]);
    const r = ok(sphere(s));
    assert.equal(state(s, "h"), "hidden");
    assert.ok(!r.events.some((e) => e.type === "object"));
    assert.ok(notes(r).some((n) => /Brazier/.test(n.text) && /not found yet/.test(n.text)));
  } finally { delete CONTENT.objects[HIDDEN.id]; }
});

test("light: Bright Light 20 feet and Dim Light 20 more from the sphere, with a dark level; it goes with the roll and out with the spell", () => {
  const s = yard();
  s.map.levels[0].light = "dark";
  ok(sphere(s));
  const at = (q) => lightAt(s, { q, r: 0, z: 0 });
  assert.equal(at(3), "bright"); assert.equal(at(7), "bright", "4 hexes = 20 feet"); assert.equal(at(8), "dim"); assert.equal(at(11), "dim", "8 hexes = 40 feet"); assert.equal(at(12), "dark");
  nextTurn(s);
  ok(roll(s, 8));
  assert.equal(at(12), "bright", "rolled to 8: the light is where the sphere is");
  assert.equal(at(0), "dim"); assert.equal(at(-1), "dark");
  ok(apply(s, { type: "endEffect", effect: live(s).id }, DM));
  assert.equal(at(8), "dark"); assert.equal(lightSources(s).filter((x) => x.fx).length, 0);
});

test("a hidden caster's sphere lights the same cells for the party as a known caster's; the source names no creature", () => {
  const lit = (hide) => {
    const s = yard();
    s.map.levels[0].light = "dark";
    ok(sphere(s));
    if (hide) { s.entities.wizard.hidden = true; s.entities.wizard.side = "foe"; }
    const src = lightSources(s, { party: true }).filter((x) => x.fx);
    assert.equal(src.length, 1);
    assert.equal(src[0].id, undefined, "no creature named");
    return [3, 7, 8, 11, 12].map((q) => lightAt(s, { q, r: 0, z: 0 }, lightSources(s, { party: true })));
  };
  assert.deepEqual(lit(true), lit(false));
  assert.deepEqual(lit(true), ["bright", "bright", "dim", "dim", "dark"]);
});

test("a roll that is refused changes nothing: no object lit, no bonus action spent, the sphere where it was", () => {
  const s = yard([obj("path", "brazier", 5, 0, "out")]);
  ok(sphere(s));
  nextTurn(s);
  const before = JSON.stringify(s), r = roll(s, 14);
  assert.equal(r.ok, false);
  assert.equal(JSON.stringify(s), before);
  assert.equal(state(s, "path"), "out");
});

test("a sphere with no objects near it says nothing and lights nothing", () => {
  const s = yard();
  assert.equal(notes(ok(sphere(s))).length, 0);
  nextTurn(s);
  assert.equal(notes(ok(roll(s, 6))).length, 0);
});

test("under the light rule the party's view follows the sphere's light when it rolls", async () => {
  const { partyView } = await import("../src/vision.js");
  const s = yard();
  s.settings.sight = "light"; s.map.levels[0].light = "dark";
  ok(sphere(s));
  const before = partyView(s);
  assert.equal(partyView(s), before, "cached while nothing changes");
  nextTurn(s);
  ok(roll(s, 8));
  assert.notEqual(partyView(s), before, "rebuilt: the lit cells moved with the sphere");
});
