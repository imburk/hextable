// What a hero carries, on their sheet (docs/specs/rules-expansion.md, R12: Encumbrance; #2381), shown only while the table counts it. Every number
// is the shared rules' (`burdenOf`, `speedOf`): nothing is worked out again here. Words for a player who has never heard the rule's name.
import { burdenOf, speedOf } from './shared/modifiers.js';
import { escStrict as esc } from './esc.js';

export const SLOWED_WORDS = {
  half: 'Over half of what they can carry: 10 ft less Speed.',
  over: 'Over what they can carry: Speed 5 ft at most.',
  drag: 'More than they can drag, lift or push: Speed 0.',
};
const lb = (n) => `${Math.round(n * 100) / 100} lb`;

// The lines of the sheet, or null: the rule off, not a hero, or in another form (where nothing is counted).
export function carryLines(S, e) {
  if (e.form) return null;
  const load = burdenOf(S, e);
  if (!load) return null;
  return {
    top: `Carrying ${load.carry === null ? lb(load.pounds) : `${Math.round(load.pounds * 100) / 100} of ${lb(load.carry)}`}`,
    slowed: SLOWED_WORDS[load.band] ?? '',
    items: load.items.map((x) => `${x.name}${x.count > 1 ? ` × ${x.count}` : ''}: ${lb(x.pounds)}`),
    unknown: load.unknown.length ? `No weight known: ${load.unknown.join(', ')}. Counted as nothing.` : '',
  };
}

// The sheet's Speed: the one in force. Where what the hero carries slows them, why; where anything else changed it, what it is normally.
export function speedFact(S, e) {
  if (carryLines(S, e)?.slowed) return `<span id="sheet-speed">Speed ${speedOf(S, e)} ft (slowed by what they carry)</span>`;
  const now = speedOf(S, e);
  return now === (e.speed ?? 0) ? `<span>Speed ${e.speed} ft</span>` : `<span id="sheet-speed">Speed ${now} ft (normally ${e.speed})</span>`;
}

const open = new Set();      // the heroes whose list is open: kept while the sheet is drawn again
export function carryHtml(S, e) {
  const c = carryLines(S, e);
  if (!c) return '';
  const on = open.has(e.id);
  return `<section id="sheet-carry" data-id="${esc(e.id)}"><button type="button" id="sheet-carry-top" aria-expanded="${on}" aria-controls="sheet-carry-list"><b>${esc(c.top)}</b>${c.slowed ? `<span class="slow">${esc(c.slowed)}</span>` : ''}<span class="more">${on ? 'Hide the list' : 'Show the list'}</span></button>
    <div id="sheet-carry-list"${on ? '' : ' hidden'}>${c.items.length ? `<ul>${c.items.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '<p class="note">Nothing with a weight.</p>'}${c.unknown ? `<p class="note">${esc(c.unknown)}</p>` : ''}</div></section>`;
}

export function bindCarry(root) {
  const box = root.querySelector('#sheet-carry');
  if (!box) return;
  const top = box.querySelector('#sheet-carry-top'), list = box.querySelector('#sheet-carry-list');
  top.onclick = () => {
    const on = list.hidden;
    list.hidden = !on; top.setAttribute('aria-expanded', String(on)); top.querySelector('.more').textContent = on ? 'Hide the list' : 'Show the list';
    if (on) open.add(box.dataset.id); else open.delete(box.dataset.id);
  };
}
