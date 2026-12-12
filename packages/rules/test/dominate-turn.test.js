// #1703 (DEBT T405 (3), (7), (8), (9)): a party caster's player plays the turn of a foe its Dominate spell holds (docs/specs/companions.md, "Amendment: Dominate ...", the part on #1703).
//   - The caster's player alone is told the turn is theirs (`commandedTurn`), in words made from the name the party knows the foe by; nobody else, and nothing of a foe the party does not know of.
//   - A player's Reaction command is judged as the party can know the foe: whether it has spent its Reaction is never a refusal (the DM is told); what the party sees (dead, down, Incapacitated) is.
//   - A thrall that dies obeys nothing: its command goes at once; it keeps its bond until the spell ends and its place in the order as every dead foe does.
// Every cast and command goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, ownerOf } from "../src/engine.js";
import { view, viewEvents } from "../src/view.js";
import { newGame } from "../src/scenario.js";
import { THRALL_FIELDS } from "../src/view-fields.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const SAM = { role: "player", userId: "sam" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "should be refused"); assert.match(r.error, re); };

function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.encounter = null; s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -2, 0], ["rogue", -4, 4], ["cleric", -1, 1]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1, 7: 1, 8: 2, 9: 1 };
  Object.assign(s.entities.wizard, { slots: { ...slots }, slotsMax: { ...slots } });
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  Object.assign(s.entities.wizard, { owner: "pat", ownerName: "Pat" });
  Object.assign(s.entities.fighter, { owner: "sam", ownerName: "Sam" });
  s.entities.wizard.spells.push("dominate-monster");
  return s;
}
const spawn = (s, q, r, name) => { const e = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r }, ...(name ? { name } : {}) }, DM)).events[0].id]; e.hp = e.maxHp = 300; return e; };
// Ends turns until it is `id`'s, and returns every event of the way.
const turnOf = (s, id) => { const evs = []; for (let i = 0; i < 60 && current(s) !== id; i++) evs.push(...ok(apply(s, { type: "endTurn", actor: current(s) }, DM)).events); assert.equal(current(s), id); return evs; };
// A foe held by the party's wizard; a second foe keeps the fight going when the first dies.
function held() {
  const s = field(), g = spawn(s, 3, 0, "Brute");
  spawn(s, 6, 0, "Other");
  g.saveBonus = { wis: -30 };
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
  turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "dominate-monster", target: g.id }, PAT));
  assert.ok(g.bond?.dominated, "the bond was made");
  return { s, g };
}
const prompts = (evs, viewer, s) => viewEvents(evs, s, viewer).filter((e) => e.type === "commandedTurn");

// ---------- (3), (7): the prompt ----------

test("the commanded turn of a foe the party sees is the caster's player's, and they alone are told: its id, the caster, the order, words of their own", () => {
  const { s, g } = held();
  ok(apply(s, { type: "command", actor: "wizard", ids: [g.id], order: "attack the other goblin" }, PAT));
  const evs = turnOf(s, g.id);
  const raw = evs.find((e) => e.type === "commandedTurn");
  assert.ok(raw && raw.to === "pat" && raw.id === g.id, "the engine raised it for Pat");
  assert.equal(ownerOf(s, g), "pat");
  assert.deepEqual(prompts(evs, PAT, s), [{ type: "commandedTurn", id: g.id, by: "wizard", order: "attack the other goblin", text: "Brute is yours this turn: Tavin commands it." }]);
  assert.deepEqual(prompts(evs, SAM, s), [], "Sam is told nothing");
  assert.deepEqual(prompts(evs, DM, s), [raw], "the DM has the engine's own");
  // What Pat is sent besides is what Sam is: the turn is the foe's, as anyone sees it.
  const strip = (v) => v.filter((e) => e.type !== "commandedTurn");
  assert.deepEqual(strip(viewEvents(evs, s, PAT)), viewEvents(evs, s, SAM));
  // Pat plays it; Sam may not.
  ok(apply(s, { type: "move", actor: g.id, to: { q: 4, r: 0 } }, PAT));
  no(apply(s, { type: "move", actor: g.id, to: { q: 5, r: 0 } }, SAM), /isn't yours/);
  ok(apply(s, { type: "endTurn", actor: g.id }, PAT));
});

test("the prompt names the foe as the party knows it (a foe in a form is the Beast), never by the engine's words", () => {
  const { s, g } = held();
  ok(apply(s, { type: "command", actor: "wizard", ids: [g.id] }, PAT));
  const evs = turnOf(s, g.id);
  g.form = { name: "Wolf", block: "wolf", kept: {}, absent: [] };
  const [p] = prompts(evs, PAT, s);
  assert.equal(p.text, "Wolf is yours this turn: Tavin commands it.");
  assert.equal(p.order, undefined, "no order given, none told");
  assert.doesNotMatch(JSON.stringify(p), /Brute/);
});

test("a thrall the party does not know of at its turn: no prompt to anyone but the DM", () => {
  const { s, g } = held();
  ok(apply(s, { type: "command", actor: "wizard", ids: [g.id], order: "hide" }, PAT));
  g.hidden = true;
  const evs = turnOf(s, g.id);
  assert.ok(evs.some((e) => e.type === "commandedTurn"), "the engine raised it");
  for (const v of [PAT, SAM]) assert.doesNotMatch(JSON.stringify(viewEvents(evs, s, v)), /commandedTurn|hide/);
});

test("with no command its turn is the DM's and nobody is prompted", () => {
  const { s, g } = held();
  const evs = turnOf(s, g.id);
  assert.equal(ownerOf(s, g), null);
  assert.ok(!evs.some((e) => e.type === "commandedTurn"));
});

// ---------- (8): the Reaction command, judged as the party can know the foe ----------

test("a player's Reaction command to a thrall whose Reaction is spent is taken: the caster's Reaction goes, the DM is told it had none, and Pat and Sam are sent what they are with one left", () => {
  const run = (spent) => {
    const { s, g } = held();
    if (spent) g.reactionUsed = true;
    const r = ok(apply(s, { type: "command", actor: "wizard", ids: [g.id], reaction: true }, PAT));
    assert.equal(s.entities.wizard.reactionUsed, true, "the caster's Reaction is spent");
    assert.equal(g.reactionUsed, true);
    const said = r.events.filter((e) => e.type === "manual").map((e) => e.text).join(" ");
    assert.match(said, spent ? /had already spent its Reaction, so it takes none/ : /the DM plays Brute's Reaction/);
    return { s, r };
  };
  const a = run(false), b = run(true);
  for (const v of [PAT, SAM]) {
    assert.equal(JSON.stringify(viewEvents(b.r.events, b.s, v)), JSON.stringify(viewEvents(a.r.events, a.s, v)), `${v.userId}: the same events`);
    assert.equal(JSON.stringify(view(b.s, v)), JSON.stringify(view(a.s, v)), `${v.userId}: the same view`);
  }
});

test("the DM's Reaction command is still refused for a spent Reaction; a player's is refused for what the party sees (Incapacitated), and changes nothing", () => {
  const { s, g } = held();
  const same = (f) => { const before = JSON.stringify(s); f(); assert.equal(JSON.stringify(s), before); };
  g.reactionUsed = true;
  same(() => no(apply(s, { type: "command", actor: "wizard", ids: [g.id], reaction: true }, DM), /Brute has no Reaction left to take/));
  g.reactionUsed = false;
  g.cond.stunned = { source: null };
  same(() => no(apply(s, { type: "command", actor: "wizard", ids: [g.id], reaction: true }, PAT), /Brute has no Reaction left to take/));
  delete g.cond.stunned;
  s.entities.wizard.reactionUsed = true;
  same(() => no(apply(s, { type: "command", actor: "wizard", ids: [g.id], reaction: true }, PAT), /Tavin has no Reaction left to spend/));
});

// ---------- (9): a thrall that dies ----------

test("a thrall that dies with a command waiting obeys nothing: the command goes at once, the bond stays with the spell, and it keeps its place in the order as a dead foe does", () => {
  const { s, g } = held();
  const other = Object.values(s.entities).find((e) => e.name === "Other");
  ok(apply(s, { type: "command", actor: "wizard", ids: [g.id], order: "charge" }, PAT));
  assert.ok(g.bond.commanded);
  ok(apply(s, { type: "harm", actor: g.id, amount: 5000 }, DM));
  assert.equal(g.dead, true);
  assert.equal(g.bond.commanded, null, "no command on a corpse");
  assert.ok(g.bond.dominated, "the bond goes with the spell, not with the death");
  spawn(s, 8, 0, "Third");      // keeps the fight going
  ok(apply(s, { type: "harm", actor: other.id, amount: 5000 }, DM));      // a foe that is not held, for the order's sake
  const ids = s.encounter.order.map((o) => o.id);
  assert.ok(ids.includes(g.id) && ids.includes(other.id), "both dead foes stay in the order");
  for (let i = 0; i < 12; i++) { assert.notEqual(current(s), g.id, "its turns are passed over"); ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); }
});

test("a thrall that dies on its commanded turn is no longer the caster's player's", () => {
  const { s, g } = held();
  ok(apply(s, { type: "command", actor: "wizard", ids: [g.id] }, PAT));
  turnOf(s, g.id);
  assert.equal(ownerOf(s, g), "pat");
  ok(apply(s, { type: "harm", actor: g.id, amount: 5000 }, DM));
  assert.equal(g.bond.commanded, null);
  assert.equal(ownerOf(s, g), null);
  no(apply(s, { type: "endTurn", actor: g.id }, PAT), /isn't yours/);
});

// ---------- the controls: what the caster's player is sent on the commanded turn (view.js, thrallView) ----------

const FOE_KEYS = ["id", "name", "kind", "side", "tpl", "size", "pos", "look", "dead", "hp", "health", "cond"];
test("on the commanded turn the caster's player alone is sent the foe's own actions, Speeds and the turn's budget, and the mark; nothing else of it", () => {
  const { s, g } = held();
  ok(apply(s, { type: "command", actor: "wizard", ids: [g.id] }, PAT));
  const before = { pat: view(s, PAT), sam: view(s, SAM) };
  assert.equal(before.pat.entities[g.id].commanded, undefined, "not before its turn");
  turnOf(s, g.id);
  const pat = view(s, PAT), sam = view(s, SAM), rec = pat.entities[g.id];
  assert.equal(rec.commanded, true);
  assert.deepEqual(rec.actions, g.actions);
  assert.deepEqual(rec.attacks, g.attacks);
  assert.equal(rec.speed, g.speed);
  assert.deepEqual(pat.encounter.budget, s.encounter.budget);
  s.encounter.budget.servant = { m99: { move: 30 } };      // a budget key that names another creature (an Unseen Servant's) is never sent
  const turnKeys = new Set(["move", "action", "bonus", "dashes", "attacks", "bonusAttacks", "extraUsed"]);
  assert.deepEqual(Object.keys(view(s, PAT).encounter.budget).filter((k) => !turnKeys.has(k)), [], "only the turn's own budget fields");
  assert.doesNotMatch(JSON.stringify(view(s, PAT)), /m99/);
  delete s.encounter.budget.servant;
  assert.ok(pat.encounter.budget.action === 1 && pat.encounter.budget.move > 0, "a fresh turn's budget");
  const allowed = new Set([...FOE_KEYS, "commanded", "actions", "attacks", "speed", "speeds", "spent", "charges"]);
  assert.deepEqual(Object.keys(rec).filter((k) => !allowed.has(k)), [], "no other field of the foe");
  for (const k of ["maxHp", "ac", "abil", "saves", "bond", "reactionUsed", "senses", "traits"]) assert.equal(rec[k], undefined, k);
  assert.equal(pat.entities[g.id].hp, 1, "its Hit Points are still only up or down");
  // Sam is sent what Sam would be with no command at all.
  assert.equal(sam.entities[g.id].commanded, undefined);
  assert.deepEqual(sam.encounter.budget, { move: 0, action: 0, bonus: 0 });
  assert.deepEqual(Object.keys(sam.entities[g.id]), FOE_KEYS.filter((k) => k in sam.entities[g.id]));
  // The budget follows the turn: spent, it shows spent.
  ok(apply(s, { type: "move", actor: g.id, to: { q: 5, r: 0 } }, PAT));
  assert.ok(view(s, PAT).encounter.budget.move < pat.encounter.budget.move, "its move is spent");
  ok(apply(s, { type: "act", actor: g.id, action: "scimitar", target: Object.values(s.entities).find((e) => e.name === "Other").id }, PAT));
  assert.equal(view(s, PAT).encounter.budget.action, 0);
  // Its turn over, nothing is left of it.
  ok(apply(s, { type: "endTurn", actor: g.id }, PAT));
  const after = view(s, PAT);
  assert.equal(after.entities[g.id].commanded, undefined);
  assert.equal(after.entities[g.id].actions, undefined);
});

test("on an uncommanded turn of the foe, and on a commanded one the party cannot see, the caster's player is sent nothing more", () => {
  const { s, g } = held();
  turnOf(s, g.id);
  assert.equal(view(s, PAT).entities[g.id].commanded, undefined, "uncommanded: the DM's");
  assert.deepEqual(view(s, PAT).encounter.budget, { move: 0, action: 0, bonus: 0 });
  ok(apply(s, { type: "endTurn", actor: g.id }, DM));
  turnOf(s, "wizard");
  ok(apply(s, { type: "command", actor: "wizard", ids: [g.id] }, PAT));
  g.hidden = true;
  turnOf(s, g.id);
  assert.equal(ownerOf(s, g), "pat");
  const v = view(s, PAT);
  assert.equal(v.entities[g.id], undefined, "not in the view at all");
  assert.doesNotMatch(JSON.stringify(v), /"commanded":true|scimitar/);
});

// ---------- #1712 (DEBT T405 (3)): the held foe's own spells and features, on the commanded turn ----------
// A Mage's Spellcasting is lines of the stat block (`feats`, each with `freeCast` spells and uses a day), as the engine reads a monster's. The caster's player alone is sent them on the commanded turn, with what is left
// of their uses and the DC and attack bonus its casts use, never its ability scores, its Reaction line (Counterspell and Shield are set by standing instruction), its traits or its bond.
function heldMage() {
  const s = field();
  const g = s.entities[ok(apply(s, { type: "spawn", monster: "mage", at: { q: 3, r: 0 }, name: "Brute" }, DM)).events[0].id];
  const o = spawn(s, 6, 0, "Other");
  g.hp = g.maxHp = 300; g.saveBonus = { wis: -30 };
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
  turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "dominate-monster", target: g.id }, PAT));
  return { s, g, o };
}
const CASTING = ["feats", "uses", "castStats", "spells", "slots", "slotsMax", "pact"];
test("on the commanded turn the caster's player alone is sent the foe's spell lines and features with their uses left, and the DC and attack bonus its casts use; nothing else", () => {
  const { s, g } = heldMage();
  ok(apply(s, { type: "command", actor: "wizard", ids: [g.id] }, PAT));
  const quiet = { pat: view(s, PAT).entities[g.id], sam: view(s, SAM).entities[g.id] };
  for (const k of CASTING) assert.equal(quiet.pat[k], undefined, `${k}: not before its turn`);
  turnOf(s, g.id);
  const rec = view(s, PAT).entities[g.id], sam = view(s, SAM).entities[g.id];
  assert.deepEqual(rec.feats.map((f) => f.id), ["spellcasting-1", "spellcasting-2", "spellcasting-3", "spellcasting-4", "spellcasting-5"], "the lines it can cast on its turn; the Reaction line (Counterspell, Shield) is not sent");
  assert.deepEqual(rec.feats[1], { id: "spellcasting-2", name: "Spellcasting", freeCast: { spells: ["fireball"], level: 4 }, uses: { max: 2, recharge: "long" } });
  assert.deepEqual(rec.uses, { "spellcasting-2": 2, "spellcasting-3": 2, "spellcasting-4": 1, "spellcasting-5": 1 }, "uses left of those lines only: not secondWind, not the Reaction line");
  assert.deepEqual(rec.castStats, { dc: 14, attack: 6 });
  for (const k of ["abil", "castAbil", "spellAbil", "prof", "saveBonus", "features", "legendary", "traits", "bond", "reactionUsed", "maxHp", "ac"]) assert.equal(rec[k], undefined, k);
  assert.doesNotMatch(JSON.stringify(rec), /counterspell|protective-magic|"shield"/);
  const allowed = new Set([...FOE_KEYS, ...Object.keys(THRALL_FIELDS)]);      // what the record adds to a seen foe's is what THRALL_FIELDS (view-fields.js) names
  assert.deepEqual(Object.keys(rec).filter((k) => !allowed.has(k)), [], "every added field is classified in THRALL_FIELDS");
  assert.deepEqual(CASTING.filter((k) => !Object.hasOwn(THRALL_FIELDS, k)), [], "and so are the casting fields");
  assert.deepEqual(Object.keys(sam).filter((k) => !FOE_KEYS.includes(k)), [], "Sam is sent no more of it");
  for (const k of CASTING) assert.equal(sam[k], undefined, `Sam: ${k}`);
  assert.equal(view(s, DM).entities[g.id].feats.length, 6, "the DM has the record");
});

test("the caster's player casts the foe's spells through its lines on the commanded turn: a line's uses fall in their view, and the engine refuses the same cast off that turn and from another player", () => {
  const { s, g, o } = heldMage();
  ok(apply(s, { type: "command", actor: "wizard", ids: [g.id] }, PAT));
  no(apply(s, { type: "cast", actor: g.id, spell: "light", target: g.id, via: "spellcasting-1" }, PAT), /isn't yours/);
  turnOf(s, g.id);
  no(apply(s, { type: "cast", actor: g.id, spell: "light", target: g.id, via: "spellcasting-1" }, SAM), /isn't yours/);
  const left = () => view(s, PAT).entities[g.id].uses["spellcasting-3"];
  assert.equal(left(), 2);
  ok(apply(s, { type: "cast", actor: g.id, spell: "invisibility", target: g.id, via: "spellcasting-3" }, PAT));
  assert.equal(left(), 1, "the use is spent, and Pat sees it");
  assert.equal(view(s, SAM).entities[g.id].uses, undefined);
  ok(apply(s, { type: "endTurn", actor: g.id }, PAT));
  for (const k of CASTING) assert.equal(view(s, PAT).entities[g.id][k], undefined, `${k}: gone with the turn`);
  // The foe's next turn is uncommanded: the DM's, and the same cast is refused to Pat.
  turnOf(s, g.id);
  no(apply(s, { type: "cast", actor: g.id, spell: "light", target: g.id, via: "spellcasting-1" }, PAT), /isn't yours/);
  for (const k of CASTING) assert.equal(view(s, PAT).entities[g.id][k], undefined, `${k}: nothing on an uncommanded turn`);
  ok(apply(s, { type: "cast", actor: g.id, spell: "light", target: g.id, via: "spellcasting-1" }, DM));
  assert.ok(o.hp > 0);
});

test("a held foe with spell slots and a feature of its own: slots, spells and the feature's uses are sent on the commanded turn, and the caster's player may cast and use them", () => {
  const { s, g } = held();
  Object.assign(g, { spells: ["magic-missile"], castAbil: "int", prof: 3, abil: { ...g.abil, int: 16 }, slots: { 1: 2 }, slotsMax: { 1: 2 } });
  const fighter = s.entities.fighter;
  g.feats = [...structuredClone(fighter.feats.filter((f) => f.id === "second-wind")), { id: "pride", name: "Pride", modifiers: [{ op: "add", key: "ac", value: 9 }] }];
  g.uses = { ...g.uses, "second-wind": 2, pride: 1 };
  ok(apply(s, { type: "command", actor: "wizard", ids: [g.id] }, PAT));
  turnOf(s, g.id);
  const rec = view(s, PAT).entities[g.id];
  assert.deepEqual(rec.feats.map((f) => f.id), ["second-wind"], "a feature to use, not a trait that only changes a number");
  assert.deepEqual(rec.uses, { "second-wind": 2 });
  assert.deepEqual([rec.spells, rec.slots, rec.slotsMax], [["magic-missile"], { 1: 2 }, { 1: 2 }]);
  assert.deepEqual(rec.castStats, { dc: 8 + 3 + 3, attack: 6 });
  assert.equal(rec.abil, undefined);
  g.hp = 10;
  ok(apply(s, { type: "feature", actor: g.id, feature: "second-wind" }, PAT));
  assert.equal(view(s, PAT).entities[g.id].uses["second-wind"], 1);
  ok(apply(s, { type: "cast", actor: g.id, spell: "magic-missile", target: Object.values(s.entities).find((e) => e.name === "Other").id, slot: 1 }, PAT));
  assert.equal(view(s, PAT).entities[g.id].slots[1], 1);
  ok(apply(s, { type: "endTurn", actor: g.id }, PAT));
  turnOf(s, g.id);
  no(apply(s, { type: "feature", actor: g.id, feature: "second-wind" }, PAT), /isn't yours/);
});

test("a homebrew foe on its commanded turn is sent none of the casting fields (its block is its controller's alone, and a foe is the DM's); its actions and Speeds go as any foe's", () => {
  const { s, g } = heldMage();
  g.tpl = "hb-mage";
  ok(apply(s, { type: "command", actor: "wizard", ids: [g.id] }, PAT));
  turnOf(s, g.id);
  const rec = view(s, PAT).entities[g.id];
  assert.equal(rec.commanded, true, "the controls of #1703 are as they were");
  assert.ok(Array.isArray(rec.actions) && rec.speed > 0);
  for (const k of CASTING) assert.equal(rec[k], undefined, k);
  assert.doesNotMatch(JSON.stringify(view(s, PAT)), /spellcasting-3|castStats/);
  g.tpl = "mage";
  assert.ok(view(s, PAT).entities[g.id].feats, "control: the same foe not homebrew is sent its lines");
});

test("a held foe's Reaction spells are not in the `spells` a sheet gives it, as they are not in its lines", () => {
  const { s, g } = held();
  Object.assign(g, { spells: ["magic-missile", "shield", "counterspell"], castAbil: "int", prof: 3, abil: { ...g.abil, int: 16 }, slots: { 1: 2, 3: 1 }, slotsMax: { 1: 2, 3: 1 } });
  ok(apply(s, { type: "command", actor: "wizard", ids: [g.id] }, PAT));
  turnOf(s, g.id);
  const rec = view(s, PAT).entities[g.id];
  assert.deepEqual(rec.spells, ["magic-missile"]);
  assert.deepEqual(view(s, DM).entities[g.id].spells, ["magic-missile", "shield", "counterspell"], "the DM has them all");
});
