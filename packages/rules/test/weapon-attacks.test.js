// Weapon attacks on a table's figures (#2208; docs/specs/model-packs.md, "Weapon attacks"): the `attack` event says the weapon and how it is used, a viewer is told a foe's only where the attack's name already
// does, a pack's `attacks`, `moves`, `phone` and `phoneItem` reach each viewer's sheet, and a figure that lacks a move plays the closest one it has. The packs here are invented.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { ATTACK_MOVES, PHONE_ITEM, fliesOf, lintManifest, moveFor, packReport, sheetOf, strikeOf, weaponNamed, withHashes } from "../src/modelpack.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const ABIL = { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 };
const sheet = (weapons) => ({ name: "Brenna", class: "fighter", level: 5, subclass: "champion", abilities: ABIL, skills: ["athletics", "perception"], choices: { "fighting-style": "defense" }, weapons });
function field(weapons, { side = "party" } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "m1" && id !== "fighter") delete s.entities[id];
  s.settings.autoEngage = false;
  const sh = sheet(weapons);
  s.entities.hero = makeEntity(derive(sh).record, { id: "hero", kind: side === "party" ? "pc" : "npc", side, pos: { q: 0, r: 0, z: 0 }, owner: "pat", ownerName: "pat" });
  Object.assign(s.entities.hero, { sheet: sh, hands: [weapons[0]] });
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  return s;
}
// The attack event of one of the hero's attacks, made on its turn in a fight (the hands as given).
function swing(weapons, attack, hands = [attack.replace(/-(two-handed|thrown)$/, "")], opts) {
  const s = field(weapons, opts);
  const target = opts?.side === "foe" ? "fighter" : "m1";
  if (target === "fighter") ok(apply(s, { type: "place", actor: "fighter", to: { q: 0, r: 1 } }, DM));
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 6 }, DM));
  for (let i = 0; i < 20 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  s.entities.hero.hands = hands;
  const r = ok(apply(s, { type: "attack", actor: "hero", target, attack }, DM));
  return { s, ev: r.events.find((e) => e.type === "attack") };
}
const said = (e) => ({ weapon: e.weapon, use: e.use });

test("the attack event says the weapon's id and how it was used: one hand, two, thrown, and unarmed", () => {
  const W = ["longsword", "javelin", "greatsword", "dart"];
  assert.deepEqual(said(swing(W, "longsword").ev), { weapon: "longsword", use: "one" });
  assert.deepEqual(said(swing(W, "longsword-two-handed").ev), { weapon: "longsword", use: "two" });
  assert.deepEqual(said(swing(W, "javelin-thrown").ev), { weapon: "javelin", use: "thrown" });
  assert.deepEqual(said(swing(W, "greatsword").ev), { weapon: "greatsword", use: "two" });
  assert.deepEqual(said(swing(W, "dart").ev), { weapon: "dart", use: "thrown" });
  assert.deepEqual(said(swing(W, "unarmed-strike", []).ev), { weapon: "unarmed-strike", use: "one" });
});

// A player's copy of one event of an attacker whose record they do not hold, and of one whose record they do.
const told = (s, ev) => viewEvents([ev], s, PAT)[0];

test("a player is told a foe's weapon only where the attack's name already says it", () => {
  const { s, ev } = swing(["longsword"], "longsword", ["longsword"], { side: "foe" });
  assert.deepEqual(said(told(s, ev)), { weapon: "longsword", use: "one" }, "a plain Longsword says it");
  for (const name of ["Longsword +1", "Longsword (two hands)", "Flame Tongue Longsword"]) assert.equal(told(s, { ...ev, name }).weapon, "longsword", name);
  for (const [name, weapon] of [["Sun Blade", "longsword"], ["Greatclub of Ages", "club"], ["Widow's Kiss", "dagger"], ["Longsword", "hb-mine-glass-sword"]]) {
    const x = told(s, { ...ev, name, weapon });
    assert.ok(x && !("weapon" in x) && !("use" in x), `${name} (${weapon}) keeps its id`);
    assert.equal(x.name, name);
  }
  assert.equal(told(s, { ...ev, name: "Unarmed Strike", weapon: "unarmed-strike" }).weapon, "unarmed-strike");
  assert.equal(told(s, { ...ev, name: "Sun Blade", weapon: "longsword" }).hit, ev.hit, "the rest of the event is as before");
  assert.equal(viewEvents([{ ...ev, name: "Sun Blade" }], s, DM)[0].weapon, "longsword", "the DM is told");
});

test("the party's own attack is sent whole, so a magic weapon plays its move", () => {
  const { s, ev } = swing(["longsword"], "longsword");
  assert.equal(told(s, { ...ev, name: "Sun Blade" }).weapon, "longsword");
});

// ---- the pack ----
const H = (c) => c.repeat(64);
const MANIFEST = (more = {}) => ({
  format: "hextable-models", v: 1, id: "invented", name: "Invented", version: 1,
  rigs: { extra: "extra.glb" }, models: { hero: { file: "hero.glb", moves: "extra", phone: { attack: "Slash" }, attacks: { mace: "Smash" } }, blade: { file: "blade.glb" }, small: { file: "small.glb" } },
  byId: { "test-hero": "hero" }, byItem: { longsword: "blade" }, phoneItem: "small",
  attacks: { longsword: { one: "Slash", two: "BigSlash" }, mace: "Flail", "unarmed-strike": "Punch", "hb-secret-glass-sword": "Stab", "not-a-weapon": "Stab" }, ...more,
});
const HASH = { "hero.glb": H("a"), "blade.glb": H("b"), "small.glb": H("c"), "extra.glb": H("d") };
const hashed = (m) => withHashes(m, (f) => HASH[f] ?? null);
const creature = (id, side, weapons) => ({ id, side, kind: side === "party" ? "pc" : "npc", tpl: "test-hero", hands: [], attacks: weapons.map((w) => ({ id: w, weapon: w })) });

test("the new keys are linted", () => {
  assert.deepEqual(lintManifest(MANIFEST()).problems, []);
  for (const [more, re] of [
    [{ attacks: { mace: { two: "Smash" } } }, /"mace" must be a clip name/], [{ attacks: { mace: { one: "Smash", left: "x" } } }, /must be a clip name/], [{ attacks: { "No Good": "Smash" } }, /not a weapon's id/],
    [{ attacks: [] }, /must be an object/], [{ attacks: Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`w-${i}`, "Slash"])) }, /at most 200/], [{ phoneItem: "nothing" }, /phoneItem/],
    [{ models: { hero: { file: "hero.glb", moves: "nothing" } }, byId: {}, byItem: {}, phoneItem: undefined }, /"moves" names/],
    [{ models: { hero: { file: "hero.glb", phone: { attack: "Slash", idle: "x" } } }, byId: {}, byItem: {}, phoneItem: undefined }, /"phone" must be/],
  ]) {
    const m = MANIFEST(more); if (m.phoneItem === undefined) delete m.phoneItem;
    assert.match(lintManifest(m).problems.join(" "), re);
  }
});

test("a pack without the new keys makes the sheet it always made", () => {
  const m = MANIFEST(); delete m.attacks; delete m.phoneItem; delete m.models.hero.moves; delete m.models.hero.phone; delete m.models.hero.attacks;
  const view = { entities: { a: creature("a", "party", ["longsword"]) } };
  assert.equal(JSON.stringify(sheetOf(hashed(m), view)), JSON.stringify({
    models: [{ ref: H("a"), scale: 1, turn: 0, height: 0, clips: {}, speeds: {}, rig: null }, { ref: H("b"), scale: 1, turn: 0, height: 0, clips: {}, speeds: {}, rig: null }],
    rigs: [], by: { a: 0 }, objects: {}, items: { longsword: 1 },
  }));
});

test("the sheet: the model's lines win over the pack's, the moves file is a rig, the phone's weapon is items['*'], and a homebrew line is told only to who carries it", () => {
  const view = { entities: { a: creature("a", "party", ["longsword"]), foe: creature("foe", "foe", ["hb-secret-glass-sword"]) } };
  const s = sheetOf(hashed(MANIFEST()), view);
  const hero = s.models[s.by.a];
  assert.deepEqual(hero.attacks, { longsword: { one: "Slash", two: "BigSlash" }, mace: "Smash", "unarmed-strike": "Punch" });
  assert.equal(s.rigs[hero.moves], H("d"));
  assert.deepEqual(hero.phone, { attack: "Slash" });
  assert.equal(s.models[s.items[PHONE_ITEM]].ref, H("c"));
  assert.ok(!JSON.stringify(s).includes("secret"), "a foe's homebrew weapon is not named");
  assert.equal(sheetOf(hashed(MANIFEST()), view, () => null, { foes: true }).models[0].attacks["hb-secret-glass-sword"], "Stab", "the DM's own screen has every line");
  const carried = sheetOf(hashed(MANIFEST()), { entities: { a: creature("a", "party", ["hb-secret-glass-sword"]) } });
  assert.equal(carried.models[0].attacks["hb-secret-glass-sword"], "Stab", "the party's own weapon has its line");
  assert.equal(sheetOf(hashed(MANIFEST()), { entities: { foe: creature("foe", "foe", ["longsword"]) } }).items, undefined, "no phone weapon for a foe's sake");
});

test("a moves file that fails leaves its model without it, and a phone weapon that fails is dropped", () => {
  const good = { ok: true, problems: [], heavy: [], stats: { clipNames: [] } }, bad = { ok: false, problems: ["No."], heavy: [], stats: { clipNames: [] } };
  const r = packReport(MANIFEST(), new Map([["hero.glb", good], ["blade.glb", good], ["small.glb", bad], ["extra.glb", bad]]));
  assert.deepEqual(r.kept, ["hero", "blade"]);
  assert.equal(r.manifest.models.hero.moves, undefined);
  assert.equal(r.manifest.phoneItem, undefined);
  assert.deepEqual(r.noMoves.map((x) => x.id), ["hero"]);
  assert.equal(packReport(MANIFEST(), new Map([["hero.glb", good], ["blade.glb", good], ["small.glb", good], ["extra.glb", good]])).noMoves, undefined);
});

test("the closest move: read across until the figure has one, else its attack clip", () => {
  assert.equal(Object.keys(ATTACK_MOVES).length, 23);
  const has = (...l) => (c) => l.includes(c);
  assert.equal(moveFor("Blowgun", has("Blowgun", "Throw")), "Blowgun");
  assert.equal(moveFor("Blowgun", has("Throw", "HandCrossbow")), "HandCrossbow");
  assert.equal(moveFor("ThrowSpear", has("Thrust", "Slash")), "Thrust");
  assert.equal(moveFor("Smash", has("Slash")), "Slash");
  assert.equal(moveFor("Smash", has("Attack")), null);
  assert.equal(moveFor("Wiggle", has("Slash")), null);
});

test("what an attack plays: the weapon's line, the closest move, a stat block's weapon by its name, one attack on a phone", () => {
  const def = { attacks: { longsword: { one: "Slash", two: "BigSlash" }, shortbow: "Bow", javelin: { one: "Thrust", thrown: "ThrowSpear" }, "unarmed-strike": "Punch" }, phone: { attack: "Slash" } };
  const has = (c) => ["Slash", "BigSlash", "Bow", "Thrust", "Throw", "Punch"].includes(c);
  const play = (ev, o) => strikeOf(def, ev, { has, ...o });
  assert.deepEqual(play({ weapon: "longsword", use: "two" }), { clip: "BigSlash" });
  assert.deepEqual(play({ weapon: "longsword", use: "thrown" }), { clip: "Slash" }, "a missing use is one hand's");
  assert.deepEqual(play({ weapon: "javelin", use: "thrown" }, { far: true }), { clip: "Throw" });
  assert.deepEqual(play({ name: "Shortbow" }, { far: true }), { clip: "Bow" });
  assert.deepEqual(play({ name: "Javelin" }, { far: true }), { clip: "Throw" });
  assert.deepEqual(play({ name: "Bite" }, { far: true }), { beat: "shoot" }, "no weapon: as before");
  assert.deepEqual(play({ weapon: "whip", use: "one" }), { beat: "attack" }, "no line: as before");
  assert.deepEqual(strikeOf({ attacks: { whip: "Whip" } }, { weapon: "whip" }, { has: () => false }), { beat: "attack" });
  for (const ev of [{ weapon: "shortbow" }, { name: "Bite" }]) assert.deepEqual(play(ev, { phone: true }), { clip: "Slash" });
  assert.deepEqual(strikeOf({ attacks: {} }, {}, { phone: true, has }), { beat: "attack" });
  assert.deepEqual(strikeOf({ clips: {} }, { weapon: "shortbow" }, { phone: true, far: true, has }), { beat: "shoot" }, "a model with none of the new keys plays as it did");
  assert.deepEqual(weaponNamed("Longsword (two hands)"), { weapon: "longsword", use: "two" });
  assert.equal(weaponNamed("Claw"), null);
});

// #2424: a phone played `phone.attack` (or `attack`) for a crossbow too, so nothing was drawn back or let fly and the number came early.
test("on a phone an attack at a far target is the model's shoot beat, whatever tables it has; the near one is its phone clip", () => {
  const tables = [{ attacks: { "light-crossbow": "Crossbow" } }, { actions: { "light-crossbow": "Crossbow" } }, { phone: { attack: "Jab" } }, { moves: 0 },
    { attacks: { "*": "Crossbow" }, actions: { "light-crossbow": "Crossbow" }, phone: { attack: "Jab" } }];
  const ev = { type: "attack", name: "Light Crossbow" };
  for (const def of tables) {
    assert.deepEqual(strikeOf(def, ev, { phone: true, far: true, has: () => true }), { beat: "shoot" }, JSON.stringify(def));
    assert.deepEqual(strikeOf(def, ev, { phone: true, has: () => true }), def.phone ? { clip: "Jab" } : { beat: "attack" });
  }
  assert.equal(fliesOf(ev, true), "bolt", "and the beat has its projectile");
});
