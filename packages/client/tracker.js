// The combat tracker: a tab of the drawer (docs/specs/table-ui.md, Decision 3). It lists the fight in initiative order, one row to
// a turn and top to bottom (or the party, outside a fight), with health, conditions and lasting effects. It only reads the state it
// is given and sends existing actions (harm, mend, setHp for the dead, endTurn, reveal, stepAway, stepBack); it never changes anything itself. It shows
// only what that state holds, so a player's tracker shows exactly what the player's view sent: no hidden creature, no number the
// view held back, and a turn taken by a creature the party cannot see is one row that says so and names no one.
import { inFight, clockText, FT, up, steering, SETTINGS, living } from './shared/engine.js';
import { under, overlapAt } from './shared/space.js';
import { gridOf } from './shared/grid.js';
import { retimed } from './shared/durations.js';
import { conditionName } from './shared/modifiers.js';
import { barFor } from './three-build.js';
import { MONSTERS } from './shared/content/index.js';
import { autoPlays } from './shared/ai.js';
import { rowDotHTML } from './linkdot.js';
import { countsText } from './legendary.js';
import { splitLine } from './portalaim.js';
import { DIE_ICON, rollsOwn, kindsWords } from './dicein.js';
import { escStrict as esc } from './esc.js';

const WORD = { dead: 'Dead', down: 'Down', bloodied: 'Bloodied', healthy: 'Healthy' };

// The rows, in order. In a fight: one per slot of the order, { e, init, now } for a creature the viewer is sent and { unseen: true, now }
// for the one slot a creature's unseen turn is (it holds no id, no name, no number). Outside a fight: the party, and for the DM the
// creatures hidden from the players. `init` is there only where the view sent it (open creatures; everyone for the DM).
export function trackerRows(S, { dm = false } = {}) {
  const enc = S?.encounter;
  if (enc) {
    const inOrder = new Set(enc.order.map((o) => o.id));
    // A controlled mount its rider steers is listed under that rider, not at a place of its own it does not use (#2437). On its own turn it stays where it is.
    const carried = new Set(enc.order.flatMap((o, i) => {
      const e = i !== enc.turn && !o.someone ? S.entities[o.id] : null, r = e && steering(S, e);
      return r && inOrder.has(r.id) ? [e.id] : [];
    }));
    return enc.order.flatMap((o, i) => {
      if (o.someone) return [{ unseen: true, now: i === enc.turn }];
      const e = S.entities[o.id]; if (!e || carried.has(o.id)) return [];
      const item = { e, init: typeof o.init === 'number' ? o.init : undefined, now: i === enc.turn };
      // A controlled mount that is being ridden has no turn of its own: it is drawn with its rider (companions.md, C6).
      const m = e.riding && S.entities[e.riding.on];
      if (steering(S, e)) item.ridden = true;      // at its own place (its turn): not indented under whoever is listed above
      return m && (!inOrder.has(m.id) || carried.has(m.id)) ? [item, { e: m, now: false, carried: true }] : [item];
    });
  }
  const all = Object.values(S?.entities ?? {});
  const party = all.filter((e) => e.side === 'party');
  // A companion stands under its master, as this viewer was sent it; a controlled mount that is ridden under its rider (#2437).
  const below = (c) => { const r = steering(S, c); return r?.side === 'party' ? r.id : S.entities[c.bond?.to]?.side === 'party' ? c.bond.to : null; };
  const kids = (m) => party.filter((c) => below(c) === m.id).flatMap((c) => [c, ...kids(c)]);
  const ordered = party.filter((e) => !below(e)).flatMap((m) => [m, ...kids(m)]);
  return [...ordered, ...party.filter((e) => !ordered.includes(e)), ...(dm ? all.filter((e) => e.hidden && e.side !== 'party') : [])].map((e) => ({ e, now: false }));
}

// #2345: whether Turns opens by itself. Only on the event of a fight's start (a rejoin in the middle of one has none), on the DM's screen of a table, wide enough for the
// drawer to stand beside the map (its column is 420 px: `width` and `height` are the screen's in the drawer's own pixels, so bigger text asks for a wider screen) and not
// held upright, with this device's setting on, no screen of the menu out, nothing aimed and no question up. `done` is the fight it last opened for.
export const TURNS_ROOM = 1120;       // measured: with the die centred, End turn beside it starts 140 px left of the middle, clear of the 420 px column from 1120 px
export function opensTurns({ event, dm = false, solo = false, width = 0, height = 0, wanted = true, screen = false, aiming = false, question = false, fight = null, done = null } = {}) {
  return event === 'encounterStart' && dm && !solo && wanted && !screen && !aiming && !question && width >= TURNS_ROOM && width > height && !(fight !== null && fight === done);
}

export { leaderIds, labelMarks } from './labels.js';       // #1945: they live in labels.js (pure, no imports) so render-three.js can read them without the tracker
import { leaderIds, isHero, heroColours } from './labels.js';
export const LEAD_TAG = 'Leads the party';

// What an update changed about the lead, from who led before it (`was`, a Set of ids from `leaderIds`, kept by the caller: a solo table hands the page the one state object each
// time, changed in place, so the state before cannot be read back from it), the state after and the events between: { takes: [{ id, ev }], left: [ids] }. `takes`: a creature that
// leads now and did not before, with the first `follow` event that put somebody behind it (the log line hangs on that event). `left`: those who led before and do not now (the old
// leader, fallen in behind the new one). A repeat tap by the one who already leads changes nothing; nothing is said of a first state (`was` null) or a fight.
export function leadChange(was, after, events) {
  const none = { takes: [], left: [] };
  if (!was || !after) return none;
  const now = leaderIds(after), takes = [];
  for (const id of now) {
    if (was.has(id)) continue;
    const ev = (events ?? []).find((o) => o?.type === 'follow' && o.leader === id);
    if (ev) takes.push({ id, ev });
  }
  return takes.length ? { takes, left: [...was].filter((id) => !now.has(id)) } : none;
}
// The words, for the log and for the toast the old leader's player is shown.
export const takesLeadWords = (name) => `${name} takes the lead.`;

// Of these creatures, the ones an action in play may be aimed at: in a fight, only those in it; outside one, all (#1390: an aim hint names no cover for a creature that is not in the fight).
export const inTheFight = (S, ids) => (S?.encounter ? ids.filter((id) => inFight(S, id)) : ids);

// What a creature is called on screen. A companion the viewer was sent the bond of (the party's own) reads as its master's: "Brenna's wolf".
// A creature the DM gave a name of its own ("Fang") keeps it after the master's name; one still called by its monster's name drops to lower case.
export function shownName(S, e) {
  const m = e?.bond ? S?.entities?.[e.bond.to] : null;
  if (!m || e.name.startsWith(m.name)) return e?.name ?? '';
  return `${m.name}'s ${MONSTERS[e.tpl]?.name === e.name ? e.name.toLowerCase() : e.name}`;
}

// The monster's name a creature's card may print under its own (#2115): the DM's always; a player's only where the name they were sent is that name itself, alone or with the
// game's number ("Goblin Warrior 2"). Else null: a creature the DM renamed ("Hooded stranger") is not named for what it is. The view still sends `tpl`; this is what is written.
export function blockName(e, dm = false) {
  const base = MONSTERS[e?.tpl]?.name;
  if (typeof base !== 'string') return null;
  return dm || e.name === base || (e.name?.startsWith(`${base} `) && /^\d+$/.test(e.name.slice(base.length + 1))) ? base : null;
}

// What the header says about the turn: "Tor's turn", "Something moves unseen", or nothing (the table says nothing of an unseen turn).
export function turnLine(S) {
  const enc = S?.encounter; if (!enc) return '';
  const o = enc.order[enc.turn];
  return !o ? '' : o.someone ? 'Something moves unseen' : S.entities[o.id] ? `${shownName(S, S.entities[o.id])}'s turn` : '';
}

// The turn line of the clean screen (docs/specs/one-token-menu.md, Decision 1): one line, in a fight only. "Round 2 · Goblin's turn · you in 3", "Round 2 · Your turn",
// "Round 2 · Something moves unseen" (just "Round 2" when the table says nothing of an unseen turn). `mine(e)` says whether the viewer plays e.
// Returns { text, mine } or null outside a fight; `mine` is true on the viewer's own turn.
// M6 (Decision 7): `waiting` (the table waits for someone else's reaction: a player's view says only that, `prompt.waiting`) puts "Waiting for a choice…" (#2268: the view does not say whether the question is a reaction or a choice after a hit, so the words fit both) in the
// line's place; a player whose one character is down and dying reads "You are down · Death saves ✓ ✓ ○ ✗ ○ ○" there (the round and whose turn it is are in Turns).
// The count to the viewer's turn steps over the turns that will be taken: an unseen creature's slot is one, a dead creature's is none.
// `mine` stays true on the viewer's own turn whatever the words, so End turn stays.
export const deathMarks = (e) => { const d = e?.death ?? {}, row = (n, mark) => Array.from({ length: 3 }, (_, i) => (i < (n ?? 0) ? mark : '\u25cb')).join(' '); return `${row(d.s, '\u2713')} ${row(d.f, '\u2717')}`; };
// #2090 (dress rehearsal KT53, item 4): what a Death Saving Throw's die says under it, and the player is told: the number, what it did, and the count so far (short, to fit a phone: "7 · Failure · ✓○○ ✗✗○").
// The event is the engine's (rolls.js `deathSave`): `roll` the d20, `total` only where something was added; a 20 wakes, a 1 counts twice, else 10 or more is a success. A third ends it, and the counts are then reset or done.
export function deathRollWords(ev) {
  const total = ev.total ?? ev.roll, num = total === ev.roll ? `${ev.roll}` : `${ev.roll} (total ${total})`;
  if (ev.hp > 0) return `${num} \u00b7 Back up with 1 HP`;
  if (ev.stable) return `${num} \u00b7 Stable`;
  const what = ev.dead ? 'Dead' : ev.roll === 1 ? 'Two failures' : total >= 10 ? 'Success' : 'Failure';
  const row = (n, mark) => mark.repeat(Math.min(3, n ?? 0)) + '\u25cb'.repeat(3 - Math.min(3, n ?? 0));
  return `${num} \u00b7 ${what} \u00b7 ${row(ev.s, '\u2713')} ${row(ev.f, '\u2717')}`;
}
export const turnsAway = (S, mine = () => false) => {
  const enc = S?.encounter; if (!enc) return 0;
  let n = 0;
  for (let k = 1; k <= enc.order.length; k++) {
    const x = enc.order[(enc.turn + k) % enc.order.length], e = x && !x.someone ? S.entities[x.id] : null;
    if (x?.someone) { n++; continue; }
    if (!e || e.dead) continue;
    n++;
    if (up(e) && mine(e)) return n;
  }
  return 0;
};
export function screenTurnLine(S, mine = () => false, { dm = false, player = () => null, youIn = true, choiceSaid = false, downSaid = false } = {}) {       // #1924 (5): `youIn` false (the DM at a shared table, who has no turn of its own) drops "you in N" and "you next"; a player and a solo table keep them
  const enc = S?.encounter; if (!enc) return null;
  const o = enc.order[enc.turn], round = `Round ${enc.round}`;
  // The table waits between two turns for a legendary creature (legendary.js): a player is told only that, never for whom (Decision 9).
  if (enc.between) return { text: dm ? `${round} \u00b7 Legendary actions` : 'Waiting for the DM', mine: false, waiting: !dm };
  const cur = o && !o.someone ? S.entities[o.id] : null, myTurn = !!cur && mine(cur);
  // `on`: the table waits for that creature's dice (outside dice); without it, for a reaction.
  // #2338: `choiceSaid`, the page's own call: its waiting bar (reactionprompt.js) is the one line that says somebody is choosing, so the chip and the note over the die do not say it again.
  if (S.prompt?.waiting === true && !(choiceSaid && S.prompt.on === undefined)) { const on = S.entities[S.prompt.on], who = S.entities[S.prompt.who]; return { text: on ? `Waiting for ${shownName(S, on)}'s dice\u2026` : who ? `${shownName(S, who)} is choosing\u2026` : 'Waiting for a choice\u2026', mine: myTurn, waiting: true }; }
  const played = Object.values(S.entities).filter((e) => e.kind === 'pc' && !e.dead && mine(e));       // #2367: a dead hero of theirs does not hide the new one's saves
  // #2355: `downSaid`, the turn chip's call: the note over the die says this, so the chip keeps the round and whose turn it is.
  if (!downSaid && played.length === 1 && played[0].hp <= 0 && played[0].death) return { text: played[0].cond?.stable ? 'You are down \u00b7 Stable' : `You are down \u00b7 Death saves ${deathMarks(played[0])}`, mine: myTurn, down: true };
  if (!o) return { text: round, mine: false };
  if (o.someone) return { text: S.settings?.unseenTurns === 'quiet' ? round : `${round} \u00b7 Something moves unseen`, mine: false };
  if (!cur) return { text: round, mine: false };
  if (myTurn) return { text: `${round} \u00b7 Your turn`, mine: true };
  const away = youIn ? turnsAway(S, mine) : 0, by = dm ? player(cur) : null;       // #1809: the DM is told whose hero it is: "Ventus's turn (Cal)" (`player` says the name, or blank when it is not known)
  return { text: `${round} \u00b7 ${shownName(S, cur)}'s turn${by && by.trim() ? ` (${by.trim()})` : ''}${away === 1 ? ' \u00b7 you next' : away ? ` \u00b7 you in ${away}` : ''}`, mine: false };
}

// #2020 (T1a; docs/specs/turn-from-sheet.md, Decision 3; docs/specs/menu.md, Decision 3): whether this person runs the creature up: `sheet` when they do (the die's ring is lit, End turn stands beside the die, and the die's
// sheet is that creature's), else `arc` (the old name for "not mine", kept: the fan it named is gone). A player runs the hero they play (`plays(e)`). The DM runs a hero nobody else plays and the AI is not playing (`byAI(e)`: `autoPlays`; a stand-in is the AI's), and a foe
// unless the auto-play (`auto`, the checkbox) is on and plays it. Another player's hero is theirs: `arc`, and Sheet on its row of Turns is the DM's way to its sheet. No fight, the pause between
// two turns (legendary actions), a turn nobody is sent, a creature that is down or dead: `arc`.
export function turnHome(S, who = {}) {
  const enc = S?.encounter, o = enc?.order?.[enc.turn], e = o && !o.someone ? S.entities?.[o.id] : null;
  return turnMine(S, who) && !e.dead && up(e) ? 'sheet' : 'arc';
}
// The same question for a creature standing, down or dead: End turn beside the die goes by this one (menu.md, Decision 3). A hero who drops to 0 Hit Points on its own turn has a dark ring
// and no sheet to act from, and still has to end the turn.
export function turnMine(S, { plays = () => false, dm = false, auto = true, byAI = () => false } = {}) {
  const enc = S?.encounter;
  if (!enc || enc.between) return false;
  const o = enc.order?.[enc.turn], e = o && !o.someone ? S.entities?.[o.id] : null;
  if (!e) return false;
  if (!dm) return !!plays(e);
  return !!(e.side === 'party' ? plays(e) && !byAI(e) : !(auto && byAI(e)));
}

// #2447: whether a player's turn that is up plays itself (a steed let act on its own): the DM's screen plays and ends it, so the player is offered no End turn. Not for the DM (`turnMine` already
// says), nor while the DM is away (`dmAway`): nothing plays it then.
export function endsItself(S, { dm = false, dmAway = false } = {}) {
  const enc = S?.encounter, o = enc && !enc.between ? enc.order?.[enc.turn] : null;
  return !dm && !dmAway && !!o && !o.someone && autoPlays(S, o.id);
}

// #2268: the monster whose turn it is, when these events end with a walk of its own (no later turn begun): a phone's view then looks at it where it ends (app.js `onShow`), which the look at
// the turn's start, taken before the walk, leaves at the screen's edge or off it. `S` is the state as the picture shows it. Null otherwise, and for any of the party's.
export function walkedFoe(S, events) {
  const enc = S?.encounter, o = enc && !enc.between ? enc.order?.[enc.turn] : null, e = o && !o.someone ? S.entities?.[o.id] : null;
  if (!e?.pos || e.side === 'party' || !events?.length) return null;
  const at = events.findLastIndex((ev) => ev.type === 'moved' && ev.id === e.id);
  return at >= 0 && at > events.findLastIndex((ev) => ev.type === 'turn' || ev.type === 'encounterStart') ? e.id : null;
}

// #1806: "your turn" alert. The id of the creature whose turn it is when the viewer must act for it, else null. `waits(e)` says whether this viewer is the one the table
// waits on for e (a player's own hero; for the DM a monster the engine does not play by itself). Never a turn between turns, an unseen creature, or one that cannot act.
export function yourTurnId(S, waits = () => false) {
  const enc = S?.encounter; if (!enc || enc.between) return null;
  const o = enc.order?.[enc.turn], e = o && !o.someone ? S.entities?.[o.id] : null;
  return e && !e.dead && up(e) && waits(e) ? e.id : null;
}
export const YOUR_TURN_TITLE = '\u25cf Your turn \u00b7 ';
export const turnTitle = (base, marked) => (marked ? YOUR_TURN_TITLE : '') + base;

// #1958: a held turn. The engine has no Ready action and no delay of a turn: what it keeps is a creature set aside (`e.away`, not one that only asked, rules/engine/dm.js `stepAway`: a table convenience for a player who steps out), whose
// turns go as `how` says, and (the DM's state only: the view never sends it) `enc.held[id]`, the round a held turn was passed over. The words say what the turn waits for; null when the creature is not set aside.
export const AWAY_WORDS = {
  dodge: 'Set aside: takes Dodge on its turns',
  end: 'Set aside: its turn waits for the end of the round',
  endKeep: 'Set aside: its turn waits at the end of the round',
  hold: 'Set aside: its turn is held until it is back',
  standIn: 'Set aside: a stand-in plays its turns',
};
export function heldWords(S, e) {
  const a = e?.away; if (!a) return null;
  if (a.asked) return 'Asked to step away';
  const w = AWAY_WORDS[a.how] ?? 'Set aside';
  return a.how === 'hold' && S.encounter?.held?.[e.id] === S.encounter.round ? `${w} (passed this round)` : w;
}

// #1977: the Time control of an effect's tag, the DM's alone: { unit: 'rounds' | 'minutes', left } for an effect the DM may retime, else null. `retimed` (durations.js), the engine's own test, is asked with a
// harmless value, so a tag that has no time (until the DM ends it), whose parts all end on their own turns, or that is timed by a fight that is not on, offers none. `left` is what the number field is filled with.
export function timeOffer(S, f) {
  if (!f?.until || !Array.isArray(f.parts)) return null;
  const rounded = f.until.enc !== undefined, unit = rounded ? 'rounds' : 'minutes';
  if (retimed(S, f, { [unit]: 1 }).refuse) return null;
  const left = rounded ? Math.max(1, f.until.round - S.encounter.round) : Math.max(0.1, Math.round((f.until.clock - S.clock) * 10) / 10);
  return { unit, left };
}

// #2272 (docs/specs/table-ui.md, E20): setting a hero aside while its player is away. The engine decides who may (`stepAway`, `stepBack`, the rules `away` and `breaks`) and refuses in its own words;
// these only say which button is drawn. A hero in the fight going on; a companion goes by its master's.
export const canSetAside = (S, e) => !!S?.encounter && e?.kind === 'pc' && e.side === 'party' && !e.dead && inFight(S, e.id);
export const WAY_WORDS = { dodge: 'Takes Dodge', hold: 'Turns held', standIn: 'Played by the engine', end: 'Goes at the end of the round', endKeep: 'Goes last from now on' };
// The ways the DM is offered, the table's own rule first.
export function asideWays(S) {
  const rule = SETTINGS.away.includes(S?.settings?.away) ? S.settings.away : SETTINGS.away[0];
  return [rule, ...Object.keys(WAY_WORDS).filter((w) => w !== rule && SETTINGS.away.includes(w))];
}

// #2272, #2276: what the DM is asked about, and never more than asked: a hero whose player asked to step away (`breaks: 'ask'`), whose link has been lost for `ms` in a fight, or who the DM set aside
// and whose player, gone that long (or gone as the DM did it), is back. `link(e)` is the tracker's own (linkdot.js). `see` returns the one to ask about now, { id, kind, text, yes, send } or null
// (`yes` the button's word, `send` the action its tap sends); `lost` holds those lost long enough, for their rows. It only reads: nothing is sent from here. A link that flaps: "Not now" to a lost
// link, and "is back", both wait for the link to have held for a few seconds. `dismiss(id)` is "Not now": not asked again until the link has held again (lost), the request is gone (asked) or the
// player is lost a while once more (back). `pause()` is for the DM's own link dropping: nothing is timed across it. `reset()` is for another table.
export const lostWords = (name) => `${name}\u2019s connection is lost: step them aside?`;
export const backWords = (who, hero) => `${who || `${hero}\u2019s player`} is back: bring ${hero} in?`;
export function asideWatch() {
  const seen = new Map(), lost = new Set();
  let asks = null;
  return {
    lost,
    reset() { seen.clear(); lost.clear(); asks = null; },
    pause() { for (const r of seen.values()) r.lostAt = r.upAt = null; lost.clear(); asks = null; },
    see(S, { link = () => null, now = Date.now(), ms = 15000 } = {}) {
      const settle = Math.min(3000, ms), still = new Set();
      let out = null;
      lost.clear();
      for (const e of Object.values(S?.entities ?? {})) {
        if (!canSetAside(S, e)) continue;
        still.add(e.id);
        if (!seen.has(e.id)) seen.set(e.id, { no: new Set() });
        const r = seen.get(e.id), l = link(e), down = l?.state === 'lost';
        const asked = !!e.away?.asked, aside = !!e.away && !asked, dms = aside && e.away.by === 'dm';
        if (down) {
          r.upAt = null; r.lostAt ??= now;
          if (now - r.lostAt >= ms) { r.gone = true; r.no.delete('back'); if (!aside) lost.add(e.id); }
          else if (dms && r.aside === false) r.gone = true;      // set aside from the row before the while was out: gone all the same
        } else {
          r.lostAt = null; r.upAt ??= now;
          if (now - r.upAt >= settle) { r.no.delete('lost'); if (!dms) r.gone = false; }      // held: nothing is owed for a hero the DM has not set aside
        }
        r.aside = aside;
        if (!asked) r.no.delete('asked');
        const back = dms && r.gone && !!l && !down && now - r.upAt >= settle;
        const kind = [asked && 'asked', lost.has(e.id) && 'lost', back && 'back'].find((k) => k && !r.no.has(k));
        if (!kind || out) continue;
        const name = shownName(S, e);
        out = { id: e.id, kind, text: kind === 'asked' ? `${name} asks to step away.` : kind === 'lost' ? lostWords(name) : backWords(l.who, name), yes: kind === 'back' ? 'Back' : 'Set aside', send: kind === 'back' ? 'stepBack' : 'stepAway' };
      }
      for (const id of [...seen.keys()]) if (!still.has(id)) seen.delete(id);
      return (asks = out);
    },
    dismiss(id = asks?.id) { if (id && asks?.id === id) seen.get(id)?.no.add(asks.kind); },
  };
}

// Whether `e` wears the effect's chip (#2404): it is on `e`, `e` is concentrating on it, or it is on no creature (an area, a light on a thing), where its caster's chip is the only place to see and end it.
// Only what his spell does to another, without Concentration, leaves the caster.
export const wears = (fx, e) => (fx.parts ?? []).some((p) => p.target === e.id && !p.ended) || (fx.source === e.id && (!!fx.conc || !(fx.parts ?? []).some((p) => !p.ended)));

// The lasting effects a row shows: the ones the creature concentrates on or is under, as { id, name, conc, text, time } (`text`: the tag, with " 3r" or " until 06:00" left; `time`: `timeOffer`, for the DM's row).
export function effectsOn(S, e, dm = false) {
  const enc = S.encounter;
  return (S.effects || []).filter((f) => wears(f, e)).map((f) => {
    const left = !f.until ? '' : f.until.clock !== undefined ? ` until ${clockText(f.until.clock)}` : enc ? ` ${Math.max(0, f.until.round - enc.round)}r` : '';
    return { id: f.id, name: f.name, conc: !!f.conc, text: `${f.name}${f.conc ? ' (C)' : ''}${left}`, time: dm ? timeOffer(S, f) : null };
  });
}

// #2450: a hero's own colour, as on the base under its figure, with the first letter of its name so that colour is never alone.
const heroBadge = (S, e) => { const hue = isHero(e) && heroColours(S).get(e.id); return hue ? `<span class="tr-hero" style="--hero:${hue}" aria-hidden="true">${esc([...String(e.name ?? '').trim()][0]?.toUpperCase() ?? '')}</span>` : ''; };
// One row. `opts`: { dm, mine(e), ticked: Set, ask } . The same function draws every viewer's row; what differs is what the state holds.
// `ask`: the id of the Concentration effect whose End waits for its confirm (#1958). `edit`: { id, on, val } for the effect whose Time editor is open, in the row of the creature `on` (#1977). The End and Time controls are the DM's alone.
export function rowHTML(S, item, { dm = false, mine = () => false, ticked = new Set(), link = () => null, ask = null, edit = null, skipAsked = null, aside = null, lost = null } = {}) {       // `skipAsked`: the id of the creature whose Skip turn was tapped once and asks for the second tap (menu.md, Decision 3; #1809)
  if (item.unseen) return `<li class="tr-ghost${item.now ? ' now' : ''}" data-side="unseen"${item.now ? ' aria-current="step"' : ''}><span class="tr-init"></span><span class="tr-main"><span class="tr-name">Something moves unseen</span></span></li>`;
  const { e, now, init } = item, enc = S.encounter, nm = shownName(S, e);
  const full = !!e.abil && typeof e.maxHp === 'number', numbers = full && (mine(e) || e.side === 'party');
  const word = e.health ?? (e.dead ? 'dead' : typeof e.maxHp === 'number' ? (e.hp <= 0 ? 'down' : e.hp <= e.maxHp / 2 ? 'bloodied' : 'healthy') : null);
  const dying = full && e.kind === 'pc' && !e.dead && e.hp <= 0 && e.death;
  const stable = !!(dying && e.cond?.stable);
  let hp = numbers ? `${e.hp} / ${e.maxHp}${e.tempHp > 0 ? ` +${e.tempHp}` : ''}` : WORD[word] ?? '';
  if (dying) hp = stable ? 'Stable' : `Dying ${e.death.s}\u2713 ${e.death.f}\u2717`;
  const tags = [];
  const own = rollsOwn(S, e), ownWords = own.length ? `Rolls own dice: ${kindsWords(own)}` : '';       // outside dice: the table knows whose numbers are entered by hand
  if (ownWords) tags.push(ownWords);
  if (e.size && e.size !== 'medium') tags.push(e.size[0].toUpperCase() + e.size.slice(1));
  let sf = null; try { sf = e.pos && S.map ? under(S.map, e.pos) : null; } catch { /* no surface: say nothing */ }
  if (sf && e.pos.z - sf.z >= FT) tags.push(`\u2191 ${Math.floor((e.pos.z - sf.z) / FT) * FT} ft`);
  if (leaderIds(S).has(e.id)) tags.push(LEAD_TAG);
  if (e.hidden) tags.push('Hidden from players');
  if (e.inspired && e.side === 'party') tags.push('\u2605 Inspired');
  // Companions (C8): whose it is, whose turn it is, the words of its order (typed by a person: escaped below with every tag), and riding.
  if (e.bond && S.entities[e.bond.to]) {
    tags.push(`Companion of ${S.entities[e.bond.to].name}`);
    if (enc && now) tags.push(e.bond.commanded ? 'Its turn: commanded' : 'Its own turn');
    const w = typeof e.bond.commanded?.order === 'string' ? e.bond.commanded.order : typeof e.bond.standing === 'string' ? e.bond.standing : '';
    if (w) tags.push(`Order: ${w}`);
  }
  if (e.riding && S.entities[e.riding.on]) tags.push(`On ${S.entities[e.riding.on].name}`);
  // Whom it carries (told only where the rider is sent too); a mount listed with its rider has no turn of its own.
  const load = e.rider && S.entities[e.rider] ? `Carrying ${S.entities[e.rider].name}` : item.carried ? 'Carries its rider' : '';
  if (load) tags.push(item.carried ? `${load}: no turn of its own` : load);
  if (full && enc && inFight(S, e.id) && e.reactionUsed) tags.push('Reaction used');
  const heldW = heldWords(S, e);
  const conds = Object.keys(e.cond || {}).filter((c) => e.cond[c] && c !== 'stable').map((c) => conditionName(c) + (e.cond[c].level ? ` ${e.cond[c].level}` : ''));
  if (e.cond?.stable && !stable) conds.push('Stable');
  const fxs = effectsOn(S, e, dm), fx = dm ? [] : fxs.map((f) => f.text);      // the DM's effects are drawn below the row, each with its End
  const fxRow = dm && fxs.length ? `<span class="tr-fx">${fxs.map((f) => {
    const id = esc(f.id), editing = edit?.id === f.id && edit.on === e.id && f.time;      // an effect is drawn in its caster's row and its target's: the editor opens in the row that was tapped
    const body = editing
      ? `<span class="tr-time" role="group" aria-label="Time left of ${esc(f.name)}"><input class="tr-time-n" type="number" inputmode="${f.time.unit === 'rounds' ? 'numeric' : 'decimal'}" min="${f.time.unit === 'rounds' ? 1 : 0.1}" step="${f.time.unit === 'rounds' ? 1 : 'any'}" value="${esc(edit.val)}" aria-label="${f.time.unit === 'rounds' ? 'Rounds' : 'Minutes'} left of ${esc(f.name)}"><span class="tr-unit">${f.time.unit === 'rounds' ? 'rounds' : 'min'}</span><button type="button" data-do="fxtime-set" data-fx="${id}">Set</button><button type="button" data-do="fxtime-no" data-fx="${id}">Cancel</button></span>`
      : ask === f.id
        ? `<span class="tr-ask" role="group" aria-label="End ${esc(f.name)}?"><button type="button" data-do="endfx-yes" data-fx="${id}">End it</button><button type="button" data-do="endfx-no" data-fx="${id}">Keep</button></span>`
        : `${f.time ? `<button type="button" data-do="fxtime" data-fx="${id}" aria-label="Change how long ${esc(f.name)} lasts">Time</button>` : ''}<button type="button" data-do="endfx" data-fx="${id}" aria-label="End ${esc(f.name)}${f.conc ? ' (Concentration)' : ''}">End</button>`;
    return `<span class="tr-fxn${f.conc ? ' conc' : ''}"><span>${esc(f.text)}</span>${body}</span>`;
  }).join('')}</span>` : '';
  // The table's rule for foes' health (Decision 7a): under `hidden` a player's row for a foe says nothing of its health: no bar, no word, and no greying for Down.
  const bar = barFor(e, { dm, foeHealth: S.settings?.foeHealth === 'hidden' ? 'hidden' : 'rough' });
  if (!bar.show) hp = '';
  const out = e.dead || (bar.show && (typeof e.hp === 'number' ? e.hp <= 0 : word === 'down'));
  const ctl = (dm ? `${typeof e.maxHp === 'number' ? '<button type="button" data-do="dmg" aria-label="Damage by the typed amount">\u2212</button><button type="button" data-do="heal" aria-label="Heal by the typed amount">+</button>' : ''}` +
      `${e.side === 'party' && !e.dead ? `<button type="button" data-do="inspire" aria-pressed="${e.inspired ? 'true' : 'false'}" aria-label="${e.inspired ? 'Take' : 'Give'} Heroic Inspiration: ${esc(nm)}">\u2605</button>` : ''}${enc && now ? `<button type="button" data-do="skip"${skipAsked === e.id ? ' class="sure" aria-live="polite"' : ''}>${skipAsked === e.id ? 'Tap again to skip' : 'Skip turn'}</button>` : ''}${e.hidden ? '<button type="button" data-do="reveal">Reveal</button>' : ''}` : '') +
    (e.abil ? `<button type="button" data-do="sheet" aria-label="Sheet: ${esc(nm)}">Sheet</button>` : '');
  // #2272: the DM's "Set aside" and "Back" stay outside the phone's Edit fold (two taps at most); "Set aside" opens the ways under the row.
  const step = !dm || item.carried ? '' : e.away && !e.away.asked ? (enc ? `<button type="button" data-do="back" aria-label="Back: ${esc(nm)}">Back</button>` : '')
    : canSetAside(S, e) ? `<button type="button" data-do="away" aria-expanded="${aside === e.id}" aria-label="Set aside: ${esc(nm)}">Set aside</button>${e.away?.asked ? `<button type="button" data-do="back" aria-label="Decline: ${esc(nm)} asks to step away">Decline</button>` : ''}` : '';
  const ways = step && aside === e.id && canSetAside(S, e) && (!e.away || e.away.asked)
    ? `<span class="tr-away" role="group" aria-label="What happens on ${esc(nm)}'s turns?">${asideWays(S).map((w, i) => `<button type="button" data-do="awayhow" data-how="${w}">${WAY_WORDS[w]}${i ? '' : ' (table rule)'}</button>`).join('')}<button type="button" data-do="awayno">Cancel</button></span>` : '';
  const hint = step && lost?.has(e.id) && !e.away ? `<span class="tr-lost" role="status">${esc(lostWords(nm))}</span>` : '';
  return `<li data-id="${esc(e.id)}" data-side="${esc(e.side)}" class="${now ? 'now' : ''} ${out ? 'out' : ''}${e.bond && !item.carried && !item.ridden ? ' tr-comp' : ''}${item.carried ? ' tr-carried' : ''}"${now ? ' aria-current="step"' : ''}>
      ${dm && typeof e.maxHp === 'number' ? `<input type="checkbox" class="tr-tick" aria-label="Select ${esc(nm)}" ${ticked.has(e.id) ? 'checked' : ''}>` : '<span class="tr-nobox"></span>'}
      <span class="tr-init">${init !== undefined ? init : ''}</span>${heroBadge(S, e)}
      <button type="button" class="tr-main" data-do="pick"><span class="tr-name">${now ? '<b class="tr-turn" aria-hidden="true">\u25B6</b>' : ''}${esc(nm)}${now ? '<span class="sr-only"> (current turn)</span>' : ''}${dm && link(e) ? `<span class="tr-link">${rowDotHTML(link(e).state, link(e).who ?? e.name, link(e).text)}</span>` : ''}</span>
        ${bar.show ? `<span class="tr-hp"><span class="bar${bar.notch ? ' notch' : ''}"><i style="width:${bar.frac * 100}%"></i></span><span>${esc(hp)}</span></span>` : ''}
        ${tags.length || conds.length || fx.length || heldW ? `<span class="tr-tags">${[...tags, ...conds, ...fx].map((t) => `<span${t === LEAD_TAG ? ' class="tr-lead"' : t === ownWords ? ' class="tr-own"' : ''}>${t === ownWords ? DIE_ICON : ''}${esc(t)}</span>`).join('')}${heldW ? `<span class="tr-held">${esc(heldW)}</span>` : ''}</span>` : ''}${dm && !e.dead && countsText(e) ? `<span class="tr-leg">${esc(countsText(e))}</span>` : ''}</button>${ctl || step ? `<span class="tr-ctl">${step}${ctl}</span>` : ''}${hint}${ways}${fxRow}</li>`;
}

// #2272: a player's own "I need a break" and "I'm back", over the list (nowhere near End turn): a line for each hero of theirs in the fight, saying what the table's `breaks` rule does with the press.
// Nothing for the DM (whose buttons are on the rows), nothing outside a fight, and no button where only the DM may.
export function breakHTML(S, { mine = () => false } = {}) {
  const heroes = Object.values(S?.entities ?? {}).filter((e) => mine(e) && canSetAside(S, e));
  const breaks = S?.settings?.breaks ?? 'on';
  return heroes.map((e) => {
    const nm = esc(shownName(S, e)), named = heroes.length > 1 ? `: ${nm}` : '';
    const button = (w, label) => `<button type="button" data-do="${w}" data-id="${esc(e.id)}">${label}${named}</button>`;
    let btn = '', says = '';
    if (e.away?.asked) { btn = button('back', 'Cancel the request'); says = `You asked the DM to set ${nm} aside.`; }
    else if (e.away?.by === 'player') { btn = button('back', 'I\u2019m back'); says = `${nm}: ${esc(heldWords(S, e))}.`; }
    else if (e.away) says = `The DM set ${nm} aside; only the DM can bring them back.`;
    else if (breaks !== 'off') { btn = button('away', 'I need a break'); says = breaks === 'ask' ? `Asks the DM to set ${nm} aside.` : `Sets ${nm} aside at once.`; }
    return says ? `<div class="tr-me-row">${btn}<span>${says}</span></div>` : '';
  }).join('');
}

// `skip(id)`: the DM's Skip turn on a row; when given, it is the app's (a hero another player plays asks for a second tap, #1809), and `skipAsked()` is the id that waits for it. Without it the skip is sent at once.
// ctx: { root, state(), isDM(), mine(e), act(a), busy(), pick(id), openSheet(id), toast(msg), link(e), skip(id), skipAsked(), popOut?: { can(), open() } } where link(e) is the connection state of the
// player who plays e, { state, text } (the DM's tracker only; see linkdot.js), or null.
export function createTracker(ctx) {
  const { root } = ctx;
  const ticked = new Set();
  let lastKey = '', held = false, stale = false, heldTimer = 0, ask = null, edit = null, aside = null;      // aside: the hero whose ways are open (#2272)      // ask: the Concentration effect whose End waits for its confirm (#1958); edit: { id, on, val, until }, the effect whose Time editor is open, the number typed so far, and its `until` when it opened (#1977)
  root.innerHTML = `<div class="tr-head"><div><strong id="tr-title"></strong><span id="tr-turn"></span> <span id="tr-clock"></span></div>${ctx.popOut ? '<button type="button" id="tr-popout" hidden aria-label="Open the turn order in its own window">Own window</button>' : ''}<button type="button" id="tr-edit" aria-pressed="false" hidden>Edit</button></div>
    <p class="tr-split" id="tr-split" hidden></p>
    <div class="tr-dm" id="tr-dm" hidden><input id="tr-amt" type="number" inputmode="numeric" min="0" placeholder="Amount" aria-label="Hit Points amount">
      <button type="button" id="tr-all-dmg" data-all="dmg">Damage ticked</button><button type="button" id="tr-all-heal" data-all="heal">Heal ticked</button></div>
    <div class="tr-me" id="tr-me" hidden></div>
    <ol id="tr-list"></ol>`;
  const q = (id) => root.querySelector(`#${id}`), list = q('tr-list');
  let meWas = '';
  const amount = () => { const n = Math.floor(Number(q('tr-amt').value)); return n > 0 ? n : 0; };

  // Hit points after taking (sign -1) or receiving (sign 1) the typed amount. Only the DM has maxHp.
  function setHp(id, sign, n = amount()) {
    const e = ctx.state().entities[id];
    if (!n) return ctx.toast('Type an amount first.');
    if (typeof e?.maxHp !== 'number') return;
    // By the rules: Temporary Hit Points first, Resistance, Concentration, death saves. Raising the dead is a DM ruling, so that alone sets Hit Points.
    if (e.dead) return ctx.act({ type: 'setHp', actor: id, hp: sign > 0 ? Math.min(e.maxHp, n) : 0 });
    return ctx.act(sign < 0 ? { type: 'harm', actor: id, amount: n } : { type: 'mend', actor: id, amount: n });
  }

  // The two buttons over the list (#2360) name whom they will hit, heroes and the fallen first. Where the tap would do what a DM rarely means (damage to a hero or to someone at 0 Hit Points;
  // healing a foe along with heroes, or raising the dead) the first press asks, and the second sends. The question is for exactly these creatures and this amount: any change asks again.
  let asked = '';
  const ticks = () => [...ticked].map((id) => ctx.state()?.entities[id]).filter(Boolean);
  function doubt(e, w, all) {
    if (w === 'dmg') return e.side === 'party' ? (e.hp <= 0 ? 'a hero at 0 Hit Points' : 'a hero') : e.dead ? 'dead' : e.hp <= 0 ? 'at 0 Hit Points' : '';
    return e.dead ? 'dead' : e.side !== 'party' && all.some((x) => x.side === 'party') ? 'not a hero' : '';
  }
  const askKey = (w) => `${w}|${amount()}|${[...ticked].sort().join(',')}`;
  function bulk() {
    const S = ctx.state(), all = ticks();
    for (const [w, verb] of [['dmg', 'Damage'], ['heal', 'Heal']]) {
      const sure = all.length > 0 && asked === askKey(w), b = q(`tr-all-${w}`);
      const rows = all.map((e) => ({ name: shownName(S, e), why: doubt(e, w, all) })).sort((a, z) => !a.why - !z.why);
      const names = sure ? rows.map((r) => (r.why ? `${r.name} (${r.why})` : r.name)).join(', ') : rows.length > 3 ? `${rows.length}: ${rows.slice(0, 2).map((r) => r.name).join(', ')} +${rows.length - 2}` : rows.map((r) => r.name).join(', ');
      b.textContent = !rows.length ? `${verb} ticked` : sure ? `Tap again: ${verb.toLowerCase()} ${names}` : `${verb} ${names}`;
      b.classList.toggle('sure', sure);
    }
  }

  function render() {
    const S = ctx.state();
    if (!S) return;
    if (root.hidden) { lastKey = ''; return; }       // the drawer shows another tab: nothing is drawn, and the turn is scrolled to when it comes back
    if (held) { stale = true; return; }              // #1390: a finger is down on the list: a row rebuilt under it would lose the tap (a click needs the same button down and up); it is drawn the moment the finger lifts
    const dm = ctx.isDM(), enc = S.encounter, rs = trackerRows(S, { dm });
    q('tr-title').textContent = enc ? `Round ${enc.round}` : 'The party';
    q('tr-turn').textContent = turnLine(S);
    { const sp = splitLine(S); q('tr-split').textContent = sp ?? ''; q('tr-split').hidden = !sp; }      // #967: the party is split across places (what this viewer was sent: the atlas's markers, the DM's parked places)
    q('tr-clock').textContent = clockText(S.clock);      // the clock left the top bar: it is the header of Turns now
    if (ctx.popOut) q('tr-popout').hidden = !ctx.popOut.can();      // pop-out windows (#626, Decision 7): not on a phone
    q('tr-dm').hidden = !dm; q('tr-edit').hidden = !dm;      // the button shows on a phone only (style.css)
    for (const id of [...ticked]) if (!S.entities[id]) ticked.delete(id);
    bulk();
    if (aside && !(dm && canSetAside(S, S.entities[aside]) && (!S.entities[aside].away || S.entities[aside].away.asked))) aside = null;
    { const own = dm ? '' : breakHTML(S, { mine: ctx.mine }), me = q('tr-me'); me.hidden = !own; if (own !== meWas) me.innerHTML = meWas = own; }      // written only when it changes, so a finger on a button keeps it
    if (ask && !(dm && (S.effects || []).some((f) => f.id === ask))) ask = null;      // it ended, or the viewer is no longer the DM: nothing waits
    // The Time editor stays until Set was taken (the effect's time is no longer the one it opened with), Cancel, or the effect can no longer be retimed, so a Set the table dropped or the engine refused can be made again.
    if (edit) { const f = dm ? (S.effects || []).find((x) => x.id === edit.id) : null; if (!f || !timeOffer(S, f) || JSON.stringify(f.until) !== edit.until) edit = null; }
    const typing = edit && typeof document !== 'undefined' && document.activeElement?.classList?.contains('tr-time-n');      // a state update must not take the field from under the DM's thumb
    const keep = list.scrollTop, opts = { dm, mine: ctx.mine, ticked, link: ctx.link, ask, edit, skipAsked: ctx.skipAsked?.() ?? null, aside, lost: ctx.lost?.() ?? null };
    list.innerHTML = rs.map((r) => rowHTML(S, r, opts)).join('') || '<li class="tr-empty">Nobody yet.</li>';
    list.scrollTop = keep;
    if (typing || edit?.focus) { const n = list.querySelector?.('.tr-time-n'); n?.focus?.(); if (edit?.focus) { n?.select?.(); edit.focus = false; } }      // a freshly opened editor takes the cursor (and the phone's keyboard), once
    const key = `${enc ? 'f' : 'x'}${enc?.turn}${enc?.round}`;
    if (key !== lastKey) { lastKey = key; list.querySelector('.now')?.scrollIntoView({ block: 'nearest' }); }
  }

  // The list is not rebuilt between a pointer going down on it and the click that follows (#1390). `pointerup` and `pointercancel` end it, after the click has been dispatched (a timer, not a microtask);
  // a pointer that never reports an end (a lost capture) is let go of after four seconds.
  const lift = () => { clearTimeout(heldTimer); heldTimer = setTimeout(() => { held = false; if (stale) { stale = false; render(); } }, 0); };
  list.addEventListener('pointerdown', () => { held = true; clearTimeout(heldTimer); heldTimer = setTimeout(lift, 4000); }, true);
  list.addEventListener('pointerup', lift, true);
  list.addEventListener('pointercancel', lift, true);
  list.addEventListener('change', (ev) => {
    const id = ev.target.closest('li')?.dataset.id;
    if (id && ev.target.classList.contains('tr-tick')) { if (ev.target.checked) ticked.add(id); else ticked.delete(id); asked = ''; bulk(); }
  });
  list.addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-do]'), id = b?.closest('li')?.dataset.id;
    if (!id) return;
    const w = b.dataset.do;
    if (w === 'pick') ctx.pick(id);
    else if (w === 'sheet') ctx.openSheet(id);
    else if (w === 'dmg') setHp(id, -1);
    else if (w === 'heal') setHp(id, 1);
    else if (w === 'inspire') ctx.act({ type: 'inspire', actor: id, on: !ctx.state().entities[id]?.inspired });
    else if (w === 'skip') { if (ctx.skip) ctx.skip(id); else ctx.act({ type: 'endTurn', actor: id, skip: true }); }
    else if (w === 'reveal') ctx.act({ type: 'reveal', actor: id, hidden: false });
    // #2272: an action the table drops (beats playing) keeps the choice open, to be tapped again.
    else if (w === 'away') { aside = aside === id ? null : id; render(); list.querySelector?.('.tr-away')?.scrollIntoView({ block: 'nearest' }); }
    else if (w === 'awayno') { aside = null; render(); }
    else if (w === 'awayhow') { if (ctx.act({ type: 'stepAway', actor: id, how: b.dataset.how })) { aside = null; render(); } }
    else if (w === 'back') ctx.act({ type: 'stepBack', actor: id });
  });
  // #1958: End on an effect's tag, the DM's alone (the engine refuses anyone else): the action the action panel sends (`endEffect`, actionpanel.js). A Concentration effect asks first; the ask stays until the effect is gone,
  // so a tap the table dropped (beats playing) can be made again.
  list.addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-fx]'); if (!b || !ctx.isDM()) return;
    const fx = (ctx.state().effects || []).find((f) => f.id === b.dataset.fx), w = b.dataset.do;
    if (!fx) return;
    if (w === 'fxtime') {      // #1977: the Time editor opens beside the tag, filled with what is left; it and the End ask do not stand together
      const t = timeOffer(ctx.state(), fx); if (!t) return;
      ask = null; edit = { id: fx.id, on: b.closest('li')?.dataset.id, val: String(t.left), until: JSON.stringify(fx.until), focus: true }; render();      // the redraw may wait for a finger to lift (#1390): render() puts the cursor in when it does draw
      return;
    }
    if (w === 'fxtime-no') { edit = null; render(); return; }
    if (w === 'fxtime-set') { setTime(fx); return; }
    if (w === 'endfx' && fx.conc && ask !== fx.id) { ask = fx.id; edit = null; render(); return; }
    if (w === 'endfx-no') { ask = null; render(); return; }
    if (w === 'endfx' || w === 'endfx-yes') ctx.act({ type: 'endEffect', effect: fx.id });
  });
  // #1977: Set sends `effectTime` with the number typed, in the unit the effect is timed in (rounds of the fight, or minutes of the clock). Nothing is checked here: the engine's refusal comes back as the usual error toast.
  function setTime(fx) {
    const t = edit && edit.id === fx.id ? timeOffer(ctx.state(), fx) : null; if (!t) return;
    ctx.act({ type: 'effectTime', effect: fx.id, [t.unit]: Number(edit.val) });
  }
  list.addEventListener('input', (ev) => { if (edit && ev.target.classList?.contains('tr-time-n')) edit.val = ev.target.value; });
  list.addEventListener('keydown', (ev) => {
    if (!edit || !ev.target.classList?.contains('tr-time-n')) return;
    if (ev.key === 'Enter') { ev.preventDefault(); const fx = (ctx.state().effects || []).find((f) => f.id === edit.id); if (fx && ctx.isDM()) setTime(fx); }
    else if (ev.key === 'Escape') { ev.preventDefault(); edit = null; render(); }
  });
  q('tr-me').addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-do]'); if (!b) return;
    ctx.act({ type: b.dataset.do === 'away' ? 'stepAway' : 'stepBack', actor: b.dataset.id });
  });
  // The ticked dead a heal cannot raise, since someone stands on the body: the engine would refuse the whole tap, so they are left out of it and keep their ticks (#2389).
  // As `mend` reads it (rules dm.js `roomToRise`): in the order named, each against the living and those this tap raises before it. Id to the reason.
  function covered(S, rows) {
    const out = new Map(), rising = [];
    for (const e of rows.filter((x) => x.dead)) {
      const G = gridOf(S.map), over = [...living(S), ...rising].find((o) => o.id !== e.id && overlapAt(o, o.pos, e, e.pos, G));
      if (over) out.set(e.id, `${shownName(S, e)} is not raised: ${shownName(S, over)} stands where the body lies. Move one of them first.`); else rising.push(e);
    }
    return out;
  }
  // One action for the whole tap, so the DM's one Undo takes all of it back (#2371). It waits for beats that still play (a send made while they play is dropped) and for a question
  // that waits (the engine refuses a hit meanwhile). What is not sent keeps its tick. A single creature is sent as the row's own button sends it, so its step is named for it.
  let sending = false;
  function sendTicked(ids, sign, n, told = false) {
    const S = ctx.state(), waits = !!(S.pending || S.prompt);
    sending = waits || !!ctx.busy?.();
    if (sending) {
      if (waits && !told) ctx.toast('A question waits: those ticked are sent once it is answered.');
      return void setTimeout(() => sendTicked(ids, sign, n, told || waits), 60);
    }
    const rows = ids.filter((id) => ticked.has(id)).map((id) => S.entities[id]).filter((e) => typeof e?.maxHp === 'number');
    const no = sign > 0 ? covered(S, rows) : new Map();
    const hit = rows.filter((e) => (sign > 0 ? !no.has(e.id) : !e.dead));      // damage does nothing to the dead
    const who = hit.map((e) => e.id);
    const sent = hit.length === 0 ? true : hit.length === 1 ? setHp(who[0], sign, n)
      : ctx.act(sign < 0 ? { type: 'harm', who, amount: n } : { type: 'mend', who, amount: n, ...(hit.some((e) => e.dead) ? { revive: true } : {}) });
    if (sent) for (const e of rows) if (!no.has(e.id)) ticked.delete(e.id);      // a send the table refused to take (offline) keeps its ticks
    if (sent && hit.length && amount() === n) q('tr-amt').value = '';      // #2439: a used number does not wait for the next tap (one typed since is kept)
    if (sent && no.size) ctx.toast([...no.values()].join(' '));
    render();
  }
  q('tr-dm').addEventListener('click', (ev) => {
    const w = ev.target.closest('button[data-all]')?.dataset.all; if (!w || sending) return;
    if (!ticked.size) return ctx.toast('Tick the creatures first.');
    if (!amount()) return ctx.toast('Type an amount first.');
    const all = ticks();
    if (all.some((e) => doubt(e, w, all)) && asked !== askKey(w)) { asked = askKey(w); return bulk(); }
    asked = '';
    sendTicked([...ticked], w === 'dmg' ? -1 : 1, amount());
  });
  if (ctx.popOut) {
    q('tr-popout').onclick = () => ctx.popOut.open();
    globalThis.addEventListener?.('resize', render);       // the window may cross the width a pop-out is offered at
  }
  // On a phone the DM's controls fold away so the list has the room; Edit brings them back.
  q('tr-edit').onclick = (ev) => { const on = !root.classList.contains('edit'); root.classList.toggle('edit', on); ev.currentTarget.setAttribute('aria-pressed', String(on)); };

  return { render };
}
