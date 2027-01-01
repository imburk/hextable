// Journeys (engine.js; docs/specs/travel.md, Decisions 6 and 7; build rows W6 and W7): a long route of the world played as a stretch of time. `journey`, `journeyStep`, `journeyEnd`, `journeyFight` and `journeyResume`, all the DM's. The place the
// travellers leave is parked, and they are on the road (`ROAD`, places.js: a scene with no map) or aboard the route's vessel until they arrive. The numbers are travelrules.js; a rest on the way is
// rests.js. A fight on the way is fought on a site beside the road (`wayside`; travel.js makes it), or on the vessel's own map.
//
//   s.journey: null | { route, dir: 'to' | 'back', to: { node, pin?, entry? }, travellers: [ids], pace: 'fast' | 'normal' | 'slow' | null,
//                       mph: number | null,      // null: the time was given, and a change of pace does not change it
//                       total, done, today,      // minutes: of the whole way, behind them, and travelled since the last Long Rest
//                       limit,                   // minutes in a travel day: 8 hours, or a vessel's own
//                       told,                    // the DM has been told of this day's food and water
//                       next,                    // `done` at which the next encounter check falls; null: none
//                       found: null | { table, row },      // what the last check found, for `journeyFight`; the row's number in its table
//                       wayside: null | node, from, scene, // the site of a fight on the way, the place they left for it (the road or the vessel) and the road scene set aside meanwhile
//                       stopped: null | 'day' | 'dm' | 'fight' | 'scene' | 'check' }      // the last three: a check that found something, or the fight on the way
//                       unshown?: [ids],         // a fight called aboard after a check's stop: who was there before it, until the players see a new foe or the DM travels on
//                       halt,                    // null | 'day' | 'dm': the stop players are told of (view-places.js), kept apart from `stopped` so that it is the same whatever a check found; `journeyResume` goes back to it
//   s.world.galloped: { [mount id]: true }: mounts whose hour at twice the distance is spent, on this journey or one before it, until they have had a Short or Long Rest (rests.js).
import { effectsOf, startEffect, useUp } from '../durations.js';
import { derive } from '../derive.js';
import { immuneTo, speedOf } from '../modifiers.js';
import { goingWith, isBattle, nodeOf, parkedOf, pinOf, placeName, ROAD, staleCheck } from '../places.js';
import { knownOf, showRoute as routeKnown } from '../known.js';
import { roadScene } from '../scenes.js';
import { DAY_MINUTES, fasterThan, hasPace, journeyMph, maxPace, milesMinutes, PACE_NAMES, routeMiles } from '../travelrules.js';
import { roll } from '../rng.js';
import { arrive, chosenMap, closeJourney, endPace, fightChoices, foesOf, intoSite, keepSite, placeFoes, siteName, takeOf, timePasses } from './travel.js';
import { routeName } from './atlasedit.js';
import { dayOver } from './rests.js';
import { kill, resistFailure, savingThrow } from './rolls.js';
import { fail, hpOpts } from './shared.js';

const dmOnly = (ctx) => ctx.role === 'dm' || fail('Only the DM can lead a journey.');
const noFight = (s) => !s.encounter || fail('Nobody can travel in the middle of a fight.');
const MOST_HOURS = 10000;                                 // the longest `hours` of a route (worldpack.js)
const DAY = 1440;
const hoursOf = (m) => Math.round((m / 60) * 100) / 100;

// ---------- the travellers ----------
// Everyone of the party where the journey is played, with who set out (a mount, a companion) and who goes with them.
function onTheWay(s) {
  const j = s.journey, ids = Object.values(s.entities).filter((e) => e.side === 'party' || j.travellers.includes(e.id)).map((e) => e.id);
  const g = goingWith(s.entities, ids);
  return g.ids ?? fail(g.problem);
}
const party = (s, ids) => [...ids].map((id) => s.entities[id]).filter((e) => e && e.side === 'party' && !e.dead);
// Those whose Speed counts: a rider goes at its mount's.
function walkers(s, ids) {
  const out = new Set();
  for (const e of party(s, ids)) out.add(typeof e.riding?.on === 'string' && Object.hasOwn(s.entities, e.riding.on) ? s.entities[e.riding.on] : e);
  return [...out];
}
// "Slower Travelers": a Speed reduced to half or less of normal. Normal is the sheet's own number, or the creature's where it has no sheet (or is in a form).
function halved(s, e) {
  const normal = e.sheet && !e.form ? derive(e.sheet, hpOpts(s)).record?.speed ?? e.speed : e.speed;
  return normal > 0 && speedOf(s, e) * 2 <= normal;
}
// The fastest pace the group may take on `route`, and who holds it to Slow.
function limitOf(s, route, ids) {
  const go = walkers(s, ids), slow = go.filter((e) => halved(s, e));
  if (slow.length) return { pace: 'slow', why: `${slow.map((e) => e.name).join(', ')} can go at no more than half ${slow.length === 1 ? 'its' : 'their'} Speed` };
  if (go.length && go.every((e) => speedOf(s, e, 'fly') > 0)) return { pace: 'fast', why: null };
  return { pace: maxPace(route.terrain, route.road === true), why: `the terrain${route.terrain ? ` (${route.terrain})` : ''} allows no more` };
}
const flying = (s, ids) => Math.min(...walkers(s, ids).map((e) => speedOf(s, e, 'fly')));
const speedAt = (s, route, ids, pace) => journeyMph(route, { pace, speed: route.mode === 'fly' ? flying(s, ids) : null });

// "Travelling at a Fast pace": what a pace does to the travellers' checks (Travel Pace), as modifiers on each of the party.
const PACE_CHECKS = {
  fast: [['disadvantage', 'perception'], ['disadvantage', 'survival'], ['disadvantage', 'stealth']],
  normal: [['disadvantage', 'stealth']],
  slow: [['advantage', 'perception'], ['advantage', 'survival']],
};
function putPace(s) {
  const j = s.journey, on = j.pace ? party(s, j.travellers) : [], name = j.pace ? `Travelling at a ${j.pace[0].toUpperCase()}${j.pace.slice(1)} pace` : null;
  const have = effectsOf(s).filter((fx) => fx.journey);
  if (have.length === on.length && on.every((e) => have.some((fx) => fx.source === e.id && fx.name === name))) return;      // as they were
  endPace(s);
  for (const e of on) {
    // An id of its own, not the counter's: put back after a fight, a counter's id would tell players how many effects hidden foes had (#2401).
    const fx = startEffect(s, { id: `pace-${e.id}`, name, source: e.id, conc: false, duration: 'until the journey ends' });
    fx.journey = true;
    for (const [op, skill] of PACE_CHECKS[j.pace]) fx.parts.push({ target: e.id, modifier: { on: 'check', op, scope: { skill } } });
  }
}
// Another pace: what is left of the way takes longer or shorter, unless the time was given.
function setPace(s, route, pace, why, ev) {
  const j = s.journey, from = j.pace;
  if (pace === from) return;
  const mph = j.mph === null ? null : speedAt(s, route, j.travellers, pace);
  if (mph) { j.total = j.done + Math.max(1, Math.round((j.total - j.done) * j.mph / mph)); j.mph = mph; }
  j.pace = pace;
  ev.push({ type: 'journeyPace', from, pace, total: j.total, ...(why ? { why } : {}) });
}

// A way in the DM's notes (#2360): the route's name, or the names of its two ends. Never its id.
function wayName(s, r, dir) {
  if (r.name) return r.name;
  const [a, b] = (waysOf(r)[dir] ?? []).map((end) => end && ((nodeOf(s, end.node)?.pins ?? []).find((p) => p.id === end.pin)?.name || placeName(s, end.node)));
  return a && b ? `the way from ${a} to ${b}` : 'the way';
}

// ---------- arriving ----------
// The map of a place nobody has been to, which the transport lends (`ctx.nodeMap`, as for a portal's crossing).
const lent = (s, id, ctx) => (isBattle(nodeOf(s, id)) && !parkedOf(s, id) && typeof ctx?.nodeMap === 'function' ? ctx.nodeMap(id) : undefined);
const notReset = (a) => a.stale !== 'reset' || fail('Put the place back as prepared first (resetPlace), then arrive.');
function arriveNow(s, a, ctx, ev, how) {
  const ids = [...onTheWay(s)], j = closeJourney(s, ev), aboard = s.place !== ROAD ? s.place : null, { node, pin = null, entry = null } = j.to;
  staleCheck(s, ev);                                      // a place that went stale while they travelled is asked about before they come to it, as any is
  arrive(s, { stale: a.stale, map: lent(s, node, ctx) }, ev, { to: node, ids, pin, entry, ctx, named: spotOf(s, routeOf(s, j.route), j.dir, j.to) });
  if (aboard && parkedOf(s, aboard)) s.parked[aboard].at = node;      // the vessel lies where it brought them (Decision 8)
  routeKnown(s, { route: j.route });                      // travelled, so known (Decision 12)
  ev.push({ type: 'journeyEnded', route: j.route, how });
}

// ---------- extended travel ----------
// The end of an hour past the eighth: a Constitution save for each of the party, DC 10 and 1 for each hour past 8, or 1 Exhaustion level.
function tire(s, ev) {
  const j = s.journey, dc = 10 + Math.round((j.today - DAY_MINUTES) / 60);
  for (const e of party(s, j.travellers)) {
    const { used, ...sv } = savingThrow(s, e, 'con', dc, null, null, null, null, ev, null, false);
    const saved = { type: 'save', id: e.id, abil: 'con', dc, ...sv, against: 'Extended travel' };
    ev.push(saved);
    useUp(s, ev, used ?? []);
    resistFailure(s, e, sv, immuneTo(s, e, 'exhaustion') ? { onFail: [] } : { matters: true }, ev, saved);      // Legendary Resistance (rolls.js): an Exhaustion level, which costs nothing to one immune to it
    if (sv.success) continue;
    if (immuneTo(s, e, 'exhaustion')) { ev.push({ type: 'note', id: e.id, text: `${e.name} is immune to Exhaustion` }); continue; }
    const ex = e.cond.exhaustion;
    if (ex) ex.level = (ex.level ?? 1) + 1; else e.cond.exhaustion = { level: 1 };
    ev.push({ type: 'cond', id: e.id, cond: 'exhaustion', level: e.cond.exhaustion.level, why: 'extended travel' });
    if (e.cond.exhaustion.level >= 6) kill(s, e, ev);
  }
}

// ---------- encounters on the way (Decision 7) ----------
// Travel Terrain, "Encounter Distance": the dice, times 10 feet, at which the travellers and what they meet are when they notice each other.
export const ENCOUNTER_DISTANCE = {
  arctic: '6d6', coastal: '2d10', desert: '6d6', forest: '2d8', grassland: '6d6', hill: '2d10', mountain: '4d10', swamp: '2d8', underdark: '2d6', urban: '2d6', waterborne: '6d6',
};
const ROLLS = ['engine', 'open', 'dm'];
const everyOf = (r) => (ROLLS.includes(r?.encounters?.roll) && Number.isInteger(r.encounters.every) && r.encounters.every > 0 ? r.encounters.every : null);
// Where the first check after `done` minutes falls (a journey saved before W7 has no `next`), or null for a route with none.
const nextCheck = (r, done) => { const every = everyOf(r); return every === null ? null : (Math.floor(done / every) + 1) * every; };
const foesText = (foes) => foes.map((f) => `${f.count ?? 1} ${f.monster.replace(/-/g, ' ')}`).join(', ');
// One check of the route's table: what it stops the journey for ('fight', 'scene', 'check'), or null. Its dice are seeded; the DM is told what was rolled, and players only where the route's `roll` is 'open' (view-events.js).
function check(s, r, ev) {
  const j = s.journey, e = r.encounters, name = wayName(s, r, j.dir), note = (text) => ev.push({ type: 'manual', actor: null, name: 'Encounter', partial: true, text });
  j.next = nextCheck(r, j.done);
  const t = (s.world.tables ?? []).find((x) => x?.id === e.table);
  if (e.roll === 'dm') { note(`An encounter check falls here, ${hoursOf(j.done)} hours into ${name}: roll${t ? ` ${t.die} on ${t.name}` : ''} as you like. Travel on, or call a fight on the way.`); return 'check'; }
  if (!t || !Array.isArray(t.rows)) return null;
  const d = roll(s, t.die), i = t.rows.findIndex((x) => d.total >= x.range[0] && d.total <= x.range[1]), row = t.rows[i] ?? null;
  const stop = row?.foes?.length ? 'fight' : row?.scene ? 'scene' : null;
  ev.push({ type: 'encounterCheck', table: t.id, name: t.name, roll: d.total, dice: d.dice, row: row ? i : null, ...(row?.text ? { text: row.text } : {}), open: e.roll === 'open', stop });
  if (stop) j.found = { row: i, table: t.id };
  if (stop === 'fight') note(`${row.text ?? `${t.name}: an encounter.`} (${foesText(row.foes)}) Call the fight on the way, or travel on to skip it.`);
  if (stop === 'scene') note(`${row.text ?? `${t.name}: someone is met on the way.`} Play it in the road's scene, then travel on.`);
  return stop;
}
// The stop players are told of; a journey saved before W7 has no `halt`, and its `stopped` is one of the two.
const haltOf = (j) => (j.halt !== undefined ? j.halt : ['day', 'dm'].includes(j.stopped) ? j.stopped : null);
const onRoad = (j) => !j.wayside || fail('They are off the road for a fight: take them back to it first (journeyResume).');

// ---------- the route ----------
const isRec = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const endOf = (e) => (typeof e === 'string' ? { node: e } : isRec(e) && typeof e.node === 'string' ? { node: e.node, ...(typeof e.pin === 'string' ? { pin: e.pin } : {}), ...(typeof e.entry === 'string' ? { entry: e.entry } : {}) } : null);
const routeOf = (s, id) => (s.world?.routes ?? []).find((r) => isRec(r) && r.id === id) ?? null;
// The two ways a route may be gone: [from, to]. One between pins of a place goes both ways; one between places comes back only where it says so.
function waysOf(r) {
  if (typeof r.node === 'string') { const a = { node: r.node, pin: r.from }, b = { node: r.node, pin: r.to }; return { to: [a, b], back: [b, a] }; }
  return { to: [endOf(r.from), endOf(r.to)], back: r.back !== undefined ? [endOf(r.to), endOf(r.back)] : null };
}
// What the players may read at the head of the road scene: where they are going only if it is a place they know already.
function titleOf(s, end) {
  const k = knownOf(s), n = nodeOf(s, end.node), pin = end.pin ? (n?.pins ?? []).find((p) => p.id === end.pin) : null;
  if (!k?.nodes.includes(end.node)) return 'On the road';
  if (end.node === s.place) return pin && (k.pins[end.node] ?? []).includes(pin.id) && pin.name ? `On the road to ${pin.name}` : 'On the road';
  return n?.name ? `On the road to ${n.name}` : 'On the road';
}
// A way is named by where it goes on the map it is drawn on (#2187): between two spots of one map, by the pin it ends at; one that joins two places, by the place (null here). `titleOf` keeps the same rule.
const spotOf = (s, r, dir, end) => (end.pin && r && waysOf(r)[dir]?.[0]?.node === end.node ? (nodeOf(s, end.node)?.pins ?? []).find((p) => p.id === end.pin)?.name : null) ?? null;
// The picture of the navigation map they cross: the place in play's, or the nearest above it. They have been there or below it, so it is theirs to see.
function pictureOf(s, id) {
  for (let at = id, n = 0; typeof at === 'string' && n < 16; at = nodeOf(s, at)?.parent, n++) { const x = nodeOf(s, at); if (x?.kind === 'nav' && typeof x.image === 'string') return x.image; }
  return undefined;
}

export const handlers = {
  // { type: 'journey', route, dir?, who?, pace?, hours?, wind?, map? }: the travellers (`who`, or the party there) set out on a route from the place in play. `dir` ('to', 'back') is the way that starts here when left out. `hours` is
  // the DM's own time for the way, needed where the numbers do not say; `wind: 'against'` halves a vessel's speed.
  journey(s, a, ctx, ev) {
    dmOnly(ctx); noFight(s);
    !s.journey || fail('The party is on a journey already.');
    typeof a.route === 'string' || fail('Name a route by its id.');
    const r = routeOf(s, a.route) || fail(`There is no route "${a.route.slice(0, 60)}" in this world.`), name = routeName(s.world, r);
    a.dir === undefined || ['to', 'back'].includes(a.dir) || fail('A route is gone "to" or "back".');
    const ways = waysOf(r), here = (w) => !!w?.[0] && w[0].node === s.place;
    const everyone = Object.values(s.entities).filter((e) => e.side === 'party').map((e) => e.id);
    const named = a.who === undefined ? null : typeof a.who === 'string' ? [a.who] : a.who;
    named === null || (Array.isArray(named) && named.length > 0 && named.every((id) => typeof id === 'string' && Object.hasOwn(s.entities, id))) || fail('Name who goes.');
    const stands = (w) => (named ?? everyone).some((id) => w[0].pin && pinOf(s, id) === w[0].pin);
    const dir = a.dir ?? (here(ways.to) && !(here(ways.back) && stands(ways.back) && !stands(ways.to)) ? 'to' : here(ways.back) ? 'back' : 'to');
    ways[dir] || fail(`Nothing says that ${name} can be gone back.`);
    here(ways[dir]) || fail(`${name[0].toUpperCase()}${name.slice(1)} does not start here${ways[dir][0] ? `: it starts at ${placeName(s, ways[dir][0].node)}` : ''}.`);
    const [start, end] = ways[dir], there = (end && nodeOf(s, end.node)) || fail(`${name} leads nowhere.`);
    !there.gone || fail(`${placeName(s, end.node)} is not in the world pack any more.`);
    // On a navigation map the group is those at the pin the route starts from, or at none.
    const group = start.pin ? everyone.filter((id) => [start.pin, null].includes(pinOf(s, id))) : everyone;
    const ids = named ?? (group.length ? group : fail('Nobody of the party is where that route starts.'));
    ids.some((id) => s.entities[id].side === 'party') || fail('Nobody of the party is there.');
    const g = goingWith(s.entities, ids), going = g.ids ?? fail(g.problem);

    // The pace: the DM's choice within what the terrain and the slowest allow; Normal, or the most there is, when they choose none.
    let pace = null;
    const paced = hasPace(r);
    a.pace === undefined || PACE_NAMES.includes(a.pace) || fail(`A pace is ${PACE_NAMES.join(', ')}.`);
    if (paced) {
      const most = limitOf(s, r, going);
      pace = a.pace ?? (fasterThan('normal', most.pace) ? most.pace : 'normal');
      !fasterThan(pace, most.pace) || fail(`They can go at a ${most.pace} pace at most: ${most.why}.`);
    } else a.pace === undefined || fail(`A ${typeof r.aboard === 'string' || r.mode === 'boat' ? 'vessel' : 'journey like this'} goes at its own speed: there is no pace to choose.`);
    a.wind === undefined || (a.wind === 'against' && typeof r.aboard === 'string') || fail('The wind can be "against" a vessel, or left out.');

    // How long.
    a.hours === undefined || (typeof a.hours === 'number' && Number.isFinite(a.hours) && a.hours > 0 && a.hours <= MOST_HOURS) || fail(`Give the hours as a number above 0, up to ${MOST_HOURS.toLocaleString('en-US')}.`);
    const nav = typeof r.node === 'string' ? nodeOf(s, r.node) : null, pinAt = (id) => (nav?.pins ?? []).find((p) => p.id === id);
    const vessel = typeof r.aboard === 'string' ? nodeOf(s, r.aboard) || fail(`The vessel of ${name} is not in this world.`) : null;
    let total, mph = null;
    if (a.hours !== undefined) total = Math.max(1, Math.round(a.hours * 60));
    else if (r.minutes || r.hours) total = Math.max(1, Math.round(r.minutes ?? r.hours * 60));
    else {
      const miles = routeMiles(r, nav, pinAt(r.from), pinAt(r.to));
      mph = paced ? speedAt(s, r, going, pace) : journeyMph(r, { vessel: vessel?.vessel ?? null, back: dir === 'back', wind: a.wind ?? null });
      (miles !== null && mph) || fail(`Nothing says how long ${name} takes: give the hours.`);
      total = milesMinutes(miles, mph);
      total <= MOST_HOURS * 60 || fail('That is too far for one journey: give the hours.');
    }
    const limit = paced ? DAY_MINUTES : Math.min(DAY, Math.max(1, Math.round((r.hoursPerDay ?? 8) * 60)));

    // They set out: the place they leave is parked with whoever stays, and they are aboard, or on the road.
    const scene = { title: titleOf(s, end), image: pictureOf(s, s.place) }, k = knownOf(s);
    const known = !!k?.nodes.includes(end.node) && (end.node !== start.node || (k.pins[end.node] ?? []).includes(end.pin));
    const today = Math.max(0, ...party(s, going).map((e) => { const w = s.world.walked?.[e.id]; return w && s.clock - w.at < DAY ? w.minutes : 0; }));
    if (vessel) {
      isBattle(vessel) || fail(`${placeName(s, r.aboard)} is not a vessel with a map.`);
      r.aboard !== s.place || fail(`The table is already aboard ${placeName(s, r.aboard)}.`);
      arrive(s, { stale: a.stale, map: lent(s, r.aboard, ctx) }, ev, { to: r.aboard, ids: [...going], ctx });
    } else arrive(s, {}, ev, { to: ROAD, ids: [...going], road: true, ctx });
    if (s.world.walked) { for (const id of going) delete s.world.walked[id]; if (!Object.keys(s.world.walked).length) delete s.world.walked; }
    s.journey = { dir, route: r.id, to: end, travellers: [...going], pace, mph, total, done: 0, today, limit, told: false, stopped: null, halt: null, next: nextCheck(r, 0), found: null, wayside: null };
    s.journey.travellers = [...onTheWay(s)];              // and any of the party who were aboard already
    putPace(s);
    if (!vessel) roadScene(s, scene, ev);
    if (known) routeKnown(s, { route: r.id });            // a way to a place they know is one they know once they are on it (Decision 12)
    ev.push({ type: 'journeyBegan', route: r.id, name: r.name ?? null, to: end.node, place: spotOf(s, r, dir, end) ?? placeName(s, end.node), ids: [...s.journey.travellers], pace, total, ...(vessel ? { aboard: r.aboard } : {}) });
    if (everyOf(r)) ev.push({ type: 'manual', actor: null, name: 'Encounters', partial: true, text: `${wayName(s, r, dir).replace(/^./, (c) => c.toUpperCase())} has an encounter table (every ${r.encounters.every} minutes of travel). ${r.encounters.roll === 'dm' ? 'The journey stops at each check for you to roll it.' : `The engine rolls it${r.encounters.roll === 'open' ? ' in the open' : ', and tells you alone'}. It stops the journey when it finds something.`}` });
  },

  // { type: 'journeyStep', hours?, push?, gallop?, pace?, stale? }: time passes on the way, by `hours` or to the end of the travel day or the arrival, whichever is first. `push`: past the travel day, an hour at a time (or `hours`), with the saves of
  // extended travel. `gallop`: the mounts' one hour at twice the distance. `pace`: another pace from here on. `stale`: the answer for a place gone stale that they come to.
  journeyStep(s, a, ctx, ev) {
    dmOnly(ctx); noFight(s);
    const j = s.journey ?? fail('Nobody is on a journey.');
    onRoad(j);
    a.hours === undefined || (typeof a.hours === 'number' && Number.isFinite(a.hours) && a.hours > 0 && a.hours <= MOST_HOURS) || fail(`Give the hours as a number above 0, up to ${MOST_HOURS.toLocaleString('en-US')}.`);
    for (const k of ['push', 'gallop']) a[k] === undefined || typeof a[k] === 'boolean' || fail(`"${k}" is true or false.`);
    !(a.push && a.gallop) || fail('Mounts gallop within the travel day, not past it.');
    notReset(a);
    !a.push || (a.hours ?? 1) <= 24 || fail('They can push on for 24 hours at most in one step.');
    const r = routeOf(s, j.route) ?? { id: j.route, mode: 'custom' }, around = j.limit >= DAY;
    j.travellers = [...onTheWay(s)];
    party(s, j.travellers).length || fail('Nobody of the party is left to go on.');
    a.pace === undefined || (PACE_NAMES.includes(a.pace) && j.pace) || fail(j.pace ? `A pace is ${PACE_NAMES.join(', ')}.` : 'There is no pace to choose on this journey.');
    if (j.pace) {
      const most = limitOf(s, r, j.travellers);
      a.pace === undefined || !fasterThan(a.pace, most.pace) || fail(`They can go at a ${most.pace} pace at most: ${most.why}.`);
      if (a.pace !== undefined) setPace(s, r, a.pace, null, ev);
      else if (fasterThan(j.pace, most.pace)) setPace(s, r, most.pace, most.why, ev);
    }
    if (j.today >= j.limit && around) { j.today = 0; j.told = false; }      // a vessel that sails around the clock begins another day
    a.push || j.today < j.limit || fail(`They have travelled ${hoursOf(j.today)} hours since their last Long Rest: camp (a Long Rest), or push on (push).`);
    j.stopped = null; j.halt = null; j.found = null; delete j.unshown;      // what a check found and nobody fought is passed by
    if (j.next === undefined) j.next = nextCheck(r, j.done);
    let stop = null;
    // A check that falls on the way there; one that would fall as they arrive is not made.
    const checks = () => { while (!stop && j.next !== null && j.next <= j.done && j.done < j.total && party(s, j.travellers).length) stop = check(s, r, ev); };
    let left = a.hours !== undefined ? Math.max(1, Math.round(a.hours * 60)) : a.push ? 60 : Infinity;
    let passed = 0;
    const go = (minutes, way) => { timePasses(s, ev, minutes); j.done = Math.min(j.total, j.done + way); j.today += minutes; passed += minutes; left -= minutes; };
    if (a.gallop) {
      r.mode === 'mount' || fail('Only a party on mounts can gallop.');
      party(s, j.travellers).every((e) => e.riding?.on || e.rider) || fail('Not everyone is riding: mounts gallop only when the whole group rides.');
      const mounts = party(s, j.travellers).map((e) => e.riding?.on).filter((id) => typeof id === 'string');
      !mounts.some((id) => s.world.galloped?.[id]) || fail('The mounts have galloped: they need a Short or Long Rest first.');
      a.hours === undefined || fail('Mounts gallop for one hour: give no hours.');
      const minutes = Math.min(60, j.limit - j.today, Math.ceil((j.total - j.done) / 2));
      for (const id of mounts) (s.world.galloped ??= {})[id] = true;
      if (minutes > 0) go(minutes, minutes * 2);
      checks();
      left = 0;
    }
    while (!stop && left > 0 && j.done < j.total && party(s, j.travellers).length) {
      if (j.today >= j.limit && !a.push) { if (!around || left === Infinity) break; j.today = 0; j.told = false; }
      const past = j.today >= j.limit, room = !past ? j.limit - j.today : j.today < DAY_MINUTES ? DAY_MINUTES - j.today : 60 - ((j.today - DAY_MINUTES) % 60);
      const minutes = Math.min(left, room, j.total - j.done, j.next === null ? Infinity : j.next - j.done);
      go(minutes, minutes);
      if (j.today >= j.limit) dayOver(s, ev);
      // The saves are the walkers': passengers of a vessel that sails longer than 8 hours a day do not push themselves (a design choice of the spec).
      // A vessel's own day may be shorter than 8 hours: pushed past it, nobody saves before the ninth hour.
      if (past && j.limit <= DAY_MINUTES && j.today > DAY_MINUTES && (j.today - DAY_MINUTES) % 60 === 0) tire(s, ev);
      checks();
    }
    if (j.done >= j.total && party(s, j.travellers).length) {
      ev.push({ type: 'journeyed', minutes: passed, done: j.done, total: j.total, today: j.today, stop: null });
      return arriveNow(s, a, ctx, ev, 'arrived');
    }
    if (j.today >= j.limit) { dayOver(s, ev); j.halt = around ? null : 'day'; }
    j.stopped = stop ?? j.halt;
    putPace(s);                                           // for whoever is on the way now, at the pace they go
    ev.push({ type: 'journeyed', minutes: passed, done: j.done, total: j.total, today: j.today, stop: j.stopped });
  },

  // { type: 'journeyEnd', arrive: 'now' | 'time' | false, stale? }: they arrive with no more time passing ('now': "the GM can summarize this travel"), or with the rest of the way's time passed in one stretch ('time'), or stop where they are
  // (false) until a `journeyStep` or a `loadMap { node }`.
  journeyEnd(s, a, ctx, ev) {
    dmOnly(ctx); noFight(s);
    const j = s.journey ?? fail('Nobody is on a journey.');
    onRoad(j);
    ['now', 'time', false].includes(a.arrive) || fail('Say how it ends: arrive "now", with the rest of the "time", or false to stop on the way.');
    notReset(a);
    if (a.arrive === false) { j.stopped = j.halt = 'dm'; return void ev.push({ type: 'journeyEnded', route: j.route, how: 'stopped' }); }
    if (a.arrive === 'time' && j.total > j.done) { const m = j.total - j.done; timePasses(s, ev, m); j.done = j.total; j.today = Math.min(j.limit, j.today + m); }
    arriveNow(s, a, ctx, ev, a.arrive);
  },

  // { type: 'journeyFight', bound? | stock? | map?, row?, foes?, take?, name?, entry?, hidden?, start? }: a fight on the way. It is fought on a map bound to the route (`bound`, its wayside), a stock map (`stock`) or one the DM drew (`map`), a
  // site beside the road the travellers go to; with none of them, on the vessel they are aboard. The foes are the DM's list, a row of the route's table (`row`, its number from 0), or what the last check found, at the encounter distance of
  // the route's terrain, and with them those of the road (or the deck) the DM takes along (`take`, `takeOf`). `start: false` sets them down and starts no fight yet (they may talk); `hidden`: only the DM sees them.
  journeyFight(s, a, ctx, ev) {
    dmOnly(ctx); noFight(s);
    const j = s.journey ?? fail('Nobody is on a journey.');
    onRoad(j);
    const r = routeOf(s, j.route) ?? { id: j.route }, ids = [...onTheWay(s)], aboard = s.place !== ROAD;
    party(s, ids).length || fail('Nobody of the party is left to fight.');
    let rows = null;
    if (a.row !== undefined) {
      a.foes === undefined || fail('Give a row of the table or the foes, not both.');
      const t = (s.world.tables ?? []).find((x) => x?.id === r.encounters?.table) ?? fail('This route has no encounter table.');
      rows = (Number.isInteger(a.row) ? t.rows[a.row] : null) ?? fail(`${t.name} has no such row: its rows are 0 to ${t.rows.length - 1}.`);
      rows.foes?.length || fail('That row of the table has no foes.');
    } else if (a.foes === undefined && j.found) rows = (s.world.tables ?? []).find((x) => x?.id === j.found.table)?.rows?.[j.found.row] ?? null;
    const foes = foesOf(s, a, rows?.foes ?? null), own = a.bound === undefined && a.stock === undefined && a.map === undefined;
    !own || aboard || fail('Choose a map to fight on: one bound to the route, a stock map, or one drawn now.');
    !(own && a.take?.length) || fail('The fight is on the vessel: whoever stands there is in it already.');
    const taken = takeOf(s, a, new Set(ids));
    if (!own) {
      const doc = chosenMap(s, a, fightChoices(s)), name = siteName(a.name, 'The wayside'), from = s.place, sc = s.scene;
      // Under the navigation map they cross: they set out from it or from below it, so the site tells the players of no place they do not know.
      let parent = waysOf(r)[j.dir]?.[0]?.node ?? null;
      for (let n = 0; parent !== null && nodeOf(s, parent)?.kind !== 'nav' && n < 16; n++) parent = nodeOf(s, parent)?.parent ?? null;
      endPace(s);                                         // nobody is travelling while they fight beside the road: journeyResume puts it back. Before the site, so that their first look there is without it
      const id = intoSite(s, { doc, name, parent, pin: null, ids, entry: a.entry, along: taken }, ev, true);
      Object.assign(j, { wayside: id, from, scene: from === ROAD && sc ? sc : null });
      if (j.scene?.open) ev.push({ type: 'sceneEnd', scene: sc.id, title: sc.title, why: 'set aside' });
    } else a.name === undefined && a.entry === undefined || fail('The fight is on the vessel: it needs no name or entry.');
    // Aboard, the players may see nothing of the call (hidden foes): what the road's stop told them stands (view-places.js `waits`, #2361). `unshown`: who was there before it.
    if (own && (j.found || j.stopped === 'check')) j.unshown = Object.keys(s.entities);
    if (j.halt === undefined) j.halt = haltOf(j);
    j.stopped = 'fight'; j.found = null;
    if (!foes.list.length && !taken.length) return;
    const terrain = r.terrain ?? (r.mode === 'boat' ? 'waterborne' : null), dice = Object.hasOwn(ENCOUNTER_DISTANCE, terrain ?? '') ? ENCOUNTER_DISTANCE[terrain] : null, d = dice ? roll(s, dice) : null;
    placeFoes(s, foes, d ? { feet: d.total * 10, dice: d.dice } : null, ev, taken);
  },

  // { type: 'journeyResume', keep?, stale? }: back on the road (or aboard) after a fight on the way, and the journey goes on from where it was. The site is thrown away with whatever is left on it, unless `keep`.
  journeyResume(s, a, ctx, ev) {
    dmOnly(ctx); noFight(s);
    const j = s.journey ?? fail('Nobody is on a journey.');
    a.keep === undefined || typeof a.keep === 'boolean' || fail('"keep" is true or false.');
    notReset(a);
    if (j.wayside) {
      const { from, scene } = j, site = nodeOf(s, j.wayside), ids = [...onTheWay(s)];
      if (a.keep && site) keepSite(s, site);
      arrive(s, from === ROAD ? {} : { stale: a.stale }, ev, { to: from, ids, road: from === ROAD, wayside: true, drop: !a.keep, ctx });
      if (from === ROAD && scene) { s.scene = scene; if (scene.open) ev.push({ type: 'sceneStart', scene: scene.id, title: scene.title }); }
      j.wayside = null; delete j.from; delete j.scene;
    } else {
      j.stopped === 'fight' || fail('They are on the way already.');
      a.keep === undefined || fail('There is no place beside the road to keep.');
    }
    j.stopped = j.halt ?? null; j.found = null; delete j.unshown;      // stopped as they were before the fight: at the day's end, or by the DM
    j.travellers = [...onTheWay(s)];
    putPace(s);
    ev.push({ type: 'journeyResumed', route: j.route });
  },
};
