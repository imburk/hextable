// The start page's own small logic (docs/specs/start-page.md, Layout B; #2146): the tools that are not ready yet, the line that says which map is chosen, the name kept on
// the device, what the page shows with no table server, and keeping Tab off the game behind. No rules here, and app.js keeps the starting of games.
// The top half is pure (no page, no storage) so a test can run it.

// Decision 4: the tools that have no button of their own yet, as data. `game`: it works, but only inside a game. `coming`: not built. A tool's own change turns its row ready.
export const TOOLS = [
  { id: 'map', title: 'Make a map', kind: 'game', more: 'For now the map editor opens inside a game: Play alone, then Menu, DM tools, Edit map.' },
  { id: 'homebrew', title: 'Homebrew', kind: 'game', more: 'Homebrew packs belong to a game: open one, then choose Homebrew packs in DM tools.' },
  { id: 'atlas', title: 'World atlas', kind: 'coming', more: 'A map of a region with places and routes, made here, so the party can travel between battle maps.' },
];
export const KIND_WORDS = { game: 'In a game', coming: 'Coming' };

export const NAME_KEY = 'hextable.name';
export const NAME_WHY = 'Type the name the others will see.';
export const SERVER_WORDS = {
  ok: '',
  none: 'Playing with others needs a table server. This copy of Hextable runs in your browser only.',
  down: 'Can’t reach the table server. Check your connection. Playing alone and the tools still work.',
};
/** What an answer to ./api/ping means: a table server, a copy with none (a static build answers 404 or a page), or one that cannot be reached just now. */
export function serverState({ threw = false, status = 0, body = null } = {}) {
  if (threw || status >= 500) return 'down';
  return status >= 200 && status < 300 && body?.ok === true ? 'ok' : 'none';
}
export async function pingServer(fetcher = globalThis.fetch) {
  let res;
  try { res = await fetcher('./api/ping', { cache: 'no-store' }); } catch { return serverState({ threw: true }); }
  let body = null; try { body = await res.json(); } catch { /* not this server's answer */ }
  return serverState({ status: res.status, body });
}
/** "Map: The starter valley, on squares"; a stock map's own name already says its grid. */
export const mapLine = (value, label, grid) => (value ? `Map: ${label}` : `Map: ${label}, on ${grid === 'hex' ? 'hexes' : 'squares'}`);

export const rememberedName = (storage = globalThis.localStorage) => { try { return storage.getItem(NAME_KEY) ?? ''; } catch { return ''; } };
export function keepName(name, storage = globalThis.localStorage) {
  try { if (name.trim()) storage.setItem(NAME_KEY, name.slice(0, 24)); else storage.removeItem(NAME_KEY); } catch { /* storage unavailable */ }
}

// ---------- the page ----------
// What lies behind the start page: Tab must not reach it (the drawer is left alone, Settings and About open in it).
const BEHIND = ['gl', 'topbar', 'cam', 'cam-fly', 'cam-party', 'btn-menu', 'turn-end', 'chips', 'qchat', 'hint', 'lastline'];

export function initStartPage({ openDrawer, onRetry, doc = globalThis.document } = {}) {
  const get = (id) => doc.getElementById(id);
  const el = (tag, props = {}, text = '') => Object.assign(doc.createElement(tag), props, text ? { textContent: text } : {});
  for (const t of TOOLS) {
    const box = el('div', { className: `start-tool ${t.kind}` }), more = el('p', { className: 'note', id: `start-tool-${t.id}-more`, hidden: true }, t.more);
    const row = el('button', { type: 'button', className: 'start-row', id: `start-tool-${t.id}` });
    row.append(el('span', {}, t.title), el('span', { className: 'start-kind' }, KIND_WORDS[t.kind]));
    row.setAttribute('aria-expanded', 'false'); row.setAttribute('aria-controls', more.id);
    row.addEventListener('click', () => { more.hidden = !more.hidden; row.setAttribute('aria-expanded', String(!more.hidden)); });
    box.append(row, more); get('start-tool-list').append(box);
  }
  const drawMap = () => {
    const sel = get('lobby-map'), grid = [...doc.getElementsByName('lobby-grid')].find((x) => x.checked)?.value;
    const text = mapLine(sel.value, sel.options[sel.selectedIndex]?.textContent ?? 'The starter valley', grid);
    get('start-map-line').textContent = text; get('start-map-line-host').textContent = text;
  };
  get('lobby-card').addEventListener('change', drawMap);
  get('start-settings').addEventListener('click', (ev) => openDrawer('settings', ev.currentTarget));
  get('start-retry').addEventListener('click', () => onRetry());
  const nameErr = (on) => { get('lobby-name-err').hidden = !on; get('lobby-name').setAttribute('aria-invalid', String(on)); };
  get('lobby-name').addEventListener('input', () => { nameErr(false); keepName(get('lobby-name').value); });
  // A refusal about the code is read under the code's field; anything else keeps its own line.
  const msg = get('lobby-msg'), home = el('span', { hidden: true });
  msg.before(home);
  const placeMsg = (under) => { if (under) get('start-code-err').append(msg); else home.after(msg); };
  get('lobby-code').addEventListener('input', () => placeMsg(false));
  const lobby = get('lobby');
  const behind = () => { for (const id of BEHIND) { const e = get(id); if (e) e.inert = !lobby.hidden; } };
  new (doc.defaultView.MutationObserver)(behind).observe(lobby, { attributes: true, attributeFilter: ['hidden'] });
  behind();
  let state = 'ok';
  return {
    server: () => state,
    setServer(next) {
      state = next;
      get('lobby-card').dataset.server = next;
      get('start-server').hidden = next === 'ok'; get('start-server-text').textContent = SERVER_WORDS[next];
      get('start-online').hidden = next === 'none'; get('start-retry').hidden = next !== 'down';
      for (const id of ['lobby-host', 'lobby-join', 'lobby-rejoin', 'lobby-open', 'host-module', 'host-mill', 'seat-go']) get(id).disabled = next === 'down';
    },
    /** A name is asked for before a table is joined or hosted: false, with the field marked and focused, when there is none. */
    needName() {
      const box = get('lobby-name'), name = box.value.trim();
      if (name) { keepName(name); return true; }
      nameErr(true); box.focus(); box.scrollIntoView?.({ block: 'nearest' });
      return false;
    },
    /** Called each time the page is shown: the saved game's button goes to Carry on, and the lines say what is chosen. */
    refresh(solo, message = '') {
      const btn = get('lobby-solo'), to = get(solo ? 'start-carry-solo-row' : 'start-solo-row');
      if (btn.parentNode !== to) to.prepend(btn);
      btn.textContent = solo ? 'Continue' : 'Play alone';
      btn.setAttribute('aria-label', solo ? 'Continue your solo game' : 'Play alone');
      get('start-carry-solo').hidden = !solo; get('start-new-note').hidden = !solo;
      placeMsg(/code/i.test(message) && !/seat code/i.test(message) && !get('start-choices').hidden);
      nameErr(false); drawMap();
    },
    placeMsg,
    focus() { if (doc.defaultView.matchMedia?.('(pointer: fine)').matches) get('lobby-solo').focus({ preventScroll: true }); },
    drawMap,
  };
}
