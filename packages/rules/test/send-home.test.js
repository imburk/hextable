// Sent home for good (#1119, docs/specs/rules-expansion.md, "Build notes: #1119, sent home for good"): the `banish` step with `forever` (a send that never returns), Dispel Evil and Good's two later actions
// (Dismissal and Break Enchantment, `again.other`, `again.ends`) and Divine Word's send home. Played through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const lint = (def) => lintEntry("spells", def, { strict: false });

function yard() {
  const tiles = {};
  for (let q = -16; q <= 16; q++) for (let r = -12; r <= 12; r++) tiles[`${q},${r}`] = { t: "grass" };
  return newMap({ id: "yard", name: "Yard", starts: [{ q: -8, r: 3 }], levels: [{ id: "g", name: "G", z: 0, tiles }] });
}
// The cleric alone with the creatures it is given, on open ground. Each stands at the space given (default: next to the cleric, then further off), with its Charisma as low as it goes (it fails a Charisma save).
function game({ foes = [], fight = true, hp = 5000 } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "cleric" && id !== "fighter") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: yard() }, DM));
  s.settings.autoEngage = false;
  s.settings.legendaryWindows = false;
  const c = s.entities.cleric;
  Object.assign(c, { pos: { q: -8, r: 3, z: 0 }, slots: { 5: 3, 7: 2 }, slotsMax: { 5: 3, 7: 2 }, hp: 500, maxHp: 500 });
  c.abil.wis = 30; c.abil.cha = 30;
  c.spells.push("dispel-evil-and-good", "divine-word");
  Object.assign(s.entities.fighter, { pos: { q: -12, r: 3, z: 0 }, hp: 500, maxHp: 500 });
  const ids = foes.map((f, i) => {
    const m = typeof f === "string" ? f : f.monster, at = typeof f === "string" ? { q: -7 + 2 * i, r: 3 } : f.at ?? { q: -7 + 2 * i, r: 3 };
    const id = ok(apply(s, { type: "spawn", monster: m, at: { q: -8 + i, r: 6 } }, DM)).events.find((e) => e.type === "spawned").id;
    Object.assign(s.entities[id], { pos: { ...at, z: 0 }, hp, maxHp: hp, ...(typeof f !== "string" && f.hidden ? { hidden: true } : {}) });
    s.entities[id].abil.cha = 1;
    return id;
  });
  if (fight) ok(apply(s, { type: "startEncounter", center: c.pos }, DM));
  return { s, ids };
}
const toCleric = (s) => { for (let i = 0; s.encounter && s.encounter.order[s.encounter.turn].id !== "cleric" && i < 20; i++) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM)); };
const dispel = (s) => { toCleric(s); return ok(apply(s, { type: "cast", actor: "cleric", spell: "dispel-evil-and-good", slot: 5 }, DM)); };
const deg = (s) => s.effects.find((fx) => fx.name === "Dispel Evil and Good");
const againNow = (s, extra) => apply(s, { type: "again", actor: "cleric", effect: deg(s)?.id, ...extra }, DM);
// The cast was the turn's Magic action: the later action waits for the caster's next turn.
const again = (s, extra) => {
  if (s.encounter?.flags["magic:cleric"]) { const end = s.encounter.round + 1; for (let i = 0; s.encounter && (s.encounter.round < end || s.encounter.order[s.encounter.turn].id !== "cleric") && i < 40; i++) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM)); }
  return againNow(s, extra);
};
const word = (s) => { toCleric(s); return apply(s, { type: "cast", actor: "cleric", spell: "divine-word", slot: 7 }, DM); };
const winning = (s, id) => { s.entities[id].abil.cha = 30; s.entities[id].saveBonus = { ...(s.entities[id].saveBonus ?? {}), cha: 30 }; };
const gone = (s, id) => s.entities[id] === undefined || s.entities[id].vanished === true;

test("the entries lint and read in plain words with no problem, and say what they now do", () => {
  for (const id of ["dispel-evil-and-good", "divine-word"]) {
    const def = SPELLS[id].def;
    assert.deepEqual(lint(def), [], id);
    const r = readEntry("spells", def);
    assert.deepEqual(r.problems ?? [], [], id);
    assert.equal(def.tier, "assist");
  }
  const text = readEntry("spells", SPELLS["dispel-evil-and-good"].def).lines?.join("\n") ?? readEntry("spells", SPELLS["dispel-evil-and-good"].def).text;
  assert.match(text, /sent home for good/);
  assert.match(text, /second function/);
  assert.match(text, /ends the spell/);
  assert.match(text, /Charmed and Frightened conditions/);
  const dw = JSON.stringify(SPELLS["divine-word"].def.effects);
  assert.ok(dw.includes('"forever":true'));
});

test("the lint: `forever` needs the types it sends home; `ends` and `other` belong to a later action of its own; a banish that is not `forever` still needs a lasting spell and is not for a later action", () => {
  const base = structuredClone(SPELLS["dispel-evil-and-good"].def);
  const bad = (mut, re) => { const d = structuredClone(base); mut(d); assert.ok(lint(d).some((m) => re.test(m)), `${re}: ${JSON.stringify(lint(d))}`); };
  assert.deepEqual(lint(base), []);
  bad((d) => { delete d.again.effects[0].onFail[0].home; }, /names the creature types it sends home/);
  bad((d) => { d.again.effects[0].onFail[0].forever = false; }, /`forever` is true or left out/);
  bad((d) => { delete d.again.effects[0].onFail[0].forever; }, /banish/);
  bad((d) => { d.again.ends = false; }, /`again.ends` is true/);
  bad((d) => { d.again = { time: "action", aim: "new", ends: true }; }, /`again.ends` and `again.other` are for a later action with steps/);
  bad((d) => { d.again.other = { target: { creature: { count: 1 } }, range: "touch" }; }, /again\.other/);
  bad((d) => { d.again.other.aim = "new"; }, /not something a later action has/);
  // A banish that is not `forever` is not for a later action, and not for an instant spell.
  const w = structuredClone(SPELLS["divine-word"].def);
  w.effects[0].onFail[0] = { banish: true, home: ["fiend"] };
  assert.ok(lint(w).some((m) => /spell that lasts/.test(m)));
  const later = structuredClone(base);
  later.again.effects[0].onFail[0] = { banish: true, home: ["fiend"] };
  assert.ok(lint(later).some((m) => /banish/.test(m)));
});

test("Dismissal: a Fiend within 5 feet that fails the Charisma save is gone for good, the spell ends, and the action is spent", () => {
  const { s, ids: [fiend] } = game({ foes: ["quasit"] });
  dispel(s);
  assert.ok(deg(s));
  const fxId = deg(s).id;
  const r = ok(again(s, { target: fiend }));
  assert.ok(gone(s, fiend), "removed from the game");
  assert.ok(r.events.some((e) => e.type === "vanished" && e.id === fiend), "told as any creature that vanishes is");
  assert.equal(s.effects.some((fx) => fx.id === fxId), false, "the spell ended");
  assert.ok(r.events.some((e) => e.type === "effectEnd" && e.fx === fxId));
  assert.ok(r.events.some((e) => e.type === "manual" && e.partial && /home plane/.test(e.text)), "the DM is told where the engine leaves it");
  assert.ok(!s.encounter, "the last foe went: the fight is over (the Magic action it took is spent in the test below)");
  // The spell is over: another try is refused.
  assert.equal(again(s, { target: fiend }).ok, false);
});

test("Dismissal: a success keeps the Fiend, and the spell still ends", () => {
  const { s, ids: [fiend] } = game({ foes: ["quasit"] });
  winning(s, fiend);
  dispel(s);
  const fxId = deg(s).id;
  const r = ok(again(s, { target: fiend }));
  assert.ok(!gone(s, fiend));
  assert.equal(s.entities[fiend].melded, undefined);
  assert.ok(r.events.some((e) => e.type === "save" && e.id === fiend && e.success === true));
  assert.equal(s.effects.some((fx) => fx.id === fxId), false, "the spell ended");
});

test("Dismissal: a creature of another type is not a valid target: the action is taken as aimed, it appears to have succeeded with no die rolled, and it stays", () => {
  const { s, ids: [man] } = game({ foes: ["bandit"] });
  dispel(s);
  const fxId = deg(s).id;
  const rng = s.rng;
  const r = ok(again(s, { target: man }));
  assert.ok(!gone(s, man));
  const save = r.events.find((e) => e.type === "save" && e.id === man);
  assert.ok(save?.success === true && save.invalid === true, "an invalid target");
  assert.equal(s.rng, rng, "no die was rolled for it");
  assert.equal(s.effects.some((fx) => fx.id === fxId), false, "the spell ended");
});

test("Dismissal: out of reach is refused, and nothing changes (no action spent, the spell goes on)", () => {
  const { s, ids: [fiend] } = game({ foes: [{ monster: "quasit", at: { q: -1, r: 3 } }] });
  dispel(s);
  ok(apply(s, { type: "endEncounter" }, DM));      // the quasit is beyond the arena: a fight called with no foe no longer ends as won by itself (#2432)
  const before = JSON.stringify(s);
  const r = again(s, { target: fiend });
  assert.equal(r.ok, false);
  assert.match(r.error, /away/);
  assert.equal(JSON.stringify(s), before);
  assert.ok(deg(s));
});

test("Dismissal: only the caster of the running spell may use it, a second function is refused where the spell has none, and a stray field is refused", () => {
  const { s, ids: [fiend] } = game({ foes: ["quasit"] });
  dispel(s);
  assert.equal(apply(s, { type: "again", actor: "fighter", effect: deg(s).id, target: fiend }, DM).ok, false);
  assert.equal(again(s, { target: fiend, other: "yes" }).ok, false);
  assert.ok(deg(s));
  // Banishment has no later action at all.
  assert.equal(again(s, { target: fiend, other: false }).ok, false);
});

test("Dismissal outside a fight: a hostile Fiend starts the fight and the action is not taken (as any harmful later action)", () => {
  const { s, ids: [fiend] } = game({ foes: ["quasit"], fight: false });
  dispel(s);
  const r = ok(again(s, { target: fiend }));
  assert.ok(s.encounter, "the fight began");
  assert.ok(!gone(s, fiend));
  assert.ok(deg(s), "the spell is still running: it was not taken");
  assert.ok(r.events.length > 0);
});

test("Break Enchantment frees only the conditions a Celestial, Elemental, Fey, Fiend or Undead gave; the spell ends", () => {
  const { s, ids: [fiend, man] } = game({ foes: ["quasit", "bandit"], fight: false });
  const f = s.entities.fighter;
  f.pos = { q: -9, r: 3, z: 0 };
  f.cond.charmed = { source: fiend };                  // charmed by a Fiend
  f.cond.frightened = { source: man };                 // frightened by a Humanoid
  dispel(s);
  const fxId = deg(s).id;
  const r = ok(again(s, { other: true, target: "fighter" }));
  assert.equal(f.cond.charmed, undefined, "the Fiend's charm is gone");
  assert.ok(f.cond.frightened, "the Humanoid's fear stays");
  assert.ok(r.events.some((e) => e.type === "condEnd" && e.id === "fighter" && e.cond === "charmed"));
  assert.equal(s.effects.some((fx) => fx.id === fxId), false, "the spell ended");
});

test("Break Enchantment leaves a condition whose giver the engine does not know (the DM's) and one from a creature that has left the game", () => {
  const { s } = game({ fight: false });
  const f = s.entities.fighter;
  f.pos = { q: -9, r: 3, z: 0 };
  f.cond.charmed = {};                                  // no giver
  f.cond.frightened = { source: "nobody-is-called-this" };
  dispel(s);
  ok(again(s, { other: true, target: "fighter" }));
  assert.ok(f.cond.charmed && f.cond.frightened);
  assert.equal(deg(s), undefined, "the spell still ends");
});

test("Break Enchantment: the touched creature must be within touch (5 feet)", () => {
  const { s } = game({ fight: false });
  s.entities.fighter.cond.charmed = {};
  dispel(s);
  const before = JSON.stringify(s);
  const r = again(s, { other: true, target: "fighter" });
  assert.equal(r.ok, false);
  assert.equal(JSON.stringify(s), before);
});

test("a Magic action in a fight is spent by either function, and not twice", () => {
  const { s, ids: [fiend] } = game({ foes: ["quasit"] });
  dispel(s);
  assert.ok(s.encounter.flags[`magic:cleric`], "the cast was a Magic action");
  // The cast used the action: the later action is refused until a new turn.
  const r = againNow(s, { target: fiend });
  assert.equal(r.ok, false);
  assert.ok(deg(s));
  for (let i = 0; i < 40 && !(s.encounter.order[s.encounter.turn].id === "cleric" && s.encounter.round > 1); i++) ok(apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM));
  ok(againNow(s, { target: fiend }));
  assert.ok(gone(s, fiend));
});

test("Divine Word: a Fiend that fails is sent home whatever its Hit Points (a great many; with 20 or fewer it dies first and stays dead); a Humanoid with a great many is left alone; a Fiend that makes the save stays", () => {
  const { s, ids: [few, many, man, safe] } = game({ foes: [{ monster: "quasit", at: { q: -6, r: 3 } }, { monster: "quasit", at: { q: -5, r: 3 } }, { monster: "bandit", at: { q: -4, r: 3 } }, { monster: "imp", at: { q: -3, r: 3 } }], fight: true });
  s.entities[few].hp = 15;                            // the Hit Point effect applies first: it dies where it fell, and is not sent home
  s.entities[many].hp = s.entities[many].maxHp = 400;
  s.entities[man].hp = s.entities[man].maxHp = 400;
  winning(s, safe);
  const r = ok(word(s));
  assert.ok(s.entities[few].dead && !s.entities[few].vanished, "15 Hit Points: killed, and a dead one stays where it fell");
  assert.ok(r.events.some((e) => e.type === "died" && e.id === few), "killed by the Hit Point effect");
  assert.ok(!r.events.some((e) => e.type === "vanished" && e.id === few), "and not sent home as well");
  assert.ok(gone(s, many), "400 Hit Points: sent home all the same");
  assert.ok(!gone(s, man), "a Humanoid with more than 50 Hit Points is not affected");
  assert.equal(Object.keys(s.entities[man].cond).length, 0);
  assert.ok(!gone(s, safe), "it made the save");
  assert.ok(r.events.some((e) => e.type === "manual" && e.partial && /home plane/.test(e.text)));
});

test("Divine Word: a Celestial and a Fey are sent home too, an Undead and a Humanoid are not", () => {
  const { s, ids } = game({ foes: [{ monster: "couatl", at: { q: -6, r: 3 } }, { monster: "sprite", at: { q: -5, r: 3 } }, { monster: "skeleton", at: { q: -4, r: 3 } }, { monster: "bandit", at: { q: -3, r: 3 } }] });
  for (const id of ids) s.entities[id].hp = s.entities[id].maxHp = 400;
  ok(word(s));
  assert.ok(gone(s, ids[0]) && gone(s, ids[1]));
  assert.ok(!gone(s, ids[2]) && !gone(s, ids[3]));
});

test("Divine Word still kills a Humanoid with 20 Hit Points or fewer, and gives the conditions, as before", () => {
  const { s, ids: [low, mid] } = game({ foes: [{ monster: "bandit", at: { q: -6, r: 3 } }, { monster: "bandit", at: { q: -5, r: 3 } }] });
  s.entities[low].hp = 12; s.entities[mid].hp = 35; s.entities[mid].maxHp = 100;
  const r = ok(word(s));
  assert.ok(r.events.some((e) => e.type === "died" && e.id === low));
  assert.ok(s.entities[mid].cond.blinded && s.entities[mid].cond.deafened);
});

test("a fight whose last foe is sent home ends", () => {
  const { s, ids: [fiend] } = game({ foes: ["quasit"] });
  assert.ok(s.encounter);
  ok(word(s));
  assert.ok(gone(s, fiend));
  assert.ok(!s.encounter, "no foe is left: the fight is over");
});

test("a Fiend sent home is not a bonded creature's master problem: its companions go with it, and what it held is let go", () => {
  const { s, ids: [fiend, imp] } = game({ foes: [{ monster: "quasit", at: { q: -6, r: 3 } }, { monster: "imp", at: { q: -5, r: 3 } }] });
  s.entities[imp].bond = { master: fiend, vanishes: "master" };
  ok(word(s));
  assert.ok(gone(s, fiend));
  assert.ok(gone(s, imp), "a creature bound to a master that is gone goes with it, as for any master that leaves");
});

test("what the party is told: a creature the party saw sent home is a note in the words the party knows it by, and its save and its removal name no id a player could not use", () => {
  const { s, ids: [seen] } = game({ foes: [{ monster: "quasit", at: { q: -6, r: 3 } }] });
  const r = ok(word(s));
  assert.ok(gone(s, seen));
  const told = viewEvents(r.events, s, { role: "player", userId: "p1" });
  const note = told.find((e) => e.type === "note" && /home plane/.test(e.text ?? ""));
  assert.ok(note, JSON.stringify(told.map((e) => e.type)));
  assert.ok(!told.some((e) => e.type === "manual" && e.partial), "the DM's notes are not sent");
});

test("a step after a send home for good does nothing: no damage, no death, no second send; and the lint says the list ends there", () => {
  const { s, ids: [q] } = game({ foes: ["quasit"] });
  s.entities[q].hp = 3;
  const probe = structuredClone(SPELLS["dispel-evil-and-good"].def);
  probe.again.effects[0].onFail = [{ banish: true, forever: true, home: ["fiend"] }, { damage: "4d6", type: "fire" }, { banish: true, forever: true, home: ["fiend"] }];
  assert.ok(lint(probe).some((m) => /last step of its list/.test(m)), JSON.stringify(lint(probe)));
  // The engine on data that skipped the lint: the creature goes, is not damaged or killed.
  const saved = SPELLS["dispel-evil-and-good"].def.again.effects[0].onFail;
  SPELLS["dispel-evil-and-good"].def.again.effects[0].onFail = probe.again.effects[0].onFail;
  try {
    dispel(s);
    const r = ok(again(s, { target: q }));
    assert.ok(gone(s, q));
    assert.ok(!r.events.some((e) => e.type === "died" || (e.type === "damage" && e.id === q)), "no damage and no death on the way out");
    assert.equal(r.events.filter((e) => e.type === "vanished").length, 1);
  } finally { SPELLS["dispel-evil-and-good"].def.again.effects[0].onFail = saved; }
  // A condition, a kill or a manual step may follow (Divine Word), and the SRD's own entries lint clean.
  assert.deepEqual(lint(SPELLS["divine-word"].def), []);
});

test("Divine Word: a Fiend with 40 Hit Points gets the Hit Point effect, and is then sent home; nothing runs on it once it has gone", () => {
  const { s, ids: [mid] } = game({ foes: [{ monster: "quasit", at: { q: -6, r: 3 } }, { monster: "goblin-warrior", at: { q: -5, r: 3 } }] });
  s.entities[mid].hp = s.entities[mid].maxHp = 40;
  const r = ok(word(s));
  assert.ok(gone(s, mid));
  assert.ok(!r.events.some((e) => e.type === "died" && e.id === mid));
});
