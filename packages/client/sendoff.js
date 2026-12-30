// The send-off (issue #2283; docs/specs/portable-characters.md, stage P9): a player takes their character home. The table server makes the file (`take`, and the DM's
// ticks `takeResult`: packages/server/README.md, "Taking a character home"); this draws what it says, keeps the file on the player's device and then leaves or stays. It decides
// no rule. Names are only ever set as text. The top half is pure, so a test can run it; `initSendOff` draws.
import { fileName, parseFile, changeList, listChanged, addFile, removeFile } from './mycharacters.js';

const COINS = ['pp', 'gp', 'ep', 'sp', 'cp'];
export const coinWords = (coins) => COINS.filter((k) => coins?.[k]).map((k) => `${coins[k].toLocaleString('en')} ${k.toUpperCase()}`).join(', ') || 'none';
// The time the DM has left to answer, as said beside a send-off.
export const leftWords = (seconds) => (seconds > 0 ? `${seconds} s left` : 'time is up, the rule stands');
export const UNDO_WORDS = 'Once they confirm, earlier steps can no longer be undone.';
// What the player takes and leaves, as [label, text] lines, from the server's preview.
export function takeLines(take) {
  const lines = [['Level', `${take.level}${take.level < take.reached ? ` (the levels gained here, up to ${take.reached}, stay)` : take.reached > take.from ? ` (up from ${take.from})` : ''}`], ['Coins', coinWords(take.coins)]];
  if (take.spells?.length) lines.push(['Spells learned here', take.spells.join(', ')]);
  if (take.takes.length) lines.push(['Gained here, going with you', take.takes.join(', ')]);
  const stays = [...take.stays, ...(take.stayCoins ? [coinWords(take.stayCoins)] : [])];
  if (stays.length) lines.push(['Gained here, staying', stays.join(', ')]);
  return lines;
}
// Keeps a file in My characters, in place of an older one of the same id: '' when kept, else why not. One here whose history the new file does not carry on
// (played at another table since, or a longer record) is not overwritten.
export function keepFile(text, storage) {
  const r = parseFile(text);
  if (!r.ok) return r.problems[0];
  const kept = changeList((list) => {
    const had = list.find((f) => f.cid === r.file.cid);
    if (had?.blocks?.some((b, i) => b.sig !== r.file.blocks[i]?.sig)) return { ok: false, error: 'This device has another record of this character, which is kept. Save this one as a file.' };
    return addFile(removeFile(list, r.file.cid).list, r.file);
  }, storage);
  if (kept.ok) listChanged();
  return kept.ok ? '' : kept.error;
}

const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k === 'text') n.textContent = v; else if (k === 'class') n.className = v; else if (k.startsWith('on')) n[k] = v; else n.setAttribute(k, v);
  n.append(...kids.filter(Boolean));
  return n;
};

export function initSendOff({ getT, getState, leave, toast, twoTap }) {
  const box = el('div', { id: 'sendoff', class: 'rc-overlay so-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'so-title' });
  box.hidden = true;
  document.body.append(box);
  // What this window shows: null, 'ask', 'player' (the server's last `takeResult`) or 'dm' (one row of `lobby.takes`).
  let view = null, last = null, until = 0, kept = '', saved = false, dmUser = null, dmSeen = '', timer = null, closed = false;
  // A player with more than one hero (the table rule `moreHeroes`; #2342) is asked about each before the seat goes: `several` once two were seen (until one is left,
  // in the place in play), `passed` those they said leave without a file, `taking` the one whose file was asked for, `chained` a question come to from another.
  let several = false, passed = new Set(), taking = null, drawn = 0, chained = false;
  // Every hero of this player, those in a place of the world that is not in play too (`away`).
  const owned = () => {
    const S = getState(), me = getT()?.you?.userId;
    const all = [...Object.values(S?.entities ?? {}), ...Object.values(S?.away ?? {}).map((a) => a.record)].filter((e) => e?.kind === 'pc' && e.sheet && e.owner === me);
    if (all.length > 1) several = true;
    else if (all.length && Object.values(S?.entities ?? {}).includes(all[0])) several = false;
    return all;
  };
  // With one hero it is the one in the place in play, as it always was.
  const heroes = () => { const all = owned(), here = Object.values(getState()?.entities ?? {}); return several ? all : all.filter((e) => here.includes(e)); };
  // The heroes still to be asked about. After a file was made, every other one is, wherever it is.
  const unasked = () => owned().filter((e) => e.id !== taking && !passed.has(e.id));
  const can = () => { const T = getT(); return !!T && !T.solo && T.you?.role === 'player' && heroes().length > 0; };

  function close() { view = null; box.hidden = true; clearInterval(timer); timer = null; }
  function show(title, ...kids) {
    box.replaceChildren(el('div', { class: 'rc-card so-card' }, el('h2', { id: 'so-title', text: title }), ...kids));
    box.hidden = false;
  }
  const button = (id, text, onclick, cls = '') => el('button', { type: 'button', id, text, onclick, ...(cls && { class: cls }) });
  const lines = (take) => el('dl', { class: 'so-lines' }, ...takeLines(take).flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })]));
  // This device has the file: kept in My characters, or saved as a file.
  const held = () => !kept || saved;
  // Closing before the file is made changes nothing, at either end. After, once this device has the file, the seat lets it go and a reload does not show it again.
  const stay = () => {
    if (view === 'player' && last?.status !== 'taken') { closed = true; getT()?.take?.({ ok: false }); }
    // A file made is let go from the next hero's question as from the file's own screen.
    else if ((view === 'player' || (view === 'ask' && chained)) && last?.status === 'taken' && held()) getT()?.take?.({ close: true });
    close();
  };

  // Leave, or a hero's sheet (`id`): first the offer of the file. False when there is nothing to offer (the caller leaves as it always has).
  function ask(id) {
    // The file is made and the hero has gone with it: leaving goes through the screen that holds it, unless the player plays another since and has the old one.
    if (last?.status === 'taken' && (!can() || !held())) { drawPlayer(); return true; }
    if (!can()) return false;
    passed = new Set(); taking = null;
    const all = heroes();
    offer(all.find((e) => e.id === id) ?? all[0]);
    return true;
  }
  function offer(e, next = false) {
    view = 'ask'; closed = false; drawn = Date.now(); chained = next;
    const name = e.name, more = owned().length > 1;
    // Come from another hero's screen, a second tap of its button may land here: it is not an answer about this hero.
    const fresh = () => next && Date.now() - drawn < 600;
    show(`Take ${name} home?`,
      el('p', { text: `${name} can go with you as a character file, to play at another table. Your DM can change what goes.` }),
      more ? el('p', { class: 'note', id: 'so-each', text: 'You have more than one hero here. You are asked about each before you leave.' }) : null,
      el('div', { class: 'rc-actions so-actions' }, button('so-take', `Take ${name} with you`, () => { taking = e.id; getT().take({ ...(owned().length > 1 && { actor: e.id }), ...(last?.status === 'taken' && { kept: true }) }); }),
        // With an old file safe on this device, leaving says so, and the seat goes (with the hero played now).
        button('so-plain', more ? `Leave without a file for ${name}` : 'Leave without the file', () => {
          if (fresh()) return;
          passed.add(e.id); taking = null;
          const other = unasked()[0];       // asked at the tap: the DM may have given one while this screen was open
          if (other) return offer(other, true);
          close(); leave(last?.status === 'taken');
        }, 'leave'), button('so-stay', 'Stay at the table', stay, 'quiet')));
    box.querySelector('#so-take')?.focus({ preventScroll: true });
  }

  function download() {
    saved = true;
    const url = URL.createObjectURL(new Blob([last.file], { type: 'application/json' }));
    const a = el('a', { href: url, download: fileName({ sheet: { name: last.name } }) });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  function drawPlayer() {
    view = 'player';
    if (last.status === 'taken') {
      clearInterval(timer); timer = null;
      // The seat gives the file up only once this device has it, whether the player leaves or stays.
      const others = unasked();
      const go = button('so-leave', 'Leave the table', () => { const other = unasked()[0]; if (other) return offer(other, true); close(); leave(true); }, 'leave'), shut = button('so-shut', 'Close and stay', stay, 'quiet');
      go.disabled = shut.disabled = !held();
      return show(`${last.name} is ready to go`,
        el('p', { id: 'so-kept', text: kept ? `Not kept on this device: ${kept} Save the file before you leave.` : `${last.name} is saved in My characters on this device.` }),
        others.length ? el('p', { class: 'note', id: 'so-others', text: `You still have ${others.map((e) => e.name).join(' and ')}. You are asked about them before you leave.` }) : null,
        el('div', { class: 'rc-actions so-actions' }, button('so-file', 'Save a copy as a file', () => { download(); go.disabled = shut.disabled = false; }, 'quiet'), go, shut));
    }
    const waiting = () => Math.max(0, Math.ceil((until - Date.now()) / 1000));
    const note = el('p', { id: 'so-wait', class: 'note' }), go = button('so-confirm', 'Confirm and take', () => getT().take({ ok: true, seen: last.seen }));
    const tick = () => {
      const s = last.status === 'ready' ? 0 : waiting();
      go.disabled = s > 0;
      note.textContent = s ? `Waiting for your DM. If there is no answer in ${s} s, this is what you take.` : last.take.byDm ? 'Your DM has signed this off.' : 'This is what the table\'s rule gives you.';
    };
    clearInterval(timer); timer = setInterval(tick, 500);
    show(`Take ${last.name} home`, last.changed ? el('p', { class: 'rc-warn', text: 'It changed while you were looking. Look again.' }) : null, lines(last.take), note,
      el('p', { class: 'note', text: `Once you confirm, ${last.name} leaves the table with the file.` }),
      el('div', { class: 'rc-actions so-actions' }, go, button('so-cancel', 'Cancel and stay', stay, 'quiet')));
    tick();
  }
  // The server's `takeResult`.
  function result(msg) {
    if (msg.status === 'dropped') { if (view === 'player' || view === 'ask') { close(); if (!closed) toast('Your character can no longer be taken home.'); } last = null; return; }
    if (closed && msg.status !== 'taken') return;
    if (msg.status === 'taken' && last?.file !== msg.file) { kept = keepFile(msg.file); saved = false; }
    last = msg; until = Date.now() + (msg.wait ?? 0) * 1000;
    drawPlayer();
  }

  // ---------- the DM ----------
  const rowOf = (id) => getT()?.lobby?.takes?.find((t) => t.userId === id);
  const who = (t) => `${t.player} takes ${t.name} home`;
  // The countdown. Only the words of the `data-so-left` places change, so no list is drawn again under a finger, and they are hidden from a screen reader, which would read each second out.
  const ends = new Map();      // userId -> when the DM's wait runs out
  let clock = null;
  const secondsLeft = (id) => Math.max(0, Math.ceil(((ends.get(id) ?? 0) - Date.now()) / 1000));
  const stopClock = () => { clearInterval(clock); clock = null; };
  function tick() {
    for (const n of document.querySelectorAll?.('[data-so-left]') ?? []) {
      const words = ` (${leftWords(secondsLeft(n.getAttribute('data-so-left')))})`;
      if (n.textContent !== words) n.textContent = words;
    }
    if (![...ends.keys()].some((id) => secondsLeft(id))) stopClock();
  }
  // "Let them take it": the answer with the ticks as the table's rule sets them.
  function letTake(userId) {
    const t = rowOf(userId);
    if (t && !t.answered) getT().takeResult({ userId, seen: t.seen, level: t.ticks.level, coins: t.ticks.coins, items: t.ticks.items });
  }
  const tickRow = (id, text, on) => { const c = el('input', { type: 'checkbox', id }); c.checked = on; return el('label', { class: 'rc-tick so-tick' }, c, el('span', { text })); };
  function openDM(userId, changed = false) {
    const t = rowOf(userId);
    if (!t) return false;
    view = 'dm'; dmUser = userId; dmSeen = t.seen;
    const { level, coins } = t;
    const items = t.items.map((x, i) => { const r = tickRow(`so-item-${i}`, x.name, t.ticks.items.includes(x.key)); r.dataset.key = x.key; return r; });
    const gainedLevel = level.to !== level.from || level.xp !== level.xpFrom;
    const coinRow = tickRow('so-coins', `Coins: ${coinWords(coins.now)} (arrived with ${coinWords(coins.came)})`, t.ticks.coins);
    const levelRow = gainedLevel ? tickRow('so-level', level.to === level.from ? `The XP earned here: ${level.xp}` : `Level ${level.to}, gained here (arrived at ${level.from})`, t.ticks.level) : null;
    // The spells the hero leaves with that they did not arrive with: they go only with the level.
    const spells = t.spells?.length ? el('p', { class: 'note', id: 'so-spells', text: `Spells learned here: ${t.spells.join(', ')}` }) : null;
    const drawSpells = () => { if (spells) spells.hidden = !(levelRow ? levelRow.querySelector('input').checked : t.ticks.level); };
    drawSpells();
    if (levelRow) levelRow.querySelector('input').onchange = drawSpells;
    const send = () => getT().takeResult({ userId, seen: t.seen, level: levelRow ? levelRow.querySelector('input').checked : t.ticks.level, coins: coinRow.querySelector('input').checked,
      items: items.filter((r) => r.querySelector('input').checked).map((r) => r.dataset.key) });
    show(who(t),
      changed ? el('p', { class: 'rc-warn', text: 'What was gained has changed. Choose again.' }) : null,
      el('p', { class: 'note', text: t.answered ? 'Sent. You can change it until they confirm.' : 'Ticked as the table rule says. With no answer in a minute, the rule stands.' }),
      levelRow, coinRow, ...items, items.length ? null : el('p', { class: 'note', text: 'No item was gained here.' }), spells, t.problem ? el('p', { class: 'rc-problem', text: t.problem }) : null,
      el('p', { class: 'note', text: 'What they arrived with always goes with them.' }),
      el('p', { class: 'note', id: 'so-final', text: `When ${t.player} confirms, ${t.name} leaves the table, and earlier steps can then not be undone.` }),
      el('div', { class: 'rc-actions so-actions' }, button('so-send', 'Let them take this', () => { send(); close(); }), button('so-close', 'Close', close, 'quiet')));
    return true;
  }
  // The DM's rows in DM tools, under who is waiting to join.
  function rows(table, lb) {
    for (const t of lb?.takes ?? []) {
      const b = button(`so-row-${t.userId}`, t.answered ? 'Change' : 'Choose what leaves', () => openDM(t.userId));
      const all = t.answered ? null : button(`so-let-${t.userId}`, 'Let them take it', () => letTake(t.userId), 'primary');
      const left = t.answered ? null : el('span', { 'data-so-left': t.userId, 'aria-hidden': 'true', text: ` (${leftWords(secondsLeft(t.userId))})` });
      table.append(el('div', { class: 'req so-row' }, el('span', { class: 'so-who', text: who(t) }, left), el('small', { class: 'note so-final', text: UNDO_WORDS }), b, all));
    }
    for (const u of lb?.unkept ?? []) {
      const b = button(`so-drop-${u.userId}`, 'Remove seat', () => twoTap(b, 'Tap again: the file is lost', '', () => getT().takeResult({ userId: u.userId, remove: true })));
      table.append(el('div', { class: 'req so-row' }, el('span', { text: `${u.player}'s seat still holds ${u.name}'s file` }), b));
    }
  }
  const told = new Map();      // userId -> whether the DM had answered
  // A new `lobby`: the DM is told of each send-off, and again when an answer no longer holds; an open sheet of ticks closes when its send-off is gone.
  function lobby() {
    const takes = getT()?.lobby?.takes ?? [];
    ends.clear();
    for (const t of takes) {
      if (!told.has(t.userId) || (told.get(t.userId) && !t.answered)) toast(`${who(t)}. The table rule applies in a minute unless you change it. ${UNDO_WORDS}`, 9000);
      told.set(t.userId, t.answered);
      if (!t.answered && t.wait > 0) ends.set(t.userId, Date.now() + t.wait * 1000);
    }
    if (!ends.size) stopClock(); else if (!clock) { clock = setInterval(tick, 500); clock.unref?.(); }
    tick();
    for (const id of told.keys()) if (!takes.some((t) => t.userId === id)) told.delete(id);
    if (view !== 'dm') return;
    const row = rowOf(dmUser);
    if (!row) return close();
    if (row.seen !== dmSeen) return openDM(dmUser, true);
    // A spell learned since is not one of the ticks: its line is written where it stands, so nothing the DM has ticked is lost.
    const line = box.querySelector('#so-spells'), words = `Spells learned here: ${(row.spells ?? []).join(', ')}`;
    if (line ? line.textContent !== words : row.spells?.length) openDM(dmUser);
  }
  const waitItems = () => (getT()?.lobby?.takes ?? []).filter((t) => !t.answered).map((t) => ({ text: `${who(t)}: choose what leaves`, short: who(t), label: 'Choose', act: `takehome:${t.userId}`,
    left: t.userId, note: UNDO_WORDS, also: { label: 'Let them take it', act: `takeas:${t.userId}` } }));
  const reset = () => { close(); last = null; told.clear(); closed = false; ends.clear(); stopClock(); several = false; passed = new Set(); taking = null; chained = false; };

  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); stay(); } });
  return { ask, result, rows, lobby, openDM, waitItems, letTake, tick, reset, can };
}
