// The one script of popout.html (#626, docs/specs/popout-windows.md), the page a pop-out window opens with `#popout=`. A pop-out is never an owner: it loads this, the
// channel, its panel and nothing of the game (no transport, no app.js, no renderer), and reads and writes neither the seat nor the solo save.
import { LIMITS, newId, popEnd, readHash } from './popchannel.js';

const HOSTS = { turns: 'tracker', log: 'log', dice: 'dicepanel', character: 'sheet' };      // the panel's element, by the id the main window's style sheets know it by
const GONE = { closed: 'The main window closed.', silent: 'The main window closed.', gone: 'You left the table in the main window.', other: 'The table this window showed is gone: the main window is playing another game.' };

// The pop-out page. `load()` gives { PANELS, THEMES, installPacks } (popout-panels.js); a test hands its own, with a fake window and channel.
export async function shell({ win, hash, load, BC = win.BroadcastChannel }) {
  const doc = win.document, params = readHash(hash);
  doc.body.className = 'popout';
  doc.body.innerHTML = '<header id="pop-head"><strong id="pop-title">Hextable</strong><span id="pop-note" role="status"></span></header>'
    + '<div id="pop-gone" role="alert" hidden><span id="pop-gone-words"></span> <a id="pop-open" href="./">Open the game here</a></div>'
    + (params ? `<section id="${HOSTS[params.panel]}"></section>` : '');
  const $ = (id) => doc.getElementById(id);
  const say = (words) => { $('pop-note').textContent = words; };
  if (!params || typeof BC !== 'function') { say('This window\u2019s address is not a pop-out window.'); $('pop-gone').hidden = false; return null; }
  const { PANELS, THEMES, installPacks } = await load();
  const spec = PANELS[params.panel], host = $(HOSTS[params.panel]);
  $('pop-title').textContent = spec.title;
  doc.title = `Hextable: ${spec.title}`;
  let view = null, ui = {}, uiWas = '', note = '', end = null, panel = null;
  const waiting = () => (ui.waiting ? 'Waiting for the main window' : '');
  const draw = () => { if (view) panel.update(view, ui); };
  const look = (id) => { for (const [k, v] of Object.entries(THEMES[id]?.ui ?? {})) doc.documentElement.style.setProperty(k, v); };
  const grey = (why) => {
    doc.body.classList.toggle('pop-grey', !!why);
    host.inert = !!why;
    $('pop-gone').hidden = !why;
    $('pop-gone-words').textContent = why ? GONE[why] : '';
    if (why === 'gone') win.close();      // the table is left for good (Decision 4); if the browser will not close it, the words stay
  };
  panel = spec.mount(host, {
    send(action) {
      say('Pending\u2026'); note = '';
      return end.send(action).then((a) => { note = a.ok ? '' : a.error; say(note || waiting()); return a; });
    },
    focus(what, sheet = false) { end.focus(what, sheet); say(sheet ? 'The sheet is open in the main window.' : 'Shown on the map window.'); },
    note(words) { note = words; say(words); },
    older(fight) { end.older(fight); },
    title(words) { $('pop-title').textContent = words; doc.title = `Hextable: ${words}`; },      // the sheet names its character, for the Alt-Tab list
  });
  end = popEnd({
    BC, id: params.id, pid: newId(win.crypto).slice(0, 16), panel: params.panel,
    on: {
      state(m) { grey(null); view = { you: m.you, state: m.state }; installPacks(m.packs); draw(); },
      events() {},       // the turn order shows the state; the log and the dice are sent ready to show, below
      log(model) { panel.log?.(model); },
      throws(groups) { panel.throws?.(groups); },
      past(groups) { panel.past?.(groups); },
      ui(m) {
        const { v, type, raise, ...next } = m;
        if (raise === params.panel) win.focus();
        ui = next;
        look(ui.theme);
        say(note || waiting());
        const now = JSON.stringify(ui);
        if (now !== uiWas) { uiWas = now; draw(); }      // the heartbeat says the same again: nothing is redrawn under a finger
      },
      gone: grey,
    },
  });
  if (!view) say('Waiting for the main window');
  const timer = win.setInterval(() => end.tick(), LIMITS.ping);
  win.document.addEventListener('visibilitychange', () => { if (!doc.hidden) end.tick(); });
  win.addEventListener('pagehide', () => end.bye());
  win.addEventListener('resize', () => { try { win.localStorage.setItem(`hextable.popout.${params.panel}`, JSON.stringify({ w: win.innerWidth, h: win.innerHeight })); } catch { /* storage off */ } });
  return { end, stop() { win.clearInterval(timer); end.close(); panel.destroy(); } };
}

if (globalThis.document && globalThis.location) shell({ win: window, hash: location.hash, load: () => import('./popout-panels.js') });
