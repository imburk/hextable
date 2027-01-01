// Fights and turns: finding a hidden creature by a reaction, the order of a round (stepping away), the end of a fight, strike first, and Command and Confusion at the start of a turn.
import { die, rand } from '../rng.js';
import { effectsOf, fightOver, restamp, standBar, thisTurn, turnKey } from '../durations.js';
import { apart, concealed, FT, hasColumn, regionAt, under, unseenCreature } from '../space.js';
import { raised, sightRule, unknown } from '../vision.js';
import { concludeFight } from '../rewards.js';
import { canSee, inViewOf } from '../sight.js';
import { unblocked, current, ownerOf, dying, fail, fighters, hostile, inFight, living, partyOf, steering, up } from './shared.js';
import { aloft, detectOn, followMasters, initiativeSort, tieOf, unhide } from './world.js';
import { passive, condition, COMMAND_WORDS, seesFor } from './rolls.js';
export { seesFor };
import { tryLand } from './sheets.js';
import { refill } from '../tides.js';
import { col, gridOf } from '../grid.js';

// Off (the SRD's way; a new table has it off): an attack, a hostile cast or a creature's harmful action outside a fight
// starts the fight and is not made. Everyone rolls Initiative, and the creature
// makes it on its turn. 'casts' or 'all' (house rules; see strikesFirst): it lands first, then the fight starts, in the
// same action, so one undo takes back both (casting.js, attacks.js).
// Does `e`'s harmful act at `targets` land first? `kind` is 'cast', 'attack' or 'act'. No fight on, and:
//   - 'all' (#585, new rule): one it is aimed at or catches is of another side (the DM's creature at the party, or a
//     party member at a foe), whoever sends it;
//   - 'casts' (the rule as #372 built it, kept byte for byte for tables saved before #585): the DM's cast, by a creature
//     not of the party, aimed at or catching a party member, while `autoEngage` is on;
//   - 'off' (or absent): never.
export function strikesFirst(s, e, targets, kind, ctx) {
  if (s.encounter) return false;
  const mode = s.settings?.strikeFirst ?? 'off';
  if (mode === 'all') return targets.some((t) => t && t.id !== e.id && hostile(e, t));
  if (mode === 'casts') return kind === 'cast' && ctx?.role === 'dm' && s.settings.autoEngage === true && e.side !== 'party' && targets.some((t) => t?.side === 'party');
  return false;
}
// Taken before the act does anything: where its events begin, whose Reaction was spent already, and who the party does
// not know of now (review of #594, M1: a hiding creature's own attack roll or Verbal component gives it away during the
// act, and its act must still be told as an unseen creature's).
export const strikeStart = (s, ev) => ({
  from: ev.length,
  used: new Set(living(s).filter((o) => o.reactionUsed).map((o) => o.id)),
  unknown: new Set(Object.values(s.entities).filter((o) => !o.object && unknown(s, o)).map((o) => o.id)),
});
export function endEncounter(s, ev, result) {
  for (const e of fighters(s)) {
    delete e.cond.dodging; delete e.cond.disengaged; e.reactionUsed = false;
    if (e.legend) { e.legend.acts = 0; e.legend.again = {}; }          // and when a fight ends (`resisted` stays until a Long Rest)
    if (up(e) && !standBar(s, e)) delete e.cond.prone;    // nothing stops you standing once the fight is over, bar a spell that does
  }
  // Stepping away is for a fight: whoever was set aside, or asked to be, is back when it ends.
  for (const e of Object.values(s.entities)) if (e.away) { delete e.away; ev.push({ type: 'back', id: e.id, why: 'fightOver' }); }
  // A weapon left unloaded beside a Shield (weapons.js `oneShot`, #2089) is loaded again, wherever its creature now stands: the next fight starts loaded.
  for (const w of [s, ...Object.values(s.parked ?? {})]) for (const e of Object.values(w?.entities ?? {})) delete e.unloaded;
  ev.push({ type: 'encounterEnd', result, rounds: s.encounter.round, fight: s.encounter.id });
  for (const fx of s.effects ?? []) if (fx.zone?.due) delete fx.zone.due;       // a drift left to choose (Incendiary Cloud) goes with the fight: no drift out of one (#1101)
  refill(s, ev);                                       // a trench Control Water left to fill by the next round fills now (tides.js)
  fightOver(s, ev);
  concludeFight(s, ev, result, s.encounter, fighters(s), tryLand);      // XP and loot for a fight won or ended (rewards.js)
  s.encounter = null;
}
export function checkEnd(s, ev) {
  deadObeyNot(s);
  if (!s.encounter) return;
  const f = fighters(s);
  // A party lying at 0 Hit Points is down, not beaten: the fight goes on while anyone is still rolling.
  const foes = f.some((e) => e.side === 'foe' && up(e)), party = partyOf(f).some((e) => up(e) || dying(e));
  if (foes) delete s.encounter.foeless;      // a foe is in this fight, however it came to be one (a side changed); one that joins is marked at once (world.js `joinEncounter`)
  if (foes && party) return;
  // A fight is not won while a foe the party KNOWS of stands in its arena outside the order (#2024, the Cliff Keep rehearsal: skeletons stood by the dead one and the fight closed with rewards). It stays open and the DM
  // alone is asked, once for each set of foes: bring them in (`joinFight` with `foes`), or end the fight (`endEncounter`). A foe the party does not know of (hidden, or in a place not shown) never changes what players
  // see: the fight ends as it always did and the DM alone is told, naming it and its room (below). A defeat ends it as before.
  const left = !foes && party ? standingOut(s) : [];      // read before the fight (and its arena) is gone
  const seen = left.length ? standingOut(s, true) : [];
  if (seen.length) return holdOpen(s, ev, seen);
  // A fight the DM called that has never had a foe in its order (`foeless`, set at the call: resolve.js `startEncounter`) is not won (#2432): it stays open, and with nobody of the party left to play it, it is merely ended.
  if (s.encounter.foeless) return party ? holdEmpty(s, ev, left) : endEncounter(s, ev, 'ended');
  endEncounter(s, ev, !foes ? 'victory' : 'defeat');
  if (left.length) {
    const rooms = placesOf(s, left.filter((e) => e.hidden || unseenCreature(s.map, e, (c) => aloft(s, c))));
    ev.push({ type: 'manual', actor: null, name: 'Fight won', partial: true, text: `The fight is won, but ${left.length > 1 ? `${left.length} foes still stand` : 'one foe still stands'} in its arena and ${left.length > 1 ? 'were' : 'was'} not fought. Outside the initiative order: ${left.map((e) => e.name).join(', ')}${rooms.length ? ` (not shown to the party: ${rooms.join(', ')})` : ''}.${rooms.length ? ` Show ${rooms.length > 1 ? 'those places' : rooms[0]} (Map, sight and light), then call for initiative again to fight ${left.length > 1 ? 'them' : 'it'}.` : ' Call for initiative again to fight them, or deal with them as you see fit.'}` });   // for the DM alone (a partial manual, view-events.js), #1719
  }
}
// Told to the DM alone (a partial manual, view-events.js): the card's first sentence stands whole (todo.js `splitWords`). Players see a fight that goes on with the heroes in its order, nothing of who is out or where.
function holdOpen(s, ev, left) {
  widen(s, left);
  const key = left.map((e) => e.id).sort().join(','), many = left.length > 1;
  if (s.encounter.outAsked === key) return;
  s.encounter.outAsked = key;
  const rooms = placesOf(s, left.filter((e) => e.hidden || unseenCreature(s.map, e, (c) => aloft(s, c))));
  ev.push({ type: 'manual', actor: null, name: 'Foes still stand', partial: true, text: `Foes still stand: ${many ? `${left.length} are` : 'one is'} outside the initiative order, so the fight is not over. ${left.map((e) => e.name).join(', ')}${rooms.length ? ` (not shown to the party: ${rooms.join(', ')})` : ''}. Bring ${many ? 'them' : 'it'} in (the desk's Show it shows ${rooms.length > 1 ? 'their rooms' : rooms.length ? 'the room' : 'them'} and rolls Initiative), or end the fight.` });
}
// A fight called with no foe (#2432): the DM alone is told, once. `left` are foes of the arena the party does not know of: they are named, and the arena is not widened, so players are sent the same with or without them.
function holdEmpty(s, ev, left) {
  if (s.encounter.foeless === 'told') return;
  s.encounter.foeless = 'told';
  const rooms = placesOf(s, left.filter((e) => e.hidden || unseenCreature(s.map, e, (c) => aloft(s, c))));
  ev.push({ type: 'manual', actor: null, name: 'No foes', partial: true, text: `No foe is in this fight, so it is not won. Bring foes in, or end the fight.${left.length ? ` Outside the initiative order: ${left.map((e) => e.name).join(', ')}${rooms.length ? ` (not shown to the party: ${rooms.join(', ')})` : ''}.` : ''}` });
}
// The names of the places (regions) the creatures stand in, once each, for a note to the DM alone (#1719).
export function placesOf(s, list) {
  return [...new Set(list.map((e) => { const sf = under(s.map, e.pos), r = sf && regionAt(s.map, sf.level.id, e.pos); return r?.name || r?.id; }).filter(Boolean))];
}
// Foes a won fight would leave standing in its arena outside the order (#1719): awake (up and not unconscious), not merged with stone, not an object or a thing with no turn (the Unseen Servant), and not hidden: a foe the DM
// hid is his own, unless a module staged it (`enc`, #2024), the DM did not hide it again himself (`dmHid`, #2093), and the DM alone is asked (`known` false). With `known`, only those the party knew of when the fight was called (`encounter.knew`) and still knows of (not hidden, in a place shown): the only ones that hold a fight open. A foe found or shown later changes nothing players are sent, so a fight ends as it always did.
// A foe hurt in the fight (`encounter.hurt`, resolve.js `damage`; #2057) counts too, inside the arena or beyond it, and whether or not the party knew of it at the call: with `known`, while they know of it now.
// A creature a fight started from a staged encounter left out as another room's (`encounter.apart`, #2078) is not of this fight: never counted, unless the fight hurt it. `all`: count those too (what the DM may still bring in).
export const standingOut = (s, known = false, all = false) => {
  const hurt = new Set(s.encounter.hurt), apart = new Set(all ? [] : s.encounter.apart ?? []);
  return Object.values(s.entities).filter((e) => e.side === 'foe' && up(e) && !e.cond?.unconscious && (!e.hidden || (e.enc && !known && !e.dmHid)) && !e.melded && !e.object && !e.bond?.thing && e.bond?.turn !== 'none'
    && (s.encounter.arena[col(e.pos)] || hurt.has(e.id)) && (!apart.has(e.id) || hurt.has(e.id)) && !s.encounter.order.some((o) => o.id === e.id)
    && (!known || ((s.encounter.knew?.includes(e.id) || hurt.has(e.id)) && !e.hiding && !unseenCreature(s.map, e, (c) => aloft(s, c)) && !unknown(s, e))));
};
// The arena grows to hold those of `list` beyond it (hurt there, #2057), so that they can be brought in and fought. Named only creatures the party knows of: the arena is drawn to the players.
function widen(s, list) {
  const enc = s.encounter, out = list.filter((e) => !enc.arena[col(e.pos)]);
  if (!out.length) return;
  const G = gridOf(s.map);
  enc.radius = out.reduce((r, e) => Math.max(r, G.dist(enc.center, e.pos)), enc.radius);
  for (const h of G.range(enc.center, enc.radius)) if (hasColumn(s.map, h)) enc.arena[col(h)] = 1;
}
// The window for legendary actions (engine/legendary.js, docs/specs/legendary.md, Decision 3) is opened from here, but it is made in a module
// above this one (it plays turns, so it imports advanceTurn): it hands its opener over when it loads (engine.js imports it), so no import cycle.
export const HOOKS = { window: null, drift: null, walk: null, plates: null, compel: null };      // `drift` (casting.js): a drifting zone of the creature whose turn starts or ends moves (docs/specs/rules-expansion.md, "Build notes: #1101")
// Command (the `command` step, rolls.js): at the start of the creature's turn, the commands put on it before this turn are carried out. Halt, Grovel and Drop leave it no movement, no action and no Bonus Action (its Reaction is its own);
// Grovel also makes it Prone (after it has stood up, as it would have). Approach and Flee are walked by the engine (movement.js, `HOOKS.walk`: the ordinary walk, #1117; the DM walks one the engine cannot), and what a Drop lets go of is not kept: the DM does that, told here.
export function commandsOn(s, e, ev) {
  HOOKS.plates?.(s, e, ev);                        // the last thing a turn's start does (resolve.js `beginTurn`): the traps this creature stands on reset and go off (movement.js `plates`, #1523)
  if (up(e)) detectOn(s, e, ev);                   // a Detect Magic it runs reads again, told to its runner (world.js `magicCheck`, #1568)
  const b = s.encounter.budget;
  for (const fx of [...effectsOf(s)]) for (const p of fx.parts) {
    if (p.ended || p.target !== e.id || !p.command || thisTurn(s, p.born)) continue;
    const by = s.entities[fx.source], caster = by?.name ?? 'the caster', what = COMMAND_WORDS[p.command];
    if (p.command === 'grovel') condition(s, e, 'prone', ev, { actor: fx.source, src: { name: fx.name } });
    if (['halt', 'grovel', 'drop'].includes(p.command)) { b.move = 0; b.action = 0; b.extraUsed = true; b.bonus = 0; }
    ev.push({ type: 'manual', actor: fx.source, name: fx.name, partial: true, text: `${e.name} ${p.command === 'halt' ? 'does not move and takes no action or Bonus Action this turn' : `must ${what} on this turn`}.` });   // for the DM alone (a note would name a creature the players may not see)
    if (p.command === 'approach' || p.command === 'flee') {
      const near = p.command === 'approach', w = by && !by.dead ? HOOKS.walk?.(s, e, near ? { mode: 'toward', of: by } : { mode: 'away', from: by }, ev) : null;
      if (!w && !near && by && !by.dead) { b.move = 0; b.action = 0; b.extraUsed = true; b.bonus = 0; }       // Flee spends its turn moving: one the engine cannot walk (Speed 0, grappled) has spent it, and the DM moves it if it can
      if (!w) ev.push({ type: 'manual', actor: fx.source, name: fx.name, partial: true, text: near
        ? `${e.name} moves toward ${caster} by the shortest, most direct route, and its turn ends if it moves within 5 feet of ${caster}. The engine could not walk it (it is ridden or riding, held aloft, has no Speed, or ${caster} is gone): the DM moves it.`
        : `${e.name} spends its turn moving away from ${caster} by the fastest means it has (it may Dash). The engine could not walk it (it is ridden or riding, held aloft, has no Speed, or ${caster} is gone): the DM moves it.` });
      else {
        // Approach: its turn ends only if it moved within 5 feet of the caster (the SRD's words; short of that it keeps its action). Flee: the turn is spent moving, so it ends.
        const ends = near ? w.near && w.steps > 0 : true;
        if (ends && w.alive) { b.move = 0; b.action = 0; b.extraUsed = true; b.bonus = 0; }
        const way = near && w.near && !w.steps ? `is already within 5 feet of ${caster}, so it does not move and keeps its action` : near ? `walked ${w.steps} step${w.steps === 1 ? '' : 's'} (${w.feet} ft) toward ${caster}${w.near ? ' and is within 5 feet of it, so its turn ends' : w.steps ? ', and is not within 5 feet of it, so it keeps its action' : w.alive ? ': it could get no closer, so it keeps its action' : ''}`
          : `Dashed and moved ${w.steps} step${w.steps === 1 ? '' : 's'} (${w.feet} ft) away from ${caster}, and its turn ends. The engine walks, flies or swims it by its best Speed; if it has a quicker means (a teleport, say), the DM moves it instead`;
        ev.push({ type: 'manual', actor: fx.source, name: fx.name, partial: true, text: `${e.name} ${way}.${w.alive ? '' : ` ${e.name} did not live to finish the walk.`}` });
      }
    }
    if (p.command === 'drop') ev.push({ type: 'manual', actor: fx.source, name: fx.name, partial: true, text: `${e.name} drops whatever it is holding, then its turn ends (the engine has taken its movement, action and Bonus Action). The DM puts what it held on the ground.` });
  }
  if (up(e)) HOOKS.compel?.(s, e, ev);               // Compulsion (movement.js `compelled`, #1685): the direction its caster named is walked, and the save after it is made
}
// Confusion (the `confuse` step, rolls.js): at the start of the creature's turn it has no Bonus Action and (its Reaction marked spent again, as the turn gave it back) no Reaction, and the engine rolls 1d10 for its behavior.
// 1: it uses all its movement to move in a direction (1d4: north, east, south, west) and takes no action: the engine takes the action and walks it that way as far as its movement goes (`HOOKS.walk`, movement.js, #1117: `grid.compass` says which hexes or squares are north; on hexes it alternates the two that lean that way).
// 2 to 6: it neither moves nor acts: the engine takes the movement and the action. 7 and 8: it does not move, and it takes the Attack action for one melee attack against a random creature within reach: the engine takes the movement and
// picks the creature (one draw, whatever the number of creatures, so the dice do not depend on who is near) from those in its longest melee reach that the party knows of (never one hidden from it: a pick must not tell a player of a creature it
// cannot see; the DM adds any it hides to the pool), and the attack handler allows the one attack at that creature only (`confusedFoe`, attacks.js). 9 and 10: it chooses. All told to the DM alone (`partial` manual: a note would name a creature).
const COMPASS = ['north', 'east', 'south', 'west'];
// On a 7 or 8 the only action a Confused creature may take is the one melee attack (`attack`, and `act` at the creature chosen); anything else is refused, with the reason. `what`: the action it asked for.
export function confusedOnly(s, e, what) {
  if (!s.encounter || current(s) !== e.id || !s.encounter.flags?.[`confused:${e.id}`]) return;
  const foe = confusedFoe(s, e);
  fail(foe ? `${e.name} is Confused: this turn it can only make one melee attack at ${s.entities[foe]?.name ?? 'the creature the dice chose'}, so it cannot ${what}.`
    : `${e.name} is Confused: the dice called for one melee attack, but no creature it may attack is within its reach, so it takes no action this turn and cannot ${what}.`);
}
export const confusedFoe = (s, e) => {
  if (!s.encounter || current(s) !== e.id) return null;
  const pre = `confusedFoe:${e.id}:`, k = Object.keys(s.encounter.flags ?? {}).find((x) => x.startsWith(pre));
  return k ? k.slice(pre.length) : null;
};
export function confusedOn(s, e, ev) {
  const enc = s.encounter, b = enc.budget;
  for (const fx of [...effectsOf(s)]) for (const p of fx.parts) {
    if (p.ended || p.target !== e.id || !p.confuse) continue;
    e.reactionUsed = true; p.confuse.had = false; b.bonus = 0;
    const r = die(s, 10), draw = rand(s), name = fx.name;
    // A party creature's own player is told the roll and what it may do (a plain `note`: the pick is only among creatures the party knows of, so it names no one hidden); the DM's `manual` stays.
    const tell = (text, plain) => { ev.push({ type: 'manual', actor: fx.source, name, partial: true, text }); if (e.side === 'party') ev.push({ type: 'note', id: e.id, text: `${e.name} is Confused and rolled ${r} on the d10: ${plain}` }); };
    if (r === 1) {
      const way = COMPASS[die(s, 4) - 1], feet = b.move;
      b.action = 0; b.extraUsed = true;
      const w = HOOKS.walk?.(s, e, { mode: 'compass', way }, ev);        // the d4 is rolled first, and rolled for a creature that cannot walk too (one stream of dice)
      b.move = 0;
      if (!w) return tell(`${e.name} is Confused and rolled 1 on the d10: it takes no action and uses all its movement (${feet} feet) to move ${way}. The engine has taken its movement and action; it could not walk it (it is ridden or riding, held aloft, or has no Speed), so the DM moves it ${way}, as far as it can go.`, `it takes no action and uses all its movement to move ${way}; the DM moves it.`);
      const far = `${w.steps} step${w.steps === 1 ? '' : 's'} (${w.feet} ft)`;
      return tell(`${e.name} is Confused and rolled 1 on the d10: it takes no action and uses all its movement to move ${way}. The engine walked it ${w.steps ? far : 'no distance'} ${way}${w.alive ? ', as far as it could go' : ` and it did not live to finish`}.`,
        w.steps ? `it takes no action and uses all its movement to move ${way}.` : `it takes no action and would use all its movement to move ${way}, but it cannot go that way.`);
    }
    if (r <= 6) {
      b.move = 0; b.action = 0; b.extraUsed = true;
      return tell(`${e.name} is Confused and rolled ${r} on the d10: it does not move and takes no action (the engine has taken its movement, action and Bonus Action).`, 'it does not move and takes no action.');
    }
    if (r <= 8) {
      b.move = 0; b.extraUsed = true;                                    // its one attack is the Attack action's: no extra action beside it
      enc.flags[`confused:${e.id}`] = true;
      const reach = Math.max(FT, ...(e.attacks ?? []).filter((a) => a.type === 'melee').map((a) => a.reach ?? FT), ...(e.actions ?? []).map((a) => a.target?.creature?.reach ?? 0));
      const pool = living(s).filter((o) => o.id !== e.id && !o.object && inFight(s, o.id) && !unknown(s, o) && apart(s, e, o) * FT <= reach && unblocked(s, e, o)).sort((x, y) => (x.id < y.id ? -1 : 1));
      const v = pool.length ? pool[Math.min(pool.length - 1, Math.floor(draw * pool.length))] : null;
      if (v) enc.flags[`confusedFoe:${e.id}:${v.id}`] = true; else { b.action = 0; b.extraUsed = true; }       // nobody it may attack: it takes no action
      return tell(`${e.name} is Confused and rolled ${r} on the d10: it does not move, and takes the Attack action to make one melee attack against a random creature within reach. ${v ? `The engine picked ${v.name} from the ${pool.length} within ${reach} feet that the party knows of, and allows that one attack at it only; no spell or other action. The DM adds any creature the party does not know of to the pool and, if one is picked instead, makes the attack by hand.` : `No creature the party knows of is within ${reach} feet, so the engine has taken its action; if the DM finds one the party does not know of, the DM makes its one attack by hand.`}`, v ? `it does not move, and its one action is a single melee attack at ${v.name}; nothing else.` : 'it does not move and takes no action.');
    }
    return tell(`${e.name} is Confused and rolled ${r} on the d10: it chooses its behavior this turn, with no Bonus Action and no Reaction.`, 'it chooses what to do, with no Bonus Action and no Reaction.');
  }
}
// A creature a Dominate spell holds that has died obeys nothing (#1703, DEBT T405 (9)): its command, given or stamped on a turn, goes, so a corpse is no one's to play and a command given before it fell does
// not wait for a turn after a revival. Its bond stays until the spell ends (docs/specs/companions.md, the Dominate amendment). In the fight's order it stays as every dead creature does: in its place, its
// turns passed over (resolve.js, advanceTurn), so the order players are sent is what it is for any foe that dies. Run where a death is settled in a fight (checkEnd) and at the start of every turn.
function deadObeyNot(s) {
  for (const x of Object.values(s.entities)) if (x.dead && x.bond?.dominated === true && x.bond.commanded) x.bond.commanded = null;
}
// A command (`command`, companions.js; Decision 6, amendment A2) is for the commanded creature's next turn: at the
// start of that turn it is stamped with it (`commanded.turn`), and for that turn `ownerOf` gives the master's player
// (shared.js). Spent once that turn is over: the start of its next turn clears it, as it does a command given in
// another fight or outside one (`at` not of this fight), so a command never carries into a later fight. Returns the
// prompt for the master's player ("Brenna's Zombie is yours this turn."), or null when the master has no player.
export function takeCommand(s, e) {
  deadObeyNot(s);
  const b = e.bond, c = b?.commanded;
  if (b?.orders !== 'command' || !c || typeof c !== 'object') return null;
  const key = turnKey(s), fight = typeof c.at === 'string' ? c.at.slice(0, c.at.indexOf(':')) : null;
  if (c.turn === key) return null;
  if (c.turn !== undefined || fight !== String(s.encounter.id)) { b.commanded = null; return null; }
  c.turn = key;
  const m = s.entities[b.to], to = ownerOf(s, m);
  if (!to) return null;
  const text = `${e.name.startsWith(`${m.name}'s `) ? e.name : `${m.name}'s ${e.name}`} is yours this turn.`;
  return { type: 'commandedTurn', id: e.id, by: m.id, to, ...(c.order ? { order: c.order } : {}), text };
}
// A table convenience the SRD has no rule for (it has no "delay your turn"): a creature whose player
// has stepped away (a break, a phone call, a lost connection) is set aside in the turn order, and the
// table rule `away` says what becomes of its turns while it is (SETTING_TEXT.away, dm.js):
//   dodge    (the default) it takes the Dodge action on its turn and stays where it is;
//   end      its turn moves to the end of the round, its place given back next round;
//   endKeep  the same, and it keeps the place at the end;
//   hold     its turn passes untaken; back within the round, it takes it after the turn going on;
//   standIn  a stand-in plays it (the client's monster AI, ai.js; the engine plays nothing itself).
// A creature moved to the end that is still away there, or that has no one present after it, takes
// the Dodge action. The engine never sets anyone aside by itself: only the DM or the creature's player.
export const AWAY = ['dodge', 'end', 'endKeep', 'hold', 'standIn'];
// What is done with this creature's turns now: one of AWAY, or null if it is present (or has only asked to step away).
export const awayHow = (s, e) => (e?.away && !e.away.asked ? e.away.how : null);
// Is anyone after this place in the order who will take a turn of their own?
export function presentAfter(s, i) {
  return s.encounter.order.slice(i + 1).some((o) => { const x = s.entities[o.id]; return x && up(x) && !awayHow(s, x); });
}
// Put a creature's turn at the end of this round's order. `turn`: the budget and flags of a turn
// set aside part-way through, to go on with there.
export function moveToEnd(s, id, keep, turn, ev) {
  const enc = s.encounter, moved = (enc.moved ??= {});
  const n = Math.max(0, ...Object.values(moved).map((m) => m.n ?? 0)) + 1;
  moved[id] = { n, keep, round: enc.round, ...(turn ? { turn } : {}) };
  ev.push({ type: 'turnMoved', id, to: 'end', keep, round: enc.round });
  settleOrder(s);
}
// Bring a creature whose turn was held this round back in, to take that turn after the one going on.
export function heldBack(s, e, ev) {
  const enc = s.encounter, cur = current(s);
  if (!enc || enc.held?.[e.id] !== enc.round || cur === e.id || !cur) return;
  delete enc.held[e.id];
  (enc.moved ??= {})[e.id] = { after: cur, keep: false, round: enc.round };
  ev.push({ type: 'turnMoved', id: e.id, to: 'next', round: enc.round });
  settleOrder(s);
}
// Lay the order out again from who was moved where: everyone else in the order as it stands, a creature
// taken back in after another just after it, then those moved to the end, first moved first. The turn stays
// with the creature whose turn it is. A creature joining the fight is put in without moving anyone
// (insertSlot, world.js), before those moved to the end; the order is sorted whole only at the start of a
// fight and at a round start that gives a place back (newRound, below), and this then puts the moved ones back.
export function settleOrder(s) {
  const enc = s.encounter, moved = enc?.moved;
  if (!moved) return;
  // A stamp from before state version 22 names a place in the order (durations.js, thisTurn): name it by
  // its creature before the places move, so it still means that creature's turn after.
  for (const fx of effectsOf(s)) {
    for (const p of fx.parts) if (p.born !== undefined) p.born = restamp(enc, p.born);
    if (fx.zone?.last) for (const k of Object.keys(fx.zone.last)) fx.zone.last[k] = restamp(enc, fx.zone.last[k]);
  }
  const cur = enc.turn >= 0 ? current(s) : null;
  for (const id of Object.keys(moved)) if (!enc.order.some((o) => o.id === id)) delete moved[id];
  // A creature taken back in after another (heldBack: `after`) is seated once, when it comes back, and from then
  // on stays where it stands for the rest of the round (`placed`): seating it again behind its anchor on every
  // later turn would carry it with the anchor when a companion's place changes (a bond, a free), past creatures
  // that have had their turn, and give them a second one (review of #317, round 2, B1 and B2).
  // A creature taken back in while the creature whose turn it is was moved to the end of the round (`end`,
  // `endKeep`) is seated straight behind it in that end block, as one moved there right after it: seated in
  // initiative order it would sit behind the turn, among those who have had theirs, and lose its own (#320).
  // Every creature that is up and stays up acts once a round: those before the turn have acted, those after
  // it have not, so a creature brought back in goes after the turn and nobody already past it moves.
  const atEnd = (id) => moved[id] && !moved[id].after && !moved[id].placed && enc.order.some((o) => o.id === id);
  // An anchor that is itself waiting to be seated (two records of the old form, from a save) is seated first.
  const back = [], waiting = enc.order.filter((x) => moved[x.id]?.after);
  while (waiting.length) {
    const i = Math.max(0, waiting.findIndex((o) => !waiting.some((w) => w.id === moved[o.id].after)));
    back.push(...waiting.splice(i, 1));
  }
  for (const o of back) {
    // Behind the creature it was taken back in after, wherever the turn is: a record of the old form is kept all
    // round with the creature seated straight behind its anchor, so an anchor that has had its turn means the
    // creature has had its own too, or is taking it. Only if the anchor is gone is it seated behind the creature
    // whose turn it is, and if it is that creature itself, it stays where it stands.
    const gone = !enc.order.some((x) => x.id === moved[o.id].after);
    const anchor = !gone ? moved[o.id].after : cur !== o.id ? cur : null;
    if (!anchor) { delete moved[o.id].after; moved[o.id].placed = true; continue; }
    if (atEnd(anchor)) {
      const n = moved[anchor].n;
      for (const m of Object.values(moved)) if (m.n > n) m.n++;
      moved[o.id] = { n: n + 1, keep: false, round: moved[o.id].round };
      continue;
    }
    moved[o.id].after = anchor;
  }
  const rest = enc.order.filter((o) => !moved[o.id] || moved[o.id].placed);
  for (const o of back.filter((x) => moved[x.id].after)) {
    let at = rest.findIndex((x) => x.id === moved[o.id].after);
    // Behind the companions that take their turn straight after that creature's (or after its master's, if it is
    // one), not between them (review of #317, L4).
    // A creature taken back in after a companion that acts before its master (A1) goes behind that master's whole
    // group, the master and its `after` companions too, so the group is not split.
    const lead = at < 0 ? null : tieOf(rest[at]) ?? rest[at].id;
    while (at >= 0 && rest[at + 1] && (tieOf(rest[at + 1]) === lead || rest[at + 1].id === lead)) at++;
    rest.splice(at < 0 ? rest.length : at + 1, 0, o);
    delete moved[o.id].after;
    moved[o.id].placed = true;
  }
  const ends = enc.order.filter((x) => moved[x.id] && !moved[x.id].after && !moved[x.id].placed).sort((a, b) => moved[a.id].n - moved[b.id].n);
  enc.order = [...rest, ...ends];
  if (cur) enc.turn = enc.order.findIndex((o) => o.id === cur);
  if (!Object.keys(moved).length) delete enc.moved;
}
// A new round: turns held last round are gone (a creature has one turn a round), and every place
// moved for one round only is given back (initiative order, as `initiativeSort` keeps it).
export function newRound(s) {
  const enc = s.encounter;
  delete enc.held;
  delete enc.rode;                                     // a mount got down from last round has its turns again (stage C6a)
  takeUpOrders(s);                                     // a before or after choice made last round takes effect now (A1)
  // A companion whose place behind its master could not change in the middle of the last round (bonded or
  // freed then, or a master who joined after it) takes it now (followMasters, world.js).
  if (followMasters(s, false)) enc.turn = 0;
  if (!enc.moved) return;
  let back = false;
  for (const [id, m] of Object.entries(enc.moved)) {
    delete m.turn;
    if (!m.keep || m.after || m.placed) { delete enc.moved[id]; back = true; }
  }
  if (back) { initiativeSort(enc.order); enc.turn = 0; }
  settleOrder(s);
  enc.turn = 0;
  // A companion whose master (or itself) was set aside last round only, and so could not change sides above, does so
  // now that the place is given back: nobody has had a turn in this round yet.
  followMasters(s, false);
  enc.turn = 0;
}
// A before or after choice for a companion (`companionOrder`, companions.js; A1) is kept in `bond.orderNext` while a
// fight goes on and taken up here, at a round's start, never in the middle of one: moving a companion round a master
// who is mid-turn could give it a second turn or take its turn away. Every bond, in the fight or not: one that joins
// later this round joins by the round's choice.
export function takeUpOrders(s) {
  for (const e of Object.values(s.entities)) {
    if (!e.bond?.orderNext) continue;
    if (steering(s, e)) continue;                      // a ridden steed has no place of its own: its choice waits (A1, C6a)
    e.bond.order = e.bond.orderNext;
    delete e.bond.orderNext;
  }
}
// A party creature whose own senses find a creature that is hiding from it (Blindsight within range sees it whatever it
// does; Truesight sees the Invisible, and hiding is the Invisible condition against its enemies: sight.js) can see it,
// though the party is not yet told of it. It may then react to it (#374, B1; the re-review of #373, L1). Only hiding
// gives way: a creature the DM has hidden, one somewhere not revealed, or one nobody in the party would see once it
// stopped hiding (`los`, `light`, read as vision.js partyView reads them) stays unknown, and nobody in the party reacts
// to it. Asked of a copy: the state is not touched (fix round 1 of #378, L2).
function foundBySense(s, t, e) {
  if (!e || e.object || t.side !== 'party' || !e.hiding || e.hidden || canSee(s, t, e) === 'no') return false;
  const shadow = { ...e, hiding: undefined };
  if (concealed(s.map, shadow, (c) => aloft(s, c))) return false;           // its flight read from the state (#1513, DEBT T210)
  const rule = sightRule(s);
  if (rule === 'rooms') return true;
  const eyes = Object.values(s.entities).filter((v) => v.side === 'party' && up(v)).map(raised), at = raised(shadow);
  return eyes.some((v) => (rule === 'los' ? inViewOf(s.map, v, at) : canSee(s, v, at) !== 'no'));
}
// May `t` react to `e` by a trigger that says "that you can see": it sees it and its side knows of it (`seesFor`), or
// its own senses find it (above). Offering or asking needs nothing more: a question about a creature the party is not
// told of names nobody (no `by`). The finding itself is made only when the reaction is taken (`findFor`), so a
// reaction set to `never` and one asked and declined send every player the same (fix round 1 of #378, M1).
export const sensesFor = (s, t, e) => seesFor(s, t, e) || foundBySense(s, t, e);
// The events of the action so far that name a creature.
const NAMED = (x, id) => [x.id, x.actor, x.target, x.by, x.against, x.source, ...(Array.isArray(x.targets) ? x.targets : [])].includes(id);
// `t` takes a reaction against `e`, which its own senses found: `e` stops hiding (`unhidden`, why `found`, by `t`) just
// before the reaction, so the party is told first. What happened earlier in the action happened while the party did not
// know of `e`, and stays told so: each earlier event naming it carries it in `unseen` (as an E23 cast marks its own,
// casting.js; apply()'s record keeps the mark). Returns what was done, for `unfind`, or null when nothing was.
export function findFor(s, t, e, ev) {
  if (seesFor(s, t, e) || !foundBySense(s, t, e)) return null;
  const marked = [], dc = e.hiding.dc;
  for (const x of ev) {
    if (!x || !NAMED(x, e.id) || (Array.isArray(x.unseen) && x.unseen.includes(e.id))) continue;
    x.unseen = [...(Array.isArray(x.unseen) ? x.unseen : []), e.id];
    marked.push(x);
  }
  unhide(s, e, ev, 'found', t);
  return { e, dc, marked };
}
// A finding made by a reaction inside an attack or a cast. In a fight the creature does not move again before the action
// ends, so whether the end would have found it anyway is asked now (unfind). Outside a fight the only attack or harmful
// spell that reaches a reaction is an E23 cast (casting.js, landThenFight), which marks what the party did not know of
// while it was cast whatever happens after: the marks stay, as that cast would have made them.
export function settleFound(s, found) { if (found && s.encounter) unfind(s, found); }
// Would the end of the action have found this creature anyway, had it still been hiding (features.js `watch`: an enemy
// that sees it, or, with the table rule passiveFind 'all', one whose passive Perception meets its DC and that has it in
// view)? Then the events before the finding are told as the end of the action would have told them: the marks go.
export function unfind(s, found) {
  if (!found) return;
  const h = { ...found.e, hiding: { dc: found.dc } };
  const anyway = living(s).some((o) => {
    if (!up(o) || !hostile(o, h)) return false;
    if (canSee(s, o, h) !== 'no') return true;
    if (s.settings.passiveFind !== 'all') return false;
    const w = canSee(s, o, h, { ignoreHiding: true });
    return w !== 'no' && passive(s, o, 'perception', w === 'dim' ? ['dim light'] : []) >= found.dc;
  });
  if (!anyway) return;
  for (const x of found.marked) {
    x.unseen = x.unseen.filter((id) => id !== found.e.id);
    if (!x.unseen.length) delete x.unseen;
  }
}
