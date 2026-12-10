// The Mage's and the Lich's Protective Magic as the Archmage's: a `cast` block, so the engine casts Counterspell and Shield for them by standing instruction (issue #1598, DEBT T331).
// SRD 5.2.1: the Mage's is "Protective Magic (3/Day)", Spellcasting DC 14; the Lich's has no daily limit (an at-will group), Spellcasting DC 20.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { monsters as batch } from "../src/content/srd52/monsters-h-o.js";
import { instruction, reactionsOf } from "../src/reactions.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const GRIDS = ["hex", "square"];
// What each stat block says: the pool of Protective Magic (null: no limit) and the spell save DC.
const BLOCKS = { mage: { pool: 3, dc: 14, ac: 15 }, lich: { pool: null, dc: 20, ac: 20 } };

// The party's wizard (Fire Bolt, a cantrip; Magic Missile, level 1) at the origin and its fighter beside the foe, `monster` 3 hexes off, nobody else.
function field(grid, monster) {
  const s = newGame(7, grid === "square" ? { grid: "square" } : {});
  for (const id of Object.keys(s.entities)) if (id !== "wizard" && id !== "fighter") delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 2, r: 0 } }, DM));
  const id = ok(apply(s, { type: "spawn", monster, at: { q: 3, r: 0 }, name: "Warden" }, DM)).events.find((x) => x.type === "spawned").id;
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 5000;
  ok(apply(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 }, DM));
  return { s, id };
}
// Move the turn to `who`, closing a legendary window or answering a waiting question if one opens on the way.
function turnOf(s, who) {
  for (let i = 0; i < 60 && (current(s) !== who || s.pending || s.encounter.between); i++) {
    if (s.pending) ok(apply(s, { type: "react", prompt: s.pending.n, take: null }, DM));
    else if (s.encounter.between) ok(apply(s, { type: "legendary", done: true }, DM));
    else ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  }
  assert.equal(current(s), who);
}
// The wizard casts `spell` at the foe: did its Counterspell answer, and what is left of its pool.
function spellAt(s, id, spell) {
  turnOf(s, "wizard");
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell, target: id }, DM));
  return { countered: r.events.some((x) => x.type === "reaction" && x.id === id && x.reaction === "counterspell"), left: s.entities[id].uses?.["protective-magic"] };
}
// The fighter swings at the foe, its Armor Class set to 10 (a hit takes 10 or more; Shield's +5 turns a 10 to 14): what Shield did.
function swing(s, id) {
  turnOf(s, "fighter");
  const res = ok(apply(s, { type: "attack", actor: "fighter", target: id, attack: s.entities.fighter.attacks[0].id }, DM));
  const atk = res.events.find((x) => x.type === "attack");
  return { atk, shield: res.events.some((x) => x.type === "cast" && x.spell === "shield" && x.actor === id) };
}

for (const monster of Object.keys(BLOCKS)) {
  const { pool, dc, ac } = BLOCKS[monster];
  test(`${monster}: Protective Magic is entered as a cast block (${pool ? `${pool} a day between the two` : "at will"}, DC ${dc}), Counterspell and Shield in one group`, () => {
    const tr = batch.find((m) => m.id === monster).traits.find((t) => t.id === "protective-magic");
    assert.equal(tr.cast.ability, "int");
    assert.equal(tr.cast.dc, dc);
    assert.equal(tr.cast.groups.length, 1);
    assert.deepEqual(tr.cast.groups[0].spells, ["counterspell", "shield"]);
    if (pool) assert.equal(tr.cast.groups[0].day, pool); else assert.equal(tr.cast.groups[0].atWill, true);
    assert.doesNotMatch(tr.text, /The DM applies this/);
    assert.equal(batch.find((m) => m.id === monster).ac, ac);
  });

  for (const grid of GRIDS) {
    test(`${monster} (${grid}): Counterspell starts at "level 1 or higher" and Shield at "only if it turns the hit into a miss"`, () => {
      const { s, id } = field(grid, monster);
      const mine = reactionsOf(s.entities[id]);
      const c = mine.find((x) => x.id === "counterspell"), sh = mine.find((x) => x.id === "shield");
      assert.ok(c && sh, "both spells are its reactions");
      assert.equal(instruction(s.entities[id], c), "leveled");
      assert.equal(instruction(s.entities[id], sh), "miss");
      assert.equal(s.entities[id].uses?.["protective-magic"], pool ?? undefined);
    });

    test(`${monster} (${grid}): it counters a level 1 spell and lets a cantrip pass${pool ? `; the pool of ${pool} is spent by the first only` : "; no pool goes"}`, () => {
      const cantrip = field(grid, monster);
      cantrip.s.entities[cantrip.id].reactions = { shield: "never" };   // Fire Bolt is an attack roll: Shield would answer its hit and spend a use of its own
      const c = spellAt(cantrip.s, cantrip.id, "fire-bolt");
      assert.deepEqual([c.countered, c.left], [false, pool ?? undefined], "a cantrip spends nothing");
      const leveled = field(grid, monster);
      const m = spellAt(leveled.s, leveled.id, "magic-missile");
      assert.deepEqual([m.countered, m.left], [true, pool ? pool - 1 : undefined], "a spell of level 1 is countered");
    });

    test(`${monster} (${grid}): Shield turns a hit that would just hit into a miss, and not one it could not change${pool ? `; after ${pool} uses it casts no more` : "; it never runs out"}`, () => {
      const { s, id } = field(grid, monster);
      const e = s.entities[id];
      e.ac = 10;
      let turned = 0, through = 0;
      for (let round = 0; round < 40 && turned + through < 8; round++) {
        const left = e.uses?.["protective-magic"];
        const { atk, shield } = swing(s, id);
        if (shield) {
          turned++;
          assert.ok(left === undefined || left > 0, "a use was left to spend");
          assert.equal(atk.hit, false, "Shield turned the hit");
          assert.ok(atk.total >= 10 && atk.total < 15, `a ${atk.total} hits Armor Class 10 and not 15`);
          if (pool) assert.equal(e.uses["protective-magic"], left - 1, "one use goes");
        } else if (atk.hit) {
          through++;
          // Either Shield could not change it (a 15 or more, or a critical hit) or the pool is dry.
          assert.ok(atk.crit || atk.total >= 15 || left === 0, `a ${atk.total} that Shield would have turned`);
        }
        ok(apply(s, { type: "endTurn", actor: "fighter" }, DM));
      }
      if (pool) { assert.equal(turned, pool, "no more than the pool"); assert.equal(e.uses["protective-magic"], 0); assert.ok(through > 0, "hits go through once it is spent"); }
      else assert.ok(turned > 3 && through > 0, `no pool to run dry (turned ${turned}, through ${through})`);
    });
  }
}
