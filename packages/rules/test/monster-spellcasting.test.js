// Monster spellcasting as data (DEBT M6, stage 1; docs/specs/ai-casting.md, "Monster spellcasting (M6), stage 1"; issue #1519). The SRD Archmage
// (Cliff Keep's Warden) casts from its stat block: at will, or so many a day (back on a Long Rest), at the level the block says, with its DC and
// no slots; Misty Step as a Bonus Action and Protective Magic's Counterspell or Shield as a Reaction, from one pool of three.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { migrate } from "../src/migrate.js";
import { CONTENT, MONSTERS, SPELLS } from "../src/content/index.js";
import { lintPack } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { spellStats } from "../src/engine/shared.js";
import { blockCasts } from "../src/engine/sheets.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "refused"); if (re) assert.match(r.error, re); return r; };
const cast = (s, a) => apply(s, { type: "cast", ...a }, DM);

// Tavin the wizard and Brenna the fighter on open grass, and an Archmage 30 feet off. Everyone has plenty of Hit Points.
function field(seed = 7) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (!["wizard", "fighter"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 5, r: 0 } }, DM));
  ok(apply(s, { type: "spawn", monster: "archmage", at: { q: 6, r: 0 }, name: "Warden" }, DM));
  const am = Object.values(s.entities).find((e) => e.name === "Warden");
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  return { s, am: am.id };
}
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 3, r: 0 }, radius: 8 }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 20 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const left = (s, id, f) => s.entities[id].uses[f];

test("the Archmage's stat block becomes features that cast without slots, with its spellcasting ability", () => {
  const { s, am } = field();
  const e = s.entities[am];
  assert.equal(e.castAbil, "int");
  assert.deepEqual(e.slots, {}, "no spell slots");
  assert.deepEqual(e.feats.map((f) => [f.id, f.freeCast.spells.join(","), f.freeCast.atWill ?? false, f.freeCast.level ?? null, f.uses?.max ?? null]), [
    ["spellcasting-1", "detect-magic,detect-thoughts,disguise-self,invisibility,light,mage-armor,mage-hand,prestidigitation", true, null, null],
    ["spellcasting-2", "fly", false, null, 2],
    ["spellcasting-3", "lightning-bolt", false, 7, 2],
    ["spellcasting-4", "cone-of-cold", false, 9, 1],
    ["spellcasting-5", "mind-blank", false, null, 1],
    ["spellcasting-6", "scrying", false, null, 1],
    ["spellcasting-7", "teleport", false, null, 1],
    ["misty-step", "misty-step", false, null, 3],
    ["protective-magic", "counterspell,shield", false, null, 3],
  ]);
  assert.deepEqual(Object.fromEntries(e.feats.filter((f) => f.uses).map((f) => [f.id, e.uses[f.id]])), { "spellcasting-2": 2, "spellcasting-3": 2, "spellcasting-4": 1, "spellcasting-5": 1, "spellcasting-6": 1, "spellcasting-7": 1, "misty-step": 3, "protective-magic": 3 });
  // The stat block's spell save DC 17 (Intelligence 20, Proficiency Bonus +4), and the attack bonus it would have.
  assert.deepEqual(spellStats(e, s), { attack: 9, dc: 17 });
  // A monster with no casting trait is made as before: no features, no ability.
  const g = makeEntity(MONSTERS["goblin-warrior"], { id: "g", tpl: "goblin-warrior", pos: { q: 0, r: 0 } });
  assert.equal(g.feats, undefined); assert.equal(g.castAbil, undefined);
  assert.equal(blockCasts(CONTENT.monsters["goblin-warrior"]), null);
});

test("at will: an at-will spell is cast again and again and spends nothing", () => {
  const { s, am } = field();
  const before = JSON.stringify(s.entities[am].uses);
  for (let i = 0; i < 3; i++) {
    const r = ok(cast(s, { actor: am, spell: "light" }));
    assert.ok(r.events.some((x) => x.type === "cast" && x.spell === "light" && x.via === "Spellcasting"));
  }
  ok(cast(s, { actor: am, spell: "invisibility", target: am }));
  assert.equal(JSON.stringify(s.entities[am].uses), before);
});

test("per day: each use is spent, the last refused with nothing changed, and a Long Rest that names it gives them back", () => {
  const { s, am } = field();
  ok(cast(s, { actor: am, spell: "fly", target: am }));
  assert.equal(left(s, am, "spellcasting-2"), 1);
  ok(cast(s, { actor: am, spell: "fly", target: am }));
  assert.equal(left(s, am, "spellcasting-2"), 0);
  const before = JSON.stringify(s);
  no(cast(s, { actor: am, spell: "fly", target: am }), /no uses of Spellcasting left/);
  assert.equal(JSON.stringify(s), before, "a refused cast changes nothing");
  // "2/Day Each": Fly's two are its own; Lightning Bolt still has two.
  assert.equal(left(s, am, "spellcasting-3"), 2);
  // The party's Long Rest is the party's: the Archmage keeps what it spent.
  ok(apply(s, { type: "rest" }, DM));
  assert.equal(left(s, am, "spellcasting-2"), 0);
  // A Long Rest that names it gives every use back.
  ok(apply(s, { type: "rest", ids: [am] }, DM));
  assert.equal(left(s, am, "spellcasting-2"), 2);
  ok(cast(s, { actor: am, spell: "fly", target: am }));
});

test("a spell the stat block does not list is refused, and so is a slot for a spell it casts at a set level", () => {
  const { s, am } = field();
  const before = JSON.stringify(s);
  no(cast(s, { actor: am, spell: "fireball", hex: { q: 0, r: 0 } }), /doesn't know that spell/);
  no(cast(s, { actor: am, spell: "lightning-bolt", slot: 5, hex: { q: 0, r: 0 } }), /at level 7, without a slot/);
  no(cast(s, { actor: am, spell: "fly", slot: 4, target: am }), /at its own level, without a slot/);
  // A feature named that does not cast that spell.
  no(cast(s, { actor: am, spell: "fly", via: "misty-step", target: am }), /can't cast that spell/);
  assert.equal(JSON.stringify(s), before);
});

test("upcast at the stat block's level, with its DC: Lightning Bolt at level 7 is 12d6 against DC 17", () => {
  const { s, am } = field();
  fight(s); turnOf(s, am);
  const r = ok(cast(s, { actor: am, spell: "lightning-bolt", hex: { q: 0, r: 0 } }));
  const c = r.events.find((x) => x.type === "cast");
  assert.equal(c.slot, 7, "told as cast at level 7");
  const saves = r.events.filter((x) => x.type === "save");
  assert.ok(saves.length >= 2, "the wizard and the fighter in the Line both save");
  assert.ok(saves.every((x) => x.dc === 17 && x.abil === "dex"));
  const dmg = r.events.filter((x) => x.type === "damage" && x.dice);
  assert.ok(dmg.length >= 1);
  assert.equal(dmg[0].dice.length, 12, "8d6 and 1d6 for each of four levels above 3");
  assert.equal(left(s, am, "spellcasting-3"), 1);
  assert.deepEqual(s.entities[am].slots, {}, "no slot is spent");
});

test("Misty Step is a Bonus Action, three a day, beside the turn's Magic action", () => {
  const { s, am } = field();
  fight(s); turnOf(s, am);
  const r = ok(cast(s, { actor: am, spell: "misty-step", hex: { q: 8, r: 0 } }));
  assert.ok(r.events.some((x) => x.type === "cast" && x.spell === "misty-step" && x.via === "Misty Step"));
  assert.equal(left(s, am, "misty-step"), 2);
  assert.deepEqual([s.entities[am].pos.q, s.entities[am].pos.r], [8, 0]);
  no(cast(s, { actor: am, spell: "misty-step", hex: { q: 9, r: 0 } }), /Bonus Action/);
  // Its action is still there for a spell of its Spellcasting.
  ok(cast(s, { actor: am, spell: "cone-of-cold", hex: { q: 5, r: 0 } }));
  assert.equal(left(s, am, "spellcasting-4"), 0);
});

test("Protective Magic: Shield and Counterspell by standing instruction, from one pool of three, with its DC", () => {
  const { s, am } = field();
  ok(apply(s, { type: "reactions", actor: am, set: { shield: "always", counterspell: "always" } }, DM));
  fight(s);
  // Brenna's attack hits the Warden (its Armor Class set low so the roll hits), and Shield is cast for a use of Protective Magic.
  s.entities[am].ac = 1;
  turnOf(s, "fighter");
  let shielded = null;
  for (let i = 0; i < 4 && !shielded; i++) {
    s.encounter.budget.action = 1; s.entities[am].reactionUsed = false;
    const r = ok(apply(s, { type: "attack", actor: "fighter", target: am, attack: s.entities.fighter.attacks[0].id }, DM));
    shielded = r.events.find((x) => x.type === "cast" && x.spell === "shield" && x.reaction);
  }
  assert.ok(shielded, "Shield was cast as a Reaction");
  assert.equal(left(s, am, "protective-magic"), 2);
  assert.deepEqual(s.entities[am].slots, {});
  // Tavin's Magic Missile at it is countered: his Constitution save against the Warden's DC 17.
  s.entities[am].reactionUsed = false;
  turnOf(s, "wizard");
  const r = ok(cast(s, { actor: "wizard", spell: "magic-missile", slot: 1, targets: [am] }));
  assert.ok(r.events.some((x) => x.type === "cast" && x.spell === "counterspell" && x.actor === am), "Counterspell was cast");
  const save = r.events.find((x) => x.type === "save" && x.id === "wizard");
  assert.deepEqual([save.abil, save.dc], ["con", 17]);
  assert.ok(r.events.some((x) => x.type === "countered" && x.spell === "magic-missile"));
  assert.equal(left(s, am, "protective-magic"), 1);
  // With the pool empty, neither is cast (a countered spell spent Tavin's action: he is given another).
  s.entities[am].uses["protective-magic"] = 0; s.entities[am].reactionUsed = false;
  s.encounter.budget.action = 1;
  const r2 = ok(cast(s, { actor: "wizard", spell: "fire-bolt", target: am }));
  assert.ok(!r2.events.some((x) => x.type === "cast" && x.actor === am));
});

test("a saved game's Archmage made before its block cast spells is given its features when loaded", () => {
  const { s, am } = field();
  const e = s.entities[am];
  delete e.feats; delete e.castAbil;
  for (const k of Object.keys(e.uses)) if (k !== "secondWind") delete e.uses[k];
  migrate(s);
  assert.equal(e.castAbil, "int");
  assert.equal(e.feats.length, 9);
  assert.equal(e.uses["protective-magic"], 3);
  const again = JSON.stringify(s);
  migrate(s);
  assert.equal(JSON.stringify(s), again, "running it again changes nothing");
});

test("the linter holds a casting trait to its shape and to the stat block's numbers", () => {
  const srd = { pack: { id: "p", name: "P", license: "L", attribution: "A" }, spells: Object.values(CONTENT.spells) };
  const withTrait = (cast, more = {}) => {
    const m = { ...structuredClone(CONTENT.monsters.archmage), ...more };
    m.traits = m.traits.map((t) => (t.id === "spellcasting" ? { ...t, cast } : t));
    return lintPack({ ...srd, monsters: [m] }).filter((x) => x.startsWith("monsters/archmage"));
  };
  const good = structuredClone(CONTENT.monsters.archmage.traits.find((t) => t.id === "spellcasting").cast);
  assert.deepEqual(withTrait(good), []);
  assert.match(withTrait({ ...good, dc: 18 }).join("\n"), /cast.dc 18 is not 8 \+ Proficiency Bonus/);
  assert.match(withTrait({ ...good, attack: 10 }).join("\n"), /cast.attack 10/);
  assert.match(withTrait({ ...good, ability: "wis" }).join("\n"), /same spellcasting ability/);
  assert.match(withTrait({ ...good, spells: [{ spells: ["no-such-spell"], day: 1 }] }).join("\n"), /"no-such-spell" is not a spell/);
  assert.match(withTrait({ ...good, spells: [{ spells: ["fly"], day: 1, level: 2 }] }).join("\n"), /lower than the level of "fly"/);
  assert.match(withTrait({ ...good, spells: [{ spells: ["light"], atWill: true, level: 3 }] }).join("\n"), /cantrip/);
  assert.match(withTrait({ ...good, spells: [{ spells: ["fly"] }] }).join("\n"), /at will .* or so many a day/);
  assert.match(withTrait({ ...good, spells: [{ spells: ["fly"], atWill: true, day: 2 }] }).join("\n"), /one of the two/);
  assert.match(withTrait({ ability: "int", spells: [{ spells: ["lightning-bolt"], day: 1 }] }).join("\n"), /saving throw: give the stat block's spell save DC/);
  assert.match(withTrait({ ...good, spells: [{ spells: ["fly"], day: 1 }, { spells: ["fly"], day: 2 }] }).join("\n"), /in two groups/);
  assert.match(withTrait({ ...good, slots: 3 }).join("\n"), /cast has no "slots"/);
});

test("the reader says what the casting traits do, and the spells are the SRD's", () => {
  const text = JSON.stringify(readEntry("monster", CONTENT.monsters.archmage));
  assert.match(text, /Spellcasting/);
  assert.match(text, /Lightning Bolt/);
  assert.match(text, /level 7/);
  assert.match(text, /DC 17/);
  for (const t of CONTENT.monsters.archmage.traits) for (const g of t.cast?.spells ?? []) for (const id of g.spells) assert.ok(SPELLS[id], id);
});
