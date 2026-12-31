// What a name written in a creature's `gear` says: the count in it, and which thing of the table it names (docs/specs/shops.md, P8).
// Pure and importing nothing, so any module may use it: the content to search is passed in.
const APOSTROPHE = /[\u2018\u2019\u02bc]/g;
// A name as it is compared: any case, straight or curly apostrophes, single spaces.
export const plainName = (s) => String(s).replace(APOSTROPHE, "'").trim().toLowerCase().replace(/\s+/g, ' ');

// The count written in a name: "Iron Spikes (10)" ('paren'), "10 Iron Spikes" ('lead'), "Iron Spikes x10" ('times'), or none ('bare', `n` null).
// `base` is the name without it.
export function splitCount(g) {
  const name = String(g).trim();
  let m = /^(.*?)\s*\((\d+)\)$/.exec(name), form = 'paren';
  if (!m) { m = /^(\d+)\s*[x\u00d7]?\s+(.*)$/i.exec(name); if (m) m = [m[0], m[2], m[1]], form = 'lead'; }
  if (!m) { m = /^(.*?)\s*[x\u00d7]\s*(\d+)$/i.exec(name); form = 'times'; }
  return m ? { base: m[1].trim(), form, n: Number(m[2]) } : { base: name, form: 'bare', n: null };
}

const FAMILY = { 'arcane focus': 'arcane', 'druidic focus': 'druidic', 'holy symbol': 'holy' };
// The names a written name may stand for: itself, and without the plural s or es.
const singulars = (n) => [n, ...(n.endsWith('s') ? [n.slice(0, -1)] : []), ...(/(ch|sh|x|ss)es$/.test(n) ? [n.slice(0, -2)] : [])];

// The entry of one table that a name (without its count) names, or undefined.
function entry(list, base) {
  const want = plainName(base);
  // "Arcane Focus (crystal)", as the SRD's starting equipment writes a focus: the form named, of that family. The table says its staff is also a Quarterstaff.
  const f = /^(.+) \((.+)\)$/.exec(want);
  if (f && Object.hasOwn(FAMILY, f[1])) return list.find((e) => e.focus === FAMILY[f[1]] && (plainName(e.name) === f[2] || (f[2] === 'quarterstaff' && /staff$/.test(plainName(e.name)))));
  for (const w of singulars(want)) { const e = list.find((x) => plainName(x.name) === w); if (e) return e; }
  return list.find((e) => e.bundle && plainName(e.name) === `${want}s`);         // one Arrow of the Arrows
}

// What a name in `gear` is in `content` ({ gear, weapons, armour }, each by id): { kind: 'gear' | 'weapon' | 'armour', id, count }, or null for a name
// none of them has. `count` is how many the name stands for, read as a use's cost reads it; a bare plural of a thing sold in a bundle is one bundle.
export function gearNamed(name, content) {
  if (typeof name !== 'string') return null;
  const tables = [['gear', Object.values(content.gear ?? {})], ['weapon', Object.values(content.weapons ?? {})], ['armour', Object.values(content.armour ?? {})]];
  const { base, form, n } = splitCount(name);
  if (!base) return null;
  for (const [kind, list] of tables) {
    const e = entry(list, base);
    if (e) return { kind, id: e.id, count: form !== 'bare' ? n : e.bundle && /s$/i.test(base) ? e.bundle : 1 };
  }
  return null;
}

// A priced thing in `gear` is a name with its price (R12, spell materials): "Diamond (300 GP)", also read as "Diamond worth 300 GP", with a count as
// any name has ("Diamond (300 GP) x2"). `readPriced` gives { base, gp, count }, `gp` null for a name with no price written; `writePriced` writes the
// first form. A price is never guessed.
const PRICE = /^(.*?\S)(?:\s*\(\s*(\d[\d,]*(?:\.\d{1,2})?)\+?\s*GP\s*\)|\s+worth\s+(\d[\d,]*(?:\.\d{1,2})?)\+?\s*GP(?:\s+or\s+more)?)$/i;
export function readPriced(name) {
  const { base, form, n } = splitCount(name), count = form === 'bare' ? 1 : n, m = PRICE.exec(base);
  if (!m) return { base, gp: null, count };
  // The count may stand before the price too: "Diamond x2 (500 GP)" is two of 500 GP.
  const inner = form === 'bare' ? splitCount(m[1]) : null, more = inner && inner.form !== 'bare';
  return { base: more ? inner.base : m[1], gp: Number((m[2] ?? m[3]).replace(/,/g, '')), count: more ? inner.n : count };
}
export const writePriced = (base, gp, count = 1) => `${base} (${gp.toLocaleString('en-US')} GP)${count > 1 ? ` x${count}` : ''}`;

// Is a written thing (without price and count) what a spell's `material` asks for: one of its names or `also`, or a name with the word `says`?
export function isMaterial(base, m) {
  const have = plainName(base);
  return [m.item, m.also ?? []].flat().some((x) => { const want = plainName(x); return have === want || have === `${want}s`; }) || (!!m.says && new RegExp(`\\b${m.says}\\b`).test(have));
}
