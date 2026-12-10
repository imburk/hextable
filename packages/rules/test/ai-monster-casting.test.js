// The monster AI casts from a stat block (DEBT M6, stage 3; issue #1534; docs/specs/ai-casting.md, "Build notes: M6 stage 3"). Cliff Keep's Warden is the
// SRD Archmage: its Spellcasting lines are features with `freeCast` (stage 1, engine/sheets.js `blockCasts`), and the casting AI (`casterStep`, AC1)
// now weighs them against what its actions are worth: at will for nothing, a line a day for one of its uses, spent only as AC1 spends a slot (twice
// the best free option, and a hard fight or two foes caught). Shield from Protective Magic starts at `miss`; Counterspell starts at `leveled` (#1594).
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep, aiCastable } from "../src/ai.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { SPELLS } from "../src/content/index.js";
import { instruction, reactionsOf } from "../src/reactions.js";

const DM = { role: "dm", userId: "dm" };
const GRIDS = ["hex", "square"];
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const PARTY = ["fighter", "rogue", "cleric", "wizard"];
// Out of the fight, at the edge of either map.
const FAR = [{ q: -13, r: 0 }, { q: -13, r: 1 }, { q: -12, r: 0 }, { q: -12, r: 1 }];
const spawned = (r) => r.events.find((x) => x.type === "spawned").id;

// Open grass, the party where `at` says (the rest off the field, far away), `monster` at 0,2, everyone with Hit Points to last. A fight, and the
// monster's turn. `more`: [monster, q, r] spawned on the party's side.
function field(grid, monster, at, more = []) {
  const s = newGame(7, grid === "square" ? { grid: "square" } : {});
  for (const id of Object.keys(s.entities)) if (/^m\d+$/.test(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  PARTY.forEach((id, i) => ok(apply(s, { type: "place", actor: id, to: at[i] ?? FAR[i] }, DM)));
  const id = spawned(ok(apply(s, { type: "spawn", monster, at: { q: 0, r: 2 }, name: "Warden" }, DM)));
  for (const [m, q, r] of more) { const o = spawned(ok(apply(s, { type: "spawn", monster: m, at: { q, r } }, DM))); s.entities[o].side = "party"; }
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  ok(apply(s, { type: "startEncounter", center: { q: 3, r: 2 }, radius: 10 }, DM));
  for (let i = 0; i < 30 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), id);
  return { s, id };
}
const row = (n, from = 2) => Array.from({ length: n }, (_, i) => ({ q: from + i, r: 2 }));
// The monster's turn as the DM's auto-play plays it: every step must be accepted. Returns the steps.
function turn(s, id) {
  const sent = [];
  for (let n = 0; n < 25 && s.encounter && current(s) === id; n++) {
    const a = aiStep(s, id);
    assert.ok(a, "the AI has a step");
    sent.push(a);
    const r = apply(s, a, DM);
    assert.ok(r.ok, `${JSON.stringify(a)} was refused: ${r.error}`);
  }
  return sent;
}
const casts = (sent) => sent.filter((a) => a.type === "cast");

for (const grid of GRIDS) {
  test(`${grid}: the Warden casts Cone of Cold (level 9, a use of its one a day) at the four of the party in its cone, and spends nothing else`, () => {
    const { s, id } = field(grid, "archmage", row(4, 3));
    const before = { ...s.entities[id].uses };
    const c = casts(turn(s, id));
    assert.deepEqual(c.map((a) => [a.spell, a.via, a.slot]), [["cone-of-cold", "spellcasting-4", undefined]]);
    assert.deepEqual(s.entities[id].uses, { ...before, "spellcasting-4": 0 }, "one use of its Cone of Cold, nothing else");
  });

  test(`${grid}: a use is kept: two of the party in its cone, or four in a line with the Cone spent (Lightning Bolt is worth less than twice its Multiattack): no spell`, () => {
    // Two in reach: Cone of Cold is worth 2 x 40.5, under twice its four Arcane Bursts (2 x 70.2).
    const two = field(grid, "archmage", row(2, 3));
    const before = { ...two.s.entities[two.id].uses };
    const sent = turn(two.s, two.id);
    assert.deepEqual(casts(sent), []);
    assert.ok(sent.some((a) => a.type === "act" && a.action === "multiattack"), "it makes its Multiattack");
    assert.deepEqual(two.s.entities[two.id].uses, before, "no use spent");
    // Four in a line, the Cone spent: Lightning Bolt at level 7 is 4 x 31.5 = 126, under 140.4.
    const four = field(grid, "archmage", row(4, 3));
    four.s.entities[four.id].uses["spellcasting-4"] = 0;
    assert.deepEqual(casts(turn(four.s, four.id)), []);
    assert.equal(four.s.entities[four.id].uses["spellcasting-3"], 2, "both Lightning Bolts kept");
  });

  test(`${grid}: with the Cone spent and five foes in a line, Lightning Bolt at level 7 for a use of its two a day`, () => {
    const { s, id } = field(grid, "archmage", row(4, 3), [["goblin-warrior", 7, 2]]);
    s.entities[id].uses["spellcasting-4"] = 0;
    const c = casts(turn(s, id));
    assert.deepEqual(c.map((a) => [a.spell, a.via]), [["lightning-bolt", "spellcasting-3"]]);
    assert.equal(s.entities[id].uses["spellcasting-3"], 1);
  });

  test(`${grid}: at will costs nothing: the Lich's Fireball (level 5, at will) at the party bunched together, again and again; at one foe it uses its actions`, () => {
    const { s, id } = field(grid, "lich", row(4, 6));
    const before = { ...s.entities[id].uses };
    const c = casts(turn(s, id));
    assert.deepEqual(c.map((a) => [a.spell, a.via]), [["fireball", "spellcasting-2"]]);
    assert.equal(s.entities[id].feats.find((f) => f.id === "spellcasting-2").freeCast.atWill, true);
    assert.deepEqual(s.entities[id].uses, before, "nothing spent");
    const one = field(grid, "lich", row(1, 6));
    const sent = turn(one.s, one.id);
    assert.ok(!casts(sent).some((a) => a.spell === "fireball"), "no Fireball at one foe");
  });

  test(`${grid}: the Warden with its uses spent plays exactly as it would with no Spellcasting at all`, () => {
    const { s, id } = field(grid, "archmage", row(4, 3));
    const e = s.entities[id];
    for (const f of e.feats) if (f.uses) e.uses[f.id] = 0;
    const bare = structuredClone(s);
    delete bare.entities[id].feats;
    assert.deepEqual(aiStep(s, id), aiStep(bare, id));
    // Its at-will spells (Invisibility, Mage Armor, Detect Thoughts ...) are not the AI's (buffs and the like stay the DM's: AC3).
    for (const sp of e.feats.find((f) => f.id === "spellcasting-1").freeCast.spells) assert.equal(aiCastable(SPELLS[sp]), null, sp);
  });

  test(`${grid}: a fight played out by the AI on every side, the Warden and a Mage against the party: no step refused, no use below zero`, () => {
    const s = newGame(7, grid === "square" ? { grid: "square" } : {});
    for (const id of Object.keys(s.entities)) if (/^m\d+$/.test(id)) delete s.entities[id];
    for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
    s.settings.autoEngage = false;
    PARTY.forEach((id, i) => ok(apply(s, { type: "place", actor: id, to: { q: 3 + i, r: 2 } }, DM)));
    const ids = [["archmage", 0, 2], ["mage", 0, 4]].map(([m, q, r]) => spawned(ok(apply(s, { type: "spawn", monster: m, at: { q, r } }, DM))));
    ok(apply(s, { type: "startEncounter", center: { q: 3, r: 2 }, radius: 10 }, DM));
    let sent = 0;
    for (let i = 0; i < 400 && s.encounter; i++) {
      const who = current(s);
      if (s.pending) { ok(apply(s, { type: "react", prompt: s.pending.n, take: null }, DM)); continue; }
      const a = aiStep(s, who) ?? { type: "endTurn", actor: who };
      if (a.type === "cast" && ids.includes(who)) sent++;
      const r = apply(s, a, DM);
      assert.ok(r.ok, `${JSON.stringify(a)} was refused: ${r.error}`);
      for (const m of ids) for (const v of Object.values(s.entities[m]?.uses ?? {})) assert.ok(v >= 0, "no use below zero");
    }
    assert.ok(sent > 0, "the monsters cast");
  });

  test(`${grid}: Shield from Protective Magic: by default only on a hit it turns into a miss, for a use; Counterspell starts at spells of level 1 or higher (#1594)`, () => {
    const { s, id } = field(grid, "archmage", [{ q: 1, r: 2 }]);
    const e = s.entities[id], r = reactionsOf(e);
    assert.equal(instruction(e, r.find((x) => x.id === "shield")), "miss");
    assert.equal(instruction(e, r.find((x) => x.id === "counterspell")), "leveled");
    // A hero who knows Shield keeps the old defaults (a slot is spent: `never`, and `ask` for one a player runs).
    const tavin = s.entities.wizard, hers = reactionsOf(tavin).find((x) => x.id === "shield");
    if (hers) assert.equal(hers.dflt, "never");
    // Brenna attacks it round after round, its Armor Class set so that some hits Shield turns and some it could not.
    e.ac = 10;
    let turned = 0, through = 0;
    for (let round = 0; round < 30 && e.uses["protective-magic"] > 0; round++) {
      for (let i = 0; i < 30 && current(s) !== "fighter"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
      const res = ok(apply(s, { type: "attack", actor: "fighter", target: id, attack: s.entities.fighter.attacks[0].id }, DM));
      const atk = res.events.find((x) => x.type === "attack"), shield = res.events.some((x) => x.type === "cast" && x.spell === "shield" && x.actor === id);
      if (shield) { turned++; assert.equal(atk.hit, false, "Shield turned the hit"); assert.ok(atk.total >= 10 && atk.total < 15, `a ${atk.total} hits Armor Class 10 and not 15`); }
      else if (atk.hit) { through++; assert.ok(atk.crit || atk.total >= 15, `a ${atk.total} that Shield would have turned`); }
      ok(apply(s, { type: "endTurn", actor: "fighter" }, DM));
    }
    assert.ok(turned > 0 && through > 0, `both seen (turned ${turned}, hit through ${through})`);
  });
}
