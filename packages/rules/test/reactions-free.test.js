// A Reaction spell through a feature's free cast (DEBT T127 (1), #1046). Helpers from reactions-prompts.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { aiStep } from "../src/ai.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { diff, snapshot } from "../src/patch.js";
import { migrate, VERSION } from "../src/migrate.js";
import { reactionsOf } from "../src/reactions.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents, viewPrompt } from "../src/view.js";
import { lintPack } from "../src/content/schema.js";

const PACK = { id: "t", name: "T", license: "CC-BY-4.0", attribution: "t" };
const lintEntry = (kind, e) => lintPack({ pack: PACK, [kind === "spell" ? "spells" : "monsters"]: [e] });

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" }, KIM = { role: "player", userId: "kim" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false); if (re) assert.match(r.error, re); };

// The wizard (Pat's), the fighter (Kim's) and one goblin beside the wizard.
function field(seed = 7) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (!["wizard", "fighter", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.wizard.spells.push("shield");
  ok(apply(s, { type: "claim", entity: "wizard", user: "pat", userName: "Pat" }, PAT));
  s.entities.wizard.reactions = { shield: "never" };   // these tests are about other reactions: the default for a claimed wizard is now to ask (reactions.js, dfltPlayer)
  ok(apply(s, { type: "claim", entity: "fighter", user: "kim", userName: "Kim" }, KIM));
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -3, r: 0 } }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  return s;
}
// A hostile spellcaster the DM runs: a copy of the wizard on the other side.
function foeWizard(s, at = { q: 3, r: 0, z: 0 }, extra = {}) {
  const foe = s.entities.foe = structuredClone(s.entities.wizard);
  delete foe.owner; delete foe.reactions;
  Object.assign(foe, { id: "foe", name: "Foe", side: "foe", kind: "npc", pos: at, reactionUsed: false, ...extra });
  return foe;
}
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 20 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const swing = (s, target = "wizard") => { s.encounter.budget.action = 1; return apply(s, { type: "act", actor: "m1", action: "scimitar", target }, DM); };
const scimitar = (s) => s.entities.m1.actions.find((a) => a.id === "scimitar").effects[0];
const set = (s, actor, x, ctx = DM) => ok(apply(s, { type: "reactions", actor, set: x }, ctx));
const react = (s, x, ctx = PAT) => apply(s, { type: "react", prompt: s.pending?.n, ...x }, ctx);
// The game without what differs only in how it got there: the instructions, the record, the count of questions.
const game = (s) => { const c = structuredClone({ ...s, timeline: null, asked: null }); for (const e of Object.values(c.entities)) delete e.reactions; return JSON.stringify(c); };


const TIEFLING = (extra = {}) => ({ id: "species-infernal-hellish-rebuke", name: "Hellish Rebuke", uses: { max: 1, recharge: "long" }, freeCast: { spells: ["hellish-rebuke"], ...extra } });
// The wizard holds Hellish Rebuke only through the feature (`held`) or also knows it, with two level 1 slots and a level 2 one.
function table(w, { held = true, extra = {}, uses = 1 } = {}) {
  const s = field();
  const wz = s.entities.wizard;
  wz.feats = [...(wz.feats ?? []), TIEFLING(extra)];
  wz.uses = { ...(wz.uses ?? {}), "species-infernal-hellish-rebuke": uses };
  if (!held) wz.spells.push("hellish-rebuke");
  wz.slots = { 1: 2, 2: 1 };
  set(s, "wizard", { "hellish-rebuke": w }, PAT);
  scimitar(s).bonus = 40;
  fight(s); turnOf(s, "m1");
  return s;
}
const fires = (r) => r.events.filter((e) => e.type === "reaction" && e.reaction === "hellish-rebuke");

test("a Reaction spell held only through a feature's free cast is a reaction, and is cast with no slot", () => {
  const s = table("always");
  const rx = reactionsOf(s.entities.wizard).find((x) => x.id === "hellish-rebuke");
  assert.ok(rx, "listed");
  assert.equal(rx.dflt, "never");
  const r = ok(swing(s));
  assert.equal(fires(r).length, 1);
  assert.deepEqual(s.entities.wizard.slots, { 1: 2, 2: 1 }, "no slot spent");
  assert.equal(s.entities.wizard.uses["species-infernal-hellish-rebuke"], 0);
  assert.equal(s.entities.wizard.reactionUsed, true);
  assert.equal(r.events.find((e) => e.type === "cast" && e.spell === "hellish-rebuke").slot, undefined, "at the spell's own level");
  assert.ok(r.events.some((e) => e.type === "damage" && e.target === "m1" && e.dtype === "fire"));
});

test("with the use spent, the free cast is gone: the spell is not cast, and a held-only spell is not offered", () => {
  const s = table("always", { uses: 0 });
  s.entities.wizard.slots = {};
  assert.equal(fires(ok(swing(s))).length, 0);
  const k = table("always", { held: false, uses: 0 });
  ok(swing(k));
  assert.equal(k.entities.wizard.slots[1], 1, "a known spell is cast with a slot instead");
});

test("`freeCast.level`: the free cast is as from that slot, 3d10 at level 2", () => {
  const s = table("always", { extra: { level: 2 } });
  const r = ok(swing(s));
  assert.deepEqual(s.entities.wizard.slots, { 1: 2, 2: 1 });
  assert.equal(r.events.find((e) => e.type === "cast" && e.spell === "hellish-rebuke").slot, 2);
  assert.equal(r.events.find((e) => e.type === "damage" && e.target === "m1" && e.dtype === "fire").dice.length, 3);
});

test("asked: the free use is offered first beside the slots, and a slot can still be chosen", () => {
  const s = table("ask", { held: false });
  ok(swing(s));
  const q = view(s, PAT).prompt;
  assert.deepEqual(q.options[0].slots, [0, 1, 2]);
  no(react(s, { take: "hellish-rebuke", slot: 3 }), /free use/);
  ok(react(s, { take: "hellish-rebuke", slot: 1 }));
  assert.equal(s.entities.wizard.slots[1], 1);
  assert.equal(s.entities.wizard.uses["species-infernal-hellish-rebuke"], 1, "the use is kept when a slot pays");
  const f = table("ask");
  ok(swing(f));
  ok(react(f, { take: "hellish-rebuke", slot: 0 }));
  assert.equal(f.entities.wizard.uses["species-infernal-hellish-rebuke"], 0);
  assert.deepEqual(f.entities.wizard.slots, { 1: 2, 2: 1 });
});

test("an ordinary slot-only reaction is never answered with slot 0, and the free use needs a use left", () => {
  const s = rebukeSlotOnly();
  ok(swing(s));
  no(react(s, { take: "hellish-rebuke", slot: 0 }), /level 1, 2 slot/);
  const u = table("ask", { uses: 0 });
  ok(swing(u));
  assert.deepEqual(view(u, PAT).prompt.options[0].slots, [1, 2], "no use left: only the slots");
});
function rebukeSlotOnly() {
  const s = field();
  s.entities.wizard.spells.push("hellish-rebuke");
  s.entities.wizard.slots = { 1: 2, 2: 1 };
  set(s, "wizard", { "hellish-rebuke": "ask" }, PAT);
  scimitar(s).bonus = 40;
  fight(s); turnOf(s, "m1");
  return s;
}

test("the free use is not barred by the turn's one slot spell", () => {
  const s = table("always");
  s.encounter.flags["slot:wizard"] = true;
  assert.equal(fires(ok(swing(s))).length, 1);
});

test("Shield through a free cast, with a hit trigger", () => {
  const s = field();
  const wz = s.entities.wizard;
  wz.spells = wz.spells.filter((x) => x !== "shield");
  wz.feats = [...(wz.feats ?? []), { id: "f-shield", name: "Shield", uses: { max: 1, recharge: "long" }, freeCast: { spells: ["shield"] } }];
  wz.uses = { ...(wz.uses ?? {}), "f-shield": 1 };
  wz.slots = {};
  set(s, "wizard", { shield: "always" }, PAT);
  scimitar(s).bonus = 40;
  fight(s); turnOf(s, "m1");
  const r = ok(swing(s));
  assert.ok(r.events.some((e) => e.type === "reaction" && e.reaction === "shield"));
  assert.equal(wz.uses["f-shield"], 0);
});
