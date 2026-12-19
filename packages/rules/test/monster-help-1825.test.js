// #1825: every monster, condition and class feature that is not auto says what the DM applies, and the entries whose tier moved to auto are
// the ones the engine plays whole. The first test is the same rule the report card keeps (hasHelp in hextable-ops scripts/report-card.mjs): at least 20 letters
// of text, and a `manual` string or a sentence that names the DM or says the engine cannot. The others show what the lines say, in the engine.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT, PACKS } from "../src/content/index.js";
import { apply, current } from "../src/engine.js";
import { breathOf } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";
import { submerged } from "../src/space.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const PACK = PACKS[0];

const SAYS_DM = /\bDM\b|not (?:yet )?(?:enforced|prompted|applied|run|played)|does not (?:apply|enforce|play|run)|\bcannot\b|\bcan't\b/i;
const textsOf = (v, out = []) => { if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (k === "text" && typeof x === "string") out.push(x); else textsOf(x, out); } return out; };
const gapOf = (v, key = "", out = []) => {
  if (typeof v === "string") { if (key === "manual") out.push(v); else if (key === "text") for (const s of v.split(/(?<=[.;!?])\s+|\n+/)) if (SAYS_DM.test(s)) out.push(s); }
  else if (Array.isArray(v)) for (const x of v) gapOf(x, key, out);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) if (k !== "tier") gapOf(x, k, out);
  return out;
};
const helped = (e) => {
  const tier = e.tier ?? (e.also ? "assist" : "auto");
  if (tier === "auto") return true;
  if (textsOf(e).join(" ").trim().length < 20) return false;
  return tier === "manual" || gapOf(e).length > 0;
};

test("a monster, a condition or a class feature that is not auto says what the DM applies", () => {
  const bare = [];
  for (const m of PACK.monsters) if (!helped(m)) bare.push(`monster ${m.id}`);
  for (const c of PACK.conditions) if (!helped(c)) bare.push(`condition ${c.id}`);
  for (const k of PACK.classes) for (const f of [...(k.features ?? []), ...(k.subclass?.features ?? [])]) if (!helped(f)) bare.push(`feature ${k.id}/${f.id}`);
  assert.deepEqual(bare, []);
});

// The entries that moved from assist to auto, and the traits of each that the engine reads by name or by a field.
const MOVED = {
  "black-dragon-wyrmling": ["amphibious"], "young-black-dragon": ["amphibious"], "green-dragon-wyrmling": ["condition-immunities", "amphibious"], "young-green-dragon": ["condition-immunities", "amphibious"],
  crab: ["amphibious"], "giant-crab": ["amphibious"], archelon: ["amphibious"], crocodile: ["hold-breath"], plesiosaurus: ["hold-breath"], hippopotamus: ["hold-breath"],
  "killer-whale": ["hold-breath"], "merfolk-skirmisher": ["amphibious"], "bugbear-warrior": ["abduct"], grick: [], griffon: [], "giant-scorpion": [],
  panther: ["nimble-escape"], tiger: ["nimble-escape"], "goblin-minion": ["nimble-escape"],
};

test("the entries moved to auto have only traits the engine reads, and no manual step", () => {
  for (const [id, traits] of Object.entries(MOVED)) {
    const m = CONTENT.monsters[id];
    assert.equal(m.tier, "auto", id);
    assert.deepEqual(m.traits.map((t) => t.id), traits, id);
    assert.equal(JSON.stringify(m.actions).includes('"manual"'), false, id);
    for (const t of m.traits) {
      if (t.id === "abduct") assert.equal(t.dragFree, true, id);
      // A Condition Immunities trait only repeats the `conditionImmune` field, which the engine applies (the Skeleton's is the same).
      else if (t.id === "condition-immunities") assert.deepEqual(m.conditionImmune, ["poisoned"], id);
      else assert.equal(["amphibious", "hold-breath", "nimble-escape"].includes(t.id), true, `${id} ${t.id}`);
    }
  }
});

test("Amphibious and Hold Breath are what breathOf reads: no Exhaustion for the one, the time in the trait for the other", () => {
  const s = newGame(7);
  for (const [id, traits] of Object.entries(MOVED)) {
    const e = { id: "x", tpl: id, abil: { con: 10 }, cond: {} };
    const b = breathOf(s, e);
    if (traits.includes("amphibious")) assert.equal(b.water, true, id);
    if (traits.includes("hold-breath")) assert.equal(b.hold >= 600, true, `${id} holds ${b.hold} seconds`);
  }
  assert.equal(breathOf(s, { id: "x", tpl: "hippopotamus", abil: { con: 10 }, cond: {} }).hold, 600);
  assert.equal(breathOf(s, { id: "x", tpl: "killer-whale", abil: { con: 10 }, cond: {} }).hold, 1800);
});

function field(seed = 7) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (id !== "fighter") delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) { t.t = "grass"; delete t.depth; }
  s.settings.autoEngage = false;
  return s;
}
const spawn = (s, monster, at) => ok(apply(s, { type: "spawn", monster, at }, DM)).events.find((e) => e.type === "spawned").id;
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };

test("Nimble Escape is read by id: Disengage as a Bonus Action; Cunning Action (a trait with no field) is refused as one", () => {
  for (const [monster, ok1] of [["panther", true], ["tiger", true], ["goblin-minion", true], ["assassin", false]]) {
    const s = field();
    s.entities.fighter.pos = { q: 6, r: 0, z: 0 };
    const id = spawn(s, monster, { q: 0, r: 0 });
    ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
    turnOf(s, id);
    const r = apply(s, { type: "disengage", actor: id, bonus: true }, DM);
    assert.equal(r.ok, ok1, `${monster}: ${r.error}`);
    if (!ok1) assert.match(r.error, /can't take that as a Bonus Action/);
  }
});

test("a hold the engine keeps: the grapple steps of the moved entries name an escape DC, and Abduct is `dragFree`", () => {
  for (const id of ["bugbear-warrior", "grick", "griffon", "giant-scorpion", "giant-crab", "crocodile"]) {
    const steps = JSON.stringify(CONTENT.monsters[id].actions);
    assert.match(steps, /"condition":"grappled","escape":\d+/, id);
  }
  assert.equal(CONTENT.monsters["bugbear-warrior"].traits[0].dragFree, true);
});

test("what the DM lines say holds: a leap is Strength in feet, Exhaustion 6 does not kill, a submerged target halves the Dragon Turtle's fire", () => {
  // Lion (Strength 17): 15 feet with a running start, not the 25 of Running Leap. Frog (Strength 1): none.
  let s = field();
  s.entities.fighter.pos = { q: 8, r: 6, z: 0 };
  const lion = spawn(s, "lion", { q: 0, r: 0 });
  assert.equal(apply(s, { type: "leap", actor: lion, to: { q: 5, r: 0 } }, DM).ok, false);
  assert.match(apply(s, { type: "leap", actor: lion, to: { q: 5, r: 0 } }, DM).error, /can leap 15 ft/);
  assert.equal(apply(s, { type: "leap", actor: lion, to: { q: 3, r: 0 } }, DM).ok, true);
  s = field();
  s.entities.fighter.pos = { q: 8, r: 6, z: 0 };
  const frog = spawn(s, "frog", { q: 0, r: 0 });
  assert.match(apply(s, { type: "leap", actor: frog, to: { q: 1, r: 0 } }, DM).error, /can leap 0 ft/);
  // Exhaustion at level 6 is recorded and nothing more.
  s = field();
  ok(apply(s, { type: "condition", actor: "fighter", condition: "exhaustion", level: 6 }, DM));
  assert.equal(s.entities.fighter.dead === true, false);
  assert.equal(s.entities.fighter.cond.exhaustion.level, 6);
  // The Dragon Turtle's Bite: the same dice, 9 fire dry, and under water the engine halves them (the SRD gives no Resistance to this fire).
  const fire = (wet) => {
    for (let seed = 1; seed < 80; seed++) {
      const g = newGame(seed);
      for (const id of Object.keys(g.entities)) if (id !== "fighter") delete g.entities[id];
      const tiles = g.map.levels[0].tiles;
      for (const k of Object.keys(tiles)) tiles[k] = { t: "grass" };
      g.settings.autoEngage = false;
      const d = spawn(g, "dragon-turtle", { q: -10, r: 0 });
      const f = g.entities.fighter;
      Object.assign(f, { pos: { q: -6, r: 0, z: wet ? -20 : 0 }, hp: 900, maxHp: 900, ac: 1 });
      g.entities[d].pos.z = wet ? -20 : 0;
      if (wet) for (const k of Object.keys(tiles)) tiles[k] = { t: "water", depth: 60 };
      assert.equal(submerged(g, f), wet);
      ok(apply(g, { type: "startEncounter", center: { q: -8, r: 0 }, radius: 12 }, DM));
      turnOf(g, d);
      const r = apply(g, { type: "act", actor: d, action: "bite", targets: ["fighter"] }, DM);
      if (!r.ok || !r.events.some((e) => e.type === "attack" && e.hit)) continue;
      const dmg = r.events.find((e) => e.type === "damage" && e.dtype === "fire");
      return { rolled: dmg.dice.reduce((n, x) => n + x.value, 0), taken: dmg.amount };
    }
    assert.fail("no seed made the bite hit");
  };
  const dry = fire(false), wet = fire(true);
  assert.equal(dry.taken, dry.rolled, "dry: the whole fire damage");
  assert.equal(wet.taken, Math.floor(wet.rolled / 2), "under water: half of it, which the SRD does not say");
});
