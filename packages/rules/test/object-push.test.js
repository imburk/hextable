// Map objects hit by area spells, part 2 (#1258): Thunderwave ("unsecured objects that are completely within the Cube are automatically pushed 10 feet away from you"). `objects: { push: 10 }`: once for the cast,
// each map object marked `loose`, not `held`, entirely within the area goes two cells straight away from the caster, the far ones first. It stops short at the last good cell (an edge, bad ground, a wall, a
// blocking thing or a creature) and the DM is told. What it cannot judge it hands to the DM. An object the party has not found is left alone. Players are sent a `moved` line (from, to) for the ends they see.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { migrate, VERSION } from "../src/migrate.js";
import { newGame } from "../src/scenario.js";
import { newMap, lintMap } from "../src/map.js";
import { gridOf } from "../src/grid.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, ANA = { role: "player", userId: "ana" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

function field(more = {}) {
  const tiles = {};
  for (let q = -6; q <= 14; q++) for (let r = -6; r <= 6; r++) tiles[`${q},${r}`] = { t: "grass" };
  return newMap({ id: "field", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }], ...more });
}
const obj = (id, def, q, r, state, more = {}) => ({ id, def, level: "g", at: { q, r }, state, ...more });
// The wizard casts from `at`; `objects` are on the map; `map` may be a prepared one.
function yard(objects = [], { at = { q: 0, r: 0 }, map = field(), tweak } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: at.q, r: at.r, z: 0 }, slots: { 1: 3, 2: 3 }, slotsMax: { 1: 3, 2: 3 }, hp: 500, maxHp: 500 });
  const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: at.q, r: at.r + 5 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[id], { hp: 5000, maxHp: 5000 });
  s.entities.wizard.spells.push("thunderwave");
  s.map.objects.push(...objects);
  tweak?.(s);
  ok(apply(s, { type: "startEncounter", center: at, radius: 10 }, DM));
  for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "wizard");
  return s;
}
const wave = (s, q = 1, r = 0) => apply(s, { type: "cast", actor: "wizard", spell: "thunderwave", hex: { q, r }, slot: 1 }, DM);
const get = (s, id) => s.map.objects.find((o) => o.id === id);
const at = (s, id) => { const o = get(s, id); return `${o.at.q},${o.at.r}`; };
const lines = (r) => r.events.filter((e) => e.type === "object");
const notes = (r) => r.events.filter((e) => e.type === "manual" && e.partial && /Thunderwave/.test(e.text));

test("the entry: Thunderwave carries the step, lints, and says no more that the DM moves the objects", () => {
  const sp = SPELLS.thunderwave.def;
  assert.ok(sp.effects.some((st) => st.objects?.push === 10));
  assert.equal(sp.checked, true);
  assert.deepEqual(lintEntry("spells", { ...structuredClone(sp), id: "hb-t-wave", name: "T wave", source: "homebrew:t", checked: false }, { pack: "t" }), []);
  assert.ok(!/the DM moves the objects/.test(sp.text), "the sentence the engine now covers is gone from the text");
});

test("the linter: push is a positive multiple of 5, one op per step, no other op beside it", () => {
  const base = SPELLS.thunderwave.def;
  const lint = (x) => lintEntry("spells", { ...structuredClone(base), id: "hb-t-wave", name: "T wave", source: "homebrew:t", checked: false, ...x }, { pack: "t" });
  assert.deepEqual(lint({}), []);
  for (const bad of [0, -5, 7, 2.5, "10", true, null]) assert.ok(lint({ effects: [{ objects: { push: bad } }] }).some((m) => /objects/.test(m)), String(bad));
  assert.deepEqual(lint({ effects: [{ objects: { push: 15 } }] }), []);
  assert.ok(lint({ effects: [{ objects: { push: 10, ignite: true } }] }).some((m) => /objects/.test(m)), "one op per step");
  assert.ok(lint({ effects: [{ objects: { push: 10, damage: true } }] }).some((m) => /objects/.test(m)));
  assert.ok(lint({ duration: "1 minute", concentration: true }).some((m) => /an `objects` step is for/.test(m)));
});

test("a loose object in the cube goes two cells straight away from the caster; the far ones first, so a near one is not stopped by a far one", () => {
  const s = yard([obj("far", "chest", 2, 0, "closed"), obj("near", "chest", 1, 0, "closed"), obj("side", "chest", 2, -1, "closed")]);
  const r = ok(wave(s));
  assert.equal(at(s, "far"), "4,0");
  assert.equal(at(s, "near"), "3,0", "the near chest passes where the far one stood");
  const side = get(s, "side").at;
  assert.ok(Math.abs(side.q - 2) + Math.abs(side.r + 1) > 0, "an off-axis one moves too");
  const g = gridOf(s.map);
  assert.equal(g.dist({ q: 0, r: 0 }, side), g.dist({ q: 0, r: 0 }, { q: 2, r: -1 }) + 2, "two cells farther from the caster");
  const m = lines(r).filter((e) => e.verb === "moved");
  assert.equal(m.length, 3);
  assert.deepEqual(m.map((e) => e.object).sort().slice(0, 2), ["far", "near"]);
  assert.equal(m.at(-1).object, "near", "the nearest last: far ones first");
  const far = m.find((e) => e.object === "far");
  assert.deepEqual(far.from, { q: 2, r: 0 }); assert.deepEqual(far.to, { q: 4, r: 0 });
  assert.equal(far.state, "closed");
  assert.deepEqual(lintMap(s.map), []);
});

test("only loose ones, not held, entirely within the cube; the DM is told of the rest", () => {
  const s = yard([obj("a", "chest", 1, 0, "closed", { loose: false }), obj("b", "chest", 2, 0, "closed", { held: true }), obj("c", "chest", -2, 0, "closed"), obj("d", "chest", 6, 0, "closed"),
    obj("e", "crate", 2, 1, "standing", { loose: true }), obj("hearth", "campfire", 1, 1, "lit", {})] );
  const dead = CONTENT.objects.chest.loose;
  assert.equal(dead, true);
  const r = ok(wave(s));
  assert.equal(at(s, "a"), "1,0", "marked not loose");
  assert.equal(at(s, "b"), "2,0", "held");
  assert.equal(at(s, "c"), "-2,0", "behind the caster");
  assert.equal(at(s, "d"), "6,0", "outside");
  assert.notEqual(at(s, "e"), "2,1");
  assert.notEqual(at(s, "hearth"), "1,1", "a definition that is loose, placed with no mark of its own");
  assert.equal(lines(r).filter((e) => e.verb === "moved").map((e) => e.object).sort().join(), "e,hearth");
  const n = notes(r);
  assert.ok(n.some((e) => e.partial && /Chest/.test(e.text) && /loose/.test(e.text)), "an object not marked loose is named to the DM");
  assert.ok(n.every((e) => e.actor === "wizard"));
});

test("a cube of 15 feet reaches its whole height only: an object a step up out of it is left", () => {
  const map = field();
  map.levels[0].tiles["2,0"] = { t: "grass", h: 10 };
  const s = yard([obj("up", "chest", 2, 0, "closed"), obj("low", "chest", 1, 0, "closed")], { map });
  ok(wave(s));
  assert.equal(at(s, "up"), "2,0", "ten feet up on a rise the spell's cube does not hold wholly");
  assert.equal(at(s, "low"), "1,0", "and it is in the low one's way");
});

test("it stops short at the last good cell: a wall, a blocking object, a creature, the edge of the map, a rise, water; the DM is told how far it went", () => {
  const cases = [];
  // wall between 3,0 and 4,0
  let s = yard([obj("w", "chest", 2, 0, "closed")]);
  const c = gridOf(s.map).center({ q: 3, r: 0 }), d = gridOf(s.map).center({ q: 4, r: 0 }), x = c[0] + 0.3 * (d[0] - c[0]);
  s.map.walls.push({ id: "w1", level: "g", kind: "wall", a: [x, c[1] - 40], b: [x, c[1] + 40] });
  let r = ok(wave(s)); assert.equal(at(s, "w"), "3,0"); cases.push(r);
  // a blocking object
  s = yard([obj("b", "chest", 2, 0, "closed"), obj("blocker", "chest", 4, 0, "closed", { loose: false })]);
  r = ok(wave(s)); assert.equal(at(s, "b"), "3,0"); cases.push(r);
  // a creature the party knows of
  s = yard([obj("m", "chest", 2, 0, "closed")]);
  const goblin = Object.values(s.entities).find((e) => e.name !== s.entities.wizard.name && e.side !== "party");
  goblin.pos = { q: 4, r: 0, z: 0 };
  r = ok(wave(s)); assert.equal(at(s, "m"), "3,0"); cases.push(r);
  // the edge of the map
  const edge = field(); for (const k of Object.keys(edge.levels[0].tiles)) if (Number(k.split(",")[0]) > 3) delete edge.levels[0].tiles[k];
  s = yard([obj("e", "chest", 2, 0, "closed")], { map: edge });
  r = ok(wave(s)); assert.equal(at(s, "e"), "3,0"); cases.push(r);
  // a rise of ten feet
  const rise = field(); rise.levels[0].tiles["4,0"] = { t: "grass", h: 10 };
  s = yard([obj("r", "chest", 2, 0, "closed")], { map: rise });
  r = ok(wave(s)); assert.equal(at(s, "r"), "3,0"); cases.push(r);
  // water
  const wet = field(); wet.levels[0].tiles["4,0"] = { t: "water", depth: 10 };
  s = yard([obj("t", "chest", 2, 0, "closed")], { map: wet });
  r = ok(wave(s)); assert.equal(at(s, "t"), "3,0"); cases.push(r);
  for (const k of cases) {
    const n = notes(k).filter((e) => /pushed/.test(e.text) || /stopped/.test(e.text));
    assert.equal(n.length, 1, "one note says it stopped early");
    assert.ok(n[0].partial);
    assert.equal(lines(k).filter((e) => e.verb === "moved").length, 1, "it still moved the one cell");
  }
});

test("an object that cannot move at all says nothing to the table and one note to the DM; a cast that reaches no object adds nothing", () => {
  const plain = ok(wave(yard()));
  assert.equal(lines(plain).length + notes(plain).length, 0);
  const s = yard([obj("p", "chest", 1, 0, "closed"), obj("q", "chest", 2, 0, "closed", { loose: false })]);
  s.map.objects.find((o) => o.id === "p").at = { q: 1, r: 0 };
  const g = Object.values(s.entities).find((e) => e.side !== "party"); g.pos = { q: 2, r: 0, z: 0 };
  const r = ok(wave(s));
  assert.equal(at(s, "p"), "1,0");
  assert.equal(lines(r).filter((e) => e.verb === "moved").length, 0);
  assert.ok(notes(r).some((e) => /Chest/.test(e.text)));
});

test("a pressure plate it lands on is told to the DM, never set off", () => {
  const s = yard([obj("pl", "pressure-plate", 3, 0, "found"), obj("c", "chest", 1, 0, "closed")]);
  const r = ok(wave(s));
  assert.equal(at(s, "c"), "3,0");
  assert.equal(get(s, "pl").state, "found", "not set off");
  assert.ok(r.events.some((e) => e.type === "manual" && e.partial && /Pressure plate/.test(e.text) && /Chest/.test(e.text)));
});

test("an object the party has not found is left where it is, and the DM is told; a creature it does not know of does not stop one (the DM is told)", () => {
  CONTENT.objects["test-hidden-loose"] = { id: "test-hidden-loose", name: "Crate", kind: "thing", source: "Hextable", tier: "auto", checked: false, initial: "hidden", find: { to: "there" }, loose: true, use: [], text: "t",
    states: { hidden: { name: "unnoticed", blocks: [], hidden: true }, there: { name: "there", blocks: [] } } };
  try {
    const s = yard([obj("h", "test-hidden-loose", 2, 0, "hidden")]);
    const r = ok(wave(s));
    assert.equal(at(s, "h"), "2,0");
    assert.equal(lines(r).length, 0);
    assert.ok(notes(r).some((e) => /Crate/.test(e.text) && /not found/.test(e.text)));
    // a creature in the way that the party has not found: the object goes on, sharing its space, and the DM alone is told
    const t = yard([obj("c", "chest", 2, 0, "closed")]);
    const g = Object.values(t.entities).find((e) => e.side !== "party"); g.pos = { q: 4, r: 0, z: 0 }; g.hidden = true;
    const r2 = ok(wave(t));
    assert.equal(at(t, "c"), "4,0");
    assert.ok(notes(r2).some((e) => /not found|does not know|unseen/.test(e.text)));
  } finally { delete CONTENT.objects["test-hidden-loose"]; }
});

test("what players are sent: a moved line with both ends where both are in view, only the end they see where one is not; nothing of loose or held", () => {
  const regions = [{ id: "r1", name: "Hid", level: "g", hexes: ["3,0", "4,0", "5,0", "3,1", "4,1", "5,1", "3,-1", "4,-1", "5,-1"], revealed: false }];
  // seen start, unseen end: the object is gone from view
  let s = yard([obj("in", "chest", 2, 0, "closed", { loose: true }), obj("out", "chest", 2, 1, "closed")], { map: field({ regions }) });
  let r = ok(wave(s));
  let sent = viewEvents(r.events, s, ANA).filter((e) => e.type === "object" && e.verb === "moved");
  const inEv = sent.find((e) => e.object === "in");
  assert.ok(inEv, "the party saw it go");
  assert.deepEqual(inEv.from, { q: 2, r: 0 });
  assert.ok(!("to" in inEv), "not where it landed");
  for (const e of sent) for (const k of ["loose", "held", "hp"]) assert.ok(!(k in e), k);
  assert.equal(JSON.stringify(sent).includes("4,0"), false);
  // unseen start, seen end: it appears
  s = yard([obj("a", "chest", 6, 0, "closed")], { at: { q: 9, r: 0 }, map: field({ regions: [{ id: "r1", name: "Hid", level: "g", hexes: ["5,0", "6,0", "7,0", "5,1", "6,1", "7,1", "5,-1", "6,-1", "7,-1"], revealed: false }] }) });
  r = ok(wave(s, 8, 0));
  assert.equal(at(s, "a"), "4,0");
  sent = viewEvents(r.events, s, ANA).filter((e) => e.type === "object" && e.verb === "moved");
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, { q: 4, r: 0 });
  assert.ok(!("from" in sent[0]));
  // both ends unseen: nothing
  s = yard([obj("z", "chest", 6, 0, "closed")], { at: { q: 9, r: 0 }, map: field({ regions: [{ id: "r1", name: "Hid", level: "g", hexes: ["3,0", "4,0", "5,0", "6,0", "7,0"], revealed: false }] }) });
  r = ok(wave(s, 8, 0));
  assert.equal(at(s, "z"), "4,0");
  assert.equal(viewEvents(r.events, s, ANA).filter((e) => e.type === "object").length, 0);
  // the DM sees the whole line
  assert.equal(viewEvents(r.events, s, DM).filter((e) => e.type === "object" && e.verb === "moved").length, 1);
});

// Under los: a curtain between the caster's cell and the cell the chest stands in blocks sight but not the blast. The party sees the chest, steps back behind the curtain, and the chest is pushed.
function behindCurtain(seeIt = true) {
  const s = yard([obj("k", "chest", 2, 0, "closed", { loose: true })], { tweak: (g) => {
    g.settings.sight = "los";
    const G = gridOf(g.map);
    for (const [id, p, q] of [["w2", 1, 2], ["w3", 3, 4]]) {          // curtains between 1 and 2, and between 3 and 4: the chest stands between them, and is pushed out past the second
      const a = G.center({ q: p, r: 0 }), b = G.center({ q, r: 0 }), x = (a[0] + b[0]) / 2;
      g.map.walls.push({ id, level: "g", kind: "curtain", a: [x, a[1] - 300], b: [x, a[1] + 300] });
    }
  } });
  if (seeIt) ok(apply(s, { type: "place", actor: "wizard", to: { q: 3, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  return s;
}
const sentChest = (s, who = ANA) => view(s, who).map.objects.find((o) => o.id === "k");
const where = (o) => o && `${o.at.q},${o.at.r}`;

test("under line of sight, an object pushed while out of the party's view goes its full distance: players are sent it where it was last seen, the DM where it is, and when the party looks again, where it is", () => {
  const s = behindCurtain();
  assert.equal(where(sentChest(s)), "2,0", "seen before, and remembered where it stood");
  const r = ok(wave(s));
  assert.equal(at(s, "k"), "4,0", "the push goes the whole 10 feet");
  assert.ok(!notes(r).some((e) => /Chest/.test(e.text)), "and the DM is not told it was stopped");
  assert.equal(where(sentChest(s)), "2,0", "players: where it was last seen");
  assert.equal(where(sentChest(s, DM)), "4,0", "the DM: where it is");
  assert.equal(viewEvents(r.events, s, ANA).filter((e) => e.type === "object").length, 0, "no line of it reaches the players");
  assert.equal(JSON.stringify(viewEvents(r.events, s, ANA)).includes("4,0"), false);
  // the party walks to where it sees the new place: it is sent there
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 5, r: 0 } }, DM));
  assert.equal(where(sentChest(s)), "4,0", "in view again: where it is");
  // and one the party never saw is not sent at all, wherever it went
  const n = behindCurtain(false);
  assert.equal(sentChest(n), undefined);
  ok(wave(n));
  assert.equal(at(n, "k"), "4,0");
  assert.equal(sentChest(n), undefined);
  assert.equal(JSON.stringify(view(n, ANA).map).includes('"k"'), false);
});

test("under line of sight, the party that sees the place a remembered object stood in empty is no longer sent it there", () => {
  const s = behindCurtain();
  ok(wave(s));
  assert.equal(where(sentChest(s)), "2,0");
  // a member goes to where 2,0 is in view and the chest is not: it is gone from there, and not yet found anywhere else
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 3, r: 0 } }, DM));
  assert.equal(sentChest(s), undefined, "no ghost where it stood, and nothing says where it went");
  assert.equal(s.map.seen.objects.k, undefined);
});

test("migration 33: a thing an older save remembers takes the place it has now; one never seen, or already placed, is left; a parked place too", () => {
  const s = yard([obj("k", "chest", 2, 0, "closed", { loose: true }), obj("m", "chest", 3, 0, "closed", { loose: true }), obj("u", "chest", 4, 0, "closed", { loose: true })]);
  const old = structuredClone(s);
  old.version = 32;
  old.map.seen = { tiles: { g: ["2,0"] }, objects: { k: "closed", m: "closed" } };
  old.parked = { far: { map: structuredClone(old.map), entities: {}, effects: [], since: 0 } };
  const kept = structuredClone(old);
  kept.map.seen.at = { m: { q: 9, r: 9 } };                                // a record with a place already kept keeps it
  const n = migrate(structuredClone(old));
  assert.equal(n.version, VERSION);
  assert.deepEqual(n.map.seen.at, { k: { q: 2, r: 0 }, m: { q: 3, r: 0 } }, "only what was remembered, at its place now");
  assert.deepEqual(n.parked.far.map.seen.at, { k: { q: 2, r: 0 }, m: { q: 3, r: 0 } });
  assert.deepEqual(migrate(structuredClone(kept)).map.seen.at, { m: { q: 9, r: 9 }, k: { q: 2, r: 0 } });
  assert.deepEqual(lintMap(n.map), []);
  assert.deepEqual(migrate(structuredClone(n)).map.seen, n.map.seen, "a second pass changes nothing");
  const bad = structuredClone(n.map); bad.seen.at.k = { q: "x" };
  assert.ok(lintMap(bad).some((m) => /what the party has seen/i.test(m)));
});
