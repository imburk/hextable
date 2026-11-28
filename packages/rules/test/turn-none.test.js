// Companions, C10 "turn none" (docs/specs/companions.md, #933): the Unseen Servant, a creature with no turn of its own. It has no Initiative entry,
// moves only when its master commands it (15 ft, on the master's turn, from `budget.servant`; outside a fight from the command), and is refused past
// that. Leash 60 and 0 Hit Points end it. A refused action changes nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";
import { gridOf } from "../src/grid.js";
import { CONTENT } from "../src/content/index.js";
import { lintBaked } from "../src/content/schema.js";
import { bake } from "../src/summons.js";
import { apart, FT } from "../src/space.js";
import { view } from "../src/view.js";
import { partyView } from "../src/vision.js";
import { col } from "../src/grid.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const json = (s) => JSON.stringify(s);
function refused(s, action, ctx, words) {
  const before = json(s), r = apply(s, action, ctx);
  assert.equal(r.ok, false, `${action.type} should be refused`);
  if (words) assert.match(r.error, words);
  assert.equal(json(s), before, "a refused action changes nothing");
  return r;
}
const ABIL = { str: 10, dex: 14, con: 14, int: 16, wis: 12, cha: 16 };
const sheet = { name: "Ven", class: "wizard", level: 5, abilities: ABIL, skills: [], weapons: ["quarterstaff"], spells: ["unseen-servant", "fireball", "mage-hand"] };
function free(s, near, r, n = 0) {
  const G = gridOf(s.map), out = [];
  for (const h of G.range(near, r)) if (apply(structuredClone(s), { type: "spawn", monster: "wolf", at: h }, DM).ok) out.push(h);
  return out[n];
}
// The valley with Ven, a level 5 wizard played by Pat, and her Unseen Servant cast beside her.
function table() {
  const s = newGame(5);
  s.settings.autoEngage = false;
  const d = derive(sheet);
  s.entities.ven = makeEntity(d.record, { id: "ven", kind: "pc", side: "party", pos: { ...free(s, s.entities.fighter.pos, 2), z: 0 } });
  ok(apply(s, { type: "claim", entity: "ven", user: "pat", userName: "Pat" }, PAT));
  return s;
}
function withServant() {
  const s = table(), at = free(s, s.entities.ven.pos, 2);
  const r = ok(apply(s, { type: "cast", actor: "ven", spell: "unseen-servant", slot: 1, summon: { at: [at] } }, PAT));
  return { s, id: r.events.find((e) => e.type === "summoned").id };
}

test("the Unseen Servant block bakes with the SRD's numbers and lints", () => {
  const B = CONTENT.summons["unseen-servant"];
  const t = bake(B, { slot: 1, caster: { attack: 7, dc: 15, pb: 3, mod: 4 } });
  assert.deepEqual(lintBaked(t), []);
  assert.equal(t.ac, 10); assert.equal(t.hp, 1); assert.equal(t.abilities.str, 2); assert.equal(t.size, "medium");
  assert.equal(CONTENT.spells["unseen-servant"].tier, "assist");
});


const command = (s, ids, ctx = PAT, more = {}) => apply(s, { type: "command", actor: "ven", ids, ...more }, ctx);
const feet = (s, a, b) => apart(s, s.entities[a], s.entities[b]) * FT;
// A hex `n` steps (5 ft each) from `from` that something can be placed on, not the one in `not`.
function hexAt(s, from, n, k = 0) {
  const G = gridOf(s.map), out = [];
  for (const h of G.range(from, n)) if (G.dist(h, from) === n && apply(structuredClone(s), { type: "spawn", monster: "wolf", at: h }, DM).ok) out.push(h);
  return out[k];
}
// What a move to `to` would leave of the servant's command (feet), or null if it is refused; the game is not changed.
function left(s, id, to) {
  const c = structuredClone(s), r = apply(c, { type: "move", actor: id, to }, PAT);
  return r.ok ? (c.encounter ? c.encounter.budget.servant[id].move : c.entities[id].bond.commanded.move) : null;
}
// A place the servant can reach that costs it exactly `cost` ft of its command (terrain varies), or null.
function costing(s, id, cost, from = 15) {
  const G = gridOf(s.map);
  return [...G.range(s.entities[id].pos, 4)].find((h) => G.dist(h, s.entities[id].pos) > 0 && left(s, id, h) === from - cost) ?? null;
}
// A place the servant's command does not reach (refused as "Too far").
function tooFar(s, id) {
  const G = gridOf(s.map);
  return [...G.range(s.entities[id].pos, 6)].find((h) => { const r = apply(structuredClone(s), { type: "move", actor: id, to: h }, PAT); return !r.ok && /Too far/.test(r.error); });
}
// A fight round Ven and a wolf, played to Ven's turn.
function fight(s) {
  const w = ok(apply(s, { type: "spawn", monster: "wolf", at: free(s, s.entities.ven.pos, 5, 3) }, DM)).events.find((e) => e.type === "spawned").id;
  ok(apply(s, { type: "startEncounter", center: s.entities.ven.pos, radius: 7 }, DM));
  for (let n = 0; n < 12 && s.encounter.order[s.encounter.turn].id !== "ven"; n++) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM));
  assert.equal(s.encounter.order[s.encounter.turn].id, "ven");
  return w;
}

test("cast: a servant made by the spell has no turn, and the bond says so", () => {
  const { s, id } = withServant(), e = s.entities[id];
  assert.equal(e.bond.turn, "none"); assert.equal(e.bond.orders, "command"); assert.equal(e.bond.leash, 60); assert.equal(e.bond.noAttack, true);
  assert.equal(e.hp, 1); assert.equal(e.ac, 10); assert.equal(e.abil.str, 2); assert.equal(e.speed, 15);
  assert.equal(e.side, "party");
});

test("no Initiative entry: a fight that starts with it in the arena leaves it out, and one that it walks into does too", () => {
  const { s, id } = withServant();
  fight(s);
  assert.ok(!s.encounter.order.some((o) => o.id === id), "not in the order");
  assert.ok(s.encounter.order.some((o) => o.id === "ven"));
  // Brought in later (the DM's `spawn` of another creature joins; the servant, however placed, never does).
  const { s: s2, id: id2 } = withServant();
  ok(apply(s2, { type: "spawn", monster: "wolf", at: free(s2, s2.entities.ven.pos, 5, 3) }, DM));
  ok(apply(s2, { type: "startEncounter", center: s2.entities.ven.pos, radius: 7 }, DM));
  assert.ok(!s2.encounter.order.some((o) => o.id === id2));
  // Turns pass all the way round without it ever being asked for one.
  for (let n = 0; n < s2.encounter.order.length * 2; n++) { assert.notEqual(s2.encounter.order[s2.encounter.turn].id, id2); ok(apply(s2, { type: "endTurn", actor: s2.encounter.order[s2.encounter.turn].id }, DM)); }
});

test("outside a fight it moves only after a command, up to 15 ft, and is refused past it with nothing changed", () => {
  const { s, id } = withServant();
  const at = (n, k) => hexAt(s, s.entities[id].pos, n, k);
  refused(s, { type: "move", actor: id, to: at(1) }, PAT, /no command to follow/);
  ok(command(s, [id]));
  assert.equal(s.entities[id].bond.commanded.move, 15);
  refused(s, { type: "move", actor: id, to: at(4) }, PAT, /Too far/);                 // 20 ft
  const to = costing(s, id, 10);
  assert.ok(to, "a place 10 ft off");
  ok(apply(s, { type: "move", actor: id, to }, PAT));
  assert.deepEqual({ q: s.entities[id].pos.q, r: s.entities[id].pos.r }, { q: to.q, r: to.r });
  assert.equal(s.entities[id].bond.commanded.move, 5);
  refused(s, { type: "move", actor: id, to: tooFar(s, id) }, PAT, /Too far/);                 // more than the 5 ft left
  ok(command(s, [id]));                                                                 // outside a fight it costs nothing: 15 ft again
  assert.equal(s.entities[id].bond.commanded.move, 15);
  ok(apply(s, { type: "move", actor: id, to: costing(s, id, 15) }, PAT));
  assert.equal(s.entities[id].bond.commanded.move, 0);
});

test("in a fight: the command costs the Bonus Action and fills budget.servant; a move spends it; past it is refused", () => {
  const { s, id } = withServant();
  fight(s);
  refused(s, { type: "move", actor: id, to: hexAt(s, s.entities[id].pos, 1) }, PAT, /no command to follow/);
  const bonus = s.encounter.budget.bonus;
  ok(command(s, [id]));
  assert.equal(s.encounter.budget.bonus, bonus - 1);
  assert.deepEqual(s.encounter.budget.servant[id], { move: 15, dashes: 0 });
  refused(s, { type: "move", actor: id, to: hexAt(s, s.entities[id].pos, 4) }, PAT, /Too far/);
  const before = { ...s.entities.ven.pos }, move0 = s.encounter.budget.move;
  ok(apply(s, { type: "move", actor: id, to: costing(s, id, 10) }, PAT));
  assert.equal(s.encounter.budget.servant[id].move, 5);
  assert.equal(s.encounter.budget.move, move0, "the master's own movement is untouched");
  assert.deepEqual(s.entities.ven.pos, before);
  refused(s, { type: "move", actor: id, to: [...gridOf(s.map).range(s.entities[id].pos, 3)].find((h) => gridOf(s.map).dist(h, s.entities[id].pos) === 2 && apply(structuredClone(s), { type: "spawn", monster: "wolf", at: h }, DM).ok) }, PAT, /Too far/);
  // No Dash, no leap, no other action.
  refused(s, { type: "dash", actor: id }, PAT);
  refused(s, { type: "leap", actor: id, to: hexAt(s, s.entities[id].pos, 1) }, PAT);
  refused(s, { type: "attack", actor: id, target: "wolf" }, PAT);
  // A second command in the same turn needs its Bonus Action: the master has none left.
  refused(s, { type: "command", actor: "ven", ids: [id] }, PAT);
});

test("it moves on its master's turn only, and the budget does not outlast the turn", () => {
  const { s, id } = withServant();
  fight(s);
  ok(command(s, [id]));
  ok(apply(s, { type: "endTurn", actor: "ven" }, PAT));
  assert.ok(!s.encounter.budget.servant || !s.encounter.budget.servant[id], "the next turn's budget has no servant share");
  refused(s, { type: "move", actor: id, to: hexAt(s, s.entities[id].pos, 1) }, PAT);
  refused(s, { type: "command", actor: "ven", ids: [id] }, PAT);                 // not Ven's turn
  refused(s, { type: "move", actor: id, to: hexAt(s, s.entities[id].pos, 1) }, DM);
});

test("it ends at 0 Hit Points, with the spell, and past its leash of 60 ft", () => {
  const { s, id } = withServant();
  ok(apply(s, { type: "setHp", actor: id, hp: 0 }, DM));
  assert.ok(!s.entities[id], "gone at 0 Hit Points");
  assert.ok(!(s.effects ?? []).some((f) => f.spell === "unseen-servant" && f.parts.some((p) => !p.ended)), "the spell's effect ended with it");
  const { s: s2, id: id2 } = withServant();
  // Put Ven 55 ft off (a place the servant can be moved away from), then command it further.
  const G = gridOf(s2.map);
  let away = null;
  for (let k = 0; k < 12 && !away; k++) {
    const far = hexAt(s2, s2.entities[id2].pos, 11, k);
    if (!far) break;
    const c = structuredClone(s2);
    c.entities.ven.pos = { q: far.q, r: far.r, z: far.z ?? 0 };
    ok(command(c, [id2]));
    const h = [...G.range(c.entities[id2].pos, 3)].find((x) => { const d = structuredClone(c), r = apply(d, { type: "move", actor: id2, to: x }, PAT); return r.ok && !d.entities[id2]; });
    if (h) { s2.entities.ven.pos = c.entities.ven.pos; away = h; }
  }
  assert.ok(away, "a place that it can reach and that is past 60 ft");
  assert.ok(feet(s2, "ven", id2) <= 60 && s2.entities[id2], "still within its leash");
  ok(command(s2, [id2]));
  ok(apply(s2, { type: "move", actor: id2, to: away }, PAT));
  assert.ok(!s2.entities[id2], "it ended farther than 60 ft from its master");
});

test("a creature with no turn is refused to the DM's bond, and the DM's bond is unchanged", () => {
  const s = table();
  const w = ok(apply(s, { type: "spawn", monster: "wolf", at: free(s, s.entities.ven.pos, 3) }, DM)).events.find((e) => e.type === "spawned").id;
  refused(s, { type: "bond", actor: w, to: "ven", turn: "none" }, DM, /not built yet/);
});

test("a command that names a creature that is not the servant's master, or no command, changes nothing", () => {
  const { s, id } = withServant();
  refused(s, { type: "command", actor: "fighter", ids: [id] }, DM, /not .*companion/);
  refused(s, { type: "move", actor: id, to: hexAt(s, s.entities[id].pos, 1) }, { role: "player", userId: "eve" });
});

// ---------- the Mage Hand: not a creature ----------

function withHand(cast = {}) {
  const s = table(), at = free(s, s.entities.ven.pos, 2);
  const r = ok(apply(s, { type: "cast", actor: "ven", spell: "mage-hand", slot: 0, summon: { at: [at] }, ...cast }, PAT));
  return { s, id: r.events.find((e) => e.type === "summoned").id, at };
}

test("Mage Hand: the cast makes a hand that is a thing, with its first command given by the cast", () => {
  const { s, id } = withHand(), e = s.entities[id];
  assert.equal(e.bond.thing, true); assert.equal(e.bond.cost, "magic"); assert.equal(e.bond.leash, 30); assert.equal(e.speed, 30);
  assert.equal(e.bond.commanded.at, null);
  assert.equal(e.bond.commanded.move, 30, "the cast moves it up to 30 ft");
  const to = costing(s, id, 30, 30) ?? costing(s, id, 25, 30);
  ok(apply(s, { type: "move", actor: id, to }, PAT));
  assert.ok(CONTENT.spells["mage-hand"].tier === "assist");
});

test("Mage Hand: no attack can aim at it, a Fireball's list leaves it out, it blocks nobody and nobody blocks it", () => {
  const { s, id } = withHand();
  const w = fight(s);
  const hand = s.entities[id];
  assert.ok(!s.encounter.order.some((o) => o.id === id));
  // The wolf bites it from beside it: refused.
  s.entities[w].pos = { ...free(s, hand.pos, 1), z: 0 };
  while (s.encounter.order[s.encounter.turn].id !== w) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM));
  refused(s, { type: "attack", actor: w, attack: "bite", target: id }, DM);
  // Ven's Fireball on the hand's own hex does not touch it.
  while (s.encounter.order[s.encounter.turn].id !== "ven") ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM));
  const hp = hand.hp;
  const r = apply(s, { type: "cast", actor: "ven", spell: "fireball", slot: 3, hex: { q: hand.pos.q, r: hand.pos.r } }, PAT);
  ok(r);
  assert.ok(r.events.some((e) => e.type === "save" || e.type === "damage" || e.type === "cast"), "the Fireball went off");
  assert.equal(s.entities[id].hp, hp);
  assert.ok(!r.events.some((e) => (e.id === id || e.target === id) && (e.type === "save" || e.type === "damage")), "no save and no damage for the hand");
  // Another creature may be put on its hex (it blocks nobody).
  assert.ok(apply(structuredClone(s), { type: "spawn", monster: "wolf", at: { q: hand.pos.q, r: hand.pos.r } }, DM).ok);
});

test("Mage Hand: a fight command costs a Magic action; recast replaces; past 30 ft it vanishes", () => {
  const { s, id } = withHand();
  fight(s);
  refused(s, { type: "move", actor: id, to: tooFar(s, id) ?? { q: 0, r: 0 } }, PAT);
  const act0 = s.encounter.budget.action, bon0 = s.encounter.budget.bonus;
  ok(command(s, [id]));
  assert.equal(s.encounter.budget.action, act0 - 1, "a Magic action");
  assert.equal(s.encounter.budget.bonus, bon0, "no Bonus Action");
  assert.equal(s.encounter.budget.servant[id].move, 30);
  refused(s, { type: "command", actor: "ven", ids: [id] }, PAT);                      // no action left
  // Recast: the new hand replaces the old.
  const { s: s2, id: id2 } = withHand();
  const r = ok(apply(s2, { type: "cast", actor: "ven", spell: "mage-hand", slot: 0, summon: { at: [free(s2, s2.entities.ven.pos, 3, 2)] } }, PAT));
  const id3 = r.events.find((e) => e.type === "summoned").id;
  assert.ok(!s2.entities[id2], "the old hand is gone"); assert.ok(s2.entities[id3]);
  // Leash 30 ft.
  const { s: s3, id: id4 } = withHand();
  const far = hexAt(s3, s3.entities[id4].pos, 7);
  assert.ok(far);
  assert.ok(s3.entities[id4]);
  s3.entities.ven.pos = { q: far.q, r: far.r, z: 0 };
  ok(apply(s3, { type: "setHp", actor: "ven", hp: s3.entities.ven.hp }, DM));
  assert.ok(!s3.entities[id4], "the hand is more than 30 ft away");
});

test("Unseen Servant: one object handled for each command, none without one", () => {
  const { s, id } = withServant();
  const at = free(s, s.entities[id].pos, 1);
  s.map.objects.push({ id: "lever1", def: "lever", level: "ground", at: { q: at.q, r: at.r }, state: "up" });
  refused(s, { type: "use", actor: id, object: "lever1", verb: "pull" }, PAT, /no command to follow/);
  ok(command(s, [id]));
  ok(apply(s, { type: "use", actor: id, object: "lever1", verb: "pull" }, PAT));
  assert.equal(s.map.objects.find((o) => o.id === "lever1").state, "down");
  refused(s, { type: "use", actor: id, object: "lever1", verb: "push" }, PAT, /already/);
  ok(command(s, [id]));
  ok(apply(s, { type: "use", actor: id, object: "lever1", verb: "push" }, PAT));
  assert.equal(s.map.objects.find((o) => o.id === "lever1").state, "up");
});

test("Unseen Servant in a fight: its use needs this turn's command, and a stale one is refused", () => {
  const { s, id } = withServant();
  const at = free(s, s.entities[id].pos, 1);
  s.map.objects.push({ id: "lever1", def: "lever", level: "ground", at: { q: at.q, r: at.r }, state: "up" });
  fight(s);
  ok(command(s, [id]));
  ok(apply(s, { type: "use", actor: id, object: "lever1", verb: "pull" }, PAT));
  ok(apply(s, { type: "endTurn", actor: "ven" }, PAT));
  while (s.encounter.order[s.encounter.turn].id !== "ven") ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM));
  refused(s, { type: "use", actor: id, object: "lever1", verb: "push" }, PAT, /no command to follow/);
});
test("a servant that walks out of a foe's reach provokes its Opportunity Attack", () => {
  const { s, id } = withServant();
  const w = fight(s);
  s.entities[w].pos = { ...free(s, s.entities[id].pos, 1), z: 0 };
  ok(command(s, [id]));
  const G = gridOf(s.map);
  const h = [...G.range(s.entities[id].pos, 3)].find((x) => G.dist(x, s.entities[w].pos) >= 3 && left(s, id, x) !== null);
  const r = ok(apply(s, { type: "move", actor: id, to: h }, PAT));
  assert.ok(r.events.some((e) => e.type === "reaction") && r.events.some((e) => e.type === "attack"), "the wolf took its Opportunity Attack");
  assert.ok(!s.entities[id], "and a 1 Hit Point servant did not survive it (the spell ended)");
});

test("the Mage Hand is not one of the party's eyes: the party sees nothing new from where it stands (a servant's place is the control)", () => {
  // A wall across the whole valley, with the party on one side of it.
  const walled = () => { const s = table(); s.settings.sight = "los"; s.map.walls.push({ id: "w1", level: "ground", a: [-3, -200], b: [-3, 200], kind: "wall" }); return s; };
  const base = walled();
  const baseline = partyView(base).seen, G = gridOf(base.map);
  // A place the party's own eyes do not see, that something can stand on.
  const spot = [...G.range({ q: 0, r: 0 }, 30)].find((h) => baseline.size && !baseline.has(`ground|${col(h)}`) && base.map.levels[0].tiles[col(h)] && apply(structuredClone(base), { type: "spawn", monster: "wolf", at: h }, DM).ok);
  assert.ok(spot, "a place nobody in the party sees");
  const seenBy = (kind) => {
    const s = walled();
    const c = kind === "hand" ? { spell: "mage-hand", slot: 0 } : { spell: "unseen-servant", slot: 1 };
    const r = ok(apply(s, { type: "cast", actor: "ven", ...c, summon: { at: [free(s, s.entities.ven.pos, 2)] } }, PAT));
    s.entities[r.events.find((e) => e.type === "summoned").id].pos = { q: spot.q, r: spot.r, z: 0 };
    return [...partyView(s).seen.keys()].sort().join(";");
  };
  const without = [...baseline.keys()].sort().join(";");
  assert.equal(seenBy("hand"), without, "the hand shows the party nothing");
  assert.notEqual(seenBy("servant"), without, "a creature standing there would");
});

test("a foe's attack hits the Unseen Servant in a fight, kills it (1 Hit Point) and the spell ends", () => {
  const { s, id } = withServant();
  const w = fight(s);
  s.entities[w].pos = { ...free(s, s.entities[id].pos, 1), z: 0 };
  ok(apply(s, { type: "endTurn", actor: "ven" }, PAT));
  for (let n = 0; n < 12 && s.encounter.order[s.encounter.turn].id !== w; n++) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM));
  let died = false;
  for (let n = 0; n < 12 && s.entities[id]; n++) {
    const r = ok(apply(s, { type: "attack", actor: w, attack: "bite", target: id }, DM));
    died = !s.entities[id];
    if (s.encounter.budget.action < 1 || died) { if (!died) { ok(apply(s, { type: "endTurn", actor: w }, DM)); while (s.encounter.order[s.encounter.turn].id !== w) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM)); } }
    void r;
  }
  assert.ok(!s.entities[id], "it is gone");
  assert.ok(!(s.effects ?? []).some((f) => f.spell === "unseen-servant" && f.parts.some((p) => !p.ended)), "the spell ended");
});

test("the hand is in its player's view, survives a fight's end, and is gone with the spell", () => {
  const { s, id } = withHand();
  const inView = (st) => !!view(st, PAT).entities.find?.((e) => e.id === id) || !!view(st, PAT).entities?.[id];
  assert.ok(inView(s), "its player sees it");
  assert.ok(inView(s) && !!view(s, { role: "player", userId: "eve" }), "view builds");
  fight(s);
  assert.ok(inView(s), "and in the fight");
  ok(apply(s, { type: "endEncounter" }, DM));
  assert.ok(s.entities[id], "the fight's end leaves it (it lasts a minute)");
  assert.equal(s.encounter, null);
  assert.ok(inView(s));
  const fx = s.effects.find((f) => f.spell === "mage-hand");
  assert.ok(fx, "its lasting effect");
  ok(apply(s, { type: "setHp", actor: id, hp: 0 }, DM));
  assert.ok(!s.entities[id]);
});
