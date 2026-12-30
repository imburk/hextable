// Conjure Celestial's lights (#1395): the caster chooses, creature by creature, which light shines on it. At the cast with the `lights` field; later (a creature enters the Cylinder, ends its
// turn there, the Cylinder moves onto it) the caster's player is asked; where nobody can be asked the light falls by side and the event says so.
// docs/specs/rules-expansion.md, "Build notes: Conjure Celestial's lights (#1395)". Every cast goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { effectsOf } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { mayAsk } from "../src/reactions.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";
import { picks } from "../src/zones.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" }, SAM = { role: "player", userId: "sam" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const json = (v) => JSON.stringify(v);
const turnOf = (s, id) => { for (let i = 0; i < 60 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const at = { q: 3, r: 0 };

// A bare field: the party to the west, the Cylinder (10 feet round `at`) to the east. `owned`: Pat plays the cleric.
function field({ grid, owned = true } = {}) {
  const s = newGame(5, grid ? { grid } : {});
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, [q, r]] of Object.entries({ wizard: [-6, 0], fighter: [-4, 2], rogue: [-4, -2], cleric: [-3, 1] })) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  for (const e of Object.values(s.entities)) { e.maxHp = 400; e.hp = 200; }
  Object.assign(s.entities.cleric, { slots: { 7: 3 }, slotsMax: { 7: 3 } });
  s.entities.cleric.abil.wis = 30; s.entities.cleric.spells.push("conjure-celestial");
  if (owned) Object.assign(s.entities.cleric, { owner: "pat", ownerName: "Pat" });
  return s;
}
const foe = (s, q, r, extra = {}) => {
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r }, ...extra }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[g], { hp: 500, maxHp: 900 }); s.entities[g].abil.dex = 1;
  return g;
};
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
// A fight whose arena holds the cleric alone, so it is the cleric's turn at once: a creature the DM hid stays hidden only outside the arena (a fight reveals those it takes in).
const smallFight = (s) => ok(apply(s, { type: "startEncounter", center: { q: -3, r: 1 }, radius: 1 }, DM));
const fxOf = (s) => effectsOf(s).find((x) => x.spell === "conjure-celestial");
const castAct = (extra = {}) => ({ type: "cast", actor: "cleric", spell: "conjure-celestial", slot: 7, hex: at, ...extra });
const about = (r, id) => r.events.filter((e) => (e.target === id || e.id === id) && ["damage", "heal", "save"].includes(e.type)).map((e) => e.type);
// The fighter (an ally) and a goblin (a foe) stand in the Cylinder; the fight is on and it is the cleric's turn.
function both(opts) {
  const s = field(opts);
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 3, r: 1 } }, DM));
  const g = foe(s, 4, 0);
  fight(s); turnOf(s, "cleric");
  return { s, g };
}

test("the entry says `zone.lights`, lints and reads; the key is refused where the caster has nothing to choose between", () => {
  const d = SPELLS["conjure-celestial"].def, lint = (def) => lintEntry("spells", def, { strict: false }).join("|");
  assert.equal(d.zone.lights, true);
  assert.equal(lint(d), "");
  assert.equal(lintEntry("spells", { ...structuredClone(d), id: "hb-t-pillar", name: "Pillar", source: "homebrew:t", checked: false }, { strict: true, pack: "t" }).join("|"), "", "a homebrew pack may say it");
  const read = readEntry("spell", d);
  assert.deepEqual(read.problems, []);
  assert.match(read.lines.join(" "), /the caster chooses which light shines on it: Healing Light .* Searing Light .* or neither/);
  assert.doesNotMatch(d.text, /the DM overrides the light/);
  assert.match(d.text, /caster chooses/);
  assert.doesNotMatch(d.text, /lights|`/, "the words a player reads have no code word in them");
  assert.ok(!d.effects.some((st) => "manual" in st), "no note that would follow every bathing");
  const with_ = (f) => { const x = structuredClone(d); f(x); return lint(x); };
  assert.match(with_((x) => { x.zone.lights = false; }), /zone\.lights/);
  assert.match(with_((x) => { delete x.zone.seen; }), /zone\.lights/, "only where the caster sees whom it works on");
  assert.match(with_((x) => { x.effects = x.effects.filter((st) => !st.when?.includes("target.ally")); }), /zone\.lights/, "two things to choose between");
  assert.match(lint({ ...structuredClone(SPELLS.moonbeam.def), zone: { ...SPELLS.moonbeam.def.zone, lights: true } }), /zone\.lights/);
});

test("a zone of the same shape without the key is decided by side, as before: nobody is asked", () => {
  const s = field();
  const g = foe(s, 9, 0);
  fight(s); turnOf(s, "cleric");
  ok(apply(s, castAct(), DM));
  delete fxOf(s).zone.src.lights;                                  // the zone as an entry without `lights` would have made it
  assert.equal(picks(fxOf(s)), false); assert.equal(mayAsk(s), false);
  turnOf(s, g);
  s.entities[g].pos = { ...at, z: 0 };
  const r = ok(apply(s, { type: "endTurn", actor: g }, DM));
  assert.equal(s.pending, undefined);
  assert.deepEqual(about(r, g), ["save", "damage"]);
  assert.equal(r.events.find((e) => e.type === "zone").light, undefined);
});

for (const grid of [undefined, "square"]) {
  const on = grid ? "squares" : "hexes";
  test(`${on}: a cast that names Searing Light for an ally and Healing Light for a foe does that, by a player`, () => {
    const { s, g } = both({ grid });
    const r = ok(apply(s, castAct({ lights: { fighter: "searing", [g]: "healing" } }), PAT));
    assert.deepEqual(about(r, "fighter"), ["save", "damage"], json(r.events.map((e) => [e.type, e.target ?? e.id])));
    assert.equal(r.events.find((e) => e.type === "damage" && e.target === "fighter").dtype, "radiant");
    assert.ok(s.entities.fighter.hp < 200, "the ally was seared");
    assert.deepEqual(about(r, g), ["heal"]);
    assert.ok(s.entities[g].hp > 500, "the foe was healed");
    assert.ok(picks(fxOf(s)));
  });

  test(`${on}: a creature that is not named gets the light of its side, and a cast that names nobody plays as before`, () => {
    const { s, g } = both({ grid });
    const twin = structuredClone(s);
    const r = ok(apply(s, castAct({ lights: { fighter: "searing" } }), PAT));
    assert.deepEqual(about(r, g), ["save", "damage"], "the foe, not named: Searing Light");
    assert.deepEqual(about(r, "fighter"), ["save", "damage"]);
    const empty = structuredClone(twin), plain = ok(apply(twin, castAct(), PAT)), none = ok(apply(empty, castAct({ lights: {} }), PAT));
    assert.deepEqual(about(plain, "fighter"), ["heal"]);
    assert.deepEqual(about(plain, g), ["save", "damage"]);
    assert.equal(json(none.events), json(plain.events), "an empty `lights` is no choice");
  });
}

test("`none` at the cast leaves the creature alone and does not use its turn's one go", () => {
  const { s, g } = both();
  const r = ok(apply(s, castAct({ lights: { fighter: "none", [g]: "none" } }), PAT));
  assert.deepEqual(about(r, "fighter"), []); assert.deepEqual(about(r, g), []);
  assert.equal(s.entities.fighter.hp, 200); assert.equal(s.entities[g].hp, 500);
  const fx = fxOf(s);
  assert.equal(fx.zone.last.fighter, undefined); assert.equal(fx.zone.last[g], undefined);
});

test("refusals change nothing: no lights to choose, a bad map, a bad light, an id that is nothing, a hidden creature, a creature outside the Cylinder", () => {
  const s = field();
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 3, r: 1 } }, DM));
  const g = foe(s, 4, 0), ghost = foe(s, 3, -1, { hidden: true });
  smallFight(s); turnOf(s, "cleric");
  assert.equal(s.entities[ghost].hidden, true);
  s.entities.cleric.spells.push("moonbeam"); s.entities.cleric.slots[2] = 1; s.entities.cleric.slotsMax[2] = 1;
  const refused = (act, ctx, re) => {
    const before = json(s), r = apply(s, act, ctx);
    assert.equal(r.ok, false, json(act)); assert.match(r.error, re); assert.deepEqual(r.events, []);
    assert.equal(json(s), before, `nothing changed: ${r.error}`);
    return r.error;
  };
  refused({ type: "cast", actor: "cleric", spell: "moonbeam", slot: 2, hex: at, lights: { fighter: "healing" } }, PAT, /no lights to choose/);
  for (const bad of [null, [], "healing", 7, ["fighter"]]) refused(castAct({ lights: bad }), PAT, /Name a light/);
  for (const bad of ["burning", "ally", 1, null, { a: 1 }, "toString"]) refused(castAct({ lights: { fighter: bad } }), PAT, /Name a light/);
  const nothing = refused(castAct({ lights: { m999: "searing" } }), PAT, /^No such creature\.$/);
  assert.equal(refused(castAct({ lights: { [ghost]: "searing" } }), PAT, /^No such creature\.$/), nothing, "a creature the party does not know of is an id that names nothing");
  assert.equal(refused(castAct({ lights: { [ghost]: "burning" } }), PAT, /^No such creature\.$/), nothing, "whatever light was named for it");
  for (const id of ["__proto__", "constructor", "toString"]) refused(castAct({ lights: JSON.parse(`{"${id}":"searing"}`) }), DM, /^No such creature\.$/);
  // The DM knows of the hidden creature, but the caster does not see it; the wizard is known and stands far from the Cylinder. One answer for both, with no name.
  const far = refused(castAct({ lights: { wizard: "healing" } }), PAT, /a light was named for one that is not/);
  assert.equal(refused(castAct({ lights: { [ghost]: "searing" } }), DM, /a light was named for one that is not/), far);
  assert.doesNotMatch(far, /wizard|Goblin/i);
  // And the cast still works afterwards, the hidden creature left alone.
  const r = ok(apply(s, castAct({ lights: { [g]: "healing" } }), PAT));
  assert.deepEqual(about(r, ghost), []);
  assert.equal(s.entities[ghost].hidden, true);
});

// A later moment: the goblin's turn ends in the Cylinder (the DM put it there, so no entering by walking). Returns the result of the `endTurn`.
function later(owned = true, grid = undefined) {
  const s = field({ owned, grid });
  const g = foe(s, 9, 0);
  fight(s); turnOf(s, "cleric");
  ok(apply(s, castAct(), DM));
  turnOf(s, g);
  s.entities[g].pos = { ...at, z: 0 };
  return { s, g, r: ok(apply(s, { type: "endTurn", actor: g }, DM)) };
}

test("later, the caster's player is asked: the turn waits, only that player gets the question, and the answer is applied", () => {
  assert.equal(mayAsk(field()), false, "no zone up: nothing can stop to ask");
  const { s, g, r } = later();
  assert.equal(mayAsk(s), true);
  assert.deepEqual(r.events.map((e) => e.type), ["reactionAsked"]);
  assert.equal(current(s), g, "the turn has not ended");
  assert.equal(s.entities[g].hp, 500, "nothing happened yet");
  const q = view(s, PAT).prompt;
  assert.deepEqual({ ...q, n: 0 }, { n: 0, reactor: "cleric", trigger: "light", target: g, spell: "conjure-celestial", options: [{ reaction: "healing", name: "Healing Light" }, { reaction: "searing", name: "Searing Light" }] });
  assert.deepEqual(view(s, SAM).prompt, { waiting: true, who: "cleric" }, "another player only waits");
  assert.deepEqual(viewEvents(r.events, s, SAM), [], "and is not sent the question");
  // Somebody else may not answer; an answer that is no light is refused; both leave the question waiting.
  assert.equal(apply(s, { type: "react", prompt: q.n, take: "healing" }, SAM).ok, false);
  assert.equal(apply(s, { type: "react", prompt: q.n, take: "burning" }, PAT).ok, false);
  assert.ok(s.pending);
  const a = ok(apply(s, { type: "react", prompt: q.n, take: "healing" }, PAT));
  assert.deepEqual(about(a, g), ["heal"], json(a.events.map((e) => e.type)));
  assert.ok(s.entities[g].hp > 500, "the foe was healed, as the player chose");
  const z = a.events.find((e) => e.type === "zone");
  assert.deepEqual([z.light, z.chosen, z.why], ["healing", "caster", "turnEnd"]);
  assert.ok(!a.events.some((e) => e.type === "manual"), "the caster chose: the DM is handed nothing");
  assert.notEqual(current(s), g, "and the turn went on");
  assert.equal(s.pending, undefined);
});

test("squares: later, the caster's player is asked and the answer is applied; no note follows the bathing", () => {
  const { s, g, r } = later(true, "square");
  assert.deepEqual(r.events.map((e) => e.type), ["reactionAsked"]);
  assert.equal(s.pending.ask.target, g);
  const a = ok(apply(s, { type: "react", prompt: s.pending.n, take: "healing" }, PAT));
  assert.deepEqual(about(a, g), ["heal"]);
  assert.deepEqual(a.events.filter((e) => e.type === "zone").map((e) => [e.light, e.chosen]), [["healing", "caster"]]);
  assert.ok(!a.events.some((e) => e.type === "manual"), "the caster chose: the DM is handed nothing");
  assert.ok(s.entities[g].hp > 500);
});

test("later: Searing Light on the answer, and the DM may answer for the player", () => {
  const { s, g } = later();
  const a = ok(apply(s, { type: "react", prompt: s.pending.n, take: "searing" }, DM));
  assert.deepEqual(about(a, g), ["save", "damage"]);
  assert.ok(s.entities[g].hp < 500);
});

test("later: neither light. Nothing is done to the creature, no zone event, and its go for the turn is not used", () => {
  const { s, g } = later();
  const a = ok(apply(s, { type: "react", prompt: s.pending.n, take: null }, PAT));
  assert.deepEqual(about(a, g), []);
  assert.ok(!a.events.some((e) => e.type === "zone"));
  assert.equal(s.entities[g].hp, 500);
  assert.equal(fxOf(s).zone.last[g], undefined);
  assert.notEqual(current(s), g);
});

test("once a turn: a creature bathed as it enters is not asked about again when its turn ends there; one left alone as it enters is", () => {
  for (const first of ["searing", null]) {
    const s = field();
    const g = foe(s, 7, 0);
    fight(s); turnOf(s, "cleric");
    ok(apply(s, castAct(), DM));
    turnOf(s, g);
    const walk = ok(apply(s, { type: "move", actor: g, to: { q: 5, r: 0 } }, DM));
    assert.deepEqual(walk.events.map((e) => e.type), ["reactionAsked"], "entering asks");
    const a = ok(apply(s, { type: "react", prompt: s.pending.n, take: first }, PAT));
    assert.equal(a.events.some((e) => e.type === "zone" && e.why === "enter"), first !== null);
    const end = ok(apply(s, { type: "endTurn", actor: g }, DM));
    if (first) {
      assert.equal(s.pending, undefined, "bathed once this turn: no question at its end");
      assert.ok(!end.events.some((e) => e.type === "zone"));
      assert.notEqual(current(s), g);
    } else {
      assert.deepEqual(end.events.map((e) => e.type), ["reactionAsked"], "left alone on entering: the caster may bathe it at the turn's end");
      ok(apply(s, { type: "react", prompt: s.pending.n, take: "searing" }, PAT));
      assert.ok(s.entities[g].hp < 500);
    }
  }
});

test("the Cylinder moved onto creatures asks about each in turn, and each answer is kept", () => {
  const s = field();
  const g = foe(s, 8, 0);
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 8, r: 1 } }, DM));
  fight(s); turnOf(s, "cleric");
  ok(apply(s, castAct(), PAT));
  ok(apply(s, { type: "move", actor: "cleric", to: { q: -2, r: 1 } }, PAT));
  const r = ok(apply(s, { type: "moveZone", actor: "cleric", to: { q: 8, r: 0 } }, PAT));
  assert.deepEqual(r.events.map((e) => e.type), ["reactionAsked"]);
  const first = s.pending.ask.target;
  const r2 = ok(apply(s, { type: "react", prompt: s.pending.n, take: first === g ? "healing" : "searing" }, PAT));
  assert.deepEqual(r2.events.map((e) => e.type), ["reactionAsked"], "the second creature");
  assert.notEqual(s.pending.ask.target, first);
  const done = ok(apply(s, { type: "react", prompt: s.pending.n, take: first === g ? "searing" : "healing" }, PAT));
  assert.deepEqual(about(done, g), ["heal"]);
  assert.deepEqual(about(done, "fighter"), ["save", "damage"]);
  assert.ok(fxOf(s).zone.hexes.includes("8,0"));
});

test("a caster the DM runs is not asked: the light falls by side, and the event says so", () => {
  const { s, g, r } = later(false);
  assert.equal(s.pending, undefined, "nothing waits");
  assert.equal(mayAsk(s), false);
  assert.deepEqual(about(r, g), ["save", "damage"]);
  const z = r.events.find((e) => e.type === "zone");
  assert.deepEqual([z.light, z.chosen], ["searing", "side"]);
  // An ally of the DM's caster, the same way.
  turnOf(s, "fighter");
  s.entities.fighter.pos = { ...at, z: 0 };
  const end = ok(apply(s, { type: "endTurn", actor: "fighter" }, DM));
  const zf = end.events.find((e) => e.type === "zone");
  assert.deepEqual([zf.light, zf.chosen], ["healing", "side"]);
  assert.deepEqual(about(end, "fighter"), ["heal"]);
});

test("a monster's cast, as the AI makes it (no `lights`), plays by side and never stops the table, even beside a player's creatures", () => {
  const s = field();
  Object.assign(s.entities.fighter, { owner: "sam", ownerName: "Sam" });
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 3, r: 1 } }, DM));
  const m = foe(s, 5, -4), pal = foe(s, 4, 0);
  Object.assign(s.entities[m], { spells: ["conjure-celestial"], slots: { 7: 1 }, slotsMax: { 7: 1 }, spellAbility: "wis" });
  fight(s); turnOf(s, m);
  const r = ok(apply(s, { type: "cast", actor: m, spell: "conjure-celestial", slot: 7, hex: at }, DM));
  assert.deepEqual(about(r, "fighter"), ["save", "damage"], json(r.events.map((e) => [e.type, e.target ?? e.id])));
  assert.deepEqual(about(r, pal), ["heal"]);
  turnOf(s, "rogue");
  s.entities.rogue.pos = { q: 2, r: 0, z: 0 };
  const end = ok(apply(s, { type: "endTurn", actor: "rogue" }, DM));
  assert.equal(s.pending, undefined);
  const z = end.events.find((e) => e.type === "zone");
  assert.deepEqual([z.light, z.chosen], ["searing", "side"]);
  assert.deepEqual(about(end, "rogue"), ["save", "damage"]);
});

test("the Cylinder moved onto a hidden creature and a seen one asks about the seen one alone", () => {
  const s = field();
  const ghost = foe(s, 8, 0, { hidden: true }), seen = foe(s, 8, 1);
  smallFight(s); turnOf(s, "cleric");
  assert.equal(s.entities[ghost].hidden, true);
  ok(apply(s, castAct(), PAT));
  ok(apply(s, { type: "move", actor: "cleric", to: { q: -2, r: 1 } }, PAT));
  const r = ok(apply(s, { type: "moveZone", actor: "cleric", to: { q: 8, r: 0 } }, PAT));
  assert.deepEqual(r.events.map((e) => e.type), ["reactionAsked"]);
  assert.equal(s.pending.ask.target, seen, "the question is about the creature the caster sees");
  const a = ok(apply(s, { type: "react", prompt: s.pending.n, take: "searing" }, PAT));
  assert.equal(s.pending, undefined, "no question about the hidden one");
  assert.deepEqual(a.events.filter((e) => e.type === "zone").map((e) => e.id), [seen]);
  assert.ok(!json(view(s, PAT)).includes(`"${ghost}"`) && !json(viewEvents(a.events, s, PAT)).includes(`"${ghost}"`), "and the player is sent nothing of it");
  assert.equal(s.entities[ghost].hidden, true);
  assert.equal(s.entities[ghost].hp, 500);
});
