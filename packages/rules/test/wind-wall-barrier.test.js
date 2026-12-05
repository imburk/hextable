// Issue #1355: Wind Wall as a barrier. The wall stays for the spell's duration (`zone.wind`); an ordinary projectile launched across it below its top misses automatically; a Small or smaller flyer
// and a creature in gaseous form cannot enter it. Built to docs/specs/rules-expansion.md, "Build notes: Wind Wall's barrier (#1355)". Every game test goes through apply(); the geometry is also tested alone.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, moveOptions } from "../src/engine.js";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";
import { view } from "../src/view.js";
import * as GRID from "../src/grid.js";
import * as WEAPONS from "../src/weapons.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const key = (h) => `${h.q},${h.r}`;
const lint = (def) => lintEntry("spells", def, { strict: false });
const PATH = Array.from({ length: 10 }, (_, i) => ({ q: 0, r: i - 5 }));       // the longest wall: ten spaces across the line from (-3,0) to (3,0)
const SHORT = [-2, -1, 0, 1, 2].map((r) => ({ q: 0, r }));
const DEFLECT = "deflected upward by Wind Wall";

function field(grid) {
  const tiles = {};
  for (let q = -8; q <= 14; q++) for (let r = -8; r <= 8; r++) tiles[`${q},${r}`] = { t: "grass" };
  return newMap({ id: "field", name: "Field", ...(grid ? { grid } : {}), starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }] });
}
const put = (s, id, q, r, z = 0) => { s.entities[id].pos = { q, r, z }; };
const nextTurn = (s, id) => { ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); turnOf(s, id); };
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
// The party on open grass, a goblin far to the east (it keeps the fight going), the cleric's Wind Wall up: `path` cells at q = 0, with the shooter's side to the west and the target's to the east.
function yard({ grid, seed = 5, path = PATH, wall = true, edit = null } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: field(grid) }, DM));
  s.settings.autoEngage = false;
  for (const e of Object.values(s.entities)) { e.hp = e.maxHp = 900; }
  put(s, "cleric", -4, 5); put(s, "wizard", -5, -4); put(s, "rogue", -3, 0); put(s, "fighter", 3, 0);
  Object.assign(s.entities.cleric, { slots: { 3: 3 }, slotsMax: { 3: 3 } });
  Object.assign(s.entities.wizard, { slots: { 3: 3 }, slotsMax: { 3: 3 } });
  s.entities.cleric.spells.push("wind-wall");
  s.entities.wizard.spells.push("gaseous-form", "fire-bolt");
  const gid = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 12, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[gid], { hp: 5000, maxHp: 5000 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
  edit?.(s);
  const out = { s, gid, fx: null, cast: null };
  if (wall) { turnOf(s, "cleric"); out.cast = ok(apply(s, { type: "cast", actor: "cleric", spell: "wind-wall", slot: 3, path }, DM)); out.fx = s.effects.find((x) => x.name === "Wind Wall"); }
  return out;
}
const attackOf = (r) => r.events.find((e) => e.type === "attack");
// One shot of `who` with `atk` at the fighter, from `from` to `to` (feet of height `za` and `zb`), on a fresh game with this seed.
function shoot({ who = "rogue", atk = "shortbow", from = { q: -3, r: 0 }, to = { q: 3, r: 0 }, za = 0, zb = 0, seed = 5, wall = true, grid, path, edit } = {}) {
  const { s } = yard({ seed, wall, grid, path, edit });
  s.entities.fighter.hp = s.entities.fighter.maxHp = 900;
  turnOf(s, who);
  put(s, who, from.q, from.r, za); put(s, "fighter", to.q, to.r, zb);      // placed on the shooter's turn: a creature put in the air before it would fall as turns go by
  const r = ok(apply(s, { type: "attack", actor: who, target: "fighter", attack: atk }, DM));
  return { s, r, a: attackOf(r) };
}
// The same shot over many seeds: { hits, nat20 (rolls of a natural 20), reasons }.
function many(opts, n = 60) {
  const out = { shots: 0, hits: 0, nat20: 0, nat20Hits: 0, reasons: new Set(), manuals: 0 };
  for (let seed = 1; seed <= n; seed++) {
    const { r, a } = shoot({ ...opts, seed });
    out.shots++; if (a.hit) out.hits++; if (a.nat === 20) { out.nat20++; if (a.hit) out.nat20Hits++; }
    for (const w of a.why) out.reasons.add(w);
    out.manuals += r.events.filter((e) => e.type === "manual" && /Wind Wall/.test(e.text ?? "")).length;
  }
  return out;
}

test("the entry: Wind Wall keeps its wall as a zone that goes off on nobody, stays assist, lints, and the reader says what the barrier does", () => {
  const def = SPELLS["wind-wall"].def;
  assert.deepEqual(def.zone, { on: [], atCast: true, wind: true });
  assert.equal(def.tier, "assist");
  assert.deepEqual(lint(def), []);
  const no = (change, re) => { const d = structuredClone(def); change(d); assert.ok(lint(d).some((m) => re.test(m)), JSON.stringify(lint(d))); };
  no((d) => { d.zone.wind = false; }, /zone\.wind/);
  no((d) => { d.zone.on = ["enter"]; }, /zone\.wind/);
  no((d) => { d.zone.effects = [{ damage: "1d4", type: "fire" }]; }, /zone\.wind/);
  no((d) => { delete d.zone.atCast; }, /zone\.wind/);
  no((d) => { delete d.target.area.path; }, /zone\.wind/);
  no((d) => { d.duration = "instant"; d.concentration = false; }, /zone\.wind/);
  no((d) => { d.target.area.shape = "sphere"; }, /zone\.wind/);
  const read = readEntry("spells", def);
  assert.deepEqual(read.problems, []);
  const text = read.lines.map((l) => l.text ?? l).join("\n");
  assert.match(text, /barrier of moving air/);
  assert.match(text, /Ammunition property or the Thrown property/);
  assert.match(text, /binds every one of its spaces whoever cast it/);
  assert.match(text, /Small or smaller creature that has a Fly Speed \(awake and not Prone, even while it walks on the ground\), and a creature under the Gaseous Form spell, cannot enter/);
  assert.match(def.text, /DM/);
});

test("the cast keeps the wall: its cells and height are a zone that goes off on nobody, ends with Concentration, and a player is sent its shape alone", () => {
  const { s, fx, cast } = yard({ path: SHORT });
  assert.ok(fx, "a lasting effect");
  assert.deepEqual([...fx.zone.hexes].sort(), SHORT.map(key).sort());
  assert.equal(fx.zone.area.height, 15);
  assert.equal(fx.zone.area.wind, true);
  assert.deepEqual(fx.zone.on, []);
  assert.equal(fx.conc, true);
  assert.deepEqual(cast.events.filter((e) => e.type === "zone"), [], "nothing goes off");
  const sent = view(s, { role: "player", userId: "pat" }).effects.find((x) => x.zone);
  if (sent) { assert.ok(!("wind" in sent.zone.area)); assert.ok(!("on" in sent.zone)); }
  ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
  assert.equal(s.effects.find((x) => x.name === "Wind Wall"), undefined, "the wall is gone with the spell");
});

test("an arrow across the wall misses with no roll able to hit it, and says why; the same shot not across the wall rolls", () => {
  const across = many({ atk: "shortbow" });
  assert.equal(across.hits, 0, "no shot across the wall hit");
  assert.ok(across.nat20 > 0, "some shot rolled a natural 20 (and still missed)");
  assert.equal(across.nat20Hits, 0);
  assert.deepEqual([...across.reasons], [DEFLECT]);
  const free = many({ atk: "shortbow", wall: false });
  assert.ok(free.hits > 0, "with no wall the same shots hit");
  assert.deepEqual([...free.reasons].filter((w) => /Wind Wall/.test(w)), []);
  // The same shot with the wall up but the line not across it (from the wall's own row, 10 spaces south of the wall's end): it rolls.
  const beside = many({ atk: "shortbow", from: { q: -3, r: 7 }, to: { q: 3, r: 7 } });
  assert.ok(beside.hits > 0);
  assert.deepEqual([...beside.reasons].filter((w) => /Wind Wall/.test(w)), []);
});

test("a thrown dagger and a thrown javelin across the wall miss the same way; a thrown weapon not across it rolls", () => {
  const across = many({ who: "wizard", atk: "dagger-thrown" }, 40);
  assert.equal(across.hits, 0);
  assert.deepEqual([...across.reasons], [DEFLECT]);
  // The fighter's own javelin, at the rogue across the wall.
  const { s } = yard();
  put(s, "fighter", 3, 0); put(s, "rogue", -3, 0);
  turnOf(s, "fighter");
  const a = attackOf(ok(apply(s, { type: "attack", actor: "fighter", target: "rogue", attack: "javelin-thrown" }, DM)));
  assert.deepEqual([a.hit, a.why], [false, [DEFLECT]]);
  const free = many({ who: "wizard", atk: "dagger-thrown", wall: false }, 40);
  assert.ok(free.hits > 0);
});

test("a melee attack is not changed by the wall, and a Fire Bolt across it rolls (a spell attack is no projectile)", () => {
  const { s } = yard();
  put(s, "wizard", -3, 0); put(s, "fighter", 3, 0);
  turnOf(s, "wizard");
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "fire-bolt", target: "fighter" }, DM));
  const a = attackOf(r);
  assert.ok(a, "an attack roll was made");
  assert.deepEqual(a.why.filter((w) => /Wind Wall/.test(w)), []);
  assert.equal(r.events.filter((e) => e.type === "manual" && /Wind Wall/.test(e.text ?? "")).length, 0, "and nobody is told anything");
  // Over many seeds a Fire Bolt across the wall hits sometimes.
  let hits = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const g = yard({ seed });
    put(g.s, "wizard", -3, 0); put(g.s, "fighter", 3, 0); g.s.entities.fighter.hp = g.s.entities.fighter.maxHp = 900;
    turnOf(g.s, "wizard");
    if (attackOf(ok(apply(g.s, { type: "cast", actor: "wizard", spell: "fire-bolt", target: "fighter" }, DM)))?.hit) hits++;
  }
  assert.ok(hits > 0);
  // A melee attack: the rogue's shortsword at a fighter beside it, the wall elsewhere on the line to the east.
  const m = yard();
  put(m.s, "rogue", 1, 0); put(m.s, "fighter", 2, 0);
  turnOf(m.s, "rogue");
  const b = attackOf(ok(apply(m.s, { type: "attack", actor: "rogue", target: "fighter", attack: "shortsword" }, DM)));
  assert.deepEqual(b.why.filter((w) => /Wind Wall/.test(w)), []);
});

test("a shot over the top rolls: both ends above the wall's 15 feet; below it, and from the ground at a flyer above, it is deflected", () => {
  const high = many({ za: 25, zb: 25 }, 40);
  assert.ok(high.hits > 0, "a shot well over the wall hit sometimes");
  assert.deepEqual([...high.reasons].filter((w) => /Wind Wall/.test(w)), []);
  // At exactly the wall's height the line is not below its top.
  assert.ok(many({ za: 15, zb: 15 }, 40).hits > 0);
  // Under the top: deflected. From the ground to a flyer at 10 feet, or from 14 feet to 14.
  assert.equal(many({ za: 0, zb: 10 }, 20).hits, 0);
  assert.equal(many({ za: 14, zb: 14 }, 20).hits, 0);
  // A flyer high above shooting down at a target on the ground just behind the wall: the line is under the top where it crosses.
  assert.equal(many({ za: 20, zb: 0, from: { q: -1, r: 0 }, to: { q: 1, r: 0 } }, 20).hits, 0);
});

test("a shooter standing in the wall's own space is not held by that space; one in the next space is", () => {
  // From inside the wall at (0,0) to the target east of it: the line leaves through (1,0), which is not a wall cell.
  assert.ok(many({ from: { q: 0, r: 0 }, to: { q: 3, r: 0 } }, 40).hits > 0, "from inside the wall");
  // From the cell beside the wall at (-1,0) across the wall's cell (0,0): deflected.
  assert.equal(many({ from: { q: -1, r: 0 }, to: { q: 3, r: 0 } }, 20).hits, 0);
  // To a target standing in the wall: the line enters a cell of the wall that the shooter is not in.
  assert.equal(many({ from: { q: -3, r: 0 }, to: { q: 0, r: 0 } }, 20).hits, 0);
});

test("a monster's ranged attack the engine cannot classify rolls as usual, and the DM is told once, to the DM alone", () => {
  const { s, gid } = yard();
  put(s, gid, 3, 1); put(s, "rogue", -3, 0);
  s.entities.rogue.hp = s.entities.rogue.maxHp = 900;
  turnOf(s, gid);
  const first = ok(apply(s, { type: "act", actor: gid, action: "shortbow", targets: ["rogue"] }, DM));
  const told = first.events.filter((e) => e.type === "manual" && /Wind Wall/.test(e.text));
  assert.equal(told.length, 1);
  assert.equal(told[0].partial, true, "for the DM alone");
  assert.match(told[0].text, /Wind Wall stands across Shortbow's line from Goblin Warrior 1 to /);
  const a = attackOf(first);
  assert.deepEqual(a.why.filter((w) => /Wind Wall/.test(w)), [], "it was rolled, not turned away");
  assert.ok(Number.isFinite(a.nat));
  // Not told again for the same attacker and attack, in the same fight.
  turnOf(s, "rogue"); turnOf(s, gid);
  const second = ok(apply(s, { type: "act", actor: gid, action: "shortbow", targets: ["rogue"] }, DM));
  assert.equal(second.events.filter((e) => e.type === "manual" && /Wind Wall/.test(e.text)).length, 0);
  // Not told when the line does not cross the wall.
  const n = yard();
  put(n.s, n.gid, 3, 7); put(n.s, "rogue", -3, 7);
  turnOf(n.s, n.gid);
  const free = ok(apply(n.s, { type: "act", actor: n.gid, action: "shortbow", targets: ["rogue"] }, DM));
  assert.equal(free.events.filter((e) => e.type === "manual" && /Wind Wall/.test(e.text)).length, 0);
  // A creature's attack that names a weapon (a record that carries one) is held to it like a character's: here the goblin is given the rogue's shortbow record.
  const w = yard();
  put(w.s, w.gid, 3, 1); put(w.s, "rogue", -3, 0);
  w.s.entities.rogue.hp = w.s.entities.rogue.maxHp = 900;
  w.s.entities[w.gid].attacks.push({ ...structuredClone(w.s.entities.rogue.attacks.find((x) => x.id === "shortbow")), id: "bow-2" });
  turnOf(w.s, w.gid);
  const named = attackOf(ok(apply(w.s, { type: "attack", actor: w.gid, target: "rogue", attack: "bow-2" }, DM)));
  assert.deepEqual([named.hit, named.why.includes(DEFLECT)], [false, true]);
});

for (const grid of [undefined, "square"]) {
  const g = grid ?? "hex";
  test(`${g}: a Small flyer is refused at the wall with nothing changed, a Medium flyer and a walker pass, and a flyer above the top passes`, () => {
    const make = (size, z, fly = true) => {
      const y = yard({ grid });
      const e = y.s.entities[y.gid];
      Object.assign(e, { size, speed: fly ? 15 : 30, speeds: fly ? { fly: 15 } : {}, hover: false });
      put(y.s, y.gid, -1, 0, z);
      turnOf(y.s, y.gid);
      return y;
    };
    // Refused: a Small flyer, then a Tiny one, going into the wall from (-1,0) at 10 feet. (Past the wall, over its top, is open to them: it is 15 feet high and a flyer at 10 feet climbs a step and goes over.)
    for (const size of ["small", "tiny"]) {
      const { s, gid } = make(size, 10);
      const before = JSON.stringify(s);
      for (const z of [10, 5, 0]) {
        const r = apply(s, { type: "move", actor: gid, to: { q: 0, r: 0, z } }, DM);
        assert.equal(r.ok, false, `${size} at ${z}`);
        assert.match(r.error, /^Wind Wall keeps Goblin Warrior 1 from passing through it: it is a Small or smaller flyer\.$/);
        assert.equal(JSON.stringify(s), before, "a refused move changes nothing");
      }
    }
    // The monster brain's ways (moveOptions) hold no space of the wall for it, at heights the wall fills; above the top there is one.
    const small = make("small", 10);
    const ways = moveOptions(small.s, small.s.entities[small.gid]);
    const inWall = [...ways.values()].filter((n) => small.fx.zone.hexes.includes(key(n.h)) && n.h.z < 15 && n.h.z + 5 > 0);
    assert.equal(inWall.length, 0, "no way into the wall");
    assert.ok(ways.size > 5, "it can still go elsewhere");
    assert.ok([...ways.values()].some((n) => small.fx.zone.hexes.includes(key(n.h)) && n.h.z >= 15), "over the top");
    // A Medium flyer passes through; so does a Small creature with no Fly Speed on foot.
    const med = make("medium", 10);
    ok(apply(med.s, { type: "move", actor: med.gid, to: { q: 1, r: 0, z: 10 } }, DM));
    assert.deepEqual([med.s.entities[med.gid].pos.q, med.s.entities[med.gid].pos.r], [1, 0]);
    const walker = make("small", 0, false);
    ok(apply(walker.s, { type: "move", actor: walker.gid, to: { q: 1, r: 0 } }, DM));
    assert.deepEqual([walker.s.entities[walker.gid].pos.q, walker.s.entities[walker.gid].pos.r], [1, 0]);
    // A Small flyer passes over the top (at 20 feet, and the one at 10 feet climbing to 15 and over), and into the wall's space when the spell has ended.
    const high = make("small", 20);
    ok(apply(high.s, { type: "move", actor: high.gid, to: { q: 1, r: 0, z: 20 } }, DM));
    const over = make("small", 10);
    ok(apply(over.s, { type: "move", actor: over.gid, to: { q: 1, r: 0, z: 10 } }, DM));
    const gone = make("small", 10);
    ok(apply(gone.s, { type: "endEffect", effect: gone.fx.id }, DM));
    ok(apply(gone.s, { type: "move", actor: gone.gid, to: { q: 0, r: 0, z: 10 } }, DM));
  });
}

test("a creature in gaseous form is refused at the wall, whatever way it moves; the same creature before the spell, and after it ends, passes", () => {
  const y = yard();
  const { s } = y;
  put(s, "fighter", -1, 0); put(s, "wizard", -2, 0);
  turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "gaseous-form", slot: 3, target: "fighter" }, DM));
  const gas = s.effects.find((x) => x.spell === "gaseous-form");
  assert.ok(gas, "the spell is on the fighter");
  turnOf(s, "fighter");
  const before = JSON.stringify(s);
  const r = apply(s, { type: "move", actor: "fighter", to: { q: 1, r: 0 } }, DM);
  assert.equal(r.ok, false);
  assert.match(r.error, /^Wind Wall keeps .* from passing through it in gaseous form\.$/);
  assert.equal(JSON.stringify(s), before, "nothing changed");
  assert.equal([...moveOptions(s, s.entities.fighter).values()].filter((n) => y.fx.zone.hexes.includes(key(n.h))).length, 0, "no space of the wall is a way for it");
  // The spell ends (the DM ends it): it walks through.
  ok(apply(s, { type: "endEffect", effect: gas.id }, DM));
  ok(apply(s, { type: "move", actor: "fighter", to: { q: 1, r: 0 } }, DM));
  assert.deepEqual([s.entities.fighter.pos.q, s.entities.fighter.pos.r], [1, 0]);
  // A creature that was never in gaseous form walks through at once.
  const p = yard();
  put(p.s, "fighter", -1, 0);
  turnOf(p.s, "fighter");
  ok(apply(p.s, { type: "move", actor: "fighter", to: { q: 1, r: 0 } }, DM));
});

test("the wall's effects end with the spell: the shot across it rolls again", () => {
  const { s, fx } = yard();
  put(s, "rogue", -3, 0); put(s, "fighter", 3, 0);
  turnOf(s, "rogue");
  assert.deepEqual(attackOf(ok(apply(s, { type: "attack", actor: "rogue", target: "fighter", attack: "shortbow" }, DM))).why, [DEFLECT]);
  ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
  assert.equal(s.effects.some((x) => x.zone?.area?.wind), false);
  nextTurn(s, "rogue");
  const a = attackOf(ok(apply(s, { type: "attack", actor: "rogue", target: "fighter", attack: "shortbow" }, DM)));
  assert.deepEqual(a.why.filter((w) => /Wind Wall/.test(w)), []);
});

test("the wall binds every one of its spaces whoever cast it: a hidden caster, one that hides after the cast, and spaces in a region nobody has explored; the cast says nothing of it to the DM", () => {
  // The wall's spaces are in a region the party has not explored (not revealed): a shot across them is deflected all the same.
  const vault = (s) => { s.map.regions.push({ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Math.abs(Number(k.split(",")[0])) <= 1), revealed: false }); };
  const y = yard({ wall: false, edit: vault });
  const { s, gid } = y;
  const g = s.entities[gid];
  g.spells = ["wind-wall"]; g.slots = { 3: 3 }; g.slotsMax = { 3: 3 };
  put(s, gid, 6, 6);
  turnOf(s, gid);
  g.hidden = true;
  const r = ok(apply(s, { type: "cast", actor: gid, spell: "wind-wall", slot: 3, path: PATH }, DM));
  assert.deepEqual(r.events.filter((e) => e.type === "manual" && /caster is hiding|only in the spaces/.test(e.text ?? "")), [], "no hand-off of a hiding caster: the wall binds everywhere, so there is nothing left for the DM to judge");
  assert.ok(s.effects.find((x) => x.name === "Wind Wall"));
  put(s, "rogue", -3, 0); put(s, "fighter", 3, 0);
  turnOf(s, "rogue");
  const shot = () => attackOf(ok(apply(s, { type: "attack", actor: "rogue", target: "fighter", attack: "shortbow" }, DM)));
  assert.deepEqual(shot().why, [DEFLECT], "hidden caster, unexplored spaces: deflected");
  // Known, then hidden again, and a caster that has walked far off: the same wall, the same shot.
  g.hidden = false; nextTurn(s, "rogue");
  assert.deepEqual(shot().why, [DEFLECT], "caster known");
  g.hidden = true; put(s, gid, 13, 8); nextTurn(s, "rogue");
  assert.deepEqual(shot().why, [DEFLECT], "caster hidden again and far away");
});

test("in the dark, under the light rule, a hidden caster's wall across ground the party cannot make out binds all the same", () => {
  const y = yard({ wall: false, edit: (s) => { s.settings.sight = "light"; s.map.levels[0].light = "dark"; } });
  const { s, gid } = y;
  const g = s.entities[gid];
  Object.assign(g, { spells: ["wind-wall"], slots: { 3: 3 }, slotsMax: { 3: 3 } });
  put(s, gid, 6, 6); turnOf(s, gid);
  g.hidden = true;
  ok(apply(s, { type: "cast", actor: gid, spell: "wind-wall", slot: 3, path: PATH }, DM));
  put(s, "rogue", -3, 0); put(s, "fighter", 3, 0);
  turnOf(s, "rogue");
  assert.deepEqual(attackOf(ok(apply(s, { type: "attack", actor: "rogue", target: "fighter", attack: "shortbow" }, DM))).why, [DEFLECT]);
});

test("a party flyer refused at a wall space the party has not seen is told the wall's name and the mover's, and nothing of the caster", () => {
  const vault = (s) => { s.map.regions.push({ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Math.abs(Number(k.split(",")[0])) <= 1), revealed: false }); };
  const y = yard({ wall: false, edit: vault });
  const { s, gid } = y;
  const g = s.entities[gid];
  Object.assign(g, { name: "Verdigris Hag", spells: ["wind-wall"], slots: { 3: 3 }, slotsMax: { 3: 3 } });
  put(s, gid, 6, 6);
  turnOf(s, gid);
  g.hidden = true;
  const cast = ok(apply(s, { type: "cast", actor: gid, spell: "wind-wall", slot: 3, path: PATH }, DM));
  const fly = s.entities.wizard;
  Object.assign(fly, { size: "small", speed: 15, speeds: { fly: 15 }, hover: false });
  turnOf(s, "wizard");
  put(s, "wizard", -1, 0, 10);
  const before = JSON.stringify(s);
  const r = apply(s, { type: "move", actor: "wizard", to: { q: 0, r: 0, z: 10 } }, DM);
  assert.equal(r.ok, false);
  assert.equal(r.error, `Wind Wall keeps ${fly.name} from passing through it: it is a Small or smaller flyer.`);
  assert.equal(JSON.stringify(s), before, "a refused move changes nothing");
  for (const bad of ["Verdigris", gid, "Hag"]) assert.ok(!r.error.includes(bad), `the refusal names ${bad}`);
  // And the deflection's own events carry the wall's name, never the caster's.
  put(s, "rogue", -3, 0); put(s, "fighter", 3, 0);
  turnOf(s, "rogue");
  const sh = ok(apply(s, { type: "attack", actor: "rogue", target: "fighter", attack: "shortbow" }, DM));
  const said = JSON.stringify(sh.events.filter((e) => e.type === "attack"));
  assert.ok(said.includes(DEFLECT));
  for (const bad of ["Verdigris", `"${gid}"`, "Hag"]) assert.ok(!said.includes(bad), `the deflection names ${bad}`);
  assert.ok(cast.ok);
});

test("a wall binds only up to its own height: a Tiny flyer 20 feet up goes over the 15-foot wall", () => {
  const y = yard({});
  const { s, gid } = y;
  const e = s.entities[gid];
  Object.assign(e, { size: "tiny", speed: 30, speeds: { fly: 30 }, hover: false });
  put(s, gid, -1, 0, 20);
  turnOf(s, gid);
  ok(apply(s, { type: "move", actor: gid, to: { q: 0, r: 0, z: 20 } }, DM));
});

test("a Small flyer's moveOptions with a wall costs about what it does with none: the wall's spaces are read once for the search, not for every neighbour (hidden caster, line-of-sight rule)", () => {
  const time = (wall) => {
    const y = yard({ wall: false, edit: (s) => { s.settings.sight = "los"; } });
    const { s, gid } = y;
    const g = s.entities[gid];
    Object.assign(g, { size: "small", speed: 60, speeds: { fly: 60 }, hover: false, spells: ["wind-wall"], slots: { 3: 3 }, slotsMax: { 3: 3 } });
    put(s, gid, 6, 6); turnOf(s, gid);
    if (wall) { g.hidden = true; ok(apply(s, { type: "cast", actor: gid, spell: "wind-wall", slot: 3, path: PATH }, DM)); }
    put(s, gid, -2, 0, 10);
    const ts = [];
    let n = 0;
    for (let i = 0; i < 3; i++) { const t0 = performance.now(); n = moveOptions(s, s.entities[gid]).size; ts.push(performance.now() - t0); }
    return { ms: Math.min(...ts), n };
  };
  const bare = time(false), walled = time(true);
  assert.ok(bare.n > 100 && walled.n > 100, `${bare.n} and ${walled.n} places`);
  assert.ok(walled.ms < Math.max(bare.ms * 10, 250), `with the wall ${walled.ms.toFixed(0)} ms, without ${bare.ms.toFixed(0)} ms`);
});

test("grid.clipToCell: the stretch of a line inside a hex or a square, the same on both grids along a row, null when it misses", () => {
  for (const G of [GRID.HEX, GRID.SQUARE]) {
    const a = G.center({ q: 0, r: 0 }), b = G.center({ q: 4, r: 0 });
    const spans = [1, 2, 3].map((q) => GRID.clipToCell(G, a, b, { q, r: 0 }));
    for (const [i, sp] of spans.entries()) { assert.ok(sp, `${G.kind} ${i}`); assert.ok(Math.abs((sp[1] - sp[0]) * 20 - 5) < 1e-6, `${G.kind}: a cell is crossed for 5 feet`); }
    assert.equal(GRID.clipToCell(G, a, b, { q: 2, r: 2 }), null);
    assert.equal(GRID.clipToCell(G, a, b, { q: 6, r: 0 }), null);
  }
  // A line that only touches the corner of a square is not "in" the square: no stretch at all.
  const corner = GRID.clipToCell(GRID.SQUARE, [0, 0], [10, 10], { q: 1, r: 0 });
  assert.ok(corner === null || (corner[1] - corner[0]) * Math.hypot(10, 10) <= GRID.ENTERS);
});

test("weapons.projectile: Ammunition and Thrown weapons are projectiles; melee, spell and unarmed attacks are not; a ranged attack naming no weapon is unknown", () => {
  const w = (id, type = "ranged", more = {}) => ({ id, name: id, type, weapon: id, ...more });
  for (const id of ["shortbow", "light-crossbow", "sling", "blowgun", "dart"]) assert.equal(WEAPONS.projectile(w(id)), "yes", id);
  assert.equal(WEAPONS.projectile(w("dagger", "ranged")), "yes");
  assert.equal(WEAPONS.projectile(w("javelin", "ranged")), "yes");
  assert.equal(WEAPONS.projectile(w("dagger", "melee")), "no");
  assert.equal(WEAPONS.projectile({ name: "Fire Bolt", type: "ranged", spell: true }), "no");
  assert.equal(WEAPONS.projectile({ id: "unarmed-strike", name: "Unarmed", type: "melee" }), "no");
  assert.equal(WEAPONS.projectile({ name: "Shortbow", type: "ranged" }), "unknown");
  assert.equal(WEAPONS.projectile({ name: "Rock", type: "ranged", weapon: "not-a-weapon" }), "unknown");
  for (const id of Object.keys(CONTENT.weapons)) if (CONTENT.weapons[id].kind === "ranged") assert.equal(WEAPONS.projectile(w(id)), "yes", `${id} is ranged: it has Ammunition or Thrown`);
});

test("on squares an arrow across the wall misses and one not across it rolls; the same shots over the top roll", () => {
  const across = many({ grid: "square" }, 40);
  assert.equal(across.hits, 0);
  assert.equal(across.nat20Hits, 0);
  assert.deepEqual([...across.reasons], [DEFLECT]);
  assert.ok(many({ grid: "square", from: { q: -3, r: 7 }, to: { q: 3, r: 7 } }, 40).hits > 0, "beside the wall");
  assert.ok(many({ grid: "square", za: 25, zb: 25 }, 40).hits > 0, "over the top");
  // A diagonal line across a wall of squares laid in a column: from (-3,-3) to (3,3) crosses (0,0).
  assert.equal(many({ grid: "square", from: { q: -3, r: -3 }, to: { q: 3, r: 3 } }, 20).hits, 0);
  // A diagonal line that passes only a corner of the wall's last square is not across it: from (-3,5) to (3,3) the line runs south of the wall's end at (0,4).
  assert.ok(many({ grid: "square", from: { q: -3, r: 6 }, to: { q: 3, r: 6 } }, 40).hits > 0);
});

test("the wall's top is its height above the ground of each of its spaces: over a step 10 feet up, the same line is under the top", () => {
  const raised = (s) => { s.map.levels[0].tiles["0,0"] = { t: "grass", h: 10 }; };
  // A line from 20 feet to 20 feet crosses (0,0): over the top of a wall standing on level ground (15), under the top of one standing on ground 10 feet up (25).
  assert.ok(many({ za: 20, zb: 20 }, 40).hits > 0, "level ground: over the top");
  assert.equal(many({ za: 20, zb: 20, edit: raised }, 20).hits, 0, "ground 10 feet up: under the top");
});
