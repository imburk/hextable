import { escStrict as esc } from './esc.js';
import { inviteUrl } from './firststeps.js';
// The host card (docs/specs/table-ui.md, "The host card", #1240): once a DM hosts a table, a card over the map holds the two things hosting needs first, the
// table code (large, one tap to copy) and the players waiting to be let in, each with a Let in button. Dismissable; the DM tools' table box has a button that
// brings it back. It reads the transport's lobby and sends only what the old rows sent (`approve`).

// What the card says, from the table's code and lobby: pure, so a test can run it.
export function hostWords(code, lobby) {
  const pending = lobby?.pending ?? [], members = (lobby?.members ?? []).filter((m) => m.role !== 'dm');
  return {
    code: String(code ?? ''),
    pending: pending.map((p) => ({ id: p.id, name: p.name })),
    says: pending.length ? `${pending.length} waiting to join` : 'Nobody is waiting. Give your players this code.',
    seated: members.map((m) => `${m.name}${m.online === false ? ' (away)' : ''}`),
  };
}

export function initHostCard({ approve, code, lobby }) {
  const box = document.createElement('div'); box.id = 'host-card'; box.className = 'host-card'; box.hidden = true;
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Your table'); box.tabIndex = -1;
  document.body.append(box);
  let wasOpen = false;
  const link = () => inviteUrl(globalThis.location?.href, code());       // #2109: the page's address with the code, and nothing else in it
  const close = () => { box.hidden = true; };
  const paint = () => {
    const w = hostWords(code(), lobby());
    const keep = box.querySelector('.host-list')?.scrollTop ?? 0;
    box.innerHTML = `<div class="host-head"><h2>Your table</h2><button type="button" class="host-x" data-hc="close" aria-label="Close">&times;</button></div>
      <p class="note">Players join with this code:</p>
      <div class="host-code-row"><code class="host-code" id="host-code" aria-label="Table code ${esc(w.code.split('').join(' '))}">${esc(w.code)}</code><button type="button" class="host-copy" data-hc="copy">Copy code</button></div>
      ${link() ? `<div class="host-link"><button type="button" class="host-copy" data-hc="link">Copy invite link</button><p class="note">It opens the game with the code filled in. You still let each player in.</p></div>` : ''}
      <h3>Waiting to join</h3><p class="note" id="host-says" role="status">${esc(w.says)}</p>
      <ul class="host-list">${w.pending.map((p) => `<li class="host-req"><span><b>${esc(p.name)}</b> wants to join</span><button type="button" class="host-in" data-in="${esc(p.id)}">Let in</button></li>`).join('')}</ul>
      ${w.seated.length ? `<p class="note">At the table: ${esc(w.seated.join(', '))}</p>` : ''}
      <div class="host-actions"><button type="button" data-hc="close">Close</button></div>`;
    const l = box.querySelector('.host-list'); if (l) l.scrollTop = keep;
  };
  box.addEventListener('click', (ev) => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.dataset.hc === 'close') return close();
    if (b.dataset.in) { b.disabled = true; approve(b.dataset.in, true); return; }
    if (b.dataset.hc === 'copy' || b.dataset.hc === 'link') {
      const isLink = b.dataset.hc === 'link', text = isLink ? link() : code(), label = isLink ? 'Copy invite link' : 'Copy code', done = () => { b.textContent = 'Copied'; setTimeout(() => { b.textContent = label; }, 1500); };
      const sel = () => {       // no clipboard here: what was to be copied is shown selected (the link takes its note's place)
        const at = isLink ? box.querySelector('.host-link .note') : box.querySelector('#host-code'); if (isLink) at.textContent = text;
        const r = document.createRange(); r.selectNodeContents(at); const s = getSelection(); s.removeAllRanges(); s.addRange(r); b.textContent = 'Selected: copy it';
      };
      try { navigator.clipboard.writeText(text).then(done, sel); } catch { sel(); }
    }
  });
  // Any menu or drawer that opens takes the card away (it is z-index 13, above the drawer): it must never sit between the DM and a drawer's controls.
  new MutationObserver(() => { if (!box.hidden && /\bdrawer-(open|modal)\b|\brp-open\b/.test(document.body.className)) close(); }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  box.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); close(); } });
  return {
    open() { paint(); box.hidden = false; wasOpen = true; box.querySelector('.host-copy')?.focus?.({ preventScroll: true }); },
    close,
    shown: () => !box.hidden,
    // A new state or lobby: an open card follows it; one never opens by itself here.
    sync() { if (!box.hidden) paint(); },
    reset() { box.hidden = true; wasOpen = false; },
    wasOpened: () => wasOpen,
  };
}
