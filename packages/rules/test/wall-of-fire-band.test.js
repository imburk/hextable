// Issue #1360: Wall of Fire's burning band is sent and drawn (DEBT W99 (1)), and a homebrew spell with one of the newer choices dry-runs (DEBT W99 (2), T175 (6)).
// A player is sent the band's cells as a zone field of their own (`zone.band`, view-fields.js ZONE_FIELDS), cut to the cells sent of the map on the wall's level exactly as the wall's
// `hexes` are, and only with a wall that is sent; the DM is sent the zone as it is. docs/specs/rules-expansion.md, "Build notes: Wall of Fire's hot side", paragraph 11.
import assert from "node:assert/strict";
import { test, after } from "node:test";
import { mkdtempSync, cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { SPELLS } from "../src/content/index.js";
import { dryRun } from "../src/content/dryrun.js";
import { apply, current } from "../src/engine.js";
import { startEffect } from "../src/durations.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { view } from "../src/view.js";
import { ZONE_AREA_FIELDS, ZONE_FIELDS } from "../src/view-fields.js";
import { bandOf, wallWay } from "../src/zones.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const qr = (k) => k.split(",").map(Number);
// Open grass, the wizard (Pat's) with slots for the wall; the cells for which `vault(q, r)` holds are a region nobody has explored.
function field(vault, wiz = [-2, -3]) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  if (vault) s.map.regions.push({ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => vault(...qr(k))), revealed: false });
  for (const [id, q, r] of [["wizard", ...wiz], ["fighter", -6, 6], ["rogue", -7, 6], ["cleric", -6, 7]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { owner: "pat", slots: { 4: 3 }, slotsMax: { 4: 3 } });
  s.entities.wizard.spells.push("wall-of-fire");
  return s;
}
// The party's wizard casts the wall in a fight, twelve spaces at q = 1 running south from r = -11, the band on the left (east, q = 2 and 3).
function castWall(s) {
  const g = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -6, r: -2 } }, DM)).events[0].id];
  ok(apply(s, { type: "startEncounter", center: { q: -3, r: -3 }, radius: 6 }, DM));
  for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  ok(apply(s, { type: "cast", actor: "wizard", spell: "wall-of-fire", slot: 4, hex: { q: 1, r: -6 }, toward: { q: 1, r: -5 }, choice: "left" }, DM));
  return { fx: s.effects.find((x) => x.spell === "wall-of-fire"), foe: g };
}
// A wall laid by hand as the cast lays it, of `source`: twelve spaces at q = `q` from r = -6 running south, on the level at height `z`.
function handWall(s, source, q, side, z = 0) {
  const sp = SPELLS["wall-of-fire"].def;
  const fx = startEffect(s, { name: "Wall of Fire", spell: "wall-of-fire", source, conc: true, duration: "1 minute", level: 4 });
  const hexes = Array.from({ length: 12 }, (_, i) => ({ q, r: i - 6 })), at = { q, r: -6, z };
  const { ring, ...area } = sp.target.area;
  fx.zone = { area: { ...area, side, band: bandOf(s, hexes, sp.zone.side, side, { at, dir: wallWay(s, at, at, { q, r: -5 }) }) }, on: [...sp.zone.on], once: sp.zone.once, hexes: hexes.map((h) => `${h.q},${h.r}`),
    origin: at, spare: [], steps: structuredClone(sp.zone.effects), src: { name: "Wall of Fire", dc: 15 }, last: {} };
  return fx;
}
const sentOf = (s, who = PAT) => view(s, who).effects.find((x) => x.spell === "wall-of-fire");

test("the band is a classified zone field, sent; the area's shape still leaves out the side and the band", () => {
  assert.equal(ZONE_FIELDS.band, "sent");
  assert.deepEqual(ZONE_AREA_FIELDS.filter((f) => f === "band" || f === "side"), []);
});

test("the DM is sent the band whole; a player the cells of it sent of the map, cut as the wall's own cells are", () => {
  const unexplored = (q, r) => q >= 2 && r >= -4;
  const s = field(unexplored);
  const { fx } = castWall(s);
  const band = fx.zone.area.band;
  assert.ok(band.length > 20 && band.every((k) => [2, 3].includes(qr(k)[0])), "the band is the two columns east of the wall");
  assert.equal(view(s, DM), s, "the DM is sent the state as it is");
  assert.deepEqual(view(s, DM).effects.find((x) => x.spell === "wall-of-fire").zone.area.band, band);
  const sent = sentOf(s).zone;
  assert.deepEqual(sent.band, band.filter((k) => !unexplored(...qr(k))), "the band's cells the party is sent of the map, in the band's order");
  assert.ok(sent.band.length > 5 && sent.band.length < band.length);
  assert.deepEqual(sent.hexes, fx.zone.hexes.filter((k) => !unexplored(...qr(k))), "the wall's own, cut by the same rule");
  assert.deepEqual([sent.area.band, sent.area.side], [undefined, undefined], "the area is the shape alone: no side, no second copy of the band");
  // Explored, the band is sent whole.
  s.map.regions.find((g) => g.id === "vault").revealed = true;
  assert.deepEqual(sentOf(s).zone.band, band);
});

test("a wall none of whose cells is sent sends no band, though its band reaches cells that are; a band none of whose cells is sent is left out, and the wall is sent", () => {
  const s = field((q) => q >= 2);
  handWall(s, "wizard", 3, "right");
  const fx = s.effects.at(-1);
  assert.ok(fx.zone.area.band.some((k) => qr(k)[0] === 1), "the band reaches q = 1, which the party sees");
  assert.ok(sentOf(s), "the caster's own effect is sent (it is the party's)");
  assert.equal(sentOf(s).zone, undefined, "but neither the wall nor its band");
  assert.ok(!JSON.stringify(view(s, PAT)).includes('"band"'));
  const t = field((q) => q >= -1 && q <= 3 && q !== 1, [-6, -3]);      // far enough that the party does not make out the strips
  assert.equal(t.map.regions.find((g) => g.id === "vault").revealed, false);
  const w = handWall(t, "wizard", 1, "left");
  const sent = sentOf(t).zone;
  assert.equal(sent.hexes.length, 12);
  assert.ok(!("band" in sent), "no band at all, not an empty one");
  t.map.regions.find((g) => g.id === "vault").revealed = true;
  assert.deepEqual(sentOf(t).zone.band, w.zone.area.band);
});

test("the band is judged on the wall's own level: a cell revealed on the floor above and not on the wall's is not sent", () => {
  const g = {}, u = {};
  for (let q = -4; q <= 8; q++) for (let r = -9; r <= 9; r++) { g[`${q},${r}`] = { t: "stone" }; u[`${q},${r}`] = { t: "stone" }; }
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: newMap({ id: "tower", name: "Tower", starts: [{ q: -3, r: 0 }], levels: [{ id: "g", name: "Ground", z: 0, tiles: g }, { id: "up", name: "Upper", z: 10, tiles: u }] }) }, DM));
  s.settings.sight = "rooms";
  s.entities.wizard.pos = { q: -3, r: 0, z: 0 };
  s.entities.wizard.owner = "pat";
  const all = Object.keys(g), east = (k) => qr(k)[0] >= 3;
  s.map.regions.push({ id: "gr", name: "Hall", level: "g", hexes: all.filter((k) => !east(k)), revealed: true }, { id: "ge", name: "East", level: "g", hexes: all.filter(east), revealed: false },
    { id: "ur", name: "Loft", level: "up", hexes: all, revealed: true });
  const fx = handWall(s, "wizard", 1, "left");
  assert.ok(fx.zone.area.band.some(east) && !fx.zone.area.band.every(east));
  assert.deepEqual(sentOf(s).zone.band, fx.zone.area.band.filter((k) => !east(k)), "the loft over the east columns is revealed; the ground there is not");
  s.map.regions.find((r) => r.id === "ge").revealed = true;
  assert.deepEqual(sentOf(s).zone.band, fx.zone.area.band);
});

test("a hidden caster's wall: the band comes with the wall's own id for the players, and names no creature", () => {
  const s = field(null);
  const g = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 9, r: -6 }, name: "Ghost", hidden: true }, DM)).events[0].id];
  const fx = handWall(s, g.id, 1, "left");
  const sent = sentOf(s);
  assert.deepEqual(sent.zone.band, fx.zone.area.band);
  assert.notEqual(sent.id, fx.id, "the players' own id for a zone of a caster they do not know of");
  const text = JSON.stringify(sent);
  assert.ok(!text.includes(g.id) && !text.includes("Ghost") && !("source" in sent), "nothing of its caster");
});

test("a wall cast before #1353, with no band, is sent and drawn as before", () => {
  const s = field(null);
  const fx = handWall(s, "wizard", 1, "left");
  delete fx.zone.area.band; delete fx.zone.area.side;
  assert.ok(!("band" in sentOf(s).zone));
});

// ---------- the 3D overlay draws the band (laid out beside the rules as the client's own tests are) ----------
const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), "fireband-"));
cpSync(join(here, "../src"), join(tmp, "shared"), { recursive: true });
cpSync(join(here, "../../client"), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));

test("the overlay draws the band in a fainter tint of the wall's colour, for the DM from the area and for a player from what they are sent", async () => {
  const { THEMES } = await imp("themes.js");
  const B = await imp("three-build.js");
  const hl = { area: [], range: [], targets: [], allies: [], selected: null, turn: null, move: [] };
  const draw = (st) => Array.from(B.buildOverlay({ state: st, hl, theme: THEMES.classic }).d);
  const s = field((q, r) => q >= 2 && r >= -4);
  const { fx } = castWall(s);
  const bare = (st) => ({ ...st, effects: st.effects.map((x) => (x.zone ? { ...x, zone: { ...x.zone, band: undefined, area: { ...x.zone.area, band: undefined } } } : x)) });
  const dm = draw(s), dmBare = draw(bare(s));
  assert.ok(dm.length > dmBare.length, "the DM's overlay draws the band");
  const pv = view(s, PAT), pl = draw(pv), plBare = draw(bare(pv));
  assert.ok(pl.length > plBare.length, "a player's overlay draws the band they are sent");
  assert.ok(dm.length - dmBare.length > pl.length - plBare.length, "and only the cells they are sent of it");
  assert.ok(sentOf(s).zone.band.length < fx.zone.area.band.length);
});

// ---------- the dry run of a homebrew spell with each of the newer choices ----------
for (const [id, word] of [["wall-of-fire", "left"], ["calm-emotions", "immunity"], ["control-water", "flood"], ["enlarge-reduce", "enlarge"], ["faerie-fire", "blue"]]) {
  test(`a homebrew copy of ${id} (a choice of ${SPELLS[id].def.choice.of}) dry-runs with the first word of its list, ${word}`, () => {
    const k = structuredClone(SPELLS[id].def);
    Object.assign(k, { id: `hb-t-${id}`, name: `Zz ${k.name}`, source: "homebrew:t", checked: false });
    const r = dryRun("spells", k, { seed: 3, runs: 2 });
    assert.ok(r.ok, JSON.stringify(r.problems));
    assert.equal(r.events.find((e) => e.type === "cast")?.choice, word);
  });
}
