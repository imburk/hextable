// #1455 (DEBT T214, T215), stacked on #1452.
// T215, the lead's ruling: the fall of EVERY creature is rolled on the floors players are sent, so the dice drawn are the same whatever level is hidden. A creature the party does not know of still comes to
// rest on the real map (a loft in a room not revealed), and where the real distance would draw other dice than the distance to the floor players are sent, the DM alone is told the real distance and
// settles the damage and Prone (`manual`, partial; the note draws no dice). A fall that rolls the same either way is untouched, with no note.
// T214: the fall to the surface below (`fall(…, "surface")`) and a rider's `drop` ask the game as the action found it (engine/shared.js `FOUND`, the copy `apply` keeps), as the gravity pass does since #1452.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintPack } from "../src/content/schema.js";
import { spellProfile } from "../src/effects.js";
import { apply, current } from "../src/engine.js";
import { fall } from "../src/engine/resolve.js";
import { FOUND, setFound } from "../src/engine/shared.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";
import { unknown } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const CELLS = ["5,0", "6,0", "4,0", "5,1", "5,-1", "6,-1", "4,1"];
// An open field with a foe `z` feet up over 5,0 (a flying sword that cannot hover, unless `monster` says otherwise), and a loft `lz` feet up over CELLS in a room not revealed (`loft`: "none", "hidden").
// `hide`: the DM hid the foe, so the party does not know of it on either table.
function table({ z = 20, lz = 8, loft = "hidden", monster = "animated-flying-sword", hide = false, hover = false } = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: [...CELLS, "3,0"], revealed: true });
  if (loft !== "none") {
    s.map.levels.push({ id: "loft", name: "Loft", z: lz, tiles: Object.fromEntries(CELLS.map((k) => [k, { t: "stone" }])) });
    s.map.regions.push({ id: "loftroom", name: "Loft", level: "loft", hexes: CELLS, revealed: false });
  }
  must(s, { type: "setting", key: "autoEngage", value: false });
  for (const [id, to] of [["wizard", { q: 0, r: 0 }], ["fighter", { q: 5, r: 5 }], ["rogue", { q: -4, r: 4 }], ["cleric", { q: -3, r: 1 }]]) must(s, { type: "place", actor: id, to });
  Object.assign(s.entities.fighter, { owner: "pat", ownerName: "Pat" });
  must(s, { type: "spawn", monster, at: { q: 2, r: -3 }, name: "Foe" });      // clear of the loft
  const foe = Object.values(s.entities).find((e) => e.name === "Foe");
  foe.pos = { q: 5, r: 0, z };
  if (!hover) delete foe.hover;
  if (hide) foe.hidden = true;
  return { s, foe, id: foe.id };
}
const prone = (t) => must(t.s, { type: "condition", actor: t.id, condition: "prone", on: true });
const slay = (t) => must(t.s, { type: "harm", actor: t.id, amount: 99 });
const told = (r) => r.events.filter((e) => e.type !== "manual");
const notes = (r) => r.events.filter((e) => e.type === "manual" && /has not made out/.test(e.text));
const fell = (r) => r.events.find((e) => e.type === "fell");
const dice = (r) => r.events.find((e) => e.type === "damage")?.dice?.length ?? 0;
// One note, for the DM alone, that is no roll: the players' events hold nothing of it.
const dmOnly = (t, r, words) => {
  assert.equal(notes(r).length, 1);
  assert.deepEqual({ ...notes(r)[0], text: null }, { type: "manual", actor: null, name: "Falling", partial: true, text: null });
  assert.match(notes(r)[0].text, words);
  assert.ok(viewEvents(r.events, t.s, DM).some((e) => e.type === "manual" && /has not made out/.test(e.text)), "the DM is told");
  assert.ok(!/has not made out|"manual"/.test(JSON.stringify(viewEvents(r.events, t.s, PAT))), "no player is");
};
// The next roll a player is sent, on both tables.
const nextRoll = (t) => must(t.s, { type: "check", actor: "fighter", skill: "athletics" }, PAT).events.find((e) => e.type === "check");

// ---------- T215: a creature the party does not know of ----------
for (const [z, sent, real] of [[20, 2, 1], [12, 1, 0], [25, 2, 1], [30, 3, 2]]) {
  test(`a foe the DM hid, knocked Prone ${z} feet up over a loft 8 feet up in a room not revealed, rests on the loft, and its fall draws the dice of ${z} feet (${sent}d6, not ${real}d6): the DM alone is told`, () => {
    const a = table({ z, hide: true }), b = table({ z, hide: true, loft: "none" });
    assert.ok(unknown(a.s, a.foe) && unknown(b.s, b.foe), "the party knows of it on neither table");
    const ra = prone(a), rb = prone(b);
    assert.equal(dice(rb), sent);
    assert.equal(dice(ra), sent, "the dice of the fall with no loft");
    assert.deepEqual(a.s.rng, b.s.rng, "the dice drawn are the same");
    assert.deepEqual(a.foe.pos, { q: 5, r: 0, z: 8 }, "it rests on the real map: on the loft");
    assert.deepEqual(b.foe.pos, { q: 5, r: 0, z: 0 });
    assert.deepEqual({ ...a.foe, pos: null }, { ...b.foe, pos: null }, "and but for where it is, it is as with no loft (the damage, Prone)");
    assert.deepEqual(told(ra), told(rb), "every event but the DM's note is as with no loft");
    assert.equal(fell(ra).feet, z, "the fall as it was rolled");
    dmOnly(a, ra, new RegExp(`^Foe fell ${z - 8} feet onto a level the party has not made out \\(a floor 8 feet over the floor players are sent\\), and is there\\..*rolled the fall as far as the floor players are sent \\(${z} feet: ${sent}d6.*By the rules the fall was ${z - 8} feet \\(${real ? `${real}d6 bludgeoning damage` : "no damage"}.*the DM settles the damage and Prone\\.$`));
    assert.equal(notes(rb).length, 0);
    assert.deepEqual(nextRoll(a), nextRoll(b), "and the next roll a player is sent is the same");
    assert.equal(viewEvents(ra.events, a.s, PAT).length, 0, "no player is sent anything of the fall");
  });
}

test("a fall that draws the same dice either way is the real one, with no note: 18 feet up over the loft (1d6 both ways), and 230 feet up (20d6 both ways)", () => {
  for (const [z, n] of [[18, 1], [230, 20]]) {
    const a = table({ z, hide: true }), b = table({ z, hide: true, loft: "none" });
    const ra = prone(a), rb = prone(b);
    assert.equal(fell(ra).feet, z - 8, "the real distance");
    assert.equal(fell(rb).feet, z);
    assert.equal(dice(ra), n);
    assert.equal(dice(rb), n);
    assert.deepEqual(a.s.rng, b.s.rng);
    assert.equal(a.foe.pos.z, 8);
    assert.equal(notes(ra).length, 0, "nothing to settle");
  }
});

test("a body draws no dice: a foe the DM hid that dies in the air over the loft lies on it, with no note, and the dice are as with no loft", () => {
  const a = table({ z: 20, hide: true, hover: true }), b = table({ z: 20, hide: true, hover: true, loft: "none" });
  const ra = slay(a), rb = slay(b);
  assert.ok(a.foe.dead && a.foe.pos.z === 8 && b.foe.pos.z === 0);
  assert.equal(notes(ra).length, 0);
  assert.deepEqual(told(ra), told(rb));
  assert.deepEqual(a.s.rng, b.s.rng);
});

test("where nothing differs nothing changes: a hidden foe over ground the loft does not cover, over a loft players are sent, and a foe the players are sent, fall as before", () => {
  const a = table({ z: 20, hide: true }), b = table({ z: 20, hide: true, loft: "none" });
  a.foe.pos = b.foe.pos = { q: 3, r: 0, z: 20 };
  const ra = prone(a), rb = prone(b);
  assert.deepEqual(ra.events, rb.events);
  assert.deepEqual(a.s.rng, b.s.rng);
  const c = table({ z: 20, hide: true });
  c.s.map.regions.find((r) => r.id === "loftroom").revealed = true;
  const rc = prone(c);
  assert.equal(fell(rc).feet, 12, "a loft players are sent is a floor: 12 feet, 1d6");
  assert.equal(dice(rc), 1);
  assert.equal(notes(rc).length, 0);
  // #1451: a foe the players are sent falls to the floor they are sent and is put there; the note is #1451's, not this one.
  const d = table({ z: 20 }), e = table({ z: 20, loft: "none" });
  const rd = prone(d), re = prone(e);
  assert.equal(d.foe.pos.z, 0);
  assert.deepEqual(told(rd), told(re));
  assert.match(notes(rd)[0].text, /put Foe there/);
});

// Level with the loft: by the real map a flyer that loses its flight there comes to rest without a fall, where with no loft it falls. The dice of that fall are drawn, and it stays where it is.
test("a foe the DM hid, flying level with a loft 30 feet up and knocked Prone, stays on the loft and draws the 3d6 of the fall with no loft; level with a loft 8 feet up no dice fall either way", () => {
  const a = table({ z: 30, lz: 30, hide: true }), b = table({ z: 30, hide: true, loft: "none" });
  const ra = prone(a), rb = prone(b);
  assert.equal(dice(rb), 3);
  assert.equal(dice(ra), 3);
  assert.deepEqual(a.s.rng, b.s.rng, "the dice drawn are the same");
  assert.deepEqual(a.foe.pos, { q: 5, r: 0, z: 30 }, "it has not moved");
  assert.deepEqual({ ...a.foe, pos: null }, { ...b.foe, pos: null });
  assert.deepEqual(told(ra), told(rb));
  dmOnly(a, ra, /^Foe can no longer stay in the air, and it is on a level the party has not made out \(a floor 30 feet over the floor players are sent\), where by the rules it comes to rest without a fall\. It is still there\..*\(30 feet: 3d6.*By the rules there was no fall.*the DM settles the damage and Prone\.$/);
  assert.deepEqual(nextRoll(a), nextRoll(b));
  // Once: it lies there now, and no later action rolls for it.
  const before = JSON.stringify(a.s.rng), r2 = must(a.s, { type: "harm", actor: a.id, amount: 1 }), r3 = must(a.s, { type: "place", actor: "wizard", to: { q: 1, r: 0 } });
  assert.equal(JSON.stringify(a.s.rng), before);
  assert.equal(notes(r2).length + notes(r3).length, 0);
  const c = table({ z: 8, hide: true }), d = table({ z: 8, hide: true, loft: "none" });
  const rc = prone(c), rd = prone(d);
  assert.equal(fell(rc), undefined, "it rests on the loft, and nothing is rolled");
  assert.equal(fell(rd).feet, 8);
  assert.equal(notes(rc).length, 0);
  assert.deepEqual(c.s.rng, d.s.rng, "8 feet draws no dice");
});

// The guard must not itself roll: only a creature that was held up as the action found it. One that lies, stands or walks on the loft was not, whatever is done to it.
test("a creature that was not held up as the action found it draws nothing: a flyer lying Prone on a loft 30 feet up, a goblin standing there, and one the DM puts there", () => {
  const lying = table({ z: 30, lz: 30 });
  lying.foe.cond.prone = {};
  const goblin = table({ z: 30, lz: 30, monster: "goblin-warrior" });
  for (const t of [lying, goblin]) {
    assert.ok(unknown(t.s, t.foe), "the room not revealed hides it");
    const rng = JSON.stringify(t.s.rng);
    const rs = [must(t.s, { type: "harm", actor: t.id, amount: 1 }), must(t.s, { type: "condition", actor: t.id, condition: "incapacitated", on: true }), must(t.s, { type: "place", actor: "wizard", to: { q: 1, r: 0 } })];
    if (t === goblin) rs.push(prone(t));
    assert.equal(JSON.stringify(t.s.rng), rng, "no dice were drawn");
    assert.equal(t.s.entities[t.id].pos.z, 30);
    for (const r of rs) { assert.equal(notes(r).length, 0); assert.equal(fell(r), undefined); }
  }
  // The DM lifts a hidden walker from the ground onto the loft: it stood on the ground, so it stands on the loft (the DM's doing), and nothing is rolled.
  const put = table({ z: 0, lz: 30, monster: "goblin-warrior", hide: true });
  put.foe.pos = { q: 3, r: 0, z: 0 };
  const rng = JSON.stringify(put.s.rng), r = must(put.s, { type: "place", actor: put.id, to: { q: 5, r: 0, z: 30 } });
  assert.equal(put.foe.pos.z, 30);
  assert.equal(JSON.stringify(put.s.rng), rng);
  assert.equal(notes(r).length, 0);
});

// The fall to the surface below, of a creature the party does not know of (called as the step calls it).
test("the fall to the surface of a foe the DM hid, 20 feet up over the loft, rests on the loft and draws the 2d6 of 20 feet; at 18 feet it is the real fall", () => {
  const surface = (t) => { t.foe.cond.prone = {}; const ev = []; fall(t.s, t.foe, "surface", ev); return { events: ev }; };
  const a = table({ z: 20, hide: true }), b = table({ z: 20, hide: true, loft: "none" });
  const ra = surface(a), rb = surface(b);
  assert.equal(dice(ra), 2);
  assert.deepEqual(a.s.rng, b.s.rng);
  assert.equal(a.foe.pos.z, 8);
  assert.deepEqual(told(ra), told(rb));
  assert.equal(notes(ra).length, 1);
  assert.match(notes(ra)[0].text, /^Foe fell 12 feet onto a level the party has not made out/);
  const c = table({ z: 18, hide: true }), rc = surface(c);
  assert.equal(fell(rc).feet, 10);
  assert.equal(notes(rc).length, 0);
});

// The same step for one level with a loft 30 feet up that flew there as the action found it. No action of the game reaches this (a cast shows its caster, and a fight everyone in it), so the step is
// called by hand with the copy `apply` would hold: the game before the creature lost its flight.
test("the fall to the surface of a foe the DM hid, level with a loft 30 feet up, that flew as the action found it: it stays on the loft and draws the 3d6 of the fall with no loft; one that lay there draws nothing", () => {
  const surface = (t, flew = true) => {
    if (!flew) t.foe.cond.prone = {};
    setFound(structuredClone(t.s));
    try { t.foe.cond.prone = {}; const ev = []; fall(t.s, t.foe, "surface", ev); return { events: ev }; } finally { setFound(null); }
  };
  const a = table({ z: 30, lz: 30, hide: true }), b = table({ z: 30, hide: true, loft: "none" });
  const ra = surface(a), rb = surface(b);
  assert.equal(dice(rb), 3);
  assert.equal(dice(ra), 3);
  assert.deepEqual(a.s.rng, b.s.rng);
  assert.equal(a.foe.pos.z, 30, "it has not moved");
  assert.equal(a.foe.hp, b.foe.hp);
  assert.deepEqual(told(ra), told(rb));
  assert.match(notes(ra)[0].text, /^Foe can no longer stay in the air.*By the rules there was no fall/);
  const c = table({ z: 30, lz: 30, hide: true }), rng = JSON.stringify(c.s.rng), rc = surface(c, false);
  assert.equal(JSON.stringify(c.s.rng), rng, "no dice");
  assert.deepEqual(rc.events.map((e) => e.type), ["note"], "it stands on a surface, as before");
});

// A pit that reaches under a floor not revealed (the step called as a pit trap calls it): a creature the party does not know of lands on that floor, and the fall is rolled to the floor players are sent.
test("a foe the DM hid that falls into a pit 60 feet deep over a floor 20 feet down in a room not revealed lands on that floor, and its fall draws the 4d6 of the cellar 40 feet down", () => {
  const tiles = (n) => Object.fromEntries(H.range({ q: 0, r: 0 }, n).map((h) => [H.col(h), { t: "stone" }]));
  const pit = (mid) => {
    const s = newGame(8);
    const levels = [{ id: "ground", name: "Ground", z: 0, tiles: tiles(6) }, { id: "cellar", name: "Cellar", z: -40, tiles: tiles(6) }];
    if (mid) levels.push({ id: "mid", name: "Mid", z: -20, tiles: tiles(6) });
    const regions = mid ? [{ id: "midroom", name: "Mid", level: "mid", hexes: Object.keys(tiles(6)), revealed: false }] : [];
    must(s, { type: "loadMap", map: newMap({ id: "p", name: "Pits", starts: [{ q: -4, r: 0 }], levels, regions, objects: [{ id: "pit", def: "pit-trap", level: "ground", at: { q: 1, r: 0 }, state: "open", fall: 60 }] }) });
    must(s, { type: "spawn", monster: "ogre", at: { q: 3, r: 0 }, name: "Foe", hidden: true });
    const foe = Object.values(s.entities).find((e) => e.name === "Foe");
    foe.pos = { q: 1, r: 0, z: 0 };
    const ev = [];
    fall(s, foe, 60, ev, s.map.objects.find((o) => o.id === "pit"));
    return { s, foe, events: ev };
  };
  const a = pit(true), b = pit(false);
  assert.equal(dice(b), 4);
  assert.equal(dice(a), 4, "not the 2d6 of 20 feet");
  assert.deepEqual(a.s.rng, b.s.rng);
  assert.equal(a.foe.pos.z, -20, "it lies on the floor not revealed");
  assert.equal(b.foe.pos.z, -40);
  assert.equal(a.foe.hp, b.foe.hp);
  assert.equal(notes(a).length, 1);
  assert.match(notes(a)[0].text, /^Foe fell 20 feet onto a level the party has not made out \(a floor 20 feet over the floor players are sent\).*\(40 feet: 4d6.*the fall was 20 feet \(2d6/);
  assert.equal(notes(b).length, 0);
});

// ---------- T214: the fall to the surface and a rider's drop ask the game as the action found it ----------
// A spell invented for this test (no SRD spell knocks Prone and drops to the surface at once), checked by the pack linter and put in the lookups as vocab-gaps.test.js does.
const KNOCK = { id: "hb-fd-knock", name: "Fd knock", source: "homebrew:fd", level: 1, school: "evocation", classes: ["wizard"], time: "action", range: 120, components: ["v", "s"], duration: "instant", concentration: false,
  ritual: false, target: { creature: { count: 1 } }, effects: [{ condition: "prone" }, { fall: "surface" }], tier: "auto", checked: false, text: "Invented for a test." };
assert.deepEqual(lintPack({ pack: { id: "fd", name: "fd", license: "x", attribution: "x" }, spells: [KNOCK] }), []);
SPELLS[KNOCK.id] = spellProfile(KNOCK);
// And one that only drops its target to the surface.
const DROP = { ...KNOCK, id: "hb-fd-drop", name: "Fd drop", effects: [{ fall: "surface" }] };
assert.deepEqual(lintPack({ pack: { id: "fd", name: "fd", license: "x", attribution: "x" }, spells: [DROP] }), []);
SPELLS[DROP.id] = spellProfile(DROP);
// The caster casts it at the foe on its turn in a fight.
function cast(t, spell = KNOCK, caster = "wizard") {
  const c = t.s.entities[caster];
  c.spells = [...(c.spells ?? []), spell.id];
  Object.assign(c, { slots: { 1: 4 }, slotsMax: { 1: 4 } });
  must(t.s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
  for (let i = 0; i < 30 && current(t.s) !== caster; i++) must(t.s, { type: "endTurn", actor: current(t.s) });
  assert.equal(current(t.s), caster);
  return must(t.s, { type: "cast", actor: caster, spell: spell.id, target: t.id });
}
// A flyer that can still fly is in the air level with the loft, as players are told: the step says it flies (to the DM alone), as over bare ground. Before, it read the loft as the floor under it and
// said, in a note players are sent, that the foe stands on a surface.
test("a foe the players are sent, flying level with a loft not revealed, that a spell would drop to the surface: it flies, as over bare ground, and no player is told it stands on a surface", () => {
  const a = table({ z: 8 }), b = table({ z: 8, loft: "none" });
  const ra = cast(a, DROP), rb = cast(b, DROP);
  assert.ok(rb.events.some((e) => e.type === "manual" && /flying or hovering by its own Speed/.test(e.text)));
  assert.ok(!ra.events.some((e) => e.type === "note"), "no note that it stands on a surface");
  assert.deepEqual(told(ra), told(rb));
  assert.deepEqual(viewEvents(ra.events, a.s, PAT), viewEvents(rb.events, b.s, PAT), "players are sent the same");
  assert.deepEqual(a.s.entities[a.id], b.s.entities[b.id]);
  assert.equal(a.s.entities[a.id].pos.z, 8, "it stays where it flies");
  assert.ok(ra.events.filter((e) => e.type === "manual").every((e) => e.partial === true));
});
for (const z of [8, 30]) test(`a foe the players are sent, level with a loft ${z} feet up and knocked Prone by the spell that drops it to the surface, falls ${z} feet as over bare ground, and the DM alone is told`, () => {
  const a = table({ z, lz: z }), b = table({ z, loft: "none" });
  assert.ok(!unknown(a.s, a.foe), "the party knows of the flyer level with the loft");
  const ra = cast(a), rb = cast(b);
  assert.equal(fell(rb).feet, z);
  assert.equal(fell(ra)?.feet, z, "it does not stand on the loft");
  assert.ok(!ra.events.some((e) => e.type === "note" && /standing on a surface/.test(e.text)));
  assert.deepEqual(told(ra), told(rb), "every event but the DM's note is as with no loft, in the same order");
  assert.deepEqual(a.s.rng, b.s.rng);
  assert.deepEqual(a.s.entities[a.id], b.s.entities[b.id]);
  assert.ok(!unknown(a.s, a.s.entities[a.id]), "and the party still knows of it");
  dmOnly(a, ra, /^Foe is to fall to the surface below.*a floor \d+ feet over the floor players are sent/);
  assert.equal(notes(rb).length, 0);
});

test("the copy of the game as the action found it is kept for one apply only: it is cleared when the action is done, refused, or throws", () => {
  const a = table();
  assert.equal(FOUND, null);
  prone(a);
  assert.equal(FOUND, null, "after an action");
  assert.equal(apply(a.s, { type: "place", actor: "nobody", to: { q: 0, r: 0 } }, DM).ok, false);
  assert.equal(FOUND, null, "after a refusal");
  Object.defineProperty(a.s.timeline, "push", { value() { throw new Error("record boom"); }, configurable: true });
  assert.throws(() => apply(a.s, { type: "place", actor: "wizard", to: { q: 1, r: 0 } }, DM), /record boom/);
  assert.equal(FOUND, null, "after a throw");
});

// A rider that can itself fly (so the party knows of it level with the loft: space.js `flier`, DEBT T210) on a flying mount, the pair set by hand as riding-c6b.test.js sets one.
function pair(opts) {
  const t = table({ z: 8, monster: "giant-eagle", hover: true, ...opts });
  must(t.s, { type: "spawn", monster: "animated-flying-sword", at: { q: 3, r: 0 }, name: "Rider" });
  const rider = Object.values(t.s.entities).find((e) => e.name === "Rider");
  delete rider.hover;
  rider.pos = { ...t.foe.pos };
  rider.riding = { on: t.id, controlled: false, size: t.foe.size };
  t.foe.rider = rider.id;
  return { s: t.s, foe: rider, id: rider.id, eagle: t.id };
}
test("a rider the players are sent, level with a loft not revealed: dead in the saddle its body comes down to the ground, and Incapacitated with its mount taken away it falls 8 feet, as over bare ground", () => {
  const a = pair(), b = pair({ loft: "none" });
  assert.ok(!unknown(a.s, a.foe), "the party knows of the rider");
  const ra = slay(a), rb = slay(b);
  assert.ok(a.foe.dead && !a.foe.riding);
  assert.deepEqual(a.foe.pos, { q: 5, r: 0, z: 0 }, "its body is on the ground, not on the loft");
  assert.deepEqual(told(ra), told(rb));
  assert.deepEqual(a.s.entities[a.id], b.s.entities[b.id]);
  assert.ok(!unknown(a.s, a.s.entities[a.id]));
  dmOnly(a, ra, /^Rider's body can no longer stay in the air/);
  const c = pair(), d = pair({ loft: "none" });
  const go = (t) => { must(t.s, { type: "condition", actor: t.id, condition: "incapacitated", on: true }); assert.equal(t.s.entities[t.id].pos.z, 8, "it rides on"); return must(t.s, { type: "remove", actor: t.eagle }); };
  const rc = go(c), rd = go(d);
  assert.equal(fell(rd).feet, 8);
  assert.equal(fell(rc)?.feet, 8);
  assert.deepEqual(told(rc), told(rd));
  assert.deepEqual(c.s.rng, d.s.rng);
  assert.deepEqual(c.s.entities[c.id], d.s.entities[d.id]);
  dmOnly(c, rc, /^Rider can no longer stay in the air/);
});
