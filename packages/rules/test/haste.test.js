// Haste (SRD 5.2.1), built in parts (issue #1062): Speed doubled, the wave of lethargy, the extra action.
import assert from "node:assert/strict";
import { test } from "node:test";
import { derive } from "../src/derive.js";
import { apply, makeEntity } from "../src/engine.js";
import { speedOf } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const A = { str: 10, dex: 16, con: 12, int: 16, wis: 14, cha: 10 };
const wizard = { name: "Vex", class: "wizard", level: 5, abilities: A, skills: ["arcana", "history"], spells: ["haste"] };
const fighter = { name: "Ur", class: "fighter", level: 5, abilities: { ...A, str: 16 }, skills: ["athletics", "survival"], weapons: ["longsword"] };

function table(seed = 7) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  [["wiz", wizard], ["ur", fighter]].forEach(([id, sheet], i) => {
    const e = makeEntity(derive(sheet).record, { id, kind: "pc", side: "party", pos: { q: i, r: 0, z: 0 } });
    e.sheet = structuredClone(sheet);
    s.entities[id] = e;
  });
  return s;
}
const haste = (s, target = "ur") => ok(apply(s, { type: "cast", actor: "wiz", spell: "haste", target }, DM));

test("Haste doubles every Speed the target has, and ends with the spell", () => {
  const s = table();
  const before = speedOf(s, s.entities.ur);
  assert.ok(before > 0);
  haste(s);
  assert.equal(speedOf(s, s.entities.ur), before * 2);
  const fx = s.effects.find((x) => x.spell === "haste");
  assert.ok(fx);
  ok(apply(s, { type: "endEffect", actor: "wiz", effect: fx.id }, DM));
  assert.equal(speedOf(s, s.entities.ur), before);
});
