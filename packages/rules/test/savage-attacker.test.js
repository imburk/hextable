// Savage Attacker (SRD 5.2.1, feats): once a turn, on a hit with a weapon, the weapon's damage dice are rolled twice and the higher total is used.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const A = { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 8 };
const fighter = (level, feats) => ({ name: "Brann", class: "fighter", level, ...(level >= 3 ? { subclass: "champion" } : {}), abilities: A,
  skills: ["athletics", "perception"], choices: { "fighting-style": "defense", ...(level >= 7 ? { "additional-fighting-style": "archery" } : {}) },
  armour: "chain-mail", weapons: ["longsword", "longbow"], ...(feats ? { feats } : {}) });

// A fighter beside a foe it cannot miss (AC 1). Returns the game, ready for the hero's turn.
function fight(sheet, seed = 7) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (!["rogue", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: "pat" });
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -3, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  Object.assign(s.entities.m1, { hp: 500, maxHp: 500, ac: 1 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  return s;
}
const swing = (s, weapon) => ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack: weapon }, PAT)).events;
const dmg = (ev) => ev.filter((e) => e.type === "damage" && e.target === "m1");
const note = (ev) => ev.filter((e) => e.type === "note" && /Savage Attacker/.test(e.text));

test("the feat's first weapon hit rolls the dice twice and keeps the higher; the log shows both", () => {
  for (let seed = 1; seed <= 8; seed++) {
    const withF = swing(fight(fighter(1, [{ id: "savage-attacker", at: "background" }]), seed), "longsword");
    const without = swing(fight(fighter(1), seed), "longsword");
    const a = dmg(withF)[0], b = dmg(without)[0];
    assert.ok(a.amount >= b.amount, `seed ${seed}: the higher of two rolls is never less than one`);
    const n = note(withF);
    assert.equal(n.length, 1, `seed ${seed}: one note`);
    const [, r1, r2] = /rolled (\d+) and (\d+)/.exec(n[0].text).map(Number);
    assert.equal(a.amount, Math.max(r1, r2), "the damage is the higher roll");
    assert.equal(note(without).length, 0, `seed ${seed}: no note without the feat`);
  }
});

test("a second weapon hit in the same turn rolls once", () => {
  const s = fight(fighter(5, [{ id: "savage-attacker", at: "background" }]));
  const first = swing(s, "longsword");
  assert.equal(note(first).length, 1, "first hit: rolled twice");
  assert.ok(s.encounter.flags["savage:hero"], "the turn is marked");
  const second = swing(s, "longsword");
  assert.equal(note(second).length, 0, "second hit: rolled once");
  assert.equal(dmg(second).length, 1);
});

test("a creature without the feat rolls once and gets no note", () => {
  const ev = swing(fight(fighter(1)), "longsword");
  assert.equal(note(ev).length, 0);
  assert.equal(dmg(ev).length, 1);
});
