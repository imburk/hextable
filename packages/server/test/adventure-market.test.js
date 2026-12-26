// A module's stores at a table (docs/specs/adventure-module.md, A10): `tables.addModule` brings the market and opens the store shown to nobody,
// and a player is sent the same as from the same module without them, until the DM shows it.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { lintAdventure, readAdventureJson } from "../../rules/src/adventure.js";
import { hashOf } from "../../rules/src/content/packs.js";
import { createModuleFiles, moduleAssets } from "../src/adventure-http.js";
import { createAssets } from "../src/assets.js";
import { createTables } from "../src/tables.js";

const FIXTURE = new URL("../../rules/test/fixtures/adventure-flooded-mill.json", import.meta.url);
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
function prepared(stores, f = () => {}) {
  const { manifest, data } = readAdventureJson(readFileSync(FIXTURE, "utf8")).unpacked;
  data.maps.mill.areas = [{ id: "stall", name: "The secret stall", level: "ground", hexes: ["0,0"] }];
  if (stores) {
    data.markets = [{ format: "hextable-market", v: 1, id: "mill-goods", name: "Contraband", version: 1,
      lists: [{ id: "basic", name: "Basic goods", lines: [{ id: "longsword", item: "longsword" }] }], stores: [{ id: "stall", name: "Stall", lists: ["basic"] }], loot: [] }];
    data.shops = [{ id: "miller-stall", market: "mill-goods", template: "stall", name: "The smuggler's stall", at: { map: "mill", area: "stall" } }];
  }
  f(data, manifest);
  const unpacked = { manifest, data, found: ["a-gate", "a-oswin"] };
  const lint = lintAdventure(unpacked, { found: unpacked.found });
  assert.deepEqual(lint.problems, []);
  return { unpacked, read: { found: [], pictures: {} }, lint, hash: `sha256:${"a".repeat(64)}` };
}
function world(stores) {
  const dir = mkdtempSync(join(tmpdir(), "hextable-adv-market-"));
  dirs.push(dir);
  const assets = createAssets({ dir: join(dir, "assets") });
  const tables = createTables({ seed: () => 5, moduleFiles: createModuleFiles({ dir }), moduleAssets: moduleAssets(() => assets) });
  const raw = { dm: [], Pat: [] };
  const member = (who) => { const s = tables.connect({ send: (m) => raw[who].push(JSON.parse(JSON.stringify(m))) }); return { say: (m) => s.receive(m) }; };
  const dm = member("dm"); dm.say({ t: "host", name: "Dana" });
  const last = (who, t) => raw[who].findLast((m) => m.t === t);
  const code = last("dm", "welcome").code, pat = member("Pat");
  pat.say({ t: "join", code, name: "Pat" });
  const userId = last("Pat", "welcome").userId;
  dm.say({ t: "approve", userId, ok: true });
  const r = tables.addModule(code, last("dm", "welcome").token, prepared(stores), {});
  assert.equal(r.status, 201, JSON.stringify(r.body));
  dm.say({ t: "act", action: { type: "stage", begin: "flooded-mill" } });
  assert.equal(last("dm", "error"), undefined);
  // What a player was sent, with what differs between any two tables taken out.
  const heard = () => [code, userId, last("Pat", "welcome").token, last("dm", "welcome").userId].reduce((s, x, i) => s.replaceAll(x, `<${i}>`), JSON.stringify(raw.Pat)).replace(/"(at|t0|time)":\d{12,}/g, '"$1":0');
  return { tables, code, token: last("dm", "welcome").token, dm, pat, raw, heard, get state() { return tables.get(code).state; } };
}

test("a module's store arrives unshown, and a player is sent nothing of it until the DM shows it", () => {
  const plain = world(false), w = world(true);
  assert.deepEqual(w.state.markets.map((m) => m.id), ["flooded-mill/mill-goods"]);
  assert.deepEqual(w.state.shops.map((x) => [x.name, x.shown]), [["The smuggler's stall", "none"]]);
  for (const x of [plain, w]) {
    x.pat.say({ t: "act", action: { type: "buy", shop: "flooded-mill/miller-stall", line: "longsword", buyer: "pc1" } });
    x.dm.say({ t: "act", action: { type: "say", as: null, narration: true, text: "The mill creaks." } });
  }
  assert.equal(w.heard(), plain.heard());
  for (const word of ["smuggler", "Contraband", "mill-goods", "miller-stall", "secret stall"]) assert.ok(!w.heard().includes(word), word);
  w.dm.say({ t: "act", action: { type: "showShop", shop: w.state.shops[0].id, to: "all" } });
  assert.ok(w.heard().includes("smuggler's stall"), "the stall is there to be shown");
});

test("a module's market may sell an item of the module's own pack", () => {
  const pack = { format: "hextable-pack", v: 1, pack: { id: "gatehouse", name: "The gatehouse pack", version: 1, license: "CC0, by the author", attribution: "Written for a test." },
    items: [{ id: "hb-gatehouse-lantern", name: "Gate Lantern", source: "homebrew:gatehouse", category: "wondrous", rarity: "common", wear: "carried", tier: "manual", checked: false, text: "A lantern of the gate." }] };
  const unpacked = prepared(true, (d, m) => {
    Object.assign(m.module, { content: "private", licence: { name: "CC0-1.0", attribution: "Written for a test." } });
    m.needs.homebrew = [{ id: "gatehouse", version: 1, hash: hashOf(pack) }];
    d.homebrew = [pack];
    d.markets[0].lists[0].lines.push({ id: "lantern", item: "hb-gatehouse-lantern" });
  });
  const w = world(false);
  const r = w.tables.addModule(w.code, w.token, { ...unpacked, hash: `sha256:${"b".repeat(64)}` }, { alias: "gate" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(r.body.packs.added, ["gatehouse"]);
  assert.ok(w.state.markets.some((m) => m.id === "gate/mill-goods"));
});
