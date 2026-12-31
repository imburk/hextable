// A loot package made of a pile the party has not seen (docs/specs/shops.md, P8 part 2; issue #2382): every player is sent the same bytes
// whether the DM made it or not.
import assert from "node:assert/strict";
import { test } from "node:test";
import { twin } from "./twin.js";

const AT = { q: 9, r: 0 };
const GOODS = [{ id: "c1", item: "wand-of-magic-missiles", charges: 3 }, { id: "c2", name: "CANARY LOCKET" }];
const heap = (w) => w.state.map.objects.find((o) => o.id === "heap");

// `unseen(w)`: what keeps the pile from the party. In the hidden world it is there and is made into a package; in the plain world there is
// no pile, and the DM opens a package of nothing in its place, so that he acts as often in both.
function run(unseen) {
  twin({
    players: ["Pat", "Sam"],
    setup(w) {
      Object.assign(w.state.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
      unseen.setup?.(w);
      w.putIn();
    },
    steps: [
      (w) => { w.must(heap(w) ? { type: "openShop", kind: "loot", pile: "heap" } : { type: "openShop", kind: "loot", name: "Spoils" }); assert.equal(w.state.shops[0].shown, "none"); },
      { by: "Pat", send: { type: "sync" } },
      { by: "Pat", act: { type: "take", actor: "fighter", shop: "sh1", line: "p1" }, allowError: true },
      { by: "Pat", act: { type: "pickUp", actor: "fighter", object: "heap" }, allowError: true },
      (w) => w.must({ type: "shopEdit", shop: w.state.shops[0].id, add: [{ id: "extra", name: "A map", qty: 1 }] }),
      (w) => w.must({ type: "closeShop", shop: w.state.shops[0].id }),
    ],
  }, {
    hide: (w) => {
      const o = { id: "heap", def: "pile", level: w.state.map.levels[0].id, at: { ...AT }, state: "lying", contents: structuredClone(GOODS), ...unseen.mark?.(w) };
      w.state.map.objects.push(o);
    },
    plain: () => {},
  });
}

test("a pile dropped by a creature the party does not know of, made into a package or not there at all, is sent the same", () => {
  run({
    setup: (w) => w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 8, r: -6 }, name: "Lurker", hidden: true }),
    mark: (w) => ({ by: Object.values(w.state.entities).find((e) => e.name === "Lurker").id }),
  });
});

test("a pile in a region the party has not explored, made into a package or not there at all, is sent the same", () => {
  run({ setup: (w) => { w.state.map.regions = [{ id: "vault", name: "Vault", level: w.state.map.levels[0].id, hexes: [`${AT.q},${AT.r}`], revealed: false }]; } });
});
