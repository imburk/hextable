// Forced walks (#1117, docs/specs/rules-expansion.md, "Build notes: #1117, forced walks"): twin worlds for a creature the party does not know of that is commanded to Approach or Flee, or is Confused and
// rolls a 1, and so is walked by the engine at the start of its turn. Both worlds have such a creature (another kind, another id, another place on the same side of the party), and the party must be sent the same
// bytes in both: the walk is the ordinary walk, whose steps the players are told of only for a creature they can see. The effects are put in as a cast leaves them (a party caster could not name what it cannot see).
// The control shows the twin is not empty: where the creature is plainly visible in one world, the party is sent its walk, and the worlds differ.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../../rules/src/engine.js";
import { startEffect } from "../../rules/src/durations.js";
import { twin, twinRun } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const DM = { role: "dm", userId: "dm" };
// What the hidden creature costs the world that has none of that name: the ids come from one counter, so a world's creature has another id (a leaked id would then differ in the bytes).
const burn = (w) => { const r = apply(w.state, { type: "spawn", monster: "goblin-warrior", at: { q: 8, r: -6 }, name: "Burnt" }, DM); assert.ok(r.ok, r.error); delete w.state.entities[byName(w, "Burnt").id]; };
// The creature `name` (a `monster`) at `at`, unseen by the party unless `seen`, with `part` on a Command or Confusion put on it by the party's cleric.
const creature = (w, name, monster, at, part, { seen = false, burnt = false } = {}) => {
  // The effect is made first: it is sent to the party (a Command of its own cleric's), and its id comes from the counter the creatures' ids come from.
  const fx = startEffect(w.state, { name: part.confuse ? "Confusion" : "Command", spell: part.confuse ? "confusion" : "command", source: "cleric", conc: false, duration: "1 minute", level: 1 });
  if (burnt) burn(w);
  const r = apply(w.state, { type: "spawn", monster, at, name }, DM); assert.ok(r.ok, r.error);
  const g = byName(w, name);
  Object.assign(g, { hp: 500, maxHp: 500 });
  if (!seen) { const c = apply(w.state, { type: "condition", actor: g.id, condition: "invisible" }, DM); assert.ok(c.ok, c.error); }
  fx.parts.push({ target: g.id, ...part });
  return g;
};
const COMMAND = (word) => ({ command: word, ends: { on: "turnEnd" }, born: "old:0:0" });
const scenario = (steps, fighterAt = { q: -8, r: 0 }) => ({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    w.must({ type: "setting", key: "sight", value: "light" });
    for (const [id, q, r] of [["fighter", fighterAt.q, fighterAt.r], ["rogue", -8, 1], ["cleric", -8, 2], ["wizard", -8, 3]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat", hp: 500, maxHp: 500 });
    w.putIn();                       // the creature is in the fight's order
    w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 });
  },
  steps,
});
const toIt = (w) => { const g = byName(w, "Ghost") ?? byName(w, "Other"); for (let i = 0; i < 30 && current(w.state) !== g.id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), g.id); };
const walked = (w) => { const g = byName(w, "Ghost") ?? byName(w, "Other"); return g.pos; };
const everything = (r) => JSON.stringify(r.hidden.raw.Pat) + JSON.stringify(r.plain.raw.Pat);

for (const [word, ghostAt, otherAt] of [["approach", { q: 12, r: 0 }, { q: 11, r: 1 }], ["flee", { q: 4, r: 0 }, { q: 3, r: 1 }]]) {
  test(`command ${word}: a creature the party does not know of is walked by the engine, and the party is sent the same bytes whichever creature it is`, () => {
    const r = twin(scenario([toIt, toIt]), {
      hide: (w) => { creature(w, "Ghost", "goblin-warrior", ghostAt, COMMAND(word)); },
      plain: (w) => { creature(w, "Other", "wolf", otherAt, COMMAND(word), { burnt: true }); },
    });
    for (const world of [r.hidden, r.plain]) {
      const home = word === "approach" ? { q: 12, r: 0 } : { q: 4, r: 0 };
      assert.ok(walked(world.w).q !== home.q || walked(world.w).r !== home.r, `${word}: the engine walked the creature (to ${JSON.stringify(walked(world.w))})`);
    }
    const text = everything(r);
    for (const k of ["Ghost", "Other"]) assert.ok(!text.includes(k), `nothing of what it is: ${k}`);
    assert.ok(!r.hidden.raw.Pat.some((m) => (m.events ?? []).some((e) => e.type === "moved" && e.id === byName(r.hidden.w, "Ghost").id)), "its walk is not told");
  });
}

test("confusion, a roll of 1: a creature the party does not know of is walked on its heading, and the party is sent the same bytes in both worlds", () => {
  // The seed is found once, in the first world: its d10 comes up 1 at the start of the creature's turn.
  let seed = null;
  const toItRolling = (w) => {
    const g = byName(w, "Ghost") ?? byName(w, "Other");
    for (let i = 0; i < 30 && current(w.state) !== g.id; i++) {
      const next = w.state.encounter.order[(w.state.encounter.turn + 1) % w.state.encounter.order.length].id;
      if (next === g.id) {
        if (seed === null) for (let n = 1; n < 4000 && seed === null; n++) {
          const t = structuredClone(w.state); t.rng = n;
          const r = apply(t, { type: "endTurn", actor: current(t) }, DM);
          if (r.ok && r.events.some((e) => e.type === "manual" && /rolled 1 on the d10/.test(e.text ?? ""))) seed = n;
        }
        assert.ok(seed !== null, "a seed gave a 1");
        w.state.rng = seed;
      }
      w.must({ type: "endTurn", actor: current(w.state) });
    }
    assert.equal(current(w.state), g.id);
  };
  const part = { confuse: { had: false }, ends: { on: "turnEnd" } };
  const r = twin(scenario([toItRolling]), {
    hide: (w) => { creature(w, "Ghost", "goblin-warrior", { q: 6, r: 0 }, part); },
    plain: (w) => { creature(w, "Other", "wolf", { q: 5, r: 1 }, part, { burnt: true }); },
  });
  for (const world of [r.hidden, r.plain]) {
    const g = byName(world.w, "Ghost") ?? byName(world.w, "Other");
    assert.deepEqual([world.w.state.encounter.budget.move, world.w.state.encounter.budget.action], [0, 0], "its movement and action were taken");
    assert.ok(g.pos.q !== 6 || g.pos.r !== 0, "the engine walked it");
  }
  const text = everything(r);
  for (const k of ["Ghost", "Other", "rolled 1"]) assert.ok(!text.includes(k), `nothing of it: ${k}`);
});

test("forced walk, control: where the commanded creature is plainly visible in one world, the party is sent its walk (so the twin above is not empty)", () => {
  const r = twinRun(scenario([toIt, toIt]), {
    hide: (w) => { creature(w, "Ghost", "goblin-warrior", { q: 4, r: 0 }, COMMAND("flee")); },
    plain: (w) => { creature(w, "Other", "wolf", { q: 3, r: 1 }, COMMAND("flee"), { seen: true, burnt: true }); },
  });
  assert.ok(r.diffs.length > 0, "the worlds differ: one creature's walk is seen");
});

// ---------- a party creature walked into a creature the party does not know of ----------
// The party's fighter (a player's) is commanded to Approach, or is Confused and rolls 1, and its walk runs into an Invisible creature the party does not know of. The ordinary walk
// lays the route out on what the party knows, stops it short of the creature and finds it (as `move` does); both worlds have one on the path, another kind and id, and the
// party must be sent the same bytes.
const lurking = (w, name, monster, at) => {
  const r = apply(w.state, { type: "spawn", monster, at, name }, DM); assert.ok(r.ok, r.error);
  const g = byName(w, name);
  Object.assign(g, { hp: 500, maxHp: 500 });
  const c = apply(w.state, { type: "condition", actor: g.id, condition: "invisible" }, DM); assert.ok(c.ok, c.error);
};
const fighterScenario = (steps) => {
  const sc = scenario(steps, { q: -2, r: 0 }), setup = sc.setup;
  sc.setup = (w) => {
    w.must({ type: "setting", key: "sight", value: "light" });
    setup(w);
  };
  return sc;
};
const toFighter = (w) => { for (let i = 0; i < 30 && current(w.state) !== "fighter"; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), "fighter"); };
const onFighter = (part) => (w) => {
  const fx = startEffect(w.state, { name: part.confuse ? "Confusion" : "Command", spell: part.confuse ? "confusion" : "command", source: "cleric", conc: false, duration: "1 minute", level: 1 });
  fx.parts.push({ target: "fighter", ...part });
};
const withFoe = (w) => { const r = apply(w.state, { type: "spawn", monster: "goblin-warrior", at: { q: 12, r: -10 }, name: "Decoy" }, DM); assert.ok(r.ok, r.error); };
const lurkTwin = (part, run = twin) => {
  const sc = fighterScenario([toFighter]), setup = sc.setup;
  sc.setup = (w) => { withFoe(w); onFighter(part)(w); setup(w); };
  return run(sc, {
    hide: (w) => { lurking(w, "Ghost", "goblin-warrior", { q: -5, r: 0 }); },
    plain: (w) => { burn(w); lurking(w, "Other", "wolf", { q: -5, r: 0 }); },
  });
};

test("a party creature commanded to Approach walks into a creature the party does not know of: the same bytes whichever creature it is", () => {
  const r = lurkTwin(COMMAND("approach"));
  for (const world of [r.hidden, r.plain]) { const f = world.w.state.entities.fighter.pos; assert.ok(f.q < -2 && !(f.q === -5 && f.r === 0), `it walked toward the caster and not onto the creature (${f.q},${f.r})`); }
  assert.ok(r.hidden.raw.Pat.some((m) => (m.events ?? []).some((e) => e.type === "moved" && e.id === "fighter")), "the party saw the fighter walk");
});

test("a party creature that is Confused and rolls 1 west walks into a creature the party does not know of: the same bytes whichever creature it is", () => {
  let seed = null;
  const toRolling = (w) => {
    for (let i = 0; i < 30 && current(w.state) !== "fighter"; i++) {
      const o = w.state.encounter.order, next = o[(w.state.encounter.turn + 1) % o.length].id;
      if (next === "fighter" && seed === null) for (let n = 1; n < 4000 && seed === null; n++) {
        const c = structuredClone(w.state); c.rng = n;
        const r = apply(c, { type: "endTurn", actor: current(c) }, DM);
        if (r.ok && r.events.some((e) => e.type === "manual" && /rolled 1 on the d10.*move west/.test(e.text ?? ""))) seed = n;
      }
      if (next === "fighter") { assert.ok(seed !== null, "a seed gave a 1 and west"); w.state.rng = seed; }
      w.must({ type: "endTurn", actor: current(w.state) });
    }
    assert.equal(current(w.state), "fighter");
  };
  const part = { confuse: { had: false }, ends: { on: "turnEnd" } };
  const sc = fighterScenario([toRolling]), setup = sc.setup;
  sc.setup = (w) => { withFoe(w); onFighter(part)(w); setup(w); };
  const r = twin(sc, {
    hide: (w) => { lurking(w, "Ghost", "goblin-warrior", { q: -5, r: 0 }); },
    plain: (w) => { burn(w); lurking(w, "Other", "wolf", { q: -5, r: 0 }); },
  });
  for (const world of [r.hidden, r.plain]) assert.equal(world.w.state.entities.fighter.pos.q, -4, "it stopped short of the creature west of it");
});
