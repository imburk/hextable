// "Change coins" (#2417): how many, from which kind, into which, and the result in words before the button is pressed; or the whole purse into the fewest
// coins. Used beside the purse in the storefront (shop.js) and in the DM's Give (givepanel.js). The sums and their refusals are the engine's (market.js).
import { escStrict as esc } from './esc.js';
import { COINS, exchange, fewest, formatCoins } from './shared/market.js';

const LARGEST = [...COINS].reverse(), INTO = LARGEST.filter((k) => k !== 'ep');       // coins are never changed into electrum
// What the line holds: `typed` is { from?, to?, n? } as picked; by default all of the largest coin held, into PP (PP into GP).
export function changeForm(purse, typed = {}) {
  const froms = LARGEST.filter((k) => purse?.[k] > 0), from = froms.includes(typed.from) ? typed.from : froms[0] ?? null;
  const tos = INTO.filter((k) => k !== from), to = tos.includes(typed.to) ? typed.to : from === 'pp' ? 'gp' : 'pp';
  return { froms, tos, from, to, n: typed.n ?? String(purse?.[from] ?? '') };
}
export const changeAction = (actor, form, shop) => ({ type: 'exchange', actor, from: form.from, n: Number(form.n), to: form.to, ...(shop ? { shop } : {}) });
export const fewestAction = (actor, shop) => ({ type: 'exchange', actor, fewest: true, ...(shop ? { shop } : {}) });
// "50 GP become 5 PP; 7 GP stay", or why nothing would change. `ok` is false then.
export function changeSays(purse, form) {
  if (!form.from) return { words: 'No coins to change.', ok: false };
  if (String(form.n).trim() === '') return { words: 'Type how many.', ok: false };
  const n = Number(form.n), r = exchange(purse, form.from, n, form.to);
  if (!r.ok) return { words: r.error, ok: false };
  const left = n - r.taken[form.from];
  return { words: `${formatCoins(r.taken)} ${r.taken[form.from] === 1 ? 'becomes' : 'become'} ${formatCoins(r.given)}${left ? `; ${formatCoins({ [form.from]: left })} ${left === 1 ? 'stays' : 'stay'}` : ''}`, ok: true };
}
export function fewestSays(purse) {
  const r = fewest(purse);
  return r.ok ? { words: `Fewest coins would make ${formatCoins(r.purse)}.`, ok: true } : { words: r.error, ok: false };
}
// The log: "Brenna changes 50 GP into 5 PP."
export const changedWords = (ev, n) => `${n(ev.id)} changes ${formatCoins(ev.taken)} into ${formatCoins(ev.given)}.`;

// What the line says now. `refused` and `fewRefused`: the table's own reason why not, where it has one beyond the sums (not at the shop, down).
function shown(purse, typed, { refused = '', fewRefused = '' } = {}) {
  const form = changeForm(purse, typed), a = changeSays(purse, form), b = fewestSays(purse);
  const says = (form.from && refused) || a.words, few = fewRefused || b.words;
  return { form, says, go: a.ok && !refused, few: few === says || !form.from ? '' : few, fewGo: b.ok && !fewRefused };
}
// The line as HTML. `p` keeps the ids apart where two are on the page.
export function changeHtml(p, purse, typed, why) {
  const v = shown(purse, typed, why), f = v.form;
  const pick = (k, label, list, cur) => `<label>${label} <select id="${p}-xc-${k}" data-xc="${k}">${list.map((x) => `<option value="${x}"${x === cur ? ' selected' : ''}>${x.toUpperCase()}</option>`).join('')}</select></label>`;
  return `<div class="xc" role="group" aria-label="Change coins">
    ${f.from ? `<div class="xc-row"><label>How many <input id="${p}-xc-n" data-xc="n" type="number" inputmode="numeric" enterkeyhint="done" min="1" step="1" value="${esc(f.n)}"></label>${pick('from', 'From', f.froms, f.from)}${pick('to', 'Into', f.tos, f.to)}</div>` : ''}
    <p class="xc-says" role="status">${esc(v.says)}</p>
    ${f.from ? `<div class="xc-row"><button type="button" class="xc-go" data-xc="go"${v.go ? '' : ' disabled'}>Change</button><button type="button" data-xc="fewest"${v.fewGo ? '' : ' disabled'}>Fewest coins</button></div>` : ''}
    <p class="xc-few"${v.few ? '' : ' hidden'}>${esc(v.few)}</p></div>`;
}
// The words and buttons set again where they stand, so the box being typed in is not drawn again.
export function paintChange(box, purse, typed, why) {
  const v = shown(purse, typed, why), $ = (s) => box.querySelector(s);
  $('.xc-says').textContent = v.says;
  const few = $('.xc-few'); few.textContent = v.few; few.hidden = !v.few;
  const go = $('[data-xc="go"]'); if (go) go.disabled = !v.go;
  const fewer = $('[data-xc="fewest"]'); if (fewer) fewer.disabled = !v.fewGo;
}
