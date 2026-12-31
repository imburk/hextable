// The logic of two of the atlas editor's forms (atlas.js; docs/specs/travel.md, Decision 13; #2357): the battle map a pin takes and the encounter table of a route. Pure: atlas.js draws from it and sends.
// A table is kept as the world file has it (a die and rows of ranges); the form has it as rows with a weight, so that nobody types a range.
import { moduleOfId } from './shared/places.js';
import { madeKey, WORLD_LIMITS } from './shared/worldpack.js';
import { timeText } from './travel.js';

// ---------- a pin's battle map ----------
const words = (key) => String(key).replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
const places = (S) => Object.values(S.world?.nodes ?? {}).filter((n) => ['map', 'vessel'].includes(n.kind) && !n.gone && !n.site && !n.id.includes('/') && (typeof n.map === 'string' || n.added));
const keyOf = (n) => n.map ?? madeKey(n.id);
// The select's value for what the pin has, and its options. `pin` is the index's own (null: a new one). A value is '' (none), a place's id, a map's key, '@play' (a copy of the map in play, which the engine keeps as the pin is
// saved) or '@keep' (several, as a world file may give: left as they are).
// `stock`: the ready maps, each offered as '@stock:id' (a place made from it as the pin is saved, as "Leads to" makes one).
export function battleChoices(S, pin = null, stock = []) {
  const here = places(S), has = pin?.battle ?? [], nodes = Object.values(S.world?.nodes ?? {});
  const named = new Set(nodes.flatMap((n) => [n, ...(n.pins ?? [])]).flatMap((x) => x.battle ?? []));
  const loose = !S.place && !S.journey && !!S.map && !S.map.holding;
  const options = [['', 'None'], ...here.map((n) => [n.id, `${n.name ?? words(n.id)}${n.id === S.place ? ' (on the table)' : ''}`]),
    ...[...named].filter((k) => !here.some((n) => keyOf(n) === k)).map((k) => [k, words(k)]), ...stock.map((m) => [`@stock:${m.id}`, `Ready map: ${m.map.name}`]), ...(loose ? [['@play', `A copy of the map in play: ${S.map.name}`]] : [])];
  const one = here.find((n) => keyOf(n) === has[0]);
  const value = !has.length ? '' : has.length === 1 ? one?.id ?? has[0] : '@keep';
  if (value === '@keep') options.push(['@keep', has.map((k) => here.find((n) => keyOf(n) === k)?.name ?? words(k)).join(', ')]);
  return { value, options };
}
// The place among `values` (a select's values, or a pin's `to`) where something is kept while the table is elsewhere, or null: the DM is asked once before a pin lets go of it.
export const keptAt = (S, values) => values.find((v) => v && S.parked?.[v] && ['map', 'vessel'].includes(S.world?.nodes?.[v]?.kind)) ?? null;

// ---------- a route's encounter table ----------
const rowForm = (r = {}) => ({ w: String(r.w ?? 1), foes: structuredClone(r.foes ?? []), text: r.text ?? '', scene: !!r.scene, q: '' });
// A table's rows as the form has them, in the order of their ranges; what a die of one kind rolls that no row takes is a row where nothing happens, so that the chances stay.
function rowsOf(t) {
  const rows = [...(t?.rows ?? [])].sort((a, b) => a.range[0] - b.range[0]).map((r) => rowForm({ ...r, w: r.range[1] - r.range[0] + 1 }));
  const die = /^1?d(\d+)$/.exec(t?.die ?? ''), rest = die ? Number(die[1]) - rows.reduce((a, r) => a + Number(r.w), 0) : 0;
  return rest > 0 ? [...rows, rowForm({ w: rest })] : rows;
}
// The tables a route may roll on: the world's, and a module's own only for that module's routes (the engine's rule).
export const tablesFor = (world, r) => (world?.tables ?? []).filter((t) => moduleOfId(t?.id) === null || moduleOfId(t.id) === moduleOfId(r?.id));
export const tableOf = (world, id) => (world?.tables ?? []).find((t) => t?.id === id) ?? null;
// The form of the route `r`: its own table, or `use` (another of the world's); with neither, a new one of two rows, three times in four nothing.
export function tableForm(world, r, use = r.encounters?.table ?? '', minutes = null) {
  const t = tableOf(world, use), e = r.encounters ?? {};
  // A new interval gives at least one check on this way: every 4 hours, or half the way where it takes no longer than that.
  const every = e.every ?? (minutes > 0 && minutes <= 240 ? Math.max(1, Math.floor(minutes / 2)) : 240);
  return { use: t?.id ?? '', name: t?.name ?? `On ${r.name ?? 'this way'}`.slice(0, WORLD_LIMITS.name), every: String(every), roll: r.encounters ? e.roll ?? '' : 'engine', rows: t ? rowsOf(t) : [rowForm({ w: 3 }), rowForm()] };
}
// What an interval gives on a way of `minutes`: a check at each whole interval before the arrival, none at the arrival itself (engine/journeys.js). null where the way's time or the interval is not said.
export function checksSay(minutes, every) {
  const each = Number(every);
  if (!(minutes > 0 && Number.isInteger(each) && each >= 1)) return null;
  const n = Math.ceil(minutes / each) - 1, way = `At the usual pace the way takes ${timeText(minutes)}`;
  return { text: n ? `${way}: ${n} ${n === 1 ? 'check' : 'checks'}.` : `${way}: no check falls on it. Check more often than that.`, none: !n };
}
export const newRow = () => rowForm();
export const totalOf = (form) => form.rows.reduce((a, r) => a + (Number(r.w) > 0 ? Number(r.w) : 0), 0);
export const chanceText = (form, i) => { const w = Number(form.rows[i]?.w), n = totalOf(form); return w > 0 && n ? `${w} in ${n}` : ''; };
const written = (rows) => rows.map((r) => [Number(r.w), r.foes, r.text.trim(), r.scene]);
// The `atlasEdit` the form stands for, or { wrong }. A table left as it was is only taken (`table`): its die and its ranges are not written anew.
export function tableAction(form, world, route) {
  const every = Number(form.every), was = tableOf(world, form.use);
  if (!(Number.isInteger(every) && every >= 1)) return { wrong: 'Say how many minutes of travel pass between checks.' };
  if (!form.rows.length || !form.rows.every((r) => Number.isInteger(Number(r.w)) && Number(r.w) >= 1)) return { wrong: 'Give each row a weight: a whole number, 1 or more.' };
  const a = { op: 'table', do: 'set', route, ...(was ? { table: was.id } : {}), every, roll: form.roll || null };
  if (was && form.name.trim() === was.name && JSON.stringify(written(form.rows)) === JSON.stringify(written(rowsOf(was)))) return a;
  if (totalOf(form) > 999) return { wrong: 'The weights add up to 999 at most.' };
  let at = 1;
  const rows = form.rows.map((r) => {
    const lo = at, text = r.text.trim();
    at += Number(r.w);
    return { range: [lo, at - 1], ...(text ? { text } : {}), ...(r.foes.length ? { foes: r.foes } : {}), ...(r.scene ? { scene: true } : {}) };
  });
  return { ...a, name: form.name.trim(), die: `1d${at - 1}`, rows };
}
