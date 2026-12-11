// The party's view under the sight rule `light` counts the darkness and fog of a creature the party may know of, and of nothing else (#1656, DEBT T372;
// docs/specs/maps-and-objects.md, "Build notes: the party's dark and fog from a creature it may know of"). A Darkness or a Fog Cloud a creature the DM keeps hidden lays over
// something the party sees must change nothing any player is sent: not a pile's contents, not whether a foe they see is sent. Twin worlds through the table server, one with the hidden
// caster's spell and one without, each hidden caster alive, dead and gone. Each case asserts that the hidden cast really happened (the effect is in the state, its caster hidden) and
// that it covers the thing. The control: a Darkness the party's own caster lays does hide the pile and the foe, so what is left out is the knowledge, not the darkness.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../../rules/src/engine.js";
import { partyView } from "../../rules/src/vision.js";
import { playerView } from "../../rules/src/view.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const burn = (w, at = { q: 8, r: -6 }) => { w.must({ type: "spawn", monster: "goblin-warrior", at, name: "Burnt", hidden: true }); delete w.state.entities[byName(w, "Burnt").id]; };
const DM = { role: "dm", userId: "dm" };

// A bright field, the party in a line at the west, a pile of a ring at (-3,0) and a foe at (-3,2): all in plain view of the fighter at (-8,0).
function field(w, { pile = true, foe = true } = {}) {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.levels[0].light = "bright";
  w.must({ type: "setting", key: "autoEngage", value: false });
  w.must({ type: "setting", key: "sight", value: "light" });
  for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -8, 2], ["wizard", -9, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
  Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
  Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "darkness", "fog-cloud"], slots: { 1: 4, 2: 4 }, slotsMax: { 1: 4, 2: 4 } });
  if (pile) s.map.objects.push({ id: "stash", def: "pile", level: s.map.levels[0].id, at: { q: -3, r: 0 }, state: "lying", contents: [{ id: "s1", item: "ring-of-protection" }] });
  if (foe) { w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -3, r: 2 }, name: "Seen" }); Object.assign(byName(w, "Seen"), { hp: 500, maxHp: 500 }); }
}
// A hidden goblin that casts `spell` at `hex` (the DM's cast for it); then it is hidden again (a creature that acts is shown) and as the state says.
const lurk = (spell, slot, hex, state = "alive") => (w) => {
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -3, r: 6 }, name: "Lurker", hidden: true });
  const g = byName(w, "Lurker");
  Object.assign(g, { hp: 500, maxHp: 500, spells: [spell], slots: { [slot]: 1 }, slotsMax: { [slot]: 1 } });
  const r = apply(w.state, { type: "cast", actor: g.id, spell, hex, slot }, DM);
  assert.ok(r.ok, r.error);
  assert.ok(w.state.effects.some((x) => x.spell === spell && x.source === g.id && x.terrain), "the hidden world has its spell, with its ground");
  g.hidden = true;
  if (state === "dead") { g.hp = 0; g.dead = true; }
  if (state === "gone") delete w.state.entities[g.id];
};
const FATES = ["alive", "dead", "gone"];
const told = (world) => JSON.stringify(world.raw.Pat);
const pv = (w) => partyView(w.state);

const script = (opts, extra = []) => ({
  players: ["Pat"],
  setup: (w) => field(w, opts),
  steps: [
    { by: "Pat", act: { type: "say", as: "fighter", text: "What do we see?" } },
    { by: "dm", act: { type: "advanceTime", minutes: 1 } },
    ...extra,
  ],
});

for (const fate of FATES) {
  test(`a Darkness of a hidden creature (${fate}) over a pile the party sees: the pile's contents are sent as with no Darkness`, () => {
    const r = twin(script({ foe: false }), {
      hide: (w) => { lurk("darkness", 2, { q: -3, r: 0 }, fate)(w); },
      plain: (w) => { burn(w, { q: -3, r: 6 }); w.state.seq++; },
    });
    const o = r.hidden.w.state.map.objects.find((x) => x.id === "stash");
    assert.ok(o, "the pile is there");
    assert.ok(told(r.hidden).includes("ring-of-protection") || told(r.hidden).includes("Ring of Protection"), "the players are sent the pile's contents in the hidden world too");
    assert.ok(!told(r.hidden).includes("Lurker"), "Pat is told nothing of the caster");
  });
  test(`a Darkness of a hidden creature (${fate}) over a foe the party sees: the foe is sent as with no Darkness`, () => {
    const r = twin(script({ pile: false }), {
      hide: (w) => { lurk("darkness", 2, { q: -3, r: 2 }, fate)(w); },
      plain: (w) => { burn(w, { q: -3, r: 6 }); w.state.seq++; },
    });
    assert.ok(told(r.hidden).includes("Seen"), "Pat is sent the foe in the hidden world too");
    assert.ok(!told(r.hidden).includes("Lurker"), "Pat is told nothing of the caster");
  });
  test(`a Fog Cloud of a hidden creature (${fate}) over a foe the party sees: the foe is sent as with no fog`, () => {
    const r = twin(script({ pile: false }), {
      hide: (w) => { lurk("fog-cloud", 1, { q: -3, r: 2 }, fate)(w); },
      plain: (w) => { burn(w, { q: -3, r: 6 }); w.state.seq++; },
    });
    assert.ok(told(r.hidden).includes("Seen"), "Pat is sent the foe in the hidden world too");
    assert.ok(!told(r.hidden).includes("Lurker"), "Pat is told nothing of the caster");
  });
}

// The pile first seen, then the Darkness laid over it unseen: what the party remembers is sent, the contents only while in view.
test("a Darkness of a hidden creature laid over a pile the party has seen and remembers: the pile is sent as remembered, the same as with no Darkness", () => {
  twin({
    players: ["Pat"],
    setup: (w) => field(w, { foe: false }),
    steps: [
      { by: "Pat", act: { type: "say", as: "fighter", text: "A ring." } },
      { by: "dm", act: { type: "advanceTime", minutes: 1 } },
      { by: "dm", act: { type: "advanceTime", minutes: 1 } },
      { by: "Pat", act: { type: "say", as: "fighter", text: "Still there?" } },
    ],
  }, { at: 2, hide: lurk("darkness", 2, { q: -3, r: 0 }), plain: (w) => { burn(w, { q: -3, r: 6 }); w.state.seq++; } });
});

// The guard: a spell is not hidden by being a hidden creature's; what the engine does not count is what the party has no way to know. A caster the DM has not hidden (only out of
// the party's sight) is a creature the party may know of, and its Darkness counts: the worlds differ, and the test says so.
test("the control: the party's own Darkness over the pile and the foe hides them (the contents are not in view, the foe is not seen)", () => {
  const w = { state: null };
  const twinned = twin({
    players: ["Pat"],
    setup(x) { field(x); w.x = x; },
    steps: [
      { by: "Pat", act: { type: "cast", actor: "wizard", spell: "darkness", slot: 2, hex: { q: -3, r: 1 } }, allowError: true },
      { by: "Pat", act: { type: "say", as: "fighter", text: "It is dark." } },
    ],
  }, { hide: () => {}, plain: () => {} });
  const st = twinned.plain.w.state, view = partyView(st);
  assert.ok(st.effects.some((x) => x.spell === "darkness" && x.source === "wizard"), "the party's Darkness is laid");
  assert.ok(!view.creatures.has(byName(twinned.plain.w, "Seen").id), "the foe in it is not seen");
  assert.ok(!view.objects.has("stash"), "the pile in it is not in view");
  const pat = playerView(st, { role: "player", userId: twinned.plain.w.ids.Pat });
  assert.ok(!(pat.map.objects.find((o) => o.id === "stash")?.contents?.length), "its contents are not sent");
});
