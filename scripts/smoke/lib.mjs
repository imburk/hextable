// Shared helpers for the smoke passes (scripts/smoke.mjs runs them): the table server, the step runner, page helpers.
// Everything a pass needs from more than one file lives here; a helper only one pass uses stays in that pass's file.
import { execSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { panelFor } from '../../packages/client/startscreen.js';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const ARGS = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const freePort = () => new Promise((res, rej) => {
  const s = createServer().once('error', rej).listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
});

// ---------- server: build, start, and always stop the one we started ----------
export let server = null, dataDir = null;
export function stopServer() {
  if (server && server.exitCode === null) { try { process.kill(server.pid); } catch { /* already gone */ } }
  if (dataDir) { try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* temp dir */ } dataDir = null; }
}
process.on('exit', stopServer);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stopServer(); process.exit(130); });

export async function startServer() {
  execSync('node scripts/build.mjs', { cwd: ROOT, stdio: 'ignore' });
  const port = await freePort();
  dataDir = mkdtempSync(join(tmpdir(), 'hextable-smoke-'));
  // The server allows 5 hosted tables an hour per address (limits.js); a full run hosts more than that from one address.
  server = spawn(process.execPath, ['packages/server/src/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, LIMIT_HOSTS: '1000' }, stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error('the table server exited at start');
    try { if ((await fetch(url + 'api/ping')).ok) return url; } catch { /* not listening yet */ }
    await sleep(100);
  }
  throw new Error('the table server did not answer');
}

// ---------- steps and errors ----------
export const failures = [];
export class Run {
  constructor(label) { this.label = label; this.step = 'start'; this.problems = []; }
  watch(page, who = '') {
    page.on('pageerror', (e) => this.problems.push(`page error${who}: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      // A failed load says only "Failed to load resource: net::ERR_..."; the message's location is the URL that failed (#1676), so a flake names its resource.
      const at = /^Failed to load resource/.test(m.text()) ? ` (${m.location()?.url ?? 'unknown url'})` : '';
      this.problems.push(`console error${who}: ${m.text()}${at}`);
    });
  }
  // Runs one step. Throws (ending this run) if the step fails or any page or console error appeared.
  async do(name, fn) {
    this.step = name;
    await fn();
    await sleep(60);
    if (this.problems.length) throw new Error(this.problems.join('; '));
    console.log(`  ok   ${name}`);
  }
}
export async function scenario(label, fn) {
  console.log(label);
  const run = new Run(label);
  try { await fn(run); }
  catch (err) {
    const msg = `FAIL [${label}] step "${run.step}": ${process.env.SMOKE_VERBOSE ? String(err.message).split('\n').slice(0, 14).join(' | ') : String(err.message).split('\n')[0]}${process.env.SMOKE_VERBOSE ? ' @ ' + String(err.stack).split('\n').filter((l) => /scripts\/smoke/.test(l)).slice(0, 4).map((l) => l.trim().replace(/^.*scripts\/smoke\//, '')).join(' < ') : ''}`;
    console.log('  ' + msg);
    failures.push(msg);
  }
}

// ---------- page helpers ----------
// A timeout names the wait that failed (its condition and its limit), not only "page.waitForFunction: Timeout 10000ms exceeded" (#661).
export const wait = (page, fn, arg, timeout = 8000) => page.waitForFunction(fn, arg, { timeout }).catch(async (err) => {
  if (!/Timeout/.test(String(err?.message))) throw err;
  const src = String(fn).replace(/\s+/g, ' ').slice(0, 160);
  // Where the game stood when the wait gave up (a stuck game or a slow machine?): the timeline and the dice, whose turn it is, the last events. Never fails the wait differently.
  const stood = await page.evaluate(() => { const h = window.hextable, S = h.state, E = S?.encounter; return JSON.stringify({ waiting: h.waiting, busy: h.timeline.busy(), dice: h.dice.busy, turn: E ? E.order[E.turn]?.id : null, prompt: !!S?.prompt, last: (S?.timeline ?? []).slice(-6).map((x) => x.type) }); }).catch(() => 'unknown');
  throw new Error(`wait of ${timeout} ms timed out for ${src}${arg === undefined || arg === null ? '' : ` (arg ${JSON.stringify(arg).slice(0, 60)})`}; the game stood at ${stood}`);
});
export const state = (page, fn, arg) => page.evaluate(`(${fn})(window.hextable.state, ${JSON.stringify(arg ?? null)})`);
export const shown = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); return !!e && !e.hidden && e.getClientRects().length > 0; }, sel);
// #2146: the start page folds two parts away, Host's options and the Map and party sheet. A pass that taps or fills a lobby control (by its id, as before) has the panel that holds it
// opened first, here and not in each pass: `open()` below wraps the page's own click, fill, tap, type, press, selectOption and the like, and `waitShown` asks for it when it waits for a lobby control.
// startscreen.js says which panel holds which id (`panelFor`); a selector that is not a lobby id, or a page with no lobby up, is left alone.
export async function lobbyPanel(page, sel) {
  if (typeof sel !== 'string') return;
  const open = await page.evaluate(() => { const l = document.getElementById('lobby'); if (!l || l.hidden) return undefined; return [...document.querySelectorAll('.start-choice[aria-expanded="true"], .start-change[aria-expanded="true"]')].map((b) => b.dataset.choice ?? 'setup'); }).catch(() => undefined);
  if (open === undefined) return;
  const want = panelFor(sel, open);
  if (want) await page.click(`#start-${want}`);
  // The solo party is a <details> in the sheet: a control in it (a slot's select, the count) needs it open. Its own summary is left to the pass.
  const sum = await page.evaluate((s) => {
    let el = null; try { el = document.querySelector(s); } catch { return null; }
    const d = el?.closest('#lobby-party:not([open])');
    return d && !el.matches('summary') ? 'lobby-party-sum' : null;
  }, sel).catch(() => null);
  if (sum) await page.click(`#${sum}`);
}
// A locator made from a lobby id opens the panel the same way (`page.locator('#seat-open').first().tap()`, the desks and seating passes); `.first()`, `.nth()` and the like keep the selector.
const LOCATOR_ACTS = ['click', 'fill', 'tap', 'type', 'press', 'dblclick', 'selectOption', 'check', 'focus', 'setInputFiles', 'pressSequentially'];
const lobbyLocator = (page, sel, loc) => new Proxy(loc, {
  get(target, key) {
    const v = Reflect.get(target, key, target);
    if (typeof v !== 'function') return v;
    if (LOCATOR_ACTS.includes(key)) return async (...a) => { await lobbyPanel(page, sel); return v.apply(target, a); };
    if (['first', 'last', 'nth', 'locator', 'filter'].includes(key)) return (...a) => lobbyLocator(page, sel, v.apply(target, a));
    return v.bind(target);
  },
});
const lobbyAware = (page) => {
  if (page.__lobbyAware) return; page.__lobbyAware = true;
  for (const m of ['click', 'fill', 'tap', 'type', 'press', 'dblclick', 'selectOption', 'check', 'focus', 'setInputFiles']) {
    const orig = page[m].bind(page);
    page[m] = async (sel, ...rest) => { await lobbyPanel(page, sel); return orig(sel, ...rest); };
  }
  const locator = page.locator.bind(page);
  page.locator = (sel, ...rest) => lobbyLocator(page, sel, locator(sel, ...rest));
};
export async function waitShown(page, sel, on = true, timeout = 5000) {
  if (on) await lobbyPanel(page, sel);
  return wait(page, ([s, want]) => { const e = document.querySelector(s); return (!!e && !e.hidden && e.getClientRects().length > 0) === want; }, [sel, on], timeout);
}

// The lobby starts the valley on squares on a first visit (nothing remembered, `hextable.valleyGrid`). Every pass that starts from the
// lobby and expects the hex valley is served here, in one place: before the page loads, a device with no remembered choice is given
// hexes (a choice made by a tap is kept, so a reload does not undo it). `grid: 'square'` remembers squares; `grid: null` leaves the
// device as a first visit, which is what the pass about the lobby's own default needs.
export async function open(page, url, { grid = 'hex' } = {}) {
  if (grid) await page.context().addInitScript(([k, g]) => { try { if (localStorage.getItem(k) === null) localStorage.setItem(k, g); } catch { /* storage unavailable */ } }, ['hextable.valleyGrid', grid]);
  lobbyAware(page);
  await page.goto(url);
  await waitShown(page, '#lobby', true, 15000);                         // a page just loaded in a cold context on a busy runner: the 5 s of the other waits ran out (#1485)
}
// The sheet's filters (#2020 T3: one list in one order, with filters beside it, docs/specs/turn-from-sheet.md). `panelTab(page, id)` opens the menu on the selected character's screen, chooses
// the filter that holds what the old tab or group `id` held, and waits until its section is on screen. The old names still work: explore, attacks, spells (and `all`), heal, move, defend,
// features, items, companions; `bonus` and `cost:<time>` are the time filters; `use`, `rest`, `reactions`, `down` and `stone` are read under All. The menu is left open: a row that arms an
// action folds it, any other leaves it, `closeMenu(page)` before a tap on the map.
const GROUP_OF = { all: 'spells', bonus: 'cost:bonus', inventory: 'items' };
export const groupId = (id) => GROUP_OF[id] ?? id;
const FILTER_OF = { attacks: 'attack', spells: 'cast', heal: 'heal', move: 'move', defend: 'defend', items: 'item', features: 'feature', explore: 'explore', companions: 'companion' };
export const filterOf = (id) => (groupId(id).startsWith('cost:') ? groupId(id).slice(5) : FILTER_OF[groupId(id)] ?? 'all');
// The rows of a section are in `#ap-<group>`; under a filter that costs a time they are in `#ap-cost`; Heal's are spread over the sections of the list.
export const paneOf = (id) => { const g = groupId(id); return g.startsWith('cost:') ? '#ap-cost' : g === 'heal' ? '#ap-secs' : `#ap-${g}`; };
export async function panelTab(page, id) {
  const g = groupId(id), f = filterOf(id);
  await openChar(page);
  if (g === 'down') return waitShown(page, '#ap-down', true, 8000);
  await chooseFilter(page, f);
  if (g === 'sheet') await page.evaluate(() => { const l = document.getElementById('ap-list'), x = document.querySelector('#ap-body .ap-sec[data-sec="sheet"]'); if (l && x) l.scrollTop += x.getBoundingClientRect().top - l.getBoundingClientRect().top; });
  if (g === 'heal') await waitShown(page, '#ap-list', true, 8000); else await waitShown(page, paneOf(id), true, 8000);
  await menuStill(page);
}
// A tap on a filter (a creature with one filter has no rail: it is All).
export async function chooseFilter(page, f) {
  const btn = `#ap-rail [data-filter="${f}"]`;
  if ((await openFilter(page)) === f) return;
  await waitShown(page, btn, true, 8000);
  await page.click(btn);
  await page.waitForFunction((b) => document.querySelector(b)?.getAttribute('aria-checked') === 'true', btn, { timeout: 8000 });
}
export const openFilter = (page) => page.evaluate(() => document.getElementById('card')?.dataset.filter ?? null);
// Which group is chosen, under its old name (null for All and when nothing is drawn): the filter, or `cost:<time>`.
export const openGroup = async (page) => {
  const f = await openFilter(page);
  if (!f || f === 'all') return null;
  return Object.keys(FILTER_OF).find((k) => FILTER_OF[k] === f) ?? `cost:${f}`;
};
// A row of a section by its visible name: `#ap-<group> [data-row]` with that text. Greyed rows are rows too.
export const rowOf = (tab, text) => `${paneOf(tab)} [data-row]:has-text("${text}")`;
export async function playSolo(page) {
  await page.click('#lobby-solo');
  await wait(page, () => window.hextable?.state?.entities);
}
// The view is still: the camera has no goal left to ease to (follow, turn, the pull back of a turn's framing: `distGoal`), and for 8 frames in a row (waited for in the page, on the renderer's own frames, so a slow machine
// counts frames, not milliseconds) the dock's height, the canvas and where the map's origin is on the screen have not changed. The dock's height moves the picture (the renderer's `inset`
// follows it, app.js sizeDock) and a layout in progress or a camera still easing is what makes a tap land on another cell than the one that was looked up.
export const viewStill = (page, ms = 20000) => page.evaluate((limit) => new Promise((resolve, reject) => {
  const h = window.hextable, R = h.R, c = (R.inner ?? R).cam ?? {}, t0 = performance.now();
  const sig = () => { const p = R.screenOf({ q: 0, r: 0, z: 0 }); return JSON.stringify([c.goal ? 1 : 0, c.yawGoal != null ? 1 : 0, c.distGoal != null ? 1 : 0, document.getElementById('dock')?.offsetHeight, innerWidth, innerHeight, p && [Math.round(p.x * 10), Math.round(p.y * 10)]]); };
  let last = '', same = 0;
  const frame = () => {
    const now = sig();
    same = now === last && !c.goal && c.yawGoal == null && c.distGoal == null ? same + 1 : 0; last = now;
    if (same >= 8) return resolve(true);
    if (performance.now() - t0 > limit) return reject(new Error(`viewStill: the view never stilled in ${limit} ms: ${now}`));
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}), ms);
// Let the camera stop moving: the same screen point twice in a row.
export async function settle(page, id) {
  let last = '';
  for (let i = 0; i < 40; i++) {
    const now = await page.evaluate((i0) => { const e = window.hextable.state.entities[i0]; const p = e && window.hextable.R.screenOf(e.pos); return JSON.stringify(p && [Math.round(p.x), Math.round(p.y)]); }, id);
    if (now === last) return;
    last = now; await sleep(150);
  }
}
export const tapAt = (page, touch, x, y) => (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
export const onCanvas = (page, x, y) => page.evaluate(([x0, y0]) => document.elementFromPoint(x0, y0)?.id === 'gl', [x, y]);
// The menu (docs/specs/menu.md, stages M1 and M2): the menu button in the top left pulls out a list of names; a row opens its page in the same panel. The die
// pulls out the sheet of my character. The menu button (or the panel's own close), the dimmed map or Escape closes it. A place is a path:
// 'turns', 'settings', 'dm/creatures', or [] for the list (the helpers keep the arc's names: `openArc` opens the list, `drawer.arc` says the list is up). The old names work too: 'character' is 'sheet', and 'table' (the list that held Setup, DM
// tools, Help and leaving) is Setup, where those are now. It leaves the menu open on that place and waits until the screen is drawn.
const PANEL = { sheet: 'sheet', turns: 'tracker', dice: 'dicepanel', log: 'log', settings: 'settings', dm: 'dm', about: 'about' };
// M10: Setup, Log and chat and DM tools are pages of sections, one accordion each, one section open at a time: 'settings/menu' is Setup with The menu open,
// 'log/talk' the Say box and the private note, 'log/handouts' a player's handouts ('handouts' alone still means that). A pass that touches a control of
// Setup names its section (display, dice, menu, chars, rules, help, leave). 'log' alone opens the log itself; 'settings' alone leaves Setup as it is.
// 'sheet' opens the character's page under All with its Sheet section (the last of the list) scrolled into view; `panelTab` chooses a filter instead,
// and `openChar` opens the page and touches nothing.
const ACC = ['settings', 'log', 'dm'];
export const menuPath = (p = []) => {
  const segs = (Array.isArray(p) ? p : String(p).split('/')).filter(Boolean).map((k) => ({ character: 'sheet', party: 'turns', root: '' })[k] ?? k).filter(Boolean);
  if (segs[0] === 'table') return segs.length > 1 ? segs.slice(1) : ['settings'];
  if (segs[0] === 'handouts') return ['log', 'handouts'];
  if (segs.length === 1 && segs[0] === 'log') return ['log', 'log'];       // #1816: Log and chat opens on Talk; a pass that asks for 'log' alone wants the log itself
  return segs;
};
// M5: DM tools is a list of seven screens ('dm/creatures', 'dm/rules', ...) and a last row, "All tools on one page". A pass that asks for 'dm' alone
// wants a DM control by its id wherever it is, so `openMenu(page, 'dm')` taps that last row; a pass about one screen names it.
const menuAt = (page) => page.evaluate(() => document.getElementById('drawer').dataset.path || '');
// The menu is at this place: a page of sections may have one open (it remembers which), so a place named alone is matched by its first part.
const waitMenuAt = (page, want) => page.waitForFunction((p) => { const at = document.getElementById('drawer').dataset.path; return p.includes('/') || p === 'more' ? at === p : at.split('/')[0] === p; }, want.join('/'), { timeout: 5000 });
const menuIs = (page) => page.evaluate(() => { const d = window.hextable.drawer; return { open: d.isOpen, arc: d.arc }; });
export const openMenu = async (page, path = []) => {
  const want = menuPath(path);
  try { await openMenuTo(page, want); } catch (err) {
    const at = await page.evaluate(() => { const d = document.getElementById('drawer'), h = window.hextable.drawer; return { path: d.dataset.path, open: h.isOpen, arc: h.arc, hidden: d.hidden, cls: d.className, scrim: !document.getElementById('drawer-scrim').hidden }; }).catch(() => null);
    throw new Error(`openMenu(${want.join('/')}) stopped at ${JSON.stringify(at)}: ${String(err.message).split('\n')[0]}`);
  }
};
// The list (the menu's first level), out and still. The helper keeps the arc's name: sixty passes call it.
export const openArc = async (page) => {
  const is = await menuIs(page);
  if (is.arc) return;
  // The menu button toggles: with a page of the menu out it closes it (and a column covers it); after a fold it brings back the folded page. A pass that wants the list from there
  // opens it by the menu's own way (the passes that look at the way back say so themselves: `reactions`, `rewards`, `defeat`). Otherwise it is the tap a person makes.
  if (is.open || await page.evaluate(() => !!window.hextable.drawer.folded)) await page.evaluate(() => window.hextable.drawer.open([]));
  else await page.click('#menu-open');
  await waitShown(page, '#menu-root');
  await menuStill(page);
};
// A place's row in the list. A character's is the selected one's. A row hidden in Arrange, and a creature with no row, is opened by the menu itself.
const tapPlace = async (page, key) => {
  await openArc(page);
  const sel = key === 'sheet' ? await page.evaluate(() => document.querySelector('#party .pr.sel')?.dataset.id ?? null) : null;
  // A creature with no row (the DM has selected a monster on the map or in Turns) has its screen opened by the menu itself, as a tap on the map's pawn does.
  if (key === 'sheet' && !sel) { await page.evaluate(() => window.hextable.drawer.open('sheet')); return; }
  const row = key === 'sheet' ? '#menu-root #party .pr.sel' : `#menu-root [data-go="${key}"]`;
  if (!(await shown(page, row))) { await page.evaluate((k) => window.hextable.drawer.open(k), key); return; }
  await page.click(row);
};
const openMenuTo = async (page, want, { sheet = true } = {}) => {
  if (!want.length) { await openArc(page); return; }
  if (!(await menuIs(page)).open) await openArc(page);
  let have = (await menuAt(page)).split('/').filter(Boolean);
  if (have[0] !== want[0]) { await tapPlace(page, want[0]); await waitMenuAt(page, [want[0]]); have = (await menuAt(page)).split('/').filter(Boolean); }
  await waitShown(page, '#drawer');
  if (ACC.includes(want[0])) {
    const sub = want[1] ?? (want[0] === 'dm' ? 'all' : want[0] === 'log' ? 'log' : null), panel = PANEL[want[0]];
    if (sub && have[1] !== sub) {
      if (have[1] === 'all') { await page.click('#drawer-back'); await waitMenuAt(page, [want[0]]); }
      if (sub === 'all') {
        if (have[1] && have[1] !== 'all') { await page.click(`#acc-bar-${want[0]}-${have[1]}`); await page.waitForFunction((p) => document.getElementById('drawer').dataset.path === p, want[0], { timeout: 5000 }); }
        await page.click(`#${panel} > .acc-all [data-sec="all"]`);
      } else if ((await page.getAttribute(`#acc-bar-${want[0]}-${sub}`, 'aria-expanded')) === 'true') await page.evaluate(([l, k]) => window.hextable.drawer.open(`${l}/${k}`), [want[0], sub]);      // DM tools is one page whose sections stay open (#2021): a tap on an open bar would shut it
      else await page.click(`#acc-bar-${want[0]}-${sub}`);
      await waitMenuAt(page, [want[0], sub]);
    }
  }
  if (want[0] in PANEL) await waitShown(page, `#${PANEL[want[0]]}`);
  // the sheet is the last section of a character's list: 'sheet' means the page under All, scrolled to it
  if (want[0] === 'sheet' && sheet && (await page.$('#card:not([hidden])'))) {
    await chooseFilter(page, 'all');
    await waitShown(page, '#ap-sheet', true, 8000);
    await page.evaluate(() => { const l = document.getElementById('ap-list'), s = document.querySelector('#ap-body .ap-sec[data-sec="sheet"]'); if (l && s) l.scrollTop += s.getBoundingClientRect().top - l.getBoundingClientRect().top; });      // the list alone scrolls
  }
  await menuStill(page);
};
// The character's page as it opens by itself: no section is touched (which group a page opens on is what some passes check).
export const openChar = async (page) => {
  try { await openMenuTo(page, ['sheet'], { sheet: false }); } catch (err) { throw new Error(`openChar stopped: ${String(err.message).split('\n')[0]}`); }
};
// The levels slide in (about .7 s): a check that measures the screen mid-slide sees a control hang out of the menu. Wait until the menu's own boxes stop moving.
export const menuStill = (page) => page.evaluate(() => new Promise((ok) => {
  const key = () => ['drawer', 'menu-levels', 'drawer-body'].map((i) => { const r = document.getElementById(i)?.getBoundingClientRect(); return r ? [r.left, r.top, r.width].map(Math.round).join() : ''; }).join('|');
  let last = '', n = 0; const t0 = Date.now();
  const t = setInterval(() => { const k = key(); n = k === last ? n + 1 : 0; last = k; if (n >= 3 || Date.now() - t0 > 3000) { clearInterval(t); ok(); } }, 60);
}));
// The drawer can be closing by itself (a fight starting closes it) when we look: then its close control is already gone, and what we want is that it ends hidden.
// A sheet closes by its handle, a wide menu by its x.
// #1735: DM tools > Creatures is seven bars (give, askroll, creatures, legendary, chars, bring, qe), none open at first. This opens one and waits for its section.
export const openFold = async (page, key) => {
  const bar = `#dm-fold-${key}`;
  if ((await page.getAttribute(bar, 'aria-expanded')) !== 'true') await page.click(bar);
  await page.waitForFunction((k) => document.getElementById(`dm-fold-${k}`).getAttribute('aria-expanded') === 'true' && document.getElementById(document.getElementById(`dm-fold-${k}`).getAttribute('aria-controls')).getClientRects().length > 0, key, { timeout: 5000 });
};
// DM tools' "Advanced" row (#2143): water and tides, legendary creatures and model packs are under it.
export const openAdvanced = async (page) => {
  if ((await page.getAttribute('#dm-adv-bar', 'aria-expanded')) !== 'true') await page.click('#dm-adv-bar');
  await page.waitForFunction(() => !document.getElementById('dm-adv-body').hidden, null, { timeout: 5000 });
};
// #1885: a tap that closes the menu's first level (the arc, now the list) can race it. The arc can fold by itself between the look and the tap (a character claimed on a slow machine closes the menu the pick opened,
// app.js renderPick), and then the tap opens it again and waiting for "gone" never ends. So: look, tap, wait a short while for it to be gone, and if it is not,
// look again and tap again, a few times; the failure says what each look saw. `look` gives `{ arc }`, `tap` taps the die, `gone` waits for the arc to be hidden.
export const foldArc = async ({ look, tap, gone }, tries = 4) => {
  const seen = [];
  for (let i = 0; i < tries; i++) {
    const at = await look().catch(() => ({}));
    seen.push(!!at.arc);
    if (!at.arc) return i > 0;                                    // not up (any more): nothing to tap
    await tap();
    try { await gone(); return true; } catch { /* still up, or up again: look again */ }
  }
  throw new Error(`closeMenu: the arc was still up after ${tries} taps on the die (looks saw arc up: ${seen.join(', ')})`);
};
export const closeMenu = async (page) => {
  if (!(await shown(page, '#drawer'))) return;
  await page.waitForFunction(() => document.getElementById('dice')?.hidden !== false, null, { timeout: 8000 }).catch(() => {});      // dice in flight sit over everything and take the tap
  const clicked = await page.click('#drawer-close:visible, #drawer-handle:visible', { timeout: 8000 }).then(() => 'clicked', (e) => `not clicked: ${String(e.message).split('\n')[0]}`);
  await waitShown(page, '#drawer', false).catch(async (err) => {
    const at = await page.evaluate(() => { const d = document.getElementById('drawer'); return { path: d.dataset.path, open: window.hextable.drawer.isOpen, hidden: d.hidden, cls: d.className, active: document.activeElement?.id, bodyCls: document.body.className }; }).catch(() => null);
    throw new Error(`closeMenu: the menu stayed up (${clicked}) at ${JSON.stringify(at)}: ${String(err.message).split('\n')[0]}`);
  });
};
export const closePanels = closeMenu;
export const openTab = (page, tab) => openMenu(page, tab);
// The characters this person plays are rows of the menu's list (menu.md, Decision 5; they were symbols of the arc, and before that chips of the dock). `chip` opens the list, taps the
// character's row, and closes the sheet that opens, so the map is free again and the character is the selected one.
export const chip = async (page, name) => {
  await openArc(page);
  await page.click(`#menu-root #party .pr:has-text("${name}")`);
  await page.waitForFunction(() => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet', null, { timeout: 8000 });
  await closeMenu(page);
};

// Claiming a character (#2080): the one list of those nobody plays is "Pick who you play" (#pick-list), and a claim is two taps on its button. `freeHero` opens the menu on it and gives
// back who the button is for and the claim (`name`: that character's; else the first).
export const freeHero = async (page, name = '') => {
  await openArc(page);
  const all = page.locator('#pick-list button[data-pick]'), found = (name ? all.filter({ hasText: `Play as ${name}` }) : all).first();
  await found.waitFor({ timeout: 8000 });
  const id = await found.getAttribute('data-pick'), who = (await found.textContent()).replace('Play as ', '').trim();
  const b = page.locator(`#pick-list button[data-pick="${id}"]`);       // its words change at the first tap
  return { id, name: who, claim: async (how = 'click') => { for (let n = 0; n < 2; n++) await (how === 'tap' ? b.tap() : b.click()); } };
};
// The same for a row found by its words, tapped or clicked: "Play as ..." claims (the menu is then put away), anything else opens that character's row.
export const chipPick = async (page, text, how = 'click') => {
  if (text.startsWith('Play as')) { await (await freeHero(page, text.slice(7).trim())).claim(how); await closeMenu(page); return; }
  await openArc(page);
  const b = page.locator(`#menu-root #party .pr:has-text("${text}")`).first();
  await (how === 'tap' ? b.tap() : b.click());
  await page.waitForFunction(() => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet', null, { timeout: 8000 });
  await closeMenu(page);
};
// Select a character by its chip and move it one hex by tapping the map. Returns the new position.
export async function selectAndMove(page, touch, id, name) {
  await closePanels(page);
  await chip(page, name);
  await wait(page, (i) => document.querySelector('#card') && !document.querySelector('#card').hidden, id);
  const from = await state(page, (S, i) => S.entities[i].pos, id);
  for (let attempt = 0; attempt < 6; attempt++) {
    await settle(page, id);
    const dir = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]][attempt];
    // A hex with somebody in it is skipped: a tap there selects them instead (the party stands side by side on a stock map).
    const pt = await page.evaluate(([i, d]) => { const S = window.hextable.state, e = S.entities[i], q = e.pos.q + d[0], r = e.pos.r + d[1];
      if (Object.values(S.entities).some((o) => o.pos && o.pos.q === q && o.pos.r === r)) return null;
      return window.hextable.R.screenOf({ q, r, z: e.pos.z }); }, [id, dir]);
    if (!pt || pt.x < 5 || pt.y < 5 || !(await onCanvas(page, pt.x, pt.y))) continue;    // off screen or under a panel: try another side
    await chip(page, name);                                                             // still the one selected
    await tapAt(page, touch, pt.x, pt.y);
    try {
      await wait(page, ([i, f]) => { const p = window.hextable.state.entities[i].pos; return p.q !== f.q || p.r !== f.r; }, [id, from], 2500);
      return await state(page, (S, i) => S.entities[i].pos, id);
    } catch { /* that hex was not open to us: try the next */ }
  }
  throw new Error(`${name} did not move after tapping the map`);
}


// The DM sets the table to throw dice, puts `pc` (or any living character) beside a living foe,
// starts a fight there and ends turns until it is that character's. Runs on the DM's page; `watch`
// is the page whose state shows the turn (the DM's, or a player's). Returns { pc, foe }.
export async function diceDuel(dm, watch, want = null) {
  const idle = (p) => wait(p, () => window.hextable.waiting === 0, null, 20000);
  const setup = await dm.evaluate((w) => {
    const h = window.hextable;
    document.getElementById('dm-auto').checked = false;
    if (h.state.encounter) h.act({ type: 'endEncounter' });
    h.act({ type: 'setting', key: 'diceThrow', value: 'throw' });
    const S = h.state, alive = (e) => e.hp > 0 && !e.dead;
    const pc = w ? S.entities[w] : Object.values(S.entities).find((e) => e.kind === 'pc' && alive(e) && e.attacks?.some((a) => a.type === 'melee'));
    const foe = Object.values(S.entities).find((e) => e.side === 'foe' && alive(e) && !e.hidden);
    if (pc.hp <= 0) h.act({ type: 'setHp', actor: pc.id, hp: pc.maxHp });
    return { pc: pc.id, foe: foe.id };
  }, want);
  await placeBeside(dm, setup.pc, setup.foe);
  await dm.evaluate((f) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[f].pos }), setup.foe);
  await idle(dm);
  for (let i = 0; i < 30; i++) {
    await idle(watch);
    const cur = await dm.evaluate(() => { const S = window.hextable.state; return S.encounter?.order[S.encounter.turn]?.id; });
    if (cur === setup.pc) break;
    await dm.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur);
    await idle(dm);
  }
  await wait(watch, (p) => { const S = window.hextable.state; return S.encounter?.order[S.encounter.turn]?.id === p; }, setup.pc, 20000);
  return setup;
}


// Still: no dice in the air and no beats left to play. `setPace` sets a page's pace at once.
export const calm = (p, ms = 15000) => wait(p, () => window.hextable.waiting === 0 && !window.hextable.timeline.busy(), null, ms);
// `window.hextable.act` does nothing while this page's timeline is playing at the pace `wait`: it skips the beats instead (app.js, `skipping()`; a tap that skips an animation must not also send).
// A script that sends an action right after another's events were queued therefore loses it without a word (#688: endEncounter lost, then 20 s for a fight that never ended). `window.__still(action)`
// (installed by `stillInit`, add it to a context before its pages open) waits in the page until nothing is playing and sends in the same turn, so nothing can start in between; it says in words when the timeline never stilled.
export const stillInit = `{ const W = window.WebSocket, log = (window.__wire = []);
  const note = (dir, d) => { if (typeof d !== 'string' || /"t":"(ping|pong)"/.test(d)) return; log.push(Math.round(performance.now()) + ' ' + dir + ' ' + d.replace(/"(entities|map|settings)":.*$/, '...').slice(0, 220)); if (log.length > 40) log.shift(); };
  window.WebSocket = class extends W { constructor(...a) { super(...a); this.addEventListener('message', (m) => note('<', m.data)); } send(d) { note('>', d); return super.send(d); } }; }
window.__still = async (a, ms = 20000) => {
  const t0 = Date.now();
  for (;;) {
    const h = window.hextable;
    if (h && h.waiting === 0 && !h.timeline.busy()) return h.act(a);
    if (Date.now() - t0 > ms) { const S = h?.state, E = S?.encounter; throw new Error('__still: the timeline never stilled for ' + JSON.stringify(a) + ': waiting ' + h?.waiting + ', busy ' + h?.timeline.busy() + ', pace ' + h?.timeline.pace + ', turn ' + (E ? E.order[E.turn].id : null) + ', prompt ' + !!S?.prompt + ', pending ' + !!S?.pending + ', last ' + JSON.stringify((S?.timeline ?? []).slice(-6).map((x) => x.type))); }
    await new Promise((r) => setTimeout(r, 40));
  }
};`;
export const setPace = (p, v) => p.evaluate((x) => { localStorage.setItem('hextable.pace', JSON.stringify(x)); window.hextable.timeline.setPace(window.hextable.pace()); }, v);


// A fight whose order is chosen, not waited for (#1892): `n` or more living foes take their turns one after another from the turn this leaves it on, a foe's. The old way started fights
// until the dice happened to put three foes in a row, and said so when twenty-four fights did not. Here the party and the foes are made whole (setHp brings back the dead), the fight is
// started beside a foe, the foes are made up to `n` by spawning goblins if the fight holds fewer (they join it), every hero is set aside to the end of the round with `endKeep` (the DM's
// stepAway: the heroes' places in the order are at the end, for good), the foes' turns are ended one by one until the heroes are all there and a foe is up, and the heroes are brought
// back (stepBack). The order is then the foes, then the heroes: the run is as long as the foes are many, and a hero's turn follows it. Leaves the page at pace `instant`; returns { pc, foe, run }.
export async function foeRun(page, n) {
  await setPace(page, 'instant');
  const ids = await page.evaluate(() => {
    const h = window.hextable, alive = (e) => e.hp > 0 && !e.dead;
    document.getElementById('dm-auto').checked = false;
    if (h.state.encounter) h.act({ type: 'endEncounter' });
    for (const e of Object.values(h.state.entities)) if ((e.kind === 'pc' || e.side === 'foe') && (e.dead || e.hp < e.maxHp)) h.act({ type: 'setHp', actor: e.id, hp: e.maxHp });
    const foe = Object.values(h.state.entities).find((e) => e.side === 'foe' && alive(e) && !e.hidden && (e.attacks?.length || e.actions?.length));
    return { pc: Object.values(h.state.entities).find((e) => e.kind === 'pc' && alive(e)).id, foe: foe.id };
  });
  await placeBeside(page, ids.pc, ids.foe);
  await page.evaluate((f) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[f].pos }), ids.foe);
  await calm(page);
  const foesIn = () => page.evaluate(() => { const S = window.hextable.state; return S.encounter.order.filter((o) => S.entities[o.id].side === 'foe' && S.entities[o.id].hp > 0 && !S.entities[o.id].dead).length; });
  for (let k = 0; k < n && (await foesIn()) < n; k++) {
    await spawnNear(page, 'goblin-warrior', { near: ids.foe });
    await calm(page);
  }
  if ((await foesIn()) < n) throw new Error(`fewer than ${n} foes in the fight`);
  const heroes = await page.evaluate(() => window.hextable.state.encounter.order.map((o) => o.id).filter((id) => window.hextable.state.entities[id].side === 'party'));
  for (const id of heroes) { await page.evaluate((i) => window.hextable.act({ type: 'stepAway', actor: i, how: 'endKeep' }), id); await calm(page); }
  const look = () => page.evaluate(() => {
    const S = window.hextable.state, E = S.encounter, o = E.order, up = (id) => S.entities[id].hp > 0 && !S.entities[id].dead;
    let run = 0; for (let j = E.turn; j < o.length && S.entities[o[j].id].side === 'foe' && up(o[j].id); j++) run++;
    const cur = o[E.turn].id, firstHero = o.findIndex((x) => S.entities[x.id].side === 'party');
    return { cur, run, side: S.entities[cur].side, home: o.slice(firstHero).every((y) => S.entities[y.id].side === 'party'), round: E.round };
  });
  let at = await look();
  for (let i = 0; i < 40 && !(at.side === 'foe' && at.run >= n && at.home); i++) {      // foes still to take a turn before the heroes are all at the end: end their turns, one at a time
    if (at.side === 'foe') await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), at.cur);
    await calm(page);
    at = await look();
  }
  if (!(at.side === 'foe' && at.run >= n && at.home)) throw new Error(`the order could not be set: a run of ${at.run} foes at ${at.cur} (${at.side}), round ${at.round}`);
  for (const id of heroes) if (await page.evaluate((i) => !!window.hextable.state.entities[i].away, id)) { await page.evaluate((i) => window.hextable.act({ type: 'stepBack', actor: i }), id); await calm(page); }
  return { ...ids, foe: at.cur, run: at.run };
}

// ---------- the monsters' pause at pace `instant` (#1862) ----------
// The smoke passes play every page at pace `instant`, and many of them were paced by the DM's screen waiting 800 ms after each monster step. The game now
// waits 150 ms at `instant` (packages/client/pace.js: whoever picks Instant should not wait longest), which would make the passes race the monsters, the
// ones that let monsters act by themselves most of all. So every context the runner makes asks for the old pause by a device preference only the smoke
// passes set: `hextable.aiPauseInstant` (pace.js `AI_PAUSE_PREF`), in ms, read at pace `instant` and nowhere else. A pass about pacing that plays at
// `wait` is not touched by it. Change the number here, once, and nowhere in a pass; CI's timing stays what it was.
export const SMOKE_AI_PAUSE_INSTANT = 800;
export const slowAi = (ctx) => ctx.addInitScript(([k, ms]) => { try { localStorage.setItem(k, JSON.stringify(ms)); } catch { /* storage unavailable */ } }, ['hextable.aiPauseInstant', SMOKE_AI_PAUSE_INSTANT]);

// ---------- seeds and places ----------
// SMOKE_SEED=<n> plays the valley of seed n in every context the runner makes (scripts/smoke.mjs calls this from its newContext): the game takes
// a random seed per solo game (transport.js), so a map a step failed on can be replayed. Only the Math.random() that transport.js makes the seed
// with is bent; the page's other calls stay random. A hosted table takes the server's seed, which this cannot set.
export const seeded = (ctx) => (process.env.SMOKE_SEED
  ? ctx.addInitScript((n) => { const real = Math.random; Math.random = () => (new Error().stack.includes('transport.js') ? n / 1e9 + 1e-10 : real()); }, Number(process.env.SMOKE_SEED))
  : null);

// #2109: a device that knows the game: no first-steps lines in the hint bar, and End turn does not ask about an unused turn. Every context the runner makes starts so (scripts/smoke.mjs), or each pass
// that ends a turn at once would only be asked, and the lines would stand over what a pass taps. A choice already made is kept; the pass about both (firststeps) takes them off with `newcomer`.
const KNOWS = { 'hextable.firstSteps': { done: [], hidden: true }, 'hextable.askEndTurn': false };
export const oldHand = (ctx) => ctx.addInitScript((o) => { try { if (sessionStorage.getItem('smoke.newcomer')) return; for (const [k, v] of Object.entries(o)) if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } }, KNOWS);
// Called before the context's first page: a first visit, once (what the page keeps afterwards is kept over a reload).
export const newcomer = (ctx) => ctx.addInitScript((ks) => { try { if (sessionStorage.getItem('smoke.newcomer')) return; sessionStorage.setItem('smoke.newcomer', '1'); for (const k of ks) localStorage.removeItem(k); } catch { /* storage unavailable */ } }, Object.keys(KNOWS));

// The hexes near a place where the engine takes a spawn of `tpl` (a monster id), nearest first, asked of the page's own engine on this map. Never a
// fixed offset: each game's map is random, and a tree, water or another creature on the hex refuses the spawn. Options:
//   near: { q, r } or a creature id, the centre of the search (a creature's own hex is skipped); min/radius: distance from it in hexes (default 1..6);
//   sightFrom: a creature id that must have a line (not blocked by walls) to the new creature; range: feet from `sightFrom` (or from `near`) at most;
//   within: { center, radius }, the new creature must lie inside (a fight's arena); name: a name for the spawn, passed on; extra: more fields of the spawn action (`hidden: true`).
// Returns { spots: [hex...], error }, `error` being the engine's own last refusal when no hex took it.
export const spotsFor = (page, tpl, opts = {}) => page.evaluate(async ([t, o]) => {
  const { apply } = await import('./shared/engine.js'), { gridOf } = await import('./shared/grid.js'), { inSight } = await import('./shared/sight.js');
  const S = window.hextable.state, G = gridOf(S.map), DM = { role: 'dm', userId: 'dm' };
  const at = (v) => (typeof v === 'string' ? S.entities[v].pos : v);
  const c = at(o.near), from = o.sightFrom ? S.entities[o.sightFrom] : null, out = [];
  let error = null;
  for (const h of G.range(c, o.radius ?? 6)) {
    if (G.dist(c, h) < (o.min ?? 1)) continue;
    if (o.within && G.dist(o.within.center, h) > o.within.radius) continue;
    if (o.range != null && G.dist(from ? from.pos : c, h) * 5 > o.range) continue;
    const clone = structuredClone({ ...S, timeline: [] });
    const r = apply(clone, { type: 'spawn', monster: t, at: h, ...(o.name ? { name: o.name } : {}), ...(o.extra ?? {}) }, DM);
    if (!r.ok) { error = r.error; continue; }
    if (from && !inSight(clone.map, from.pos, clone.entities[r.events.find((x) => x.type === 'spawned').id].pos)) { error = 'no line of sight'; continue; }
    out.push(h);
  }
  out.sort((a, b) => G.dist(c, a) - G.dist(c, b) || a.r - b.r || a.q - b.q);
  return { spots: out, error };
}, [tpl, opts]);

// Puts the existing creature `actor` on a hex beside `near` (a creature id), asked of the engine: each of the six neighbours is tried on a copy of the
// state (a tree, water or somebody standing there refuses the placing, and the engine may land the creature on another hex than the one asked), and the
// first that leaves `actor` one hex from `near` is taken. Requires the creature to stand beside `near` afterwards; fails with the engine's own last refusal.
// Runs on the page that holds the game (the DM's); returns the hex.
export async function placeBeside(page, actor, near) {
  const r = await page.evaluate(async ([a, n]) => {
    const { apply } = await import('./shared/engine.js'), { gridOf } = await import('./shared/grid.js');
    const h = window.hextable, S = h.state, G = gridOf(S.map), DM = { role: 'dm', userId: 'dm' }, c = S.entities[n].pos;
    let error = null, pick = null;
    for (const t of G.range(c, 1)) {
      if (G.dist(c, t) !== 1) continue;
      const clone = structuredClone({ ...S, timeline: [] }), res = apply(clone, { type: 'place', actor: a, to: { q: t.q, r: t.r } }, DM);
      if (!res.ok) { error = res.error; continue; }
      if (G.dist(c, clone.entities[a].pos) !== 1) { error = 'the engine landed it on a hex that is not beside'; continue; }
      pick = t; break;
    }
    if (!pick) return { error: error ?? 'no neighbouring hex' };
    h.act({ type: 'place', actor: a, to: { q: pick.q, r: pick.r } });
    const t0 = Date.now();
    while (Date.now() - t0 < 5000) {
      const p = h.state.entities[a].pos;
      if (G.dist(c, p) === 1) return { pos: p };
      await new Promise((x) => setTimeout(x, 50));
    }
    return { error: `placed at ${JSON.stringify(pick)} and it did not stand beside: toast "${document.getElementById('toast')?.textContent ?? ''}"` };
  }, [actor, near]);
  if (r.error) throw new Error(`${actor} could not be placed beside ${near} on this map: ${r.error}`);
  return r.pos;
}

// Spawns `tpl` on the first hex spotsFor finds and requires the creature to exist afterwards; returns its id. Fails with the game's own words:
// the engine's last refusal when there is no hex, or the table's toast when the spawn was sent and nothing appeared.
export async function spawnNear(page, tpl, opts = {}) {
  const { spots, error } = await spotsFor(page, tpl, opts);
  if (!spots.length) throw new Error(`no hex near ${JSON.stringify(opts.near)} on this map takes a ${tpl}${opts.sightFrom ? ' in sight of ' + opts.sightFrom : ''}: ${error ?? 'none in range'}`);
  const before = await page.evaluate(() => Object.keys(window.hextable.state.entities));
  await page.evaluate(([t, at, n, x]) => window.hextable.act({ type: 'spawn', monster: t, at, ...(n ? { name: n } : {}), ...x }), [tpl, spots[0], opts.name ?? null, opts.extra ?? {}]);
  const made = async () => (await page.evaluate((b) => Object.keys(window.hextable.state.entities).filter((k) => !b.includes(k)), before));
  try { await wait(page, (b) => Object.keys(window.hextable.state.entities).some((k) => !b.includes(k)), before, 5000); }
  catch { throw new Error(`the ${tpl} was not made at ${JSON.stringify(spots[0])}: toast "${await page.evaluate(() => document.getElementById('toast')?.textContent ?? '')}"`); }
  return (await made())[0];
}

// Tap a creature on the map where the renderer says it is, and make sure the renderer picked IT: a party pawn between the camera and the target takes the
// tap, so the view is turned and the creature focused again until a tap lands on it (the guard paneltabs.mjs has, DEBT T30). `fail` is told what was seen.
export async function tapGuarded(page, touch, target) {
  const ev = (f, a) => page.evaluate(f, a);
  await ev((t) => { const R = window.hextable.R; window.__tap = R.onTap; window.__hits = []; R.onTap = (h) => { window.__hits.push(h.id ?? null); if (h.id === t) window.__tap(h); }; }, target);
  try {
    const turns = [0, Math.PI / 3, -Math.PI / 3, Math.PI / 2, -Math.PI / 2, (2 * Math.PI) / 3, (-2 * Math.PI) / 3, Math.PI];
    const why = [];      // what became of each view: the next failure says whether the target was off screen, under a panel, or tapped and not picked
    for (let k = 0; k < turns.length; k++) {
      if (k > 0) await ev(([t, turn]) => { const R = window.hextable.R; R.focus(t, true); R.face((window.__yaw0 ??= R.cameraAngles().yaw) + turn, true); }, [target, turns[k]]);
      await settle(page, target);
      await viewStill(page).catch(() => {});      // a drawer or dock still moving shifts the picture between the look-up and the tap (the pick then finds nothing and the renderer says nothing)
      const pt = await ev((i) => window.hextable.R.screenOf(window.hextable.state.entities[i].pos), target);
      if (!pt || pt.x < 5 || pt.y < 5) { why.push(`view ${k}: ${pt ? `off screen at ${Math.round(pt.x)},${Math.round(pt.y)}` : 'no screen point'}`); continue; }
      const top = await ev(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? (e.id || e.tagName) : null; }, [pt.x, pt.y]);
      if (top !== 'gl') { why.push(`view ${k}: under #${top} at ${Math.round(pt.x)},${Math.round(pt.y)}`); continue; }      // off screen or under a panel: another view
      for (let again = 0; again < 2; again++) {      // a tap the picker misses is made once more after the view is still: a tap that picks nothing calls nobody
        await ev(() => { window.__hits = []; });
        await tapAt(page, touch, pt.x, pt.y);
        await wait(page, () => window.__hits.length > 0, null, 3000).catch(() => {});
        const hits = await ev(() => window.__hits);
        if (hits.includes(target)) return;
        why.push(`view ${k}: tapped ${Math.round(pt.x)},${Math.round(pt.y)}, landed on ${JSON.stringify(hits)}`);
        if (hits.length) break;
        await viewStill(page).catch(() => {});
      }
    }
    throw new Error(`no view of the map puts ${target} where a tap reaches it (taps landed on ${JSON.stringify(await ev(() => window.__hits))}; ${why.join('; ')})`);
  } finally { await ev(() => { window.hextable.R.onTap = window.__tap; delete window.__yaw0; }); }
}


// The build screen is one accordion (pickui.js, #603): a section's controls are on the page only while it is open. Open one (a no-op if it is open).
export async function openSec(page, id) { const bar = `#qb-acc-bar-${id}`; if ((await page.getAttribute(bar, 'aria-expanded')) !== 'true') await page.click(bar); }
// The two skills and the Fighting Style a level 1 to 20 Fighter needs, ticked in the open build screen.
export async function fighterBasics(page) {
  await openSec(page, 'skills');
  for (const k of ['athletics', 'perception']) await page.check(`#qb-skill-${k}`);
  if (await page.$('#qb-acc-bar-choices')) { await openSec(page, 'choices'); await page.check('#qb-choice-fighting-style--defense'); }
}

// #750: the d20 confirms what waits (its ring is dashed and pulses while `#btn-menu.waiting`; its spoken name is "Confirm <what>"). Tap or click it.
export const waitDie = (page, on = true, timeout = 8000) => page.waitForFunction((v) => document.getElementById('btn-menu').classList.contains('waiting') === v, on, { timeout });
export const tapDie = async (page, touch) => { await waitDie(page); await (touch ? page.locator('#btn-menu').tap() : page.locator('#btn-menu').click()); };

// #750 part 2: the choices an armed spell waits for are on the character's sheet (`#ap-choices`, at the top of the open section), not in the aim bar. What one group of them shows:
// each option { v, label, on (the one the die uses), off (greyed), why (its reason in words) }, the usable values, the chosen one, the smallest option's height, and where the block sits.
export const choiceView = (page, group) => page.evaluate((g) => {
  const box = document.getElementById('ap-choices'), btns = box ? [...box.querySelectorAll(`[data-ch="${g}"]`)] : [];
  const all = btns.map((b) => ({ v: b.dataset.v, label: b.textContent.trim(), on: b.getAttribute('aria-checked') === 'true', off: b.getAttribute('aria-disabled') === 'true', why: b.dataset.why }));
  return { old: !!document.getElementById('hint-pick') || !!document.getElementById('hint-slot'), shown: !!box && !box.hidden && box.getClientRects().length > 0,
    inDrawer: !!box && document.getElementById('drawer').contains(box), first: box?.parentElement?.firstElementChild?.id ?? '', pane: box?.parentElement?.id ?? '',
    all, usable: all.filter((o) => !o.off).map((o) => o.v), on: all.find((o) => o.on)?.v ?? '', minH: btns.length ? Math.min(...btns.map((b) => b.getBoundingClientRect().height)) : 0 };
}, group);

// Ends turns, one at a time, until the turn is `who`'s (#1578). Each step is made in the page in one go: it reads whose turn it is and sends that creature's endTurn only if
// it is not `who`'s, so a read gone stale can never end the turn we are waiting for; then it waits for the turn to be someone else's (a refused endTurn or a lost one fails here,
// naming the creature, not forty steps later). With `leave` the turn it starts on is ended even if it is `who`'s (the next lap). `also` are other windows (a player's) that must show
// the same turn before it returns, so a wait for what the turn brings does not run against a window still a step behind.
export async function passTo(page, who, { leave = false, also = [], timeout = 20000 } = {}) {
  const idle = (p) => wait(p, () => window.hextable.waiting === 0 && !window.hextable.timeline.busy(), null, timeout);
  const at = (p, w) => wait(p, (x) => { const E = window.hextable.state.encounter; return !!E && E.order[E.turn]?.id === x; }, w, timeout);
  for (let i = 0; i < 60; i++) {
    await idle(page);
    const cur = await page.evaluate(([w, force]) => {
      const E = window.hextable.state.encounter;
      if (!E) return { over: true };
      const c = E.order[E.turn]?.id;
      if (c === w && !force) return { at: true, cur: c };
      window.hextable.act({ type: 'endTurn', actor: c });
      return { cur: c };
    }, [who, leave && i === 0]);
    if (cur.over) throw new Error('the fight ended while turns were passed');
    if (cur.at) { for (const p of also) await at(p, who); return; }
    await wait(page, (c) => { const E = window.hextable.state.encounter; return !E || E.order[E.turn]?.id !== c; }, cur.cur, timeout);
  }
  throw new Error(`it never became ${who}'s turn`);
}


// End turn the way a person does it (docs/specs/menu.md, Decision 3): one button beside the die, there only on a turn this person runs, whether the sheet is out or in.
export const endTurnUi = async (page, touch = false) => {
  await page.waitForFunction(() => { const e = document.getElementById('turn-end'); return !!e && !e.hidden && e.getClientRects().length > 0; }, null, { timeout: 8000 });
  await (touch ? page.locator('#turn-end').tap() : page.locator('#turn-end').click());
};
