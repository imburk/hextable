// Mage Armor on a monster (#1536; docs/specs/rules-expansion.md, "Build notes: Light on an object and Mage Armor on a monster").
// SRD 5.2.1, Mage Armor: "You touch a willing creature who isn't wearing armor. Until the spell ends, the target's base AC becomes 13 plus its Dexterity modifier." The SRD's Mage (AC 15) and
// Archmage (AC 17) list "Mage Armor (included in AC)" among their at-will spells, and print no Armor Class without it. So: a block says which spells its Armor Class already counts
// (`inAc` on its casting trait), such a spell cast on the creature changes nothing and the DM alone is told; any other monster keeps the `manual` note it had (the engine does not know what it wears or
// how its number is made, and no SRD block says).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { acNow, acOf } from "../src/engine/rolls.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { newGame } from "../src/scenario.js";
import { playerView } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const json = (x) => JSON.stringify(x);

// An open field with the valley's wizard and the monsters named, in a row.
function table(monsters) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: 0 }, owner: "ana", slots: { 1: 4 }, slotsMax: { 1: 4 } });
  s.entities.wizard.spells.push("mage-armor");
  const ids = monsters.map((m, i) => ok(apply(s, { type: "spawn", monster: m, at: { q: i + 1, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id);
  return { s, ids };
}
const armor = (s, actor, target) => apply(s, { type: "cast", actor, spell: "mage-armor", target }, DM);
// What is handed to the DM beyond the assist tier's standing note.
const manuals = (r) => r.events.filter((e) => e.type === "manual" && e.text !== SPELLS["mage-armor"].def.text);

test("the data: the Mage and the Archmage say their Armor Class counts Mage Armor, with the SRD's numbers; no other SRD block does", () => {
  const { mage, archmage } = CONTENT.monsters;
  const inAc = (m) => m.traits.flatMap((t) => t.cast?.inAc ?? []);
  assert.deepEqual(inAc(mage), ["mage-armor"]);
  assert.deepEqual(inAc(archmage), ["mage-armor"]);
  assert.equal(mage.ac, 15, "SRD 5.2.1: Mage, AC 15");
  assert.equal(archmage.ac, 17, "SRD 5.2.1: Archmage, AC 17");
  assert.deepEqual(Object.values(CONTENT.monsters).filter((m) => inAc(m).length && m.source === "SRD 5.2.1").map((m) => m.id).sort(), ["archmage", "mage"]);
  for (const m of [mage, archmage]) assert.ok(m.traits.some((t) => t.cast?.groups.some((g) => g.atWill === true && g.spells.includes("mage-armor"))), `${m.id} casts it at will`);
  assert.equal(SPELLS["mage-armor"].def.tier, "assist");
});

test("the linter and the reader: `inAc` on a casting trait is a short list of spells the trait itself casts", () => {
  const base = { ...structuredClone(CONTENT.monsters.mage), id: "hb-t-mage", name: "T mage", source: "homebrew:t", checked: false };
  const lint = (inAc) => { const m = structuredClone(base), c = m.traits.find((t) => t.cast).cast; if (inAc === undefined) delete c.inAc; else c.inAc = inAc; return lintEntry("monsters", m, { pack: "t" }); };
  assert.deepEqual(lint(["mage-armor"]), []);
  assert.deepEqual(lint(undefined), []);
  assert.ok(lint("mage-armor").some((m) => /inAc/.test(m)));
  assert.ok(lint([]).some((m) => /inAc/.test(m)));
  assert.ok(lint(["mage-armor", "mage-armor"]).some((m) => /inAc/.test(m)));
  assert.ok(lint(["shield"]).some((m) => /own groups/.test(m)), "a spell the trait does not cast");
  const text = json(readEntry("monsters", structuredClone(CONTENT.monsters.mage)));
  assert.ok(/Its Armor Class already counts/.test(text) && /the DM sets the number/.test(text), "the reader says what the key does");
});

test("a monster whose block counts Mage Armor: casting it changes nothing, whoever casts it, and the DM alone is told once", () => {
  for (const m of ["mage", "archmage"]) {
    const { s, ids: [id] } = table([m]);
    const e = s.entities[id], ac = CONTENT.monsters[m].ac;
    e.reactions = { counterspell: "never" };      // the Archmage's Counterspell starts at spells of level 1 or higher (#1594) and would counter the wizard's Mage Armor; this test is about Mage Armor
    assert.equal(acOf(s, e), ac);
    for (const caster of [id, "wizard"]) {
      const r = ok(armor(s, caster, id));
      assert.equal(e.ac, ac);
      assert.deepEqual(acNow(s, e), { ac, why: [] }, "the number stands, and nothing is named as changing it");
      const told = manuals(r);
      assert.equal(told.length, 1);
      assert.match(told[0].text, /already counts Mage Armor/);
      assert.equal(told[0].partial, true);
      assert.equal(told[0].waits, undefined, "nothing waits for the DM");
      assert.ok(!(s.effects ?? []).some((fx) => fx.parts.some((p) => p.modifier?.op === "baseAc")), "no modifier is put on it");
    }
    const v = playerView(s, "ana");
    assert.ok(!json(v).includes("already counts"), "players are not told what the block counts");
  }
});

test("any other monster keeps the honest note: the engine does not know what it wears or how its number is made", () => {
  const { s, ids: [gob] } = table(["goblin-warrior"]);
  const e = s.entities[gob], ac = e.ac;
  const r = ok(armor(s, "wizard", gob));
  assert.equal(acOf(s, e), ac);
  const told = manuals(r);
  assert.equal(told.length, 1);
  assert.match(told[0].text, /is not a built character/);
  assert.equal(told[0].waits, true);
});

test("a monster that counts Mage Armor, in another form, is judged by the form: the DM's", () => {
  const { s, ids: [id] } = table(["mage"]);
  const e = s.entities[id];
  e.form = { block: "wolf" };
  e.reactions = { counterspell: "never" };   // the Mage's Protective Magic (#1598) would counter the level 1 spell before the note; this test is about the note
  const r = ok(armor(s, "wizard", id));
  assert.match(manuals(r)[0].text, /is in a form/);
});

test("undo, redo and a replay give the same game", () => {
  const { s, ids: [id] } = table(["archmage"]);
  const acts = [{ type: "cast", actor: id, spell: "mage-armor", target: id }, { type: "cast", actor: "wizard", spell: "mage-armor", target: id }];
  const start = json(s), h = createHistory(), states = [start];
  for (const a of acts) { const b = mark(s), r = ok(apply(s, a, DM)); h.record(b, s, describeStep(a, r.events, b, s)); states.push(json(s)); }
  const end = json(s);
  for (let n = acts.length - 1; n >= 0; n--) { h.undo(s); assert.equal(json(s), states[n], `undo ${n}`); }
  for (let n = 0; n < acts.length; n++) h.redo(s);
  assert.equal(json(s), end, "redo");
  const again = JSON.parse(start);
  for (const a of acts) ok(apply(again, a, DM));
  assert.equal(json(again), end, "replay");
});
