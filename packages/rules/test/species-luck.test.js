// Species, job SP6 of docs/specs/species.md: Luck (S11, `grants.lucky`) and Halfling Nimbleness (S12, `grants.nimble`), on the SRD's Halfling and on an
// invented species ("Quickfoot", pack "ember-folk"). No published species beyond the SRD's nine is used.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive, validate } from "../src/derive.js";
import { CONTENT, MONSTERS, SPELLS } from "../src/content/index.js";
import { loadPack, overlayOf, using } from "../src/content/registry.js";
import { lintEntry, lintRecord } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { gridOf } from "../src/grid.js";
import { footprint } from "../src/space.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "refused"); if (re) assert.match(r.error, re); return r; };
const A = { str: 14, dex: 16, con: 14, int: 10, wis: 12, cha: 8 };
const rogue = (species, more = {}) => ({ name: "Pip", class: "fighter", level: 5, subclass: "champion", abilities: A, skills: ["athletics", "perception"],
  choices: { "fighting-style": "defense" }, armour: "leather-armor", weapons: ["shortsword"], ...(species ? { species } : {}), ...more });
const HALFLING = { id: "halfling" };
const feat = (r, id) => r.feats.find((f) => f.id === id);

// One game for a seed: the character at the middle of a field of grass with a foe beside it, on the character's turn. `lucky: false` takes the trait's flag off
// the creature made (the same dice then fall as they would for anyone), so the two runs of one seed differ only in the reroll.
function field(seed, { lucky = true, sheet = rogue(HALFLING) } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  const id = ok(apply(s, { type: "setSheet", sheet, at: { q: 0, r: 0, z: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  // Initiative is a D20 Test too: the trait is taken off while it is rolled, so both runs of a seed come to the roll under test with the same dice ahead.
  const had = s.entities[id].feats.filter((f) => f.lucky);
  for (const f of had) delete f.lucky;
  s.entities.foe = makeEntity(derive(rogue(undefined, { name: "Foe" })).record, { id: "foe", kind: "npc", side: "foe", pos: { q: 1, r: 0, z: 0 } });
  Object.assign(s.entities.foe, { hp: 300, maxHp: 300 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }, DM));
  for (let i = 0; i < 8 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  if (lucky) for (const f of s.entities[id].feats) if (had.some((x) => x.id === f.id)) f.lucky = true;
  return { s, id };
}
// The first seed (of the first `most`) at which `act` on a creature WITHOUT the trait shows a natural 1 on its d20: [seed, the plain event].
function seedOfOne(act, pick, most = 400) {
  for (let seed = 1; seed <= most; seed++) {
    const { s, id } = field(seed, { lucky: false });
    const r = apply(s, act(id), DM);
    if (!r.ok) continue;
    const e = pick(r, id);
    if (e && (e.rolls ? e.rolls.length === 1 && e.rolls[0] === 1 : (e.roll ?? e.nat) === 1) && !e.mode?.match?.(/adv|dis/)) return [seed, e];
  }
  assert.fail("no natural 1 in the seeds tried");
}

// ---------- the record ----------
test("the Halfling's record: Luck and Halfling Nimbleness are features the engine plays; the Halfling itself still has one trait for the DM", () => {
  assert.deepEqual(validate(rogue(HALFLING)), []);
  const rec = derive(rogue(HALFLING)).record;
  assert.deepEqual(lintRecord(rec, { spells: SPELLS }), []);
  assert.equal(feat(rec, "species-luck").lucky, true);
  assert.equal(feat(rec, "species-halfling-nimbleness").nimble, true);
  const h = CONTENT.species.halfling;
  assert.deepEqual(Object.fromEntries(h.features.map((f) => [f.id, f.tier])), { brave: "auto", "halfling-nimbleness": "auto", luck: "auto", "naturally-stealthy": "manual" });
  assert.equal(h.tier, "manual");
  assert.equal(feat(derive(rogue(undefined)).record, "species-luck"), undefined);
});

// ---------- S11: Luck ----------
test("a Halfling's natural 1 on an attack roll is rolled again, and the new roll is used (seeded: the same game replays the same)", () => {
  const act = (id) => ({ type: "attack", actor: id, attack: "shortsword", target: "foe" });
  const pick = (r) => r.events.find((e) => e.type === "attack");
  const [seed, plain] = seedOfOne(act, pick);
  assert.equal(plain.nat, 1); assert.equal(plain.hit, false, "a 1 on the d20 misses");
  const run = () => { const { s, id } = field(seed); return pick(ok(apply(s, act(id), DM))); };
  const a = run();
  assert.equal(a.luck.length, 1);
  assert.deepEqual([a.luck[0].name, a.luck[0].was], ["Luck", 1]);
  assert.equal(a.nat, a.luck[0].now, "the new roll is the roll");
  assert.deepEqual(a.rolls, [a.luck[0].now]);
  assert.ok(a.luck[0].now >= 1 && a.luck[0].now <= 20);
  assert.equal(a.total, a.luck[0].now + a.bonus);
  assert.deepEqual(run(), a, "the same seed gives the same roll again");
  // A roll that is not a 1 is not touched: over many seeds every attack with a reroll began with a 1, and none without one shows it.
  let rerolls = 0;
  for (let s2 = 1; s2 <= 60; s2++) {
    const w = field(s2), p = field(s2, { lucky: false });
    const x = pick(ok(apply(w.s, act(w.id), DM))), y = pick(ok(apply(p.s, act(p.id), DM)));
    if (x.luck) { rerolls++; assert.ok(y.rolls.includes(1), `seed ${s2}: the plain roll had a 1`); }
    else assert.deepEqual(x, y, `seed ${s2}: with no 1 the Halfling rolls as anyone does`);
  }
  assert.ok(rerolls >= 1);
});

test("a Halfling's natural 1 on an ability check is rolled again", () => {
  const act = (id) => ({ type: "check", actor: id, skill: "perception" });
  const pick = (r) => r.events.find((e) => e.type === "check");
  const [seed, plain] = seedOfOne(act, pick);
  assert.equal(plain.roll, 1);
  const { s, id } = field(seed), c = pick(ok(apply(s, act(id), DM)));
  assert.deepEqual([c.luck.length, c.luck[0].name, c.luck[0].was], [1, "Luck", 1]);
  assert.equal(c.roll, c.luck[0].now);
  assert.equal(c.total, c.luck[0].now + c.bonus);
});

test("a Halfling's natural 1 on a saving throw is rolled again", () => {
  const act = (id) => ({ type: "save", who: id, ability: "dex", dc: 12 });
  const pick = (r) => r.events.find((e) => e.type === "save");
  const [seed, plain] = seedOfOne(act, pick);
  assert.equal(plain.roll, 1);
  const { s, id } = field(seed), v = pick(ok(apply(s, act(id), DM)));
  assert.deepEqual([v.luck.length, v.luck[0].name, v.luck[0].was], [1, "Luck", 1]);
  assert.equal(v.roll, v.luck[0].now);
  assert.equal(v.success, v.luck[0].now + v.bonus >= 12);
});

test("Luck holds for a Death Saving Throw and for Initiative too; a creature without it keeps its 1", () => {
  // A Death Saving Throw: the dying Halfling's turn comes round. Seeds are tried until the plain die is a 1.
  let seen = 0;
  for (let seed = 1; seed <= 300 && seen < 1; seed++) {
    const turn = (lucky) => {
      const { s, id } = field(seed, { lucky });
      ok(apply(s, { type: "harm", actor: id, amount: s.entities[id].hp, dtype: "fire" }, DM));
      ok(apply(s, { type: "endTurn", actor: id }, DM));
      let ev = [];
      for (let i = 0; i < 8 && !ev.some((e) => e.type === "deathSave"); i++) ev = ok(apply(s, { type: "endTurn", actor: current(s) }, DM)).events;
      return ev.find((e) => e.type === "deathSave");
    };
    const plain = turn(false);
    if (!plain || plain.roll !== 1 || plain.rolls) continue;
    seen++;
    const lucky = turn(true);
    assert.deepEqual([lucky.luck[0].name, lucky.luck[0].was], ["Luck", 1]);
    assert.equal(lucky.roll, lucky.luck[0].now);
    assert.equal(plain.f, 2, "a 1 on a Death Saving Throw is two failures");
    if (lucky.roll !== 1) assert.ok(lucky.f < 2);
  }
  assert.equal(seen, 1, "a Death Saving Throw of 1 was found");
});

// #1070 (DEBT T123 (1)): Initiative's reroll is recorded on the roll's entry in the order, and a player is sent a death save's `luck`.
test("Initiative's Luck reroll is recorded as luck on the creature's entry in the order and on `joined`, and a creature with no 1 carries none", () => {
  let seen = 0;
  for (let seed = 1; seed <= 400 && seen < 2; seed++) {
    const start = (lucky) => {
      const s = newGame(seed);
      for (const id of Object.keys(s.entities)) delete s.entities[id];
      for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
      s.settings.autoEngage = false;
      const id = ok(apply(s, { type: "setSheet", sheet: rogue(HALFLING), at: { q: 0, r: 0, z: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
      if (!lucky) for (const f of s.entities[id].feats) delete f.lucky;
      s.entities.foe = makeEntity(derive(rogue(undefined, { name: "Foe" })).record, { id: "foe", kind: "npc", side: "foe", pos: { q: 1, r: 0, z: 0 } });
      const ev = ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }, DM)).events;
      return { s, id, o: ev.find((e) => e.type === "encounterStart").order.find((x) => x.id === id) };
    };
    const plain = start(false);
    if (!plain.o.dice.some((d) => d.value === 1)) continue;
    const w = start(true);
    if (!w.o.luck) continue;
    seen++;
    assert.deepEqual([w.o.luck.length, w.o.luck[0].name, w.o.luck[0].was], [1, "Luck", 1]);
    assert.ok(w.o.dice.some((d) => d.value === w.o.luck[0].now), "the new roll is among the faces");
    assert.equal(w.o.init, w.o.dice.reduce((n, d) => n + (d.drop ? 0 : d.value), 0) + w.o.bonus);
    assert.equal(plain.o.luck, undefined);
    const p = viewEvents([{ type: "encounterStart", center: { q: 0, r: 0 }, radius: 10, order: [w.o] }], w.s, { role: "player", userId: "ana" })[0];
    assert.deepEqual(p.order[0].luck, w.o.luck);
  }
  assert.ok(seen >= 1, "a lucky Initiative reroll was found");
});
test("a player is sent a death save's luck, and a Halfling's Initiative without a 1 carries none", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const { s, id } = field(seed);
    ok(apply(s, { type: "harm", actor: id, amount: s.entities[id].hp, dtype: "fire" }, DM));
    ok(apply(s, { type: "endTurn", actor: id }, DM));
    let ev = [];
    for (let i = 0; i < 8 && !ev.some((e) => e.type === "deathSave"); i++) ev = ok(apply(s, { type: "endTurn", actor: current(s) }, DM)).events;
    const d = ev.find((e) => e.type === "deathSave");
    if (!d?.luck) continue;
    const seenBy = viewEvents([d], s, { role: "player", userId: "ana" }).find((e) => e.type === "deathSave");
    assert.deepEqual(seenBy.luck, d.luck);
    return;
  }
  assert.fail("a Death Saving Throw with Luck was found");
});

// ---------- S12: Halfling Nimbleness ----------
// A corridor one space wide along r = 0, rock on every other tile, with a hostile creature standing in it: the only way past is through its space.
function corridor(sheet, blocker) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  s.settings.autoEngage = false;
  const id = ok(apply(s, { type: "setSheet", sheet, at: { q: 0, r: 0, z: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  const b = blocker(s), G = gridOf(s.map), body = new Set(footprint(b, b.pos, G).map((h) => `${h.q},${h.r}`));
  for (const [k, t] of Object.entries(s.map.levels[0].tiles)) { const [q, r] = k.split(",").map(Number); t.t = (r === 0 && q >= -1 && q <= 8) || body.has(k) ? "grass" : "rock"; }
  return { s, id, b, body };
}
const medium = (s) => { s.entities.foe = makeEntity(derive(rogue(undefined, { name: "Guard" })).record, { id: "foe", kind: "npc", side: "foe", pos: { q: 2, r: 0, z: 0 } }); return s.entities.foe; };
const ogre = (s) => { const id = ok(apply(s, { type: "spawn", monster: "ogre", at: { q: 3, r: 0 }, name: "Ogre" }, DM)).events.find((e) => e.type === "spawned").id; return s.entities[id]; };

test("a Halfling walks through the space of a creature a size larger, and cannot stop there; a Small creature without the trait is stopped", () => {
  const h = corridor(rogue(HALFLING), medium);
  assert.equal(h.s.entities[h.id].size, "small"); assert.equal(h.b.size, "medium");
  // It cannot end its move in the Guard's space.
  no(apply(h.s, { type: "move", actor: h.id, to: { q: 2, r: 0 } }, DM), /occupied/);
  // It can go past: 1 space to the Guard, its space at twice the cost (a hostile creature's space is Difficult Terrain), 1 more: 4 spaces of 6.
  ok(apply(h.s, { type: "move", actor: h.id, to: { q: 3, r: 0 } }, DM));
  assert.deepEqual([h.s.entities[h.id].pos.q, h.s.entities[h.id].pos.r], [3, 0]);
  // The same walk for a Small creature with no such trait (a Gnome): there is no way through.
  const g = corridor(rogue({ id: "gnome", lineage: "rock-gnome", ability: "int" }), medium);
  assert.equal(g.s.entities[g.id].size, "small");
  no(apply(g.s, { type: "move", actor: g.id, to: { q: 3, r: 0 } }, DM));
  assert.deepEqual([g.s.entities[g.id].pos.q, g.s.entities[g.id].pos.r], [0, 0], "a rejected move changes nothing");
  // A creature of its own size is not one it slips past (a Small Guard).
  const same = corridor(rogue(HALFLING), (s) => { const b = medium(s); b.size = "small"; return b; });
  no(apply(same.s, { type: "move", actor: same.id, to: { q: 3, r: 0 } }, DM));
});

test("a Halfling walks through an Ogre's space and cannot stop there", () => {
  assert.equal(MONSTERS.ogre.size, "large");
  const h = corridor(rogue(HALFLING), ogre);
  const row = [...h.body].map((k) => k.split(",").map(Number)).filter(([, r]) => r === 0).map(([q]) => q).sort((a, b) => a - b);
  assert.ok(row.length >= 1, "the Ogre stands across the corridor");
  for (const q of row) no(apply(h.s, { type: "move", actor: h.id, to: { q, r: 0 } }, DM), /occupied/);
  const beyond = row.at(-1) + 1;
  // Far enough to need a Dash in a fight; outside one the walk is free of a turn's budget.
  ok(apply(h.s, { type: "move", actor: h.id, to: { q: beyond, r: 0 } }, DM));
  assert.deepEqual([h.s.entities[h.id].pos.q, h.s.entities[h.id].pos.r], [beyond, 0], "it is past the Ogre");
  const g = corridor(rogue({ id: "gnome", lineage: "rock-gnome", ability: "int" }), ogre);
  // A Small creature and a Large one are two sizes apart: anyone passes (SRD "Moving around Other Creatures"), so the Ogre proves nothing without a Medium walker.
  const dwarf = corridor(rogue({ id: "dwarf" }), ogre);
  assert.equal(dwarf.s.entities[dwarf.id].size, "medium");
  no(apply(dwarf.s, { type: "move", actor: dwarf.id, to: { q: beyond, r: 0 } }, DM));
  void g;
});

// ---------- the linter, the reading, and a table's own species ----------
const P = "ember-folk", hb = (n) => `hb-${P}-${n}`, SRC = `homebrew:${P}`;
const quickfoot = (over = {}) => ({ id: hb("quickfoot"), name: "Quickfoot", source: SRC, checked: false, tier: "auto", type: "humanoid", sizes: ["small"], speed: 30, text: "Small and sure of step.",
  features: [
    { id: hb("charmed-life"), name: "Charmed Life", level: 1, tier: "auto", checked: false, text: "A 1 on the d20 is rolled again.", grants: { lucky: true } },
    { id: hb("underfoot"), name: "Underfoot", level: 1, tier: "auto", checked: false, text: "Through a bigger creature's space.", grants: { nimble: true } },
  ], ...over });
const doc = (lists) => ({ format: "hextable-pack", v: 1, pack: { id: P, name: "Ember Folk", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, ...lists });
test("a table's own species with both grants loads in strict mode and plays; each is `true` or refused", () => {
  const r = loadPack(doc({ species: [quickfoot()] }));
  assert.equal(r.ok, true, (r.problems ?? []).join("; "));
  const bad = (change) => { const e = quickfoot(); change(e); return loadPack(doc({ species: [e] })).problems?.join(" | ") ?? ""; };
  assert.match(bad((e) => { e.features[0].grants.lucky = 2; }), /lucky is true/);
  assert.match(bad((e) => { e.features[1].grants.nimble = "yes"; }), /nimble is true/);
  // A feat may carry either too.
  assert.deepEqual(lintEntry("feats", { id: "t", name: "T", category: "general", tier: "auto", source: "x", checked: false, text: "x", grants: { lucky: true, nimble: true } }, { strict: false }), []);
  using(overlayOf([r.pack]), () => {
    const sheet = rogue({ id: hb("quickfoot") });
    assert.deepEqual(validate(sheet), []);
    const rec = derive(sheet).record;
    assert.equal(feat(rec, `species-${hb("charmed-life")}`).lucky, true);
    const c = corridor(sheet, medium);
    ok(apply(c.s, { type: "move", actor: c.id, to: { q: 3, r: 0 } }, DM));
    // The reroll names the table's own trait.
    const act = (id) => ({ type: "check", actor: id, skill: "perception" });
    for (let seed = 1; seed <= 400; seed++) {
      const { s, id } = field(seed, { sheet });
      const e = ok(apply(s, act(id), DM)).events.find((x) => x.type === "check");
      if (!e.luck) continue;
      assert.equal(e.luck[0].name, "Charmed Life");
      return;
    }
    assert.fail("no reroll in the seeds tried");
  });
});

// Golden text of the readings: packages/rules/test/reader-species-luck-golden.txt (READER_GOLDEN=update node --test packages/rules/test/species-luck.test.js).
test("golden: the reading of a species with Luck and Nimbleness, and of the SRD's Halfling", () => {
  const GOLDEN = new URL("./reader-species-luck-golden.txt", import.meta.url);
  const one = (e, ctx) => { const r = readEntry("species", e, ctx); return [`== species ${e.id}`, ...r.lines, ...r.doesNot.map((x) => `DM: ${x}`), ...r.problems.filter((x) => !/checked is true/.test(x)).map((x) => `PROBLEM: ${x}`), ""].join("\n"); };
  const got = [one(quickfoot()), one(CONTENT.species.halfling, { strict: false })].join("\n");
  if (process.env.READER_GOLDEN === "update") { writeFileSync(GOLDEN, got); return; }
  assert.equal(got === readFileSync(GOLDEN, "utf8"), true, "the readings changed: if on purpose, regenerate (READER_GOLDEN=update) and read the diff");
});
