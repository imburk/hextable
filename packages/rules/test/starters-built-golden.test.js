// A golden on the plain new game (#672): the four starters are built from their sheets, a fight is played out by the engine's own AI (heroes and foes), and for
// every step the result, the events each player is told and a hash of each player's whole view are compared with a fixture (fixtures/starters-built-golden.json).
// The other goldens and replays ("as on main") play hand-typed starters (fixtures/typed.js) as the legacy check; this one is the game as it is now.
// To make the fixture again (only from code known to be right): GOLDEN_WRITE=1 node --test this file.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { aiStep } from "../src/ai.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" }, SAM = { role: "player", userId: "sam" };
const FIXTURE = new URL("./fixtures/starters-built-golden.json", import.meta.url);
// #836 (swimming): a view carries the map as format 3 with `depth: 10` on each water tile; read back as it was (format 2, no depth) so the recorded hashes stand.
// Legendary actions (L1a, docs/specs/legendary.md): the state version is 37 (34: the campaign, #1325; 36: when a spell was chosen, #2126; 37: an item switched on and off, #2197) and a view carries it; read back as 31, as it was when this was recorded. A creature with a legendary block would
// also carry `legendary` and `legend`; none of the creatures here does, and they are left out of the hash all the same, so a later monster in the starter valley cannot move it.
// #1297 (W82 6): Ritual Adept's text is reworded (it now says what #980 built); read back as main had it, so the recorded hashes stand.
const RITUAL_NOW = "Cast a Ritual spell from your spellbook as a Ritual without preparing it. The engine builds Ritual casts (10 minutes longer, no slot) but holds no spellbook, so it casts only the spells the Wizard has prepared; the DM checks the spellbook and makes the cast.", RITUAL_MAIN = "Cast any Ritual spell in your spellbook as a Ritual without preparing it. Ritual casting is not built.";
// `hands` (R10a, #1987) is a sent view field the old golden never had, so every view hash would change: read it back as it was (the golden is not re-recorded).
// `swap: true` (R10b, #1993) is in the turn's budget after an attack of the Attack action by a character that carries a weapon (the change of weapon that attack left for after), and the budget is
// sent on the party's turn: read back as it was, without it. Nothing else here is named `swap`.
// `loose` and the `hands` event of a fall (R10e, #2006): a hero who falls in this fight drops what it holds (`e.loose`, sent for a party creature; an event `{ type: 'hands', cause: 'fell' }`), which the old golden never had:
// read back as it was, without them (the golden is not re-recorded).
// #2208: an `attack` event (it has a `name`; an attack action does not) says which weapon and how it was used, which the golden never had: read back without the two (the golden is not re-recorded).
// (41: a lasting effect may hang lights, #2295: the version is read back as before.)
// (42: a loot line may be kept as words, #2305: the same.)
const old = (x) => { const o = JSON.stringify(x, function (k, v) { return (k === "weapon" || k === "use") && this.type === "attack" && typeof this.name === "string" ? undefined : k === "depth" && v === 10 ? undefined : k === "format" && v === 3 ? 2 : k === "version" && v === 43 ? 31 : k === "legendary" || k === "legend" || k === "hands" || k === "loose" || (k === "swap" && v === true) ? undefined : k === "text" && v === RITUAL_NOW ? RITUAL_MAIN : v; }); return o; };
const sha = (x) => createHash("sha256").update(old(Array.isArray(x) ? x.filter((e) => !(e?.type === "hands" && e.cause === "fell")) : x)).digest("hex").slice(0, 16);

function run() {
  const s = newGame(5);
  s.entities.fighter.owner = "pat"; s.entities.rogue.owner = "pat"; s.entities.cleric.owner = "sam"; s.entities.wizard.owner = "sam";
  const out = [{ built: ["fighter", "rogue", "cleric", "wizard"].map((id) => !!s.entities[id].sheet), vpat: sha(view(s, PAT)), vsam: sha(view(s, SAM)) }];
  const step = (ctx, act) => {
    const r = apply(s, act, ctx);
    out.push({ type: act.type, actor: act.actor ?? null, ok: r.ok, error: r.error ?? null, pat: sha(viewEvents(r.events ?? [], s, PAT)), sam: sha(viewEvents(r.events ?? [], s, SAM)), vpat: sha(view(s, PAT)), vsam: sha(view(s, SAM)) });
    return r;
  };
  step(DM, { type: "startEncounter", center: s.entities.m1.pos, radius: 30 });
  for (let i = 0; i < 400 && s.encounter; i++) {
    const id = current(s), act = aiStep(s, id) ?? { type: "endTurn", actor: id };
    if (!step(DM, act).ok) step(DM, { type: "endTurn", actor: id });
  }
  out.push({ ended: !s.encounter, conclusion: !!s.conclusion, xp: ["fighter", "rogue", "cleric", "wizard"].map((id) => s.entities[id].xp ?? 0) });
  return out;
}

test("the plain new game with built heroes plays a fight and sends each player what it always sent", () => {
  const got = JSON.parse(JSON.stringify(run()));
  assert.deepEqual(JSON.parse(JSON.stringify(run())), got, "two runs of the script give the same output");
  if (process.env.GOLDEN_WRITE) { writeFileSync(FIXTURE, JSON.stringify(got, null, 1) + "\n"); return; }
  const want = JSON.parse(readFileSync(FIXTURE, "utf8"));
  assert.equal(got.length, want.length);
  got.forEach((g, i) => assert.deepEqual(g, want[i], `step ${i} (${g.type})`));
  assert.deepEqual(got[0].built, [true, true, true, true]);
  assert.ok(got.length > 20, "a fight of some length");
});
