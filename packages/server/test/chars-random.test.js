// Random play against a simple model of what truly stands (#2234): a few hundred sequences of XP published, levels, things given and taken, rests,
// players leaving, undo, redo and rewind, through the table server. After every step what the record says (signed and not taken back, plus waiting)
// is what the model says, and the file it would give out reads as true. A failure names its seed; SEED=n runs that one alone.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createCharRecords } from "../src/chars.js";
import { loadIdentity } from "../src/identity.js";
import { createTables } from "../src/tables.js";

const dir = mkdtempSync(join(tmpdir(), "hextable-chr-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const identity = loadIdentity({ dir });
const SEQUENCES = 300, STEPS = 30, HEROES = ["fighter", "rogue"];

// mulberry32: the same seed plays the same game.
const dice = (seed) => () => { let t = (seed += 0x6d2b79f5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// What a creature has, as the model reads it from the game itself.
const has = (e) => e && { level: e.sheet.level, xp: e.xp ?? 0, things: [...(e.sheet.items ?? []).map((x) => x.id), ...(e.gear ?? []).map((g) => `gear:${g}`)] };
const lost = (a, b) => { const rest = [...b]; return a.filter((x) => { const i = rest.indexOf(x); if (i < 0) return true; rest.splice(i, 1); return false; }); };
const word = (e) => (e.kind === "xp" ? `xp:${e.n}` : e.kind === "levelUp" ? `up:${e.to}` : e.kind === "item" ? `item:${e.why}` : e.kind);
const said = (entries) => entries.filter((e) => !["joined", "born", "revoked"].includes(e.kind)).map(word);

async function play(seed, tally) {
  const roll = dice(seed), pick = (n) => Math.floor(roll() * n);
  const records = createCharRecords({ identity, now: () => Date.parse("2026-12-27T10:00:00Z"), log: (l) => assert.fail(l) });
  const tables = createTables({ seed: () => seed, records });
  const client = () => {
    const raw = [], session = tables.connect({ send: (m) => raw.push(m) });
    return { say: (m) => { raw.length = 0; session.receive(m); return !raw.some((x) => x.t === "error"); }, raw };
  };
  const dm = client();
  dm.say({ t: "host", name: "Dana" });
  const { code } = dm.raw.find((m) => m.t === "welcome"), t = tables.get(code);

  // The model: for each hero the entries that stand, the DM's undo and redo stacks of them, and the two pins.
  let now = { fighter: [], rogue: [] }, undo = [], redo = [], pins = { fight: null, rest: null }, leavers = 0;
  const seen = new Set(), sheets = {};
  const copy = (m) => structuredClone(m);
  const goTo = (target) => {                       // what a player's leaving said is carried: nothing takes it back
    const next = copy(target);
    for (const id of HEROES) for (const e of now[id]) if (e.who !== undefined && !next[id].some((x) => x.who === e.who)) next[id].push(e);
    now = next;
  };
  const act = (action) => {
    const before = Object.fromEntries(HEROES.map((id) => [id, has(t.state.entities[id])]));
    if (!dm.say({ t: "act", action })) return false;
    const old = copy(now);
    undo.push(old); redo = [];
    for (const id of HEROES) {
      const b = before[id], a = has(t.state.entities[id]);
      if (b && !a) { if (seen.has(id)) now[id].push({ w: "left" }); continue; }
      if (!a || !b) continue;
      const gained = lost(a.things, b.things), gone = lost(b.things, a.things);
      if (a.level !== b.level || a.xp !== b.xp || gained.length || gone.length) seen.add(id);
      if (action.type === "conclusion" && a.xp > b.xp) now[id].push({ w: `xp:${a.xp - b.xp}` });
      if (a.level > b.level) now[id].push({ w: `up:${a.level}` });
      if (action.type === "give") now[id].push(...gained.map(() => ({ w: "item:dm" })), ...gone.map(() => ({ w: "item:taken" })));
    }
    if (action.type === "startEncounter") pins.fight = old;
    if (action.type === "rest") pins = { rest: copy(now), fight: null };
    return true;
  };

  const hero = () => HEROES[pick(HEROES.length)];
  const moves = {
    fight: () => (t.state.encounter ? act({ type: "endEncounter" }) : act({ type: "startEncounter", center: { ...(t.state.entities.fighter ?? t.state.entities.wizard).pos } })),
    publish: () => {
      if (t.state.encounter) act({ type: "endEncounter" });
      else if (!t.state.conclusion) { act({ type: "startEncounter", center: { ...t.state.entities.wizard.pos } }); act({ type: "endEncounter" }); }
      return act({ type: "conclusion", edit: { bonus: [{ amount: 40 + pick(400), reason: "well played" }] } }) && act({ type: "conclusion", publish: true });
    },
    level: () => {
      const id = hero(), sheet = structuredClone(t.state.entities[id]?.sheet);
      if (!sheet || sheet.level >= 3) return false;
      sheet.level++;
      if (sheet.level === 3) sheet.subclass = id === "fighter" ? "champion" : "thief";
      return act({ type: "levelUp", actor: id, sheet });
    },
    give: () => act({ type: "give", actor: hero(), item: roll() < 0.5 ? "ring-of-protection" : "rope" }),
    take: () => {
      const id = hero(), e = t.state.entities[id];
      const held = [...(e?.sheet.items ?? []).map((x) => x.id), ...(e?.gear ?? []).filter((g) => g === "rope")];
      return held.length > 0 && act({ type: "give", actor: id, item: held[pick(held.length)], take: true });
    },
    rest: () => act({ type: "rest" }),
    time: () => act({ type: "advanceTime", minutes: 1 }),
    remove: () => roll() < 0.3 && act({ type: "remove", actor: hero() }),
    leave: () => {
      const id = hero();
      if (!t.state.entities[id] || t.state.entities[id].owner) return false;
      const p = client();
      assert.ok(p.say({ t: "join", code, name: `P${++leavers}` }));
      const { userId } = p.raw.find((m) => m.t === "welcome");
      assert.ok(dm.say({ t: "approve", userId, ok: true }));
      assert.ok(p.say({ t: "act", action: { type: "claim", entity: id } }));
      p.say({ t: "leave" });
      if (seen.has(id)) now[id].push({ w: "left", who: leavers });
      return true;
    },
    undo: () => { if (!dm.say({ t: "undo" })) return false; redo.push(copy(now)); goTo(undo.pop()); return true; },
    redo: () => { if (!dm.say({ t: "redo" })) return false; undo.push(copy(now)); goTo(redo.pop()); return true; },
    rewind: () => {
      const to = pins.fight && roll() < 0.6 ? "fight" : "rest";
      if (!dm.say({ t: "rewind", to })) return false;
      undo.push(copy(now)); redo = [];
      goTo(pins[to]);
      return true;
    },
  };
  const weights = { fight: 8, publish: 10, level: 10, give: 8, take: 6, rest: 4, time: 4, remove: 3, leave: 3, undo: 24, redo: 10, rewind: 8 };
  const bag = Object.entries(weights).flatMap(([name, n]) => Array(n).fill(name));

  const trail = [];
  for (let step = 0; step < STEPS; step++) {
    const move = bag[pick(bag.length)];
    if (!moves[move]()) continue;
    trail.push(move);
    tally[move] = (tally[move] ?? 0) + 1;
    for (const id of HEROES) {
      const where = `seed ${seed}, ${id}, after ${trail.join(" ")}`;
      const e = t.state.entities[id];
      if (e) sheets[id] = e.sheet;
      const s = records.standing(t, id);
      assert.deepEqual(said([...s.signed, ...s.waiting]), now[id].map((x) => x.w), where);
      assert.deepEqual(s.waiting.filter((x) => !["item", "joined"].includes(x.kind)), [], `${where}: not signed`);
      const r = t.chars?.[id];
      if (!r?.blocks.length) continue;
      assert.equal(r.unfit, undefined, where);
      const file = records.fileFields(t, id);
      assert.ok(file, `${where}: no file`);
      const read = await records.judge({ ...file, sheet: structuredClone(sheets[id]), born: { level: r.start.level, how: "typed", by: "self" }, edits: [] });
      assert.deepEqual([read.verdict, read.consistent, read.problems], ["signed-here", true, []], where);
      tally.blocks = Math.max(tally.blocks ?? 0, r.blocks.length);
    }
  }
}

test("random play: the record says what stands, no more and no less", async () => {
  const tally = {}, seeds = process.env.SEED ? [Number(process.env.SEED)] : Array.from({ length: SEQUENCES }, (_, i) => i + 1);
  for (const seed of seeds) await play(seed, tally);
  if (!process.env.SEED) for (const move of ["publish", "level", "give", "take", "rest", "leave", "undo", "redo", "rewind"]) assert.ok(tally[move] > 100, `${move} was played ${tally[move] ?? 0} times`);
  if (process.env.SEED === undefined) assert.ok(tally.blocks > 8, "some histories grew long");
});
