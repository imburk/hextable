// A spell's later action with steps and an aim of its own (`again: { time, target, range, effects, higher? }`, #1021;
// docs/specs/rules-expansion.md, "a later action with steps and an aim of its own"). The spells here are invented for the test.
import assert from "node:assert/strict";
import { test } from "node:test";
import { budget, lintEntry, workOf } from "../src/content/schema.js";
import { SPELLS } from "../src/content/index.js";
import { laterOf } from "../src/effects.js";
import { loadPack, overlayOf, using } from "../src/content/registry.js";
import { readEntry } from "../src/content/reader.js";
import { effectsOf } from "../src/durations.js";
import { modifiers } from "../src/modifiers.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const SRC = "homebrew:againsteps";
// "Until the spell ends you have +2 to Armor Class, and you can take a Magic action to blast a 15-foot Cone: Dexterity save, 4d8 Fire, half on a success."
const mantle = (over = {}) => ({
  id: "hb-againsteps-mantle", name: "Ember Mantle", source: SRC, level: 3, school: "transmutation", classes: ["wizard"], time: "action", range: "self",
  components: ["v", "s"], duration: "10 minutes", concentration: true, ritual: false, target: { self: true },
  effects: [{ modifier: { on: "ac", op: "add", value: 2 } }],
  again: { time: "action", range: "self", target: { area: { shape: "cone", size: 15 } }, effects: [{ save: "dex", half: true, onFail: [{ damage: "4d8", type: "fire" }] }], higher: { slot: { damage: "1d8" } } },
  tier: "auto", checked: false, text: "A mantle of embers: the caster is harder to hit and can throw a cone of fire as an action.", ...over,
});
const later = (over) => ({ ...mantle().again, ...over });
// The same mantle with a later action at a point within 60 feet (a sphere), at one creature (a spell attack), on the caster (healing), and beside a zone.
const orb = () => mantle({ id: "hb-againsteps-orb", name: "Storm Mantle", again: { time: "action", range: 60, target: { area: { shape: "sphere", size: 10 } }, effects: [{ save: "dex", half: true, onFail: [{ damage: "3d6", type: "lightning" }] }] }, text: "A mantle of storm: a burst of lightning at a point as an action." });
const dart = () => mantle({ id: "hb-againsteps-dart", name: "Thorn Mantle", again: { time: "bonus", range: 60, target: { creature: { count: 1 } }, effects: [{ attack: "ranged", kind: "spell", onHit: [{ damage: "2d6", type: "piercing" }] }] }, text: "A mantle of thorns: a thorn thrown as a Bonus Action." });
const balm = () => mantle({ id: "hb-againsteps-balm", name: "Balm Mantle", again: { time: "bonus", range: "self", target: { self: true }, effects: [{ heal: "1d8", addMod: true }] }, text: "A mantle of balm: the caster mends itself as a Bonus Action." });
const pyre = () => mantle({ id: "hb-againsteps-pyre", name: "Pyre Mantle", target: { area: { shape: "emanation", size: 5 } }, zone: { on: ["turnEnd"] }, effects: [{ damage: "1d10", type: "fire" }], text: "A mantle of fire that burns those beside the caster, who can throw a cone of fire as an action." });
const slow = () => mantle({ id: "hb-againsteps-slow", name: "Mire Mantle", again: { time: "action", range: 30, target: { creature: { count: 1 } }, effects: [{ save: "str", onFail: [{ condition: "restrained" }] }] }, text: "A mantle of mire: one creature is held fast for as long as the spell lasts." });
const flame = () => mantle({ id: "hb-againsteps-flame", name: "Hand Flame", level: 0, concentration: false, effects: [{ light: { bright: 20, dim: 20 } }],
  again: { time: "action", range: 60, target: { creature: { count: 1 } }, effects: [{ attack: "ranged", kind: "spell", onHit: [{ damage: "1d8", type: "fire" }] }], higher: { level: { 5: "2d8", 11: "3d8", 17: "4d8" } } }, text: "A flame in the hand that can be hurled." });
// The party's Investiture shape (#1044): an Emanation aura that stays on its caster (`zone.caster`, `zone.still`) and a line of fire as a later action with its own steps and aim.
const blaze = (over = {}) => mantle({ id: "hb-againsteps-blaze", name: "Blaze Mantle", target: { area: { shape: "emanation", size: 5 } },
  zone: { on: ["enter", "turnEnd"], still: true, caster: [{ modifier: { on: "ac", op: "add", value: 1 } }] }, effects: [{ save: "dex", half: true, onFail: [{ damage: "1d10", type: "fire" }] }],
  again: { time: "action", range: "self", target: { area: { shape: "line", size: 15, width: 5 } }, effects: [{ save: "dex", half: true, onFail: [{ damage: "4d8", type: "fire" }] }] },
  text: "A ring of flame about the caster, who can throw a line of fire as an action.", ...over });
const problems = (e) => lintEntry("spells", e, { strict: true, pack: "againsteps" });
const clean = (e) => { const x = structuredClone(e); for (const k of Object.keys(x)) if (x[k] === undefined) delete x[k]; return x; };

test("lint: an again with its own aim and steps stands beside a zone with `caster` and `still`; one with only `aim` or `open` does not (#1044)", () => {
  assert.deepEqual(problems(clean(blaze())), []);
  const bad = (e) => assert.match(JSON.stringify(problems(clean(e))), /again/);
  bad(blaze({ again: { time: "action", aim: "new" } }));
  bad(blaze({ again: { time: "action", open: true } }));
  bad(blaze({ again: { time: "action", move: 30 } }));
});

test("lint: the form is { time, target, range, effects, higher? }, all three together, checked as a spell's own are", () => {
  const good = (e) => assert.deepEqual(problems(clean(e)), []);
  const bad = (e, re) => assert.match(JSON.stringify(problems(clean(e))), re);
  for (const e of [mantle(), orb(), dart(), balm(), pyre(), slow(), flame()]) good(e);
  good(mantle({ again: later({ target: { area: { shape: "line", size: 60, width: 5 } } }) }));
  good(mantle({ again: later({ range: 120, target: { area: { shape: "cylinder", size: 10, height: 20 } } }) }));
  bad(mantle({ again: { time: "action", effects: mantle().again.effects } }), /all three \(`target` and `range` are missing\)/);
  bad(mantle({ again: { time: "action", range: 30, target: { creature: { count: 1 } } } }), /`effects` is missing/);
  bad(mantle({ again: { time: "action", higher: { slot: { damage: "1d8" } } } }), /all three/);
  bad(mantle({ again: later({ aim: "new" }) }), /again\.aim` is not for a later action with steps/);
  bad(mantle({ again: later({ open: true }) }), /again\.open` is not for a later action with steps/);
  bad(mantle({ again: later({ move: 30 }) }), /again\.move` is not for a later action with steps/);
  bad(mantle({ again: later({ time: "reaction" }) }), /again\.time/);
  bad(mantle({ again: later({ extra: 1 }) }), /not something a spell's later action has|again\.extra/);
  bad(mantle({ duration: "instant", concentration: false }), /duration/);
  // the aim
  bad(mantle({ again: later({ range: 0 }) }), /again\.range: 0 is not allowed/);
  bad(mantle({ again: later({ target: { wall: {} }, range: "touch" }) }), /a map object or a wall is not built/);
  bad(mantle({ again: later({ target: { object: {} }, range: 30 }) }), /a map object or a wall is not built/);
  // (#1119: `target.creature.types` is built for a later action now, as Dismissal's: a creature of another type is an invalid target. It was refused here before; see send-home.test.js.)
  assert.deepEqual(lintEntry("spells", clean(mantle({ again: later({ target: { creature: { count: 1, types: ["undead"] } }, range: 30 }) })), { strict: false }), []);
  bad(mantle({ again: later({ target: { creature: { count: 1, dead: true } }, range: 30 }) }), /target\.creature\.dead` is not built/);
  bad(mantle({ again: later({ target: { area: { shape: "line", size: 30, placed: true } }, range: 60 }) }), /target\.area\.placed` is not for a later action/);
  bad(mantle({ again: later({ target: { area: { shape: "sphere", size: 10, count: 3 } }, range: 60 }) }), /target\.area\.count` is not for a later action/);
  bad(mantle({ again: later({ target: { area: { shape: "line", size: 30 } }, range: 60 }) }), /a Line starts from the caster/);
  bad(mantle({ again: later({ target: { area: { shape: "blob", size: 10 } } }) }), /in `again`: unknown area shape/);
  bad(mantle({ again: later({ target: { area: { shape: "sphere", size: 20000 } }, range: 60 }) }), /again\.target\.area\.size: 20000 is not allowed/);
  bad(mantle({ again: later({ range: 5000, target: { creature: { count: 1 } } }) }), /again\.range: 5000 is not allowed/);
  // the steps
  bad(mantle({ again: later({ effects: [] }) }), /in `again`: effects must be a non-empty list/);
  bad(mantle({ again: later({ effects: [{ damage: "4d8", type: "plasma" }] }) }), /in `again`/);
  bad(mantle({ again: later({ effects: [{ manual: "The DM burns them." }] }) }), /later action has a manual step|working step/);
  bad(mantle({ again: later({ range: "self", target: { self: true }, effects: [{ teleport: 30 }] }) }), /`teleport` step is not for a later action/);
  bad(mantle({ again: later({ range: 30, target: { creature: { count: 1 } }, effects: [{ counter: "spell" }] }) }), /`counter` step is not for a later action/);
  bad(mantle({ again: later({ range: "self", target: { self: true }, effects: [{ save: "con", onFail: [{ damage: "1d6", type: "fire" }] }] }) }), /in `again`/);      // the caster saving against its own later action
  bad(mantle({ again: later({ higher: { slot: { damage: "lots" } } }) }), /again\.higher\.slot\.damage must be dice/);
  bad(mantle({ again: later({ higher: { targets: { 5: 2 } } }) }), /in `again`: `higher\.targets` is for a spell aimed at creatures/);
  bad(mantle({ time: "bonus", hit: { with: "melee" } }), /not for a spell with `hit`/);
  // a manual spell may have one; an auto spell's later action may not hand a step to the DM
  good(mantle({ tier: "assist", again: later({ effects: [...mantle().again.effects, { manual: "The DM sets alight what can burn." }] }) }));
  bad(mantle({ again: later({ effects: [...mantle().again.effects, { manual: "The DM sets alight what can burn." }] }) }), /marked auto but its later action has a manual step/);
});

test("the later action as a record: its own aim and harm, the spell's id and level; the budgets count it", () => {
  const p = laterOf(clean(mantle()));
  assert.equal(p.aim, "area"); assert.equal(p.area.shape, "cone"); assert.equal(p.harmful, true); assert.equal(p.id, "hb-againsteps-mantle"); assert.equal(p.level, 3);
  assert.equal(laterOf(clean(balm())).harmful, false);
  assert.equal(laterOf(clean(balm())).aim, "self");
  assert.equal(laterOf(SPELLS["call-lightning"].def), null, "a later action that runs the spell's own steps has no record of its own");
  // every aim the lint lets through is one the engine can aim
  for (const e of [mantle(), orb(), dart(), balm(), pyre(), slow(), flame()]) assert.notEqual(laterOf(clean(e)).aim, "none", e.id);
  // The cast is one step on the caster; the later action is a cone of 4d8 (10d8 at a 9th-level slot) on everyone at the table.
  const w = workOf("spells", clean(mantle()));
  assert.match(w.what, /later action/); assert.match(w.diceWhat, /later action/);
  assert.ok(w.dice >= 10, `the dice counted are the later action's (${w.dice})`);
  const heavy = clean(mantle({ again: later({ effects: [{ save: "dex", half: true, onFail: [{ damage: "200d8", type: "fire" }] }] }) }));
  assert.match(JSON.stringify(problems(heavy)), /dice|200d8/);
  assert.equal(typeof budget, "function");
});

test("no SRD spell uses the form (#1021's survey), and the reader says it", () => {
  // (#1119: Dispel Evil and Good's Dismissal and Break Enchantment are the SRD's one use of the form.)
  for (const sp of Object.values(SPELLS)) assert.equal(laterOf(sp.def) === null, sp.id !== "dispel-evil-and-good", sp.id);
  const read = (e) => readEntry("spells", clean(e));
  const r = read(mantle()), text = r.lines.join("\n");
  assert.deepEqual(r.problems, []);
  assert.match(text, /as an action, the caster can do something else than the cast did/);
  assert.match(text, /15-foot cone|cone/i);
  assert.match(text, /4d8/);
  assert.match(text, /are the cast's/);
  assert.match(read(dart()).lines.join("\n"), /as a Bonus Action/);
  assert.deepEqual(read(dart()).problems, []);
  assert.deepEqual(read(pyre()).problems, []);
  assert.deepEqual(read(blaze()).problems, []);
  // every number of the later action is in the reader's list
  const at = r.numbers.map((n) => n.at);
  assert.ok(at.includes("again.target.area.size"), at.join(" "));
  assert.ok(r.numbers.some((n) => n.at.startsWith("again.effects") && n.value === "4d8"), at.join(" "));
  assert.ok(r.numbers.some((n) => n.at.startsWith("again.higher") && n.value === "1d8"), at.join(" "));
  assert.ok(read(orb()).numbers.some((n) => n.at === "again.range" && n.value === 60));
});

// ---------- through apply() ----------
const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" }, BEN = { role: "player", userId: "ben" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const bad = (r, re) => { assert.equal(r.ok, false, "should be refused"); assert.match(r.error, re); };
const ALL = [mantle(), orb(), dart(), balm(), pyre(), blaze(), slow(), flame()].map(clean);
const PACK = { format: "hextable-pack", v: 1, pack: { id: "againsteps", name: "againsteps", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, spells: ALL };
const withPack = (fn) => { const loaded = loadPack(PACK); assert.ok(loaded.ok, JSON.stringify(loaded.problems)); return using(overlayOf([loaded.pack]), fn); };
function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -2, 0], ["rogue", -9, 0], ["cleric", -1, 1]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2 };
  Object.assign(s.entities.wizard, { slots: { ...slots }, slotsMax: { ...slots }, owner: "pat" });
  s.entities.wizard.spells.push(...ALL.map((x) => x.id));
  for (const e of Object.values(s.entities)) { e.maxHp = 300; e.hp = 200; }
  return s;
}
const spawn = (s, monster, q, r, extra = {}) => { const e = s.entities[ok(apply(s, { type: "spawn", monster, at: { q, r }, ...extra }, DM)).events[0].id]; e.hp = e.maxHp = 300; e.abil.dex = 1; e.abil.con = 1; e.abil.str = 1; return e; };
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const next = (s, id) => { ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); turnOf(s, id); };
const fxOf = (s, spell) => effectsOf(s).find((x) => x.spell === spell);
const acAdd = (s, e) => modifiers(s, e, "ac").add / 2;      // how many times the mantle's +2 is on the creature
const dmg = (ev) => ev.filter((x) => x.type === "damage");
const dice = (ev) => dmg(ev)[0]?.parts?.[0]?.dice?.length ?? dmg(ev)[0]?.dice?.length;

test("the cast gives its benefit once and hurts nobody; the later action makes its own save and damage at its own aim, at the cast's DC", () => withPack(() => {
  const s = field();
  const near = spawn(s, "goblin-warrior", 2, 0), far = spawn(s, "goblin-warrior", 8, 0);
  fight(s); turnOf(s, "wizard");
  const hp = near.hp;
  const cast = ok(apply(s, { type: "cast", actor: "wizard", spell: "hb-againsteps-mantle" }, PAT)).events;
  assert.equal(cast.filter((x) => x.type === "save" || x.type === "damage").length, 0, "the cast makes no save and does no damage: those are the later action's");
  assert.equal(s.entities[near.id].hp, hp);
  assert.equal(acAdd(s, s.entities.wizard), 1, "the cast's +2 AC is on its caster");
  const fx = fxOf(s, "hb-againsteps-mantle");
  assert.equal(fx.level, 3); assert.equal(fx.source, "wizard");
  // no time left this turn: the cast took the action
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 2, r: 0 } }, PAT), /action/i);
  next(s, "wizard");
  const slots = structuredClone(s.entities.wizard.slots), n = effectsOf(s).length;
  const ev = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 2, r: 0 } }, PAT)).events;
  const act = ev.find((x) => x.type === "act");
  assert.equal(act.action, "again:hb-againsteps-mantle"); assert.equal(act.name, "Ember Mantle");
  assert.deepEqual(act.targets, [near.id], "the cone catches the goblin beside the caster and not the far one, and not the caster");
  assert.ok(act.hexes.length > 0);
  const save = ev.find((x) => x.type === "save");
  assert.equal(save.id, near.id); assert.equal(save.abil, "dex");
  assert.equal(save.dc, 8 + s.entities.wizard.prof + Math.floor((s.entities.wizard.abil.int - 10) / 2), "the save is against the caster's spell save DC");
  assert.equal(dmg(ev).length, 1); assert.equal(dmg(ev)[0].target, near.id);
  assert.ok(s.entities[near.id].hp < hp);
  assert.equal(s.entities[far.id].hp, 300);
  // not a casting: no slot, no cast event, the effect is the one running; the buff is not applied a second time
  assert.deepEqual(s.entities.wizard.slots, slots);
  assert.equal(ev.some((x) => x.type === "cast"), false);
  assert.equal(effectsOf(s).length, n);
  assert.equal(acAdd(s, s.entities.wizard), 1, "the cast's benefit is applied once: the later action does not run the cast's steps");
  assert.equal(s.encounter.budget.action, 0, "it spent the Magic action");
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 2, r: 0 } }, PAT), /action/i);
  // refusals: no direction; another player's caster; an effect that is not the actor's
  next(s, "wizard");
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id }, PAT), /Pick a direction/);
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 2, r: 0 } }, BEN), /./);
  bad(apply(s, { type: "again", actor: "fighter", effect: fx.id, hex: { q: 2, r: 0 } }, DM), /isn't/);
  assert.equal(s.encounter.budget.action, 1, "a refusal spends nothing");
}));

test("an upcast: the later action's dice grow by its own `higher` for the slot the spell was cast with", () => withPack(() => {
  const rolled = (slot) => {
    const s = field();
    spawn(s, "goblin-warrior", 2, 0);
    fight(s); turnOf(s, "wizard");
    ok(apply(s, { type: "cast", actor: "wizard", spell: "hb-againsteps-mantle", slot }, PAT));
    const fx = fxOf(s, "hb-againsteps-mantle");
    assert.equal(fx.level, slot);
    next(s, "wizard");
    const ev = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 2, r: 0 } }, PAT)).events;
    const d = dmg(ev)[0];
    return (d.parts ?? [d]).reduce((n, p) => n + (p.dice?.length ?? 0), 0) || JSON.stringify(d);
  };
  assert.equal(rolled(3), 4, "4d8 at the spell's own level");
  assert.equal(rolled(5), 6, "6d8 with a level 5 slot: 1d8 more for each level above 3");
}));

test("a cantrip's later action grows with the caster's level now; a spell attack at one creature uses the caster's attack bonus", () => withPack(() => {
  const s = field();
  const foe = spawn(s, "goblin-warrior", 4, 0);
  foe.ac = 1;
  fight(s); turnOf(s, "wizard");
  s.entities.wizard.level = 11;
  ok(apply(s, { type: "cast", actor: "wizard", spell: "hb-againsteps-flame" }, PAT));
  const fx = fxOf(s, "hb-againsteps-flame");
  next(s, "wizard");
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id }, PAT), /Pick a target/);
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id, target: "wizard" }, PAT), /another target/);
  const ev = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, target: foe.id }, PAT)).events;
  const atk = ev.find((x) => x.type === "attack");
  assert.ok(atk, "a spell attack roll is made");
  assert.equal(atk.target, foe.id);
  if (atk.hit && !atk.crit) { const d = dmg(ev)[0]; assert.equal((d.parts ?? [d]).reduce((n, p) => n + (p.dice?.length ?? 0), 0), 3, "3d8 at character level 11"); }
}));

test("a later action on the caster (healing) is not harmful: outside a fight it is taken, free, and starts none", () => withPack(() => {
  const s = field();
  spawn(s, "goblin-warrior", 3, 0);
  ok(apply(s, { type: "cast", actor: "wizard", spell: "hb-againsteps-balm" }, PAT));
  const fx = fxOf(s, "hb-againsteps-balm");
  s.entities.wizard.hp = 100;
  const ev = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id }, PAT)).events;
  assert.equal(s.encounter, null);
  assert.ok(s.entities.wizard.hp > 100);
  assert.ok(ev.some((x) => x.type === "heal"));
  assert.equal(acAdd(s, s.entities.wizard), 1);
}));

test("outside a fight a harmful later action at a known creature starts the fight and is not taken", () => withPack(() => {
  for (const [spell, aim] of [["hb-againsteps-dart", (foe) => ({ target: foe.id })], ["hb-againsteps-mantle", () => ({ hex: { q: 2, r: 0 } })], ["hb-againsteps-orb", () => ({ hex: { q: 2, r: 0 } })]]) {
    const s = field();
    const foe = spawn(s, "goblin-warrior", 2, 0);
    ok(apply(s, { type: "cast", actor: "wizard", spell }, PAT));
    assert.equal(s.encounter, null, "the cast is a benefit on the caster: it starts no fight");
    const fx = fxOf(s, spell), seed = structuredClone(s.rng);
    const ev = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, ...aim(foe) }, PAT)).events;
    assert.ok(s.encounter, `${spell}: the fight starts`);
    assert.equal(ev.some((x) => x.type === "act" || x.type === "damage" || x.type === "save" || x.type === "attack"), false, `${spell}: the later action is not taken`);
    assert.equal(s.entities[foe.id].hp, 300);
    assert.ok(seed);
  }
}));

test("Concentration ending stops the later action, and ends what its steps put on a creature", () => withPack(() => {
  const s = field();
  const foe = spawn(s, "goblin-warrior", 3, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "hb-againsteps-slow" }, PAT));
  const fx = fxOf(s, "hb-againsteps-slow");
  next(s, "wizard");
  const ev = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, target: foe.id }, PAT)).events;
  assert.equal(ev.find((x) => x.type === "save").abil, "str");
  assert.ok(s.entities[foe.id].cond.restrained, "the goblin (Strength 1) is Restrained");
  assert.equal(effectsOf(s).filter((x) => x.spell === "hb-againsteps-slow").length, 1, "what the later steps make joins the effect the cast began");
  assert.ok(fxOf(s, "hb-againsteps-slow").parts.some((p) => p.target === foe.id));
  ok(apply(s, { type: "endEffect", effect: fx.id }, PAT));      // the caster drops Concentration
  assert.equal(fxOf(s, "hb-againsteps-slow"), undefined);
  assert.equal(!!s.entities[foe.id].cond.restrained, false, "the part the later action made ends with the spell");
  assert.equal(acAdd(s, s.entities.wizard), 0);
  next(s, "wizard");
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id, target: foe.id }, PAT), /No such effect/);
  // and by damage: a new cast, then Concentration is broken by another Concentration spell
  ok(apply(s, { type: "cast", actor: "wizard", spell: "hb-againsteps-mantle" }, PAT));
  const fx2 = fxOf(s, "hb-againsteps-mantle");
  next(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "hb-againsteps-orb" }, PAT));
  assert.equal(fxOf(s, "hb-againsteps-mantle"), undefined, "concentrating on another spell ended the first");
  next(s, "wizard");
  bad(apply(s, { type: "again", actor: "wizard", effect: fx2.id, hex: { q: 2, r: 0 } }, PAT), /No such effect/);
}));

test("a point aim: within the later action's own range from the caster, and a player only where the party has seen", () => withPack(() => {
  const s = field();
  const seen = spawn(s, "goblin-warrior", 3, 0), lurker = spawn(s, "goblin-warrior", 10, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "hb-againsteps-orb" }, PAT));
  const fx = fxOf(s, "hb-againsteps-orb");
  next(s, "wizard");
  s.map.regions.push({ id: "r1", name: "Hid", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 9), revealed: false });
  const rng = JSON.stringify(s.rng), hp = s.entities[lurker.id].hp;
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 13, r: 0 } }, PAT), /Pick a place the party has seen/);       // beyond 60 feet and unexplored: the same answer, the range is not told
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 10, r: 0 } }, PAT), /Pick a place the party has seen for Storm Mantle\.$/);
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 8, r: 0 } }, PAT), /part of its area would lie where the party has not been/);
  assert.equal(JSON.stringify(s.rng), rng, "no die was rolled for a refusal");
  assert.equal(s.entities[lurker.id].hp, hp);
  assert.equal(s.encounter.budget.action, 1);
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id }, PAT), /Pick where/);
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 3, r: 0 }, target: seen.id }, PAT), /leave out "target"/);
  // explored, in range: taken
  const ev = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 3, r: 0 } }, PAT)).events;
  assert.deepEqual(ev.find((x) => x.type === "act").targets, [seen.id]);
  assert.equal(ev.find((x) => x.type === "save").id, seen.id);
  // the range is the later action's own (60 feet), not the spell's (Self)
  for (const k of s.map.regions) k.revealed = true;
  next(s, "wizard");
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 13, r: 0 } }, PAT), /reaches 60 ft/);
  // the DM is not held to the explored rule
  s.map.regions[s.map.regions.length - 1].revealed = false;
  const dm = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 10, r: 0 } }, DM)).events;
  assert.ok(dm.find((x) => x.type === "act").targets.includes(lurker.id));
}));

test("beside a zone with `caster` and `still` (#1044): the line goes out from the caster and the aura stays", () => withPack(() => {
  const s = field();
  const foe = spawn(s, "goblin-warrior", 3, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "hb-againsteps-blaze" }, PAT));
  const fx = fxOf(s, "hb-againsteps-blaze");
  assert.ok(fx.zone, "the cast laid the zone");
  next(s, "wizard");
  const before = s.entities[foe.id].hp;
  const ev = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 3, r: 0 } }, PAT)).events;
  assert.ok(ev.some((x) => x.type === "save" && x.abil === "dex"), "the line's own save");
  assert.ok(s.entities[foe.id].hp <= before);
  assert.ok(fxOf(s, "hb-againsteps-blaze").zone, "the zone is still there");
}));

test("beside a zone: the mantle's own area still goes off at the end of a turn, and the later action is the cone", () => withPack(() => {
  const s = field();
  const foe = spawn(s, "goblin-warrior", 1, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "hb-againsteps-pyre" }, PAT));
  const fx = fxOf(s, "hb-againsteps-pyre");
  assert.ok(fx.zone, "the cast laid the zone");
  next(s, "wizard");
  const before = s.entities[foe.id].hp;
  assert.ok(before < 300, "the zone burned the goblin beside the caster at the end of its turn");
  const ev = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 1, r: 0 } }, PAT)).events;
  assert.equal(ev.find((x) => x.type === "save").abil, "dex");
  assert.ok(s.entities[foe.id].hp < before);
  assert.ok(fxOf(s, "hb-againsteps-pyre").zone, "the zone is still there");
  bad(apply(s, { type: "moveZone", actor: "wizard", effect: fx.id, to: { q: 2, r: 0 } }, PAT), /./);
}));
