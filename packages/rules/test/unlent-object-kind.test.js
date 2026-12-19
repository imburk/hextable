// A map object whose homebrew kind no lent pack has (#1779): the action that would read it is refused with a sentence and changes
// nothing, never a TypeError halfway through (engine/movement.js `kindsKnown`).
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT } from "../src/content/index.js";
import { apply } from "../src/engine.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const KIND = "hb-tessel-sluice";

// A floor with a sluice gate of a homebrew kind on it, loaded while the kind's pack was lent, then the pack taken away again
// (as a caller that forgets `using(overlay, …)` leaves it). The fighter is Pat's and stands at -2,0.
function floor() {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone" }]));
  const s = newGame(8);
  const def = { ...structuredClone(CONTENT.objects.lever), id: KIND, name: "Sluice gate" };
  CONTENT.objects[KIND] = def;
  try {
    ok(apply(s, { type: "loadMap", map: newMap({ id: "floor", name: "A floor", starts: [{ q: -4, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }],
      objects: [{ id: "gate", name: "sluice", def: KIND, level: "ground", at: { q: 2, r: 0 }, state: def.initial }] }) }, DM));
    apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
    ok(apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT));
    ok(apply(s, { type: "place", actor: "fighter", to: { q: -2, r: 0 } }, DM));
  } finally { delete CONTENT.objects[KIND]; }
  return s;
}

test("a fight on a map with an object of an unlent kind is refused, naming the object and its kind, and the game is unchanged", () => {
  const s = floor(), before = JSON.stringify(s);
  const r = apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 6 }, DM);
  assert.equal(r.ok, false);
  assert.equal(r.error, "The map's sluice is a hb-tessel-sluice, which no pack in this game has.");
  assert.deepEqual(r.events, []);
  assert.equal(JSON.stringify(s), before);
});

test("an object with no name of its own is named by its id", () => {
  const s = floor();
  delete s.map.objects[0].name;
  assert.equal(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 6 }, DM).error, "The map's gate is a hb-tessel-sluice, which no pack in this game has.");
});

test("a player's walk on such a map is refused without naming the object, and the game is unchanged", () => {
  const s = floor(), before = JSON.stringify(s);
  const r = apply(s, { type: "move", actor: "fighter", to: { q: 0, r: 0 } }, PAT);
  assert.equal(r.ok, false);
  assert.equal(r.error, "The map holds a thing of a kind no pack in this game has, so the DM must lend its pack first.");
  assert.doesNotMatch(r.error, /sluice|gate/);
  assert.equal(JSON.stringify(s), before);
});

test("once the kind's pack is lent again, the same fight starts", () => {
  const s = floor();
  CONTENT.objects[KIND] = { ...structuredClone(CONTENT.objects.lever), id: KIND, name: "Sluice gate" };
  try { ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 6 }, DM)); } finally { delete CONTENT.objects[KIND]; }
});
