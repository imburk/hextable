// A name every object answers to is no id (code review of 2026-12-06, A1; issue #1378). `s.entities['__proto__']` is `Object.prototype`
// and `s.entities.constructor` is the `Object` function, both truthy: a handler that took one for a creature and wrote to it
// (`reveal`'s `hidden = true`, `claim`'s `owner`, `setAc`, `mend`) changed every object in the server process, on every table.
// This plays every action type, as the DM and as a player, with such names in every field its handler reads, and requires that each
// is refused or harmless: the game is byte-identical after a refusal, nothing in the game has another prototype after an action that
// went through, nothing throws, and `Object.prototype`, `Object` and the functions on them have exactly the properties they had.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, ACTION_TYPES } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const P = { role: "player", userId: "u1" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// The names of the issue, and three functions every object inherits (a write to one of those is a write to a function all objects share).
const NAMES = ["__proto__", "constructor", "prototype"];
const MORE = ["toString", "hasOwnProperty", "valueOf"];
// The fields that name creatures (engine.js, CREATURE_FIELDS), and those of them that are lists.
const CREATURE_FIELDS = ["actor", "target", "entity", "targets", "spare", "ids", "order", "deliver", "who"];
const LISTS = ["targets", "spare", "ids", "order"];
// Where such a field is not a creature, and its handler answers instead (engine.js, dispatch): `order` is a word for a companion's turn
// or a command.
const elsewhere = (role, a, k) => k === "order" && (a.type === "companionOrder" || a.type === "command");

// ----- what must not change outside the game -----
const SHARED = [["Object.prototype", Object.prototype], ["Object", Object], ["Function.prototype", Function.prototype], ["Array.prototype", Array.prototype], ["String.prototype", String.prototype],
  ...Object.getOwnPropertyNames(Object.prototype).filter((k) => k !== "__proto__" && typeof Object.prototype[k] === "function" && Object.prototype[k] !== Object).map((k) => [`Object.prototype.${k}`, Object.prototype[k]])];
const HAD = SHARED.map(([, o]) => new Map(Object.getOwnPropertyNames(o).map((k) => [k, Object.getOwnPropertyDescriptor(o, k)])));
// What an action changed on them, in words; each change is put back, so that one finding does not become every later one.
// `quick` (after every action) looks only for a property that was not there; a run of actions ends with the whole look.
function spoiled(quick = false) {
  const out = [];
  SHARED.forEach(([label, o], i) => {
    const had = HAD[i], now = Object.getOwnPropertyNames(o);
    if (now.length !== had.size) for (const k of now) if (!had.has(k)) { out.push(`${label}.${k} = ${JSON.stringify(o[k]) ?? typeof o[k]}`); delete o[k]; }
    if (quick) return;
    for (const [k, d] of had) {
      const n = Object.getOwnPropertyDescriptor(o, k);
      if (!n || n.value !== d.value || n.get !== d.get || n.set !== d.set) { out.push(`${label}.${k} was replaced`); Object.defineProperty(o, k, d); }
    }
  });
  return out;
}
// Every object of a game is a plain object or a list: `x[id] = v` with the id `__proto__` gives `x` another prototype and adds no entry.
function odd(v, path = "state", out = []) {
  if (v === null || typeof v !== "object") return out;
  const p = Object.getPrototypeOf(v);
  if (p !== (Array.isArray(v) ? Array.prototype : Object.prototype)) out.push(path);
  for (const k of Object.keys(v)) odd(v[k], `${path}.${k}`, out);
  return out;
}

const MARKET = { format: "hextable-market", v: 1, id: "port-goods", name: "Port city goods", version: 1,
  lists: [{ id: "standard", name: "Standard goods", lines: [{ id: "rope", name: "Rope", price: "1 GP", kind: "gear" }] }],
  stores: [{ id: "outfitter", name: "Outfitter", lists: ["standard"] }], loot: [{ id: "box", name: "A strongbox", lines: [{ id: "dagger", item: "dagger", qty: 2 }], coins: { gp: 5 } }] };

// ----- the game: the valley, with a player on the wizard and the cleric, a creature the party does not know of, and a few things to name -----
function base(fight) {
  const s = newGame(5);
  for (const id of ["wizard", "cleric"]) { s.entities[id].owner = "u1"; s.entities[id].ownerName = "Pat"; }
  const cl = s.entities.cleric;
  cl.spells.push("spirit-guardians", "bless"); cl.slots[3] = 1; cl.slotsMax = { ...cl.slotsMax, 3: 1 };
  ok(apply(s, { type: "spawn", monster: "ogre", name: "Grak", at: { q: -1, r: 3 }, hidden: true }, DM));
  ok(apply(s, { type: "cast", actor: "cleric", spell: "bless", targets: ["wizard", "fighter"] }, DM));
  ok(apply(s, { type: "follow", actor: "rogue", leader: "fighter" }, DM));
  // A market, a handout and (out of a fight, which has no scene) an open scene with someone in it: what the templates of `handout`, `sceneNpc` and `openShop` name (#1401, DEBT T177).
  ok(apply(s, { type: "market", add: MARKET }, DM));
  ok(apply(s, { type: "handout", handout: { title: "A map", text: "X marks it" } }, DM));
  if (!fight) { ok(apply(s, { type: "scene", scene: { title: "The inn" } }, DM)); ok(apply(s, { type: "sceneNpc", npc: { name: "Innkeeper" } }, DM)); }
  if (fight) ok(apply(s, { type: "startEncounter", center: { q: -7, r: 2 }, radius: 3 }, DM));
  return s;
}
// A table to play at: the game, a copy to put back after an action that went through, and its text to compare after refusals.
function table(fight) {
  const pristine = base(fight);
  return { s: structuredClone(pristine), pristine, json: JSON.stringify(pristine), found: [] };
}
const reset = (w) => { w.s = structuredClone(w.pristine); };
const say = (a) => { const t = JSON.stringify(a, (k, v) => (v === undefined ? "<undefined>" : v)); return t.length > 220 ? `${t.slice(0, 220)}…` : t; };

// Play one action. A finding is added to `w.found`; the answer is returned.
function play(w, action, ctx) {
  let r;
  try { r = apply(w.s, action, ctx); } catch (err) { r = { ok: false, threw: `${err?.name}: ${err?.message}` }; }
  const who = ctx.role;
  for (const what of spoiled(true)) w.found.push(`${who} ${say(action)}: ${what}`);
  if (r.threw) { w.found.push(`${who} ${say(action)} threw ${r.threw}`); reset(w); }
  else if (r.ok) { for (const path of odd(w.s)) w.found.push(`${who} ${say(action)}: ${path} has another prototype`); reset(w); }
  return r;
}
// After a run of actions: every refusal left the game as it was (an action that went through was put back at once).
function unchanged(w, what) {
  for (const x of spoiled()) w.found.push(`${what}: ${x}`);
  if (JSON.stringify(w.s) !== w.json) { w.found.push(`${what}: a refused action changed the game`); reset(w); }
  for (const path of odd(w.s)) { w.found.push(`${what}: ${path} has another prototype after a refusal`); reset(w); }
}

// A value as a JSON message carries it: `{"__proto__": 1}` there is an own entry, which a literal in code is not.
const keyed = (name, v) => JSON.parse(`{${JSON.stringify(name)}:${JSON.stringify(v)}}`);
const forms = (name) => [name, [name], ["wizard", name], keyed(name, { back: 1, side: 0 })];

// Actions as the DM and a player send them, complete enough for the handler to reach every id it reads.
const TEMPLATES = [
  { type: "reveal", actor: "wizard", hidden: true },
  { type: "claim", entity: "fighter", user: "u2", userName: "Sam" },
  { type: "release", entity: "wizard" },
  { type: "setAc", actor: "wizard", ac: 19 },
  { type: "mend", actor: "wizard", amount: 3 },
  { type: "setHp", actor: "wizard", hp: 3 },
  { type: "harm", actor: "wizard", amount: 2 },
  { type: "harm", target: "wizard", amount: 2, kind: "fire" },
  { type: "inspire", actor: "wizard", on: true },
  { type: "setSpeed", actor: "wizard", mode: "fly", feet: 30 },
  { type: "setSize", actor: "wizard", size: "large" },
  { type: "condition", actor: "wizard", condition: "prone", on: true },
  { type: "save", who: ["wizard"], ability: "dex", dc: 12 },
  { type: "save", who: "wizard", ability: "dex", dc: 12, damage: { dice: "1d4", type: "fire" } },
  { type: "remove", actor: "m2" },
  { type: "place", actor: "wizard", to: { q: -8, r: 4 } },
  { type: "place", who: ["wizard"], node: "x" },
  { type: "place", actor: "wizard", node: "x", pin: "p", entry: "e" },
  { type: "joinFight", who: ["wizard"] },
  { type: "startEncounter", center: { q: -7, r: 2 }, radius: 3, who: ["wizard"] },
  { type: "setLight", actor: "wizard", item: "torch" },
  { type: "bond", actor: "m2", to: "wizard", kind: "familiar" },
  { type: "bond", actor: "m2", to: null },
  { type: "companion", actor: "m2", auto: true },
  { type: "companionOrder", id: "m2", order: "after" },
  { type: "command", actor: "wizard", ids: ["m2"], order: "attack" },
  { type: "dismiss", actor: "wizard", id: "m2" },
  { type: "recall", actor: "wizard", id: "m2", at: { q: -8, r: 4 } },
  { type: "give", actor: "wizard", coins: { gp: 5 } },
  { type: "give", actor: "wizard", to: "cleric", item: "dagger" },
  { type: "pass", actor: "wizard", to: "cleric", item: "dagger" },
  { type: "offer", actor: "wizard", to: "cleric", item: "dagger" },
  { type: "equip", actor: "wizard", item: "dagger" },
  { type: "attune", actor: "wizard", item: "dagger" },
  { type: "rest", ids: ["wizard"] },
  { type: "shortRest", ids: ["wizard"] },
  { type: "spendHitDie", actor: "wizard", id: "wizard" },
  { type: "marchingOrder", order: ["wizard", "cleric"] },
  { type: "follow", actor: "wizard", leader: "cleric" },
  { type: "partyFollow", leader: "fighter", shape: "column" },
  { type: "formation", leader: "fighter", shape: "held" },
  { type: "formation", leader: "fighter", slots: { rogue: { back: 1, side: 0 } } },
  { type: "mount", actor: "wizard", mount: "fighter" },
  { type: "move", actor: "wizard", to: { q: -8, r: 4 } },
  { type: "attack", actor: "wizard", attack: "dagger", target: "m2" },
  { type: "attack", actor: "wizard", attack: "dagger", target: "m2", familiar: "m3" },
  { type: "attack", actor: "wizard", attack: "dagger", target: "m2", prey: "m3" },
  { type: "act", actor: "m2", action: "x", target: "wizard" },
  { type: "cast", actor: "wizard", spell: "magic-missile", targets: ["m2"] },
  { type: "cast", actor: "wizard", spell: "fire-bolt", target: "m2" },
  { type: "cast", actor: "cleric", spell: "spirit-guardians", slot: 3, spare: ["wizard"] },
  { type: "cast", actor: "cleric", spell: "cure-wounds", target: "wizard", deliver: "m2" },
  { type: "cast", actor: "cleric", spell: "bless", targets: ["wizard"], who: "foes" },
  { type: "endEffect", effect: "fx1" },
  { type: "endEffect", effect: "fx1", target: "wizard" },
  { type: "again", actor: "cleric", effect: "fx1" },
  { type: "moveZone", actor: "cleric", effect: "fx1", to: { q: -8, r: 4 } },
  { type: "feature", actor: "wizard", feature: "x", target: "cleric", of: "cleric" },
  { type: "use", actor: "wizard", item: "x", target: "cleric" },
  { type: "check", actor: "wizard", skill: "perception", of: "cleric" },
  { type: "check", actor: "wizard", ability: "str", target: "cleric" },
  { type: "stabilize", actor: "cleric", target: "wizard" },
  { type: "escape", actor: "wizard", from: "m2" },
  { type: "letGo", actor: "wizard", target: "m2" },
  { type: "hide", actor: "wizard" },
  { type: "search", actor: "wizard" },
  { type: "setObject", object: "x", state: "open" },
  { type: "revealRegion", region: "x", revealed: true },
  { type: "handout", handout: { id: "h1", title: "A map", text: "X marks it" } },
  { type: "showHandout", handout: "h1", to: ["u1"] },
  { type: "hideHandout", handout: "h1" },
  { type: "removeHandout", handout: "h1" },
  { type: "note", to: "u1", text: "psst" },
  { type: "say", as: "wizard", text: "Hello" },
  { type: "askCheck", actor: "wizard", skill: "perception" },
  { type: "scene", scene: { title: "The inn" } },
  { type: "sceneNpc", npc: { id: "npc1", name: "Innkeeper" } },
  { type: "setting", key: "sight", value: "rooms" },
  { type: "todoDone", n: 1 },
  { type: "sigil", who: "wizard", node: "x", entry: "e" },
  { type: "study", actor: "wizard", node: "x", entry: "e" },
  { type: "enter", pin: "x", who: ["wizard"] },
  { type: "leave", who: ["wizard"] },
  { type: "goTo", node: "x", who: ["wizard"] },
  { type: "forgetPlace", node: "x" },
  { type: "jump", pin: "x", who: "fighter", minutes: 5 },
  { type: "keepPlace", node: "x" },
  { type: "resetPlace", node: "x" },
  { type: "nodeAdd", node: { name: "A place", kind: "map", parent: "x" }, here: true },
  { type: "openShop", kind: "store", market: "port-goods", template: "outfitter", keeper: "m2" },
  { type: "showShop", shop: "x", to: ["u1"] },
  { type: "closeShop", shop: "x" },
  { type: "shopEdit", shop: "x", set: {} },
  { type: "revealGoods", shop: "x", lines: ["a"] },
  { type: "quote", actor: "wizard", shop: "x", line: "a" },
  { type: "buy", actor: "wizard", shop: "x", line: "a" },
  { type: "chipIn", actor: "cleric", buyer: "wizard", coins: { gp: 1 } },
  { type: "sell", actor: "wizard", shop: "x", item: "dagger" },
  { type: "exchange", actor: "wizard", shop: "x", from: "gp", n: 1, to: "sp" },
  { type: "take", actor: "wizard", shop: "x", coins: { gp: 1 } },
  { type: "legendary", actor: "m2", option: "x", target: "wizard" },
  { type: "legendarySet", actor: "m2", uses: 1 },
  { type: "stage", encounter: "x/y", creatures: [] },
  { type: "retire", module: "x" },
  { type: "prep", actor: "wizard", item: "x" },
  { type: "react", prompt: 1, take: null },
  { type: "reactions", actor: "wizard", set: {} },
  { type: "hitChoices", actor: "wizard", set: {} },
  { type: "levelUp", actor: "wizard" },
  { type: "refresh", actor: "wizard" },
  { type: "rollHp", actor: "wizard" },
  { type: "stepAway", user: "u1" },
  { type: "water", level: "x", region: "x", surface: 5 },
  { type: "endTurn", actor: "wizard" },
  { type: "spawn", monster: "goblin-warrior", at: { q: -3, r: 3 } },
  { type: "spawn", monster: "goblin-warrior", at: { q: -3, r: 3 }, slot: 3, caster: "wizard" },
  { type: "feature", actor: "wizard", feature: "wild-shape", form: "wolf" },
];
const byType = new Map(ACTION_TYPES.map((type) => [type, [{ type }, { type, actor: "wizard" }]]));
for (const t of TEMPLATES) byType.get(t.type)?.push(t);

// The fields of an action its handler reads (through a Proxy), on a table that is put back afterwards.
function reads(w, action, ctx) {
  const seen = new Set(Object.keys(action));
  const spy = new Proxy(action, { get: (o, k) => { if (typeof k === "string") seen.add(k); return o[k]; }, has: (o, k) => { if (typeof k === "string") seen.add(k); return k in o; } });
  try { apply(w.s, spy, ctx); } catch { /* the action as a Proxy cannot be kept: what it read by then is what counts */ }
  reset(w);
  seen.delete("type"); seen.delete("toJSON");
  return [...seen];
}
// An action of this type that goes as far into its handler as a guess can: every field the handler asks for is filled in, the creature
// fields with a creature that is there, the rest with `fill`, until it asks for nothing new.
function filled(w, type, fill, ctx) {
  const a = { type };
  for (let round = 0; round < 8; round++) {
    const fresh = reads(w, a, ctx).filter((k) => !(k in a));
    if (!fresh.length) break;
    for (const k of fresh) a[k] = CREATURE_FIELDS.includes(k) ? (LISTS.includes(k) ? ["wizard"] : "wizard") : fill;
  }
  return a;
}

// Each run of this file plays some 20,000 actions; a refusal costs half a millisecond (the copy `apply` keeps to put back).
test("a name every object has, in a field that names creatures, is no creature: refused for the DM and a player, in every action type", () => {
  const w = table(false), wrong = [];
  let tried = 0;
  for (const [role, ctx] of [["dm", DM], ["player", P]]) for (const type of ACTION_TYPES) {
    for (const tpl of byType.get(type)) for (const k of CREATURE_FIELDS) {
      // The bare action: each name in each creature field. An action as it is sent: where it names creatures, each name alone, in a list and in a list after a creature that is there.
      const bare = Object.keys(tpl).length === 1;
      if (!bare && !(k in tpl)) continue;
      for (const v of bare ? (role === "dm" ? [...NAMES, ...MORE] : NAMES) : NAMES.flatMap((n) => forms(n).slice(0, 3))) {
        const a = { ...structuredClone(tpl), [k]: v }, r = play(w, a, ctx);
        tried++;
        // `prototype` is on no plain object: to a player it is an id that is nothing; to the DM, whose handler answers for such an id, it need only be harmless.
        const named = role === "player" || [v].flat().some((n) => n in {});
        if (named && !elsewhere(role, a, k) && !(r.ok === false && r.error === "No such creature.")) wrong.push(`${role} ${say(a)}: ${say(r).slice(0, 120)}`);
      }
    }
    unchanged(w, `${role} ${type}`);
  }
  assert.ok(tried > 12000, `walked ${tried}`);
  assert.deepEqual(w.found, []);
  assert.deepEqual(wrong, [], "answered other than 'No such creature.'");
  assert.equal(({}).hidden, undefined);
});

// Every other field a handler reads (and the creature fields its handler answers for itself): an effect, an object, a place, a shop, a handout, a leader, a mount, a spell, an item...
// As the DM, each action type is also played filled in three ways, to get past what a handler checks first; in a fight, the actions as they are sent.
for (const [role, ctx, fight] of [["dm", DM, false], ["dm", DM, true], ["player", P, false]]) {
  test(`a name every object has is harmless in every field every action reads: as ${role === "dm" ? "the DM" : "a player"}${fight ? ", in a fight" : ""}`, () => {
    const w = table(fight);
    let tried = 0;
    for (const type of ACTION_TYPES) {
      const made = fight ? [] : (role === "dm" ? ["wizard", 1, true] : ["wizard"]).map((fill) => filled(w, type, fill, ctx));
      const seen = new Set();
      for (const tpl of [...byType.get(type).slice(fight ? 2 : 0), ...made]) {
        const key = JSON.stringify(tpl);
        if (seen.has(key)) continue;
        seen.add(key);
        for (const k of reads(w, structuredClone(tpl), ctx)) {
          if (CREATURE_FIELDS.includes(k) && !elsewhere(role, tpl, k)) continue;      // the test above plays those
          for (const name of NAMES) for (const v of forms(name)) {
            play(w, { ...structuredClone(tpl), [k]: v }, ctx);
            tried++;
          }
        }
      }
      unchanged(w, `${role} ${type}`);
    }
    assert.ok(tried > 1000, `walked ${tried}`);
    assert.deepEqual(w.found, []);
    assert.equal(({}).hidden, undefined);
  });
}

test("the DM tools that wrote to Object.prototype are refused, and nothing is written", () => {
  const s = base(false), before = JSON.stringify(s), names = Object.getOwnPropertyNames(Object.prototype).sort();
  for (const name of [...NAMES, ...MORE]) {
    for (const a of [
      { type: "reveal", actor: name, hidden: true },
      { type: "claim", entity: name, user: "u2", userName: "Sam" },
      { type: "setAc", actor: name, ac: 19 },
      { type: "mend", actor: name, amount: 3 },
      { type: "setSpeed", actor: name, mode: "fly", feet: 30 },
      { type: "inspire", actor: name, on: true },
    ]) {
      const r = apply(s, a, DM);
      assert.equal(r.ok, false, say(a));
      assert.equal(r.error, "No such creature.", say(a));
    }
  }
  assert.deepEqual(spoiled(), []);
  assert.deepEqual(Object.getOwnPropertyNames(Object.prototype).sort(), names);
  for (const k of ["hidden", "owner", "ownerName", "ac", "hp", "speed", "speedSet", "inspired"]) assert.equal(({})[k], undefined, k);
  assert.equal(JSON.stringify(s), before);
});

test("a name every object has is no monster, condition or spell either", () => {
  const s = base(false), before = JSON.stringify(s);
  for (const name of [...NAMES, ...MORE]) {
    assert.equal(apply(s, { type: "spawn", monster: name, at: { q: -3, r: 3 } }, DM).error, "Unknown monster.", name);
    assert.equal(apply(s, { type: "condition", actor: "wizard", condition: name, on: true }, DM).error, "Unknown condition.", name);
    assert.equal(apply(s, { type: "condition", actor: "wizard", condition: name, on: false }, DM).error, "Unknown condition.", name);
    assert.equal(apply(s, { type: "save", who: ["wizard"], ability: "dex", dc: 40, condition: name }, DM).error, "Unknown condition.", name);
    assert.equal(apply(s, { type: "cast", actor: "wizard", spell: name }, DM).ok, false, name);
  }
  assert.equal(JSON.stringify(s), before);
  assert.deepEqual(spoiled(), []);
});

test("valid ids are answered as before: the DM's tools still work on a creature that is there, and on what is not a creature of the map in play", () => {
  const s = base(false);
  ok(apply(s, { type: "reveal", actor: "m2", hidden: true }, DM));
  assert.equal(s.entities.m2.hidden, true);
  ok(apply(s, { type: "setAc", actor: "wizard", ac: 19 }, DM));
  assert.equal(s.entities.wizard.ac, 19);
  ok(apply(s, { type: "marchingOrder", order: ["wizard", "cleric"] }, DM));
  ok(apply(s, { type: "save", who: ["wizard", "cleric"], ability: "dex", dc: 12 }, DM));
  // An id that is nothing (the handler's answer, as before), and one that is not a string, are the DM's "No such creature." too.
  for (const v of ["m99", 7, { id: "wizard" }, [["wizard"]]]) assert.equal(apply(s, { type: "setAc", actor: v, ac: 12 }, DM).error, "No such creature.", say(v));
  // Glyph of Warding's `who` is a word, not a creature: the DM's cast is not refused for it.
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -3, r: 3 }, name: "Gob" }, DM)).events[0].id;
  Object.assign(s.entities[g], { spells: ["glyph-of-warding"], slots: { 3: 1 }, slotsMax: { 3: 1 }, level: 5 });
  const at = { q: s.entities[g].pos.q + 1, r: s.entities[g].pos.r };
  const r = apply(s, { type: "cast", actor: g, spell: "glyph-of-warding", slot: 3, choice: "fire", at, who: "foes" }, DM);
  assert.notEqual(r.error, "No such creature.");
});

// A content id on a sheet (#1401, DEBT T176): `CONTENT.classes.constructor` is the Object function, truthy, so a sheet whose class, weapon or spell
// was such a name threw deep in the build. It is refused in words, as any id that is nothing is, and nothing is written.
test("a name every object has, as a class, weapon or spell on a sheet, is refused in words and changes nothing", () => {
  const s = base(false), before = JSON.stringify(s);
  const A = { str: 12, dex: 14, con: 14, int: 17, wis: 12, cha: 10 };
  const fighter = { name: "Una", class: "fighter", level: 1, abilities: A, skills: ["athletics", "perception"], weapons: ["longsword"], choices: { "fighting-style": "defense" } };
  const wizard = { name: "Vee", class: "wizard", level: 1, abilities: A, skills: ["arcana", "history"], weapons: ["dagger"], spells: ["fire-bolt", "magic-missile", "burning-hands"] };
  const multi = { name: "Wen", classes: [{ class: "wizard", level: 2 }, { class: "fighter", level: 2 }], choices: { "fighting-style": "defense" }, abilities: A, skills: ["arcana", "history"], weapons: ["dagger"] };
  // The sheets as they are play: the refusals below are for the name, not for a sheet that was never good.
  for (const sh of [fighter, wizard, multi]) ok(apply(structuredClone(s), { type: "setSheet", sheet: sh }, DM));
  let tried = 0;
  for (const name of [...NAMES, ...MORE]) {
    const bad = [
      { ...fighter, class: name }, { ...fighter, weapons: [name] }, { ...fighter, weapons: ["longsword", name] },
      { ...wizard, class: name }, { ...wizard, spells: [name] }, { ...wizard, spells: ["fire-bolt", name] },
      { ...multi, classes: [{ class: name, level: 2 }, { class: "fighter", level: 2 }] }, { ...multi, classes: [{ class: "wizard", level: 2 }, { class: name, level: 2 }] },
    ];
    for (const sheet of bad) for (const a of [{ type: "setSheet", sheet }, { type: "setSheet", actor: "wizard", sheet }]) {
      let r;
      try { r = apply(s, a, DM); } catch (err) { assert.fail(`${say(a)} threw ${err.message}`); }
      assert.equal(r.ok, false, say(a));
      assert.match(r.error, /^That sheet can't be played yet\. /, say(a));
      tried++;
    }
    // A player offering it: the same words, and nothing is kept.
    const r = apply(s, { type: "offer", sheet: { ...fighter, class: name } }, { role: "player", userId: "u9" });
    assert.equal(r.ok, false, name);
    assert.match(r.error, /^That character can.t be offered\. /, name);
  }
  assert.ok(tried >= 90, `walked ${tried}`);
  assert.equal(JSON.stringify(s), before);
  assert.deepEqual(spoiled(), []);
});

// The templates above are the actions as the handlers read them (#1401, DEBT T177): `handout` takes `{ handout: {...} }`, `sceneNpc` an `npc`, `nodeAdd` a `node`, `openShop` a
// `kind`, a `market` and a `template`. With wrong field names they stopped at "needs a record" and never reached the ids behind them. Each goes through when its ids are
// real, and with a name every object has in place of the id it names, the refusal is that id's, not the record's.
test("the handout, scene, place and shop templates reach the ids behind them: real ids go through, a name every object has is refused as no such thing", () => {
  const fresh = () => table(false).s;
  const REAL = [
    { type: "handout", handout: { id: "h1", title: "A map", text: "X marks it" } }, { type: "handout", handout: { title: "Another", text: "Y" } },
    { type: "showHandout", handout: "h1", to: ["u1"] }, { type: "hideHandout", handout: "h1" }, { type: "removeHandout", handout: "h1" },
    { type: "sceneNpc", npc: { id: "npc1", name: "Innkeeper" } }, { type: "sceneNpc", npc: { id: "npc1" }, remove: true },
    { type: "nodeAdd", node: { name: "A place", kind: "scene" } },
    { type: "openShop", kind: "store", market: "port-goods", template: "outfitter", keeper: "m2" }, { type: "openShop", kind: "loot", market: "port-goods", template: "box" },
  ];
  for (const a of REAL) { const r = apply(fresh(), a, DM); assert.ok(r.ok, `${say(a)}: ${r.error}`); }
  let tried = 0;
  for (const name of [...NAMES, ...MORE]) {
    const WANT = [
      [{ type: "handout", handout: { id: name, title: "A map", text: "X" } }, "No such handout."],
      [{ type: "showHandout", handout: name, to: ["u1"] }, "No such handout."], [{ type: "hideHandout", handout: name }, "No such handout."], [{ type: "removeHandout", handout: name }, "No such handout."],
      [{ type: "sceneNpc", npc: { id: name, name: "Innkeeper" } }, "Nobody of that name is in the scene."],
      [{ type: "nodeAdd", node: { name: "A place", kind: "scene", parent: name } }, `There is no place "${name}" to put it under.`],
      [{ type: "openShop", kind: "store", market: name }, "No such market."],
      [{ type: "openShop", kind: "store", market: "port-goods", template: name }, `Port city goods has no store template "${name}".`],
      [{ type: "openShop", kind: "loot", market: "port-goods", template: name }, `Port city goods has no loot template "${name}".`],
    ];
    for (const [a, error] of WANT) {
      const s = fresh(), before = JSON.stringify(s), r = apply(s, a, DM);
      assert.equal(r.ok, false, say(a));
      assert.equal(r.error, error, say(a));
      assert.equal(JSON.stringify(s), before, `${say(a)} changed the game`);
      tried++;
    }
  }
  assert.ok(tried >= 50, `walked ${tried}`);
  assert.deepEqual(spoiled(), []);
});
