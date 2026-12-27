// Outside dice, stage O1a (docs/specs/outside-dice.md, Decisions 3 and 6, review points 4 and 6; #2233): the canary, over the real messages of a table server.
//
// No message to anyone, the DM included, holds the die the game set aside for a roll that was answered from outside; and no message to a player holds a DC, or the id of a creature
// the party does not know of. The die is made easy to tell apart: Pat's fighter swings a weapon that deals 4d1000, so the game's own four faces are four numbers that turn up nowhere
// else. Pat enters other faces. The same script is then played with Pat taking the game's dice instead, where those very numbers must be sent (they are the roll): that shows the
// numbers watched for are the game's faces, and that the search finds them when they are there.
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { watchShadow } from "../../rules/src/engine/shared.js";
import { unknown } from "../../rules/src/vision.js";
import { twinRun } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const DC = 37;
const turnOf = (id) => (w) => { for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id, "the turn"); };
// Does this text hold the number `n` as a number of its own (not as part of a longer one or of a word)?
const holds = (text, n) => new RegExp(`(?<![\\w.+-])${n}(?![\\w.])`).test(text);

function play(how) {
  let shadow = null;
  watchShadow((faces) => { shadow = [...faces]; });
  try {
    const res = twinRun({
      players: ["Pat", "Sam"],
      setup: (w) => {
        const s = w.state;
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        const lv = s.map.levels[0];
        for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
        s.map.walls = []; s.map.objects = [];
        s.map = structuredClone(s.map);                 // the map was changed by hand: a new object, so the views' memo of it is made again
        w.must({ type: "setting", key: "autoEngage", value: false });
        w.must({ type: "setting", key: "outsideDice", value: "players" });
        for (const [id, who] of [["fighter", "Pat"], ["wizard", "Sam"]]) { s.entities[id].owner = w.ids[who]; s.entities[id].ownerName = who; }
        w.must({ type: "place", actor: "fighter", to: { q: 0, r: 0 } });
        w.must({ type: "place", actor: "wizard", to: { q: -3, r: 0 } });
        s.entities.fighter.attacks.find((a) => a.id === "longsword").damage = "4d1000";
        w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Seen" });
        Object.assign(byName(w, "Seen"), { hp: 90000, maxHp: 90000, ac: -40 });
        w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -9, r: 0 }, name: "Lurker", hidden: true });      // outside the arena: it is put beside the fighter by hand once the fight is on, so it is not in it
        w.lurker = byName(w, "Lurker").id;
      },
      steps: [
        { by: "Pat", act: { type: "diceFrom", actor: "fighter", kinds: ["attack", "damage", "check"] } },
        { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
        (w) => { const o = w.state.entities[w.lurker]; o.pos = { q: -1, r: 1, z: 0 }; assert.ok(unknown(w.state, o) && !w.state.encounter.order.some((x) => x.id === o.id), "the party does not know of it"); },
        turnOf("fighter"),
        (w) => { w.before = Object.fromEntries(Object.keys(w.raw).map((k) => [k, w.raw[k].length])); },
        { by: "Pat", act: (w) => ({ type: "attack", actor: "fighter", attack: "longsword", target: byName(w, "Seen").id }) },
        { by: "Pat", act: (w) => ({ type: "roll", prompt: w.state.pending.n, faces: [15], from: "typed" }) },
        (w) => { w.q = structuredClone(w.state.pending.ask); w.shadow = [...shadow]; },
        // The others ask for their whole view while the question waits, so that what a view holds then is in the messages too.
        { by: "Sam", send: { t: "sync" } }, { by: "dm", send: { t: "sync" } }, { by: "Pat", send: { t: "sync" } },
        { by: "Pat", act: (w) => (how === "take" ? { type: "roll", prompt: w.state.pending.n, game: true } : { type: "roll", prompt: w.state.pending.n, faces: [1, 2, 3, 4], from: "typed" }) },
        // A check with a DC the DM keeps: Pat is asked for the d20, and answers.
        (w) => { w.beforeCheck = Object.fromEntries(Object.keys(w.raw).map((k) => [k, w.raw[k].length])); },
        { by: "dm", act: { type: "check", actor: "fighter", skill: "athletics", dc: DC } },
        (w) => { w.checkAsked = structuredClone(w.state.pending?.ask ?? null); },
        { by: "Pat", send: { t: "sync" } }, { by: "Sam", send: { t: "sync" } },
        { by: "Pat", act: (w) => ({ type: "roll", prompt: w.state.pending.n, faces: [12], from: "typed" }) },
        { by: "dm", send: { t: "history", limit: 200 } },
      ],
    }, () => {});
    return res.plain;
  } finally { watchShadow(null); }
}
const text = (world, who, from = 0) => world.streams[who].slice(from).map((m) => m.text).join("\n");

test("the canary: no message to anyone, the DM included, holds the die the game set aside for a roll answered from outside; none to a player holds the DC or a hidden creature's id", () => {
  const typed = play("typed"), taken = play("take"), w = typed.w;
  assert.deepEqual(w.q.parts, [{ n: 4, sides: 1000 }]);
  assert.deepEqual(w.shadow, taken.w.shadow, "the same table, the same die set aside");
  const everyone = ["dm", "Pat", "Sam"];
  // The faces to watch for: the game's own, where the number was sent to nobody before the roll and is not one Pat entered.
  const canaries = w.shadow.filter((f) => f > 4 && everyone.every((who) => !holds(text(typed, who, 0).split("\n").slice(0, w.before[who]).join("\n"), f)));
  assert.ok(canaries.length >= 2, `at least two of the game's faces are numbers seen nowhere before: ${JSON.stringify(w.shadow)}`);
  for (const who of everyone) for (const f of canaries) {
    assert.ok(!holds(text(typed, who), f), `${who} was sent ${f}, a face of the die the game set aside`);
    // The control: where Pat took the game's dice those faces are the roll. The DM and Pat are sent them; so is Sam, as a party creature's roll.
    assert.ok(holds(text(taken, who), f), `the control: ${who} is sent ${f} where the game's dice were taken`);
  }
  // What Pat entered is the roll everyone is sent, marked.
  const hurt = typed.raw.Sam.flatMap((m) => m.events ?? []).find((e) => e.type === "damage");
  assert.deepEqual(hurt.dice.map((d) => d.value), [1, 2, 3, 4]);
  assert.deepEqual(hurt.outside, { by: "player", from: "typed" });
  assert.deepEqual(taken.raw.Sam.flatMap((m) => m.events ?? []).find((e) => e.type === "damage").outside, { took: "player" });
  // The question the DM holds while it waits has no faces in it at all.
  const dmWhile = typed.raw.dm.filter((m) => m.state?.pending?.ask?.kind === "dice");
  assert.ok(dmWhile.length > 0, "the DM asked for a whole view while a question waited");
  for (const m of dmWhile) { const { sofar, ...q } = m.state.pending.ask; assert.ok(!/"faces"|"value"|"shadow"/.test(JSON.stringify(q)), "the question itself holds no face"); }
  // The DC: the DM set it and holds it; no player is sent it, in the question, a view or an event.
  assert.equal(w.checkAsked.rollKind, "check");
  assert.ok(typed.raw.Pat.slice(w.beforeCheck.Pat).some((m) => (m.events ?? []).some((e) => e.type === "diceAsked")), "Pat was asked for the check's d20");
  for (const who of ["Pat", "Sam"]) {
    // Everything but the creatures' own sheets, which hold DCs of their own (an Unarmed Strike's, a spell's): the events, the question in a view, and whatever else a view or a patch holds.
    const after = typed.raw[who].slice(w.beforeCheck[who]).map((m) => { const c = structuredClone(m); for (const x of [c.state, c.patch]) if (x) delete x.entities; return JSON.stringify(c); }).join("\n");
    assert.ok(after.includes('"diceAsked"') || who !== "Pat");
    assert.ok(!/"dc"/.test(after), `${who} is sent no DC: ${after.match(/.{80}"dc".{40}/)?.[0]}`);
    assert.ok(!holds(after, DC), `${who} is sent no ${DC}`);
    assert.ok(!/"success"/.test(after), `nor whether the check met it`);
    for (const m of typed.raw[who].slice(w.beforeCheck[who])) for (const e of Object.values(m.state?.entities ?? m.patch?.entities ?? {})) assert.ok(!holds(JSON.stringify(e ?? null), DC), `${who}: no sheet holds ${DC}`);
  }
  assert.ok(holds(text(typed, "dm", w.beforeCheck.dm), DC), "the DM, who set it, has it");
  // The creature the DM hid beside the fighter: no player is sent its id or its name, in a question, in what came before a question, or anywhere.
  for (const who of ["Pat", "Sam"]) {
    const t = text(typed, who), at = Math.max(t.indexOf(`"${w.lurker}"`), t.indexOf("Lurker"));
    assert.ok(at < 0, `${who} is told nothing of the hidden creature: ${t.slice(Math.max(0, at - 300), at + 80)}`);
  }
  assert.ok(text(typed, "dm").includes(`"${w.lurker}"`), "the DM is");
  assert.ok(unknown(w.state, w.state.entities[w.lurker]), "and it is still unknown to the party at the end");
});

// The canary with a target the party does not know of first in line (the re-review of #2233): Sam's wizard, who rolls damage himself, has Storm of Vengeance at its third turn, and
// the DM names for its bolts a creature the DM hid and then a goblin the party sees. The roll is shared by both (ten d6, rolled once). Nobody may be dealt the game's own roll before
// Sam has answered: no message to anyone, the DM included, may hold those faces as a roll's dice, while the question waits or after, and both creatures take the faces entered. The
// control: where Sam takes the game's dice, those faces are the roll and are sent.
function bolts(how) {
  let shadow = null;
  watchShadow((faces) => { shadow = [...faces]; });
  try {
    const res = twinRun({
      players: ["Pat", "Sam"],
      setup: (w) => {
        const s = w.state;
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        const lv = s.map.levels[0];
        for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
        s.map.walls = []; s.map.objects = [];
        s.map = structuredClone(s.map);
        w.must({ type: "setting", key: "autoEngage", value: false });
        w.must({ type: "setting", key: "outsideDice", value: "players" });
        for (const [id, who] of [["fighter", "Pat"], ["wizard", "Sam"]]) { s.entities[id].owner = w.ids[who]; s.entities[id].ownerName = who; }
        for (const id of ["rogue", "cleric"]) delete s.entities[id];
        w.must({ type: "place", actor: "fighter", to: { q: -3, r: 0 } });
        w.must({ type: "place", actor: "wizard", to: { q: 0, r: 0 } });
        Object.assign(s.entities.wizard, { slots: { 9: 1 }, slotsMax: { 9: 1 } });
        s.entities.wizard.spells.push("storm-of-vengeance");
        w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 4, r: 0 }, name: "Seen" });
        const all = (n) => ({ str: n, dex: n, con: n, int: n, wis: n, cha: n });
        for (const e of Object.values(s.entities)) { e.hp = e.maxHp = 900; e.saveBonus = all(-50); }
        s.entities.wizard.saveBonus = all(50);          // the caster keeps Concentration
        w.seen = byName(w, "Seen").id;
      },
      steps: [
        { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 } },
        turnOf("wizard"),
        { by: "dm", act: { type: "cast", actor: "wizard", spell: "storm-of-vengeance", slot: 9, hex: { q: 0, r: 0 } } },
        (w) => {
          const s = w.state, fx = () => s.effects.find((x) => x.spell === "storm-of-vengeance");
          // The hidden creature comes once the cloud is up (a cast shows whom it catches), and is put under it by hand: it is not in the fight.
          w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -9, r: 0 }, name: "Lurker", hidden: true });
          const o = byName(w, "Lurker");
          Object.assign(o, { pos: { q: 6, r: 0, z: 0 }, hp: 900, maxHp: 900, saveBonus: { str: -50, dex: -50, con: -50, int: -50, wis: -50, cha: -50 } });
          w.lurker = o.id;
          for (let i = 0; i < 200 && fx().zone.turn < 3; i++) w.must({ type: "endTurn", actor: current(s) });
          assert.equal(fx().zone.turn, 3); assert.equal(current(s), "wizard");
          assert.ok(unknown(s, o), "the party does not know of the hidden creature");
          w.fx = fx().id;
        },
        { by: "Sam", act: { type: "diceFrom", actor: "wizard", kinds: ["damage"] } },
        { by: "dm", act: (w) => ({ type: "again", actor: "wizard", effect: w.fx, targets: [w.lurker, w.seen] }) },
        (w) => { w.q = structuredClone(w.state.pending.ask); w.shadow = [...shadow]; },
        { by: "dm", send: { t: "sync" } }, { by: "Sam", send: { t: "sync" } }, { by: "Pat", send: { t: "sync" } },
        { by: "Sam", act: (w) => (how === "take" ? { type: "roll", prompt: w.state.pending.n, game: true } : { type: "roll", prompt: w.state.pending.n, faces: w.shadow.map((v) => (v % 6) + 1), from: "typed" }) },
        { by: "dm", send: { t: "history", limit: 200 } },
      ],
    }, () => {});
    return res.plain;
  } finally { watchShadow(null); }
}

test("the canary, a hidden target first: the game's own faces of a shared roll reach nobody, the DM included, and both targets take the faces entered", () => {
  const typed = bolts("typed"), taken = bolts("take"), w = typed.w;
  assert.deepEqual(w.q.parts, [{ n: 10, sides: 6 }]);
  assert.ok(!w.q.sofar.some((e) => e.type === "damage" || e.id === w.lurker || e.target === w.lurker), `nobody is dealt the roll before the answer, and the hidden creature has not been reached: ${JSON.stringify(w.q.sofar.map((e) => e.type))}`);
  assert.deepEqual(w.shadow, taken.w.shadow);
  const entered = w.shadow.map((v) => (v % 6) + 1), dice = (faces) => JSON.stringify(faces.map((value) => ({ sides: 6, value })));
  for (const who of ["dm", "Pat", "Sam"]) {
    assert.ok(!text(typed, who).includes(dice(w.shadow)), `${who} was sent the game's own faces of the roll`);
    assert.ok(!/"shadow"/.test(text(typed, who)));
  }
  // The control: taken, the game's faces are the roll, and are sent (to the DM for both creatures, to the players for the one they see).
  for (const who of ["dm", "Pat", "Sam"]) assert.ok(text(taken, who).includes(dice(w.shadow)), `the control: ${who} is sent them where the game's dice were taken`);
  // One roll, one result: both creatures are dealt the faces entered, the one the party knows of first.
  const hurt = typed.raw.dm.flatMap((m) => m.events ?? []).filter((e) => e.type === "damage" && [w.lurker, w.seen].includes(e.target)).slice(-2);
  assert.deepEqual(hurt.map((e) => e.target), [w.seen, w.lurker]);
  for (const e of hurt) assert.deepEqual(e.dice.map((d) => d.value), entered);
  for (const who of ["Pat", "Sam"]) {
    const t = text(typed, who);
    assert.ok(!t.includes(`"${w.lurker}"`) && !t.includes("Lurker"), `${who} is told nothing of the hidden creature`);
    assert.ok(t.includes(dice(entered)), `${who} is sent the roll entered, on the goblin they see`);
  }
  assert.ok(unknown(w.state, w.state.entities[w.lurker]));
});
