// Stage O5 of docs/specs/on-hit.md (#1971): True Strike is a weapon attack a spell makes (the `weaponAttack` step: effects.js, engine/resolve.js `weaponAttack`, engine/casting.js `strikeFor`).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { lintPack } from "../src/content/schema.js";
import { SPELLS } from "../src/content/index.js";
import { newGame } from "../src/scenario.js";
import { readEntry } from "../src/content/reader.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "should have been refused"); if (re) assert.match(r.error, re); };
const MI = (ability = "cha") => ({ id: "magic-initiate", at: "background", list: "wizard", ability, spells: ["true-strike", "light", "magic-missile"] });
// A paladin whose Strength is 10 and Charisma 16: the Magic Initiate cantrip is cast with Charisma, the longsword is swung with Strength.
const paladin = (level, more = {}) => ({ name: "Ka", class: "paladin", level, ...(level >= 3 ? { subclass: "devotion" } : {}), abilities: { str: 10, dex: 10, con: 14, int: 8, wis: 12, cha: 16 },
  skills: ["athletics", "religion"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword", "longbow", "handaxe"], feats: [MI()], ...more });
const rogue = (level, more = {}) => ({ name: "Vi", class: "rogue", level, subclass: "thief", abilities: { str: 10, dex: 16, con: 14, int: 14, wis: 10, cha: 10 }, skills: ["stealth", "acrobatics", "perception", "sleight-of-hand"],
  expertise: ["stealth", "perception"], armour: "leather-armor", weapons: ["rapier", "shortsword"], feats: [MI("int")], ...more });
const warlock = (level, inv, more = {}) => ({ name: "Mor", class: "warlock", level, abilities: { str: 8, dex: 14, con: 14, int: 10, wis: 12, cha: 18 }, skills: ["arcana", "deception"], weapons: ["dagger"],
  spells: ["eldritch-blast", "true-strike", "hex"], choices: { "eldritch-invocations": inv }, ...more });

// The hero beside a goblin it cannot miss (Armor Class 1), the starter scenario's rogue (an ally) put on the far side of it.
function field(sheet, { seed = 7, owner = null, foe = { q: 1, r: 0 } } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (!["rogue", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, ...(owner ? { owner } : {}) });
  s.entities.hero.hitChoices = { "divine-smite": "never" };
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -3, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: foe }, DM));
  Object.assign(s.entities.m1, { hp: 500, maxHp: 500, ac: 1 });
  return s;
}
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 20 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const ready = (sheet, o) => { const s = field(sheet, o); fight(s); turnOf(s, "hero"); return s; };
const strike = (s, more = {}, ctx = DM) => apply(s, { type: "cast", actor: "hero", spell: "true-strike", target: "m1", weapon: "longsword", ...more }, ctx);
const rec = (s, id = "longsword") => s.entities.hero.attacks.find((a) => a.id === id);
const hits = (r) => r.events.filter((x) => x.type === "attack");
const dmg = (r) => r.events.filter((x) => x.type === "damage" && x.target === "m1");

test("True Strike is data: auto, a weaponAttack step of the spellcasting ability, Radiant, extra Radiant by level", () => {
  const d = SPELLS["true-strike"].def;
  assert.equal(d.tier, "auto");
  assert.equal(d.range, "self");
  assert.deepEqual(d.effects, [{ weaponAttack: { abil: "spell", types: ["radiant"], extra: { type: "radiant", dice: { byLevel: { 5: "1d6", 11: "2d6", 17: "3d6" } } } } }]);
  assert.equal(SPELLS["true-strike"].aim, "creature");
  assert.equal(SPELLS["true-strike"].harmful, true);
  // The linter holds the step to its shape.
  const bad = (w, re) => { const x = { ...SPELLS["true-strike"].def, effects: [{ weaponAttack: w }] }; assert.match(JSON.stringify(lintPack({ id: "t", name: "t", source: "t", spells: [x] })), re); };
  bad({ abil: "str" }, /abil is/);
  bad({ abil: "spell", types: ["nope"] }, /damage types/);
  bad({ abil: "spell", extra: { type: "radiant", dice: "1d6" } }, /extra\.dice/);
  bad({ abil: "spell", surprise: 1 }, /not something/);
});

test("Charisma takes the place of Strength in the attack and damage rolls", () => {
  const s = ready(paladin(4));
  assert.equal(rec(s).bonus, 2, "the sword: proficiency 2 and Strength 0");
  const slots = s.entities.hero.slots[1];
  const r = ok(strike(s));
  const a = hits(r)[0];
  assert.equal(a.bonus, 5, "proficiency 2 and Charisma 3");
  assert.equal(a.name, "Longsword");
  const d = dmg(r);
  assert.ok(d.length >= 1, "it hit a goblin of Armor Class 1");
  assert.equal(d[0].bonus, 3, "Charisma on the damage too");
  assert.equal(rec(s).bonus, 2, "the record itself is not changed");
  assert.equal(s.encounter.budget.action, 0, "a Magic action");
  assert.equal(s.entities.hero.slots[1], slots, "a cantrip takes no slot");
});

test("Radiant is the type that hurts most: chosen against a target that resists the weapon's Slashing", () => {
  const plain = ready(paladin(4));
  assert.ok(JSON.stringify(dmg(ok(strike(plain)))).includes('"slashing"'), "its own type against a target that does not resist");
  const s = ready(paladin(4));
  s.entities.m1.resist = ["slashing"];
  const d = dmg(ok(strike(s)));
  assert.ok(d.length, "a hit");
  assert.ok(JSON.stringify(d).includes('"radiant"'));
  assert.ok(!JSON.stringify(d).includes('"slashing"'), "not the resisted type");
});

test("1d6 more Radiant damage at level 5, 2d6 at 11 and 3d6 at 17, doubled on a Critical Hit", () => {
  const radiantDice = (level, crit = false) => {
    const s = ready(paladin(level));
    s.entities.m1.resist = ["slashing"];          // so that the weapon's own part is Radiant too: tell the parts apart by the note
    if (crit) s.entities.hero.critOn = 2;
    const r = ok(strike(s));
    return { notes: r.events.filter((x) => x.type === "note").map((x) => x.text).join(" | "), dealt: dmg(r) };
  };
  assert.doesNotMatch(radiantDice(4).notes, /True Strike: \+/, "none at level 4");
  assert.match(radiantDice(5).notes, /True Strike: \+1d6 radiant/);
  assert.match(radiantDice(11).notes, /True Strike: \+2d6 radiant/);
  assert.match(radiantDice(17).notes, /True Strike: \+3d6 radiant/);
  // The damage dealt at 5 has one more die than at 4 on the same seed, and a Critical Hit doubles the extra dice as it does the weapon's.
  const dice = (level, crit) => { const s = ready(paladin(level)); if (crit) s.entities.hero.critOn = 2; return dmg(ok(strike(s))).flatMap((x) => x.dice ?? x.parts?.flatMap((p) => p.dice ?? []) ?? []).length; };
  assert.equal(dice(5, false), dice(4, false) + 1);
  assert.equal(dice(5, true), dice(4, true) + 2, "doubled on a Critical Hit");
});

test("Sneak Attack applies to a rapier True Strike, once", () => {
  const s = ready(rogue(5), { foe: { q: 1, r: 0 } });
  ok(apply(s, { type: "place", actor: "rogue", to: { q: 2, r: 0 } }, DM));      // an ally beside the target
  const r = ok(strike(s, { weapon: "rapier" }));
  const notes = r.events.filter((x) => x.type === "note").map((x) => x.text).join(" | ");
  assert.match(notes, /Sneak Attack/);
  assert.ok(s.encounter.flags["sneak:hero"], "the once-a-turn Sneak Attack is spent");
  assert.equal(hits(r)[0].name, "Rapier");
  const d = dmg(r);
  assert.ok(d.length, "a hit");
  // 1d8 (the rapier) and 3d6 (Sneak Attack) in one part, and 1d6 more Radiant at level 5.
  const sides = d.flatMap((x) => x.dice ?? []).map((x) => x.sides).sort();
  assert.deepEqual(sides, [6, 6, 6, 6, 8]);
});

test("a smite after a True Strike hit is the SRD's: asked, paid for with a Bonus Action and a slot", () => {
  const s = ready(paladin(5), { owner: "pat" });
  delete s.entities.hero.hitChoices;
  const slots = s.entities.hero.slots[1];
  ok(strike(s, {}, PAT));
  assert.ok(s.pending, "the hit asks its player");
  assert.equal(s.pending.ask.trigger, "ownHit");
  const r = ok(apply(s, { type: "react", prompt: s.pending.n, take: "divine-smite", slot: 1 }, PAT));
  assert.ok(r.events.some((x) => x.type === "damage" && x.from === "Divine Smite"), "the Radiant of Divine Smite");
  assert.equal(s.entities.hero.slots[1], slots - 1);
  assert.equal(s.encounter.budget.bonus, 0);
  assert.equal(s.entities.m1.hp < 500, true);
});

test("it is not the Attack action: no Extra Attack follows, and a second action is needed to attack", () => {
  const s = ready(paladin(5));
  assert.ok(s.entities.hero.features.extraAttack, "the paladin has Extra Attack at level 5");
  ok(strike(s));
  assert.equal(s.encounter.budget.attacks, undefined, "no attacks left over");
  assert.equal(s.encounter.budget.action, 0);
  no(apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, DM), /action/i);
  // And the cast is not the Attack action for what that action alone gives.
  assert.equal(s.encounter.flags["attackAction:hero"], undefined);
});

test("a weapon the caster is not proficient with is refused, and nothing changes", () => {
  const wizard = { name: "Tavin", class: "wizard", level: 1, abilities: { str: 8, dex: 14, con: 14, int: 16, wis: 12, cha: 10 }, skills: ["arcana", "history"], weapons: ["longsword", "dagger"], spells: ["true-strike", "magic-missile"] };
  const s = ready(wizard);
  const before = JSON.stringify(s);
  no(strike(s, { weapon: "longsword" }), /not proficient/);
  assert.equal(JSON.stringify(s), before, "a refused cast changes nothing, the dice seed too");
  const r = ok(strike(s, { weapon: "dagger" }));
  assert.equal(hits(r).length, 1);
  // Without a name, the only weapon that fits is the dagger's own melee record and its thrown one: two, so the cast asks which.
  const t = ready(wizard);
  no(strike(t, { weapon: undefined }), /Name the weapon/);
  const u = ready({ ...wizard, weapons: ["longsword"] });
  no(strike(u, { weapon: undefined }), /no weapon/);
  no(strike(u, { weapon: "nope" }), /no weapon/);
  no(strike(u, { weapon: 3 }), /by its id/);
  no(strike(u, { weapon: "unarmed-strike" }), /no weapon/);
});

test("the target is reached by the weapon's reach or range, not the spell's Self", () => {
  const far = ready(paladin(4), { foe: { q: 4, r: 0 } });
  const before = JSON.stringify(far);
  no(strike(far), /20 ft away.*reaches touch \(5 ft\)/);
  assert.equal(JSON.stringify(far), before);
  const bow = ok(strike(far, { weapon: "longbow" }));
  assert.equal(hits(bow).length, 1, "a longbow reaches it");
  assert.equal(hits(bow)[0].name, "Longbow");
  // A thrown weapon is its own record.
  const near = ready(paladin(4), { foe: { q: 3, r: 0 } });
  ok(strike(near, { weapon: "handaxe-thrown" }));
  const own = ready(paladin(4));
  no(strike(own, { target: "hero" }), /another target/);
  no(strike(own, { target: undefined }), /Pick a target/);
});

test("a weapon record the engine cannot read (made before) is refused, not guessed at", () => {
  const s = ready(paladin(4));
  delete rec(s).die;
  no(strike(s), /before the engine could change a weapon/);
});

test("Counterspell stops the attack: nothing is rolled against the target", () => {
  const run = (seed) => {
    const s = ready(paladin(5), { seed });
    s.entities.hero.abil.con = 1;
    const foe = s.entities.foe = makeEntity(derive({ name: "Foe", class: "wizard", level: 9, abilities: { str: 8, dex: 14, con: 14, int: 18, wis: 12, cha: 10 }, skills: ["arcana", "history"], weapons: ["dagger"], spells: ["fire-bolt", "counterspell"] }).record,
      { id: "foe", kind: "npc", side: "foe", pos: { q: -2, r: 0, z: 0 } });
    foe.reactions = { counterspell: "always" };
    return [s, ok(strike(s))];
  };
  let stopped = 0, went = 0;
  for (let seed = 1; seed <= 40 && !(stopped && went); seed++) {
    const [s, r] = run(seed);
    assert.ok(r.events.some((x) => x.type === "reaction" && x.reaction === "counterspell"), "the foe answered");
    if (r.events.some((x) => x.type === "countered")) {
      stopped++;
      assert.equal(hits(r).length, 0, "no attack roll");
      assert.equal(s.entities.m1.hp, 500);
      assert.equal(s.encounter.budget.action, 0, "the action is spent");
    } else { went++; assert.equal(hits(r).length, 1, "a save against Counterspell made: the spell goes off"); }
  }
  assert.ok(stopped, "a seed where the Counterspell took");
});

test("Agonizing Blast (True Strike) adds Charisma to the damage; the cantrip must be known", () => {
  const inv = ["agonizing-blast-true-strike"];
  const f = derive(warlock(2, inv)).record.feats.find((x) => x.id === "eldritch-invocations-agonizing-blast-true-strike");
  assert.equal(f.tier, "auto");
  const total = (invs) => { const s = ready(warlock(2, invs), { seed: 11 }); const r = ok(strike(s, { weapon: "dagger" })); return dmg(r).reduce((n, x) => n + (x.amount ?? x.total ?? 0), 0); };
  const withIt = total(inv), without = total(["repelling-blast-true-strike"]);
  assert.equal(withIt - without, 4, "Charisma 18 is +4, on the same dice");
  assert.ok(derive(warlock(2, ["agonizing-blast-eldritch-blast"])).record.feats.some((x) => x.id === "eldritch-invocations-agonizing-blast-eldritch-blast"));
  // Not for the other cantrip: Eldritch Blast with only the True Strike invocation adds nothing.
  const eb = (invs) => { const s = ready(warlock(2, invs), { seed: 11 }); return dmg(ok(apply(s, { type: "cast", actor: "hero", spell: "eldritch-blast", target: "m1" }, DM))).reduce((n, x) => n + (x.amount ?? x.total ?? 0), 0); };
  assert.equal(eb(inv), eb(["repelling-blast-true-strike"]));
});

test("Repelling Blast (True Strike) pushes a Large or smaller creature 10 feet straight away when the attack hits", () => {
  const f = derive(warlock(2, ["repelling-blast-true-strike"])).record.feats.find((x) => x.id === "eldritch-invocations-repelling-blast-true-strike");
  assert.equal(f.tier, "auto");
  assert.deepEqual(f.repel, { spell: "true-strike", feet: 10 });
  const s = ready(warlock(2, ["repelling-blast-true-strike"]), { seed: 11 });
  const r = ok(strike(s, { weapon: "dagger", repel: 10 }));
  assert.equal(hits(r)[0].hit, true);
  assert.deepEqual(s.entities.m1.pos.q, 3, "pushed two hexes, 10 feet, away");
  // Refused without the invocation, and past what it allows.
  const t = ready(warlock(2, ["agonizing-blast-true-strike"]));
  no(strike(t, { weapon: "dagger", repel: 10 }), /can't push/);
  const u = ready(warlock(2, ["repelling-blast-true-strike"]));
  no(strike(u, { weapon: "dagger", repel: 15 }), /pushes up to 10/);
  // A cast with no `repel` pushes nobody.
  const v = ready(warlock(2, ["repelling-blast-true-strike"]), { seed: 11 });
  ok(strike(v, { weapon: "dagger" }));
  assert.equal(v.entities.m1.pos.q, 1);
});

test("a spell that attacks with no weapon, or a weapon named for another spell, is refused", () => {
  const s = ready(paladin(4));
  no(apply(s, { type: "cast", actor: "hero", spell: "magic-missile", target: "m1", slot: 1, weapon: "longsword" }, DM), /changes no weapon/);
});

test("its reading calls the roll a weapon attack in the spellcasting ability, not a spell attack; a spell attack still reads as one", () => {
  const roll = (id) => readEntry("spell", SPELLS[id].def).lines.find((l) => l.startsWith("Its roll"));
  assert.match(roll("true-strike"), /weapon attack roll with the spellcasting ability \(not a spell attack\)/);
  assert.doesNotMatch(roll("true-strike"), /the caster makes a spell attack roll/);
  assert.match(roll("fire-bolt"), /the caster makes a spell attack roll/);
});
