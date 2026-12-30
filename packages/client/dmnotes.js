// "My notes" in DM tools (#2333): the DM's own private notebook. Every change goes through the `notebook` action; players are never
// sent the notes (packages/rules/src/handouts.js). The form is made once and only the list is redrawn, so what is being typed stays
// while the panel refreshes, and it is emptied only when the table shows the note was taken.
//
//   const NB = initDmNotes({ mount, state: () => S, isDM, act, busy: () => skipping() });
//   NB.refresh()      after every update
//   NB.fresh()        on leaving a table, or taking a seat at one: nothing typed for one table is carried to another
import { esc } from './esc.js';

const TITLE_MAX = 80, TEXT_MAX = 2000;       // NOTEBOOK_LIMITS in the rules
// Styles stand on the elements, so they go with the panel wherever it is drawn (the popped-out window has its own list of style sheets).
const BOX = 'box-sizing:border-box;width:100%;min-height:44px;padding:8px 10px;font:inherit;color:inherit;background:var(--panel-2);border:1px solid var(--line);border-radius:var(--radius)';
const TAP = 'min-height:44px;min-width:44px';
const STACK = 'display:grid;gap:8px;grid-template-columns:minmax(0,1fr)';
const clean = (s) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();     // as the engine keeps it

export function initDmNotes({ mount, state, isDM, act, busy }) {
  mount.innerHTML = `<p class="note">Notes to yourself. They are kept with the table. Players are never sent them.</p>
    <form id="dmn-form" style="${STACK}">
      <input id="dmn-title" placeholder="Title" aria-label="Title of the note" maxlength="${TITLE_MAX}" autocomplete="off" style="${BOX}">
      <textarea id="dmn-text" placeholder="Note (optional)" aria-label="Note" maxlength="${TEXT_MAX}" rows="3" style="${BOX};resize:vertical"></textarea>
      <p class="note" id="dmn-say" role="status" hidden></p>
      <div class="row"><button type="submit" id="dmn-save" style="${TAP}">Add note</button><button type="button" id="dmn-cancel" style="${TAP}" hidden>Cancel</button></div>
    </form>
    <ol id="dmn-list" style="${STACK};list-style:none;margin:10px 0 0;padding:0"></ol>`;
  const $ = (id) => mount.querySelector(`#${id}`);
  const form = $('dmn-form'), title = $('dmn-title'), text = $('dmn-text'), save = $('dmn-save'), cancel = $('dmn-cancel'), list = $('dmn-list');
  let editing = null;      // the id of the note in the form, or null for a new one
  let sent = null;         // what was sent and the table has not shown yet
  let drawn = '';

  const notes = () => state()?.notebook ?? [];
  const say = (words) => { $('dmn-say').textContent = words; $('dmn-say').hidden = !words; };
  const mode = (id) => { editing = id; save.textContent = id ? 'Save changes' : 'Add note'; cancel.hidden = !id; };
  const clear = () => { sent = null; form.reset(); mode(null); say(''); };

  form.onsubmit = (ev) => {
    ev.preventDefault();
    if (busy()) return;
    const t = clean(title.value), body = clean(text.value);
    if (!t) return say('Give the note a title.');
    say('');
    const had = editing && notes().find((n) => n.id === editing);
    if (had && had.title === t && (had.text ?? '') === body) return clear();       // nothing changed: nothing to send
    sent = { id: editing, before: new Set(notes().map((n) => n.id)), title: t, text: body };
    save.disabled = true; setTimeout(() => { save.disabled = false; }, 600);        // not two notes from two taps
    if (!act({ type: 'notebook', op: editing ? 'edit' : 'add', ...(editing && { id: editing }), title: t, text: body })) sent = null;
  };
  const fresh = () => { clear(); list.textContent = ''; drawn = ''; };
  cancel.onclick = () => clear();
  // Something typed that the table does not hold: a new note begun, or changes to one.
  const unsaved = () => {
    const n = editing && notes().find((x) => x.id === editing);
    return clean(title.value) !== (n?.title ?? '') || clean(text.value) !== (n?.text ?? '');
  };
  // The first of two taps: the button says what the second will do, for three seconds.
  const arm = (b, words) => {
    const was = b.textContent;
    b.classList.add('sure'); b.textContent = words;
    setTimeout(() => { b.classList.remove('sure'); b.textContent = was; }, 3000);
  };
  list.onclick = (ev) => {
    const b = ev.target.closest('button'), n = b && notes().find((x) => x.id === b.closest('li').dataset.id);
    if (!n || busy()) return;
    if (b.dataset.act === 'edit') {
      if (unsaved() && !b.classList.contains('sure')) return arm(b, 'Tap again: drop what you wrote');
      b.classList.remove('sure'); b.textContent = 'Edit';
      sent = null; mode(n.id); title.value = n.title; text.value = n.text ?? ''; say('');
      form.scrollIntoView({ block: 'nearest' }); title.focus({ preventScroll: true });
    } else if (!b.classList.contains('sure')) arm(b, 'Tap again');
    else act({ type: 'notebook', op: 'delete', id: n.id });
  };

  function refresh() {
    if (!state() || !isDM()) { if (drawn) fresh(); return; }
    const all = notes();
    // The table shows what was sent: the form is done with, unless more has been typed since.
    if (sent && all.some((n) => (sent.id ? n.id === sent.id : !sent.before.has(n.id)) && n.title === sent.title && (n.text ?? '') === sent.text)) {
      if (clean(title.value) === sent.title && clean(text.value) === sent.text) clear(); else { if (!sent.id) mode(null); sent = null; }
    }
    // A note being changed that has gone (deleted, undone): what was typed stays, as a new note.
    if (editing && !all.some((n) => n.id === editing)) mode(null);
    const sig = JSON.stringify(all);
    if (sig === drawn) return;
    drawn = sig;
    list.innerHTML = all.map((n) => `<li data-id="${esc(n.id)}" style="${STACK};border:1px solid var(--line);border-radius:var(--radius);padding:8px;overflow-wrap:anywhere"><b>${esc(n.title)}</b>${n.text ? `<p style="margin:0;white-space:pre-wrap">${esc(n.text)}</p>` : ''}
      <div class="row"><button type="button" data-act="edit" aria-label="Edit ${esc(n.title)}" style="${TAP}">Edit</button><button type="button" data-act="delete" class="leave" style="${TAP}">Delete</button></div></li>`).join('')
      || '<li class="note">No notes yet.</li>';
  }
  return { refresh, fresh };
}
