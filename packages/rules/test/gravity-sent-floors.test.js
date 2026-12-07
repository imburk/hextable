// #1452 (DEBT T213): what the gravity pass (engine.js `gravity`) and a rider's drop (engine/resolve.js `drop`) read before `fall` is asked is read on the floors players are sent, for a creature the party knows
// of (`comeDown`), by the ruling of #1451: a level they are not sent (a loft in a room not revealed) neither holds such a creature up nor is where it, or its body, comes to rest. Every event but the DM's own
// `manual` notes, the dice drawn and where the creature is are those of the same table with no such level; the DM alone is told, and settles it. A creature the party does not know of keeps the real map:
// one level with the loft is known, or not, as the action found it (a flyer knocked Prone there now, and one lying there unknown, are the same state afterwards).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";
import { unknown } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const CELLS = ["5,0", "6,0", "4,0", "5,1", "5,-1", "6,-1", "4,1"];
// An open field with a foe `z` feet up over 5,0 (a flying sword that cannot hover, unless `monster` or `hover` says otherwise), and a loft 8 feet up over CELLS in a room not revealed (`loft`: "none", "hidden", "shown").
function table({ z = 8, loft = "hidden", monster = "animated-flying-sword", hide = false, hover = false, feats = null } = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: [...CELLS, "3,0"], revealed: true });
  if (loft !== "none") {
    s.map.levels.push({ id: "loft", name: "Loft", z: 8, tiles: Object.fromEntries(CELLS.map((k) => [k, { t: "stone" }])) });
    s.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: CELLS, revealed: loft === "shown" });
  }
  must(s, { type: "setting", key: "autoEngage", value: false });
  for (const [id, to] of [["wizard", { q: 0, r: 0 }], ["fighter", { q: 5, r: 5 }], ["rogue", { q: -4, r: 4 }], ["cleric", { q: -3, r: 1 }]]) must(s, { type: "place", actor: id, to });
  Object.assign(s.entities.fighter, { owner: "pat", ownerName: "Pat" });
  must(s, { type: "spawn", monster, at: { q: 2, r: -3 }, name: "Foe" });      // clear of the loft: a Large creature has no room under it
  const foe = Object.values(s.entities).find((e) => e.name === "Foe");
  foe.pos = { q: 5, r: 0, z };
  if (!hover) delete foe.hover;
  if (hide) foe.hidden = true;
  if (feats) foe.feats = feats;
  return { s, foe, id: foe.id };
}
const prone = (t) => must(t.s, { type: "condition", actor: t.id, condition: "prone", on: true });
const slay = (t) => must(t.s, { type: "harm", actor: t.id, amount: 99 });
const told = (r) => r.events.filter((e) => e.type !== "manual");
const manual = (r) => r.events.filter((e) => e.type === "manual");
// The DM's notes about a level the players are not sent.
const notes = (r) => manual(r).filter((e) => /has not made out/.test(e.text));
const fell = (r) => r.events.find((e) => e.type === "fell");
// One note, for the DM alone: the players' events hold nothing of it.
const dmOnly = (t, r, words) => {
  assert.equal(notes(r).length, 1);
  assert.deepEqual({ ...notes(r)[0], text: null }, { type: "manual", actor: null, name: "Falling", partial: true, text: null });
  assert.match(notes(r)[0].text, /has not made out/);
  if (words) assert.match(notes(r)[0].text, words);
  assert.ok(viewEvents(r.events, t.s, DM).some((e) => e.type === "manual" && /has not made out/.test(e.text)), "the DM is told");
  assert.ok(!/has not made out|"manual"/.test(JSON.stringify(viewEvents(r.events, t.s, PAT))), "no player is");
};
// The two tables, with the loft and with none, after the same action: the same events but the DM's notes, the same dice after, the foe in the same place and state, and still known to the party.
const same = (a, b, ra, rb) => {
  assert.deepEqual(told(ra), told(rb), "every event but the DM's notes is as with no loft");
  assert.deepEqual(a.s.rng, b.s.rng, "the dice drawn are the same");
  assert.deepEqual(a.s.entities[a.id], b.s.entities[b.id], "the foe is as it is with no loft");
  assert.ok(!unknown(a.s, a.s.entities[a.id]), "and the party still knows of it");
  assert.deepEqual(manual(ra).filter((e) => !notes(ra).includes(e)), manual(rb), "and so is every other note of the DM's");
  assert.equal(notes(rb).length, 0);
};

test("a foe the players are sent, level with a loft not revealed and knocked Prone, falls 8 feet as over bare ground: the same events and dice, and the DM alone is told", () => {
  const a = table(), b = table({ loft: "none" });
  assert.ok(!unknown(a.s, a.foe), "the party knows of the flyer level with the loft");
  const ra = prone(a), rb = prone(b);
  assert.equal(fell(rb).feet, 8);
  assert.equal(fell(ra)?.feet, 8, "it does not stand on the loft");
  assert.deepEqual(a.foe.pos, { q: 5, r: 0, z: 0 });
  same(a, b, ra, rb);
  dmOnly(a, ra, /^Foe can no longer stay in the air.*8 feet over the floor players are sent.*The DM settles where Foe ends up and what the fall did/);
});

test("the same of a flyer that is Incapacitated, 30 feet up level with a loft there (3d6 both ways), and of one that dies level with the loft, whose body comes down", () => {
  const a = table(), b = table({ loft: "none" });
  const stun = (t) => must(t.s, { type: "condition", actor: t.id, condition: "incapacitated", on: true });
  const ra = stun(a), rb = stun(b);
  assert.equal(fell(ra)?.feet, 8);
  same(a, b, ra, rb);
  dmOnly(a, ra);
  const c = table({ z: 30 }), d = table({ z: 30, loft: "none" });
  c.s.map.levels[1].z = 30;
  const rc = prone(c), rd = prone(d);
  assert.equal(fell(rc)?.feet, 30);
  assert.ok(rc.events.some((e) => e.type === "damage"), "the fall hurt");
  same(c, d, rc, rd);
  dmOnly(c, rc, /30 feet over the floor players are sent/);
  const e = table(), f = table({ loft: "none" });
  const re = slay(e), rf = slay(f);
  assert.ok(e.foe.dead && e.foe.pos.z === 0, "the body is on the ground");
  assert.equal(fell(re), undefined, "a body comes down with no fall told, as with no loft");
  same(e, f, re, rf);
  dmOnly(e, re, /Foe's body can no longer stay in the air/);
});

test("a foe the players are sent that dies in the air over a loft not revealed: its body comes down to the ground, as over bare ground, and the DM alone is told", () => {
  for (const z of [18, 38]) {
    const a = table({ z, hover: true }), b = table({ z, hover: true, loft: "none" });
    const ra = slay(a), rb = slay(b);
    assert.ok(a.foe.dead);
    assert.deepEqual(a.foe.pos, { q: 5, r: 0, z: 0 }, "not on the loft");
    same(a, b, ra, rb);
    dmOnly(a, ra, new RegExp(`Foe's body fell ${z - 8} feet onto a level the party has not made out \\(a floor 8 feet over the floor players are sent\\)`));
  }
});

test("a creature the party does not know of keeps the real map: a flyer the DM hid stands on the loft, or its body lies on it, and one that walks there is held by it; the DM is told nothing", () => {
  const a = table({ hide: true }), ra = prone(a);
  assert.equal(a.foe.pos.z, 8, "Prone on the loft");
  assert.equal(fell(ra), undefined);
  assert.equal(notes(ra).length, 0);
  const b = table({ hide: true }), rb = slay(b);
  assert.ok(b.foe.dead && b.foe.pos.z === 8, "its body lies on the loft where it died");
  assert.equal(notes(rb).length, 0);
  const c = table({ z: 18, hide: true, hover: true }), rc = slay(c);
  assert.ok(c.foe.dead && c.foe.pos.z === 8, "a body from 10 feet over the loft lies on it");
  assert.equal(notes(rc).length, 0);
  // A goblin on the loft: it has no Fly Speed, so it stands there, and the room not revealed is what hides it. Knocked Prone, and killed, it stays.
  const d = table({ monster: "goblin-warrior" });
  assert.ok(unknown(d.s, d.foe), "the party does not know of it");
  const rd = prone(d), rd2 = slay(d);
  assert.ok(d.foe.dead && d.foe.pos.z === 8);
  assert.equal(notes(rd).length + notes(rd2).length, 0);
  assert.ok(![...rd.events, ...rd2.events].some((e) => e.type === "fell"));
});

test("a loft players are sent holds a creature up and is where a body lies; a flyer that can still fly, or hovers, stays level with a loft not revealed", () => {
  const a = table({ loft: "shown" }), ra = prone(a);
  assert.equal(a.foe.pos.z, 8);
  assert.equal(notes(ra).length, 0);
  assert.equal(fell(ra), undefined);
  const b = table({ z: 18, loft: "shown", hover: true }), rb = slay(b);
  assert.ok(b.foe.dead && b.foe.pos.z === 8);
  assert.equal(notes(rb).length, 0);
  const c = table(), rc = must(c.s, { type: "harm", actor: c.id, amount: 1 });
  assert.equal(c.foe.pos.z, 8, "flying, it stays");
  assert.equal(notes(rc).length, 0);
  const d = table({ hover: true }), rd = prone(d);
  assert.equal(d.foe.pos.z, 8, "Prone, it hovers");
  assert.equal(notes(rd).length, 0);
  assert.ok(!unknown(d.s, d.foe), "and the party knows of it, in the air");
});

test("the DM settles it: put back on the loft from the ground, Prone, the flyer stays there, as any creature the DM puts in a room not revealed, and is sent no more", () => {
  const a = table();
  prone(a);
  assert.equal(a.foe.pos.z, 0);
  const r = must(a.s, { type: "place", actor: a.id, to: { q: 5, r: 0, z: 8 } });
  assert.equal(a.foe.pos.z, 8, "it stood on a floor players are sent as the action found it: it was not in the air");
  assert.equal(notes(r).length, 0);
  assert.equal(fell(r), undefined);
  assert.ok(unknown(a.s, a.foe));
  const r2 = slay(a);
  assert.ok(a.foe.dead && a.foe.pos.z === 8, "and what is done to it there leaves it there");
  assert.equal(notes(r2).length, 0);
});

// The guard must not itself tell: a flyer that lies Prone on the loft, or dead on it, and was never told to the players (the room not revealed hides it, not the DM) is in the very state of one knocked
// Prone there a moment ago. It was not known as the action found it, so it stays, whatever is done to it and whatever else happens.
test("a flyer lying Prone, or dead, on a loft not revealed that the party does not know of stays on it: nothing done to it, and no action of a player's, brings it down", () => {
  for (const dead of [false, true]) {
    const a = table();
    if (dead) Object.assign(a.foe, { hp: 0, dead: true }); else a.foe.cond.prone = {};
    assert.ok(unknown(a.s, a.foe), "the party does not know of it");
    const rs = [must(a.s, { type: "check", actor: "fighter", skill: "athletics" }, PAT), must(a.s, { type: "place", actor: "wizard", to: { q: 1, r: 0 } })];
    if (!dead) rs.push(must(a.s, { type: "harm", actor: a.id, amount: 1 }), must(a.s, { type: "condition", actor: a.id, condition: "incapacitated", on: true }), slay(a));
    assert.equal(a.s.entities[a.id].pos.z, 8, "still on the loft");
    assert.ok(unknown(a.s, a.s.entities[a.id]), "still unknown");
    for (const r of rs) { assert.equal(notes(r).length, 0); assert.equal(fell(r), undefined); }
    assert.ok(!/has not made out/.test(JSON.stringify(a.s.timeline)));
  }
});

// What it was as the action found it decides, not where it was: a creature the players are sent in the air elsewhere that one action brings level with the loft and leaves unable to stay up falls from
// there as with no loft. Here it is Prone and held 18 feet up by a lasting effect (a hold made by hand, as Reverse Gravity makes one: `held`), and the DM's `place` moves it out of the hold.
test("a creature the players are sent in the air 18 feet up, brought level with the loft by an action that leaves it unable to stay up, falls 8 feet as over bare ground", () => {
  const make = (loft) => {
    const x = table({ z: 18, loft });
    x.foe.cond.prone = {};
    x.s.effects = [{ id: "fx-hold", name: "Reverse Gravity", parts: [{ target: x.id, held: { q: 5, r: 0, z: 18 } }] }];
    const r0 = must(x.s, { type: "check", actor: "fighter", skill: "athletics" }, PAT);
    assert.equal(x.s.entities[x.id].pos.z, 18, "held up");
    assert.ok(!unknown(x.s, x.s.entities[x.id]) && !fell(r0));
    return x;
  };
  const a = make("hidden"), b = make("none");
  const move = (x) => must(x.s, { type: "place", actor: x.id, to: { q: 5, r: 0, z: 8 } });
  const ra = move(a), rb = move(b);
  assert.equal(fell(rb).feet, 8);
  assert.equal(fell(ra)?.feet, 8);
  same(a, b, ra, rb);
  dmOnly(a, ra);
});

// A fall the dice refuse (#1422, DEBT T189) is taken back to the moment the creature was put down: that is the floor players are sent, and the DM keeps the note about the level beside the one about the dice.
test("a fall the dice refuse leaves a foe the players are sent on the floor they are sent, not on the loft, and the DM is told of both", () => {
  const broken = [{ name: "Warding", modifiers: [{ on: "damage.taken", op: "add", value: "1d5000" }] }];
  const a = table({ z: 18, feats: broken }), b = table({ z: 18, feats: broken, loft: "none" });
  const ra = prone(a), rb = prone(b);
  assert.deepEqual(a.s.entities[a.id].pos, { q: 5, r: 0, z: 0 }, "on the ground");
  assert.deepEqual(told(ra), told(rb));
  assert.deepEqual(a.s.rng, b.s.rng);
  assert.deepEqual(a.s.entities[a.id], b.s.entities[b.id]);
  assert.ok(!unknown(a.s, a.s.entities[a.id]));
  assert.deepEqual(manual(rb).map((n) => /could not roll the fall/.test(n.text)), [true]);
  assert.deepEqual(manual(ra).map((n) => [/has not made out/.test(n.text), /could not roll the fall/.test(n.text)]), [[true, false], [false, true]]);
  assert.ok(manual(ra).every((n) => n.partial === true));
});

// A rider left in the air (`drop`): a goblin on a giant eagle 18 feet up over the loft, the pair set by hand as riding-c6b.test.js sets one.
function pair(opts) {
  const t = table({ z: 18, monster: "giant-eagle", hover: true, ...opts });
  must(t.s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Rider" });
  const rider = Object.values(t.s.entities).find((e) => e.name === "Rider");
  rider.pos = { ...t.foe.pos };
  rider.riding = { on: t.id, controlled: false, size: t.foe.size };
  t.foe.rider = rider.id;
  if (opts?.hide) rider.hidden = true;
  return { s: t.s, foe: rider, id: rider.id, eagle: t.id };
}
test("a rider the players are sent that dies on a flying mount over a loft not revealed, or whose mount is taken away, comes down as over bare ground; one the DM hid comes down on the loft", () => {
  const a = pair(), b = pair({ loft: "none" });
  const ra = slay(a), rb = slay(b);
  assert.ok(a.foe.dead && a.foe.pos.z === 0 && !a.foe.riding, "its body is on the ground");
  assert.equal(a.s.entities[a.eagle].pos.z, 18, "the mount flies on");
  same(a, b, ra, rb);
  dmOnly(a, ra, /Rider's body fell 10 feet onto a level the party has not made out/);
  const c = pair(), d = pair({ loft: "none" });
  const gone = (t) => must(t.s, { type: "remove", actor: t.eagle });
  const rc = gone(c), rd = gone(d);
  assert.equal(fell(rc)?.feet, 18);
  same(c, d, rc, rd);
  dmOnly(c, rc, /Rider fell 10 feet onto a level the party has not made out/);
  const e = pair({ hide: true }), re = slay(e);
  assert.ok(e.foe.dead && e.foe.pos.z === 8, "a hidden rider's body lies on the loft");
  assert.equal(notes(re).length, 0);
  const f = pair({ hide: true }), rf = gone(f);
  assert.equal(fell(rf)?.feet, 10, "a hidden rider falls onto the loft");
  assert.equal(f.foe.pos.z, 8);
  assert.equal(notes(rf).length, 0);
});
