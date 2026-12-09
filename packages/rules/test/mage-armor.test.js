// Mage Armor on a built character in armor (#1564; DEBT T300 (10); docs/specs/rules-expansion.md, "Build notes: Mage Armor on a creature in armor").
// SRD 5.2.1, Mage Armor: "You touch a willing creature who isn't wearing armor." A built character the engine knows to wear armour is not a valid target: the cast is refused before
// anything is spent. A creature whose armour the engine does not know (a monster, a hand-typed creature, one in a form) keeps the DM's note. A player is refused only for a creature whose
// armour the player is sent (the party's own); for any other creature the cast is made as for any creature, so a refusal never tells more than the view holds.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { derive } from "../src/derive.js";
import { apply, makeEntity } from "../src/engine.js";
import { acOf } from "../src/engine/rolls.js";
import { newGame } from "../src/scenario.js";
import { view } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const ANA = { role: "player", userId: "ana" };
const json = (x) => JSON.stringify(x);
const A = { str: 10, dex: 16, con: 12, int: 16, wis: 14, cha: 10 };
const wizard = (more = {}) => ({ name: "Vex", class: "wizard", level: 1, abilities: A, skills: ["arcana", "history"], spells: ["light", "mage-armor"], ...more });
const cleric = (more = {}) => ({ name: "Orsk", class: "cleric", level: 1, abilities: { ...A, wis: 16 }, skills: ["medicine", "religion"], choices: { "divine-order": "protector" }, spells: ["spare-the-dying"], ...more });

// Built characters in a row, 5 feet apart, on open grass. `side` per id: the party unless named otherwise. Vex is Ana's.
function table(sheets, sides = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  Object.entries(sheets).forEach(([id, sheet], i) => {
    const e = makeEntity(derive(sheet).record, { id, kind: "pc", side: sides[id] ?? "party", pos: { q: i, r: 0, z: 0 } });
    e.sheet = structuredClone(sheet);
    if (id === "vex") e.owner = "ana";
    s.entities[id] = e;
  });
  return s;
}
const cast = (s, actor, target, who = DM) => apply(s, { type: "cast", actor, spell: "mage-armor", target }, who);
const armoured = (id) => ({ ...cleric({ name: id }), armour: "chain-mail" });
const manuals = (r) => r.events.filter((e) => e.type === "manual" && e.text !== SPELLS["mage-armor"].def.text);

test("the data: the profile marks a spell whose base AC ends on armour, and no other", () => {
  assert.equal(SPELLS["mage-armor"].noArmour, true);
  assert.deepEqual(Object.values(SPELLS).filter((sp) => sp.noArmour).map((sp) => sp.id), ["mage-armor"]);
});

test("a built character in armor is refused, by the DM and by its own player, before anything is spent", () => {
  for (const who of [DM, ANA]) {
    const s = table({ vex: wizard(), kay: armoured("Kay") });
    assert.notEqual(s.entities.kay.armour, "none");
    const before = json(s);
    const r = cast(s, "vex", "kay", who);
    assert.equal(r.ok, false);
    assert.match(r.error, /Kay is wearing armor: Mage Armor needs a willing creature who isn't/);
    assert.equal(json(s), before, "no slot, no action, no event, no effect");
    assert.equal(s.entities.vex.slots[1], 2);
  }
});

test("the caster in armor is refused too, and an unarmoured character is still given the spell", () => {
  const s = table({ vex: wizard(), pim: wizard({ name: "Pim" }) });
  Object.assign(s.entities.vex, { armour: "chain-mail", untrained: false });      // a wizard in armor it is trained in (a character with no training cannot cast at all)
  assert.ok(s.entities.vex.armour && s.entities.vex.armour !== "none");
  const r = cast(s, "vex", "vex");
  assert.equal(r.ok, false);
  assert.match(r.error, /wearing armor/);
  const own = acOf(s, s.entities.pim), ok = cast(s, "vex", "pim");
  assert.equal(ok.ok, true, ok.error);
  assert.equal(acOf(s, s.entities.pim), 13 + 3);
  assert.ok(acOf(s, s.entities.pim) > own);
});

test("a creature whose armour the engine does not know keeps the DM's note: in a form, and a creature that is not built", () => {
  const s = table({ vex: wizard(), kay: armoured("Kay") });
  s.entities.kay.form = { block: "wolf" };
  const r = cast(s, "vex", "kay");
  assert.equal(r.ok, true, r.error);
  assert.match(manuals(r)[0].text, /is in a form/);
  const t = table({ vex: wizard(), kay: armoured("Kay") });
  Object.assign(t.entities.kay, { kind: "npc", sheet: undefined });
  const u = cast(t, "vex", "kay");
  assert.equal(u.ok, true, u.error);
  assert.match(manuals(u)[0].text, /wearing armor|not a built character/);
});

test("a player is refused only where the view holds the armour: a built character of another side is cast on as for any creature, and the DM alone is told", () => {
  const s = table({ vex: wizard(), kay: armoured("Kay") }, { kay: "foe" });
  s.settings.sight = undefined;
  const seen = view(s, "ana");
  assert.ok(seen.entities.kay, "the party sees it");
  assert.equal(seen.entities.kay?.armour, undefined, "the view does not carry a foe's armour");
  const before = acOf(s, s.entities.kay);
  const r = cast(s, "vex", "kay", ANA);
  assert.equal(r.ok, true, r.error);
  assert.equal(acOf(s, s.entities.kay), before, "nothing applied");
  assert.equal(manuals(r).length, 1, "the DM is told");
  // The DM, who has the whole state, is refused.
  const t = table({ vex: wizard(), kay: armoured("Kay") }, { kay: "foe" });
  const d = cast(t, "vex", "kay");
  assert.equal(d.ok, false);
  assert.match(d.error, /wearing armor/);
});

test("a creature the party does not know of is refused to a player exactly as an id that is nothing, armoured or not", () => {
  const worlds = [armoured("Kay"), cleric({ name: "Kay" })].map((sheet) => {
    const s = table({ vex: wizard(), kay: sheet }, { kay: "foe" });
    s.entities.kay.hidden = true;
    return s;
  });
  const none = cast(table({ vex: wizard() }), "vex", "nobody", ANA);
  assert.equal(none.ok, false);
  for (const s of worlds) {
    const before = json(s);
    const r = cast(s, "vex", "kay", ANA);
    assert.equal(r.ok, false);
    assert.equal(r.error, none.error, "the same words as for a creature that is not there");
    assert.equal(json(s), before);
  }
});
