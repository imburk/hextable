// A Wizard copies a found spell into the spellbook (docs/specs/spells-on-the-sheet.md, build notes SS5): SRD 5.2.1 "Copying a Spell into the Book" (2 hours and 50 GP for each
// level of the spell, of a level the Wizard can prepare) and "Copying a Scroll into a Spellbook" (Arcana, DC 10 + the level; the scroll is destroyed either way).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { copyCost, copyProblem, validate } from "../src/derive.js";
import { createHistory, describeStep } from "../src/history.js";
import { CONTENT } from "../src/content/index.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" }, SAM = { role: "player", userId: "sam" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (s, a, ctx, re) => { const was = JSON.stringify(s), r = apply(s, a, ctx); assert.equal(r.ok, false); assert.match(r.error, re); assert.equal(JSON.stringify(s), was, "a rejected action changes nothing"); };
const SCORES = { str: 8, dex: 13, con: 14, int: 16, wis: 12, cha: 10 };
const BOOK = ["alarm", "sleep", "jump", "grease", "shield", "magic-missile", "mage-armor", "thunderwave", "find-familiar", "identify"];      // a level 3 Wizard's ten
const wizard = (more = {}) => ({ name: "Wren", class: "wizard", level: 3, subclass: "evoker", abilities: SCORES, skills: ["arcana", "history"], spells: ["light", "mending", "message", "sleep"], book: BOOK.map((id) => ({ id, at: 1 })), ...more });

// A table with Wren (Pat's) holding 500 GP.
function table(sheet = wizard(), gp = 500) {
  const s = newGame(1);
  const r = ok(apply(s, { type: "setSheet", sheet }, DM)), id = r.events.find((e) => e.type === "spawned").id;
  s.entities[id].owner = "pat";
  if (gp) ok(apply(s, { type: "give", actor: id, coins: { gp } }, DM));
  return { s, id };
}
const ask = (id, spell, more = {}) => ({ type: "respell", actor: id, copy: spell, ...more });
const allow = (id, spell, more = {}) => ask(id, spell, { allow: true, ...more });
// The DM's own act, with no request behind it.
const unasked = (id, spell, more = {}) => allow(id, spell, { unasked: true, ...more });
const inBook = (s, id, spell) => s.entities[id].sheet.book.filter((x) => x.id === spell);
const cards = (s, name = "Copy a spell") => (s.todo?.cards ?? []).filter((c) => c.name === name);

test("2 hours and 50 GP for each level of the spell", () => {
  assert.deepEqual(copyCost("magic-missile"), { level: 1, minutes: 120, gp: 50 });
  assert.deepEqual(copyCost("misty-step"), { level: 2, minutes: 240, gp: 100 });
});

test("a player's request waits on the sheet and makes the DM's card; nothing is paid yet", () => {
  const { s, id } = table(), clock = s.clock;
  const r = ok(apply(s, ask(id, "misty-step"), PAT));
  assert.deepEqual(s.entities[id].sheet.copying, { spell: "misty-step" });
  assert.equal(cards(s).length, 1);
  assert.match(cards(s)[0].text, /Wren asks to copy Misty Step into the spellbook: 4 hours and 100 GP\. Allow or refuse\..*one clock/);
  assert.equal(s.entities[id].coins.gp, 500);
  assert.equal(s.clock, clock);
  assert.equal(inBook(s, id, "misty-step").length, 0);
  // the players are told of the asking (the sheet is the party's); the card's words are the DM's
  const sam = viewEvents(r.events, s, SAM);
  assert.ok(sam.some((e) => e.type === "respell" && /asks to copy Misty Step/.test(e.text)));
  assert.ok(!sam.some((e) => e.type === "manual"));
  // asked again for another, the one request and the one card are the new one's
  ok(apply(s, ask(id, "web"), PAT));
  assert.equal(s.entities[id].sheet.copying.spell, "web");
  assert.equal(cards(s).length, 1);
  // taken back
  ok(apply(s, ask(id, null), PAT));
  assert.equal(s.entities[id].sheet.copying, undefined);
  assert.equal(cards(s).length, 0);
});

test("the DM allows: gold, hours and book in one step, and one undo takes all of it back", () => {
  const { s, id } = table();
  ok(apply(s, ask(id, "misty-step"), PAT));
  const h = createHistory(), before = structuredClone(s), clock = s.clock, action = allow(id, "misty-step");
  const r = ok(apply(s, action, DM));
  h.record(before, s, describeStep(action, r.events, before, s));
  assert.equal(s.entities[id].coins.gp, 400);
  assert.equal(s.clock, clock + 240);
  assert.deepEqual(inBook(s, id, "misty-step"), [{ id: "misty-step", at: 3, copied: true }]);
  assert.equal(s.entities[id].sheet.copying, undefined);
  assert.ok(!s.entities[id].spells.includes("misty-step"), "in the book, not prepared");
  assert.equal(cards(s).length, 0, "the card goes when answered");
  assert.ok(r.events.some((e) => e.type === "time" && e.minutes === 240));
  assert.ok(viewEvents(r.events, s, PAT).some((e) => e.type === "respell" && e.text === "Wren copies Misty Step into the spellbook: 4 hours, 100 GP."));
  assert.deepEqual(validate(s.entities[id].sheet), []);
  h.undo(s);
  assert.equal(s.entities[id].coins.gp, 500);
  assert.equal(s.clock, clock);
  assert.equal(inBook(s, id, "misty-step").length, 0);
  assert.deepEqual(s.entities[id].sheet.copying, { spell: "misty-step" });
  assert.equal(cards(s).length, 1);
});

test("the DM refuses; and may do it unasked, waiving the gold or the hours", () => {
  const { s, id } = table(wizard(), 40), clock = s.clock;
  no(s, ask(id, "misty-step"), PAT, /Wren has 40 GP; copying Misty Step costs 100 GP\./);      // said before asking
  no(s, unasked(id, "misty-step"), DM, /Wren has 40 GP/);
  no(s, ask(id, "misty-step", { allow: false }), DM, /has not asked/);
  ok(apply(s, unasked(id, "misty-step", { free: true }), DM));
  assert.equal(s.entities[id].coins.gp, 40);
  assert.equal(s.clock, clock + 240);
  ok(apply(s, unasked(id, "web", { free: true, noTime: true }), DM));
  assert.equal(s.clock, clock + 240);
  assert.equal(inBook(s, id, "web").length, 1);
  const t = table();
  ok(apply(t.s, ask(t.id, "web"), PAT));
  const r = ok(apply(t.s, ask(t.id, "web", { allow: false }), DM));
  assert.equal(t.s.entities[t.id].sheet.copying, undefined);
  assert.equal(t.s.entities[t.id].coins.gp, 500);
  assert.equal(cards(t.s).length, 0);
  assert.ok(viewEvents(r.events, t.s, PAT).some((e) => /The DM refused/.test(e.text)));
});

test("refusals: not a Wizard, not a Wizard spell, a level too high, a cantrip, a spell already there, another's hero, a fight", () => {
  const { s, id } = table();
  no(s, ask(id, "cure-wounds"), PAT, /Cure Wounds is not a Wizard spell/);
  no(s, ask(id, "fireball"), PAT, /Fireball is level 3; a level 3 Wizard can prepare spells up to level 2/);
  no(s, ask(id, "fire-bolt"), PAT, /is a cantrip/);
  no(s, ask(id, "sleep"), PAT, /Sleep is already in the spellbook/);
  no(s, unasked(id, "sleep"), DM, /already in the spellbook/);
  no(s, ask(id, "no-such"), PAT, /No such spell/);
  no(s, ask(id, "web"), SAM, /./);
  no(s, unasked(id, "web"), PAT, /Only the DM allows/);
  no(s, ask(id, "web", { free: true }), PAT, /Only the DM/);
  const cleric = table({ name: "Bryn", class: "cleric", level: 3, subclass: "life", abilities: SCORES, skills: ["history", "medicine"], choices: { "divine-order": "protector" }, spells: ["light", "bane"] });
  no(cleric.s, ask(cleric.id, "web"), PAT, /Only a Wizard keeps a spellbook/);
  assert.equal(copyProblem(cleric.s.entities[cleric.id].sheet, "web"), "Only a Wizard keeps a spellbook.");
  s.encounter = { order: [], turn: 0, round: 1, budget: {} };
  no(s, ask(id, "web"), PAT, /middle of a fight/);
  no(s, unasked(id, "web"), DM, /middle of a fight/);
});

test("a copied spell counts against none of the book's picks, and survives levelling, a refresh and the DM's correction without doubling", () => {
  const { s, id } = table();
  ok(apply(s, unasked(id, "misty-step"), DM));
  const sheet = () => structuredClone(s.entities[id].sheet);
  // a level up sent with the book as it was before the copy (a build sheet opened earlier) keeps it, and the level still brings its two picks
  const up = { ...sheet(), level: 4, book: [...BOOK.map((x) => ({ id: x, at: 1 })), { id: "web", at: 4 }, { id: "feather-fall", at: 4 }] };
  up.feats = [{ id: "ability-score-improvement", at: "ability-score-improvement-4", abilities: { int: 2 } }];
  ok(apply(s, { type: "levelUp", actor: id, sheet: up }, DM));
  assert.deepEqual(inBook(s, id, "misty-step"), [{ id: "misty-step", at: 3, copied: true }]);
  assert.equal(s.entities[id].sheet.book.filter((x) => !x.copied).length, 12, "6 and 2 per level after 1, the copy beside them");
  ok(apply(s, { type: "refresh", actor: id }, DM));
  assert.equal(inBook(s, id, "misty-step").length, 1);
  // the present way (a correction) still works: with the copied spell prepared, with no book sent, and adding one by hand
  const c = sheet();
  c.spells = [...c.spells, "misty-step"];
  delete c.book;
  ok(apply(s, { type: "setSheet", actor: id, sheet: c }, DM));
  assert.equal(inBook(s, id, "misty-step").length, 1);
  const d = sheet();
  d.book = [...d.book, { id: "invisibility", copied: true }];
  ok(apply(s, { type: "setSheet", actor: id, sheet: d }, DM));
  assert.equal(inBook(s, id, "invisibility").length, 1);
  assert.equal(inBook(s, id, "misty-step").length, 1);
  no(s, unasked(id, "invisibility"), DM, /already in the spellbook/);
});

test("a request waits through a correction, and goes when the correction writes the spell in", () => {
  const { s, id } = table();
  ok(apply(s, ask(id, "web"), PAT));
  const c = structuredClone(s.entities[id].sheet);
  delete c.copying;
  ok(apply(s, { type: "setSheet", actor: id, sheet: c }, DM));
  assert.equal(s.entities[id].sheet.copying.spell, "web");
  const d = structuredClone(s.entities[id].sheet);
  d.book = [...d.book, { id: "web", copied: true }];
  ok(apply(s, { type: "setSheet", actor: id, sheet: d }, DM));
  assert.equal(s.entities[id].sheet.copying, undefined);
  assert.equal(cards(s).length, 0);
});

test("a window after a rest already open does not offer the new spell; the next Long Rest does", () => {
  const { s, id } = table();
  ok(apply(s, { type: "rest" }, DM));
  ok(apply(s, unasked(id, "web"), DM));
  const sheet = structuredClone(s.entities[id].sheet);
  sheet.spells = ["light", "mending", "message", "web"];
  no(s, { type: "respell", actor: id, sheet }, PAT, /Web was copied after this rest/);
  ok(apply(s, { type: "rest" }, DM));
  ok(apply(s, { type: "respell", actor: id, sheet, done: true }, PAT));
  assert.ok(s.entities[id].spells.includes("web"));
});

test("from a Spell Scroll: Arcana against 10 + the level is rolled; the scroll goes either way; a failure copies nothing and takes no gold or time", () => {
  const seen = new Set();
  for (let seed = 1; seed < 60 && seen.size < 2; seed++) {
    const { s, id } = table(wizard({ items: [{ id: "i1", item: "spell-scroll", spell: "web" }] }));
    s.rng = newGame(seed).rng;
    ok(apply(s, ask(id, "web", { scroll: true }), PAT));
    assert.match(cards(s)[0].text, /rolls Arcana against 12/);
    const clock = s.clock, r = ok(apply(s, allow(id, "web"), DM)), check = r.events.find((e) => e.type === "check");
    assert.equal(check.skill, "arcana");
    assert.equal(check.dc, 12);
    assert.equal(check.success, check.total >= 12);
    assert.deepEqual(s.entities[id].sheet.items, [], "destroyed");
    assert.equal(s.entities[id].sheet.copying, undefined);
    assert.equal(inBook(s, id, "web").length, check.success ? 1 : 0);
    assert.equal(s.entities[id].coins.gp, check.success ? 400 : 500);
    assert.equal(s.clock, clock + (check.success ? 240 : 0));
    if (!check.success) assert.match(cards(s, "Copying failed")[0].text, /SRD does not say/);
    seen.add(check.success);
  }
  assert.equal(seen.size, 2, "both a success and a failure were seen");
  const { s, id } = table();      // a scroll the sheet does not carry is the DM's to destroy
  ok(apply(s, unasked(id, "web", { scroll: true }), DM));
  assert.match(cards(s, "Spell Scroll")[0].text, /Destroy the Spell Scroll of Web/);
});

test("a second Allow of the same request is refused: after a failed scroll check it copies nothing and takes no gold", () => {
  let failed = false;
  for (let seed = 1; seed < 60 && !failed; seed++) {
    const { s, id } = table(wizard({ items: [{ id: "i1", item: "spell-scroll", spell: "web" }] }));
    s.rng = newGame(seed).rng;
    ok(apply(s, ask(id, "web", { scroll: true }), PAT));
    const r = ok(apply(s, allow(id, "web"), DM));
    if (r.events.find((e) => e.type === "check").success) continue;
    failed = true;
    no(s, allow(id, "web"), DM, /Wren is not asking to copy Web now: that request was answered or taken back/);
    no(s, ask(id, "web", { unasked: true }), PAT, /Only the DM/);
    ok(apply(s, unasked(id, "web"), DM));      // the DM's own act is still open
  }
  assert.ok(failed, "a failed check was seen");
});

test("a spell list the subclass opens can be copied from, as it can stand in the book", () => {
  const f = CONTENT.classes.wizard.subclass.features[0], had = f.grants;
  const { s, id } = table();
  assert.match(copyProblem(s.entities[id].sheet, "bless"), /Bless is not a Wizard spell/);
  try {
    f.grants = { ...had, spellLists: ["cleric"] };
    assert.equal(copyProblem(s.entities[id].sheet, "bless"), null);
    ok(apply(s, unasked(id, "bless"), DM));
    assert.equal(inBook(s, id, "bless").length, 1);
    assert.deepEqual(validate(s.entities[id].sheet), []);
  } finally { if (had === undefined) delete f.grants; else f.grants = had; }
});

test("the DM's card says when the sheet holds a scroll of the spell that the player did not tick", () => {
  const { s, id } = table(wizard({ items: [{ id: "i1", item: "spell-scroll", spell: "web" }] }));
  ok(apply(s, ask(id, "web"), PAT));
  assert.match(cards(s)[0].text, /Wren's sheet holds a Spell Scroll of Web, not ticked: allowed as asked, no check is rolled and the scroll stays\./);
  ok(apply(s, ask(id, "web", { scroll: true }), PAT));
  assert.doesNotMatch(cards(s)[0].text, /not ticked/);
  ok(apply(s, ask(id, "misty-step"), PAT));
  assert.doesNotMatch(cards(s)[0].text, /not ticked/);
});
