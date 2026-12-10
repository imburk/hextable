// "Spells of level 1 or higher" for a Reaction spell set off by a cast (Counterspell; issue #1594, DEBT T295 (2)). The standing instruction `leveled` is taken as `always` is, but
// only against a spell of level 1 or higher: a cantrip passes. It is offered only for a reaction whose trigger is a cast, and it is the default of a pack monster's Counterspell
// (the Archmage's Protective Magic), read in `reactionsOf` because a stat block's data cannot say a default. A hero's default stays as it was.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { instruction, reactionsOf, WHEN } from "../src/reactions.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const GRIDS = ["hex", "square"];

// The party's wizard (Tavin: Fire Bolt, a cantrip; Magic Missile, level 1) at the origin, an Archmage 3 hexes off on the foes' side, nobody else.
// `other`: a function that puts a different foe in the Archmage's place and returns its id.
function field(grid, seed = 7, other = null) {
  const s = newGame(seed, grid === "square" ? { grid: "square" } : {});
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  const id = other ? other(s) : ok(apply(s, { type: "spawn", monster: "archmage", at: { q: 3, r: 0 }, name: "Warden" }, DM)).events.find((x) => x.type === "spawned").id;
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  // A fight, and the wizard's turn: a harmful cast at a foe outside one only starts it.
  ok(apply(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "wizard");
  return { s, id };
}
// The wizard casts `spell` at the Archmage; what the Archmage's Counterspell did, and the uses of Protective Magic it has left.
function cast(s, id, spell, slot) {
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell, target: id, ...(slot ? { slot } : {}) }, DM));
  return { countered: r.events.some((x) => x.type === "reaction" && x.id === id && x.reaction === "counterspell"), left: s.entities[id].uses["protective-magic"], r };
}
const tryBoth = (grid, how) => {
  const out = {};
  for (const spell of ["fire-bolt", "magic-missile"]) {
    const { s, id } = field(grid);
    if (how) s.entities[id].reactions = { counterspell: how };
    out[spell] = cast(s, id, spell);
  }
  return out;
};

for (const grid of GRIDS) {
  test(`${grid}: the Archmage's Counterspell starts at "spells of level 1 or higher": it counters Magic Missile and lets Fire Bolt pass`, () => {
    const { s, id } = field(grid);
    const c = reactionsOf(s.entities[id]).find((x) => x.id === "counterspell");
    assert.equal(c.dflt, "leveled");
    assert.equal(instruction(s.entities[id], c), "leveled");
    assert.deepEqual(c.options, ["never", "leveled", "always", "ask"]);
    const t = tryBoth(grid);
    assert.deepEqual([t["fire-bolt"].countered, t["fire-bolt"].left], [false, 3], "a cantrip spends nothing");
    assert.deepEqual([t["magic-missile"].countered, t["magic-missile"].left], [true, 2], "a spell of level 1 is countered, and a use of the pool goes");
  });

  test(`${grid}: set to Always it counters the cantrip too; set to Never it counters nothing; and set to the new option it counters only the level 1 spell`, () => {
    const a = tryBoth(grid, "always");
    assert.equal(a["fire-bolt"].countered, true);
    assert.equal(a["magic-missile"].countered, true);
    const n = tryBoth(grid, "never");
    assert.equal(n["fire-bolt"].countered, false);
    assert.equal(n["magic-missile"].countered, false);
    const l = tryBoth(grid, "leveled");
    assert.deepEqual([l["fire-bolt"].countered, l["magic-missile"].countered], [false, true]);
  });

  test(`${grid}: the DM sets it through the reactions action, and Shield keeps its own default`, () => {
    const { s, id } = field(grid);
    const e = s.entities[id], mine = reactionsOf(e);
    assert.equal(instruction(e, mine.find((x) => x.id === "shield")), "miss");
    ok(apply(s, { type: "reactions", actor: id, set: { counterspell: "always" } }, DM));
    assert.equal(e.reactions.counterspell, "always");
    ok(apply(s, { type: "reactions", actor: id, set: { counterspell: "leveled" } }, DM));
    assert.equal(instruction(e, reactionsOf(e).find((x) => x.id === "counterspell")), "leveled");
  });
}

test("it is offered only for a Reaction spell set off by a cast: not for Shield or another reaction, not for a feature", () => {
  const { s, id } = field("hex");
  const w = s.entities.wizard;
  w.spells.push("shield", "counterspell", "hellish-rebuke");
  const mine = reactionsOf(w);
  for (const r of mine) assert.equal(r.options.includes("leveled"), r.id === "counterspell" && r.on === "cast", `${r.id} (${r.on})`);
  assert.ok(mine.some((r) => r.id === "shield") && mine.some((r) => r.id === "hellish-rebuke") && mine.some((r) => r.id === "opportunity-attack"));
  const bad = apply(s, { type: "reactions", actor: "wizard", set: { shield: "leveled" } }, DM);
  assert.equal(bad.ok, false);
  assert.match(bad.error, /can be set to/);
  assert.equal(apply(s, { type: "reactions", actor: "wizard", set: { "hellish-rebuke": "leveled" } }, DM).ok, false);
  assert.equal(apply(s, { type: "reactions", actor: "wizard", set: { "opportunity-attack": "leveled" } }, DM).ok, false);
  // The Archmage's Shield is the same: no new option there.
  const a = reactionsOf(s.entities[id]);
  assert.deepEqual(a.find((x) => x.id === "shield").options, ["never", "miss", "always", "ask"]);
  assert.equal(WHEN.leveled, "Spells of level 1 or higher");
});

test("a hero's default stays: `never` for the DM's, `ask` for a player's; an old saved instruction reads the same", () => {
  const { s } = field("hex");
  const w = s.entities.wizard;
  w.spells.push("counterspell");
  const c = reactionsOf(w).find((x) => x.id === "counterspell");
  assert.equal(c.dflt, "never");
  assert.equal(c.dfltPlayer, "ask");
  assert.equal(instruction(w, c), "never");
  for (const old of ["never", "always", "ask"]) { w.reactions = { counterspell: old }; assert.equal(instruction(w, c), old); }
  // An instruction the creature's reaction does not offer (a stale or hand-edited `leveled` on Shield, or on a hero's Opportunity Attack) reads as the default, as any unknown one does.
  w.spells.push("shield");
  w.reactions = { shield: "leveled", "opportunity-attack": "leveled" };
  const mine = reactionsOf(w);
  assert.equal(instruction(w, mine.find((x) => x.id === "shield")), "never");
  assert.equal(instruction(w, mine.find((x) => x.id === "opportunity-attack")), "always");
});

test("a hero with Counterspell set to the new option counters a level 1 spell and lets a cantrip pass", () => {
  for (const [spell, want] of [["fire-bolt", false], ["magic-missile", true]]) {
    // The foe is a copy of the wizard that knows Counterspell and has a level 3 slot to cast it with, on the foes' side, in place of the Archmage.
    const { s } = field("hex", 7, (g) => {
      const f = g.entities.foe = structuredClone(g.entities.wizard);
      Object.assign(f, { id: "foe", name: "Foe", side: "foe", kind: "npc", pos: { q: 3, r: 0, z: 0 }, spells: ["counterspell"], slots: { 1: 0, 2: 0, 3: 2 }, reactions: { counterspell: "leveled" } });
      delete f.owner;
      return "foe";
    }), foe = s.entities.foe;
    const r = ok(apply(s, { type: "cast", actor: "wizard", spell, target: "foe" }, DM));
    assert.equal(r.events.some((x) => x.type === "reaction" && x.id === "foe" && x.reaction === "counterspell"), want, spell);
    assert.equal(foe.slots[3], want ? 1 : 2);
  }
});
