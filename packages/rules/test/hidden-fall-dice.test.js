// A fall the dice refuse is left to the DM (#1422, DEBT T189). `gravity` (the settle phase, engine.js) deals every creature's fall after every action. A creature whose record
// holds dice `roll` will not roll (a saved game or an import that skipped the checker) used to make the settle phase refuse the action being settled, whoever sent it: a player's
// `search` came back refused because of a creature the party does not know of. Now that one fall is taken back: the creature is on the surface under it, no dice are thrown and
// no damage dealt, a `manual` event for the DM alone says whose fall it was in the dice's own words, and the action stands. For every creature, hidden or not.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";
import { unknown } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "p1" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const BROKEN = (dice) => [{ name: "Warding", modifiers: [{ on: "damage.taken", op: "add", value: dice }] }];
const ghost = (s) => Object.values(s.entities).find((e) => e.name === "Ghost");

// The party alone on the valley map, the fighter Pat's, and a goblin the DM has hidden. `kind`: "air" (the broken record, 30 feet up), "ground" (the same record, standing on
// the ground: nothing to fall), "sound" (a record that rolls, 30 feet up), "none" (the goblin was made and taken out again: a world without it, the same ids and dice after).
function world(kind, dice = "1d5000") {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  Object.assign(s.entities.fighter, { owner: "p1", ownerName: "Pat" });
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost", hidden: true }, DM));
  const g = ghost(s);
  if (kind === "none") { delete s.entities[g.id]; return s; }
  if (kind !== "sound") g.feats = BROKEN(dice);
  if (kind !== "ground") g.pos = { ...g.pos, z: 30 };
  return s;
}
// The game with what the DM alone was handed taken out: the `manual` entry of the record and the to-do tray it made a card in.
function bare(s, { without = null } = {}) {
  const c = structuredClone(s);
  c.timeline = c.timeline.filter((e) => !(e.type === "manual" && e.name === "Falling"));
  delete c.todo;
  if (without) delete c.entities[without];
  return JSON.stringify(c);
}

test("a player's action stands when a hidden creature's fall meets dice `roll` refuses: the DM alone is told, in the dice's words, and no damage is dealt", () => {
  for (const [dice, words] of [["1d5000", '"1d5000" has dice of 5,000 sides; the most is 1,000.'], ["9999d6", /"9999d6" rolls 9,999 dice/], ["1d0", /"1d0" has a die with no sides\./]]) {
    const s = world("air", dice), id = ghost(s).id, hp = ghost(s).hp;
    assert.ok(unknown(s, ghost(s)), "the party does not know of the creature");
    const r = apply(s, { type: "search", actor: "fighter" }, PAT);
    assert.equal(r.ok, true, `${dice}: ${r.error}`);
    const g = s.entities[id];
    assert.deepEqual(g.pos, { q: 5, r: 0, z: 0 }, "it is on the surface under it, where gravity put it");
    assert.equal(g.hp, hp, "no damage");
    assert.equal(g.cond?.prone, undefined, "and not Prone");
    assert.ok(unknown(s, g), "still unknown to the party");
    assert.ok(!r.events.some((e) => e.type === "fell" || e.type === "damage" || e.type === "condition"), "nothing of the fall is in the events");
    const manual = r.events.filter((e) => e.type === "manual");
    assert.equal(manual.length, 1);
    assert.deepEqual({ ...manual[0], text: null }, { type: "manual", actor: null, name: "Falling", partial: true, text: null });
    assert.match(manual[0].text, /^Ghost fell 30 feet, but the engine could not roll the fall: /);
    if (typeof words === "string") assert.ok(manual[0].text.includes(words), manual[0].text); else assert.match(manual[0].text, words);
    assert.match(manual[0].text, /dealt no damage\. The DM works out the fall/);
    // Who is sent it: the DM, and no player.
    assert.ok(viewEvents(r.events, s, DM).some((e) => e.type === "manual" && /Ghost fell/.test(e.text)), "the DM is told");
    const told = JSON.stringify(viewEvents(r.events, s, PAT));
    assert.ok(!/manual|Ghost|Falling|5000|9999|1d0/.test(told), "a player is sent nothing of it");
    assert.ok(s.todo.cards.some((c) => c.kind === "manual" && c.name === "Falling" && c.ids.includes(id)), "it is a card in the DM's to-do tray");
    assert.equal(s.stack, undefined);
  }
});

test("the game is the same to the byte as in a world without that creature, apart from the creature and what the DM was handed", () => {
  const a = world("air"), none = world("none"), id = ghost(a).id;
  const ra = ok(apply(a, { type: "search", actor: "fighter" }, PAT)), rn = ok(apply(none, { type: "search", actor: "fighter" }, PAT));
  assert.equal(JSON.stringify(viewEvents(ra.events, a, PAT)), JSON.stringify(viewEvents(rn.events, none, PAT)), "the player is sent the same events");
  assert.equal(JSON.stringify(ra.events.filter((e) => e.type !== "manual")), JSON.stringify(rn.events), "the action's own events are the same");
  assert.equal(a.rng, none.rng, "no dice were thrown for the fall (the dice it threw before it was refused are given back)");
  assert.equal(bare(a, { without: id }), bare(none), "the rest of the game, byte for byte");
  // And the next action goes the same way in both: the fall is not tried again, the creature stands on the ground.
  const ra2 = ok(apply(a, { type: "search", actor: "fighter" }, PAT)), rn2 = ok(apply(none, { type: "search", actor: "fighter" }, PAT));
  assert.equal(JSON.stringify(ra2.events), JSON.stringify(rn2.events));
  assert.equal(bare(a, { without: id }), bare(none));
});

test("apart from its own position the creature is as it was: the same world with it already on the ground comes out the same", () => {
  const a = world("air"), g = world("ground");
  ok(apply(a, { type: "search", actor: "fighter" }, PAT)); ok(apply(g, { type: "search", actor: "fighter" }, PAT));
  assert.equal(bare(a), bare(g), "nothing of the fall is left on the creature or anywhere else");
  assert.equal(a.timeline.filter((e) => e.type === "manual").length, 1);
  assert.equal(g.timeline.filter((e) => e.type === "manual").length, 0, "a creature that does not fall meets no dice");
});

test("a move and the DM's own action stand as well, and a record that rolls is dealt its fall as before", () => {
  const m = world("air"), at = m.entities.fighter.pos;
  const to = { q: at.q + 1, r: at.r };
  const rm = ok(apply(m, { type: "move", actor: "fighter", to }, PAT));
  assert.ok(rm.events.some((e) => e.type === "moved" && e.id === "fighter"), "the move was made");
  assert.equal(rm.events.filter((e) => e.type === "manual").length, 1);
  const d = world("air");
  const rd = ok(apply(d, { type: "setting", key: "passiveFind", value: "all" }, DM));
  assert.equal(d.settings.passiveFind, "all", "the DM's setting is set");
  assert.equal(rd.events.filter((e) => e.type === "manual" && /Ghost fell 30 feet/.test(e.text)).length, 1);
  const sound = world("sound"), id = ghost(sound).id, hp = ghost(sound).hp;
  const rs = ok(apply(sound, { type: "search", actor: "fighter" }, PAT));
  assert.ok(rs.events.some((e) => e.type === "fell" && e.id === id && e.feet === 30), "a fall whose dice roll is dealt");
  assert.ok(!rs.events.some((e) => e.type === "manual"));
  assert.ok(sound.entities[id].hp < hp || sound.entities[id].dead, "with its damage");
});

test("it is the same for a creature everyone sees: the action stands, the creature comes down unhurt and the DM is told", () => {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  Object.assign(s.entities.fighter, { owner: "p1", ownerName: "Pat" });
  const w = s.entities.wizard, hp = w.hp;
  w.feats = [...(w.feats ?? []), ...BROKEN("1d5000")];
  w.pos = { ...w.pos, z: 30 };
  const r = ok(apply(s, { type: "search", actor: "fighter" }, PAT));
  assert.equal(s.entities.wizard.pos.z, 0);
  assert.equal(s.entities.wizard.hp, hp);
  assert.equal(s.entities.wizard.cond?.prone, undefined);
  const manual = r.events.filter((e) => e.type === "manual");
  assert.equal(manual.length, 1);
  assert.match(manual[0].text, new RegExp(`^${w.name} fell 30 feet, but the engine could not roll the fall: "1d5000" has dice of 5,000 sides`));
  assert.ok(!JSON.stringify(viewEvents(r.events, s, PAT)).includes("1d5000"), "the record's dice go to the DM alone, as before");
});

test("each fall is its own: one the dice refuse does not take back another creature's fall in the same action, whichever comes first", () => {
  for (const first of ["broken", "sound"]) {
    const s = world("ground"), g = ghost(s), one = g.id;                // both are made before either is lifted: the settle phase of the second `spawn` would deal the first one's fall
    ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Other", hidden: true }, DM));
    const o = Object.values(s.entities).find((e) => e.name === "Other"), two = o.id;
    delete g.feats;
    (first === "broken" ? g : o).feats = BROKEN("1d5000");
    for (const e of [g, o]) e.pos = { ...e.pos, z: 30 };
    const [bad, good] = first === "broken" ? [one, two] : [two, one];
    assert.ok(Object.keys(s.entities).indexOf(one) < Object.keys(s.entities).indexOf(two));
    const hp = { [bad]: s.entities[bad].hp, [good]: s.entities[good].hp };
    const r = ok(apply(s, { type: "search", actor: "fighter" }, PAT));
    assert.deepEqual(r.events.filter((e) => e.type === "fell").map((e) => e.id), [good], first);
    assert.ok(r.events.some((e) => e.type === "damage" && e.target === good), "the sound one's damage is in the events");
    assert.ok(s.entities[good].hp < hp[good] || s.entities[good].dead, "and on the creature");
    assert.equal(s.entities[bad].hp, hp[bad], "the other is unhurt");
    assert.equal(s.entities[bad].pos.z, 0);
    const manual = r.events.filter((e) => e.type === "manual" && e.name === "Falling");
    assert.equal(manual.length, 1);
    assert.match(manual[0].text, new RegExp(`^${s.entities[bad].name} fell 30 feet`));
  }
});
