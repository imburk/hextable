// #1475 (DEBT T245, T246): the DM is told one note for what a roll lost to creatures the party does not know of, and what was left unprobed of Sneak Attack's notes is probed.
// (1) T245: where creatures the party does not know of give one attack roll both an Advantage or Disadvantage (`rollMode`'s `hidden`) and the close-combat Disadvantage (`close`), `closeNote` and `packNote` each told half of it,
//     one saying Disadvantage and the other what the rules give without that. Now one note (`packNote` handed `close`) tells the mode by the rules counting both, and only where it differs from the roll made (as for each alone).
// (2) T246, probed: the Sneak Attack notes under the `light` and `los` sight rules and on squares; through an Opportunity Attack; and a Reverse Gravity hold whose caster is no longer there.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { closeFoes, rollMode } from "../src/engine/rolls.js";
import { KIT } from "../src/engine/resolve.js";
import { hostile, living, up } from "../src/engine/shared.js";
import { incapacitated, realState } from "../src/modifiers.js";
import { newMap } from "../src/map.js";
import { die } from "../src/rng.js";
import { newGame } from "../src/scenario.js";
import { apart } from "../src/space.js";
import { canSee } from "../src/sight.js";
import { viewEvents } from "../src/view.js";
import { unknown } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const turnOf = (s, id) => { for (let i = 0; i < 30 && current(s) !== id; i++) must(s, { type: "endTurn", actor: current(s) }); assert.equal(current(s), id); };
const FAR = [{ q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }];

// Open grass, nothing on it but the party (wizard Tavin, fighter Brenna, rogue Pip, cleric) at `party`.
function field(party, { grid, sight } = {}) {
  const s = grid ? newGame(5, { grid }) : newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  if (sight) must(s, { type: "setting", key: "sight", value: sight });
  ["wizard", "fighter", "rogue", "cleric"].forEach((id, i) => must(s, { type: "place", actor: id, to: party[i] }));
  return s;
}
const spawn = (s, name, at, more = {}) => { must(s, { type: "spawn", monster: "goblin-warrior", at, name, ...more }); return byName(s, name); };
// A creature the party does not know of, hidden by the DM and put on `at` by hand once the fight is on (so it is not in it): of a third side unless `more` says. `who`: "alive", "dead" or "nobody".
function lurk(s, who, at, name = "Lurker", more = {}) {
  const l = spawn(s, name, { q: -9, r: 0 }, { hidden: true });
  Object.assign(l, { pos: { ...at, z: 0 }, side: "wild" }, more);
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else assert.ok(unknown(s, l) && !s.encounter?.order.some((o) => o.id === l.id), "the party does not know of it, and it is not in the fight");
  return l;
}
const fight = (s) => must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
// The table's dice are drawn until the next two d20s are as `ok` wants them (the same number in both worlds: the hidden creature draws none).
const dice = (s, ok) => { for (let i = 0; i < 2000; i++) { const g = { rng: structuredClone(s.rng) }; if (ok(die(g, 20), die(g, 20))) return; die(s, 20); } assert.fail("no such dice"); };
// By the rules, every living creature counted: is a ranged attack by `e` in close combat?
const closeBy = (s, e) => living(s).some((o) => up(o) && hostile(o, e) && !incapacitated(o) && apart(s, o, e) <= 1 && canSee(s, o, e) !== "no");

// Pip (at 0,0) shoots her Shortbow at Seen, a goblin the party sees at 4,0 (its Armor Class out of reach of a miss but a 1). `flank`: Brenna stands beside Seen (at 5,0), so Sneak Attack is owed unless the roll has
// Disadvantage. The creature the DM hid stands behind Pip (at -1,0): beside her, not on the line. `adv`: the DM grants Advantage. `lurkMore`, `pip`: more for the hidden creature and for Pip.
function shot(who, { flank = true, adv = false, lurkAt = { q: -1, r: 0 }, lurkMore = {}, pip = {}, grid, sight } = {}) {
  const s = field([FAR[0], flank ? { q: 5, r: 0 } : FAR[1], { q: 0, r: 0 }, FAR[2]], { grid, sight }), g = spawn(s, "Seen", { q: 4, r: 0 });
  Object.assign(g, { hp: 500, maxHp: 500, ac: -40 });
  Object.assign(s.entities.rogue, pip);
  fight(s); turnOf(s, "rogue"); lurk(s, who, lurkAt, "Lurker", lurkMore);
  dice(s, (d1, d2) => d1 > 1 && (!adv || d2 > 1));
  return { s, to: g.id, act: { type: "attack", actor: "rogue", attack: "shortbow", target: g.id, ...(adv ? { adv: "advantage" } : {}) } };
}
// What Pat is sent of the action and what it left: the events, the target's Hit Points and the dice.
function run(p) {
  const r = apply(p.s, p.act, DM);
  assert.ok(r.ok, r.error);
  return { ...p, r, sent: JSON.stringify({ events: viewEvents(r.events, p.s, PAT), hp: p.s.entities[p.to].hp, rng: p.s.rng }) };
}
const OWED = /which by the rules it does not deal/, LOST = /by the rules it deals Sneak Attack damage/, CLOSE = /by the rules that is Disadvantage/;
const told = (r, re) => (r.events ?? []).filter((x) => x.type === "manual" && re.test(x.text ?? ""));
const rolled = (r) => (r.events ?? []).find((x) => x.type === "attack");
const sneaked = (r) => (r.events ?? []).filter((x) => x.type === "note" && /Sneak Attack/.test(x.text ?? "")).length;
// The notes on what the roll lost: every `manual` of the action but the Sneak Attack ones.
const rollNotes = (r) => (r.events ?? []).filter((x) => x.type === "manual" && x.name !== "Sneak Attack");

// ---------- (1) T245: one note ----------
// Pip has a feat of the test's own, since no entry has a Disadvantage or Advantage through `enemy.adjacent`; a creature the DM hid beside her gives it by the rules, and by the rules her shot is in close combat too.
const CROWDED = { feats: [{ id: "crowded", name: "Crowded", modifiers: [{ on: "attack.roll", op: "disadvantage", when: ["enemy.adjacent"] }] }] };
const LONELY = { feats: [{ id: "lonely", name: "Lonely", modifiers: [{ on: "attack.roll", op: "advantage", when: ["enemy.adjacent"] }] }] };

test("T245: a Disadvantage through a feat and the close-combat Disadvantage, both from one hidden creature, are told in one note", () => {
  const a = run(shot("alive", { pip: CROWDED })), b = run(shot("nobody", { pip: CROWDED }));
  assert.equal(a.sent, b.sent, "what Pat is sent is that of the table with nobody there");
  assert.equal(rolled(a.r).mode, "normal");
  const n = rollNotes(a.r);
  assert.equal(n.length, 1, `one note: ${JSON.stringify(n.map((x) => x.text))}`);
  assert.match(n[0].text, /has Crowded and Ranged Attacks in Close Combat by the rules, because of Lurker, which the party does not know of: Disadvantage\./);
  assert.equal(n[0].partial, true);
  assert.equal(rollNotes(b.r).length, 0);
  assert.equal(rollNotes(run(shot("dead", { pip: CROWDED })).r).length, 0, "dead, it gives neither");
});

test("T245: Advantage the DM grants, which the Disadvantage of the feat and of close combat cancel by the rules: one note, a normal roll, not two that disagree", () => {
  const a = run(shot("alive", { pip: CROWDED, adv: true })), b = run(shot("nobody", { pip: CROWDED, adv: true }));
  assert.equal(a.sent, b.sent);
  assert.equal(rolled(a.r).mode, "adv");
  const n = rollNotes(a.r);
  assert.equal(n.length, 1, `one note: ${JSON.stringify(n.map((x) => x.text))}`);
  assert.match(n[0].text, /has Crowded and Ranged Attacks in Close Combat by the rules, because of Lurker, which the party does not know of: a normal roll\./);
  assert.match(n[0].text, /with Advantage, which that would have cancelled, leaving the first/);
});

test("T245: an Advantage and the close-combat Disadvantage that cancel leave the roll as the engine made it: no note", () => {
  const a = run(shot("alive", { pip: LONELY })), b = run(shot("nobody", { pip: LONELY }));
  assert.equal(a.sent, b.sent);
  assert.equal(rolled(a.r).mode, "normal");
  assert.equal(closeBy(a.s, a.s.entities.rogue), true, "the hidden case happened: by the rules the shot is in close combat");
  assert.deepEqual(rollMode(a.s, a.s.entities.rogue, a.s.entities[a.to], a.s.entities.rogue.attacks.find((x) => x.id === "shortbow")).hidden?.adv, ["Lonely"]);
  assert.equal(rollNotes(a.r).length, 0, "by the rules the roll is normal, as made");
});

test("T245: where only one applies, the note reads as before", () => {
  // Only the close-combat Disadvantage.
  const c = rollNotes(run(shot("alive")).r);
  assert.equal(c.length, 1);
  assert.match(c[0].text, CLOSE);
  assert.equal(c[0].name, "Disadvantage");
  // Only the feat's: the creature is Blinded, so it does not give close combat.
  const d = rollNotes(run(shot("alive", { pip: CROWDED, lurkMore: { cond: { blinded: {} } } })).r);
  assert.equal(d.length, 1);
  assert.match(d[0].text, /has Crowded by the rules, because of Lurker, which the party does not know of: Disadvantage\./);
  assert.doesNotMatch(d[0].text, /Close Combat/);
});
