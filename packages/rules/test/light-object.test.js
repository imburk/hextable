// Light cast on a map object (#1536; docs/specs/rules-expansion.md, "Build notes: Light on an object and Mage Armor on a monster").
// SRD 5.2.1, Light: "You touch one Large or smaller object that isn't being worn or carried by someone else. Until the spell ends, the object sheds Bright Light in a 20-foot radius and Dim Light for an
// additional 20 feet. The light can be colored as you like. Covering the object with something opaque blocks the light. The spell ends if you cast it again." (No saving throw in 5.2.1.)
// The cast may name a map object within the caster's reach; that object then sheds the light from its place, the light moves with the object, and it goes out with the spell. With no object named the
// light stays on the caster, as before (mage-armor-spare-light.test.js, unchanged).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";
import { lightAt, lightSources } from "../src/sight.js";
import { playerView } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, ANA = { role: "player", userId: "ana" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const json = (x) => JSON.stringify(x);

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
  Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: 0 }, slots: { 1: 4 }, slotsMax: { 1: 4 }, hp: 500, maxHp: 500, owner: "ana" });
  s.entities.wizard.spells.push("light", "thunderwave", "dispel-magic");
  s.map.objects.push(...objects);
  return s;
}
const light = (s, object, ctx = DM, more = {}) => apply(s, { type: "cast", actor: "wizard", spell: "light", ...(object !== undefined ? { object } : {}), ...more }, ctx);
const get = (s, id) => s.map.objects.find((o) => o.id === id);
const lights = (s) => (s.effects ?? []).filter((fx) => fx.spell === "light");
const notes = (r) => r.events.filter((e) => e.type === "manual" && e.partial && /^Light: /.test(e.text));
const at = (q, r) => ({ q, r, z: 0 });

test("the entry: Light's step says the cast may name an object; it lints, is read, and stays assist", () => {
  const sp = SPELLS.light.def;
  assert.deepEqual(sp.effects, [{ light: { bright: 20, dim: 20 }, replaces: true, object: true }]);
  assert.deepEqual(sp.target, { self: true });
  assert.equal(sp.tier, "assist");
  assert.deepEqual(lintEntry("spells", { ...structuredClone(sp), id: "hb-t-light", name: "T light", source: "homebrew:t", checked: false }, { pack: "t" }), []);
  const text = json(readEntry("spells", structuredClone(sp)));
  assert.match(text, /may name a map object/);
  assert.match(text, /Large or smaller/);
});

test("the linter: `object` on a light step is true, and only on a lasting touch spell aimed at its caster", () => {
  const base = { ...structuredClone(SPELLS.light.def), id: "hb-t-light", name: "T light", source: "homebrew:t", checked: false };
  const lint = (o) => lintEntry("spells", { ...base, ...o }, { pack: "t" });
  assert.deepEqual(lint({}), []);
  assert.ok(lint({ effects: [{ light: { bright: 20, dim: 20 }, object: false }] }).some((m) => /`object` on a light step/.test(m)));
  assert.ok(lint({ range: 30 }).some((m) => /light step with `object: true`/.test(m)), "not at range");
  assert.ok(lint({ target: { creature: { count: 1 } } }).some((m) => /light step with `object: true`/.test(m)), "not aimed at another creature");
  assert.ok(lint({ effects: [{ stabilize: true, object: true }] }).length > 0, "`object` is the light step's");
});

test("Light on a map object: it sheds Bright Light 20 feet and Dim Light 20 feet more from its place, for 1 hour, and the caster carries none", () => {
  const s = yard([obj("c", "crate", 1, 0, "standing")]);
  s.settings.sight = "light"; s.map.levels[0].light = "dark";
  assert.equal(lightAt(s, at(1, 0)), "dark");
  const r = ok(light(s, "c"));
  assert.equal(s.entities.wizard.light, undefined, "the object has the light, not the caster");
  const [fx] = lights(s);
  assert.equal(lights(s).length, 1);
  assert.equal(fx.lasts, "1 hour");
  assert.equal(fx.until.clock, s.clock + 60);
  assert.deepEqual(fx.terrain, { area: { shape: "sphere", size: 20 }, hexes: ["1,0"], origin: { q: 1, r: 0, z: 0 }, light: 20, object: "c", map: "field" });
  assert.deepEqual(lightSources(s).filter((x) => x.fx === fx.id).map((x) => [x.pos.q, x.pos.r, x.bright, x.dim]), [[1, 0, 20, 20]]);
  assert.equal(lightAt(s, at(1, 0)), "bright");
  assert.equal(lightAt(s, at(5, 0)), "bright", "20 feet from the object");
  assert.equal(lightAt(s, at(6, 0)), "dim", "25 feet");
  assert.equal(lightAt(s, at(9, 0)), "dim", "40 feet");
  assert.equal(lightAt(s, at(10, 0)), "dark", "45 feet");
  assert.equal(lightAt(s, at(-4, 0)), "dim", "measured from the object, not the caster: 25 feet from it");
  assert.equal(r.events.find((e) => e.type === "cast").object, "c");
  assert.ok(r.events.some((e) => e.type === "note" && /the barrel or crate sheds light/.test(e.text)));
  assert.deepEqual(notes(r), []);
  assert.ok(!r.events.some((e) => e.type === "light"), "no creature was given a light");
});

// A fight with one far goblin, at the wizard's turn (Thunderwave is cast in a fight: object-push.test.js).
function fight(s) {
  const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 0, r: 5 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[id], { hp: 5000, maxHp: 5000 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }, DM));
  return id;
}
const myTurn = (s) => { for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), "wizard"); };

test("the light moves with the object: a push carries it, and the DM's map edit that moves or removes the object is followed", () => {
  const s = yard([obj("c", "crate", 1, 0, "standing", { loose: true })]);
  s.settings.sight = "light"; s.map.levels[0].light = "dark";
  fight(s); myTurn(s);
  ok(light(s, "c"));
  ok(apply(s, { type: "endTurn", actor: "wizard" }, DM)); myTurn(s);
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "thunderwave", slot: 1, hex: { q: 1, r: 0 } }, DM));
  let c = get(s, "c");
  const [fx] = lights(s);
  assert.ok(r.events.some((e) => e.type === "object" && e.verb === "moved"), "Thunderwave pushed the crate");
  assert.deepEqual(c.at, { q: 3, r: 0 });
  assert.deepEqual(fx.terrain.origin, { q: 3, r: 0, z: 0 });
  assert.deepEqual(fx.terrain.hexes, ["3,0"]);
  assert.equal(lightAt(s, at(7, 0)), "bright", "20 feet from where it lies now");
  assert.equal(lightAt(s, at(-2, 0)), "dim");
  ok(apply(s, { type: "mapEdit", ops: [{ op: "object", object: { ...structuredClone(c), at: { q: -3, r: 2 } } }] }, DM));
  c = get(s, "c");
  assert.deepEqual(c.at, { q: -3, r: 2 });
  assert.deepEqual(lights(s)[0].terrain.origin, { q: -3, r: 2, z: 0 }, "the DM moved it: the light went with it");
  assert.equal(lightAt(s, at(7, 0)), "dark");
  ok(apply(s, { type: "mapEdit", ops: [{ op: "unobject", id: "c" }] }, DM));
  assert.equal(get(s, "c"), undefined);
  assert.deepEqual(lights(s), [], "the spell ends with the object the DM took off the map");
  assert.equal(lightAt(s, at(-3, 2)), "dark");
});

test("it goes out with the spell: dismissed, cast again on the caster, cast again on another object, or dispelled at the object's place", () => {
  const s = yard([obj("c", "crate", 1, 0, "standing"), obj("d", "crate", 0, 1, "standing")]);
  s.settings.sight = "light"; s.map.levels[0].light = "dark";
  ok(light(s, "c"));
  const first = lights(s)[0].id;
  ok(light(s, "d"));
  assert.deepEqual(lights(s).map((fx) => fx.terrain.object), ["d"], "the spell ends if you cast it again");
  assert.notEqual(lights(s)[0].id, first);
  ok(light(s));
  assert.equal(lights(s).length, 1);
  assert.equal(lights(s)[0].terrain, undefined, "the caster carries it now");
  assert.deepEqual(s.entities.wizard.light && [s.entities.wizard.light.bright, s.entities.wizard.light.dim], [20, 20]);
  ok(light(s, "c"));
  assert.equal(s.entities.wizard.light, undefined, "and the carried one went out for the object's");
  ok(apply(s, { type: "endEffect", effect: lights(s)[0].id }, DM));
  assert.deepEqual(lights(s), []);
  assert.equal(lightAt(s, at(1, 0)), "dark");
  ok(light(s, "c"));
  s.entities.wizard.slots[3] = 1; s.entities.wizard.slotsMax[3] = 1;
  ok(apply(s, { type: "cast", actor: "wizard", spell: "dispel-magic", slot: 3, hex: { q: 1, r: 0 } }, DM));
  assert.deepEqual(lights(s), [], "Dispel Magic aimed at the object's place ends it");
});

test("what the engine leaves to the DM: a worn or carried object, a Huge one, a pile, and one not found yet are not lit, the DM alone is told, and nothing changes", () => {
  const s = yard([obj("h", "crate", 1, 0, "standing", { held: true }), obj("g", "crate", 0, 1, "standing", { size: "huge" }), obj("l", "crate", -1, 0, "standing", { size: "large" }), obj("p", "pit-trap", 0, -1, "hidden")]);
  s.settings.sight = "light"; s.map.levels[0].light = "dark";
  for (const [id, why] of [["h", /worn or carried/], ["g", /huge/], ["p", /not found yet/]]) {
    const r = ok(light(s, id));
    assert.equal(notes(r).length, 1, id);
    assert.match(notes(r)[0].text, why);
    assert.match(notes(r)[0].text, /This casting changed nothing\.$/);
    assert.deepEqual(lights(s), [], `${id}: no Light is left running with nothing lit`);
    assert.equal(s.entities.wizard.light, undefined);
    assert.ok(!r.events.some((e) => e.type === "note" && /sheds light/.test(e.text)));
    assert.equal(lightAt(s, at(0, 0)), "dark");
  }
  const r = ok(light(s, "l"));
  assert.deepEqual(notes(r), [], "Large is lit");
  assert.equal(lights(s)[0].terrain.object, "l");
});

test("a cast that lights nothing does not put the earlier Light out: on an object, and on the caster", () => {
  const s = yard([obj("c", "crate", 1, 0, "standing"), obj("h", "crate", 0, 1, "standing", { held: true }), obj("g", "crate", -1, 0, "standing", { size: "huge" })]);
  s.settings.sight = "light"; s.map.levels[0].light = "dark";
  ok(light(s, "c"));
  const first = structuredClone(lights(s));
  for (const id of ["h", "g"]) {
    const r = ok(light(s, id));
    assert.deepEqual(lights(s), first, `${id}: the earlier Light is as it was, and it is the only one`);
    assert.equal(lightAt(s, at(1, 0)), "bright");
    assert.match(notes(r)[0].text, /the caster's earlier Light still shines/);
    assert.ok(!r.events.some((e) => e.type === "effectEnd" && e.fx === first[0].id), "it was never ended");
  }
  ok(light(s));
  const carried = structuredClone(s.entities.wizard.light), own = structuredClone(lights(s));
  ok(light(s, "h"));
  assert.deepEqual(s.entities.wizard.light, carried, "the light the caster carries stays");
  assert.deepEqual(lights(s), own);
  ok(light(s, "c"));
  assert.equal(s.entities.wizard.light, undefined, "a cast that lights its object ends the earlier one");
  assert.deepEqual(lights(s).map((fx) => fx.terrain?.object), ["c"]);
});

test("the table is told which thing was lit only if the party knows of it: of one in a room not explored the DM alone is told", () => {
  const s = yard([obj("c", "crate", 6, 0, "standing")]);
  s.map.regions.push({ id: "vault", name: "The vault", level: "g", hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 6), revealed: false });
  const id = ok(apply(s, { type: "spawn", monster: "mage", at: { q: 5, r: 0 }, name: "Seen" }, DM)).events.find((e) => e.type === "spawned").id;
  const r = ok(apply(s, { type: "cast", actor: id, spell: "light", object: "c" }, DM));
  assert.equal(lights(s)[0].terrain.object, "c");
  assert.equal(s.map.regions[0].revealed, false);
  assert.ok(!r.events.some((e) => e.type === "note"), "no note names the crate");
  assert.equal(notes(r).length, 1);
  assert.match(notes(r)[0].text, /sheds light now\. The party has not found it/);
});

test("a player names only what the party has found, within reach and in sight; a refusal spends and changes nothing", () => {
  const s = yard([obj("c", "crate", 1, 0, "standing"), obj("far", "crate", 4, 0, "standing"), obj("p", "pit-trap", 0, 1, "hidden")]);
  const before = json(s);
  const none = light(s, "nope", ANA), hidden = light(s, "p", ANA);
  assert.equal(none.ok, false); assert.equal(hidden.ok, false);
  assert.equal(none.error, hidden.error, "an object not found yet is refused as one that is not there");
  assert.match(light(s, "far", ANA).error, /reaches 5 ft/);
  assert.equal(light(s, 7, ANA).ok, false);
  assert.equal(json(s), before);
  ok(light(s, "c", ANA));
  assert.equal(lights(s)[0].terrain.object, "c");
});

test("what a player is sent: the effect with no part and no terrain, the cast and the note; never the lit sphere's record", () => {
  const s = yard([obj("c", "crate", 1, 0, "standing")]);
  ok(light(s, "c", ANA));
  const v = playerView(s, "ana"), fx = v.effects.find((x) => x.spell === "light");
  assert.ok(fx, "the caster's own spell is sent");
  assert.deepEqual(fx.parts, []);
  assert.equal(fx.terrain, undefined);
  assert.ok(!json(v).includes('"terrain"'));
  assert.ok(!("outlined" in v.map.objects.find((o) => o.id === "c")));
});

test("a hidden caster's light on an object is left out of what the party sees, and comes in when the caster is shown", () => {
  const s = yard([obj("c", "crate", 6, 0, "standing")]);
  s.settings.sight = "light"; s.map.levels[0].light = "dark";
  ok(apply(s, { type: "spawn", monster: "mage", at: { q: 7, r: 0 }, name: "Lurk", hidden: true }, DM));
  const lurk = Object.values(s.entities).find((e) => e.name === "Lurk");
  assert.equal(lurk.hidden, true);
  ok(apply(s, { type: "cast", actor: lurk.id, spell: "light", object: "c" }, DM));
  const fx = lights(s)[0];
  assert.equal(fx.terrain.object, "c");
  assert.equal(lurk.hidden, true, "casting it on an object did not show the caster");
  assert.equal(lightSources(s, { party: true }).some((x) => x.fx === fx.id), false, "left out of the party's light");
  assert.equal(lightSources(s).some((x) => x.fx === fx.id), true, "the engine's own judgements keep it");
  assert.ok(!playerView(s, "ana").effects.some((x) => x.spell === "light"));
  ok(apply(s, { type: "reveal", actor: lurk.id, hidden: false }, DM));
  assert.equal(lightSources(s, { party: true }).some((x) => x.fx === fx.id), true);
});

test("undo, redo and a replay give the same game", () => {
  const s = yard([obj("c", "crate", 1, 0, "standing", { loose: true }), obj("d", "crate", 0, 1, "standing")]);
  const acts = [{ type: "cast", actor: "wizard", spell: "light", object: "c" }, { type: "mapEdit", ops: [{ op: "object", object: obj("c", "crate", 2, 1, "standing", { loose: true }) }] }, { type: "cast", actor: "wizard", spell: "light", object: "d" }, { type: "cast", actor: "wizard", spell: "light" }];
  const start = json(s), h = createHistory(), states = [start];
  for (const a of acts) { const b = mark(s), r = ok(apply(s, a, DM)); h.record(b, s, describeStep(a, r.events, b, s)); states.push(json(s)); }
  const end = json(s);
  for (let n = acts.length - 1; n >= 0; n--) { h.undo(s); assert.equal(json(s), states[n], `undo ${n}`); }
  for (let n = 0; n < acts.length; n++) h.redo(s);
  assert.equal(json(s), end, "redo");
  const again = JSON.parse(start);
  for (const a of acts) ok(apply(again, a, DM));
  assert.equal(json(again), end, "replay");
});

test("Continual Flame (#2295): the flame goes on the object touched, of any size, and stays until dispelled; casting it again leaves the first", () => {
  const s = yard([obj("a", "crate", 1, 0, "standing", { size: "huge" }), obj("b", "crate", 0, 1, "standing")]);
  s.entities.wizard.spells.push("continual-flame");
  s.entities.wizard.slots = s.entities.wizard.slotsMax = { 2: 3 };
  for (const object of ["a", "b"]) ok(apply(s, { type: "cast", actor: "wizard", spell: "continual-flame", object }, DM));
  const flames = (s.effects ?? []).filter((fx) => fx.spell === "continual-flame");
  assert.deepEqual(flames.map((fx) => fx.terrain.object), ["a", "b"]);
  assert.ok(flames.every((fx) => fx.until === null));
  assert.equal(s.entities.wizard.light ?? null, null);
});

test("Darkness and Daylight (#2295) cast on a loose object: the area goes where the object goes; a worn or carried one is refused with nothing spent", () => {
  for (const [spell, slot, lit] of [["darkness", 2, "dark"], ["daylight", 3, "bright"]]) {
    const s = yard([obj("c", "crate", 2, 0, "standing"), obj("h", "crate", 0, 1, "standing", { held: true })]);
    Object.assign(s.entities.wizard, { slots: { 2: 1, 3: 1 }, slotsMax: { 2: 1, 3: 1 } });
    s.entities.wizard.spells.push(spell);
    s.settings.sight = "light";
    s.map.levels[0].light = "dark";
    const bad = apply(s, { type: "cast", actor: "wizard", spell, object: "h", slot }, DM);
    assert.equal(bad.ok, false);
    assert.equal(s.entities.wizard.slots[slot], 1);
    ok(apply(s, { type: "cast", actor: "wizard", spell, object: "c", slot }, DM));
    const fx = s.effects.find((x) => x.spell === spell);
    assert.equal(fx.terrain.object, "c");
    const before = [...fx.terrain.hexes].sort();
    ok(apply(s, { type: "mapEdit", ops: [{ op: "object", object: obj("c", "crate", 9, 0, "standing") }] }, DM));
    const after = s.effects.find((x) => x.spell === spell).terrain;
    assert.deepEqual(after.origin.q, 9);
    assert.notDeepEqual([...after.hexes].sort(), before);
    if (lit === "dark") assert.equal(lightAt(s, at(9, 0)), "dark");
    else assert.equal(lightAt(s, at(9, 1)), "bright");
  }
});
