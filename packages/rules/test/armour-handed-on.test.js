// T544 (#2398): a worn suit or Shield is not handed on, and one handed on is no longer on the giver's sheet.
import test from "node:test";
import assert from "node:assert/strict";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { userId: "dm", role: "dm" };
const PAT = { userId: "pat", role: "player" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, msg) => { assert.equal(r.ok, false); assert.equal(r.error, msg); };

function table() {
  const s = newGame(5);
  for (const id of ["fighter", "cleric"]) Object.assign(s.entities[id], { owner: "pat", ownerName: "pat" });
  s.entities.cleric.pos = { ...s.entities.fighter.pos, q: s.entities.fighter.pos.q + 1 };
  // The cleric has no mail of its own, so that what arrives can be seen on its sheet.
  delete s.entities.cleric.sheet.armour;
  s.entities.cleric.gear = s.entities.cleric.gear.filter((g) => g !== "Chain Mail");
  return s;
}
const has = (e) => [e.gear.includes("Chain Mail"), e.sheet.armour ?? e.sheet.armourCarried ?? null];

test("worn armour and a held Shield are not passed or dropped, and nothing changes", () => {
  const s = table(), before = JSON.stringify(s);
  for (const a of [{ type: "pass", actor: "fighter", item: "Chain Mail", to: "cleric" }, { type: "drop", actor: "fighter", item: "chain mail" }])
    no(apply(s, a, PAT), "Brenna has Chain Mail on. Take it off first (that is done outside a fight).");
  no(apply(s, { type: "drop", actor: "fighter", item: "Shield" }, PAT), "Brenna has Shield on. Take it off first.");
  assert.equal(JSON.stringify(s), before);
});

test("armour taken off and passed is on one sheet only, and the one who has it can put it on", () => {
  const s = table();
  ok(apply(s, { type: "equip", actor: "fighter", item: "chain-mail", on: false }, PAT));
  ok(apply(s, { type: "pass", actor: "fighter", item: "Chain Mail", to: "cleric" }, PAT));
  assert.deepEqual(has(s.entities.fighter), [false, null]);
  assert.deepEqual(has(s.entities.cleric), [true, "chain-mail"]);
  no(apply(s, { type: "equip", actor: "fighter", item: "chain-mail", on: true }, PAT), "Brenna has no such item.");
  ok(apply(s, { type: "equip", actor: "cleric", item: "chain-mail", on: true }, PAT));
});

test("armour dropped and picked up again can be put on again", () => {
  const s = table();
  ok(apply(s, { type: "equip", actor: "fighter", item: "chain-mail", on: false }, PAT));
  const object = ok(apply(s, { type: "drop", actor: "fighter", item: "Chain Mail" }, PAT)).events.find((e) => e.type === "object").object;
  assert.deepEqual(has(s.entities.fighter), [false, null]);
  const item = s.map.objects.find((o) => o.id === object).contents[0].id;
  ok(apply(s, { type: "pickUp", actor: "fighter", object, item }, PAT));
  assert.deepEqual(has(s.entities.fighter), [true, "chain-mail"]);
  ok(apply(s, { type: "equip", actor: "fighter", item: "chain-mail", on: true }, PAT));
});

test("the DM who takes a worn suit takes it off the sheet", () => {
  const s = table(), ac = s.entities.fighter.ac;
  ok(apply(s, { type: "give", actor: "fighter", item: "Chain Mail", take: true }, DM));
  assert.deepEqual(has(s.entities.fighter), [false, null]);
  assert.ok(s.entities.fighter.ac < ac);
});
