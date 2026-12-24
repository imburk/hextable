// Changing spells by the rules (docs/specs/spells-on-the-sheet.md, "What the rules allow", Decisions 3, 5 and 6; SS2): `spellChanges` for each class row of the rules
// table, `levelUp`, the window a rest opens and `respell`, and the DM's correction. Line numbers are reference/srd52/srd52-flow.txt's.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { keepSpellLevels, spellChanges, validate } from "../src/derive.js";
import { migrate } from "../src/migrate.js";
import { CONTENT } from "../src/content/index.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";
import { SHEETS } from "./fixtures/sheets.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" }, SAM = { role: "player", userId: "sam" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (s, a, ctx, re) => { const was = JSON.stringify(s), r = apply(s, a, ctx); assert.equal(r.ok, false); assert.match(r.error, re); assert.equal(JSON.stringify(s), was, "a rejected action changes nothing"); };
const SCORES = { str: 13, dex: 13, con: 14, int: 15, wis: 14, cha: 14 };
const of = (cls, level, spells, more = {}) => ({ name: "Wren", class: cls, level, abilities: SCORES, skills: [], spells, ...more });
const allowed = (a, b, m, used) => assert.deepEqual(spellChanges(a, b, m, used), []);
const refused = (a, b, m, re, used) => { const p = spellChanges(a, b, m, used); assert.ok(p.some((x) => re.test(x)), `${re} among ${JSON.stringify(p)}`); };

// ---------- spellChanges, one test for each row of the rules table ----------
for (const [cls, name, c0, c1, c2, p] of [["bard", "Bard", "light", "mending", "message", ["bane", "charm-person", "command", "heroism"]],
  ["sorcerer", "Sorcerer", "light", "mending", "message", ["charm-person", "jump", "sleep", "thunderwave"]], ["warlock", "Warlock", "eldritch-blast", "chill-touch", "mage-hand", ["bane", "hex", "charm-person", "hellish-rebuke"]]]) {
  test(`${name}: one cantrip and one prepared spell on gaining a ${name} level, and nothing after a rest`, () => {      // 5805, 5844; 14021, 14585; 16270, 16314
    const was = of(cls, 1, [c0, c1, p[0], p[1]]), up = (spells) => of(cls, 2, spells);
    allowed(was, up([c2, c1, p[2], p[1]]), "level");
    allowed(was, up([c0, c1, p[0], p[1], p[2]]), "level");
    refused(was, up([c0, c1, p[2], p[3]]), "level", new RegExp(`A ${name} replaces one prepared spell on gaining a ${name} level; 2 would be replaced: to correct the sheet, use Edit`));
    refused(was, up([c2, "minor-illusion", p[0], p[1]]), "level", /replaces one cantrip/);
    refused(was, of(cls, 1, [c0, c1, p[2], p[1]]), "long", /on gaining a/);
    refused(was, of(cls, 1, [c2, c1, p[0], p[1]]), "short", /on gaining a/);
  });
}
for (const [cls, name, c, p] of [["cleric", "Cleric", ["light", "mending", "guidance", "resistance"], ["bless", "bane", "command", "guiding-bolt"]], ["druid", "Druid", ["druidcraft", "mending", "guidance", "resistance"], ["entangle", "goodberry", "jump", "longstrider"]]]) {
  test(`${name}: one cantrip on gaining a level; any prepared spell after a Long Rest`, () => {      // 6915, 7476; 9036, 9070
    const was = of(cls, 1, [c[0], c[1], p[0], p[1]]);
    allowed(was, of(cls, 2, [c[2], c[1], p[0], p[1], p[2]]), "level");
    refused(was, of(cls, 2, [c[2], c[3], p[0], p[1]]), "level", /replaces one cantrip on gaining/);
    refused(was, of(cls, 2, [c[0], c[1], p[2], p[1]]), "level", new RegExp(`A ${name} changes prepared spells after a Long Rest; .* cannot change now: to correct the sheet, use Edit`));
    allowed(was, of(cls, 1, [c[0], c[1], p[2], p[3]]), "long");
    refused(was, of(cls, 1, [c[2], c[1], p[0], p[1]]), "long", /one cantrip on gaining/);
    refused(was, of(cls, 1, [c[0], c[1], p[2], p[1]]), "short", /after a Long Rest/);
  });
}
for (const [cls, name, c, p] of [["paladin", "Paladin", ["guidance", "light", "mending"], ["bless", "command", "heroism", "divine-favor"]], ["ranger", "Ranger", ["guidance", "mending", "druidcraft"], ["alarm", "jump", "entangle", "goodberry"]]]) {
  test(`${name}: one prepared spell after a Long Rest; one Fighting Style cantrip on gaining a level`, () => {      // 11910, 11882; 13003, 12957
    const was = of(cls, 2, [c[0], c[1], p[0], p[1]]);
    allowed(was, of(cls, 3, [c[2], c[1], p[0], p[1], p[2]]), "level");
    refused(was, of(cls, 3, [c[0], c[1], p[2], p[1]]), "level", /replaces one prepared spell after a Long Rest/);
    allowed(was, of(cls, 2, [c[0], c[1], p[2], p[1]]), "long");
    refused(was, of(cls, 2, [c[0], c[1], p[2], p[3]]), "long", /2 would be replaced: a mistake on the sheet is the DM's to correct/);
    refused(was, of(cls, 2, [c[0], c[1], p[2], p[1]]), "long", /2 would be replaced/, { [`class:${cls}:prepared`]: 1 });
    refused(was, of(cls, 2, [c[2], c[1], p[0], p[1]]), "long", /one cantrip on gaining/);
  });
}
test("Wizard: a cantrip and any prepared spell of the book after a Long Rest; one prepared spell after a Short Rest from level 5; the book grows with a level", () => {      // 17354, 17851, 17888, 17966
  const book = ["alarm", "sleep", "jump", "grease", "shield", "magic-missile"].map((id) => ({ id, at: 1 })), more = (...ids) => [...book, ...ids.map((id) => ({ id, at: 2 }))];
  const was = of("wizard", 1, ["light", "mending", "alarm", "sleep"], { book });
  allowed(was, of("wizard", 1, ["message", "mending", "jump", "grease"], { book }), "long");
  allowed(was, of("wizard", 1, ["light", "mending", "jump", "grease"]), "long");                       // a client that sends no book: the game's own stands
  refused(was, of("wizard", 1, ["message", "mage-hand", "alarm", "sleep"], { book }), "long", /replaces one cantrip after a Long Rest; 2 would be replaced/);
  refused(was, of("wizard", 1, ["light", "mending", "alarm", "fog-cloud"], { book }), "long", /Fog Cloud is not in the spellbook/);
  refused(was, of("wizard", 1, ["light", "mending", "alarm", "fog-cloud"], { book: more("fog-cloud") }), "long", /adds spells to the spellbook on gaining a Wizard level/);
  refused(was, of("wizard", 1, ["light", "mending", "jump", "sleep"], { book }), "short", /after a Long Rest/);
  const five = of("wizard", 5, ["light", "mending", "alarm", "sleep"], { book });
  allowed(five, of("wizard", 5, ["light", "mending", "jump", "sleep"], { book }), "short");
  refused(five, of("wizard", 5, ["light", "mending", "jump", "grease"], { book }), "short", /and one after a Short Rest; 2 would be replaced/);
  refused(five, of("wizard", 5, ["message", "mending", "alarm", "sleep"], { book }), "short", /one cantrip after a Long Rest/);
  allowed(was, of("wizard", 2, ["light", "mending", "alarm", "sleep", "jump"], { book: more("fog-cloud", "identify") }), "level");
  refused(was, of("wizard", 2, ["message", "mending", "alarm", "sleep"], { book }), "level", /one cantrip after a Long Rest/);
  refused(was, of("wizard", 2, ["light", "mending", "alarm", "jump"], { book }), "level", /changes prepared spells after a Long Rest/);
  refused(was, of("wizard", 2, ["light", "mending", "alarm", "sleep"], { book: book.slice(1) }), "level", /A spellbook only grows: Alarm stays/);
  refused(was, of("wizard", 2, ["light", "mending", "alarm", "sleep"], { book: [...book, { id: "identify", copied: true }] }), "level", /copying Identify into it is the DM's/);
  const old = of("wizard", 1, ["light", "alarm"]);
  refused(old, of("wizard", 1, ["light", "jump"]), "long", /Jump is not in the spellbook\. It holds only the prepared spells/);
});
test("Magic Initiate: one of its spells, whichever, on gaining any level, from the list it was taken with", () => {      // 20045 to 20058
  const mi = (level, spells, list = "wizard") => ({ ...SHEETS.fighter, level, feats: [{ id: "magic-initiate", at: "background", list, ability: "int", spells }] });
  const was = mi(1, ["light", "mending", "alarm"]);
  allowed(was, mi(2, ["light", "message", "alarm"]), "level");
  allowed(was, mi(2, ["light", "mending", "sleep"]), "level");
  refused(was, mi(2, ["light", "message", "sleep"]), "level", /Magic Initiate replaces one of its spells when the character gains a level; 2 would be replaced/);
  refused(was, mi(2, ["light", "mending", "bless"], "cleric"), "level", /keeps the spell list it was taken with \(Wizard\)/);
  refused(was, mi(1, ["light", "message", "alarm"]), "long", /when the character gains a level/);
});
test("High Elf: its cantrip after a Long Rest, for another of the Wizard list", () => {
  const elf = (id, level = 1) => ({ ...SHEETS.fighter, level, species: { id: "elf", lineage: "high-elf", ability: "int", ...(id ? { spells: { prestidigitation: id } } : {}) } });
  allowed(elf(), elf("light"), "long"); allowed(elf("light"), elf("mending"), "long");
  refused(elf(), elf("light"), "short", /after a Long Rest/);
  refused(elf(), elf("light", 2), "level", /after a Long Rest/);
  refused(elf(), elf("light"), "long", /would be replaced/, { "species:prestidigitation": 1 });
});
test("several classes: only the class that gained the level changes; a new class brings its own; new and correct are bound by nothing", () => {
  const two = (b, c, bs, cs) => ({ name: "Wren", abilities: SCORES, skills: [], classes: [{ class: "bard", level: b, spells: bs }, { class: "sorcerer", level: c, spells: cs }] });
  const was = two(1, 1, ["bane"], ["sleep"]);
  allowed(was, two(2, 1, ["heroism"], ["sleep"]), "level");
  refused(was, two(2, 1, ["bane"], ["jump"]), "level", /A Sorcerer replaces one prepared spell on gaining a Sorcerer level/);
  allowed(of("bard", 1, ["bane"]), was, "level");
  const other = of("cleric", 1, ["light", "bless"]);
  for (const m of ["new", "correct"]) allowed(other, of("cleric", 1, ["mending", "bane"]), m);
});

// ---------- in a game ----------
const cleric = (level, spells, more = {}) => ({ ...SHEETS.cleric, level, ...(level >= 3 ? { subclass: "life" } : {}), spells, ...more });
const wizard = (level, spells, more = {}) => ({ ...SHEETS.wizard, level, ...(level >= 3 ? { subclass: "evoker" } : {}), spells, ...more });
function table(sheet, owner = "pat") {
  const s = newGame(3), id = ok(apply(s, { type: "setSheet", sheet }, DM)).events.find((x) => x.type === "spawned").id;
  s.entities[id].owner = owner;
  return { s, id, e: () => s.entities[id], sheet: () => structuredClone(s.entities[id].sheet) };
}
const told = (r, type) => r.events.find((x) => x.type === type);

test("levelUp: new picks are recorded at the new level, what was chosen before levels were kept stays so, and a swap is in the log", () => {
  const g = table({ ...of("bard", 1, ["light", "mending", "bane", "command"]), skills: ["arcana", "history", "insight"] });
  assert.ok(!("spellsAt" in g.e().sheet));
  const up = { ...g.sheet(), level: 2, spells: ["light", "message", "bane", "command", "heroism"] };
  const r = ok(apply(g.s, { type: "levelUp", actor: g.id, sheet: up }, DM));
  assert.deepEqual(g.e().sheet.spellsAt, { message: 2, heroism: 2 });
  assert.match(told(r, "respell").text, /changes spells at level 2: Message, Heroism in place of Mending\./);
  // What a client says of the levels is not taken: the game keeps them.
  const c = table(cleric(1, ["light", "bless"]));
  ok(apply(c.s, { type: "levelUp", actor: c.id, sheet: { ...c.sheet(), level: 2, spells: ["light", "bless", "bane"], spellsAt: { light: 1, bane: 1 } } }, DM));
  assert.deepEqual(c.e().sheet.spellsAt, { bane: 2 });
});
test("levelUp: a sheet from today's client (no spellsAt, no book) keeps what the game knows, and a refused change changes nothing", () => {
  const g = table(cleric(1, ["light", "bless", "bane"]));
  no(g.s, { type: "levelUp", actor: g.id, sheet: cleric(2, ["light", "bless", "command"]) }, DM, /A Cleric changes prepared spells after a Long Rest; Bane cannot change now: to correct the sheet, use Edit/);
  const r = ok(apply(g.s, { type: "levelUp", actor: g.id, sheet: cleric(2, ["light", "bless", "bane", "command"]) }, DM));
  assert.equal(told(r, "respell"), undefined, "new picks alone are no swap");
  assert.deepEqual(g.e().sheet.spellsAt, { command: 2 });
  // Level 3: the Life Domain always has Bless prepared (7480 on), so its place is given back and the log says so.
  const r3 = ok(apply(g.s, { type: "levelUp", actor: g.id, sheet: cleric(3, ["light", "bless", "bane", "command", "aid"].slice(0, 4)) }, DM));
  assert.deepEqual(g.e().sheet.spells, ["light", "bane", "command"]);
  assert.match(told(r3, "respell").text, /Bless now always prepared/);
  assert.ok(g.e().spells.includes("bless"));
  assert.deepEqual(g.e().sheet.spellsAt, { command: 2 });
});
test("levelUp: a Wizard with no book gets one of the prepared spells and what the level adds; past its room it is refused", () => {
  const g = table(wizard(1, ["fire-bolt", "magic-missile", "alarm"]));
  ok(apply(g.s, { type: "levelUp", actor: g.id, sheet: wizard(2, ["fire-bolt", "magic-missile", "alarm", "sleep"]) }, DM));
  assert.deepEqual(g.e().sheet.book, [{ id: "magic-missile" }, { id: "alarm" }, { id: "sleep", at: 2 }]);
  assert.deepEqual(g.e().sheet.spellsAt, { sleep: 2 });
  const full = [...g.e().sheet.book, ...["jump", "grease", "identify", "shield", "fog-cloud"].map((id) => ({ id }))];
  const up3 = (n) => wizard(3, ["fire-bolt", "magic-missile", "alarm", "sleep"], { book: [...full, ...["blur", "knock", "shatter", "darkness", "web"].slice(0, n).map((id) => ({ id }))] });
  no(g.s, { type: "levelUp", actor: g.id, sheet: up3(5) }, DM, /10 spells and 2 more of the Evocation school/);
  ok(apply(g.s, { type: "levelUp", actor: g.id, sheet: up3(4) }, DM));                       // two for the level, two Evocation for the Evoker
  assert.equal(g.e().sheet.book.length, 12);
  assert.equal(g.e().sheet.book.at(-1).at, 3);
});

test("a Long Rest opens a window; the player changes spells in it until done; nobody else, and nothing but spells", () => {
  const g = table(cleric(1, ["light", "bless", "bane"])), A = (sheet, more = {}) => ({ type: "respell", actor: g.id, ...(sheet ? { sheet } : {}), ...more });
  no(g.s, A(cleric(1, ["light", "command", "bane"])), PAT, /can't change spells now/);
  ok(apply(g.s, { type: "rest" }, DM));
  assert.deepEqual(g.e().respell, { after: "long", used: {} });
  const swap = { ...g.sheet(), spells: ["light", "command", "bane"] };
  no(g.s, A(swap), SAM, /./);
  no(g.s, A(), PAT, /Send the sheet/);
  no(g.s, A(g.sheet()), PAT, /No spell is changed/);
  no(g.s, A({ ...swap, abilities: { ...swap.abilities, wis: 20 } }), PAT, /only the spells change/);
  no(g.s, A({ ...swap, spells: ["mending", "bless", "bane"] }), PAT, /one cantrip on gaining a Cleric level/);
  no(g.s, A({ ...swap, spells: ["light", "sleep", "bane"] }), PAT, /not on the/);
  g.e().hp = 3; g.e().slots[1] = 1;
  const r = ok(apply(g.s, A(swap), PAT));
  assert.equal(told(r, "respell").text, `${g.e().name} changes spells after a Long Rest: Command in place of Bless.`);
  assert.deepEqual([g.e().hp, g.e().slots[1], g.e().owner], [3, 1, "pat"]);
  assert.deepEqual(g.e().spells.slice(0, 3), ["light", "command", "bane"]);
  assert.deepEqual(g.e().sheet.spellsAt, { command: 1 });
  ok(apply(g.s, A({ ...g.sheet(), spells: ["light", "command", "guiding-bolt"] }), DM));      // any number, and the DM may too
  ok(apply(g.s, A(null, { done: true }), PAT));
  assert.equal(g.e().respell, undefined);
  no(g.s, A(swap), PAT, /can't change spells now/);
});
test("a one-spell allowance closes when used: Paladin after a Long Rest, Memorize Spell after a Short Rest", () => {
  const p = table({ name: "Ser", class: "paladin", level: 1, abilities: SCORES, skills: ["athletics", "insight"], spells: ["bless", "command"] });
  ok(apply(p.s, { type: "rest" }, DM));
  no(p.s, { type: "respell", actor: p.id, sheet: { ...p.sheet(), spells: ["heroism", "divine-favor"] } }, PAT, /replaces one prepared spell after a Long Rest; 2 would be replaced/);
  assert.equal(told(ok(apply(p.s, { type: "respell", actor: p.id, sheet: { ...p.sheet(), spells: ["heroism", "command"] } }, PAT)), "respell").done, true);
  assert.equal(p.e().respell, undefined);
  const w = table(wizard(5, ["fire-bolt", "alarm", "sleep"], { book: ["alarm", "sleep", "jump"].map((id) => ({ id })) }));
  ok(apply(w.s, { type: "shortRest" }, DM));
  assert.equal(w.e().respell.after, "short");
  ok(apply(w.s, { type: "respell", actor: w.id, sheet: { ...w.sheet(), spells: ["fire-bolt", "jump", "sleep"] } }, PAT));
  assert.equal(w.e().respell, undefined);
  assert.deepEqual(w.e().sheet.book.map((x) => x.id), ["alarm", "sleep", "jump"], "a spell unprepared stays in the book");
  const four = table(wizard(4, ["fire-bolt", "alarm"]));
  ok(apply(four.s, { type: "shortRest" }, DM));
  assert.equal(four.e().respell, undefined, "no Memorize Spell before level 5");
});
test("a Wizard's cantrip is one for the whole window, however many changes are sent", () => {
  const g = table(wizard(1, ["fire-bolt", "light", "alarm"]));
  ok(apply(g.s, { type: "rest" }, DM));
  ok(apply(g.s, { type: "respell", actor: g.id, sheet: { ...g.sheet(), spells: ["mending", "light", "alarm"] } }, PAT));
  assert.deepEqual(g.e().respell, { after: "long", used: { "class:wizard:cantrip": 1 } });
  no(g.s, { type: "respell", actor: g.id, sheet: { ...g.sheet(), spells: ["mending", "message", "alarm"] } }, PAT, /one cantrip after a Long Rest; 2 would be replaced/);
});
test("the window closes at the next rest and when a fight starts; one who did not finish the rest gets none; a save keeps it", () => {
  const g = table(cleric(1, ["light", "bless"]));
  ok(apply(g.s, { type: "rest" }, DM));
  assert.deepEqual(migrate(JSON.parse(JSON.stringify(g.s))).entities[g.id].respell, { after: "long", used: {} });
  ok(apply(g.s, { type: "shortRest" }, DM));
  assert.equal(g.e().respell, undefined, "a Short Rest opens none for a Cleric and closes the one before");
  ok(apply(g.s, { type: "rest" }, DM));
  ok(apply(g.s, { type: "startEncounter", center: g.s.entities.m1.pos, radius: 30 }, DM));
  assert.ok(g.s.encounter);
  assert.ok(!Object.values(g.s.entities).some((e) => "respell" in e));
  no(g.s, { type: "respell", actor: g.id, sheet: { ...g.sheet(), spells: ["light", "bane"] } }, DM, /can't change spells now/);
  const h = table(cleric(1, ["light", "bless"]));
  h.e().hp = 0; h.e().cond.stable = {};
  ok(apply(h.s, { type: "rest" }, DM));
  assert.equal(h.e().respell, undefined);
});

test("the DM's correction is bound by no moment, is said in the log, and records a spell it adds at the level now", () => {
  const g = table(cleric(2, ["light", "bless", "bane"]));
  const r = ok(apply(g.s, { type: "setSheet", actor: g.id, sheet: cleric(2, ["mending", "command", "bane"]) }, DM));
  assert.equal(told(r, "corrected").text, `The DM corrected ${g.e().name}'s spells: Mending, Command in place of Light, Bless.`);
  assert.deepEqual(g.e().sheet.spellsAt, { mending: 2, command: 2 });
  assert.equal(told(ok(apply(g.s, { type: "setSheet", actor: g.id, sheet: { ...g.sheet(), name: "Other" } }, DM)), "corrected"), undefined, "no spell changed, nothing said");
  ok(apply(g.s, { type: "setSheet", actor: g.id, sheet: { ...g.sheet(), spellsAt: { mending: 1 } } }, DM));
  assert.deepEqual(g.e().sheet.spellsAt, { mending: 1, command: 2 }, "the DM may correct a level too");
});
test("corrections by a client that knows no spellbook never fill the book past its room: what is over is marked as copied into it", () => {
  const ids = ["alarm", "sleep", "jump", "grease", "shield", "magic-missile"];
  const g = table(wizard(1, ["alarm"], { book: ids.map((id) => ({ id, at: 1 })) }));
  ok(apply(g.s, { type: "setSheet", actor: g.id, sheet: wizard(1, ["identify", "fog-cloud"]) }, DM));
  assert.deepEqual(validate(g.sheet()), []);
  assert.deepEqual(g.e().sheet.book.slice(6), [{ id: "identify", at: 1, copied: true }, { id: "fog-cloud", at: 1, copied: true }]);
  // A level taken back takes back what it added.
  const back = keepSpellLevels(wizard(3, ["alarm", "blur"], { book: [...ids.map((id) => ({ id, at: 1 })), { id: "identify", at: 2 }, { id: "blur", at: 3 }] }), wizard(2, ["alarm"]), "correct");
  assert.deepEqual(back.book.map((x) => x.id), [...ids, "identify"]);
  assert.deepEqual(validate(back), []);
});
test("a feat's spells changed by today's client, which carries the feat's old spellsAt along, are kept right", () => {
  const mi = (level, spells, at) => ({ ...SHEETS.fighter, level, feats: [{ id: "magic-initiate", at: "background", list: "wizard", ability: "int", spells, ...(at ? { spellsAt: at } : {}) }] });
  const g = table(mi(1, ["light", "mending", "alarm"], { light: 1, mending: 1, alarm: 1 }));
  ok(apply(g.s, { type: "levelUp", actor: g.id, sheet: mi(2, ["light", "message", "alarm"], { light: 1, mending: 1, alarm: 1 }) }, DM));
  assert.deepEqual(g.e().sheet.feats[0].spellsAt, { light: 1, message: 2, alarm: 1 });
});

test("players are sent the window and the events of a character of the party; never of one they do not know of", () => {
  const g = table(cleric(1, ["light", "bless"]));
  ok(apply(g.s, { type: "rest" }, DM));
  assert.deepEqual(view(g.s, SAM).entities[g.id].respell, { after: "long", used: {} });
  const act = { type: "respell", actor: g.id, sheet: { ...g.sheet(), spells: ["light", "bane"] } }, r = ok(apply(g.s, act, PAT));
  assert.equal(viewEvents(r.events, g.s, SAM).find((x) => x.type === "respell").changes[0].in[0], "bane");
  const c = ok(apply(g.s, { type: "setSheet", actor: g.id, sheet: cleric(1, ["light", "bless"]) }, DM));
  assert.ok(viewEvents(c.events, g.s, SAM).some((x) => x.type === "corrected"));
  g.e().hidden = true; g.e().side = "foe";
  assert.ok(![...viewEvents(r.events, g.s, SAM), ...viewEvents(c.events, g.s, SAM)].some((x) => ["respell", "corrected"].includes(x.type)));
});

test("today's client can level every casting class from 1 to 20, filling each new place and changing nothing: no rule here refuses it", () => {
  for (const c of Object.values(CONTENT.classes).filter((x) => x.casting)) {
    const S = Object.values(CONTENT.spells).filter((x) => x.classes.includes(c.id)), cast = c.casting, subclass = c.subclass.id, always = new Set(Object.values(c.subclass.spells ?? {}).flat());
    const fill = (level, had) => {
      const top = cast.kind === "pact" ? cast.slotLevel[level - 1] : cast.slots[level - 1].length, out = [...had];
      const add = (n, list) => { for (const x of list) if (n > 0 && !out.includes(x.id)) { out.push(x.id); n--; } };
      const count = (zero) => out.filter((id) => (CONTENT.spells[id].level === 0) === zero).length;
      add(cast.cantrips[level - 1] - count(true), S.filter((x) => x.level === 0));
      add(cast.prepared[level - 1] - count(false), S.filter((x) => x.level > 0 && x.level <= top && !always.has(x.id)).sort((a, b) => b.level - a.level));
      return out;
    };
    let was = of(c.id, 1, fill(1, []));
    for (let level = 2; level <= 20; level++) {
      const sent = of(c.id, level, fill(level, was.spells), level >= 3 ? { subclass } : {});        // neither `spellsAt` nor `book`, as today's client sends it
      allowed(was, sent, "level");
      const kept = keepSpellLevels(was, sent, "level");
      assert.deepEqual(validate(kept).filter((x) => /spell|book|cantrip/i.test(x) && !/^Choose an option/.test(x)), [], `${c.id} ${level}`);
      was = kept;
    }
    assert.ok(Object.values(was.spellsAt).some((n) => n === 20) || c.id === "warlock" || cast.prepared[19] === cast.prepared[18]);
  }
});
test("a second class: the first class's levels and book move with it into `classes`", () => {
  const w = of("wizard", 1, ["light", "alarm"], { spellsAt: { alarm: 1 }, book: [{ id: "alarm", at: 1 }, { id: "sleep", at: 1 }] });
  const up = { name: "Wren", abilities: SCORES, skills: [], classes: [{ class: "wizard", level: 1, spells: ["light", "alarm"] }, { class: "cleric", level: 1, spells: ["bless"] }] };
  allowed(w, up, "level");
  assert.deepEqual(keepSpellLevels(w, up, "level").classes, [{ class: "wizard", level: 1, spells: ["light", "alarm"], spellsAt: { alarm: 1 }, book: w.book }, { class: "cleric", level: 1, spells: ["bless"], spellsAt: { bless: 2 } }]);
});

test("a correction that moves levels from the Wizard to another class takes back what those levels put in the book (#2126 review)", () => {
  const book = [{ id: "alarm" }, { id: "sleep" }, { id: "misty-step", at: 3 }, { id: "fireball", at: 5 }];
  const was = of("wizard", 5, ["light", "alarm", "sleep", "misty-step", "fireball"], { book });
  const { class: _c, level: _l, spells: _s, ...rest } = was; delete rest.book;
  const now = keepSpellLevels(was, { ...rest, classes: [{ class: "wizard", level: 1, spells: ["light", "alarm", "sleep"] }, { class: "fighter", level: 4 }] }, "correct");
  assert.deepEqual(now.classes[0].book.map((x) => x.id), ["alarm", "sleep"], "the total level is the same; the Wizard's is not");
  assert.deepEqual(validate(now).filter((x) => /spellbook/.test(x)), []);
});

test("a subclass that opens another spell list opens it for the spellbook too (#2126 review)", () => {
  const f = CONTENT.classes.wizard.subclass.features[0], had = f.grants;
  const sheet = of("wizard", 3, ["light", "alarm", "sleep", "bless"], { subclass: "evoker", book: [{ id: "alarm" }, { id: "sleep" }, { id: "bless" }] }), about = () => validate(sheet).filter((x) => /Bless/.test(x));
  assert.ok(about().length > 0, "not without it");
  try { f.grants = { ...had, spellLists: ["cleric"] }; assert.deepEqual(about(), []); } finally { if (had === undefined) delete f.grants; else f.grants = had; }
});
