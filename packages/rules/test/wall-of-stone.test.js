// Wall of Stone (#943): the `wall` step, built to docs/specs/rules-expansion.md, "Build notes: manual spells C2, Wall of Stone", and the amendment in
// docs/specs/maps-and-objects.md. Every test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { apply } from "../src/engine.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { lintMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { view } from "../src/view.js";
import { barriers } from "../src/walls.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const bad = (s, a, re) => { const before = JSON.stringify(s), r = apply(s, a, DM); assert.ok(!r.ok, "refused"); if (re) assert.match(r.error, re); assert.equal(JSON.stringify(s), before, "and nothing changed"); return r; };
// Open grass, the wizard at the origin, the others behind it; the wall of these tests runs north to south through the middle of (4,0), the line x = 20 feet.
const W = { hex: { q: 4, r: 0 } };
const onLine = (s, id = "fighter") => ok(apply(s, { type: "place", actor: id, to: { q: 4, r: 0 } }, DM));
function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -3, 2], ["rogue", -4, 4], ["cleric", -1, 1]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  s.entities.wizard.spells.push("wall-of-stone", "spike-growth");
  Object.assign(s.entities.wizard, { slots: { 5: 3, 3: 3 }, slotsMax: { 5: 3, 3: 3 } });
  return s;
}
const cast = (s, extra = {}) => apply(s, { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, ...extra }, DM);
const mine = (s) => s.map.walls.filter((w) => w.from);
const fxOf = (s) => s.effects.find((x) => x.spell === "wall-of-stone");
// Ten panels in a straight line down the x = 20 line (the east side of (3,0), the west of (5,0), through the middle of (4,0)).
const column = (n = 10, x = 20, y0 = -50, feet = 10) => Array.from({ length: n }, (_, i) => ({ a: [x, y0 + i * feet], b: [x, y0 + (i + 1) * feet] }));

test("the entry is assist, passes the linter, and its wall step is 10 panels", () => {
  const def = SPELLS["wall-of-stone"].def;
  assert.equal(def.tier, "assist");
  assert.deepEqual(lintEntry("spells", def, { strict: false }), []);
  assert.deepEqual(def.effects.find((x) => "wall" in x), { wall: { panels: 10 } });
  assert.ok(def.effects.some((x) => "manual" in x), "bridges, ramps, merging and the enclosed creature's save stay the DM's");
});

test("the linter: a wall step needs a spell of Concentration with a range, 1 to 10 panels, and nothing else in it", () => {
  const def = structuredClone(SPELLS["wall-of-stone"].def), lint = (d) => lintEntry("spells", d, { strict: false });
  for (const wall of [{ panels: 0 }, { panels: 11 }, { panels: 2.5 }, {}, { panels: 3, thick: true }, true]) assert.ok(lint({ ...def, effects: [{ wall }] }).length > 0, JSON.stringify(wall));
  assert.ok(lint({ ...def, concentration: false }).length > 0, "a wall that lasts only while it is held");
  assert.ok(lint({ ...def, duration: "instant", concentration: false }).length > 0);
  assert.ok(lint({ ...def, range: "self" }).length > 0);
});

test("a cast lays ten panels that block movement and sight at once, each with its Hit Points and AC, and the caster concentrates", () => {
  const s = field();
  const r = ok(cast(s, { hex: { q: 4, r: 0 } }));
  const walls = mine(s), fx = fxOf(s);
  assert.equal(walls.length, 10);
  assert.ok(walls.every((w) => w.kind === "wall" && w.from === fx.id && w.hp === 180 && w.maxHp === 180 && w.ac === 15 && w.level === "ground"));
  assert.ok(fx.conc && fx.parts.some((p) => p.wall && p.wall.ids.length === 10 && p.wall.kept === false && p.target === "wizard"));
  assert.deepEqual(lintMap(s.map), []);
  // End to end, each panel 10 feet: one long straight run of 100 feet.
  assert.ok(walls.every((w) => Math.abs(Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) - 10) < 0.01));
  const B = barriers(s.map);
  assert.ok(B.blocked("ground", { q: 4, r: 0 }, { q: 5, r: 0 }, "move"), "a step through it is blocked");
  assert.ok(B.blocked("ground", { q: 4, r: 0 }, { q: 5, r: 0 }, "sight"), "and a look");
  assert.ok(r.events.some((e) => e.type === "manual" && /Wall of Stone/.test(e.text)), "the DM is told what is left");
  assert.equal(s.entities.wizard.slots[5], 2);
});

test("the thin form is 20 feet long and 3 inches thick: 90 Hit Points a panel", () => {
  const s = field();
  ok(cast(s, { thick: false, panels: [{ a: [20, -20], b: [20, 0] }, { a: [20, 0], b: [20, 20] }, { a: [20, 20], b: [20, 40] }] }));
  const walls = mine(s);
  assert.equal(walls.length, 3);
  assert.ok(walls.every((w) => w.hp === 90 && w.maxHp === 90 && Math.abs(Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) - 20) < 0.01));
  bad(field(), { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, thick: false, panels: [{ a: [20, 0], b: [20, 10] }] }, /20 feet long/);
  bad(field(), { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, thick: false, ...W }, /off the map|reaches/);      // 200 feet of it do not fit in a 130-foot valley
});

test("a wall of named panels: any chain that touches end to end; fewer than ten is fine", () => {
  const s = field();
  // An L: three panels north to south, then two east.
  const panels = [{ a: [20, -20], b: [20, -10] }, { a: [20, -10], b: [20, 0] }, { a: [20, 0], b: [30, 0] }, { a: [30, 0], b: [40, 0] }];
  ok(cast(s, { panels }));
  assert.equal(mine(s).length, 4);
  assert.deepEqual(mine(s).map((w) => [w.a, w.b]), panels.map((p) => [p.a, p.b]));
});

test("refused, and nothing changes: too many, too long or too short, apart, crossing, out of range, off the map, an unknown level, a bad side", () => {
  const s = field();
  const a = (x) => ({ type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, ...x });
  bad(s, a({ panels: column(11) }), /1 to 10 panels/);
  bad(s, a({ panels: [] }), /1 to 10 panels/);
  bad(s, a({ panels: [{ a: [20, 0], b: [20, 15] }] }), /10 feet long/);
  bad(s, a({ panels: [{ a: [20, 0], b: [20, 10] }, { a: [30, 0], b: [30, 10] }] }), /touch an earlier one/);
  bad(s, a({ panels: [{ a: [20, 0], b: [20, 10] }, { a: [20, 5], b: [30, 5] }, { a: [30, 5], b: [40, 5] }] }), /touch an earlier one|cross/);
  bad(s, a({ panels: [{ a: [20, 0], b: [20, 10] }, { a: [20, 10], b: [30, 10] }, { a: [30, 10], b: [30, 0] }, { a: [30, 0], b: [20, 5] }] }), /10 feet long|cross|touch/);
  bad(s, a({ panels: [{ a: [20, 0], b: [20, 10] }, { a: [20, 10], b: [20, 0] }] }), /cross or overlap/);
  bad(s, a({ panels: [{ a: [20, 0], b: [20, 10] }, { a: [20, 5], b: [20, 15] }] }), /touch an earlier one|cross or overlap/);
  bad(s, a({ panels: [{ a: [200, 0], b: [200, 10] }] }), /reaches 120 ft/);
  bad(s, a({ panels: [{ a: [20, 0], b: [20, 10] }], level: "nowhere" }), /no such level/);
  bad(s, a({ panels: [{ a: [20, 0], b: [20, 10] }], side: "left" }), /near side or the far side/);
  bad(s, a({ panels: [{ a: [20, 0], b: [20, 10] }], hex: { q: 5, r: 0 } }), /not both/);
  bad(s, a({ hex: { q: 5, r: 0 } , thick: "yes" }), /thick wall/);
  bad(s, a({}), /where the wall goes/);
  bad(s, a({ hex: { q: 0, r: 0 } }), /other than the caster/);
  bad(s, a({ panels: [{ a: [20, "x"], b: [20, 10] }] }), /\{ a: \[x, y\]/);
  bad(s, { type: "cast", actor: "wizard", spell: "spike-growth", slot: 3, hex: { q: 3, r: 0 }, panels: column(2) }, /not a wall of panels/);
});

test("a door in the way, or a solid object in a hex the wall runs through, is refused whole; a secret door counts as the wall it passes for", () => {
  const s = field();
  ok(apply(s, { type: "mapEdit", ops: [{ op: "object", object: { id: "d1", def: "door-wooden", level: "ground", at: { q: 3, r: 3 }, seg: { a: [20, 10], b: [20, 16] } } }] }, DM));
  bad(s, { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, hex: { q: 4, r: 0 } }, /through a door/);
  // The same wall, shifted so that it misses the door, is fine.
  const t = field();
  ok(apply(t, { type: "mapEdit", ops: [{ op: "object", object: { id: "st", def: "statue", level: "ground", at: { q: 5, r: -2 }, state: "standing" } }] }, DM));
  bad(t, { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, hex: { q: 4, r: 0 } }, /something solid/);
  const u = field();
  ok(apply(u, { type: "mapEdit", ops: [{ op: "object", object: { id: "sd", def: "secret-door", level: "ground", at: { q: 3, r: 3 }, seg: { a: [20, 10], b: [20, 16] }, state: "secret" } }] }, DM));
  ok(cast(u, { hex: { q: 4, r: 0 } }));
  assert.equal(mine(u).length, 10);
});

test("a creature the wall cuts is pushed to the side the caster chooses: the near side (the caster's) by default, or the far one", () => {
  for (const [side, want] of [[undefined, (x) => x < 20], ["near", (x) => x < 20], ["far", (x) => x > 20]]) {
    const s = field(), f = s.entities.fighter;
    onLine(s);
    assert.equal(f.pos.q, 4);
    const r = ok(cast(s, { ...W, ...(side ? { side } : {}) }));
    assert.ok(want(5 * (f.pos.q + f.pos.r / 2)), `${side ?? "default"}: ${JSON.stringify(f.pos)}`);
    const mv = r.events.find((e) => e.type === "moved" && e.id === "fighter");
    assert.ok(mv && mv.forced === true);
    assert.equal(f.hp, f.maxHp, "no damage and no save");
    assert.ok(!r.events.some((e) => e.type === "save"));
    assert.ok(barriers(s.map).blocked("ground", f.pos, side === "far" ? { q: 3, r: 0 } : { q: 5, r: 0 }, "move"), "the wall is between it and where it was");
  }
});

// Rock cannot be stood on: turn the cells within 4 of (4,0), but (4,0), to rock on one side of the line x = 20, or on both.
const rock = (s, sides) => { for (const h of [{ q: 0, r: 0 }].flatMap(() => Array.from({ length: 9 }, (_, i) => i - 4).flatMap((dq) => Array.from({ length: 9 }, (_, j) => j - 4).map((dr) => ({ q: 4 + dq, r: dr }))))) {
  const k = `${h.q},${h.r}`, x = 5 * (h.q + h.r / 2);
  if (s.map.levels[0].tiles[k] && k !== "4,0" && sides(x)) s.map.levels[0].tiles[k] = { t: "rock" };
} };

test("a creature with no room on the side asked for goes to the other side and the DM is told; one with no room on either side stays and the DM is told", () => {
  const s = field(), f = s.entities.fighter;
  onLine(s);
  rock(s, (x) => x < 20);
  const r = ok(cast(s, W));      // the caster's side is the west, which is rock
  assert.ok(f.pos.q > 4 || (f.pos.q === 4 && f.pos.r !== 0), JSON.stringify(f.pos));
  assert.ok(r.events.some((e) => e.type === "manual" && e.partial && /other side of the wall/.test(e.text)));
  const b = field();
  onLine(b);
  rock(b, () => true);
  const t = ok(cast(b, W));
  assert.deepEqual(b.entities.fighter.pos, { q: 4, r: 0, z: 0 }, "left where it is");
  assert.ok(t.events.some((e) => e.type === "manual" && e.partial && new RegExp(b.entities.fighter.name).test(e.text) && /no room on either side/.test(e.text) && /Dexterity saving throw/.test(e.text)));
  assert.equal(mine(b).length, 10, "the wall stands all the same");
});

test("endEffect and a broken Concentration take down every standing panel; undo puts the state back byte for byte", () => {
  const s = field(), h = createHistory(), before = JSON.stringify(s);
  const m0 = mark(s), a = { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, hex: { q: 4, r: 0 } }, r = ok(apply(s, a, DM));
  h.record(m0, s, describeStep(a, r.events, m0, s));
  const after = JSON.stringify(s);
  assert.equal(mine(s).length, 10);
  assert.ok(h.undo(s));
  assert.equal(JSON.stringify(s), before, "byte for byte");
  assert.equal(s.map.walls.length, 0);
  assert.ok(h.redo(s));
  assert.equal(JSON.stringify(s), after);
  // endEffect
  const fx = fxOf(s);
  const e = ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
  assert.equal(s.map.walls.length, 0);
  assert.ok(e.events.some((x) => x.type === "effectEnd"));
  // Concentration lost on another spell
  const t = field();
  ok(cast(t, { hex: { q: 4, r: 0 } }));
  const old = new Set(mine(t).map((w) => w.id));
  ok(cast(t, { hex: { q: 3, r: 0 } }));
  assert.equal(mine(t).length, 10, "casting it again ends the first, which is not left standing beside the new one");
  assert.ok(mine(t).every((w) => !old.has(w.id)));
  assert.equal(t.map.walls.length, 10);
});

test("held to its full 10 minutes the walls stay, without `from`, with their Hit Points; ended sooner, nothing stays", () => {
  const s = field();
  ok(cast(s, { hex: { q: 4, r: 0 } }));
  ok(apply(s, { type: "advanceTime", minutes: 9 }, DM));
  assert.equal(mine(s).length, 10, "still up at 9 minutes");
  const r = ok(apply(s, { type: "advanceTime", minutes: 1 }, DM));
  assert.ok(r.events.some((e) => e.type === "effectEnd"));
  assert.equal(fxOf(s), undefined);
  assert.equal(s.map.walls.length, 10, "they stay");
  assert.ok(s.map.walls.every((w) => !("from" in w) && w.hp === 180 && w.ac === 15), "ordinary walls that can be broken");
  assert.deepEqual(lintMap(s.map), []);
  assert.ok(barriers(s.map).blocked("ground", { q: 4, r: 0 }, { q: 5, r: 0 }, "move"));
  // Not held: 9 minutes, then ended by the DM.
  const t = field();
  ok(cast(t, { hex: { q: 4, r: 0 } }));
  ok(apply(t, { type: "advanceTime", minutes: 9 }, DM));
  ok(apply(t, { type: "endEffect", effect: fxOf(t).id }, DM));
  assert.equal(t.map.walls.length, 0);
});

test("the DM's unwall takes a panel down, and the walls of an ended effect skip it and a wall drawn over its id elsewhere; an hp edit in place keeps the panel the effect's", () => {
  const s = field();
  ok(cast(s, W));
  const [first, second, third] = mine(s);
  ok(apply(s, { type: "mapEdit", ops: [{ op: "unwall", id: first.id }] }, DM));
  assert.equal(s.map.walls.length, 9);
  // An hp edit (the same panel, in the same place): it is still the effect's.
  ok(apply(s, { type: "mapEdit", ops: [{ op: "wall", wall: { ...third, hp: 100 } }] }, DM));
  assert.deepEqual([s.map.walls.find((w) => w.id === third.id).hp, s.map.walls.find((w) => w.id === third.id).from], [100, third.from]);
  // The DM draws another wall over a panel's id, moved: it is the DM's now (its `from` is dropped) and stays.
  ok(apply(s, { type: "mapEdit", ops: [{ op: "wall", wall: { ...second, b: [second.b[0] + 1, second.b[1]] } }] }, DM));
  assert.ok(!("from" in s.map.walls.find((w) => w.id === second.id)));
  ok(apply(s, { type: "endEffect", effect: fxOf(s).id }, DM));
  assert.deepEqual(s.map.walls.map((w) => w.id), [second.id], "the edited panel came down with the effect; only the one the DM took over is left");
});

test("players are sent an ordinary wall: nothing of hp, ac, from or the effect's walls; the DM is sent the whole record", () => {
  const s = field();
  s.entities.wizard.owner = "pat";
  ok(cast(s, { hex: { q: 4, r: 0 } }));
  const v = view(s, { role: "player", userId: "pat" });
  assert.ok(v.map.walls.length > 0);
  for (const w of v.map.walls) assert.deepEqual(Object.keys(w).sort(), ["a", "b", "id", "kind", "level"], "an ordinary wall");
  assert.ok(v.map.walls.every((w) => /^w\d+$/.test(w.id)), "renumbered");
  const seen = v.effects.find((x) => x.name === "Wall of Stone");
  assert.ok(seen && seen.parts.every((p) => !("wall" in p)), "the part names no walls");
  assert.ok(!/fx\d+-\d+|"hp"|"maxHp"|"from"/.test(JSON.stringify(v.map.walls) + JSON.stringify(seen)), "no id, hp or from anywhere");
  const dm = view(s, { role: "dm", userId: "dm" });
  assert.ok(dm.map.walls.some((w) => w.hp === 180 && w.from));
});

test("the cast event names the cells the panels run through, and a wall in a fight is laid on the caster's turn at the cost of the action", () => {
  const s = field();
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 9, r: 0 } }, DM));
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
  for (let i = 0; i < 20 && s.encounter.order[s.encounter.turn].id !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM));
  const r = ok(cast(s, { hex: { q: 4, r: 0 } }));
  const ev = r.events.find((e) => e.type === "cast");
  assert.ok(ev.hexes.length >= 10 && ev.hexes.every((h) => Number.isInteger(h.q)));
  assert.equal(s.encounter.budget.action, 0);
  assert.equal(mine(s).length, 10);
});

test("a pushed creature never shares a space with one the party does not know of: the unknown one moves to a free space the party cannot see, else it is found there", () => {
  const unseen = (s) => { for (const [id, q, r] of [["rogue", -9, 5], ["cleric", -9, 6]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM)); };
  // The fighter is cut at (4,0) and lands on (3,0), where a hidden goblin stands; so does a second hidden goblin, cut on the line at (3,2), onto another hidden one.
  const s = field(), f = s.entities.fighter;
  onLine(s); unseen(s);
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -12, r: 6 }, name: "Lurker", hidden: true }, DM)).events[0].id;
  s.entities[g].pos = { q: 3, r: 0, z: 0 };
  const r = ok(cast(s, W));
  const here = (a, b) => a.pos.q === b.pos.q && a.pos.r === b.pos.r;
  assert.ok(!Object.values(s.entities).some((a) => !a.dead && Object.values(s.entities).some((b) => b !== a && !b.dead && here(a, b))), "nobody shares a space");
  assert.deepEqual([f.pos.q, f.pos.r], [3, 0], "the seen creature lands where it would with nobody there");
  assert.ok(s.entities[g].hidden, "the goblin is still hidden if a space out of the party's sight was found");
  assert.ok(r.events.some((e) => e.type === "manual" && e.partial && /Lurker|Goblin/.test(e.text) && /cannot see|sight/.test(e.text)));
});

test("when every free space near the unknown creature is in the party's sight it is found there, and the DM is told; nobody shares a space", () => {
  const s = field(), f = s.entities.fighter;
  onLine(s);
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -12, r: 6 }, name: "Lurker", hidden: true }, DM)).events[0].id;
  s.entities[g].pos = { q: 3, r: 0, z: 0 };
  rock(s, (x) => x > 20);             // the far side of the wall (which the party could not see) cannot be stood on: every free space is in sight
  for (const k of Object.keys(s.map.levels[0].tiles)) { const [q, r] = k.split(",").map(Number); if (5 * (q + r / 2) > 20 && s.map.levels[0].tiles[k].t !== "rock") s.map.levels[0].tiles[k] = { t: "rock" }; }
  const r = ok(cast(s, W));
  const u = s.entities[g];
  assert.ok(!(u.pos.q === f.pos.q && u.pos.r === f.pos.r), "no shared space");
  assert.ok(!u.hidden, "found");
  assert.ok(r.events.some((e) => e.type === "revealed" && e.id === g) && r.events.some((e) => e.type === "manual" && e.partial && /found/.test(e.text)));
});

test("a solid object or a door the party does not know of does not refuse the cast for a player: the wall stands and the DM is told; the DM's own cast, or one over a known object, is refused", () => {
  const mk = () => { const s = field(); s.entities.wizard.owner = "pat"; return s; };
  const s = mk();
  ok(apply(s, { type: "mapEdit", ops: [{ op: "object", object: { id: "st", def: "statue", level: "ground", at: { q: 5, r: -2 }, state: "standing" } }] }, DM));
  s.map.regions = [{ id: "east", name: "East", level: "ground", hexes: ["5,-2"], revealed: false }];
  const P = { role: "player", userId: "pat" };
  const r = apply(s, { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, ...W }, P);
  ok(r);
  assert.ok(r.events.some((e) => e.type === "manual" && e.partial && /runs through/.test(e.text)));
  s.map.regions[0].revealed = true;
  const t = apply(structuredClone(s), { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, ...W }, P);
  assert.ok(!t.ok && /something solid/.test(t.error), "known: refused");
});

test("two unknown creatures on the landing area, and an unknown door in the path: nobody shares a space (same column and height), the cast still stands", () => {
  const s = field(), f = s.entities.fighter;
  onLine(s);
  const ids = ["A", "B"].map((n, i) => ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -12, r: 6 + i }, name: n, hidden: true }, DM)).events[0].id);
  s.entities[ids[0]].pos = { q: 3, r: 0, z: 0 };      // where the fighter lands
  s.entities[ids[1]].pos = { q: 3, r: 2, z: 0 };      // on the line, cut, and pushed toward the same area
  ok(apply(s, { type: "mapEdit", ops: [{ op: "object", object: { id: "d9", def: "door-wooden", level: "ground", at: { q: 3, r: 5 }, seg: { a: [20, 20], b: [20, 26] } } }] }, DM));
  s.map.regions = [{ id: "east", name: "East", level: "ground", hexes: Object.keys(s.map.levels[0].tiles).filter((k) => { const [q, r] = k.split(",").map(Number); return Math.abs(q - 3) + Math.abs(r - 5) < 5 && 5 * (q + r / 2) < 30 && r >= 3; }), revealed: false }];
  s.entities.wizard.owner = "pat";
  const r = apply(s, { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, ...W }, { role: "player", userId: "pat" });
  ok(r);
  assert.ok(r.events.some((e) => e.type === "manual" && e.partial && /runs through/.test(e.text)), "the unknown door: the DM is told");
  const all = Object.values(s.entities).filter((e) => !e.dead);
  const same = (a, b) => a.pos.q === b.pos.q && a.pos.r === b.pos.r && a.pos.z === b.pos.z;
  assert.ok(!all.some((a) => all.some((b) => b !== a && same(a, b))), "nobody shares a space");
  assert.ok(5 * (f.pos.q + f.pos.r / 2) < 20);
});
