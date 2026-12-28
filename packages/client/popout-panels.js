// The panels a pop-out window can hold (#626, docs/specs/popout-windows.md). A panel is `mount(host, ctx)` -> { update(view, ui), destroy() }: it reads only the view
// ({ you, state }, the owner's own) and `ui`, and acts only through `ctx` ({ send(action) -> Promise<answer>, focus(what, sheet), note(words) }).
import { createTracker } from './tracker.js';
import { THEMES } from './themes.js';
import { overlayOf, install, uninstall } from './shared/content/registry.js';

export { THEMES };

// The table's homebrew, so a homebrew creature or spell shows by name. The documents are the ones the owner holds.
let overlay = null, held = '';
export function installPacks(docs) {
  const key = JSON.stringify(docs ?? []);
  if (key === held) return;
  held = key;
  try {
    if (overlay) uninstall(overlay);
    overlay = null;
    if (docs?.length) { const next = overlayOf(docs); install(next); overlay = next; }
  } catch (err) { console.warn(`pop-out: the table's packs were not used: ${err.message}`); }
}

const SKIP_ASK_MS = 6000;       // as the main window's (app.js): another player's turn is skipped at the second tap

// The turn order: the tracker itself (tracker.js), so the rows are the main window's rows. No row of it needs the map: a tap on a name or on Sheet is shown in the
// main window (`focus`), everything else is an action.
export function mountTurns(root, ctx) {
  let view = null, ui = {}, skipAsk = null, timer = null;
  const set = (list) => new Set(Array.isArray(list) ? list : []);
  const send = (action) => { ctx.send(action); return true; };
  const skipAsked = () => (skipAsk && Date.now() - skipAsk.at < SKIP_ASK_MS ? skipAsk.id : null);
  const tracker = createTracker({
    root, state: () => view?.state, isDM: () => view?.you.role === 'dm', mine: (e) => set(ui.mine).has(e?.id), act: send, toast: ctx.note,
    link: (e) => ui.link?.[e.id] ?? null, lost: () => set(ui.lost), skipAsked,
    pick: (id) => ctx.focus(id), openSheet: (id) => ctx.focus(id, true),
    skip: (id) => {
      if (set(ui.others).has(id) && skipAsked() !== id) { skipAsk = { id, at: Date.now() }; clearTimeout(timer); timer = setTimeout(() => tracker.render(), SKIP_ASK_MS + 50); tracker.render(); return; }
      skipAsk = null; send({ type: 'endTurn', actor: id, skip: true });
    },
  });
  root.classList.add('edit');       // the DM's controls stay out however narrow the window is: a phone folds them behind Edit, a pop-out is a desk's
  return {
    update(v, u) { view = v; ui = u ?? {}; tracker.render(); },
    destroy() { clearTimeout(timer); root.replaceChildren?.(); },
  };
}

export const PANELS = { turns: { title: 'Turn order', mount: mountTurns } };
