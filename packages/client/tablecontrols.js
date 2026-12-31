// Three table controls for the DM (issue #163): the table's pace, the stock maps, and the line on a character's
// sheet that says where its Fantasy Grounds import report went; and since then more table rules (Strike first, #585). Each one only builds and sends ordinary actions
// ({ type: 'setting', key: 'pace' }, { type: 'loadMap' }); nothing here decides a rule.
import { STOCK_MAPS } from './shared/content/maps/index.js';
import { SETTINGS, SETTING_TEXT } from './shared/engine.js';
import { CONTENT } from './shared/content/index.js';
import { gridOf } from './shared/grid.js';
import { under } from './shared/space.js';
import { esc } from './esc.js';
import { WAY_WORDS } from './tracker.js';

const $ = (id) => document.getElementById(id);

// The chooser for a module's zip opens at once, inside the tap; the dialog (adventureimport.js, with the zip library behind it) is loaded only when a file is chosen.
const chooseZip = (onFile) => {
  const input = document.createElement('input');
  input.type = 'file'; input.accept = '.zip,application/zip'; input.hidden = true;
  document.body.append(input);
  input.onchange = () => { const f = input.files?.[0]; input.remove(); if (f) onFile(f); };
  input.addEventListener('cancel', () => input.remove());
  input.click();
};

export const PACES = [
  ['wait', 'Wait: each beat plays before the next starts'],
  ['flow', 'Flow: players act while it plays'],
  ['instant', 'Instant: no animation'],
];
export const PACE_NAME = { wait: 'wait for each beat', flow: 'flow (act while it plays)', instant: 'instant (no animation)' };
// The tag the import writes on its chronicle entry, so the sheet can find it again.
export const IMPORT_TAG = 'fg-import';

// Outside dice (docs/specs/outside-dice.md, Decision 1): the four table rules, drawn under the Dice choice. Each is a question and the short names of its choices; the words beside
// the chosen one are the engine's (SETTING_TEXT, Decision 8). `table` rules mean something only where somebody other than the DM answers, so a solo game does not ask them.
export const OUTSIDE_RULES = [
  { key: 'outsideDice', id: 'dm-outside', ask: 'Rolling real dice', names: { off: 'Off: the game rolls every die', players: 'Players may roll their own', everyone: 'Players, and you for your creatures' } },
  { key: 'outsideWait', id: 'dm-outside-wait', ask: 'How long a question for dice waits', names: { 60: '60 seconds', 30: '30 seconds', 120: '2 minutes', 0: 'No limit' }, table: true },
  { key: 'outsideLapse', id: 'dm-outside-lapse', ask: 'When the wait runs out', names: { game: 'The game rolls', dm: 'I decide' }, table: true },
  { key: 'outsideCheck', id: 'dm-outside-check', ask: 'Entered dice', names: { none: 'Used at once', dm: 'Wait for me to accept them' }, table: true },
];
// What a solo game is asked: off or on (`everyone`, since a solo hero is nobody's but the DM's), and no clock or second look.
export const SOLO_OUTSIDE = { names: { off: 'Off: the game rolls every die', players: 'Players may roll their own', everyone: 'On: I roll the dice I choose' },
  text: { everyone: 'Choose on a character\'s sheet what you roll yourself; the game then asks you what the dice show. It cannot check them: entered rolls are marked in the log. There is no time limit.' } };
// How long every other question put to a player waits (`askWait`; docs/specs/prompts.md, Q5), beside the dice's wait. Offered at a hosted table only: solo has no clock.
export const ASK_WAIT_ASK = 'How long a question to a player waits';
export const ASK_WAIT_NAMES = { 60: '60 seconds', 30: '30 seconds', 120: '2 minutes', 0: 'No limit' };
export const askWaitRule = (settings) => {
  const v = SETTINGS.askWait.includes(settings?.askWait) ? settings.askWait : SETTINGS.askWait[0];
  return { value: String(v), text: SETTING_TEXT.askWait[v] };
};

// What the drawer shows of the four rules for this state: for each, whether it is offered, its choices, its value and the words under it.
export function outsideRules(settings = {}, solo = false) {
  const value = (k) => (SETTINGS[k].includes(settings[k]) ? settings[k] : SETTINGS[k][0]);
  const on = value('outsideDice') !== 'off';
  return OUTSIDE_RULES.map((r) => {
    const v = value(r.key), own = solo && r.key === 'outsideDice';
    const choices = SETTINGS[r.key].filter((c) => !(own && c === 'players' && v !== 'players')).map((c) => [String(c), (own ? SOLO_OUTSIDE.names : r.names)[c]]);
    return { ...r, shown: r.key === 'outsideDice' || (on && !(solo && r.table)), choices, value: String(v), text: (own ? SOLO_OUTSIDE.text[v] : null) ?? SETTING_TEXT[r.key][v] };
  });
}

// A sentence in the grid's words: "hex" and "hexes" become "square" and "squares" on a square map (the editor says the same).
export const gridWords = (text, G) => (G.kind === 'hex' ? text : String(text).replace(/\bhexes\b/g, G.word.many).replace(/\bhex\b/g, G.word.one));
// The aim bar's words once an area's aim is locked by a tap (before it, hover previews and the hint says "tap a hex to aim").
// #2058: `again` when a second tap on the aimed spot casts too (no friend in the area), so the line says so.
export const aimedWords = (G, again = false) => gridWords(`Aimed: tap another hex to move it, or tap the die${again ? ' or that hex again to cast' : ''}`, G);
export const gridName = (map) => gridOf(map).word.many;

// The words of the rolled-score rule's choices (engine/dm.js SETTINGS; the longer words are SETTING_TEXT). Short, so a phone's select shows the whole choice.
const SCORE_NAMES = { reroll: { none: 'Never (the SRD)', below: 'Once, a score below a number', each: 'Once, every score' }, result: { new: 'The new roll, even if lower', higher: 'The higher of the two' } };

// The table rules that only mean something on a square map (engine/dm.js SETTINGS; the words beside each choice are SETTING_TEXT).
// Each is a question and the short names of its choices, in the order of SETTINGS (the first is the default).
export const SQUARE_RULES = [
  { key: 'diagonals', ask: 'How a diagonal step is counted', names: { real: 'For real: about 7 ft', srd: 'As the SRD: 5 ft', alternate: 'Every second one 10 ft' } },
  { key: 'squareRange', ask: 'How reach and range are measured', names: { real: 'For real, rounded down', srd: 'As the SRD: a diagonal is a square' } },
  { key: 'areaFill', ask: 'Which squares a Sphere, Cylinder or Emanation covers', names: { round: 'Those whose centre is inside it', grid: 'Every square within its size' } },
  { key: 'squareCover', ask: 'How cover is judged', names: { obstacle: 'By what is in the way', corners: 'By the four corners' } },
];

// The table rule `strikeFirst` (engine/dm.js SETTINGS; #585): a choice under "Start a fight when the party comes near
// enemies", with the words of the chosen value under it. 'off' unless the state says otherwise (a new table has none).
export const STRIKE_FIRST_ASK = 'Strike first: what lands before the fight it starts';
export const STRIKE_FIRST_NAMES = { off: 'Off (SRD)', casts: 'Spells only', all: 'Spells and attacks' };
export const strikeFirstRule = (settings) => {
  const v = SETTINGS.strikeFirst.includes(settings?.strikeFirst) ? settings.strikeFirst : 'off';
  return { value: v, text: SETTING_TEXT.strikeFirst[v] };
};

// The table rule `weaponsInHand` (engine/dm.js SETTINGS; docs/specs/hands.md, the build notes of #1993), beside the other table rules: off unless the state says otherwise. One line says what the chosen value does
// (SETTING_TEXT has the engine's longer words). Turning it on needs no warning: nothing is lost, an attack whose weapon is not in hand is offered with a draw first.
export const HANDS_ASK = 'Weapons in hand: must an attack\'s weapon be in hand?';
export const HANDS_NAMES = { off: 'No: any weapon carried', on: 'Yes: draw it first (the SRD)' };
export const HANDS_LINE = {
  off: 'Characters attack with any weapon they carry. What each hand holds is still kept, and refuses nothing.',
  on: 'An attack needs its weapon in hand. Drawing is free with an attack, then once a turn, then the Utilize action.',
};
export const handsRule = (settings) => {
  const v = SETTINGS.weaponsInHand.includes(settings?.weaponsInHand) ? settings.weaponsInHand : 'off';
  return { value: v, text: HANDS_LINE[v] };
};

// The house rule `loadBesideShield` (engine/dm.js SETTINGS; docs/specs/hands.md, build notes of #2002), beside the hands rule: off unless the state says otherwise, one line for each value.
export const LOAD_ASK = 'A Sling or Hand Crossbow beside a Shield?';
export const LOAD_NAMES = { off: 'Refused: it needs a free hand (the SRD)', on: 'One shot, then Reload takes the Action (house rule)' };
export const LOAD_LINE = {
  off: 'A one-handed Ammunition weapon needs a hand free of a Shield to load. Only while attacks need their weapon in hand.',
  on: 'One shot with a Shield on the other arm, then Reload takes the Action. A house rule, only while attacks need a weapon in hand.',
};
export const loadRule = (settings) => {
  const v = SETTINGS.loadBesideShield.includes(settings?.loadBesideShield) ? settings.loadBesideShield : 'off';
  return { value: v, text: LOAD_LINE[v] };
};

// The stepping-away rules `away` and `breaks` (engine/dm.js SETTINGS; table-ui.md E20; #2275). A way is named as the Turns list's own button names it (tracker.js `WAY_WORDS`); the line under each is SETTING_TEXT.
export const AWAY_ASK = 'A hero set aside: what happens on their turns?';
export const BREAKS_ASK = 'May a player step away (\u201cI need a break\u201d)?';
export const BREAKS_NAMES = { on: 'Yes, at once', ask: 'They ask the DM first', off: 'No: only the DM sets a hero aside' };
const steppingRule = (key) => (settings) => {
  const v = SETTINGS[key].includes(settings?.[key]) ? settings[key] : SETTINGS[key][0];
  return { value: v, text: SETTING_TEXT[key][v] };
};
export const awayRule = steppingRule('away'), breaksRule = steppingRule('breaks');
// The table rule `moreHeroes` (engine/dm.js SETTINGS; #2340): may a player take a second hero by their own claim. Off unless the state says otherwise.
export const MORE_HEROES_ASK = 'Players may play more than one hero';
export const MORE_HEROES_NAMES = { off: 'No: one hero each', on: 'Yes: they may take another nobody plays' };
export const moreHeroesRule = steppingRule('moreHeroes');
const STEPPING = [{ key: 'away', id: 'dm-away', ask: AWAY_ASK, names: WAY_WORDS, read: awayRule }, { key: 'breaks', id: 'dm-breaks', ask: BREAKS_ASK, names: BREAKS_NAMES, read: breaksRule }, { key: 'moreHeroes', id: 'dm-more-heroes', ask: MORE_HEROES_ASK, names: MORE_HEROES_NAMES, read: moreHeroesRule }];

// R12 (#2381): every table rule the content declares (content/srd52/table-rules.js), drawn from its data alone, so the next rule needs no screen work.
export const DECLARED_HEADING = 'Optional rules';
const DECLARED = Object.values(CONTENT.tableRules);
export const declaredRules = (settings, rules = DECLARED) => rules.map((r) => {
  const all = [...r.choices].sort((a, b) => (b.id === r.default) - (a.id === r.default));       // the default first, as the engine lists them
  const chosen = all.find((c) => c.id === settings?.[r.id]) ?? all[0];
  return { key: r.id, id: `dm-rule-${r.id}`, ask: r.name, about: r.text, choices: all.map((c) => [c.id, c.name]), value: chosen.id, text: chosen.text };
});

// Turning on 'Spells and attacks' ('all') asks first (#649); turning it off, or choosing the other values, does not. Plain words on what changes in play.
export const STRIKE_FIRST_WARNING = 'From now on, an attack, a hostile spell or a monster\'s action at the other side lands first, before anyone rolls Initiative, whether you or a player makes it. This is a table rule that is not in the SRD, and it changes who gets the first blow in every fight.';
export const strikeFirstNeedsAsk = (from, to) => to === 'all' && strikeFirstRule({ strikeFirst: from }).value !== 'all';

// The lobby's last choice of grid for the starter valley, kept on the device.
export const GRID_KEY = 'hextable.valleyGrid';
export const stockMap = (id) => STOCK_MAPS.find((m) => m.id === id);
export const loadStock = (id) => { const m = stockMap(id); return m ? { type: 'loadMap', map: structuredClone(m.map) } : null; };
// What is asked before a map takes the place of the one in play.
export const mapLoadAsk = (name) => `Load ${name}? The party moves to its start, creatures here stay behind, and the players see the new place at once.`;

// The chronicle entry for an imported character: DM-only (no `public`), titled with the name.
export const importEntry = (name, text) => ({ type: 'chronicle', title: name, text, tags: [IMPORT_TAG] });
// The sheet's line for the DM: where the report is, if there is one. `entries` are the chronicle entries the DM has.
export const importLine = (entries, e) => {
  const found = e?.kind === 'pc' && (entries ?? []).some((c) => c.title === e.name && c.tags?.includes(IMPORT_TAG));
  return found ? `<p class="note" id="sheet-import">Imported from Fantasy Grounds. Its report is in your chronicle (DM panel, Chronicle), under &ldquo;${esc(e.name)}&rdquo;. Only you can see it.</p>` : '';
};

// #2012 (KT47 #6): a table rule chosen while the monsters' beats play must not be lost. `act()` drops a UI action while beats play (`skipping()`),
// so a setting chosen then is held here, keeps its chosen value on the control, and is sent once the table is still. `busy()` says beats are
// playing in a way that would drop the action; `onStill(cb)` calls `cb` when the timeline has gone quiet; `note(key, on)` shows or hides the
// "Waits for the monsters to finish" line under the control. A key chosen again while held replaces the value; one send for each key.
export const WAITS_WORDS = 'Waits for the monsters to finish';
export function createSettingSender({ act, busy, onStill, note = () => {} }) {
  const held = new Map();
  let waiting = false;
  const arm = () => { if (waiting) return; waiting = true; onStill(flush); };
  function flush() {
    waiting = false;
    if (!held.size) return;
    if (busy()) { arm(); return; }       // another run of beats began: wait for it too
    const todo = [...held];
    held.clear();
    for (const [key] of todo) note(key, false);
    for (const [key, value] of todo) act({ type: 'setting', key, value });
  }
  return {
    send(key, value) {
      if (!busy()) { if (held.delete(key)) note(key, false); act({ type: 'setting', key, value }); return; }
      held.set(key, value); note(key, true); arm();
    },
    has: (key) => held.has(key),
    entries: () => [...held],
    // Nothing is held any more (a new table, or the DM's seat gone): the notes go.
    drop() { for (const [key] of held) note(key, false); held.clear(); },
  };
}

// What a character leaves the table with (engine/dm.js `takeaway`; the send-off, sendoff.js).
export const TAKEAWAY_NAMES = { everything: 'Everything it has', 'level-only': 'Its levels, not what it gained', nothing: 'Only what it arrived with' };

// #2012 (KT47 #4, #7): every screen is told in plain words when a table rule changes, in the words the desk shows for the value. Only settings that players are
// sent (view-fields.js SETTING_FIELDS) are read from the state, and only those with words here are told; a rule with none is not mentioned.
const lower = (t) => (/^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
const afterColon = (t) => String(t).replace(/^[^:]+:\s*/, '');
const sightWords = { rooms: 'everything in a revealed room', los: 'only what the party can see', light: 'light and senses' };
export const SETTING_WORDS = {
  weaponsInHand: { label: 'Weapons in hand', value: (v) => afterColon(HANDS_NAMES[v] ?? v) },
  loadBesideShield: { label: 'a Sling or Hand Crossbow beside a Shield', value: (v) => lower(LOAD_NAMES[v] ?? v) },
  sight: { label: 'what players see', value: (v) => sightWords[v] ?? v },
  night: { label: 'nights outdoors', value: (v) => (v === 'moon' ? 'moonlit, dim' : 'full darkness') },
  strikeFirst: { label: 'Strike first', value: (v) => lower(STRIKE_FIRST_NAMES[v] ?? v) },
  pace: { label: 'the pace', value: (v) => PACE_NAME[v] ?? v },
  takeaway: { label: 'what a character leaves with', value: (v) => lower(TAKEAWAY_NAMES[v] ?? v) },
  away: { label: 'what a hero set aside does', value: (v) => lower(WAY_WORDS[v] ?? v) },
  breaks: { label: 'stepping away for players', value: (v) => lower(BREAKS_NAMES[v] ?? v) },
  moreHeroes: { label: 'more than one hero to a player', value: (v) => (v === 'on' ? 'allowed' : 'not allowed') },
  ...Object.fromEntries(OUTSIDE_RULES.map((r) => [r.key, { label: lower(r.ask), value: (v) => lower(r.names[v] ?? v) }])),
  ...Object.fromEntries(SQUARE_RULES.map((r) => [r.key, { label: lower(r.ask), value: (v) => lower(r.names[v] ?? v) }])),
  askWait: { label: lower(ASK_WAIT_ASK), value: (v) => lower(ASK_WAIT_NAMES[v] ?? v) },
  ...Object.fromEntries(DECLARED.map((r) => [r.id, { label: r.name, value: (v) => r.choices.find((c) => c.id === v)?.name ?? v }])),
};
// One line for what changed between two `settings`, or '' when nothing told of has: "The DM set Weapons in hand: draw it first (the SRD)".
export function settingChangeWords(before, after) {
  if (!before || !after) return '';
  const eff = (st, k) => st[k] ?? SETTINGS[k]?.[0];       // absent means the first value
  const said = Object.entries(SETTING_WORDS).filter(([k]) => eff(after, k) !== eff(before, k));
  if (!said.length) return '';
  if (said.length > 2) return `The DM changed ${said.length} table rules`;
  return said.map(([k, w]) => `The DM set ${w.label}: ${w.value(eff(after, k))}`).join('. ');
}

// #2016: the controls that app.js builds (the desk's fight, sight and light choices, the characters rule) are held by the same sender. Where each setting's control is, and for a
// tick box how a held value reads as a tick (the value sent is the setting's own: 'on' and 'off', or a plain true and false).
export const APP_CONTROL = { autoEngage: 'dm-engage', vertical: 'dm-vertical', cover: 'dm-cover', creatureCover: 'dm-creature-cover', legendaryWindows: 'dm-legendary-windows', legendaryResistance: 'dm-legendary-resistance',
  climbing: 'dm-climb', engageRange: 'dm-engage-range', passiveFind: 'dm-passive', sight: 'dm-sight', night: 'dm-night', unseenTurns: 'dm-unseen-turns', foeHealth: 'dm-foe-health', diceThrow: 'dm-dice-throw', characters: 'dm-characters', takeaway: 'dm-takeaway' };
export const TICKED = { autoEngage: (v) => !!v, creatureCover: (v) => v !== 'off', climbing: (v) => v !== 'off', legendaryWindows: (v) => v !== false, legendaryResistance: (v) => v !== false };
// Show a held value on its control: a tick box ticked or not, a choice set to the value.
export function showHeld(el, key, value) { if (key in TICKED) el.checked = TICKED[key](value); else el.value = String(value); }

// #2016: is a region on a level above the party's (a roof, a ceiling layer)? A level's height is its `z` (space.js); the party's levels are those its living members stand on.
// Above means higher than every one of them. With no party member placed, or a region or level the map does not have, nothing is above.
export function regionAbove(map, entities, regionId) {
  const r = map?.regions?.find((x) => x.id === regionId), lv = map?.levels?.find((l) => l.id === r?.level);
  if (!lv) return false;
  const zs = Object.values(entities ?? {}).filter((e) => e.side === 'party' && !e.dead && e.pos).map((e) => under(map, e.pos)?.level.z).filter((z) => Number.isFinite(z));
  return zs.length > 0 && zs.every((z) => lv.z > z);
}

// #2304: the map made under Make a map, as a choice of Starting map: the option's value, and what is said about it.
export const OWN_MAP = 'own';
export function ownMapNote(w) {
  if (!w) return '';
  if (w.problem) return `Your map “${w.name}” can’t start a game yet: ${w.problem} Open Make a map to fix it.`;
  return w.tooBig ? `Your map “${w.name}” is too big for a hosted table (the limit is 1 MB). It can be played alone.` : '';
}
export function ownMapKept(w) {       // under Make a map, on leaving the workshop
  if (!w) return '';
  if (w.problem) return `“${w.name}” is kept on this device, but a game can’t start on it yet: ${w.problem}`;
  return `“${w.name}” is kept on this device. To play on it: Host a game or Play alone, then Change map and pick “Your map: ${w.name}”.${w.tooBig ? ' It is too big for a hosted table, so play it alone.' : ''}`;
}

// `ownMap` reads the workshop's map (transport.js `workshopMap`; handed in, as a pop-out imports this file and no transport) and `ownKey` is the storage key it is read from.
export function initTableControls({ act, getState, isDM, toast, busy = () => false, onStill = (cb) => cb(), isSolo = () => false, ownMap = () => null, ownKey = null }) {
  // Where each setting's control is, for the held value and the note under it (#2012).
  const CONTROL = { pace: 'dm-pace', conclusion: 'dm-conclusion', xpShare: 'dm-xpshare', strikeFirst: 'dm-strike-first', weaponsInHand: 'dm-hands', loadBesideShield: 'dm-load', askWait: 'dm-ask-wait', away: 'dm-away', breaks: 'dm-breaks', moreHeroes: 'dm-more-heroes',
    scoreReroll: 'dm-score-reroll', scoreRerollBelow: 'dm-score-below', scoreRerollResult: 'dm-score-result', hpMethod: 'dm-hp-method', hpRollLow: 'dm-hp-low', ...Object.fromEntries(SQUARE_RULES.map((r) => [r.key, `dm-${r.key}`])), ...Object.fromEntries(OUTSIDE_RULES.map((r) => [r.key, r.id])), ...Object.fromEntries(declaredRules({}).map((r) => [r.key, r.id])), ...APP_CONTROL };
  const note = (key, on) => {
    const el = $(CONTROL[key]); if (!el) return;
    let p = $(`dm-wait-${key}`);
    if (!p && on) { p = document.createElement('p'); p.id = `dm-wait-${key}`; p.className = 'note'; p.setAttribute('role', 'status'); p.textContent = WAITS_WORDS; (el.closest('label') ?? el).after(p); }
    if (p) p.hidden = !on;
  };
  let sentAt = 0;
  const sender = createSettingSender({ act: (a) => { sentAt = Date.now(); act(a); }, busy, onStill, note });
         // when a setting was last sent: a refusal soon after puts the controls back to the table's values
  const setting = (key, value) => sender.send(key, value);
  // Put every held value back on its control (the page's own repaint has just written the table's value over it).
  const showAll = () => { for (const [key, value] of sender.entries()) { const el = $(CONTROL[key]); if (el) showHeld(el, key, value); } };
  const opts = STOCK_MAPS.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('');
  $('dm-pace').innerHTML = PACES.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('');
  $('dm-stock').innerHTML = opts;
  $('lobby-map').innerHTML = `<option value="">The starter valley</option>${opts}`;
  // The starter valley comes on squares or on hexes (squares listed first); the choice is asked only while "The starter valley" is
  // the starting map, and the device remembers the last one. Nothing remembered: squares (the owner's choice of default; the engine's own `newGame` with no option is still the hex valley).
  const grids = [...document.getElementsByName('lobby-grid')];
  const last = (() => { try { return localStorage.getItem(GRID_KEY); } catch { return null; } })();
  for (const r of grids) r.checked = r.value === (last === 'hex' ? 'hex' : 'square');
  const showGrid = () => { $('lobby-grid').hidden = $('lobby-map').value !== ''; };
  $('lobby-map').addEventListener('change', showGrid); showGrid();
  for (const r of grids) r.addEventListener('change', () => { try { localStorage.setItem(GRID_KEY, valleyGrid()); } catch { /* storage unavailable */ } });
  function valleyGrid() { return grids.find((r) => r.checked)?.value === 'square' ? 'square' : 'hex'; }
  // Which grid the chosen starting map is on: said under the list when a stock map is chosen (the valley asks with the buttons above).
  const lobbyNote = () => {
    const v = $('lobby-map').value, m = v === OWN_MAP ? ownMap() : stockMap(v);
    $('lobby-map-grid').hidden = !m?.map; $('lobby-map-grid').textContent = m?.map ? `This map is on ${gridName(m.map)}.` : '';
  };
  $('lobby-map').addEventListener('change', lobbyNote); lobbyNote();
  // #2304: first in the list when this device's workshop holds a map; one no game can start on is listed, greyed, with the reason under the list. Never chosen by itself.
  function refreshOwn() {
    const sel = $('lobby-map'), had = sel.value, w = ownMap();
    sel.querySelector('option[value^="own"]')?.remove();
    if (w) {
      const o = document.createElement('option');
      o.value = w.problem ? `${OWN_MAP}-broken` : OWN_MAP; o.disabled = !!w.problem; o.textContent = `Your map: ${w.name}${w.problem ? ' (can’t start yet)' : ''}`;
      sel.prepend(o);
    }
    sel.value = had === OWN_MAP && (!w || w.problem) ? '' : had;
    $('lobby-map-own').textContent = ownMapNote(w); $('lobby-map-own').hidden = !ownMapNote(w);
    showGrid(); lobbyNote();
  }
  refreshOwn();
  globalThis.addEventListener?.('storage', (e) => { if (e.key === ownKey) refreshOwn(); });       // made or changed in another tab
  // The square rules: one choice each, with the words of the chosen value under it. Shown only on a square map (see sync).
  const rules = $('dm-square-rules');
  rules.innerHTML = SQUARE_RULES.map((r) => `<label class="assign">${esc(r.ask)} <select id="dm-${r.key}">${SETTINGS[r.key].map((v) => `<option value="${esc(v)}">${esc(r.names[v] ?? v)}</option>`).join('')}</select></label><p class="note" id="dm-${r.key}-text"></p>`).join('');
  const rule = (r) => { const v = getState()?.settings?.[r.key] ?? SETTINGS[r.key][0]; $(`dm-${r.key}`).value = v; $(`dm-${r.key}-text`).textContent = SETTING_TEXT[r.key]?.[v] ?? ''; };
  for (const r of SQUARE_RULES) $(`dm-${r.key}`).onchange = (ev) => { setting(r.key, ev.target.value); };
  const text = () => { $('dm-stock-text').textContent = stockMap($('dm-stock').value)?.text ?? ''; };
  $('dm-stock').onchange = () => { disarm(); text(); };
  text();
  $('dm-pace').onchange = (ev) => setting('pace', ev.target.value);
  // What follows a won fight (rewards.js): who reviews the rewards, and how the XP is shared.
  $('dm-conclusion').onchange = (ev) => setting('conclusion', ev.target.value);
  $('dm-xpshare').onchange = (ev) => setting('xpShare', ev.target.value);

  // Add a module, at a table (docs/specs/adventure-module.md, Decision 6; adventureimport.js): the DM's zip is read here, shown with its report, and sent to the table only when the DM says so.
  $('dm-table-module')?.addEventListener('click', () => chooseZip(async (f) => { const m = await import('./adventureimport.js'); m.importer().open({ how: 'table', getState, back: () => $('dm-table-module')?.focus?.({ preventScroll: true }) }, f); }));

  // Save as module (#2181): beside Add a module, in a hosted table and in a solo game. The same form as in the map editor's Map file row.
  for (const [id, seat] of [['dm-table-savemodule', 'currentTable'], ['dm-save-module', 'currentSolo']]) $(id)?.addEventListener('click', async () => {
    const [m, t] = await Promise.all([import('./adventureexport.js'), import('./transport.js')]);
    m.openSaveModule({ state: getState, isDM, assets: t[seat]()?.assets, back: () => $(id)?.focus?.({ preventScroll: true }) });
  });

  // Outside dice: under the Dice choice. Off is all a table that has not turned it on sees; the rest appears with it.
  $('dm-dice-throw').closest('label').insertAdjacentHTML('afterend', `<div id="dm-outside-box">${OUTSIDE_RULES.map((r) => `<label class="assign" id="${r.id}-label">${esc(r.ask)} <select id="${r.id}" style="min-height:44px"></select></label><p class="note" id="${r.id}-text"></p>`).join('')}</div>`);
  for (const r of OUTSIDE_RULES) $(r.id).onchange = (ev) => { if (isDM()) setting(r.key, typeof SETTINGS[r.key][0] === 'number' ? +ev.target.value : ev.target.value); };
  $('dm-outside-wait-text').insertAdjacentHTML('afterend', `<label class="assign" id="dm-ask-wait-label">${esc(ASK_WAIT_ASK)} <select id="dm-ask-wait" style="min-height:44px">${SETTINGS.askWait.map((v) => `<option value="${v}">${esc(ASK_WAIT_NAMES[v])}</option>`).join('')}</select></label><p class="note" id="dm-ask-wait-text"></p>`);
  $('dm-ask-wait').onchange = (ev) => { if (isDM()) setting('askWait', +ev.target.value); };
  const askRule = (S) => {
    const r = askWaitRule(S?.settings);
    $('dm-ask-wait').value = r.value; $('dm-ask-wait-text').textContent = r.text;
    $('dm-ask-wait-label').hidden = $('dm-ask-wait-text').hidden = isSolo();
  };
  const outsideRule = (S) => {
    for (const r of outsideRules(S?.settings, isSolo())) {
      const sel = $(r.id), html = r.choices.map(([v, words]) => `<option value="${esc(v)}">${esc(words)}</option>`).join('');
      if (sel.dataset.sig !== html) { sel.dataset.sig = html; sel.innerHTML = html; }
      sel.value = r.value; $(`${r.id}-text`).textContent = r.text;
      $(`${r.id}-label`).hidden = $(`${r.id}-text`).hidden = !r.shown;
    }
  };

  // Strike first (#585): after the engage checkbox (app.js keeps that one). The select is at least 44 px high, for touch.
  $('dm-engage').closest('label').insertAdjacentHTML('afterend', `<label class="assign">${esc(STRIKE_FIRST_ASK)} <select id="dm-strike-first" style="min-height:44px">${SETTINGS.strikeFirst.map((v) => `<option value="${esc(v)}">${esc(STRIKE_FIRST_NAMES[v] ?? v)}</option>`).join('')}</select></label>
    <p class="note" id="dm-strike-first-text"></p>`);
  // Turning on 'Spells and attacks' asks first, in the page's own dialog; Cancel puts the choice back as the table has it.
  const sfAsk = $('strike-first-ask'), sfSelect = $('dm-strike-first');
  const sfClose = () => { sfAsk.hidden = true; sfSelect.value = strikeFirstRule(getState()?.settings).value; };
  $('strike-first-msg').textContent = STRIKE_FIRST_WARNING;
  $('strike-first-cancel').onclick = () => { sfClose(); sfSelect.focus(); };
  $('strike-first-on').onclick = () => { sfAsk.hidden = true; setting('strikeFirst', 'all'); sfSelect.focus(); };
  sfAsk.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); $('strike-first-cancel').click(); } });
  sfSelect.onchange = (ev) => {
    const to = ev.target.value;
    if (!isDM()) { sfSelect.value = strikeFirstRule(getState()?.settings).value; return; }
    if (strikeFirstNeedsAsk(getState()?.settings?.strikeFirst, to)) { sfAsk.hidden = false; $('strike-first-cancel').focus(); return; }
    setting('strikeFirst', to);
  };

  // Weapons in hand: under Strike first, the same full-width select at least 44 px high.
  $('dm-strike-first-text').insertAdjacentHTML('afterend', `<label class="assign">${esc(HANDS_ASK)} <select id="dm-hands" style="min-height:44px">${SETTINGS.weaponsInHand.map((v) => `<option value="${esc(v)}">${esc(HANDS_NAMES[v] ?? v)}</option>`).join('')}</select></label>
    <p class="note" id="dm-hands-text"></p>`);
  $('dm-hands').onchange = (ev) => { if (!isDM()) { $('dm-hands').value = handsRule(getState()?.settings).value; return; } setting('weaponsInHand', ev.target.value); };
  $('dm-hands-text').insertAdjacentHTML('afterend', `<label class="assign">${esc(LOAD_ASK)} <select id="dm-load" style="min-height:44px">${SETTINGS.loadBesideShield.map((v) => `<option value="${esc(v)}">${esc(LOAD_NAMES[v] ?? v)}</option>`).join('')}</select></label>
    <p class="note" id="dm-load-text"></p>`);
  $('dm-load').onchange = (ev) => { if (!isDM()) { $('dm-load').value = loadRule(getState()?.settings).value; return; } setting('loadBesideShield', ev.target.value); };

  // Stepping away (#2275): under the hands rules, what a hero set aside does and whether a player may ask for it; then whether a player may play more than one hero (#2340).
  $('dm-load-text').insertAdjacentHTML('afterend', STEPPING.map((r) => `<label class="assign stacked">${esc(r.ask)} <select id="${r.id}" style="min-height:44px">${SETTINGS[r.key].map((v) => `<option value="${esc(v)}">${esc(r.names[v] ?? v)}</option>`).join('')}</select></label>
    <p class="note" id="${r.id}-text"></p>`).join(''));
  for (const r of STEPPING) $(r.id).onchange = (ev) => { if (!isDM()) { $(r.id).value = r.read(getState()?.settings).value; return; } setting(r.key, ev.target.value); };

  // The declared table rules (R12): a small heading at the foot of Table rules, then each rule's name, what it is about, its choices and the chosen one's words.
  $('dm-rules').insertAdjacentHTML('beforeend', `<div id="dm-declared"><h4>${esc(DECLARED_HEADING)}</h4>${declaredRules({}).map((r) => `<label class="assign stacked" for="${esc(r.id)}">${esc(r.ask)}</label><p class="note">${esc(r.about)}</p>
    <select id="${esc(r.id)}">${r.choices.map(([v, words]) => `<option value="${esc(v)}">${esc(words)}</option>`).join('')}</select><p class="note" id="${esc(r.id)}-text"></p>`).join('')}</div>`);
  const declared = (S) => { for (const r of declaredRules(S?.settings)) { $(r.id).value = r.value; $(`${r.id}-text`).textContent = r.text; } };
  for (const r of declaredRules({})) $(r.id).onchange = (ev) => { if (!isDM()) { declared(getState()); return; } setting(r.key, ev.target.value); };

  // Rolled ability scores (docs/specs/ability-scores.md): may a score be rolled again, below what number, and which result stands. A section of its own after the one that
  // holds the XP choice (it is not a fight rule). Each choice is a label over a select the whole width and at least 44 px high (a thumb), as the square rules are (`#dm-scores` in style.css).
  $('dm-xpshare').closest('section').insertAdjacentHTML('afterend', `<section id="dm-scores"><h3>Rolled ability scores</h3>
    <label class="assign">A score may be rolled again <select id="dm-score-reroll">${SETTINGS.scoreReroll.map((v) => `<option value="${v}">${esc(SCORE_NAMES.reroll[v])}</option>`).join('')}</select></label>
    <label class="assign" id="dm-score-below-label">Rolled again if it is below <select id="dm-score-below">${[...SETTINGS.scoreRerollBelow].sort((x, y) => x - y).map((v) => `<option value="${v}">${v}</option>`).join('')}</select></label>
    <label class="assign" id="dm-score-result-label">The result that stands <select id="dm-score-result">${SETTINGS.scoreRerollResult.map((v) => `<option value="${v}">${esc(SCORE_NAMES.result[v])}</option>`).join('')}</select></label>
    <p class="note" id="dm-score-text"></p></section>`);
  for (const [id, key, num] of [['dm-score-reroll', 'scoreReroll', false], ['dm-score-below', 'scoreRerollBelow', true], ['dm-score-result', 'scoreRerollResult', false]]) $(id).onchange = (ev) => setting(key, num ? +ev.target.value : ev.target.value);
  const scoreRule = (S) => {
    const st = S?.settings ?? {}, mode = st.scoreReroll ?? 'none', res = st.scoreRerollResult ?? 'new';
    $('dm-score-reroll').value = mode; $('dm-score-below').value = String(st.scoreRerollBelow ?? 10); $('dm-score-result').value = res;
    $('dm-score-below-label').hidden = mode !== 'below'; $('dm-score-result-label').hidden = mode === 'none';
    $('dm-score-text').textContent = `${SETTING_TEXT.scoreReroll[mode]}${mode === 'none' ? '' : ` ${SETTING_TEXT.scoreRerollResult[res]}`}`;
  };
  // Hit Points (#638): fixed (the SRD's default) or rolled at each level after the first, and what a low roll does. A section of its own after the scores, with the same full-width selects.
  const HP_NAMES = { method: { fixed: 'Fixed (half the Hit Die plus 1)', rolled: 'Rolled by the game' }, low: { keep: 'The roll stands', reroll1: 'Roll a 1 again, once', fixedMin: 'Never below the fixed value' } };
  $('dm-scores').insertAdjacentHTML('afterend', `<section id="dm-hp"><h3>Hit Points at each level</h3>
    <label class="assign">Hit Points after level 1 <select id="dm-hp-method">${SETTINGS.hpMethod.map((v) => `<option value="${v}">${esc(HP_NAMES.method[v])}</option>`).join('')}</select></label>
    <label class="assign" id="dm-hp-low-label">A low roll <select id="dm-hp-low">${SETTINGS.hpRollLow.map((v) => `<option value="${v}">${esc(HP_NAMES.low[v])}</option>`).join('')}</select></label>
    <p class="note" id="dm-hp-text"></p></section>`);
  for (const [id, key] of [['dm-hp-method', 'hpMethod'], ['dm-hp-low', 'hpRollLow']]) $(id).onchange = (ev) => setting(key, ev.target.value);
  const hpRule = (S) => {
    const st = S?.settings ?? {}, m = st.hpMethod ?? 'fixed', low = st.hpRollLow ?? 'keep';
    $('dm-hp-method').value = m; $('dm-hp-low').value = low; $('dm-hp-low-label').hidden = m !== 'rolled';
    $('dm-hp-text').textContent = `${SETTING_TEXT.hpMethod[m]}${m === 'rolled' ? ` ${SETTING_TEXT.hpRollLow[low]}` : ''}`;
  };
  // Loading a map over the game in progress asks first: a second tap, which lapses after a few seconds.
  const btn = $('dm-stock-go');
  let timer = null;
  function disarm() { clearTimeout(timer); btn.classList.remove('sure'); btn.textContent = 'Start on this map'; $('dm-stock-ask').hidden = true; }
  btn.onclick = () => {
    const S = getState();
    if (!S || S.encounter) return;
    if (!btn.classList.contains('sure')) {
      btn.classList.add('sure'); btn.textContent = 'Tap again to load it';
      $('dm-stock-ask').hidden = false;
      $('dm-stock-ask').textContent = mapLoadAsk(stockMap($('dm-stock').value)?.name ?? 'this map');
      clearTimeout(timer); timer = setTimeout(disarm, 5000);
      return;
    }
    disarm();
    const a = loadStock($('dm-stock').value);
    if (a) { act(a); toast('The map was loaded.', true); }
  };
  return {
    // Called with each new state: show the table's pace to everyone, and let the DM change it.
    sync(S) {
      paint(S);
      // A setting chosen while the monsters play is still held: its control keeps the chosen value, and says so (#2012).
      showAll();
    },
    // #2016: a setting from a control app.js builds: held while the monsters' beats play, sent once the table is still. True when it was held.
    setting(key, value) { setting(key, value); return sender.has(key); },
    // Repaint the held values (app.js calls this after it has set its own controls from the table).
    showHeld: showAll,
    has: (key) => sender.has(key),
    // The engine refused what was sent (T.on.error says why to the person): the controls go back to the table's values, and what was held is let go.
    // True when it put them back (app.js then repaints the controls it builds).
    refused() { if (Date.now() - sentAt > 6000) return false; sentAt = 0; sender.drop(); paint(getState()); return true; },
    // A new table is opened: nothing is held for the old one.
    fresh() { sender.drop(); },
    lobbyChoice: () => {
      if ($('lobby-map').value !== OWN_MAP) return loadStock($('lobby-map').value);
      const w = ownMap();
      return w && !w.problem ? { type: 'loadMap', map: w.map } : null;
    },
    refreshOwn,
    // Why the chosen map cannot go (a hosted table has a size limit too), or ''. Asked before a game is started on it.
    lobbyProblem: (hosted, size) => {       // `size`: the heroes that will play; a hosted table begins with four (workshopMap's own default)
      if ($('lobby-map').value !== OWN_MAP) return '';
      const w = ownMap(size);
      if (!w) return 'Your map is no longer on this device. Choose another starting map.';
      return w.problem || (hosted && w.tooBig) ? ownMapNote(w) : '';
    },
    // The grid for a new game's valley: what the device remembers as the last choice (the lobby's buttons hold it),
    // and for a new game from the lobby, hexes if a stock map was chosen (the valley is only where that map is loaded).
    valleyGrid,
    lobbyGrid: () => ($('lobby-map').value === '' ? valleyGrid() : 'hex'),
  };
  function paint(S) {
    {
      const G = gridOf(S?.map);
      $('dm-map-grid').textContent = !S?.map ? '' : S.map.holding ? 'No battle map is on the table.' : `Now playing on ${S.map.name ?? 'a map'}, which is on ${G.word.many}.`;       // the holding map is the engine's own (map.js): it is never named
      $('dm-square').hidden = G.kind !== 'square';
      if (G.kind === 'square') SQUARE_RULES.forEach(rule);
      $('set-floors-each').textContent = `Each ${G.word.one} on its own`;
      const pace = S?.settings?.pace ?? 'wait', dm = isDM();
      $('dm-pace').value = pace;
      $('dm-conclusion').value = S?.settings?.conclusion ?? 'dm'; $('dm-xpshare').value = S?.settings?.xpShare ?? 'split';
      $('dm-conclusion-note').hidden = $('dm-conclusion').value !== 'auto';
      scoreRule(S); hpRule(S); outsideRule(S); askRule(S); declared(S);
      const sf = strikeFirstRule(S?.settings);
      const hr = handsRule(S?.settings); $('dm-hands').value = hr.value; $('dm-hands-text').textContent = hr.text;
      const lr = loadRule(S?.settings); $('dm-load').value = lr.value; $('dm-load-text').textContent = lr.text;
      for (const r of STEPPING) { const x = r.read(S?.settings); $(r.id).value = x.value; $(`${r.id}-text`).textContent = x.text; }
      $('dm-strike-first').value = sf.value; $('dm-strike-first-text').textContent = sf.text;
      $('pace-table').textContent = `The DM has set the table to: ${PACE_NAME[pace] ?? pace}. ${dm ? '' : 'Only the DM can change this.'}`;
      btn.disabled = !!S?.encounter;
      $('dm-stock-fight').hidden = !S?.encounter;
    }
  }
}
