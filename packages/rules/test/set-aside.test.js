// The set-aside rule (#2266, DEBT T489 (1); docs/specs/prompts.md, Q6): a creature set aside in the turn order (`e.away`, not only asked for) is never asked. An instruction of `ask` reads as `never`
// and the DM, alone, is told in a `manual` what could have been used. engine/shared.js `notAsked`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { RESISTANCE } from "../src/reactions.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" }, KIM = { role: "player", userId: "kim" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "should have been refused"); if (re) assert.match(r.error, re); };
const turnOf = (s, id) => { for (let i = 0; i < 20 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
const aside = (s, id, how = "dodge") => ok(apply(s, { type: "stepAway", actor: id, how }, DM));
const react = (s, take, ctx = DM) => apply(s, { type: "react", prompt: s.pending?.n, take }, ctx);
const notes = (r, id) => r.events.filter((e) => e.type === "manual" && e.actor === id);
// What the two games may differ in: the instruction and the mark that one of them is set aside.
// The DM's to-do tray holds the note, so it is left out too.
const game = (s) => { const c = structuredClone({ ...s, timeline: null, asked: null, askedDM: null, seq: null, todo: null }); for (const e of Object.values(c.entities)) { delete e.reactions; delete e.away; } return c; };
function toNobody(s, r) {
  for (const who of [PAT, KIM]) {
    assert.deepEqual(viewEvents(r.events, s, who).filter((e) => e.type === "manual"), [], "the note is the DM's alone");
    assert.doesNotMatch(JSON.stringify(view(s, who)), /set aside, so/);
  }
}

// The wizard (Pat's) and the fighter (Kim's), a goblin (m1) beside the wizard that cannot miss.
function field({ claimed = true, seed = 7 } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (!["wizard", "fighter", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.wizard.spells.push("shield");
  if (claimed) {
    ok(apply(s, { type: "claim", entity: "wizard", user: "pat", userName: "Pat" }, PAT));
    ok(apply(s, { type: "claim", entity: "fighter", user: "kim", userName: "Kim" }, KIM));
  }
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -3, r: 0 } }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  s.entities.m1.actions.find((a) => a.id === "scimitar").effects[0].bonus = 40;
  return s;
}
const swing = (s) => { s.encounter.budget.action = 1; return apply(s, { type: "act", actor: "m1", action: "scimitar", target: "wizard" }, DM); };
function shield({ set = "ask", how = null, claimed = true, seed = 7 } = {}) {
  const s = field({ claimed, seed });
  if (set) s.entities.wizard.reactions = { shield: set };
  fight(s);
  if (how) aside(s, "wizard", how);
  turnOf(s, "m1");
  // A total that Shield would turn: where it would not, a set-aside hero's hit makes no note (#2271). A swing on a copy tells the die.
  if (how) {
    const probe = structuredClone(s);
    const seen = ok(swing(probe)).events.find((e) => e.type === "attack");
    s.entities.m1.actions.find((a) => a.id === "scimitar").effects[0].bonus = seen.ac - seen.nat + 1;
  }
  return s;
}

test("a reaction: a set-aside creature is not asked, whatever the table does with its turns, and the DM alone is told what it could have used", () => {
  for (const how of ["dodge", "hold", "standIn"]) for (const claimed of [true, false]) for (const set of ["ask", null]) {
    if (!claimed && !set) continue;                        // a hero nobody claimed is asked only where `ask` is set
    const s = shield({ set, how, claimed });
    const r = ok(swing(s));
    const where = `${how}, claimed: ${claimed}, set: ${set}`;
    assert.equal(s.pending, undefined, where);
    assert.equal(r.events.some((e) => e.type === "reactionAsked" || e.type === "reaction"), false, where);
    assert.equal(notes(r, "wizard").length, 1, where);
    assert.equal(notes(r, "wizard")[0].partial, true);
    assert.equal(notes(r, "wizard")[0].name, "Shield");
    assert.match(notes(r, "wizard")[0].text, /set aside/);
    assert.equal(s.entities.wizard.slots[1], 2, "no slot spent");
    assert.equal(s.entities.wizard.reactionUsed, false);
    toNobody(s, r);
  }
});

test("a reaction: `ask` reads as `never` (the same game), and `always` is still taken", () => {
  for (const seed of [1, 2, 3]) {
    const a = shield({ set: "ask", how: "dodge", seed }), n = shield({ set: "never", how: "dodge", seed });
    ok(swing(a)); ok(swing(n));
    assert.deepEqual(game(a), game(n), `seed ${seed}`);
  }
  const s = shield({ set: "always", how: "dodge" });
  const r = ok(swing(s));
  assert.ok(r.events.some((e) => e.type === "reaction" && e.id === "wizard"));
  assert.deepEqual(notes(r, "wizard"), []);
});

test("a break that was only asked for: the player is still asked", () => {
  const s = field();
  s.settings.breaks = "ask";
  s.entities.wizard.reactions = { shield: "ask" };
  fight(s);
  ok(apply(s, { type: "stepAway", actor: "wizard" }, PAT));
  assert.equal(s.entities.wizard.away.asked, true);
  turnOf(s, "m1");
  const r = ok(swing(s));
  assert.equal(r.events[0].type, "reactionAsked");
  assert.equal(r.events[0].to, "pat");
});

test("a question already waiting: it cannot be set aside under it; the DM answers, then sets it aside", () => {
  const s = shield();
  ok(swing(s));
  const before = JSON.stringify(s);
  no(apply(s, { type: "stepAway", actor: "wizard", how: "dodge" }, DM), /waiting/);
  no(apply(s, { type: "stepAway", actor: "wizard" }, PAT), /waiting/);
  assert.equal(JSON.stringify(s), before);
  ok(react(s, null));
  aside(s, "wizard");
  assert.equal(s.pending, undefined);
});

test("a game saved with a set-aside creature's question waiting (from before the rule) is answered as it was asked", () => {
  for (const take of ["shield", null]) {
    const s = shield(), t = shield();
    ok(swing(s)); ok(swing(t));
    const saved = JSON.parse(JSON.stringify(t));
    saved.entities.wizard.away = { how: "dodge", by: "dm" };
    const a = ok(react(s, take, PAT)), b = ok(react(saved, take));
    assert.equal(saved.pending, undefined, "not asked again");
    assert.deepEqual(b.events.filter((e) => e.type !== "reactionAnswered"), a.events.filter((e) => e.type !== "reactionAnswered"), `take: ${take}`);
    assert.deepEqual(game(saved), game(s));
  }
});

test("skipping a set-aside creature takes no other creature's answer: the one still at the table is asked once, and its answer is its own", () => {
  for (const [out, stays] of [["wizard", "fighter"], ["fighter", "wizard"]]) {
    const s = field();
    ok(apply(s, { type: "place", actor: "fighter", to: { q: 1, r: 1 } }, DM));
    for (const id of [out, stays]) s.entities[id].reactions = { "opportunity-attack": "ask", shield: "never" };
    fight(s);
    aside(s, out);
    turnOf(s, "m1");
    const r = ok(apply(s, { type: "move", actor: "m1", to: { q: 4, r: -1 } }, DM));
    assert.equal(s.pending?.ask.reactor, stays, `${out} is set aside`);
    const done = ok(react(s, "opportunity-attack"));
    assert.equal(s.pending, undefined, "asked once");
    assert.ok(done.events.some((e) => e.type === "attack" && e.actor === stays));
    assert.equal(done.events.some((e) => e.type === "attack" && e.actor === out), false);
    assert.equal(notes(done, out).length, 1, "one note, in the run that stands");
    assert.equal(notes(r, out).length, 0, "the run that stopped to ask left nothing");
    toNobody(s, done);
  }
});

test("undo and redo of a fight with a set-aside creature are exact", () => {
  const s = shield({ how: "dodge" }), h = createHistory(), start = JSON.stringify(s);
  s.encounter.budget.action = 1;
  const before = mark(s), action = { type: "act", actor: "m1", action: "scimitar", target: "wizard" };
  const r = ok(apply(s, action, DM));
  h.record(before, s, describeStep(action, r.events, before, s));
  const end = JSON.stringify(s);
  assert.ok(h.undo(s));
  assert.equal(JSON.stringify(s.entities), JSON.stringify(JSON.parse(start).entities));
  assert.ok(h.redo(s));
  assert.equal(JSON.stringify(s), end);
});

// ---------- hit choices ----------

const monk = { name: "Lo", class: "monk", level: 5, subclass: "open-hand", abilities: { str: 10, dex: 16, con: 14, int: 10, wis: 16, cha: 8 }, skills: ["acrobatics", "insight"], weapons: ["quarterstaff"] };
function striker() {
  const s = field();
  s.entities.hero = makeEntity(derive(monk).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: "pat" });
  s.entities.hero.sheet = structuredClone(monk);
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -4, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "hero", to: { q: 0, r: 0 } }, DM));
  Object.assign(s.entities.m1, { ac: 1, hp: 500, maxHp: 500 });
  fight(s);
  return s;
}

test("a hit choice: a set-aside creature's Opportunity Attack hits and it is not asked about Stunning Strike", () => {
  const s = striker();
  aside(s, "hero");
  turnOf(s, "m1");
  const focus = s.entities.hero.uses["monks-focus"];
  const r = ok(apply(s, { type: "move", actor: "m1", to: { q: 4, r: -1 } }, DM));
  assert.ok(r.events.some((e) => e.type === "attack" && e.actor === "hero" && e.hit), "the Opportunity Attack (always) is still made");
  assert.equal(s.pending, undefined);
  assert.equal(s.entities.hero.uses["monks-focus"], focus);
  const n = notes(r, "hero").filter((e) => e.name === "Stunning Strike");
  assert.equal(n.length, 1);
  assert.equal(n[0].partial, true);
  assert.match(n[0].text, /set aside/);
  assert.doesNotMatch(n[0].text, /played by the engine/);
  toNobody(s, r);
});

test("a hit choice already waiting (saved before the rule) is still answered", () => {
  const s = striker();
  turnOf(s, "hero");
  ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack: "quarterstaff" }, PAT));
  assert.equal(s.pending?.ask.trigger, "ownHit");
  s.entities.hero.away = { how: "dodge", by: "dm" };
  const focus = s.entities.hero.uses["monks-focus"];
  ok(react(s, "stunning-strike"));
  assert.equal(s.pending, undefined);
  assert.equal(s.entities.hero.uses["monks-focus"], focus - 1);
});

// ---------- Heroic Inspiration ----------

test("Heroic Inspiration: a set-aside creature keeps it and its roll, and neither a player nor the DM is asked", () => {
  for (const claimed of [true, false]) {
    const s = field({ claimed });
    ok(apply(s, { type: "inspire", actor: "fighter", on: true }, DM));
    fight(s);
    if (s.pending) ok(react(s, null));                     // Initiative asks a creature still at the table
    ok(apply(s, { type: "reactions", actor: "fighter", set: { "heroic-inspiration": "ask" } }, DM));
    aside(s, "fighter");
    const r = ok(apply(s, { type: "save", who: "fighter", ability: "dex", dc: 40 }, DM));
    assert.equal(s.pending, undefined, `claimed: ${claimed}`);
    assert.equal(s.entities.fighter.inspired, true);
    const n = notes(r, "fighter").filter((e) => e.name === "Heroic Inspiration");
    assert.equal(n.length, 1);
    assert.equal(n[0].partial, true);
    assert.match(n[0].text, /set aside/);
    toNobody(s, r);
  }
});

// ---------- the light of Conjure Celestial ----------

test("the caster's light: a set-aside caster is not asked, the light falls by side and the DM is told", () => {
  const s = field();
  delete s.entities.wizard;
  const cleric = newGame(7).entities.cleric;
  s.entities.cleric = Object.assign(cleric, { owner: "pat", ownerName: "Pat", slots: { 7: 3 }, slotsMax: { 7: 3 }, hp: 200, maxHp: 400 });
  cleric.spells.push("conjure-celestial");
  ok(apply(s, { type: "place", actor: "cleric", to: { q: -3, r: 1 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 6, r: 0 } }, DM));
  fight(s); turnOf(s, "cleric");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "conjure-celestial", slot: 7, hex: { q: 3, r: 0 } }, PAT));
  aside(s, "cleric");
  turnOf(s, "m1");
  ok(apply(s, { type: "place", actor: "m1", to: { q: 3, r: 0 } }, DM));
  const r = ok(apply(s, { type: "endTurn", actor: "m1" }, DM));
  assert.equal(s.pending, undefined);
  assert.equal(r.events.some((e) => e.type === "reactionAsked"), false);
  const z = r.events.find((e) => e.type === "zone" && e.id === "m1");
  assert.equal(z?.chosen, "side", JSON.stringify(r.events.map((e) => e.type)));
  assert.equal(notes(r, "cleric").length, 1);
  assert.equal(notes(r, "cleric")[0].partial, true);
  toNobody(s, r);
});

// ---------- Legendary Resistance ----------

test("Legendary Resistance is still asked of the DM, with heroes set aside and for a legendary creature the DM set aside", () => {
  const s = field();
  ok(apply(s, { type: "spawn", monster: "adult-green-dragon", at: { q: 4, r: 2 }, name: "Verdigris" }, DM));
  const d = Object.values(s.entities).find((e) => e.name === "Verdigris");
  d.saveBonus = { dex: -60 };
  ok(apply(s, { type: "reactions", actor: d.id, set: { [RESISTANCE]: "ask" } }, DM));
  fight(s);
  aside(s, "wizard");
  aside(s, d.id, "hold");
  const r = ok(apply(s, { type: "save", who: d.id, ability: "dex", dc: 20 }, DM));
  assert.equal(r.events[0].type, "reactionAsked");
  assert.equal(r.events[0].to, null);
  assert.deepEqual(s.pending.ask.options.map((o) => o.reaction), [RESISTANCE]);
  ok(react(s, RESISTANCE));
});
