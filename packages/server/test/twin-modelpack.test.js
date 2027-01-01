// #1841 (model packs, M3a; docs/specs/model-packs.md, Decision 4): a model file only a hidden creature has is not a player's to fetch, and a player cannot tell, by
// any answer of the server, whether such a creature exists. The scripts are the twin harness's (twin.js): the same table in two worlds that differ only in a
// creature the DM hid (alive, dead, or nobody), through the real table server; the pack's routes (modelpack-http.js) are then asked over real HTTP in each world,
// since twin() sends no HTTP: the answers a player gets (status, every header but the date, every byte) must be the same in both worlds, and the answer for the
// hidden creature's file must be byte for byte the answer for a file that does not exist.
//   own     the hidden creature's model is its own (a goblin's); nobody else the party can see uses it.
//   shared  it shares a model with a creature the party sees (a wolf), so the file is the player's to fetch in both worlds.
// The pack's files are held by the server in both worlds (the DM loaded the whole pack), and in one case only in the world that has the creature (what the DM's
// own upload loop would do, which sends the files its own sheet names). Control: a server whose filter is out (every member read as the DM) is told apart.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { unknown } from "../../rules/src/vision.js";
import { playerView } from "../../rules/src/view.js";
import { createLimits } from "../src/limits.js";
import { createModelFiles } from "../src/modelfiles.js";
import { derive } from "../../rules/src/derive.js";
import { makeEntity } from "../../rules/src/engine.js";
import { handleModelpack, modelHooks, modelpackRoute, sheetFor } from "../src/modelpack-http.js";
import { ROGUE, KNIGHT, BARBARIAN, MAGE, SHIELD, SWORD, TORCH, itemGlb, makePack } from "./modelpack-fixtures.js";
import { twinRun } from "./twin.js";

const temp = [];
after(() => { for (const d of temp) rmSync(d, { recursive: true, force: true }); });
const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -9, r: 0 };
const NEAR = { q: 5, r: 0 };         // beside Pat's wizard at 4,0
const NOBODY = "0".repeat(64);       // a hash nothing has

// The pack: a wolf's model, a goblin's (the hidden one's, in `own`), a rig the goblin's model shares with nobody else, a skeleton's by creature type.
const PACK = makePack({
  models: { "wolf-m": { bytes: KNIGHT, ids: ["wolf"] }, "goblin-m": { bytes: BARBARIAN, ids: ["goblin-warrior"], rig: "r1" }, "undead-m": { bytes: MAGE } },
  rigs: { r1: ROGUE }, types: { undead: "undead-m" },
});
const GOBLIN = PACK.shaOf["goblin-m"], GOBLIN_RIG = PACK.shaOf["rig:r1"], WOLF = PACK.shaOf["wolf-m"];

const field = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  ["wizard", "fighter", "rogue", "cleric"].forEach((id, i) => { w.must({ type: "place", actor: id, to: [{ q: 4, r: 0 }, { q: 4, r: 2 }, { q: 4, r: 4 }, { q: 3, r: 0 }][i] }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; });
  w.must({ type: "spawn", monster: "wolf", at: { q: 6, r: 2 }, name: "Biter" });
  w.must({ type: "spawn", monster: "skeleton", at: { q: 6, r: 4 }, name: "Bones" });
};
const lurker = (who, monster) => (w) => {
  w.must({ type: "spawn", monster, at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { ...NEAR, z: 0 };
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete w.state.entities[o.id];
  else assert.ok(unknown(w.state, o), "the party does not know of it");
};
const burn = (monster) => (w) => { w.must({ type: "spawn", monster, at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };

// ---- asking a world over HTTP ----
async function serve(world, { filter = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hextable-mp-")); temp.push(dir);
  const limits = createLimits({});
  const models = createModelFiles({ dir, limits: limits.config });
  // `filter: false` is the control: the table is asked as if every member were the DM.
  const tables = filter ? world.tables : { ...world.tables, member: (code, token) => { const r = world.tables.member(code, token); return r && { ...r, member: { ...r.member, role: "dm" } }; } };
  const server = createServer((req, res) => handleModelpack(req, res, modelpackRoute(req.url), { models, tables, limits, addr: "10.0.0.1", online: () => true }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const token = (who) => world.last(who, "welcome").token;
  const call = async (path, who, init = {}) => {
    const res = await fetch(base + path, { ...init, headers: { ...(who && { "x-hextable-token": token(who) }), ...init.headers } });
    const body = Buffer.from(await res.arrayBuffer());
    const headers = Object.fromEntries([...res.headers].filter(([k]) => k !== "date"));
    return { status: res.status, headers, body: body.toString("hex").slice(0, 400), size: body.length };
  };
  const dm = (path, init) => call(path, "dm", init);
  const put = (path, bytes, type = "model/gltf-binary") => dm(path, { method: "PUT", body: bytes, headers: { "content-type": type } });
  return { call, dm, put, models, base, close: () => server.close(), code: world.code };
}
// The DM loads the pack: the list, then the files of `held` (default every one).
async function load(srv, held = [...PACK.files.keys()]) {
  assert.equal((await srv.put(`/modelpack/${srv.code}`, JSON.stringify(PACK.manifest), "application/json")).status, 200);
  for (const h of held) assert.equal((await srv.put(`/modelpack/${srv.code}/${h}`, PACK.files.get(h))).status, 201);
}

// What a player (Pat, Sam) is told, over HTTP, in one world: every file of the pack, a file that is not there, and the routes that are not files.
async function answers(srv, world) {
  const out = {};
  const code = srv.code;
  for (const who of ["Pat", "Sam"]) {
    for (const [name, h] of [["wolf", WOLF], ["goblin", GOBLIN], ["goblin-rig", GOBLIN_RIG], ["undead", PACK.shaOf["undead-m"]], ["nobody", NOBODY]]) out[`${who} ${name}`] = await srv.call(`/modelpack/${code}/${h}`, who);
    out[`${who} list`] = await srv.call(`/modelpack/${code}`, who);
    out[`${who} put`] = await srv.call(`/modelpack/${code}/${GOBLIN}`, who, { method: "PUT", body: PACK.files.get(GOBLIN), headers: { "content-type": "model/gltf-binary" } });
    out[`${who} delete`] = await srv.call(`/modelpack/${code}`, who, { method: "DELETE" });
  }
  return out;
}

const SCRIPT = (monster, who) => ({
  players: ["Pat", "Sam"],
  setup(w) { field(w); w.putIn(); },
  steps: [
    { by: "Pat", send: { t: "sync" } },
    { by: "dm", act: { type: "check", actor: "cleric", skill: "athletics" }, allowError: true },
    { by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } },
  ],
});

async function twinHttp({ monster, who, held = "all", filter = true }) {
  const hide = lurker(who, monster), plain = burn(monster);
  // `putIn` is called by setup in both worlds; the two functions are the one thing that differs.
  const res = twinRun(SCRIPT(monster, who), { hide, plain });
  assert.deepEqual(res.diffs, [], "no player was sent anything different over the socket");
  const worlds = { plain: res.plain.w, hidden: res.hidden.w };
  const got = {};
  for (const [name, w] of Object.entries(worlds)) {
    const srv = await serve(w, { filter });
    try {
      await load(srv, held === "hidden-only" && name === "plain" ? [WOLF, PACK.shaOf["undead-m"]] : undefined);
      got[name] = await answers(srv, w);
      // The hidden case happened: the creature is in the state in the hidden world (alive or dead), and in Pat's view in neither.
      const lurkerHere = byName(w, "Lurker");
      assert.equal(!!lurkerHere, name === "hidden" && who !== "nobody", `${name}: the creature is in the state only in the hidden world, and not when nobody is there`);
      const view = w.tables.viewOf(w.t, { role: "player", id: w.ids.Pat });
      assert.ok(!Object.values(view.entities).some((e) => e.name === "Lurker"), `${name}: Pat is not sent the creature`);
      assert.ok(Object.values(view.entities).some((e) => e.name === "Biter"), `${name}: Pat sees the wolf`);
    } finally { srv.close(); }
  }
  return { got, worlds };
}

const WHO = ["alive", "dead", "nobody"];
for (const [kind, monster] of [["own", "goblin-warrior"], ["shared", "wolf"]]) {
  for (const who of WHO) {
    test(`a ${kind} model of a hidden creature (${who}): a player is told the same over HTTP in both worlds, and the hidden file is the 404 of a missing one`, async () => {
      const { got } = await twinHttp({ monster, who });
      assert.deepEqual(got.hidden, got.plain, "the answers are byte for byte the same in both worlds");
      for (const world of ["plain", "hidden"]) for (const who2 of ["Pat", "Sam"]) {
        const a = got[world];
        assert.equal(a[`${who2} wolf`].status, 200, "the wolf Pat and Sam see has its model");
        assert.equal(a[`${who2} undead`].status, 200, "the skeleton they see gets the model of its creature type (the type of a standard monster is known to all)");
        assert.equal(a[`${who2} nobody`].status, 404);
        if (kind === "own") {
          assert.deepEqual(a[`${who2} goblin`], a[`${who2} nobody`], "the hidden creature's model is the 404 of a file that is not there");
          assert.deepEqual(a[`${who2} goblin-rig`], a[`${who2} nobody`], "and so is the rig only its model uses");
        } else assert.equal(a[`${who2} goblin`].status, 404, "(the goblin is in neither world: it is the pack's and nobody here has one)");
        assert.equal(a[`${who2} list`].status, 404, "a player is not told there is a list");
        assert.deepEqual(a[`${who2} list`], a[`${who2} nobody`]);
        assert.equal(a[`${who2} put`].status, 403); assert.equal(a[`${who2} delete`].status, 403);
      }
      // Sam's answers are Pat's: nobody is told more than another.
      assert.deepEqual({ ...got.hidden }["Sam goblin"], { ...got.hidden }["Pat goblin"]);
    });
  }
}

test("a hidden creature's model held by the server only in the world that has the creature (what the DM's own upload loop sends): the same answers", async () => {
  const { got } = await twinHttp({ monster: "goblin-warrior", who: "alive", held: "hidden-only" });
  assert.deepEqual(got.hidden, got.plain);
  assert.deepEqual(got.hidden["Pat goblin"], got.hidden["Pat nobody"]);
});

test("the DM is a member with a view of everything: every file the server holds", async () => {
  const res = twinRun(SCRIPT("goblin-warrior", "alive"), { hide: lurker("alive", "goblin-warrior"), plain: burn("goblin-warrior") });
  const srv = await serve(res.hidden.w);
  try {
    await load(srv);
    for (const h of [WOLF, GOBLIN, GOBLIN_RIG]) assert.equal((await srv.dm(`/modelpack/${srv.code}/${h}`)).status, 200);
    assert.equal((await srv.dm(`/modelpack/${srv.code}/${NOBODY}`)).status, 404);
    // The sheet the server works out for each member: the DM's names the hidden creature's model, Pat's does not.
    const w = res.hidden.w, t = w.t, manifest = srv.models.manifest(w.code);
    const dmSheet = sheetFor(w.tables, t, { role: "dm", id: w.ids.dm }, manifest), patSheet = sheetFor(w.tables, t, { role: "player", id: w.ids.Pat }, manifest);
    assert.ok(dmSheet.models.some((m) => m.ref === GOBLIN) && dmSheet.rigs.includes(GOBLIN_RIG), "the DM's sheet has the hidden creature's model and its rig");
    assert.ok(!patSheet.models.some((m) => m.ref === GOBLIN) && patSheet.models.some((m) => m.ref === WOLF), "Pat's has the wolf's only");
    assert.deepEqual(Object.keys(patSheet.by).sort(), Object.keys(playerView(t.state, { role: "player", userId: w.ids.Pat }).entities).filter((id) => patSheet.by[id] !== undefined).sort());
  } finally { srv.close(); }
});

// The control: with the per-view filter out (every member read as the DM) the same comparison fails, so the test above means something.
test("control: with the per-view filter out, the hidden creature's file is told apart from a missing one", async () => {
  const { got } = await twinHttp({ monster: "goblin-warrior", who: "alive", held: "hidden-only", filter: false });
  assert.notDeepEqual(got.hidden["Pat goblin"], got.hidden["Pat nobody"], "the file of the hidden creature is sent");
  assert.notDeepEqual(got.hidden, got.plain, "and the two worlds are told apart (the plain world does not hold the file)");
});

// What a player may fetch follows the table: the cache is per change of the table (its `seq`), so a creature shown, hidden again or removed is seen at once,
// and a request costs one view for the member, not one each.
test("a creature shown to the party gives its model, hidden again or removed takes it; the view is built once per change of the table", async () => {
  const res = twinRun(SCRIPT("goblin-warrior", "alive"), { hide: lurker("alive", "goblin-warrior"), plain: burn("goblin-warrior") });
  const w = res.hidden.w;
  let views = 0;
  const counted = { ...w.tables, viewOf: (...a) => { views++; return w.tables.viewOf(...a); }, member: (...a) => w.tables.member(...a) };
  const srv = await serve({ ...w, tables: counted, last: w.last, code: w.code });
  try {
    await load(srv);
    const get = async (who = "Pat") => (await srv.call(`/modelpack/${srv.code}/${GOBLIN}`, who)).status;
    const id = byName(w, "Lurker").id;
    assert.equal(await get(), 404);
    for (let i = 0; i < 20; i++) await get();
    await get("Sam");
    assert.equal(views, 2, "one view for Pat and one for Sam, whatever the number of requests");
    w.must({ type: "reveal", actor: id, hidden: false });
    assert.equal(await get(), 200, "shown to the party: the model is the player's to fetch");
    assert.equal((await srv.call(`/modelpack/${srv.code}/${GOBLIN_RIG}`, "Pat")).status, 200, "and its rig");
    w.must({ type: "reveal", actor: id, hidden: true });
    assert.equal(await get(), 404, "hidden again");
    w.must({ type: "reveal", actor: id, hidden: false });
    assert.equal(await get(), 200);
    w.must({ type: "remove", actor: id });
    assert.equal(await get(), 404, "removed");
    // A new list is seen at once too: the model of the wolf is dropped from the list, and the file with it.
    const before = views;
    const next = structuredClone(PACK.manifest); delete next.byId.wolf; delete next.models["wolf-m"];
    assert.equal((await srv.put(`/modelpack/${srv.code}`, JSON.stringify(next), "application/json")).status, 200);
    assert.equal((await srv.call(`/modelpack/${srv.code}/${WOLF}`, "Pat")).status, 404, "a file the list no longer names is gone");
    assert.ok(views > before, "the view was worked out again for the new list");
  } finally { srv.close(); }
});

// ---- held items (#2128; Decision 6): what a foe holds, and that someone unknown draws and stows ----
const bar = (n) => itemGlb([{ lo: [-0.02, -0.1, -0.02], hi: [0.02, n, 0.02], colour: [1, 1, 1] }]);
const ARMS = makePack({ models: { "wolf-m": { bytes: KNIGHT, ids: ["wolf"] }, sword: { bytes: SWORD, items: ["longsword"] }, shield: { bytes: SHIELD, items: ["shield"] }, torch: { bytes: TORCH, items: ["torch"] }, maul: { bytes: bar(0.8), items: ["maul"] }, whip: { bytes: bar(0.5), items: ["whip"] }, trident: { bytes: bar(1.2), items: ["trident"] },
  "sword-out": { bytes: bar(1.3) }, "maul-out": { bytes: bar(1.4) }, "whip-out": { bytes: bar(1.5) }, "trident-out": { bytes: bar(1.6) } } });
for (const id of ["sword", "maul", "whip", "trident"]) ARMS.manifest.models[id].inUse = `${id}-out`;      // #2251: each weapon has a shape in use
// A foe built from a sheet, so it keeps its hands: put in the state as it is, under the same id in both worlds.
function soldier(w, id, name, weapons, pos, more = {}) {
  const sheet = { name, class: "fighter", level: 5, subclass: "champion", abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 }, skills: ["athletics", "perception"], choices: { "fighting-style": "defense" }, weapons };
  const e = makeEntity(derive(sheet).record, { id, kind: "npc", side: "foe", pos: { ...pos, z: 0 } });
  w.state.entities[id] = Object.assign(e, { sheet, shield: false, hands: [weapons[0]] }, more);
}
// `leak`: the control, every member asked as the DM is (the party's-only guard and the view both out).
async function twinArms({ leak = false } = {}) {
  const tablesOf = new Map(), as = (m) => (leak ? { ...m, role: "dm" } : m);
  const script = {
    players: ["Pat", "Sam"],
    tables: () => ({ modelHooks: { ...modelHooks(() => null, { manifest: () => ARMS.manifest }), sheet: (t, m, view) => { const tb = tablesOf.get(t.code); return tb ? sheetFor(tb, t, as(m), ARMS.manifest, leak ? null : view) : null; } } }),
    setup(w) { tablesOf.set(w.code, w.tables); field(w); w.putIn(); },
    steps: [{ by: "Pat", send: { t: "sync" } }, null, (w) => {      // the one nobody knows of, only in the world that has it
      if (!w.state.entities.lurk) return;
      for (const [how, left] of [["stow", []], ["draw", ["trident"]]]) { w.must({ type: "wield", actor: "lurk", [how]: "trident", free: true }); assert.deepEqual(w.state.entities.lurk.hands, left); }
    }, { by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } }],
  };
  // The seen foe puts away what it holds, in both worlds: its key differs, the players hear only that it stowed.
  script.steps[1] = { by: "dm", act: (w) => ({ type: "wield", actor: "guard", stow: w.state.entities.guard.hands[0], free: true }) };
  const res = twinRun(script, {
    plain(w) { soldier(w, "guard", "Guard", ["maul"], { q: 6, r: 0 }); },
    hide(w) {
      soldier(w, "guard", "Guard", ["whip"], { q: 6, r: 0 });
      soldier(w, "lurk", "Lurker", ["trident"], NEAR, { hidden: true });
      assert.ok(unknown(w.state, w.state.entities.lurk), "the party does not know of it");
    },
  });
  const got = {};
  for (const [name, w] of [["plain", res.plain.w], ["hidden", res.hidden.w]]) {
    const srv = await serve(w, { filter: !leak });
    try {
      assert.equal((await srv.put(`/modelpack/${srv.code}`, JSON.stringify(ARMS.manifest), "application/json")).status, 200);
      for (const [h, b] of ARMS.files) assert.equal((await srv.put(`/modelpack/${srv.code}/${h}`, b)).status, 201);
      got[name] = {};
      for (const who of ["Pat", "Sam"]) {
        for (const id of Object.keys(ARMS.shaOf)) got[name][`${who} ${id}`] = await srv.call(`/modelpack/${srv.code}/${ARMS.shaOf[id]}`, who);
        got[name][`${who} nobody`] = await srv.call(`/modelpack/${srv.code}/${NOBODY}`, who);
        const member = as({ role: "player", id: w.ids[who] });
        got[name][`${who} sheet`] = sheetFor(w.tables, w.t, member, ARMS.manifest);
      }
      const rec = w.tables.viewOf(w.t, { role: "player", id: w.ids.Pat }).entities;
      assert.ok(rec.guard && rec.guard.hands === undefined && rec.guard.attacks === undefined && !rec.lurk, `${name}: Pat sees the guard and not what it holds, and not the lurker`);
      const dm = sheetFor(w.tables, w.t, { role: "dm", id: w.ids.dm }, ARMS.manifest).items;
      assert.equal(dm[name === "plain" ? "maul" : "whip"] !== undefined, true, `${name}: the DM's own sheet has what the guard carries`);
      assert.equal(dm.trident !== undefined, name === "hidden");
    } finally { srv.close(); }
  }
  return { res, got };
}
test("what a foe holds, and an unknown creature that draws and stows: every player is sent the same bytes, the same models frames and the same 404s", async () => {
  const { res, got } = await twinArms();
  assert.deepEqual(res.diffs, []);
  assert.deepEqual(got.hidden, got.plain);
  const frames = res.hidden.w.raw.Pat.filter((m) => m.t === "models");
  assert.ok(frames.length && frames.at(-1).models.some((m) => m.ref === ARMS.shaOf.sword), "a frame was sent, and it names the longsword the party's fighter carries");
  for (const who of ["Pat", "Sam"]) {
    assert.equal(got.plain[`${who} sword`].status, 200, "the party's own weapon may be fetched");
    assert.ok(got.plain[`${who} sheet`].items.longsword !== undefined);
    assert.equal(got.plain[`${who} sword-out`].status, 200, "with its shape in use");
    for (const id of ["maul", "whip", "trident", "maul-out", "whip-out", "trident-out"]) assert.deepEqual(got.plain[`${who} ${id}`], got.plain[`${who} nobody`], `${id}: the 404 of a file that is not there`);
  }
});
test("control: with the guard out, the foe's weapon is told: the frames and the answers differ", async () => {
  const { res, got } = await twinArms({ leak: true });
  const told = (w) => w.raw.Pat.filter((m) => m.t === "models").at(-1).models.map((m) => m.ref);
  assert.ok(told(res.plain.w).includes(ARMS.shaOf["maul-out"]) && !told(res.hidden.w).includes(ARMS.shaOf["maul-out"]), "and the shape in use goes with the item");
  assert.ok(told(res.plain.w).includes(ARMS.shaOf.maul) && !told(res.hidden.w).includes(ARMS.shaOf.maul) && told(res.hidden.w).includes(ARMS.shaOf.trident), "the models frames tell the two worlds apart");
  assert.notDeepEqual(res.diffs, []);
  assert.notDeepEqual(got.hidden, got.plain);
});

// ---- weapon attacks (#2208): a hidden creature whose model has `moves`, `attacks` and a phone clip of its own, and carries a weapon no one else does ----
const MOVES = makePack({ models: { "wolf-m": { bytes: KNIGHT, ids: ["wolf"] }, "goblin-m": { bytes: BARBARIAN, ids: ["goblin-warrior"] }, sword: { bytes: SWORD, items: ["longsword"] }, small: { bytes: bar(0.4) } }, rigs: { extra: ROGUE } });
Object.assign(MOVES.manifest.models["goblin-m"], { moves: "extra", phone: { attack: "Slash" }, attacks: { trident: "Thrust" } });
Object.assign(MOVES.manifest, { attacks: { longsword: { one: "Slash", two: "BigSlash" }, "hb-secret-glass-sword": "Stab" }, phoneItem: "small" });

async function twinMoves({ leak = false } = {}) {
  const tablesOf = new Map(), as = (m) => (leak ? { ...m, role: "dm" } : m);
  const res = twinRun({
    players: ["Pat", "Sam"],
    tables: () => ({ modelHooks: { ...modelHooks(() => null, { manifest: () => MOVES.manifest }), sheet: (t, m, view) => { const tb = tablesOf.get(t.code); return tb ? sheetFor(tb, t, as(m), MOVES.manifest, leak ? null : view) : null; } } }),
    setup(w) { tablesOf.set(w.code, w.tables); field(w); w.putIn(); },
    steps: [{ by: "Pat", send: { t: "sync" } }, { by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } }],
  }, {
    plain() {},
    hide(w) {
      soldier(w, "lurk", "Lurker", ["trident"], NEAR, { hidden: true, tpl: "goblin-warrior" });
      assert.ok(unknown(w.state, w.state.entities.lurk), "the party does not know of it");
    },
  });
  const got = {};
  for (const [name, w] of [["plain", res.plain.w], ["hidden", res.hidden.w]]) {
    got[name] = {};
    for (const who of ["Pat", "Sam"]) got[name][who] = sheetFor(w.tables, w.t, as({ role: "player", id: w.ids[who] }), MOVES.manifest);
  }
  return { res, got };
}
test("a hidden creature's own moves, attacks and phone clip change nothing any player is sent", async () => {
  const { res, got } = await twinMoves();
  assert.deepEqual(res.diffs, []);
  assert.deepEqual(got.hidden, got.plain);
  const frame = res.hidden.w.raw.Pat.filter((m) => m.t === "models").at(-1);
  assert.ok(frame && frame.items["*"] !== undefined && frame.models.some((m) => m.attacks?.longsword), "the case happened: Pat's frame has the party's lines and the phone's weapon");
  assert.ok(!JSON.stringify(frame).includes("secret") && !frame.rigs.includes(MOVES.shaOf["rig:extra"]) && !frame.models.some((m) => m.ref === MOVES.shaOf["goblin-m"]));
  const srv = await serve(res.hidden.w);
  try {
    assert.equal((await srv.put(`/modelpack/${srv.code}`, JSON.stringify(MOVES.manifest), "application/json")).status, 200);
    for (const [h, b] of MOVES.files) assert.equal((await srv.put(`/modelpack/${srv.code}/${h}`, b)).status, 201);
    assert.deepEqual(await srv.call(`/modelpack/${srv.code}/${MOVES.shaOf["rig:extra"]}`, "Pat"), await srv.call(`/modelpack/${srv.code}/${NOBODY}`, "Pat"), "its moves file is the 404 of a missing one");
  } finally { srv.close(); }
});
test("control: with the per-view filter out, the hidden creature's moves file is told", async () => {
  const { res, got } = await twinMoves({ leak: true });
  assert.notDeepEqual(res.diffs, []);
  assert.notDeepEqual(got.hidden, got.plain);
});

// ---- several models for one monster, and moves for named actions (#2423) ----
const LISTS = makePack({ models: { "wolf-a": { bytes: KNIGHT }, "wolf-b": { bytes: BARBARIAN }, "wolf-c": { bytes: MAGE } } });
LISTS.manifest.byId = { wolf: ["wolf-a", "wolf-b", "wolf-c"] };
Object.assign(LISTS.manifest.models["wolf-a"], { actions: { bite: "Bite", "void-howl": "Howl" } });
Object.assign(LISTS.manifest.models["wolf-b"], { actions: { bite: "Bite" } });
Object.assign(LISTS.manifest.models["wolf-c"], { actions: { bite: "Bite" } });

async function twinLists({ leak = false } = {}) {
  const tablesOf = new Map(), as = (m) => (leak ? { ...m, role: "dm" } : m);
  const res = twinRun({
    players: ["Pat", "Sam"],
    tables: () => ({ modelHooks: { ...modelHooks(() => null, { manifest: () => LISTS.manifest }), sheet: (t, m, view) => { const tb = tablesOf.get(t.code); return tb ? sheetFor(tb, t, as(m), LISTS.manifest, leak ? null : view) : null; } } }),
    setup(w) { tablesOf.set(w.code, w.tables); field(w); w.putIn(); },
    steps: [{ by: "Pat", send: { t: "sync" } }, { by: "Pat", act: { type: "check", actor: "cleric", skill: "athletics" } }],
  }, {
    plain() {},
    // Two more wolves the party does not know of, one of which takes another model of the list than the wolf they see.
    hide(w) {
      for (const [id, pos] of [["lurk1", NEAR], ["lurk2", { q: 5, r: 2 }]]) {
        soldier(w, id, "Lurker", ["trident"], pos, { hidden: true, tpl: "wolf" });
        assert.ok(unknown(w.state, w.state.entities[id]), "the party does not know of it");
      }
    },
  });
  const got = {};
  for (const [name, w] of [["plain", res.plain.w], ["hidden", res.hidden.w]]) {
    got[name] = {};
    for (const who of ["Pat", "Sam"]) got[name][who] = sheetFor(w.tables, w.t, as({ role: "player", id: w.ids[who] }), LISTS.manifest);
  }
  return { res, got };
}
test("a hidden creature that takes a model of a list changes nothing any player is sent, and no frame says what the list holds", async () => {
  const { res, got } = await twinLists();
  assert.deepEqual(res.diffs, []);
  assert.deepEqual(got.hidden, got.plain);
  const frame = res.hidden.w.raw.Pat.filter((m) => m.t === "models").at(-1);
  assert.equal(frame.models.length, 1, "the case happened: one wolf seen, one model of the three told");
  assert.equal(frame.models[0].actions.bite, "Bite");
  assert.ok(!JSON.stringify(frame).includes("void"), "a line for an action that is no rule's and no party creature's is not told");
});
test("control: with the per-view filter out, the hidden wolves' models are told", async () => {
  const { res, got } = await twinLists({ leak: true });
  assert.notDeepEqual(res.diffs, []);
  assert.notDeepEqual(got.hidden, got.plain);
});
