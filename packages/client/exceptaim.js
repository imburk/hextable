// Leaving cells out of an area that lasts on the ground (issue #934, DEBT T116): Plant Growth's cast takes `except: [{ q, r }]`, cells inside its area it does not overgrow.
// Pure: plain data in, plain data out; it decides no rule (the engine refuses a cell outside the area, `engine/casting.js`). The aim marks the area, then each tap on a cell inside it
// toggles that cell out (shown unshaded) or back in; Done sends the cast. No tap sends no `except`.

// Whether the spell asks for it: an area spell with an `overgrow` step (the engine's own test for "has a part of its area to leave out").
export const hasExcept = (sp) => !!sp?.area && (sp.def?.effects ?? []).some((st) => st && typeof st === 'object' && 'overgrow' in st);
// The cells left out after a tap on `h`, as a list of "q,r" keys: `h` joins them, or leaves them if it was in. A cell outside the area changes nothing (`null`).
export function toggled(out, h, area) {
  const k = `${h.q},${h.r}`;
  if (!area.includes(k)) return null;
  return out.includes(k) ? out.filter((x) => x !== k) : [...out, k];
}
// The area as shaded: the cells in it that are not left out.
export const shaded = (area, out) => (out.length ? area.filter((k) => !out.includes(k)) : area);
// The `except` the cast sends: a list of { q, r } of the cells left out that are still inside the area, or {} (no field) when none.
export function exceptArg(out, area) {
  const list = out.filter((k) => area.includes(k)).map((k) => { const [q, r] = k.split(',').map(Number); return { q, r }; });
  return list.length ? { except: list } : {};
}
export const exceptWords = (name, n) => (n ? `${name}: ${n} cell${n === 1 ? '' : 's'} left out. Tap a cell to leave it out or put it back, Done to cast` : `${name}: tap cells inside the area to leave them out, Done to cast`);
