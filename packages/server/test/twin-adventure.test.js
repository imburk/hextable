// Adventure modules added on the table server (#1525; docs/specs/adventure-module.md, Decisions 7 and 8, "Build notes: A3"): twin worlds.
// Both tables get a module through the server's own path (`tables.addModule`, what POST /adventure/<code> calls after unpacking): the same title,
// author and licence, which every player is sent as the campaign's credits (Decision 8), and different contents. The hidden world's module
// carries a canary in every text it has (its blurb, read-aloud, notes, roleplay, tactics, handout, encounter names) and an encounter, a handout
// and a note more; the plain world's is the bare example. Players act, the DM plays on, edits a prepared item, retires the module and brings it
// back, and everyone asks for the record: until the DM stages something, every player must be sent the same bytes in both worlds. The guard is
// that the module's copy goes to the DM alone ({t:"module"}, {t:"modules"}) and the state holds only its record: sent to a player, this fails.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { readModuleZip, writeModuleZip } from "../../client/modulezip.js";
import { assemble } from "../../../scripts/adventure.mjs";
import { createModuleFiles, moduleAssets } from "../src/adventure-http.js";
import { createAssets } from "../src/assets.js";
import { prepareModule } from "../src/tables.js";
import { twin } from "./twin.js";
import { createHash } from "node:crypto";

const FOLDER = new URL("../../../examples/adventures/flooded-mill/", import.meta.url).pathname;
const CANARY = "CANARY-7f3e";
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const sha = (b) => createHash("sha256").update(b).digest("hex");

async function prepared(change) {
  const m = assemble(FOLDER);
  if (change) change(m);
  const dataBytes = Buffer.from(JSON.stringify(m.data, null, 2) + "\n", "utf8");
  m.manifest.data = { file: "adventure.json", bytes: dataBytes.length, sha256: sha(dataBytes) };
  const p = await prepareModule(Buffer.from(await writeModuleZip(m)), { readZip: readModuleZip });
  assert.ok(p.ok, JSON.stringify(p.problems));
  return p;
}
const canary = (m) => {
  m.manifest.module.blurb = `${CANARY} blurb`;
  const d = m.data;
  for (const s of d.scenes) Object.assign(s, { notes: `${CANARY} notes`, readAloud: `${CANARY} read aloud` });
  for (const n of d.npcs) Object.assign(n, { name: `${CANARY} npc`.slice(0, 60), roleplay: `${CANARY} roleplay` });
  for (const h of d.handouts) h.text = `${CANARY} handout`;
  for (const n of d.notes) Object.assign(n, { readAloud: `${CANARY} note`, dm: `${CANARY} dm` });
  for (const e of d.encounters) Object.assign(e, { name: `${CANARY} encounter`, tactics: `${CANARY} tactics` });
  d.encounters.push({ ...structuredClone(d.encounters[1]), id: "canary-ambush" });
  d.handouts.push({ id: "canary-letter", title: `${CANARY} letter`, text: `${CANARY} letter text` });
  d.notes.push({ id: "n-canary", at: { map: "mill", region: "loft" }, title: `${CANARY} note title`, dm: `${CANARY} secret` });
};

const hidden = await prepared(canary), plain = await prepared();
// Each world: a file store and module files of its own.
const tables = () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-twin-adv-"));
  dirs.push(dir);
  const assets = createAssets({ dir: join(dir, "assets") });
  return { moduleFiles: createModuleFiles({ dir }), moduleAssets: moduleAssets(() => assets) };
};
const add = (p) => (w) => {
  const r = w.tables.addModule(w.code, w.last("dm", "welcome").token, p, {});
  assert.equal(r.status, 201, JSON.stringify(r.body));
};
const seen = { dm: null };

test("adventure: a module added through the server, canary or bare, with the same credits, is sent to players the same until the DM stages", () => {
  twin({
    players: ["Pat", "Sam"],
    tables,
    setup(w) {
      Object.assign(w.state.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
      Object.assign(w.state.entities.rogue, { owner: w.ids.Sam, ownerName: "Sam" });
    },
    steps: [
      { by: "Pat", act: { type: "move", actor: "fighter", to: { q: -5, r: 2 } }, allowError: true },
      { by: "Sam", act: { type: "stage", begin: "flooded-mill" } },                                             // a player cannot: the same words
      { by: "Sam", act: { type: "prep", module: "flooded-mill", item: "scenes/gate", set: { notes: "x" } } },
      { by: "dm", act: { type: "advanceTime", minutes: 10 } },
      { by: "dm", act: { type: "prep", module: "flooded-mill", item: "scenes/gate", set: { notes: "The DM's own words." } } },
      { by: "dm", act: { type: "retire", module: "flooded-mill" } },
      { by: "dm", act: { type: "retire", module: "flooded-mill", back: true } },
      { by: "dm", send: { t: "undo" } },
      { by: "Pat", send: { t: "history", limit: 200 } },
      { by: "Sam", send: { t: "sync" } },
      (w) => { if (w.variant === "hidden") seen.dm = JSON.stringify(w.raw.dm); },
    ],
  }, { hide: add(hidden), plain: add(plain) });
  // The hidden thing happened: the hidden world's DM was sent the canary module, and both tables hold a module with the same credits.
  assert.ok(seen.dm.includes(CANARY), "the DM of the hidden world was sent the module with its canary");
});

test("adventure: a module added through the server, and the DM sitting down again, send no player any of its text", () => {
  let players = null;
  twin({
    players: ["Pat"],
    tables,
    steps: [
      { by: "dm", send: { t: "sync" } },
      (w) => { if (w.variant === "hidden") players = JSON.stringify(w.raw.Pat); },
    ],
  }, { hide: add(hidden), plain: add(plain) });
  assert.ok(!players.includes(CANARY));
  assert.ok(players.includes("The Flooded Mill"), "the credits are the players' (Decision 8)");
});
