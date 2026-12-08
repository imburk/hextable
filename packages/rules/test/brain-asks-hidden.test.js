// #1474 (DEBT T239): what the monster brain asks the engine is asked as if the creatures the party does not know of were not there, for a creature the party knows of that is not the party's
// (the lead's ruling, as #1456 and #1468). Each of the issue's four probes, with the creature the party does not know of alive and dead against nobody:
//   (1) `openHide` asks `hideProblem`: a goblin the party knows of, behind a pillar from the party, with an enemy of a third side the DM hid in plain view of it, did not open by hiding. It differed:
//       `hideProblem` now counts creatures through modifiers.js `countsFor` (the test lent for rolls, #1467), so the brain and the engine's Hide action read alike; the enemy then finds the goblin at
//       once after its check, on the real state (`spotter`, as one it cannot see does). A character that hides is no longer refused with the name of such an enemy.
//   (2) `escaping`: a goblin held by Brenna that holds a creature the party does not know of did not escape (it holds someone), and one held only by such a creature sent an escape that named
//       it. Both differed: the creatures it holds are read from the state less those not there (ai.js `asked`), and a hold by one that is not there is not weighed.
//   (3) `legendaryPick`: a vampire whose Grave Strike holds Pip and such a creature (two hands) skipped; with nobody there it takes Deathless Strike at Brenna. It differed: the pick is the one of
//       the table with nobody there, and where the real state refuses it for that creature it does not fall through to another (`bareTakes`): its refusal goes to the DM alone.
//   (4) `partRefusal` (the same vampire's Multiattack: it bit first and struck the held Pip twice) differed, and is asked of `asked(s)`; the real state refuses the Grave Strike at Brenna, to the DM
//       alone, and the turn ends as it does for every refusal. `rangedBarred`, `blocked` and `opportunityAttack` do not differ: the first two read no creature but the two they are handed, and the
//       third reads only whether a creature has a melee attack to make, which every character has (an Unarmed Strike needs no free hand). Their probes pass with the fix in or out.
// With each fix out, its `alive` tests fail; the `dead` ones pass either way (a dead creature holds nothing, sees nothing, and is not hostile), as controls.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep, legendaryPick } from "../src/ai.js";
import { apply, blocked, current, hideProblem, opportunityAttack } from "../src/engine.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { realState } from "../src/modifiers.js";
import { rangedBarred } from "../src/terrain.js";
import { view, viewEvents } from "../src/view.js";
import { unknown } from "../src/vision.js";
import { edgeSegment } from "../src/walls.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const WHO = ["alive", "dead"];
const at = (q, r, z = 0) => ({ q, r, z });
// The creature the party does not know of: a goblin put in by the DM, hidden, once the fight is on (so it is not in it), at `to`, on `side` if given; "dead" or "nobody" as asked.
function lurker(s, who, to, side) {
  if (who === "nobody") return null;
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: -9, r: 9 }, name: "Lurker", hidden: true });
  const l = byName(s, "Lurker");
  l.pos = at(to.q, to.r);
  if (side) l.side = side;
  if (who === "dead") { l.hp = 0; l.dead = true; }
  assert.ok(unknown(s, l) && !s.encounter?.order.some((o) => o.id === l.id), "the party does not know of it, and it is not in the fight");
  return l;
}
const toTurn = (s, id) => { for (let i = 0; i < 20 && current(s) !== id; i++) must(s, { type: "endTurn", actor: current(s) }); assert.equal(current(s), id, "its turn"); };
const hold = (by, t, w, escape) => { t.cond.grappled = { source: t.cond.grappled?.source ?? by.id, holds: [...(t.cond.grappled?.holds ?? []), { by: by.id, with: w, escape, range: 5 }] }; };
// Steps of the brain on the state, applied, until it ends the turn or the engine refuses one (the caller ends the turn on a refusal): what it sent, and the refusal.
function play(s, id, n = 6) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = aiStep(s, id), r = apply(s, a, DM);
    out.push(a);
    if (!r.ok) return { sent: out, refused: r.error };
    if (a.type === "endTurn") break;
  }
  return { sent: out, refused: null };
}

// ---------- (1) opening by hiding ----------
// A hall with a solid pillar at 2,0 (as hide.test.js). The party well to the west; a goblin (Stealth, Nimble Escape) at 3,0 behind the pillar from all of them, in round one. The creature is of a
// third side, at 9,0, in plain view of the goblin.
function hall(who, seed = 5) {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 10).map((h) => [H.col(h), { t: "stone" }]));
  const walls = [0, 1, 2, 3, 4, 5].map((i) => { const [a, b] = edgeSegment({ q: 2, r: 0 }, i); return { id: `p${i}`, level: "ground", a, b, kind: "wall" }; });
  const s = newGame(seed);
  must(s, { type: "loadMap", map: newMap({ id: "h", name: "Hall", starts: [{ q: -8, r: 0 }], levels: [{ id: "ground", name: "G", z: 0, tiles }], walls }) });
  must(s, { type: "setting", key: "autoEngage", value: false });
  must(s, { type: "claim", entity: "rogue", user: "pat", userName: "Pat" }, PAT);
  for (const [id, q, r] of [["fighter", -6, 0], ["rogue", -4, 0], ["cleric", -8, 3], ["wizard", -7, 3]]) s.entities[id].pos = at(q, r);
  const g = s.entities[must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Gob" }).events[0].id];
  must(s, { type: "startEncounter", center: at(0, 0), radius: 6 });
  const l = lurker(s, who, { q: 9, r: 0 }, "wild");
  toTurn(s, g.id);
  assert.equal(s.encounter.round, 1);
  return { s, g, l };
}
for (const who of WHO) test(`(1) a goblin the party knows of opens by hiding as with nobody there, a creature the party does not know of (${who}) watching it`, () => {
  const bare = hall("nobody"), t = hall(who);
  if (who === "alive") assert.match(realState(() => hideProblem(t.s, t.g)), /Lurker can see/, "the hidden case: by the rules, every creature counted, the creature can see the goblin");
  const want = aiStep(bare.s, bare.g.id), got = aiStep(t.s, t.g.id);
  assert.deepEqual(want, { type: "hide", actor: bare.g.id });
  assert.deepEqual(got, want);
  // The engine takes it, and the check is the one with nobody there (the same dice).
  const rb = must(bare.s, want), rt = must(t.s, got), check = (r) => r.events.find((e) => e.type === "check");
  assert.deepEqual(check(rt), check(rb));
  assert.ok(check(rt).success, "the seed's check succeeds");
  // On the real state the creature sees it, so it is found at once (spotter): the DM is told by whom, players only that it was found.
  if (who === "alive") {
    assert.ok(rt.events.some((e) => e.type === "unhidden" && e.id === t.g.id && e.by === t.l.id));
    assert.ok(!t.g.hiding);
    assert.ok(!JSON.stringify(viewEvents(rt.events, t.s, PAT)).includes(t.l.id), "players are not told who found it");
  } else assert.deepEqual(rt.events.map((e) => e.type), rb.events.map((e) => e.type));
});
test("(1) a character that hides is not refused with the name of an enemy the party does not know of; that enemy finds it at once", () => {
  const t = hall("alive"), pip = t.s.entities.rogue;
  pip.pos = at(1, 0);                                                     // behind the pillar from the goblin; the creature at 9,0 is behind it too, so it is put in view
  t.l.pos = at(1, -4);
  assert.match(realState(() => hideProblem(t.s, pip)), /Lurker can see Pip/, "the hidden case: by the rules, every creature counted, the creature can see Pip");
  t.s.encounter = null;                                                   // outside the fight: a try costs nothing
  assert.equal(hideProblem(t.s, pip), "", "the refusal is that of the same table with nobody there");
  const r = apply(t.s, { type: "hide", actor: "rogue" }, PAT);
  assert.ok(r.ok, r.error);
  assert.ok(!JSON.stringify(viewEvents(r.events, t.s, PAT)).includes(t.l.id) && !JSON.stringify(viewEvents(r.events, t.s, PAT)).includes("Lurker"));
  assert.ok(!pip.hiding, "it is seen by the creature: not hidden");
});
test("(1) a goblin the party does not know of reads the real state: the creature that sees it keeps it from hiding", () => {
  const t = hall("alive");
  t.g.hidden = true;
  assert.ok(unknown(t.s, t.g));
  assert.match(hideProblem(t.s, t.g), /Lurker can see/);
  assert.notEqual(aiStep(t.s, t.g.id).type, "hide");
});

// ---------- open field for (2) to (4) ----------
function field(who, { party, foe, to, side, prep, legendary = false }) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  must(s, { type: "setting", key: "legendaryWindows", value: legendary });
  ["fighter", "rogue", "cleric", "wizard"].forEach((id, i) => { must(s, { type: "place", actor: id, to: party[i] }); Object.assign(s.entities[id], { hp: 300, maxHp: 300 }); });
  must(s, { type: "spawn", monster: foe, at: { q: 4, r: 0 }, name: "Foe" });
  const e = byName(s, "Foe");
  must(s, { type: "startEncounter", center: { q: 3, r: 0 }, radius: 9 });
  const l = lurker(s, who, to, side);
  prep(s, e, who === "alive" ? l : null);
  if (legendary) { for (let i = 0; i < 30 && s.encounter && !s.encounter.between; i++) must(s, { type: "endTurn", actor: current(s) }); assert.ok(s.encounter?.between, "a window is open"); }
  else { s.encounter.round = 2; toTurn(s, e.id); }
  return { s, e, l };
}

// ---------- (2) escaping ----------
// A goblin with nothing to hit with, held by Brenna beside it; it holds the creature (alive only: a dead creature is held by no one).
const HOLDING = { party: [{ q: 3, r: 0 }, { q: -4, r: 1 }, { q: -5, r: 1 }, { q: -5, r: 0 }], foe: "goblin-warrior", to: { q: 5, r: 0 },
  prep: (s, e, l) => { e.actions = []; hold(s.entities.fighter, e, "grapple", 10); if (l) hold(e, l, "grapple", 10); } };
// The same goblin with the party far off, held by the creature alone (an enemy of a third side).
const HELD = { party: [{ q: -3, r: 0 }, { q: -4, r: 1 }, { q: -5, r: 1 }, { q: -5, r: 0 }], foe: "goblin-warrior", to: { q: 5, r: 0 }, side: "wild",
  prep: (s, e, l) => { e.actions = []; if (l) hold(l, e, "grapple", 8); } };
for (const who of WHO) {
  test(`(2) a goblin held by Brenna escapes as with nobody there, holding a creature the party does not know of (${who})`, () => {
    const bare = field("nobody", HOLDING), t = field(who, HOLDING);
    const want = aiStep(bare.s, bare.e.id), got = aiStep(t.s, t.e.id);
    assert.deepEqual(want, { type: "escape", actor: bare.e.id, from: "fighter" });
    assert.deepEqual(got, want);
    const rb = must(bare.s, want), rt = must(t.s, got);
    assert.deepEqual(viewEvents(rt.events, t.s, PAT), viewEvents(rb.events, bare.s, PAT), "the same escape, the same dice");
  });
  test(`(2) a goblin held only by a creature the party does not know of (${who}) sends no escape that names it, and does what it does with nobody there`, () => {
    const bare = field("nobody", HELD), t = field(who, HELD);
    if (who === "alive") assert.deepEqual(view(t.s, PAT).entities[t.e.id].heldBy, ["someone"], "the hidden case: it is held, and players are sent only that someone holds it");
    const want = aiStep(bare.s, bare.e.id), got = aiStep(t.s, t.e.id);
    assert.deepEqual(want, { type: "endTurn", actor: bare.e.id });
    assert.deepEqual(got, want);
  });
}

// ---------- (3) and (4): a part full of holds ----------
// A vampire at 4,0 with Brenna beside it; its Grave Strike (two hands) holds Pip, also beside it, and the creature (alive only), beside it at 5,0.
const HANDS = (legendary) => ({ legendary, party: [{ q: 3, r: 0 }, { q: 5, r: -1 }, { q: -5, r: 1 }, { q: -5, r: 0 }], foe: "vampire", to: { q: 5, r: 0 },
  prep: (s, e, l) => { hold(e, s.entities.rogue, "grave-strike", 14); if (l) hold(e, l, "grave-strike", 14); } });
for (const who of WHO) {
  test(`(3) a legendary action is picked as with nobody there, the part holding a creature the party does not know of (${who}); the real state's refusal goes to the DM`, () => {
    const bare = field("nobody", HANDS(true)), t = field(who, HANDS(true));
    const want = legendaryPick(bare.s, bare.e.id), got = legendaryPick(t.s, t.e.id);
    assert.equal(want?.option, "deathless-strike"); assert.equal(want.target, "fighter");
    const { why: w1, ...a1 } = want, { why: w2, dm, ...a2 } = got ?? {};
    assert.deepEqual(a2, a1, "the same pick");
    const r = apply(structuredClone(t.s), a2, DM);      // sent without the mark (the engine reads no such field)
    if (who === "alive") {
      assert.match(r.error, /Grave Strike holds .*Lurker/, "the hidden case: the real state refuses it for the creature");
      assert.match(w2, /the DM decides/);
      assert.equal(dm, true, "marked as the DM's to decide");
    } else { assert.ok(r.ok); assert.equal(w2, w1); assert.equal(dm, undefined); }
  });
  test(`(4) the vampire's Multiattack strikes as with nobody there, its Grave Strike holding a creature the party does not know of (${who})`, () => {
    const bare = field("nobody", HANDS(false)), t = field(who, HANDS(false));
    const pb = play(bare.s, bare.e.id), pt = play(t.s, t.e.id);
    assert.deepEqual(pb.sent.slice(0, 2).map((a) => [a.action, a.target]), [["multiattack", undefined], ["grave-strike", "fighter"]]);
    assert.equal(pb.refused, null);
    if (who === "alive") {
      // The same choices up to the strike; the real state refuses it (to the DM, who sent it), and the turn ends there.
      assert.deepEqual(pt.sent, pb.sent.slice(0, 2));
      assert.match(pt.refused, /Grave Strike holds .*Lurker/);
    } else assert.deepEqual(pt.sent, pb.sent);
  });
}
// The three that do not differ: the probe passes with the fix in or out.
for (const who of WHO) test(`(4) rangedBarred, blocked and opportunityAttack read nothing of a creature the party does not know of (${who})`, () => {
  const probe = (who) => {
    const { s, e } = field(who, { ...HOLDING, prep: (s, e, l) => { if (l) hold(s.entities.fighter, l, "unarmed-strike", 13); } });
    const bow = { id: "longbow", name: "Longbow", type: "ranged", range: [150, 600] };
    return [rangedBarred(s, e, s.entities.fighter, bow), blocked(s, e, "action", "attack"), blocked(s, e, "bonus", "hide"), opportunityAttack(s.entities.fighter, s)?.id];
  };
  assert.deepEqual(probe(who), probe("nobody"));
});
