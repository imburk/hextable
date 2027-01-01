// Turning a thing on the map (#2415): the party remembers which way a thing faced when it last saw it, and a turn made since is not told.
import assert from "node:assert/strict";
import { test } from "node:test";
import { playerView } from "../../rules/src/view.js";
import { twin } from "./twin.js";

// A chest the party saw at 7,0, now out of its sight in the dark. In one world it faces as it was seen; in the other it has been turned since. `seen` is the way it faced then (0: not turned).
const turnedUnseen = (seen) => twin({
  players: ["Pat"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    s.map.levels[0].light = "dark";
    w.must({ type: "setting", key: "sight", value: "light" });
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -9, 1], ["rogue", -9, 2], ["cleric", -8, 0], ["wizard", -9, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat" });
    const lvl = s.map.levels[0].id;
    s.map.objects.push({ id: "chest1", def: "chest", level: lvl, at: { q: 7, r: 0 }, state: "closed", ...(seen && { turn: seen }) });
    s.map.seen = { tiles: { [lvl]: ["7,0"] }, objects: { chest1: "closed" }, at: { chest1: { q: 7, r: 0, ...(seen && { turn: seen }) } } };
    w.putIn();
  },
  steps: [
    (w) => {
      const c = playerView(w.state, { role: "player", userId: w.ids.Pat }).map.objects.find((o) => o.id === "chest1");
      assert.equal(c?.turn, seen || undefined, "the chest is sent as it faced when last seen, in both worlds");
    },
    { by: "Pat", send: { type: "sync" } },
    { by: "dm", act: { type: "setting", key: "pace", value: "table" }, allowError: true },
  ],
}, {
  hide: (w) => {
    const c = w.state.map.objects.find((o) => o.id === "chest1");
    assert.equal(c.turn ?? 0, seen);
    c.turn = 180;       // turned, unseen
  },
  plain: () => {},
});
test("turn: a remembered chest turned unseen is sent the same as one not turned", () => { turnedUnseen(0); });
test("turn: a chest seen turned, then turned again unseen, is sent as it was seen", () => { turnedUnseen(60); });
