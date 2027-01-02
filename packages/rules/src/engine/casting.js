// Casting (engine.js): the cast action, Metamagic, Counterspell and other spells that answer a
// spell, teleport destinations, and ending a lasting effect.
import { gridOf, col, key, parse } from '../grid.js';
import { CONTENT, SPELLS } from '../content/index.js';
import { BRANCHES, CHOICES } from '../content/schema.js';
import { areaAt, begin, chargeDice, durationAt, laterOf, rangeAt, run, scaleSteps, sharedRolls, targetCount, walk as walkSteps, WORK, WorkLimit } from '../effects.js';
import { breakConcentration, castBar, durationMinutes, effectsOf, actsParts, endActs, endEffect, endPart, glyphKnown, endWards, LEAVING, ON, retimed, savedBy, barBy, startEffect, thisTurn, turnKey, useUp } from '../durations.js';
import { bandOf, disperse, entered, FISSURES, fissureBand, gasReaches, holds, LIGHTS, namedFissures, rolls, shiftZone, snapshot, spaceOf, unsentFloors, unsentFloorsText, wallWay, waveHit, zonesOf } from '../zones.js';
import { globesOf, inGlobe, rangedBarred, silentAt, windGauges } from '../terrain.js';
import { apart, apartAt, footprint, FT, gap, ground, hasColumn, landing, overlapAt, ROLL_CLIMB, ROLL_JUMP, rollOnto, sizeOf, surfaces, under, unseenAt, unseenCreature } from '../space.js';
import { canSee, hiddenFrom, inSight, lightAt } from '../sight.js';
import { materialsFor, spendMaterials } from '../materials.js';
import { knownAs, objectKnown, seenName, sightRule, tileSent, unknown } from '../vision.js';
import { canReact, instruction, reactionsOf } from '../reactions.js';
import { able, ask, BOND_MAX, castAbilOf, control, current, ent, ownerOf, clear, fail, mountOf, riderOf, RuleError, featOf, ft, hostile, inFight, living, magicBar, mod, need, roomForCompanions, spellStats, tellDM, turnBudget, unblocked, up, wallWords } from './shared.js';
import { aloft, carry, carryPlan, sentAt, sentFor, sentLanding, sentMap, offSent, standsSent, leftOutText, edgeSpot, lowFloorNote, seenBody, objectName, standingOn, targetable, armourRefusal, aimArea, aimObject, aimWall, areaHexes, below, feetLeft, creatureType, creatures, objectActor, layLine, lineGuarded, lineWay, lookAround, objectShown, isPile, panelCells, panelCuts, shellRefusal, shellSeen, fitsOn, placeCreature, reveal, roomAt, showPlace, summonCaster, unhide } from './world.js';
import { barriers, crosses, objectBlocks, objectDef, objectSegment, WALL_KINDS } from '../walls.js';
import { lintMap, MAP_LIMITS, trench } from '../map.js';
import { boundEffect, oneRevivalNote, resistFailure, savingThrow, settle, slotsFor, spellOffer } from './rolls.js';
import { timePasses } from './travel.js';
import { beastWhy, castReaction, CORPSE, checkEnd, confusedOnly, fall, HOOKS, KIT, counterWindow, levitateShift, levitateWhy, seesFor, damage, igniteTouched, wardCheck, castFight, engage, oneOf, reactAgainst, resolve, startEncounter, strikesFirst, strikeStart, summonCount, summonMade, thenFight } from './resolve.js';
import { roll, ROLL_MOST } from '../rng.js';
import { srcOf } from '../homebrew.js';
import { glyphStep, inscribe, planGlyph } from './glyphs.js';
import { dominate } from './companionsteps.js';
import { layPortal, planPortal } from './crossing.js';
import { againLamps, hangLamps, planLamps } from './lamps.js';
import { planFar, recall } from './teleports.js';
import { baked, isWeapon, weaponsFor } from '../imbue.js';
import { attackRefusal } from '../weapons.js';
import { incapacitatedBy, pryBarred, speedOf, untrainedGear } from '../modifiers.js';

// A lasting effect ended, and had marked a creature with `afterEnd` steps (Haste: Incapacitated and no Speed until the end of its next turn): they are run on it now, by the effect's source, as an effect of their own
// (the spell's name), if the creature is still alive (durations.js `endEffect`). In a fight those steps end at the end of its turn (`ends: turnEnd`); out of one there are no turns, and they last a round of the clock (6 seconds).
// `atStart`: the effect ran out as this creature's turn began, and that turn is its next turn: its parts are not made "in" that turn (`born`), so the turn's end ends them.
ON.after = (s, ev, fx, mark, atStart) => {
  const t = s.entities[mark.target];
  if (!t || t.dead || LEAVING.has(t.id)) return;
  const steps = structuredClone(mark.steps), fight = !!s.encounter && inFight(s, t.id);
  let nfx;
  if (fight) nfx = boundEffect(s, fx.name, fx.source, steps, fx.spell);
  else {
    for (const st of steps) delete st.ends;
    nfx = startEffect(s, { name: fx.name, spell: fx.spell, source: fx.source, conc: false, duration: '1 round' });
  }
  if (!nfx) return;
  const floor = s.stack?.length ?? 0;
  begin(s, { steps, actor: s.entities[fx.source] ? fx.source : t.id, targets: [t.id], src: { name: fx.name, ...(fx.spell ? { spell: fx.spell, magic: true } : {}), fx: nfx.id } });
  run(s, ev, KIT, floor);
  if (!effectsOf(s).includes(nfx)) return;
  if (!nfx.parts.length) { s.effects = effectsOf(s).filter((x) => x !== nfx); return; }
  if (atStart && fight) for (const p of nfx.parts) delete p.born;
  ev.push({ type: 'effectStart', fx: nfx.id, name: nfx.name, source: nfx.source, conc: false, lasts: fight ? 'until its parts end' : nfx.lasts, targets: [t.id] });
};

// A creature barred from casting (a `noCast` part: Befuddlement) is due its repeated save (durations.js `tick`, as the world's clock passes): rolled as a spell's repeated save is (a spell's, so magical), told as a `save` event.
// True when it passed.
ON.noCast = (s, ev, fx, p, t) => {
  const { used, ...sv } = savingThrow(s, t, p.noCast.save, p.noCast.dc, null, null, null, null, ev, null, true);
  const saved = { type: 'save', id: t.id, abil: p.noCast.save, dc: p.noCast.dc, ...sv, against: fx.name, ...savedBy(s, { source: barBy(fx, p) }) };      // `fx.source` is the barred creature (effects.js `noCast`): the bar's own `by` names whose DC it is (DEBT T344 (2))
  ev.push(saved);
  useUp(s, ev, used ?? []);
  resistFailure(s, t, sv, { matters: true }, ev, saved);          // Legendary Resistance: keeping the bar is what the failure would cost it
  return sv.success === true;
};

// A casting time longer than a turn (a spell's `time`: the SRD's "1 minute", "1 hour"...), in minutes. A ritual's extra 10 minutes (`cast { ritual: true }`, RITUAL_MINUTES) is added to it at the cast.
export const RITUAL_MINUTES = 10;
export const CAST_MINUTES = { minute: 1, '10 minutes': 10, hour: 60, '8 hours': 480, '12 hours': 720, '24 hours': 1440 };

// ---------- Wall of Stone (docs/specs/rules-expansion.md, "Build notes: manual spells C2, Wall of Stone") ----------
// A wall step's panels: 10 feet long and 6 inches thick (180 Hit Points), or, with `thick: false`, 20 feet long and 3 inches thick (90). Each has AC 15 (SRD: 30 Hit Points per inch).
export const PANEL = { thick: { feet: 10, hp: 180 }, thin: { feet: 20, hp: 90 }, ac: 15 };
const isPoint = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && p.every((n) => Math.abs(n) < 1e6);
const near = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= 0.25;
const side = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
// The shortcut for a straight wall: `most` panels end to end along one line through the centre of the space `hex`, running toward the space `toward` (absent, across the line from the caster).
export function layPanels(s, e, feet, most, hex, toward) {
  const G = gridOf(s.map), isHex = (h) => h && Number.isInteger(h.q) && Number.isInteger(h.r);
  isHex(hex) || fail('Pick where the wall goes.');
  toward === undefined || isHex(toward) || fail('Name a space the wall runs toward.');
  const c = G.center(hex), from = G.center(e.pos);
  let dx, dy;
  if (toward !== undefined) { const t = G.center(toward); dx = t[0] - c[0]; dy = t[1] - c[1]; } else { dx = -(c[1] - from[1]); dy = c[0] - from[0]; }
  const len = Math.hypot(dx, dy);
  len > 0 || fail(toward !== undefined ? 'Name a space other than the one the wall is centred on.' : 'Pick a space other than the caster\'s own for the wall to be centred on.');
  const u = [dx / len, dy / len], total = most * feet, point = (i) => [Math.round((c[0] + u[0] * (i * feet - total / 2)) * 1000) / 1000, Math.round((c[1] + u[1] * (i * feet - total / 2)) * 1000) / 1000];
  return Array.from({ length: most }, (_, i) => ({ a: point(i), b: point(i + 1) }));
}
// What a Wall of Stone cast needs to be true, before anything is spent: { level, panels, thick, hp, cells (the cells its panels run through), side }.
// Refused (nothing changes): panels that are too many or too long, that do not touch, that cross one another, that reach farther than the range or off the map, a level the map does not have,
// a panel across a door or any object that stands on a line, or one in a hex a solid object fills. A panel may cross a map wall (merging with the stone is the DM's, and a secret door is a wall).
export function wallPlan(s, e, name, most, range, a, player = false) {
  !s.map.holding || fail(`${name} needs a battle map.`);
  const G = gridOf(s.map), thick = a.thick === undefined ? true : a.thick, kind = thick ? PANEL.thick : PANEL.thin, wantSide = a.side === undefined ? 'near' : a.side;
  typeof thick === 'boolean' || fail(`Say whether ${name} is the thick wall (true) or the thin one (false).`);
  wantSide === 'near' || wantSide === 'far' || fail(`Choose the near side or the far side of ${name} for a creature it cuts.`);
  const own = under(s.map, e.pos), levelId = a.level === undefined ? own?.level.id : a.level;
  const level = typeof levelId === 'string' && s.map.levels.find((l) => l.id === levelId);
  level || fail(`${name} has no such level.`);
  let panels;
  if (a.panels !== undefined) {
    a.hex === undefined && a.toward === undefined || fail(`Name the panels of ${name} or the place for a straight wall, not both.`);
    (Array.isArray(a.panels) && a.panels.length >= 1 && a.panels.length <= most) || fail(`${name} lays 1 to ${most} panels.`);
    a.panels.every((p) => p && typeof p === 'object' && isPoint(p.a) && isPoint(p.b)) || fail(`Each panel of ${name} is { a: [x, y], b: [x, y] } in feet.`);
    panels = a.panels.map((p) => ({ a: [p.a[0], p.a[1]], b: [p.b[0], p.b[1]] }));
  } else panels = layPanels(s, e, kind.feet, most, a.hex, a.toward);
  s.map.walls.length + panels.length <= MAP_LIMITS.walls || fail(`The map has no room for more walls.`);
  const centres = footprint(e, e.pos, G).map((h) => G.center(h));
  panels.forEach((p, i) => {
    Math.abs(Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]) - kind.feet) <= 0.5 || fail(`A panel of ${name} is ${kind.feet} feet long.`);
    for (const end of [p.a, p.b]) {
      Math.min(...centres.map((c) => Math.hypot(c[0] - end[0], c[1] - end[1]) - FT / 2)) <= range + 1e-9 || fail(`${name} reaches ${range} ft.`);
      level.tiles[col(G.cell(end[0], end[1]))] || fail(`${name} can't be raised there: that is off the map.`);
    }
    if (i > 0 && !panels.slice(0, i).some((q) => [q.a, q.b].some((x) => near(x, p.a) || near(x, p.b)))) fail(`Each panel of ${name} must touch an earlier one at an end.`);
    for (const q of panels.slice(0, i)) {
      if (!crosses(p.a, p.b, q.a, q.b)) continue;
      const shared = [[p.a, q.a], [p.a, q.b], [p.b, q.a], [p.b, q.b]].find(([x, y]) => near(x, y));
      // Meeting at an end is how a chain goes on; running over one another, or one ending in the middle of the other, is not.
      const away = shared && [(shared[0] === p.a ? p.b : p.a), (shared[1] === q.a ? q.b : q.a)].map((o, k) => [o[0] - shared[k][0], o[1] - shared[k][1]]);
      const turn = shared && !(Math.abs(away[0][0] * away[1][1] - away[0][1] * away[1][0]) < 1e-6 && away[0][0] * away[1][0] + away[0][1] * away[1][1] > 0);
      turn || fail(`The panels of ${name} may meet at their ends but may not cross or overlap.`);
    }
  });
  // A door (or anything else that stands on a line: a traced door is the same) and a hex a solid object fills are in the way. An undiscovered door stands as a wall and is not.
  // A player is refused only for an object the party knows of: a refusal for one in a place not yet shown would tell them it is there. The wall stands through such an object and the DM is told (`through`).
  const cells = panelCells(s.map, level.id, panels), inCells = new Set(cells.map(col)), aware = (o) => !player || (sightRule(s) === 'rooms' ? objectShown(s.map, o) : objectKnown(s, o)), through = [];
  for (const o of s.map.objects) {
    if (o.level !== level.id) continue;
    const seg = objectSegment(o, G), st = objectDef(o)?.states[o.state];
    const door = seg && !st?.hidden && panels.some((p) => crosses(p.a, p.b, seg[0], seg[1])), solid = !seg && objectBlocks(o, 'move') && inCells.has(col(o.at));
    // A player is refused for where the party knows the object to be (one pushed out of view stands, to them, where it was last seen), never for where it really is.
    const told = door || (!seg && objectBlocks(o, 'move') && inCells.has(col((player && aware(o) ? knownAs(s, o) : o).at)));
    if (!door && !solid && !told) continue;
    if (told && aware(o)) fail(door ? `${name} can't be raised through a door.` : `${name} can't be raised where something solid stands.`);
    if (door || solid) through.push(o.name ?? objectDef(o).name);
  }
  return { level: level.id, panels, thick, hp: kind.hp, cells, side: wantSide, through };
}

// The wall goes up (after the lasting effect exists, before the steps run): every panel is a map wall that carries the effect's id and its Hit Points; the creatures it cuts are pushed to a side
// (the caster's choice, falling back to the other when there is no room: the plan said "either side"); one with no room is told to the DM. The effect remembers the walls so that it can take them away.
function raiseWall(s, e, sp, fx, plan, ev) {
  const G = gridOf(s.map), note = (text) => ev.push({ type: 'manual', actor: e.id, name: sp.name, text, partial: true });
  // Who the party knows of is asked before the panels go up (a panel through a creature's space may hide it): the room over the ground a creature it knows of is pushed onto is read on the tiles
  // players are sent (`seenBody`, `overFor`; DEBT W113), since they see where it lands.
  const seen = new Map(living(s).map((t) => [t.id, seenBody(s, t)]));
  const ids = [], panels = [];
  plan.panels.forEach((p, i) => {
    const id = `${fx.id}-${i + 1}`;
    ids.push(id);
    panels.push({ id, level: plan.level, kind: 'wall', a: [...p.a], b: [...p.b], from: fx.id, hp: plan.hp, maxHp: plan.hp, ac: PANEL.ac });
  });
  // The wall list is replaced, never pushed to: `apply()` keeps the terrain (`map.walls`) by reference for its restore copy unless the action is in TERRAIN_ACTIONS (engine.js), so a panel pushed in place would
  // survive the restore when this cast stops to ask, and the answer's re-run would raise the panels again (the same ids twice; hitspells.js `strikeWall` does the same).
  s.map.walls = [...s.map.walls.filter((w) => w.from !== fx.id), ...panels];      // `filter`: the effect's own panels are never there twice, and apply-terrain.test.js pins this one line of the engine by its shape
  const problems = lintMap(s.map);
  if (problems.length) throw new Error(`Wall of Stone made a map that does not pass its own checks: ${problems[0]}`);
  fx.parts.push({ target: e.id, wall: { map: s.map.id, ids, kept: false } });
  const cut = (pos, t) => plan.panels.some((p) => panelCuts(s, plan.level, p, { ...t, pos }));
  const casterAt = G.center(e.pos), told = [], stuck = [];
  const zonesBefore = snapshot(s), moved = [];
  for (const t of living(s)) {
    const first = plan.panels.find((p) => panelCuts(s, plan.level, p, t));
    if (!first) continue;
    if (mountOf(s, t) || riderOf(s, t)) { told.push(t); continue; }
    const sign = Math.sign(side(first.a, first.b, casterAt)) || 1, from = G.center(t.pos);
    const tries = [plan.side === 'near' ? sign : -sign, plan.side === 'near' ? -sign : sign];
    let to = null, other = false;
    for (const [k, want] of tries.entries()) {
      for (let n = 1; n <= 4 && !to; n++) {
        const ring = G.range(t.pos, n).filter((h) => G.dist(h, t.pos) === n).sort((x, y) => Math.hypot(G.center(x)[0] - from[0], G.center(x)[1] - from[1]) - Math.hypot(G.center(y)[0] - from[0], G.center(y)[1] - from[1]) || x.q - y.q || x.r - y.r);
        for (const h of ring) {
          if (Math.sign(side(first.a, first.b, G.center(h))) !== want) continue;
          const spot = landing(s.map, { q: h.q, r: h.r }, t.pos.z);
          if (!spot || ground(s.map, spot)?.level.id !== plan.level || cut(spot, t)) continue;
          try {
            placeCreature(s, seen.get(t.id), spot, { ignore: (o) => o.id === t.id || !knownTo(s, e, o) });
            if (roomAt(s, seen.get(t.id), spot)) continue;
          } catch (err) { if (err instanceof RuleError) continue; throw err; }      // a probe of where it fits: geometry only, no die is rolled, so no dice refusal can be met here (#1418, T186 (1))
          to = spot; other = k === 1;
          break;
        }
      }
      if (to) break;
    }
    if (!to) { stuck.push(t); continue; }
    t.pos = { ...to };
    moved.push(t);
    ev.push({ type: 'moved', id: t.id, path: [{ ...to }], forced: true });
    lowFloorNote(s, seen.get(t.id), to, ev, sp.name);                   // the room of one the party knows of is read on what players are sent (`roomAt`, `overFor`; DEBT W112, W113)
    if (other) note(`${t.name} was pushed to the other side of the wall: there was no room on the side the caster chose.`);
  }
  // A creature the caster's side does not know of may now share a space with one that was pushed (the landing was chosen blind to it, so that where a seen creature lands tells nothing), or with
  // another such creature. Nobody is left in one space: the unknown one moves to the nearest free cell, one the party cannot see if there is any (nothing is told), else the nearest, and is found there.
  const seenByParty = (t, h) => {
    const at = { q: h.q, r: h.r, z: t.pos.z };
    return footprint(t, at, G).some((f) => tileSent(s, plan.level, f)) && living(s).some((p) => p.side === 'party' && !p.dead && canSee(s, p, spotOf(t, at)) !== 'no');
  };
  for (const u of living(s)) {
    if (knownTo(s, e, u) || !living(s).some((o) => o.id !== u.id && overlapAt(o, o.pos, u, u.pos, G))) continue;
    const free = [], own = under(s.map, u.pos)?.level.id, reach = Math.max(8, ...s.map.levels.flatMap((l) => Object.keys(l.tiles).map((k) => G.dist(u.pos, { q: +k.split(',')[0], r: +k.split(',')[1] }))));
    for (let n = 1; n <= reach; n++) {
      const ring = G.range(u.pos, n).filter((h) => G.dist(h, u.pos) === n).sort((x, y) => x.q - y.q || x.r - y.r);
      for (const h of ring) {
        const spot = landing(s.map, { q: h.q, r: h.r }, u.pos.z);
        if (!spot || ground(s.map, spot)?.level.id !== own || cut(spot, u)) continue;      // it stays on its own level
        try { placeCreature(s, seen.get(u.id) ?? u, spot, { ignore: (o) => o.id === u.id }); if (roomAt(s, seen.get(u.id) ?? u, spot)) continue; } catch (err) { if (err instanceof RuleError) continue; throw err; }      // geometry only, no die (#1418, T186 (1))
        free.push(spot);
      }
      if (free.some((spot) => !seenByParty(u, spot))) break;
    }
    const spot = free.find((x) => !seenByParty(u, x)) ?? free[0];
    if (!spot) { note(`${u.name} shares a space with another creature after ${sp.name} and the engine found no free space near it. The DM moves one of them.`); continue; }
    u.pos = { ...spot };
    ev.push({ type: 'moved', id: u.id, path: [{ ...spot }], forced: true });
    lowFloorNote(s, seen.get(u.id) ?? u, spot, ev, sp.name);
    if (seenByParty(u, spot)) { reveal(s, u, ev); unhide(s, u, ev, 'found'); note(`${u.name} was in the way of ${sp.name} and every free space on its level is in the party's sight, so it was moved there and is found.`); }
    else note(`${u.name} was in the way of ${sp.name} (cut by a panel, or where a pushed creature landed) and was moved to the nearest free space the party cannot see.`);
  }
  entered(s, ev, KIT, zonesBefore);                                  // pushed into a zone: it goes off
  if (moved.length) lookAround(s, ev, moved);
  else lookAround(s, ev);
  for (const t of stuck) note(`${t.name} is cut by ${sp.name} and has no room on either side to be pushed to, so the engine left it where it is. The DM decides what happens to it: if it is surrounded, it makes a Dexterity saving throw, and on a success uses its Reaction to move up to its Speed out of the enclosure.`);
  for (const t of told) note(`${t.name} is cut by ${sp.name} but is riding or being ridden, which the engine does not move. The DM pushes it to a side of the wall.`);
  for (const name of plan.through) note(`${sp.name}: a panel runs through ${name}, which the party does not know of (a refusal would have told them it is there). The DM decides what becomes of it.`);
  note(`${sp.name}: ${plan.panels.length} panel${plan.panels.length === 1 ? '' : 's'} of stone (AC ${PANEL.ac}, ${plan.hp} Hit Points each, Immune to Poison and Psychic damage) now stand on the map. They are 10 feet high and are not broken by the engine: the DM takes a destroyed panel off the map.`);
}

// ---------- teleportation ----------
// SRD Rules Glossary, Teleportation: the creature disappears and reappears elsewhere without
// moving through the space between, spends no movement and provokes no Opportunity Attack. If the
// destination is occupied it appears instead in the nearest unoccupied space of its choice; a spell
// may say otherwise (`blocked`, Dimension Door). The spell says whether the destination must be seen.
// Does `e` know `o` is there? A creature it cannot know of does not stop it choosing a space.
const knownTo = (s, e, o) => !hiddenFrom(o, e) && !(e.side === 'party' && (o.hidden || unknown(s, o)));
// Does `t` occupy this hex column at this height? Its footprint is in the column and its height range holds `z` (a bat 30 feet overhead is not in the space of a sphere on the ground).
const standsIn = (t, k, z, G) => footprint(t, t.pos, G).some((f) => col(f) === k) && t.pos.z <= z + 1e-9 && z < t.pos.z + Math.max(sizeOf(t).height, FT / 2);
// A creature-shaped stand-in at a position, for asking whether that space can be seen.
const spotOf = (e, pos) => ({ pos, size: e.size, cond: {}, side: e.side });
// ---------- what a player's aim may name and have judged (DEBT T188, #1416) ----------
// `sentAt` and `sentFor` (what a player's aim is held to) are in world.js, where `carryPlan` asks them too (DEBT W103); the shaped walls and a cloud's drift read `sentLanding` (DEBT W107, #1436).
// May a player name `want` as the space of a body that `placeCreature` (world.js) will put there (a summoned creature, a familiar called back)? The surface nearest the place named, and every tile the fit is
// judged by where the body would be put (the height named for one that flies, else that surface), are ones players are sent. Asked before `placeCreature` judges anything there; a place with no ground is not seen.
export function sentSpace(s, body, want, flies) {
  const near = landing(s.map, want), spot = flies && Number.isFinite(want.z) ? { q: want.q, r: want.r, z: want.z } : near;
  return !!near && sentAt(s, near) && sentFor(s, body, spot);
}
// Where Dispel Magic goes when its caster names a place (`hex`): a column of the map (`hex.z` asks for a height, else the surface nearest the caster), within range, one the caster has a clear line to.
// A player may name only a place the party has been shown (`sentAt`), and is told nothing about any other (as `teleportSpot`), not even whether there is ground there. A player's place is read on the tiles
// players are sent (`sentLanding`), and the line to it is judged on what they are sent (`sentMap` with its walls, DEBT W103 (4), #1432): a line blocked by what they are sent is refused in the words of
// any blocked line; one blocked only by what they are not sent (a wall, a floor or a door on ground the party has not made out) is no refusal, since that would tell the players something is there. Then
// the place is returned with `unreached` set: the cast goes, the dispel is run as if the line were clear (ending nothing, or ending only what it can see, would tell them too), and the DM alone is told.
function aimPoint(s, e, name, range, hex, player) {
  (hex && Number.isInteger(hex.q) && Number.isInteger(hex.r)) || fail(`Pick where ${name} reaches.`);
  const seen = player ? { ...s, map: sentMap(s, true) } : s;
  const at = Number.isFinite(hex.z) ? { q: hex.q, r: hex.r, z: hex.z } : landing(seen.map, hex, e.pos.z);
  if (player && !(at && sentAt(seen, at))) fail(`Pick a place the party has seen for ${name}.`);
  (at && hasColumn(s.map, at)) || fail("There's nothing there.");
  !e.cond?.blinded || fail(`${e.name} is Blinded and can't see that place.`);
  const G = gridOf(s.map), d = G.kind === 'square' ? Math.min(...footprint(e, e.pos, G).map((f) => gap(s, at, f))) : gap(s, at, e.pos);
  d * FT <= range || fail(`That is ${ft(d)} away. ${name} reaches ${range} ft.`);
  if (clear(s, e.pos, at)) return at;
  (player && inSight(seen.map, e.pos, at)) || fail(`${e.name} can't see that place from here.`);      // a clear line, as for an object: a Heavily Obscured place can still be named
  return { ...at, unreached: true };
}
// Where a teleport step takes `e` when its caster names `hex`: checked before anything is spent.
// `hex.z` asks for a height (in the air, say); otherwise the surface in that column nearest `e`.
// A player may name only a place the party has been shown (`sentFor`: every cell the creature would fill), and is told nothing about any other, not even whether something could stand there.
// With `told` (a list), a player's place is judged on the tiles players are sent alone (`sentMap`, DEBT W103 (5), #1432): the surface a tap is read at, the room the creature needs and its sight of the space
// are all asked of what players are sent, so a floor they are not sent in the space named over ground they are sent is no refusal. The creature arrives as named; where what players are not sent would
// have refused it (no room, a floor in its space, no sight of it), a sentence for the DM is put in `told` and the caller tells the DM alone, who settles where it ends up (as for a creature the party
// does not know of in the space, resolve.js `teleport`). A companion's commanded teleport (companions.js `commandSpot`) is judged the same way since #1436 (DEBT W105). Without `told` the guard is the
// older one: such a floor is refused in the neutral words (no caller is left that asks it so for a player).
export function teleportSpot(s, e0, step, hex, name, player = false, told = null) {
  // A rider teleports by its own size: it leaves its mount, which stays (stage C6b; SRD 5.2.1 34458-34461).
  const e = e0.riding ? { ...e0, riding: undefined } : e0;
  (hex && Number.isInteger(hex.q) && Number.isInteger(hex.r)) || fail(`Pick where ${name} takes ${e.name}.`);
  const seen = player && told ? { ...s, map: sentMap(s, true) } : s;      // with the walls players are sent: a wall on ground they are not sent neither blocks the sight `step.see` asks for nor the fit
  const to = Number.isFinite(hex.z) ? { q: hex.q, r: hex.r, z: hex.z } : landing(seen.map, hex, e.pos.z);
  if (player && !(to && sentFor(seen, e, to))) fail(`Pick a place the party has seen for ${name}.`);
  to || fail("There's nothing there to stand on.");
  key(to) !== key(e.pos) || fail(`${e.name} is already there.`);
  const d = gap(s, e.pos, to);
  d * FT <= step.teleport || fail(`That is ${ft(d)} away. ${name} reaches ${step.teleport} ft.`);
  const why = roomAt(seen, e, to);
  if (why) fail(why);
  if (step.see && canSee(seen, e, spotOf(e, to)) === 'no') fail(`${e.name} can't see that space.`);
  !living(s).some((o) => o.id !== e.id && overlapAt(o, o.pos, e, to, gridOf(s.map)) && knownTo(s, e, o)) || fail('That space is occupied.');
  if (seen !== s && (roomAt(s, e, to) || !sentFor(s, e, to) || (step.see && canSee(s, e, spotOf(e, to)) === 'no')))
    told.push(`${name}: ${e.name} arrives at the place named, where something the party has not made out (a floor or ground of another level) is in or about its space${step.see ? ' or in the way of its sight' : ''}. The engine put it there as named and, if it was in the air there, dropped it to the ground the party has made out, so that the players learn nothing; the DM settles where it ends up.`);
  else if (seen === s && told) lowFloorTold(s, e, to, told);
  // In the air on what players are sent: the arrival drops it to the surface players are sent under the place (`drop`, resolve.js `teleport`), not to whatever is under it on the real map, so a floor
  // they are not sent at the height named or under it neither holds it up nor breaks its fall (DEBT W103 (5)).
  if (seen !== s && !ground(seen.map, to)) { const sf = under(seen.map, to); if (sf && sf.z < to.z) return { ...to, drop: sf.z }; }
  return to;
}

// Where a `move` step with `dir: "chosen"` (Telekinesis) puts `t` when the caster names `hex`: checked before anything is spent. Ground only (a height
// above the ground there is the DM's "held aloft"), within the step's feet of where `t` stands and the spell's range of the caster, on the map, room for `t`, unoccupied.
// A player names a place the party has been shown (`sentFor`, by the size of `t`), asked before the ground there is looked at: its height is not told either.
// With `told` (a list), a player's place is judged on what players are sent alone, as a teleport's is (`teleportSpot`; DEBT W105, #1436): the ground a tap is read at (`sentMap` with its walls: the surface
// nearest the creature among those players are sent) and the room the creature needs. A floor players are not sent in the space named, over ground they are sent, is no refusal: the creature is put on
// the ground named, and where the real map would have refused it a sentence for the DM is put in `told`; the caller tells the DM alone, who settles where it ends up.
export function chosenSpot(s, e, t, sp, hex, range, player = false, told = null) {
  (hex && Number.isInteger(hex.q) && Number.isInteger(hex.r)) || fail(`Pick the space ${sp.name} moves ${t.name} to.`);
  const seen = player && told ? { ...s, map: sentMap(s, true) } : s;
  const to = landing(seen.map, hex, t.pos.z);
  if (player && !(to && sentFor(seen, t, to))) fail(`Pick a place the party has seen for ${sp.name}.`);
  to || fail("There's nothing there to stand on.");
  !Number.isFinite(hex.z) || Math.abs(hex.z - to.z) < 1e-9 || fail(`${sp.name} puts ${t.name} on the ground only.`);
  key(to) !== key(t.pos) || fail(`${t.name} is already there.`);
  const d = gap(s, t.pos, to);
  d * FT <= sp.chosen || fail(`That is ${ft(d)} from ${t.name}. ${sp.name} moves it ${sp.chosen} ft.`);
  const dc = gap(s, e.pos, to);
  dc * FT <= range || fail(`That is ${ft(dc)} away. ${sp.name} reaches ${range} ft.`);
  const why = roomAt(seen, t, to);
  if (why) fail(why);
  !living(s).some((o) => o.id !== t.id && overlapAt(o, o.pos, t, to, gridOf(s.map)) && knownTo(s, e, o)) || fail('That space is occupied.');
  if (seen !== s && (roomAt(s, t, to) || !sentFor(s, t, to)))
    told.push(`${sp.name}: ${t.name} is put on the ground named, where something the party has not made out (a floor or ground of another level) is in or about its space. The engine put it there as named so that the players learn nothing; the DM settles where it ends up.`);
  else if (seen === s && told) lowFloorTold(s, t, to, told);
  return to;
}
// The DM's own teleport or Telekinesis of a creature whose room over the ground is read on the tiles players are sent (a party creature, or one the party knows of: `overFor`, DEBT W111, W113): it goes
// under a floor lower than it that players are not sent, and the DM is told, as at the engine's own placements (`lowFloorNote`; the review of #1447). Its sentence goes in `told`, which the caller tells
// the DM alone with the action.
function lowFloorTold(s, t, to, told) {
  const note = [];
  lowFloorNote(s, t, to, note);
  for (const x of note) told.push(x.text);
}

// "a Humanoid", "a Beast or an Undead": the creature types a spell is limited to, in a sentence.
// What the DM is told of the creatures a lasting effect shields from a `pry` spell aimed at its caster (#1556).
const PRY_WORDS = { sense: 'sense its emotions or alignment', read: 'read its thoughts', locate: 'find where it is', learn: 'gather information about it', watch: 'observe it from afar', control: 'control its mind' };
const pryText = (name, pry, list) => `${name}: ${list.map((x) => `${x.name} (${x.by})`).join(', ')} ${list.length === 1 ? 'is' : 'are'} shielded from spells that ${PRY_WORDS[pry]}. The DM leaves ${list.length === 1 ? 'it' : 'them'} out of what ${name} tells the caster, and tells the caster nothing of the shield.`;
const typeWords = (types) => types.map((t) => `${/^[aeiou]/.test(t) ? 'an' : 'a'} ${t[0].toUpperCase()}${t.slice(1)}`).join(' or ');

// Targets of a spell that a reaction keeps from taking its damage (Shield against Magic Missile):
// one that has the blocking spell going already, or casts it now by its instruction (or its
// player's answer). Returns their ids.
// A spell that makes an attack roll or deals damage: what Sanctuary guards against (a spell that only gives a condition is not "a damaging spell").
const damaging = (def) => { let yes = false; walkSteps(def.effects, (st) => { if ('attack' in st || 'damage' in st) yes = true; }); return yes; };
function blockSpell(s, caster, spellId, targets, ev) {
  const out = [];
  for (const t of new Set(targets)) {
    const has = (r) => r.blocks?.includes(spellId);
    const going = effectsOf(s).some((fx) => fx.source === t.id && SPELLS[fx.spell]?.def.reaction?.blocks?.includes(spellId) && fx.parts.some((p) => !p.ended));
    if (going) { out.push(t.id); continue; }
    if (!canReact(t) || t.id === caster.id) continue;
    const r = reactionsOf(t).find((x) => x.kind === 'spell' && has(x) && instruction(t, x) !== 'never');
    const sp = r && SPELLS[r.id], slots = sp ? slotsFor(s, t, sp) : [];
    if (!slots.length) continue;
    let slot = slots[0];
    if (instruction(t, r) === 'ask') {
      const seen = seesFor(s, t, caster);
      const a = ask(s, t, { trigger: 'targeted', spell: spellId, ...(seen ? { by: caster.id } : {}) }, [spellOffer(r, slots)]);
      if (a === null) { tellDM(t, r, `${t.name} is targeted by ${SPELLS[spellId]?.name ?? 'a spell'}.`, ev); continue; }
      if (a.take !== r.id) continue;
      slot = a.slot ?? slot;
    }
    castReaction(s, t, sp, slot, 'targeted', caster.id, ev);
    out.push(t.id);
  }
  return out;
}

// What a refused choice says (a cast's, and a later action's: `choice` on the `again` action).
function chooseWords(pick, name) {
  // Wall of Fire's side (`zone.side`): which values there are depends on the wall's shape, so both are said.
  if (pick.of === 'side') return `Choose the side of ${name} that burns: "left" or "right" of a straight wall (looking along it from the space aimed at toward the space it runs toward; with no such space, left is the side away from the caster), "inside" or "outside" of a ring.`;
  if (pick.of === 'calm') return `Choose immunity (to Charmed and Frightened) or indifference for ${name}.`;
  if (pick.of === 'lightForm') return `Choose "lights" or "form" (the four combined into one glowing figure) for ${name}; leave it out for the lights.`;
  if (pick.of === 'colour') return `Choose the colour of ${name}'s light: ${CHOICES.colour.slice(0, -1).join(', ')} or ${CHOICES.colour.at(-1)} (leave it out for the caster's usual colour).`;
  return `Choose ${pick.of === 'condition' && pick.from ? `a condition (${pick.from.join(', ')})` : pick.of === 'damageType' ? 'a damage type' : pick.of === 'command' ? `a command (${CHOICES.command.join(', ')})` : pick.of === 'shape' ? `a shape (${(pick.from ?? CHOICES.shape).join(', ')})` : pick.of === 'resize' ? `enlarge or reduce` : pick.of === 'symbol' ? `an effect (${CHOICES.symbol.join(', ')})` : pick.of === 'beast' ? `a Beast of the SRD pack (its id, such as "wolf")` : pick.of === 'affliction' ? `an affliction to end (${(pick.from ?? CHOICES.affliction).join(', ')})` : `a${pick.of === 'ability' ? 'n' : ''} ${pick.of}`} for ${name}.`;
}
// Put the caster's choice where a spell's steps say "chosen".
function chooseIn(steps, of, value) {
  const visit = (list) => {
    // Bestow Curse, Greater Restoration: a step for another value is no part of this cast (`ifChoice`), and one that is keeps nothing of the key.
    if (of === 'curse' || of === 'affliction' || of === 'shape' || of === 'resize' || of === 'water' || of === 'condition' || of === 'calm') for (let i = list.length - 1; i >= 0; i--) { if (list[i].ifChoice !== undefined && !list[i].ifChoice.includes(value)) list.splice(i, 1); else { delete list[i].ifChoice; if (of === 'water') list[i].once = true; } }      // Control Water: what the choice kept is said once for the cast (effects.js `begin`)
    for (const st of list) {
    const m = st.modifier;
    if (m?.scope && of !== 'damageType') for (const k of ['skill', 'ability']) if (m.scope[k] === 'chosen' && (k === of || (of === 'curse' && k === 'ability'))) m.scope[k] = value;
    if (m?.types && of === 'damageType') m.types = m.types.map((t) => (t === 'chosen' ? value : t));
    if ('damage' in st && st.type === 'chosen' && of === 'damageType') st.type = value;
    if (st.imbue?.extraType === 'chosen' && of === 'damageType') st.imbue.extraType = value;
    if (Array.isArray(st.cure) && of === 'condition') st.cure = st.cure.map((c) => (c === 'chosen' ? value : c));
    if (st.command === 'chosen' && of === 'command') st.command = value;
    if (st.polymorph === 'chosen' && of === 'beast') st.polymorph = value;
    if (st.familiarity === 'chosen' && of === 'familiarity') st.familiarity = value;
    // The colour of an outline (#1358, Faerie Fire): the one choice a cast may leave out, and then the step names none (effects.js writes a named colour on the outlines; with none they keep the old default).
    if (st.objects?.outline?.colour === 'chosen' && of === 'colour') { if (value === undefined) delete st.objects.outline.colour; else st.objects.outline.colour = value; }
    for (const b of BRANCHES) if (st[b]) visit(st[b]);
  } };
  visit(steps);
}
// Of the creatures an area catches, those the caster picks (an area with `choose`): `ids`, or all
// of them if that is no more than it may pick.
function chosen(e, name, caught, ids, most) {
  if (ids === undefined) {
    caught.length <= most || fail(`${name} affects up to ${most} creatures of ${e.name}'s choice in the area. Pick them.`);
    return caught;
  }
  (Array.isArray(ids) && ids.length <= most && new Set(ids).size === ids.length) || fail(`${name} affects up to ${most} different creatures.`);
  return ids.map((id) => caught.find((t) => t.id === id) || fail(`That creature is not in the area of ${name}.`));
}

// ---------- Metamagic ----------
// The options a creature knows are its features that grant `metamagic: { id, cost, pool }`
// (Sorcerer; content/srd52/classes/sorcerer.js); `a.metamagic` names those used on this casting,
// paid for from the pool (Sorcery Points). One a spell, or more while a feature with
// `metamagicMax: { n, while }` is in its `while` feature's effect (Sorcery Incarnate during Innate
// Sorcery). What each does is the engine's, by its id; Empowered and Seeking are decided after a
// roll, which the engine does not offer, so they are refused here and the DM applies them.
const TRANSMUTE = ['acid', 'cold', 'fire', 'lightning', 'poison', 'thunder'];
const METAMAGIC = ['careful', 'distant', 'extended', 'heightened', 'quickened', 'subtle', 'transmuted', 'twinned'];
function metamagicFor(s, e, sp, a, slot) {
  const none = { list: [], names: [], has: {}, cost: 0 };
  (a.metamagic === undefined || (Array.isArray(a.metamagic) && a.metamagic.every((x) => typeof x === 'string'))) || fail('Name the Metamagic options used.');
  for (const k of ['careful', 'heightened', 'transmute']) if (a[k] !== undefined && !(a.metamagic ?? []).includes(k === 'transmute' ? 'transmuted' : k)) fail(`"${k}" goes with that Metamagic option.`);
  if (a.metamagic === undefined) return none;
  const ids = a.metamagic;
  (Array.isArray(ids) && ids.length > 0 && new Set(ids).size === ids.length) || fail('Name the Metamagic options used.');
  const known = (e.feats ?? []).filter((f) => f.metamagic);
  const opts = ids.map((id) => known.find((f) => f.metamagic.id === id)?.metamagic ?? fail(`${e.name} doesn't know that Metamagic option.`));
  for (const o of opts) METAMAGIC.includes(o.id) || fail(`${nice(o.id)} Spell is decided after a roll; the engine does not offer that, so the DM applies it.`);
  const extra = (e.feats ?? []).filter((f) => f.metamagicMax && effectsOf(s).some((fx) => fx.source === e.id && fx.feature === f.metamagicMax.while));
  const max = Math.max(1, ...extra.map((f) => f.metamagicMax.n));
  ids.length <= max || fail(max === 1 ? 'One Metamagic option a spell.' : `${max} Metamagic options a spell at most.`);
  const pool = opts[0].pool, cost = opts.reduce((n, o) => n + o.cost, 0);
  (e.uses[pool] ?? 0) >= cost || fail(`${e.name} has ${e.uses[pool] ?? 0} Sorcery Points; that costs ${cost}.`);
  const has = Object.fromEntries(ids.map((id) => [id, true]));
  const out = { list: ids, names: ids.map((id) => `${nice(id)} Spell`), has, cost, pool };
  let saves = false, types = [];
  walkSteps(sp.def.effects, (st) => { if ('save' in st) saves = true; if ('damage' in st) types.push(st.type); });
  if (has.careful) {
    (saves) || fail('Careful Spell is for a spell that calls for saving throws.');
    const n = Math.max(1, mod(e.abil.cha));
    (Array.isArray(a.careful) && a.careful.length >= 1 && a.careful.length <= n && new Set(a.careful).size === a.careful.length) || fail(`Careful Spell protects up to ${n} creature${n === 1 ? '' : 's'}: name them.`);
    a.careful.includes(e.id) && fail('Careful Spell protects other creatures, not the caster.');
  }
  if (has.heightened) { saves || fail('Heightened Spell is for a spell that calls for saving throws.'); typeof a.heightened === 'string' || fail('Name the target Heightened Spell picks.'); }
  if (has.quickened) sp.time === 'action' || fail('Quickened Spell is for a spell cast as an action.');
  if (has.distant) {
    const r = sp.def.range;
    out.range = r === 'touch' ? 30 : typeof r === 'number' && r >= 5 ? rangeAt(sp.def, e.level) * 2 : fail('Distant Spell is for a spell with a range of Touch or of 5 feet or more.');
  }
  if (has.extended) {
    const m = durationMinutes(durationAt(sp.def, slot));
    (m !== null && m >= 1) || fail('Extended Spell is for a spell that lasts 1 minute or longer.');
    const twice = Math.min(1440, m * 2);
    out.duration = twice % 60 === 0 ? `${twice / 60} hour${twice === 60 ? '' : 's'}` : `${twice} minutes`;
  }
  if (has.transmuted) {
    types.some((t) => TRANSMUTE.includes(t)) || fail('Transmuted Spell is for a spell that deals Acid, Cold, Fire, Lightning, Poison or Thunder damage.');
    (TRANSMUTE.includes(a.transmute) && !types.includes(a.transmute)) || fail(`Choose the damage type Transmuted Spell makes it: ${TRANSMUTE.filter((t) => !types.includes(t)).join(', ')}.`);
  }
  if (has.twinned) targetCount(sp.def, e.level, Math.max(slot, sp.level) + 1) > targetCount(sp.def, e.level, Math.max(slot, sp.level)) || fail('Twinned Spell is for a spell that targets another creature at a higher level.');
  return out;
}
const nice = (id) => id[0].toUpperCase() + id.slice(1);

// Repelling Blast (`repel: { spell, feet }`): `a.repel` is how far (5 or 10 feet, up to `feet`) each
// Large or smaller creature the spell hits with an attack roll is pushed straight away; left out, none.
function repelFor(e, sp, a) {
  if (a.repel === undefined) return 0;
  const f = (e.feats ?? []).find((x) => x.repel?.spell === sp.id) || fail(`${e.name} can't push anything with ${sp.name}.`);
  (Number.isInteger(a.repel) && a.repel > 0 && a.repel % 5 === 0 && a.repel <= f.repel.feet) || fail(`${f.name} pushes up to ${f.repel.feet} ft, in steps of 5.`);
  return a.repel;
}

// ---------- the Evoker (#232) ----------
// Empowered Evocation (`empowered: { school, list, ability }`): a spell of that school on that class's
// list adds the ability's modifier to one of its damage rolls. `a.empower` is false to go without, or
// which roll: for a spell with several damage steps the step (0 for the first), for rays or darts
// aimed at several targets the ray (0 for the first, in the order of `targets`). Left out, it is added
// where the spell makes one damage roll; where it makes several, the DM is told, as the player picks.
// Overchannel (`overchannel: { list, maxSlot, die }`): `a.overchannel: true` on a damaging spell of
// that list cast with a slot of level 1 to `maxSlot` deals its dice at their highest; uses since the
// last Long Rest are counted in `uses[feature id]`, and from the second the caster takes so many of
// `die` per slot level in Necrotic damage, one more each time, ignoring Resistance and Immunity.
// Returns { empower?, told?, overchannel? }, checked before anything is spent.
// A spell whose text gives dice of damage the engine does not roll (Wall of Fire, Delayed Blast Fireball).
const damageText = (def) => { const t = JSON.stringify(def); return /\b\d+d\d+\b/.test(t) && /\bdamage\b/i.test(t); };
function evokerFor(e, sp, a, slot, via, targets) {
  const out = {};
  (a.empower === undefined || a.empower === false || (Number.isInteger(a.empower) && a.empower >= 0 && a.empower < 20)) || fail('empower is false, or which damage roll it adds to (0 for the first).');
  (a.overchannel === undefined || a.overchannel === true) || fail('overchannel is true or left out.');
  const paths = [];
  walkSteps(sp.def.effects ?? [], (st, at) => { if ('damage' in st) paths.push(at); });
  const onList = (list) => (sp.def.classes ?? []).includes(list);
  const ef = (e.feats ?? []).find((f) => f.empowered);
  if (a.empower !== undefined && a.empower !== false) {
    ef || fail(`${e.name} has no feature that adds to a spell's damage roll.`);
    (sp.def.school === ef.empowered.school && onList(ef.empowered.list)) || fail(`${ef.name} is for ${nice(ef.empowered.list)} spells of the ${nice(ef.empowered.school)} school.`);
    paths.length || fail(`${sp.name} deals no damage for ${ef.name} to add to.`);
  }
  // A spell of the school whose damage the engine does not roll (Wall of Fire): the DM is told, as the player may add it.
  if (ef && a.empower !== false && sp.def.school === ef.empowered.school && onList(ef.empowered.list) && (paths.length ? sp.def.zone && !sp.def.zone.atCast : damageText(sp.def)) && mod(e.abil[ef.empowered.ability] ?? 10) > 0)
    out.told = `${ef.name}: ${e.name} may add ${mod(e.abil[ef.empowered.ability] ?? 10)} to one damage roll of ${sp.name}. The engine does not roll that damage as the spell is cast, so the DM adds it if the player wants.`;
  if (ef && a.empower !== false && sp.def.school === ef.empowered.school && onList(ef.empowered.list) && paths.length && !out.told) {
    const add = mod(e.abil[ef.empowered.ability] ?? 10), rays = !!sp.repeat && targets.length > 1;
    // A creature it catches that is not hostile to the caster (an ally in the Fireball): the player decides, not the engine.
    const friend = targets.some((t) => !hostile(e, t));      // the caster in its own area too
    if (add > 0) {
      if (a.empower === undefined && (paths.length > 1 || rays)) out.told = `${ef.name}: ${e.name} may add ${add} to one damage roll of ${sp.name}. It makes several, so the player picks one and the DM adds it (or send empower with the roll).`;
      else if (a.empower === undefined && friend) out.told = `${ef.name}: ${e.name} may add ${add} to the damage roll of ${sp.name}, which also catches a creature not hostile to ${e.name}. The engine adds nothing unasked: the player decides (send empower 0), or the DM adds it.`;
      else if (rays) {
        paths.length === 1 || fail(`${ef.name}: the DM adds it to ${sp.name}; the engine picks no roll of a spell with several rays and several damage steps.`);
        (a.empower ?? 0) < targets.length || fail(`${sp.name} has ${targets.length} rays or darts here; empower names one, from 0.`);
        out.empower = { add, path: paths[0], n: a.empower ?? 0, name: ef.name };
      } else {
        (a.empower ?? 0) < paths.length || fail(`${sp.name} makes ${paths.length} damage roll${paths.length === 1 ? '' : 's'}; empower names one, from 0.`);
        out.empower = { add, path: paths[a.empower ?? 0], name: ef.name };
      }
    }
  }
  if (a.overchannel) {
    const of = (e.feats ?? []).find((f) => f.overchannel) || fail(`${e.name} can't Overchannel.`);
    const x = of.overchannel;
    onList(x.list) || fail(`${of.name} is for ${nice(x.list)} spells.`);
    (sp.level >= 1 && !via && slot >= 1 && slot <= x.maxSlot) || fail(`${of.name} is for a spell cast with a spell slot of level 1 to ${x.maxSlot}.`);
    paths.length || fail(`${sp.name} deals no damage for ${of.name} to make the most of.`);
    // The Necrotic dice grow by one per slot level with every use since a Long Rest, and the SRD sets no ceiling (reference/srd52/srd52-flow.txt, "Level 14: Overchannel"), so the
    // engine does not cap them: a use whose dice pass what one roll throws (rng.js ROLL_MOST) is refused here, in words, before anything is spent (#1407, T178 (3)).
    const n = e.uses?.[of.id] ?? 0, dice = slot * (n + 1);
    (n < 1 || dice <= ROLL_MOST.dice) || fail(`${of.name}: ${e.name} has used it ${n.toLocaleString('en-US')} times since a Long Rest, and this use would deal ${dice.toLocaleString('en-US')}d${x.die} Necrotic damage to ${e.name}; the engine rolls at most ${ROLL_MOST.dice.toLocaleString('en-US')} dice at once. A Long Rest starts the count again.`);
    out.overchannel = of;
  }
  return out;
}

// ---------- summoning (docs/specs/companions.md, Decision 2; stage C3) ----------
// `a.summon` = { variant?, type?, form?, at: [{ q, r, z? }, ...] }: what the caster picks, and one space for each
// creature, each within the spell's range of the caster, one it can see (a player names a place the party has
// seen), where the creature fits on the floor (or, for a flyer given a height, in the air) and nothing the caster
// knows of stands; inside the arena if the caster is in a fight. A creature the caster does not know of does not
// stop it (refusing would tell the player it is there): the creature appears beside it instead (resolve.js).
// A master has at most BOND_MAX companions (shared.js; owner's question 7), and a companion has none of its own.
// Returns { variant?, type?, form?, at: [positions] }, or null for a spell that summons nothing.
// With no `summon` field at all (`a.summon === undefined`: a cast from a client that has no chooser for it yet, C8,
// or a DM casting for a foe from the same panel), the cast is not refused: it takes the manual path a summon spell
// had before C3 (#332). The slot is spent and Concentration starts as for any spell; the step makes nothing and
// tells the DM what to add, with the numbers the block would be baked with (resolve.js, `summon`). Returns
// { count } then. A companion still can't cast one and the cap still holds: neither depends on the picks.
// Any other value (null, a string, an array, an object with a key it does not take or no spaces) is refused.
// What `summonFor` tells the DM alone of a player's summons put where something players are not sent is (DEBT W103 (5)): kept beside the record it returns, never in it, so nothing of it is in the state.
const UNSENT = new WeakMap();
function summonFor(s, e, sp, a, slot, range, ctx, fc) {
  const step = sp.def.effects.find((x) => 'summon' in x);
  if (!step) { a.summon === undefined || fail(`${sp.name} summons nothing.`); return null; }
  const p = a.summon;
  const count = summonCount(step.count, slot);
  if (step.on === 'corpse') return corpsesFor(s, e, sp, step, p, slot, range, ctx);
  // One per master (`one`; stage C5c): the master's creature of this spell that a new casting reforms (Find Familiar: it
  // takes the new form where it is, so no space is named) or replaces (Find Steed: it goes, and its space is free for the
  // new one). Neither adds a companion to the master's count beyond the one it had.
  const old = oneOf(s, e, step, sp.id), reforming = step.one === 'reform' && old.length > 0;
  const adds = reforming ? 0 : Math.max(count - (step.one === 'replace' ? old.length : 0), 0);
  if (p === undefined) {
    !e.bond || fail(`${e.name} is a companion itself and can't have companions.`);
    roomForCompanions(s, e, adds);
    return { count, ...(old.length ? { had: old.map((x) => x.id) } : {}) };
  }
  (p && typeof p === 'object' && !Array.isArray(p)) || fail(`Pick where ${sp.name} summons: { at: [a space] }.`);
  for (const k of Object.keys(p)) ['variant', 'type', 'form', 'at', 'invest'].includes(k) || fail(`A summon names variant, type, form, at and invest, not "${k}".`);
  const out = {};
  // Investment of the Chain Master (`invest` on a feature of the caster's for this spell; docs/specs/companions.md, C9c): the
  // choices of this casting, `summon.invest: { move, damage? }`, baked into the creature it makes or reforms (resolve.js).
  const inv = (e.feats ?? []).find((f) => f.invest?.spell === sp.id);
  if (p.invest !== undefined) {
    inv || fail(`${e.name} has nothing that invests what ${sp.name} summons.`);
    const x = p.invest, I = inv.invest;
    (x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).every((k) => ['move', 'damage'].includes(k))) || fail(`${inv.name}'s choices are { move, damage? }.`);
    if (I.speed) I.speed.of.includes(x.move) || fail(`Choose ${inv.name}'s Speed of ${I.speed.feet} feet: ${I.speed.of.join(' or ')}.`);
    else x.move === undefined || fail(`${inv.name} gives no Speed to choose.`);
    if (x.damage !== undefined) (I.damage && I.damage.to.includes(x.damage)) || fail(I.damage ? `${inv.name} turns damage into ${I.damage.to.join(' or ')}.` : `${inv.name} changes no damage type.`);
    out.invest = { by: inv.id, ...(I.speed ? { move: x.move, feet: I.speed.feet } : {}), ...(x.damage !== undefined ? { damage: x.damage, from: [...I.damage.from] } : {}), ...(I.saveDc ? { saveDc: true } : {}) };
  } else if (inv) {
    // Left out: what needs no choice is given all the same (the master's save DC); the DM is told what was not (resolve.js).
    out.invest = { by: inv.id, ...(inv.invest.saveDc ? { saveDc: true } : {}) };
    if (inv.invest.speed) out.uninvested = inv.id;
  }
  if (step.variants) { step.variants.includes(p.variant) || fail(`Choose what ${sp.name} summons: ${step.variants.join(', ')}.`); out.variant = p.variant; }
  else p.variant === undefined || fail(`${sp.name} has no choice of that kind.`);
  if (step.types) {
    // `freeCast.types` (Wild Companion: Fey; docs/specs/companions.md, C9b) narrows the step's own for a cast through the feature;
    // a list of one is the default.
    const pool = fc?.types ? step.types.filter((x) => fc.types.includes(x)) : step.types;
    pool.length > 0 || fail(`${sp.name} can't summon a creature of a type that feature allows.`);
    const type = p.type === undefined && fc?.types && pool.length === 1 ? pool[0] : p.type;
    pool.includes(type) || fail(`Choose its creature type: ${pool.join(', ')}.`); out.type = type;
  }
  else p.type === undefined || fail(`${sp.name} has no choice of creature type.`);
  if (step.forms !== undefined) {
    const m = typeof p.form === 'string' && Object.hasOwn(CONTENT.monsters, p.form) ? CONTENT.monsters[p.form] : null;
    // Forms a feature of the caster adds for this spell (`freeCast.forms`, Pact of the Chain; docs/specs/companions.md, C9b): the caster's own,
    // whether it casts through the feature or by a slot. A homebrew monster may be a form, as an SRD one (#457); what players are sent of it is view.js's.
    const extra = (e.feats ?? []).some((f) => f.freeCast?.spells?.includes(sp.id) && f.freeCast.forms?.includes(p.form));
    const fits = m && (extra || (Array.isArray(step.forms) ? step.forms.includes(p.form) : m.type === step.forms.type && m.cr === step.forms.cr));
    fits || fail(`Choose a form ${sp.name} can take.`);
    out.form = p.form;
  } else p.form === undefined || fail(`${sp.name} has no choice of form.`);
  if (reforming) {
    const f = old[0];
    p.at === undefined || fail(`${e.name} already has ${f.name}: ${sp.name} gives it the new form where it is, so name no space.`);
    !e.bond || fail(`${e.name} is a companion itself and can't have companions.`);
    // On the map, the new form must fit where it stands (in the pocket dimension there is nothing to fit).
    if (Object.hasOwn(s.entities, f.id)) {
      const made = summonMade(step, out, slot, summonCaster(s, e, sp.id)), body = { size: made.record.size, side: f.side }, G = gridOf(s.map);
      fitsOn(s.map, body, f.pos, barriers(s.map)) || fail(`There isn't room for ${f.name} to take a ${made.record.size} form where it stands.`);
      !living(s).some((o) => o.id !== f.id && knownTo(s, e, o) && overlapAt(o, o.pos, body, f.pos, G)) || fail(`There isn't room for ${f.name} to take that form where it stands.`);
    }
    out.reform = f.id;
    return out;
  }
  (Array.isArray(p.at) && p.at.length === count) || fail(count === 1 ? `Pick one space for ${sp.name}.` : `Pick ${count} spaces for ${sp.name}, one for each creature.`);
  !e.bond || fail(`${e.name} is a companion itself and can't have companions.`);
  roomForCompanions(s, e, adds);
  // The creature's body: its size and whether it can fly, from what this casting makes.
  const made = summonMade(step, out, slot, summonCaster(s, e, sp.id));
  const body = { size: made.record.size }, flies = (step.over?.speed?.fly ?? made.record.speeds?.fly ?? 0) > 0;
  const G = gridOf(s.map), player = ctx.role !== 'dm', at = [];
  // A player's space is judged on the tiles players are sent alone (`sentMap`, DEBT W103 (5), #1432): where the creature is put, the room it needs and the caster's sight of it. A floor players are not sent
  // in the space named, over ground they are sent, is no refusal: the creature is put there as named, and where what they are not sent would have refused it the DM alone is told and settles it (`unsent`).
  const seen = player ? { ...s, map: sentMap(s, true) } : s, unsent = [];
  for (const want of p.at) {
    (want && typeof want === 'object' && Number.isInteger(want.q) && Number.isInteger(want.r) && (want.z === undefined || Number.isFinite(want.z))) || fail(`Pick a space for ${sp.name}.`);
    // A player is told nothing about a place the party has not seen, not even whether something could stand there: the surface nearest the place named, and every cell the creature would fill where
    // `placeCreature` would put it (the height named for one that flies, else that surface), are ones players are sent (`sentSpace`), asked before `placeCreature` judges anything there.
    if (player && !sentSpace(seen, body, want, flies)) fail(`Pick a place the party has seen for ${sp.name}.`);
    // The creature a new casting replaces (`one: 'replace'`) leaves first, so its space may be named.
    const opts = { air: flies, ignore: (o) => !knownTo(s, e, o) || old.includes(o) && step.one === 'replace' };
    const to = placeCreature(seen, body, want, opts);
    if (player && !sentFor(seen, body, to)) fail(`Pick a place the party has seen for ${sp.name}.`);
    const d = gap(s, e.pos, to);
    d * FT <= range || fail(`That is ${ft(d)} away. ${sp.name} reaches ${range} ft.`);
    canSee(seen, e, spotOf({ size: body.size, side: e.side }, to)) !== 'no' || fail(`${e.name} can't see that space.`);
    if (seen !== s) {
      let real = null;
      try { real = placeCreature(s, body, want, opts); } catch (err) { if (!(err instanceof RuleError)) throw err; }      // a probe of the fit: geometry only, no die is rolled
      if (!real || key(real) !== key(to) || !sentFor(s, body, to) || canSee(s, e, spotOf({ size: body.size, side: e.side }, to)) === 'no') unsent.push(to);
    }
    if (inFight(s, e.id)) footprint(body, to, G).every((f) => s.encounter.arena[col(f)]) || fail('The arena is locked until the fight ends.');
    !at.some((x) => overlapAt({ size: body.size }, x, body, to, G)) || fail('Pick a different space for each creature.');
    at.push(to);
  }
  out.at = at;
  if (step.one === 'replace' && old.length) out.replace = old.map((x) => x.id);
  if (unsent.length) UNSENT.set(out, `${sp.name}: ${unsent.length === 1 ? 'a creature is' : `${unsent.length} creatures are`} put where something the party has not made out (a floor or ground of another level) is in or about the space named, or in the way of the caster's sight of it. The engine put ${unsent.length === 1 ? 'it' : 'them'} there as named so that the players learn nothing; the DM settles where ${unsent.length === 1 ? 'it ends' : 'they end'} up.`);
  return out;
}

// Touch delivery (Find Familiar; stage C5c): "when you cast a spell with a range of touch, your familiar can deliver the
// touch. Your familiar must be within 100 feet of you, and it must take a Reaction to deliver the touch when you cast the
// spell." `a.deliver` names the familiar: a companion of the caster's of kind `familiar` that a spell made (as the pocket
// dimension takes, companions.js), up, within 100 ft of the caster (by the nearest parts of the two), able to take a
// Reaction (not Incapacitated) and, in a fight, with its Reaction left. The spell must have a range of Touch and be aimed
// at a creature. Its targets are then reached from the familiar (range, walls; resolve.js makes the attack roll from its
// space), and the Reaction is spent with the spell. Outside a fight no Reaction is kept count of (there are no turns to
// give it back), so it is only checked that it could take one. Returns the familiar, or null.
export const DELIVER_FEET = 100;
function deliverFor(s, e, sp, a) {
  if (a.deliver === undefined) return null;
  typeof a.deliver === 'string' || fail('Name the familiar that delivers the touch ({ deliver: id }).');
  const f = ent(s, a.deliver);
  (f.bond?.to === e.id && f.bond.kind === 'familiar' && typeof f.bond.source === 'string') || fail(`${f.name} is not ${e.name}'s familiar.`);
  (sp.def.range === 'touch' && sp.aim === 'creature') || fail(`A familiar delivers only a spell with a range of Touch aimed at a creature, and ${sp.name} is not one.`);
  up(f) || fail(`${f.name} is down.`);
  const d = apart(s, e, f);
  d * FT <= DELIVER_FEET || fail(`${f.name} is ${ft(d)} from ${e.name}. A familiar delivers a touch within ${DELIVER_FEET} ft.`);
  const by = incapacitatedBy(f);
  !by || fail(`${f.name} is ${by} and can't take a Reaction to deliver the touch.`);
  !(s.encounter && f.reactionUsed) || fail(`${f.name} has already used its Reaction.`);
  return f;
}

// On corpses (Decision 7; stage C5b, #340): `a.summon` = { ids: [...] }, naming either dead Medium or Small Humanoids
// within the spell's range, each to rise as the step's creature (`count` of them at most), or living creatures the
// caster made with this same spell and still controls, to take back under control for another 24 hours (`reassert` of
// them at most, `count` if the step gives none), never both in one casting. Each within range by the nearest parts
// (as a spell aimed at a creature) and with no wall in the way. A player names only creatures the party knows of: any
// other id, or one that is no creature's own record, is "No such creature.", so nothing is said of an unseen corpse
// or of a foe's bond. A corpse already used is gone (its record went), and the husk an unseen vanish leaves
// (`vanished`) is no corpse: the creature did not die, it went. A player's character is not a corpse to raise: its
// record is the player's (the DM may remove it and spawn the creature). No `summon` field at all is the manual path
// (#332) as for any summon spell, with no cap check: the caster may have meant to reassert. Returns { ids, raise } or
// { count, reassert } for the manual path.
function corpsesFor(s, e, sp, step, p, slot, range, ctx) {
  const count = summonCount(step.count, slot), again = summonCount(step.reassert ?? step.count, slot);
  !e.bond || fail(`${e.name} is a companion itself and can't have companions.`);
  if (p === undefined) return { count, reassert: again };
  (p && typeof p === 'object' && !Array.isArray(p)) || fail(`Name the corpses for ${sp.name}: { ids: [...] }.`);
  for (const k of Object.keys(p)) k === 'ids' || fail(`${sp.name} names corpses or its own creatures (ids), not "${k}".`);
  // Array.from, so a sparse list's holes are refused as non-ids rather than skipped (review of #341, L1).
  (Array.isArray(p.ids) && p.ids.length > 0 && p.ids.length <= BOND_MAX && Array.from(p.ids).every((x) => typeof x === 'string') && new Set(p.ids).size === p.ids.length)
    || fail(`Name the corpses for ${sp.name}, each once: up to ${count} at this level, or up to ${again} of ${e.name}'s own creatures of it to keep under control.`);
  const player = ctx.role !== 'dm';
  // A player is told of a creature by the name the party sees (a foe in Wild Shape is the Beast; review of #341, M2).
  const nm = (t) => (player ? seenName(t) : t.name);
  const list = Array.from(p.ids, (id) => {
    const t = Object.hasOwn(s.entities, id) ? s.entities[id] : fail('No such creature.');
    !player || !unknown(s, t) || fail('No such creature.');
    return t;
  });
  const isCorpse = (t) => t.dead && !t.vanished, own = (t) => !t.dead && t.bond?.to === e.id && t.bond.source === sp.id;
  for (const t of list) {
    if (t.vanished) fail(`${nm(t)} is gone: there is no corpse.`);
    (isCorpse(t) || own(t)) || fail(`${nm(t)} is neither a corpse nor a creature ${e.name} made with ${sp.name}.`);
    if (isCorpse(t)) {
      !t.remains || fail(`Nothing is left of ${nm(t)} but ${t.remains === 'dust' ? 'dust' : 'a frozen statue'}: there is no corpse.`);
      (t.kind !== 'pc' && (!!t.bond || !ownerOf(s, t))) || fail(`${nm(t)} is a player's character: whether it rises is the DM's.`);
      // A dead Undead (a raised creature at 0 keeps its bond, `at0: 'dies'`): no Humanoid's corpse, and nothing to keep under
      // control while it is dead. The DM may bring it back (Undead Fortitude is the DM's) with `setHp`.
      creatureType(t) !== 'undead' || fail(`${nm(t)} is dead, so there is nothing to keep under control, and it is no Humanoid's corpse to raise. If it still stands (the DM's call), the DM brings it back with setHp.`);
      (CORPSE.sizes.includes(t.size) && creatureType(t) === CORPSE.type) || fail(`${nm(t)} is not the corpse of a Medium or Small Humanoid.`);
      // A corpse still in the fight's order (cast as a Magic action through Divine Intervention, so in a fight) is refused,
      // as the DM's `remove` refuses a creature in the fight: taking it out would leave its place in the order and its share
      // of the fight's XP (A3) to nothing (review of #341, M1).
      !inFight(s, t.id) || fail(`${nm(t)} fell in this fight and is still in its order: it can be raised once the fight is over.`);
    }
    const d = apart(s, e, t);
    d * FT <= range || fail(`${nm(t)} is ${ft(d)} away. ${sp.name} reaches ${range} ft.`);
    unblocked(s, e, t) || fail(wallWords(s, e, t, nm(t), ctx));
  }
  const raise = isCorpse(list[0]);
  list.every((t) => isCorpse(t) === raise) || fail(`${sp.name} either animates corpses or keeps ${e.name}'s own creatures under control, not both in one casting.`);
  if (raise) {
    list.length <= count || fail(`${sp.name} animates ${count === 1 ? 'one corpse' : `up to ${count} corpses`} at level ${slot}.`);
    roomForCompanions(s, e, list.length);
  } else list.length <= again || fail(`${sp.name} keeps up to ${again} of ${e.name}'s creatures under control at level ${slot}.`);
  return { ids: list.map((t) => t.id), raise };
}

// ---------- casting a spell from a magic item (DEBT C14, #284) ----------
// The `use` action with `item` (features.js) casts an item's spell through castSpell, below, with
// `item` = { name, level, dc, attack, healMod, comps, self?, spend(e), check?(e), done?(e) }.
// SRD "Spells Cast from Items": at the lowest spell and caster level (so a cantrip at caster level 1,
// and `level` the level the item gives, raised by extra charges where it says so), no spell slot (so it is
// not the one slot spell of the turn), no components unless the item says otherwise (`comps`: none for a
// wand or staff, so nobody can see it being cast and Counterspell has no moment; a Spell Scroll keeps its
// Verbal and Somatic ones, which can be countered and give a hiding reader away), its own casting time,
// range and duration, Concentration if the spell needs it. `dc` and `attack` are the item's or the user's
// own (worked out in features.js). Metamagic and the Evoker's and Warlock's additions are for spells their
// own class casts, so are refused with an item. `spend` pays the item (charges, the `item` event) once the
// spell is checked; a scroll's `check` (a spell above the reader's level) may make it fade, and `done`
// takes a consumed scroll away once the spell is cast or has faded; a countered one is kept (the casting
// was interrupted: SRD "Spell Scroll").
export const castFromItem = (s, a, ctx, ev, item) => castSpell(s, a, ctx, ev, item);

// ---------- a zone that drifts (Cloudkill, Incendiary Cloud; `zone.drift`, docs/specs/rules-expansion.md, "Build notes: #1101") ----------
// At the start of each of its caster's turns (resolve.js `HOOKS.drift`) the zone moves `feet`, one 5-foot step at a time, each to the neighbouring space farthest from the caster (the first found on a
// tie). With `choose` (Incendiary Cloud) the move is marked due instead, and the caster makes it with `moveZone { drift: true, to }` during the turn; one still due when the turn ends is made then, straight
// away from the caster, and the DM is told. The zone, and the terrain of the same spell, move through `shiftZone`; a creature newly inside a step's area is made to save as one that entered (once a turn: the
// zone's own rule), as `againMove` does. Out of a fight there are no turns, so nothing drifts.
// Farthest from the caster first (the grid's own distance); of those the one most in line with the way from the caster to the zone's centre, so a cloud goes straight and not slantwise (on a grid many neighbours are
// equally far); the first found on a full tie.
function awayFrom(G, from, at) {
  const c0 = G.center(from), c1 = G.center(at), v = [c1[0] - c0[0], c1[1] - c0[1]], vl = Math.hypot(v[0], v[1]);
  const line = (h) => { const c = G.center(h), w = [c[0] - c1[0], c[1] - c1[1]], wl = Math.hypot(w[0], w[1]); return vl && wl ? Math.round(1e6 * (v[0] * w[0] + v[1] * w[1]) / (vl * wl)) : 0; };
  return G.range(at, 1).filter((h) => G.dist(h, at) === 1).map((h) => ({ h, d: G.dist(h, from), l: line(h) })).sort((p, q) => q.d - p.d || q.l - p.l).map((x) => x.h);
}
function driftPath(s, e, fx, steps) {
  const G = gridOf(s.map), path = [];
  let at = { q: fx.zone.origin.q, r: fx.zone.origin.r };
  for (let i = 0; i < steps; i++) {
    const next = awayFrom(G, e.pos, at).find((h) => hasColumn(s.map, h));
    if (!next) break;
    at = { q: next.q, r: next.r }; path.push(at);
  }
  return path;
}
// `party`: the drift is read as players are sent the ground (a player's chosen drift, or the automatic drift of a party caster's cloud; DEBT W109, #1447). The height in a cell with no `z` of its own
// is then the surface nearest the cloud's height among the tiles players are sent (`sentLanding`; with none, the height it had), and where the real map would have put it at another height the DM
// alone is told. A creature the cloud comes to hold that stands where players are not sent the ground (`standsSent`) is spared by it until the spell ends (`zone.spare`, never sent to a player), as a
// player's moved zone spares one (#1432): the cloud goes off on it neither on entering nor at its turns, and the DM alone is told. Making it save would roll dice and reveal it, which the players see.
function driftMove(s, ev, e, fx, path, party = false) {
  if (!path.length) return;
  const z = fx.zone, from = { q: z.origin.q, r: z.origin.r }, last = path[path.length - 1], spared = [];
  let off = false;
  ev.push({ type: 'zoneMoved', fx: fx.id, name: fx.name, by: e.id, from, to: { q: last.q, r: last.r } });
  for (const at of path) {
    if (!effectsOf(s).includes(fx)) break;      // a creature it caught died and Concentration went with it
    // `at.z`: a player's chosen drift, already read on what players are sent (`driftChosen`).
    let high = at.z;
    if (!Number.isFinite(high)) {
      const real = landing(s.map, at, z.origin.z)?.z ?? z.origin.z;
      high = party ? sentLanding(s, at, z.origin.z)?.z ?? z.origin.z : real;
      if (high !== real) off = true;
    }
    const origin = { q: at.q, r: at.r, z: high };
    const hexes = areaHexes(s, e, { area: z.area, range: 1 }, origin), before = snapshot(s);
    shiftZone(s, ev, KIT, fx, { hexes, origin });
    const left = party && before ? Object.values(s.entities).filter((t) => !t.dead && !t.bond?.thing && t.pos && before[t.id] && !before[t.id].has(fx.id) && holds(s, fx, t) && !standsSent(s, t)) : [];
    for (const t of left) { z.spare = [...(z.spare ?? []), t.id]; spared.push(t); }
    const evAt = ev.length, found = [];
    for (const id of entered(s, ev, KIT, before)) if (s.entities[id]) reveal(s, s.entities[id], found);
    ev.splice(evAt, 0, ...found);
  }
  if (off) ev.push({ type: 'manual', actor: null, name: fx.name, partial: true, text: `${fx.name}: on its way a level the party has not made out is nearer the cloud's height than the ground the party has, or the party has made out no ground there. The engine moved the cloud over the ground the party has made out (or kept its height), as with no such level, so that the players learn nothing; the DM settles the height it is at and who it catches there.` });
  if (spared.length) ev.push({ type: 'manual', actor: null, name: fx.name, partial: true, text: `${leftOutText(fx.name, spared)} The zone spares ${spared.length === 1 ? 'it' : 'them'} from now on, at ${spared.length === 1 ? 'its' : 'their'} turns too, until the spell ends.` });
}
// ---------- a wall that drifts and carries (Tsunami; `zone.drift.carry` and `zone.wane`, docs/specs/rules-expansion.md, "Build notes: #1113") ----------
// At the start of each of its caster's turns in a fight the wall moves `feet` away from the caster, one 5-foot step at a time (the way a cloud's steps go: `driftPath`), every cell by the same step, so its shape is kept (cells that
// would be off the map are dropped). Each creature in it goes along: to the space the same step lands it on (the nearest free space where that one is taken or will not hold it), and its wave goes off, as a zone's own steps, on each
// creature that was not in the wall and is now (the wall entered its space), and at the end of the move on each one inside it, once a round (`once: 'round'`). Nothing else sets it off: `on` is empty. The engine does not tell a creature of
// Gargantuan size from a smaller one in a save, so it leaves one alone and tells the DM (the SRD wave is for "Huge or smaller"). `zone.movedOn` is the turn it moved on: at the end of that turn (`wane`) its height drops and so do its dice.
function carryTo(s, t, dq, dr, moving) {
  const G = gridOf(s.map), aloft = !ground(s.map, t.pos);
  const taken = (p) => living(s).some((o) => o.id !== t.id && !moving.has(o.id) && overlapAt(o, o.pos, t, p, G));
  const at = (h) => (aloft ? { q: h.q, r: h.r, z: t.pos.z } : landing(s.map, h, t.pos.z));
  const base = { q: t.pos.q + dq, r: t.pos.r + dr }, want = at(base);
  if (!want || roomAt(s, t, want)) return null;               // nothing there to hold it, or the arena of its fight is locked: it is left behind
  if (!taken(want)) return want;
  for (let n = 1; n <= 6; n++) for (const h of G.range(base, n).filter((x) => G.dist(x, base) === n)) { const p = at(h); if (p && !roomAt(s, t, p) && !taken(p)) return p; }
  return null;
}
function waveMove(s, ev, e, fx) {
  const z = fx.zone, path = driftPath(s, e, fx, z.drift.feet / FT);
  z.movedOn = turnKey(s);
  if (!path.length) return;
  const last = path[path.length - 1], walked = new Map(), left = new Set(), stuck = new Set(), touched = new Set(), low = new Set();
  const seen = new Map(living(s).map((t) => [t.id, !!seenBody(s, t).knownToParty]));      // who the party knows of as the wall sets off (DEBT W113): their room is read on what players are sent
  ev.push({ type: 'zoneMoved', fx: fx.id, name: fx.name, by: e.id, from: { q: z.origin.q, r: z.origin.r }, to: { q: last.q, r: last.r } });
  // One go of the wave on one creature (`once: 'round'` is the zone's own): a Gargantuan one is left alone and the DM told; a hidden one it reaches is revealed, as in any area.
  const hit = (t, inside = true) => {
    if (!effectsOf(s).includes(fx) || !z.steps.length || t.dead || !s.entities[t.id] || (inside && !holds(s, fx, t))) return;
    if ((t.size ?? 'medium') === 'gargantuan') { if (!left.has(t.id)) { left.add(t.id); ev.push({ type: 'manual', actor: fx.source, name: fx.name, partial: true, text: `${t.name} is Gargantuan: ${fx.name}'s wave is for Huge or smaller creatures, so the engine did not make it save. It was in the wall.` }); } return; }
    const evAt = ev.length, found = [];
    if (waveHit(s, ev, KIT, fx, t)) { reveal(s, t, found); ev.splice(evAt, 0, ...found); }
  };
  let at = { q: z.origin.q, r: z.origin.r };
  for (const next of path) {
    if (!effectsOf(s).includes(fx)) break;      // it ended (a creature it caught lost the caster its Concentration): those already carried are told of below, and it stops
    const dq = next.q - at.q, dr = next.r - at.r, before = snapshot(s);
    const carried = Object.values(s.entities).filter((t) => !t.dead && !t.bond?.thing && t.pos && holds(s, fx, t));
    const hexes = z.hexes.map((k) => { const h = parse(k); return { q: h.q + dq, r: h.r + dr }; }).filter((h) => hasColumn(s.map, h));
    shiftZone(s, ev, KIT, fx, { hexes, origin: { q: next.q, r: next.r, z: landing(s.map, next, z.origin.z)?.z ?? z.origin.z } });
    // Front first (farthest along the step), so a creature is placed or left before the one behind it looks for a space: `moving` is those not yet dealt with, and a creature placed or left counts as standing where it is.
    const G = gridOf(s.map), ahead = (t) => { const c = G.center(t.pos), c0 = G.center(at), c1 = G.center(next); return (c[0] - c0[0]) * (c1[0] - c0[0]) + (c[1] - c0[1]) * (c1[1] - c0[1]); };
    carried.sort((a, b) => ahead(b) - ahead(a));
    const moving = new Set(carried.map((t) => t.id));
    for (const t of carried) {
      touched.add(t.id);
      moving.delete(t.id);
      const body = seen.get(t.id) && t.side !== 'party' ? { ...t, knownToParty: true } : t;
      const p = carryTo(s, body, dq, dr, moving);
      if (!p) {
        if (!stuck.has(t.id)) { stuck.add(t.id); ev.push({ type: 'manual', actor: fx.source, name: fx.name, partial: true, text: `${fx.name} could not carry ${t.name} along (the arena of its fight is locked, there is nothing to stand on, or no free space). It stays where it is; the DM places it if it should go.` }); }
        continue;
      }
      t.pos = { ...p };
      (walked.get(t.id) ?? walked.set(t.id, []).get(t.id)).push({ ...p });
      // A party creature is carried by the room players are sent over the ground (`roomAt`, `overFor`): where the real map has a floor lower than it there, the DM alone is told, once a move (DEBT W112).
      if (!low.has(t.id)) { const n = ev.length; lowFloorNote(s, body, p, ev, fx.name); if (ev.length > n) low.add(t.id); }
    }
    for (const t of Object.values(s.entities)) if (!t.dead && !t.bond?.thing && t.pos && !moving.has(t.id) && !before?.[t.id]?.has(fx.id) && holds(s, fx, t)) { touched.add(t.id); hit(t); }
    at = next;
  }
  for (const [id, p] of walked) ev.push({ type: 'moved', id, path: p, forced: true });
  lookAround(s, ev, [...walked.keys()].map((id) => s.entities[id]).filter(Boolean));
  // Each creature that was in the wall as it moved (carried, or left behind where it could not go) takes its go, once a round: the ones it caught on the way have had it.
  // In the order the creatures are kept in, not the order they were carried in (that follows where they stand, which would let a creature the party does not know of change the dice the party's own saves are rolled from).
  for (const t of Object.values(s.entities)) if (touched.has(t.id)) hit(t, false);
}
// At the end of the turn the wall moved on, it shrinks: its height drops, and so do the dice its own steps deal; at no height the spell ends.
function waveWane(s, ev, fx) {
  const z = fx.zone, w = z.wane;
  z.area.height = (z.area.height ?? 0) - w.height;
  // 5d10, 4d10 ... 1d10, then none: with no dice left the wave deals nothing and the zone has no steps to run (`waveMove` skips a go with no steps).
  let left = false;
  walkSteps(z.steps, (st) => { const m = typeof st.damage === 'string' ? /^(\d+)d(\d+)$/.exec(st.damage) : null; if (m) { const n = Math.max(0, +m[1] - w.dice); st.damage = `${n}d${m[2]}`; if (n > 0) left = true; } });
  if (!left) z.steps = [];
  if (z.area.height <= 0) endEffect(s, ev, fx, 'the wave has spent itself');
}
// ---------- a zone of its caster's turns (Earthquake, Storm of Vengeance; `zone.on: ['casterTurnStart' | 'casterTurnEnd']` and `zone.phases`, docs/specs/rules-expansion.md, "Build notes: #1115, caster-turn zones") ----------
// At the start (`casterTurnStart`) or the end (`casterTurnEnd`) of each of its caster's turns in a fight the zone's steps go off on every creature in its area at once (as an area spell's do: the dice rolled once for
// all), whoever's turn it is that they are standing through. With `phases`, a start of turn runs the steps of the phase that holds that turn instead (`zone.turn` counts them: 1 is the turn it was cast on, the first start
// after it is 2), says the phase's `manual` text to the DM once, and from a phase with `terrain` on, the area is that terrain for as long as the spell lasts (it is `fx.terrain`, which ends with the effect). Out of a fight there are no
// turns, so nothing goes off and nothing is counted: the first turn start of a fight after the cast is turn 2.
// The bolts a phase lets the caster call (`phase.bolts`, #1198): the window is `zone.bolts` (the number still to call), open from the start of that caster turn to its end. A zone field `withheld` in view-fields.js:
// a player is never sent whether the window is open or spent, so what a call of it leaves is told to nobody who does not know the creatures it named.
function casterTurn(s, ev, e, fx, when) {
  const z = fx.zone, key = when === 'start' ? 'casterTurnStart' : 'casterTurnEnd';
  delete z.bolts;       // an unused window closes at the end of the turn (and a new turn's start would close the last one)
  if (!z.on.includes(key) || e.dead) return;
  let steps = z.steps;
  if (when === 'start' && z.phases) {
    z.turn = (z.turn ?? 1) + 1;
    const ph = z.phases.find((p) => z.turn >= p.from && z.turn <= (p.to ?? p.from));
    steps = ph?.effects ?? [];
    if (ph?.terrain) {
      const was = fx.terrain, t = ph.terrain;
      if (!was) {
        fx.terrain = { area: { ...z.area }, hexes: [...z.hexes], origin: { ...z.origin }, ...(t.difficult ? { difficult: true } : {}), ...(t.obscured ? { obscured: t.obscured } : {}), ...(t.noRanged ? { noRanged: true } : {}) };
        ev.push({ type: 'manual', actor: e.id, name: fx.name, partial: true, text: `${fx.name}: from caster turn ${z.turn} the area is ${[t.difficult ? 'Difficult Terrain' : '', t.obscured ? `${t.obscured === 'heavy' ? 'Heavily' : 'Lightly'} Obscured` : ''].filter(Boolean).join(' and ')} until the spell ends${t.noRanged ? `, and the engine refuses a ranged attack with a weapon made from inside it or at a creature inside it` : ''}.` });
      } else {
        if (t.difficult) was.difficult = true;
        if (t.obscured && was.obscured !== 'heavy') was.obscured = t.obscured;
        if (t.noRanged) was.noRanged = true;
      }
    }
    if (ph?.bolts) z.bolts = ph.bolts.count;
    if (ph?.manual) ev.push({ type: 'manual', actor: e.id, name: fx.name, text: ph.manual });
  }
  if (!steps.length) return;
  const targets = Object.values(s.entities).filter((t) => !t.dead && !t.bond?.thing && t.pos && holds(s, fx, t));
  if (!targets.length) return;
  for (const t of targets) ev.push({ type: 'zone', fx: fx.id, name: fx.name, id: t.id, why: key });
  const floor = s.stack?.length ?? 0;
  begin(s, { steps: structuredClone(steps), actor: s.entities[fx.source] ? fx.source : null, targets: targets.map((t) => t.id), src: { ...structuredClone(z.src), fx: fx.id, ...(fx.spell ? { magic: true } : {}) }, shared: sharedRolls(s, steps) });
  if (floor) run(s, ev, KIT, floor); else resolve(s, ev);
}
// ---------- Earthquake's fissures (`zone.fissures`, #1403; docs/specs/rules-expansion.md, "Build notes: #1403, Earthquake's fissures") ----------
// The fissures a cast named wait on its lasting effect (`fx.fissures: { list, turn }`, the turn it was cast in; an effect's own field, which a player is never sent) until the end of that turn,
// or are opened at once after a cast made outside a fight. Then: 1d6 is rolled and the first that many of the named ones open, each 1d10 x 10 feet deep; the ground of every cell of their
// bands drops by that much (map.js `trench`: the tiles' own heights, a lasting change of the map that stays when the spell ends and that an undo of the action takes back); where two cross,
// the deeper one counts. Every creature standing on ground that dropped makes a Dexterity save against the spell's DC: on a failure it falls in (resolve.js `fall`: damage by the depth,
// Prone, as any fall), on a success it stands at the nearest free space beside the fissures (world.js `edgeSpot`). Creatures the party knows of go first and land blind to those it does
// not, so nothing a player is sent of them (their saves, their falls, where they land) depends on a creature the party does not know of; those go last, their dice after everybody else's.
// What the engine does not do is said to the DM: an object or a wall over a fissure (it "can't be under structures"; the engine has none), water, and a floor of another level under it.
function openFissures(s, ev, fx, named) {
  const z = fx.zone, G = gridOf(s.map), name = fx.name, caster = Object.hasOwn(s.entities, fx.source) ? s.entities[fx.source] : null;
  const tell = (text) => ev.push({ type: 'manual', actor: caster?.id ?? null, name, partial: true, text });
  const count = roll(s, FISSURES.count), n = Math.min(count.total, named.length), cells = new Set(z.hexes), depths = {}, opened = [];
  for (const f of named.slice(0, n)) {
    const depth = roll(s, FISSURES.depth).total * FISSURES.feet;
    for (const h of fissureBand(G, cells, f.from, f.to)) depths[col(h)] = Math.max(depths[col(h)] ?? 0, depth);
    opened.push(depth);
  }
  const { map, cut, left } = trench(s.map, { depths, lo: z.origin.z - FT / 2, hi: z.origin.z + (z.area.height ?? FT), sent: (level, k) => tileSent(s, level, parse(k)) });
  const problems = cut.length ? lintMap(map) : [];
  // The roll, the count and the depths are the DM's alone (`hush`: view.js sends a player no event that carries it): how many of the named ones stayed shut, and how deep one is on ground the
  // players are not sent, is not theirs to know. Players are sent what they can see: the ground that dropped, as the map's tiles, and what befell the creatures they know of.
  const said = `${name}: ${FISSURES.count} rolled ${count.total}, so ${n} of the ${named.length} fissure${named.length === 1 ? '' : 's'} named open${n === 1 ? 's' : ''}${opened.length ? ` (${opened.map((d) => `${d} feet deep`).join(', ')})` : ''}`;
  if (caster) ev.push({ type: 'note', id: caster.id, text: said, hush: true }); else tell(`${said}.`);
  if (problems.length) return tell(`${name}: the engine could not cut the fissures into this map (${problems[0]}) Nothing was changed; the DM cuts them by hand with the map's tools and calls the Dexterity saves (DC ${z.src.dc}).`);
  const cellsOf = (k) => `${k} ${k === 1 ? G.word.one : G.word.many}`, sunk = cut.filter((x) => x.under).length, wet = left.filter((x) => x.why === 'water').length, floored = left.filter((x) => x.why === 'floor').length, off = left.filter((x) => x.why === 'height').length;
  if (left.length) tell(`${name}: ${[wet ? `${cellsOf(wet)} of water (or of ground the water has changed)` : '', floored ? `${cellsOf(floored)} with a floor of another level within the fissure's depth below` : '', off ? `${cellsOf(off)} whose ground lies more than 5 feet above or 2.5 feet below the point the spell was aimed at (outside the 5-foot height that stands for the ground of the circle)` : ''].filter(Boolean).join(', and ')} in the fissures' path ${left.length === 1 ? 'was' : 'were'} left as ${left.length === 1 ? 'it is' : 'they are'}. The DM cuts ${left.length === 1 ? 'it' : 'them'} by hand if the fissure should run there.`);
  if (!cut.length) return;
  // A floor of a level the party has not explored under a fissure's ground went down with it (map.js `trench`): the ground the players are sent is cut as if it were not there, and what falls in falls the same distance. The DM is told, nobody else.
  if (sunk) tell(`${name}: ${cellsOf(sunk)} of a floor the party has not explored lay within the fissures' depth under the ground that was cut, and went down with it, so that the players learn nothing of the floor from the ground they see. The DM puts the floor back where it should be, if it should not have gone.`);
  s.map = map;
  ev.push({ type: 'mapEdit', count: cut.length });
  const over = standingOn(s, cut);
  if (over.objects.length || over.walls.length) tell(`${name}: a fissure can't open under a structure, and the engine does not know what is one. The fissures were opened under ${[...over.objects.map((o) => `${objectName(o)} (${o.id})`), ...(over.walls.length ? [`${over.walls.length === 1 ? 'the wall' : 'the walls'} ${over.walls.map((w) => w.id).join(', ')}`] : [])].join(', ')}. If one of those is a structure, the DM undoes the cast and has the caster choose again, or moves it.`);
  // Who stands on ground that dropped: by any cell of its space, standing within a step of that ground's old height (not one flying over it, nor one on a floor above).
  const lowered = new Map();
  for (const c of cut) { if (!lowered.has(c.key)) lowered.set(c.key, []); lowered.get(c.key).push(c.from); }
  const keys = new Set(lowered.keys());
  const mine = (t) => footprint(t, t.pos, G).filter((c) => (lowered.get(col(c)) ?? []).some((top) => Math.abs(top - (t.pos.z ?? 0)) < FT));
  const caught = living(s).filter((t) => t.pos && !mountOf(s, t) && mine(t).length);
  const known = caught.filter((t) => !unknown(s, t)), zonesBefore = snapshot(s), moved = [];
  for (const t of [...known, ...caught.filter((t) => !known.includes(t))]) {
    if (t.dead) continue;
    const { used, ...sv } = savingThrow(s, t, FISSURES.save, z.src.dc, null, null, null, null, ev, null, true);
    const saved = { type: 'save', id: t.id, abil: FISSURES.save, dc: z.src.dc, ...sv, against: name, ...savedBy(s, fx, z.src), ...srcOf(s, fx.source, fx.id) };
    ev.push(saved);
    useUp(s, ev, used ?? []);
    resistFailure(s, t, sv, { matters: true }, ev, saved);
    if (sv.success) {
      // One the party knows of (`known`, asked before anything moved) is judged for the room over the ground on the tiles players are sent (`seenBody`, DEBT W113): they see where it stands.
      const body = known.includes(t) ? seenBody(s, t) : t;
      const to = edgeSpot(s, body, keys, caster?.pos ?? null, known.includes(t) ? (o) => unknown(s, o) : null);
      if (!to) { tell(`${t.name} kept its feet as a fissure of ${name} opened under it, but the engine found no free space beside the fissure for it. It is left where it stood, over the fissure, and falls as anything with nothing under it does; the DM puts it at the edge and takes the fall back.`); continue; }
      t.pos = { q: to.q, r: to.r, z: to.z };
      const r = carry(s, t);
      ev.push({ type: 'moved', id: t.id, path: [{ ...t.pos }], forced: true });
      lowFloorNote(s, body, t.pos, ev, name);                           // the room is read on what players are sent for one they know of (`placeCreature`, `roomAt`, `overFor`; DEBT W112, W113)
      if (r) ev.push({ type: 'moved', id: r.id, path: [{ ...t.pos }], forced: true });
      moved.push(t);
      continue;
    }
    // It falls in. A big creature whose own cell did not drop tips into the nearest cell of its space that did.
    const cellsIn = mine(t);
    if (!cellsIn.some((c) => c.q === t.pos.q && c.r === t.pos.r)) {
      const c = cellsIn.sort((a, b) => G.dist(a, t.pos) - G.dist(b, t.pos) || a.q - b.q || a.r - b.r)[0];
      t.pos = { q: c.q, r: c.r, z: t.pos.z ?? 0 };
      carry(s, t);
    }
    fall(s, t, 'surface', ev);
  }
  // A creature the party knows of landed blind to those it does not: one of them may now share its space. The DM is told, and nobody else.
  for (const t of moved) if (known.includes(t)) for (const u of living(s)) if (u.id !== t.id && u.pos && unknown(s, u) && overlapAt(t, t.pos, u, u.pos, G)) tell(`${t.name} stepped back from a fissure of ${name} into the space where ${u.name} stands, which the party does not know of (where it landed was chosen without ${u.name}, so that the players learn nothing). The DM moves one of them.`);
  entered(s, ev, KIT, zonesBefore);                                  // moved into another zone: it goes off
  lookAround(s, ev);
}
HOOKS.drift = (s, ev, e, when) => {
  if (!s.encounter) return;
  // Fissures named on a cast of this turn open at its end, after the tremor of that end (the tremor's dice first; a caster whose own Concentration that tremor breaks still opens them: the two
  // happen together). A spell that ended earlier in the turn opens none, and ones left waiting by a fight that ended before the turn did are the DM's.
  const due = when === 'end' ? effectsOf(s).filter((fx) => fx.fissures && fx.zone).map((fx) => ({ fx, ...fx.fissures })) : [];
  for (const d of due) delete d.fx.fissures;
  for (const fx of [...zonesOf(s)]) if (fx.source === e.id && effectsOf(s).includes(fx) && fx.zone.on.some((x) => x === 'casterTurnStart' || x === 'casterTurnEnd')) casterTurn(s, ev, e, fx, when);
  for (const d of due) {
    if (thisTurn(s, d.turn)) openFissures(s, ev, d.fx, d.list);
    else ev.push({ type: 'manual', actor: Object.hasOwn(s.entities, d.fx.source) ? d.fx.source : null, name: d.fx.name, partial: true, text: `${d.fx.name}: the turn its fissures were named in did not end in the ordinary way (the fight ended first), so the engine did not open them. The DM cuts them by hand.` });
  }
  for (const fx of zonesOf(s)) {
    const z = fx.zone;
    if (fx.source !== e.id || !z.drift || !z.origin || z.follows) continue;
    if (z.drift.carry) {
      if (when === 'start') waveMove(s, ev, e, fx);
      else if (z.wane && thisTurn(s, z.movedOn)) waveWane(s, ev, fx);
      continue;
    }
    if (when === 'start') {
      if (z.drift.choose) z.due = true;
      else driftMove(s, ev, e, fx, driftPath(s, e, fx, z.drift.feet / FT), e.side === 'party');
    } else if (z.due) {
      delete z.due;
      driftMove(s, ev, e, fx, driftPath(s, e, fx, z.drift.feet / FT), e.side === 'party');
      ev.push({ type: 'manual', actor: e.id, name: fx.name, partial: true, text: `${e.name} did not move ${fx.name} during its turn, so at the turn's end it moved ${z.drift.feet} feet straight away from ${e.name}. Undo it and use moveZone with drift if the caster chose another way.` });
    }
  }
};
// { type: 'moveZone', actor, effect?, to, drift: true }: the caster makes the drift of a cloud that is due (`zone.drift.choose`), once, on its own turn. `to` is exactly the drift's distance from the cloud's centre
// and no nearer the caster than the centre is now. No Bonus Action. Every refusal comes before anything changes. A player names a place the party has been shown, and the cell the cloud passes through on its
// way is one too: each is read on the tiles players are sent alone (`sentLanding`: a column with some tile they are sent; DEBT W107, #1436), asked before the ground at either is looked at, and the height
// the cloud is put at in each cell is found among those tiles (the surface nearest the height it had in the cell before). So a level players are not sent that is nearer the cloud's height than the ground
// they are sent neither refuses the drift nor lifts the cloud onto it: the cloud goes over the ground they are sent, as with no such level, and where the real map would have put it at another height the
// DM alone is told. A place with no ground is not seen. A player's way is found without asking whether a cell players are not sent has a tile: the cell nearest the place named is the way, and if it is
// not sent the drift is refused. The DM's way takes only cells with a tile, each nearer the place named than the last; where none is, the drift is refused in words and nothing changes.
function driftChosen(s, a, ctx, ev, e) {
  const fx = zonesOf(s).find((x) => x.source === e.id && x.zone.drift?.choose && (a.effect === undefined || x.id === a.effect)) || fail(`${e.name} has no cloud to move.`);
  const z = fx.zone, G = gridOf(s.map), to = a.to;
  (s.encounter && current(s) === e.id) || fail(`${fx.name} moves only on ${e.name}'s turn in a fight.`);      // review of #1102: never out of a fight, never another's turn
  z.due || fail(`${fx.name} has no move due: it moves at the start of ${e.name}'s turn.`);
  (to && Number.isInteger(to.q) && Number.isInteger(to.r)) || fail(`Pick where ${fx.name} moves to.`);
  const feet = G.dist(z.origin, to) * FT;
  feet === z.drift.feet || fail(`That is ${feet} ft. ${fx.name} moves exactly ${z.drift.feet} ft.`);
  G.dist(to, e.pos) >= G.dist(z.origin, e.pos) || fail(`${fx.name} moves away from ${e.name}, not toward.`);
  const player = ctx.role !== 'dm';
  if (player && !sentLanding(s, to, z.origin.z)) fail(`Pick a place the party has seen for ${fx.name}.`);
  hasColumn(s.map, to) || fail("There's nothing there for it to move over.");
  const path = [];
  let at = { q: z.origin.q, r: z.origin.r }, high = z.origin.z, real = z.origin.z, off = false;
  while (G.dist(at, to) > 0) {
    // Every step brings it nearer the place named, so the way is as long as the drift and the walk always ends (review of #1416: a way that went round a cell with no tile by any neighbour that had one
    // never ended where such cells barred it, and the call did not return). With no nearer cell that has a tile, the drift is refused in words; the DM names another place.
    const left = G.dist(at, to);
    const step = G.range(at, 1).filter((h) => G.dist(h, at) === 1 && G.dist(h, to) < left && (player || hasColumn(s.map, h))).sort((p, q) => G.dist(p, to) - G.dist(q, to))[0];
    const sent = player && step ? sentLanding(s, step, high) : null;
    if (player && !sent) fail(`Pick a place the party has seen for ${fx.name}.`);
    step || fail(`${fx.name} can't move there: there is nothing between for it to move over.`);
    at = { q: step.q, r: step.r };
    // A player's cloud is put at the height read among the tiles players are sent (`driftMove` takes a step's own `z`); the DM's is read on the real map there, as before.
    if (player) { real = landing(s.map, step, real)?.z ?? real; high = sent.z; if (real !== high) off = true; path.push({ ...at, z: high }); }
    else path.push(at);
  }
  delete z.due;
  driftMove(s, ev, e, fx, path, player);
  if (off) ev.push({ type: 'manual', actor: null, name: fx.name, partial: true, text: `${fx.name}: on its way a level the party has not made out is nearer the cloud's height than the ground the party has. The engine moved the cloud over the ground the party has made out, as with no such level, so that the players learn nothing; the DM settles the height it is at and who it catches there.` });
  checkEnd(s, ev);
}

// ---------- the path of a zone that rolls (Flaming Sphere; docs/specs/rules-expansion.md, "Build notes: Flaming Sphere's path (#1373)") ----------
// What stands across the step from cell `a` to cell `b` on a level, in words, or null: a wall or a window (a rail is a low wall the sphere rolls over; a curtain stops nothing),
// or a door or other thing on a cell's side that blocks movement now. A secret door not yet found is "a wall", as the players are shown it.
function rollBarrier(s, G, levelId, a, b) {
  if (levelId === null || levelId === undefined) return null;
  const p = G.center(a), q = G.center(b);
  for (const w of s.map.walls) if (w.level === levelId && WALL_KINDS[w.kind]?.move && w.kind !== 'rail' && crosses(p, q, w.a, w.b)) return w.kind === 'window' ? 'a window' : 'a wall';
  for (const o of s.map.objects) {
    if (o.level !== levelId || !objectBlocks(o, 'move')) continue;
    const seg = objectSegment(o, G), def = objectDef(o);
    if (seg && crosses(p, q, seg[0], seg[1])) return def.states[o.state]?.hidden ? 'a wall' : `a closed ${def.name.toLowerCase()}`;
  }
  return null;
}
// A cell of the map that a player may name or have judged for a roll at height `z`: the cell is held to what main held it to (`unseenAt`, the DM's regions, on the ground nearest `z`, and a column with no tile
// is not seen, since a player's map does not tell no ground from ground not yet seen), AND every tile the roll reads there is one players are sent (`tileSent`: its region revealed and, under the light rule,
// made out). The tiles it reads are those `rollOnto` judges by, not the whole column (a balcony the party made out does not make the ground under it out): the surface it rolls onto if one is within 5 feet of
// `z`; else the raised surface that is a rise; else, for a pit, any ground below (one sent is enough: the answer is "a pit" whatever else lies below); a floor overhead is read by nothing, and with only that
// in the column the cell counts as seen if it is sent (as `unseenAt` counts it). What stands in a cell that is not sent is never read for a player (DEBT W101 (3), #1414).
function sentCell(s, h, z) {
  if (!hasColumn(s.map, h) || unseenAt(s.map, landing(s.map, h, z) ?? { q: h.q, r: h.r, z })) return false;
  const column = surfaces(s.map, h), sent = (sf) => tileSent(s, sf.level.id, h);
  let near = null;
  for (const sf of column) if (Math.abs(sf.z - z) <= ROLL_CLIMB && (!near || Math.abs(sf.z - z) < Math.abs(near.z - z))) near = sf;
  if (near) return sent(near);
  const rise = column.find((sf) => sf.z > z + ROLL_CLIMB && sf.level.z <= z + ROLL_CLIMB);
  if (rise) return sent(rise);
  const below = column.filter((sf) => sf.z < z);
  return below.length ? below.some(sent) : column.some(sent);
}
const GAP_WORDS = { pit: 'a pit', water: 'water', nothing: 'a drop' };
// The cells a rolling zone goes through from where it is toward `to`, one at a time: each the neighbour nearest `to`; on a tie the first found that it can enter (nothing below
// stops it there), and if none can, the first found. A cell is judged from the height the sphere rolls at (space.js `rollOnto`): ground within 5 feet up or down is rolled onto
// (a step or a barrier up to 5 feet tall); a gap (ground more than 5 feet down, water, nothing) is jumped: the sphere keeps the height it left from and meets nobody in the air, and
// must come down on ground within 5 feet of that height in no more than 10 feet (two cells, a diagonal on squares counted as the roll's 30 feet count it: 5). It stops in the first
// cell where it is on the ground and a living creature stands there (`standsIn`, at that ground's height). It is stopped by a wall, a window or a closed door across a step (on the
// level it rolls from and on the one it rolls onto), by a rise over 5 feet, on squares by a diagonal step past a corner that is too tall or solid, and by a thing that fills its cell (in that order).
// Changes nothing; every refusal names the obstacle, never a creature (it is judged before any creature beyond it is looked for). Returns { steps: [{ q, r, z, air? }], met }.
// It binds the DM too. For a player (`player`), every cell of the way must be one the party has seen, judged as the other aimed handlers judge it (`unseenAt`, the DM's regions; a cell with
// no tile counts as unseen, since a player's map does not tell no ground from unseen ground: world.js, the shaped walls), and that is asked of each cell before anything there is judged: a
// cell the party has not seen is refused in the neutral words, whatever stands in it. "Seen" is what players are sent (`sentCell`): under the light sight rule a tile in a revealed region that the party
// has never made out is not sent, and so is not named or judged either (DEBT W101 (3), #1414).
function rollPath(s, fx, to, player = false) {
  const G = gridOf(s.map), B = barriers(s.map), name = fx.name, o = fx.zone.origin;
  let at = { q: o.q, r: o.r }, z = o.z ?? 0, lvl = under(s.map, { q: o.q, r: o.r, z })?.level.id ?? null, air = 0, gapKind = null, met = null;
  const steps = [];
  const barred = (sf, h) => (sf ? B.solid(sf.level.id, h) : false);
  const unsent = (h) => !sentCell(s, h, z);
  // Why the sphere cannot go from `a` into `b`, in words, or { look }: what it finds there.
  const judge = (a, b) => {
    if (player && unsent(b)) return { why: `Pick a place the party has seen for ${name}.` };
    const look = rollOnto(s.map, b, z), lv2 = look.ground?.level.id;
    const wall = rollBarrier(s, G, lvl, a, b) ?? (lv2 !== undefined && lv2 !== lvl ? rollBarrier(s, G, lv2, a, b) : null);
    if (wall) return { why: `${name} can't roll through ${wall}: it goes over barriers up to ${ROLL_CLIMB} feet tall.` };
    if (look.rise !== undefined) return { why: `${name} can't roll up a rise of ${look.rise} feet: it goes over barriers up to ${ROLL_CLIMB} feet tall.` };
    if (G.kind === 'square' && player && G.beside(a, b).some(unsent)) return { why: `Pick a place the party has seen for ${name}.` };      // a corner the party has not seen is not judged for a player
    if (G.kind === 'square' && G.beside(a, b).some((c) => { const k = rollOnto(s.map, c, z); return k.rise !== undefined || barred(k.ground, c); })) return { why: `${name} can't cut that corner: what stands there is too tall to roll over.` };
    if (barred(look.ground, b)) { const th = s.map.objects.find((x) => x.level === lv2 && !objectSegment(x, G) && objectBlocks(x, 'move') && G.dist(x.at, b) === 0); const def = th && objectDef(th); return { why: `${name} can't roll through ${def && !def.states[th.state]?.hidden ? `the ${def.name.toLowerCase()}` : 'what fills that space'}.` }; }
    return { look };
  };
  while (G.dist(at, to) > 0) {
    const near = G.range(at, 1).filter((h) => G.dist(h, at) === 1).sort((p, q) => G.dist(p, to) - G.dist(q, to));
    const best = G.dist(near[0], to);
    let pick = null, why = null;
    for (const h of near) {
      if (G.dist(h, to) !== best) break;
      const j = judge(at, h);
      if (!j.why) { pick = { h, look: j.look }; break; }
      why ??= j.why;
    }
    if (!pick) fail(why);
    at = { q: pick.h.q, r: pick.h.r };
    if (pick.look.gap) {
      gapKind ??= pick.look.gap;
      air++;
      air * FT <= ROLL_JUMP || fail(`${name} can't jump ${GAP_WORDS[gapKind]} more than ${ROLL_JUMP} feet across: it jumps pits up to ${ROLL_JUMP} feet wide.`);
      steps.push({ q: at.q, r: at.r, z, air: true });
      continue;
    }
    air = 0; gapKind = null;
    z = pick.look.ground.z; lvl = pick.look.ground.level.id;
    steps.push({ q: at.q, r: at.r, z });
    met = living(s).find((t) => standsIn(t, col(at), z, G)) ?? null;
    if (met) break;
  }
  if (air) fail(`${name} can't stop over ${GAP_WORDS[gapKind]}: it jumps across one up to ${ROLL_JUMP} feet wide and comes down on the ground beyond.`);
  return { steps, met };
}

export const handlers = {

  // { type: 'cast', actor, spell, target? | hex?, slot? }
  cast(s, a, ctx, ev) { castSpell(s, a, ctx, ev, null); },
  // { type: 'moveZone', actor, to: hex, effect? }: a Bonus Action to roll a zone of the actor's that can move (`zone.move`, Flaming Sphere) up to that many feet, one 5-foot step at a time toward `to`,
  // along the ground (`rollPath`, #1373): over a step or barrier up to 5 feet tall and across a gap up to 10 feet wide, never through a wall or a closed door. It stops in the first space a creature
  // stands in, and that creature takes what the zone does to a creature it rolls into (the save); a creature hidden there is revealed (DEBT W45 (8)), and a note says whom it met. Nothing is spent
  // if it is refused, and every refusal comes before anything changes.
  moveZone(s, a, ctx, ev) {
    const e = ent(s, a.actor); control(s, e, ctx);
    up(e) || fail(`${e.name} is down.`);
    a.drift === undefined || a.drift === true || fail('`drift` is true, to make the drift of a cloud that is due.');
    if (a.drift === true) return driftChosen(s, a, ctx, ev, e);
    const fx = zonesOf(s).find((x) => x.source === e.id && x.zone.move && (a.effect === undefined || x.id === a.effect)) || fail(`${e.name} has nothing to roll.`);
    if (!rolls(fx)) return movePack(s, a, ev, e, fx);
    const z = fx.zone, G = gridOf(s.map), to = a.to;
    (to && Number.isInteger(to.q) && Number.isInteger(to.r)) || fail(`Pick where ${fx.name} rolls to.`);
    const feet = G.dist(z.origin, to) * FT;
    feet > 0 || fail(`${fx.name} is there already.`);
    feet <= z.move || fail(`That is ${feet} ft. ${fx.name} rolls ${z.move} ft.`);
    // A player names a place the party has seen (as every aimed handler asks; no tile is unseen to a player), before the ground there is judged. The DM is not held to it.
    const player = ctx.role !== 'dm';
    if (player && !sentCell(s, to, z.origin.z)) fail(`Pick a place the party has seen for ${fx.name}.`);
    landing(s.map, to, z.origin.z) || fail("There's nothing there to roll on.");
    need(s, e, 'bonus');                                 // before the path: a refusal for want of a Bonus Action is the same whatever stands in the way
    const { steps, met } = rollPath(s, fx, to, player);
    if (s.encounter) s.encounter.budget.bonus--;
    const from = { ...z.origin }, last = steps.at(-1);
    // Where the zone has been on the way (`zone.touch`): each cell it rolled through on the ground, as it was laid out there; over a gap it is in the air and touches nothing.
    const passed = fx.touch ? steps.filter((st) => !st.air).map((st) => { const o = { q: st.q, r: st.r, z: st.z }; return { hexes: areaHexes(s, e, { area: z.area, range: 1 }, o), origin: o }; }) : [];
    const origin = { q: last.q, r: last.r, z: last.z };
    const hexes = areaHexes(s, e, { area: z.area, range: 1 }, origin);
    ev.push({ type: 'zoneMoved', fx: fx.id, name: fx.name, by: e.id, from: { q: from.q, r: from.r }, to: { q: last.q, r: last.r }, ...(met ? { met: met.id } : {}) });
    if (met) {
      reveal(s, met, ev);
      ev.push({ type: 'note', id: met.id, text: `${fx.name} rolled into ${seenName(met)}'s space and stopped there: ${seenName(met)} makes the save` });
    }
    shiftZone(s, ev, KIT, fx, { hexes, origin }, met);
    if (fx.touch && effectsOf(s).includes(fx)) igniteTouched(s, ev, fx, passed);       // what it rolled over, after what it did to a creature it met
    checkEnd(s, ev);
  },
  // Leave the stone (Meld into Stone): "You can use 5 feet of movement to leave the stone where you entered it, which ends the spell." In a fight that is
  // 5 feet off the creature's movement on its turn; outside one it costs nothing. The spell ends and the creature is back where it went in (or the nearest
  // unoccupied space, ON.meldEnd in durations.js). I made it an action of its own and not `endEffect`, which the DM and Concentration use and which has no
  // movement to pay. { type: 'unmeld', actor }
  unmeld(s, a, ctx, ev) {
    const e = ent(s, a.actor); control(s, e, ctx);
    e.melded || fail(`${e.name} is not merged with stone.`);
    up(e) || fail(`${e.name} is down.`);
    able(e);
    if (s.encounter && inFight(s, e.id)) {
      current(s) === e.id || fail(`It isn't ${e.name}'s turn.`);
      speedOf(s, e) >= FT || fail(`${e.name} has too little Speed to leave the stone.`);
      !below(s.encounter.budget.move, FT) || fail(`Leaving the stone takes ${FT} ft of movement; ${e.name} has ${feetLeft(s, s.encounter.budget.move)} ft left.`);
      s.encounter.budget.move -= FT;
    }
    const fx = effectsOf(s).find((x) => x.id === e.melded.fx);
    if (fx) endEffect(s, ev, fx, `${e.name} left the stone`);
    else { const m = e.melded; delete e.melded; ON.meldEnd(s, ev, e, m); }
    checkEnd(s, ev);
  },
  // End a lasting effect early: its caster dropping Concentration, or the DM. { type: 'endEffect', effect }
  endEffect(s, a, ctx, ev) {
    const fx = effectsOf(s).find((x) => x.id === a.effect) || fail('No such effect.');
    const src = s.entities[fx.source], who = ownerOf(s, src), own = !!who && who === ctx.userId;
    // To a player, an effect of a creature they do not know of, on nobody they know of, is nothing.
    if (ctx.role !== 'dm' && !own && (!src || unknown(s, src)) && !fx.parts.some((p) => s.entities[p.target] && !unknown(s, s.entities[p.target]))) fail('No such effect.');
    // A Help by a creature they do not know of is no effect to them (its id names the helper, so it could be guessed).
    if (ctx.role !== 'dm' && fx.help && !own && (!src || unknown(s, src))) fail('No such effect.');
    // A glyph the party does not know of is no effect to them: the answer is the one for an id that names nothing.
    if (ctx.role !== 'dm' && fx.glyph && !glyphKnown(s, fx)) fail('No such effect.');
    // The pace of a journey (engine/journeys.js) is laid on its travellers and is no choice of theirs: the DM's to change, though each one's effect names the traveller itself as its source.
    ctx.role === 'dm' || (own && !fx.journey) || fail(`${fx.name} isn't yours to end.`);
    // `target` (#1367): the DM ends only what the effect changes about one creature's rolls (its modifier parts), and the spell goes on (Heat Metal: a creature that failed its save and could drop the object has no
    // Disadvantage). The DM's alone: a caster ends the whole spell. An effect with nothing left on anyone afterwards ends, as one whose parts all ran out does (unless its parts say the spell outlives them: `ends.keeps`).
    if (a.target !== undefined) {
      ctx.role === 'dm' || fail(`Only the DM can end ${fx.name} on one creature.`);
      const t = typeof a.target === 'string' && Object.hasOwn(s.entities, a.target) ? s.entities[a.target] : fail('No such creature.');
      const mine = fx.parts.filter((p) => !p.ended && p.target === t.id && p.modifier);
      mine.length || fail(`${fx.name} changes none of ${t.name}'s rolls.`);
      for (const p of mine) endPart(s, ev, fx, p);
      ev.push({ type: 'note', id: t.id, text: `${fx.name} no longer affects ${t.name}'s rolls: the DM ended it on ${t.name}` });
      if (fx.parts.every((p) => p.ended && !p.ends?.keeps)) endEffect(s, ev, fx, 'the DM ended it');
      return;
    }
    // Leaving the stone costs 5 feet of movement (`unmeld`); a player may not end the spell any cheaper.
    if (ctx.role !== 'dm' && fx.parts.some((p) => p.meld && !p.ended)) fail(`${fx.name} ends when its caster leaves the stone: use unmeld.`);
    endEffect(s, ev, fx, own || !src ? `${src?.name ?? 'its caster'} ended it` : 'the DM ended it');
  },
  // The DM changes how long a lasting effect has left: `rounds` for one timed by the fight, `minutes` for one timed by the clock, counted from now. durations.js `retimed` says what it may be
  // (docs/specs/rules-expansion.md, "Build notes: T2 effect edit"). { type: 'effectTime', effect, rounds | minutes }
  effectTime(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can change how long an effect lasts.');
    const fx = effectsOf(s).find((x) => x.id === a.effect) || fail('No such effect.');
    const t = retimed(s, fx, a);
    if (t.refuse) fail(t.refuse);
    fx.until = t.until;
    // Told to the players only where they are sent the effect, and then as view-zones.js `viewEffects` sends it: it is the party's by its caster or by a creature it is on. Mirrored from there (it is not exported, and
    // the engine takes nothing from the view modules): `viewEffects` leaves out a glyph the party does not know of and a `kid` effect with no part on a creature of the party, so such an effect is the DM's alone, and
    // so is one that is nobody's the party knows of; the note is then marked `hush` (view-events.js). It errs to silence: a `kid` effect the party sees only by a visible condition on a creature it sees is hushed too.
    // The new time is told only where the caster is the party's; elsewhere the state they are sent may hold it back (a zone of a caster they do not know of), so only that it changed.
    const src = s.entities[fx.source], onParty = fx.parts.map((p) => s.entities[p.target]).find((c) => c?.side === 'party');
    const sent = !(fx.parts.some((p) => p.glyph) && !glyphKnown(s, fx)) && !(fx.kid && !onParty);
    const mine = !sent ? null : src?.side === 'party' ? src : onParty;
    const end = a.rounds !== undefined ? `${a.rounds} round${a.rounds === 1 ? '' : 's'}` : `${a.minutes} minute${a.minutes === 1 ? '' : 's'}`;
    ev.push(mine ? { type: 'note', id: mine.id, text: src?.side === 'party' ? `${fx.name}: the DM set it to end in ${end}` : `${fx.name} on ${mine.name}: the DM changed when it ends` }
      : { type: 'note', hush: true, text: `${fx.name}: the DM set it to end in ${end}` });
  },
  // A spell's later action (`again` on the spell; docs/specs/rules-expansion.md, "A spell's later action (`again`)"): the caster runs the spell's own steps again while its lasting effect runs.
  // { type: 'again', actor, effect, ...the cast's own aim fields (hex, toward, target, targets) }
  again(s, a, ctx, ev) { againSpell(s, a, ctx, ev); },
};

// #2355: the creatures the spell itself caught, for the DM's card: those it was aimed at or took in that failed one of its own saves (`by` the caster). Not a ward's save the caster made to get the spell
// off at all (Sanctuary: `against` it), a save something else called for in the same cast, or a Concentration save (an event of its own).
export const failedTheSpell = (events, e, targets) => {
  const aimed = new Set(targets.map((t) => t.id));
  return [...new Set(events.filter((x) => x.type === 'save' && x.success === false && x.by === e.id && x.against === undefined && aimed.has(x.id)).map((x) => x.id))];
};

// A spell's second later action (`again.other`, #1119): the same kind of record as the first, with the spell's time. Kept so `laterOf` (effects.js), which remembers a record by the object it was made from, finds it again.
const OTHER = new WeakMap();
const otherOf = (g) => { if (!OTHER.has(g.other)) OTHER.set(g.other, { time: g.time, ...g.other }); return OTHER.get(g.other); };
// The later action. It is not a casting: no slot, no components, no Counterspell window, no "casts a spell" trigger, and Concentration is not made again (the effect is the one already running).
// Every refusal comes before anything is spent or changed. A player who names an effect that is not its actor's gets the answer for an id that names nothing, so nothing says whether one exists.
function againSpell(s, a, ctx, ev) {
  const e = ent(s, a.actor); control(s, e, ctx);
  const fx = effectsOf(s).find((x) => x.id === a.effect);
  if (!fx || fx.source !== e.id) fail(ctx.role === 'dm' && fx ? `${fx.name} isn't ${e.name}'s.` : 'No such effect.');
  let sp = SPELLS[fx.spell];
  const again = sp?.def.again;
  again || fail(`${fx.name} has no later action.`);
  up(e) || fail(`${e.name} is down.`);
  able(e);
  // Befuddlement: a later action whose time is `action` is a Magic action ("you can take a Magic action": Moonbeam, Call Lightning, Sunbeam, Vampiric Touch, Eyebite, Dispel Evil and Good), so it is barred before anything is spent; a Bonus Action one (Heat Metal) is not.
  if (again.bolts === true) return againBolts(s, a, ctx, ev, e, fx);
  const laterTime = a.other === true && again.other && typeof again.other === 'object' ? (again.other.time ?? again.time) : again.time;
  if (laterTime === 'action' && again.shift !== true) magicBar(s, e);      // a shift is barred only when it is a Magic action: the caster shifting itself is part of its move (`againShift`)
  if (again.lights !== undefined) return againLamps(s, a, ctx, ev, e, fx, sp);
  if (again.turn === true) return againTurn(s, a, ctx, ev, e, fx, sp);
  if (again.direct === true) return againDirect(s, a, ctx, ev, e, fx, sp);
  if (again.shift === true) return againShift(s, a, ctx, ev, e, fx, sp, again);
  if (again.move !== undefined) return againMove(s, a, ctx, ev, e, fx, sp, again);
  if (again.moves === true) return againMoves(s, a, ctx, ev, e, fx, sp, again);
  // Steps and an aim of its own (`again: { time, target, range, effects, higher? }`, #1021): the later action is aimed, judged harmful and scaled from its own record (`laterOf`), and everything below reads
  // that record as `sp`. The spell's id and name, its save DC and attack bonus, its level (`fx.level`) and its effect are the cast's (`cast`). The cast's own steps are not run again.
  // The second function (`other: true`, Dispel Evil and Good's Break Enchantment) is a later action of its own record; without `again.other` the field is refused, with nothing spent.
  a.other === undefined || a.other === true || fail('"other" is true or left out.');
  (a.other !== true || (again.other && typeof again.other === 'object')) || fail(`${fx.name} has no second function.`);
  const cast = sp, own = laterOf(a.other === true ? { ...cast.def, again: otherOf(again) } : cast.def);
  if (own) sp = own;
  // A choice the cast made (Eyebite's effect) is made again each time: `choice` on the later action, checked as a cast's is, before anything is spent. A later action with steps of its own has none.
  const pick = own ? undefined : cast.def.choice;
  // A colour left out keeps the old default, as on the cast (#1358).
  if (pick && pick.of !== 'ward' && !(pick.of === 'colour' && a.choice === undefined)) (pick.from ?? CHOICES[pick.of]).includes(a.choice) || fail(chooseWords(pick, cast.name));
  const time = again.time, same = !own && again.aim === 'same';
  const casterLevel = e.level, slot = fx.level ?? sp.level;
  const range = typeof sp.range === 'number' ? rangeAt(sp.def, casterLevel) : sp.range;
  const most = targetCount(sp.def, casterLevel, Math.max(slot, sp.level));
  const globes = globesOf(s).filter((g) => Math.max(slot, sp.level) <= g.level - 1 && !inGlobe(s, g, e)), globed = (x) => globes.some((g) => inGlobe(s, g, x));
  let targets = [], hexes = null, areaOrigin = null;
  let skipped = 0;      // creatures aimed at that are down or gone, which a player is not told of (`aim: 'same'`)
  let offArea = [];      // creatures a player's area left out: they stand on ground players are not sent (`offSent`, DEBT W104)
  const unseen = [];      // creatures of the later action the party does not know of (`aim: 'same'` only)
  if (same) {
    // The creatures the cast first caught, as the cast's own aim would be checked (range from the caster, sight).
    for (const k of ['hex', 'toward', 'target', 'targets']) a[k] === undefined || fail(`${sp.name} is done again to the creatures it first caught: leave out "${k}".`);
    sp.aim === 'self' || (sp.def.target?.creature && (sp.def.target.creature.count ?? 1) === 1 && sp.def.higher?.targets === undefined && sp.def.higher?.slot?.targets === undefined) || fail(`${sp.name} is done again to one creature only: it was aimed at several.`);
    const aimedIds = fx.aimed ?? [], here = (id) => s.entities[id] !== undefined, live = (id) => here(id) && up(s.entities[id]);
    const ids = aimedIds.filter(live);
    // The DM is told exactly. A player is refused only when every creature aimed at is one the party knows of and is down: a hidden creature that has since died or been taken off the map must not tell
    // the player how it differs from one that lives (it is accepted, spends the time, and the DM alone is told what it did to none).
    if (ctx.role === 'dm') ids.length || fail(`${sp.name} has no creature left to work on.`);
    else (aimedIds.length > 0 && aimedIds.every((id) => here(id) && !unknown(s, s.entities[id]) && !live(id))) && fail(`${sp.name} has no creature left to work on.`);
    if (sp.aim === 'self') targets = [e];
    else {
      // A creature the party does not know of (the DM hid it since the cast) still takes the steps ("you can cause this damage again" needs no sight), as Symbol's does (DEBT W76 (3)): it is
      // neither refused (a refusal would differ from the known case) nor checked for range or sight (where it stands is not told), nor revealed. Only the DM is told.
      const hushed = ids.filter((id) => unknown(s, s.entities[id]));
      const known = ids.filter((id) => !hushed.includes(id));
      targets = known.length ? creatures(s, e, sp.name, { range, harmful: sp.harmful, repeat: sp.repeat, within: sp.within, most, spell: true, dead: sp.dead === true, ctx }, { targets: known }) : [];
      for (const id of hushed) { unseen.push(s.entities[id]); targets.push(s.entities[id]); }
      if (ctx.role !== 'dm') skipped = aimedIds.length - ids.length;
    }
  } else if (sp.aim === 'area') {
    // A later action of its own at a point a player names (a sphere, a cylinder or a cube laid out within range): the point and every cell of the area there must be cells the party has explored, as for
    // `again.move`. It costs no slot, so a blast thrown into rooms nobody has seen would roll dice for whoever stands in them, as often as wanted. Asked before the area is laid out and before any creature
    // is looked at, so the answer never depends on who is there. An area that starts from the caster (a cone, a line, an Emanation) is not held to it, as a cast's is not; nor is the DM.
    const pointed = own && ctx.role !== 'dm' && !(sp.area.shape === 'cone' || sp.area.shape === 'line' || sp.area.shape === 'emanation' || (sp.area.shape === 'cube' && !(range > 0)));
    // "Explored" is what players are sent, read on the tiles they are sent alone (`sentLanding`: the surface nearest that height among them; a column with none is not seen), so that no refusal turns on
    // a tile they are not sent (DEBT W104, #1432). A point named with no height is read at that surface, never at one players are not sent.
    let aimAt = a.hex;
    if (pointed && a.hex && Number.isInteger(a.hex.q) && Number.isInteger(a.hex.r)) {
      const at = sentLanding(s, a.hex, a.hex.z ?? e.pos.z);
      at || fail(`Pick a place the party has seen for ${sp.name}.`);
      if (!Number.isFinite(a.hex.z)) aimAt = { q: a.hex.q, r: a.hex.r, z: at.z };
    }
    if (pointed) for (const k of ['toward', 'target']) a[k] === undefined || fail(`${sp.name} is done at a point: leave out "${k}".`);
    ({ targets, hexes, origin: areaOrigin } = aimArea(s, e, sp.name, sp.area, range, aimAt, a.toward));
    // Each cell must be one players are sent some tile of. A surface of it they are not sent (a balcony over ground the party has made out, the ground under a balcony it has made out) is no refusal: the
    // area is taken, and a creature standing on such a surface is left out of it and handed to the DM alone (`offSent`), whoever it is and whatever the party knows of it (DEBT W104).
    if (pointed && hexes.some((h) => !sentLanding(s, h, areaOrigin?.z ?? e.pos.z))) fail(`Pick a place the party has seen for ${sp.name}: part of its area would lie where the party has not been.`);
    if (pointed) { offArea = offSent(s, targets); if (offArea.length) targets = targets.filter((t) => !offArea.includes(t)); }
    if (globes.length) { targets = targets.filter((x) => !globed(x)); hexes = hexes.filter((h) => !globes.some((g) => g.terrain.hexes.includes(col(h)))); }
    if (sp.area.choose) targets = chosen(e, sp.name, targets, a.targets, most);
  } else if (sp.aim === 'creature') {
    targets = creatures(s, e, sp.name, { range, harmful: sp.harmful, repeat: sp.repeat, within: sp.within, most, spell: true, dead: sp.dead === true, ctx }, a);
    if (globes.length) targets = targets.filter((x) => !globed(x));
  } else if (sp.aim === 'self') targets = [e];
  else fail(`${sp.name} can't be done again at a new aim.`);
  // `again.unsaved` (Eyebite): not a creature that succeeded on a save against this casting, nor one it still holds ("another creature"). A player names only creatures the party knows of (apply() has refused any
  // other already), so the name given is one they know; what the effect remembers (`fx.saved`) is never sent.
  if (again.unsaved === true && !own && !same) for (const t of targets) {
    (fx.saved ?? []).includes(t.id) && fail(`${t.name} succeeded on a saving throw against this ${fx.name}: it can't be targeted by it again.`);
    fx.parts.some((p) => p.target === t.id && !p.ended) && fail(`${t.name} is already held by this ${fx.name}: pick another creature.`);
  }
  // A move to a chosen space (Telekinesis, #1376: "you can exert your will on one creature ... on your later turns"): the later action names the space in `hex`, as the cast does, and it is judged now, before anything is spent,
  // by the cast's own rule (`chosenSpot`).
  let to = null;
  const unsentAt = [];      // a player's space where something players are not sent would have refused it: told to the DM alone with the action (DEBT W105, #1436)
  if (sp.chosen && !own && !same) { targets.length === 1 || fail(`${sp.name} moves one creature.`); to = chosenSpot(s, e, targets[0], sp, a.hex, range, ctx.role !== 'dm', unsentAt); }
  // A harmful one aimed at others outside a fight starts the fight and is not taken, as a cast does.
  const aimed = sp.aim === 'area' || sp.aim === 'creature';
  // (Where the fight is placed must not depend on a creature the party does not know of: with only such creatures the steps run outside a fight.)
  const seen = targets.find((t) => !unseen.includes(t));
  if (!s.encounter && sp.harmful && aimed && (seen || !(unseen.length || skipped))) return sp.aim === 'area' ? startEncounter(s, e.pos, ev) : engage(s, e, seen, ev);
  if (s.encounter) {
    need(s, e, time);
    if (time === 'action' && s.encounter.flags[`surge:${e.id}`] && s.encounter.flags[`magic:${e.id}`]) fail('The extra action from Action Surge can\'t be used for a Magic action.');
    if (sp.aim === 'creature') for (const t of targets) unseen.includes(t) || targetable(s, t) || fail(`${t.name} is outside the battle.`);
    if (time === 'action') s.encounter.flags[`magic:${e.id}`] = true;
    s.encounter.budget[time]--;
  }
  showPlace(s, e, ev);
  for (const t of targets) unseen.includes(t) || reveal(s, t, ev);
  if (unseen.length || (skipped && !targets.some((t) => !unseen.includes(t)))) ev.push({ type: 'manual', actor: e.id, name: sp.name, partial: true, text: `${sp.name} was done again${unseen.length ? ` to ${unseen.map((t) => t.name).join(' and ')}, which the party does not know of: it took the steps and was not revealed` : ' and had no creature the party knows of to work on'}${skipped ? `; ${skipped} creature${skipped === 1 ? '' : 's'} it was aimed at ${skipped === 1 ? 'is' : 'are'} down or gone, which the players are not told` : ''}. The players are told nothing of it.` });
  // The save DC, the attack bonus and the spellcasting modifier are the caster's for the spell (`sp.id` is the spell's id for a later action of its own too); the steps are scaled for the slot the spell was cast with.
  const st = spellStats(e, s, sp.id), { steps, unscaled } = scaleSteps(sp.def, casterLevel, slot), healMod = mod(e.abil[castAbilOf(e, sp.id)] ?? 10);
  if (pick) chooseIn(steps, pick.of, a.choice);
  ev.push({ type: 'act', actor: e.id, action: `again:${sp.id}`, name: sp.name, hexes, targets: targets.map((t) => t.id) });
  if (offArea.length) ev.push({ type: 'manual', actor: null, name: sp.name, partial: true, text: leftOutText(sp.name, offArea) });      // the DM's alone (view.js sends no partial `manual`)
  for (const text of unsentAt) ev.push({ type: 'manual', actor: null, name: sp.name, partial: true, text });
  // `target.creature.types` of a later action of its own (#1119, Dismissal): a creature of another type is an invalid target, as a cast's is (SRD, "Invalid Targets"): the action is taken and spent as aimed, the creature appears to
  // have succeeded on its save with no die rolled (or the spell does nothing to it), and it is left out of the steps. One whose type the engine cannot tell is treated as one, and the DM is told.
  // A creature shielded from a `pry` spell (#1556) is one too.
  const invalid = own && sp.aim === 'creature' ? targets.filter((t) => { const ty = sp.types ? creatureType(t) : null; return (ty !== null && !sp.types.includes(ty)) || (!!sp.def?.pry && pryBarred(s, t) !== null); }) : [];
  const untyped = own && sp.aim === 'creature' && sp.types ? targets.filter((t) => creatureType(t) === null) : [];
  if (invalid.length) {
    const first = steps[0], asSave = first && 'save' in first && !first.half && !(first.onSuccess ?? []).length;
    for (const t of invalid) {
      if (asSave) ev.push({ type: 'save', id: t.id, abil: first.save, dc: first.dc ?? st.dc, success: true, invalid: true, by: e.id });
      else ev.push({ type: 'note', id: t.id, text: `${sp.name} does nothing to ${t.name}.` });
    }
  }
  for (const t of untyped) ev.push({ type: 'manual', actor: e.id, name: sp.name, partial: true, text: `${sp.name} works only on ${typeWords(sp.types)}, and the engine cannot tell what kind of creature ${t.name} is. It was treated as one; if it is not, the DM undoes what the spell did to it.` });
  const run_ = invalid.length ? targets.filter((t) => !invalid.includes(t)) : targets;
  // "If you switch targets, the prior target is no longer affected by the spell" (Telekinesis): what the effect still holds on any other creature lets go, before the new target is dealt with.
  if (sp.chosen && !own && !same) for (const p of fx.parts) if (!p.ended && p.cond && !targets.some((t) => t.id === p.target)) endPart(s, ev, fx, p);
  const shared = sp.aim === 'area' || (run_.length > 1 && !sp.repeat) ? sharedRolls(s, steps, false, sp.aim !== 'area') : null;      // shared by the count of targets alone where it is no area (outside dice; effects.js `sharedRolls`)
  if (run_.length || !invalid.length) begin(s, {
    steps, actor: e.id, targets: run_.map((t) => t.id),
    src: { name: sp.name, dc: st.dc, attack: st.attack, range, ...(sp.level === 0 ? { cantrip: true } : {}), healMod, fx: fx.id, ...(areaOrigin ? { origin: areaOrigin } : {}), spell: sp.id, slot: Math.max(slot, sp.level), ...(again.unsaved === true ? { unsaved: true } : {}), ...(to ? { to } : {}) },
    shared,
  });
  const from = ev.length;
  resolve(s, ev);
  // `again.ends` (#1119, Dispel Evil and Good: "you can end the spell early by using either of the following special functions"): the later action done, the spell ends, with what it put on anyone and its Concentration.
  if (again.ends === true) { const live = effectsOf(s).find((x) => x.id === fx.id); if (live) endEffect(s, ev, live, `${e.name} used ${sp.name}`); }
  // A `manual` step the steps hand over for a creature the party does not know of (Heat Metal's "drops the object" on a failed save) would tell the players how the save went: it is the DM's (`hush`, which `view.js` skips).
  if (unseen.length) for (const x of ev.slice(from)) if (x.type === 'manual') x.hush = true;
  const note = (text) => ev.push({ type: 'manual', actor: e.id, name: sp.name, text, partial: true });
  if (unscaled) note(`Done again at level ${slot}. The engine could not add ${unscaled}; the DM does.`);
  if (cast.def.tier !== 'auto' && !ev.some((x) => x.type === 'manual' && !x.partial)) ev.push({ type: 'manual', actor: e.id, name: sp.name, text: cast.def.text, partial: true, standing: cast.def.tier, spell: sp.id });
  checkEnd(s, ev);
}

// A mark or curse moved to a new creature (`again: { time, aim: 'new', moves: true }`; Hex, Hunter's Mark; docs/specs/rules-expansion.md, "Moving a mark (#1173)"): "If the target drops to 0 Hit Points before
// this spell ends, you can take a Bonus Action ... to move the mark / curse a new creature". `{ type: 'again', actor, effect, target }` (and `choice` is never asked: Hex's ability is the one chosen at the cast).
// Allowed only when the old target is at 0 Hit Points, dead or gone. The parts on the old target, and the caster's parts that hold only against it, end; the spell's own steps are put on the new target, in the
// same lasting effect (Concentration, duration and slot as cast); nothing is rolled that the steps do not roll. Every refusal comes before anything is spent or changed.
// What a player is told does not hang on a creature the party does not know of: where the old target is one (hidden, dead or gone, the record cannot tell which a player was shown), the answer is the same
// refusal whatever has become of it, and the DM, who is told exactly, moves the mark.
function againMoves(s, a, ctx, ev, e, fx, sp, again) {
  a.other === undefined || fail('"other" is left out.');
  const oldId = (fx.aimed ?? [])[0], old = oldId === undefined ? undefined : s.entities[oldId];
  const still = `${fx.name} can't be moved to a new creature yet: it moves only when the creature it is on has dropped to 0 Hit Points.`;
  if (ctx.role === 'dm') {
    oldId === undefined && fail(`${fx.name} is on no creature.`);
    (!old || !up(old)) || fail(`${old.name} is still up: ${still}`);
  } else (old && !unknown(s, old) && !up(old)) || fail(still);
  const time = again.time, range = typeof sp.range === 'number' ? rangeAt(sp.def, e.level) : sp.range, slot = fx.level ?? sp.level;
  const globes = globesOf(s).filter((g) => Math.max(slot, sp.level) <= g.level - 1 && !inGlobe(s, g, e));
  let [t] = creatures(s, e, sp.name, { range, harmful: sp.harmful, repeat: sp.repeat, within: sp.within, most: 1, spell: true, dead: false, ctx }, a);
  t || fail(`Name the creature ${sp.name} moves to.`);
  t.id === oldId && fail(`${sp.name} moves to a new creature.`);
  globes.some((g) => inGlobe(s, g, t)) && fail(`${sp.name} can't be put on ${t.name}.`);
  // The ability a curse was given at the cast, read back from the part it left on the old target.
  const pick = sp.def.choice;
  const chosen = pick ? fx.parts.find((p) => p.target === oldId && p.modifier?.scope?.[pick.of])?.modifier.scope[pick.of] : undefined;
  if (pick && chosen === undefined) fail(`${fx.name} has no chosen ${pick.of} to move: the DM moves it.`);
  if (!s.encounter && sp.harmful) return engage(s, e, t, ev);
  if (s.encounter) {
    need(s, e, time);
    targetable(s, t) || fail(`${t.name} is outside the battle.`);
    s.encounter.budget[time]--;
  }
  showPlace(s, e, ev);
  reveal(s, t, ev);
  const st = spellStats(e, s, sp.id), { steps } = scaleSteps(sp.def, e.level, slot);
  if (pick) chooseIn(steps, pick.of, chosen);
  ev.push({ type: 'act', actor: e.id, action: `again:${sp.id}`, name: sp.name, hexes: null, targets: [t.id] });
  const before = fx.parts.length;
  begin(s, { steps, actor: e.id, targets: [t.id], src: { name: sp.name, dc: st.dc, attack: st.attack, range, healMod: mod(e.abil[castAbilOf(e, sp.id)] ?? 10), fx: fx.id, spell: sp.id, slot: Math.max(slot, sp.level) }, shared: null });
  resolve(s, ev);
  for (const p of fx.parts.slice(0, before)) if (!p.ended && (p.target === oldId || p.against === oldId)) p.ended = true;
  fx.aimed = [t.id];
  checkEnd(s, ev);
}

// The caster's change of the altitude of a creature a Levitate spell holds (`again: { time: 'action', shift: true }`; docs/specs/rules-expansion.md, "Build notes: Levitate"): "You can change the target's altitude by up
// to 20 feet in either direction on your turn. If you are the target, you can move up or down as part of your move. Otherwise, you can take a Magic action to move the target, which must remain within the spell's range."
// `{ type: 'again', actor, effect, feet }`: `feet` is a whole number, 1 to 20 up or -1 to -20 down. The caster as target spends that much of its movement (no action); another creature costs a Magic action and must stay within the
// range after it moves. In a fight only on the caster's own turn. The creature must still be held where the spell put it (one moved by other means is not). Every refusal comes before anything is spent or changed.
function againShift(s, a, ctx, ev, e, fx, sp, again) {
  for (const k of ['hex', 'toward', 'target', 'targets', 'choice', 'other']) a[k] === undefined || fail(`${sp.name} changes the height of the creature it holds: leave out "${k}".`);
  const dz = a.feet;
  (Number.isInteger(dz) && dz !== 0 && Math.abs(dz) <= 20) || fail(`Say how many feet ${fx.name} moves it: up to 20, up (positive) or down (negative).`);
  const p = fx.parts.find((q) => q.held && q.gentle && !q.ended), t = p ? s.entities[p.target] : null;
  (p && t && !t.dead && p.held.q === t.pos.q && p.held.r === t.pos.r && p.held.z === (t.pos.z ?? 0)) || fail(`${fx.name} holds no creature in the air.`);
  const self = t.id === e.id, fighting = !!s.encounter && inFight(s, e.id), bud = fighting ? turnBudget(s, e) : null;
  if (fighting) current(s) === e.id || fail(`${fx.name} changes the height on ${e.name}'s own turn.`);
  if (fighting && self) (bud && bud.move >= Math.abs(dz) - 1e-9) || fail(`${e.name} has ${bud ? feetLeft(s, bud.move) : 0} ft of movement left: moving ${Math.abs(dz)} feet takes that much.`);
  if (fighting && !self) {
    need(s, e, again.time);
    if (again.time === 'action' && s.encounter.flags[`surge:${e.id}`] && s.encounter.flags[`magic:${e.id}`]) fail('The extra action from Action Surge can\'t be used for a Magic action.');
  }
  if (!self) magicBar(s, e);
  if (!self) {
    const range = typeof sp.range === 'number' ? rangeAt(sp.def, e.level) : sp.range, now = apartAt(s, e, e.pos, t, { ...t.pos, z: (t.pos.z ?? 0) + dz });
    now * FT <= range || fail(`${t.name} would be ${ft(now)} away: ${fx.name} reaches ${range} ft.`);
  }
  const why = levitateWhy(s, t, dz);
  why === '' || fail(why);
  showPlace(s, e, ev);
  if (fighting && self) bud.move -= Math.abs(dz);
  if (fighting && !self) { if (again.time === 'action') s.encounter.flags[`magic:${e.id}`] = true; s.encounter.budget[again.time]--; }
  ev.push({ type: 'act', actor: e.id, action: `again:${sp.id}`, name: sp.name, hexes: null, targets: [t.id] });
  levitateShift(s, t, p, dz, ev);
  checkEnd(s, ev);
}

// The bolts of a zone's phase (`again: { bolts: true }`, `zone.phases[].bolts`: Storm of Vengeance, turn 3: "You call six bolts of lightning from the cloud to strike six different creatures or objects beneath it"; #1198).
// `{ type: 'again', actor, effect, targets: [ids] }`: on the caster's own turn in a fight, once, from the start of the turn the phase holds to its end, the caster names 1 to `count` different creatures under the area and
// each makes the phase's saving throw (the caster's spell save DC as cast), the dice rolled once for all, as for any damage to several at once. It is no action: nothing is spent. Every refusal comes before anything changes,
// and none depends on a creature the party does not know of: apply() has refused a player's id for one before this runs (the answer for an id that is nothing). Objects stay the DM's (the phase's `manual` says so).
function againBolts(s, a, ctx, ev, e, fx) {
  for (const k of ['hex', 'toward', 'target', 'choice', 'other']) a[k] === undefined || fail(`${fx.name}'s bolts are named in "targets": leave out "${k}".`);
  const left = fx.zone.bolts;
  (s.encounter && current(s) === e.id && left > 0) || fail(`${fx.name} has no bolts to call now: they come at the start of ${e.name}'s turn, once, and are gone at its end.`);
  const ids = a.targets;
  (Array.isArray(ids) && ids.length > 0) || fail(`Pick the creatures ${fx.name}'s bolts strike.`);
  ids.length <= left || fail(`${fx.name} calls ${left === 1 ? 'one bolt' : `up to ${left} bolts`}.`);
  new Set(ids).size === ids.length || fail(`${fx.name}'s bolts strike different creatures: none twice.`);
  const targets = ids.map((id) => ent(s, id));
  for (const t of targets) {
    (!t.dead && !t.melded) || fail(`${t.name} is dead.`);
    holds(s, fx, t) || fail(`${t.name} is not beneath ${fx.name}.`);
  }
  const ph = fx.zone.phases.find((p) => p.bolts && fx.zone.turn >= p.from && fx.zone.turn <= (p.to ?? p.from)) || fail(`${fx.name} has no bolts to call now.`);
  const unseen = targets.filter((t) => unknown(s, t));
  delete fx.zone.bolts;
  for (const t of targets) unseen.includes(t) || reveal(s, t, ev);
  // Only the creatures the party knows of are told of: with none, no act event is made at all.
  if (targets.length > unseen.length) ev.push({ type: 'act', actor: e.id, action: `again:${fx.spell}`, name: fx.name, hexes: null, targets: targets.filter((t) => !unseen.includes(t)).map((t) => t.id) });
  const steps = structuredClone(ph.bolts.effects);
  begin(s, { steps, actor: e.id, targets: targets.map((t) => t.id), src: { ...structuredClone(fx.zone.src), fx: fx.id, ...(fx.spell ? { magic: true, spell: fx.spell } : {}) }, shared: targets.length > 1 ? sharedRolls(s, steps, false, true) : null });
  const from = ev.length;
  resolve(s, ev);
  if (unseen.length) for (const x of ev.slice(from)) if (x.type === 'manual') x.hush = true;
  checkEnd(s, ev);
}
// A Line that goes with its caster, turned (`again: { time: 'bonus', turn: true }` on a zone with `anchor: 'caster'`; Gust of Wind, #1189: "As a Bonus Action on your later turns, you can change the direction in which the Line blasts from
// you"). `{ type: 'again', actor, effect, hex }`: `hex` is any space but the caster's own, which the Line is to point toward. Every refusal comes before the Bonus Action is spent, and none depends on a creature the party does not know of:
// the caster is the actor, and a player can only name a caster of their own (any other effect is "No such effect.", above). The cast's own turn is refused (the later turns are the Bonus Action's), a turn with no Bonus Action
// left is refused as any is. A hidden foe the DM plays turns the Line for the DM alone: no `act` and no move of the zone are sent (they would say which way it points), and the DM is told to lay it out by hand (world.js `lineGuarded`).
function againTurn(s, a, ctx, ev, e, fx, sp) {
  const L = fx.line;
  (L && fx.zone?.hexes) || fail(`${fx.name} has no Line to turn.`);
  for (const k of ['toward', 'target', 'targets']) a[k] === undefined || fail(`${sp.name} is turned toward a space: leave out "${k}".`);
  const to = a.hex, G = gridOf(s.map);
  (to && Number.isInteger(to.q) && Number.isInteger(to.r)) || fail(`Pick a direction for ${fx.name}.`);
  G.dist(to, e.pos) > 0 || fail(`Pick a direction for ${fx.name}: not the caster's own space.`);
  const now = turnKey(s);
  if (now !== null && L.cast === now) fail(`${fx.name} was cast this turn: its direction can be changed on a later turn.`);
  const dir = { q: to.q - e.pos.q, r: to.r - e.pos.r };
  if (s.encounter) need(s, e, 'bonus');
  if (s.encounter) s.encounter.budget.bonus--;
  L.dir = dir;
  if (lineGuarded(s, e)) {
    delete L.told; L.stale = true;
    ev.push({ type: 'manual', actor: e.id, name: sp.name, partial: true, text: `${fx.name}: ${e.name} turned the Line while hiding, so the engine did not move it (that would draw which way it points). It now points ${lineWay(s, e, L)}; the DM lays it out by hand for the party's creatures and for what is in it.` });
    disperse(s, ev);      // the gas the Line now reaches is the DM's too (#1398): zones.js tells the DM which clouds last
    return;
  }
  showPlace(s, e, ev);
  layLine(s, ev, fx, e);
  ev.push({ type: 'act', actor: e.id, action: `again:${sp.id}`, name: sp.name, hexes: fx.zone.hexes.map((k) => parse(k)), targets: [] });
}

// A direction for the creatures a spell holds (`again: { time: 'bonus', direct: true }`; Compulsion, #1685: "you can take a Bonus Action to designate a direction that is horizontal to you. Each Charmed target must use as much of its movement as
// possible to move in that direction on its next turn"). `{ type: 'again', actor, effect, hex }`: `hex` is any space but the caster's own; the direction is the way from the caster to it, its height left out. It is kept on the effect (`fx.order`, never sent to
// a player: view-zones.js sends an effect's parts and a few named fields) with the creatures that are owed it, each one the target of a part that has not ended, and taken at the start of each one's next turn (engine/movement.js `compelled`). A new direction
// replaces one not yet taken. Nothing in what is refused or sent depends on who is held: a caster with nothing held takes the Bonus Action all the same, and the `act` names no target. The cast's own turn is no bar (the cast is the Action; this is a Bonus Action). Outside a fight it is refused (there are no turns to take it at, and an order must not wait for a later fight's first turn); every refusal comes before anything is spent or changed.
function againDirect(s, a, ctx, ev, e, fx, sp) {
  for (const k of ['toward', 'target', 'targets']) a[k] === undefined || fail(`${sp.name} is directed toward a space: leave out "${k}".`);
  const to = a.hex, G = gridOf(s.map);
  (to && Number.isInteger(to.q) && Number.isInteger(to.r)) || fail(`Pick a direction for ${fx.name}.`);
  G.dist(to, e.pos) > 0 || fail(`Pick a direction for ${fx.name}: not the caster's own space.`);
  // A direction is for the targets' next turns, and only a fight has turns (the Bonus Action it takes is a fight's, as Gust of Wind's turn is spent): outside one it is refused, so none waits to be taken at some later fight's first turn.
  s.encounter || fail(`${fx.name}'s direction is for the turns of a fight: name it when one is on.`);
  need(s, e, 'bonus');
  s.encounter.budget.bonus--;
  fx.order = { fight: s.encounter.id, dq: to.q - e.pos.q, dr: to.r - e.pos.r, owed: [...new Set(fx.parts.filter((p) => !p.ended && p.ends?.at === 'moved').map((p) => p.target))] };
  showPlace(s, e, ev);
  ev.push({ type: 'act', actor: e.id, action: `again:${sp.id}`, name: sp.name, hexes: null, targets: [] });
}

// A zone spell's later action (`again: { time, move }`; the #1017 amendment): the area is put somewhere else, whole, up to `move` feet from where its point is, and the zone's own steps go off on every
// creature it moves onto, as on one that enters it (Moonbeam: "you can take a Magic action on later turns to move the Cylinder up to 60 feet ... A creature also makes this save when the spell's area
// moves into its space"). `{ type: 'again', actor, effect, hex }`. No range from the caster and no line of sight is asked (the SRD asks for neither, and `moveZone` asks for neither), but a player may
// put it only where the party has seen: every cell of the area there must be one the party has explored (else a beam swept through unexplored rooms would roll dice for whoever stands in them).
// A creature that stays inside as the area moves is not caught again by the move. A creature the DM hid that the zone goes off on is revealed, as one caught in the area when the spell is cast is.
// Outside a fight a harmful zone moved onto a creature its caster's side knows of starts the fight and is not moved, as `again` at a new aim and a cast do: decided on known creatures only, so the
// answer never depends on a hidden one. Every refusal comes before anything is spent or changed, and none depends on a creature the party does not know of.
function againMove(s, a, ctx, ev, e, fx, sp, again) {
  const z = fx.zone;
  (z && z.origin && !z.follows) || fail(`${fx.name} has no area to move.`);
  for (const k of ['toward', 'target', 'targets']) a[k] === undefined || fail(`${sp.name}'s area is moved to a point: leave out "${k}".`);
  const G = gridOf(s.map), to = a.hex, time = again.time;
  (to && Number.isInteger(to.q) && Number.isInteger(to.r)) || fail(`Pick where ${fx.name} moves to.`);
  const feet = G.dist(z.origin, to) * FT;
  feet > 0 || fail(`${fx.name} is there already.`);
  feet <= again.move || fail(`That is ${feet} ft. ${fx.name} moves ${again.move} ft.`);
  const player = ctx.role !== 'dm';
  // A player is told nothing about a place the party has not seen, not even whether there is ground there: the place and each cell are read on the tiles players are sent alone (`sentLanding`), and the
  // height is found among them, so that no refusal, and no height the area is laid at, turns on a tile players are not sent (DEBT W104, #1432).
  if (player && !sentLanding(s, to, z.origin.z)) fail(`Pick a place the party has seen for ${fx.name}.`);
  const ground = (player ? sentLanding(s, to, z.origin.z) : landing(s.map, to, z.origin.z)) || fail("There's nothing there for it to stand on.");      // the height is found from where the area is now, not from where the caster stands
  const at = { q: to.q, r: to.r, z: ground.z }, lay = aimArea(s, e, fx.name, z.area, Infinity, at), origin = lay.origin ?? at;
  lay.hexes.length > 0 || fail(`The engine cannot lay out ${fx.name} there.`);
  if (player && lay.hexes.some((h) => !sentLanding(s, h, origin.z))) fail(`Pick a place the party has seen for ${fx.name}: part of its area would lie where the party has not been.`);
  const zoneBefore = snapshot(s);
  // A creature on a surface players are not sent (a balcony, a loft the party has not made out) is neither a refusal nor caught by a player's move: the zone goes off on it only by the DM's hand (below).
  const onto = !s.encounter && sp.harmful ? lay.targets.find((t) => t.side !== e.side && knownTo(s, e, t) && !zoneBefore?.[t.id]?.has(fx.id) && (!player || standsSent(s, t))) : null;
  if (onto) return engage(s, e, onto, ev);      // the fight is with the one it would land on, wherever that is
  if (s.encounter) {
    need(s, e, time);
    if (time === 'action' && s.encounter.flags[`surge:${e.id}`] && s.encounter.flags[`magic:${e.id}`]) fail('The extra action from Action Surge can\'t be used for a Magic action.');
    if (time === 'action') s.encounter.flags[`magic:${e.id}`] = true;
    s.encounter.budget[time]--;
  }
  showPlace(s, e, ev);
  const before = zoneBefore, from = { q: z.origin.q, r: z.origin.r };
  ev.push({ type: 'act', actor: e.id, action: `again:${sp.id}`, name: sp.name, hexes: lay.hexes, targets: [] });
  ev.push({ type: 'zoneMoved', fx: fx.id, name: fx.name, by: e.id, from, to: { q: origin.q, r: origin.r } });
  shiftZone(s, ev, KIT, fx, { hexes: lay.hexes, origin });
  // A player's move: a creature the zone now holds, and did not before, that stands where players are not sent the ground (`standsSent`) is spared by the zone (`zone.spare`, which players are never sent,
  // view-fields.js), so it goes off on it neither now nor at its turns (either would tell the players something is there: the dice of its save would be rolled), and the DM alone is told (DEBT W104).
  const off = player && before ? Object.values(s.entities).filter((t) => !t.dead && !t.bond?.thing && t.pos && before[t.id] && !before[t.id].has(fx.id) && holds(s, fx, t) && !standsSent(s, t)) : [];
  for (const t of off) fx.zone.spare = [...(fx.zone.spare ?? []), t.id];
  if (off.length) ev.push({ type: 'manual', actor: null, name: fx.name, partial: true, text: `${leftOutText(fx.name, off)} The zone spares ${off.length === 1 ? 'it' : 'them'} from now on, at ${off.length === 1 ? 'its' : 'their'} turns too, until the spell ends.` });
  // Those the zone went off on are revealed, and the players are told of them before what happened to them (the `revealed` events are put ahead of the zone's own).
  const evAt = ev.length, found = [];
  for (const id of entered(s, ev, KIT, before)) if (s.entities[id]) reveal(s, s.entities[id], found);
  ev.splice(evAt, 0, ...found);
  if (sp.def.tier !== 'auto' && !ev.some((x) => x.type === 'manual' && !x.partial)) ev.push({ type: 'manual', actor: e.id, name: sp.name, text: sp.def.text, partial: true, standing: sp.def.tier, spell: sp.id });
  checkEnd(s, ev);
}

// Conjure Animals' pack ("when you move on your turn, you can also move the pack up to 30 feet to an unoccupied space you can see"; `zone.with: 'move'`). The ruling, in docs/specs/rules-expansion.md:
// it costs no action; in a fight only on its caster's own turn, once a turn, and only after the caster has moved at least 5 feet that turn (outside a fight there are no turns: no limit but the distance);
// the pack goes to the space named at once (it is intangible: it does not roll over what is between), which must be within the zone's distance of where it is, on the ground, with room for the whole
// space, unoccupied by a creature the caster's side knows of, and seen by the caster. A creature the caster's side does not know of in that space is neither a refusal (which would tell the players it
// is there) nor a silent overlap: the pack goes there, nothing goes off on that creature (it is not a creature the caster can see), and the DM alone is told. A creature newly within the area as it moves
// is made to save as one that entered (once a turn, `seen` and `foes` as the zone says); one already within it is not made to save again by the move.
function movePack(s, a, ev, e, fx) {
  const z = fx.zone, G = gridOf(s.map), to = a.to;
  (to && Number.isInteger(to.q) && Number.isInteger(to.r)) || fail(`Pick where ${fx.name} moves to.`);
  if (s.encounter && inFight(s, e.id)) {
    current(s) === e.id || fail(`${fx.name} moves when ${e.name} moves on its own turn.`);
    const bud = turnBudget(s, e);
    (bud && speedOf(s, e) * (1 + (bud.dashes | 0)) - bud.move >= FT) || fail(`${e.name} has not moved this turn: ${fx.name} moves when ${e.name} does.`);
    !thisTurn(s, z.movedOn) || fail(`${fx.name} has moved this turn.`);
  }
  const feet = G.dist(z.origin, to) * FT;
  feet > 0 || fail(`${fx.name} is there already.`);
  feet <= z.move || fail(`That is ${feet} ft. ${fx.name} moves ${z.move} ft.`);
  const ground = landing(s.map, to, z.origin.z) || fail(`There's nothing there for ${fx.name} to stand on.`);
  const origin = { q: to.q, r: to.r, z: ground.z };
  // A Cylinder (Conjure Celestial: "you can also move the Cylinder up to 30 feet") is no space a creature fills: it is laid out as it was cast, round the point, and may move onto a creature (that is what bathes it), so it asks for no room and no sight of the place.
  if (z.area.space === undefined) {
    // No `revealed` handling here, unlike the pack's branch: a Cylinder is no space, so a hidden creature it lands on is neither refused nor named (`entered` leaves out one the caster cannot see: `zone.seen`), and nothing is placed on it.
    const hexes = areaHexes(s, e, { area: z.area, range: 1 }, origin);
    hexes.length || fail(`${fx.name} has no ground there.`);
    const before = snapshot(s), from = { q: z.origin.q, r: z.origin.r };
    z.movedOn = turnKey(s);
    ev.push({ type: 'zoneMoved', fx: fx.id, name: fx.name, by: e.id, from, to: { q: origin.q, r: origin.r } });
    shiftZone(s, ev, KIT, fx, { hexes, origin });
    entered(s, ev, KIT, before);
    checkEnd(s, ev);
    return;
  }
  const lay = spaceOf(s, z.area, origin);
  lay.body.length === footprint({ size: z.area.space }, origin, G).length || fail(`${fx.name} needs room for its whole space there.`);
  const me = { size: z.area.space }, there = living(s).filter((t) => overlapAt(t, t.pos, me, origin, G));
  !there.some((t) => knownTo(s, e, t)) || fail(`${fx.name} goes to an unoccupied space: a creature stands there.`);
  canSee(s, e, spotOf(e, origin)) !== 'no' || fail(`${e.name} can't see that space.`);
  const before = snapshot(s), from = { q: z.origin.q, r: z.origin.r };
  z.movedOn = turnKey(s);
  ev.push({ type: 'zoneMoved', fx: fx.id, name: fx.name, by: e.id, from, to: { q: origin.q, r: origin.r } });
  if (there.length) ev.push({ type: 'manual', actor: e.id, name: fx.name, partial: true, text: `${fx.name} moved into the space where ${there.map((t) => t.name).join(' and ')} stands, which the caster's side does not know of. The pack is intangible and went there so that the players learn nothing; nothing goes off on ${there.length > 1 ? 'them' : 'it'} (the caster cannot see ${there.length > 1 ? 'them' : 'it'}). The DM decides what the spirits do.` });
  shiftZone(s, ev, KIT, fx, { hexes: lay.hexes, origin, body: lay.body });
  entered(s, ev, KIT, before);
  checkEnd(s, ev);
}

// The weapon a spell with an `imbue` step changes (imbue.js; docs/specs/on-hit.md, Decision 8): `a.weapon` names one of the weapons of the creature it works on
// (the key of its attack record, such as "quarterstaff"); with none named and only one that fits, that one. Refused, before anything is spent, when none fits
// or more than one does and none is named. Returns the key, or null for a spell that changes no weapon.
function imbueFor(s, e, sp, a, targets, ctx) {
  let step = null;
  walkSteps(sp.def.effects ?? [], (st) => { if (!step && 'imbue' in st) step = st; });
  if (!step) { a.weapon === undefined || fail(`${sp.name} changes no weapon: leave out "weapon".`); return null; }
  const holder = targets[0] ?? e, list = weaponsFor(s, holder, step.imbue, ({ fx }) => fx.source === e.id && fx.spell === sp.id), fits = list.filter(([, why]) => !why).map(([r]) => r);
  const nameOf = (r) => `${r.name} (${r.id})`;
  // What the caster may be told of another's gear: for a creature outside the party (and to a player), only whether it has a weapon this can change (a refusal that listed weapons and reasons would tell a player what a foe carries).
  const mine = ctx.role === 'dm' || holder.side === 'party';
  const none = `${holder.name} has no weapon ${sp.name} can change`;
  if (a.weapon === undefined) {
    if (fits.length === 1) return fits[0].id;
    if (fits.length > 1) fail(mine ? `Name the weapon ${sp.name} changes: ${fits.map(nameOf).join(', ')}.` : `${none}.`);
    fail(mine ? `${none}${list.length ? ` (${list.map(([r, why]) => `${r.name}: ${why}`).join('; ')})` : ' (it has no weapon)'}.` : `${none}.`);
  }
  typeof a.weapon === 'string' || fail('Name the weapon by its id.');
  const hit = list.find(([r]) => r.id === a.weapon);
  if (!hit || (hit[1] && !mine)) fail(mine ? `${holder.name} has no weapon "${a.weapon}".` : `${none}.`);
  if (hit[1]) fail(`${sp.name} can't change ${hit[0].name}: it is ${hit[1]}.`);
  return hit[0].id;
}

// The weapon a spell with a `weaponAttack` step attacks with (docs/specs/on-hit.md, Decision 8; stage O5, True Strike): `a.weapon` is the id of one of the caster's weapon attack records ("rapier", "handaxe-thrown"); left out, the only
// one that fits. A record fits when the engine can read it (made with its `die`: engine/resolve.js `weaponAttack`), its wielder is proficient with it ("a weapon with which you have proficiency") and nothing holds its hands
// (weapons.js `attackRefusal`). Refused, before anything is spent, when none fits, or more than one does and none is named. Returns the record, or null for a spell that attacks with no weapon.
function strikeFor(s, e, sp, a) {
  let step = null;
  walkSteps(sp.def.effects ?? [], (st) => { if (!step && 'weaponAttack' in st) step = st; });
  if (!step) return null;
  const why = (r) => !baked(r) ? 'it was made before the engine could change a weapon: remake it first (equip it, rest or level up)' : r.untrained ? `${e.name} is not proficient with it` : attackRefusal(s, e, r).replace(/\.$/, '');
  const list = (e.attacks ?? []).filter(isWeapon).map((r) => [r, why(r)]), fits = list.filter(([, w]) => !w).map(([r]) => r);
  const nameOf = (r) => `${r.name} (${r.id})`;
  if (a.weapon === undefined) {
    if (fits.length === 1) return fits[0];
    if (fits.length > 1) fail(`Name the weapon ${sp.name} attacks with: ${fits.map(nameOf).join(', ')}.`);
    fail(`${e.name} has no weapon ${sp.name} can attack with${list.length ? ` (${list.map(([r, w]) => `${r.name}: ${w}`).join('; ')})` : ' (it has no weapon)'}.`);
  }
  typeof a.weapon === 'string' || fail('Name the weapon by its id.');
  const hit = list.find(([r]) => r.id === a.weapon);
  hit || fail(`${e.name} has no weapon "${a.weapon}".`);
  if (hit[1]) fail(`${sp.name} can't attack with ${hit[0].name}: ${hit[1]}.`);
  return hit[0];
}

// The id of the stat block's feature a pack monster casts `spell` through when the cast names none (DEBT M6, stage 1), or undefined: a creature made
// from a pack monster (not a character) that does not know the spell the ordinary way, and a feature with `freeCast` that lists it, the one at will
// first, then the first with a use left, else the first (whose refusal says that no use is left).
function blockVia(e, spell) {
  if (e.kind === 'pc' || typeof e.tpl !== 'string' || !Object.hasOwn(CONTENT.monsters, e.tpl) || typeof spell !== 'string' || (e.spells ?? []).includes(spell)) return undefined;
  const can = (e.feats ?? []).filter((f) => Array.isArray(f.freeCast?.spells) && f.freeCast.spells.includes(spell) && !f.freeCast.cost);
  return (can.find((f) => f.freeCast.atWill) ?? can.find((f) => (e.uses?.[f.id] ?? 0) > 0) ?? can[0])?.id;
}
function castSpell(s, a, ctx, ev, item) {
    const e = ent(s, a.actor); control(s, e, ctx);
    confusedOnly(s, e, 'cast a spell');
    let sp = Object.hasOwn(SPELLS, a.spell) ? SPELLS[a.spell] : undefined;      // an own entry only: `SPELLS['__proto__']` is no spell (#1378)
    if (item) for (const k of ['via', 'slot', 'metamagic', 'empower', 'overchannel', 'repel', 'ritual']) a[k] === undefined || fail(`"${k}" is not for a spell cast from ${item.name}.`);
    // Cast through a feature (`a.via`, a feature with `freeCast`: Divine Intervention): any spell
    // of its list up to its level, prepared or not, with no slot, as part of the feature's action,
    // for one of its uses. A feature that names its spells (`freeCast.spells`: Magic Initiate's level 1
    // spell) casts one of them at its own level and casting time, with no slot, for one of its uses.
    // A pack monster casts from its stat block (DEBT M6, stage 1; engine/sheets.js, `blockCasts`): the DM names the spell, and the feature of
    // its Spellcasting (or Misty Step ...) that lists it is the one cast through, unless the action names one (`via`).
    const viaId = a.via !== undefined ? a.via : !item ? blockVia(e, a.spell) : undefined;
    const via = viaId !== undefined ? (featOf(e, viaId)?.freeCast ? featOf(e, viaId) : fail(`${e.name} has no feature that casts spells that way.`)) : null;
    // Since #232 (Eldritch Invocations, Contact Patron): `atWill`, no uses spent; `self`, only on its
    // caster; `dark`, only while the caster is in Dim Light or Darkness (One with Shadows); `time`, cast
    // in that time instead of its own (Pact of the Chain: a Magic action); `sureSave`, the caster
    // succeeds on the spell's own saves (Contact Patron); `maxTemp`, Temporary Hit Point dice at their
    // highest (Fiendish Vigor).
    if (via) {
      const fc = via.freeCast;
      (sp && (fc.spells ? fc.spells.includes(a.spell) : (sp.def.classes ?? []).includes(fc.list) && sp.level <= fc.maxLevel)) || fail(`${via.name} can't cast that spell.`);
      // `freeCast.cost` (Wild Companion: a spell slot or a use of Wild Shape; docs/specs/companions.md, C9b): the caster says which in
      // `a.pay`, 'slot' (as an ordinary cast: `a.slot`) or 'uses' (one use of the named feature), never both, all checked here.
      if (fc.cost) {
        const pool = featOf(e, fc.cost.uses);
        a.pay === 'slot' || a.pay === 'uses' || fail(`Choose what ${via.name} spends: pay "slot" (a spell slot) or "uses" (a use of ${pool?.name ?? fc.cost.uses}).`);
        if (a.pay === 'uses') {
          a.slot === undefined || fail(`${via.name} spends a spell slot or a use of ${pool?.name ?? fc.cost.uses}, not both: leave out the slot.`);
          (pool && (e.uses[pool.id] ?? 0) > 0) || fail(`${e.name} has no uses of ${pool?.name ?? fc.cost.uses} left.`);
        }
      } else {
        a.pay === undefined || fail(`${via.name} spends nothing that could be chosen: leave out "pay".`);
        (fc.atWill || (e.uses[via.id] ?? 0) > 0) || fail(`${e.name} has no uses of ${via.name} left.`);
        a.slot === undefined || fail(`${via.name} casts a spell ${fc.level !== undefined ? `at level ${fc.level}` : 'at its own level'}, without a slot.`);
      }
      // `freeCast.level` (#1042): every spell it names is cast as from a slot of that level, with no slot spent. It is not for a cantrip, and not below the spell's own level (the linter holds that too).
      if (fc.level !== undefined) (sp.level >= 1 && sp.level <= fc.level) || fail(`${via.name} casts ${sp.name} at level ${fc.level}, which a ${sp.level === 0 ? 'cantrip' : `level ${sp.level} spell`} cannot be.`);
      if (fc.self) [a.target, ...(a.targets ?? [])].every((id) => id === undefined || id === e.id) || fail(`${via.name} casts ${sp.name} on ${e.name} only.`);
      if (fc.dark) lightAt(s, e.pos) !== 'bright' || fail(`${via.name} works only while ${e.name} is in Dim Light or Darkness.`);
    } else if (!item) (sp && e.spells.includes(a.spell)) || fail(`${e.name} doesn't know that spell.`);
    else sp || fail(`${item.name} casts a spell the engine does not know.`);
    // Ritual casting (docs/specs/rules-expansion.md, "Ritual casting (as built)"): no slot, ten minutes longer. Every refusal is here, before anything is spent or changed.
    (a.ritual === undefined || typeof a.ritual === 'boolean') || fail('`ritual` is true or false.');
    const ritual = a.ritual === true;
    if (ritual) {
      sp.def.ritual === true || fail(`${sp.name} is not a Ritual spell.`);
      !via || fail(`${via.name} casts a spell without a slot already: a Ritual is cast the ordinary way.`);
      s.encounter === null || s.encounter === undefined || fail(`${sp.name} can't be cast as a Ritual during a fight: it takes ${RITUAL_MINUTES} minutes longer than normal.`);
      (a.slot === undefined || a.slot === sp.level) || fail(`A Ritual is cast at the spell's own level (${sp.level}): leave out the slot or name that level.`);
      for (const k of ['metamagic', 'empower', 'overchannel', 'repel']) a[k] === undefined || fail(k === 'metamagic' ? 'Metamagic cannot be used on a Ritual.' : `"${k}" is not for a Ritual.`);
      e.spells.includes(a.spell) || fail(`${e.name} doesn't have ${sp.name} prepared: a Ritual is cast from a prepared spell.`);
    }
    // A companion that can't attack (a familiar) makes no attack roll by a spell either (review of #313, M3).
    if (e.bond?.noAttack) { let roll = false; walkSteps(sp.def.effects ?? [], (st) => { if ('attack' in st || 'weaponAttack' in st) roll = true; }); !roll || fail(`${e.name} can't attack, and ${sp.name} makes an attack roll.`); }
    // A spell cast right after a hit is a choice made at the hit (engine/resolve.js, castOnHit), never cast by hand (docs/specs/on-hit.md, Decision 2).
    !sp.def.hit || fail(`${sp.name} is cast right after a hit: answer the question when the attack hits, or name it in \`onHit\` on the attack.`);
    up(e) || fail(`${e.name} is down.`);
    able(e);
    if (sp.time === 'reaction') fail(sp.def.reaction
      ? `${sp.name} is cast as a Reaction, by ${e.name}'s standing instruction for it (set it with the reactions on the sheet).`
      : `${sp.name} is cast as a Reaction. The engine does not handle that yet; the DM applies it.`);
    // A whole form (Polymorph): "it can't speak or cast spells"; a spell with a Verbal component is speaking, and the form's gear does not work either (so a cast from an item is no different).
    !e.form || fail(e.form.whole ? `${e.name} can't speak or cast spells in the form of a ${e.form.name}${(item ? item.comps : sp.def.components ?? []).includes('v') ? `, and ${sp.name} has a Verbal component` : ''}.` : `${e.name} can't cast spells in the form of a ${e.form.name}.`);
    // Merged with stone (Meld into Stone): "you can cast spells on yourself", and nothing else. One message for every other spell, whatever it is aimed at.
    if (e.melded) {
      const ids = a.targets !== undefined ? a.targets : a.target !== undefined ? [a.target] : [];
      (sp && (sp.aim === 'self' || (sp.aim === 'creature' && Array.isArray(ids) && ids.length > 0 && ids.every((id) => id === e.id)))) || fail(`${e.name} is merged with the stone and can cast only spells aimed at itself.`);
    }
    // Stepping into stone takes a creature on its own two feet: not one that is carried, nor one that carries another.
    if (sp?.aim === 'wall' && sp.def.effects.some((st) => 'meld' in st)) !(e.riding || e.rider) || fail(`${e.name} can't merge with stone while mounted or carrying a rider.`);
    const unfit = untrainedGear(e);
    unfit.length === 0 || fail(`${e.name} can't cast spells: ${unfit.join(' and ')} worn without training (SRD Armor Training).`);
    const barred = castBar(s, e);      // Befuddlement: until the save at the end of 30 days passes, or Greater Restoration, Heal or Wish ends it (its effect also carries `noSpells`, as Rage's does, for the readers of that: below, rolls.js, resolve.js, ai.js)
    const raging = effectsOf(s).find((fx) => fx.source === e.id && fx.noSpells);
    if (!barred && raging) fail(`${e.name} can't cast spells during ${raging.name}.`);
    if (barred) fail(`${e.name} can't cast spells: ${barred.name} holds it (it repeats the save at the end of every ${barred.parts.find((q) => q.noCast && !q.ended && q.target === e.id).noCast.days} days; Greater Restoration, Heal or Wish ends it).`);
    const paysSlot = !!via?.freeCast.cost && a.pay === 'slot';      // a cast through a feature that spends a slot as the caster chose
    const asAction = !!via?.freeCast.list || via?.freeCast.time === 'action';      // Divine Intervention, Pact of the Chain: the spell is a Magic action
    if (!sp.turn && s.encounter && !asAction) fail(`${sp.name} takes longer than a turn to cast, so it can't be cast during a fight.`);
    let time = asAction ? 'action' : sp.time;

    // A choice made in casting (Guidance's skill, Resistance's damage type): `a.choice`.
    const pick = sp.def.choice;
    if (pick?.of === 'ward') {
      const list = pick.from ?? CHOICES.ward;
      (Array.isArray(a.choice) && a.choice.length >= 1 && new Set(a.choice).size === a.choice.length && a.choice.every((x) => list.includes(x))) || fail(`Choose one or more kinds of creature for ${sp.name} (${list.join(', ')}), as a list.`);
      (a.reverse === undefined || typeof a.reverse === 'boolean') || fail('`reverse` is true or false.');
      (sp.def.zone?.ward !== 'bar' || a.reverse !== true) || fail(`${sp.name} has nothing to reverse.`);
    } else a.reverse === undefined || fail(`${sp.name} has nothing to reverse.`);
    // A colour (#1358, Faerie Fire's blue, green or violet) may be left out: saved games, the AI and a cast made before the choice existed name none, and the outline is then as it was before (resolve.js `outlineObjects`).
    // A Teleport to a place of the world (`node`, engine/teleports.js): how well the caster knows it is the table's to say, not the caster's. Only the DM may choose it for one casting.
    const unasked = pick?.of === 'familiarity' && a.node !== undefined && sp.def.effects.some((st) => st.node === true) && (ctx.role !== 'dm' || a.choice === undefined);
    if (pick && pick.of !== 'ward' && !unasked && !((pick.of === 'colour' || pick.of === 'lightForm') && a.choice === undefined)) (pick.from ?? CHOICES[pick.of]).includes(a.choice) || fail(chooseWords(pick, sp.name));
    // A zone may spare creatures the caster names (Spirit Guardians): `a.spare`.
    const zoneDef = sp.def.zone;
    if (a.spare !== undefined) {
      zoneDef?.spare || fail(`${sp.name} spares nobody by choice.`);
      (Array.isArray(a.spare) && a.spare.length <= 100 && a.spare.every((id) => typeof id === 'string' && Object.hasOwn(s.entities, id))) || fail('Name the creatures it spares.');
    }
    // The caster's lights (Conjure Celestial: "For each creature you can see in the Cylinder, choose which of these lights shines on it"; docs/specs/rules-expansion.md, "Build notes: Conjure Celestial's
    // lights (#1395)"): `a.lights` is { [creature id]: 'healing' | 'searing' | 'none' }, for a spell whose zone says `lights: true` (content/schema.js) and goes off as it appears
    // (`atCast`). A creature not named gets the light of its side, so a cast that names nobody plays as it always did. `lights` is not one of the fields apply() checks for creature ids
    // (it is a map, not a list), so it is checked here in the same words: an id a player names that the party does not know of is an id that names nothing, before its value is looked at.
    let sides = null;
    if (a.lights !== undefined) {
      (zoneDef?.lights && zoneDef.atCast) || fail(`${sp.name} has no lights to choose.`);
      const L = a.lights, words = `Name a light for each creature: { id: ${[...Object.keys(LIGHTS), 'none'].map((k) => `"${k}"`).join(' | ')} }.`;
      (L && typeof L === 'object' && !Array.isArray(L) && Object.keys(L).length <= 100) || fail(words);
      sides = {};
      for (const id of Object.keys(L)) {
        const t = Object.hasOwn(s.entities, id) ? s.entities[id] : null;
        if (!t || (ctx.role !== 'dm' && unknown(s, t))) fail('No such creature.');
        (typeof L[id] === 'string' && (L[id] === 'none' || Object.hasOwn(LIGHTS, L[id]))) || fail(words);
        sides[id] = L[id] === 'none' ? 'none' : LIGHTS[L[id]];
      }
    }
    // Who or what it is aimed at. A spell aimed at creatures takes `target` (one) or `targets`.
    const slot = item ? item.level : ritual ? sp.level : sp.level > 0 ? (via?.freeCast.level ?? a.slot ?? sp.level) : 0;      // a free cast at a level (`freeCast.level`) is as from a slot of it
    const casterLevel = item ? 1 : e.level;           // an item casts at the lowest caster level
    // `higher.slot.size` (Fog Cloud, Confusion): the area is larger for each slot level above the spell's own, for the cells laid out, the zone and the terrain alike (all read `sp.area`).
    if (sp.area && sp.def.higher?.slot?.size) sp = { ...sp, area: areaAt(sp.def, sp.area, slot) };
    if (item?.self) [a.target, ...(a.targets ?? [])].every((id) => id === undefined || id === e.id) || fail(`${sp.name} from ${item.name} targets ${e.name} only.`);
    const mm = metamagicFor(s, e, sp, a, slot);
    // Silence: no sound can be made inside its sphere, so a spell with a Verbal component cannot be cast from there (Subtle Spell leaves the component out).
    if (!mm.has.subtle && (item ? item.comps : sp.def.components ?? []).includes('v') && silentAt(s, e.pos)) fail(`${e.name} cannot cast ${sp.name} here: it has a Verbal component and ${e.name} stands in a Sphere of Silence.`);
    // A touch its familiar delivers (`a.deliver`): reached from the familiar, for its Reaction (checked now, spent below).
    const toucher = deliverFor(s, e, sp, a);
    // `again.open` (docs/specs/rules-expansion.md, "A spell's later action", the #1017 amendment): the cast only starts the spell. It names nothing and catches nobody, so its aim fields
    // (`hex`, `toward`, `target`, `targets`) are not read: neither needed nor refused (a field that is never looked at can tell a player nothing). The steps are the later action's (`againSpell`).
    const open = sp.def.again?.open === true;
    !(open && toucher) || fail(`${sp.name} touches nobody when it is cast: its caster uses it later.`);
    // Eldritch Spear (`spellRange: { spell, add }`): that spell's range is longer by so many feet.
    const spear = (e.feats ?? []).reduce((n, f) => n + (f.spellRange?.spell === a.spell ? f.spellRange.add : 0), 0);
    // The range grown by character level (`higher.range`: Spare the Dying) is the spell's own before a Metamagic or the Spear changes it.
    const grown = typeof sp.range === 'number' ? rangeAt(sp.def, casterLevel) : sp.range;
    // True Strike's range is Self, and its attack is the weapon's: the target is reached by the weapon's reach or range, as an attack with it would be (engine/attacks.js `checkRange`).
    const strike = strikeFor(s, e, sp, a), range = strike ? (strike.type === 'melee' ? strike.reach : strike.range[1]) : typeof (mm.range ?? grown) === 'number' && spear ? (mm.range ?? grown) + spear : mm.range ?? grown;
    const most = targetCount(sp.def, casterLevel, Math.max(slot, sp.level) + (mm.has.twinned ? 1 : 0));
    let targets = [], hexes = null, areaOrigin = null, object = null, wall = null, spaceBody = null, point = null, onThing = null;
    let unreached = false;      // a player's Dispel Magic at a place whose line only what players are not sent blocks (`aimPoint`, DEBT W103 (4)): run as if clear, the DM told
    // Wall of Stone: a `wall` step. The cast names its `panels` (up to 10 of { a: [x, y], b: [x, y] } in feet), or a place for a straight wall (`hex`, and `toward` to say which way it runs); `thick` (default true) picks the 6-inch form,
    // `side` ('near', the caster's, or 'far') the side a creature the wall cuts is pushed to, `level` the level (default the caster's). All checked here, before anything is spent.
    const wallStep = sp.def.effects.find((st) => st && 'wall' in st);
    wallStep || ['panels', 'thick', 'side', 'level'].every((k) => a[k] === undefined) || fail(`${sp.name} is not a wall of panels.`);
    let plan = null;
    a.except === undefined || (sp.aim === 'area' && sp.def.effects.some((st) => 'overgrow' in st)) || fail(`${sp.name} has no part of its area to leave out.`);
    let laidOff = false;      // a player's shaped wall or cube laid on the ground players are sent where a level they are not sent is nearer the height asked (world.js `aimArea`, #1436): told to the DM alone
    let except = null;       // Plant Growth: the cells of its area the caster leaves out ("The caster can exclude areas of any size"), as keys
    // Globe of Invulnerability: a spell of a level below the Globe's (its slot level less one; a spell cast with a higher slot "takes on the higher level for that casting", SRD, so the slot counts) cast from outside it cannot affect anything within it. A spell
    // aimed at creatures may target one inside, and has no effect on it (as an invalid target: `warded`, below); the inside is left out of the area of one aimed at an area. What the caster stands in is judged by where it stands, never by who is hidden in it.
    const globes = globesOf(s).filter((fx) => Math.max(slot, sp.level) <= fx.level - 1 && !inGlobe(s, fx, e)), globed = (x) => globes.some((fx) => inGlobe(s, fx, x));
    if (open) targets = [];      // nothing is aimed at
    else if (wallStep) {
      plan = wallPlan(s, e, sp.name, wallStep.wall.panels, range, a, ctx.role !== 'dm');
      hexes = plan.cells;
    } else if (sp.aim === 'area') {
      // A wall (a placed Line) may say which way it runs: `toward`, a space on its line (absent, it runs across the line from the caster to `hex`).
      a.toward === undefined || (sp.area.placed && a.toward && Number.isInteger(a.toward.q) && Number.isInteger(a.toward.r)) || fail(sp.area.placed ? `Name a space ${sp.name} runs toward.` : `${sp.name} is not a wall: it has no direction to choose.`);
      // A wall the caster shapes (#1105): `path` (Wind Wall), the wall's cells in order, or `ring: true` (Wall of Thorns, Wall of Fire), the cells round the space aimed at. Only where the spell's entry allows it; the old straight wall is
      // what a cast with neither gets. Everything about the cells is checked in `aimArea` (`shapedWall`), before anything is spent.
      let form;
      // Fire Storm's cubes (#1109): `cubes`, 1 to `count` spaces, each the near face of a 10-foot cube; checked in `aimArea`, before anything is spent. A spell with a `count` takes nothing else, and no other spell takes `cubes`.
      if (sp.area.count > 1) {
        a.cubes !== undefined || fail(`Name the cubes of ${sp.name}: a list of { q, r } spaces, one for each cube.`);
        (a.path === undefined && a.ring === undefined && a.hex === undefined && a.toward === undefined) || fail(`${sp.name} is laid out by its cubes: leave out "hex", "toward", "path" and "ring".`);
        (Array.isArray(a.cubes) && a.cubes.length >= 1 && a.cubes.length <= sp.area.count && a.cubes.every((c) => c && Number.isInteger(c.q) && Number.isInteger(c.r))) || fail(`Name ${sp.name}'s cubes as a list of 1 to ${sp.area.count} { q, r } spaces.`);
        form = { cubes: a.cubes.map((c) => ({ q: c.q, r: c.r })), player: ctx.role !== 'dm' };
      } else if (a.cubes !== undefined) fail(`${sp.name} is not laid out in cubes.`);
      else if (a.path !== undefined || a.ring !== undefined) {
        (a.path === undefined || a.ring === undefined) || fail(`Name a path or a ring for ${sp.name}, not both.`);
        a.toward === undefined || fail(`${sp.name} is shaped by its ${a.path !== undefined ? 'path' : 'ring'}: leave out "toward".`);
        if (a.path !== undefined) {
          sp.area.path || fail(`${sp.name} is not shaped along a path.`);
          a.hex === undefined || fail(`Name the cells of ${sp.name}'s path, or a place for a straight wall, not both.`);
          (Array.isArray(a.path) && a.path.length <= 100 && a.path.every((c) => c && Number.isInteger(c.q) && Number.isInteger(c.r))) || fail(`Name ${sp.name}'s path as a list of { q, r } spaces.`);
          a.path.length >= 1 || fail(`Name at least one space for ${sp.name}.`);
          a.path.length <= sp.area.size / FT || fail(`${sp.name} is up to ${sp.area.size} feet long: at most ${sp.area.size / FT} spaces.`);
          form = { path: a.path, player: ctx.role !== 'dm' };
        } else {
          (sp.area.ring && a.ring === true) || fail(sp.area.ring ? '`ring` is true or left out: true lays the wall as a ring.' : `${sp.name} cannot be a ring.`);
          form = { ring: true, player: ctx.role !== 'dm' };
          if (sp.area.ring.height !== undefined) sp = { ...sp, area: { ...sp.area, height: sp.area.ring.height } };      // the zone and the terrain keep the area they were cast with: a ring's own height
        }
      }
      // The side of a wall its caster chooses (`zone.side`, Wall of Fire): a straight wall has a left and a right, a ring an inside and an outside. Settled here, with the shape, before anything is spent.
      if (pick?.of === 'side') (form?.ring ? ['inside', 'outside'] : ['left', 'right']).includes(a.choice) || fail(chooseWords(pick, sp.name));
      // `terrain.onObject` (#2295, Darkness and Daylight: "you cast the spell on an object that isn't being worn or carried"): the cast may name a map object instead of a point, and the area is laid out round it and
      // goes with it (world.js `litFollow`). Checked before anything is spent, by what a player may name.
      if (a.object !== undefined && sp.def.terrain?.onObject === true) {
        (a.hex === undefined && a.toward === undefined) || fail(`Name an object or a place for ${sp.name}, not both.`);
        const o = aimObject(s, e, sp.name, range, a.object, ctx, 'light');
        !(o.held || o.glyph || o.portal || isPile(o)) || fail(`${sp.name} goes on an object that isn't worn or carried.`);
        onThing = { id: o.id, at: objectActor(s, o.id).pos };
      }
      ({ targets, hexes, origin: areaOrigin, unsent: laidOff } = aimArea(s, e, sp.name, sp.area, range, onThing ? onThing.at : a.hex, a.toward, form));
      if (onThing) areaOrigin = onThing.at;
      if (globes.length) { targets = targets.filter((x) => !globed(x)); hexes = hexes.filter((h) => !globes.some((fx) => fx.terrain.hexes.includes(col(h)))); }
      // A zone that rolls (Flaming Sphere) is a thing on the ground: "an unoccupied space", so not one a creature stands in.
      // A creature the caster does not know of does not count (as in a teleport's landing): the error must not tell a player it is there.
      if (sp.area.space) {
        // Conjure Animals: the pack is a space of that size at the point named (its anchor), and the area is laid out from it (zones.js `spaceOf`): the whole space must be on the map, unoccupied by a creature the caster's side knows of
        // (a hidden one in it is allowed, with no tell: the pack is intangible; the DM alone is told below), and seen by the caster ("an unoccupied space you can see").
        const G = gridOf(s.map), lay = spaceOf(s, sp.area, areaOrigin);
        lay.body.length === footprint({ size: sp.area.space }, areaOrigin, G).length || fail(`${sp.name} needs room for its whole space there.`);
        if (living(s).some((t) => knownTo(s, e, t) && overlapAt(t, t.pos, { size: sp.area.space }, areaOrigin, G))) fail(`${sp.name} appears in an unoccupied space: a creature stands there.`);
        canSee(s, e, spotOf(e, areaOrigin)) !== 'no' || fail(`${e.name} can't see that space.`);
        hexes = lay.hexes; spaceBody = lay.body;
      } else if (zoneDef?.move && sp.area.shape === 'sphere' && living(s).some((t) => knownTo(s, e, t) && standsIn(t, col(a.hex), areaOrigin?.z ?? e.pos.z, gridOf(s.map)))) fail(`${sp.name} appears in an unoccupied space: a creature stands there.`);
      // A pack or a circle goes off on nobody as it appears (it has no `atCast`): nobody is named as caught, which would only list the creatures near it.
      if (sp.area.space || zoneDef?.ward) targets = [];
      if (sp.area.choose) targets = chosen(e, sp.name, targets, a.targets, most);
      // `zone.seen` (Conjure Celestial: "each creature you can see in the Cylinder", #1194): as the zone's later triggers do (zones.js), a creature the caster cannot see is left out as it appears: not caught, not revealed, not named
      // by the cast's events, and its turn's one go not used. Judged as `kit.seen` does, on what the caster's side knows, never on who is there.
      if (zoneDef?.seen) targets = targets.filter((t) => t === e || KIT.seen(s, e, t));
      // A light is named only for a creature the spell shines on: one the caster sees in the area. One that is not there and one the caster cannot see there are refused in the same words, with no name,
      // so the refusal says nothing of where a creature the caster cannot see stands.
      if (sides) Object.keys(sides).every((id) => targets.some((t) => t.id === id)) || fail(`${sp.name} shines on the creatures ${e.name} can see in its area: a light was named for one that is not.`);
      // `terrain.gas` (#1364): a cloud of gas, fog or smoke has no effect in a space of a wind wall, so a creature that stands in the wall's spaces is not caught as it appears: not made to save, not revealed. Judged on where it stands, as the wall is
      // drawn to every player, so it depends on nothing hidden. A creature with one cell in the wall and another in the cloud outside it is caught.
      if (sp.def.terrain?.gas) { const walls = windGauges(s), keys = new Set(hexes.map(col)); if (walls.length) targets = targets.filter((t) => gasReaches(s, t, keys, walls)); }
      // `except`: cells of the area left out of what the spell does to the ground. Only a spell with an `overgrow` step has the choice; every cell must lie in the area (the cast event's own cells).
      if (a.except !== undefined) {
        const inside = new Set(hexes.map(col));
        (Array.isArray(a.except) && a.except.length <= 2000 && a.except.every((c) => c && Number.isInteger(c.q) && Number.isInteger(c.r))) || fail(`Name the cells ${sp.name} leaves out as a list of { q, r }.`);
        a.except.every((c) => inside.has(col(c))) || fail(`${sp.name} can only leave out cells within its area.`);
        except = [...new Set(a.except.map(col))];
      }
    } else if (sp.aim === 'creature' && sp.orObject === true && a.hex !== undefined) {
      a.object === undefined || fail(`Name an object or a place for ${sp.name}, not both.`);
      // Dispel Magic aimed at a place (`hex`): the lasting spells whose zone or changed ground covers it end (rolls.js `dispelArea`). No creature is named; the point is within range and seen.
      a.target === undefined && a.targets === undefined || fail(`Name a creature or a place for ${sp.name}, not both.`);
      point = aimPoint(s, e, sp.name, range, a.hex, ctx.role !== 'dm');
      if (point.unreached) { unreached = true; point = { q: point.q, r: point.r, z: point.z }; }
    } else if (sp.aim === 'creature' && sp.orObject && a.object !== undefined) {
      // Dispel Magic aimed at a glyph (`target.object`): one or the other, never both. A glyph the party does not know of is an id that names nothing (aimObject).
      a.target === undefined && a.targets === undefined || fail(`Name a creature or a glyph for ${sp.name}, not both.`);
      // Disintegrate aimed at an object (`orObject: 'disintegrate'`): the same, and the object is checked by what a player may name (`aimObject`: one answer for an object that is not there and one the party has not found).
      a.hex === undefined || fail(`${sp.name} is aimed at a creature or an object, not a place.`);
      object = aimObject(s, e, sp.name, range, a.object, ctx, sp.orObject === 'disintegrate' ? 'disintegrate' : 'glyph');
    } else if (sp.aim === 'creature') {
      targets = creatures(s, toucher ?? e, sp.name, { range, harmful: sp.harmful, repeat: sp.repeat, within: sp.within, most, spell: true, dead: sp.dead === true, ctx }, a);
      // A spell that needs a target wearing no armour (Mage Armor, #1564): a built character the engine knows to wear armour is refused here, before anything is spent (world.js `armourRefusal`).
      if (sp.noArmour) for (const t of targets) { const why = armourRefusal(t, sp.name, ctx.role !== 'dm'); if (why) fail(why); }
      // Prayer of Healing (`rest` on a step, #2295): a party creature it has worked on since its last Long Rest is refused here, before the slot and the ten minutes are spent. Any other is told apart only by the step, so a refusal says nothing of it.
      if (sp.def.effects.some((st) => st.rest !== undefined)) for (const t of targets) t.side === 'party' && t.prayed && fail(`${t.name} has had ${sp.name} since their last Long Rest.`);
    } else if (sp.aim === 'self') {
      targets = [e];
      // Light (a `light` step with `object: true`, #1536): the cast may name a map object the caster touches, which then sheds the light in the caster's place (objectsteps.js `lightObject`).
      // Checked now, before anything is spent, by what a player may name (`aimObject`: one answer for an object that is not there and one the party has not found).
      if (a.object !== undefined && sp.def.effects.some((st) => st.light !== undefined && st.object === true)) object = aimObject(s, e, sp.name, range, a.object, ctx, 'light');
    }
    else if (sp.aim === 'object') object = aimObject(s, e, sp.name, range, a.object, ctx);      // checked now, before anything is spent: one answer for an object that is not there and one the party does not know of
    else if (sp.aim === 'wall' && sp.def.effects.some((st) => ('cut' in st || 'meld' in st) && (st.ifChoice === undefined || st.ifChoice.includes(a.choice)))) wall = aimWall(s, e, sp.name, range, a.wall, ctx);      // checked now, before anything is spent: one answer for a wall that is not there and one the party does not know of (a shape that cuts nothing, Stone Shape's `other`, names no wall)
    // `target.creature.types` (Hold Person's Humanoid): a creature of another type is an invalid target. SRD 5.2.1, "Invalid Targets": "nothing
    // happens to that target, but if you used a spell slot to cast the spell, the slot is still expended." So the cast is made and paid for as
    // aimed, and those creatures are left out of what it does (`invalid`, below). One whose type the engine cannot tell is the DM's to judge.
    // Earthquake's fissures (`zone.fissures`, #1403): `a.fissures`, up to six of { from, to }, each end a cell on the edge of the circle, in the caster's order (zones.js `namedFissures`). Checked here,
    // before anything is spent, on the area's cells alone (the circle as it lies on the map: nothing of who stands where). A cast that names none opens none.
    let fissures = null;
    if (a.fissures !== undefined) {
      (zoneDef?.fissures === true && hexes) || fail(`${sp.name} opens no fissures.`);
      // A player's ends are on ground the party has explored: a cell whose tile the players are sent (`tileSent`: its region revealed and, under the light rule, made out). To a player the area
      // is its cells on such ground, so whether an end is on the edge never hangs on ground the players are not sent; the DM names any cell of the area's real edge.
      // Any tile of the cell's column that the players are sent makes it explored: only sent tiles are asked, so a tile of another level that they are not sent (a vault under or over the
      // ground they know) can neither hide the cell from this nor show it.
      const sent = (c) => surfaces(s.map, c).some((sf) => tileSent(s, sf.level.id, c));
      const named = ctx.role === 'dm' ? namedFissures(gridOf(s.map), new Set(hexes.map(col)), a.fissures, sp.name) : namedFissures(gridOf(s.map), new Set(hexes.filter(sent).map(col)), a.fissures, sp.name, sent);
      named.list || fail(named.problem);
      fissures = named.list;
    }
    const warded = sp.aim === 'creature' && globes.length ? new Set(targets.filter(globed)) : new Set();      // Globe of Invulnerability
    // A spell with a `pry` key (#1556: Command, Planar Binding) has no effect on a creature a lasting effect shields from such spells (`{ on: 'pry', op: 'immune' }`, Mind Blank: "no spell ... can ... control
    // its mind"): an invalid target, as above. The cast names only creatures the party knows of when a player sends it, so the shield is judged on a creature the party already knows is there.
    const pried = sp.aim === 'creature' && sp.def.pry ? targets.filter((t) => pryBarred(s, t) !== null) : [];
    const invalid = sp.aim === 'creature' ? [...new Set([...(sp.types ? targets.filter((t) => { const ty = creatureType(t); return ty !== null && !sp.types.includes(ty); }) : []), ...warded, ...pried])] : [];
    const untyped = sp.aim === 'creature' && sp.types ? targets.filter((t) => creatureType(t) === null && !warded.has(t)) : [];
    // Polymorph: the Beast's Challenge Rating must not be above the target's (its level, with none). Refused before anything is spent where the caster's side may know the number: the DM casting, or a target of the party. The rating of a creature
    // that is not of the party is not told to its players: the cast goes ahead, and the step does nothing and tells the DM alone (resolve.js `polymorph`).
    if (sp.aim === 'creature' && sp.def.effects.some((st) => 'polymorph' in st)) for (const t of targets) { const why = ctx.role === 'dm' || t.side === 'party' ? beastWhy(t, a.choice) : null; if (why) fail(why); }
    if (mm.has.careful) for (const id of a.careful) targets.some((t) => t.id === id) || fail('Careful Spell protects creatures the spell affects.');
    if (mm.has.heightened) targets.some((t) => t.id === a.heightened) || fail('Heightened Spell picks one target of the spell.');
    // A teleport goes where `a.hex` names (Misty Step), checked now, before anything is spent.
    // With no `hex` the engine has nowhere to take the caster and the DM moves it.
    const tpStep = sp.teleport ? sp.def.effects.find((x) => 'teleport' in x) : null;
    const unsentAt = [];      // a player's teleport to a place where something players are not sent would have refused it: told to the DM alone with the cast (DEBT W103 (5))
    let tpTo = tpStep && a.hex !== undefined ? teleportSpot(s, e, tpStep, a.hex, sp.name, ctx.role !== 'dm', unsentAt) : null;
    // A teleport that carries willing creatures (`bring`): the cast names them in `targets`, each checked now (world.js `carryPlan`) with the space it will land in.
    // A player's companion with no space to land in that players are sent is left behind for the DM (`left`, told with the cast below), never refused for (DEBT W103 (3)).
    const left = [], far = planFar(s, e, sp, a, ctx), carried = tpStep?.bring && !far ? carryPlan(s, e, sp.name, tpStep.bring, a.targets, tpTo, ctx.role !== 'dm', left) : [];
    // A move to a chosen space (Telekinesis): the cast names it in `hex`, and it must suit the creature moved, now.
    if (sp.chosen) { targets.length === 1 || fail(`${sp.name} moves one creature.`); tpTo = chosenSpot(s, e, targets[0], sp, a.hex, range, ctx.role !== 'dm', unsentAt); }
    // A summon names its choices and a space for each creature (`a.summon`), checked now, before anything is spent.
    const summoning = summonFor(s, e, sp, a, Math.max(slot, sp.level), range, ctx, via?.freeCast);
    const evo = item ? {} : evokerFor(e, sp, a, slot, via, targets);
    const repel = repelFor(e, sp, a);
    // The weapon attack's own refusals, as the `attack` action has them, before anything is spent: Storm of Vengeance's cloud for a ranged one, an Antilife Shell for a melee one.
    if (strike) for (const t of targets) { const why = strike.type === 'ranged' ? rangedBarred(s, e, t, strike) : shellRefusal(s, e, t, strike.reach); if (why) fail(why); }
    const weapon = strike ? strike.id : imbueFor(s, e, sp, a, targets, ctx);
    // Glyph of Warding: the cell or container, the trigger and the stored spell, all checked now, before anything is spent.
    const glyph = planGlyph(s, e, sp, a, ctx, slot, { item, via });
    // Teleportation Circle: the circle named, the cells it is drawn on, all checked now, before anything is spent.
    const portal = planPortal(s, e, sp, a, ctx);
    const lamps = planLamps(s, e, sp, a, ctx, range);      // Dancing Lights: where its lights go, checked now

    // What it costs.
    if (sp.level > 0 && (!via || paysSlot) && !item && !ritual) {
      (Number.isInteger(slot) && slot >= sp.level && slot <= 9) || fail(`${sp.name} needs a spell slot of level ${sp.level} or higher.`);
      e.slots[slot] > 0 || fail(`${e.name} has no level ${slot} spell slots left.`);
    }
    // The table rule for spell materials (materials.js): refused here with the rest, and what is used up is taken below, where the cast is not countered.
    const matOpts = { item, via, subtle: mm.has.subtle };
    { const m = materialsFor(s, e, sp, matOpts); m.ok || fail(m.why); }
    const aimed = !open && !object && (sp.aim === 'area' || sp.aim === 'creature');      // an open cast harms nobody: it starts no fight; nor does one aimed at a map object (Disintegrate)
    // E23 as amended by #585: under the table rule `strikeFirst` ('casts' or 'all'; resolve.js strikesFirst) and no
    // fight, a harmful cast lands and then the fight starts (landThenFight, below). Otherwise (the SRD's way, and a new table's) a harmful
    // cast that catches a foe outside a fight starts the fight and is not cast: the caster casts it on its turn, and is told so.
    // #2057: the fight holds every creature it catches or targets, however far. A cast that catches no foe the caster's side knows of is cast, as over empty ground; if it has caught one that
    // was hidden or hiding, in a place shown, the fight starts after it (landThenFight), so that nobody can hurt or probe for hidden creatures for free.
    const outside = !s.encounter && sp.harmful && aimed;
    // A pack (`area.space`, Conjure Animals) names nobody as it appears, but it is not set up beside a foe before Initiative: whom it catches is who stands in its reach.
    const reach = outside && sp.area?.space && hexes ? new Set(hexes.map(col)) : null;
    const meant = reach ? living(s).filter((t) => t !== e && Math.abs((t.pos.z ?? 0) - (areaOrigin?.z ?? e.pos.z ?? 0)) <= sp.area.size && footprint(t, t.pos, gridOf(s.map)).some((c) => reach.has(col(c)))) : targets;
    const caught = outside ? meant.filter((t) => !t.dead && castKnows(s, e, t)) : [];
    const foes = caught.filter((t) => hostile(e, t));
    const met = outside ? meant.filter((t) => !t.dead && hostile(e, t) && !unseenCreature(s.map, t, (c) => aloft(s, c))) : [];      // read before the cast moves anybody
    const first = outside && strikesFirst(s, e, meant, 'cast', ctx);
    if (foes.length && !first) {
      castFight(s, e, caught, ev, { target: sp.aim === 'area' ? null : caught.includes(targets[0]) ? targets[0] : foes[0] });
      const text = `${sp.name} was not cast: Initiative comes first. Nothing was spent; cast it on your turn`;
      // To the players only for a creature of their own: what a monster meant to cast is the DM's.
      ev.push(e.side === 'party' ? { type: 'note', id: e.id, text } : { type: 'manual', actor: e.id, name: sp.name, partial: true, text: `${e.name}'s ${sp.name} was not cast: Initiative comes first. Nothing was spent; cast it on its turn.` });
      return;
    }
    const lands = outside ? { ...strikeStart(s, ev), time, slotted: sp.level > 0 && (!via || paysSlot) && !item && !ritual, foe: foes.length > 0 || met.length > 0, met: met.map((t) => t.id) } : null;
    const done = () => { if (lands) landThenFight(s, e, sp, meant, ev, lands); checkEnd(s, ev); };
    const slotFlag = s.encounter ? s.encounter.flags.slot : undefined;
    const slotted = sp.level > 0 && (!via || paysSlot) && !item && !ritual;
    if (mm.has.quickened) time = 'bonus';
    if (lands) lands.time = time;
    if (s.encounter) {
      need(s, e, time);
      if (mm.has.quickened && s.encounter.flags.slot) fail('Quickened Spell can\'t be used after a level 1+ spell this turn.');
      if (slotted && s.encounter.flags.slot) fail('Only one spell slot can be spent per turn.');
      // Action Surge gives an action that can't be the Magic action: with it, one action spell a turn.
      if (time === 'action' && s.encounter.flags[`surge:${e.id}`] && s.encounter.flags[`magic:${e.id}`]) fail('The extra action from Action Surge can\'t be used to cast a spell.');
      // #2391: a spell aimed at the dead also takes a body that lies inside the arena though it is not in the order (it died before Initiative). `creatures` has judged it (dead, a body, reach, the path).
      if (sp.aim === 'creature') for (const t of targets) targetable(s, t) || (sp.dead === true && t.dead && !!s.encounter.arena[col(t.pos)]) || fail(`${t.name} is outside the battle.`);
      if (time === 'action') s.encounter.flags[`magic:${e.id}`] = true;      // after the last refusal above: a refused cast sets nothing (review R3, #617)
      s.encounter.budget[time]--;
      if (slotted) s.encounter.flags.slot = true;
    }
    if (slotted) e.slots[slot]--;
    if (glyph?.stored) e.slots[glyph.stored.slot]--;
    if (toucher && s.encounter) toucher.reactionUsed = true;
    if (via?.freeCast.cost) { if (a.pay === 'uses') e.uses[via.freeCast.cost.uses]--; }
    else if (via && !via.freeCast.atWill) e.uses[via.id]--;
    if (mm.cost) e.uses[mm.pool] -= mm.cost;
    if (mm.has.quickened && s.encounter) s.encounter.flags.slot = true;      // and no level 1+ spell after it this turn
    if (mm.list.length) ev.push({ type: 'std', id: e.id, action: `Metamagic: ${mm.names.join(', ')}` });
    // From an item: its charges and its event now; a scroll of a spell above its reader's level may fade.
    // `freeCast.components: 'none'` (Wild Companion): no Material component, so a costly one hides nothing and gives nothing to see.
    const noMaterial = via?.freeCast.components === 'none';
    const comps = item ? item.comps : (sp.def.components ?? []).filter((c) => !(noMaterial && c === 'm'));
    if (item) {
      item.spend(e);
      if (item.check && !item.check(e)) { item.done?.(e); return done(); }
    }
    if (comps.includes('v') && !mm.has.subtle) unhide(s, e, ev, 'spell');      // a Verbal component gives a hiding caster away
    showPlace(s, e, ev);
    // Someone who sees it being cast may counter it (Counterspell). Then it dissipates with no
    // effect: the action or Bonus Action is wasted, but a spell slot is not expended (SRD), and so
    // does not count as the one slot this turn.
    // Subtle Spell: nothing to see being cast, unless a Material component with a cost or one the spell consumes is left.
    endWards(s, ev, e.id, `${e.name} cast a spell`);                    // Sanctuary: the warded creature casts a spell
    const acting = actsParts(s, e.id);                                   // Invisibility ends after the cast, so the spell's own attack roll has its Advantage (#1206); what the cast gives is not ended                    // Sanctuary: the warded creature casts a spell
    // A casting of a minute or longer moves the clock (C3 decision 12, C4 decision 5), before the spell's own time is counted. A creature the party does not know of (one the DM hid, one out of sight) moves it
    // too (DEBT W82 (1), the owner's answer): players are sent what they are sent when the DM moves the clock by the same minutes with `advanceTime` (the same `time` event, dying rolls, dawns and endings;
    // `timePasses` and `advanceTime` send the same shape), and nothing of the creature, since its own events are left out of their view. The DM, alone, is told the clock moved because of it.
    const castMinutes = (CAST_MINUTES[time] ?? 0) + (ritual ? RITUAL_MINUTES : 0);
    if (!s.encounter && castMinutes) {
      const quiet = unknown(s, e);
      timePasses(s, ev, castMinutes);
      if (quiet) ev.push({ type: 'manual', actor: e.id, name: sp.name, partial: true, text: `${e.name}'s casting of ${sp.name}${ritual ? ' as a Ritual' : ''} takes ${ritual ? `${castMinutes} minutes` : sp.def.time === 'hour' ? 'an hour' : sp.def.time === 'minute' ? 'a minute' : sp.def.time}. The party does not know of ${e.name}, so the engine moved the clock as ${castMinutes === 1 ? 'a minute' : `${castMinutes} minutes`} of advanceTime would: players are told the time passed and nothing of ${e.name}.` });
    }
    const counteredBy = mm.has.subtle && !(sp.def.costly && !noMaterial) ? null : counterWindow(s, e, sp, ev, comps);
    if (counteredBy) {
      if (glyph?.stored) e.slots[glyph.stored.slot]++;
      if (slotted) { e.slots[slot]++; if (s.encounter) { if (slotFlag) s.encounter.flags.slot = slotFlag; else delete s.encounter.flags.slot; } }
      ev.push({ type: 'countered', id: e.id, spell: a.spell, name: sp.name, by: counteredBy });
      endActs(s, ev, e.id, `${e.name} cast a spell`, acting);
      return done();
    }
    item?.done?.(e);                                    // a scroll crumbles once its spell is cast
    // Caught in the area: no longer unseen. A summon is aimed at its caster only in form (its targets are the spaces
    // it names), so it does not show a caster the DM hid: the creature appears, its caster stays unknown.
    // A zone that affects nobody as it appears (no `atCast`: Guardian of Faith) catches nobody, so it gives away nobody standing in its area.
    const zoneDef0 = sp.def.zone;
    // A lit sphere with no step that works on a creature (Daylight) catches nobody either: the light shows what stands in it, it does not find it (a hidden creature stays hidden).
    const lightOnly = !!sp.def.terrain?.light && sp.def.effects.every((x) => x.manual !== undefined || x.zones !== undefined);
    // A spell of the caster's own that the cast put on a map object (Light, #1536) is aimed at its caster only in form, as a summon is: it does not show a caster the DM hid.
    const onObject = !!object && sp.aim === 'self';
    if (!lightOnly && !onObject && (!zoneDef0 || zoneDef0.atCast)) for (const t of targets) if (!(summoning && t === e)) reveal(s, t, ev);

    // What it does: run its effect steps.
    const st = item ? { dc: item.dc, attack: item.attack } : spellStats(e, s, sp.id), { steps, unscaled } = scaleSteps(sp.def, casterLevel, slot);
    const healMod = item ? item.healMod : mod(e.abil[castAbilOf(e, sp.id)] ?? 10);
    if (pick) chooseIn(steps, pick.of, far?.row ?? a.choice);
    // A cast the engine takes across the world, or home, whole: what the entry leaves to the DM on a table with no atlas is not said.
    if (far) steps.splice(0, steps.length, ...steps.filter((x) => x.manual === undefined));
    // `freeCast.ends` (Wild Companion: a Long Rest; docs/specs/companions.md, C9b): more endings on the bond this cast makes,
    // put on this cast's own copy of the steps, so the spell's data and any other cast of it are unchanged.
    if (via?.freeCast.ends) walkSteps(steps, (x) => { if ('summon' in x && x.bond) x.bond.ends = [...new Set([...(x.bond.ends ?? []), ...via.freeCast.ends])]; });
    // Repelling Blast: a hit with the spell's attack pushes a Large or smaller target so many feet away.
    if (repel) walkSteps(steps, (x) => { if ('attack' in x || 'weaponAttack' in x) (x.onHit ??= []).push({ move: repel, dir: 'away', largest: 'large' }); });
    if (mm.has.transmuted) walkSteps(steps, (st) => { if ('damage' in st && TRANSMUTE.includes(st.type)) st.type = a.transmute; });
    // A countered cast never gets here: it keeps its slot, and its materials with it.
    ev.push({ type: 'cast', actor: e.id, spell: a.spell, name: sp.name, hexes: point ? [{ q: point.q, r: point.r }] : hexes, targets: targets.map((t) => t.id), ...(object ? { object: object.id } : {}), ...(wall ? { wall: { level: wall.level, x: wall.x, y: wall.y } } : {}), ...(slot > sp.level ? { slot } : {}), ...(ritual ? { ritual: true } : {}), ...(pick && !glyph && !far ? { choice: a.choice } : {}), ...(via ? { via: via.name } : {}), ...(item ? { item: item.name } : {}) });
    const took = spendMaterials(s, e, sp, matOpts, ev);
    if (summoning && UNSENT.has(summoning)) unsentAt.push(UNSENT.get(summoning));
    for (const text of unsentAt) ev.push({ type: 'manual', actor: null, name: sp.name, partial: true, text });
    if (laidOff) ev.push({ type: 'manual', actor: null, name: sp.name, partial: true, text: `${sp.name}: under part of it a level the party has not made out is nearer the height it was aimed at than the ground the party has. The engine laid it on the ground the party has made out, as with no such level, so that the players learn nothing; the DM settles the height it stands at and who it catches there.` });
    if (left.length) ev.push({ type: 'manual', actor: null, name: sp.name, partial: true, text: `${sp.name}: ${left.map((id) => s.entities[id].name).join(', ')} could not be placed beside the destination in a space the party has seen, so ${left.length === 1 ? 'it was' : 'they were'} left behind. The DM brings ${left.length === 1 ? 'it' : 'them'} along or not.` });
    if (toucher) ev.push({ type: 'delivered', id: toucher.id, by: e.id, spell: a.spell });
    // A spell aimed at its caster that reads, senses, finds or watches creatures and that the DM runs (a `pry` key, #1556: Detect Thoughts, Locate Creature, Scrying): the DM alone is told which creatures
    // on the map a lasting effect shields from it (`{ on: 'pry', op: 'immune' }`), to leave out of what the caster learns. A partial `manual`, which players are never sent, so the note (or its absence)
    // says nothing of a creature the party does not know of; the caster is told nothing of the shield, as the spell would tell it nothing of the creature.
    if (sp.aim === 'self' && sp.def.pry) {
      const shielded = living(s).filter((t) => t.id !== e.id && pryBarred(s, t) !== null);
      if (shielded.length) ev.push({ type: 'manual', actor: e.id, name: sp.name, partial: true, text: pryText(sp.name, sp.def.pry, shielded.map((t) => ({ name: t.name, by: pryBarred(s, t) }))) });
    }
    // A target may answer the spell with a reaction that keeps its damage off (Shield against Magic Missile).
    const blocked = sp.harmful && sp.aim === 'creature' ? blockSpell(s, e, a.spell, targets, ev) : [];
    // Sanctuary: a creature that targets a warded one with an attack roll or a damaging spell saves first; on a failure the spell is lost against it. Area effects are not stopped.
    const wardDone = sp.aim === 'creature' && damaging(sp.def);
    const wardLost = new Set();      // a failed Sanctuary save takes the target out of the spell whole (not only its damage: `blocked` is Shield's)
    if (wardDone) for (const t of new Set(targets)) if (wardCheck(s, e, t, ev, 'spell')) wardLost.add(t.id);
    // Every target lost to a ward: the spell is lost whole (slot and action spent). It starts no lasting effect, so it does not end the caster's Concentration on another spell, and the DM is not told how to apply it.
    const allLost = wardLost.size > 0 && targets.every((t) => wardLost.has(t.id));
    // A spell that lasts becomes an effect: it is timed, it can hold conditions and modifiers on
    // creatures, and ending it takes them off. Concentrating on a new spell ends the old one.
    let fx = null;
    if (sp.def.duration !== 'instant' && !allLost) {
      if (sp.def.concentration) breakConcentration(s, ev, e.id, `${e.name} began concentrating on ${sp.name}`);
      // `higher.slot.hours` (Magic Circle) adds hours for each slot level above the spell's own; `higher.duration` (Hunter's Mark) gives it by slot level (effects.js, `durationAt`).
      const lasts = durationAt(sp.def, slot);
      fx = startEffect(s, { name: sp.name, spell: a.spell, source: e.id, conc: sp.def.concentration, duration: mm.duration ?? lasts, level: Math.max(slot, sp.level) });
      // Whom a spell aimed at creatures (or at its caster) was aimed at, less those it can do nothing to: where the engine puts no part on any of them
      // (a spell the DM applies), this is how Dispel Magic knows the spell is on them (engine/rolls.js, dispel).
      if (open) fx.aimed = [e.id];      // an open spell is on its caster
      else if (sp.aim === 'creature' || sp.aim === 'self') fx.aimed = [...new Set(targets.filter((t) => !invalid.includes(t) && !wardLost.has(t.id)).map((t) => t.id))];
      // Extended Spell: Advantage on saves to keep Concentration on it, for as long as it lasts.
      if (mm.has.extended && sp.def.concentration) fx.parts.push({ target: e.id, modifier: { on: 'concentration', op: 'advantage' } });
      ev.push({ type: 'effectStart', fx: fx.id, name: fx.name, source: e.id, conc: fx.conc, lasts: fx.lasts, targets: lightOnly ? [] : [...new Set(targets.map((t) => t.id))] });   // as aimed: an invalid target is named like one that made its save
    } else if (!allLost) fx = boundEffect(s, sp.name, e.id, steps, a.spell);
    // A zone stays where it was laid out (or moves with its caster) and works on whoever comes
    // into it later (zones.js). Unless it says `atCast`, nobody is affected as it appears.
    let hit = invalid.length ? targets.filter((t) => !invalid.includes(t)) : targets;
    if (wardLost.size) hit = hit.filter((t) => !wardLost.has(t.id));
    // What the table is shown of an invalid target (SRD, "Invalid Targets"): "If the spell normally has no effect on a target that succeeds on
    // a saving throw, the invalid target appears to have succeeded on its saving throw, even though it didn't attempt one ... Otherwise, you
    // perceive that the spell did nothing to the target." No die is rolled. The `invalid` mark is for the DM and the creature's own player
    // (view.js sends a save of any other creature as its outcome alone).
    if (invalid.length) {
      const first = steps[0], asSave = first && 'save' in first && !first.half && !(first.onSuccess ?? []).length;
      for (const t of new Set(invalid)) {
        if (asSave && !warded.has(t)) ev.push({ type: 'save', id: t.id, abil: first.save, dc: first.dc ?? st.dc, success: true, invalid: true, by: e.id });
        else ev.push({ type: 'note', id: t.id, text: `${sp.name} does nothing to ${t.name}.` });
      }
    }
    for (const t of new Set(untyped)) ev.push({ type: 'manual', actor: e.id, name: sp.name, partial: true, text: `${sp.name} works only on ${typeWords(sp.types)}, and the engine cannot tell what kind of creature ${t.name} is. It was treated as one; if it is not, the DM undoes what the spell did to it.` });
    if (zoneDef && fx && hexes) {
      const spare = a.spare ?? [];
      fx.zone = { area: { ...sp.area }, on: [...(zoneDef.on ?? [])], ...(zoneDef.once ? { once: zoneDef.once } : {}),
        ...(zoneDef.seen ? { seen: true } : {}), ...(zoneDef.foes ? { foes: true } : {}), ...(zoneDef.with ? { with: zoneDef.with } : {}), ...(zoneDef.still ? { still: true } : {}), ...(zoneDef.beside ? { beside: structuredClone(zoneDef.beside) } : {}), ...(spaceBody ? { body: spaceBody.map(col) } : {}),
        ...(zoneDef.ward ? { ward: { types: [...a.choice], reverse: a.reverse === true, ...(zoneDef.ward === 'bar' ? { bar: true } : {}) } } : {}),
        ...(sp.area.shape === 'emanation' ? { follows: e.id } : { hexes: hexes.map(col), origin: { ...(areaOrigin ?? e.pos) } }),
        spare, ...(zoneDef.budget ? { budget: zoneDef.budget, spent: 0 } : {}), ...(zoneDef.move ? { move: zoneDef.move } : {}), ...(zoneDef.drift ? { drift: { ...zoneDef.drift } } : {}), ...(zoneDef.wane ? { wane: { ...zoneDef.wane } } : {}),
        ...(zoneDef.phases ? { phases: zoneDef.phases.map((p) => ({ ...structuredClone(p), ...(p.effects ? { effects: scaleSteps({ ...sp.def, effects: p.effects }, casterLevel, slot).steps } : {}), ...(p.bolts ? { bolts: { ...p.bolts, effects: scaleSteps({ ...sp.def, effects: p.bolts.effects }, casterLevel, slot).steps } } : {}) })), turn: 1 } : {}),
        // The steps it runs later: the zone's own `effects` if it has them (grown by the slot as the spell's are), else the cast's.
        steps: structuredClone(zoneDef.effects ? scaleSteps({ ...sp.def, effects: zoneDef.effects }, casterLevel, slot).steps : steps), src: { name: sp.name, dc: st.dc, attack: st.attack, casterSide: e.side, range: sp.range, ...(sp.area.types ? { types: [...sp.area.types] } : {}), ...(sp.level === 0 ? { cantrip: true } : {}), healMod, ...(zoneDef.lights ? { lights: true } : {}) }, last: {} };
      // `zone.side` (Wall of Fire): the side chosen and the cells within so many feet of it are kept with the wall's area (zones.js `bandOf`); a creature that ends its turn there takes the zone's steps.
      if (zoneDef.side) Object.assign(fx.zone.area, { side: a.choice, band: bandOf(s, hexes, zoneDef.side, a.choice, { at: areaOrigin, dir: wallWay(s, e.pos, areaOrigin, a.toward) }) });
      // `zone.wind` (Wind Wall): the wall stays as a barrier of moving air, and binds all its cells whoever cast it (zones.js `windGauges`). The flag is kept in the zone's `area`, of which a player is sent the shape alone
      // (view-fields.js `ZONE_AREA_FIELDS`), so it is not sent.
      if (zoneDef.wind) fx.zone.area.wind = true;
      // `zone.anchor: "caster"` (Gust of Wind, #1189): the Line goes with its caster. `dir` is the way it points, as the offset of the space aimed at from the caster's, so it holds wherever the caster stands (engine/world.js, `followLines`).
      // `band` (#1420): the heights the Line is judged at when it disperses gas (zones.js `windBand`): as high as it is wide, up from its caster's feet (the surface it stands on, or its own height when it flies).
      if (zoneDef.anchor === 'caster' && a.hex) fx.line = { dir: { q: a.hex.q - e.pos.q, r: a.hex.r - e.pos.r }, at: { ...e.pos }, cast: turnKey(s), band: { base: e.pos.z ?? 0, height: sp.area.width ?? FT } };
      // `zone.light` (Flaming Sphere) is kept on the effect, which players are not sent (sight.js `lightSources` reads it); `zone.touch` sets the objects it lies on alight as it appears (resolve.js `igniteTouched`).
      if (zoneDef.light) fx.glow = { bright: zoneDef.light.bright ?? 0, dim: zoneDef.light.dim ?? 0 };
      if (zoneDef.touch && sp.area.shape !== 'emanation') { fx.touch = structuredClone(zoneDef.touch); igniteTouched(s, ev, fx, [{ hexes, origin: fx.zone.origin }]); }
      hit = zoneDef.atCast ? targets.filter((t) => !spare.includes(t.id)) : [];
      // The caster's lights (#1395): a creature named `none` is left alone as the zone appears, and its turn's one go is not used (it was not affected).
      if (sides) hit = hit.filter((t) => !(Object.hasOwn(sides, t.id) && sides[t.id] === 'none'));
      const now = turnKey(s);
      if (now !== null) for (const t of hit) fx.zone.last[t.id] = now;     // "only once per turn": appearing counts
      // The fissures the caster named wait on the effect for the end of this turn (`HOOKS.drift`), or for the end of this cast outside a fight (below).
      if (fissures?.length) fx.fissures = { list: fissures, turn: now };
    }
    // Ground or air the spell changes for as long as it lasts (terrain.js). An instant one that says
    // `lasts: 'nextTurnEnd'` (Ice Storm) gets an effect that ends at the end of the caster's next turn.
    const ter = sp.def.terrain;
    if (ter && (hexes || ter.difficult === 'foes' || ter.difficult === 'others')) {
      if (!fx) {
        fx = startEffect(s, { name: sp.name, spell: a.spell, source: e.id, conc: false, duration: '1 round', level: Math.max(slot, sp.level) });
        fx.parts.push({ target: e.id, ends: { on: 'turnEnd', of: 'source' }, born: turnKey(s) });
        ev.push({ type: 'effectStart', fx: fx.id, name: fx.name, source: e.id, conc: false, lasts: 'until the end of its next turn', targets: [] });
      }
      // A Globe's columns include the caster's own space (the Emanation's list leaves it out); a Shell keeps none and moves with its caster.
      const own = ter.globe ? footprint(e, e.pos, gridOf(s.map)).map(col) : [], follows = ter.difficult === 'foes' || ter.difficult === 'others';
      fx.terrain = { area: follows ? { shape: 'emanation', size: ter.size } : { ...sp.area }, hexes: ter.shell || follows ? [] : [...new Set([...hexes.map(col), ...own])], origin: { ...(areaOrigin ?? e.pos) }, ...(ter.difficult ? { difficult: follows ? ter.difficult : true } : {}), ...(ter.obscured ? { obscured: ter.obscured } : {}), ...(ter.gas ? { gas: true } : {}), ...(ter.dark ? { obscured: 'heavy', dark: true } : {}), ...(ter.silence ? { silence: true } : {}), ...(ter.light ? { light: ter.light } : {}), ...(ter.bright ? { bright: true } : {}), ...(ter.globe ? { globe: true } : {}), ...(ter.shell ? { shell: true, follows: e.id } : {}), ...(follows ? { follows: e.id } : {}), ...(ter.cost ? { cost: ter.cost, ...(ter.toward ? { toward: true } : {}) } : {}), ...(ter.disperses ? { disperses: ter.disperses } : {}) };
      if (onThing) fx.terrain = { ...fx.terrain, object: onThing.id, map: s.map.id, emanates: true };      // the whole area goes where the object goes
      if (follows && !shellSeen(s, e)) ev.push({ type: 'manual', actor: e.id, name: sp.name, partial: true, text: `${sp.name}: the caster is hiding, so the engine does not make the ground difficult for the party's creatures (their cost would tell the players something is there). The DM judges it for them.` });
      if (ter.toward && !shellSeen(s, e)) ev.push({ type: 'manual', actor: e.id, name: sp.name, partial: true, text: `${sp.name}: the caster is hiding, so the engine does not double the party's steps toward it (the cost would tell the players which way it lies). The DM charges 2 feet for every 1 foot moved closer to the caster, for the party's creatures in the Line.` });
      if (ter.shell && !shellSeen(s, e)) ev.push({ type: 'manual', actor: e.id, name: sp.name, partial: true, text: `${sp.name}: the caster is hiding, so the engine does not enforce the aura (a refusal would tell the players something is there). The DM keeps creatures other than Constructs and Undead from passing into it or reaching through it.` });
    }
    // A lasting area laid under or over ground players are not sent (#1440, DEBT T200): its floors are read as players are sent the ground (space.js `areaCut`), and the DM alone is told (view.js sends no partial `manual`).
    if (fx && (fx.zone || fx.terrain)) { const floors = unsentFloors(s, fx); if (floors.length) ev.push({ type: 'manual', actor: null, name: sp.name, partial: true, text: unsentFloorsText(sp.name, floors) }); }
    if (plan && fx) raiseWall(s, e, sp, fx, plan, ev);
    if (portal && fx) layPortal(s, e, portal, fx, st.dc);
    if (lamps && fx) hangLamps(s, fx, sp, lamps);
    if (glyph && fx) inscribe(s, e, sp, glyph, fx, { slot: Math.max(slot, sp.level), dc: st.dc, type: a.choice, took }, ev);
    const before = ev.length;
    const shared = sp.aim === 'area' || (hit.length > 1 && !sp.repeat) ? sharedRolls(s, steps, !!evo.overchannel, sp.aim !== 'area') : null;
    if (evo.overchannel) ev.push({ type: 'note', id: e.id, text: `${evo.overchannel.name}: ${sp.name} deals its maximum damage` });
    // Empowered Evocation on a roll shared by everyone it hits: added once, to that roll.
    if (evo.empower && shared?.[evo.empower.path]) {
      const r0 = shared[evo.empower.path];
      shared[evo.empower.path] = { ...r0, total: r0.total + evo.empower.add, bonus: r0.bonus + evo.empower.add };
      ev.push({ type: 'note', id: e.id, text: `${evo.empower.name}: +${evo.empower.add} damage` });
      evo.empower.done = true;
    }
    if (!open) begin(s, {
      steps: object && sp.orObject === 'disintegrate' ? steps.filter((st) => st.objects?.disintegrate === true) : steps,      // aimed at an object, Disintegrate does only that: its save and damage are for a creature
      actor: e.id, targets: sp.aim === 'none' ? null : sp.aim === 'object' || sp.aim === 'wall' || object ? [e.id] : hit.map((t) => t.id),
      src: { name: sp.name, ...(object ? { object: object.id } : {}), ...(point ? { at: point } : {}), ...(wall ? { wall } : {}), dc: st.dc, attack: st.attack, range, ...(sp.level === 0 ? { cantrip: true } : {}), healMod, ...(fx ? { fx: fx.id } : {}),
        ...(mm.has.careful ? { careful: [...a.careful] } : {}), ...(mm.has.heightened ? { heightened: a.heightened } : {}), ...(areaOrigin ? { origin: areaOrigin } : {}), ...(sp.aim === 'area' && sp.area && hexes ? { area: { shape: sp.area.shape, size: sp.area.size, ...(sp.area.height !== undefined ? { height: sp.area.height } : {}), ...(sp.area.placed ? { placed: true } : {}) } } : {}), ...(except ? { except } : {}), ...(blocked.length ? { blocked } : {}), ...(tpTo ? { to: tpTo } : {}), ...(carried.length ? { bring: carried } : {}), ...(far?.row ? { far: { ...far, by: e.id, name: sp.name } } : {}),
        ...(evo.overchannel ? { max: true } : {}), ...(evo.empower && !evo.empower.done ? { empower: evo.empower } : {}),
        spell: sp.id, slot: Math.max(slot, sp.level), ...(sides ? { sides } : {}), ...(wardDone ? { wardDone: true } : {}), ...(weapon ? { weapon } : {}), ...(sp.def.again?.unsaved === true && fx ? { unsaved: true } : {}), ...(via?.freeCast.sureSave ? { sure: [e.id] } : {}), ...(via?.freeCast.maxTemp ? { maxTemp: true } : {}), ...(took ? { took: true } : {}),
        ...(summoning ? { summon: { ...summoning, slot: Math.max(slot, sp.level), caster: summonCaster(s, e, sp.id) } } : {}), ...(toucher ? { via: toucher.id } : {}) },
      // Damage from one effect that several creatures save against at once is rolled once (SRD
      // "Damage against Multiple Targets"); rays, darts and beams each roll their own.
      shared, whole: !allLost,           // #1075: a cast lost whole to Sanctuary runs nothing, its note included
    });
    // `zone.caster` (#1040): the steps the zone's lasting effect puts on its own caster (a modifier, a light), run as a spell aimed at the caster runs them, on the same effect, so they end with the zone.
    if (!open && fx && zoneDef?.caster && fx.zone) {
      const csteps = scaleSteps({ ...sp.def, effects: zoneDef.caster }, casterLevel, slot).steps;
      if (pick) chooseIn(csteps, pick.of, a.choice);
      begin(s, { steps: csteps, actor: e.id, targets: [e.id], src: { name: sp.name, dc: st.dc, attack: st.attack, range, healMod, fx: fx.id, spell: sp.id, slot: Math.max(slot, sp.level) } });
    }
    // The line is blocked by what players are not sent: the dispel was run as if it were clear (anything else would tell the players the blocker is there), and the DM alone is told (DEBT W103 (4)).
    if (unreached) ev.push({ type: 'manual', actor: null, name: sp.name, partial: true, text: `${sp.name} was cast at a place the party has made out, but something the party has not made out (a wall, a door, a floor of another level) blocks the line to it. By the rules a spell needs a clear path to its target, so nothing there should be reached; the engine dispelled there as if the line were clear, so that the players learn nothing. The DM settles it, putting back what was ended if the blocker should have stopped it.` });
    resolve(s, ev);
    if (far && !far.row) recall(s, e, sp.name, far, ev);
    // Dominate Beast, Person and Monster (#1697): a creature the Charmed step marked, charmed by this cast, is bonded to the caster now that the cast has run (a save it asked about, a Legendary Resistance, is settled).
    if (fx && effectsOf(s).includes(fx)) dominate(s, e, fx, ev);
    // A strong wind disperses gas (`terrain.disperses`, Gust of Wind, #1398): asked once the cast has resolved, for a Gust laid over a cloud and for a cloud laid onto a standing Line (zones.js `disperse`).
    if (fx?.terrain) disperse(s, ev);
    endActs(s, ev, e.id, `${e.name} cast a spell`, acting);
    // Overchannel after the first use since a Long Rest: Necrotic damage to the caster, right after the spell.
    if (evo.overchannel) {
      const of = evo.overchannel, n = e.uses[of.id] ?? 0;
      e.uses[of.id] = n + 1;
      if (n >= 1 && !e.dead) {
        // The Necrotic dice are counted in the action's work with the spell's own, as a weapon's damage dice are (resolve.js `damageRoll`; #1418, T186 (5), T178 (1)). One that would pass the
        // meter is refused as a rule failure naming the feature, so `apply` puts the whole cast back (the spell, the slot, the use counted), not stopped half-way.
        const expr = `${slot * (n + 1)}d${of.overchannel.die}`;
        try { chargeDice(expr); } catch (err) {
          if (err instanceof WorkLimit) fail(`${of.name}: ${expr} Necrotic damage to ${e.name}, with the dice of the cast itself, would roll more than ${WORK.dice.toLocaleString('en-US')} dice in one action, which is more than the engine allows.`);
          throw err;
        }
        const r = roll(s, expr);
        ev.push({ type: 'note', id: e.id, text: `${of.name}: ${n + 1}d${of.overchannel.die} Necrotic per slot level, ignoring Resistance and Immunity` });
        damage(s, e, [{ amount: r.total, type: 'necrotic', dice: r.dice, bonus: r.bonus, by: null }], null, ev, { pierce: true });
      }
    }
    if (evo.told) ev.push({ type: 'manual', actor: e.id, name: sp.name, text: evo.told, partial: true });

    // Whatever the engine did not do, it says, so nothing is quietly skipped.
    const note = (text) => ev.push({ type: 'manual', actor: e.id, name: sp.name, text, partial: true });
    // A creature the caster's side does not know of in the pack's space: not refused, not found; the DM alone is told (`partial`).
    if (spaceBody) { const G = gridOf(s.map), there = living(s).filter((t) => !knownTo(s, e, t) && overlapAt(t, t.pos, { size: sp.area.space }, areaOrigin, G)); if (there.length) note(`${sp.name} appeared in the space where ${there.map((t) => t.name).join(' and ')} stands, which the caster's side does not know of. The pack is intangible and was put there so that the players learn nothing; nothing goes off on ${there.length > 1 ? 'them' : 'it'} (the caster cannot see ${there.length > 1 ? 'them' : 'it'}).`); }
    // Magic Circle by a caster the party does not know of: a refusal or a stop at its edge would tell the players something is there, so it holds no creature of the party (a shell's rule, `shellSeen`); the DM judges it.
    if (zoneDef?.ward && fx?.zone && !shellSeen(s, e)) note(`${sp.name}: the caster is hiding, so the engine does not bar the party's creatures from it (a refusal would tell the players something is there). It holds creatures the DM plays; the DM keeps the party's creatures of the chosen types out${zoneDef.ward === 'bar' ? '' : ' (or in, if reversed)'}.`);
    const toldAlready = ev.slice(before).some((x) => x.type === 'manual' && !x.partial);
    // #2355: who failed this cast's save is named on the DM's card for what is left to do (the event is partial: players are never sent it).
    const unsaved = failedTheSpell(ev.slice(before), e, targets);
    // #2391: the SRD's spells of the dead say their own note (`revive`), so the spell's description is not sent beside it; a homebrew one may leave more to the DM.
    if (sp.def.tier !== 'auto' && !toldAlready && !allLost && !far && !(sp.dead && !String(sp.def.source).startsWith('homebrew'))) ev.push({ type: 'manual', actor: e.id, name: sp.name, text: sp.def.text, partial: true, standing: sp.def.tier, spell: sp.id, ...(unsaved.length ? { caught: unsaved } : {}) });
    if (unscaled && !open) note(`Cast ${item ? `at level ${slot}` : `with a level ${slot} slot`}. The engine could not add ${unscaled}; the DM does.`);
    if (fx?.bound) settle(s, ev, fx, targets);
    else if (fx && fx.until === null) note(`${sp.name} lasts ${durationAt(sp.def, slot)}. The engine cannot time that; the DM ends it.`);
    // Outside a fight there is no turn to end: the fissures open at once after the cast, if the spell still stands (a caster whose own save at the cast broke its Concentration opens none).
    if (fx?.fissures && !s.encounter) { const list = fx.fissures.list; delete fx.fissures; if (effectsOf(s).includes(fx) && fx.zone) openFissures(s, ev, fx, list); }
    if (sp.dead) oneRevivalNote(ev, sp.name);       // after everything that reads the events by their place
    done();
}

// ---------- E23: a hostile cast lands, then the fight starts (docs/specs/table-ui.md, E23; #372) ----------
// Does the caster's first turn of the fight its cast started go without the action (or Bonus Action) the spell was cast
// with, and without a spell slot that turn? The owner has not decided (the lead's proposal says yes); `false` until
// they do: the cast was made before the fight, and the caster's first turn is a whole turn.
export const CAST_TAKES_FIRST_ACTION = false;
// The cast has run (its saves, damage, conditions, Concentration, the reactions it allowed, a Counterspell that undid it):
// now the fight starts, in the same action, so one undo takes back both (resolve.js, thenFight: what the party did not
// know of stays unknown in the cast's events, a Reaction taken during it stays spent, where the fight is placed).
function landThenFight(s, e, sp, targets, ev, lands) {
  const caught = targets.filter((t) => !t.dead && (lands.met.includes(t.id) || castKnows(s, e, t)));
  if (!lands.foe && !caught.some((t) => hostile(e, t) && t.hp > 0)) return;      // no foe: no fight (#2057)
  const owed = CAST_TAKES_FIRST_ACTION && !e.dead ? { [e.id]: { time: lands.time, slot: lands.slotted, spell: sp.name } } : null;
  thenFight(s, e, ev, lands, { area: sp.aim === 'area', target: targets[0], owed, caught });
}
// Whom a cast out of a fight is judged by (#2057): what its caster's side knows of, so that neither the fight nor its place hangs on a creature the players are not sent. The DM's side knows everyone.
const castKnows = (s, e, t) => e.side !== 'party' || knownTo(s, e, t);

