// When a character has the experience for the next level, and who may take it (issue #672, docs/specs/player-screen.md Decision 8).
// The engine's `levelUp` is the DM's alone (engine/characters.js); this only says it where the player is looking (the rewards card and
// the sheet) and, when it cannot be tapped, says why in words on the page: a title shows nothing on a phone.
import { levelForXp } from './shared/rewards.js';
import { escStrict as esc } from './esc.js';
import { windowWords } from './spellpicks.js';


// The experience is there for a level more than the character has.
export const levelReady = (e) => e?.kind === 'pc' && typeof e.xp === 'number' && levelForXp(e.xp) > (e.level ?? 1);
// The level its experience reaches, never past 20.
export const levelNext = (e) => Math.min(20, (e.level ?? 1) + 1);

// Why this character cannot be levelled up by this person now, in words; '' when it can. `dm` is the DM, or solo.
export function levelUpWhy(S, e, { dm = false } = {}) {
  if (!e || e.kind !== 'pc') return 'Only a character levels up.';
  if (!dm) return 'Only the DM levels a character up at this table. Ask your DM.';
  if ((e.level ?? 1) >= 20) return `${e.name} is level 20, the highest there is.`;
  if (!e.sheet) return `${e.name} was typed in by hand and has no build sheet. Use Edit sheet to correct them, or add them again with Build from class.`;
  if ((S?.encounter?.order ?? []).some((o) => o.id === e.id)) return `${e.name} can't level up in the middle of a fight. It waits until the fight is over.`;
  return '';
}

// ---- Asking the DM (#1944, docs/specs/player-screen.md Decision 8) ----
// A player at a table cannot level a character up (the engine's `levelUp` is the DM's), so the words of why are followed by one button that sends
// the DM a private note with the existing `note` action: "Wren has 300 XP and is ready for level 2." The button then turns to "Asked. Your DM
// levels Wren up." It is kept in memory for the tab (a reload may ask again: the DM sees two notes, which does no harm), by character and level.
const asked = new Set();
export const askedFor = (e) => asked.has(levelKey(e));
// The note the DM is sent; the DM's tray (todo.js, `levelRequests`) reads it back by these words, so they change in both places or neither.
export const askText = (e) => `${e.name} has ${e.xp} XP and is ready for level ${levelNext(e)}.`;
// Whether this player may be offered the button: not the DM, a ready character, not in a fight (the DM does not level anyone then), and, when the
// caller says who is looking (`me`) and the character has an owner, only the owner's own.
export const canAsk = (S, e, { dm = false, me = null } = {}) => !dm && levelReady(e) && !(S?.encounter?.order ?? []).some((o) => o.id === e.id) && (me === null || !e.owner || e.owner === me);
const askedHtml = (e) => `<span class="lu-asked" role="status" tabindex="-1">Asked. Your DM levels ${esc(e.name)} up.</span>`;
const askBtn = (e) => `<button type="button" class="lu-ask" data-asklevel="${esc(e.id)}">Ask the DM to level up ${esc(e.name)}</button>`;

// #1911: where the reason is that only the DM levels up (`!dm`), the player gets the words and no faded button that does nothing and says nothing (a trap on a phone); #1944: the one
// live button there is asks the DM. It is not `lu-go` (that is the Level up button, which a player never has).
const goBtn = (S, e, why, id, { dm, me = null, label = 'Level up', aria = true }) => {
  if (why && !dm) return canAsk(S, e, { dm, me }) ? (askedFor(e) ? askedHtml(e) : askBtn(e)) : '';
  return `<button type="button" class="lu-go" data-levelup="${esc(e.id)}"${aria ? ` aria-label="Level up ${esc(e.name)}"` : ''}${why ? ` disabled aria-describedby="${esc(id)}"` : ''}>${label}</button>`;
};
// The reason stays as words on the page, until the player has asked.
const said = (e, why, dm) => !!why && !(!dm && askedFor(e));

// #2080: the rewards card, the sheet and the character card show other people's heroes too: there a player is offered the ask for the hero they play only, not one nobody plays.
const notMine = (e, dm, me) => !dm && me !== null && e.owner !== me;

// The line and the button. `tag` is a prefix for the ids of the reason, so two on one page do not share one.
export function levelUpHtml(S, e, { dm = false, tag = 'lu', me = null } = {}) {
  if (!levelReady(e)) return '';
  const why = levelUpWhy(S, e, { dm }), id = `${tag}-why-${e.id}`;
  return `<div class="lu" data-lu="${esc(e.id)}"><p class="lu-line">${esc(e.name)} can reach level ${levelNext(e)}.</p>`
    + (notMine(e, dm, me) ? '' : goBtn(S, e, why, id, { dm, me, label: `Level up ${esc(e.name)}`, aria: false }))
    + (said(e, why, dm) ? `<p class="lu-why" id="${esc(id)}">${esc(why)}</p>` : '') + '</div>';
}

// #2397: under a list of several heroes a player reads why once, not under each. '' for the DM, or when every one of them has been asked for.
export function levelWhyOnce(S, list, { dm = false } = {}) {
  const e = dm ? null : list.find((x) => levelReady(x) && !askedFor(x));
  return e ? `<p class="lu-why">${esc(levelUpWhy(S, e, { dm }))}</p>` : '';
}

// The same, smaller, for the character card at the bottom of the screen (actionpanel.js): one short line and a button of 44 px, or the
// reason in words. Nothing in a fight (the card is crowded then, and the sheet says it waits).
export const levelUpChip = (S, e, o = {}) => levelChip(S, e, o) + spellsLine(e, o);
// The window to change spells that a rest opened (docs/specs/spells-on-the-sheet.md, Decision 3): one line for the DM and the player who has the character; a tap goes to the list.
export function spellsLine(e, { dm = false, me = null } = {}) {
  const yours = me !== null && e.owner === me, words = (dm || yours) && !e.dead ? windowWords(e, yours) : '';
  return words ? `<button type="button" class="lu-spells" data-respell="${esc(e.id)}">${esc(words)}</button>` : '';
}
function levelChip(S, e, { dm = false, me = null } = {}) {
  if (!levelReady(e) || (S?.encounter?.order ?? []).some((o) => o.id === e.id)) return '';
  const why = levelUpWhy(S, e, { dm }), id = `chip-why-${e.id}`;
  return `<div class="lu lu-chip"><span class="lu-line">Level ${levelNext(e)} is ready</span>`
    + (notMine(e, dm, me) ? '' : goBtn(S, e, why, id, { dm, me }))
    + (said(e, why, dm) ? `<span class="lu-why" id="${esc(id)}">${esc(why)}</span>` : '') + '</div>';
}

// ---- The level card (#1250): a card that stays until used or dismissed, wherever the XP came from ----
// Who is ready and may be told of it: for the DM (and solo) any party character, for a player only their own. Not in a fight (the sheet says it waits).
// `dismissed` is a Set of keys from `levelKey`; a key names the character and the level, so the next level asks again.
export const levelKey = (e) => `${e.id}:${levelNext(e)}`;
export function levelWho(S, { dm = false, userId = null, dismissed = new Set() } = {}) {
  const inFight = new Set((S?.encounter?.order ?? []).map((o) => o.id));
  return Object.values(S?.entities ?? {}).filter((e) => e.kind === 'pc' && !e.dead && levelReady(e) && !inFight.has(e.id) && !dismissed.has(levelKey(e))
    && (dm ? e.side === 'party' || e.owner === userId : e.owner === userId));
}
export function levelCardHtml(S, list, { dm = false, me = null } = {}) {
  return `<div class="lc-head"><b>${list.length === 1 ? 'Ready to level up' : `${list.length} ready to level up`}</b><button type="button" class="lc-x" data-lc="close" aria-label="Dismiss">&times;</button></div>`
    + list.map((e) => { const why = levelUpWhy(S, e, { dm }), id = `lc-why-${e.id}`;
      return `<div class="lc-row"><span class="lu-line">${esc(e.name)}: level ${levelNext(e)}</span>`
        + goBtn(S, e, why, id, { dm, me })
        + (said(e, why, dm) ? `<span class="lu-why" id="${esc(id)}">${esc(why)}</span>` : '') + '</div>'; }).join('');
}

// Where the card stands (#2392). Laid over the top of the screen it covered "Travel on", the road scene's buttons and the atlas's, so while either shows it is a part of that screen,
// under its head, and lies over nothing. -> [parent, the node it goes before]
export function cardHome(doc) {
  const atlas = doc.getElementById('atlas'), scene = doc.getElementById('scene'), strip = doc.getElementById('sc-journey');
  if (atlas && !atlas.hidden) return [atlas, atlas.querySelector('.at-main')];
  if (scene && !scene.hidden && strip && !strip.hidden) return [strip.parentElement, strip.nextElementSibling];
  return [doc.body, null];
}

// The card. It gives way to the drawer and menus the way the host card does (CSS, and a class check here so a screen reader loses it too).
export function initLevelCard({ state, isDM, userId, levelUp }) {
  const box = document.createElement('div'); box.id = 'level-card'; box.className = 'level-card'; box.hidden = true; box.setAttribute('role', 'region'); box.setAttribute('aria-label', 'Level up');
  document.body.append(box);
  const dismissed = new Set(); let sig = '';
  const covered = () => /\b(drawer-open|drawer-modal|rp-open|cc-open|editing)\b/.test(document.body.className) || document.getElementById('qb')?.hidden === false;
  const paint = () => {
    const S = state(), list = S ? levelWho(S, { dm: isDM(), userId: userId(), dismissed }) : [];
    const html = list.length ? levelCardHtml(S, list, { dm: isDM(), me: userId() }) : '';
    box.hidden = !list.length || covered();
    if (html !== sig) { sig = html; box.innerHTML = html; }
    const [home, before] = cardHome(document);
    if (box.parentElement !== home) { home.insertBefore(box, before); box.classList.toggle('lc-inline', home !== document.body); }
  };
  box.addEventListener('click', (ev) => {
    const b = ev.target.closest('button'); if (!b || b.disabled) return;
    if (b.dataset.lc === 'close') { for (const e of levelWho(state(), { dm: isDM(), userId: userId(), dismissed })) dismissed.add(levelKey(e)); paint(); }
    else if (b.dataset.levelup) levelUp(b.dataset.levelup);
  });
  // A menu or drawer opening or closing changes the body's class: the card follows it.
  new MutationObserver(paint).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  // So does the atlas or the road scene coming or going: the card moves in or out of it.
  new MutationObserver((all) => { if (all.some((m) => ['atlas', 'scene', 'sc-journey'].includes(m.target.id))) paint(); }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  return { sync: paint, reset() { dismissed.clear(); sig = ''; box.hidden = true; box.textContent = ''; } };
}

// ---- The button's tap (#1944) ----
// The pages that draw `askBtn` (the rewards card, the sheet, the character card, the level card) are not given the table's `act`, so the tap is heard here, once, for the whole
// document, and sent through the page's own programmatic `act` (`window.hextable.act`: the beats finish first, then it is sent; a lost link says so and sends nothing).
// -> whether the note was sent. The button and its reason are replaced where they stand, so the player sees "Asked." at once; the next draw reads `asked`.
export function ask(id, hx = globalThis.hextable) {
  const e = hx?.state?.entities?.[id];
  if (!e || !levelReady(e) || askedFor(e)) return false;
  hx.act({ type: 'note', to: 'dm', text: askText(e) });
  if (hx.link?.known && hx.link.state === 'lost') return false;          // not sent: `act` has said so; the button stays
  asked.add(levelKey(e));
  return true;
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('click', (ev) => {
    const b = ev.target?.closest?.('[data-asklevel]');
    if (!b || b.disabled || !ask(b.dataset.asklevel)) return;
    const e = globalThis.hextable?.state?.entities?.[b.dataset.asklevel];
    let mine = null;
    for (const x of document.querySelectorAll(`[data-asklevel="${CSS.escape(b.dataset.asklevel)}"]`)) {
      const box = x.parentElement, t = document.createElement('template');
      t.innerHTML = askedHtml(e); const now = t.content.firstChild;
      if (x === b) mine = now;
      x.replaceWith(now);
      box?.querySelector('.lu-why')?.remove();
    }
    mine?.focus({ preventScroll: true });          // the tapped button is gone: a keyboard stays where it was
  });
}
