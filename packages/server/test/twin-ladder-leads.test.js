// #2214: a player who has not seen the floor under a well is sent the rungs with `leads: "down"` (and no `to`), so that they can climb down. The same script runs in two worlds that differ only in that
// unseen floor (how far down it is, its names, its size, a creature standing on it) and every player must be sent the same bytes in both. Tried without its guard: `leads` sent as the far floor's height fails it.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as H from "../../rules/src/hex.js";
import { newMap } from "../../rules/src/map.js";
import { twin } from "./twin.js";

const tilesOf = (hs, t) => Object.fromEntries(hs.map((x) => [H.col(x), { t }]));
const RUNGS = { q: 2, r: 0 };
const wellMap = ({ z = -30, names = ["Cellar", "The wine store"], far = [] } = {}) => {
  const yard = H.range({ q: 0, r: 0 }, 4), under = [RUNGS, { q: 3, r: 0 }, ...far];
  return newMap({ id: "well", name: "Well", starts: [{ q: -1, r: 0 }],
    levels: [{ id: "ground", name: "Ground", z: 0, tiles: tilesOf(yard, "stone") }, { id: "cellar", name: names[0], z, tiles: tilesOf(under, "stone") }],
    objects: [{ id: "rungs", def: "ladder", name: "Well rungs", level: "ground", at: RUNGS, state: "there", to: { ...RUNGS, z } }],
    regions: [{ id: "yard", name: "The yard", level: "ground", hexes: yard.map(H.col), revealed: true }, { id: "c1", name: names[1], level: "cellar", hexes: under.map(H.col), revealed: false }] });
};
const PLACED = [["fighter", 2, 0], ["cleric", 1, 0], ["rogue", -2, 1], ["wizard", -2, 0]];

for (const sight of ["rooms", "los"]) {
  test(`rungs to an unseen floor (twin, ${sight}): how far down, what it is called and who is there change nothing players are sent`, () => {
    const scenario = {
      setup(w) {
        w.putIn();
        const s = w.state;
        for (const [n, id] of [["Pat", "fighter"], ["Sam", "cleric"]]) s.entities[id].owner = w.ids[n];
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        w.must({ type: "loadMap", map: wellMap(w.deep ? { z: -60, names: ["Oubliette", "The Warden's cell"], far: [{ q: 3, r: -1 }, { q: 4, r: -1 }] } : {}) });
        w.must({ type: "setting", key: "autoEngage", value: false });
        w.must({ type: "setting", key: "sight", value: sight });
        for (const [id, q, r] of PLACED) w.t.state.entities[id].pos = { q, r, z: 0 };
        // Both worlds spawn a hidden creature, so that each sends as many messages: at the foot of the rungs in one, out of the way in the other.
        w.must({ type: "spawn", monster: "goblin-warrior", hidden: true, ...(w.deep ? { at: { ...RUNGS, z: -60 }, name: "The Warden" } : { at: { q: 3, r: 0, z: -30 }, name: "A guard" }) });
      },
      steps: [
        { by: "Pat", send: { t: "sync" } },
        { by: "Pat", act: { type: "move", actor: "fighter", to: { q: 0, r: 1 } } },
        { by: "Pat", act: { type: "move", actor: "fighter", to: RUNGS } },
        { by: "Sam", act: { type: "say", as: "cleric", text: "A well." } },
        { by: "Pat", send: { t: "history", limit: 200 } },
      ],
    };
    const r = twin(scenario, { hide: (w) => { w.deep = true; }, plain: () => {} });
    assert.ok(Object.values(r.hidden.w.state.entities).some((e) => e.name === "The Warden"), "the hidden case happened: a creature waits at the bottom in one world");
    assert.equal(r.hidden.w.state.map.objects[0].to.z, -60);
    for (const n of ["Pat", "Sam"]) {
      const sent = r.hidden.raw[n].filter((m) => m.state?.map).at(-1).state.map.objects.find((o) => o.id === "rungs");
      assert.deepEqual([sent.leads, sent.to], ["down", undefined], `${n} is told only that the rungs lead down`);
      assert.ok(!/Oubliette|Warden|Cellar|wine store|guard/.test(JSON.stringify(r.hidden.raw[n])));
    }
  });
}
