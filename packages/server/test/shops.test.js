// Shops at a networked table (docs/specs/shops.md, Decision 3; tasks P3 and P4): the per-player view the table server builds carries the shops
// shown to that player, through patches, exactly as `view()` has them; a store not shown to a player never reaches them in any message.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createReceiver } from "../../rules/src/patch.js";
import { lintMarket } from "../../rules/src/market.js";
import { view } from "../../rules/src/view.js";
import { createTables } from "../src/tables.js";
import { twin } from "./twin.js";

function client(tables) {
  const got = [], raw = [];
  const c = { got, raw };
  const receiver = createReceiver(() => c.session.receive({ t: "sync" }));
  c.receiver = receiver;
  c.session = tables.connect({
    send(m) {
      const msg = JSON.parse(JSON.stringify(m));
      raw.push(msg);
      if (msg.t !== "update") return got.push(msg);
      const u = receiver.receive(msg);
      if (u) got.push({ t: "update", seq: msg.seq, events: u.events, state: structuredClone(u.state) });
    },
  });
  return Object.assign(c, { say: (m) => c.session.receive(m), last: (t) => got.findLast((m) => m.t === t) });
}

const MARKET = {
  format: "hextable-market", v: 1, id: "port-goods", name: "Port city goods", version: 1,
  lists: [{ id: "standard", name: "Standard goods", lines: [{ id: "rope", name: "Rope", price: "1 GP", kind: "gear" }] }],
  stores: [{ id: "outfitter", name: "Outfitter", lists: ["standard"], special: [{ id: "canary-orb", name: "CANARY ORB", price: "999 GP", kind: "valuable", qty: 1, hidden: true }] }],
  loot: [],
};

test("a shop shown to a player reaches them through patches as view() has it; one not shown never does", () => {
  const tables = createTables({ seed: () => 5 });
  const dm = client(tables);
  dm.say({ t: "host", name: "Dana" });
  const code = dm.last("welcome").code;
  const pat = client(tables), sam = client(tables);
  pat.say({ t: "join", code, name: "Pat" });
  sam.say({ t: "join", code, name: "Sam" });
  for (const p of [pat, sam]) dm.say({ t: "approve", userId: p.last("welcome").userId, ok: true });
  const patId = pat.last("welcome").userId;
  pat.say({ t: "act", action: { type: "claim", entity: "fighter" } });
  const expected = (c) => { const w = c.last("welcome"); return JSON.parse(JSON.stringify({ ...view(tables.get(code).state, { role: w.role, userId: w.userId }), timeline: undefined })); };
  const check = () => { for (const c of [dm, pat, sam]) assert.deepEqual(c.receiver.state, expected(c)); };

  const act = (action) => { const n = dm.got.length; dm.say({ t: "act", action }); assert.ok(!dm.got.slice(n).some((m) => m.t === "error"), JSON.stringify(dm.got.slice(n))); };
  act({ type: "market", add: MARKET });
  act({ type: "openShop", kind: "store", market: "port-goods", template: "outfitter", name: "SECRET-STALL" });
  act({ type: "openShop", kind: "store", market: "port-goods", template: "outfitter", name: "Outfitter" });
  check();
  act({ type: "showShop", shop: "s2", to: [patId] });
  check();
  act({ type: "give", actor: "fighter", coins: { gp: 5 } });
  pat.say({ t: "act", action: { type: "buy", actor: "fighter", shop: "sh1", line: "rope" } });       // a player names the shop by the number they were given (shopids.js); the valley is a map with no shop area: refused
  assert.equal(pat.last("error")?.error ?? pat.last("error")?.message ?? JSON.stringify(pat.last("error")), "The Outfitter has no place on this map.");
  act({ type: "buy", actor: "fighter", shop: "s2", line: "rope" });
  check();
  assert.deepEqual(pat.receiver.state.shops.map((x) => [x.id, x.name]), [["sh1", "Outfitter"]]);
  assert.deepEqual(sam.receiver.state.shops, []);
  for (const [who, c] of [["Pat", pat], ["Sam", sam]]) {
    const all = JSON.stringify(c.raw);
    for (const canary of ["SECRET-STALL", "CANARY", "canary-orb", "port-goods"]) assert.ok(!all.includes(canary), `${who} was sent "${canary}"`);
  }
  assert.ok(!JSON.stringify(sam.raw).includes("Outfitter"), "Sam was never sent the store shown to Pat");
  // Changing coins (#2417): the DM's goes out as a patch; a player's names the shop as `buy` does, and one with no shop is refused.
  pat.say({ t: "act", action: { type: "exchange", actor: "fighter", fewest: true } });
  assert.equal(pat.last("error").error, "No such shop.");
  pat.say({ t: "act", action: { type: "exchange", actor: "fighter", fewest: true, shop: "sh1" } });
  assert.equal(pat.last("error").error, "The Outfitter has no place on this map.");
  act({ type: "give", actor: "fighter", coins: { gp: 20 } });
  act({ type: "exchange", actor: "fighter", from: "gp", n: 20, to: "pp" });
  assert.equal(pat.receiver.state.entities.fighter.coins.pp, 2);
  check();
  act({ type: "showShop", shop: "s2", to: "none" });
  check();
  assert.deepEqual(pat.receiver.state.shops, []);
});

test("the DM's view of the market list stays true through import, undo and redo (the server keeps its JSON per list)", () => {
  const tables = createTables({ seed: () => 5 });
  const dm = client(tables);
  dm.say({ t: "host", name: "Dana" });
  const code = dm.last("welcome").code;
  const expected = () => { const w = dm.last("welcome"); return JSON.parse(JSON.stringify({ ...view(tables.get(code).state, { role: w.role, userId: w.userId }), timeline: undefined })); };
  const two = structuredClone(MARKET); two.version = 2; two.lists[0].lines[0].price = "2 GP";
  const ver = () => dm.receiver.state.markets.map((m) => m.version);
  dm.say({ t: "act", action: { type: "market", add: MARKET } });
  dm.say({ t: "act", action: { type: "market", add: two } });
  assert.deepEqual(ver(), [2]);
  for (const [say, want] of [["undo", [1]], ["redo", [2]], ["undo", [1]]]) {
    dm.say({ t: say });
    assert.deepEqual(ver(), want, say);
    assert.deepEqual(dm.receiver.state, expected(), say);
  }
});

// P4: a market document from the DM is under the large cap. Without pictures the linter holds it to 128 KB, so its weight is a picture.
const heavy = (chars) => {
  const doc = structuredClone(MARKET);
  doc.stores[0].special.push({ id: "lantern", name: "Lantern", price: "2 GP", kind: "gear", qty: 3 });
  doc.assets = { "picture-1": { type: "image/png", data: "A".repeat(chars) } };
  assert.deepEqual(lintMarket(doc), [], "the rules would take it: only the server's cap can refuse it");
  return doc;
};
const TOO_LARGE = "That action is too large.";

function seated() {
  const tables = createTables({ seed: () => 5 });
  const dm = client(tables), pat = client(tables);
  dm.say({ t: "host", name: "Dana" });
  const code = dm.last("welcome").code;
  pat.say({ t: "join", code, name: "Pat" });
  dm.say({ t: "approve", userId: pat.last("welcome").userId, ok: true });
  pat.say({ t: "act", action: { type: "claim", entity: "fighter" } });
  const state = () => tables.get(code).state;
  // What the server answered: the refusal, or null. A refusal changes nothing.
  const say = (c, action) => {
    const n = c.got.length, was = JSON.stringify(state());
    c.say({ t: "act", action });
    const refusal = c.got.slice(n).find((m) => m.t === "error"), error = refusal ? refusal.error ?? refusal.message : null;
    if (error !== null) assert.equal(JSON.stringify(state()), was, `${action.type} was refused and changed the game`);
    return error;
  };
  return { dm, pat, state, say };
}

test("a 900 KB market from the DM is taken; from a player it is refused; over 1 MB it is refused from the DM too", () => {
  const { dm, pat, state, say } = seated();
  const doc = heavy(900 * 1024), size = (d) => JSON.stringify({ type: "market", add: d }).length;
  assert.ok(size(doc) >= 900 * 1024 && size(doc) <= 1024 * 1024);
  assert.equal(say(pat, { type: "market", add: doc }), TOO_LARGE);
  const big = heavy(1024 * 1024);
  assert.ok(size(big) > 1024 * 1024);
  assert.equal(say(dm, { type: "market", add: big }), TOO_LARGE);
  assert.equal(state().markets?.length ?? 0, 0);
  assert.equal(say(dm, { type: "market", add: doc }), null);
  assert.deepEqual(state().markets.map((m) => m.id), ["port-goods"]);
  assert.ok(!("assets" in state().markets[0]), "pictures are dropped on import");
});

test("a player buys in a shown shop with his own role and no word from the DM; he cannot open, edit or import one", () => {
  const { dm, pat, state, say } = seated();
  assert.equal(say(dm, { type: "market", add: heavy(1024) }), null);
  assert.equal(say(dm, { type: "openShop", kind: "store", market: "port-goods", template: "outfitter" }), null);
  assert.equal(say(dm, { type: "showShop", shop: "s1", to: [pat.last("welcome").userId] }), null);
  assert.equal(say(dm, { type: "give", actor: "fighter", coins: { gp: 5 } }), null);
  assert.equal(say(dm, { type: "scene", scene: { title: "Market day", open: true } }), null);   // no map in play: being shown the store is enough

  for (const action of [
    { type: "openShop", kind: "store", name: "Mine" },
    { type: "shopEdit", shop: "sh1", set: { markup: 10 } },
    { type: "market", add: { ...structuredClone(MARKET), id: "mine" } },
    { type: "market", remove: "port-goods" },
  ]) assert.match(say(pat, action) ?? "", /Only the DM/, action.type);

  const fighter = () => state().entities.fighter, lantern = () => pat.receiver.state.shops[0].lines.find((l) => l.id === "lantern");
  const cp = () => Object.entries(fighter().coins).reduce((n, [k, v]) => n + v * { cp: 1, sp: 10, ep: 50, gp: 100, pp: 1000 }[k], 0);
  const before = cp();
  assert.equal(lantern().qty, 3);
  assert.equal(say(pat, { type: "buy", actor: "fighter", shop: "sh1", line: "lantern" }), null);
  assert.equal(cp(), before - 200);
  assert.equal(lantern().qty, 2);
  assert.ok(fighter().gear.includes("Lantern"));
});

// #2140: all the hidden lines shown at once. The hidden thing is what is on the shelf of a store nobody has been shown: showing all its lines there tells no player anything, however many there are.
test("twin: showing every hidden line of a store not shown tells no player of its lines or their number (#2140)", () => {
  const line = (id, name) => ({ id, name, price: "1 GP", kind: "gear", hidden: true });
  const stock = (lines) => (w) => w.must({ type: "shopEdit", shop: "s2", add: lines });
  const { hidden } = twin({
    players: ["Pat", "Sam"],
    setup(w) {
      w.must({ type: "market", add: MARKET });
      w.must({ type: "openShop", kind: "store", market: "port-goods", template: "outfitter" });
      w.must({ type: "openShop", kind: "store", name: "Back room" });
      w.putIn();
    },
    steps: [
      { act: (w) => ({ type: "showShop", shop: "s1", to: [w.ids.Pat] }) },
      { act: (w) => ({ type: "showShop", shop: "s2", to: [w.ids.Pat] }) },       // once shown and taken away: Pat has its number, and must still hear nothing
      { act: { type: "showShop", shop: "s2", to: "none" } },
      { act: { type: "shopEdit", shop: "s2", reveal: "all" } },
      (w) => { assert.ok(w.state.shops[1].lines.length && w.state.shops[1].lines.every((l) => !l.hidden), "the back room's lines are shown"); },
      { act: { type: "shopEdit", shop: "s1", reveal: "all" } },
      { by: "Pat", send: { type: "sync" } },
    ],
  }, { plain: stock([line("own-a", "Lamp")]), hide: stock([line("own-b", "SECRET LAMP"), line("own-c", "SECRET TWINE")]) });
  assert.ok(!JSON.stringify([hidden.raw.Pat, hidden.raw.Sam]).includes("SECRET"));
  assert.ok(JSON.stringify(hidden.raw.Pat).includes("goodsRevealed"), "Pat heard of the store shown to them");
});

test("all of a shown store's hidden lines shown at once reach the player shown it, and nobody else (#2140)", () => {
  const { dm, pat, state, say } = seated();
  const sam = () => JSON.stringify(state().shops);
  assert.equal(say(dm, { type: "market", add: MARKET }), null);
  assert.equal(say(dm, { type: "openShop", kind: "store", market: "port-goods", template: "outfitter" }), null);
  assert.equal(say(dm, { type: "showShop", shop: "s1", to: [pat.last("welcome").userId] }), null);
  assert.ok(!JSON.stringify(pat.raw).includes("CANARY"));
  const was = sam();
  assert.match(say(pat, { type: "shopEdit", shop: "sh1", reveal: "all" }) ?? "", /Only the DM/);
  assert.equal(sam(), was);
  assert.equal(say(dm, { type: "shopEdit", shop: "s1", reveal: "all" }), null);
  assert.ok(pat.receiver.state.shops[0].lines.some((l) => l.id === "canary-orb"));
});
