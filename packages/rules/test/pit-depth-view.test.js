// #2105 (a leftover of #2095): a table player is sent how far a pit that stands open drops, so the question a tap on it asks gives the depth before any fall. It is what the open pit shows: a pit still
// covered or only spotted tells nothing, and one remembered out of view is sent without it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apply } from "../src/engine.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { view } from "../src/view.js";
import { OBJECT_FIELDS } from "../src/view-fields.js";
import { pitWords } from "../../client/hints.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const tiles = () => Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone" }]));
function world(pits) {
  const s = newGame(8);
  const map = newMap({ id: "p", name: "Pits", starts: [{ q: -4, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles: tiles() }, { id: "cellar", name: "Cellars", z: -30, tiles: tiles() }],
    objects: pits.map((p, i) => ({ id: `pit${i}`, def: "hidden-pit", level: "ground", at: { q: 1 + i, r: -1 }, ...p })) });
  const r = apply(s, { type: "loadMap", map }, DM);
  assert.ok(r.ok, r.error);
  return s;
}
const sent = (s, id) => view(s, PAT).map.objects.find((o) => o.id === id);

test("an open pit is sent with its own depth, or its definition's 10 feet", () => {
  const s = world([{ state: "open", fall: 30 }, { state: "open" }]);
  assert.equal(sent(s, "pit0").fall, 30);
  assert.equal(sent(s, "pit1").fall, 10);
  assert.equal(OBJECT_FIELDS.fall, "scrubbed");
});

test("the question a table player's tap asks gives that depth, with no fall heard", () => {
  const s = world([{ state: "open", fall: 30 }]), v = view(s, PAT);
  assert.equal(pitWords("Open pit, 10 ft. Tap again", v, { q: 1, r: -1, z: 0 }, new Map(), true), "Open pit, 30 ft into Cellars. Tap again");
});

test("a covered pit is not sent, and a spotted or wedged one is sent with no depth", () => {
  const s = world([{ state: "hidden", fall: 30 }, { state: "found", fall: 30 }, { state: "safe", fall: 30 }]);
  assert.equal(sent(s, "pit0"), undefined);
  assert.equal("fall" in sent(s, "pit1"), false);
  assert.equal("fall" in sent(s, "pit2"), false);
});

test("a depth changed on the map is sent anew", () => {
  const s = world([{ state: "open", fall: 30 }]);
  assert.equal(sent(s, "pit0").fall, 30);
  s.map.objects[0].fall = 20;
  assert.equal(sent(s, "pit0").fall, 20);
});

test("under line of sight, a pit remembered out of view is sent without its depth, which may have changed unseen", () => {
  const s = world([{ state: "open", fall: 30 }]);
  s.map.walls = [{ id: "w", level: "ground", kind: "wall", a: [-100, 40], b: [100, 40] }];
  const r = apply(s, { type: "setting", key: "sight", value: "los" }, DM);
  assert.ok(r.ok, r.error);
  for (const e of Object.values(s.entities)) if (e.side === "party") e.pos = { q: 0, r: 0, z: 0 };
  assert.equal(sent(s, "pit0").fall, 30);
  // remembered: the pit stays in the party's memory once nobody of the party can see it
  for (const e of Object.values(s.entities)) if (e.side === "party") e.pos = { q: -2, r: 6, z: 0 };
  s.map.walls = [{ id: "w", level: "ground", kind: "wall", a: [-100, 3], b: [100, 3] }];
  assert.ok(sent(s, "pit0"), "remembered");
  assert.equal("fall" in sent(s, "pit0"), false);
});
