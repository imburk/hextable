// A Long Rest says who got nothing from it, and why (#1386). SRD 5.2.1, "Long Rest": "To start a Long Rest, you must have at least 1 Hit Point"; "Stabilizing a
// Character": "A Stable creature that isn't healed regains 1 Hit Point after 1d4 hours." The engine keeps both (engine/rests.js `rest`): a creature that began the rest at
// 0 Hit Points ends it on 1 and has nothing else back. Before this the only word of it was "regains 1 Hit Points"; now one `manual` note after the rest names each such
// creature and the reason, which the log shows and which makes a card in the DM's to-do tray (todo.js).
import assert from "node:assert/strict";
import { test } from "node:test";
import { derive } from "../src/derive.js";
import { apply, makeEntity } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { playerView, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const A = { str: 10, dex: 14, con: 12, int: 14, wis: 14, cha: 10 };
const wizard = (name) => ({ name, class: "wizard", level: 3, abilities: A, skills: ["arcana", "history"], spells: ["light", "mage-armor", "magic-missile"] });

// Characters in a row on open grass; the ones named are the party. Pat plays the first.
function table(names, seed = 7) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  names.forEach((name, i) => {
    const id = name.toLowerCase(), sheet = wizard(name);
    const e = makeEntity(derive(sheet).record, { id, kind: "pc", side: "party", pos: { q: i, r: 0, z: 0 }, ...(i === 0 ? { owner: "pat" } : {}) });
    e.sheet = structuredClone(sheet);
    s.entities[id] = e;
  });
  return s;
}
// Down at 0 Hit Points with everything spent: Stable, or dying (it rolls Death Saving Throws as the hours pass).
function down(e, stable) {
  Object.assign(e, { hp: 0, death: { s: 0, f: 0 }, hd: 0 });
  e.cond.unconscious = {}; e.cond.prone = {};
  if (stable) e.cond.stable = {};
  e.slots[1] = 0;
}
const said = (r) => r.events.filter((e) => e.type === "manual" && e.name === "Long Rest");

test("a Stable hero at a Long Rest ends it on 1 Hit Point with nothing else back, and the rest says who and why", () => {
  const s = table(["Pip", "Ned"]), { pip, ned } = s.entities;
  down(pip, true);
  ned.hp = 3; ned.slots[1] = 0;
  const r = ok(apply(s, { type: "rest" }, DM));
  // The rule is the SRD's and is kept.
  assert.equal(pip.hp, 1, "1 Hit Point, as a Stable creature regains after 1d4 hours");
  assert.equal(pip.slots[1], 0, "no spell slots");
  assert.equal(pip.hd, 0, "no Hit Point Dice");
  assert.equal(pip.cond.stable, undefined);
  assert.equal(ned.hp, ned.maxHp);
  assert.equal(ned.slots[1], ned.slotsMax[1]);
  // One note, after the rest's own line, that names Pip and not Ned.
  const notes = said(r);
  assert.equal(notes.length, 1);
  const m = notes[0];
  assert.equal(m.actor, null, "nothing of Pip's waits for the DM: the note has no actor");
  assert.equal(m.partial, undefined, "the party's own: players are told too");
  assert.match(m.text, /^Pip began this Long Rest at 0 Hit Points and got none of its benefits: a creature needs at least 1 Hit Point to start a Long Rest\./);
  assert.match(m.text, /Pip was Stable and regained 1 Hit Point, as a Stable creature does after 1d4 hours\./);
  assert.match(m.text, /It has no other Hit Points, spell slots, features or Hit Point Dice back\./);
  assert.match(m.text, /The DM may call another Long Rest for it/);
  assert.doesNotMatch(m.text, /Ned/);
  assert.ok(r.events.indexOf(m) > r.events.findIndex((e) => e.type === "rest"), "said after the rest's line");
  assert.ok(r.events.some((e) => e.type === "heal" && e.target === "pip" && e.amount === 1));
  // The DM's to-do tray has a card for it, with Pip under it.
  const cards = s.todo.cards.filter((c) => c.name === "Long Rest");
  assert.equal(cards.length, 1);
  assert.equal(cards[0].kind, "manual");
  assert.equal(cards[0].text, m.text);
  assert.deepEqual(cards[0].ids, ["pip"]);
  // A player is sent the line, and no card (the tray is the DM's).
  const seen = viewEvents(r.events, s, PAT).filter((e) => e.type === "manual");
  assert.deepEqual(seen, [{ type: "manual", actor: null, name: "Long Rest", text: m.text }]);
  assert.equal(playerView(s, PAT).todo, undefined);
  // The rest the note offers: Pip has a Hit Point now, so another Long Rest is one it can start.
  const again = ok(apply(s, { type: "rest", ids: ["pip"] }, DM));
  assert.equal(pip.hp, pip.maxHp);
  assert.equal(pip.slots[1], pip.slotsMax[1]);
  assert.equal(said(again).length, 0);
});

test("a rest where everybody has a Hit Point says nothing more than it did", () => {
  const s = table(["Pip", "Ned"]);
  s.entities.pip.hp = 1;
  const r = ok(apply(s, { type: "rest" }, DM));
  assert.equal(r.events.some((e) => e.type === "manual"), false);
  assert.deepEqual(s.todo?.cards ?? [], []);
  assert.equal(s.entities.pip.hp, s.entities.pip.maxHp);
});

test("two who began at 0 Hit Points are named in one note; a third who rested is not", () => {
  const s = table(["Pip", "Ned", "Ada", "Bo"]);
  for (const id of ["pip", "ned", "ada"]) down(s.entities[id], true);
  const r = ok(apply(s, { type: "rest" }, DM)), notes = said(r);
  assert.equal(notes.length, 1);
  assert.match(notes[0].text, /^Pip, Ned and Ada began this Long Rest at 0 Hit Points/);
  assert.match(notes[0].text, /Pip, Ned and Ada were Stable and regained 1 Hit Point/);
  assert.match(notes[0].text, /They have no other Hit Points.*for them now that they have a Hit Point\.$/);
  assert.equal(s.todo.cards.filter((c) => c.name === "Long Rest").length, 1);
  assert.deepEqual(s.todo.cards[0].ids, ["pip", "ned", "ada"]);
  const t = table(["Pip", "Ned"]);
  for (const id of ["pip", "ned"]) down(t.entities[id], true);
  assert.match(said(ok(apply(t, { type: "rest" }, DM)))[0].text, /^Pip and Ned began/);
});

test("a hero dying at the start: dead is not named; made Stable by its saves or woken by a 20 is, each with its reason", () => {
  const seen = new Set();
  for (let seed = 1; seed < 400 && seen.size < 3; seed++) {
    const s = table(["Pip", "Ned"], seed), { pip } = s.entities;
    down(pip, false);
    const r = ok(apply(s, { type: "rest" }, DM)), notes = said(r);
    const twenty = r.events.some((e) => e.type === "deathSave" && e.id === "pip" && e.roll === 20);
    if (pip.dead) {
      seen.add("dead");
      assert.equal(notes.length, 0, "its death was told; it is not told it missed the rest");
      continue;
    }
    assert.equal(pip.hp, 1);
    assert.equal(pip.slots[1], 0, "nothing of the rest");
    assert.equal(notes.length, 1);
    assert.equal(notes[0].actor, null);
    assert.match(notes[0].text, /^Pip began this Long Rest at 0 Hit Points/);
    if (twenty) { seen.add("woke"); assert.match(notes[0].text, /Pip came round on a Death Saving Throw of 20, with 1 Hit Point\./); assert.doesNotMatch(notes[0].text, /Stable/); }
    else { seen.add("stable"); assert.match(notes[0].text, /Pip was Stable and regained 1 Hit Point/); }
  }
  assert.deepEqual([...seen].sort(), ["dead", "stable", "woke"]);
});

test("the DM's rest of a creature that is not the party's says it to the DM alone", () => {
  const s = table(["Pip", "Ned"]);
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 } }, DM));
  const g = Object.values(s.entities).find((e) => e.side !== "party");
  Object.assign(g, { hp: 0, death: { s: 0, f: 0 } });
  g.cond.unconscious = {}; g.cond.stable = {};
  down(s.entities.pip, true);
  const r = ok(apply(s, { type: "rest", ids: ["pip", g.id] }, DM)), notes = said(r);
  assert.equal(notes.length, 2);
  const [mine, theirs] = notes;
  assert.match(mine.text, /^Pip began/); assert.doesNotMatch(mine.text, new RegExp(g.name));
  assert.equal(theirs.partial, true);
  assert.match(theirs.text, new RegExp(`^${g.name} began this Long Rest at 0 Hit Points`));
  const sent = viewEvents(r.events, s, PAT).filter((e) => e.type === "manual");
  assert.equal(sent.length, 1, "a player is sent only the party's");
  assert.equal(sent[0].text, mine.text);
  assert.equal(JSON.stringify(viewEvents(r.events, s, PAT)).includes(theirs.text), false);
});
