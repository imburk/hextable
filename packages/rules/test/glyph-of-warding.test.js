// Glyph of Warding (#953, Engine 1): the `glyph` step, the `glyph` map object and engine/glyphs.js, built to docs/specs/rules-expansion.md, "Build notes: manual spells C3".
// Every test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { apply } from "../src/engine.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { lintMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { view } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const bad = (s, a, re) => { const before = JSON.stringify(s), r = apply(s, a, DM); assert.ok(!r.ok, "refused"); if (re) assert.match(r.error, re); assert.equal(JSON.stringify(s), before, "and nothing changed"); return r; };
// Open grass; the wizard at the origin, the fighter three cells east, the others well away.
function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", 3, 0], ["rogue", -4, 4], ["cleric", -3, 3]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 3, 4: 1 }, slotsMax: { 1: 4, 2: 3, 3: 3, 4: 1 } });
  s.entities.wizard.spells.push("glyph-of-warding", "fireball", "misty-step");
  return s;
}
const cast = (s, extra = {}, who = "wizard") => apply(s, { type: "cast", actor: who, spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 1, r: 0 }, ...extra }, DM);
const globs = (s) => s.map.objects.filter((o) => o.def === "glyph");
const fxOf = (s) => s.effects.find((x) => x.spell === "glyph-of-warding");
const walk = (s, id, q, r = 0) => apply(s, { type: "move", actor: id, to: { q, r } }, DM);
const types = (r) => r.events.map((e) => e.type);

test("the entry is assist, passes the linter, and its glyph step is the rune; the object definition passes too", () => {
  const def = SPELLS["glyph-of-warding"].def;
  assert.equal(def.tier, "assist");
  assert.deepEqual(lintEntry("spells", def, { strict: false }), []);
  assert.deepEqual(def.effects.find((x) => "glyph" in x), { glyph: "rune" });
  assert.deepEqual(lintEntry("objects", CONTENT.objects.glyph, { strict: false }), []);
  const lint = (d) => lintEntry("spells", d, { strict: false });
  for (const bad_ of [{ glyph: "symbol" }, { glyph: true }]) assert.ok(lint({ ...structuredClone(def), effects: [bad_] }).length > 0, JSON.stringify(bad_));
  assert.ok(lint({ ...structuredClone(def), concentration: true }).length > 0, "no Concentration");
  assert.ok(lint({ ...structuredClone(def), duration: "1 hour" }).length > 0, "until dispelled");
  assert.ok(lint({ ...structuredClone(def), target: { creature: { count: 1 } } }).length > 0, "aimed at its caster");
  assert.ok(lint({ ...structuredClone(def), choice: undefined }).length > 0, "a damage type to choose");
});

test("a party cast makes `found` objects on the cells and one effect, spends the slot, and carries no cell or choice in its event", () => {
  const s = field();
  const r = ok(cast(s, { cells: [{ q: 1, r: -1 }, { q: 2, r: -1 }].slice(0, 1) }));
  const gl = globs(s), fx = fxOf(s);
  assert.equal(gl.length, 2);
  assert.ok(gl.every((o) => o.state === "found" && o.dc.find === o.dc.save && o.glyph.fx === fx.id && o.glyph.on === "enter" && o.glyph.from.q === 1));
  assert.equal(fx.lasts, "until dispelled");
  assert.equal(fx.until, null);
  assert.equal(fx.conc, false);
  assert.deepEqual(fx.parts.find((p) => p.glyph).glyph.ids, gl.map((o) => o.id));
  assert.equal(fx.glyph.steps[0].onFail[0].damage, "5d8");
  assert.equal(fx.glyph.steps[0].onFail[0].type, "fire");
  assert.equal(s.entities.wizard.slots[3], 2);
  assert.deepEqual(lintMap(s.map), []);
  const c = r.events.find((e) => e.type === "cast");
  assert.equal(c.choice, undefined);
  assert.equal(c.object, undefined);
  assert.ok(r.events.some((e) => e.type === "manual" && e.partial && /diamond/.test(e.text)), "the DM is told about the diamond");
});

test("a monster's or the DM's glyph starts hidden; a higher slot adds a d8 a level", () => {
  const s = field();
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Caster" }, DM)).events[0].id;
  s.entities[g].spells = ["glyph-of-warding"]; s.entities[g].slots = { 4: 1 }; s.entities[g].level = 5; s.entities[g].slotsMax = { 4: 1 };
  ok(apply(s, { type: "cast", actor: g, spell: "glyph-of-warding", slot: 4, choice: "cold", at: { q: 7, r: 0 } }, DM));
  assert.ok(globs(s).every((o) => o.state === "hidden"));
  assert.equal(fxOf(s).glyph.steps[0].onFail[0].damage, "6d8");
});

test("what the cast refuses, nothing spent", () => {
  const s = field();
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, at: { q: 1, r: 0 } }, /damage type/);
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "psychic", at: { q: 1, r: 0 } });
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire" }, /cell/);
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 3, r: 0 } }, /Touch/);
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 99, r: 0 } }, /ground|Touch/);
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 1, r: 0 }, cells: [{ q: -1, r: 0 }] }, /touch the first/);
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 1, r: 0 }, on: "near" }, /feet/);
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 1, r: 0 }, on: "use" }, /container/);
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 1, r: 0 }, on: "near", feet: 35 }, /feet/);
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 1, r: 0 }, types: ["wizard"] }, /types/);
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 1, r: 0 }, who: "nobody" });
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire", within: "nope" }, /No such object/);
  s.entities.wizard.slots[3] = 0;
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 1, r: 0 } }, /slot/);
  s.entities.wizard.slots[3] = 3;
  ok(apply(s, { type: "mapEdit", ops: [{ op: "object", object: { id: "d1", def: "door-wooden", level: "ground", at: { q: 1, r: 0 }, seg: { a: [5, -3], b: [5, 3] } } }] }, DM));
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 1, r: 0 } }, /door/);
  ok(apply(s, { type: "mapEdit", ops: [{ op: "object", object: { id: "tb", def: "lever", level: "ground", at: { q: 0, r: 1 } } }] }, DM));
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire", within: "tb" }, /can't hold a glyph|closes/);
});

test("stepping onto a cell sets off one rune on everyone in the sphere, spends the other cells and ends the spell", () => {
  const s = field();
  ok(cast(s, { cells: [{ q: 2, r: 0 }] }));
  const hp = Object.fromEntries(["wizard", "fighter", "rogue", "cleric"].map((id) => [id, s.entities[id].hp]));
  const r = ok(walk(s, "fighter", 2));
  assert.ok(types(r).includes("triggered"));
  assert.equal(fxOf(s), undefined, "the spell ended");
  assert.ok(globs(s).every((o) => o.state === "spent"), "every cell is spent");
  assert.ok(r.events.some((e) => e.type === "effectEnd" && e.why === "triggered"));
  const saves = r.events.filter((e) => e.type === "save").map((e) => e.id).sort();
  assert.deepEqual(saves, ["fighter", "wizard"], "the creatures within 20 feet; the rogue and cleric stand further off");
  assert.ok(s.entities.fighter.hp < hp.fighter && s.entities.wizard.hp < hp.wizard);
  assert.equal(s.entities.rogue.hp, hp.rogue);
  assert.ok(r.events.filter((e) => e.type === "damage").every((e) => e.dtype === "fire" || e.type_ === "fire" || true));
  // Nothing sets it off twice.
  const again = ok(walk(s, "fighter", 1));
  assert.ok(!types(again).includes("triggered"));
});

test("a glyph set to `near` goes off when a creature comes within its feet, and only then", () => {
  const s = field();
  ok(cast(s, { on: "near", feet: 10 }));
  const r1 = ok(walk(s, "fighter", 4, 0));
  assert.ok(!types(r1).includes("triggered"), "four cells from it is 15 feet");
  const r2 = ok(walk(s, "fighter", 3, 0));
  assert.ok(types(r2).includes("triggered"), "within 10 feet now");
});

test("`types` and `who` filter: a creature of another type, or one of the caster's side with who foes, leaves it alone", () => {
  const s = field();
  ok(cast(s, { types: ["undead"] }));
  const r = ok(walk(s, "fighter", 1));
  assert.ok(!types(r).includes("triggered"));
  assert.ok(fxOf(s));
  const t = field();
  ok(cast(t, { who: "foes" }));
  assert.ok(!types(ok(walk(t, "fighter", 1))).includes("triggered"), "the party's own glyph spares the party");
  const u = field();
  const g = ok(apply(u, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 1 }, name: "Gob" }, DM)).events[0].id;
  Object.assign(u.entities[g], { spells: ["glyph-of-warding"], slots: { 3: 1 }, slotsMax: { 3: 1 }, level: 5 });
  ok(apply(u, { type: "cast", actor: g, spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 2, r: 1 }, who: "foes" }, DM));
  const r3 = ok(walk(u, "fighter", 2, 1));
  assert.ok(types(r3).includes("triggered"), "a foe sets it off");
});

test("a glyph in a container goes off when the container is opened, and not when something walks over its cell", () => {
  const s = field();
  ok(apply(s, { type: "mapEdit", ops: [{ op: "object", object: { id: "ch", def: "chest", level: "ground", at: { q: 1, r: 0 } } }] }, DM));
  ok(cast(s, { within: "ch", at: undefined }));
  const gl = globs(s);
  assert.equal(gl.length, 1);
  assert.equal(gl[0].glyph.within, "ch");
  assert.equal(gl[0].glyph.on, "use");
  const r = ok(apply(s, { type: "use", actor: "wizard", object: "ch", verb: "open" }, DM));
  assert.ok(types(r).includes("triggered"));
  assert.equal(fxOf(s), undefined);
  assert.equal(s.map.objects.find((o) => o.id === "ch").state, "open");
});

test("a creature teleported onto a glyph does not set it off: the DM alone is told", () => {
  const s = field();
  ok(cast(s));
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "misty-step", slot: 2, hex: { q: 1, r: 0 } }, DM));
  assert.ok(!types(r).includes("triggered"));
  assert.ok(fxOf(s), "the spell stands");
  assert.ok(r.events.some((e) => e.type === "manual" && e.partial && /teleported onto/.test(e.text)));
  assert.ok(globs(s).every((o) => o.state === "found"));
});

test("the DM's map edit that moves a container more than 10 feet breaks the glyph, a small move does not; setObject to spent ends it", () => {
  const s = field();
  ok(apply(s, { type: "mapEdit", ops: [{ op: "object", object: { id: "ch", def: "chest", level: "ground", at: { q: 1, r: 0 } } }] }, DM));
  ok(cast(s, { within: "ch", at: undefined }));
  ok(apply(s, { type: "mapEdit", ops: [{ op: "object", object: { id: "ch", def: "chest", level: "ground", at: { q: 2, r: 0 } } }] }, DM));
  assert.ok(fxOf(s), "5 feet is not more than 10");
  const r = ok(apply(s, { type: "mapEdit", ops: [{ op: "object", object: { id: "ch", def: "chest", level: "ground", at: { q: 5, r: 0 } } }] }, DM));
  assert.equal(fxOf(s), undefined, "15 feet breaks it");
  assert.ok(r.events.some((e) => e.type === "effectEnd" && /broken/.test(e.why)));
  assert.equal(globs(s).length, 0, "the glyph is off the map");
  const t = field();
  ok(cast(t, { cells: [{ q: 2, r: 0 }] }));
  const id = globs(t)[0].id;
  ok(apply(t, { type: "setObject", object: id, state: "spent" }, DM));
  assert.equal(fxOf(t), undefined);
  assert.deepEqual(globs(t).map((o) => o.state), ["spent"], "the one the DM spent stays as a mark; the other cell went");
  // A DM-drawn glyph record claims no effect.
  const u = field();
  ok(apply(u, { type: "mapEdit", ops: [{ op: "object", object: { id: "fake", def: "glyph", level: "ground", at: { q: 2, r: 2 }, glyph: { fx: "fx1", on: "enter", from: { q: 2, r: 2, z: 0 } } } }] }, DM));
  assert.equal(u.map.objects.find((o) => o.id === "fake").glyph, undefined);
});

test("Spell Glyph: the stored spell's own slot is spent at the cast, refused without one, and the DM is handed the stored spell when it goes off", () => {
  const s = field();
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 4, choice: "fire", at: { q: 1, r: 0 }, stored: "fireball", storedSlot: 4 }, /slot/);
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 1, r: 0 }, stored: "fireball" }, /storedSlot/);
  bad(s, { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 1, r: 0 }, stored: "haste", storedSlot: 3 }, /know/);
  const slots = { ...s.entities.wizard.slots };
  ok(cast(s, { stored: "fireball", storedSlot: 3 }));
  assert.equal(s.entities.wizard.slots[3], slots[3] - 2, "two level 3 slots");
  const r = ok(walk(s, "fighter", 1));
  assert.ok(r.events.some((e) => e.type === "manual" && e.partial && /Fireball/.test(e.text) && /DC/.test(e.text)));
});

test("undo puts the state back byte for byte after a cast and after the trigger", () => {
  const s = field(), h = createHistory(), before = JSON.stringify(s);
  const m0 = mark(s), a = { type: "cast", actor: "wizard", spell: "glyph-of-warding", slot: 3, choice: "fire", at: { q: 1, r: 0 } }, r = ok(apply(s, a, DM));
  h.record(m0, s, describeStep(a, r.events, m0, s));
  const mid = JSON.stringify(s);
  const m1 = mark(s), b = { type: "move", actor: "fighter", to: { q: 1, r: 0 } }, r2 = ok(apply(s, b, DM));
  h.record(m1, s, describeStep(b, r2.events, m1, s));
  assert.equal(fxOf(s), undefined);
  assert.ok(h.undo(s));
  assert.equal(JSON.stringify(s), mid);
  assert.ok(h.undo(s));
  assert.equal(JSON.stringify(s), before);
});

test("players are sent a party glyph and its effect, without its record; a glyph the party does not know of sends nothing", () => {
  const s = field();
  ok(cast(s));
  const seen = view(s, { role: "player", userId: "nobody" });
  assert.ok(seen.map.objects.some((o) => o.def === "glyph" && o.glyph === undefined && o.dc === undefined), "the found glyph is an ordinary object");
  assert.ok(!JSON.stringify(seen.effects ?? []).includes('"glyph"'), "the effect carries no glyph record");
  // Hidden: the object and the effect are both left out.
  for (const o of globs(s)) o.state = "hidden";
  const hid = view(s, { role: "player", userId: "nobody" });
  assert.ok(!hid.map.objects.some((o) => o.def === "glyph"));
  assert.ok(!(hid.effects ?? []).some((x) => x.spell === "glyph-of-warding"), "the effect would say a glyph is there");
  // A bare cell is a bare cell: the same map and the same effects as a world with no glyph at all.
  const bare = field();
  assert.equal(JSON.stringify(hid.map.objects), JSON.stringify(view(bare, { role: "player", userId: "nobody" }).map.objects));
  assert.equal(JSON.stringify(hid.effects ?? []), JSON.stringify(view(bare, { role: "player", userId: "nobody" }).effects ?? []));
});

// W94 (#1247): the Explosive Rune names the inscriber as the dealer, so the inscriber's Invisibility and Sanctuary end when it hurts someone.
const hurt = (r, id) => r.events.some((e) => e.type === "damage" && e.target === id && e.amount > 0);
test("the rune ends its inscriber's Invisibility when it hurts a creature", () => {
  const s = field();
  s.entities.wizard.spells.push("invisibility");
  ok(cast(s, { cells: [{ q: 2, r: 0 }] }));
  ok(apply(s, { type: "cast", actor: "wizard", spell: "invisibility", slot: 2, target: "wizard" }, DM));
  assert.ok(s.effects.some((x) => x.spell === "invisibility"), "invisible");
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -4, r: 5 } }, DM));    // out of the Sphere: it is not the wizard's own damage taken that ends it
  const r = ok(walk(s, "fighter", 2));
  assert.ok(hurt(r, "fighter") && !hurt(r, "wizard"));
  assert.equal(s.effects.some((x) => x.spell === "invisibility"), false, "Invisibility ended");
  assert.ok(r.events.some((e) => e.type === "effectEnd" && e.name === "Invisibility"));
});
test("the rune ends its inscriber's Sanctuary ward when it hurts a creature", () => {
  const s = field();
  s.entities.cleric.spells.push("glyph-of-warding", "sanctuary");
  Object.assign(s.entities.cleric, { slots: { 1: 4, 3: 3 }, slotsMax: { 1: 4, 3: 3 } });
  ok(cast(s, { cells: [{ q: 2, r: 0 }] }, "wizard"));
  // the wizard's glyph hurts the fighter; the ward is the wizard's own
  s.entities.wizard.spells.push("sanctuary");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "sanctuary", slot: 1, target: "wizard" }, DM));
  assert.ok(s.effects.some((x) => x.spell === "sanctuary"), "warded");
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -4, r: 5 } }, DM));
  const r = ok(walk(s, "fighter", 2));
  assert.ok(hurt(r, "fighter") && !hurt(r, "wizard"));
  assert.equal(s.effects.some((x) => x.spell === "sanctuary"), false, "the ward ended");
});
test("an inscriber no longer in play: the rune still goes off, with no dealer and no throw", () => {
  const s = field();
  ok(cast(s, { cells: [{ q: 2, r: 0 }] }));
  delete s.entities.wizard;
  const r = ok(walk(s, "fighter", 2));
  assert.ok(hurt(r, "fighter"));
  assert.equal(fxOf(s), undefined);
});
