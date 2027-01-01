import { escStrict as esc } from './esc.js';
// The connection (issue #246; docs/specs/menu.md, Decision 5): how it looks and what it says. The judging is linkquality.js; the measuring is transport.js.
// Each state has its own shape as well as its colour (a circle, a triangle, a crossed square), a word, and an aria-label.
// This file touches the DOM only inside `mountDot` (the elements it is given), so tracker.js may import `dotHTML` and tests may load it without a document.
const WORDS = { good: 'Good', shaky: 'Shaky', lost: 'Lost' };
const SHAPES = {
  good: '<circle cx="8" cy="8" r="6"/>',
  shaky: '<path d="M8 1.5 15 14H1z"/>',
  lost: '<path d="M2 2h12v12H2z"/><path class="x" d="m5 5 6 6m0-6-6 6"/>',
};

// The dot alone, as markup: `who` names whose connection it is (the DM's tracker), `text` is the sentence for the label.
export function dotHTML(state, { who = '', text = '' } = {}) {
  const s = SHAPES[state] ? state : 'lost';
  const label = `${who ? `${who}: ` : ''}Connection ${WORDS[s].toLowerCase()}${text ? `. ${text}` : ''}`;
  return `<span class="ld ld-${s}" role="img" aria-label="${esc(label)}" title="${esc(label)}"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">${SHAPES[s]}</svg></span>`;
}
// Beside a name: the dot, and a word when it is not good, so the state never rests on colour alone.
export const rowDotHTML = (state, who, text) => dotHTML(state, { who, text }) + (state === 'good' ? '' : `<span class="ld-word" aria-hidden="true">${WORDS[state] ?? 'Lost'}</span>`);

// The connection as a line of words (docs/specs/menu.md, Decision 5): the shape, the word and the sentence at the foot of the menu, and nothing pops up. While the link is good that line is all there is;
// when it is shaky or lost the menu button carries the shape and its word too (`mark`), and the offline bar says the rest. Pure: `lineHTML(link, dm)` is the line, `markHTML(link)` the mark ('' while good).
// `link` is { state, text }; `dm` the DM's state as a player is told it (or 'away', #2418: the server says the DM has no connection), or ''.
export const lineHTML = (link, dm = '') => `${dotHTML(link.state)}<b>Connection: ${WORDS[link.state] ?? 'Lost'}</b><span>${esc(link.text ?? '')}</span>${dm ? `<span class="ld-dm">${dm === 'away' ? 'The DM is away' : `The DM's connection: ${esc(dm)}`}</span>` : ''}`;
export const markHTML = (link) => (link.state === 'good' ? '' : `${dotHTML(link.state)}<span class="ld-word">${WORDS[link.state] ?? 'Lost'}</span>`);
// ctx: { transport(): the current transport or null, solo or online; line: the element at the foot of the menu; mark: the element on the menu button }. Returns { render() }: call it whenever the link changes.
// (The name is the dot's, which this replaced: the button beside the die and its note are gone.)
export function mountDot({ transport, line, mark }) {
  function render() {
    const T = transport(), l = T && !T.solo ? T.link : null;
    if (line) line.hidden = !l?.known;
    if (!l?.known) { if (mark) { mark.hidden = true; mark.innerHTML = ''; delete mark.dataset.says; } if (line) line.innerHTML = ''; return; }
    // The DM's own words about it do not change what a player sees of the DM's connection; a player is told the DM's too.
    const dm = [...(T.links ?? [])].find(([id]) => id !== T.you?.userId && T.you?.role !== 'dm');
    const html = lineHTML(l, dm ? dm[1].state : '');
    if (line) { line.dataset.state = l.state; if (line.dataset.sig !== html) { line.dataset.sig = html; line.innerHTML = html; } }
    if (mark) {
      const m = markHTML(l);
      mark.hidden = !m; mark.dataset.state = l.state; mark.dataset.says = m ? `Connection ${WORDS[l.state].toLowerCase()}. ${l.text}` : '';
      if (mark.dataset.sig !== m) { mark.dataset.sig = m; mark.innerHTML = m; }
    }
  }
  return { render };
}
