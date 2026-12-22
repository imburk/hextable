// Adventure places, stage P1 (docs/specs/adventure-places.md, Decisions 1 to 3): the format's places and their checks, the
// advice `unplaced`, and the two pure functions that say where an item is (`whereOf`) and list a module by place (`byPlace`).
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { byPlace, lintAdventure, readAdventureJson, rewriteAssets, whereOf } from "../src/adventure.js";

const FIXTURE = readFileSync(new URL("./fixtures/adventure-flooded-mill.json", import.meta.url), "utf8");
const fresh = () => { const r = readAdventureJson(FIXTURE); assert.ok(r.ok, r.problems.join("; ")); const { manifest, data } = r.unpacked; return { manifest, data, found: ["a-gate", "a-ledger", "a-oswin"] }; };
const edit = (f) => { const u = fresh(); f(u.data); return u; };
const byId = (list, id) => list.find((x) => x.id === id);
const ledger = (d) => byId(d.handouts, "ledger");
const gate = (d) => byId(d.scenes, "gate");
const note = (d, id) => byId(d.notes, id);
// The example as it was before it had places.
const bare = (d) => { delete ledger(d).at; delete ledger(d).found; delete gate(d).at; };
const clean = (u) => { const r = lintAdventure(u); assert.deepEqual(r.problems, []); return r; };
// Exactly these sentences.
const says = (f, ...want) => assert.deepEqual(lintAdventure(edit(f)).problems, want);
const cell = (level, q, r) => ({ map: "mill", level, q, r });
const room = (region) => ({ map: "mill", region });

// ---------- the format ----------
test("every new key is accepted: a place on a handout, a scene and a note, by region or by cell; found; a scene's handouts; a route", () => {
  const r = clean(edit((d) => {
    gate(d).handouts = ["ledger"];
    gate(d).at = cell("ground", 3, 1);
    ledger(d).at = cell("cellar", 1, 1);
    ledger(d).found = "x".repeat(120);
    note(d, "n-loft").at = cell("ground", 7, 3);
    d.route = [room("yard"), room("loft"), room("cellar")];
  }));
  assert.deepEqual(r.unplaced, []);
});

test("a wrong place is refused with its sentence, on a handout, a scene and a note alike", () => {
  const places = [[(d, at) => { ledger(d).at = at; }, "handouts/ledger/at"], [(d, at) => { gate(d).at = at; }, "scenes/gate/at"], [(d, at) => { note(d, "n-loft").at = at; }, "notes/n-loft/at"]];
  for (const [put, path] of places) {
    const bad = (at, sentence) => says((d) => put(d, at), `${path}: ${sentence}`);
    bad("cellar", "must be { map, region } or { map, level, q, r }.");
    bad({ map: "sea", region: "cellar" }, 'the map "sea" is not in this module.');
    bad(room("attic"), 'Region "attic" is not a region of this map.');
    bad(cell("attic", 0, 0), 'Level "attic" is not a level of this map.');
    bad(cell("ground", 9, 9), "there is no floor at 9,9 on level ground.");
    bad(cell("ground", 1.5, 0), "a cell is { map, level, q, r }, with whole numbers for q and r.");
    bad({ ...room("cellar"), q: 1 }, '"q" is not a field a module has here.');
  }
});

test("found is one line of at most 120 letters", () => {
  says((d) => { ledger(d).found = "x".repeat(121); }, "handouts/ledger/found: is 121 letters long; the most is 120.");
  says((d) => { ledger(d).found = 7; }, "handouts/ledger/found: needs text.");
  says((d) => { ledger(d).found = "In the desk.\nA Search finds it."; }, "handouts/0/found: The text has a control character or a direction override; text is plain text (a line break or tab only in a long text).");
});

test("a scene's handouts are handouts of this module, none twice, at most 20", () => {
  says((d) => { gate(d).handouts = "ledger"; }, "scenes/gate/handouts: must be a list.");
  says((d) => { gate(d).handouts = ["map-of-the-sea"]; }, 'scenes/gate/handouts/0: the handout "map-of-the-sea" is not in this module.');
  says((d) => { gate(d).handouts = ["ledger", "ledger"]; }, 'scenes/gate/handouts/1: "ledger" is listed twice.');
  says((d) => { gate(d).handouts = Array(21).fill("ledger"); }, "scenes/gate/handouts: has 21 handouts; the most is 20.");
});

test("route is a list of at most 500 regions of this module's maps, none twice", () => {
  says((d) => { d.route = {}; }, "route: must be a list.");
  says((d) => { d.route = Array(501).fill(room("yard")); }, "route: has 501 places; the most is 500.");
  says((d) => { d.route = ["yard"]; }, "route/0: must be { map, region }.");
  says((d) => { d.route = [{ map: "sea", region: "yard" }]; }, 'route/0: the map "sea" is not in this module.');
  says((d) => { d.route = [room("attic")]; }, 'route/0: Region "attic" is not a region of this map.');
  says((d) => { d.route = [room("yard"), room("yard")]; }, 'route/1: the region "yard" of the map "mill" is listed twice.');
  says((d) => { d.route = [{ ...room("yard"), level: "ground" }]; }, 'route/0: "level" is not a field a module has here.');
});

test("a module with none of the keys lints to the answer it had before, and names what has no place", () => {
  const u = edit(bare);
  u.found = ["a-gate", "a-oswin"];                                    // lean for its ledger picture, as the linter's own tests read it
  const { unplaced, ...rest } = lintAdventure(u);
  assert.deepEqual(rest, {
    ok: true, problems: [], more: 0, unsupported: [], missing: ["a-ledger"], unused: [],
    encounters: {
      "cellar-rats": { xp: 150, creatures: 6, standIns: [] },
      "loft-goblins": { xp: 200, creatures: 4, standIns: [] },
    },
    packs: { carried: [], wanted: [] },
  });
  assert.deepEqual(unplaced, [{ section: "scenes", id: "gate" }, { section: "handouts", id: "ledger" }]);
  // A handout a scene lists is not unplaced, though the scene itself is.
  assert.deepEqual(lintAdventure(edit((d) => { bare(d); gate(d).handouts = ["ledger"]; })).unplaced, [{ section: "scenes", id: "gate" }]);
});

test("a lean copy's lost handout leaves the lists of the scenes too, so the kept data still lints", () => {
  const u = edit((d) => { d.handouts.push({ id: "drawing", title: "A drawing", asset: "a-ledger" }); gate(d).handouts = ["drawing", "ledger"]; });
  const { data } = rewriteAssets(u.data, {});
  assert.deepEqual(data.handouts.map((h) => h.id), ["ledger"]);
  assert.deepEqual(data.scenes[0].handouts, ["ledger"]);
});

// ---------- where ----------
test("whereOf: a region, a cell in a region, a cell in none, an encounter, a handout in a scene, and no place", () => {
  const u = fresh(), d = u.data;
  const where = (section, item) => whereOf(u, section, item);
  assert.deepEqual(where("handouts", ledger(d)), { map: "mill", level: "cellar", region: "cellar", cell: null });
  assert.deepEqual(where("handouts", { id: "x", at: cell("ground", 3, 1) }), { map: "mill", level: "ground", region: "yard", cell: { q: 3, r: 1 } });
  assert.deepEqual(where("notes", { id: "x", at: cell("ground", 7, 3) }), { map: "mill", level: "ground", region: null, cell: { q: 7, r: 3 } });
  assert.deepEqual(where("encounters", byId(d.encounters, "loft-goblins")), { map: "mill", level: "ground", region: "loft", cell: null });
  // Without a region, an encounter is where its first creature stands: a region, or a cell (with its level, or found by its floor).
  const enc = (at) => ({ id: "e", map: "mill", creatures: [{ monster: "giant-rat", at }, { monster: "giant-rat", at: { region: "yard" } }] });
  assert.deepEqual(where("encounters", enc({ region: "cellar" })), { map: "mill", level: "cellar", region: "cellar", cell: null });
  assert.deepEqual(where("encounters", enc({ level: "cellar", q: 1, r: 1 })), { map: "mill", level: "cellar", region: "cellar", cell: { q: 1, r: 1 } });
  assert.deepEqual(where("encounters", enc({ q: 5, r: 2 })), { map: "mill", level: "ground", region: "loft", cell: { q: 5, r: 2 } });
  bare(d);
  assert.equal(where("handouts", ledger(d)), null);
  assert.equal(where("scenes", gate(d)), null);
  assert.equal(where("npcs", d.npcs[0]), null);
  gate(d).handouts = ["ledger"];
  d.scenes.push({ id: "later", title: "Later", handouts: ["ledger"] });
  assert.deepEqual(where("handouts", ledger(d)), { scene: "gate" }, "the first scene that lists it");
  // A scene the DM took out hands nothing over.
  const record = { delta: { prep: { "scenes/gate": { removed: true } } } };
  assert.deepEqual(whereOf(u, "handouts", ledger(d), { record }), { scene: "later" });
});

// ---------- the order ----------
const shape = (list) => list.map((p) => [p.key, ...p.items.map((i) => `${i.section}/${i.id}`)]);
const YARD = ["mill/yard", "scenes/gate"];
const CELLAR = ["mill/cellar", "notes/n-cellar", "encounters/cellar-rats", "handouts/ledger"];
const LOFT = ["mill/loft", "notes/n-loft", "encounters/loft-goblins"];

test("byPlace: the example by its map's order, each place named, with a cell for its mark", () => {
  const u = fresh(), list = byPlace(u, {});
  assert.deepEqual(shape(list), [YARD, CELLAR, LOFT]);
  const { items, ...yard } = list[0];
  assert.deepEqual(yard, { key: "mill/yard", kind: "place", map: "mill", level: "ground", region: "yard", cell: null, name: "Mill yard", levelName: "Mill floor", anchor: { level: "ground", q: 1, r: 1 } });
  assert.deepEqual(items, [{ section: "scenes", id: "gate" }]);
  assert.deepEqual([list[1].name, list[1].levelName], ["Cellar", "Cellar"]);
  for (const p of list) assert.ok(u.data.maps.mill.regions.find((r) => r.id === p.region).hexes.includes(`${p.anchor.q},${p.anchor.r}`), `${p.key}'s mark stands in it`);
});

test("byPlace: route comes first, in its order, and the rest follow as the map lists them", () => {
  const order = (route) => byPlace(edit((d) => { d.route = route.map(room); }), {}).map((p) => p.region);
  assert.deepEqual(order(["yard", "loft", "cellar"]), ["yard", "loft", "cellar"]);
  assert.deepEqual(order(["loft"]), ["loft", "yard", "cellar"]);
});

test("byPlace: a cell in a region is that region's; a cell in none is a place of its own after its level's regions, by q then r", () => {
  const u = edit((d) => {
    ledger(d).at = cell("ground", 3, 1);
    d.notes.push({ id: "n-far", at: cell("ground", 7, 3), title: "Far" }, { id: "n-near", at: cell("ground", 4, 3), title: "Near" }, { id: "n-tie", at: cell("ground", 4, 0), title: "Tie" });
    d.maps.mill.levels.push({ id: "roof", name: "Roof", z: 20, tiles: { "0,0": { t: "stone" } } });
    d.notes.push({ id: "n-roof", at: cell("roof", 0, 0), title: "Roof" });
    d.route = [room("yard"), room("loft"), room("cellar")];
  });
  clean(u);
  const list = byPlace(u, {});
  assert.deepEqual(list.map((p) => p.key), ["mill/yard", "mill/loft", "mill/ground:4,0", "mill/ground:4,3", "mill/ground:7,3", "mill/cellar", "mill/roof:0,0"]);
  assert.deepEqual(shape(list)[0], ["mill/yard", "scenes/gate", "handouts/ledger"]);
  const { items, ...loose } = list[2];
  assert.deepEqual(loose, { key: "mill/ground:4,0", kind: "place", map: "mill", level: "ground", region: null, cell: { q: 4, r: 0 }, name: "A spot at 4,0", levelName: "Mill floor", anchor: { level: "ground", q: 4, r: 0 } });
  assert.deepEqual(items, [{ section: "notes", id: "n-tie" }]);
});

test("byPlace: an item the DM took out is left out, and a place left with nothing is gone", () => {
  const record = { delta: { prep: { "handouts/ledger": { removed: true }, "scenes/gate": { removed: true } } } };
  assert.deepEqual(shape(byPlace(fresh(), record)), [CELLAR.slice(0, -1), LOFT]);
});

test("byPlace: the start's scene with no place, and the handouts it lists, come before the map; what else has no place comes last", () => {
  const u = edit((d) => {
    bare(d);
    gate(d).handouts = ["ledger"];
    d.handouts.push({ id: "rumour", title: "A rumour", text: "Rats." }, { id: "toast", title: "A toast", text: "Cheers." });
    d.scenes.push({ id: "supper", title: "Supper", handouts: ["toast"] });
  });
  const list = byPlace(u, {});
  assert.deepEqual(shape(list), [
    ["before", "scenes/gate", "handouts/ledger"],
    ["mill/cellar", "notes/n-cellar", "encounters/cellar-rats"],
    LOFT,
    ["none", "scenes/supper", "handouts/rumour", "handouts/toast"],
  ]);
  assert.deepEqual([list[0].kind, list[0].name, list[0].anchor], ["before", "Before the map", null]);
  assert.deepEqual([list.at(-1).kind, list.at(-1).name, list.at(-1).anchor], ["none", "No place given", null]);
});

test("byPlace: a handout with no place is listed where its scene is", () => {
  const u = edit((d) => { delete ledger(d).at; gate(d).handouts = ["ledger"]; });
  assert.deepEqual(shape(byPlace(u, {}))[0], [...YARD, "handouts/ledger"]);
});

test("byPlace: the start map comes first, then the other maps as the module holds them", () => {
  const u = edit((d) => {
    const cave = { ...structuredClone(d.maps.mill), id: "cave" };
    d.maps = { cave, mill: d.maps.mill };
    d.notes.unshift({ id: "n-cave", at: { map: "cave", region: "yard" }, title: "The cave" });
  });
  assert.deepEqual(byPlace(u, {}).map((p) => p.key), ["mill/yard", "mill/cellar", "mill/loft", "cave/yard"]);
});

test("byPlace: a live map is read as it now stands; a room gone from it leaves its items with no place, and says so", () => {
  const u = fresh(), live = structuredClone(u.data.maps.mill);
  live.regions = live.regions.filter((r) => r.id !== "cellar");
  byId(live.regions, "yard").hexes = ["3,0", "3,1"];
  byId(live.regions, "loft").name = "The loft floor";
  const list = byPlace(u, {}, { maps: { mill: live } });
  const why = "its room is not on the map now";
  assert.deepEqual(list.map((p) => p.key), ["mill/yard", "mill/loft", "none"]);
  assert.deepEqual(list[0].anchor, { level: "ground", q: 3, r: 0 });
  assert.equal(list[1].name, "The loft floor");
  assert.deepEqual(list[2].items, [{ section: "notes", id: "n-cellar", why }, { section: "encounters", id: "cellar-rats", why }, { section: "handouts", id: "ledger", why }]);
  assert.deepEqual(whereOf(u, "handouts", ledger(u.data), { maps: { mill: live } }), { map: "mill", level: null, region: "cellar", cell: null });
});
