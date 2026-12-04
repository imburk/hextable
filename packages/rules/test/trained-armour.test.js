// #1260: a DM-granted training in an armour category (sheet.trainedArmour). It counts for `untrained` and nothing else; a player cannot offer it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { derive, validate } from "../src/derive.js";
import { newGame } from "../src/scenario.js";
import { SHEETS } from "./fixtures/sheets.js";

const druid = { ...SHEETS.wizard, armour: "scale-mail" };

test("without the grant a druid in Scale Mail is untrained; with it, not, and the grant is for that category only", () => {
  assert.deepEqual(validate(druid), []);
  assert.deepEqual(derive(druid).record.untrained, ["Scale Mail"]);
  assert.equal(derive({ ...druid, trainedArmour: ["medium"] }).record.untrained, undefined);
  assert.deepEqual(derive({ ...druid, trainedArmour: ["light"] }).record.untrained, ["Scale Mail"]);
  assert.deepEqual(derive({ ...druid, trainedArmour: ["light", "heavy"] }).record.untrained, ["Scale Mail"]);
  assert.deepEqual(validate({ ...druid, trainedArmour: ["medium"] }), []);
});

test("the grant changes nothing but untrained: same Armor Class, Hit Points and attacks", () => {
  const a = derive(druid).record, b = derive({ ...druid, trainedArmour: ["medium"] }).record;
  const { untrained: _u, ...rest } = a;
  assert.deepEqual(b, rest);
});

test("the grant is checked: a list of light, medium or heavy, each once", () => {
  for (const v of ["medium", [], ["shield"], ["medium", "medium"], ["light", "medium", "heavy", "heavy"], [1], null]) assert.match(validate({ ...druid, trainedArmour: v }).join(" "), /trainedArmour/);
});

test("the DM's setSheet keeps the grant; a player's offer that carries it is refused with a plain message, and nothing changes", () => {
  const s = newGame(5);
  const r = apply(s, { type: "setSheet", sheet: { ...druid, trainedArmour: ["medium"] } }, { role: "dm", userId: "dm" });
  assert.ok(r.ok, r.error);
  const e = s.entities[r.events.find((v) => v.type === "spawned").id];
  assert.deepEqual(e.sheet.trainedArmour, ["medium"]);
  assert.equal(e.untrained, undefined);
  const t = newGame(5);
  apply(t, { type: "setting", key: "level", value: { min: 1, max: 5 } }, { role: "dm", userId: "dm" });
  const before = JSON.stringify(t);
  const o = apply(t, { type: "offer", sheet: { ...druid, trainedArmour: ["medium"] } }, { role: "player", userId: "pat" });
  assert.equal(o.ok, false);
  assert.match(o.error, /DM's to grant/);
  assert.equal(JSON.stringify(t), before);
  assert.ok(apply(t, { type: "offer", sheet: druid }, { role: "player", userId: "pat" }).ok, "the same sheet without it is taken");
});
