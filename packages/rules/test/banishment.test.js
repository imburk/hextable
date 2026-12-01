// Banishment (#1078, docs/specs/rules-expansion.md, "Build notes: #1078"): the `banish` step sends a creature to a demiplane for as long as the spell's effect lasts. Played through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { newGame } from "../src/scenario.js";
import { classify, view, viewEvents } from "../src/view.js";
import { endEffect, startEffect } from "../src/durations.js";
import { KIT } from "../src/engine/resolve.js";
import { living } from "../src/engine/shared.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// The wizard alone with the foes it is given, on open ground; it casts Banishment (DC 8 + 5 + 10) on one, whose Charisma is as low as it goes, so the save fails unless `save` says it succeeds.
function yard() {
  const tiles = {};
  for (let q = -16; q <= 16; q++) for (let r = -12; r <= 12; r++) tiles[`${q},${r}`] = { t: "grass" };
  return newMap({ id: "yard", name: "Yard", starts: [{ q: -8, r: 3 }], levels: [{ id: "g", name: "G", z: 0, tiles }] });
}
function game({ foes = ["bandit"], fight = true } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: yard() }, DM));
  s.settings.autoEngage = false;
  const w = s.entities.wizard;
  Object.assign(w, { pos: { q: -8, r: 3, z: 0 }, slots: { 4: 4, 5: 2 }, slotsMax: { 4: 4, 5: 2 }, hp: 500, maxHp: 500 });
  w.abil.int = 30;
  w.spells.push("banishment");
  const ids = foes.map((m, i) => {
    const id = ok(apply(s, { type: "spawn", monster: m, at: { q: -8 + i, r: 6 } }, DM)).events.find((e) => e.type === "spawned").id;
    Object.assign(s.entities[id], { pos: { q: -4 + 2 * i, r: 3, z: 0 }, hp: 5000, maxHp: 5000 });
    s.entities[id].abil.cha = 1;
    return id;
  });
  if (fight) ok(apply(s, { type: "startEncounter", center: s.entities.wizard.pos }, DM));
  return { s, ids };
}
const cast = (s, targets, extra = {}) => {
  for (let i = 0; s.encounter && s.encounter.order[s.encounter.turn].id !== "wizard" && i < 20; i++) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM));
  return cast1(s, targets, extra);
};
const cast1 = (s, targets, extra = {}) => apply(s, { type: "cast", actor: "wizard", spell: "banishment", targets, slot: 4, ...extra }, DM);
const banishFx = (s) => s.effects.find((fx) => fx.parts.some((p) => p.banish));
// Whole rounds of a fight, each turn ended by the DM for whoever has it: the clock runs a round at a time (six seconds).
const rounds = (s, n) => {
  const end = s.encounter.round + n, events = [];
  for (let i = 0; s.encounter && s.encounter.round < end && i < 200; i++) events.push(...ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM)).events);
  return events;
};

test("the entry: assist (the plane a creature that does not return is sent to is the DM's), Concentration, a Charisma save, an Incapacitated condition and a banish step naming the five types; it lints and reads", () => {
  const sp = SPELLS.banishment;
  assert.equal(sp.def.tier, "assist");
  assert.ok(sp.def.concentration);
  const step = sp.def.effects[0].onFail.find((x) => x.banish === true);
  assert.deepEqual(step.home, ["aberration", "celestial", "elemental", "fey", "fiend"]);
  assert.deepEqual(lintEntry("spells", sp.def, { pack: "t" }).filter((x) => !/strict|homebrew/.test(x) && !/source|name of an SRD/.test(x)), []);
  assert.match(readEntry("spell", sp.def).lines.join("\n"), /harmless demiplane/);
});

test("the lint wants a spell that lasts, a list of creature types and nothing else on the step", () => {
  const def = structuredClone(SPELLS.banishment.def);
  const bad = (d) => lintEntry("spells", d, { pack: "t" }).filter((x) => /`banish`|`home`/.test(x));
  assert.deepEqual(bad(def), []);
  assert.equal(bad({ ...def, duration: "instant", concentration: false }).length >= 1, true);
  const wrong = (home) => { const d = structuredClone(def); d.effects[0].onFail[1].home = home; return bad(d).length; };
  assert.equal(wrong([]), 1);
  assert.equal(wrong(["wizard"]), 1);
  assert.equal(wrong(["fey", "fey"]), 1);
  const noHome = structuredClone(def); delete noHome.effects[0].onFail[1].home;
  assert.deepEqual(bad(noHome), []);
});

test("a failed save takes the creature off the map: Incapacitated, unseen, untargetable, filling no space, in no player's view", () => {
  const { s, ids: [b] } = game();
  const r = ok(cast(s, [b]));
  assert.ok(s.entities[b].melded?.banish, "it is set aside by the effect");
  assert.ok(s.entities[b].cond.incapacitated);
  assert.deepEqual(s.entities[b].melded.at, { q: -4, r: 3, z: 0 });
  assert.ok(!living(s).some((e) => e.id === b), "it is not one of the creatures that are here");
  assert.equal(classify(s, b), "hidden");
  assert.ok(r.events.some((e) => e.type === "note" && e.banish && e.who === b && e.seen === true));
  const again = apply(s, { type: "cast", actor: "wizard", spell: "banishment", targets: [b], slot: 4 }, DM);
  assert.equal(again.ok, false, "nothing is there to name");
  assert.equal(apply(s, { type: "attack", actor: "wizard", target: b, attack: 0 }, DM).ok, false);
  assert.equal(apply(s, { type: "move", actor: b, to: { q: -3, r: 3 } }, DM).ok, false, "it can do nothing there");
});

test("a save that succeeds leaves it in place", () => {
  const { s, ids: [b] } = game();
  s.entities[b].abil.cha = 30;
  Object.assign(s.entities[b], { saveBonus: { cha: 50 } });
  const r = ok(cast(s, [b]));
  if (r.events.find((e) => e.type === "save" && e.id === b)?.success) {
    assert.equal(s.entities[b].melded, undefined);
    assert.equal(banishFx(s), undefined);
  }
});

test("it keeps its place in the fight's order, takes no turn, and a fight does not end with it away", () => {
  const { s, ids: [b] } = game();
  ok(cast(s, [b]));
  assert.ok(s.encounter.order.some((o) => o.id === b), "still in the order: it returns to the same place, and rolls no new Initiative");
  rounds(s, 1);
  assert.ok(s.encounter, "the only foe is away, not beaten: the fight goes on");
  const turns = [];
  for (let i = 0; i < 4 && s.encounter.round < 3; i++) { turns.push(s.encounter.order[s.encounter.turn].id); ok(apply(s, { type: "endTurn", actor: turns.at(-1) }, DM)); }
  assert.ok(turns.includes(b), "its turn comes, and is ended for it");
  assert.equal(s.entities[b].pos.q, -4, "it moved nowhere");
});

test("Concentration broken: it comes back to the space it left, and the effect and its marks are gone", () => {
  const { s, ids: [b] } = game();
  ok(cast(s, [b]));
  const fx = banishFx(s);
  const r = ok(apply(s, { type: "endEffect", actor: "wizard", effect: fx.id }, DM));
  assert.equal(s.entities[b].melded, undefined);
  assert.deepEqual({ q: s.entities[b].pos.q, r: s.entities[b].pos.r }, { q: -4, r: 3 });
  assert.equal(s.entities[b].cond.incapacitated, undefined, "the condition ends with the spell");
  assert.ok(living(s).some((e) => e.id === b));
  assert.ok(r.events.some((e) => e.type === "note" && e.id === b && /returns from the demiplane/.test(e.text)));
  assert.equal(s.effects.length, 0);
});

test("it comes back to the nearest unoccupied space when its own has been taken", () => {
  const { s, ids: [b] } = game();
  ok(cast(s, [b]));
  s.entities.wizard.pos = { q: -4, r: 3, z: 0 };      // it fills no space while away: another stands where it stood
  ok(apply(s, { type: "endEffect", actor: "wizard", effect: banishFx(s).id }, DM));
  const at = s.entities[b].pos;
  assert.ok(at.q !== -4 || at.r !== 3, "not in the wizard's space");
  assert.ok(Math.max(Math.abs(at.q + 4), Math.abs(at.r - 3), Math.abs(at.q + 4 + at.r - 3)) === 1, "next to it");
  assert.ok(living(s).every((e) => e.id === b || e.pos.q !== at.q || e.pos.r !== at.r));
});

test("the full minute: a Humanoid comes back; an Aberration, Celestial, Elemental, Fey and Fiend are gone for good, and the DM is told", () => {
  const types = { aberration: "chuul", celestial: "couatl", elemental: "air-elemental", fey: "goblin-warrior", fiend: "bearded-devil", humanoid: "bandit" };
  for (const [type, monster] of Object.entries(types)) {
    assert.equal(CONTENT.monsters[monster].type, type);
    const { s, ids: [b] } = game({ foes: [monster, "bandit"] });
    const second = Object.keys(s.entities).find((id) => id !== "wizard" && id !== b);
    ok(cast(s, [b]));
    const events = rounds(s, 12);
    const told = events.filter((e) => e.type === "manual" && e.name === "Banishment");
    assert.equal(told.length, type === "humanoid" ? 0 : 1, "the DM is told where the SRD sends it, once");
    assert.equal(events.some((e) => e.type === "vanished" && e.id === b), type !== "humanoid");
    const here = s.entities[b] && !s.entities[b].vanished && !s.entities[b].dead;
    if (type === "humanoid") { assert.ok(here, "a Humanoid returns"); assert.equal(s.entities[b].melded, undefined); assert.ok(s.entities[b].pos.q === -4); }
    else assert.ok(!here, `${type} does not return`);
    assert.equal(s.effects.filter((fx) => fx.parts.some((p) => p.banish)).length, 0);
    assert.ok(s.entities[second], "the other foe is untouched");
  }
});

test("a creature of one of the five types that comes back before the minute is out is not lost: Concentration broken at round 5", () => {
  const { s, ids: [b] } = game({ foes: ["goblin-warrior"] });
  ok(cast(s, [b]));
  rounds(s, 5);
  ok(apply(s, { type: "endEffect", actor: "wizard", effect: banishFx(s).id }, DM));
  assert.ok(s.entities[b] && !s.entities[b].melded && !s.entities[b].vanished);
});

test("a spell cast with a higher slot banishes more creatures, and each one comes back", () => {
  const { s, ids } = game({ foes: ["bandit", "bandit"] });
  ok(cast(s, ids, { slot: 5 }));
  assert.ok(ids.every((id) => s.entities[id].melded?.banish));
  ok(apply(s, { type: "endEffect", actor: "wizard", effect: banishFx(s).id }, DM));
  assert.ok(ids.every((id) => !s.entities[id].melded));
});

// ---------- what the players are told ----------
const PLAYER = { role: "player", userId: "pat" };

test("players: a creature they saw banished is told as gone, in the words they know it by; it is in no view, and no part of the effect names it; a creature they never knew of is not told of at all", () => {
  const { s, ids: [b] } = game();
  const r = ok(cast(s, [b]));
  const told = viewEvents(r.events, s, PLAYER);
  const note = told.filter((e) => e.type === "note" && /demiplane/.test(e.text));
  assert.equal(note.length, 1);
  assert.deepEqual(Object.keys(note[0]).sort(), ["text", "type"], "no id, no flag: only what was said");
  assert.ok(!JSON.stringify(told).includes(`"${b}"`), "and nothing else of theirs names it");
  const v = view(s, PLAYER);
  assert.ok(!Object.hasOwn(v.entities, b), "it is in no view of the table");
  assert.ok(!JSON.stringify(v).includes(`"${b}"`), "not by its id anywhere");
  assert.equal(v.encounter.order.some((o) => o.id === b), false, "nor in the order they are sent");

});

test("players: a creature the party did not know of that is banished is told of in no event, and returns unseen, outside the fight's order", () => {
  const { s, ids: [b] } = game({ fight: false });
  s.entities[b].hidden = true;
  const fx = startEffect(s, { name: "Banishment", spell: "banishment", source: b, conc: true, duration: "1 minute" });
  const ev = [];
  assert.ok(KIT.banishFrom(s, s.entities[b], { banish: true }, { actor: b, src: { fx: fx.id, name: "Banishment" } }, ev));
  const note = ev.find((e) => e.banish);
  assert.equal(note.seen, undefined, "the engine did not say the party knew of it");
  assert.deepEqual(viewEvents(ev, s, PLAYER), [], "so the players are told nothing");
  const back = [];
  endEffect(s, back, fx, "the DM ended it");
  assert.equal(s.entities[b].melded, undefined);
  assert.deepEqual(viewEvents(back, s, PLAYER), [], "and nothing when it comes back");
  assert.equal(classify(s, b), "hidden");
});
