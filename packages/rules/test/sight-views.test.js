// Views by sight (task S7 of docs/specs/sight.md): the table rule `sight` ('rooms', 'los', 'light'),
// the party seeing as one, remembered tiles and things, region reveal by line of sight, targeting.
// The property tests at the end play long random games with several players and check, after every
// action, that nothing the party cannot see reaches a player in any form.
import { plain } from "./fixtures/typed.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../src/ai.js";
import { apply, current, moveOptions, rollMode } from "../src/engine.js";
import * as H from "../src/hex.js";
import { lintMap, newMap } from "../src/map.js";
import { applyPatch, diff, snapshot } from "../src/patch.js";
import { newGame } from "../src/scenario.js";
import { canSee, inViewOf } from "../src/sight.js";
import { concealed } from "../src/space.js";
import { view, viewEvents } from "../src/view.js";
import { partyView, seesPlace } from "../src/vision.js";
import { edgeSegment, objectHexes } from "../src/walls.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" }, KIM = { role: "player", userId: "kim" }, LEE = { role: "player", userId: "lee" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const at = (q, r, z = 0) => ({ q, r, z });
const E = 5 / (2 * Math.sqrt(3));

// The crypt: a hall to the west (q below 2) and a vault to the east behind a wall at x = 12.5 with
// a door in it at row 0, each its own region. A pillar stands in the hall at -2,-2 and a curtain
// hangs across the south of it. The vault is dark but for a brazier. A pressure plate lies hidden in the hall.
const TILES = H.range({ q: 0, r: 0 }, 8).filter((h) => Math.abs(h.r) <= 5);
const westOf = (h) => 5 * (h.q + h.r / 2) < 12.5;
function crypt({ rule = "los", vaultLight = "dark", seed = 7 } = {}) {
  const tiles = Object.fromEntries(TILES.map((h) => [H.col(h), { t: "stone" }]));
  const walls = [{ id: "wn", level: "ground", a: [12.5, -100], b: [12.5, -E], kind: "wall" }, { id: "ws", level: "ground", a: [12.5, E], b: [12.5, 100], kind: "wall" },
    { id: "cur", level: "ground", a: [-30, 21], b: [0, 21], kind: "curtain" },
    ...[0, 1, 2, 3, 4, 5].map((i) => { const [a, b] = edgeSegment({ q: -2, r: -2 }, i); return { id: `p${i}`, level: "ground", a, b, kind: "wall" }; })];
  const map = newMap({ id: "crypt", name: "The crypt", starts: [{ q: -6, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], walls,
    objects: [{ id: "door", def: "door-wooden", level: "ground", at: { q: 2, r: 0 }, edge: 0, state: "closed" },
      { id: "brazier", def: "brazier", level: "ground", at: { q: 5, r: -2 }, state: "lit" },
      { id: "plate", def: "pressure-plate", level: "ground", at: { q: -4, r: 2 }, state: "hidden" }],
    regions: [{ id: "hall", name: "The hall", level: "ground", hexes: TILES.filter(westOf).map(H.col) },
      { id: "vault", name: "The vault", level: "ground", hexes: TILES.filter((h) => !westOf(h)).map(H.col), ...(vaultLight ? { light: vaultLight } : {}) }] });
  const s = newGame(seed);
  ok(apply(s, { type: "loadMap", map }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  for (const [id, user] of [["fighter", "pat"], ["rogue", "kim"], ["cleric", "lee"]]) apply(s, { type: "claim", entity: id, user, userName: user }, { role: "player", userId: user });
  for (const [id, q, r] of [["fighter", -5, 0], ["rogue", -6, 1], ["cleric", -6, 0], ["wizard", -5, -1]]) s.entities[id].pos = at(q, r);
  if (rule !== "rooms") ok(apply(s, { type: "setting", key: "sight", value: rule }, DM));
  const add = (q, r, name) => s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r }, name }, DM)).events[0].id];
  return { s, add };
}
const sent = (s, res, who = PAT) => plain([view(s, who), viewEvents(res?.events ?? [], s, who)]);

test("the default is rooms, which is today's behaviour; los and light are opt-in table rules", () => {
  const s = newGame(3);
  assert.equal(s.settings.sight, "rooms");
  assert.equal("sight" in view(s, PAT), false);
  assert.equal(apply(s, { type: "setting", key: "sight", value: "fog" }, DM).error, "That setting can be: rooms, los, light.");
  assert.equal(apply(s, { type: "setting", key: "sight", value: "los" }, PAT).error, "Only the DM can change table settings.");
  const { s: c, add } = crypt({ rule: "rooms" }), behind = add(-1, -3, "Behind");
  assert.ok(view(c, PAT).entities[behind.id], "rooms: everything in a revealed room is visible, around pillars too");
  assert.equal(c.map.seen, undefined, "and nothing is remembered");
});

test("los: a goblin that walks behind a pillar leaves the player's messages, and comes back into them", () => {
  const { s, add } = crypt();
  inLine(s);
  const gob = add(1, -1, "Zorg");
  assert.ok(view(s, PAT).entities[gob.id]);
  const hide = ok(apply(s, { type: "move", actor: gob.id, to: at(1, -2) }, DM));      // in the pillar's shadow from the whole party
  assert.equal(inViewOf(s.map, s.entities.fighter, gob), false);
  for (const who of [PAT, KIM, LEE]) assert.equal(sent(s, hide, who).includes("Zorg") || sent(s, hide, who).includes(`"${gob.id}"`), false);
  // A guessed id answers as one that does not exist, and changes nothing.
  const before = JSON.stringify(s);
  assert.deepEqual(apply(s, { type: "attack", actor: "fighter", target: gob.id, attack: "javelin-thrown" }, PAT), apply(s, { type: "attack", actor: "fighter", target: "m999", attack: "javelin-thrown" }, PAT));
  assert.equal(JSON.stringify(s), before);
  // Back in view: sent again, and its path only where the party could see it.
  const back = ok(apply(s, { type: "move", actor: gob.id, to: at(1, 0) }, DM));
  assert.ok(view(s, PAT).entities[gob.id]);
  const moved = viewEvents(back.events, s, PAT).find((e) => e.type === "moved");
  assert.ok(moved.path.every((h) => s.entities.fighter && ["fighter", "rogue", "cleric", "wizard"].some((id) => inViewOf(s.map, s.entities[id], h))));
});

test("the party sees as one: a goblin seen by one member is sent to every player, and can be targeted by another at a penalty", () => {
  const { s, add } = crypt();
  ok(apply(s, { type: "place", actor: "rogue", to: at(-3, 5) }, DM));        // south of the curtain
  const gob = add(-5, 5, "Kesh");
  assert.equal(inViewOf(s.map, s.entities.fighter, gob), false);       // the curtain is between the fighter and the goblin
  assert.equal(inViewOf(s.map, s.entities.rogue, gob), true);
  for (const who of [PAT, KIM, LEE]) assert.ok(view(s, who).entities[gob.id]);
  assert.deepEqual(rollMode(s, s.entities.fighter, gob, { type: "ranged", range: [30, 120], bonus: 5 }).dis, ["target out of sight"]);
  ok(apply(s, { type: "attack", actor: "fighter", target: gob.id, attack: "javelin-thrown" }, PAT));
  // The same goblin, with the rogue moved away, is gone for everyone.
  ok(apply(s, { type: "place", actor: "rogue", to: at(-6, 1) }, DM));
  for (const who of [PAT, KIM, LEE]) assert.equal(view(s, who).entities[gob.id], undefined);
});

test("los: a region is revealed when the party has a line of sight into it, and the door is remembered as it was seen", () => {
  const { s, add } = crypt();
  const lurk = add(5, 0, "Vlim");
  assert.equal(s.map.regions.find((r) => r.id === "vault").revealed, undefined);
  ok(apply(s, { type: "place", actor: "fighter", to: at(2, 0) }, DM));
  ok(apply(s, { type: "use", actor: "fighter", object: "door", verb: "open" }, PAT));
  ok(apply(s, { type: "move", actor: "fighter", to: at(-4, 0) }, PAT));          // steps back: still sees through the open door
  assert.equal(s.map.regions.find((r) => r.id === "vault").revealed, true);
  assert.deepEqual(s.map.seen.objects.door, "open");
  // Out of sight of the door, a goblin shuts it. The players still see it open, and are told nothing.
  behindCurtain(s);
  const door = (who) => view(s, who).map.objects.find((o) => o.id === "door");
  assert.ok(!seesDoor(s), "nobody can see the door from there");
  ok(apply(s, { type: "place", actor: lurk.id, to: at(3, 0) }, DM));
  const shut = ok(apply(s, { type: "use", actor: lurk.id, object: "door", verb: "close" }, DM));
  assert.equal(door(PAT).state, "open");
  assert.deepEqual(viewEvents(shut.events, s, PAT), []);
  ok(apply(s, { type: "place", actor: "fighter", to: at(0, 0) }, DM));
  assert.equal(door(PAT).state, "closed");
});
// Everyone in a line west of the pillar: from there 0,-2 to 3,-2 are in its shadow.
const inLine = (s) => { for (const [id, q] of [["fighter", -3], ["rogue", -4], ["cleric", -5], ["wizard", -6]]) ok(apply(s, { type: "place", actor: id, to: at(q, -2) }, DM)); };
// Everyone to the south of the curtain, from where nobody can see the door.
const behindCurtain = (s) => { for (const [id, q] of [["fighter", -5], ["rogue", -6], ["cleric", -7], ["wizard", -8]]) ok(apply(s, { type: "place", actor: id, to: at(q, 5) }, DM)); };
test("los: a region is revealed from across the room, as soon as it can be seen; under rooms only from beside it", () => {
  for (const rule of ["rooms", "los"]) {
    const { s, add } = crypt({ rule }), gob = add(6, 0, "Farsight");
    const res = ok(apply(s, { type: "setObject", object: "door", state: "open" }, DM));        // the party stands 7 hexes back
    const vault = s.map.regions.find((r) => r.id === "vault");
    if (rule === "rooms") { assert.equal(vault.revealed, undefined); continue; }
    assert.equal(vault.revealed, true);
    assert.deepEqual(viewEvents(res.events, s, PAT).map((e) => e.type), ["object", "region"]);
    assert.ok(view(s, PAT).entities[gob.id], "and the goblin in the doorway's line is seen");
  }
});
const seesDoor = (s) => ["fighter", "rogue", "cleric", "wizard"].some((id) => objectHexes(s.map.objects[0]).some((h) => seesPlace(s, s.entities[id], at(h.q, h.r), "los")));

test("light: a dark vault is sent as it is lit, and what has been seen stays on the map, dimmed", () => {
  const { s, add } = crypt({ rule: "light" });
  ok(apply(s, { type: "mapEdit", ops: [{ op: "object", object: { id: "brazier", def: "brazier", level: "ground", at: { q: 5, r: -2 }, state: "out" } }] }, DM));
  const gob = add(6, 2, "Dusk");
  ok(apply(s, { type: "place", actor: "fighter", to: at(2, 0) }, DM));
  ok(apply(s, { type: "use", actor: "fighter", object: "door", verb: "open" }, PAT));
  const v = view(s, PAT), vault = (vv) => Object.keys(vv.map.levels[0].tiles).filter((k) => !westOf(H.parse(k)));
  assert.equal(s.map.regions.find((r) => r.id === "vault").revealed, true);
  assert.deepEqual(vault(v), [], "revealed by sight, but nothing in it is lit");
  assert.equal(v.entities[gob.id], undefined);
  assert.equal(JSON.stringify(v).includes("Dusk"), false);
  assert.ok(v.map.regions.find((r) => r.id === "vault").hexes.every((k) => westOf(H.parse(k)) || v.map.levels[0].tiles[k]));
  // A torch: the fighter walks in, and the vault is discovered by torchlight.
  ok(apply(s, { type: "setLight", actor: "fighter", item: "torch" }, DM));
  ok(apply(s, { type: "move", actor: "fighter", to: at(4, 1) }, PAT));
  const lit = view(s, PAT);
  assert.ok(vault(lit).length > 10);
  assert.ok(lit.entities[gob.id], "the goblin is in the torchlight");
  assert.ok(lit.sight.light.ground, "dim and dark places in view are marked");
  for (const k of vault(lit)) assert.ok(s.map.seen.tiles.ground.includes(k));
  // Walk out again: the tiles stay as remembered, the goblin goes, and `now` says what is in view.
  ok(apply(s, { type: "move", actor: "fighter", to: at(-3, 0) }, PAT));
  const after = view(s, PAT);
  assert.deepEqual(vault(after), vault(lit));
  assert.equal(after.entities[gob.id], undefined);
  assert.ok(vault(lit).some((k) => !after.sight.now.ground.includes(k)));
  // The DM can make the party forget.
  ok(apply(s, { type: "mapEdit", ops: [{ op: "forget" }] }, DM));
  const forgot = view(s, PAT);
  assert.deepEqual(Object.keys(forgot.map.levels[0].tiles).filter((k) => !forgot.sight.now.ground.includes(k)), [], "only what is in view now");
});

test("light: Darkvision, Blindness and Invisibility decide what the party sees", () => {
  const { s, add } = crypt({ rule: "light", vaultLight: null });
  ok(apply(s, { type: "mapEdit", ops: [{ op: "level", level: { id: "ground", light: "dark" } }] }, DM));
  const gob = add(-2, 1, "Murk");
  assert.equal(view(s, PAT).entities[gob.id], undefined, "nobody sees in the dark");
  s.entities.wizard.senses = { darkvision: 60 };
  ok(apply(s, { type: "advanceTime", minutes: 1 }, DM));
  assert.ok(view(s, PAT).entities[gob.id], "the wizard does");
  ok(apply(s, { type: "condition", actor: gob.id, condition: "invisible" }, DM));
  assert.equal(view(s, PAT).entities[gob.id], undefined);
  ok(apply(s, { type: "condition", actor: gob.id, condition: "invisible", on: false }, DM));
  ok(apply(s, { type: "condition", actor: "wizard", condition: "blinded" }, DM));
  assert.equal(view(s, PAT).entities[gob.id], undefined);
  assert.equal(apply(s, { type: "attack", actor: "fighter", target: gob.id, attack: "javelin-thrown" }, PAT).error, "No such creature.");
});

test("los: things are sent only once seen, and their events only while in view", () => {
  const { s } = crypt();
  const brazier = (who) => view(s, who).map.objects.find((o) => o.id === "brazier");
  assert.equal(brazier(PAT), undefined, "the vault is unrevealed");
  ok(apply(s, { type: "place", actor: "fighter", to: at(2, 0) }, DM));
  ok(apply(s, { type: "use", actor: "fighter", object: "door", verb: "open" }, PAT));
  assert.equal(brazier(PAT)?.state, "lit");
  behindCurtain(s);
  const out = ok(apply(s, { type: "setObject", object: "brazier", state: "out" }, DM));
  assert.equal(brazier(PAT).state, "lit", "as last seen");
  assert.deepEqual(viewEvents(out.events, s, PAT), []);
  assert.deepEqual(apply(s, { type: "use", actor: "fighter", object: "plate", verb: "x" }, PAT), apply(s, { type: "use", actor: "fighter", object: "nothing", verb: "x" }, PAT));
});

test("the rules and the monster AI play the same whatever the view rule; players are not told whose turn an unseen creature's is", () => {
  const play = (rule) => {
    const { s, add } = crypt({ rule });
    inLine(s);
    const gob = add(2, -2, "Same"), log = [];
    ok(apply(s, { type: "startEncounter", center: at(-1, -2), radius: 6 }, DM));
    for (let i = 0; i < 40 && s.encounter; i++) {
      const id = current(s), shown = view(s, PAT).encounter;
      if (id === gob.id && rule === "los" && !view(s, PAT).entities[gob.id]) assert.deepEqual(shown.order[shown.turn], { someone: true });
      const step = s.entities[id].side === "party" ? { type: "endTurn", actor: id } : aiStep(s, id) ?? { type: "endTurn", actor: id };
      const res = apply(s, step, DM);
      log.push([step, res.ok, res.events.map((e) => e.type)]);
      if (!res.ok) apply(s, { type: "endTurn", actor: id }, DM);
    }
    return log;
  };
  assert.deepEqual(play("los"), play("rooms"));
});

test("an unseen creature's turn: one slot and one line for a run of them, with no id, name or count; or nothing, by table rule", () => {
  for (const rule of ["say", "quiet"]) {
    const { s, add } = crypt();
    inLine(s);
    if (rule === "quiet") ok(apply(s, { type: "setting", key: "unseenTurns", value: "quiet" }, DM));
    const hid = [add(1, -2, "Umbra"), add(2, -2, "Penumbra"), add(3, -2, "Antumbra")], seen = add(1, 1, "Lumen");
    for (const g of hid) assert.equal(view(s, PAT).entities[g.id], undefined);
    assert.ok(view(s, PAT).entities[seen.id]);
    const stream = [];
    const told = (res) => { const evs = viewEvents(res.events, s, PAT); stream.push(...evs.filter((e) => e.type === "turn")); return evs; };
    told(ok(apply(s, { type: "startEncounter", center: at(-1, -2), radius: 8 }, DM)));
    let unseenTurns = 0;
    for (let i = 0; i < 30; i++) {
      const id = current(s), v = view(s, PAT), text = JSON.stringify(v);
      for (const g of hid) assert.equal(text.includes(g.id) || text.includes(g.name), false);
      assert.ok(v.encounter.order.filter((o) => o.someone).length <= 1);
      if (hid.some((g) => g.id === id)) {
        unseenTurns++;
        if (rule === "say") assert.deepEqual(v.encounter.order[v.encounter.turn], { someone: true });
        else assert.equal(v.encounter.turn, -1);
        assert.deepEqual(v.encounter.budget, { move: 0, action: 0, bonus: 0 });
        assert.deepEqual(v.encounter.flags, {});
      } else assert.equal(v.encounter.order[v.encounter.turn].id, id);
      const evs = told(ok(apply(s, { type: "endTurn", actor: id }, DM)));
      for (const g of hid) assert.equal(JSON.stringify(evs).includes(g.id), false);
    }
    assert.ok(unseenTurns >= 6, "the unseen goblins had their turns");
    const someone = stream.filter((e) => e.someone);
    for (const e of someone) assert.deepEqual(Object.keys(e).sort(), ["round", "someone", "type"]);
    if (rule === "quiet") { assert.equal(someone.length, 0); continue; }
    assert.ok(someone.length > 0);
    // Never two in a row: a run of unseen turns is one line, so how many there are is not told.
    stream.forEach((e, i) => { if (i && e.someone) assert.ok(!stream[i - 1].someone, `turn ${i}`); });
    // The record tells the same turns as the stream did.
    const record = viewEvents(s.timeline, s, PAT).filter((e) => e.type === "turn").map(({ t, ...e }) => e);
    assert.deepEqual(record.slice(-stream.length), stream);
  }
});

test("an area's hexes are told only where the players are sent the tiles", () => {
  const { s, add } = crypt({ rule: "light" });
  ok(apply(s, { type: "setObject", object: "brazier", state: "out" }, DM));
  ok(apply(s, { type: "place", actor: "wizard", to: at(2, 0) }, DM));
  ok(apply(s, { type: "use", actor: "wizard", object: "door", verb: "open" }, DM));
  add(4, 0, "Ember");
  ok(apply(s, { type: "startEncounter", center: at(2, 0), radius: 6 }, DM));
  while (current(s) !== "wizard") ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const res = ok(apply(s, { type: "cast", actor: "wizard", spell: "burning-hands", hex: { q: 3, r: 0 } }, DM));
  const cast = res.events.find((e) => e.type === "cast"), told = viewEvents(res.events, s, PAT).find((e) => e.type === "cast");
  const sentCols = new Set(view(s, PAT).map.levels.flatMap((l) => Object.keys(l.tiles)));
  assert.ok(cast.hexes.some((h) => !sentCols.has(H.col(h))), "the cone reaches into the dark vault");
  assert.deepEqual(told.hexes, cast.hexes.filter((h) => sentCols.has(H.col(h))).map((h) => ({ q: h.q, r: h.r })));
});

test("the party's view is kept until something it depends on changes", () => {
  const { s, add } = crypt({ rule: "light" });
  const gob = add(1, -1, "Cache"), first = partyView(s);
  assert.equal(partyView(s), first);
  ok(apply(s, { type: "advanceTime", minutes: 1 }, DM));
  ok(apply(s, { type: "chronicle", title: "Nothing to see" }, DM));
  assert.equal(partyView(s), first, "time passing and the chronicle change nothing anyone sees");
  const changes = [
    { type: "move", actor: "fighter", to: at(-4, 0) }, { type: "place", actor: gob.id, to: at(0, 2) }, { type: "setLight", actor: "rogue", item: "torch" },
    { type: "setObject", object: "door", state: "open" }, { type: "condition", actor: "cleric", condition: "blinded" }, { type: "mapEdit", ops: [{ op: "level", level: { id: "ground", light: "dim" } }] },
  ];
  let last = first;
  for (const action of changes) {
    ok(apply(s, action, DM));
    assert.notEqual(partyView(s), last, `${action.type} must rebuild it`);
    last = partyView(s);
  }
});

// ---------- property tests ----------
// A seeded dice for choosing actions (the game's own dice are the state's).
function chooser(seed) { let x = seed >>> 0; return (n) => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x % n; }; }
const PARTY = ["fighter", "rogue", "cleric", "wizard"];
const PLAYERS = [PAT, KIM, LEE];
const owner = { fighter: PAT, rogue: KIM, cleric: LEE, wizard: DM };
const NAMES = ["Zorgax", "Keshtel", "Vlimmer", "Drossik"];
const up = (e) => !e.dead && e.hp > 0;
// A name no other creature's contains, so that finding it in a message means this one leaked
// (the dead stay in the state, and a second "Drossik" would be blamed on the first).
const uniqueName = (s) => { const k = Object.values(s.entities).filter((e) => e.side !== "party").length; return `${NAMES[k % NAMES.length]}${k}q`; };

// What the party can see by the rule, worked out directly (no flood, no cache of vision.js): the oracle.
function oracle(s) {
  const rule = s.settings.sight, eyes = PARTY.map((id) => s.entities[id]).filter((e) => e && up(e));
  const creatures = new Set();
  for (const c of Object.values(s.entities)) {
    if (c.side === "party" || concealed(s.map, c)) continue;
    if (rule === "rooms" || eyes.some((v) => (rule === "los" ? inViewOf(s.map, v, c) : canSee(s, v, c) !== "no"))) creatures.add(c.id);
  }
  const places = new Set();
  if (rule !== "rooms") for (const l of s.map.levels) for (const k in l.tiles) {
    const h = H.parse(k), p = at(h.q, h.r, l.z + (l.tiles[k].h ?? 0));
    if (eyes.some((v) => seesPlace(s, v, p, rule))) places.add(`${l.id}|${k}`);
  }
  return { rule, creatures, places };
}
// One random action: by a player for their own character, or by the DM.
// `world` names what this map has: places to put things, things to switch, doors, levels, regions.
const CRYPT_WORLD = { places: TILES, things: ["door", "brazier"], states: ["open", "closed", "lit", "out"], doors: ["door"], levels: ["ground"], regions: ["vault"] };
function randomAction(s, pick, world = CRYPT_WORLD) {
  const monsters = Object.values(s.entities).filter((e) => e.side !== "party" && !e.dead);
  const any = (list) => list[pick(list.length)];
  const hexes = world.places;
  const roll = pick(100);
  if (s.encounter && roll < 30) {
    const id = current(s), e = s.entities[id];
    if (e?.side !== "party") return [aiStep(s, id) ?? { type: "endTurn", actor: id }, DM];
    if (pick(3) === 0) return [{ type: "endTurn", actor: id }, owner[id]];
  }
  if (roll < 40) {
    const id = any(PARTY), e = s.entities[id], opts = [...moveOptions(s, e).values()].filter((o) => o.canStop);
    if (opts.length) return [{ type: "move", actor: id, to: any(opts).h }, owner[id]];
  }
  if (roll < 52 && monsters.length) {
    const m = any(monsters), opts = [...moveOptions(s, m).values()].filter((o) => o.canStop);
    if (opts.length) return [{ type: "move", actor: m.id, to: any(opts).h }, DM];
  }
  if (roll < 57 && monsters.length) return [{ type: "place", actor: any(monsters).id, to: any(hexes) }, DM];
  if (roll < 60) return [{ type: "setLight", actor: any([...PARTY, ...monsters.map((m) => m.id)]), item: any(["torch", "candle", null]) }, DM];
  if (roll < 64) return [{ type: "setObject", object: any(world.things), state: any(world.states) }, DM];
  if (roll < 67) return [{ type: "use", actor: any(PARTY), object: any(world.doors), verb: any(["open", "close"]) }, PAT];
  if (roll < 70 && monsters.length) return [{ type: "hide", actor: any(monsters).id }, DM];
  if (roll < 73) return [{ type: "search", actor: "rogue" }, KIM];
  if (roll < 75) return [{ type: "hide", actor: "rogue" }, KIM];
  if (roll < 78) return [{ type: "condition", actor: any([...PARTY, ...monsters.map((m) => m.id)]), condition: any(["blinded", "invisible"]), on: pick(2) === 0 }, DM];
  if (roll < 81) return [{ type: "mapEdit", ops: [{ op: "level", level: { id: any(world.levels), light: any(["bright", "dim", "dark", null]) } }] }, DM];
  if (roll < 83) return [{ type: "setting", key: "sight", value: any(["los", "light", "light", "los", "rooms"]) }, DM];
  if (roll < 86 && monsters.length < 4) return [{ type: "spawn", monster: "goblin-warrior", at: any(hexes), name: uniqueName(s), hidden: pick(4) === 0 }, DM];
  if (roll < 89 && !s.encounter) return [{ type: "startEncounter", center: s.entities.fighter.pos, radius: 8 }, DM];
  if (roll < 91 && s.encounter) return [{ type: "endEncounter" }, DM];
  if (roll < 94 && monsters.length) return [{ type: "attack", actor: "fighter", target: any(monsters).id, attack: "javelin-thrown" }, PAT];
  if (roll < 96) return [{ type: "revealRegion", region: any(world.regions) }, DM];
  if (roll < 97) return [{ type: "mapEdit", ops: [{ op: "forget" }] }, DM];
  return [{ type: "advanceTime", minutes: 1 }, DM];
}

// Play `steps` random actions and check every message to every player after each one.
function playChecked(seed, steps, { startRule = "los", map = "crypt" } = {}) {
  const pick = chooser(seed);
  const { s, world } = map === "hall" ? hall({ rule: startRule, seed }) : { ...crypt({ rule: startRule, seed }), world: CRYPT_WORLD };
  const clients = new Map(PLAYERS.map((p) => [p.userId, null]));
  const streams = new Map();                                    // per player, the turns told since the fight began
  const knownAt = [];                                           // per timeline entry: the creatures the party could see then
  const wasSeen = new Map();                                    // thing id -> the states it has had while the party saw a tile it touches
  const placesEver = new Set();
  let checked = 0, hiddenChecks = 0;
  const visit = (res) => {
    const o = oracle(s);
    for (const p of o.places) placesEver.add(p);
    const note = (ob) => (wasSeen.get(ob.id) ?? wasSeen.set(ob.id, new Set()).get(ob.id)).add(ob.state);
    for (const ob of s.map.objects) if (o.rule === "rooms" || objectHexes(ob).some((h) => o.places.has(`${ob.level}|${H.col(h)}`))) note(ob);
    // A door is known as it stands once a tile beside it is sent (the region revealed, the tile remembered).
    const sentTiles = view(s, PAT).map.levels.flatMap((l) => Object.keys(l.tiles).map((k) => `${l.id}|${k}`));
    for (const ob of s.map.objects) if (ob.edge !== undefined && !s.map.seen?.objects?.[ob.id] && objectHexes(ob).some((h) => sentTiles.includes(`${ob.level}|${H.col(h)}`))) note(ob);
    while (knownAt.length < s.timeline.length) knownAt.push(new Set(o.creatures));
    const unseen = Object.values(s.entities).filter((e) => e.side !== "party" && !o.creatures.has(e.id));
    for (const who of PLAYERS) {
      const v = view(s, who), evs = viewEvents(res.events, s, who), history = viewEvents(s.timeline.slice(-60), s, who);
      const text = JSON.stringify([v, evs, history]);
      for (const e of unseen) {
        assert.equal(text.includes(`"${e.id}"`), false, `seed ${seed}: ${e.id} (${e.name}) reached ${who.userId} under ${o.rule}`);
        assert.equal(text.includes(e.name), false, `seed ${seed}: ${e.name} reached ${who.userId} under ${o.rule}`);
        hiddenChecks++;
      }
      assert.equal(text.includes('"unseen"'), false);
      // The fight order: only creatures they are sent, and at most one slot that says someone unseen is acting.
      if (v.encounter) {
        assert.ok(v.encounter.order.every((o) => (o.someone ? Object.keys(o).length === 1 : !!v.entities[o.id])), `seed ${seed}: an order slot names a creature not sent`);
        assert.ok(v.encounter.order.filter((o) => o.someone).length <= 1);
      }
      const turns = streams.get(who.userId) ?? streams.set(who.userId, []).get(who.userId);
      for (const ev of evs) {
        if (ev.type === "encounterStart" || ev.type === "encounterEnd") turns.length = 0;
        if (ev.type !== "turn") continue;
        if (ev.someone) assert.ok(!turns.at(-1)?.someone, `seed ${seed}: two unseen turns told in a row`);
        if (ev.someone) assert.deepEqual(Object.keys(ev).sort(), ["round", "someone", "type"]);
        turns.push(ev);
      }
      // Patches: what a client has, built from every patch, is exactly the fresh view.
      const wire = JSON.parse(JSON.stringify(v)), prev = clients.get(who.userId);
      if (prev) { applyPatch(prev.state, JSON.parse(JSON.stringify(diff(prev.snap, snapshot(wire), wire)))); assert.deepEqual(prev.state, wire, `seed ${seed}: patches diverged`); }
      clients.set(who.userId, { state: prev ? prev.state : structuredClone(wire), snap: snapshot(wire) });
      if (o.rule === "rooms") continue;
      // Places and things: never one the party has not made out.
      for (const l of v.map.levels) for (const k in l.tiles) {
        if (o.rule === "light") assert.ok(placesEver.has(`${l.id}|${k}`), `seed ${seed}: tile ${k} sent unseen`);
      }
      for (const ob of v.map.objects) assert.ok(wasSeen.get(ob.id)?.has(ob.state), `seed ${seed}: ${ob.id} sent as ${ob.state}, never seen so`);
      const sentCols = new Set(v.map.levels.flatMap((l) => Object.keys(l.tiles)));
      for (const ev of evs) {
        for (const h of ev.hexes ?? []) assert.ok(sentCols.has(H.col(h)), `seed ${seed}: ${ev.type} names hex ${H.col(h)}, not sent`);
        if (["object", "triggered", "noticed"].includes(ev.type)) { const obj = s.map.objects.find((x) => x.id === ev.object); assert.ok(objectHexes(obj).some((h) => o.places.has(`${obj.level}|${H.col(h)}`)), `seed ${seed}: event about ${ev.object} out of view`); }
        if (ev.type === "moved" && s.entities[ev.id]?.side !== "party") for (const h of ev.path) assert.ok([...o.places].some((p) => p.endsWith(`|${H.col(h)}`)), `seed ${seed}: path through ${H.col(h)} out of view`);
      }
    }
    // A guessed id: the same answer as one that does not exist, and nothing changes.
    if (unseen.length && checked % 3 === 0) {
      const e = unseen[checked % unseen.length], before = JSON.stringify(s);
      for (const [type, extra] of [["attack", { attack: "javelin-thrown" }], ["move", { to: at(0, 0) }]]) {
        const key = type === "attack" ? "target" : "actor";
        const real = apply(s, { type, actor: "fighter", ...extra, [key]: e.id }, PAT), fake = apply(s, { type, actor: "fighter", ...extra, [key]: "m9999" }, PAT);
        assert.deepEqual(real, fake, `seed ${seed}: guessing ${e.id} gave something away`);
      }
      assert.equal(JSON.stringify(s), before);
    }
    checked++;
  };
  visit({ events: [] });
  let seenGrows = 0, fights = 0;
  const heights = new Set();                                    // heights the party has stood at, other than the hall floor
  const rulesSeen = new Set();
  for (let i = 0; i < steps; i++) {
    const [action, ctx] = randomAction(s, pick, world);
    const had = JSON.stringify(s.map.seen?.tiles ?? {}).length;
    const res = apply(s, action, ctx);
    if (!res.ok) continue;
    rulesSeen.add(s.settings.sight); if (action.type === "startEncounter") fights++;
    if (!(action.type === "mapEdit" && action.ops[0].op === "forget")) assert.ok(JSON.stringify(s.map.seen?.tiles ?? {}).length >= had, "memory only grows, but by the DM");
    if (JSON.stringify(s.map.seen?.tiles ?? {}).length > had) seenGrows++;
    for (const id of PARTY) if (s.entities[id].pos.z !== 0) heights.add(s.entities[id].pos.z);
    visit(res);
  }
  // The record, read at the end: an entry names only creatures the party could see when it happened.
  for (const who of PLAYERS) s.timeline.forEach((entry, i) => {
    for (const e of viewEvents([entry], s, who)) for (const id of [e.id, e.actor, e.target, ...(e.targets ?? [])]) {
      if (typeof id === "string" && s.entities[id]?.side !== "party" && s.entities[id]) assert.ok(knownAt[i]?.has(id), `seed ${seed}: entry ${i} (${entry.type}) names ${id}, unseen then`);
    }
  });
  if (process.env.SIGHT_STATS) console.log(JSON.stringify({ seed, checked, hiddenChecks, seenGrows, rules: [...rulesSeen], fights, heights: [...heights] }));
  return { checked, hiddenChecks, seenGrows, heights };
}

// The hall: a building of three levels. The hall floor (ground, z 0) with a store room east of a
// wall and a door; a gallery 10 ft up over the north of the hall (its own level and region) reached
// by a stair of rising tiles; a cellar 10 ft down under the south-west, its own region, reached by a
// ladder through a hole in the floor. A brazier lights the gallery; the cellar is dark.
const HALL = H.range({ q: 0, r: 0 }, 6).filter((h) => Math.abs(h.r) <= 5);
const GALLERY = HALL.filter((h) => h.r <= -4 && westOf(h));
const STAIR = [[-1, -3, 7.5], [0, -3, 5], [1, -3, 2.5]];
const CELLAR = H.range({ q: -3, r: 4 }, 2).filter((h) => HALL.some((x) => H.col(x) === H.col(h)));
const HOLE = { q: -3, r: 4 };
function hall({ rule = "los", seed = 7 } = {}) {
  const ground = Object.fromEntries(HALL.filter((h) => H.col(h) !== H.col(HOLE)).map((h) => [H.col(h), { t: "stone" }]));
  for (const [q, r, h] of STAIR) ground[`${q},${r}`] = { t: "stone", h };
  const map = newMap({ id: "hall", name: "The hall", starts: [{ q: -4, r: 0 }],
    levels: [{ id: "ground", name: "Hall", z: 0, tiles: ground },
      { id: "gallery", name: "Gallery", z: 10, tiles: Object.fromEntries(GALLERY.map((h) => [H.col(h), { t: "stone" }])) },
      { id: "cellar", name: "Cellar", z: -10, light: "dark", tiles: Object.fromEntries(CELLAR.map((h) => [H.col(h), { t: "stone" }])) }],
    walls: [{ id: "wn", level: "ground", a: [12.5, -100], b: [12.5, -E], kind: "wall" }, { id: "ws", level: "ground", a: [12.5, E], b: [12.5, 100], kind: "wall" }],
    objects: [{ id: "door", def: "door-wooden", level: "ground", at: { q: 2, r: 0 }, edge: 0, state: "closed" },
      { id: "brazier", def: "brazier", level: "gallery", at: { q: GALLERY[0].q, r: GALLERY[0].r }, state: "lit" },
      { id: "ladder", def: "ladder", level: "cellar", at: HOLE, state: "there", to: { q: HOLE.q + 1, r: HOLE.r, z: 0 } }],
    regions: [{ id: "floor", name: "The hall", level: "ground", hexes: Object.keys(ground).filter((k) => westOf(H.parse(k))) },
      { id: "store", name: "The store", level: "ground", hexes: Object.keys(ground).filter((k) => !westOf(H.parse(k))) },
      { id: "gallery", name: "The gallery", level: "gallery", hexes: GALLERY.map(H.col) },
      { id: "cellar", name: "The cellar", level: "cellar", hexes: CELLAR.map(H.col) }] });
  const s = newGame(seed);
  ok(apply(s, { type: "loadMap", map }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  for (const [id, user] of [["fighter", "pat"], ["rogue", "kim"], ["cleric", "lee"]]) apply(s, { type: "claim", entity: id, user, userName: user }, { role: "player", userId: user });
  for (const [id, q, r] of [["fighter", -4, 0], ["rogue", -5, 1], ["cleric", -5, 0], ["wizard", -4, -1]]) s.entities[id].pos = at(q, r);
  if (rule !== "rooms") ok(apply(s, { type: "setting", key: "sight", value: rule }, DM));
  const places = [...HALL.filter((h) => H.col(h) !== H.col(HOLE)).map((h) => at(h.q, h.r, ground[H.col(h)].h ?? 0)), ...GALLERY.map((h) => at(h.q, h.r, 10)), ...CELLAR.map((h) => at(h.q, h.r, -10))];
  const world = { places, things: ["door", "brazier"], states: ["open", "closed", "lit", "out"], doors: ["door"], levels: ["ground", "gallery", "cellar"], regions: ["store", "gallery", "cellar"] };
  const add = (pos, name) => s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: pos, name }, DM)).events[0].id];
  return { s, add, world };
}

test("the hall: three levels, a stair, a ladder and a door, each of them in play", () => {
  const { s, add } = hall();
  assert.deepEqual(lintMap(s.map), []);
  // Up the stair to the gallery, and down the ladder to the cellar.
  const up = moveOptions(s, s.entities.fighter);
  assert.ok([...up.values()].some((o) => o.h.z === 10), "the gallery can be reached from the hall floor");
  const below = moveOptions(s, s.entities.rogue);
  assert.ok([...below.values()].some((o) => o.h.z === -10), "and the cellar, by the ladder");
  // The cellar floor is not seen from across the hall (the floor of the hall is in the way, #2047), and is seen down the hole from its rim, which reveals the cellar; a goblin in it, under the
  // floor beside the hole, is not seen from the hall.
  assert.ok(!s.map.regions.find((r) => r.id === "cellar").revealed);
  ok(apply(s, { type: "place", actor: "rogue", to: at(-4, 4) }, DM));
  assert.ok(s.map.regions.find((r) => r.id === "cellar").revealed);
  ok(apply(s, { type: "place", actor: "rogue", to: at(-5, 1) }, DM));
  const gob = add(at(-2, 4, -10), "Delver");
  for (const who of PLAYERS) assert.equal(sent(s, null, who).includes("Delver"), false);
  // The gallery is in sight from the floor, and revealed by it; a goblin up there is seen.
  const watcher = add(at(GALLERY[2].q, GALLERY[2].r, 10), "Lookout");
  assert.ok(view(s, PAT).entities[watcher.id], "a goblin on the gallery is in plain view from the hall below");
  assert.ok(s.map.regions.find((r) => r.id === "gallery").revealed);
  assert.equal(view(s, PAT).entities[gob.id], undefined);
  // Down the ladder, it is.
  ok(apply(s, { type: "place", actor: "rogue", to: at(-3, 4, -10) }, DM));
  assert.ok(view(s, KIM).entities[gob.id]);
});

for (const seed of [1, 2, 3, 4]) {
  test(`property: over a long random game (seed ${seed}) nothing the party cannot see reaches any player`, () => {
    const r = playChecked(seed, 220, { startRule: seed % 2 ? "los" : "light" });
    assert.ok(r.checked > 120, `only ${r.checked} actions went through`);
    assert.ok(r.hiddenChecks > 100, `only ${r.hiddenChecks} unseen creatures were checked`);
  });
}

// Seed 12, not 6, since #2204 (nobody climbs out of the cellar by the gap in the floor, so the same seed plays another game): in seed 6 no foe is now spawned for the first half, and only 6 unseen ones are met.
for (const seed of [5, 12, 7]) {
  test(`property: over a long random game in a hall of three levels (seed ${seed}) nothing the party cannot see reaches any player`, () => {
    const r = playChecked(seed, 220, { startRule: seed % 2 ? "los" : "light", map: "hall" });
    assert.ok(r.checked > 120, `only ${r.checked} actions went through`);
    assert.ok(r.hiddenChecks > 60, `only ${r.hiddenChecks} unseen creatures were checked`);
    assert.ok(r.heights.has(10) && r.heights.has(-10), "the party went up to the gallery and down to the cellar");
  });
}
