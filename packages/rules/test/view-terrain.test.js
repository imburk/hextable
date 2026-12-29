// Players are sent the ground and air a lasting spell changes (`fx.terrain`: fog, Grease, Darkness; #1946) by the rule a zone is sent by: the cells
// the party may know of, its shape, what anyone looking would see, and never how it works or who laid it. Built on the crypt of view-zones.test.js:
// a hall to the west (a region the party stands in) and a vault to the east behind a wall (a region that is not revealed).
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { SPELLS } from "../src/content/index.js";
import { derive } from "../src/derive.js";
import { apply, current, makeEntity } from "../src/engine.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { applyPatch, diff, snapshot } from "../src/patch.js";
import { startEffect } from "../src/durations.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";
import { partyView } from "../src/vision.js";
import { TERRAIN_FIELDS } from "../src/view-fields.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const at = (q, r, z = 0) => ({ q, r, z });
const json = (x) => JSON.stringify(x);
const TILES = H.range({ q: 0, r: 0 }, 8).filter((h) => Math.abs(h.r) <= 5);
const westOf = (h) => 5 * (h.q + h.r / 2) < 12.5;
const A = { str: 10, dex: 14, con: 14, int: 16, wis: 16, cha: 10 };
const SHEET = (name, cls) => ({ name, class: cls, level: 9, abilities: A, skills: [], weapons: ["dagger"],
  spells: ["fog-cloud", "darkness", "grease", "silence", "sleet-storm", "daylight", "stinking-cloud", "fire-bolt"] });

// The party in the hall in a fight with a goblin, a wizard and a cleric to cast, and `casters` of the foes' side (`{ id: { at, cls, hidden } }`) made in the fight (a creature the DM hides is hidden once the fight is over: `vanish`). `rule` is the table's sight rule.
function table({ rule = "rooms", casters = {}, fight = true, arena = { center: at(-3, 0), radius: 6 } } = {}) {
  const tiles = Object.fromEntries(TILES.map((h) => [H.col(h), { t: "stone" }]));
  const map = newMap({ id: "crypt", name: "The crypt", starts: [{ q: -6, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }],
    walls: [{ id: "wn", level: "ground", a: [12.5, -100], b: [12.5, -2.9], kind: "wall" }, { id: "ws", level: "ground", a: [12.5, 2.9], b: [12.5, 100], kind: "wall" }],
    regions: [{ id: "hall", name: "The hall", level: "ground", hexes: TILES.filter(westOf).map(H.col) },
      { id: "vault", name: "The vault", level: "ground", hexes: TILES.filter((h) => !westOf(h)).map(H.col) }] });
  const s = newGame(7);
  ok(apply(s, { type: "loadMap", map }, DM));
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const [id, q, r] of [["fighter", -5, 0], ["rogue", -6, 1], ["cleric", -6, 0], ["wizard", -5, -1]]) s.entities[id].pos = at(q, r);
  for (const id of ["wizard", "cleric"]) {
    const e = s.entities[id];
    e.spells = [...new Set([...e.spells, "fog-cloud", "darkness", "grease", "silence", "sleet-storm", "daylight"])];
    for (const l of [2, 3, 5]) { e.slots[l] = 4; e.slotsMax[l] = 4; }
  }
  if (rule !== "rooms") ok(apply(s, { type: "setting", key: "sight", value: rule }, DM));
  for (const [id, c] of Object.entries(casters)) foe(s, id, c.at, { cls: c.cls });
  if (!fight) return s;
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: at(-7, 3), name: "Sentry" }, DM));
  ok(apply(s, { type: "startEncounter", ...arena }, DM));
  return s;
}
// The fight over, the DM hides a creature: it was seen casting, and is not seen now.
const vanish = (s, id) => { if (s.encounter) ok(apply(s, { type: "endEncounter" }, DM)); ok(apply(s, { type: "reveal", actor: id, hidden: true }, DM)); };
// A caster of the foes' side at a place.
function foe(s, id, pos, { cls = "wizard", name = id } = {}) {
  const sheet = SHEET(name, cls);
  s.entities[id] = makeEntity(derive(sheet).record, { id, kind: "npc", side: "foe", pos: { ...pos, z: 0 } });
  s.entities[id].sheet = structuredClone(sheet);
  return s.entities[id];
}
// Pass turns until it is `id`'s.
const turn = (s, id) => { if (!s.encounter?.order.some((o) => o.id === id)) return;
  for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
// A table under line of sight with a caster of the foes' side behind the wall, in the fight: the party do not see it (`classify` says hidden).
const BEHIND = at(4, 3);
const losTable = (extra = {}) => {
  const s = table({ rule: "los", casters: { mage: { at: BEHIND, ...extra } }, arena: { center: at(0, 0), radius: 9 } });
  assert.ok(!partyView(s).creatures.has("mage"), "the party do not see the mage behind the wall");
  return s;
};
const cast = (s, actor, spell, extra = {}) => { turn(s, actor); return apply(s, { type: "cast", actor, spell, slot: SPELLS[spell].level, ...extra }, DM); };

// An effect laid by hand on a creature of the foes' side, as a cast leaves it.
const startFx = (s, source) => startEffect(s, { name: "Aura", spell: "test-aura", source, conc: false, duration: "1 minute", level: 3 });
const terrains = (s, who = PAT) => view(s, who).effects.filter((fx) => fx.terrain);
const effectOf = (s, spell) => s.effects.find((x) => x.spell === spell);

test("a party caster's Fog Cloud is sent as its ground: cells, origin, area, obscured and a gas, and nothing of how it works", () => {
  const s = table();
  ok(cast(s, "wizard", "fog-cloud", { hex: at(-3, 0) }));
  const [fx] = terrains(s);
  assert.equal(fx.name, "Fog Cloud");
  assert.equal(fx.source, "wizard");
  assert.deepEqual(fx.terrain.area, { shape: "sphere", size: 20 });
  assert.deepEqual(fx.terrain.hexes, [...effectOf(s, "fog-cloud").terrain.hexes], "the laid-out cells, as they are");
  assert.deepEqual(fx.terrain.origin, { q: -3, r: 0, z: 0 });
  assert.equal(fx.terrain.obscured, "heavy");
  assert.equal(fx.terrain.gas, true);
  assert.deepEqual(Object.keys(fx.terrain).sort(), ["area", "gas", "hexes", "obscured", "origin"]);
  assert.equal(fx.zone, undefined, "Fog Cloud has no zone: its ground is all that is sent");
});

test("every field of a terrain record a player is sent is one view-fields.js classifies as sent or scrubbed", () => {
  const sent = [];
  for (const [spell, hex] of [["fog-cloud", at(-3, 0)], ["grease", at(-3, 1)], ["darkness", at(-3, -2)], ["silence", at(-6, 2)], ["sleet-storm", at(-4, 3)]]) {
    const s = table();
    ok(cast(s, "wizard", spell, { hex }));
    sent.push(...terrains(s));
  }
  assert.equal(sent.length, 5, "Fog Cloud, Grease, Darkness, Silence and Sleet Storm");
  for (const fx of sent) for (const k of Object.keys(fx.terrain)) assert.ok(["sent", "scrubbed"].includes(TERRAIN_FIELDS[k]), `${fx.name}: ${k} is ${TERRAIN_FIELDS[k]}`);
  const d = sent.find((x) => x.spell === "darkness");
  assert.deepEqual([d.terrain.dark, d.terrain.obscured], [true, "heavy"]);
  const g = sent.find((x) => x.spell === "grease");
  assert.equal(g.terrain.difficult, true);
  assert.equal(g.terrain.obscured, undefined);
});

test("every field the engine writes on a spell's ground is classified in view-fields.js, and the table has none the engine never writes", () => {
  const dir = new URL("../src/engine/", import.meta.url), files = readdirSync(dir).filter((f) => f.endsWith(".js")).map((f) => readFileSync(new URL(f, dir), "utf8"));
  const found = new Set();
  for (const text of files) for (const m of text.matchAll(/fx\.terrain = (\{.*\})(?:;|\s*$)/gm)) {
    for (const k of m[1].matchAll(/(?:[{,]\s*)([a-zA-Z]+):/g)) found.add(k[1]);
    for (const k of m[1].matchAll(/\bter\.([a-zA-Z]+) \?/g)) found.add(k[1]);
  }
  for (const k of ["shape", "size", "q", "r", "z", "follows"]) found.delete(k);      // the area's and the origin's own fields, and `follows` (below)
  for (const k of ["shape", "size"]) assert.ok(!(k in TERRAIN_FIELDS));
  found.add("follows");
  assert.ok(found.size >= 14, `found ${[...found].join(",")}`);
  for (const k of found) assert.ok(Object.hasOwn(TERRAIN_FIELDS, k), `${k} is written on a spell's ground and not classified`);
  for (const k of Object.keys(TERRAIN_FIELDS)) assert.ok(found.has(k), `${k} is classified and never written`);
  // and every key a spell's `terrain` may carry (schema.js) is one the engine passes on or the table classifies
  for (const [id, sp] of Object.entries(SPELLS)) for (const k of Object.keys(sp.def.terrain ?? {})) assert.ok(["lasts", "size", "onObject", ...Object.keys(TERRAIN_FIELDS)].includes(k), `${id}: terrain.${k}`);
});

test("a fog half in an unrevealed region is cut to the cells sent, and how big it is is not told", () => {
  const s = table();
  ok(cast(s, "wizard", "fog-cloud", { hex: at(1, 0) }));
  const hall = new Set(s.map.regions.find((r) => r.id === "hall").hexes), whole = effectOf(s, "fog-cloud").terrain.hexes;
  const [fx] = terrains(s);
  assert.ok(fx.terrain.hexes.length && fx.terrain.hexes.length < whole.length, "cut");
  assert.ok(fx.terrain.hexes.every((k) => hall.has(k)), "only cells of the hall");
  assert.ok(!fx.terrain.hexes.includes(H.col({ q: 5, r: 0 })));
  assert.deepEqual(fx.terrain.area, { shape: "sphere" }, "its size is not sent while a part of it is not");
  // the vault revealed: all of it, and its size
  ok(apply(s, { type: "revealRegion", region: "vault" }, DM));
  const [all] = terrains(s);
  assert.deepEqual(all.terrain.hexes, whole);
  assert.deepEqual(all.terrain.area, { shape: "sphere", size: 20 });
});

test("a fog wholly in the unrevealed vault is not sent, and nothing of it is in the view", () => {
  const s = table();
  ok(cast(s, "wizard", "fog-cloud", { hex: at(7, 0) }));
  assert.equal(s.effects.filter((x) => x.terrain).length, 1);
  assert.deepEqual(terrains(s), []);
  assert.ok(!json(view(s, PAT)).includes('"terrain"'));
});

test("a Stinking Cloud laid by a caster the party does not know of is sent as its cells: no source, no concentration, no end, an id of its own", () => {
  const s = losTable(), a = s.entities.mage;
  ok(cast(s, "mage", "stinking-cloud", { hex: at(-3, 0) }));
  const [fx] = terrains(s);
  assert.equal(fx.source, undefined);
  assert.deepEqual([fx.id, fx.conc, fx.lasts, fx.until, fx.parts], ["z1", false, null, null, []]);
  assert.deepEqual([fx.terrain.gas, fx.terrain.obscured], [true, "heavy"]);
  assert.ok(fx.terrain.hexes.length);
  assert.deepEqual(fx.zone.hexes, fx.terrain.hexes, "the cells its zone is sent with");
  const text = json(view(s, PAT));
  assert.ok(!text.includes(`"${s.effects[0].id}"`) && !text.includes('"mage"') && !text.includes(`"${a.name}"`), "nothing names the caster or the effect's own id");
  // the same cloud of a seen caster is the same ground
  const t = table({ casters: { mage: { at: at(-3, 3) } } });
  ok(cast(t, "mage", "stinking-cloud", { hex: at(-3, 0) }));
  assert.deepEqual(terrains(t)[0].terrain, fx.terrain);
  assert.equal(terrains(t)[0].source, "mage");
});

test("a foe's ground with no zone (Darkness, Fog Cloud) is not sent, seen caster or hidden: it would tell the two apart (twin-worlds.test.js pins this)", () => {
  for (const [s, spell] of [[losTable(), "darkness"], [losTable(), "fog-cloud"], [table({ casters: { mage: { at: at(-3, 3) } } }), "darkness"]]) {
    ok(cast(s, "mage", spell, { hex: at(-3, 0) }));
    assert.ok(s.effects.some((x) => x.terrain), `the engine holds the ${spell}'s ground`);
    assert.deepEqual(terrains(s), []);
    assert.ok(!json(view(s, PAT)).includes('"terrain"'));
  }
});

test("ground that follows a creature (an Emanation) is sent as the cells it covers now, never `follows`, and not at all while the creature is one the party does not know of", () => {
  const s = table({ casters: { mage: { at: at(-3, 3) } } });
  const fx = startFx(s, "mage");
  fx.zone = { area: { shape: "emanation", size: 10 }, on: ["enter"], hexes: [], origin: { q: -3, r: 3, z: 0 }, follows: "mage", spare: [], steps: [], src: { name: "Aura" }, last: {} };
  fx.terrain = { area: { shape: "emanation", size: 10 }, hexes: [], origin: { q: -3, r: 3, z: 0 }, difficult: "foes", follows: "mage" };
  const [seen] = terrains(s);
  assert.ok(seen.terrain.hexes.length, "the cells round it now");
  assert.equal(seen.terrain.difficult, true, "`foes` is how it works, not told");
  assert.ok(!json(seen).includes("follows"));
  const before = seen.terrain.hexes;
  s.entities.mage.pos = at(-2, 2);
  assert.notDeepEqual(terrains(s)[0].terrain.hexes, before, "it moves with the creature");
  s.entities.mage.hidden = true;
  assert.deepEqual(terrains(s), [], "a creature the party does not know of: none of it is sent");
  assert.ok(!json(view(s, PAT)).includes('"mage"'));
});

test("a Sphere of Silence cannot be seen: sent for a party caster, not for a foe's", () => {
  const s = table();
  ok(cast(s, "wizard", "silence", { hex: at(-5, 2) }));
  const [fx] = terrains(s);
  assert.equal(fx.terrain.silence, true);
  const t = table({ casters: { mage: { at: at(-3, 3) } } });
  ok(cast(t, "mage", "silence", { hex: at(-5, 2) }));
  assert.equal(t.effects.filter((x) => x.terrain?.silence).length, 1);
  assert.deepEqual(terrains(t), []);
});

test("a lit sphere (Daylight) has nothing to see and is not sent as ground", () => {
  const s = table();
  ok(cast(s, "cleric", "daylight", { hex: at(-4, 0) }));
  assert.ok(effectOf(s, "daylight")?.terrain, "the engine holds it");
  assert.deepEqual(terrains(s), []);
});

test("the ground's cells follow what the party has made out, under the light rule: a cell never seen is not sent", () => {
  const s = table({ rule: "los" });
  ok(cast(s, "wizard", "fog-cloud", { hex: at(-3, 0) }));
  const pv = partyView(s), sent = terrains(s)[0].terrain.hexes, held = effectOf(s, "fog-cloud").terrain.hexes;
  assert.ok(sent.every((k) => held.includes(k)));
  assert.ok(sent.length <= held.length);
});

test("a patch from one view to the next carries the ground, and applying it gives the fresh view", () => {
  const s = table();
  const was = view(s, PAT);
  ok(cast(s, "wizard", "fog-cloud", { hex: at(-3, 0) }));
  const now = view(s, PAT), p = diff(snapshot(was), snapshot(now), now);
  assert.deepEqual(applyPatch(structuredClone(was), p).effects, now.effects);
  assert.ok(json(p).includes("obscured"));
});

test("the DM is sent the ground whole, as ever: its `follows`, `cost` and the rest are in the state, not in a player's view", () => {
  const s = table();
  ok(cast(s, "wizard", "fog-cloud", { hex: at(-3, 0) }));
  assert.ok(json(view(s, DM).effects).includes("fog-cloud"));
});
