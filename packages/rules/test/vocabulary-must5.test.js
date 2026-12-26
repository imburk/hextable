// MUST5 (#2195): Chill Touch (no healing), Shocking Grasp (no Opportunity Attacks) and Sorcerous Burst (exploding dice), through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { opportunityAttacks } from "../src/reactions.js";
import { healBarred } from "../src/modifiers.js";
import { lintPack } from "../src/content/schema.js";
import { SPELLS } from "../src/content/index.js";
import { newGame } from "../src/scenario.js";
import { view } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const sorc = (level, cha = 18) => ({ name: "Jed", class: "sorcerer", level, ...(level >= 3 ? { subclass: "draconic" } : {}),
  abilities: { str: 8, dex: 14, con: 14, int: 10, wis: 12, cha }, skills: ["arcana", "insight"], choices: level >= 2 ? { metamagic: ["careful", "quickened"], ...(level >= 10 ? { "metamagic-10": ["heightened", "transmuted"] } : {}) } : {},
  spells: ["chill-touch", "shocking-grasp", "sorcerous-burst"] });

// A fight with the caster up, the goblin m1 beside it and the fighter beside it on the other side. `seed` sets the dice for what follows.
function ready(seed, level = 1, cha = 18) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["fighter", "m1", "m2"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(sorc(level, cha)).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -1, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m2", to: { q: 7, r: 0 } }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 9 }, DM));
  turnOf(s, "hero");
  s.rng = seed;
  return s;
}
const turnOf = (s, id) => { for (let i = 0; i < 30 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const next = (s) => ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
const cast = (s, spell, target = "m1") => ok(apply(s, { type: "cast", actor: "hero", spell, target, ...(spell === "sorcerous-burst" ? { choice: "fire" } : {}) }, DM));
const struck = (r) => r.events.some((e) => e.type === "attack" && e.hit);
// The first seed whose cast hits (and, with `more`, does what else is asked).
function hitting(spell, { target = "m1", level = 1, cha = 18, more = () => true } = {}) {
  for (let seed = 1; seed < 4000; seed++) {
    const s = ready(seed, level, cha), r = cast(s, spell, target);
    if (struck(r) && more(r)) return { s, r, seed };
  }
  assert.fail("no seed hit");
}

test("the three are auto, say nothing to the DM, and the pack lints", () => {
  for (const id of ["chill-touch", "shocking-grasp", "sorcerous-burst"]) {
    assert.equal(SPELLS[id].def.tier, "auto");
    assert.ok(!JSON.stringify(SPELLS[id].def.effects).includes("manual"), id);
  }
});

test("Chill Touch: no Hit Points are regained until the end of the caster's next turn", () => {
  const { s, r } = hitting("chill-touch");
  assert.ok(!r.events.some((e) => e.type === "manual"));
  assert.ok(healBarred(s, s.entities.m1));
  // Healing in the game is barred: the goblin's own side cannot heal it (a Cure Wounds from the sorcerer stands in).
  s.entities.hero.spells.push("cure-wounds");
  const cure = () => { const g = structuredClone(s); turnOf(g, "hero"); g.entities.hero.slots = { 1: 2 }; return { g, r: ok(apply(g, { type: "cast", actor: "hero", spell: "cure-wounds", target: "m1", slot: 1 }, DM)) }; };
  const was = s.entities.m1.hp;
  turnOf(s, "m1");
  const barred = cure();
  assert.equal(barred.g.entities.m1.hp, was);
  assert.ok(!barred.r.events.some((e) => e.type === "heal"));
  assert.ok(barred.r.events.some((e) => e.type === "note" && /can't regain Hit Points/.test(e.text)));
  assert.ok(healBarred(barred.g, barred.g.entities.m1), "through the caster's next turn");
  turnOf(s, "hero");
  next(s);
  assert.ok(!healBarred(s, s.entities.m1));
  const after = cure();
  assert.ok(after.g.entities.m1.hp > was);
});

// Shown as any modifier is (view-zones.js): the DM has it on a foe, players have it on a creature of their own side.
function shown(onFoe, spell, name, hook) {
  const has = (g, viewer, target) => !!view(g, viewer).effects.find((x) => x.name === name)?.parts.some((p) => p.target === target && p.modifier?.on === hook);
  assert.ok(has(onFoe, DM, "m1"), "the DM");
  const own = hitting(spell, { target: "fighter" }).s;
  assert.ok(has(own, DM, "fighter"), "the DM, on the party");
  assert.ok(has(own, { role: "player", userId: "pat" }, "fighter"), "a player");
}

test("Chill Touch: the DM's Heal and Set HP still work, and the DM and players see the state", () => {
  const { s } = hitting("chill-touch");
  assert.ok(healBarred(s, s.entities.m1));
  const was = s.entities.m1.hp;
  ok(apply(s, { type: "mend", actor: "m1", amount: 1 }, DM));
  assert.equal(s.entities.m1.hp, was + 1);
  ok(apply(s, { type: "setHp", actor: "m1", hp: 300 }, DM));
  assert.equal(s.entities.m1.hp, 300);
  shown(s, "chill-touch", "Chill Touch", "healing");
});

test("Shocking Grasp: the DM and players see the state", () => {
  shown(hitting("shocking-grasp").s, "shocking-grasp", "Shocking Grasp", "opportunity");
});

test("Chill Touch: a natural 20 on a death save gives no Hit Point back", () => {
  const { s } = hitting("chill-touch", { target: "fighter" });
  const f = s.entities.fighter;
  f.hp = 0; f.cond.unconscious = {}; f.death = { s: 0, f: 0 };
  for (let seed = 1; seed < 4000; seed++) {
    const t = structuredClone(s);
    t.rng = seed;
    const events = [];
    for (let i = 0; i < 6 && !events.some((e) => e.type === "deathSave"); i++) events.push(...next(t).events);      // the first save: the dying fighter's turn is passed over
    if (!events.some((e) => e.type === "deathSave" && e.roll === 20)) continue;
    assert.equal(t.entities.fighter.hp, 0);
    assert.ok(t.entities.fighter.cond.unconscious);
    assert.deepEqual(t.entities.fighter.death, { s: 0, f: 0 });
    return;
  }
  assert.fail("no natural 20");
});

test("Shocking Grasp: the target makes no Opportunity Attack until its next turn starts", () => {
  const { s, seed } = hitting("shocking-grasp");
  assert.deepEqual(opportunityAttacks(s.entities.m1, s), [], "the monster AI is told the same");
  const away = (g) => ok(apply(g, { type: "move", actor: "hero", to: { q: 0, r: 2 } }, DM));
  const provoked = (r) => r.events.some((e) => e.type === "reaction" && e.id === "m1");
  assert.ok(!provoked(away(structuredClone(s))));
  const control = ready(seed);
  assert.ok(provoked(away(control)), "without the spell it does");
  turnOf(s, "m1");
  assert.ok(opportunityAttacks(s.entities.m1, s).length, "its turn started");
});

test("Sorcerous Burst: an 8 adds a d8, up to the spellcasting modifier", () => {
  const dmg = (r) => r.events.find((e) => e.type === "damage" && e.target === "m1");
  const eights = (r) => dmg(r)?.dice.filter((d) => d.value === 8).length ?? 0;
  // Level 17, 4d8, Charisma +1: however many 8s are rolled, one die is added.
  const capped = hitting("sorcerous-burst", { level: 17, cha: 12, more: (r) => !r.events.some((e) => e.type === "attack" && e.crit) && eights(r) >= 2 });
  assert.equal(dmg(capped.r).dice.length, 5);
  assert.equal(dmg(capped.r).amount, dmg(capped.r).dice.reduce((n, d) => n + d.value, 0));
  // Charisma +4, one die: an added 8 adds another.
  const chain = hitting("sorcerous-burst", { more: (r) => !r.events.some((e) => e.type === "attack" && e.crit) && eights(r) >= 2 });
  const d = dmg(chain.r).dice;
  assert.equal(d.length, Math.min(5, d.findIndex((x) => x.value !== 8) + 1 || 5));
  // No modifier, no extra dice.
  const none = hitting("sorcerous-burst", { cha: 8, more: (r) => !r.events.some((e) => e.type === "attack" && e.crit) && eights(r) === 1 });
  assert.equal(dmg(none.r).dice.length, 1);
});

test("the new words are held to their places by the linter", () => {
  const spell = (effects) => lintPack({ spells: [{ ...structuredClone(SPELLS["sorcerous-burst"].def), effects }] });
  const bad = [
    [{ save: "dex", onFail: [{ damage: "1d8", type: "fire", explode: true }] }],
    [{ attack: "ranged", kind: "spell", onHit: [{ damage: "1d8", type: "fire", explode: 2 }] }],
    [{ modifier: { on: "speed", op: "deny" } }],
  ];
  for (const effects of bad) assert.ok(JSON.stringify(spell(effects)).match(/explode|deny/), JSON.stringify(effects));
});
