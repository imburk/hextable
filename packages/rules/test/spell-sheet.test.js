// Spells on the sheet (docs/specs/spells-on-the-sheet.md, Decision 6): `spellsAt`, when each spell was chosen, and `book`, a Wizard's spellbook. (SS1)
// The numbers are the SRD's: reference/srd52/srd52-flow.txt, "Spellbook" (17857: six level 1 spells, two more each Wizard level after 1, each of a level
// there are slots for), "Prepared Spells of Level 1+" (17872: chosen from the spellbook) and "Evocation Savant" (19440).
import assert from "node:assert/strict";
import { test } from "node:test";
import { bookRoom, classesOf, derive, validate } from "../src/derive.js";
import { migrate, VERSION } from "../src/migrate.js";
import { newGame } from "../src/scenario.js";
import { SHEETS } from "./fixtures/sheets.js";

const SCORES = { str: 10, dex: 14, con: 14, int: 16, wis: 12, cha: 10 };
const wiz = (level, more = {}) => ({ name: "Wren", class: "wizard", level, abilities: SCORES, skills: ["arcana", "history"], ...(level >= 3 ? { subclass: "evoker" } : {}), ...more });
const SIX = ["magic-missile", "alarm", "charm-person", "detect-magic", "disguise-self", "feather-fall"];
const book = (ids, at) => ids.map((id) => ({ id, ...(at ? { at } : {}) }));
const fine = (s) => assert.deepEqual(validate(s), []);
const bad = (s, re) => { const p = validate(s); assert.ok(p.some((x) => re.test(x)), `${re} among ${JSON.stringify(p)}`); };

test("a sheet with neither field is as it was: valid, and derived the same", () => {
  const s = wiz(1, { spells: ["fire-bolt", "magic-missile", "alarm"] });
  fine(s);
  assert.deepEqual(derive(s).record.spells, ["fire-bolt", "magic-missile", "alarm"]);
  assert.ok(!("spellsAt" in classesOf(s)[0]) && !("book" in classesOf(s)[0]));
  assert.ok(!derive(s).why.spells.some((x) => /Spellbook/.test(x)));
});

test("spellsAt: a level from 1 to the character's, for a spell of the list", () => {
  const s = wiz(2, { spells: ["fire-bolt", "magic-missile"] });
  fine({ ...s, spellsAt: { "fire-bolt": 1, "magic-missile": 2 } });
  fine({ ...s, spellsAt: { "fire-bolt": 1 } });                                // the other was chosen before levels were kept
  bad({ ...s, spellsAt: { "fire-bolt": 3 } }, /whole number from 1 to 2/);
  bad({ ...s, spellsAt: { "fire-bolt": 0 } }, /whole number/);
  bad({ ...s, spellsAt: { "fire-bolt": "1" } }, /whole number/);
  bad({ ...s, spellsAt: ["fire-bolt"] }, /spellsAt/);
  bad({ ...s, spellsAt: { light: 1 } }, /spellsAt names "light", which is not among its Wizard spells/);
  bad({ ...s, spellsAt: JSON.parse('{"__proto__":1}') }, /spellsAt names "__proto__"/);
});

test("spellsAt with several classes is in each class, and its levels are character levels", () => {
  const s = { name: "Wren", classes: [{ class: "wizard", level: 1, spells: ["fire-bolt"], spellsAt: { "fire-bolt": 1 } }, { class: "cleric", level: 1, spells: ["bless"], spellsAt: { bless: 2 } }],
    abilities: { ...SCORES, wis: 14 }, skills: ["arcana", "history"], choices: { "divine-order": "protector" } };
  fine(s);
  bad({ ...s, spellsAt: { "fire-bolt": 1 } }, /keeps "spellsAt" in each of its classes/);
  bad({ ...s, book: [] }, /keeps "book" in each of its classes/);
  bad({ ...s, classes: [s.classes[0], { ...s.classes[1], book: [] }] }, /A Cleric keeps no spellbook/);
});

test("spellsAt of a feat: its shape is checked; an entry left over from a spell taken off is allowed (today's client carries it along)", () => {
  const mi = (more) => ({ ...SHEETS.fighter, feats: [{ id: "magic-initiate", at: "background", list: "wizard", ability: "int", spells: ["light", "mending", "alarm"], ...more }] });
  fine(mi({ spellsAt: { light: 1, alarm: 1 } }));
  fine(mi({ spellsAt: { "fire-bolt": 1 } }));
  bad(mi({ spellsAt: { light: 21 } }), /spellsAt/);
  bad(mi({ spellsAt: "light" }), /spellsAt/);
});

test("the spellbook: six level 1 spells and two more each level after, every prepared spell in it", () => {
  fine(wiz(1, { spells: ["fire-bolt", "alarm"], book: book(SIX, 1) }));
  bad(wiz(1, { spells: ["sleep"], book: book(SIX, 1) }), /Sleep is prepared but is not in the spellbook/);
  bad(wiz(1, { book: book([...SIX, "sleep"], 1) }), /holds 6 spells, besides those copied into it; 7 are in it/);
  fine(wiz(1, { book: [...book(SIX, 1), { id: "sleep", at: 1, copied: true }] }));       // copied from a scroll: does not count
  fine(wiz(2, { book: [...book(SIX, 1), ...book(["sleep", "grease"], 2)] }));
  bad(wiz(2, { book: [...book(SIX, 1), ...book(["sleep", "grease", "jump"], 2)] }), /holds 8 spells/);
  bad(wiz(1, { book: book(["fire-bolt"]) }), /cantrip/);
  bad(wiz(1, { book: book(["bless"]) }), /not on the Wizard spell list/);
  bad(wiz(1, { book: book(["alarm", "alarm"]) }), /twice/);
  bad(wiz(1, { book: book(["alarm"], 2) }), /at \(1 to 1\)|added at \(1 to 1\)/);
  bad(wiz(1, { book: ["alarm"] }), /list of \{ id/);
  bad({ ...SHEETS.fighter, book: [] }, /A Fighter keeps no spellbook/);
});

test("a book spell is of a level there were slots for when it was added", () => {
  fine(wiz(3, { book: [{ id: "alarm", at: 1 }, { id: "blur", at: 3 }] }));
  fine(wiz(3, { book: [{ id: "blur" }] }));                                                 // no level kept: by the level now
  bad(wiz(3, { book: [{ id: "blur", at: 2 }] }), /Blur is level 2; a level 2 Wizard adds spells up to level 1/);
  bad(wiz(3, { book: [{ id: "fireball" }] }), /Fireball is level 3/);
});

test("Evocation Savant: two Evocation spells for free at level 3 and one more with each new level of slots", () => {
  const room = (level, subclass) => bookRoom(classesOf(wiz(level, { subclass }))[0]);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 17, 20].map((l) => room(l, "evoker").free), [0, 0, 2, 2, 3, 3, 4, 9, 9]);
  assert.deepEqual([1, 2, 3, 5, 20].map((l) => room(l).own), [6, 8, 10, 14, 44]);
  assert.equal(room(5, undefined).free, 0);
  assert.equal(bookRoom(classesOf({ class: "cleric", level: 3 })[0]), null);
  const ten = [...SIX, "sleep", "grease", "jump", "blur"];
  fine(wiz(3, { book: book([...ten, "shatter", "burning-hands"]) }));
  bad(wiz(3, { book: book([...ten, "darkvision", "knock"]) }), /10 spells and 2 more of the Evocation school/);      // Magic Missile is the only Evocation spell of these: eleven others
  bad(wiz(3, { book: book([...ten, "shatter", "burning-hands", "thunderwave"]) }), /13 are in it/);
});

test("derive: a prepared spell that is not in the book is not prepared; the book is told in the reasons", () => {
  const d = derive(wiz(1, { spells: ["fire-bolt", "alarm", "sleep"], book: book(SIX) }));
  assert.deepEqual(d.record.spells, ["fire-bolt", "alarm"]);
  assert.ok(d.why.spells.includes("Spellbook: 6 spells"));
});

test("version 36: nothing on a sheet is rewritten; a sheet with neither field stays without", () => {
  assert.equal(VERSION, 37);
  const s = newGame(3), old = structuredClone(s);
  old.version = 35;
  const m = migrate(structuredClone(old));
  assert.deepEqual(m, { ...old, version: 37 });
  assert.ok(!Object.values(m.entities).some((e) => e.sheet && ("book" in e.sheet || "spellsAt" in e.sheet)));
});
