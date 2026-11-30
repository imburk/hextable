// Haste's extra action (issue #1066, DEBT T130): an `extraAction` part on the lasting effect, worked out when asked, not added to the turn's action.
import assert from "node:assert/strict";
import { test } from "node:test";
import { derive } from "../src/derive.js";
import { apply, makeEntity, current, blocked } from "../src/engine.js";
import { aiStep } from "../src/ai.js";
import { CONTENT } from "../src/content/index.js";
import { newGame } from "../src/scenario.js";
import { view } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const A = { str: 16, dex: 16, con: 12, int: 16, wis: 14, cha: 10 };
const fighter = { name: "Ur", class: "fighter", level: 5, abilities: A, skills: ["athletics", "survival"], weapons: ["longsword", "longbow"], shield: true };
const wizard = { name: "Vex", class: "wizard", level: 5, abilities: A, skills: ["arcana", "history"], spells: ["haste", "magic-missile"] };

function table({ foeAt = 1, monster = "goblin-warrior" } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  [["wiz", wizard, 0], ["ur", fighter, 1]].forEach(([id, sheet, q]) => {
    const e = makeEntity(derive(sheet).record, { id, kind: "pc", side: "party", pos: { q, r: 3, z: 0 } });
    e.sheet = structuredClone(sheet);
    s.entities[id] = e;
  });
  const foe = ok(apply(s, { type: "spawn", monster, at: { q: 1 + foeAt, r: 3 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[foe], { hp: 900, maxHp: 900, ac: 1 });
  s.foe = foe;
  ok(apply(s, { type: "startEncounter", center: { q: 3, r: 3 }, radius: 8 }, DM));
  return s;
}
const toTurn = (s, id) => { for (let i = 0; i < 12 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const haste = (s, target = "ur") => ok(apply(s, { type: "cast", actor: "wiz", spell: "haste", target }, DM));
// Haste on Ur, then Ur's turn with its main action spent on something that is not an attack (Dodge).
const hasted = () => { const s = table(); toTurn(s, "wiz"); haste(s); toTurn(s, "ur"); return s; };
const spendMain = (s) => ok(apply(s, { type: "dodge", actor: "ur" }, DM));
const atk = (s, foe = s.foe) => apply(s, { type: "attack", actor: "ur", target: foe, attack: s.entities.ur.attacks[0].id }, DM);
const why = (s, kind, time = "action") => blocked(s, s.entities.ur, time, kind);

test("Haste is automatic now: its data uses the extraAction step", () => {
  const sp = CONTENT.spells.haste;
  assert.equal(sp.tier, "auto");
  assert.deepEqual(sp.effects.find((x) => "extraAction" in x).extraAction, ["attack", "dash", "disengage", "hide", "utilize"]);
  assert.ok(!sp.effects.some((x) => "manual" in x));
});

test("the extra action is not added to the budget, and the part is on the effect", () => {
  const s = hasted();
  assert.equal(s.encounter.budget.action, 1);
  const fx = s.effects.find((x) => x.spell === "haste");
  assert.deepEqual(fx.parts.find((p) => p.extra).extra, ["attack", "dash", "disengage", "hide", "utilize"]);
});

test("with the main action spent, Dash, Disengage, Hide and Utilize each use the extra action", () => {
  for (const kind of ["dash", "disengage", "hide", "utilize"]) {
    const s = hasted();
    spendMain(s);
    if (kind === "hide") s.entities[s.foe].melded = true;      // nobody to see it
    assert.equal(s.encounter.budget.action, 0);
    assert.equal(why(s, kind), "", kind);
    if (kind === "dash") ok(apply(s, { type: "dash", actor: "ur" }, DM));
    if (kind === "disengage") ok(apply(s, { type: "disengage", actor: "ur" }, DM));
    if (kind === "hide") ok(apply(s, { type: "hide", actor: "ur" }, DM));
    if (kind === "utilize") ok(apply(s, { type: "shield", actor: "ur", on: false }, DM));      // doffing a Shield is the Utilize action
    assert.equal(s.encounter.budget.extraUsed, true, kind);
    assert.equal(s.encounter.budget.action, 0, kind);
    assert.notEqual(why(s, kind), "", `${kind} is used up`);
  }
});

test("Dash, Disengage and Hide spend the extra action first and leave the main action", () => {
  const s = hasted();
  ok(apply(s, { type: "dash", actor: "ur" }, DM));
  assert.equal(s.encounter.budget.action, 1);
  assert.equal(s.encounter.budget.extraUsed, true);
  ok(apply(s, { type: "disengage", actor: "ur" }, DM));
  assert.equal(s.encounter.budget.action, 0, "the second one is the main action's");
});

test("the Attack action spends the main action first, then the extra one makes exactly one attack", () => {
  const s = hasted();
  const b = () => s.encounter.budget;
  ok(atk(s));
  assert.equal(b().action, 0);
  assert.ok(!b().extraUsed, "the main action paid first");
  assert.ok(b().attacks, "the Extra Attack pool is the main action's");
  // Burn the pool.
  while (b().attacks) ok(atk(s));
  assert.equal(b().action, 0);
  assert.ok(!b().extraUsed);
  ok(atk(s));
  assert.equal(b().extraUsed, true, "the extra Attack action is spent");
  assert.ok(!b().attacks, "no Extra Attack pool beside the extra action");
  assert.equal(atk(s).ok, false, "one attack only");
});

test("the extra Attack action alone (main spent on Dodge) makes one attack, not Extra Attack's two", () => {
  const s = hasted();
  spendMain(s);
  const r = ok(atk(s));
  assert.equal(r.events.filter((e) => e.type === "attack").length, 1);
  assert.equal(s.encounter.budget.extraUsed, true);
  assert.ok(!s.encounter.budget.attacks);
  assert.equal(atk(s).ok, false);
});

test("Magic, Dodge, Search, Help, Ready and casting a spell are refused when only the extra action is left", () => {
  const s = hasted();
  spendMain(s);
  for (const kind of [null, "magic", "dodge", "search", "help", "ready"]) assert.notEqual(why(s, kind), "", String(kind));
  assert.equal(apply(s, { type: "dodge", actor: "ur" }, DM).ok, false);
  assert.equal(apply(s, { type: "search", actor: "ur" }, DM).ok, false);
  assert.ok(!s.encounter.budget.extraUsed, "a refusal changes nothing");
  const w = table();
  toTurn(w, "wiz");
  ok(apply(w, { type: "cast", actor: "wiz", spell: "haste", target: "wiz" }, DM));
  assert.equal(w.encounter.budget.action, 0);
  const r = apply(w, { type: "cast", actor: "wiz", spell: "magic-missile", target: w.foe }, DM);
  assert.equal(r.ok, false, "a spell is not an Attack, Dash, Disengage, Hide or Utilize");
});

test("an unused extra action is lost at the end of the turn, and the next turn has its own", () => {
  const s = hasted();
  ok(apply(s, { type: "endTurn", actor: "ur" }, DM));
  toTurn(s, "ur");
  assert.ok(!s.encounter.budget.extraUsed);
  ok(apply(s, { type: "dash", actor: "ur" }, DM));
  assert.equal(s.encounter.budget.extraUsed, true);
  ok(apply(s, { type: "endTurn", actor: "ur" }, DM));
  toTurn(s, "ur");
  assert.ok(!s.encounter.budget.extraUsed, "a fresh budget, a fresh extra action");
});

test("one granted mid-turn by a cast in the creature's own turn is usable at once", () => {
  const s = table();
  toTurn(s, "wiz");
  haste(s, "wiz");
  assert.equal(s.encounter.budget.action, 0);
  assert.equal(blocked(s, s.entities.wiz, "action", "dash"), "");
  ok(apply(s, { type: "dash", actor: "wiz" }, DM));
  assert.equal(s.encounter.budget.extraUsed, true);
});

test("a creature that is not on its own turn has no extra action to use", () => {
  const s = hasted();
  toTurn(s, "wiz");
  assert.notEqual(blocked(s, s.entities.ur, "action", "dash"), "");
});

test("Command's Halt takes the extra action too", () => {
  const s = table();
  s.entities.wiz.spells = [...(s.entities.wiz.spells ?? [])];
  toTurn(s, "wiz");
  haste(s);
  // A Halt put on Ur by a cast of Command: carried out at the start of its next turn.
  const fx = s.effects.find((x) => x.spell === "haste");
  fx.parts.push({ target: "ur", command: "halt", ends: { on: "turnEnd", who: "ur" } });
  toTurn(s, "ur");
  assert.equal(s.encounter.budget.action, 0);
  assert.equal(s.encounter.budget.extraUsed, true);
  assert.notEqual(why(s, "dash"), "");
  assert.equal(apply(s, { type: "dash", actor: "ur" }, DM).ok, false);
});

test("the effect ending removes the extra action, mid-turn too", () => {
  const s = hasted();
  spendMain(s);
  assert.equal(why(s, "dash"), "");
  ok(apply(s, { type: "endEffect", actor: "wiz", effect: s.effects.find((x) => x.spell === "haste").id }, DM));
  assert.notEqual(why(s, "dash"), "");
  assert.equal(apply(s, { type: "dash", actor: "ur" }, DM).ok, false);
});

test("a kind the part does not name is refused", () => {
  const s = hasted();
  spendMain(s);
  s.effects.find((x) => x.spell === "haste").parts.find((p) => p.extra).extra = ["dash"];
  assert.equal(why(s, "dash"), "");
  assert.notEqual(why(s, "attack"), "");
  assert.notEqual(why(s, "hide"), "");
});

test("players are sent a hasted party member's part; a hidden hasted foe has no effect entry and its turn's budget carries no extraUsed", () => {
  const s = hasted();
  const PAT = { role: "player", userId: "p" };
  const mine = view(s, PAT).effects.find((x) => x.spell === "haste");
  assert.deepEqual(mine.parts.find((p) => p.extra), { target: "ur", extra: ["attack", "dash", "disengage", "hide", "utilize"] });
  // A foe the party does not know of, hasted by a hidden source, on its own turn.
  const g = s.foe;
  s.entities[g].hidden = true;
  s.effects.push({ id: "fxh", name: "Haste", spell: "haste", source: g, conc: false, lasts: "", until: null, parts: [{ target: g, extra: ["attack", "dash"] }] });
  toTurn(s, g);
  s.entities[g].hidden = true;
  const v = view(s, PAT);
  assert.ok(!v.effects.some((x) => x.id === "fxh"), "no effect entry for the hidden foe");
  assert.ok(!JSON.stringify(v).includes("extraUsed"), "the budget carries no extraUsed");
  assert.ok(!JSON.stringify(v.effects).includes('"extra"') || v.effects.every((x) => x.parts.every((p) => p.target !== g)));
});

test("the monster AI uses a hasted monster's extra action: one more attack", () => {
  const s = table();
  const g = s.foe;
  const m = s.entities[g];
  m.side = "foe";
  const fx = { id: "fxh", name: "Haste", spell: "haste", source: "wiz", conc: false, lasts: "", until: null, parts: [{ target: g, extra: ["attack", "dash", "disengage", "hide", "utilize"] }] };
  s.effects.push(fx);
  toTurn(s, g);
  Object.assign(s.entities.ur, { hp: 900, maxHp: 900, ac: 1 });
  let hits = 0;
  for (let i = 0; i < 12 && current(s) === g; i++) {
    const p = aiStep(s, g);
    if (!p || p.type === "endTurn") break;
    const r = apply(s, p, DM);
    assert.ok(r.ok, r.error);
    hits += r.events.filter((e) => e.type === "attack" && e.actor === g).length;
  }
  const plain = (() => { const t = table(); const mm = t.entities[t.foe]; mm.side = "foe"; toTurn(t, t.foe); let n = 0; for (let i = 0; i < 12 && current(t) === t.foe; i++) { const p = aiStep(t, t.foe); if (!p || (p).type === "endTurn") break; const r = apply(t, p, DM); if (!r.ok) break; n += r.events.filter((e) => e.type === "attack" && e.actor === t.foe).length; } return n; })();
  assert.ok(hits > plain, `hasted ${hits} vs plain ${plain}`);
});

test("the monster AI Dashes with the extra action when it cannot reach", () => {
  const s = table({ foeAt: 9, monster: "zombie" });
  const g = s.foe;
  s.entities[g].side = "foe";
  s.effects.push({ id: "fxh", name: "Haste", spell: "haste", source: "wiz", conc: false, lasts: "", until: null, parts: [{ target: g, extra: ["attack", "dash"] }] });
  toTurn(s, g);
  const seen = [];
  for (let i = 0; i < 12 && current(s) === g; i++) {
    const p = aiStep(s, g);
    const a = p;
    if (!a || a.type === "endTurn") break;
    seen.push(a.type);
    const r = apply(s, a, DM);
    assert.ok(r.ok, r.error);
  }
  assert.ok(seen.includes("dash"), seen.join(","));
  assert.equal(s.encounter.budget.extraUsed, true, "the Dash was the extra action");
});
