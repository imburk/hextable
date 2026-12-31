// Another creature's roll (docs/specs/prompts.md, "What each viewer is sent", point 3; stage P5, #2347): whether a party creature is asked about a roll must not hang on anything hidden.
// A fight in the dark under the `light` rule, a party with no Darkvision. Pat's Lore bard, with Cutting Words set to ask (its default), stands within 60 feet of two goblins the party does
// not know of, "Ghost" and "Ghoul". The DM has Ghost attack Ghoul. In the hidden world the attack hits, which is the moment Cutting Words answers; in the plain one it misses. The bard is
// asked in neither (Cutting Words needs a creature its bard sees, and a party creature sees none its party does not know of: engine/encounter.js `seesFor`), and Pat and Sam are sent the same bytes.
// It fails with the sight rule taken out of `reactToRolled` (engine/rolls.js).
import assert from "node:assert/strict";
import { test } from "node:test";
import { derive } from "../../rules/src/derive.js";
import { current, makeEntity } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const bard = { name: "Zaa", class: "bard", level: 5, subclass: "lore", abilities: { str: 10, dex: 14, con: 12, int: 10, wis: 10, cha: 18 },
  skills: ["performance", "persuasion", "insight", "history", "arcana", "deception"], expertise: ["performance", "persuasion"], weapons: ["dagger"], spells: ["vicious-mockery"] };
const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const scimitar = (e) => e.actions.find((a) => a.id === "scimitar").effects[0];

for (const setting of ["ask", "askDamage"]) test(`rolled (twin): a creature the party does not know of hits another within 60 feet of a bard with Cutting Words set to ${setting}; sent the same as where it misses`, () => {
  const { hidden } = twin({ players: ["Pat", "Sam"],
    setup(w) {
      const s = w.state, lv = s.map.levels[0];
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
      s.map.walls = []; s.map.objects = [];
      w.must({ type: "setting", key: "autoEngage", value: false });
      w.must({ type: "setting", key: "sight", value: "light" });
      s.entities.zaa = makeEntity(derive(bard).record, { id: "zaa", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
      Object.assign(s.entities.zaa, { owner: w.ids.Pat, ownerName: "Pat", reactions: { "cutting-words": setting } });
      lv.light = "dark";
      for (const e of Object.values(s.entities)) { e.senses = {}; delete e.light; }
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost" });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Ghoul" });
      for (const n of ["Ghost", "Ghoul"]) Object.assign(byName(w, n), { hp: 500, maxHp: 500, side: n === "Ghoul" ? "beasts" : "foe" });
      scimitar(byName(w, "Ghost")).bonus = -40;
      w.putIn();
      w.must({ type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
      for (let i = 0; i < 20 && current(s) !== byName(w, "Ghost").id; i++) w.must({ type: "endTurn", actor: current(s) });
      assert.equal(current(s), byName(w, "Ghost").id);
      assert.ok(unknown(s, byName(w, "Ghost")) && unknown(s, byName(w, "Ghoul")), "the party knows of neither");
    },
    steps: [
      { by: "dm", act: (w) => ({ type: "act", actor: byName(w, "Ghost").id, action: "scimitar", target: byName(w, "Ghoul").id }) },
      (w) => assert.equal(w.state.pending, undefined, "nobody is asked"),
      { by: "Pat", send: { type: "sync" } },
    ] },
  (w) => { scimitar(byName(w, "Ghost")).bonus = 40; });
  assert.ok(/"type":"attack"[^}]*"hit":true/.test(JSON.stringify(hidden.raw.dm)), "the hidden case happened: Ghost's attack hit, within 60 feet of the bard");
  assert.equal(hidden.w.state.entities.zaa.reactionUsed, false);
  assert.equal(hidden.w.state.entities.zaa.uses["bardic-inspiration"], 4);
  for (const who of ["Pat", "Sam"]) { const raw = JSON.stringify(hidden.raw[who]); for (const bad of ["Ghost", "Ghoul", "reactionAsked", "\"waiting\":true", "\"trigger\":\"rolled\""]) assert.ok(!raw.includes(bad), `${who} was sent ${bad}`); }
});

// The same for the roll's target: a goblin the party sees ("Seen") attacks a creature hiding from the party ("Ghost"), a hit in the hidden world and a miss in the plain one.
test("rolled (twin): a creature the party sees hits one the party does not know of; sent the same as where it misses", () => {
  const { hidden } = twin({ players: ["Pat", "Sam"],
    setup(w) {
      const s = w.state, lv = s.map.levels[0];
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
      s.map.walls = []; s.map.objects = [];
      w.must({ type: "setting", key: "autoEngage", value: false });
      s.entities.zaa = makeEntity(derive(bard).record, { id: "zaa", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
      Object.assign(s.entities.zaa, { owner: w.ids.Pat, ownerName: "Pat" });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Seen" });
      Object.assign(byName(w, "Seen"), { hp: 500, maxHp: 500 });
      scimitar(byName(w, "Seen")).bonus = -40;
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Ghost", hidden: true });
      // `hiding`, not the DM's `hidden`: a fight starting reveals a hidden creature that stands in its arena, and nobody outside it can be attacked.
      Object.assign(byName(w, "Ghost"), { hp: 500, maxHp: 500, side: "beasts", hiding: { dc: 40 } });
      delete byName(w, "Ghost").hidden;
      w.putIn();
      w.must({ type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
      for (let i = 0; i < 20 && current(s) !== byName(w, "Seen").id; i++) w.must({ type: "endTurn", actor: current(s) });
      assert.equal(current(s), byName(w, "Seen").id);
      assert.ok(!unknown(s, byName(w, "Seen")) && unknown(s, byName(w, "Ghost")), "the party knows of the attacker and not of the target");
    },
    steps: [
      { by: "dm", act: (w) => ({ type: "act", actor: byName(w, "Seen").id, action: "scimitar", target: byName(w, "Ghost").id }) },
      (w) => assert.equal(w.state.pending, undefined, "nobody is asked"),
      { by: "Pat", send: { type: "sync" } },
    ] },
  (w) => { scimitar(byName(w, "Seen")).bonus = 40; });
  assert.ok(/"type":"attack"[^}]*"hit":true/.test(JSON.stringify(hidden.raw.dm)), "the hidden case happened: the attack hit, within 60 feet of the bard");
  assert.equal(hidden.w.state.entities.zaa.reactionUsed, false);
  assert.equal(hidden.w.state.entities.zaa.uses["bardic-inspiration"], 4);
  for (const who of ["Pat", "Sam"]) { const raw = JSON.stringify(hidden.raw[who]); for (const bad of ["Ghost", "reactionAsked", "\"waiting\":true", "\"trigger\":\"rolled\""]) assert.ok(!raw.includes(bad), `${who} was sent ${bad}`); }
});

// A check (#2363): the Ghost, whom the party does not know of, tries to get out of a grapple within 60 feet of the bard. It gets out in the hidden world and fails in the plain one; nobody is asked in either.
test("rolled (twin): a creature the party does not know of makes a check that succeeds within 60 feet of the bard; sent the same as where it fails", () => {
  const escape = (dc) => (w) => { byName(w, "Ghost").cond.grappled = { holds: [{ by: byName(w, "Ghoul").id, escape: dc }] }; };
  const { hidden } = twin({ players: ["Pat", "Sam"],
    setup(w) {
      const s = w.state, lv = s.map.levels[0];
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
      s.map.walls = []; s.map.objects = [];
      w.must({ type: "setting", key: "autoEngage", value: false });
      w.must({ type: "setting", key: "sight", value: "light" });
      s.entities.zaa = makeEntity(derive(bard).record, { id: "zaa", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
      Object.assign(s.entities.zaa, { owner: w.ids.Pat, ownerName: "Pat" });
      lv.light = "dark";
      for (const e of Object.values(s.entities)) { e.senses = {}; delete e.light; }
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost" });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Ghoul" });
      for (const n of ["Ghost", "Ghoul"]) Object.assign(byName(w, n), { hp: 500, maxHp: 500, side: n === "Ghoul" ? "beasts" : "foe" });
      w.must({ type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
      for (let i = 0; i < 20 && current(s) !== byName(w, "Ghost").id; i++) w.must({ type: "endTurn", actor: current(s) });
      assert.equal(current(s), byName(w, "Ghost").id);
      escape(30)(w);
      assert.ok(unknown(s, byName(w, "Ghost")), "the party does not know of it");
    },
    steps: [
      { by: "dm", act: (w) => ({ type: "escape", actor: byName(w, "Ghost").id }) },
      (w) => assert.equal(w.state.pending, undefined, "nobody is asked"),
      { by: "Pat", send: { type: "sync" } },
    ] },
  escape(1));
  assert.ok(/"escape":"[^"]+","dc":1,"success":true/.test(JSON.stringify(hidden.raw.dm)), "the hidden case happened: the check succeeded");
  assert.equal(hidden.w.state.entities.zaa.uses["bardic-inspiration"], 4);
  for (const who of ["Pat", "Sam"]) { const raw = JSON.stringify(hidden.raw[who]); for (const bad of ["Ghost", "Ghoul", "reactionAsked", "\"waiting\":true", "\"trigger\":\"rolled\""]) assert.ok(!raw.includes(bad), `${who} was sent ${bad}`); }
});

// Boon of Fate (#2363) has no sight rule and answers a success or a failure: its holder is asked about no roll of a creature the party does not know of; the DM alone is told.
const BOON = { id: "boon-of-fate", name: "Boon of Fate", reaction: { on: "rolled", of: ["attack", "check", "save"], when: "either", within: 60, dice: "2d4", free: true, once: true, cost: "boon-of-fate" }, uses: { max: 1, recharge: "short", initiative: true } };
test("rolled (twin): a holder of Boon of Fate beside a creature the party does not know of that makes a check; sent the same pass or fail", () => {
  const escape = (dc) => (w) => { byName(w, "Ghost").cond.grappled = { holds: [{ by: byName(w, "Ghoul").id, escape: dc }] }; };
  const { hidden } = twin({ players: ["Pat", "Sam"],
    setup(w) {
      const s = w.state, lv = s.map.levels[0];
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
      s.map.walls = []; s.map.objects = [];
      w.must({ type: "setting", key: "autoEngage", value: false });
      w.must({ type: "setting", key: "sight", value: "light" });
      s.entities.zaa = makeEntity(derive(bard).record, { id: "zaa", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
      Object.assign(s.entities.zaa, { owner: w.ids.Pat, ownerName: "Pat", reactions: { "cutting-words": "never" } });
      s.entities.zaa.feats.push(structuredClone(BOON)); s.entities.zaa.uses["boon-of-fate"] = 1;
      lv.light = "dark";
      for (const e of Object.values(s.entities)) { e.senses = {}; delete e.light; }
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost" });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Ghoul" });
      for (const n of ["Ghost", "Ghoul"]) Object.assign(byName(w, n), { hp: 500, maxHp: 500, side: n === "Ghoul" ? "beasts" : "foe" });
      w.must({ type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
      // The bard's own Initiative may ask it: the holder lets that stand, so that its use is there for the roll under test.
      for (let i = 0; i < 20 && current(s) !== byName(w, "Ghost").id; i++) w.must({ type: "endTurn", actor: current(s) });
      assert.equal(current(s), byName(w, "Ghost").id);
      escape(30)(w);
    },
    steps: [
      { by: "dm", act: (w) => ({ type: "escape", actor: byName(w, "Ghost").id }) },
      (w) => assert.equal(w.state.pending, undefined, "nobody is asked"),
      { by: "Pat", send: { type: "sync" } },
    ] },
  escape(1));
  assert.ok(JSON.stringify(hidden.raw.dm).includes("could answer") || JSON.stringify(hidden.raw.dm).includes("Nobody was asked"), "the DM is told");
  assert.equal(hidden.w.state.entities.zaa.uses["boon-of-fate"], 1);
  for (const who of ["Pat", "Sam"]) { const raw = JSON.stringify(hidden.raw[who]); for (const bad of ["Ghost", "Ghoul", "Boon of Fate made", "reactionAsked", "\"trigger\":\"rolled\""]) assert.ok(!raw.includes(bad), `${who} was sent ${bad}`); }
});

// A damage roll's question names no target from a spell: Chain Lightning at Sam's hero, and in the hidden world at a creature the party does not know of too, which makes the roll one
// shared by both. Pat's bard (askDamage) is sent the same question. The script stops at the question.
test("rolled (twin): a foe's spell at a hero and at a creature the party does not know of too: the damage question is the same", () => {
  const { hidden } = twin({ players: ["Pat", "Sam"],
    setup(w) {
      const s = w.state, lv = s.map.levels[0];
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
      s.map.walls = []; s.map.objects = [];
      w.must({ type: "setting", key: "autoEngage", value: false });
      s.entities.zaa = makeEntity(derive(bard).record, { id: "zaa", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
      Object.assign(s.entities.zaa, { owner: w.ids.Pat, ownerName: "Pat", reactions: { "cutting-words": "askDamage" } });
      s.entities.sam = makeEntity(derive({ ...bard, name: "Yo" }).record, { id: "sam", kind: "pc", side: "party", pos: { q: 1, r: 1, z: 0 } });
      Object.assign(s.entities.sam, { owner: w.ids.Sam, ownerName: "Sam", reactions: { "cutting-words": "never" }, hp: 500, maxHp: 500 });
      s.entities.mage = makeEntity(derive({ name: "Mage", class: "wizard", level: 11, abilities: { str: 10, dex: 14, con: 12, int: 18, wis: 10, cha: 10 }, spells: ["chain-lightning"] }).record, { id: "mage", kind: "pc", side: "foe", pos: { q: 5, r: 0, z: 0 } });
      w.must({ type: "startEncounter", center: { q: 2, r: 0 }, radius: 8 });
      for (let i = 0; i < 20 && current(s) !== "mage"; i++) w.must({ type: "endTurn", actor: current(s) });
      assert.equal(current(s), "mage");
    },
    steps: [
      { by: "dm", act: (w) => ({ type: "cast", actor: "mage", spell: "chain-lightning", targets: ["sam", ...(w.state.entities.ghost ? ["ghost"] : [])] }) },
      (w) => assert.equal(w.state.pending?.ask.roll, "damage"),
      { by: "Pat", send: { type: "sync" } },
    ] },
  (w) => {
    const s = w.state;
    s.entities.ghost = { ...structuredClone(s.entities.mage), id: "ghost", name: "Ghost", side: "beasts", hiding: { dc: 40 }, pos: { q: 6, r: 0, z: 0 }, hp: 500, maxHp: 500 };
    s.encounter.order.push({ ...structuredClone(s.encounter.order.at(-1)), id: "ghost" });
    assert.ok(unknown(s, s.entities.ghost), "the party does not know of it");
  });
  assert.ok(JSON.stringify(hidden.raw.Pat).includes('"roll":"damage"'), "Pat was asked");
});
