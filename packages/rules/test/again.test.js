// A spell's later action (`again`; docs/specs/rules-expansion.md, "A spell's later action (`again`)", #1009).
import assert from "node:assert/strict";
import { test } from "node:test";
import { lintEntry } from "../src/content/schema.js";
import { SPELLS } from "../src/content/index.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";


const SRC = "homebrew:again";
const spell = (over = {}) => ({
  id: "hb-again-storm", name: "Storm", source: SRC, level: 3, school: "conjuration", classes: ["druid"], time: "action", range: 120,
  components: ["v", "s"], duration: "10 minutes", concentration: true, ritual: false, target: { area: { shape: "sphere", size: 5 } },
  effects: [{ save: "dex", half: true, onFail: [{ damage: "3d10", type: "lightning" }] }], higher: { slot: { damage: "1d10" } },
  tier: "assist", checked: false, text: "A storm bolt that can be called again.", ...over,
});
const problems = (e) => lintEntry("spells", e, { strict: true, pack: "again" });

test("lint: `again` takes a time and an aim from their lists, on a spell that lasts", () => {
  const ok = (e) => { const r = problems(e); assert.deepEqual(r, []); };
  const bad = (e, re) => { const r = JSON.stringify(problems(e)); assert.match(r, re); };
  ok(spell({ again: { time: "action" } }));
  ok(spell({ again: { time: "bonus", aim: "new" }, }));
  ok(spell({ target: { creature: { count: 1 } }, again: { time: "bonus", aim: "same" } }));
  bad(spell({ again: { time: "reaction" } }), /again\.time/);
  bad(spell({ again: { time: "action", aim: "other" } }), /again\.aim/);
  bad(spell({ again: { time: "action", extra: 1 } }), /again\.extra/);
  bad(spell({ again: "action" }), /again/);
  bad(spell({ duration: "instant", concentration: false, again: { time: "action" } }), /duration/);
  bad(spell({ effects: [{ manual: "Only the DM." }], again: { time: "action" } }), /working step/);
  bad(spell({ again: { time: "action", aim: "same" } }), /same/);
  const one = { creature: { count: 1 } };
  bad(spell({ target: { creature: { count: 2 } }, again: { time: "bonus", aim: "same" } }), /exactly one creature/);
  bad(spell({ target: one, higher: { slot: { targets: 1 } }, again: { time: "bonus", aim: "same" } }), /exactly one creature/);
  bad(spell({ target: one, higher: { targets: { 5: 2 } }, again: { time: "bonus", aim: "same" } }), /exactly one creature/);
  ok(spell({ target: { self: true }, effects: [{ tempHp: "1d8" }], higher: { slot: { tempHp: "1d8" } }, again: { time: "bonus", aim: "same" } }));
});

// ---------- the action ----------
const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" }, BEN = { role: "player", userId: "ben" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const bad = (r, re) => { assert.equal(r.ok, false, "should be refused"); assert.match(r.error, re); };
function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -2, 0], ["rogue", -4, 4], ["cleric", -1, 1]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 2, 7: 1 };
  for (const id of ["wizard", "cleric"]) Object.assign(s.entities[id], { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.spells.push("call-lightning", "heat-metal", "sunbeam", "flaming-sphere");
  s.entities.wizard.owner = "pat";
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  return s;
}
const spawn = (s, monster, q, r) => { const e = s.entities[ok(apply(s, { type: "spawn", monster, at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 300; e.abil.dex = 1; e.abil.con = 1; return e; };
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const later = (s, id) => { ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); turnOf(s, id); };
const fxOf = (s, name) => s.effects.find((x) => x.name === name);
const dice = (events, id) => events.filter((e) => e.type === "damage" && e.target === id).flatMap((e) => e.dice ?? []);
const hurt = (events, id) => events.filter((e) => e.type === "damage" && e.target === id);
const saves = (events, id) => events.filter((e) => e.type === "save" && e.id === id);

test("Call Lightning: a later Magic action calls the bolt down at a new point, at the cast's level, with no slot and no new Concentration", () => {
  assert.deepEqual(SPELLS["call-lightning"].def.again, { time: "action" });
  const s = field(), g = spawn(s, "goblin-warrior", 6, 0), h = spawn(s, "goblin-warrior", 12, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "call-lightning", slot: 4, hex: { q: 6, r: 0 } }, DM));
  const fx = fxOf(s, "Call Lightning"), id = fx.id;
  assert.equal(fx.level, 4);
  // Not on the caster's turn, nor with the action spent: refused, and nothing changes.
  bad(apply(s, { type: "again", actor: "wizard", effect: id, hex: { q: 12, r: 0 } }, DM), /already used an action/);
  later(s, "wizard");
  const slots = { ...s.entities.wizard.slots }, budget = { ...s.encounter.budget }, before = JSON.stringify(s);
  bad(apply(s, { type: "again", actor: "wizard", effect: id }, DM), /where/i);
  bad(apply(s, { type: "again", actor: "wizard", effect: id, hex: { q: 40, r: 0 } }, DM), /away|reaches/);
  bad(apply(s, { type: "again", actor: "wizard", effect: "fx999", hex: { q: 12, r: 0 } }, DM), /No such effect/);
  bad(apply(s, { type: "again", actor: "fighter", effect: id, hex: { q: 12, r: 0 } }, DM), /isn't fighter|isn't/i);
  assert.equal(JSON.stringify(s), before, "a refused action changes nothing");
  const r = ok(apply(s, { type: "again", actor: "wizard", effect: id, hex: { q: 12, r: 0 } }, DM));
  assert.equal(s.encounter.budget.action, budget.action - 1, "a Magic action");
  assert.deepEqual(s.entities.wizard.slots, slots, "no slot");
  assert.equal(r.events.some((e) => e.type === "cast"), false, "not a casting");
  assert.equal(saves(r.events, h.id).length, 1);
  const dmg = hurt(r.events, h.id);
  assert.ok(dmg.length === 1 && dmg[0].amount >= 4 && dmg[0].amount <= 40, "4d10, the level the spell was cast at");
  assert.equal(saves(r.events, g.id).length, 0, "only the new point");
  assert.equal(fxOf(s, "Call Lightning").id, id, "the same effect still runs");
  assert.equal(s.effects.filter((x) => x.name === "Call Lightning").length, 1);
  bad(apply(s, { type: "again", actor: "wizard", effect: id, hex: { q: 6, r: 0 } }, DM), /already used an action/);
});

test("Call Lightning: the same point may be called again, and only its caster may call it", () => {
  const s = field(), g = spawn(s, "goblin-warrior", 6, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "call-lightning", hex: { q: 6, r: 0 } }, DM));
  const id = fxOf(s, "Call Lightning").id;
  later(s, "cleric"); s.entities.cleric.owner = "ben";
  bad(apply(s, { type: "again", actor: "cleric", effect: id, hex: { q: 6, r: 0 } }, BEN), /No such effect/, "a player is told only that there is none");
  bad(apply(s, { type: "again", actor: "cleric", effect: "nope", hex: { q: 6, r: 0 } }, BEN), /No such effect/);
  bad(apply(s, { type: "again", actor: "wizard", effect: id, hex: { q: 6, r: 0 } }, BEN), /./, "not their creature");
  later(s, "wizard");
  const r = ok(apply(s, { type: "again", actor: "wizard", effect: id, hex: { q: 6, r: 0 } }, PAT));
  assert.equal(saves(r.events, g.id).length, 1, "the same point");
});

test("a spell with no `again` is refused, whoever asks", () => {
  const s = field(); spawn(s, "goblin-warrior", 9, 3);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "flaming-sphere", hex: { q: 3, r: 0 } }, DM));
  const id = fxOf(s, "Flaming Sphere").id;
  later(s, "wizard");
  bad(apply(s, { type: "again", actor: "wizard", effect: id }, DM), /no later action/);
});

test("Heat Metal: a Bonus Action on a later turn does the damage and the save again to the creature first caught", () => {
  assert.deepEqual(SPELLS["heat-metal"].def.again, { time: "bonus", aim: "same" });
  const s = field(), g = spawn(s, "goblin-warrior", 4, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "heat-metal", slot: 3, target: g.id }, DM));
  const id = fxOf(s, "Heat Metal").id;
  later(s, "wizard");
  const slots = { ...s.entities.wizard.slots }, bonus = s.encounter.budget.bonus, action = s.encounter.budget.action;
  bad(apply(s, { type: "again", actor: "wizard", effect: id, target: g.id }, DM), /leave out "target"/);
  const hp = g.hp;
  const r = ok(apply(s, { type: "again", actor: "wizard", effect: id }, DM));
  assert.equal(s.encounter.budget.bonus, bonus - 1);
  assert.equal(s.encounter.budget.action, action, "the action is not spent");
  assert.deepEqual(s.entities.wizard.slots, slots);
  assert.ok(g.hp < hp, "3d8 fire");
  assert.equal(saves(r.events, g.id).length, 1);
  // Out of reach: refused as the cast's range would be.
  g.pos = { ...g.pos, q: 30 };
  later(s, "wizard");
  bad(apply(s, { type: "again", actor: "wizard", effect: id }, DM), /./);
});

test("Sunbeam: a Magic action lays a new line and Blinds as the first did", () => {
  const s = field(), g = spawn(s, "goblin-warrior", 3, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "sunbeam", slot: 6, hex: { q: 3, r: 0 } }, DM));
  const id = fxOf(s, "Sunbeam").id;
  later(s, "wizard");
  const r = ok(apply(s, { type: "again", actor: "wizard", effect: id, hex: { q: 3, r: 0 } }, DM));
  assert.equal(saves(r.events, g.id).length, 1);
});

test("again outside a fight is free; a harmful one at others starts the fight instead", () => {
  const s = field(), g = spawn(s, "goblin-warrior", 6, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "call-lightning", hex: { q: 6, r: 0 } }, DM));
  const id = fxOf(s, "Call Lightning").id;
  ok(apply(s, { type: "endEncounter" }, DM));
  assert.ok(fxOf(s, "Call Lightning"), "the effect outlasts the fight");
  const hp0 = g.hp;
  ok(apply(s, { type: "again", actor: "wizard", effect: id, hex: { q: 6, r: 0 } }, DM));
  assert.ok(s.encounter, "the fight begins");
  assert.equal(g.hp, hp0, "nothing was called down yet");
});

test("again runs at the level the spell was cast at: dice are counted, so a base-level run fails", () => {
  const s = field(), h = spawn(s, "goblin-warrior", 6, 0);
  fight(s); turnOf(s, "wizard");
  const first = ok(apply(s, { type: "cast", actor: "wizard", spell: "call-lightning", slot: 4, hex: { q: 6, r: 0 } }, DM));
  assert.equal(dice(first.events, h.id).length, 4, "the cast itself is 4d10");
  const id = fxOf(s, "Call Lightning").id;
  later(s, "wizard");
  const r = ok(apply(s, { type: "again", actor: "wizard", effect: id, hex: { q: 6, r: 0 } }, DM));
  assert.equal(dice(r.events, h.id).length, 4, "4d10 again, not the base 3d10");
  assert.ok(dice(r.events, h.id).every((d) => d.sides === 10));
});

test("Heat Metal again: 2d8 from a level 2 cast, 3d8 from a level 3 one", () => {
  for (const [slot, n] of [[2, 2], [3, 3]]) {
    const s = field(), g = spawn(s, "goblin-warrior", 4, 0);
    fight(s); turnOf(s, "wizard");
    const first = ok(apply(s, { type: "cast", actor: "wizard", spell: "heat-metal", slot, target: g.id }, DM));
    assert.equal(dice(first.events, g.id).length, n);
    const id = fxOf(s, "Heat Metal").id;
    later(s, "wizard");
    const r = ok(apply(s, { type: "again", actor: "wizard", effect: id }, DM));
    assert.equal(dice(r.events, g.id).length, n, `${n}d8 at slot ${slot}`);
    assert.ok(dice(r.events, g.id).every((d) => d.sides === 8));
  }
});

test("Heat Metal again with the first creature gone, dead or hidden: the refusal, and what a player is told", () => {
  const setup = () => {
    const s = field(), g = spawn(s, "goblin-warrior", 4, 0), o = spawn(s, "goblin-warrior", 9, 3);
    fight(s); turnOf(s, "wizard");
    ok(apply(s, { type: "cast", actor: "wizard", spell: "heat-metal", target: g.id }, DM));
    const id = fxOf(s, "Heat Metal").id;
    later(s, "wizard");
    return { s, g, id };
  };
  const tryIt = (s, id, ctx) => { const before = JSON.stringify(s), r = apply(s, { type: "again", actor: "wizard", effect: id }, ctx); return { r, same: JSON.stringify(s) === before }; };
  // Gone: removed from the game.
  let { s, g, id } = setup();
  delete s.entities[g.id]; s.encounter.order = s.encounter.order.filter((o) => o.id !== g.id);
  // A creature taken off the map cannot be told from a hidden one taken off it (the record holds nothing of whether the party knew it), so a player's repeat is accepted and spends the time,
  // as for a hidden creature that lives; the DM alone is told. The DM is refused exactly.
  const dmGone = tryIt(s, id, DM);
  assert.equal(dmGone.r.error, "Heat Metal has no creature left to work on."); assert.equal(dmGone.same, true);
  const gone = tryIt(s, id, PAT);
  assert.equal(gone.r.ok, true);
  assert.ok(gone.r.events.some((e) => e.type === "manual" && e.partial && /down or gone/.test(e.text)), "the DM is told");
  // Dead.
  ({ s, g, id } = setup());
  g.hp = 0; g.dead = true;
  const dead = tryIt(s, id, PAT);
  assert.equal(dead.r.error, "Heat Metal has no creature left to work on."); assert.equal(dead.same, true, "a creature the party knows of that is down: refused, nothing changes");
  assert.equal(tryIt(s, id, DM).r.error, dead.r.error);
});

// Heat Metal's repeat needs no sight ("you can cause this damage again"): a creature the DM has hidden since the cast still takes it, as Symbol's does (DEBT W76 (3)). It is not refused (a refusal would
// differ from the known case), not checked for range or sight, not revealed; the DM alone is told (`manual`, `partial`).
test("Heat Metal again with the first creature hidden by the DM since: it takes the steps, stays hidden, and only the DM is told", () => {
  const s = field(), g = spawn(s, "goblin-warrior", 4, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "heat-metal", target: g.id }, DM));
  const id = fxOf(s, "Heat Metal").id;
  later(s, "wizard");
  ok(apply(s, { type: "endEncounter" }, DM));
  ok(apply(s, { type: "reveal", actor: g.id, hidden: true }, DM));
  const hp = g.hp;
  g.pos = { ...g.pos, q: 30 };      // out of range as well: where it stands is not told
  const r = ok(apply(s, { type: "again", actor: "wizard", effect: id }, PAT));
  assert.ok(g.hp < hp, "it took the damage");
  assert.ok(s.entities[g.id].hidden, "and is still hidden");
  assert.ok(r.events.some((e) => e.type === "manual" && e.partial && /does not know of/.test(e.text)), "the DM is told");
  assert.equal(r.events.some((e) => e.type === "revealed" || e.type === "unhidden"), false);
});

test("a refusal on another creature's turn in a fight changes nothing", () => {
  const s = field(), g = spawn(s, "goblin-warrior", 6, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "call-lightning", hex: { q: 6, r: 0 } }, DM));
  const id = fxOf(s, "Call Lightning").id;
  later(s, "fighter");
  assert.notEqual(current(s), "wizard");
  const before = JSON.stringify(s);
  for (const ctx of [DM, PAT]) {
    const r = apply(s, { type: "again", actor: "wizard", effect: id, hex: { q: 6, r: 0 } }, ctx);
    assert.equal(r.ok, false); assert.match(r.error, /isn't .*turn/);
    assert.equal(JSON.stringify(s), before);
  }
});
