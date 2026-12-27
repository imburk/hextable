// Outside dice, stage O1a, the review of #2233: whether a question for dice is asked, when, and what it says must hang only on what the party knows of. A creature the party does not
// know of, alone or beside one it knows, neither makes a question nor takes one away; a question about a creature of the DM's tells a player nothing, in a view or in a refusal; a
// choice of dice lasts through a new sheet; and dice entered for a hero the DM then gave up are used. (docs/specs/outside-dice.md, "Build notes: O1a", the review's fixes.)
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { watchShadow } from "../src/engine/shared.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { unknown } from "../src/vision.js";
import { view, viewEvents, viewPrompt } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const KIM = { role: "player", userId: "kim" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "it should have been refused"); if (re) assert.match(r.error, re); return r.error; };
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const hide = (s, id, how = "alive") => { const e = s.entities[id]; if (how === "gone") return void delete s.entities[id]; e.hidden = true; if (how === "dead") { e.hp = 0; e.dead = true; } assert.ok(unknown(s, e)); };

// ---------- a zone walked onto a creature (zones.js `fire`: each creature's own roll) ----------

// Pat's cleric with Spirit Guardians up (a 15-foot Emanation that moves with it), on its turn in a fight, rolling its own damage. Two goblins stand out of reach: `west` five cells
// west, and `east` and `near` (one cell apart) five cells east. `mk` changes them once the spell is up.
function guardians(mk = () => {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["cleric", "m1", "m2", "m3"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  ok(apply(s, { type: "claim", entity: "cleric", user: "pat", userName: "Pat" }, PAT));
  ["cleric", "m1", "m2", "m3"].forEach((id, i) => ok(apply(s, { type: "place", actor: id, to: { q: -6 + i, r: 9 } }, DM)));      // out of each other's way first
  for (const [id, to] of Object.entries({ cleric: { q: 0, r: 0 }, m1: { q: 5, r: -1 }, m2: { q: 5, r: 0 }, m3: { q: -5, r: 0 } })) ok(apply(s, { type: "place", actor: id, to }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  Object.assign(s.entities.cleric, { slots: { 1: 4, 3: 3 }, slotsMax: { 1: 4, 3: 3 } });
  s.entities.cleric.spells.push("spirit-guardians");
  ok(apply(s, { type: "setting", key: "outsideDice", value: "players" }, DM));
  ok(apply(s, { type: "diceFrom", actor: "cleric", kinds: ["damage"] }, PAT));
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  turnOf(s, "cleric");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "spirit-guardians", slot: 3, choice: "radiant" }, PAT));
  assert.equal(s.pending, undefined, "a zone that catches nobody as it appears asks for no dice");
  ok(apply(s, { type: "endTurn", actor: "cleric" }, DM));
  turnOf(s, "cleric");
  mk(s);
  return s;
}
const WEST = { q: -2, r: 0 }, EAST = { q: 2, r: 0 };
const walk = (s, to) => apply(s, { type: "move", actor: "cleric", to }, PAT);

test("a zone walked onto a creature the party does not know of asks its caster for nothing: the player is sent what they are sent with nothing there", () => {
  const sent = {};
  for (const how of ["alive", "dead", "gone"]) {
    const s = guardians((x) => hide(x, "m3", how)), r = ok(walk(s, WEST));
    assert.equal(s.pending, undefined, `${how}: no question`);
    assert.equal(viewPrompt(s, PAT), null);
    sent[how] = JSON.stringify(viewEvents(r.events, s, PAT));
    // The hidden case happened: alive, the creature was caught and saved, unseen; dead or gone, nothing was.
    assert.equal(r.events.some((e) => e.type === "save" && e.id === "m3"), how === "alive", `${how}: the hidden creature's save`);
    assert.ok(!sent[how].includes("m3") && !sent[how].includes("diceAsked"));
  }
  assert.equal(sent.alive, sent.gone); assert.equal(sent.dead, sent.gone);
  // The same walk onto the same goblin where the party knows of it: its damage is the caster's to roll.
  const k = guardians(), q = ok(walk(k, WEST)).events[0];
  assert.equal(q.type, "diceAsked");
  assert.deepEqual(q.ask.parts, [{ n: 3, sides: 8 }]); assert.equal(q.ask.label, "Spirit Guardians damage");
});

test("a creature the party does not know of beside one it knows changes nothing of the question: the same question, at the same moment, in the same words", () => {
  const asked = {}, told = {}, after = {};
  for (const how of ["alive", "dead", "gone"]) {
    // `m1` is made before `m2`: hidden, it is caught first, and its own dice are rolled before the known goblin's question is put.
    const s = guardians((x) => hide(x, "m1", how)), r = ok(walk(s, EAST));
    assert.equal(r.events[0].type, "diceAsked", `${how}: the known goblin's damage is asked for`);
    asked[how] = JSON.stringify(viewPrompt(s, PAT)); told[how] = JSON.stringify(viewEvents(r.events, s, PAT));
    assert.ok(!asked[how].includes("m1"), "the question names nobody the party does not know of");
    assert.equal(r.events[0].ask.sofar.some((e) => e.id === "m1" || e.target === "m1"), how === "alive", `${how}: what the DM is sent says what happened to the hidden one`);
    const done = ok(apply(s, { type: "roll", prompt: s.pending.n, faces: [2, 3, 4], from: "typed" }, PAT));
    assert.equal(s.pending, undefined, "one question, however many were caught");
    after[how] = JSON.stringify(viewEvents(done.events, s, PAT).map(({ hp, ...e }) => e));
    const mine = done.events.find((e) => e.type === "damage" && e.target === "m2");
    assert.deepEqual(mine.dice.map((d) => d.value), [2, 3, 4]); assert.deepEqual(mine.outside, { from: "typed", by: "player" });
    const theirs = done.events.find((e) => e.type === "damage" && e.target === "m1");
    assert.equal(!!theirs, how === "alive"); assert.equal(theirs?.outside, undefined, "the hidden creature's damage is the game's own roll");
  }
  for (const how of ["alive", "dead"]) { assert.equal(asked[how], asked.gone, how); assert.equal(told[how], told.gone, how); assert.equal(after[how], after.gone, how); }
});

test("what a question quotes of creatures the party did not know of then stays untold, whatever is known of them later", () => {
  const s = guardians((x) => hide(x, "m1"));
  ok(walk(s, EAST));
  assert.ok(s.pending.ask.sofar.some((e) => e.type === "save" && e.id === "m1" && e.unseen?.includes("m1")), "the record of the question marks whom the party did not know of");
  ok(apply(s, { type: "roll", prompt: s.pending.n, faces: [2, 3, 4], from: "typed" }, PAT));
  // The DM shows the goblin afterwards. The question, read again from the record, still says nothing of what happened to it before it was known.
  ok(apply(s, { type: "reveal", actor: "m1" }, DM));
  assert.ok(!unknown(s, s.entities.m1));
  const again = viewEvents(s.timeline.filter((e) => e.type === "diceAsked"), s, PAT);
  assert.equal(again.length, 1);
  assert.ok(again[0].ask.sofar.length > 0 && !JSON.stringify(again).includes("m1"), JSON.stringify(again[0].ask.sofar));
});

// ---------- a roll shared by named targets (casting.js `againBolts`) ----------

// Storm of Vengeance at its third turn: the caster names up to six creatures under the cloud for its bolts, the damage rolled once for all. The DM names them for Pat's wizard, and
// may name one the party does not know of.
function storm() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (let q = -90; q <= 90; q++) for (let r = -90; r <= 90; r++) if (Math.abs(q + r) <= 90) s.map.levels[0].tiles[`${q},${r}`] = { t: "grass" };
  s.settings.autoEngage = false; s.settings.strikeFirst = "all";
  ok(apply(s, { type: "claim", entity: "wizard", user: "pat", userName: "Pat" }, PAT));
  for (const [id, [q, r]] of Object.entries({ wizard: [0, 0], fighter: [-2, 1], rogue: [-4, 4], cleric: [70, 0] })) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 9: 2 }, slotsMax: { 9: 2 } });
  s.entities.wizard.spells.push("storm-of-vengeance");
  for (const [name, q] of [["Bait", 3], ["Other", 6], ["Hid", 9]]) ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r: 0 }, name }, DM));
  for (const e of Object.values(s.entities)) { e.hp = e.maxHp = 900; e.saveBonus = { str: -50, dex: -50, con: -50, int: -50, wis: -50, cha: -50 }; }
  s.entities.wizard.saveBonus = { str: 50, dex: 50, con: 50, int: 50, wis: 50, cha: 50 };
  ok(apply(s, { type: "cast", actor: "wizard", spell: "storm-of-vengeance", slot: 9, hex: { q: 0, r: 0 } }, DM));
  const fx = () => s.effects.find((x) => x.spell === "storm-of-vengeance");
  for (let i = 0; i < 200 && fx().zone.turn < 3; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(fx().zone.turn, 3); assert.equal(current(s), "wizard");
  ok(apply(s, { type: "setting", key: "outsideDice", value: "players" }, DM));
  ok(apply(s, { type: "diceFrom", actor: "wizard", kinds: ["damage"] }, PAT));
  const id = (name) => Object.values(s.entities).find((e) => e.name === name).id;
  hide(s, id("Hid"));
  return { s, id, bolts: (names) => apply(s, { type: "again", actor: "wizard", effect: fx().id, targets: names.map(id) }, DM) };
}

test("a roll shared by several named targets: one the party does not know of among them neither takes the question away nor makes one", () => {
  // One known target alone: its own roll, asked for.
  const a = storm();
  ok(a.bolts(["Bait"]));
  const alone = viewPrompt(a.s, PAT);
  assert.equal(alone.kind, "dice"); assert.deepEqual(alone.parts, [{ n: 10, sides: 6 }]);
  // The same target with a hidden one beside it in the list: the roll is shared now, and the question is the same question.
  const b = storm();
  ok(b.bolts(["Bait", "Hid"]));
  assert.deepEqual(viewPrompt(b.s, PAT), alone);
  const faces = Array(10).fill(3);
  const ra = ok(apply(a.s, { type: "roll", prompt: a.s.pending.n, faces, from: "typed" }, PAT)), rb = ok(apply(b.s, { type: "roll", prompt: b.s.pending.n, faces, from: "typed" }, PAT));
  assert.equal(b.s.pending, undefined);
  assert.deepEqual(viewEvents(rb.events, b.s, PAT), viewEvents(ra.events, a.s, PAT), "and what the player is sent after it is the same");
  assert.deepEqual(rb.events.find((e) => e.type === "damage" && e.target === b.id("Bait")).dice.map((d) => d.value), faces);
  assert.ok(rb.events.some((e) => e.type === "damage" && e.target === b.id("Hid")), "the hidden creature was struck, unseen");
  assert.ok(unknown(b.s, b.s.entities[b.id("Hid")]));
  // The hidden one first in the list: still the same question, put when the roll reaches the creature the party knows of.
  const c = storm();
  ok(c.bolts(["Hid", "Bait"]));
  assert.deepEqual(viewPrompt(c.s, PAT), alone);
  // Only the hidden one: nothing is asked, and the player is sent nothing.
  const d = storm(), rd = ok(d.bolts(["Hid"]));
  assert.equal(d.s.pending, undefined); assert.equal(viewPrompt(d.s, PAT), null);
  assert.deepEqual(viewEvents(rd.events, d.s, PAT), []);
  // Two the party knows of: asked once, and both are dealt the faces entered.
  const e = storm();
  ok(e.bolts(["Bait", "Other"]));
  assert.deepEqual(viewPrompt(e.s, PAT).parts, alone.parts);
  const re = ok(apply(e.s, { type: "roll", prompt: e.s.pending.n, faces, from: "typed" }, PAT)), hurt = re.events.filter((x) => x.type === "damage");
  assert.equal(e.s.pending, undefined, "asked once");
  assert.equal(hurt.length, 2);
  for (const x of hurt) { assert.deepEqual(x.dice.map((d) => d.value), faces); assert.deepEqual(x.outside, { from: "typed", by: "player" }); }
});

test("a shared roll is one result for everything it hits: a target the party does not know of listed first takes the faces entered, and the DM is shown no face of the game's own roll", () => {
  let shadow = null;
  watchShadow((f) => { shadow = [...f]; });
  try {
    const b = storm();
    const r = ok(b.bolts(["Hid", "Bait"]));
    const hid = b.id("Hid"), entered = shadow.map((v) => (v % 6) + 1);
    assert.equal(shadow.length, 10); assert.notDeepEqual(entered, shadow);
    // While the question waits nothing has taken a number from the roll: what the DM is sent (the event, the whole view with its record) holds no damage of the hidden creature,
    // and no dice that are the game's own for this roll.
    const dm = JSON.stringify([r.events, view(b.s, DM), viewPrompt(b.s, DM)]);
    assert.ok(!b.s.pending.ask.sofar.some((e) => e.type === "damage"), "nobody has been dealt the roll yet");
    assert.ok(!dm.includes(JSON.stringify(shadow.map((value) => ({ sides: 6, value })))), "the game's own faces are in nothing the DM is sent");
    const done = ok(apply(b.s, { type: "roll", prompt: b.s.pending.n, faces: entered, from: "typed" }, PAT));
    const hurt = done.events.filter((e) => e.type === "damage");
    assert.deepEqual(hurt.map((e) => e.target).sort(), [b.id("Bait"), hid].sort());
    for (const e of hurt) assert.deepEqual(e.dice.map((d) => d.value), entered, "one roll, one result: the hidden creature takes the faces entered too");
    assert.ok(!JSON.stringify([done.events, view(b.s, DM), b.s.timeline]).includes(JSON.stringify(shadow.map((value) => ({ sides: 6, value })))), "and the game's own faces are nowhere afterwards");
    assert.ok(unknown(b.s, b.s.entities[hid]));
    // Taking the game's dice gives every target those faces: the same roll for all, as with the game's dice.
    const c = storm();
    ok(c.bolts(["Hid", "Bait"]));
    const mine = [...shadow], took = ok(apply(c.s, { type: "roll", prompt: c.s.pending.n, game: true }, PAT)).events.filter((e) => e.type === "damage");
    assert.equal(took.length, 2);
    for (const e of took) assert.deepEqual(e.dice.map((d) => d.value), mine);
  } finally { watchShadow(null); }
});

// ---------- a roll that damages things on the map (objectsteps.js `damageObjects`) ----------

// Pat's wizard, who rolls damage herself, casts Shatter at a spot: a crate with 100 Hit Points in the sphere, and with `goblin` a goblin beside it that fails its save.
function shattering({ goblin = true, crate = {} } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  const tiles = {};
  for (let q = -6; q <= 12; q++) for (let r = -6; r <= 6; r++) tiles[`${q},${r}`] = { t: "grass" };
  ok(apply(s, { type: "loadMap", map: newMap({ id: "field", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }] }) }, DM));
  s.settings.autoEngage = false;
  ok(apply(s, { type: "claim", entity: "wizard", user: "pat", userName: "Pat" }, PAT));
  Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: 0 }, slots: { 2: 3 }, slotsMax: { 2: 3 }, hp: 500, maxHp: 500 });
  s.entities.wizard.spells.push("shatter");
  const gob = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: goblin ? { q: 5, r: 0 } : { q: -5, r: 5 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[gob], { hp: 500, maxHp: 500, saveBonus: { str: -50, dex: -50, con: -50, int: -50, wis: -50, cha: -50 } });
  s.map.objects.push({ id: "box", def: "crate", level: "g", at: { q: 4, r: 0 }, state: "standing", hp: 100, ...crate });
  ok(apply(s, { type: "setting", key: "outsideDice", value: "players" }, DM));
  ok(apply(s, { type: "diceFrom", actor: "wizard", kinds: ["damage"] }, PAT));
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }, DM));
  turnOf(s, "wizard");
  return { s, gob, cast: () => apply(s, { type: "cast", actor: "wizard", spell: "shatter", hex: { q: 4, r: 0 }, slot: 2 }, PAT), box: () => s.map.objects.find((o) => o.id === "box") };
}

test("Shatter with the faces entered: the creatures and the things on the map take the one roll, asked for before either does", () => {
  const a = shattering();
  const q = ok(a.cast()).events[0];
  assert.equal(q.type, "diceAsked"); assert.deepEqual(q.ask.parts, [{ n: 3, sides: 8 }]);
  assert.deepEqual(q.ask.sofar.map((e) => e.type), ["cast"], "asked before a save is rolled or a thing is damaged");
  const done = ok(apply(a.s, { type: "roll", prompt: a.s.pending.n, faces: [1, 1, 1], from: "typed" }, PAT));
  assert.equal(a.s.pending, undefined, "asked once");
  assert.equal(done.events.find((e) => e.type === "damage" && e.target === a.gob).amount, 3);
  assert.equal(a.box().hp, 97, "the crate takes the 3 entered, not the game's own total");
  assert.equal(a.s.entities[a.gob].hp, 497);
  // The crate alone in the sphere, which the party sees: the roll will land on it, so it is asked for.
  const b = shattering({ goblin: false });
  assert.equal(ok(b.cast()).events[0].type, "diceAsked");
  ok(apply(b.s, { type: "roll", prompt: b.s.pending.n, faces: [8, 8, 8], from: "typed" }, PAT));
  assert.equal(b.box().hp, 76);
  // A thing the roll does not damage (carried) and nobody else: the roll lands on nothing the party knows of, and nothing is asked.
  const c = shattering({ goblin: false, crate: { held: true } });
  ok(c.cast());
  assert.equal(c.s.pending, undefined); assert.equal(c.box().hp, 100);
});

// ---------- a hero sent against a creature the party does not know of ----------

function duel({ rule = "players" } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["fighter", "wizard", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  ok(apply(s, { type: "claim", entity: "fighter", user: "kim", userName: "Kim" }, KIM));
  ok(apply(s, { type: "claim", entity: "wizard", user: "pat", userName: "Pat" }, PAT));
  for (const [id, to] of Object.entries({ fighter: { q: 0, r: 0 }, m1: { q: 1, r: 0 }, wizard: { q: -4, r: 0 } })) ok(apply(s, { type: "place", actor: id, to }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  ok(apply(s, { type: "setting", key: "outsideDice", value: rule }, DM));
  ok(apply(s, { type: "diceFrom", actor: "fighter", kinds: ["attack", "damage", "check"] }, KIM));
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  turnOf(s, "fighter");
  return s;
}

test("the DM sends a hero at a creature the party does not know of: its player is asked for no dice, as they are sent nothing of the attack", () => {
  const s = duel();
  hide(s, "m1");
  const r = ok(apply(s, { type: "attack", actor: "fighter", target: "m1", attack: "longsword" }, DM));
  assert.equal(s.pending, undefined);
  assert.ok(r.events.some((e) => e.type === "attack" && !e.outside));
  assert.ok(!JSON.stringify(viewEvents(r.events, s, KIM)).includes("diceAsked"));
});

// ---------- a question put to the DM about a creature of the DM's ----------

test("while the DM is asked for the dice of a creature the party does not know of, a player's answer of either kind is refused in the words used when nothing waits", () => {
  const quiet = duel({ rule: "everyone" });
  const nothing = { react: no(apply(quiet, { type: "react", prompt: 1, take: null }, KIM)), roll: no(apply(quiet, { type: "roll", prompt: 1, game: true }, KIM)), ok: no(apply(quiet, { type: "diceOk", prompt: 1, take: "accept" }, KIM)) };
  const s = duel({ rule: "everyone" });
  hide(s, "m1");
  ok(apply(s, { type: "diceFrom", actor: "m1", kinds: ["check"] }, DM));
  ok(apply(s, { type: "check", actor: "m1", skill: "stealth" }, DM));
  assert.equal(s.pending.ask.to, "dm");
  for (const n of [s.pending.n, 1, -1, 0]) {
    assert.equal(no(apply(s, { type: "react", prompt: n, take: null }, KIM)), nothing.react);
    assert.equal(no(apply(s, { type: "roll", prompt: n, game: true }, KIM)), nothing.roll);
    assert.equal(no(apply(s, { type: "roll", prompt: n, faces: [3], from: "typed" }, KIM)), nothing.roll);
    assert.equal(no(apply(s, { type: "diceOk", prompt: n, take: "accept" }, KIM)), nothing.ok);
  }
  for (const who of [KIM, PAT]) { assert.equal(viewPrompt(s, who), null); assert.equal(view(s, who).prompt, null); }
  // The DM's own `react` is told the same: no reaction is waiting.
  assert.equal(no(apply(s, { type: "react", prompt: s.pending.n, take: null }, DM)), nothing.react);
});

test("a question about a creature the party does not know of is told to its player alone: nobody else learns that the table waits", () => {
  // A creature of another side that Kim plays, hidden from the party: the DM has it make a check, and Kim rolls it.
  const s = duel();
  ok(apply(s, { type: "claim", entity: "m1", user: "kim", userName: "Kim" }, DM));
  ok(apply(s, { type: "diceFrom", actor: "m1", kinds: ["check"] }, DM));
  hide(s, "m1");
  const r = ok(apply(s, { type: "check", actor: "m1", skill: "stealth" }, DM));
  assert.equal(r.events[0].to, "kim");
  assert.equal(viewPrompt(s, KIM).kind, "dice");
  assert.equal(viewPrompt(s, PAT), null, "the party cannot perceive what the table waits on");
  assert.deepEqual(viewEvents(r.events, s, PAT), []);
});

// ---------- a choice of dice is the creature's, not its sheet's ----------

test("a new sheet, a level and a refresh keep which dice a creature's player rolls", () => {
  const s = duel();
  ok(apply(s, { type: "endEncounter" }, DM));
  const kinds = { kinds: ["attack", "damage", "check"] };
  assert.deepEqual(s.entities.fighter.dice, kinds);
  ok(apply(s, { type: "refresh", actor: "fighter" }, DM));
  assert.deepEqual(s.entities.fighter.dice, kinds, "refresh");
  ok(apply(s, { type: "setSheet", actor: "fighter", sheet: { ...structuredClone(s.entities.fighter.sheet), level: 2 } }, DM));
  assert.equal(s.entities.fighter.level, 2);
  assert.deepEqual(s.entities.fighter.dice, kinds, "setSheet");
  s.entities.fighter.xp = 100000;
  const up = apply(s, { type: "levelUp", actor: "fighter" }, DM);
  if (up.ok) assert.deepEqual(s.entities.fighter.dice, kinds, "levelUp");
  assert.deepEqual(view(s, PAT).entities.fighter.dice, kinds);
});

// ---------- the DM gives up a hero whose own action waits for dice ----------

test("the DM releases a hero while its own action, which the DM sent, waits for dice: the faces entered are used", () => {
  const s = duel();
  ok(apply(s, { type: "attack", actor: "fighter", target: "m1", attack: "longsword" }, DM));
  assert.equal(s.pending.ask.to, "kim");
  ok(apply(s, { type: "release", entity: "fighter" }, DM));
  assert.equal(s.entities.fighter.owner, null);
  assert.equal(viewPrompt(s, KIM), null, "it is no longer Kim's to answer");
  no(apply(s, { type: "roll", prompt: s.pending.n, faces: [20], from: "typed" }, KIM), /^No roll is waiting for dice\.$/);      // as for any question about a creature no player has
  const r = ok(apply(s, { type: "roll", prompt: s.pending.n, faces: [20], from: "dm" }, DM));
  const atk = r.events.find((e) => e.type === "attack");
  assert.deepEqual([atk.nat, atk.crit, atk.outside], [20, true, { from: "dm", by: "dm" }], "the d20 entered is the roll");
  assert.ok(!r.events.some((e) => e.type === "manual" && /did not fit/.test(e.text)));
  // The hero is nobody's now, so its damage is asked of nobody: the game rolls it, and the action is done.
  assert.equal(s.pending, undefined);
  assert.equal(r.events.find((e) => e.type === "damage").outside, undefined);
});
