// A zone that drifts (#1101, docs/specs/rules-expansion.md, "Build notes: #1101, a zone that drifts"): twin worlds for a Cloudkill whose caster the party does not know of.
// Both worlds have the cloud (a zone is sent as its shape to anyone who sees the cells, whoever cast it) and a hidden caster; they differ in the caster itself: which creature it is, its id and
// where it stands (east of the cloud on the same row in both, since the way the cloud goes is what anyone looking can see, so a caster on the other side is a difference the players may see, and the
// control below shows it). The cloud drifts away from its caster at the start of each of the caster's turns, in a fight; every player must be sent the same bytes in both worlds.
// The zone is put in as a cast leaves it (a hidden creature cannot cast in a fight without being told of).
import assert from "node:assert/strict";
import { test } from "node:test";
import * as H from "../../rules/src/hex.js";
import { apply, current } from "../../rules/src/engine.js";
import { startEffect } from "../../rules/src/durations.js";
import { twin, twinRun } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const DM = { role: "dm", userId: "dm" };
// What the hidden caster costs the world that has none: the ids come from one counter, so the plain world's caster has another id (a leaked `by` would then differ in the bytes).
const burn = (w) => { const r = apply(w.state, { type: "spawn", monster: "goblin-warrior", at: { q: 8, r: -6 }, name: "Burnt" }, DM); assert.ok(r.ok, r.error); delete w.state.entities[byName(w, "Burnt").id]; };
const STEPS = [{ save: "con", dc: 14, half: true, onFail: [{ damage: "5d8", type: "poison" }] }];

// The hidden caster `name` (a `monster`) at `at`, with a Cloudkill centred on (6, 0) as a cast leaves it: zone, and the Heavy Obscurement of the same effect.
const cloudOf = (w, name, monster, at) => {
  // An Invisible creature (sight: "light"): the fight puts it in the order, and the party still does not know of it. Put in through the rules, not the table (the harness syncs everyone after).
  for (const a of [{ type: "spawn", monster, at, name }]) { const r = apply(w.state, a, DM); assert.ok(r.ok, r.error); }
  const g = byName(w, name);
  Object.assign(g, { hp: 500, maxHp: 500 });
  { const c = apply(w.state, { type: "condition", actor: g.id, condition: "invisible" }, DM); assert.ok(c.ok, c.error); }
  const fx = startEffect(w.state, { name: "Cloudkill", spell: "cloudkill", source: g.id, conc: true, duration: "10 minutes", level: 5 });
  const hexes = H.range({ q: 6, r: 0 }, 4).map(H.col), origin = { q: 6, r: 0, z: 0 };
  fx.zone = { area: { shape: "sphere", size: 20 }, on: ["enter", "turnEnd"], once: "turn", drift: { feet: 10 }, spare: [], hexes, origin: { ...origin }, steps: structuredClone(STEPS), src: { name: "Cloudkill", dc: 14, range: 120 }, last: {} };
  fx.terrain = { area: { shape: "sphere", size: 20 }, hexes: [...hexes], origin: { ...origin }, obscured: "heavy" };
  return g;
};
const toCaster = (w) => { const g = byName(w, "Ghost") ?? byName(w, "Other"); w.must({ type: "endTurn", actor: current(w.state) }); for (let i = 0; i < 30 && current(w.state) !== g.id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), g.id); };
const scenario = () => ({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    w.must({ type: "setting", key: "sight", value: "light" });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2], ["wizard", -8, 3]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
    w.putIn();                       // the unseen caster is in the fight's order
    w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 });
  },
  steps: [toCaster, { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -7, r: 0 } }, allowError: true }, toCaster, { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -6, r: 0 } }, allowError: true }, toCaster],
});
const cloudAt = (w) => { const fx = w.state.effects.find((x) => x.name === "Cloudkill"); return fx && [fx.zone.origin.q, fx.zone.origin.r, fx.terrain.origin.q, fx.terrain.origin.r]; };

test("cloudkill drift: a hidden caster's cloud drifting away from it, over its turns, is sent the same whichever hidden caster it is", () => {
  const r = twin(scenario(), {
    hide: (w) => { cloudOf(w, "Ghost", "goblin-warrior", { q: 12, r: 0 }); },
    plain: (w) => { burn(w); cloudOf(w, "Other", "owl", { q: 11, r: 0 }); },       // another creature, another id and place: the same side of the cloud
  });
  for (const world of [r.hidden, r.plain]) {
    const at = cloudAt(world.w);
    assert.deepEqual([at[0], at[1]], [at[2], at[3]], "the Heavy Obscurement went with the zone");
    assert.ok(at[0] <= 0 && at[1] === 0, `the cloud drifted west, away from its caster, 10 feet at each of its turns (it is at ${at})`);
  }
  const moved = r.hidden.raw.Pat.flatMap((m) => (m.events ?? []).filter((e) => e.type === "zoneMoved"));
  assert.ok(moved.length >= 2, "the players were told the cloud moved");
  for (const m of moved) assert.ok(m.by === undefined && m.met === undefined, `the caster is not named: ${JSON.stringify(m)}`);
  const text = JSON.stringify(r.hidden.raw.Pat);
  for (const k of ["Ghost", "Other", "\"owl\""]) assert.ok(!text.includes(k), `nothing of whose it is: ${k}`);
});

test("cloudkill drift, control: a caster on the other side of the cloud sends it the other way, which players who see the cells are sent (so the twin above is not empty)", () => {
  const r = twinRun(scenario(), {
    hide: (w) => { cloudOf(w, "Ghost", "goblin-warrior", { q: 12, r: 0 }); },
    plain: (w) => { burn(w); cloudOf(w, "Other", "owl", { q: -1, r: 0 }); },
  });
  assert.ok(r.diffs.length > 0, "the worlds differ in where the cloud went");
});

// ---------- #1113: Tsunami's wall that moves, carries and wanes (`zone.drift.carry`, `zone.wane`) ----------
// The wall is put in as a cast leaves it (a hidden creature cannot cast in a fight without being told of): a wall of the Invisible caster's, east of a party creature (the fighter, which the wall carries),
// drifting west, away from the caster, at each of the caster's turns, hitting what is in it, shrinking at each turn's end until it is gone. As above, which creature the caster is, its id and its place (the same side) differ between
// the worlds; the party must be sent the same bytes: the wall's cells, the move, the fighter carried, its save, the shrinking, and the end of the spell.
const WAVE = [{ save: "str", onFail: [{ damage: "5d10", type: "bludgeoning" }] }];
const wallOf = (w, name, monster, at) => {
  for (const a of [{ type: "spawn", monster, at, name }]) { const r = apply(w.state, a, DM); assert.ok(r.ok, r.error); }
  const g = byName(w, name);
  Object.assign(g, { hp: 500, maxHp: 500 });
  { const c = apply(w.state, { type: "condition", actor: g.id, condition: "invisible" }, DM); assert.ok(c.ok, c.error); }
  const fx = startEffect(w.state, { name: "Tsunami", spell: "tsunami", source: g.id, conc: true, duration: "6 rounds", level: 8 });
  const hexes = [];
  for (let q = 4; q <= 8; q++) for (let r = -4; r <= 4; r++) hexes.push(H.col({ q, r }));
  fx.zone = { area: { shape: "line", size: 45, width: 25, height: 100, placed: true }, on: [], once: "round", drift: { feet: 50, carry: true }, wane: { height: 50, dice: 1 }, spare: [], hexes, origin: { q: 6, r: 0, z: 0 }, steps: structuredClone(WAVE), src: { name: "Tsunami", dc: 14, range: 5280 }, last: {} };
  return g;
};
const wallScenario = (decoy = false) => ({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    w.must({ type: "setting", key: "sight", value: "light" });
    for (const [id, q, r] of [["fighter", 6, 1], ["rogue", -8, 1], ["cleric", -8, 2], ["wizard", -8, 3]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500, saveBonus: { str: -50 } });
    if (decoy) { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -12, r: 0 }, name: "Decoy" }); Object.assign(byName(w, "Decoy"), { hp: 500, maxHp: 500 }); }      // a foe in both worlds, so the fight goes on
    w.putIn();
    w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 });
  },
  steps: [toCaster, toCaster, toCaster],
});
const wallAt = (w) => { const fx = w.state.effects.find((x) => x.name === "Tsunami"); return fx && [fx.zone.origin.q, fx.zone.origin.r, fx.zone.area.height]; };

test("tsunami: a hidden caster's wall moving, carrying a party creature and shrinking away is sent the same whichever hidden caster it is", () => {
  const r = twin(wallScenario(), {
    hide: (w) => { wallOf(w, "Ghost", "goblin-warrior", { q: 12, r: 0 }); },
    plain: (w) => { burn(w); wallOf(w, "Other", "owl", { q: 11, r: 0 }); },
  });
  // Its height is 100 and it loses 50 at the end of each turn it moves: moved twice, it is gone at the end of the second (the spell ends with it).
  for (const world of [r.hidden, r.plain]) assert.equal(wallAt(world.w), undefined, "the wall shrank away and the spell ended");
  assert.ok(r.hidden.w.state.entities.fighter.pos.q < 6 && r.hidden.w.state.entities.fighter.pos.q === r.plain.w.state.entities.fighter.pos.q, "it was carried west, with the wall, in both worlds");
  const moved = r.hidden.raw.Pat.flatMap((m) => (m.events ?? []).filter((e) => e.type === "zoneMoved"));
  assert.ok(moved.length >= 1, "the players were told the wall moved");
  for (const m of moved) assert.ok(m.by === undefined && m.met === undefined, `the caster is not named: ${JSON.stringify(m)}`);
  const carried = r.hidden.raw.Pat.flatMap((m) => (m.events ?? []).filter((e) => e.type === "moved" && e.id === "fighter" && e.forced));
  assert.ok(carried.length >= 1, "the party's creature in the wall was carried, and the players saw it");
  const text = JSON.stringify(r.hidden.raw.Pat);
  for (const k of ["Ghost", "Other", "\"owl\""]) assert.ok(!text.includes(k), `nothing of whose it is: ${k}`);
});

test("tsunami, control: a caster on the other side of the wall sends it the other way, which players who see the cells are sent (so the twin above is not empty)", () => {
  const r = twinRun(wallScenario(), {
    hide: (w) => { wallOf(w, "Ghost", "goblin-warrior", { q: 12, r: 0 }); },
    plain: (w) => { burn(w); wallOf(w, "Other", "owl", { q: -1, r: 0 }); },
  });
  assert.ok(r.diffs.length > 0, "the worlds differ in where the wall went");
});

// A creature the party does not know of, inside a wall the party can see (its caster is the party's own wizard), is carried and hit by it: the party is told nothing of it. The worlds differ in that creature alone
// (an Invisible goblin in the wall, or none): the wall's cells, the party's fighter carried with it, and its save are sent alike.
const ownWall = (w) => {
  const fx = startEffect(w.state, { name: "Tsunami", spell: "tsunami", source: "wizard", conc: true, duration: "6 rounds", level: 8 });
  const hexes = [];
  for (let q = 4; q <= 8; q++) for (let r = -4; r <= 4; r++) hexes.push(H.col({ q, r }));
  fx.zone = { area: { shape: "line", size: 45, width: 25, height: 100, placed: true }, on: [], once: "round", drift: { feet: 50, carry: true }, wane: { height: 50, dice: 1 }, spare: [], hexes, origin: { q: 6, r: 0, z: 0 }, steps: structuredClone(WAVE), src: { name: "Tsunami", dc: 14, range: 5280 }, last: {} };
};
const lurker = (w, name, monster, at) => {
  const r = apply(w.state, { type: "spawn", monster, at, name }, DM); assert.ok(r.ok, r.error);
  const g = byName(w, name);
  Object.assign(g, { hp: 500, maxHp: 500, saveBonus: { str: -50 } });
  { const c = apply(w.state, { type: "condition", actor: g.id, condition: "invisible" }, DM); assert.ok(c.ok, c.error); }
  return g;
};
const lurkScenario = () => {
  const sc = wallScenario(true);
  const setup = sc.setup;
  sc.setup = (w) => { setup(w); ownWall(w); };
  sc.steps = [(w) => { w.must({ type: "endTurn", actor: current(w.state) }); for (let i = 0; i < 30 && current(w.state) !== "wizard"; i++) w.must({ type: "endTurn", actor: current(w.state) }); }, (w) => { for (let i = 0; i < 30; i++) { w.must({ type: "endTurn", actor: current(w.state) }); if (current(w.state) === "wizard") break; } }];
  return sc;
};

test("tsunami: an Invisible creature the wall carries and hits is not told to the party", () => {
  // Both worlds have an Invisible creature in the fight's order (the party is told of "someone" taking a turn, as ever); it is in the wall in both (a creature that is hit rolls a save, and the dice are one stream), another kind of creature, with another id, in another space of it, in the other.
  const r = twin(lurkScenario(), { hide: (w) => { lurker(w, "Lurker", "goblin-warrior", { q: 6, r: -2 }); }, plain: (w) => { lurker(w, "Other", "owl", { q: 7, r: 3 }); } });
  const fighter = r.hidden.w.state.entities.fighter;
  assert.ok(fighter.pos.q > 6 && fighter.pos.q === r.plain.w.state.entities.fighter.pos.q, "the party's fighter was carried east in both worlds");
  const l = Object.values(r.hidden.w.state.entities).find((e) => e.name === "Lurker");
  assert.ok(l && l.hp < 500 && l.pos.q > 6, "the hidden creature was carried and hit by the wave in the hidden world (the twin is not empty)");
  const o = Object.values(r.plain.w.state.entities).find((e) => e.name === "Other");
  assert.ok(o && o.hp < 500 && o.pos.q > 6, "and so was the other, in the plain world");
  for (const k of ["Lurker", "Other", "\"owl\""]) assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes(k), `nothing of it: ${k}`);
});

// ---------- #1125: a player makes the drift of its own caster's Incendiary Cloud (DEBT T143 (8)) ----------
// The party's wizard (Pat's) casts Incendiary Cloud in a fight. At the start of each of its turns the cloud is due and Pat chooses the way: `moveZone { effect, to, drift: true }` through the table server.
// The cloud's cells are sent as any zone's, and Pat is sent `source`, `due` and `drift` for it (the caster is the party's own). A creature the party does not know of inside it takes the cloud's fire and
// is carried by nothing; the worlds differ in that creature alone: the party must be sent the same bytes whether it is there alive, there dead, or not there at all.
const FIRE = [{ save: "dex", dc: 14, half: true, onFail: [{ damage: "10d8", type: "fire" }] }];
const SLOTS = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 3, 6: 2, 7: 1, 8: 2 };
const toTurn = (id) => (w) => { for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id); };
const cloudFx = (w) => w.state.effects.find((x) => x.spell === "incendiary-cloud");
// The cloud as a cast leaves it (a cast through the table would roll the damage of the real spell on a hidden creature: the dice are one stream): centred on (0, 3), two hexes more east at each drift.
const layCloud = (w) => {
  const fx = startEffect(w.state, { name: "Incendiary Cloud", spell: "incendiary-cloud", source: "wizard", conc: true, duration: "1 minute", level: 8 });
  const hexes = H.range({ q: 0, r: 3 }, 4).map(H.col), origin = { q: 0, r: 3, z: 0 };
  fx.zone = { area: { shape: "sphere", size: 20 }, on: ["enter", "turnEnd"], once: "turn", drift: { feet: 10, choose: true }, spare: [], hexes, origin: { ...origin }, steps: structuredClone(FIRE), src: { name: "Incendiary Cloud", dc: 14, range: 150 }, last: {} };
  fx.terrain = { area: { shape: "sphere", size: 20 }, hexes: [...hexes], origin: { ...origin }, obscured: "heavy" };
};
const driftTo = (w) => { const o = cloudFx(w).zone.origin; return { type: "moveZone", actor: "wizard", effect: cloudFx(w).id, to: { q: o.q + 2, r: o.r }, drift: true }; };
const ownCloud = () => ({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    w.must({ type: "setting", key: "sight", value: "light" });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2], ["wizard", -8, 3]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500, slots: { ...SLOTS }, slotsMax: { ...SLOTS } });
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -12, r: 0 }, name: "Decoy" }); Object.assign(byName(w, "Decoy"), { hp: 500, maxHp: 500 });      // a foe in both worlds, so the fight goes on
    w.putIn();
    w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 });
    toTurn("wizard")(w);
    layCloud(w);
  },
  steps: [toTurn("wizard"), toTurn("wizard"), { by: "Pat", act: driftTo }, toTurn("wizard"), toTurn("wizard"), { by: "Pat", act: driftTo }],
});
// The first `toTurn` ends the wizard's own turn and comes round to the next (the cloud is due at its start); the second finds it already there, so the drift is made on that turn.
const ownSteps = () => [(w) => { w.must({ type: "endTurn", actor: "wizard" }); toTurn("wizard")(w); }, { by: "Pat", act: driftTo }, (w) => { w.must({ type: "endTurn", actor: "wizard" }); toTurn("wizard")(w); }, { by: "Pat", act: driftTo }];
const ownCloudSc = () => ({ ...ownCloud(), steps: ownSteps() });
const lurkIn = (w, name, monster, at) => {
  const r = apply(w.state, { type: "spawn", monster, at, name }, DM); assert.ok(r.ok, r.error);
  const g = byName(w, name);
  Object.assign(g, { hp: 500, maxHp: 500, saveBonus: { dex: -50 } });
  { const c = apply(w.state, { type: "condition", actor: g.id, condition: "invisible" }, DM); assert.ok(c.ok, c.error); }
  return g;
};
const driftsSent = (r) => r.raw.Pat.flatMap((m) => (m.events ?? []).filter((e) => e.type === "zoneMoved"));
const checkDrifted = (r) => {
  for (const world of [r.hidden, r.plain]) { const o = cloudFx(world.w).zone.origin; assert.deepEqual([o.q, o.r], [4, 3], "Pat drifted the cloud 2 hexes east twice"); }
  assert.ok(driftsSent(r.hidden).length >= 2, "Pat was told the cloud moved");
  const full = r.hidden.raw.Pat.findLast((m) => m.t === "full" || m.t === "view" || m.state);
  const text = JSON.stringify(r.hidden.raw.Pat);
  assert.ok(text.includes('"due":true'), "the party's caster's due drift was sent");
  assert.ok(full, "Pat was sent a full view");
  for (const k of ["Lurker", "Other", "\"owl\""]) assert.ok(!text.includes(k), `nothing of the hidden creature: ${k}`);
};

test("a player's own cloud: Pat drifts it through the table, the same bytes whether a creature the party does not know of is in it (alive)", () => {
  const r = twin(ownCloudSc(), { hide: (w) => { lurkIn(w, "Lurker", "goblin-warrior", { q: 0, r: 2 }); }, plain: (w) => { lurkIn(w, "Other", "owl", { q: 1, r: 4 }); } });
  checkDrifted(r);
  for (const world of [r.hidden, r.plain]) assert.ok(Object.values(world.w.state.entities).some((e) => e.hidden !== undefined || e.cond?.invisible || e.name === "Lurker" || e.name === "Other"), "the hidden creature is there");
});

// The creature the party does not know of, dead and not there at all (each state of the hidden thing): dead, it is a body in the cloud; gone, the plain world has none (and burns the id it would have had).
test("a player's own cloud: the same bytes whether the creature in it is dead", () => {
  const r = twin(ownCloudSc(), { hide: (w) => { const g = lurkIn(w, "Lurker", "goblin-warrior", { q: 0, r: 2 }); Object.assign(g, { hp: 0, dead: true }); }, plain: (w) => { burn(w); } });
  checkDrifted(r);
});
test("a player's own cloud: the same bytes whether the creature is in it or standing outside", () => {
  const r = twin(ownCloudSc(), { hide: (w) => { lurkIn(w, "Lurker", "goblin-warrior", { q: 0, r: 4 }); }, plain: (w) => { lurkIn(w, "Lurker", "goblin-warrior", { q: -11, r: 3 }); } });
  checkDrifted(r);
  assert.ok(r.hidden.w.state.entities[Object.keys(r.hidden.w.state.entities).find((k) => r.hidden.w.state.entities[k].name === "Lurker")].hp < 500, "it was in the fire in the hidden world");
});

// The guard: `due` and `drift` go only to the player of a party caster the party knows (view.js zoneRecord). Whether a cloud's drift is due is what the control below sends, and what the twin
// above it must not: a hidden caster's cloud that is due in one world and not in the other is sent the same bytes (the flag is not sent), while the party's own caster's is not (so the twin sees it,
// and a view that sent `due` of a hidden caster's cloud would fail the first).
const chooser = (w) => { const fx = w.state.effects.find((x) => x.spell === "cloudkill"); fx.zone.drift = { feet: 10, choose: true }; return fx; };
test("a hidden caster's cloud being due is not sent (the guard of the drift's fields)", () => {
  const r = twin({ ...scenario(), steps: [() => {}] }, {
    hide: (w) => { cloudOf(w, "Ghost", "goblin-warrior", { q: 12, r: 0 }); chooser(w).zone.due = true; },
    plain: (w) => { burn(w); cloudOf(w, "Other", "owl", { q: 11, r: 0 }); chooser(w); },
  });
  assert.ok(r.hidden.w.state.effects.find((x) => x.spell === "cloudkill").zone.due === true, "the flag was set in the hidden world");
  assert.ok(!JSON.stringify(r.hidden.raw.Pat).includes('"due"'), "and Pat was not sent it");
});
test("control: the party's own caster's cloud being due is sent, so the twin above can tell", () => {
  const r = twinRun({ ...ownCloud(), steps: [(w) => { if (w.variant === "hidden") cloudFx(w).zone.due = true; else delete cloudFx(w).zone.due; }] }, { hide: () => {}, plain: () => {} });
  assert.ok(r.diffs.length > 0, "the worlds differ in the due flag, which the player of the caster is sent");
});
