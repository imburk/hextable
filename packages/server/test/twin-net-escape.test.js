// #1552 (DEBT T307 (5)): a hero caught in a Falling Net beside creatures the party does not know of. Two of them, hidden: one is held by a net of its own and escapes it, the other is next to the hero and takes an
// action to free it. The engine rolls nothing for either (engine/features.js `escapingUnknown`) and tells the table nothing, so the d20 the hero then rolls to escape is the same in a world with them and in one without.
// The same script runs in two worlds through the table server, one with the two creatures (and the second net's hold on one of them) and one with nothing there; every player must be sent the same bytes (views, patches,
// events, message counts, sequence numbers). What must not reach a player: the effect that holds the unseen creature, its DC, its id. Docs: docs/specs/maps-and-objects.md, "Build notes: the Falling Net's way out".
import assert from "node:assert/strict";
import { test } from "node:test";
import { twin } from "./twin.js";

const OWN = "m77", HELPER = "m78", FX = `fk:${OWN}:Falling Net:until dispelled`;
const held = (w) => w.state.effects.find((fx) => fx.id === FX);

const WHO = ["alive", "dead", "gone"];
// The unseen creatures alive (they escape and help), dead (a body in the net: nothing is asked of it) and gone (the DM removes the held one from the game, T309 (1): its hold goes with it, `release`, and the hero is still sent no more than with nobody there).
const scenario = (who) => ({
  players: ["Pat"],
  seed: 5,
  setup(w) {
    const s = w.state, lv = s.map.levels[0];
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
    s.map.objects = [{ id: "n", def: "falling-net", level: lv.id, at: { q: 0, r: 0 }, state: "found" }, { id: "n2", def: "falling-net", level: lv.id, at: { q: 3, r: 3 }, state: "sprung" }];
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 2], ["cleric", -1, 0], ["wizard", -8, 4]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat" });
    Object.assign(s.entities.cleric.abil, { dex: 1, str: 30 });
    w.must({ type: "move", actor: "cleric", to: { q: 0, r: 0 } });
    assert.ok(s.entities.cleric.cond.restrained, "the hero is caught in the Net (a seed on which its save fails)");
  },
  steps: [
    ...(who === "gone" ? [{ by: "dm", act: { type: "remove", actor: OWN }, allowError: true }] : []),
    { by: "dm", act: { type: "escape", actor: OWN }, allowError: true },                           // the unseen creature escapes its own net: nothing is rolled, nothing is sent
    { by: "dm", act: { type: "escape", actor: OWN }, allowError: true },                           // and tries again the next turn: the DM is not told twice (T309 (4)), the table nothing either time
    { by: "dm", act: { type: "escape", actor: HELPER, of: "cleric" }, allowError: true },          // the unseen creature beside the hero tries to free it: the same
    { by: "Pat", act: { type: "escape", actor: "cleric" } },                     // the hero's own check is the same d20 in both worlds, and frees it
  ],
  final: true,
});

const spawn = (w, name, at) => { const before = new Set(Object.keys(w.state.entities)); w.must({ type: "spawn", monster: "goblin-warrior", at, name, hidden: true }); return Object.keys(w.state.entities).find((k) => !before.has(k)); };
// Each takes an id from the same counter in both worlds; the hidden world keeps them under fixed ids.
const hide = (who) => (w) => {
  const a = spawn(w, "Snared", { q: 3, r: 3 }), b = spawn(w, "Helper", { q: 1, r: -1 });
  for (const [from, id] of [[a, OWN], [b, HELPER]]) { const g = w.state.entities[from]; delete w.state.entities[from]; Object.assign(g, { id, hidden: true }); w.state.entities[id] = g; }
  w.state.entities[OWN].cond = { restrained: { effect: FX } };
  if (who === "dead") for (const id of [OWN, HELPER]) Object.assign(w.state.entities[id], { hp: 0, dead: true });
  w.state.effects.push({ id: FX, name: "Falling Net", source: null, conc: false, lasts: "until dispelled", until: null, kid: true, object: "n2", map: w.state.map.id, escapeDc: 10,
    parts: [{ target: OWN, cond: "restrained", escape: { skill: "athletics", ends: "spell", helpers: "reach" } }] });
};
const plain = (w) => { for (const [name, at] of [["Snared", { q: 3, r: 3 }], ["Helper", { q: 1, r: -1 }]]) delete w.state.entities[spawn(w, name, at)]; };

for (const who of WHO) test(`an unseen creature escaping its own net, and another freeing the hero, roll nothing (${who}): the players are sent the same bytes as with nobody there`, () => {
  const { hidden } = twin(scenario(who), { hide: hide(who), plain });
  const s = hidden.w.state;
  const told = JSON.stringify(hidden.raw.dm ?? []);
  if (who === "alive") {
    assert.ok(s.entities[OWN].hidden && s.entities[HELPER].hidden, "both are still unseen");
    assert.ok(told.includes("Snared, which the party does not know of, takes an action to free itself") && told.includes("Helper, which the party does not know of, takes an action to free Odessa"), "the DM alone was told of both, so the hidden case happened");
    assert.ok(held(hidden.w), "the unseen creature is still held: the DM frees it, the engine rolled nothing");
    assert.deepEqual(held(hidden.w).told, [OWN], "its hold remembers the DM was told of it, once, though it tried twice (T309 (4): the rules test pins that the second try says nothing)");
  } else if (who === "dead") {
    assert.ok(s.entities[OWN].dead && s.entities[HELPER].dead, "both lie dead and unseen");
    assert.ok(!told.includes("takes an action to free"), "a body does nothing: the DM is told of no escape");
  } else {
    assert.equal(s.entities[OWN], undefined, "the held creature is gone from the game");
    assert.equal(held(hidden.w), undefined, "and its hold with it (nothing is left of it)");
    assert.ok(told.includes("nothing is left of it"), "the DM was told the hold ended, so the hidden case happened");
  }
  assert.equal(s.entities.cleric.cond.restrained, undefined, "the hero's own escape worked");
  const sent = JSON.stringify(hidden.raw.Pat);
  assert.ok(!sent.includes(OWN) && !sent.includes(HELPER) && !sent.includes(FX) && !sent.includes("escapeDc") && !sent.includes("Snared") && !sent.includes("Helper"), "nothing about them was sent");
});
