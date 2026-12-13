// The DM's to-do tray, quieter (issue #1756): which cards stand open and which are folded. Nothing is dropped: a folded card is still a whole card with its Dismiss.
//
//   groupCards(cards, { live })  -> { notes: [{ head, more: [card, ...] }], runs: [card, ...] }
//
// Newest first. A `manual` note repeated (the same name from the same actor) stands once, its older twins folded under it. A "You run" card is routine (one for every
// turn of a creature whose abilities the engine does not run): when there are two or more, they are folded together, except the one for the turn that is on now (`live(card)`).
export function groupCards(cards, { live = () => false } = {}) {
  const newest = [...cards].sort((a, b) => (b.up ?? b.n) - (a.up ?? a.n) || b.n - a.n);
  const notes = [], runs = [], by = new Map();
  const routine = newest.filter((c) => c.kind === 'run' && !live(c)).length > 1;      // one such card alone is no noise: it stands as a card
  for (const c of newest) {
    if (c.kind === 'run' && !live(c) && routine) { runs.push(c); continue; }
    const k = c.kind === 'run' ? null : `${c.kind}|${c.actor ?? ''}|${c.name ?? ''}`;
    const g = k && by.get(k);
    if (g) { g.more.push(c); continue; }
    const n = { head: c, more: [] };
    notes.push(n);
    if (k) by.set(k, n);
  }
  return { notes, runs };
}
