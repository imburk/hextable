// Web's `whileIn` condition on a creature that dies in the webs, and on one banished out of them (#1242).
import assert from "node:assert/strict";
import { test } from "node:test";
import { effectsOf } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const at = { q: 2, r: 0 };
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, [q, r]] of Object.entries({ wizard: [-2, 0], fighter: [-4, 0], rogue: [-6, -3], cleric: [-3, 1] })) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 400;
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 7: 1 };
  for (const id of ["wizard", "cleric"]) Object.assign(s.entities[id], { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.abil.int = 30; s.entities.wizard.spells.push("web", "banishment", "revivify");
  s.entities.cleric.abil.wis = 30; s.entities.cleric.spells.push("revivify", "banishment");
  return s;
}
const spawn = (s) => { const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at }, DM)).events.find((e) => e.type === "spawned").id; Object.assign(s.entities[g], { hp: 900, maxHp: 900 }); Object.assign(s.entities[g].abil, { str: 1, con: 1, dex: 1, cha: 1 }); return g; };
const web = (s) => effectsOf(s).find((x) => x.spell === "web");
function webbed() {
  const s = field(); const g = spawn(s);
  ok(apply(s, { type: "startEncounter", center: { q: -3, r: 0 }, radius: 14 }, DM));
  turnOf(s, "wizard"); ok(apply(s, { type: "cast", actor: "wizard", spell: "web", slot: 2, hex: at }, DM));
  turnOf(s, g); assert.ok(s.entities[g].cond.restrained);
  return { s, g };
}

const dead = (s, g) => ok(apply(s, { type: "setHp", actor: g, hp: 0 }, DM));
const mine = (s, g) => web(s).parts.filter((p) => p.target === g && !p.ended);

test("a creature that dies in the webs keeps Restrained on its body, in the webs or revived in them", () => {
  const { s, g } = webbed();
  dead(s, g);
  assert.ok(s.entities[g].dead);
  assert.ok(s.entities[g].cond.restrained, "the body keeps it");
  assert.equal(mine(s, g).length, 1);
  ok(apply(s, { type: "place", actor: g, to: { q: 3, r: 0 } }, DM));
  assert.ok(s.entities[g].cond.restrained, "a body that lies in the webs is still held by them");
  ok(apply(s, { type: "setHp", actor: g, hp: 5 }, DM));
  assert.ok(s.entities[g].cond.restrained, "revived in the webs: still in them, still held");
});

test("a body moved out of the webs is freed, so a creature revived there is not Restrained", () => {
  const { s, g } = webbed();
  dead(s, g);
  const r = ok(apply(s, { type: "place", actor: g, to: { q: -8, r: 0 } }, DM));
  assert.equal(s.entities[g].cond.restrained, undefined, "freed as it was taken out");
  assert.ok(r.events.some((e) => e.type === "condEnd" && e.id === g && e.cond === "restrained"));
  assert.equal(mine(s, g).length, 0);
  ok(apply(s, { type: "setHp", actor: g, hp: 5 }, DM));
  assert.equal(s.entities[g].dead, false);
  assert.equal(s.entities[g].cond.restrained, undefined, "revived outside the webs, not held by them");
  assert.ok(web(s), "the webs stay");
});

test("a creature banished out of the webs is freed of Restrained while it is away; its Incapacitated stays", () => {
  const { s, g } = webbed();
  turnOf(s, "cleric");
  const r = ok(apply(s, { type: "cast", actor: "cleric", spell: "banishment", slot: 4, targets: [g] }, DM));
  assert.ok(s.entities[g].melded, "it is away");
  assert.equal(s.entities[g].cond.restrained, undefined);
  assert.ok(s.entities[g].cond.incapacitated);
  assert.ok(r.events.some((e) => e.type === "condEnd" && e.id === g && e.cond === "restrained"));
  assert.equal(mine(s, g).length, 0, "the web's part for it is over");
  assert.ok(web(s), "the webs stay");
});

test("back from the demiplane into the webs: not Restrained by the old condition; the zone's own entry rule decides", () => {
  const { s, g } = webbed();
  turnOf(s, "cleric");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "banishment", slot: 4, targets: [g] }, DM));
  const ban = effectsOf(s).find((x) => x.spell === "banishment");
  const r = ok(apply(s, { type: "endEffect", actor: "cleric", effect: ban.id }, DM));
  assert.ok(!s.entities[g].melded, "returned");
  assert.ok(r.events.some((e) => e.type === "save" && e.id === g), "the webs' entry save, a new one");
  assert.ok(s.entities[g].cond.restrained, "it failed it (Dex 1)");
  assert.equal(s.entities[g].cond.restrained.effect, web(s).id, "held by the webs' own part, not the old condition");
  assert.equal(mine(s, g).length, 1);
});
