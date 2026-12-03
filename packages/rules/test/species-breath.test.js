// Species, job SP4 of docs/specs/species.md: a mode aimed by a target of its own (S5), an action in place of one attack of the Attack action (S6),
// `relentless` that spends its feature's uses (S7) and a modifier value that is the creature's own Speed (S8); on the SRD's Dragonborn and Orc and on an
// invented species ("Cinderkin", pack "ember-folk"). No published species beyond the SRD's nine is used.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive, validate } from "../src/derive.js";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { loadPack, overlayOf, using } from "../src/content/registry.js";
import { lintPack, lintRecord } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { effectsOf } from "../src/durations.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "refused"); if (re) assert.match(r.error, re); return r; };
const A = { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 8 };
const fighter = (level, species, more = {}) => ({ name: "Brann", class: "fighter", level, ...(level >= 3 ? { subclass: "champion" } : {}), abilities: A, skills: ["athletics", "perception"],
  choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"], ...(species ? { species } : {}), ...more });
const feat = (r, id) => r.feats.find((f) => f.id === id);
// A field of grass with the character at the middle and foes where the test puts them.
function field(sheet, foes = [["near", 1, 0]]) {
  const s = newGame(11);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  const id = ok(apply(s, { type: "setSheet", sheet, at: { q: 0, r: 0, z: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  for (const [fid, q, r] of foes) {
    s.entities[fid] = makeEntity(derive(fighter(1, undefined, { name: fid })).record, { id: fid, kind: "npc", side: "foe", pos: { q, r, z: 0 } });
    Object.assign(s.entities[fid], { hp: 200, maxHp: 200 });
  }
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }, DM));
  for (let i = 0; i < 8 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), id);
  return { s, id };
}
const nextTurn = (s, id) => { ok(apply(s, { type: "endTurn", actor: id }, DM)); for (let i = 0; i < 8 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); };
const BW = "species-red-breath-weapon", RED = { id: "dragonborn", lineage: "red" };
const hurt = (r, id) => r.events.filter((e) => e.type === "damage" && e.target === id);

// ---------- S5 and S6: the Breath Weapon ----------
test("the Breath Weapon as the record has it: the DC and the dice baked at the character level, two modes, the Line aimed by its own target", () => {
  assert.deepEqual(validate(fighter(5, RED)), []);
  const r5 = derive(fighter(5, RED)).record, bw = feat(r5, BW);
  assert.deepEqual(lintRecord(r5, { spells: SPELLS }), []);
  assert.equal(bw.tier, "auto");
  assert.deepEqual(bw.uses, { max: 3, recharge: "long" });
  assert.equal(bw.action.inAttack, true);
  assert.deepEqual(bw.action.cost, { resource: BW });
  assert.deepEqual(bw.action.modes.map((m) => [m.id, m.target?.area ?? null]), [["cone", null], ["line", { shape: "line", size: 30, width: 5 }]]);
  assert.deepEqual(bw.action.target, { area: { shape: "cone", size: 15 } });
  assert.deepEqual(bw.action.modes[1].effects, [{ save: "dex", dc: 8 + 3 + 2, half: true, onFail: [{ damage: "2d10", type: "fire" }] }], "DC 8 + Proficiency 3 + Constitution 2; 2d10 at level 5");
  const dice = (l) => feat(derive(fighter(l, RED)).record, BW).action.modes[0].effects[0].onFail[0].damage;
  assert.deepEqual([1, 4, 5, 10, 11, 16, 17, 20].map(dice), ["1d10", "1d10", "2d10", "2d10", "3d10", "3d10", "4d10", "4d10"]);
  // Each ancestry carries its own type.
  assert.equal(feat(derive(fighter(1, { id: "dragonborn", lineage: "silver" })).record, "species-silver-breath-weapon").action.modes[0].effects[0].onFail[0].type, "cold");
});

test("a level 5 Fighter Dragonborn breathes a Line in place of its first attack and makes its second", () => {
  // One foe 4 hexes away in a line (out of a 15-foot Cone's reach), one beside for the second attack.
  const { s, id } = field(fighter(5, RED), [["far", 4, 0], ["near", 1, 0], ["aside", 0, 3]]);
  const b = () => s.encounter.budget;
  assert.equal(b().action, 1);
  const r = ok(apply(s, { type: "feature", actor: id, feature: BW, mode: "line", hex: { q: 4, r: 0 } }, DM));
  assert.equal(s.entities[id].uses[BW], 2, "a use is spent");
  assert.equal(b().action, 0, "the Attack action is taken");
  assert.deepEqual(b().attacks, [[{ action: null, left: 1 }]], "and its second attack is left to make");
  const saves = r.events.filter((e) => e.type === "save");
  assert.deepEqual(saves.map((e) => [e.id, e.abil, e.dc]).sort(), [["far", "dex", 13], ["near", "dex", 13]], "each creature in the Line saves; the one aside is not in it");
  for (const fid of ["far", "near"]) {
    const d = hurt(r, fid);
    assert.equal(d.length, 1); assert.equal(d[0].dtype ?? d[0].type2 ?? "fire", "fire");
    assert.ok(s.entities[fid].hp < 200 && s.entities[fid].hp >= 200 - 20, "2d10 at the most, half on a success");
  }
  assert.equal(s.entities.aside.hp, 200);
  // The second attack of the Attack action.
  const hp = s.entities.near.hp;
  ok(apply(s, { type: "attack", actor: id, attack: "longsword", target: "near" }, DM));
  assert.equal(b().attacks, undefined, "no attack is left");
  assert.ok(s.entities.near.hp <= hp);
  // Nothing more: neither an attack nor another breath.
  no(apply(s, { type: "attack", actor: id, attack: "longsword", target: "near" }, DM));
  const before = JSON.stringify(s);
  no(apply(s, { type: "feature", actor: id, feature: BW, mode: "cone", hex: { q: 1, r: 0 } }, DM), /action/i);
  assert.equal(JSON.stringify(s), before, "a rejected action changes nothing");
  assert.equal(s.entities[id].uses[BW], 2);
});

test("the breath as the second attack: an attack first, then a Cone from the attack left; and two breaths in one Attack action", () => {
  const { s, id } = field(fighter(5, RED), [["near", 1, 0], ["far", 4, 0]]);
  ok(apply(s, { type: "attack", actor: id, attack: "longsword", target: "near" }, DM));
  assert.deepEqual(s.encounter.budget.attacks, [[{ action: null, left: 1 }]]);
  const r = ok(apply(s, { type: "feature", actor: id, feature: BW, mode: "cone", hex: { q: 1, r: 0 } }, DM));
  assert.equal(s.encounter.budget.attacks, undefined, "the attack left is spent on it");
  assert.equal(s.encounter.budget.action, 0);
  assert.deepEqual(r.events.filter((e) => e.type === "save").map((e) => e.id), ["near"], "a 15-foot Cone does not reach the creature 20 feet away");
  no(apply(s, { type: "feature", actor: id, feature: BW, mode: "cone", hex: { q: 1, r: 0 } }, DM), /action/i);
  nextTurn(s, id);
  // Both attacks of one Attack action may be breaths (each replaces one attack), while uses last.
  ok(apply(s, { type: "feature", actor: id, feature: BW, mode: "cone", hex: { q: 1, r: 0 } }, DM));
  ok(apply(s, { type: "feature", actor: id, feature: BW, mode: "line", hex: { q: 4, r: 0 } }, DM));
  assert.equal(s.entities[id].uses[BW], 0);
  nextTurn(s, id);
  no(apply(s, { type: "feature", actor: id, feature: BW, mode: "cone", hex: { q: 1, r: 0 } }, DM), /no uses of Breath Weapon/);
});

test("refused outside the Attack action: with the action spent on something else, and off its turn; a level 1 Dragonborn's breath is its one attack", () => {
  const { s, id } = field(fighter(5, RED), [["near", 1, 0]]);
  ok(apply(s, { type: "dash", actor: id }, DM));
  const before = JSON.stringify(s);
  no(apply(s, { type: "feature", actor: id, feature: BW, mode: "cone", hex: { q: 1, r: 0 } }, DM), /action/i);
  assert.equal(JSON.stringify(s), before);
  // Off its turn.
  ok(apply(s, { type: "endTurn", actor: id }, DM));
  assert.notEqual(current(s), id);
  no(apply(s, { type: "feature", actor: id, feature: BW, mode: "cone", hex: { q: 1, r: 0 } }, DM), /takes the place of an attack of the Attack action, on Brann's own turn/);
  // No mode named: the choice is the player's to make, and nothing is left to the DM by accident.
  const one = field(fighter(1, RED), [["near", 1, 0]]);
  ok(apply(one.s, { type: "feature", actor: one.id, feature: BW, mode: "cone", hex: { q: 1, r: 0 } }, DM));
  assert.equal(one.s.encounter.budget.action, 0);
  assert.equal(one.s.encounter.budget.attacks, undefined, "no Extra Attack at level 1");
  no(apply(one.s, { type: "attack", actor: one.id, attack: "longsword", target: "near" }, DM));
  // Outside a fight nothing of a turn is spent, and the use is.
  const s2 = newGame(11);
  for (const k of Object.keys(s2.entities)) delete s2.entities[k];
  s2.settings.autoEngage = false;
  const lone = ok(apply(s2, { type: "setSheet", sheet: fighter(5, RED), at: { q: 0, r: 0, z: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  ok(apply(s2, { type: "feature", actor: lone, feature: BW, mode: "line", hex: { q: 3, r: 0 } }, DM));
  assert.equal(s2.entities[lone].uses[BW], 2);
});

// ---------- S7: Relentless Endurance ----------
test("an Orc drops to 1 Hit Point once and to 0 the second time; a Long Rest brings it back; a blow that kills outright is not stopped", () => {
  const RE = "species-relentless-endurance";
  const { s, id } = field(fighter(5, { id: "orc" }));
  const e = () => s.entities[id];
  assert.deepEqual(feat(e(), RE).endure, { hp: 1 });
  assert.equal(feat(e(), RE).relentless, undefined);
  assert.equal(e().uses[RE], 1);
  const r = ok(apply(s, { type: "harm", actor: id, amount: e().hp + 5, dtype: "slashing" }, DM));
  assert.equal(e().hp, 1, "1 Hit Point instead of 0");
  assert.equal(e().uses[RE], 0, "the use is spent");
  assert.ok(r.events.some((x) => x.type === "std" && x.action === "Relentless Endurance"));
  assert.ok(!r.events.some((x) => x.type === "save"), "no save is made");
  assert.ok(!e().cond?.unconscious && !e().death?.f);
  const again = ok(apply(s, { type: "harm", actor: id, amount: 5, dtype: "slashing" }, DM));
  assert.equal(e().hp, 0, "the second time it drops");
  assert.ok(!again.events.some((x) => x.type === "std" && x.action === "Relentless Endurance"));
  // The use comes back on a Long Rest (and is not lost to it: Relentless Rage's count is another thing).
  ok(apply(s, { type: "endEncounter" }, DM));
  ok(apply(s, { type: "mend", actor: id, amount: 5 }, DM));
  ok(apply(s, { type: "rest" }, DM));
  assert.equal(e().uses[RE], 1);
  ok(apply(s, { type: "refresh", actor: id }, DM));
  assert.equal(e().uses[RE], 1, "and a remake from the sheet keeps it");
  // Damage that kills outright (what is left over is the Hit Point maximum or more) is not stopped.
  ok(apply(s, { type: "harm", actor: id, amount: e().hp + e().maxHp, dtype: "slashing" }, DM));
  assert.equal(e().hp, 0); assert.equal(e().dead, true); assert.equal(e().uses[RE], 1, "the use is not spent on it");
  // The use is not for spending by hand: the trait has nothing to use.
  const f2 = field(fighter(1, { id: "orc" }));
  no(apply(f2.s, { type: "feature", actor: f2.id, feature: RE }, DM));
});

test("an Orc Barbarian in a Rage: Relentless Rage's save first, Relentless Endurance only if it fails", () => {
  const sheet = { name: "Gruk", class: "barbarian", level: 11, subclass: "berserker", abilities: { str: 18, dex: 12, con: 16, int: 8, wis: 10, cha: 8 }, skills: ["athletics", "perception", "survival"], weapons: ["greataxe"], species: { id: "orc" } };
  assert.deepEqual(validate(sheet), []);
  let endured = 0, saved = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const s = newGame(seed);
    for (const k of Object.keys(s.entities)) delete s.entities[k];
    s.settings.autoEngage = false;
    const id = ok(apply(s, { type: "setSheet", sheet, at: { q: 0, r: 0, z: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
    s.entities.foe = makeEntity(derive(fighter(1, undefined, { name: "Foe" })).record, { id: "foe", kind: "npc", side: "foe", pos: { q: 1, r: 0, z: 0 } });
    ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 6 }, DM));
    for (let i = 0; i < 6 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
    ok(apply(s, { type: "feature", actor: id, feature: "rage" }, DM));
    const e = s.entities[id], r = ok(apply(s, { type: "harm", actor: id, amount: e.hp + 2, dtype: "psychic" }, DM)), sv = r.events.find((x) => x.type === "save");
    assert.ok(sv, "Relentless Rage's save is made first");
    if (sv.success) { saved++; assert.equal(e.uses["species-relentless-endurance"], 1, "the save held: the species' use is kept"); assert.equal(e.hp, 22, "twice the Barbarian level"); }
    else { endured++; assert.equal(e.uses["species-relentless-endurance"], 0); assert.equal(e.hp, 1); }
  }
  assert.ok(saved > 0 && endured > 0, `both ways were seen (${saved} saves, ${endured} failures)`);
});

// ---------- S8: Draconic Flight ----------
test("Draconic Flight's Fly Speed is the record's Speed; it ends when the wings are retracted", () => {
  const DF = "species-draconic-flight";
  assert.equal(feat(derive(fighter(4, RED)).record, DF), undefined, "from character level 5");
  const r5 = derive(fighter(5, RED)).record;
  assert.deepEqual(feat(r5, DF).action.effects, [{ modifier: { on: "speed.fly", op: "set", value: 30 } }]);
  // Heavy armor without the Strength for it lowers Speed by 10: the Fly Speed is that Speed.
  const weak = fighter(5, RED, { abilities: { ...A, str: 10 }, armour: "plate-armor" }), rw = derive(weak).record;
  assert.equal(rw.speed, 20);
  assert.equal(feat(rw, DF).action.effects[0].modifier.value, 20);
  const { s, id } = field(fighter(5, RED));
  const e = () => s.entities[id];
  assert.ok(!(e().speeds?.fly > 0));
  ok(apply(s, { type: "feature", actor: id, feature: DF }, DM));
  assert.equal(e().uses[DF], 0);
  assert.equal(s.encounter.budget.bonus, 0, "a Bonus Action");
  const fx = effectsOf(s).find((x) => x.feature === DF);
  assert.ok(fx, "a lasting effect");
  assert.deepEqual(fx.parts.filter((p) => p.modifier).map((p) => p.modifier), [{ on: "speed.fly", op: "set", value: 30 }]);
  no(apply(s, { type: "feature", actor: id, feature: DF }, DM));
  // Retracting the wings takes no action: the creature's owner ends the effect.
  s.entities[id].owner = "pat";
  ok(apply(s, { type: "endEffect", effect: fx.id }, { role: "player", userId: "pat" }));
  assert.equal(effectsOf(s).find((x) => x.feature === DF), undefined);
});

// ---------- the linter, the reading, and a table's own species ----------
const P = "ember-folk", hb = (n) => `hb-${P}-${n}`, SRC = `homebrew:${P}`;
const fx = (type) => [{ save: "dex", dc: "con", half: true, onFail: [{ damage: { byLevel: { 1: "1d8", 5: "2d8" } }, type }] }];
const cinderkin = (over = {}) => ({ id: hb("cinderkin"), name: "Cinderkin", source: SRC, checked: false, tier: "auto", type: "humanoid", sizes: ["medium"], speed: 30, text: "Ember-blooded folk.",
  features: [
    { id: hb("ember-breath"), name: "Ember Breath", level: 1, tier: "auto", checked: false, text: "In place of an attack, a Cone or a Line of embers.", uses: { max: { prof: 1 }, recharge: "long" },
      grants: { action: { time: "action", inAttack: true, cost: { resource: hb("ember-breath") }, target: { area: { shape: "cone", size: 15 } }, modes: [
        { id: "cone", name: "Cone", effects: fx("fire") }, { id: "line", name: "Line", target: { area: { shape: "line", size: 30, width: 5 } }, effects: fx("fire") }] } } },
    { id: hb("last-ember"), name: "Last Ember", level: 1, tier: "auto", checked: false, text: "Once a Long Rest, 1 Hit Point instead of 0.", uses: { max: 1, recharge: "long" }, grants: { relentless: { hp: 1 } } },
    { id: hb("ash-wings"), name: "Ash Wings", level: 3, tier: "auto", checked: false, text: "A Fly Speed equal to your Speed for a minute.", uses: { max: 1, recharge: "short" },
      grants: { action: { time: "bonus", cost: { resource: hb("ash-wings") }, target: { self: true }, duration: "1 minute", endsWhenIncapacitated: true, effects: [{ modifier: { on: "speed.fly", op: "set", value: { speed: 1 } } }] } } },
  ], ...over });
const doc = (lists) => ({ format: "hextable-pack", v: 1, pack: { id: P, name: "Ember Folk", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, ...lists });
test("a table's own species with a breath, an endurance and wings loads in strict mode and plays; each refusal has its sentence", () => {
  const r = loadPack(doc({ species: [cinderkin()] }));
  assert.equal(r.ok, true, (r.problems ?? []).join("; "));
  const bad = (change) => { const e = cinderkin(); change(e); return loadPack(doc({ species: [e] })).problems?.join(" | ") ?? ""; };
  const act = (e, i = 0) => e.features[i].grants.action;
  assert.match(bad((e) => { act(e).time = "bonus"; }), /action inAttack is true, on an action of time "action"/);
  assert.match(bad((e) => { act(e).inAttack = 1; }), /action inAttack is true/);
  assert.match(bad((e) => { act(e).modes[1].target = { area: { shape: "line", size: 30, width: 5 }, near: 10 }; }), /a mode's target is \{ near \} alone, or a target of its own without `near`/);
  assert.match(bad((e) => { act(e).modes[1].target = { area: { shape: "blob", size: 30 } }; }), /mode line: /);
  assert.match(bad((e) => { act(e).modes[1].target = { area: { shape: "line", size: 5000 } }; }), /size: 5000 is not allowed/);
  assert.match(bad((e) => { delete e.features[1].uses; }), /relentless of `\{ hp \}` alone spends one of its feature's uses/);
  assert.match(bad((e) => { e.features[1].grants.relentless = { hp: 1, dc: 10 }; }), /relentless is \{ while, dc, step, hp \}, or \{ hp \} on a feature with uses/);
  assert.match(bad((e) => { e.features[1].grants.relentless = { hp: 500 }; }), /hp: 500 is not allowed/);
  assert.match(bad((e) => { act(e, 2).effects[0].modifier.on = "speed"; }), /a modifier value of `\{ speed: 1 \}` is the creature's own Speed: on `speed.fly`, `speed.climb` or `speed.swim` with op `set`/);
  assert.match(bad((e) => { act(e, 2).effects[0].modifier.value = { speed: 2 }; }), /speed: 2 is not allowed|a modifier value of `\{ speed: 1 \}`/);
  // A monster's trait is not baked by derive: the value is refused there.
  const m = structuredClone(CONTENT.monsters["goblin-warrior"]); m.traits = [{ id: "w", name: "W", text: "x", modifiers: [{ on: "speed.fly", op: "set", value: { speed: 1 } }] }];
  assert.ok(lintPack({ pack: { id: "t", name: "T", license: "x", attribution: "x" }, monsters: [m] }).length > 0);
  using(overlayOf([r.pack]), () => {
    const sheet = fighter(5, { id: hb("cinderkin") });
    assert.deepEqual(validate(sheet), []);
    const { s, id } = field(sheet, [["near", 1, 0], ["far", 4, 0]]);
    const breath = `species-${hb("ember-breath")}`;
    const out = ok(apply(s, { type: "feature", actor: id, feature: breath, mode: "line", hex: { q: 4, r: 0 } }, DM));
    assert.deepEqual(out.events.filter((e) => e.type === "save").map((e) => e.id).sort(), ["far", "near"]);
    assert.deepEqual(s.encounter.budget.attacks, [[{ action: null, left: 1 }]]);
    ok(apply(s, { type: "harm", actor: id, amount: 500 > s.entities[id].maxHp ? s.entities[id].hp + 1 : 1, dtype: "fire" }, DM));
    assert.equal(s.entities[id].hp, 1);
    assert.equal(s.entities[id].uses[`species-${hb("last-ember")}`], 0);
  });
  const t = readEntry("species", cinderkin()).lines.join("\n");
  assert.match(t, /In a fight it takes the place of one attack of the Attack action, on the holder's own turn/);
  assert.match(t, /In the "Line" way it is aimed by a target of its own, not the action's: a Line of 30 feet, 5 feet wide\./);
  assert.match(t, /When the holder drops to 0 Hit Points without being killed outright, and this feature has a use left, the use is spent and the holder is left with 1 Hit Point instead/);
  assert.match(t, /Fly Speed set to the holder's own Speed/);
  assert.deepEqual(readEntry("species", cinderkin()).problems, []);
});

// Golden text of the readings: packages/rules/test/reader-species-breath-golden.txt (READER_GOLDEN=update node --test packages/rules/test/species-breath.test.js).
test("golden: the reading of a species with a breath in place of an attack, an endurance and wings, and of the SRD's Orc", () => {
  const GOLDEN = new URL("./reader-species-breath-golden.txt", import.meta.url);
  const one = (e, ctx) => { const r = readEntry("species", e, ctx); return [`== species ${e.id}`, ...r.lines, ...r.doesNot.map((x) => `DM: ${x}`), ...r.problems.filter((x) => !/checked is true/.test(x)).map((x) => `PROBLEM: ${x}`), ""].join("\n"); };
  const got = [one(cinderkin()), one(CONTENT.species.orc, { strict: false })].join("\n");
  if (process.env.READER_GOLDEN === "update") { writeFileSync(GOLDEN, got); return; }
  assert.equal(got === readFileSync(GOLDEN, "utf8"), true, "the readings changed: if on purpose, regenerate (READER_GOLDEN=update) and read the diff");
});
