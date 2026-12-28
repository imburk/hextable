// Random play against a simple model of what truly stands (#2234): a few hundred sequences of XP published, levels, things and coins given and taken,
// rests, characters admitted, players leaving, the table read in again, undo, redo and rewind, through the table server. After every step what the
// record says (signed and not taken back, plus waiting), down to the figures of each `left`, is what the model says, and the file it would give out
// reads as true. A failure names its seed; SEED=n runs that one alone.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { PREGEN_SHEETS } from "../../rules/src/content/index.js";
import { createCharRecords } from "../src/chars.js";
import { loadIdentity } from "../src/identity.js";
import { createTables } from "../src/tables.js";

const dir = mkdtempSync(join(tmpdir(), "hextable-chr-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const identity = loadIdentity({ dir });
const SEQUENCES = 300, STEPS = 30;

// mulberry32: the same seed plays the same game.
const dice = (seed) => () => { let t = (seed += 0x6d2b79f5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// What a creature has, and what a `left` entry has to say of it, as the model reads them from the game itself.
const WORTH = { cp: 1, sp: 10, ep: 50, gp: 100, pp: 1000 };
const has = (e) => e && { level: e.sheet.level, xp: e.xp ?? 0, things: [...(e.sheet.items ?? []).map((x) => x.id), ...(e.gear ?? []).map((g) => `gear:${g}`)] };
const leaving = (level, xp, coins, kept) => `left level ${level}, ${xp} XP, ${coins} cp, kept [${[...kept].sort()}]`;
const figures = (e) => leaving(e.sheet.level, e.xp ?? 0, Object.entries(e.coins ?? {}).reduce((n, [k, v]) => n + WORTH[k] * v, 0), (e.sheet.items ?? []).map((x) => x.item));
const lost = (a, b) => { const rest = [...b]; return a.filter((x) => { const i = rest.indexOf(x); if (i < 0) return true; rest.splice(i, 1); return false; }); };
const word = (e) => (e.kind === "xp" ? `xp:${e.n}` : e.kind === "levelUp" ? `up:${e.to}` : e.kind === "item" ? `item:${e.why}` : e.kind === "left" ? leaving(e.level, e.xp, e.coins, e.kept) : e.kind);
const said = (entries) => entries.filter((e) => !["joined", "born", "revoked"].includes(e.kind)).map(word);

async function play(seed, tally) {
  const roll = dice(seed), pick = (n) => Math.floor(roll() * n);
  const fresh = () => createCharRecords({ identity, now: () => Date.parse("2026-12-27T10:00:00Z"), log: (l) => assert.fail(l) });
  let records = fresh(), tables = createTables({ seed: () => seed, key: () => null, records }), history = null, undoable = null;
  const client = () => {
    const raw = [], session = tables.connect({ send: (m) => { raw.push(m); if (m.t === "undoable") undoable = m; } });
    return { say: (m) => { raw.length = 0; session.receive(m); return !raw.some((x) => x.t === "error"); }, raw };
  };
  let dm = client();
  dm.say({ t: "host", name: "Dana" });
  const { code, token } = dm.raw.find((m) => m.t === "welcome");
  let t = tables.get(code), players = 0;
  const seated = new Map();                        // user id -> { client, token }: players who were admitted and are still at the table
  const join = () => {
    const p = client();
    assert.ok(p.say({ t: "join", code, name: `P${++players}` }));
    const { userId, token } = p.raw.find((m) => m.t === "welcome");
    assert.ok(dm.say({ t: "approve", userId, ok: true }));
    return { p, userId, token };
  };

  // The model: for each hero the entries that stand, the DM's undo and redo stacks of them, and the two pins.
  const heroes = ["fighter", "rogue"];
  let now = { fighter: [], rogue: [] }, undo = [], redo = [], pins = { fight: null, rest: null };
  const seen = new Set(), sheets = {};
  const copy = (m) => structuredClone(m);
  // What a player's leaving said is carried, with what the character has now: nothing takes it back. A character that is not there says nothing.
  const goTo = (target) => {
    const next = copy(target);
    for (const id of heroes) {
      next[id] ??= [];
      const e = t.state.entities[id];
      if (e) for (const x of now[id]) if (x.who !== undefined && !next[id].some((y) => y.who === x.who)) next[id].push({ w: figures(e), who: x.who });
    }
    now = next;
  };
  const act = (action) => {
    const before = Object.fromEntries(heroes.map((id) => [id, t.state.entities[id] && { ...has(t.state.entities[id]), left: figures(t.state.entities[id]) }]));
    const ids = new Set(Object.keys(t.state.entities));
    if (!dm.say({ t: "act", action })) return false;
    const old = copy(now);
    undo.push(old); redo = [];
    for (const id of heroes) {
      const b = before[id], a = has(t.state.entities[id]);
      if (b && !a) { if (seen.has(id)) now[id].push({ w: b.left }); continue; }
      if (!a || !b) continue;
      const gained = lost(a.things, b.things), gone = lost(b.things, a.things);
      if (a.level !== b.level || a.xp !== b.xp || gained.length || gone.length) seen.add(id);
      if (action.type === "conclusion" && a.xp > b.xp) now[id].push({ w: `xp:${a.xp - b.xp}` });
      if (a.level > b.level) now[id].push({ w: `up:${a.level}` });
      if (action.type === "give") now[id].push(...gained.map(() => ({ w: "item:dm" })), ...gone.map(() => ({ w: "item:taken" })));
    }
    for (const e of Object.values(t.state.entities)) {          // one just admitted (an id given again after an undo stands for a new one)
      if (action.type !== "admit" || e.kind !== "pc" || ids.has(e.id)) continue;
      if (!heroes.includes(e.id)) heroes.push(e.id);
      now[e.id] = [];
      seen.add(e.id);
    }
    if (action.type === "startEncounter") pins.fight = old;
    if (action.type === "rest") pins = { rest: copy(now), fight: null };
    return true;
  };
  act({ type: "setting", key: "level", value: { min: 1, max: 5 } });

  const hero = () => heroes[pick(heroes.length)];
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
      if (sheet.level === 3) sheet.subclass = sheet.class === "fighter" ? "champion" : "thief";
      return act({ type: "levelUp", actor: id, sheet });
    },
    give: () => act({ type: "give", actor: hero(), item: roll() < 0.5 ? "ring-of-protection" : "rope" }),
    take: () => {
      const id = hero(), e = t.state.entities[id];
      const held = [...(e?.sheet.items ?? []).map((x) => x.id), ...(e?.gear ?? []).filter((g) => g === "rope")];
      return held.length > 0 && act({ type: "give", actor: id, item: held[pick(held.length)], take: true });
    },
    coins: () => {
      const id = hero(), held = t.state.entities[id]?.coins?.gp ?? 0;
      return held && roll() < 0.4 ? act({ type: "give", actor: id, coins: { gp: 1 + pick(held) }, take: true }) : act({ type: "give", actor: id, coins: { gp: 1 + pick(50) } });
    },
    admit: () => {
      if (Object.values(t.state.entities).filter((e) => e.kind === "pc").length >= 8) return false;
      const { p, userId, token } = join();
      const sheet = { ...structuredClone(PREGEN_SHEETS[roll() < 0.5 ? "fighter" : "rogue"]), name: `Hero ${players}` };
      if (!p.say({ t: "act", action: { type: "offer", sheet } }) || !act({ type: "admit", user: userId, ack: true })) { p.say({ t: "leave" }); return false; }
      seated.set(userId, { client: p, token });
      return true;
    },
    // The table is saved and read in again by a new server: the records and the undo history come back with it.
    reload: () => {
      history = tables.exportHistory(code) ?? history;
      const file = JSON.stringify(t), kept = history && JSON.stringify(history), had = JSON.stringify(undoable);
      if (process.env.DBG) console.log("DBG", history?.seq, t.seq, history?.undos?.length, t.state.version, JSON.parse(file).state.rng);
      records = fresh();
      tables = createTables({ seed: () => seed, key: () => null, records, load: () => [JSON.parse(file)], loadHistory: () => kept && JSON.parse(kept) });
      t = tables.get(code);
      dm = client();
      assert.ok(dm.say({ t: "resume", code, token }));
      // It comes back whole or not at all: a saved history with a step that puts a key back as `undefined` is refused (history.js, `isStep`), which
      // leaves the records where they stand and nothing to undo.
      if (JSON.stringify(undoable) === had) tally.kept = (tally.kept ?? 0) + 1;
      else { assert.deepEqual([undoable.undo, undoable.redo, undoable.pins], [[], [], { fight: false, rest: false }]); undo = []; redo = []; pins = { fight: null, rest: null }; }
      for (const seat of seated.values()) { seat.client = client(); assert.ok(seat.client.say({ t: "resume", code, token: seat.token })); }
      return true;
    },
    rest: () => act({ type: "rest" }),
    time: () => act({ type: "advanceTime", minutes: 1 }),
    remove: () => roll() < 0.3 && act({ type: "remove", actor: hero() }),
    leave: () => {
      const id = hero(), e = t.state.entities[id];
      if (!e) return false;
      let p, who;
      if (!e.owner) {                               // a newcomer takes the free hero, and leaves
        const j = join();
        p = j.p; who = j.userId;
        assert.ok(p.say({ t: "act", action: { type: "claim", entity: id } }));
      } else if (seated.has(e.owner)) { p = seated.get(e.owner).client; who = e.owner; seated.delete(who); }
      else return false;
      const fig = figures(e);
      p.say({ t: "leave" });
      if (seen.has(id)) now[id].push({ w: fig, who });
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
  const weights = { fight: 8, publish: 10, level: 10, give: 9, take: 10, coins: 6, admit: 5, rest: 4, time: 4, remove: 3, leave: 6, reload: 3, undo: 28, redo: 12, rewind: 9 };
  const bag = Object.entries(weights).flatMap(([name, n]) => Array(n).fill(name));

  const trail = [];
  for (let step = 0; step < STEPS; step++) {
    const move = bag[pick(bag.length)];
    if (!moves[move]()) continue;
    trail.push(move);
    tally[move] = (tally[move] ?? 0) + 1;
    for (const id of heroes) {
      const where = `seed ${seed}, ${id}, after ${trail.join(" ")}`;
      const e = t.state.entities[id];
      if (e) sheets[id] = e.sheet;
      const s = records.standing(t, id);
      assert.deepEqual(said([...s.signed, ...s.waiting]), (now[id] ?? []).map((x) => x.w), where);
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
  if (!process.env.SEED) for (const move of ["publish", "level", "give", "take", "coins", "admit", "rest", "leave", "reload", "undo", "redo", "rewind"]) assert.ok(tally[move] > 100, `${move} was played ${tally[move] ?? 0} times`);
  if (process.env.SEED === undefined) assert.ok(tally.blocks > 8 && tally.kept > 100, `some histories grew long (${tally.blocks}) and most were read back (${tally.kept})`);
});
