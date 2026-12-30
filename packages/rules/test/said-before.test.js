// #2355 (the sea cave play of 30 Dec): what is said before the roll. Here: a shut door between two creatures is named as a door in the refusal, and one the party does not know of reads as a wall.
// The twins are in packages/server/test/said-before-twin.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { gridOf } from "../src/grid.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { derive } from "../src/derive.js";
import { view, viewEvents } from "../src/view.js";
import { noteManual } from "../src/todo.js";
import { failedTheSpell } from "../src/engine/casting.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, r.error); return r; };
const CELLS = H.range({ q: 0, r: 0 }, 6);
const G = gridOf({ grid: "hex" });
// A wall down every cell side between column 0 and column 1 but the one at (0,0 to 1,0), where `door` stands (null: wall there too).
function scene(door, { sight = "rooms" } = {}) {
  const tiles = Object.fromEntries(CELLS.map((h) => [H.col(h), { t: "stone" }]));
  const walls = CELLS.filter((h) => h.q === 0).flatMap((h) => [0, 1].filter((edge) => !(door && h.r === 0 && edge === 0)).map((edge) => G.edgeSegment(h, edge))).map((seg, i) => ({ id: `e${i}`, level: "ground", kind: "wall", a: seg[0], b: seg[1] }));
  const s = newGame(4);
  must(s, { type: "loadMap", map: newMap({ id: "hall", name: "Hall", starts: [{ q: -2, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], walls,
    objects: door ? [{ id: "dx", level: "ground", at: { q: 0, r: 0 }, edge: 0, ...door }] : [] }) });
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  if (sight !== "rooms") must(s, { type: "setting", key: "sight", value: sight });
  must(s, { type: "setting", key: "autoEngage", value: false });
  Object.assign(s.entities.fighter, { owner: "pat", ownerName: "Pat" });
  must(s, { type: "place", actor: "fighter", to: { q: 0, r: 0 } });
  must(s, { type: "place", actor: "cleric", to: { q: 1, r: 0 } });
  return s;
}
const refusal = (s, ctx = PAT) => {
  const r = apply(s, { type: "attack", actor: "fighter", target: "cleric", attack: s.entities.fighter.attacks[0].id }, ctx);
  assert.equal(r.ok, false);
  return r.error;
};
const names = (s) => [s.entities.fighter.name, s.entities.cleric.name];

for (const sight of ["rooms", "los", "light"]) {
  test(`a shut door between them is named as one, and said to open where it does (${sight})`, () => {
    const s = scene({ def: "door-wooden", state: "closed" }, { sight }), [a, b] = names(s);
    assert.equal(refusal(s), `There is a closed wooden door between ${a} and ${b}. It can be opened.`);
    assert.equal(refusal(s, DM), `There is a closed wooden door between ${a} and ${b}. It can be opened.`);
  });
  test(`a secret door nobody has found reads as the wall it passes for (${sight})`, () => {
    const s = scene({ def: "secret-door", state: "secret" }, { sight }), [a, b] = names(s);
    assert.equal(refusal(s), `There is a wall between ${a} and ${b}.`);
    assert.equal(refusal(s), refusal(scene(null, { sight })));
  });
}
test("a locked door is named as locked, with no word of opening it; a wall is a wall", () => {
  const s = scene({ def: "door-wooden", state: "locked" }), [a, b] = names(s);
  assert.equal(refusal(s), `There is a locked wooden door between ${a} and ${b}.`);
  assert.equal(refusal(scene(null)), `There is a wall between ${a} and ${b}.`);
});

test("Slow's card names who failed the save, and players are sent nothing of the note", () => {
  const s = newGame(4);
  const rec = derive({ name: "Ria", class: "wizard", level: 5, abilities: { str: 8, dex: 14, con: 14, int: 17, wis: 12, cha: 10 }, skills: ["arcana", "history"], spells: ["slow"] }).record;
  must(s, { type: "setting", key: "autoEngage", value: false });
  must(s, { type: "addCharacter", record: rec, at: { q: -3, r: 3, z: 0 } });
  const ria = Object.values(s.entities).find((e) => e.name === "Ria"), foes = Object.values(s.entities).filter((e) => e.side !== "party");
  const cast = () => must(s, { type: "cast", actor: ria.id, spell: "slow", hex: { q: foes[0].pos.q, r: foes[0].pos.r } });
  let r = cast();       // a harmful spell starts the fight first
  if (s.encounter) { for (let i = 0; i < 20 && current(s) !== ria.id; i++) must(s, { type: "endTurn", actor: current(s) }); r = cast(); }
  const failed = r.events.filter((e) => e.type === "save" && !e.success).map((e) => e.id), card = s.todo.cards.find((c) => c.name === "Slow");
  assert.ok(failed.length, "somebody failed (the seed's dice)");
  assert.deepEqual(card.caught, failed);
  for (const id of failed) assert.ok(card.ids.includes(id), "and the card's tools reach them");
  assert.ok(!viewEvents(r.events, s, PAT).some((e) => e.type === "manual" || "caught" in e));
});

// The page tries an action on the player's own view first (app.js `dry`): it must say what the table says.
const DOORS = [["a shut door", { def: "door-wooden", state: "closed" }, (a, b) => `There is a closed wooden door between ${a} and ${b}. It can be opened.`],
  ["a locked door", { def: "door-wooden", state: "locked" }, (a, b) => `There is a locked wooden door between ${a} and ${b}.`],
  ["a secret door found", { def: "secret-door", state: "closed" }, (a, b) => `There is a closed secret door between ${a} and ${b}. It can be opened.`],
  ["a secret door not found", { def: "secret-door", state: "secret" }, (a, b) => `There is a wall between ${a} and ${b}.`]];
for (const sight of ["rooms", "los", "light"]) {
  test(`the player's own view says of a door what the table says (${sight})`, () => {
    for (const [what, door, words] of DOORS) {
      const s = scene(door, { sight }), [a, b] = names(s), mine = { ...structuredClone(view(s, PAT)), timeline: [] };
      assert.equal(mine.rng, undefined, "a player's view holds no dice");
      assert.equal(refusal(mine), words(a, b), `${what}, on the view`);
      assert.equal(refusal(s), words(a, b), `${what}, at the table`);
    }
  });
}
test("the DM is told of a door the party does not know of; the player is told of a wall", () => {
  const s = scene({ def: "door-wooden", state: "closed" }), [a, b] = names(s);
  s.map.regions.push({ id: "all", name: "Dark", level: "ground", hexes: CELLS.map(H.col), revealed: false });
  assert.equal(refusal(s), `There is a wall between ${a} and ${b}.`);
  assert.equal(refusal(s, DM), `There is a closed wooden door between ${a} and ${b}. It can be opened.`);
});
test("who a spell caught: not a caster's own ward save, another's save, or a Concentration save", () => {
  const e = { id: "w" }, save = (id, more) => ({ type: "save", id, success: false, by: "w", ...more });
  const events = [save("w", { against: "Sanctuary", by: "priest" }), { type: "concentration", id: "w", success: false }, save("g", {}), save("h", { success: true }), save("x", { by: "circle" })];
  assert.deepEqual(failedTheSpell(events, e, [{ id: "w" }, { id: "g" }, { id: "h" }, { id: "x" }]), ["g"]);
});
test("a card made again grows the creatures its tools reach with those caught", () => {
  const s = newGame(4), ev = (caught) => ({ type: "manual", actor: "wizard", name: "Slow", text: "The DM does the rest.", partial: true, caught });
  noteManual(s, ev(["fighter"]));
  noteManual(s, ev(["rogue"]));
  assert.equal(s.todo.cards.length, 1);
  assert.deepEqual(s.todo.cards[0].caught, ["fighter", "rogue"]);
  assert.deepEqual(s.todo.cards[0].ids.filter((id) => id !== "wizard"), ["fighter", "rogue"]);
});
