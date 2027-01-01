// Words from a phone play test (#2427): the opened chest's to-do card, a Large creature on a cell that looks empty, whom a Mount refusal names, and the DM's bond in plain words.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const cards = (s) => s.todo?.cards ?? [];

// A floor with a chest at 0,0 and the fighter (played by Pat) beside it.
function floor(state = "closed") {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone" }]));
  const s = newGame(8);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "floor", name: "A floor", starts: [{ q: -2, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }],
    objects: [{ id: "c", def: "chest", level: "ground", at: { q: 0, r: 0 }, state, name: "Smugglers' chest" }] }) }, DM));
  ok(apply(s, { type: "setting", key: "autoEngage", value: false }, DM));
  ok(apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT));
  for (const [id, q, r] of [["fighter", -1, 0], ["wizard", 5, -5], ["cleric", 5, -4], ["rogue", 5, -3]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  return s;
}
const use = (s, verb) => apply(s, { type: "use", actor: "fighter", object: "c", verb }, PAT);

test("a hero opens a chest that hands out nothing: the DM has a card, the player is sent no word of it", () => {
  const s = floor();
  const r = ok(use(s, "open"));
  const c = cards(s).find((x) => x.name === "Smugglers' chest");
  assert.ok(c, "a card");
  assert.equal(c.text, `${s.entities.fighter.name} opened the smugglers' chest: give what is inside.`);
  assert.equal(c.waits, undefined);
  assert.equal(viewEvents(r.events, s, PAT).some((e) => e.type === "manual"), false);
  const seen = JSON.stringify(view(s, PAT));
  assert.equal(seen.includes("give what is inside"), false);
});

test("closing a chest, or opening one with a shown loot package, makes no card", () => {
  const s = floor("open");
  ok(use(s, "close"));
  assert.equal(cards(s).length, 0);
  s.shops = [{ id: "sh1", kind: "loot", name: "Box", lines: [{ id: "l1", name: "Rope", qty: 1 }], coins: {}, overrides: {}, shown: "all", at: { object: "c" } }];
  ok(use(s, "open"));
  assert.equal(cards(s).length, 0);
});

test("a Large creature refused on a cell nobody stands in is told it does not fit; on a taken cell, that it is taken", () => {
  const s = floor(), at = { q: -3, r: 2 };
  ok(apply(s, { type: "place", actor: "wizard", to: at }, DM));
  const said = H.range(at, 1).filter((h) => H.dist(h, at) === 1).map((h) => apply(structuredClone(s), { type: "spawn", monster: "riding-horse", at: h }, DM).error).filter((x) => /does not fit/.test(x ?? ""));
  assert.equal(said[0], "Riding Horse is Large and does not fit there: it would overlap another creature.");
  assert.equal(apply(s, { type: "spawn", monster: "riding-horse", at }, DM).error, "That hex is occupied.");
});

test("Mount refuses without naming a smaller creature when nothing on that side is large enough", () => {
  const s = floor();
  const add = (monster, q, r) => ok(apply(s, { type: "spawn", monster, at: { q, r } }, DM)).events[0].id;
  const horse = add("riding-horse", 2, 2), goblin = add("goblin-warrior", -2, 3);
  const r = apply(s, { type: "mount", actor: horse, mount: goblin }, DM);
  assert.equal(r.error, `Nothing here is large enough to carry ${s.entities[horse].name}.`);
});

test("the DM's bond is spoken of in plain words to the player who asks to dismiss it", () => {
  const s = floor();
  const dog = ok(apply(s, { type: "spawn", monster: "mastiff", at: { q: -3, r: 2 } }, DM)).events[0].id;
  ok(apply(s, { type: "bond", actor: dog, to: "fighter" }, DM));
  const r = apply(s, { type: "dismiss", actor: "fighter", id: dog }, PAT);
  assert.match(r.error, /there is nothing to dismiss\. The DM can set it free\.$/);
});
