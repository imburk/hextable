// T163 (#1295): a plain suit carried, not worn (sheet.armourCarried); `equip` dons and doffs it like a magic suit (outside a fight, no timing of its own).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { derive, validate } from "../src/derive.js";
import { newGame } from "../src/scenario.js";
import { SHEETS } from "./fixtures/sheets.js";

const DM = { role: "dm", userId: "dm" };
const fighter = SHEETS.fighter;
const spawn = (sheet) => { const s = newGame(5); const r = apply(s, { type: "setSheet", sheet }, DM); assert.ok(r.ok, r.error); return [s, r.events.find((v) => v.type === "spawned").id]; };

test("a carried suit gives no Armor Class and no untrained cost; validate checks the field", () => {
  const base = { ...fighter, armour: undefined };
  const carried = { ...base, armourCarried: "plate-armor" };
  assert.deepEqual(validate(carried), []);
  assert.equal(derive(carried).record.ac, derive(base).record.ac);
  const wiz = { ...SHEETS.wizard, armourCarried: "scale-mail" };
  assert.equal(derive(wiz).record.untrained, undefined);
  for (const v of ["shield", "nope", 3, null, ["plate-armor"]]) assert.match(validate({ ...base, armourCarried: v }).join(" "), /armourCarried/);
});

test("equip puts a carried plain suit on (AC from it, field cleared) and takes it off again (field back)", () => {
  const sheet = { ...fighter, armour: undefined, armourCarried: "chain-mail" };
  const bare = derive({ ...sheet, armourCarried: undefined }).record.ac, worn = derive({ ...sheet, armour: "chain-mail", armourCarried: undefined }).record.ac;
  assert.ok(worn > bare);
  const [s, id] = spawn(sheet);
  assert.equal(s.entities[id].ac, bare);
  const on = apply(s, { type: "equip", actor: id, item: "chain-mail" }, DM);
  assert.ok(on.ok, on.error);
  assert.equal(s.entities[id].ac, worn); assert.equal(s.entities[id].sheet.armour, "chain-mail"); assert.equal(s.entities[id].sheet.armourCarried, undefined);
  assert.equal(on.events.find((v) => v.type === "equip").on, true);
  const off = apply(s, { type: "equip", actor: id, item: "chain-mail", on: false }, DM);
  assert.ok(off.ok, off.error);
  assert.equal(s.entities[id].ac, bare); assert.equal(s.entities[id].sheet.armour, undefined); assert.equal(s.entities[id].sheet.armourCarried, "chain-mail");
});

test("equip refuses what is already so, a second suit, and an unknown name; nothing changes", () => {
  const [s, id] = spawn({ ...fighter, armour: "chain-mail", armourCarried: "plate-armor" });
  const before = JSON.stringify(s);
  for (const a of [{ item: "chain-mail" }, { item: "plate-armor", on: false }, { item: "plate-armor" }, { item: "leather-armor" }, { item: "chain-mail", on: false }]) {
    const r = apply(s, { type: "equip", actor: id, ...a }, DM);
    assert.equal(r.ok, false, JSON.stringify(a)); assert.equal(JSON.stringify(s), before);
  }
});

test("an untrained caster who dons a carried suit gets the existing untrained-armour handling", () => {
  const [s, id] = spawn({ ...SHEETS.wizard, armourCarried: "scale-mail" });
  assert.equal(s.entities[id].untrained, undefined);
  assert.ok(apply(s, { type: "equip", actor: id, item: "scale-mail" }, DM).ok);
  assert.deepEqual(s.entities[id].untrained, ["Scale Mail"]);
});
