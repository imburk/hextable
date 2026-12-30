// The table rule `weaponsInHand` (#1993; docs/specs/hands.md, Decision 2 and its build notes): set by the DM's `setting` action as every table rule is, off when absent,
// sent to players, and with words for both choices. What it does to an attack is in hands-attack.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, SETTINGS, SETTING_TEXT } from "../src/engine.js";
import { migrate } from "../src/migrate.js";
import { newGame } from "../src/scenario.js";
import { view } from "../src/view.js";
import { SETTING_FIELDS } from "../src/view-fields.js";
import { handsHeld, loadsBesideShield } from "../src/weapons.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };

test("weaponsInHand: off by default (absent), set by the DM alone, to 'off' or 'on' and nothing else; a refusal changes nothing", () => {
  const s = newGame(5);
  assert.deepEqual(SETTINGS.weaponsInHand, ["off", "on"], "the first is the default");
  assert.equal(s.settings.weaponsInHand, undefined, "a new game does not carry it");
  assert.equal(handsHeld(s), false);
  assert.equal(handsHeld(null), false, "no game: off");
  const was = JSON.stringify(s);
  for (const [action, ctx, re] of [
    [{ type: "setting", key: "weaponsInHand", value: "on" }, PAT, /Only the DM/],
    [{ type: "setting", key: "weaponsInHand", value: true }, DM, /That setting can be: off, on\./],
    [{ type: "setting", key: "weaponsInHand", value: "yes" }, DM, /That setting can be: off, on\./],
  ]) {
    const r = apply(s, action, ctx);
    assert.equal(r.ok, false);
    assert.match(r.error, re);
    assert.equal(JSON.stringify(s), was);
  }
  assert.ok(apply(s, { type: "setting", key: "weaponsInHand", value: "on" }, DM).ok);
  assert.equal(handsHeld(s), true);
  assert.ok(apply(s, { type: "setting", key: "weaponsInHand", value: "off" }, DM).ok);
  assert.equal(handsHeld(s), false);
});

test("weaponsInHand: sent to players, with words for each choice; a saved game without it stays off", () => {
  const s = newGame(5);
  assert.equal(SETTING_FIELDS.weaponsInHand, "sent");
  assert.ok(apply(s, { type: "setting", key: "weaponsInHand", value: "on" }, DM).ok);
  assert.equal(view(s, PAT).settings.weaponsInHand, "on");
  for (const v of SETTINGS.weaponsInHand) assert.ok(SETTING_TEXT.weaponsInHand[v].length > 40, `${v} has its words`);
  const old = newGame(5);
  const loaded = migrate(structuredClone(old));
  assert.equal(handsHeld(loaded), false, "nothing turns it on but the DM");
  assert.equal(loaded.settings.weaponsInHand, undefined);
});

test("loadBesideShield (#2002): off by default (absent), set by the DM alone, 'off' or 'on'; sent to players with words for each choice", () => {
  const s = newGame(5);
  assert.deepEqual(SETTINGS.loadBesideShield, ["off", "on"], "the first is the default");
  assert.equal(s.settings.loadBesideShield, undefined);
  assert.equal(loadsBesideShield(s), false);
  assert.equal(loadsBesideShield(null), false, "no game: off");
  const was = JSON.stringify(s);
  for (const [action, ctx, re] of [
    [{ type: "setting", key: "loadBesideShield", value: "on" }, PAT, /Only the DM/],
    [{ type: "setting", key: "loadBesideShield", value: true }, DM, /That setting can be: off, on\./],
  ]) {
    const r = apply(s, action, ctx);
    assert.equal(r.ok, false);
    assert.match(r.error, re);
    assert.equal(JSON.stringify(s), was);
  }
  assert.equal(SETTING_FIELDS.loadBesideShield, "sent");
  assert.ok(apply(s, { type: "setting", key: "loadBesideShield", value: "on" }, DM).ok);
  assert.equal(view(s, PAT).settings.loadBesideShield, "on");
  assert.equal(loadsBesideShield(s), true);
  for (const v of SETTINGS.loadBesideShield) assert.ok(SETTING_TEXT.loadBesideShield[v].length > 40, `${v} has its words`);
  assert.equal(migrate(structuredClone(newGame(5))).settings.loadBesideShield, undefined, "nothing turns it on but the DM");
});

test("moreHeroes (#2340): off by default (absent), a player's second claim is refused; on, it is taken; a hero somebody plays is refused either way; sent to players", () => {
  const s = newGame(5), SAM = { role: "player", userId: "sam" };
  const claim = (entity, ctx) => apply(s, { type: "claim", entity, user: ctx.userId, userName: ctx.userId }, ctx);
  const refused = (r, re, was) => { assert.equal(r.ok, false); assert.match(r.error, re); assert.equal(JSON.stringify(s), was, "a refusal changes nothing"); };
  const [a, b, c] = Object.values(s.entities).filter((e) => e.kind === "pc").map((e) => e.id);
  assert.deepEqual(SETTINGS.moreHeroes, ["off", "on"], "the first is the default");
  assert.equal(s.settings.moreHeroes, undefined, "a new game does not carry it");
  assert.equal(SETTING_FIELDS.moreHeroes, "sent");
  for (const v of SETTINGS.moreHeroes) assert.ok(SETTING_TEXT.moreHeroes[v].length > 40, `${v} has its words`);
  assert.ok(claim(a, PAT).ok);
  assert.ok(claim(b, SAM).ok);
  refused(claim(c, PAT), /You already have a character\./, JSON.stringify(s));
  refused(claim(b, PAT), /already taken/, JSON.stringify(s));
  refused(apply(s, { type: "setting", key: "moreHeroes", value: "on" }, PAT), /Only the DM/, JSON.stringify(s));
  assert.ok(apply(s, { type: "setting", key: "moreHeroes", value: "on" }, DM).ok);
  assert.equal(view(s, PAT).settings.moreHeroes, "on");
  refused(claim(b, PAT), /already taken/, JSON.stringify(s));
  refused(claim(a, PAT), /already taken/, JSON.stringify(s));
  refused(apply(s, { type: "claim", entity: c, user: "sam", userName: "sam" }, PAT), /only claim a character for yourself/, JSON.stringify(s));
  assert.ok(claim(c, PAT).ok, "a second hero nobody plays");
  assert.deepEqual([a, b, c].map((id) => s.entities[id].owner), ["pat", "sam", "pat"]);
  for (const id of [a, c]) assert.ok(view(s, PAT).entities[id].abil, `${id} is sent in full to its player`);
  assert.ok(apply(s, { type: "release", entity: c }, PAT).ok);
  assert.ok(apply(s, { type: "setting", key: "moreHeroes", value: "off" }, DM).ok);
  refused(claim(c, PAT), /You already have a character\./, JSON.stringify(s));
  assert.ok(apply(s, { type: "claim", entity: c, user: "pat", userName: "Pat" }, DM).ok, "the DM gives a second hero whatever the rule is");
});
