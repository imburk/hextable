// The casting AI's buffs and conditions (docs/specs/ai-casting.md, Decision 8 as amended by stage AC3; #2131): Bless on allies, Hold Person on a Humanoid and never on a
// wolf, Command, no second Concentration, no slot on a fight nearly over, and a caster that chooses the same whether or not a creature it does not know of is there.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiCastable, aiStep } from "../src/ai.js";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { unknown } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" };
const GRIDS = ["hex", "square"];
const PARTY = ["fighter", "rogue", "cleric", "wizard"];
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const HOME = { cleric: [0, 2], fighter: [-1, 2], rogue: [-1, 3], wizard: [-2, 3] };
const SLOTS = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1, 7: 1, 8: 1, 9: 1 };
// Open grass, the party together, `foes` ([monster, q, r]) where they are named, a fight, and the turn of `who` (an id, or the index of a foe).
function field(grid, foes, who, prepare) {
  const s = newGame(7, grid === "square" ? { grid: "square" } : {});
  for (const id of Object.keys(s.entities)) if (/^m\d+$/.test(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  for (const id of PARTY) ok(apply(s, { type: "place", actor: id, to: { q: HOME[id][0], r: HOME[id][1] } }, DM));
  const ids = foes.map(([monster, q, r]) => ok(apply(s, { type: "spawn", monster, at: { q, r } }, DM)).events.find((x) => x.type === "spawned").id);
  prepare?.(s, ids);
  ok(apply(s, { type: "startEncounter", center: { q: 1, r: 2 }, radius: 12 }, DM));
  const id = typeof who === "number" ? ids[who] : who;
  for (let i = 0; i < 30 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), id);
  return { s, id, ids };
}
const knows = (spells, slots = SLOTS) => (s) => Object.assign(s.entities.cleric, { spells, slots: { ...slots } });
// What the AI sends, taken by the engine.
function step(s, id) {
  const a = aiStep(s, id);
  assert.ok(a, "the AI has a step");
  const r = apply(s, a, DM);
  assert.ok(r.ok, `${JSON.stringify(a)} was refused: ${r.error}`);
  return a;
}
const aimed = (a) => (a.targets ?? [a.target]).slice().sort();

test("the buffs and conditions the casting AI casts, worked out from the pack's data and pinned", () => {
  const of = (kind) => Object.values(SPELLS).filter((sp) => aiCastable(sp) === kind).map((sp) => sp.id).sort();
  assert.deepEqual(of("buff"), ["bless", "shield-of-faith"]);
  assert.deepEqual(of("control"), ["bane", "blindness-deafness", "color-spray", "command", "fear", "flesh-to-stone", "hideous-laughter", "hold-monster", "hold-person", "hypnotic-pattern", "irresistible-dance", "sleep"]);
  // Only a charm, only the caster, or no number for it: the DM's still.
  for (const id of ["charm-person", "dominate-person", "suggestion", "modify-memory", "haste", "slow", "blur", "aid", "faerie-fire", "banishment", "invisibility"]) assert.equal(aiCastable(SPELLS[id]), null, id);
});

for (const grid of GRIDS) {
  test(`${grid}: Bless goes on allies who are there and up, three of them, and never on a foe`, () => {
    const { s, id } = field(grid, [["bandit", 5, 2], ["bandit", 5, 3]], "cleric", knows(["sacred-flame", "bless"]));
    const a = step(s, id);
    assert.equal(a.spell, "bless");
    assert.equal(a.targets.length, 3);
    assert.ok(a.targets.every((t) => PARTY.includes(t)));
    const two = field(grid, [["bandit", 5, 2], ["bandit", 5, 3]], "cleric", (s) => { knows(["sacred-flame", "bless"])(s); s.entities.fighter.cond.stunned = true; });
    const b = aiStep(two.s, two.id);
    if (b.spell === "bless") assert.ok(!b.targets.includes("fighter"), "one that cannot act is not blessed");
  });

  test(`${grid}: Hold Person is cast at the Humanoid, never at the wolf, which is nearer`, () => {
    const { s, id, ids } = field(grid, [["wolf", 3, 2], ["bandit", 5, 3]], "cleric", knows(["sacred-flame", "hold-person"]));
    const a = step(s, id);
    assert.equal(a.spell, "hold-person");
    assert.deepEqual(aimed(a), [ids[1]]);
    const only = field(grid, [["wolf", 3, 2], ["wolf", 5, 3]], "cleric", knows(["sacred-flame", "hold-person"]));
    assert.notEqual(aiStep(only.s, only.id).spell, "hold-person");
  });

  test(`${grid}: what a party creature takes a foe for is what players are sent: a type the DM's record alone holds changes no choice`, () => {
    const pick = (type) => { const f = field(grid, [["bandit", 4, 2]], "cleric", (s, ids) => { knows(["sacred-flame", "hold-person"])(s); if (type) s.entities[ids[0]].type = type; }); return aiStep(f.s, f.id); };
    assert.equal(pick(null).spell, "hold-person");
    assert.deepEqual(pick("fiend"), pick(null));
  });

  test(`${grid}: Command is cast at a lone foe with the word named, and not at one the same spell is on`, () => {
    const { s, id, ids } = field(grid, [["ogre", 5, 2]], "cleric", knows(["sacred-flame", "command"]));
    const a = step(s, id);
    assert.deepEqual([a.spell, a.choice, a.target], ["command", "halt", ids[0]]);
  });

  test(`${grid}: a caster that concentrates casts no second Concentration spell, and still casts one that needs none`, () => {
    const { s, id } = field(grid, [["ogre", 5, 2]], "cleric", knows(["sacred-flame", "bless", "hold-monster", "command"]));
    ok(apply(s, { type: "cast", actor: id, spell: "bless", targets: ["fighter", "rogue", "wizard"] }, DM));
    for (let i = 0; i < 12 && (i === 0 || current(s) !== id); i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
    assert.ok(s.effects.some((fx) => fx.conc && fx.source === id), "Bless is running");
    const a = step(s, id);
    assert.ok(!SPELLS[a.spell]?.def.concentration, JSON.stringify(a));
    assert.ok(s.effects.some((fx) => fx.conc && fx.source === id && fx.spell === "bless"), "and it still is");
    assert.equal(a.spell, "command");
  });

  test(`${grid}: no slot on a fight nearly over: one foe, Bloodied; where the table hides foes' health the party cannot tell`, () => {
    const pick = (hp, hide) => { const f = field(grid, [["bandit", 4, 2]], "cleric", (s, ids) => { knows(["sacred-flame", "bless", "hold-person", "command"])(s); const e = s.entities[ids[0]]; e.maxHp = 20; e.hp = hp; if (hide) s.settings.foeHealth = "hidden"; }); return aiStep(f.s, f.id); };
    assert.ok(["bless", "hold-person", "command"].includes(pick(20).spell));
    const last = pick(10);
    assert.ok(last.type !== "cast" || last.spell === "sacred-flame", JSON.stringify(last));
    assert.deepEqual(pick(10, true), pick(20, true), "the choice says nothing of a health the players are not told");
  });

  test(`${grid}: a buff or a condition counts against damage: with Fireball on four foes together it is Fireball`, () => {
    const { s, id } = field(grid, [["bandit", 8, 1], ["bandit", 9, 1], ["bandit", 8, 2], ["bandit", 9, 2]], "cleric", knows(["sacred-flame", "bless", "fireball"]));
    assert.equal(step(s, id).spell, "fireball");
  });

  test(`${grid}: an area condition is not laid on its own side: Hypnotic Pattern where an ally stands among the foes is not cast there, Sleep picks the foes`, () => {
    const near = [["bandit", 1, 2], ["bandit", 1, 1], ["bandit", 0, 1]];
    const h = field(grid, near, "cleric", knows(["sacred-flame", "hypnotic-pattern"]));
    const a = aiStep(h.s, h.id);
    if (a.spell === "hypnotic-pattern") { const r = ok(apply(h.s, a, DM)); assert.ok(r.events.filter((e) => e.type === "save").every((e) => !PARTY.includes(e.id))); }
    const z = field(grid, near, "cleric", (s) => { knows(["sleep"])(s); s.entities.cleric.attacks = []; });
    const b = step(z.s, z.id);
    assert.equal(b.spell, "sleep");
    assert.ok(b.targets.length && b.targets.every((t) => z.ids.includes(t)));
  });

  test(`${grid}: every buff and condition the AI casts is accepted by the engine when it casts it`, () => {
    for (const sp of Object.values(SPELLS).filter((x) => ["buff", "control"].includes(aiCastable(x)))) {
      const { s, id } = field(grid, [["bandit", 2, 2]], "cleric", (s) => { knows([sp.id])(s); Object.assign(s.entities.cleric, { level: 17, attacks: [] }); });
      const a = step(s, id);
      assert.equal(a.spell, sp.id, `${sp.id}: ${JSON.stringify(a)}`);
    }
  });

  test(`${grid}: a Cultist Fanatic casts from its stat block, spends the use and is refused nothing; with no use left it plays from its actions`, () => {
    const strong = (s) => { for (const id of PARTY) { const e = s.entities[id]; e.hp = e.maxHp = 60; e.level = 9; for (const x of e.attacks) x.damage = "8d8+5"; } };
    const { s, id } = field(grid, [["cultist-fanatic", 5, 2]], 0, strong);
    const a = step(s, id);
    assert.equal(a.type, "cast");
    assert.equal(a.spell, "hold-person");
    assert.ok(a.via && PARTY.includes(a.target));
    const spent = field(grid, [["cultist-fanatic", 5, 2]], 0, (s, ids) => { strong(s); const e = s.entities[ids[0]]; for (const f of e.feats) if (f.uses) e.uses[f.id] = 0; });
    assert.notEqual(aiStep(spent.s, spent.id).type, "cast");
  });

  test(`${grid}: a creature the party does not know of changes no choice, of a stand-in or of a monster the party sees`, () => {
    const hide = (monster, side) => (s) => {
      const id = ok(apply(s, { type: "spawn", monster, at: { q: 4, r: 4 } }, DM)).events.find((x) => x.type === "spawned").id;
      Object.assign(s.entities[id], { side, hidden: true });
      return id;
    };
    const strong = (s) => { for (const id of PARTY) { const e = s.entities[id]; e.hp = e.maxHp = 60; for (const x of e.attacks) x.damage = "8d8+5"; } };
    for (const [foes, who, prepare] of [[[["bandit", 5, 2]], "cleric", knows(["sacred-flame", "bless", "hold-person", "command"])], [[["cultist-fanatic", 5, 2]], 0, strong]]) {
      const plain = field(grid, foes, who, prepare), want = aiStep(plain.s, plain.id);
      assert.equal(want.type, "cast");
      for (const [monster, side] of [["bandit", "foe"], ["ogre", "foe"], ["ogre", "party2"]]) {
        const s = structuredClone(plain.s), x = hide(monster, side)(s);
        s.encounter.order.push({ id: x, init: -5, dex: 0 });
        assert.ok(unknown(s, s.entities[x]), "the party does not know of it");
        assert.deepEqual(aiStep(s, plain.id), want, `${monster} (${side})`);
      }
    }
  });
}

// ---------- who a spell cannot touch (the review of #2131) ----------
const trance = CONTENT.species.elf.features.find((f) => f.id === "trance");
const elf = (e) => { e.feats = [...(e.feats ?? []), { id: trance.id, name: trance.name, modifiers: trance.grants.modifiers }]; };
const mighty = (s) => { for (const id of PARTY) { const e = s.entities[id]; e.hp = e.maxHp = 90; for (const x of e.attacks) x.damage = "9d8+9"; } };
// The Cultist Fanatic's Hold Person line made another spell's, so that one monster asks every question.
const line = (s, id, spell) => { s.entities[id].feats.find((f) => f.freeCast?.spells.includes("hold-person")).freeCast.spells = [spell]; };

for (const grid of GRIDS) {
  test(`${grid}: a monster does not spend Sleep on heroes it cannot touch: the Elf's Trance, Immunity to Exhaustion; with one who sleeps among them, that one alone`, () => {
    for (const monster of ["oni", "couatl"]) {
      const at = (n, how) => field(grid, [[monster, 5, 2]], 0, (s) => { mighty(s); for (const id of PARTY.slice(0, n)) how(s.entities[id]); });
      const immune = (e) => { e.conditionImmune = ["exhaustion"]; };
      const open = at(0, elf), a = step(open.s, open.id);
      assert.equal(a.spell, "sleep", `${monster}: ${JSON.stringify(a)}`);
      for (const how of [elf, immune]) {
        const all = at(4, how);
        assert.notEqual(aiStep(all.s, all.id).spell, "sleep", monster);
        const three = at(3, how), b = aiStep(three.s, three.id);
        if (b.spell === "sleep") assert.deepEqual(b.targets, ["wizard"]);
      }
    }
  });

  test(`${grid}: a party caster takes a Construct, an Ooze or an Undead not to sleep, by the type players are sent; its immunities say nothing`, () => {
    const pick = (monster, prepare) => { const f = field(grid, [[monster, 4, 2], [monster, 4, 3], [monster, 5, 2]].slice(0, monster === "ochre-jelly" ? 1 : 3), "cleric", (s, ids) => { knows(["sleep"])(s); s.entities.cleric.attacks = []; prepare?.(s, ids); }); return aiStep(f.s, f.id); };
    for (const monster of ["skeleton", "animated-armor", "ochre-jelly"]) assert.notEqual(pick(monster).spell, "sleep", monster);
    const bandits = pick("bandit");
    assert.equal(bandits.spell, "sleep");
    // An immunity players are not sent changes no choice.
    assert.deepEqual(pick("bandit", (s, ids) => { for (const id of ids) s.entities[id].conditionImmune = ["exhaustion", "incapacitated"]; }), bandits);
  });

  test(`${grid}: a monster reads condition immunity: a creature's own, and an aura's`, () => {
    const hold = (n) => field(grid, [["cultist-fanatic", 5, 2]], 0, (s) => { mighty(s); for (const id of PARTY.slice(0, n)) s.entities[id].conditionImmune = ["paralyzed"]; });
    const none = hold(4);
    assert.notEqual(aiStep(none.s, none.id).spell, "hold-person");
    const one = hold(3), a = step(one.s, one.id);
    assert.deepEqual([a.spell, a.target], ["hold-person", "wizard"]);
    for (const [spell, cond] of [["fear", "frightened"], ["hypnotic-pattern", "charmed"]]) {
      const under = (immune) => field(grid, [["cultist-fanatic", 3, 2]], 0, (s, ids) => {
        mighty(s); line(s, ids[0], spell);
        if (immune) s.entities.cleric.feats = [...(s.entities.cleric.feats ?? []), { id: "aura", name: "Aura", aura: { range: 30, immune: [cond] } }];
      });
      const bare = under(false), b = step(bare.s, bare.id);
      assert.equal(b.spell, spell);
      const kept = under(true);
      assert.notEqual(aiStep(kept.s, kept.id).spell, spell, `${spell} under an aura`);
    }
  });

  test(`${grid}: Bless passes over one who makes no attack: a mount its rider steers, a companion that can't attack`, () => {
    const blessed = (make) => {
      let beast = null;
      const f = field(grid, [["bandit", 5, 2], ["bandit", 5, 3]], "cleric", (s) => {
        knows(["sacred-flame", "bless"])(s);
        beast = ok(apply(s, { type: "spawn", monster: "warhorse", at: { q: -1, r: 0 } }, DM)).events.find((x) => x.type === "spawned").id;
        s.entities[beast].side = "party";
        make(s, beast);
      });
      const a = step(f.s, f.id);
      assert.equal(a.spell, "bless");
      return { targets: a.targets, beast };
    };
    const alone = blessed(() => {});
    assert.ok(alone.targets.includes(alone.beast), "a horse that fights for itself is worth it");
    const ridden = blessed((s, h) => {
      ok(apply(s, { type: "place", actor: "fighter", to: { q: -2, r: 0 } }, DM));
      ok(apply(s, { type: "mount", actor: "fighter", mount: h }, DM));
      assert.equal(s.entities.fighter.riding.controlled, true);
    });
    assert.ok(!ridden.targets.includes(ridden.beast), JSON.stringify(ridden));
    const tame = blessed((s, h) => { ok(apply(s, { type: "bond", actor: h, to: "fighter", kind: "pet", noAttack: true }, DM)); });
    assert.ok(!tame.targets.includes(tame.beast), JSON.stringify(tame));
  });
}
