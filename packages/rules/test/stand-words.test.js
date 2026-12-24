// #2105 (a leftover of #2098): outside a fight no movement is counted, so the log says a creature "stands up", not "stands up (half their Speed)". The engine marks that `stood` event `free`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { apply } from "../src/engine.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, r.error); return r; };
const stood = (r) => r.events.find((e) => e.type === "stood");
function scene() {
  const s = newGame(8);
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 8).map((h) => [H.col(h), { t: "stone" }]));
  must(s, { type: "loadMap", map: newMap({ id: "p", name: "Plain", starts: [{ q: -4, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }] }) });
  must(s, { type: "setting", key: "autoEngage", value: false });
  must(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  must(s, { type: "place", actor: "fighter", to: { q: 0, r: 0 } });
  s.entities.fighter.cond.prone = {};
  return s;
}

test("outside a fight, standing up by a walk or by the action is free, and the players are told so", () => {
  for (const action of [{ type: "move", actor: "fighter", to: { q: 2, r: 0 } }, { type: "stand", actor: "fighter" }]) {
    const s = scene(), r = must(s, action, PAT);
    assert.equal(stood(r).free, true, action.type);
    assert.equal(viewEvents(r.events, s, PAT).find((e) => e.type === "stood").free, true);
  }
});

test("in a fight, standing up costs movement and is not marked free", () => {
  const s = scene();
  delete s.entities.fighter.cond.prone;
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 } });
  must(s, { type: "startEncounter", center: { q: 2, r: 0 }, radius: 30 });
  for (let i = 0; i < 12 && s.encounter.order[s.encounter.turn].id !== "fighter"; i++) must(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id });
  s.entities.fighter.cond.prone = {};
  const r = must(s, { type: "stand", actor: "fighter" }, PAT);
  assert.equal("free" in stood(r), false);
});

test("the log's words follow the mark", () => {
  const app = readFileSync(new URL("../../client/app.js", import.meta.url), "utf8");
  assert.match(app, /case 'stood': return \[`\$\{n\(ev\.id\)\} stands up\$\{ev\.free \? '' : ' \(half their Speed\)'\}\.`\];/);
});
