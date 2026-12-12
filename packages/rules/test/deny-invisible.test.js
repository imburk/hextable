// #1074: "can't benefit from the Invisible condition" (Faerie Fire, Starry Wisp, Shining Smite): `{ on: 'invisible', op: 'deny' }` on the creature.
// It keeps the condition and gets none of its benefits; whoever could not see it now can. Docs: docs/specs/rules-expansion.md, "Build notes: #1074". Every test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { derive } from "../src/derive.js";
import { apply, current, makeEntity } from "../src/engine.js";
import { denied, has, modifiers } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";
import { view } from "../src/view.js";
import { canSee } from "../src/sight.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const json = (x) => JSON.stringify(x);
const SHEET = { name: "Bo", class: "bard", level: 5, subclass: "lore", abilities: { str: 8, dex: 14, con: 14, int: 10, wis: 12, cha: 18 }, skills: ["persuasion", "performance", "insight"], spells: ["faerie-fire", "starry-wisp"] };

// Open grass: the valley's fighter beside a bard at the origin, and a goblin four hexes off.
function table(seed = 5, at = 4) {
  const s = newGame(seed);
  for (const k of Object.keys(s.entities)) if (k !== "fighter") delete s.entities[k];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  s.entities.bo = makeEntity(derive(SHEET).record, { id: "bo", kind: "pc", side: "party", owner: "pat", ownerName: "Pat", pos: { q: 0, r: 0, z: 0 } });
  s.entities.bo.sheet = structuredClone(SHEET);
  s.entities.bo.spells.push("shining-smite");
  Object.assign(s.entities.bo, { slots: { 1: 4, 2: 3 }, slotsMax: { 1: 4, 2: 3 } });
  s.entities.fighter.pos = { q: 3, r: 0, z: 0 };
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: at, r: 0 } }, DM)).events[0].id;
  return { s, g };
}
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
function until(s, id) { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); }
const live = (s, spell) => s.effects.find((fx) => fx.spell === spell);
const denyPart = (s, id) => s.effects.flatMap((fx) => fx.parts).find((p) => p.target === id && p.modifier?.op === "deny" && !p.ended);
const lint = (def) => lintEntry("spells", def, { strict: false });
// Attack the goblin with the fighter, the roll as it comes: the event says the mode and why.
const attackOn = (s, g) => { until(s, "fighter"); return ok(apply(s, { type: "attack", actor: "fighter", target: g, attack: "longsword" }, DM)).events.find((e) => e.type === "attack"); };
// An Invisible goblin the fighter cannot see: Disadvantage against it, "target unseen".
const invisible = (s, g) => ok(apply(s, { type: "condition", actor: g, condition: "invisible" }, DM));

test("the vocabulary: `deny` is a modifier step on the hook invisible and nothing else", () => {
  for (const id of ["faerie-fire", "shining-smite", "starry-wisp"]) assert.deepEqual(lint(SPELLS[id].def), [], id);
  const spell = (effects) => ({ ...SPELLS["shining-smite"].def, effects });
  const says = (effects) => lint(spell(effects)).join(" | ");
  assert.match(says([{ modifier: { on: "invisible", op: "deny", value: 1 } }]), /invisible/);
  assert.match(says([{ modifier: { on: "attack.roll", op: "deny" } }]), /deny/);
  assert.match(says([{ modifier: { on: "invisible", op: "deny", scope: { condition: "invisible" } } }]), /invisible/);
  assert.deepEqual(lint(spell([{ modifier: { on: "invisible", op: "deny" } }])), []);
});

test("Faerie Fire: an Invisible creature keeps the condition and is seen, and a creature made Invisible while outlined gets nothing either", () => {
  assert.equal(SPELLS["faerie-fire"].def.tier, "assist");
  const { s, g } = table();
  s.entities[g].abil.dex = 1;
  fight(s);
  ok(apply(s, { type: "cast", actor: "bo", spell: "faerie-fire", slot: 1, hex: { q: 4, r: 0 } }, DM));
  assert.ok(denyPart(s, g), "the outline denies it");
  assert.equal(denied(s, s.entities[g]), true);
  // Invisible put on after the spell: the condition is on it (it is not immune to being given it)
  invisible(s, g);
  assert.ok(has(s.entities[g], "invisible"), "it keeps the condition");
  assert.equal(canSee(s, s.entities.fighter, s.entities[g]), "yes");
  const ev = attackOn(s, g);
  assert.equal(ev.mode, "adv", json(ev));
  assert.ok(!ev.dis?.length, json(ev));
  // the benefits are gone both ways: its own attacks have no Advantage because nobody cannot see it, and Initiative has none
  assert.equal(modifiers(s, s.entities[g], "initiative").advantage.length, 0);
  assert.equal(modifiers(s, s.entities[g], "attack.received", { attacker: s.entities.fighter, target: s.entities[g] }).disadvantage.length, 0);
});

test("Faerie Fire: when the spell ends the creature is Invisible again, and unseen", () => {
  const { s, g } = table();
  s.entities[g].abil.dex = 1;
  invisible(s, g);
  assert.equal(canSee(s, s.entities.fighter, s.entities[g]), "no");
  fight(s);
  ok(apply(s, { type: "cast", actor: "bo", spell: "faerie-fire", slot: 1, hex: { q: 4, r: 0 } }, DM));
  assert.equal(canSee(s, s.entities.fighter, s.entities[g]), "yes");
  ok(apply(s, { type: "endEffect", actor: "bo", effect: live(s, "faerie-fire").id }, DM));
  assert.equal(denied(s, s.entities[g]), false);
  assert.ok(has(s.entities[g], "invisible"));
  assert.equal(canSee(s, s.entities.fighter, s.entities[g]), "no");
  const m = modifiers(s, s.entities[g], "attack.received", { attacker: s.entities.fighter, target: s.entities[g] });
  assert.equal(m.disadvantage.length, 1, "Disadvantage against it again");
});

test("the attack roll: an Invisible creature the attacker cannot see has no Advantage on its own attacks once denied", () => {
  const { s, g } = table();
  invisible(s, g);
  const before = modifiers(s, s.entities[g], "attack.roll", { attacker: s.entities[g], target: s.entities.fighter });
  assert.equal(before.advantage.length, 1, "Invisible: Advantage while the fighter cannot see it");
  s.entities[g].abil.dex = 1;
  fight(s);
  ok(apply(s, { type: "cast", actor: "bo", spell: "faerie-fire", slot: 1, hex: { q: 4, r: 0 } }, DM));
  const after = modifiers(s, s.entities[g], "attack.roll", { attacker: s.entities[g], target: s.entities.fighter });
  assert.equal(after.advantage.length, 0, "denied: none");
});

test("hiding is the Invisible condition against its enemies: a creature that cannot benefit from it is found by sight", () => {
  const { s, g } = table();
  s.entities[g].abil.dex = 1;
  s.entities[g].hiding = { dc: 30 };
  assert.equal(canSee(s, s.entities.fighter, s.entities[g]), "no", "hiding");
  fight(s);
  s.entities[g].hiding = { dc: 30 };
  ok(apply(s, { type: "cast", actor: "bo", spell: "faerie-fire", slot: 1, hex: { q: 4, r: 0 } }, DM));
  assert.equal(canSee(s, s.entities.fighter, s.entities[g]), "yes", "outlined");
  assert.equal(modifiers(s, s.entities[g], "initiative").advantage.length, 0);
});

test("Starry Wisp: a hit takes the benefit away until the end of the caster's next turn", () => {
  const def = SPELLS["starry-wisp"].def;
  assert.equal(def.tier, "auto");      // #1688: the Dim Light is the engine's now (a `light` step with its own turn end)
  assert.ok(def.effects[0].onHit.some((x) => x.modifier?.op === "deny" && x.ends?.on === "turnEnd" && x.ends.of === "source"));
  let found = 0;
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
    const { s, g } = table(seed);
    ok(apply(s, { type: "setting", key: "sight", value: "light" }, DM));
    invisible(s, g);
    fight(s);
    until(s, "bo");
    const sent = () => view(s, { role: "player", userId: "pat" }).entities[g];
    assert.equal(sent(), undefined, "an Invisible creature is not sent");
    const r = ok(apply(s, { type: "cast", actor: "bo", spell: "starry-wisp", target: g }, DM));
    if (!r.events.some((e) => e.type === "damage" && e.target === g)) { assert.equal(denyPart(s, g), undefined, "a miss denies nothing"); continue; }
    found++;
    assert.ok(denyPart(s, g), "a hit denies it");
    assert.ok(r.events.some((e) => e.type === "light" && e.id === g && e.bright === 0 && e.dim === 10), "the Dim Light is laid on it by the engine");
    assert.equal(canSee(s, s.entities.fighter, s.entities[g]), "yes");
    assert.ok(sent(), "seen, so sent (the sight view is not stale: nothing but the denial changed on it)");
    assert.ok(has(s.entities[g], "invisible"));
    ok(apply(s, { type: "endTurn", actor: "bo" }, DM));
    assert.ok(denyPart(s, g), "still denied through the rest of the round");
    until(s, "bo");
    assert.ok(denyPart(s, g), "through the start of its next turn");
    ok(apply(s, { type: "endTurn", actor: "bo" }, DM));
    assert.equal(denyPart(s, g), undefined, "gone at the end of its next turn");
    assert.equal(canSee(s, s.entities.fighter, s.entities[g]), "no");
    assert.equal(sent(), undefined, "and unsent again");
    break;
  }
  assert.ok(found, "no seed hit");
});

test("Shining Smite: the target is outlined in Bright Light, gets no benefit from Invisible while the caster concentrates, and loses the denial with the spell", () => {
  const def = SPELLS["shining-smite"].def;
  assert.equal(def.tier, "auto");   // #1289: a hit spell, so the hit comes first and nothing is left to the DM
  const { s, g } = table(5, 1);
  invisible(s, g);
  fight(s);
  until(s, "bo");
  assert.equal(canSee(s, s.entities.fighter, s.entities[g]), "no");
  s.entities[g].ac = 1;   // the hit is certain
  const r = ok(apply(s, { type: "attack", actor: "bo", target: g, attack: "unarmed-strike", onHit: [{ spell: "shining-smite" }] }, DM));
  assert.ok(denyPart(s, g));
  assert.deepEqual([s.entities[g].light?.bright, s.entities[g].light?.dim], [5, 0], json(r.events.filter((e) => e.type === "manual")));
  assert.equal(canSee(s, s.entities.fighter, s.entities[g]), "yes");
  assert.ok(!r.events.some((e) => e.type === "manual" && /trigger/i.test(e.text)), "no trigger is left to the DM");
  ok(apply(s, { type: "endEffect", actor: "bo", effect: live(s, "shining-smite").id }, DM));
  assert.equal(denied(s, s.entities[g]), false);
  assert.equal(s.entities[g].light, undefined, "the light goes out with it");
  assert.equal(canSee(s, s.entities.fighter, s.entities[g]), "no");
});

test("what a player is sent follows from sight: an outlined Invisible creature is in the view once it is seen (the creature the party does not know of is the server's twin test), and the view says nothing of the denial", () => {
  const { s, g } = table();
  ok(apply(s, { type: "setting", key: "sight", value: "light" }, DM));
  s.entities[g].abil.dex = 1;
  invisible(s, g);
  const who = { role: "player", userId: "pat" };
  const sent = () => view(s, who);
  assert.equal(sent().entities[g], undefined, "an Invisible creature is not in the player's view");
  fight(s);
  ok(apply(s, { type: "cast", actor: "bo", spell: "faerie-fire", slot: 1, hex: { q: 4, r: 0 } }, DM));
  const v = sent();
  assert.ok(v.entities[g], "outlined: it is seen, and so sent");
  assert.ok(!json(v).includes("deny"), "what the effect did to it is not sent");
});

test("Mind Spike is not denied: its clause is 'against you' (the caster), which `deny` does not say", () => {
  assert.ok(!json(SPELLS["mind-spike"].def.effects).includes("deny"));
});
