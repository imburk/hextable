// Setup (docs/specs/table-ui.md, Decisions 2 and 7; docs/specs/one-token-menu.md, Decision 4d round 4: one page of seven sections, in
// index.html: Display and controls, Dice, The menu, Characters and packs, The table's rules, Help and about, Leave the table).
// Two kinds of thing live here and they are kept apart:
//   client preferences, which change this device's screen and are kept in localStorage (`hextable.*`, through `prefs`);
//   the table's rules, which the DM alone changes with the `setting` action, shown here in plain words and read only.
// Nothing here sends an action.
import { THEMES, LOOK, lookLocked } from './themes.js';
import { PRESETS, presetId, presetOf, keyList } from './keys.js';
import { esc } from './esc.js';
import { SIZES, MARGINS } from './uiscale.js';
import { asksEnd, END_ASK_PREF } from './firststeps.js';

const $ = (id) => document.getElementById(id);
export const WALK_FIRST_PREF = 'hextable.walkFirst';       // #2455: this device's choice, on unless it says false (walkfirst.js)

const SIGHT = { rooms: 'players are sent everything in a room they have revealed', los: 'players are sent only what the party can see', light: 'players are sent what the party can see, given light and senses' };
const VERTICAL = { max: 'the longer of across and up counts (a diagonal counts once)', sum: 'across plus up', true: 'a straight line' };
const PASSIVE = { off: 'only a Search finds hidden things', traps: 'passive Perception finds traps', all: 'passive Perception finds everything hidden' };
const REWARDS = { dm: 'the DM settles them before the players see them', auto: 'shown to the players at once', off: 'none are given' };
const SHARE = { split: 'divided equally among those who took part and are alive', full: 'each gets the whole amount' };
const on = (v) => v !== 'off' && v !== false;
const OUTSIDE = { players: 'Own dice: players may roll their own and enter what they show. Entered rolls are marked in the log.', everyone: 'Own dice: players, and the DM for their creatures, may roll their own and enter what they show. Entered rolls are marked in the log.' };

// The table's rules as plain lines, from `settings` (what the engine sends everyone). Absent means the default. The pace is
// said above them, by tablecontrols.js (#pace-table).
export function rulesLines(settings = {}) {
  return [
    `Dice: ${(settings.diceThrow ?? 'auto') === 'throw' ? 'thrown by whoever acts' : 'rolled as soon as someone acts'}.`,
    `Sight: ${SIGHT[settings.sight ?? 'rooms'] ?? settings.sight}.`,
    ...(OUTSIDE[settings.outsideDice] ? [OUTSIDE[settings.outsideDice]] : []),       // outside dice: said only where it is on
    ...(settings.moreHeroes === 'on' ? ['Players may play more than one hero: take another from the menu.'] : []),
    `Questions to a player (reactions, choices after a roll), at a table on a server: ${settings.askWait === 0 ? 'no time limit' : `${settings.askWait ?? 60} seconds, then nothing is used`}.`,
    `Nights outdoors, on maps that follow the hour: ${settings.night === 'moon' ? 'dim, by the moon' : 'dark'}.`,
    `An unseen creature's turn: ${(settings.unseenTurns ?? 'say') === 'quiet' ? 'nothing is said' : 'the table says something moves unseen'}.`,
    `Foes' health bars for players: ${(settings.foeHealth ?? 'rough') === 'hidden' ? 'none' : 'rough (full, half with a notch, empty)'}. The DM sees exact bars.`,
    `A fight starts when the party comes within ${settings.engageRange ?? 10} ft of enemies: ${on(settings.autoEngage ?? true) ? 'yes' : 'no, the DM calls it'}.`,
    `Noticing hidden things in passing: ${PASSIVE[settings.passiveFind ?? 'off'] ?? settings.passiveFind}.`,
    `Distance when one creature is higher than another: ${VERTICAL[settings.vertical ?? 'max'] ?? settings.vertical}.`,
    `Cover from walls and objects: ${on(settings.cover ?? 'on') ? 'on' : 'off'}. Creatures give cover: ${on(settings.creatureCover ?? 'on') ? 'yes' : 'no'}.`,
    `Rewards after a won fight: ${REWARDS[settings.conclusion ?? 'dm'] ?? settings.conclusion}. XP: ${SHARE[settings.xpShare ?? 'split'] ?? settings.xpShare}.`,
    `Climbing faces too high to step up: ${on(settings.climbing ?? 'on') ? 'allowed' : "only with a Climb Speed of one's own (a Climber's Kit still climbs out of a pit)"}.`,
  ];
}

// ctx: { bars() (redraw the health bars), prefs, themeId(), setTheme(id), look(key, value), dice, repace(), drawer, state(), isDM() }
export function initSettings(ctx) {
  const { prefs, drawer } = ctx;
  $('set-theme').innerHTML = Object.entries(THEMES).map(([id, t]) => `<option value="${esc(id)}">${esc(t.name)}</option>`).join('');
  $('set-theme').value = ctx.themeId();
  $('set-theme').onchange = (ev) => ctx.setTheme(ev.target.value);

  // Floors, cut-away and caves: stored, and an address parameter for one visit still wins (then the control says so and is off).
  const locked = lookLocked();
  $('set-floors').value = LOOK.floors; $('set-cutaway').checked = LOOK.cutaway; $('set-caves').checked = LOOK.caves;
  $('set-floors').disabled = locked.floors; $('set-cutaway').disabled = locked.cutaway; $('set-caves').disabled = locked.caves;
  const held = Object.entries({ floors: '?hex', cutaway: '?nocut', caves: '?nocave' }).filter(([k]) => locked[k]).map(([, a]) => a);
  $('set-look-note').hidden = !held.length;
  if (held.length) $('set-look-note').textContent = `The address of this page sets ${held.join(' and ')} for this visit, so that control is off.`;
  $('set-floors').onchange = (ev) => { prefs.set('hextable.floors', ev.target.value); ctx.look('floors', ev.target.value); };
  $('set-cutaway').onchange = (ev) => { prefs.set('hextable.cutaway', ev.target.checked); ctx.look('cutaway', ev.target.checked); };
  $('set-caves').onchange = (ev) => { prefs.set('hextable.caves', ev.target.checked); ctx.look('caves', ev.target.checked); };

  // Size of text and panels and the edge margin (uiscale.js, #1848): this device's choice, kept in `hextable.uiSize` and `hextable.uiMargin`; nothing is sent to the table.
  // A screen under 600 px offers Normal and Large only. The label of a stored TV size on such a screen says what it is using for now.
  if (ctx.ui) {
    const ui = ctx.ui, uw = document.createElement('div');
    uw.innerHTML = '<label class="assign">Size of text and panels <select id="set-ui-size"></select></label><p class="note" id="set-ui-note"></p>'
      + `<label class="assign">Edge margin <select id="set-ui-margin">${MARGINS.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')}</select></label>`
      + '<p class="note">For a TV that cuts the picture off: the buttons, bars and panels keep this far from each edge of the screen.</p>';
    $('set-look-note').before(...uw.children);
    const paintUi = () => {
      const offered = ui.sizes(), saved = ui.saved();
      $('set-ui-size').innerHTML = offered.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
      $('set-ui-size').value = ui.id; $('set-ui-margin').value = saved.margin;
      $('set-ui-note').textContent = offered.length < SIZES.length
        ? 'A screen this narrow offers Normal and Large only: a bigger size would leave no room on it.'
        : 'Larger text, buttons and panels for a screen across the room. The map is drawn as it was. Normal is the page as it always was.';
    };
    $('set-ui-size').onchange = (ev) => ui.setSize(ev.target.value);
    $('set-ui-margin').onchange = (ev) => ui.setMargin(ev.target.value);
    window.addEventListener('hextable-ui', paintUi); paintUi();
  }

  // Health bars over creatures (docs/specs/one-token-menu.md, Decision 7a): this device's own choice; the table's rule for foes is the DM's.
  { const saved = prefs.get('hextable.bars'); $('set-bars').value = ['always', 'fight', 'never'].includes(saved) ? saved : 'always'; }
  $('set-bars').onchange = (ev) => { prefs.set('hextable.bars', ev.target.value); ctx.bars?.(); };

  // Shadows (docs/specs/renderer.md, R15): it has no place in index.html, so the control is made here. The
  // renderer hears of a change by the page event `hextable-shadows`; it reads the stored preference itself when it starts.
  const shadowSet = (() => { try { return new URLSearchParams(location.search).get('shadows'); } catch { return null; } })();
  const sw = document.createElement('div');
  sw.innerHTML = '<label class="assign">Shadows <select id="set-shadows"><option value="auto">Automatic</option><option value="on">On</option><option value="off">Off</option></select></label>'
    + '<p class="note" id="set-shadows-note"></p>';
  $('set-look-note').before(...sw.children);
  const shadows = $('set-shadows'), saved = prefs.get('hextable.shadows');
  shadows.value = ['auto', 'on', 'off'].includes(saved) ? saved : 'auto';
  shadows.disabled = ['auto', 'on', 'off'].includes(shadowSet);
  $('set-shadows-note').textContent = shadows.disabled
    ? 'The address of this page sets the shadows for this visit, so that control is off.'
    : 'Real shadows are drawn by the 3D view. Automatic draws them on a computer or tablet and, on a phone, only once the screen shows it has room; it drops them first if the screen falls behind. On keeps them whatever happens.';
  shadows.onchange = (ev) => { prefs.set('hextable.shadows', ev.target.value); window.dispatchEvent(new CustomEvent('hextable-shadows', { detail: ev.target.value })); };

  // Models (docs/specs/model-packs.md, Decision 2): the creatures drawn with 3D models, this device's choice; it takes effect at once, with no reload. The address `?models=` for
  // one visit still wins (then the control says so and is off). The renderer hears by the page event `hextable-models` and reads the stored preference itself when it starts.
  const modelsAddr = (() => { try { return new URLSearchParams(location.search).get('models'); } catch { return null; } })();
  const mw = document.createElement('div');
  mw.innerHTML = '<label class="assign">Models <select id="set-models"><option value="on">On</option><option value="off">Off</option></select></label>'
    + '<p class="note" id="set-models-note"></p>';
  $('set-look-note').before(...mw.children);
  const models = $('set-models');
  models.value = prefs.get('hextable.models') === 'off' ? 'off' : 'on';
  models.disabled = modelsAddr === 'on' || modelsAddr === 'off';
  if (models.disabled) models.value = modelsAddr;
  $('set-models-note').textContent = models.disabled
    ? 'The address of this page sets the models for this visit, so that control is off.'
    : 'Creatures are drawn with 3D models where the theme or the table\'s own model pack has one, and as pawns otherwise. Off draws every creature as a pawn, which is lighter for a slow phone. At most 12 creatures on a phone and 40 elsewhere are drawn with models, the nearest first.';
  models.onchange = (ev) => { prefs.set('hextable.models', ev.target.value); window.dispatchEvent(new CustomEvent('hextable-models', { detail: ev.target.value })); };

  // Moving scenery (docs/specs/buildings-look.md, Decision 3, B6): the sea's waves, its foam and the drifting clouds of a map's backdrop. Automatic moves them unless the screen has fallen
  // to its lowest quality step or the device asks for reduced motion; Off draws the scenery still, and a still table is not drawn again until something changes. The address
  // `?scenery=` for one visit still wins. The renderer hears by the page event `hextable-scenery` and reads the stored preference itself when it starts.
  const sceneryAddr = (() => { try { return new URLSearchParams(location.search).get('scenery'); } catch { return null; } })();
  const scw = document.createElement('div');
  scw.innerHTML = '<label class="assign">Moving scenery <select id="set-scenery"><option value="auto">Automatic</option><option value="on">On</option><option value="off">Off</option></select></label>'
    + '<p class="note" id="set-scenery-note"></p>';
  $('set-look-note').before(...scw.children);
  const scenery = $('set-scenery'), scSaved = prefs.get('hextable.scenery');
  scenery.value = ['auto', 'on', 'off'].includes(scSaved) ? scSaved : 'auto';
  scenery.disabled = ['auto', 'on', 'off'].includes(sceneryAddr);
  if (scenery.disabled) scenery.value = sceneryAddr;
  $('set-scenery-note').textContent = scenery.disabled
    ? 'The address of this page sets the moving scenery for this visit, so that control is off.'
    : 'Where a map has a sea or clouds round it, they move. Automatic stops them if the screen falls behind or the device asks for less motion; Off keeps them still, which saves a phone\'s battery.';
  scenery.onchange = (ev) => { prefs.set('hextable.scenery', ev.target.value); window.dispatchEvent(new CustomEvent('hextable-scenery', { detail: ev.target.value })); };

  // The edge of a fight (docs/specs/renderer.md, arena-edge notes): hexes and squares. 'dim' is the lighting change alone.
  const ae = document.createElement('div');
  ae.innerHTML = '<label class="assign">Edge of a fight <select id="set-arena-edge"><option value="dim">Dimmed surroundings only</option><option value="edge">Dimmed, with a glowing edge</option></select></label>'
    + '<p class="note">While a fight runs, everything outside its arena is dimmed. The edge can also glow. Either way the arena flashes where a move out of it was refused.</p>';
  $('set-look-note').before(...ae.children);
  $('set-arena-edge').value = LOOK.arenaEdge;
  $('set-arena-edge').onchange = (ev) => { prefs.set('hextable.arenaEdge', ev.target.value); ctx.look('arenaEdge', ev.target.value); };

  // The menu: where the token sits, whether menus slide or just appear (reduced motion always means appear), which side a wide
  // screen's columns come from.
  $('set-token').value = drawer.token; $('set-token').onchange = (ev) => drawer.setToken(ev.target.value);
  $('set-motion').value = drawer.motion; $('set-motion').onchange = (ev) => drawer.setMotion(ev.target.value);
  // The words under the symbols of the arc and the strip (Decision 4c): after 3 seconds on the arc, or always (then the strip shows them too).
  $('set-labels').value = drawer.labels; $('set-labels').onchange = (ev) => drawer.setLabels(ev.target.value);
  $('set-side').value = drawer.side; $('set-side').onchange = (ev) => drawer.setSide(ev.target.value);
  // The fan of symbols round the die (docs/specs/menu.md, "Decided for the owner", 1): off unless this device turns it on; drawer.js keeps it (`hextable.dieFan`).
  $('set-die-fan').checked = drawer.fan; $('set-die-fan').onchange = (ev) => drawer.setFan(ev.target.checked);
  // The camera buttons on the map (docs/specs/one-token-menu.md question 8): off by default; the map turns and zooms by touch, keys and wheel.
  const camOn = prefs.get('hextable.camButtons') === true;
  document.body.dataset.cam = camOn ? 'on' : 'off'; $('set-cam').checked = camOn;
  $('set-cam').onchange = (ev) => { prefs.set('hextable.camButtons', ev.target.checked); document.body.dataset.cam = ev.target.checked ? 'on' : 'off'; };

  // The turn timer (waiting.js, #1819): on by default; off hides it on this device only. Nothing is sent to the table.
  $('set-turntimer').checked = prefs.get('hextable.turnTimer') !== false;
  $('set-turntimer').onchange = (ev) => prefs.set('hextable.turnTimer', ev.target.checked);

  // #2109: End turn asks once before a turn with an Action left and a foe in reach ends (firststeps.js). On unless this device turns it off.
  $('set-askend').checked = asksEnd(prefs);
  $('set-askend').onchange = (ev) => prefs.set(END_ASK_PREF, ev.target.checked);

  // #2020 (turn-from-sheet.md, Decision 3): my sheet opens by itself when a turn I run starts (app.js `turnStarts`). Off by default: on a phone it covers the map.
  $('set-turnsheet').checked = prefs.get('hextable.sheetOnTurn') === true;
  $('set-turnsheet').onchange = (ev) => prefs.set('hextable.sheetOnTurn', ev.target.checked);

  // #2345: the DM's wide screen opens Turns by itself at a fight's start (app.js `turnsByItself`). On unless this device turns it off.
  $('set-walkfirst').checked = prefs.get(WALK_FIRST_PREF) !== false;
  $('set-walkfirst').onchange = (ev) => prefs.set(WALK_FIRST_PREF, ev.target.checked);
  $('set-turnorder').checked = prefs.get('hextable.turnsOnFight') !== false;
  $('set-turnorder').onchange = (ev) => prefs.set('hextable.turnsOnFight', ev.target.checked);

  // The keys (docs/specs/keyboard.md): a preset for this device, and the list of what each key does. Nothing is sent to the table.
  const kd = document.createElement('div');
  kd.innerHTML = `<label class="assign">Keys <select id="set-keys">${Object.entries(PRESETS).map(([id, p]) => `<option value="${esc(id)}">${esc(p.name)}</option>`).join('')}</select></label>`
    + '<p class="note">W A S D or the arrows walk the selected character; hold Shift to look around; Space returns the view. Keys need a keyboard; the choice stays on this device.</p>'
    + '<div class="row"><button type="button" id="set-keys-show" aria-expanded="false" aria-controls="set-keys-list">Show keys</button></div><dl id="set-keys-list" class="keys-list" hidden></dl>';
  $('set-keys-at').append(...kd.children);
  const ksel = $('set-keys'), klist = $('set-keys-list'), kshow = $('set-keys-show');
  const paintKeys = () => { klist.innerHTML = keyList(presetOf(ksel.value)).map((k) => `<dt>${esc(k.words)}</dt><dd>${k.keys.map((x) => `<kbd>${esc(x)}</kbd>`).join(' ')}</dd>`).join(''); };
  ksel.value = presetId(prefs.get('hextable.keys'));
  ksel.onchange = (ev) => { prefs.set('hextable.keys', ev.target.value); paintKeys(); };
  kshow.onclick = () => { const open = klist.hidden; klist.hidden = !open; kshow.setAttribute('aria-expanded', String(open)); kshow.textContent = open ? 'Hide keys' : 'Show keys'; if (open) paintKeys(); };

  // This device's dice and animation.
  $('dice-show').value = ctx.dice.show; $('dice-show').onchange = (ev) => { ctx.dice.show = ev.target.value; };
  $('dice-auto-mine').checked = prefs.get('hextable.diceAutoMine') === true;
  $('dice-auto-mine').onchange = (ev) => prefs.set('hextable.diceAutoMine', ev.target.checked);
  $('pace-pick').value = prefs.get('hextable.pace') ?? '';
  $('pace-pick').onchange = (ev) => { prefs.set('hextable.pace', ev.target.value || null); ctx.repace(); };
  $('dm-dice-monsters').checked = prefs.get('hextable.diceMonsters') !== false;
  $('dm-dice-monsters').onchange = (ev) => prefs.set('hextable.diceMonsters', ev.target.checked);

  // The table's rules: the DM gets a link to where each is changed.
  $('set-rules').addEventListener('click', (ev) => { if (ev.target.closest('[data-dm]')) drawer.open('dm/rules'); });
  // Help and feedback is its own panel; its button here is feedback.js's own (`#fb-btn`).
  let last = '';
  return {
    sync(S) {
      const dm = ctx.isDM();
      $('set-dm-box').hidden = !dm;
      $('set-table-box').hidden = !S;
      // Characters and packs: the DM's tools for them are screens of DM tools; a player has their own character and asks the DM for the rest.
      $('set-sec-chars').hidden = !S; $('set-chars-dm').hidden = !dm; $('set-chars-pl').hidden = dm;
      $('set-chars-note').textContent = dm ? 'Who plays whom, adding a character, levelling up and the packs this table uses are DM tools.' : 'Your character\'s page has its sheet. Adding a character, levelling up and the table\'s packs are the DM\'s: ask the DM.';
      $('set-token').value = drawer.token; $('set-motion').value = drawer.motion; $('set-labels').value = drawer.labels; $('set-side').value = drawer.side; $('set-die-fan').checked = drawer.fan; $('set-theme').value = ctx.themeId();
      if (!S) return;
      const lines = rulesLines(S.settings), sig = JSON.stringify([lines, dm]);
      if (sig === last) return;
      last = sig;
      $('set-rules').innerHTML = lines.map((l) => `<li>${esc(l)}${dm ? '<button type="button" class="link" data-dm>Change</button>' : ''}</li>`).join('');
    },
  };
}
