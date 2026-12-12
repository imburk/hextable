// Mind Blank bars the spells that read, sense, find or watch its target, or control its mind (#1556, DEBT T306 / T269 (3)).
// SRD 5.2.1, Mind Blank: "The target is also unaffected by anything that would sense its emotions or alignment, read its thoughts, or magically
// detect its location, and no spell—not even Wish—can gather information about the target, observe it remotely, or control its mind."
// The vocabulary: a spell's `pry` key (content/schema.js PRIES) and the hook `{ on: 'pry', op: 'immune' }`; docs/specs/rules-expansion.md,
// "Build notes: spells a creature is shielded from (#1556)". Aimed at a shielded creature, a `pry` spell treats it as an invalid target (SRD,
// "Invalid Targets": it appears to succeed on its save, no die is rolled); one aimed at its caster that the DM runs tells the DM alone whom to leave out.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry, PRIES } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { derive } from "../src/derive.js";
import { apply, makeEntity } from "../src/engine.js";
import { pryBarred } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const A = { str: 10, dex: 14, con: 12, int: 18, wis: 16, cha: 12 };

// A wizard of level 15 (Mind Blank, Detect Thoughts, Locate Creature, Planar Binding) and a cleric of level 5 (Command) on open grass, and two
// guards in front of them: `shielded` gets Mind Blank, `plain` does not.
function table(seed = 7) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  s.settings.strikeFirst = "all";
  const pc = (id, sheet, pos) => {
    const e = makeEntity(derive(sheet).record, { id, kind: "pc", side: "party", owner: "pat", ownerName: "Pat", pos });
    e.sheet = structuredClone(sheet);
    s.entities[id] = e;
  };
  pc("wyn", { name: "Wyn", class: "wizard", level: 15, abilities: A, skills: ["arcana", "history"], spells: ["mind-blank", "detect-thoughts", "locate-creature", "planar-binding", "suggestion"] }, { q: 3, r: 3, z: 0 });
  pc("cleo", { name: "Cleo", class: "cleric", level: 5, abilities: A, skills: ["insight", "religion"], spells: ["command"] }, { q: 3, r: 4, z: 0 });
  const spawn = (at) => { const before = new Set(Object.keys(s.entities)); ok(apply(s, { type: "spawn", monster: "guard", at }, DM)); return Object.keys(s.entities).find((id) => !before.has(id)); };
  const shielded = spawn({ q: 4, r: 3 }), plain = spawn({ q: 4, r: 4 });
  s.entities[shielded].name = "Warden"; s.entities[plain].name = "Porter";
  return { s, shielded, plain };
}
const blank = (s, id) => ok(apply(s, { type: "cast", actor: "wyn", spell: "mind-blank", target: id }, DM));

test("the vocabulary: `pry` is one of PRIES on a spell aimed at creatures or at its caster; the hook is a bare modifier step", () => {
  const lint = (d) => lintEntry("spells", d, { strict: false });
  assert.deepEqual(PRIES, ["sense", "read", "locate", "learn", "watch", "control"]);
  for (const id of ["command", "detect-thoughts", "scrying", "mind-blank"]) assert.deepEqual(lint(SPELLS[id].def), [], id);
  const cmd = structuredClone(SPELLS.command.def);
  for (const bad of ["mind", true, ["control"]]) { const d = { ...cmd, pry: bad }; assert.ok(lint(d).some((p) => p.includes("`pry` is one of")), String(bad)); }
  const fire = structuredClone(SPELLS.fireball.def);
  assert.ok(lint({ ...fire, pry: "locate" }).some((p) => p.includes("not an area")), "not on an area");
  const mb = structuredClone(SPELLS["mind-blank"].def);
  mb.effects.push({ modifier: { on: "pry", op: "immune", value: 1 } });
  assert.ok(lint(mb).some((p) => p.includes("a modifier on pry is a modifier step")));
  mb.effects.splice(-1, 1, { modifier: { on: "pry", op: "advantage" } });
  assert.ok(lint(mb).some((p) => p.includes("a modifier on pry is a modifier step")));
});

test("which spells pry, and Mind Blank's tier (the gap that is left is the DM's: features, items, Wish)", () => {
  const pries = Object.fromEntries(Object.entries(SPELLS).filter(([, x]) => x.def.pry).map(([id, x]) => [id, x.def.pry]));
  assert.deepEqual(pries, {
    command: "control", "detect-evil-and-good": "locate", "detect-poison-and-disease": "locate", "detect-thoughts": "read", "locate-animals-or-plants": "locate",
    clairvoyance: "watch", "arcane-eye": "watch", divination: "learn", "locate-creature": "locate", scrying: "watch", commune: "learn",
    "commune-with-nature": "learn", "contact-other-plane": "learn", "legend-lore": "learn", "planar-binding": "control",
  });
  // The spells that control a mind through the Charmed condition are left to Mind Blank's Charmed immunity: no `pry` on them.
  for (const id of ["suggestion", "mass-suggestion", "dominate-person", "dominate-beast", "dominate-monster", "geas", "compulsion", "modify-memory"]) assert.equal(SPELLS[id].def.pry, undefined, id);
  const d = SPELLS["mind-blank"].def;
  assert.equal(d.tier, "assist");
  assert.deepEqual(d.effects.at(-1), { modifier: { on: "pry", op: "immune" } });
  const r = readEntry("spells", d);
  assert.deepEqual(r.problems, []);
  assert.ok(r.lines.some((l) => l.includes("a shield from spells that read its thoughts")), r.lines.join("\n"));
});

test("Command at a shielded creature: it appears to succeed on its save, no die is rolled, and nothing is held; the slot is spent", () => {
  const { s, shielded, plain } = table();
  blank(s, shielded);
  assert.equal(pryBarred(s, s.entities[shielded]), "Mind Blank");
  assert.equal(pryBarred(s, s.entities[plain]), null);
  const slots = s.entities.cleo.slots[1];
  const r = ok(apply(s, { type: "cast", actor: "cleo", spell: "command", target: shielded, choice: "grovel" }, DM));
  const save = r.events.find((e) => e.type === "save" && e.id === shielded);
  assert.deepEqual([save.success, save.invalid], [true, true], "appears to have succeeded");
  assert.equal(save.dice, undefined, "no die rolled");
  assert.equal(s.entities.cleo.slots[1], slots - 1, "the slot is still spent");
  assert.ok(!r.events.some((e) => e.type === "manual" && e.partial && /shielded/.test(e.text)));
  // The player is told a success, and not that it was invalid.
  const seen = viewEvents(r.events, s, PAT).find((e) => e.type === "save" && e.id === shielded);
  assert.equal(seen.success, true);
  assert.equal(seen.invalid, undefined);
  assert.ok(!r.events.some((e) => e.type === "cond" && e.id === shielded), "no condition and no command start on it");
  // The same cast at the creature without the shield (on a table of its own: the first cast started a fight) rolls its save.
  const t = table();
  blank(t.s, t.shielded);
  const r2 = ok(apply(t.s, { type: "cast", actor: "cleo", spell: "command", target: t.plain, choice: "grovel" }, DM));
  const save2 = r2.events.find((e) => e.type === "save" && e.id === t.plain);
  assert.equal(save2.invalid, undefined);
  assert.equal(save2.dice.length, 1, "a d20 rolled");
});

test("Planar Binding at a shielded creature does nothing to it", () => {
  const { s, shielded } = table();
  blank(s, shielded);
  s.entities.wyn.pos = { q: 5, r: 2, z: 0 };
  const r = ok(apply(s, { type: "cast", actor: "wyn", spell: "planar-binding", target: shielded }, DM));
  assert.ok(r.events.some((e) => e.type === "note" && e.id === shielded && /does nothing to Warden/.test(e.text)), JSON.stringify(r.events.map((e) => e.type)));
});

test("the shield ends with the spell: Command then works as ever", () => {
  const { s, shielded } = table();
  blank(s, shielded);
  const fx = s.effects.find((x) => x.name === "Mind Blank");
  ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
  assert.equal(pryBarred(s, s.entities[shielded]), null);
  const r = ok(apply(s, { type: "cast", actor: "cleo", spell: "command", target: shielded, choice: "grovel" }, DM));
  assert.equal(r.events.find((e) => e.type === "save" && e.id === shielded).invalid, undefined);
});

test("Detect Thoughts and Locate Creature, run by the DM: the DM alone is told which creatures are shielded; the players are sent the same either way", () => {
  const run = (shield, spell) => {
    const { s, shielded } = table();
    if (shield) blank(s, shielded);
    const r = ok(apply(s, { type: "cast", actor: "wyn", spell }, DM));
    return { s, r, shielded };
  };
  for (const spell of ["detect-thoughts", "locate-creature"]) {
    const yes = run(true, spell), no = run(false, spell);
    const notes = (r) => r.events.filter((e) => e.type === "manual" && e.partial && /shielded from spells/.test(e.text));
    assert.equal(notes(yes.r).length, 1, spell);
    assert.match(notes(yes.r)[0].text, /Warden \(Mind Blank\) is shielded from spells that (read its thoughts|find where it is)\. The DM leaves it out/);
    assert.ok(!/Porter/.test(notes(yes.r)[0].text), "only the shielded creature is named");
    assert.equal(notes(no.r).length, 0, `${spell}: nothing shielded, no note`);
    // A player is sent no partial note; the spell's own manual text reaches them in both.
    const pv = (x) => viewEvents(x.r.events, x.s, PAT).filter((e) => e.type === "manual");
    assert.deepEqual(pv(yes), pv(no), spell);
    assert.ok(pv(yes).some((e) => e.name === SPELLS[spell].name));
  }
});

test("a dead shielded creature and the caster itself are not named", () => {
  const { s, shielded } = table();
  blank(s, shielded);
  s.entities.wyn.slots[8]++;
  blank(s, "wyn");
  s.entities[shielded].dead = true; s.entities[shielded].hp = 0;
  const r = ok(apply(s, { type: "cast", actor: "wyn", spell: "detect-thoughts" }, DM));
  assert.ok(!r.events.some((e) => e.type === "manual" && e.partial && /shielded from spells/.test(e.text)));
});

test("the Charmed spells still fail through Mind Blank's Charmed immunity (unchanged)", () => {
  const { s, shielded } = table();
  blank(s, shielded);
  s.entities.wyn.pos = { q: 5, r: 2, z: 0 };
  ok(apply(s, { type: "cast", actor: "wyn", spell: "suggestion", target: shielded }, DM));
  assert.equal(s.entities[shielded].cond?.charmed, undefined);
});
