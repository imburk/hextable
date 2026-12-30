// Pop-out windows (#626, docs/specs/popout-windows.md): the channel between the window that holds the game (the owner) and its pop-outs, both ends. No imports: the
// pop-out page loads it before anything else, and the tests hand it a fake channel class (as `claimWriter` takes `BC`).
//   pop-out -> owner:  hello { pid, panel, need }   act { pid, id, action }   focus { pid, what, sheet }   older { pid, fight }   bye { pid }
//   owner -> pop-out:  state { seq, fresh, you, state, packs }   events { seq, events }   ui { ... }   log { log }   throws { seq, groups }   past { seq, groups }   bye { gone }
//                      ack { pid, re, ok, code?, error? }
// `log` is the owner's own log, line by line as it wrote them, and `throws` the dice it was given to throw: a pop-out derives neither, so it can show nothing the owner does not.
// `past` is the last throws the owner's window has had since the table was joined, for a dice window to write (not throw) as it opens (#2299).
// What the owner is sent is untrusted (Decision 9): a closed list of types with exactly these fields, a size cap, and at most `perSecond` messages a second from one
// pop-out. Anything else is dropped and counted, not answered. The pop-out drives the liveness (`hello` every `ping`), since a hidden owner window's timers are slowed
// by the browser and its message handlers are not.
// A main window that was closed and opened again has a new channel id (#2317). On one channel every window of this origin shares, a pop-out that lost its owner asks
// for its seat (`seek { seat }`), and a main window in that seat says where it is (`here { seat, id }`), also as soon as it first has the seat. The pop-out moves
// there only when it has lost its owner and the seat is the one it was showing, so a player's window is never handed the DM's view. A solo seat also names the save's game
// (`you.save`, #2354): a window playing another one is not followed, and the pop-out says its table is gone while it goes on asking; a window that only looks has no seat.
export const PROTOCOL = 1;
export const PANELS = ['turns', 'log', 'dice', 'character'];       // `character` is the sheet
export const LIMITS = { bytes: 6 * 1024, action: 4 * 1024, perSecond: 20, pops: 16, ping: 3000, silence: 10000, expire: 15000, answer: 20000 };
export const channelName = (id) => `hextable.pop.${id}`;
export const SEATS = 'hextable.pop.seats';
// Who a view is for: a table's `userId` is random for each seat and kept by Rejoin; solo's is always the same, so its `save` tells one game from another (null: no seat).
export const seatOf = (you) => (typeof you?.userId !== 'string' || !you.userId || you.save === null ? null : `${you.role}:${you.userId}${you.save ? `:${you.save}` : ''}`);
// The same place in another game: two solo seats that differ only in the save.
const otherSave = (a, b) => { const x = String(a).split(':'), y = String(b).split(':'); return x.length === 3 && y.length === 3 && x[0] === y[0] && x[1] === y[1] && x[2] !== y[2]; };
export const isChannelId = (v) => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v);
export const newId = (crypto = globalThis.crypto) => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
export const popHash = (id, panel) => `#popout=${id}&panel=${panel}`;
export function readHash(hash) {
  const m = /^#popout=([0-9a-f]{32})&panel=([a-z]+)$/.exec(String(hash));
  return m && PANELS.includes(m[2]) ? { id: m[1], panel: m[2] } : null;
}

const SHAPES = { hello: ['panel', 'need'], act: ['id', 'action'], focus: ['what', 'sheet'], older: ['fight'], bye: [] };
const isPid = (v) => typeof v === 'string' && /^[0-9a-f]{8,32}$/.test(v);
const isMessageId = (v) => (Number.isSafeInteger(v) && v > 0) || (typeof v === 'string' && v.length > 0 && v.length <= 64);
const bytes = (v) => { try { return new TextEncoder().encode(JSON.stringify(v)).length; } catch { return Infinity; } };
const plain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
function sound(m, known) {
  if (!plain(m) || m.v !== PROTOCOL || !Object.hasOwn(SHAPES, m.type) || !isPid(m.pid) || bytes(m) > LIMITS.bytes) return false;
  if (Object.keys(m).sort().join() !== ['v', 'type', 'pid', ...SHAPES[m.type]].sort().join()) return false;
  if (m.type === 'hello') return PANELS.includes(m.panel) && typeof m.need === 'boolean';
  if (m.type === 'focus') return typeof m.what === 'string' && m.what.length <= 64 && typeof m.sheet === 'boolean';
  if (m.type === 'older') return isMessageId(m.fight);      // a fight's number or name, as the log holds it
  if (m.type === 'act') return isMessageId(m.id) && plain(m.action) && typeof m.action.type === 'string' && known(m.action.type) === true && bytes(m.action) <= LIMITS.action;
  return true;
}

// The owner's end. `current()` is what a `state` carries ({ you, state, packs }, or null before there is one), `ui()` what a `ui` carries, `known(type)` whether the
// engine has that action, `act(action, reply)` sends it as the owner's own UI would and answers `reply({ ok, code?, error? })`, `focus(what, sheet)` shows it, `log()` is
// the owner's log (or null), `past()` the throws it keeps and `older(fight)` asks for one fight's lines as the owner's own log would. `who()` is the owner's `you`.
export function ownerEnd({ BC, id, now = Date.now, known, current, who = () => current()?.you, ui, act, focus, log = () => null, older = () => {}, past = () => [] }) {
  const seats = new BC(SEATS), channel = new BC(channelName(id)), pops = new Map();       // pid -> { panel, at, times }
  let seq = 0, fresh = true, dropped = 0, said = null;
  const here = (seat) => { try { seats.postMessage({ v: PROTOCOL, type: 'here', seat, id }); } catch { /* closed */ } };
  seats.onmessage = ({ data: m }) => { const seat = seatOf(who()); if (seat && plain(m) && m.v === PROTOCOL && m.type === 'seek' && m.seat === seat) here(seat); };
  // The first view of a seat: pop-outs left from a window that was closed are told at once, before anyone asks for a second window.
  const announce = () => { const seat = seatOf(who()); if (seat === said) return; said = seat; if (seat) here(seat); };
  const post = (type, body) => { try { channel.postMessage({ v: PROTOCOL, type, ...body }); } catch { /* not cloneable: nothing is sent */ } };
  const live = () => { const t = now(); for (const [pid, p] of pops) if (t - p.at > LIMITS.expire) pops.delete(pid); return pops; };
  const sendUi = (more) => post('ui', { ...ui(), ...more });
  const sendState = (isFresh) => { const c = current(); if (c) post('state', { seq, fresh: isFresh, you: c.you, state: c.state, packs: c.packs }); return !!c; };
  const sendLog = () => { const l = log(); if (l) post('log', { log: l }); };
  const sendPast = () => post('past', { seq, groups: past() });
  channel.onmessage = ({ data: m }) => {
    if (!sound(m, known)) { dropped++; return; }
    const t = now();
    let p = pops.get(m.pid);
    if (m.type === 'bye') { pops.delete(m.pid); return; }
    const isNew = !p;
    if (isNew) { if (live().size >= LIMITS.pops) { dropped++; return; } pops.set(m.pid, (p = { panel: null, at: t, times: [] })); }
    p.times = p.times.filter((x) => t - x < 1000);
    if (p.times.length >= LIMITS.perSecond) { dropped++; return; }
    p.times.push(t); p.at = t;
    if (m.type === 'hello') { p.panel = m.panel; sendUi(); if (isNew || m.need) { const sent = sendState(true); if (m.panel === 'log') sendLog(); if (m.panel === 'dice' && sent) sendPast(); } }
    else if (m.type === 'older') older(m.fight);
    else if (m.type === 'focus') focus(m.what, m.sheet);
    else if (m.type === 'act') {
      const re = m.id, pid = m.pid;
      act(JSON.parse(JSON.stringify(m.action)), (a) => post('ack', { pid, re, ok: a?.ok === true, ...(a?.ok !== true && { code: String(a?.code ?? 'refused').slice(0, 32), error: String(a?.error ?? '').slice(0, 300) }) }));
    }
  };
  const fanOut = (events, isNew) => {
    if (!live().size) return;
    sendUi();
    if (!sendState(fresh)) return;
    fresh = false;
    if (isNew && [...pops.values()].some((p) => p.panel === 'dice')) sendPast();       // a new game or table: its list, which is empty
    post('events', { seq, events });
  };
  return {
    // After each update of the owner's: the look first, then the whole view, then what happened `isNew`: a new game or table, to be taken whatever its number.
    update(events = [], isNew = false) {
      seq++; if (isNew) fresh = true;
      fanOut(events, isNew);
      announce();
    },
    ui() { if (live().size) sendUi(); },
    log() { sendLog(); },
    // The dice of the last update, sent once, after it.
    throws(groups) { if (groups.length && live().size) post('throws', { seq, groups }); },
    // `gone`: the table is left for good and the pop-outs close; without it the owner is closing or reloading, and they wait.
    bye(gone = false) { post('bye', { gone }); if (gone) { pops.clear(); fresh = true; said = null; } },
    has: (panel) => [...live().values()].some((p) => p.panel === panel),
    raise(panel) { sendUi({ raise: panel }); },
    get dropped() { return dropped; },
    close() { channel.onmessage = seats.onmessage = null; channel.close(); seats.close(); },
  };
}

// The pop-out's end. `on`: state(message), events(list), ui(message), log(model), throws(groups), past(groups), gone('closed' | 'gone' | 'silent' | 'other'). The shell calls `tick()` every `LIMITS.ping`.
export function popEnd({ BC, id, pid, panel, now = Date.now, on }) {
  const seats = new BC(SEATS), waiting = new Map();
  let channel = null, at = null, seat = null;       // the owner's channel, its id, and whose view is shown
  let seq = -1, have = false, gone = null, heard = now(), unanswered = 0, sent = 0, threw = -1;       // threw: the last update whose dice were thrown here
  const post = (type, body) => { try { channel.postMessage({ v: PROTOCOL, type, pid, ...body }); } catch { /* closed */ } };
  const answer = (re, a) => { const w = waiting.get(re); if (!w) return; waiting.delete(re); clearTimeout(w.timer); w.resolve(a); };
  const CLOSED = { ok: false, code: 'closed', error: 'The main window closed.' };
  const lose = (why) => { gone = why; for (const re of [...waiting.keys()]) answer(re, CLOSED); on.gone(why); };
  const hear = ({ data: m }) => {
    if (!plain(m) || m.v !== PROTOCOL || !['state', 'events', 'ui', 'log', 'throws', 'past', 'bye', 'ack'].includes(m.type)) return;      // another pop-out's words are not for this one
    heard = now(); unanswered = 0;
    if (m.type === 'state') {
      if (!Number.isInteger(m.seq) || (!m.fresh && m.seq <= seq)) return;       // older than what is shown
      if (m.fresh && m.seq < threw) threw = -1;       // a main window that was reloaded counts from the start again
      seq = m.seq; have = true; gone = null; seat = seatOf(m.you); on.state(m);
    } else if (m.type === 'events') { if (!gone && m.seq === seq) on.events(m.events); }       // of a view not held (a gap): the next state says it all
    else if (m.type === 'ui') on.ui(m);
    else if (m.type === 'log') on.log?.(m.log);
    else if (m.type === 'throws') { if (!gone && Number.isInteger(m.seq) && m.seq > threw) { threw = m.seq; on.throws?.(m.groups); } }      // each throw once
    else if (m.type === 'past') { if (!gone && Number.isInteger(m.seq) && Array.isArray(m.groups)) { threw = m.seq; on.past?.(m.groups); } }       // all there are up to here: none of them is thrown after
    else if (m.type === 'bye') lose(m.gone ? 'gone' : 'closed');
    else if (m.pid === pid) answer(m.re, m.ok ? { ok: true } : { ok: false, code: m.code, error: m.error });
  };
  const hello = () => { unanswered++; post('hello', { panel, need: !have || !!gone }); };
  const listen = (to) => {
    if (channel) { channel.onmessage = null; channel.close(); seq = threw = -1; }       // another main window counts from its own start
    at = to; channel = new BC(channelName(to)); channel.onmessage = hear;
  };
  // Only a window that lost its owner moves, and only to its own seat. One that was left for good ('gone') stays so.
  const lost = () => !!seat && (gone === 'closed' || gone === 'silent' || gone === 'other');
  seats.onmessage = ({ data: m }) => {
    if (!lost() || !plain(m) || m.v !== PROTOCOL || m.type !== 'here' || !isChannelId(m.id)) return;
    if (m.seat !== seat) { if (gone !== 'other' && otherSave(m.seat, seat)) lose('other'); return; }
    if (m.id !== at) listen(m.id);
    hello();
  };
  listen(id);
  hello();
  return {
    tick() {
      // Silence alone is not enough: a hidden pop-out's own ticks come slowly. It must have asked three times and heard nothing.
      if (!gone && unanswered >= 3 && now() - heard > LIMITS.silence) lose('silent');
      hello();
      if (lost()) { try { seats.postMessage({ v: PROTOCOL, type: 'seek', seat }); } catch { /* closed */ } }
    },
    send(action) {
      if (gone) return Promise.resolve(CLOSED);
      return new Promise((resolve) => {
        const re = ++sent, timer = setTimeout(() => answer(re, { ok: false, code: 'no-answer', error: 'The main window did not answer.' }), LIMITS.answer);
        timer.unref?.();
        waiting.set(re, { resolve, timer });
        post('act', { id: re, action });
      });
    },
    focus(what, sheet = false) { if (!gone) post('focus', { what, sheet }); },
    older(fight) { if (!gone) post('older', { fight }); },
    bye() { post('bye', {}); },
    close() { for (const re of [...waiting.keys()]) answer(re, CLOSED); channel.onmessage = seats.onmessage = null; channel.close(); seats.close(); },
  };
}
