// The level meter (issue #2235; docs/specs/portable-characters.md, Decision 6): a bar of 20 levels that shows where a character is, where it started, and who says so
// for each level. It reads what `verifyChain` (shared/lineage.js) gives and decides nothing. Every word on screen is in `WORDS`; a segment's kind is told by its class
// (a pattern in levelmeter.css, never a colour alone) and by the legend under the bar. The top half is pure (no page); `levelMeter` draws. Text from a file is only
// ever set as text.
import { verifyChain } from './shared/lineage.js';

const levels = (n) => `${n} level${n === 1 ? '' : 's'}`;
export const WORDS = Object.freeze({
  // Each segment kind (lineage.js, SEGMENT_KINDS). `arrived` is written from the level the character was created at.
  kinds: Object.freeze({
    arrived: (born) => (born > 1 ? `Created at level ${born}` : 'Started at level 1'),
    official: 'Gained at a table recorded by the official server',
    here: 'Gained at this table',
    trusted: 'Gained at a table whose server you trust',
    unknown: 'Signed by a server nobody here knows',
    granted: 'Given by the DM, no XP',
    self: 'The player says so',
    broken: 'The record does not add up',
    empty: 'Not reached',
  }),
  // The grade: one sentence for each verdict (lineage.js, VERDICTS).
  verdicts: Object.freeze({
    none: 'No history.',
    broken: 'The record does not add up.',
    'self-reported': 'Nothing is signed: the player says so.',
    'signed-unknown': 'Signed by a server nobody here knows.',
    'signed-trusted': 'Signed by a server you trust.',
    'signed-here': 'Signed by this server.',
    official: 'Signed by the official server.',
  }),
  born: Object.freeze({ self: (n) => `The player says it was created at level ${n}.`, table: (n) => `Created at level ${n}.` }),
  tables: (n) => `Grown through ${n} table${n === 1 ? '' : 's'}.`,
  // How many levels each kind gave, past the level it was created at. `signed` leads the first signed count.
  by: Object.freeze({ official: 'by the official server', here: 'by this server', trusted: 'by a server you trust', unknown: 'by a server nobody here knows' }),
  counts: Object.freeze({ granted: 'given by the DM', self: 'on the player\'s word only' }),
  edited: 'Edited since the last record.',
  inconsistent: 'Its entries do not add up.',
  unchecked: 'This device cannot check signatures, so nobody is vouched for here.',
  forked: 'It is a copy of another character.',
  bonus: (n) => `${levels(n)} mostly awarded by the DM.`,
  notch: (n) => `Notch: created at level ${n}.`,
  now: (n) => (n ? `Level ${n} of 20` : 'No level'),
  details: 'Details',
  signer: Object.freeze({
    official: () => 'the official server', here: () => 'this server',
    trusted: (key) => `a trusted server, key ${key}...`, unknown: (key) => `an unknown server, key ${key}...`,
  }),
  basis: Object.freeze({ xp: 'earned with XP', dm: 'given by the DM' }),
  block: (b) => [b.at, `signed by ${b.signer}`, `level ${b.level}`, b.basis, b.bonus ? 'XP mostly awarded by the DM' : '', b.revoked ? 'taken back' : ''].filter(Boolean).join(', '),
});

// "level 3", "levels 2 to 4, 7".
function ranges(list) {
  const out = [];
  for (const n of list) { const last = out.at(-1); if (last && n === last[1] + 1) last[1] = n; else out.push([n, n]); }
  return `level${list.length === 1 ? '' : 's'} ${out.map(([a, z]) => (a === z ? a : `${a} to ${z}`)).join(', ')}`;
}

function counts(meter) {
  const out = [];
  let signed = false;
  for (const kind of ['official', 'here', 'trusted', 'unknown', 'granted', 'self']) {
    const n = meter.filter((s) => s.kind === kind).length;
    if (!n) continue;
    const who = WORDS.by[kind], tail = who ? `${signed ? '' : 'signed '}${who}` : WORDS.counts[kind];
    out.push(`${out.length ? n : levels(n)} ${tail}`);
    if (who) signed = true;
  }
  return out.length ? `${out.join(', ')}.` : '';
}

// The XP basis of the levels one block gave, and whether one of them came mostly from the DM's bonus lines.
function blockDetail(file, r, b) {
  const steps = (file.blocks?.[b.n - 1]?.entries ?? []).filter((e) => e.kind === 'levelUp' || e.kind === 'reset');
  return {
    n: b.n, at: b.at, level: b.level, revoked: !!b.revoked,
    signer: (WORDS.signer[b.signer] ?? WORDS.signer.unknown)(String(b.key).slice(0, 4)),
    basis: [...new Set(steps.map((e) => WORDS.basis[e.basis]).filter(Boolean))].join(' and '),
    bonus: !b.revoked && steps.some((e) => e.kind === 'levelUp' && r.meter[e.to - 1]?.bonus),
  };
}

// Everything the meter says, from a file and what `verifyChain` said of it.
export function meterModel(file, r) {
  const broken = r.verdict === 'broken', born = broken ? null : r.born, grade = WORDS.verdicts[r.verdict] ?? WORDS.verdicts.broken;
  const segments = r.meter.map((s) => ({ level: s.level, kind: s.kind, className: `lm-seg lm-${s.kind}`, current: s.level === r.level, notch: s.level === born?.level }));
  const legend = [...new Set(r.meter.map((s) => s.kind))].filter((k) => k !== 'empty').map((kind) => {
    const words = WORDS.kinds[kind];
    return { kind, words: typeof words === 'function' ? words(born?.level ?? 1) : words, levels: ranges(r.meter.filter((s) => s.kind === kind).map((s) => s.level)) };
  });
  const tables = new Set(r.blocks.filter((b) => !b.revoked).map((b) => b.tid)).size;
  const bonus = r.meter.filter((s) => s.bonus).length;
  const summary = !born ? grade : [
    (WORDS.born[born.by] ?? WORDS.born.self)(born.level),
    tables ? WORDS.tables(tables) : '',
    counts(r.meter),
    bonus ? WORDS.bonus(bonus) : '',
    r.editedSinceLastBlock ? WORDS.edited : '',
  ].filter(Boolean).join(' ');
  const notes = [
    r.unchecked ? WORDS.unchecked : '',
    !broken && r.verdict !== 'none' && !r.consistent ? WORDS.inconsistent : '',
    r.forked ? WORDS.forked : '',
  ].filter(Boolean);
  return {
    verdict: r.verdict, grade: summary === grade ? '' : grade, summary, notes, now: WORDS.now(r.level), born: born?.level ?? null,
    notch: born ? WORDS.notch(born.level) : '', segments, legend, details: r.blocks.map((b) => blockDetail(file, r, b)),
  };
}

// The model of one file. This device holds no server's key and trusts none, so a signed block reads as an unknown server's (`opts` is for a screen at a table).
export const readMeter = async (file, opts = {}) => meterModel(file, await verifyChain(file, opts));

// The elements of a model. `el(tag, props, ...kids)` is the caller's element maker; strings go in as text.
export function drawModel(el, m) {
  const bar = el('div', { class: `lm-bar lm-is-${m.verdict}`, role: 'img', 'aria-label': [m.now, m.notch, ...m.legend.map((l) => `${l.words}: ${l.levels}.`)].filter(Boolean).join(' ') },
    ...m.segments.map((s) => el('span', { class: `${s.className}${s.current ? ' lm-current' : ''}${s.notch ? ' lm-notch' : ''}`, 'data-level': String(s.level) })));
  return [
    el('p', { class: 'lm-summary', text: m.summary }),
    m.grade ? el('p', { class: 'lm-grade', text: m.grade }) : null,
    ...m.notes.map((t) => el('p', { class: 'lm-note', text: t })),
    bar,
    el('p', { class: 'lm-now', text: [m.now, m.notch].filter(Boolean).join('. ') }),
    m.legend.length ? el('ul', { class: 'lm-legend' }, ...m.legend.map((l) => el('li', {}, el('span', { class: `lm-seg lm-${l.kind}`, 'aria-hidden': 'true' }), el('span', { class: 'lm-words', text: `${l.words}: ${l.levels}` })))) : null,
    m.details.length ? el('details', { class: 'lm-details' }, el('summary', { text: WORDS.details }), el('ul', {}, ...m.details.map((d) => el('li', { text: WORDS.block(d) })))) : null,
  ].filter(Boolean);
}

// A character's meter: the box at once, its contents when the history has been read. A file is never changed in place, so each is read once.
const read = new WeakMap();
export function levelMeter(el, file) {
  const box = el('div', { class: 'lm' });
  if (!read.has(file)) read.set(file, readMeter(file));
  // `verifyChain` never throws; anything else that goes wrong leaves the card without a meter, not with an error.
  read.get(file).then((m) => box.replaceChildren(...drawModel(el, m))).catch(() => {});
  return box;
}
