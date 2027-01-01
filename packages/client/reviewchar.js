// Join with a character, and the DM's review (issue #2262; docs/specs/portable-characters.md, stage P8). The player picks a character (My characters, or a file) and it is
// sent to the table server as `offer`; the server alone reads it and makes the report (packages/server/README.md, "Characters people bring"). This file draws what the
// server says, to the DM (the review: Accept or Decline, `offerResult`) and to the player (the report on their own file and the outcome). It decides no rule.
// Text from a file or a report is only ever set as text. The top half is pure (no page), so a test can run it; `initReviewChar` draws.
import { loadList, classLine, readSheet, meterApart } from './mycharacters.js';
import { WORDS as METER, meterModel, drawModel } from './levelmeter.js';
import { HOMEBREW_CARRY } from './shared/characterfile.js';
import { CONTENT } from './shared/content/index.js';

// A Fantasy Grounds export picked where a character file is wanted (#2267): known by its name or its first letters; what to say of it ('' for any other).
export const fgWords = (name, head = '') => (/\.xml$/i.test(name) || /^\uFEFF?\s*<(\?xml|root\b)/.test(head)
  ? `${name} is a Fantasy Grounds file (.xml), not a character file. To import it, go back to the start page: My characters (under Tools), then Import a Fantasy Grounds file. Then join and offer that character.` : '');

// Not offered among a row's choices: `refuse` is Decline, `fork` is not made yet, and a homebrew piece's Deny or Allow is its own pair (homebrew.md, B8).
const NOT_OFFERED = ['refuse', 'fork', 'allow', 'deny'];
export const usable = (d) => d.can.filter((c) => !NOT_OFFERED.includes(c));
export const CHOICE_WORDS = Object.freeze({ without: 'Accept without it', 'stand-in': 'Use a stand-in', accept: 'Accept', raise: 'Accept; I raise it with Level up', hold: 'Hold it back' });
// A stand-in the table has the real piece for (`offer`, #2267): the table's piece is the choice already made.
export const choiceWords = (d, c) => (d.kind !== 'standin' ? CHOICE_WORDS[c] ?? c : c === 'use' ? `This table has ${d.offer?.name}: use it` : 'Keep the stand-in');

export const verdictWords = (v) => (v ? METER.verdicts[v] ?? METER.verdicts.broken : 'The history has not been checked.');
const isHomebrew = (d) => d.kind === 'piece' || (d.kind === 'version' && !!d.homebrew) || (d.kind === 'missing' && String(d.thing?.id ?? d.key.slice(d.key.indexOf(':') + 1)).startsWith('hb-'));
const className = (id) => CONTENT.classes[id]?.name ?? id;
export const offerWho = (o) => { const cls = (o.classes ?? []).filter(Boolean).map(className).join(' / '); return `${o.name}, level ${o.level}${cls ? ` ${cls}` : ''}`; };
// The level meter of an offer, from what the server sends the DM (`offer.meter`): a promise of its model, or null when nothing was sent. With a signed record the
// server's own verdict is drawn (this device cannot know the server's key); with none, the file's word is read here, and what the sheet has wrong is the report's to say.
export function offerMeter(o) {
  const m = o.meter;
  if (m?.result) return Promise.resolve(meterModel({ blocks: m.blocks }, m.result));
  if (!m?.born) return null;
  return meterApart({ cid: 'x'.repeat(22), born: m.born, sheet: o.sheet, blocks: [], keys: {} });
}
// Said of an offer whose history this server took further in another copy (`offer.continued`). No accusation: a copy is allowed.
export const CONTINUED = 'Continued here by another copy.';
// A server that signed the offered history, as the DM is told of it (`offer.signers`): the key id, and the operator's name for it when there is one.
export const signerWords = (s) => (s.operator
  ? `Server ${s.key}${s.name ? ` (${s.name})` : ''} is trusted at every table by this server's operator list.`
  : `Trust this server for this table: ${s.key}`);
// The pending line: "Kerrin, level 12 Wizard, signed by an unknown server, 3 differences, customs: coins and magic items". Customs only when the file is highlighted.
export function offerLine(o) {
  const history = verdictWords(o.verdict).replace(/\.$/, '');
  const parts = [offerWho(o), history.charAt(0).toLowerCase() + history.slice(1), `${o.differences} difference${o.differences === 1 ? '' : 's'}`];
  if (o.continued) parts.push(CONTINUED.toLowerCase().replace(/\.$/, ''));
  if (o.customs?.length) parts.push(`customs: ${o.customs.map((c) => c.toLowerCase()).join(' and ')}`);
  return parts.join(', ');
}
// A character file carries no wounds, so an arriving hero is rested (#2336).
export const RESTED = 'Arrives rested: full hit points and spell slots.';
// The warning that the table has a hero of this name already (`offer.same`, from the server): a line each.
export const sameWords = (o) => (o.same ?? []).map((h) => `This table already has a hero named ${h.name}: ${h.player ? `${h.player} plays it` : 'nobody plays it yet'}.`);
// What a row of the report says. The server's count of what is played by hand is worded for many: "1 is", not "1 are" (#2409).
export const detailWords = (d) => (d.key === 'tiers' ? String(d.detail).replace(/\b1 are for\b/, '1 is for').replace(/\b1 need some\b/, '1 needs some').replace(/\b1 features and magic items\b/, '1 feature or magic item') : d.detail);
// A name to tell an arriving hero from one here already (#2409): "Brenna 2", or the first number free. `taken`: the names of the heroes here. A sheet's name has 40 letters at most.
export function freeHeroName(name, taken = []) {
  const used = new Set(taken.map((n) => String(n).toLowerCase()));
  for (let n = 2; ; n++) { const out = `${name.slice(0, 39 - String(n).length)} ${n}`; if (!used.has(out.toLowerCase())) return out; }
}
// The action that gives the hero just let in the DM's name for it, or null while it is not here yet. A hero's name is on its sheet. `had`: the ids of the heroes before.
export function renameNew({ userId, name, had }, heroes) {
  const e = heroes.find((x) => x.owner === userId && !had.has(x.id));
  return e?.sheet ? { type: 'setSheet', actor: e.id, sheet: { ...structuredClone(e.sheet), name } } : null;
}
// The report in the order the screen shows it: customs, what must be decided, homebrew pieces, the rest.
export function reviewRows(report = []) {
  const customs = report.filter((d) => d.kind === 'customs');
  const pieces = report.filter(isHomebrew);
  const decide = report.filter((d) => !isHomebrew(d) && (d.kind === 'missing' || d.kind === 'level' || d.kind === 'sheet' || (d.kind === 'history' && (d.tick || !usable(d).length)) || (d.kind === 'standin' && !!d.offer)));
  return { customs, pieces, decide, info: report.filter((d) => !customs.includes(d) && !pieces.includes(d) && !decide.includes(d)) };
}
// ---------- Allow or Deny of a carried piece (homebrew.md, Decision 4) ----------
const pieceId = (d) => d.thing?.id ?? d.key.slice(d.key.indexOf(':') + 1);
export const allowable = (report = []) => report.filter((d) => d.can.includes('allow'));
// The rows `d` cannot come without: the other carried pieces it names that the report has (one the table holds has no row to wait for).
const needsOf = (report, d) => (d.needs ?? []).map((id) => report.find((x) => x !== d && isHomebrew(x) && x.kind !== 'version' && pieceId(x) === id)).filter(Boolean);
// The first thing `d` needs that can never be let in here, or undefined: then `d` cannot be either.
export const blockedBy = (report, d, seen = new Set()) => (seen.has(d.key) ? undefined : (seen.add(d.key), needsOf(report, d).find((x) => !x.can.includes('allow') || blockedBy(report, x, seen))));
// Ticks or unticks one piece in `state.allow`, tied to the pieces it goes with: allowing it allows what it needs, denying it denies what needs it (and
// `state.because` says why). Only the screen changes; nothing is let in until Accept.
export function setAllow(report, state, key, on) {
  state.allow ??= {}; state.because ??= {};
  const d = report.find((x) => x.key === key);
  if (!d || !d.can.includes('allow') || (on && blockedBy(report, d))) return state;
  state.allow[key] = on;
  delete state.because[key];
  if (on) { for (const x of needsOf(report, d)) if (!state.allow[x.key]) setAllow(report, state, x.key, true); }
  else for (const x of allowable(report)) if (state.allow[x.key] && needsOf(report, x).includes(d)) { setAllow(report, state, x.key, false); state.because[x.key] = d.what; }
  return state;
}
// "Allow all of this character's pieces": every piece that can be, on the screen only.
export function allowAll(report, state) { for (const d of allowable(report)) setAllow(report, state, d.key, true); return state; }
// What keeps Accept from being sent now: { why, key }, `key` the report's row where it is decided; null when it can. `state` is what the DM has chosen:
// { choices, coinsGp, holdItems, ack }.
export function blocked(report, state = {}) {
  for (const d of report) {
    if ((d.kind === 'missing' || d.kind === 'level' || d.kind === 'sheet' || d.kind === 'history') && !usable(d).length) return { why: `${d.what}: ${d.detail}`, key: d.key };
    if (d.tick && !state.ack) return { why: 'Tick that you have looked at its history first.', key: d.key };
  }
  const coins = report.find((d) => d.key === 'customs:coins');
  if (coins && state.choices?.[coins.key] === 'hold' && state.coinsGp !== undefined && !/^\d{1,8}$/.test(String(state.coinsGp))) return { why: 'Type the most coins to let in, in whole GP.', key: coins.key };
  return null;
}
export const blockedWhy = (report, state) => blocked(report, state)?.why ?? '';
// The `offerResult` that accepts, from the DM's choices. `allow` names the pieces to let in, and is always sent; a missing one that is not named the server takes off (denied
// unless allowed).
export function acceptMessage(userId, report, state = {}, note = '') {
  const choices = {}, msg = { userId, ok: true };
  for (const d of report) {
    const picked = state.choices?.[d.key];
    if (d.kind === 'customs') {
      if (picked && picked !== 'accept') choices[d.key] = picked;
      if (picked === 'hold' && d.key === 'customs:coins') msg.coins = Number(state.coinsGp ?? Math.floor(d.limit / 100)) * 100;
      if (picked === 'hold' && d.key === 'customs:items') msg.hold = (d.items ?? []).map((i) => i.id).filter((id) => state.holdItems?.[id] !== false);
    } else if ((d.kind === 'missing' && !isHomebrew(d)) || d.kind === 'level' || (d.kind === 'standin' && d.offer)) choices[d.key] = picked ?? usable(d)[0];
  }
  msg.choices = choices;
  msg.allow = allowable(report).filter((d) => state.allow?.[d.key]).map((d) => d.key);      // always: the server lets in exactly this
  if (state.ack && report.some((d) => d.key === 'history' && d.tick)) msg.ack = true;
  if (note.trim()) msg.note = note.trim();
  return msg;
}
// The DM's choices for an offer ({ file, choices, coinsGp, holdItems, ack, note }), kept while it is the same file (`offer.file` is its hash): the report changes
// with the table's settings, and then only a choice no longer offered is dropped. Another file starts again; the note stays.
export function carried(prev, offer) {
  if (!prev || prev.file !== offer.file) return { file: offer.file, choices: {}, holdItems: {}, note: prev?.note ?? '' };
  for (const key of Object.keys(prev.allow ?? {})) if (!offer.report.find((d) => d.key === key)?.can.includes('allow')) { delete prev.allow[key]; delete prev.because?.[key]; }
  for (const [key, c] of Object.entries(prev.choices)) if (!offer.report.find((d) => d.key === key)?.can.includes(c)) delete prev.choices[key];
  return prev;
}
// What a player is told of their own file, one sentence for the outcome.
export function outcomeWords(status, name, note = '') {
  const who = name || 'your character';
  if (status === 'dropped') return `Your offer of ${who} was let go: you have a character now.`;
  const head = status === 'waiting' ? `Waiting for the DM to read ${who}.`
    : status === 'refused' ? `The DM declined ${who}.`
      : status === 'changed' ? `The DM accepted ${who}, with changes.` : `The DM accepted ${who}.`;
  return note ? `${head} ${status === 'refused' ? 'Why' : 'Note'}: ${note}` : head;
}
// Whose outcome this is: the server names the offer it answers, which may not be the last one sent from here (a newer one still being checked).
export const answeredName = (msg, sent, mine) => msg.name ?? sent?.name ?? mine?.name ?? '';
// What `offer` is sent: the file as an object, so no escaping makes the message larger than the file and the server's frame holds any file it takes. Text that
// is not a JSON record goes as it is, for the server to say what is wrong with it. { character } or { problem }, in words, when it is too large to send.
export function offerPayload(text) {
  const tooBig = { problem: `That character is over ${HOMEBREW_CARRY.fileBytes / 1024} KB, more than a character file can be.` };
  try {
    let character = text;
    try { const o = JSON.parse(text); if (o && typeof o === 'object') character = o; } catch { /* not JSON */ }
    return new TextEncoder().encode(JSON.stringify(character)).length > HOMEBREW_CARRY.fileBytes ? tooBig : { character };
  } catch { return tooBig; }
}
// What of the player's own file was not brought in, a line each.
export const parkedWords = (parked = []) => parked.map((p) => (p.kind === 'coins' ? Object.entries(p.coins).map(([k, n]) => `${n} ${k.toUpperCase()}`).join(', ') : `${p.name} (${p.kind})`));
// A homebrew piece's line for its owner: while the DM has not answered it waits for them (#2293: the choice then is only the default); after, let in, removed or not let in.
export const pieceWords = (status, choice) => (status === 'waiting' ? (choice === 'allow' ? 'The DM means to let it in.' : 'It waits for the DM to decide.')
  : choice === 'allow' && status !== 'refused' ? 'Let in: it plays here.'
    : status === 'changed' || status === 'accepted' ? 'Removed: the character plays without it.' : 'Not let in: the character plays without it.');

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.filter(Boolean));
  return e;
}
const reading = (r) => (r ? el('details', { class: 'rc-reading' }, el('summary', { text: `Read ${r.title ?? 'it'}` }), el('ul', {}, ...[...(r.lines ?? []), ...(r.doesNot ?? [])].map((t) => el('li', { text: String(t) })))) : null);
const row = (d, ...more) => el('li', { class: 'rc-row', 'data-key': d.key }, el('b', { text: d.what }), el('p', { text: detailWords(d) }), ...more);

// `getT()` is the transport in use; `levelControl()` is the app's own "the adventure's levels" control. Returns what app.js calls.
// `heroes()`: the table's heroes, as the DM is sent them. `rename(action)` sends it: 'busy' while beats play, to be tried again.
export function initReviewChar({ getT, levelControl = () => null, toast = () => {}, heroes = () => [], rename = () => false }) {
  const overlay = (id, label) => { const box = el('div', { id, class: 'rc-overlay', hidden: true }, el('div', { class: 'rc-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': label, tabindex: '-1' })); document.body.append(box); return box; };
  const picker = overlay('rc-pick', 'Choose a character'), review = overlay('rc-review', 'Review a character'), outcome = overlay('rc-outcome', 'Your character');
  const card = (box) => box.firstChild;
  const show = (box) => { box.hidden = false; card(box).scrollTop = 0; card(box).focus({ preventScroll: true }); };
  for (const box of [picker, review, outcome]) box.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); box.hidden = true; } });

  // ----- the player -----
  let mine = null;          // what the server last said of my offer: { status, report, note, name }
  let sent = null;          // { name } of the last offer sent from here
  let inFlight = false;     // until the server answers it: an error then is about it
  let problem = '';
  const fileInput = el('input', { type: 'file', id: 'rc-file', accept: '.json,application/json,.xml,text/xml,application/xml', hidden: true });
  document.body.append(fileInput);
  let chosen = () => {};
  const picked = (text, name) => { picker.hidden = true; chosen({ text, name }); };
  fileInput.onchange = async () => {
    const f = fileInput.files?.[0]; fileInput.value = '';
    if (!f) return;
    let head = ''; try { head = await f.slice(0, 200).text(); } catch { /* said below, when the whole is read */ }
    const fg = fgWords(f.name.slice(0, 80), head);
    if (fg) { card(picker).querySelector('#rc-pick-problem')?.remove(); const p = el('p', { class: 'rc-problem', id: 'rc-pick-problem', role: 'alert', text: fg }); card(picker).querySelector('.rc-actions').before(p); p.scrollIntoView({ block: 'nearest' }); return; }
    if (f.size > HOMEBREW_CARRY.fileBytes) return toast(`${f.name} is over ${HOMEBREW_CARRY.fileBytes / 1024} KB, more than a character file can be.`);
    let text; try { text = await f.text(); } catch { return toast(`${f.name} could not be read.`); }
    let name = ''; try { name = String(JSON.parse(text)?.sheet?.name ?? '').slice(0, 40); } catch { /* the server says what is wrong with it */ }
    picked(text, name);
  };
  // Choose a character: `onChosen({ text, name })`. Nothing is sent from here.
  function pick(onChosen) {
    chosen = onChosen;
    const { list, error } = loadList();
    card(picker).replaceChildren(...[el('h2', { text: 'Choose a character' }),
      el('p', { class: 'note', text: 'The DM is shown a report on it and lets it in or not. You keep your own copy either way.' }),
      error ? el('p', { class: 'note', text: error }) : null,
      list.length ? el('ul', { class: 'rc-list' }, ...list.map((f) => el('li', {}, el('span', {}, el('b', { text: f.sheet.name }), el('small', { text: classLine(f.sheet) })), el('button', { type: 'button', class: 'rc-offer-mine', text: 'Offer this one', onclick: () => picked(JSON.stringify(f), f.sheet.name) }))))
        : el('p', { class: 'note', text: 'My characters on this device is empty. Choose a character file.' }),
      el('div', { class: 'rc-actions' }, el('button', { type: 'button', id: 'rc-from-file', text: 'Choose a character file', onclick: () => fileInput.click() }), el('button', { type: 'button', class: 'quiet', id: 'rc-pick-cancel', text: 'Cancel', onclick: () => { picker.hidden = true; } }))].filter(Boolean));
    show(picker);
  }
  function send({ text, name }) {
    const { character, problem: why } = offerPayload(text);
    if (why) { problem = why; if (document.getElementById('lobby').hidden) toast(why); return drawMine(); }
    problem = ''; sent = { name }; inFlight = true;
    getT()?.offer?.(character);
    drawMine();
  }
  const ownList = () => (mine?.report?.length ? el('ul', { class: 'rc-rows' }, ...mine.report.map((d) => row(d, reading(d.reading), d.choice ? el('p', { class: 'rc-piece', text: pieceWords(mine.status, d.choice) }) : null))) : null);
  // The box on the waiting card: the offer, what became of it and the report on the player's own file.
  function drawMine() {
    const box = document.getElementById('lobby-offer'); if (!box) return;
    box.replaceChildren(...[
      problem ? el('p', { class: 'rc-problem', id: 'rc-problem', role: 'alert', text: problem }) : null,
      mine ? el('p', { id: 'rc-mine', 'data-status': mine.status, text: outcomeWords(mine.status, mine.name, mine.note) }) : sent ? el('p', { text: `Sending ${sent.name || 'your character'}…` }) : null,
      ownList(),
      el('button', { type: 'button', id: 'rc-choose', text: mine || sent ? 'Offer a different character' : 'Offer a character from this device', onclick: () => pick(send) }),
    ].filter(Boolean));
  }
  function result(msg) {
    mine = { status: msg.status, report: msg.report ?? [], parked: msg.parked ?? [], note: msg.note ?? '', name: answeredName(msg, sent, mine) };
    problem = ''; inFlight = false; if (msg.status !== 'waiting') sent = null;
    drawMine();
    if (msg.status === 'waiting') return;
    card(outcome).replaceChildren(el('h2', { id: 'rc-outcome-title', text: outcomeWords(mine.status, mine.name, mine.note) }), ...[
      mine.parked.length ? el('section', { id: 'rc-parked' }, el('h3', { text: 'Held back, not brought to this table' }), el('ul', {}, ...parkedWords(mine.parked).map((t) => el('li', { text: t })))) : null, ownList()].filter(Boolean),
      el('div', { class: 'rc-actions' }, el('button', { type: 'button', id: 'rc-ok', text: 'OK', onclick: () => { outcome.hidden = true; } })));
    show(outcome);
  }

  // ----- the DM -----
  const state = new Map();          // player id -> what `carried` keeps
  let open = null, error = '', drawn = '', answered = 0;      // `answered`: when the DM last pressed Accept or Decline, so only an error that answers it is shown here
  const answer = (msg) => { answered = Date.now(); getT().offerResult(msg); };
  const offers = () => getT()?.lobby?.offers ?? [];
  let naming = null, later = null;      // the name to give the hero whose Accept was sent, until it is here
  function updated() {
    clearTimeout(later);
    const action = naming && renameNew(naming, heroes());
    if (!action) return;
    if (rename(action) === 'busy') later = setTimeout(updated, 400); else naming = null;
  }
  const stateFor = (o) => { const s = carried(state.get(o.userId), o); state.set(o.userId, s); return s; };
  const radios = (s, d, options, dflt, onpick) => el('div', { class: 'rc-choices', role: 'radiogroup', 'aria-label': d.what }, ...options.map(([v, words]) => el('label', {},
    el('input', { type: 'radio', name: `rc-${d.key}`, value: v, checked: (s.choices[d.key] ?? dflt) === v, onchange: () => { s.choices[d.key] = v; onpick(); } }), el('span', { text: words }))));
  function drawReview() {
    const o = offers().find((x) => x.userId === open);
    if (!o) { if (open) { review.hidden = true; open = null; } return; }
    const s = stateFor(o), { customs, pieces, decide, info } = reviewRows(o.report);
    // Said at the top while Accept is off; a tap goes to where it is decided (#2267).
    let at = null;
    const why = el('button', { type: 'button', id: 'rc-why', class: 'quiet', onclick: () => {
      const r = [...card(review).querySelectorAll('.rc-row')].find((x) => x.dataset.key === at);
      r?.scrollIntoView({ block: 'center' });
      r?.querySelector('input, button')?.focus({ preventScroll: true });
    } });
    const yes = el('button', { type: 'button', id: 'rc-accept', text: 'Accept' });
    const gate = () => { const w = blocked(o.report, s); at = w?.key ?? null; yes.disabled = !!w; why.textContent = w ? `Still to decide: ${w.why}` : ''; why.hidden = !w; };
    // Typing a limit or ticking an item is choosing to hold back.
    const chooseHold = (key) => { s.choices[key] = 'hold'; const r = card(review).querySelector(`input[name="rc-${key}"][value="hold"]`); if (r) r.checked = true; gate(); };
    const customsRow = (d) => {
      if (d.key === 'customs:coins') {
        const gp = el('input', { type: 'number', id: 'rc-coins', min: '0', step: '1', inputMode: 'numeric', value: String(s.coinsGp ?? Math.floor(d.limit / 100)), oninput: () => { s.coinsGp = gp.value; chooseHold(d.key); } });
        return row(d, radios(s, d, [['accept', 'Accept the coins'], ['hold', 'Hold back above the limit'], ['without', 'Accept without the coins']], 'accept', gate), el('label', { class: 'rc-limit' }, el('span', { text: 'Limit, in GP' }), gp));
      }
      return row(d, radios(s, d, [['accept', 'Accept the items'], ['hold', 'Hold back the ticked items']], 'accept', gate),
        el('div', { class: 'rc-choices' }, ...(d.items ?? []).map((i) => el('label', {}, el('input', { type: 'checkbox', checked: s.holdItems[i.id] !== false, onchange: (ev) => { s.holdItems[i.id] = ev.target.checked; chooseHold(d.key); } }), el('span', { text: i.name })))));
    };
    const decideRow = (d) => {
      if (d.kind === 'history' && d.tick) return row(d, el('label', { class: 'rc-tick' }, el('input', { type: 'checkbox', id: 'rc-ack', checked: !!s.ack, onchange: (ev) => { s.ack = ev.target.checked; gate(); } }), el('span', { text: "I've looked at its history" })));
      const can = usable(d);
      if (d.kind === 'level' && !can.length && /level range/i.test(d.detail)) return row(d, levelControl());
      return row(d, can.length ? radios(s, d, can.map((c) => [c, choiceWords(d, c)]), can[0], gate) : el('p', { class: 'rc-piece', text: 'This cannot be admitted here. Decline it, or change the table and look again.' }));
    };
    // A carried piece: its reading, what it goes with, and its own Deny (chosen already) or Allow.
    const nameOf = (id) => pieces.find((x) => pieceId(x) === id)?.what ?? id;
    const allowRow = (d) => {
      const stop = blockedBy(o.report, d);
      return el('div', { class: 'rc-choices', role: 'radiogroup', 'aria-label': d.what }, ...[[false, 'Deny: the character plays without it'], [true, 'Allow']].map(([v, words]) => el('label', {},
        el('input', { type: 'radio', name: `rc-allow-${d.key}`, value: v ? 'allow' : 'deny', checked: !!s.allow?.[d.key] === v, disabled: v && !!stop, onchange: () => { setAllow(o.report, s, d.key, v); drawReview(); card(review).querySelector(`input[name="rc-allow-${d.key}"]:checked`)?.focus({ preventScroll: true }); } }), el('span', { text: words }))),
      stop || s.because?.[d.key] ? el('p', { class: 'rc-piece rc-because', text: `Denied because it needs ${stop ? stop.what : s.because[d.key]}.` }) : null);
    };
    const pieceRow = (d) => row(d, reading(d.reading), d.needs?.length ? el('p', { class: 'note', text: `Goes with: ${d.needs.map(nameOf).join(', ')}` }) : null,
      d.kind === 'version' ? el('p', { class: 'rc-piece', text: 'The table\'s own entry plays.' }) : d.can.includes('allow') ? allowRow(d) : d.kind === 'missing' ? el('p', { class: 'rc-piece', text: 'The character plays without it.' }) : null);
    const section = (id, title, list, draw) => (list.length ? el('section', { id }, el('h3', { text: title }), el('ul', { class: 'rc-rows' }, ...list.map(draw))) : null);
    const note = el('input', { type: 'text', id: 'rc-note', maxLength: 80, value: s.note, placeholder: 'Optional; the player reads it', oninput: () => { s.note = note.value; } });
    const no = el('button', { type: 'button', class: 'quiet', id: 'rc-decline', text: 'Decline' });
    // One press: both wait for the table's answer (and come back if none comes).
    const press = (msg) => { error = ''; yes.disabled = no.disabled = true; answer(msg); setTimeout(() => { no.disabled = false; gate(); }, 3000); };
    // A name already here (#2409): another is offered, which the DM may change, or clear to keep the file's.
    const suggested = o.same?.length ? freeHeroName(o.name, heroes().map((e) => e.name)) : '';
    const newName = suggested ? el('input', { type: 'text', id: 'rc-name', maxLength: 40, value: s.name ?? suggested, autocomplete: 'off', oninput: () => { s.name = newName.value; } }) : null;
    yes.onclick = () => {
      const name = newName?.value.trim();
      naming = name && name !== o.name ? { userId: o.userId, name, had: new Set(heroes().map((e) => e.id)) } : null;
      press({ ...acceptMessage(o.userId, o.report, s, s.note), file: o.file });
    };
    no.onclick = () => press({ userId: o.userId, file: o.file, ok: false, ...(s.note.trim() && { note: s.note.trim() }) });
    const model = offerMeter(o), meter = model && el('section', { id: 'rc-meter', class: 'lm' }, el('h3', { text: 'Levels' }));
    model?.then((m) => meter.append(...drawModel(el, m))).catch(() => {});       // anything wrong leaves the heading alone, not the review
    const scroll = card(review).scrollTop;
    // The short sheet. Its "History" line is left out: the report says what the history is worth.
    const sheetBox = o.sheet ? el('details', { class: 'rc-reading', id: 'rc-sheet', open: !!s.sheetOpen, ontoggle: (ev) => { s.sheetOpen = ev.target.open; } }, el('summary', { text: 'Read the sheet' }),
      el('dl', {}, ...readSheet(o.sheet).filter(([k]) => k !== 'History').flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })]))) : null;
    card(review).replaceChildren(...[
      el('div', { class: 'rc-head' }, el('h2', { text: offerWho(o) }), el('button', { type: 'button', class: 'quiet', id: 'rc-close', text: 'Close', onclick: () => { review.hidden = true; open = null; } })),
      el('p', { class: 'note', id: 'rc-from', text: `Offered by ${o.player}. ${verdictWords(o.verdict)}` }),
      o.continued ? el('p', { class: 'note', id: 'rc-continued', text: CONTINUED }) : null,
      o.signers?.length ? el('div', { id: 'rc-trust' }, ...o.signers.map((g) => (g.operator ? el('p', { class: 'note', text: signerWords(g) })
        : el('label', { class: 'rc-tick' }, el('input', { type: 'checkbox', 'data-key': g.key, checked: g.table, onchange: (ev) => { error = ''; ev.target.disabled = true; answer({ userId: o.userId, file: o.file, trust: { key: g.key, on: ev.target.checked } }); } }), el('span', { text: signerWords(g) }))))) : null,
      el('p', { class: 'note', id: 'rc-rested', text: RESTED }),
      o.same?.length ? el('div', { id: 'rc-same', class: 'rc-warn' }, ...sameWords(o).map((t) => el('p', { text: t }))) : null,
      newName ? el('label', { class: 'rc-note' }, el('span', { text: 'Name here, to tell them apart (clear it to keep the same)' }), newName) : null,
      why,
      customs.length ? el('section', { id: 'rc-customs', class: 'rc-banner' }, el('h3', { text: `Customs: ${customs.map((d) => d.what.toLowerCase()).join(' and ')}` }), el('ul', { class: 'rc-rows' }, ...customs.map(customsRow))) : null,
      meter,
      sheetBox,
      section('rc-decide', 'For you to decide', decide, decideRow),
      section('rc-pieces', 'Homebrew pieces', pieces, pieceRow),
      allowable(o.report).length ? el('button', { type: 'button', class: 'quiet', id: 'rc-allow-all', text: 'Allow all of this character\'s pieces', onclick: () => { allowAll(o.report, s); drawReview(); } }) : null,
      allowable(o.report).length ? el('p', { class: 'note', text: 'Nothing is let in until you press Accept. An allowed piece joins this table for this character.' }) : null,
      section('rc-info', 'Also in the report', info, (d) => row(d)),
      el('label', { class: 'rc-note' }, el('span', { text: 'Note' }), note),
      error ? el('p', { class: 'rc-problem', id: 'rc-error', role: 'alert', text: error }) : null,
      el('div', { class: 'rc-actions rc-sticky' }, yes, no),
    ].filter(Boolean));
    card(review).scrollTop = scroll;
    gate();
    drawn = JSON.stringify(o);
  }

  return {
    pick, send, result, drawMine, updated,
    // My offer while the DM has not answered, for the in-game line ('' when the name is not known).
    waiting: () => (mine?.status === 'waiting' ? { name: mine.name, report: mine.report } : null),
    ownReport: () => ownList(),
    open(userId) { open = userId; error = ''; drawn = ''; drawReview(); if (open) show(review); },
    // A new lobby frame: redraw the review only if its offer changed, and close it if the offer is gone.
    lobby() {
      for (const id of state.keys()) if (!offers().some((o) => o.userId === id)) state.delete(id);       // an offer answered or gone takes its note with it
      if (open && JSON.stringify(offers().find((x) => x.userId === open)) !== drawn) drawReview();
    },
    // The server refused something while an offer or a review was in hand: say it there. True when it was said.
    refused(text) {
      if (open && Date.now() - answered < 5000) { answered = 0; naming = null; error = String(text); drawReview(); return true; }
      // What was offered before still stands, under its own name. A player already at the table is not on the waiting card, so the app's own notice says it (false).
      if (inFlight) { problem = String(text); inFlight = false; sent = null; drawMine(); return !document.getElementById('lobby').hidden; }
      return false;
    },
    // Another table, or back to the lobby: nothing of the last one is kept.
    reset() { naming = null; clearTimeout(later); mine = sent = null; inFlight = false; problem = error = drawn = ''; answered = 0; open = null; state.clear(); picker.hidden = review.hidden = outcome.hidden = true; document.getElementById('lobby-offer')?.replaceChildren(); },
  };
}
