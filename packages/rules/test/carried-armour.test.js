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

// T169: donning and doffing a suit outside a fight moves the clock by the SRD time (Armor, "Donning and Doffing Armor"); a Shield is one action, so no time.
const SUIT_TIMES = [["padded-armor", "light", 1, 1], ["chain-shirt", "medium", 5, 1], ["chain-mail", "heavy", 10, 5]];
for (const [suit, cat, don, doff] of SUIT_TIMES) {
  test(`T169: ${cat} armour (${suit}) takes ${don} minutes to don and ${doff} to doff, and the event says so`, () => {
    const [s, id] = spawn({ ...fighter, armour: undefined, armourCarried: suit });
    const t0 = s.clock;
    const on = apply(s, { type: "equip", actor: id, item: suit }, DM);
    assert.ok(on.ok, on.error);
    assert.equal(s.clock, t0 + don);
    assert.equal(on.events.find((v) => v.type === "equip").minutes, don);
    assert.equal(on.events.find((v) => v.type === "time").minutes, don);
    const off = apply(s, { type: "equip", actor: id, item: suit, on: false }, DM);
    assert.ok(off.ok, off.error);
    assert.equal(s.clock, t0 + don + doff);
    assert.equal(off.events.find((v) => v.type === "equip").minutes, doff);
  });
}
test("T169: a magic suit takes the time of the armour it is made from; one whose category cannot be read moves no clock and hands a manual event to the DM", () => {
  const [s, id] = spawn({ ...fighter, armour: undefined, items: [{ id: "m1", item: "armor-plus-1", base: "plate-armor" }] });
  const t0 = s.clock;
  const on = apply(s, { type: "equip", actor: id, item: "m1" }, DM);
  assert.ok(on.ok, on.error);
  assert.equal(s.clock, t0 + 10);
  assert.ok(apply(s, { type: "equip", actor: id, item: "m1", on: false }, DM).ok);
  assert.equal(s.clock, t0 + 15);
  // A suit that names no base cannot be played (the sheet is refused), but if the engine is ever handed one it must not guess: nothing passes, and the DM is told if it is accepted.
  s.entities[id].sheet.items.push({ id: "m2", item: "armor-plus-1" });
  const r = apply(s, { type: "equip", actor: id, item: "m2" }, DM);
  assert.equal(s.clock, t0 + 15);
  if (r.ok) { assert.ok(r.events.some((v) => v.type === "manual" && v.partial)); assert.equal(r.events.some((v) => v.type === "time"), false); }
});
test("T169: a Shield moves no clock; a clock that is not finite does not move", () => {
  const [s, id] = spawn({ ...fighter, shield: undefined, items: [{ id: "sh", item: "shield-plus-1" }] });
  const t0 = s.clock;
  const r = apply(s, { type: "equip", actor: id, item: "sh" }, DM);
  assert.ok(r.ok, r.error);
  assert.equal(s.clock, t0); assert.equal(r.events.some((v) => v.type === "time"), false); assert.equal(r.events.find((v) => v.type === "equip").minutes, undefined);
  const [s2, id2] = spawn({ ...fighter, armour: undefined, armourCarried: "plate-armor" });
  s2.clock = null;
  const r2 = apply(s2, { type: "equip", actor: id2, item: "plate-armor" }, DM);
  assert.ok(r2.ok, r2.error);
  assert.equal(s2.clock, null); assert.equal(r2.events.some((v) => v.type === "time"), false);
});
