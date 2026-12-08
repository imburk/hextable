// #1483 (DEBT T249 (1), (3)): twins for what was left of "a roll is made as if the creatures the party does not know of were not there; the DM alone is told". Each plays the real actions through the table
// server with the hidden creature alive, dead and gone (put in once the fight is on, so it is not in it; the plain world burns its id, DEBT T11), then Pat's check, four turns ended by the DM and Pat's check
// again, so that the dice of later rolls are compared. Each asserts its hidden case (by the rules, every creature counted, as the roll is about to be made) and what the DM is told.
//   (1) an attacker the party does not know of for another reason than the Hide action, with a second such creature:
//       - in a room players have not seen: with no fight on, its room is shown before it acts, so it is known when it rolls and the second one, in another such room, is not counted (#1467: probe); with
//         a fight on it is outside the battle and the action is refused in every world (probe);
//       - in the dark under `light`, a wolf biting Pat's wizard with a second wolf beside the wizard: the wizard does not see it, so the bite has Advantage with or without Pack Tactics (probe);
//       - in the dark, an archer shooting Pat's wizard with a creature beside the archer; out of sight under `los`, a wolf biting Pat's wizard (down, behind a wall from the party) with a creature beside
//         the wolf, and a wolf biting a creature the party sees with a second wolf beside it; in the dark, a rogue shooting Pat's wizard with an ally beside the wizard (Sneak Attack). Fixed in #1483:
//         the real state was read (a d20 more or less, the dice of every later roll, Sneak Attack dice on the wizard); the `alive` twins fail with resolve.js `lurkersFor` handing nothing.
//   (3) - a mount the DM hid under a rider the party sees: Pat's javelin at the rider and the rider's own attack (probes); the rider knocked Prone saves to stay on (fixed in #1486,
//         DEBT T253 (1): nothing is rolled, the DM alone is told);
//       - Stealth Attack by a creature not of the party: the shot (probe); the end of its turn behind cover (fixed in #1486, DEBT T253 (2): an enemy the
//         party does not know of is left out, the DM alone is told);
//       - the brain of a foe that took the Hide action: the spell a caster picks with a creature the DM hid beside it (probe: it hides, so that creature does not see it and the brain weighs no close
//         combat either way); where it aims an area is fixed in #1483 (ai.js `unseenPlanner`) and held by the rules test alone, since a twin stops being one where the area finds the creature
//         (DEBT T240 (1)); where it walks (fixed in #1486, DEBT T253 (3): world.js `unknownTo` reads it as the party knows of it but for its hiding);
//       - a creature that is hiding takes the Hide action again: refused in every world (probe).
// After the roll the turns are ended by the DM, not played by the brain: the brain of a creature the party does not know of plans on the real state (the ruling of #1468), and a rider on a mount the DM hid
// does not walk as one on foot does (DEBT W12). The rules tests are packages/rules/test/unknown-rolls.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../../rules/src/ai.js";
import { derive } from "../../rules/src/derive.js";
import { current, makeEntity } from "../../rules/src/engine.js";
import { hostile, living, up } from "../../rules/src/engine/shared.js";
import { incapacitated, judge, realState } from "../../rules/src/modifiers.js";
import { die } from "../../rules/src/rng.js";
import { apart } from "../../rules/src/space.js";
import { canSee } from "../../rules/src/sight.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const who_ = (w, name) => w.state.entities[name] ?? byName(w, name);
const AWAY = { q: -9, r: 0 };      // outside the arena: a creature spawned here and put in by hand does not join the fight
const WHO = ["alive", "dead", "nobody"];
const PARTY = ["wizard", "fighter", "rogue", "cleric"];
const FAR = [{ q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }, { q: -6, r: -2 }];
// An open field with nothing on it but the party (wizard, fighter, rogue, cleric at `party`), all Pat's. `where`: "rooms" (two rooms players have not seen, east of the party: q of 5 or more, r of 0 or
// more and r below 0), "dark" (the `light` rule, no light, a party with no Darkvision), "los" (the `los` rule), or none.
const field = (w, party, where) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  let left = PARTY.map((id, i) => [id, party[i]]);
  for (let n = 0; left.length && n < 4; n++) left = left.filter(([id, to]) => w.act("dm", { type: "place", actor: id, to }) !== undefined);
  assert.equal(left.length, 0, "the party is placed");
  for (const id of PARTY) Object.assign(s.entities[id], { owner: w.ids.Pat, ownerName: "Pat", hp: 300, maxHp: 300 });       // the fight lasts the turns
  if (where === "rooms") {
    const east = Object.keys(lv.tiles).filter((k) => Number(k.split(",")[0]) >= 5), south = (k) => Number(k.split(",")[1]) >= 0;
    s.map.regions.push({ id: "south", name: "South room", level: lv.id, hexes: east.filter(south), revealed: false }, { id: "north", name: "North room", level: lv.id, hexes: east.filter((k) => !south(k)), revealed: false });
  }
  if (where === "dark" || where === "los") w.must({ type: "setting", key: "sight", value: where === "dark" ? "light" : "los" });
  if (where === "dark") { lv.light = "dark"; for (const id of PARTY) { s.entities[id].senses = {}; delete s.entities[id].light; } }
};
const seen = (w, at, monster = "goblin-warrior", name = "Seen", more = {}) => { w.must({ type: "spawn", monster, at, name }); return Object.assign(byName(w, name), { hp: 500, maxHp: 500 }, more); };
// A level 9 Rogue (Thief), Pat's or (`more`) the foes'.
const sly = { name: "Sly", class: "rogue", level: 9, subclass: "thief", abilities: { str: 10, dex: 18, con: 14, int: 12, wis: 12, cha: 10 }, skills: ["stealth", "perception", "acrobatics", "deception"], expertise: ["stealth", "perception", "acrobatics", "deception"], weapons: ["rapier", "shortbow", "club"] };
const hero = (w, at, more = {}) => { w.state.entities.hero = makeEntity(derive(sly).record, { id: "hero", kind: "pc", side: "party", pos: { ...at, z: 0 } }); Object.assign(w.state.entities.hero, { owner: w.ids.Pat, ownerName: "Pat" }, more); };
const FOE = { side: "foe", owner: null, ownerName: null };
// Creatures the party does not know of: each of `list` ({ name, monster, at, side, shown, more }) is spawned hidden outside the arena and put by hand; `shown`: it is not hidden by the DM (it stands where
// the party does not see it); `then(w, made)` runs with the ones that are there.
const lurkers = (who, list, then = () => {}) => (w) => {
  const s = w.state, made = [];
  for (const k of list) {
    w.must({ type: "spawn", monster: k.monster ?? "goblin-warrior", at: AWAY, name: k.name, hidden: true });
    const o = byName(w, k.name);
    Object.assign(o, { pos: { ...k.at, z: 0 }, side: k.side ?? "wild" }, k.more ?? {});
    if (k.shown) delete o.hidden;
    if (who === "dead") { o.hp = 0; o.dead = true; }
    if (who === "nobody") delete s.entities[o.id];
    else { made.push(o); assert.ok(unknown(s, o) && !s.encounter?.order.some((x) => x.id === o.id), "the party does not know of it, and it is not in the fight"); }
  }
  if (who === "alive") then(w, made);
};
const burn = (list) => (w) => { for (const k of list) { w.must({ type: "spawn", monster: k.monster ?? "goblin-warrior", at: AWAY, name: k.name, hidden: true }); delete w.state.entities[byName(w, k.name).id]; } };
const check = { by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } };
// One turn's step: the DM ends it.
const pass = { by: "dm", allowError: true, act: (w) => (w.state.encounter ? { type: "endTurn", actor: current(w.state) } : { type: "check", actor: "cleric", skill: "athletics" }) };
// The brain's action for the creature whose turn it is (the DM's auto-play sends it).
const brain = { by: "dm", allowError: true, act: (w) => { const s = w.state, id = current(s); return (s.entities[id].side === "party" ? null : aiStep(s, id)) ?? { type: "endTurn", actor: id }; } };
const turnOf = (name) => (w) => { const id = who_(w, name).id; for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id, "the turn"); };
const events = (world, who) => world.raw[who].flatMap((m) => m.events ?? []);
const errors = (w) => w.raw.dm.filter((m) => m.t === "error").map((m) => m.error);
// By the rules, every living creature counted, as the roll is about to be made.
const closeTo = (s, e) => living(s).some((o) => up(o) && hostile(o, e) && !incapacitated(o) && apart(s, o, e) <= 1 && canSee(s, o, e) !== "no");
const pack = (s, e, t) => realState(() => judge("ally.adjacentToTarget", { attacker: e, target: t }, s));
const crowded = (s, e, t) => realState(() => judge("enemy.adjacent", { attacker: e, target: t }, s));
const flanked = (s, e, t) => living(s).some((o) => o.id !== e.id && up(o) && !incapacitated(o) && hostile(o, t) && apart(s, o, t) <= 1);
// The table's dice are drawn, the same number in both worlds, until the next two d20s are as wanted: the hidden creature draws none.
const settle = (w, ok) => { for (let i = 0; i < 4000; i++) { const g = { rng: structuredClone(w.state.rng) }; if (ok(die(g, 20), die(g, 20))) return; die(w.state, 20); } assert.fail("no such dice"); };
const rising = (a, b) => a > 1 && a < 20 && b > a && b < 20;      // the second d20 is the higher: a mode that keeps another die than the table with nobody there would show

// One case. `c`: { where, party, setup(w), fight, lurk, then, turn, before(w), rules(s, w), alive, none, steps, attacker, known, names, roll(x), told(notes), deadToo, refused, todo, after(res) }.
//   `attacker`: the creature whose roll it is, and `known`: does the party know of it as the roll is about to be made; `names`: the names Pat must never be sent; `refused`: the DM's action is refused with this;
//   `todo`: the twin does not hold yet (the DEBT id that says why): then only the twin is run.
function play(name, c) {
  for (const who of WHO) test(`${name} (${who}), as with none there`, c.todo && who === "alive" ? { todo: c.todo } : {}, () => {
    const res = twin({
      players: ["Pat"],
      setup(w) { field(w, c.party, c.where); c.setup(w); },
      steps: [
        check,
        ...(c.fight === false ? [] : [{ by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } }, turnOf(c.turn)]),
        // What the rules give the roll as it is about to be made, every living creature counted; then the table is set for it.
        (w) => { settle(w, c.dice ?? rising); c.before?.(w); w.byRules = c.rules(w.state, w); if (c.attacker) w.known = !unknown(w.state, who_(w, c.attacker)); w.sentBefore = events(w, "Pat").length; w.dmBefore = events(w, "dm").length; w.errBefore = errors(w).length; },
        ...c.steps,
        (w) => {
          const dm = events(w, "dm").slice(w.dmBefore);
          w.sent = events(w, "Pat").slice(w.sentBefore); w.dmEvents = dm; w.dmRoll = dm.findLast((e) => e.type === "attack");
          w.dmTold = dm.filter((e) => e.type === "manual").map((e) => e.text); w.err = errors(w).slice(w.errBefore);
        },
        check, pass, pass, pass, pass, check,
      ],
    }, { hide: lurkers(who, c.lurk, c.then), plain: burn(c.lurk), at: c.fight === false ? 1 : 3 });
    if (c.todo) return;
    const hidden = res.hidden;
    for (const n of c.names ?? c.lurk.map((k) => k.name)) assert.ok(!JSON.stringify(hidden.raw.Pat).includes(n), `Pat is told nothing of ${n}`);
    // The hidden case happened: by the rules, every creature counted, the creature is where it changes the roll (alive), and with it dead or nobody there, nothing is.
    assert.deepEqual(hidden.w.byRules, who === "alive" ? c.alive : c.none, "the hidden case happened");
    assert.deepEqual(res.plain.w.byRules, c.none);
    if (c.attacker) assert.equal(hidden.w.known, c.known, "what the party knows of the attacker");
    assert.equal(hidden.w.sent.some((e) => e.type === "manual"), false, "Pat is sent no note");
    if (c.refused) { for (const w of [hidden.w, res.plain.w]) assert.deepEqual(w.err, [c.refused]); assert.equal(hidden.w.dmRoll, undefined, "no roll"); return; }
    assert.deepEqual(hidden.w.err, []);
    // The roll, as the DM is sent it: the one of the table with nobody there.
    const x = hidden.w.dmRoll;
    assert.ok(x && c.roll(x, hidden.w.dmEvents), `the roll was made, as with nobody there: ${JSON.stringify(x)}`);
    assert.deepEqual(x, res.plain.w.dmRoll, "the DM's own event of the roll is the same in both worlds");
    // The DM alone is told, only with the creature alive.
    assert.equal(res.plain.w.dmTold.length, 0, `nothing to tell in the plain world: ${JSON.stringify(res.plain.w.dmTold)}`);
    if (who === "alive" || (who === "dead" && c.deadToo)) c.told(hidden.w.dmTold);
    else assert.equal(hidden.w.dmTold.length, 0, `nothing to tell with the creature dead or gone: ${JSON.stringify(hidden.w.dmTold)}`);
    c.after?.(res, who);
  });
}
const one = (re) => (notes) => { assert.equal(notes.length, 1, `one note: ${JSON.stringify(notes)}`); assert.match(notes[0], re); };
const none = (notes) => assert.equal(notes.length, 0, `nothing to tell: ${JSON.stringify(notes)}`);
const bite = (target = () => "wizard") => ({ by: "dm", allowError: true, act: (w) => ({ type: "act", actor: byName(w, "Biter").id, action: "bite", target: target(w) }) });
const second = [{ name: "Lurker", monster: "wolf", at: { q: 5, r: -1 }, side: "foe", shown: true }];      // a second wolf beside the wizard at 4,0, not hidden by the DM: it stands where the party does not see it

// ---------- (1) an attacker the party does not know of for another reason than the Hide action ----------
// Rooms. Biter, a wolf in the south room (at 5,0), bites Pat's wizard (at 4,0), with a second wolf in the north room (at 5,-1). No fight is on: the bite shows Biter's room and starts the fight, and Biter
// bites on its turn, known to the party; the second wolf is not counted (#1467), and the DM is told.
play("a wolf in a room players have not seen bites Pat's wizard, with a second wolf in another such room: its room is shown first", {
  where: "rooms", party: [{ q: 4, r: 0 }, FAR[0], FAR[1], FAR[2]], fight: false, lurk: second, attacker: "Biter", known: false,
  setup(w) { seen(w, { q: 5, r: 0 }, "wolf", "Biter"); },
  before: (w) => { w.state.entities.wizard.ac = -40; },
  rules: (s, w) => pack(s, byName(w, "Biter"), s.entities.wizard), alive: true, none: false,
  steps: [bite(), (w) => { assert.ok(w.state.encounter && !unknown(w.state, byName(w, "Biter")), "the fight is on and the party knows of Biter"); turnOf("Biter")(w); settle(w, rising); }, bite()],
  roll: (x) => x.mode === "normal" && x.rolls.length === 1 && x.hit,
  told: one(/^Biter's Bite against \S+ has Pack Tactics by the rules, because of Lurker, which the party does not know of: Advantage\./),
});
// With a fight on, a creature in a room players have not seen is not in it, and its action is refused, whoever else is there.
play("a wolf in a room players have not seen bites Pat's wizard during a fight, with a second wolf in another such room: refused", {
  where: "rooms", party: [{ q: 4, r: 0 }, FAR[0], FAR[1], FAR[2]], turn: "Seen", lurk: second, attacker: "Biter", known: false,
  setup(w) { seen(w, { q: 5, r: 0 }, "wolf", "Biter"); seen(w, { q: -2, r: 3 }); },
  rules: (s, w) => pack(s, byName(w, "Biter"), s.entities.wizard), alive: true, none: false,
  steps: [bite()], refused: "Biter is outside the battle. Move into the arena to join.",
});
// The `light` rule, no light. Biter bites Pat's wizard, which does not see it: Advantage, with Pack Tactics or without.
play("a wolf in the dark bites Pat's wizard, with a second wolf in the dark beside the wizard: Advantage either way", {
  where: "dark", party: [{ q: 4, r: 0 }, FAR[0], FAR[1], FAR[2]], turn: "Biter", lurk: second, attacker: "Biter", known: false,
  setup(w) { seen(w, { q: 5, r: 0 }, "wolf", "Biter"); },
  before: (w) => { w.state.entities.wizard.ac = -40; },
  rules: (s, w) => pack(s, byName(w, "Biter"), s.entities.wizard), alive: true, none: false,
  steps: [bite()],
  roll: (x) => x.mode === "adv" && x.rolls.length === 2 && JSON.stringify(x.why) === '["attacker in darkness"]' && x.hit,
  told: none,
});
// A goblin archer in the dark (at 0,0) shoots Pat's wizard (at 4,0): Advantage, two d20s. A creature of a third side beside the archer (at -1,0) sees it: by the rules a ranged attack in close combat, and
// the Disadvantage cancels the Advantage, one d20.
play("an archer in the dark shoots Pat's wizard, with a creature in the dark beside the archer", {
  where: "dark", party: [{ q: 4, r: 0 }, FAR[0], FAR[1], FAR[2]], turn: "Archer", lurk: [{ name: "Lurker", at: { q: -1, r: 0 }, shown: true }], attacker: "Archer", known: false,
  setup(w) { seen(w, { q: 0, r: 0 }, "goblin-warrior", "Archer"); },
  before: (w) => { w.state.entities.wizard.ac = -40; },
  rules: (s, w) => closeTo(s, byName(w, "Archer")), alive: true, none: false,
  steps: [{ by: "dm", act: (w) => ({ type: "act", actor: byName(w, "Archer").id, action: "shortbow", target: "wizard" }) }],
  roll: (x) => x.mode === "adv" && x.rolls.length === 2 && JSON.stringify(x.why) === '["attacker in darkness"]' && x.hit,
  told: one(/^Archer's Shortbow is a ranged attack roll with Lurker within 5 feet of Archer, which the party does not know of: by the rules that is Disadvantage\. The engine rolled two d20s/),
});
// The `los` rule. Pat's wizard lies at 0 Hit Points (at 4,0) behind a wall from the rest of the party, so nobody of the party sees Biter beside it (at 5,0). Biter has a feat that gives its attack rolls
// Disadvantage with an enemy beside it; a creature of a third side stands at 6,0. By the rules the Disadvantage cancels the Advantage against the Unconscious wizard: one d20 for two.
const CROWDED = { id: "crowded", name: "Crowded", modifiers: [{ on: "attack.roll", op: "disadvantage", when: ["enemy.adjacent"] }] };
play("a wolf out of the party's sight bites Pat's wizard, which is down, with a creature out of sight beside the wolf", {
  where: "los", party: [{ q: 4, r: 0 }, FAR[0], FAR[1], FAR[2]], turn: "Biter", lurk: [{ name: "Lurker", at: { q: 6, r: 0 }, shown: true }], attacker: "Biter", known: false,
  setup(w) {
    const s = w.state;
    s.map.walls = [{ id: "shut", level: s.map.levels[0].id, kind: "wall", a: [-12.5, -80], b: [-12.5, 80] }];
    const b = seen(w, { q: 5, r: 0 }, "wolf", "Biter"); b.feats = [...(b.feats ?? []), structuredClone(CROWDED)];
    Object.assign(s.entities.wizard, { hp: 0, cond: { ...s.entities.wizard.cond, unconscious: {} } });
  },
  before: (w) => { w.state.entities.wizard.ac = -40; },
  rules: (s, w) => crowded(s, byName(w, "Biter"), s.entities.wizard), alive: true, none: false,
  steps: [bite()],
  roll: (x) => x.mode === "adv" && x.rolls.length === 2 && x.hit,
  told: one(/^Biter's Bite against \S+ has Crowded by the rules, because of Lurker, which the party does not know of: a normal roll\./),
});
// The `los` rule. The party looks through a slot between two walls at a goblin of a third side (Mark, at 4,0). A wolf behind one wall (Biter, at 4,1) bites it, with a second wolf behind the other (at 5,-1):
// Pack Tactics by the rules, two d20s for one.
play("a wolf out of the party's sight bites a creature the party sees, with a second wolf out of sight beside it", {
  where: "los", party: [{ q: -5, r: 0 }, { q: -6, r: 0 }, { q: -7, r: 0 }, { q: -8, r: 0 }], turn: "Biter", lurk: second, attacker: "Biter", known: false,
  setup(w) {
    const s = w.state, lv = s.map.levels[0].id;
    s.map.walls = [{ id: "n", level: lv, kind: "wall", a: [18.5, -1.2], b: [18.5, -9] }, { id: "s", level: lv, kind: "wall", a: [18.5, 1.2], b: [18.5, 9] }];
    seen(w, { q: 4, r: 0 }, "goblin-warrior", "Mark", { side: "wild" }); seen(w, { q: 4, r: 1 }, "wolf", "Biter");
  },
  before: (w) => { byName(w, "Mark").ac = -40; assert.ok(!unknown(w.state, byName(w, "Mark")), "the party sees the target"); },
  rules: (s, w) => pack(s, byName(w, "Biter"), byName(w, "Mark")), alive: true, none: false,
  steps: [bite((w) => byName(w, "Mark").id)],
  roll: (x) => x.mode === "normal" && x.rolls.length === 1 && x.hit,
  told: one(/^Biter's Bite against Mark has Pack Tactics by the rules, because of Lurker, which the party does not know of: Advantage\. The engine rolled one d20/),
});
// Sneak Attack. Sly, a Rogue of the foes' with no Darkvision, in the dark (at 0,0), shoots Pat's wizard (at 4,0): neither sees the other, a normal roll. An ally of Sly's stands beside the wizard (at 5,0):
// by the rules Sneak Attack. None is dealt, as with nobody there (Pat is sent the damage), and the DM is told it is owed.
play("a rogue in the dark shoots Pat's wizard, with an ally of it in the dark beside the wizard", {
  where: "dark", party: [{ q: 4, r: 0 }, FAR[0], FAR[1], FAR[2]], turn: "hero", lurk: [{ name: "Lurker", at: { q: 5, r: 0 }, side: "foe", shown: true }], attacker: "hero", known: false, dice: (a) => a > 1 && a < 20,
  setup(w) { hero(w, { q: 0, r: 0 }, { ...FOE, senses: {} }); },
  before: (w) => { w.state.entities.wizard.ac = -40; },
  rules: (s) => flanked(s, s.entities.hero, s.entities.wizard), alive: true, none: false,
  steps: [{ by: "dm", act: { type: "attack", actor: "hero", attack: "shortbow", target: "wizard" } }],
  roll: (x, ev) => x.mode === "normal" && x.rolls.length === 1 && x.hit && !ev.some((y) => y.type === "note" && /Sneak Attack/.test(y.text)),
  told: one(/^Sly's Shortbow hit \S+, and by the rules it deals Sneak Attack damage \(5d6\) because Lurker is within 5 feet of \S+ and not Incapacitated, which the party does not know of\. The engine dealt none/),
});

// ---------- (3) a mount the DM hid under a rider the party sees ----------
// Seen, a goblin the party sees (at 4,0), rides a wolf the DM hid (alive; dead, the wolf lies there and nobody rides it). Players are sent neither half of the ride (the view's, DEBT W12).
const mount = [{ name: "Mount", monster: "wolf", at: { q: 4, r: 0 }, side: "foe" }];
const mounted = (w, made) => { const m = made[0], r = byName(w, "Seen"); r.riding = { on: m.id, controlled: false, size: m.size ?? "medium" }; m.rider = r.id; };
const rides = (s, w) => !!byName(w, "Seen").riding;
play("Pat's fighter throws a javelin at a rider the party sees, on a mount the DM hid", {
  party: [FAR[0], { q: 0, r: 0 }, FAR[1], FAR[2]], turn: "fighter", lurk: mount, then: mounted,
  setup(w) { seen(w, { q: 4, r: 0 }); },
  before: (w) => { byName(w, "Seen").ac = -40; },
  rules: rides, alive: true, none: false,
  steps: [{ by: "Pat", act: (w) => ({ type: "attack", actor: "fighter", attack: "javelin-thrown", target: byName(w, "Seen").id }) }],
  roll: (x) => x.mode === "normal" && x.rolls.length === 1 && !("cover" in x) && x.hit,
  told: none,
});
play("a rider the party sees, on a mount the DM hid, strikes Pat's wizard", {
  party: [{ q: 3, r: 0 }, FAR[0], FAR[1], FAR[2]], turn: "Seen", lurk: mount, then: mounted, attacker: "Seen", known: true,
  setup(w) { seen(w, { q: 4, r: 0 }); },
  before: (w) => { w.state.entities.wizard.ac = -40; },
  rules: rides, alive: true, none: false,
  steps: [{ by: "dm", act: (w) => ({ type: "act", actor: byName(w, "Seen").id, action: "scimitar", target: "wizard" }) }],
  roll: (x) => x.mode === "normal" && x.rolls.length === 1 && x.hit,
  told: none,
});
// Sly, Pat's Rogue, shoots the rider and trips it (Cunning Strike). By the rules a rider knocked Prone saves (Dexterity, DC 10) or falls off: the engine rolled the save and Pat was sent it, and the fall,
// where with no mount nothing is rolled. Now nothing is rolled and the DM alone is told.
play("Pat's rogue trips a rider the party sees, on a mount the DM hid", {
  party: FAR, turn: "hero", lurk: mount, then: mounted, dice: (a) => a > 1 && a < 20,
  setup(w) { hero(w, { q: 0, r: 0 }); const g = seen(w, { q: 4, r: 0 }); g.ac = -40; g.abil = { ...g.abil, dex: 1 }; seen(w, { q: 5, r: 0 }, "goblin-warrior", "Pal", { side: "party" }); },
  rules: rides, alive: true, none: false,
  steps: [{ by: "Pat", act: (w) => ({ type: "attack", actor: "hero", attack: "shortbow", target: byName(w, "Seen").id, cunning: ["trip"] }) }],
  roll: (x) => x.mode === "normal" && x.rolls.length === 1 && x.hit,
  // Fixed in #1486 (resolve.js `settleRide`): no save is rolled, the rider stays on, Prone, and the DM alone is told.
  told: one(/^Seen is knocked Prone while Seen rides Mount, which the party does not know of: by the rules Seen makes a DC 10 Dexterity saving throw or falls off/),
  after: (res, who) => {
    const w = res.hidden.w, g = byName(w, "Seen");
    const tripped = (x) => x.dmEvents.some((e) => e.type === "cond" && e.cond === "prone" && e.id === byName(x, "Seen").id);
    assert.ok(tripped(w) && tripped(res.plain.w), "tripped in both worlds");
    assert.equal(w.dmEvents.some((e) => e.type === "save" && e.against === "Falling Off"), false, "no save to stay on is rolled");
    assert.equal(!!g.riding, who === "alive", "it stays on the mount");
    assert.deepEqual(g.pos, byName(res.plain.w, "Seen").pos, "where it is, as with nobody there");
  },
});

// ---------- (3) Stealth Attack by a creature not of the party ----------
// Sly, a Thief of the foes' that the party saw, has hidden (at 0,0) and shoots Pat's wizard (at 4,0) with Stealth Attack; the shot does not end its hiding. A creature of its side the DM hid stands beside
// the wizard, and one of a third side beside Sly (it does not see Sly, which hides: no close combat). The roll has Advantage (unseen) and deals Sneak Attack in every world.
const east = [{ q: 4, r: 0 }, { q: 5, r: 0 }, { q: 6, r: 0 }, { q: 7, r: 0 }];
const stealthShot = { by: "dm", act: { type: "attack", actor: "hero", attack: "shortbow", target: "wizard", cunning: ["stealth-attack"] } };
play("a foe that hid shoots Pat's wizard with Stealth Attack, with creatures the DM hid beside the wizard and beside the foe", {
  party: east, turn: "hero", lurk: [{ name: "Lurker", at: { q: -1, r: 0 } }, { name: "Friend", at: { q: 4, r: -1 }, side: "foe" }], dice: (a, b) => a > 1 && a < 20 && b > 1 && b < 20,
  setup(w) { hero(w, { q: 0, r: 0 }, FOE); },
  before: (w) => { w.state.entities.wizard.ac = -40; w.state.entities.hero.hiding = { dc: 30 }; },
  rules: (s) => flanked(s, s.entities.hero, s.entities.wizard), alive: true, none: false,
  steps: [stealthShot, (w) => assert.ok(w.state.entities.hero.hiding, "the shot does not end its hiding")],
  roll: (x, ev) => x.mode === "adv" && JSON.stringify(x.why) === '["attacker hidden"]' && x.hit && ev.some((y) => y.type === "note" && /Sneak Attack, Cunning Strike: Stealth Attack/.test(y.text)),
  told: none,
});
// Then Sly walks behind a wall (Total Cover from the whole party) and ends its turn: its hiding lasts. A creature of a third side the DM hid has a clear line to it there: the engine ended the hiding, and
// Pat was sent `unhidden` and the foe. Now that creature is left out (the party knew of Sly before it hid) and the DM alone is told.
play("a foe that hid ends its turn behind cover after a Stealth Attack, with a creature the DM hid that has a clear line to it", {
  party: east, turn: "hero", lurk: [{ name: "Lurker", at: { q: -4, r: 2 } }], dice: (a, b) => a > 1 && a < 20 && b > 1 && b < 20,
  setup(w) { const s = w.state; s.map.walls = [{ id: "screen", level: s.map.levels[0].id, kind: "wall", a: [2.5, 2.9], b: [2.5, 80] }]; hero(w, { q: 0, r: 0 }, FOE); },
  before: (w) => { w.state.entities.wizard.ac = -40; w.state.entities.hero.hiding = { dc: 30 }; },
  rules: (s, w) => !!byName(w, "Lurker") && up(byName(w, "Lurker")), alive: true, none: false,
  steps: [stealthShot, { by: "dm", act: { type: "move", actor: "hero", to: { q: -2, r: 2 } } }, { by: "dm", act: { type: "endTurn", actor: "hero" } }],
  roll: (x) => x.mode === "adv" && JSON.stringify(x.why) === '["attacker hidden"]' && x.hit,
  // Fixed in #1486 (resolve.js `finishTurn`, `stealthEnds`): the hiding lasts, as with nobody there, and the DM alone is told.
  told: one(/^Sly ends its turn without Three-Quarters or Total Cover from Lurker, which the party does not know of: by the rules its Stealth Attack ends its hiding\./),
  after: (res) => { for (const w of [res.hidden.w, res.plain.w]) assert.ok(w.state.entities.hero.hiding && !w.dmEvents.some((e) => e.type === "unhidden"), "its hiding lasts"); },
});

// ---------- (3) the brain of a foe that took the Hide action ----------
// Pat's wizard, put on the foes' side as a caster the brain plays (at 6,0, knowing Fire Bolt and Acid Splash), has hidden. A creature of a third side the DM hid stands beside it (at 7,0): on the real
// state an enemy beside it, but it does not see the caster, which hides: the brain casts Fire Bolt at the fighter in every world (a probe: it passes with ai.js `unseenPlanner` out too).
play("the brain of a caster that hid picks its spell, with a creature the DM hid beside the caster", {
  party: [{ q: 6, r: 0 }, { q: 2, r: 0 }, { q: 2, r: 1 }, { q: -3, r: 0 }], turn: "wizard", lurk: [{ name: "Lurker", at: { q: 7, r: 0 } }],
  setup(w) { Object.assign(w.state.entities.wizard, { ...FOE, spells: ["fire-bolt", "acid-splash"], slots: {}, attacks: [] }); },
  before: (w) => { w.state.entities.wizard.hiding = { dc: 30 }; w.state.entities.fighter.ac = -40; },
  rules: (s, w) => !!byName(w, "Lurker") && up(byName(w, "Lurker")) && apart(s, byName(w, "Lurker"), s.entities.wizard) <= 1, alive: true, none: false,
  steps: [brain],
  roll: (x, ev) => x.name === "Fire Bolt" && x.target === "fighter" && x.mode === "normal" && x.rolls.length === 1 && ev.some((y) => y.type === "cast" && y.spell === "fire-bolt"),
  // The cast's words end its hiding, so the creature beside it sees it as the bolt is rolled: the roll's own note (#1464).
  told: one(/^\S+'s Fire Bolt is a ranged attack roll with Lurker within 5 feet of \S+, which the party does not know of: by the rules that is Disadvantage\./),
});
// Seen, a goblin the party saw (at 0,0), has hidden; Pat's wizard stands at 3,0. A creature of Seen's side the DM hid stands at 2,0, where Seen would stop to strike: on the real map Seen goes round it and
// strikes from 3,-1, and Pat was sent where it stands when the strike ends its hiding. Now it walks as if that creature were not there.
play("the brain of a foe that hid walks up to Pat's wizard, with a creature the DM hid where it would stop", {
  party: [{ q: 3, r: 0 }, FAR[0], FAR[1], FAR[2]], turn: "Seen", lurk: [{ name: "Lurker", at: { q: 2, r: 0 }, side: "foe" }],
  setup(w) { seen(w, { q: 0, r: 0 }); },
  before: (w) => { byName(w, "Seen").hiding = { dc: 30 }; },
  rules: (s, w) => !!byName(w, "Lurker") && up(byName(w, "Lurker")), alive: true, none: false,
  steps: [brain, brain, brain],
  roll: (x) => x.name === "Scimitar" && x.target === "wizard" && JSON.stringify(x.why) === '["attacker hidden"]',
  // Fixed in #1486 (world.js `unknownTo`): it walks as if Lurker were not there, ends in its space, and the DM alone is told (`sharedSpaceNote`).
  told: one(/^Seen ended its move in the space where Lurker stands, which the party does not know of\./),
  after: (res) => assert.deepEqual(byName(res.hidden.w, "Seen").pos, byName(res.plain.w, "Seen").pos, "it strikes from where it would with nobody there"),
});

// ---------- (3) a creature that is hiding takes the Hide action again ----------
// Refused before any creature is counted (features.js `hideProblem`): the same refusal with a creature the DM hid beside it that sees it, or without.
play("a foe that hid takes the Hide action again, with a creature the DM hid beside it", {
  party: [{ q: 3, r: 0 }, FAR[0], FAR[1], FAR[2]], turn: "Seen", lurk: [{ name: "Lurker", at: { q: -1, r: 0 } }],
  setup(w) { seen(w, { q: 0, r: 0 }); },
  before: (w) => { byName(w, "Seen").hiding = { dc: 30 }; },
  rules: (s, w) => !!byName(w, "Lurker") && up(byName(w, "Lurker")) && apart(s, byName(w, "Lurker"), byName(w, "Seen")) <= 1, alive: true, none: false,
  steps: [{ by: "dm", allowError: true, act: (w) => ({ type: "hide", actor: byName(w, "Seen").id, bonus: true }) }],
  refused: "Seen is already hidden.",
});
