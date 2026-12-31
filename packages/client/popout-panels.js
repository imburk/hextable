// The panels a pop-out window can hold (#626, docs/specs/popout-windows.md). A panel is `mount(host, ctx)` -> { update(view, ui), destroy() }: it reads only the view
// ({ you, state }, the owner's own) and `ui`, and acts only through `ctx` ({ send(action) -> Promise<answer>, focus(what, sheet), note(words), older(fight) }). `log(model)`,
// `throws(groups)` and `past(groups)` are what the owner sends the log and the dice besides.
import { createTracker, shownName } from './tracker.js';
import { initLogView, lineHTML } from './logview.js';
import { createDice } from './dice.js';
import { outsideOn } from './dicein.js';
import { escStrict as esc } from './esc.js';
import { drawSheet } from './sheetpage.js';
import { sheetSpells } from './spellpicks.js';
import { levelUpHtml, askText } from './levelup.js';
import { initSpellCards } from './spellcard.js';
import { classTitle } from './buildsheet.js';
import { clockText } from './shared/engine.js';
import { THEMES } from './themes.js';
import { loadPack, overlayOf, install, uninstall } from './shared/content/registry.js';

export { THEMES };

// The table's homebrew, so a homebrew creature or spell shows by name. The documents are the ones the owner holds; a characters' one comes as `{ guest: true, doc }`.
let overlay = null, held = '';
export function installPacks(docs) {
  const key = JSON.stringify(docs ?? []);
  if (key === held) return;
  held = key;
  try {
    if (overlay) uninstall(overlay);
    overlay = null;
    if (docs?.length) { const next = overlayOf(docs.map((d) => (d?.guest ? loadPack(d.doc, { guest: true }).pack ?? d.doc : d))); install(next); overlay = next; }
  } catch (err) { console.warn(`pop-out: the table's packs were not used: ${err.message}`); }
}

const SKIP_ASK_MS = 6000;       // as the main window's (app.js): another player's turn is skipped at the second tap

// The turn order: the tracker itself (tracker.js), so the rows are the main window's rows. No row of it needs the map: a tap on a name or on Sheet is shown in the
// main window (`focus`), everything else is an action.
export function mountTurns(root, ctx) {
  let view = null, ui = {}, skipAsk = null, timer = null;
  const set = (list) => new Set(Array.isArray(list) ? list : []);
  let replies = 0;       // the main window's answers to what was sent: the tracker waits for one before the next (tracker.js, sendTicked)
  const send = (action) => { const r = ctx.send(action); if (r?.then) r.then(() => replies++, () => replies++); else replies++; return true; };
  const skipAsked = () => (skipAsk && Date.now() - skipAsk.at < SKIP_ASK_MS ? skipAsk.id : null);
  const tracker = createTracker({
    root, state: () => view?.state, isDM: () => view?.you.role === 'dm', mine: (e) => set(ui.mine).has(e?.id), act: send, toast: ctx.note, replies: () => replies,
    link: (e) => ui.link?.[e.id] ?? null, lost: () => set(ui.lost), skipAsked,
    pick: (id) => ctx.focus(id), openSheet: (id) => ctx.focus(id, true),
    skip: (id) => {
      if (set(ui.others).has(id) && skipAsked() !== id) { skipAsk = { id, at: Date.now() }; clearTimeout(timer); timer = setTimeout(() => tracker.render(), SKIP_ASK_MS + 50); tracker.render(); return; }
      skipAsk = null; send({ type: 'endTurn', actor: id, skip: true });
    },
  });
  root.classList.add('edit');       // the DM's controls stay out however narrow the window is: a phone folds them behind Edit, a pop-out is a desk's
  return {
    update(v, u) { view = v; ui = u ?? {}; tracker.render(); },
    destroy() { clearTimeout(timer); root.replaceChildren?.(); },
  };
}

// What a panel may keep of its own (the log's filter, the dice's setting): this window's memory only. A pop-out writes nothing to storage but its size.
const memory = () => { const kept = new Map(); return { get: (k) => kept.get(k), set: (k, v) => kept.set(k, v) }; };

// The log: logview.js itself, over the lines the owner wrote (`log`), so the rows and the grouping by fight are the main window's.
export function mountLog(root, ctx) {
  let view = null;
  root.innerHTML = '<p id="log-clock" class="note" hidden></p><ol id="log-list"></ol>';
  const clock = root.querySelector('#log-clock');
  const log = initLogView({
    root, list: root.querySelector('#log-list'), prefs: memory(), isDM: () => view?.you.role === 'dm', clockText, line: lineHTML,
    nameOf: (id) => (view?.state.entities?.[id] ? shownName(view.state, view.state.entities[id]) : 'Someone'),
    outside: () => outsideOn(view?.state.settings), ask: (fight) => ctx.older(fight),
  });
  return {
    update(v) {
      view = v;
      const t = Number.isFinite(v.state.clock) ? `It is ${clockText(v.state.clock)}.` : '';
      clock.hidden = !t; clock.textContent = t;
      log.render();
    },
    log: (model) => log.load(model),
    destroy() { root.replaceChildren?.(); },
  };
}

const ROLLS = 30;       // the throws listed under the dice
// The dice: each throw the owner sends, thrown here with dice.js, then written in the list below (not before, so the list does not give the roll away). A window
// that is not being looked at draws no frames, so there the roll is only written. `ctx.dice` is a test's stand-in for dice.js.
export function mountDice(root, ctx) {
  const doc = ctx.document ?? globalThis.document;
  root.innerHTML = '<canvas id="dice" aria-hidden="true" hidden></canvas><p class="note" id="dice-none">The table\u2019s rolls show here.</p><ol id="dice-list" aria-live="polite"></ol>';
  const q = (id) => root.querySelector(`#${id}`);
  const dice = (ctx.dice ?? createDice)(q('dice'), memory());
  const rows = [];
  const row = (g) => `<li><strong>${esc(g.label ?? 'The dice')}</strong><span>${esc(g.sub ?? '')}${g.out ? ` \u00b7 ${esc(g.out)}` : ''}</span><span class="dgs">${(g.dice ?? []).slice(0, 12).map((d) => `<span class="dg${d.drop ? ' drop' : ''}${d.neg ? ' neg' : ''}" data-s="${Number(d.sides)}">${Number(d.value)}</span>`).join('')}</span></li>`;
  const show = () => { q('dice-none').hidden = !!rows.length; q('dice-list').innerHTML = rows.join(''); };
  let era = 0;       // the list was given whole since: a throw still in the air is in it, or belongs to a game left
  const write = (groups, then = era) => {
    if (then !== era) return;
    rows.unshift(...groups.map(row).reverse()); rows.length = Math.min(rows.length, ROLLS);
    show();
  };
  const skip = () => { if (doc?.hidden) dice.skip(); };
  doc?.addEventListener?.('visibilitychange', skip);
  return {
    update(v, u) { dice.show = u?.reducedMotion ? 'quick' : 'full'; },
    throws(groups) {
      if (!Array.isArray(groups) || !groups.length) return Promise.resolve();
      if (doc?.hidden) { write(groups); return Promise.resolve(); }
      const then = era;
      return dice.play(groups.map((g) => ({ ...g }))).then(() => write(groups, then));
    },
    // The rolls made before this window opened (#2299): the owner's list, written and not thrown. It takes the place of what was listed.
    past(groups) {
      if (!Array.isArray(groups)) return;
      era++; rows.length = 0;
      write(groups.filter((g) => g && typeof g === 'object'));
    },
    destroy() { doc?.removeEventListener?.('visibilitychange', skip); dice.skip(); root.replaceChildren?.(); },
  };
}

// The sheet: sheetpage.js itself, the page the main window draws, for the creature selected there, or one kept with Pin. What needs the map (attacks, casting, forms,
// levelling up, a homebrew reading) is done on the map window. `ctx.draw` is a test's stand-in for sheetpage.js.
export function mountSheet(root, ctx) {
  let view = null, ui = {}, pinned = null, shown = null, names = '';
  root.innerHTML = '<div class="row"><select id="sheet-who" aria-label="Whose sheet"></select><button type="button" id="sheet-pin" aria-pressed="false">Pin</button></div>'
    + '<h2 id="sheet-name"></h2><p class="note" id="sheet-sub"></p><div id="sheet-body"></div>'
    + '<p class="note" id="sheet-map">Attacks and spells are made on the map: <button type="button" id="sheet-aim">Aim on the map window</button></p>';
  const q = (id) => root.querySelector(`#${id}`);
  // A tick or a select the table refused goes back to what the state says: the page is drawn again.
  const send = (action) => { ctx.send(action)?.then((a) => { if (a && !a.ok) render(); }); return true; };
  const spells = sheetSpells({ act: send });
  if (!ctx.draw) initSpellCards();
  const mine = (e) => (ui.mine ?? []).includes(e?.id);
  const onMap = () => { if (shown) ctx.focus(shown, true); };
  function render() {
    if (!view) return;
    const S = view.state, dm = view.you.role === 'dm';
    const choices = Object.values(S.entities ?? {}).filter((e) => e.abil && (mine(e) && (e.side === 'party' || e.id === ui.selId) || e.id === ui.selId || e.id === pinned));
    if (pinned && !S.entities?.[pinned]) pinned = null;
    const e = S.entities?.[pinned ?? ui.selId] ?? null, full = e?.abil ? e : null;
    shown = full?.id ?? null;
    const list = choices.map((x) => `<option value="${esc(x.id)}">${esc(shownName(S, x))}</option>`).join('');
    if (list !== names) q('sheet-who').innerHTML = names = list;
    q('sheet-who').value = shown ?? '';
    q('sheet-pin').setAttribute('aria-pressed', String(!!pinned));
    q('sheet-pin').textContent = pinned ? 'Pinned' : 'Pin';
    q('sheet-name').textContent = full ? shownName(S, full) : '';
    q('sheet-sub').textContent = full?.kind === 'pc' ? `Level ${full.level} ${classTitle(full)}` : '';
    q('sheet-map').hidden = !full || !mine(full);
    ctx.title?.(full ? `Sheet, ${shownName(S, full)}` : 'Sheet');
    if (!full) { q('sheet-body').innerHTML = '<p class="note">Select one of the characters to see its sheet.</p>'; return; }
    spells.sync(S);
    (ctx.draw ?? drawSheet)(q('sheet-body'), full, {
      S, dm, solo: !!ui.solo, mine, act: send, dry: () => '', spells, chron: () => [],
      levelUp: levelUpHtml(S, full, { dm, tag: 'sheet', me: view.you.userId ?? null }), onLevelUp: onMap,
      banner: () => '', bindBanner: (root) => { for (const b of root.querySelectorAll?.('[data-feat-use], [data-meta-open]') ?? []) b.onclick = onMap; }, isHomebrew: () => false, packOf: () => null, reading: onMap, refresh: () => send({ type: 'refresh', actor: full.id }),
    });
    // A player's "Ask the DM to level up": levelup.js's own tap sends through the game's page, which is not here, so the note goes by the owner.
    for (const b of q('sheet-body').querySelectorAll?.('[data-asklevel]') ?? []) b.onclick = (ev) => { ev.stopPropagation(); b.disabled = true; send({ type: 'note', to: 'dm', text: askText(full) }); };
  }
  q('sheet-aim').onclick = onMap;
  q('sheet-pin').onclick = () => { pinned = pinned ? null : shown; render(); };
  q('sheet-who').onchange = () => { pinned = q('sheet-who').value || null; render(); };      // one picked here stays until Pin is taken off
  return {
    update(v, u) { view = v; ui = u ?? {}; render(); },
    destroy() { root.replaceChildren?.(); },
  };
}

export const PANELS = {
  character: { title: 'Sheet', mount: mountSheet },
  turns: { title: 'Turn order', mount: mountTurns },
  log: { title: 'Log', mount: mountLog },
  dice: { title: 'Dice', mount: mountDice },
};
