// #1048, part 1: a `damage.taken` modifier that knows what dealt the damage. `when: ['attack.weapon']` (the older Blade Ward: Resistance to what weapon attacks deal) and
// `when: ['attack.nonmagical']` (Investiture of Stone: Resistance to what nonmagical attacks deal). Damage with no known source (the DM's, a fall, a trap) is judged by neither.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const A = { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 14 };
const DRUID = { name: "Ven", class: "druid", level: 1, abilities: { str: 10, dex: 14, con: 14, int: 12, wis: 16, cha: 10 }, skills: ["nature", "perception"], choices: { "primal-order": "warden" }, armour: "leather-armor", weapons: ["quarterstaff", "club"], spells: ["shillelagh"] };
const FIGHTER = { name: "Fi", class: "fighter", level: 3, subclass: "champion", abilities: A, skills: ["athletics", "perception"], armour: "chain-mail", weapons: ["longsword"] };
const BPS = ["bludgeoning", "piercing", "slashing"];
const wear = (e, when, types = BPS) => { e.feats = [...(e.feats ?? []), { name: "Probe ward", modifiers: [{ on: "damage.taken", op: "resist", types, when }] }]; };

// The hero beside a goblin that cannot be missed and will not die; its turn. `prep(hero, foe)` sets the scene.
function field(seed, prep) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(FIGHTER).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  const foe = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 } }, DM)).events[0].id;
  Object.assign(s.entities[foe], { hp: 900, maxHp: 900, ac: 1, resist: [], immune: [], vuln: [] });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 8 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  prep?.(s.entities.hero, s.entities[foe], s);
  return { s, foe };
}
// The damage notes of a hit by the hero's longsword (a miss is tried again with another seed).
function swing(prep, how = { type: "attack", actor: "hero", attack: "longsword" }) {
  for (let seed = 1; seed < 40; seed++) {
    const { s, foe } = field(seed, prep);
    const r = ok(apply(s, { ...how, target: foe }, DM));
    if (!r.events.find((e) => e.type === "attack")?.hit) continue;
    return r.events.filter((e) => e.type === "damage").map((d) => ({ type: d.dtype, note: d.note }));
  }
  assert.fail("no hit in 40 seeds");
}

test("attack.weapon: a weapon's damage is resisted, an Unarmed Strike's is not", () => {
  const w = (_h, foe) => wear(foe, ["attack.weapon"]);
  assert.deepEqual(swing(w), [{ type: "slashing", note: "resisted" }]);
  assert.deepEqual(swing(w, { type: "attack", actor: "hero", attack: "unarmed-strike" }), [{ type: "bludgeoning", note: undefined }]);
});

test("attack.nonmagical: a plain weapon is resisted, a magic weapon is not", () => {
  const w = (_h, foe) => wear(foe, ["attack.nonmagical"]);
  assert.deepEqual(swing(w), [{ type: "slashing", note: "resisted" }]);
  assert.deepEqual(swing((h, foe) => { w(h, foe); for (const a of h.attacks) if (a.weapon === "longsword") a.magic = true; }), [{ type: "slashing", note: undefined }], "a magic Longsword");
});

test("a modifier with no tag resists every source; one asking for a source never applies to damage with none (the DM's)", () => {
  const { s, foe } = field(1, (_h, f) => { wear(f, ["attack.weapon"]); wear(f, ["attack.nonmagical"], ["force"]); });
  const r = ok(apply(s, { type: "harm", actor: foe, amount: 10, dtype: "slashing" }, DM));
  assert.equal(r.events.find((e) => e.type === "damage").note, undefined);
  const { s: s2, foe: f2 } = field(1, (_h, f) => wear(f, undefined));
  assert.equal(ok(apply(s2, { type: "harm", actor: f2, amount: 10, dtype: "slashing" }, DM)).events.find((e) => e.type === "damage").note, "resisted", "no tag: every source");
});

test("the linter takes the tag on a damage.taken modifier, and the reader says what it means", async () => {
  const { TAGS } = await import("../src/content/schema.js");
  const { TAG_WORDS, JUDGED_ON } = await import("../src/content/reader.js");
  assert.ok(TAGS.includes("attack.nonmagical"));
  assert.match(TAG_WORDS["attack.nonmagical"], /not magical/);
  assert.deepEqual(JUDGED_ON["damage.taken"].filter((x) => x.startsWith("attack.")), ["attack.weapon", "attack.nonmagical"]);
});

// A hit by the hero with `attack` after `cast` (a real spell cast), on a goblin that resists B/P/S from nonmagical attacks.
function castThenSwing(sheet, spell, weapon, attack, extra = {}) {
  for (let seed = 1; seed < 40; seed++) {
    const s = newGame(seed);
    for (const id of Object.keys(s.entities)) delete s.entities[id];
    for (const tl of Object.values(s.map.levels[0].tiles)) tl.t = "grass";
    s.settings.autoEngage = false;
    const hero = s.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
    if (spell === "magic-weapon") { hero.spells.push("magic-weapon"); hero.slots = { 2: 2 }; hero.slotsMax = { 2: 2 }; }
    const foe = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 } }, DM)).events[0].id;
    Object.assign(s.entities[foe], { hp: 900, maxHp: 900, ac: 1, resist: [], immune: [], vuln: [] });
    wear(s.entities[foe], ["attack.nonmagical"]);
    ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
    for (let i = 0; i < 8 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
    if (spell) ok(apply(s, { type: "cast", actor: "hero", spell, weapon, ...extra }, DM));
    const r = ok(apply(s, { type: "attack", actor: "hero", target: foe, attack }, DM));
    if (!r.events.find((e) => e.type === "attack")?.hit) continue;
    return r.events.filter((e) => e.type === "damage").map((d) => ({ type: d.dtype, note: d.note }));
  }
  assert.fail("no hit");
}

test("a Shillelagh hit is magical (the spell changes the weapon): attack.nonmagical Resistance does not apply; a plain quarterstaff is resisted", () => {
  assert.deepEqual(castThenSwing(DRUID, null, null, "quarterstaff-two-handed"), [{ type: "bludgeoning", note: "resisted" }], "no spell: nonmagical");
  const hit = castThenSwing(DRUID, "shillelagh", "quarterstaff", "quarterstaff-two-handed");
  assert.equal(hit[0].note, undefined, "Shillelagh: not resisted");
});

test("a Magic Weapon hit is magical; Resistance from nonmagical attacks does not apply", () => {
  const FI = { ...FIGHTER, level: 3 };
  assert.equal(castThenSwing(FI, "magic-weapon", "longsword", "longsword", { target: "hero" })[0].note, undefined);
});
