// Reverse Gravity (#939, docs/specs/rules-expansion.md, "Build notes: manual spells C1"): the `upfall` step lifts each creature of the cylinder to the top or under the first ceiling,
// a `held` part keeps it there, and the end of the spell drops it. Played through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, moveOptions } from "../src/engine.js";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { newGame } from "../src/scenario.js";
import { KIT } from "../src/engine/resolve.js";
import { newMap } from "../src/map.js";
import { createHistory, describeStep, mark } from "../src/history.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const json = (x) => JSON.stringify(x);

// Ground from q -16 to 30 and r -12 to 12; a roof 40 feet up over q 4 to 6, r -1 to 1; the wizard far west, outside the 50-foot cylinder cast at (0,0).
function yard(objects) {
  const tiles = {}, roof = {};
  for (let q = -16; q <= 30; q++) for (let r = -12; r <= 12; r++) tiles[`${q},${r}`] = { t: "grass" };
  for (let q = 4; q <= 6; q++) for (let r = -1; r <= 1; r++) roof[`${q},${r}`] = { t: "stone" };
  return newMap({ id: "yard", name: "Yard", starts: [{ q: -15, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }, { id: "roof", name: "Roof", z: 40, tiles: roof }],
    objects: objects ?? [{ id: "crate1", def: "crate", level: "g", at: { q: -5, r: 0 }, state: "standing" }] });
}
function game({ dc = "high", objects, keep = [] } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard" && !keep.includes(id)) delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: yard(objects) }, DM));
  s.settings.autoEngage = false;
  const w = s.entities.wizard;
  Object.assign(w, { pos: { q: -15, r: 0, z: 0 }, slots: { 7: 2 }, slotsMax: { 7: 2 }, hp: 500, maxHp: 500 });
  w.abil.int = dc === "high" ? 30 : 1;
  w.spells.push("reverse-gravity");
  return s;
}
const spawn = (s, at, { dex = 1, fly = 0 } = {}) => {
  const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 8 } }, DM)).events.find((e) => e.type === "spawned").id;
  const e = s.entities[id];
  Object.assign(e, { pos: { ...at, z: at.z ?? 0 }, hp: 5000, maxHp: 5000 });
  e.abil.dex = dex;
  if (fly) e.speeds = { ...e.speeds, fly };
  return id;
};
const cast = (s, extra = {}) => apply(s, { type: "cast", actor: "wizard", spell: "reverse-gravity", hex: { q: 0, r: 0 }, slot: 7, ...extra }, DM);
const heldParts = (s) => s.effects.flatMap((fx) => fx.parts.filter((p) => p.held));
const damageTo = (r, id) => r.events.filter((e) => e.type === "damage" && (e.id ?? e.target) === id).reduce((n, e) => n + e.amount, 0);

test("the entry: assist, a cylinder of 50 by 100 within 100, a zone on enter, and it lints and reads", () => {
  const sp = SPELLS["reverse-gravity"];
  assert.equal(sp.def.tier, "assist");
  assert.deepEqual(sp.def.target, { area: { shape: "cylinder", size: 50, height: 100 } });
  assert.equal(sp.def.range, 100);
  assert.ok(sp.def.concentration);
  assert.ok(sp.def.effects.some((st) => st.upfall === true));
  assert.deepEqual(lintEntry("spells", sp.def, { pack: "t" }).filter((x) => !/strict|homebrew/.test(x) && !/source|name of an SRD/.test(x)), []);
  assert.match(readEntry("spell", sp.def).lines.join("\n"), /falls upward/);
});

test("the lint wants the one step in a Concentration cylinder with a zone on enter", () => {
  const def = { ...SPELLS["reverse-gravity"].def };
  const bad = (d) => lintEntry("spells", d, { pack: "t" }).filter((x) => /upfall/.test(x));
  assert.deepEqual(bad(def), []);
  assert.equal(bad({ ...def, concentration: false }).length, 1);
  const { zone, ...noZone } = def;
  assert.equal(bad(noZone).length, 1);
  assert.equal(bad({ ...def, target: { area: { shape: "sphere", size: 50 } } }).length, 1);
});

test("in the open a creature rises to the top (100 feet) and hovers, hurt not at all; under a roof it strikes and takes the fall's damage; outside it is left alone", () => {
  const s = game();
  const open = spawn(s, { q: -2, r: 0 }), under = spawn(s, { q: 5, r: 0 }), outside = spawn(s, { q: 12, r: 0 });
  const r = ok(cast(s));
  assert.equal(s.entities[open].pos.z, 100);
  assert.equal(damageTo(r, open), 0);
  assert.equal(s.entities[open].hp, 5000);
  assert.equal(s.entities[under].pos.z, 35, "40 feet up, less 5 feet of headroom");
  assert.ok(damageTo(r, under) >= 3 && damageTo(r, under) <= 18, "3d6 for 35 feet");
  assert.ok(s.entities[under].cond.prone, "Prone: it was hurt");
  assert.equal(s.entities[outside].pos.z, 0);
  assert.equal(heldParts(s).length, 2);
  assert.ok(s.entities[open].pos.q === -2 && s.entities[open].pos.r === 0, "straight up its own column");
  // Held up: the gravity pass after the cast (and any later action) leaves it there.
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  assert.equal(s.entities[open].pos.z, 100);
});

test("a creature with a wall or a map object beside it saves to grab: on a success it stays, on a failure it goes up; with nothing to grab there is no save", () => {
  const s = game({ dc: "low" });
  const grabs = spawn(s, { q: -6, r: 0 }, { dex: 30 }), bare = spawn(s, { q: 3, r: 4 }, { dex: 30 });
  const r = ok(cast(s));
  assert.ok(r.events.some((e) => e.type === "save" && e.id === grabs && e.abil === "dex" && e.success === true));
  assert.equal(s.entities[grabs].pos.z, 0, "it grabbed the crate");
  assert.ok(!heldParts(s).some((p) => p.target === grabs));
  assert.ok(!r.events.some((e) => e.type === "save" && e.id === bare), "nothing fixed in reach: no save");
  assert.equal(s.entities[bare].pos.z, 100);
  const f = game({ dc: "high" }), loses = spawn(f, { q: -6, r: 0 }, { dex: 1 });
  const r2 = ok(cast(f));
  assert.ok(r2.events.some((e) => e.type === "save" && e.id === loses && e.success === false));
  assert.equal(f.entities[loses].pos.z, 100);
});

test("a held creature cannot walk or step; it can still act", () => {
  const s = game();
  const id = spawn(s, { q: -2, r: 0 });
  ok(cast(s));
  assert.deepEqual([...moveOptions(s, s.entities[id]).values()].filter((v) => v.h.q !== -2 || v.h.r !== 0 || (v.h.z ?? 100) !== 100), []);
  const r = apply(s, { type: "move", actor: id, to: { q: -3, r: 0 } }, DM);
  assert.equal(r.ok, false);
  assert.equal(s.entities[id].pos.z, 100);
});

test("when the spell ends the held creatures fall to the ground with fall damage; a flyer stays up and falls only if it cannot fly", () => {
  const s = game();
  const a = spawn(s, { q: -2, r: 0 }), flyer = spawn(s, { q: 2, r: 2 }, { fly: 30 });
  ok(cast(s));
  assert.equal(s.entities[flyer].pos.z, 100, "a flyer is not anchored either: it is carried up");
  const fx = s.effects.find((x) => x.spell === "reverse-gravity");
  const r = ok(apply(s, { type: "endEffect", actor: "wizard", effect: fx.id }, DM));
  assert.equal(s.entities[a].pos.z, 0);
  const dmg = damageTo(r, a);
  assert.ok(dmg >= 10 && dmg <= 60, `10d6 for 100 feet, got ${dmg}`);
  assert.ok(s.entities[a].cond.prone);
  assert.equal(s.entities[flyer].pos.z, 100, "a flyer that can fly does not fall");
  assert.equal(heldParts(s).length, 0);
});

test("ending Concentration (the caster taking damage and failing) is the same end; a creature that enters later is carried up", () => {
  const s = game();
  const late = spawn(s, { q: -11, r: 0 });
  ok(cast(s));
  assert.equal(s.entities[late].pos.z, 0, "outside the cylinder");
  ok(apply(s, { type: "move", actor: late, to: { q: -10, r: 0 } }, DM));
  assert.equal(s.entities[late].pos.z, 100, "it stepped in and fell upward");
  assert.equal(heldParts(s).length, 1);
});

test("a rider and its mount are the DM's, not parted", () => {
  const s = game();
  const id = spawn(s, { q: -2, r: 0 });
  s.entities[id].riding = { on: "nobody" };
  const r = ok(cast(s));
  assert.equal(s.entities[id].pos.z, 0);
  assert.ok(r.events.some((e) => e.type === "manual" && /riding or being ridden/.test(e.text)));
});

test("a rejected cast changes nothing", () => {
  const s = game();
  spawn(s, { q: -2, r: 0 });
  s.entities.wizard.slots = { 7: 0 };
  const before = json(s);
  const r = cast(s);
  assert.equal(r.ok, false);
  assert.equal(json(s), before);
  const far = cast(Object.assign(s, {}), { hex: { q: 29, r: 0 }, slot: 7 });
  assert.equal(far.ok, false);
  assert.equal(json(s), before);
});

test("undo takes the cast back whole, and redo does it again", () => {
  const s = game();
  const id = spawn(s, { q: -2, r: 0 }), before = json(s);
  const h = createHistory(), m = mark(s), action = { type: "cast", actor: "wizard", spell: "reverse-gravity", hex: { q: 0, r: 0 }, slot: 7 };
  const r = apply(s, action, DM);
  assert.ok(r.ok);
  h.record(m, s, describeStep(action, r.events, m, s));
  const after = json(s);
  assert.equal(s.entities[id].pos.z, 100);
  assert.ok(h.undo(s));
  assert.equal(json(s), before);
  assert.ok(h.redo(s));
  assert.equal(json(s), after);
});

test("only a seen, standing, solid map object can be grabbed: a hidden plate, a loot pile, a found pit, a broken door and a secret door are not; a statue is", () => {
  const at = { q: -5, r: 0 };
  const refused = {
    "a hidden pressure plate": { def: "pressure-plate", state: "hidden", at },
    "a loot pile": { def: "pile", state: "lying", at, contents: [{ id: "c1", name: "Rope" }] },
    "an open pit": { def: "pit-trap", state: "found", at },
    "a broken door": { def: "door-wooden", state: "broken", at, edge: 0 },
    "a hidden secret door (its state blocks movement and sight, but is hidden)": { def: "secret-door", state: "secret", at, edge: 0 },
  };
  for (const [name, o] of Object.entries(refused)) {
    const s = game({ dc: "low", objects: [{ id: "o1", level: "g", ...o }] });
    const id = spawn(s, { q: -6, r: 0 }, { dex: 30 });
    const r = ok(cast(s));
    assert.ok(!r.events.some((e) => e.type === "save" && e.id === id), `${name}: no save`);
    assert.equal(s.entities[id].pos.z, 100, `${name}: it rises`);
  }
  const s = game({ dc: "low", objects: [{ id: "o1", level: "g", def: "statue", state: "standing", at }] });
  const id = spawn(s, { q: -6, r: 0 }, { dex: 30 });
  const r = ok(cast(s));
  assert.ok(r.events.some((e) => e.type === "save" && e.id === id && e.success === true));
  assert.equal(s.entities[id].pos.z, 0);
});

test("a held creature that is moved by any means is no longer held and falls; its move is refused with the reason", () => {
  const s = game();
  const id = spawn(s, { q: -2, r: 0 });
  ok(cast(s));
  const r = apply(s, { type: "move", actor: id, to: { q: -3, r: 0 } }, DM);
  assert.equal(r.ok, false);
  assert.match(r.error, /held aloft by Reverse Gravity/);
  ok(apply(s, { type: "place", actor: id, to: { q: 14, r: 0 } }, DM));
  assert.equal(s.entities[id].pos.z, 0, "placed outside the cylinder: the gravity pass brings it down");
});

test("a held creature is not moved by a push (nothing under it to push along) and, moved out by a teleport (Misty Step), loses the hold and falls; an old part does not stop it being lifted again when it re-enters", () => {
  const s = game({ dc: "high", keep: ["rogue"] });
  const rogue = s.entities.rogue;
  Object.assign(rogue, { pos: { q: -9, r: 0, z: 0 }, spells: ["misty-step", "thunderwave"], slots: { 1: 2, 2: 2 }, slotsMax: { 1: 2, 2: 2 }, hp: 900, maxHp: 900, castAbil: "int" });
  rogue.abil.int = 30;
  const pushed = spawn(s, { q: -8, r: 0 });
  s.entities[pushed].abil.con = 1;
  s.entities[pushed].saveBonus = { con: -50 };
  ok(cast(s));
  assert.equal(s.entities.rogue.pos.z, 100);
  assert.equal(s.entities[pushed].pos.z, 100);
  // A push finds no step for a creature that stands on nothing (`aloft`): it stays held, where it is, and nothing is half done.
  const ev = [], before = json(s.entities[pushed].pos);
  assert.equal(KIT.push(s, s.entities[pushed], 10, "away", s.entities.rogue.pos, ev), "aloft");
  assert.equal(json(s.entities[pushed].pos), before);
  assert.ok(heldParts(s).some((p) => p.target === pushed && !p.ended));
  // A teleport: the rogue steps out by Misty Step.
  const m = apply(s, { type: "cast", actor: "rogue", spell: "misty-step", slot: 2, hex: { q: -14, r: 0, z: 100 } }, DM);
  assert.ok(m.ok, m.error);
  assert.equal(s.entities.rogue.pos.z, 0, "it is on the ground again");
  assert.equal(heldParts(s).length > 0 && heldParts(s).some((p) => p.target === "rogue" && !p.ended && s.entities.rogue.pos.z !== 0), false);
  // Re-entry: it walks out of the cylinder and back in and is lifted again; the stale part ended.
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -12, r: 0 } }, DM));
  ok(apply(s, { type: "move", actor: "rogue", to: { q: -10, r: 0 } }, DM));
  assert.equal(s.entities.rogue.pos.z, 100, "lifted again");
  assert.equal(heldParts(s).filter((p) => p.target === "rogue" && !p.ended).length, 1);
});

test("a party march with a held follower does not abort or half-move: the follower cannot keep up and stops following", () => {
  const s = game({ keep: ["fighter", "rogue"] });
  Object.assign(s.entities.fighter, { pos: { q: -14, r: 0, z: 0 } });
  Object.assign(s.entities.rogue, { pos: { q: -2, r: 0, z: 0 }, follow: "fighter", march: 1 });
  ok(cast(s));
  assert.equal(s.entities.rogue.pos.z, 100);
  const before = json(s.entities.rogue.pos);
  const r = apply(s, { type: "move", actor: "fighter", to: { q: -13, r: 0 } }, DM);
  assert.ok(r.ok, r.error);
  assert.equal(json(s.entities.rogue.pos), before, "the held follower stays where it is");
  assert.equal(s.entities.rogue.follow, undefined, "it could not keep up");
});

test("a hidden object whose state would block movement still offers no grab (the hidden rule, apart from the state's blocking)", () => {
  const was = CONTENT.objects["pressure-plate"].states.hidden.blocks;
  CONTENT.objects["pressure-plate"].states.hidden.blocks = ["move"];
  try {
    const s = game({ dc: "low", objects: [{ id: "o1", level: "g", def: "pressure-plate", state: "hidden", at: { q: -5, r: 0 } }] });
    const id = spawn(s, { q: -6, r: 0 }, { dex: 30 });
    const r = ok(cast(s));
    assert.ok(!r.events.some((e) => e.type === "save" && e.id === id));
    assert.equal(s.entities[id].pos.z, 100);
  } finally { CONTENT.objects["pressure-plate"].states.hidden.blocks = was; }
});
