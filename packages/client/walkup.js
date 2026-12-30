// #1856: a melee attack is armed and a foe cannot be struck from here (a wall between, out of reach). The game offers the walk to where the strike would go through.
// Pure: the page lends what it knows (the engine's own move options on this viewer's state, the engine's answer to the strike from a hex on a copy), and this module chooses the hex and says the words.
// Nothing here decides a rule: a hex is offered only where the engine, asked on a copy with the hero standing there, would take the attack.
import { nameList, provokeWords } from './hints.js';

// Why the strike is refused from here: 'wall' (the engine says a wall is between), 'door' (it names a shut door between, #2355), 'far' (beyond the weapon's reach; `feet` is measured between the bodies, footprint to footprint), or 'other' (the engine's own reason, which a walk does not mend).
export function whyNot({ why, feet, reach }) {
  if (/\b(door|portcullis) between\b/i.test(String(why ?? ''))) return 'door';
  if (/\bwall\b/i.test(String(why ?? ''))) return 'wall';       // the engine's own words come first: a Large foe whose body touches the hero is not "out of reach"
  if (Number.isFinite(feet) && Number.isFinite(reach) && feet > reach) return 'far';
  return 'other';
}

// The hexes the hero may stop on this turn (`options`: the engine's `moveOptions`, a Map or a list of [key, { cost, canStop, h }]), cheapest first, from which the strike would go through.
// `near(h)` is the cheap question (could the weapon reach the foe from there at all: no engine, no copy); `probe(h)` is the dear one (the engine's refusal on a copy with the hero at `h`, '' if it would go through);
// `provokes(h)` says who may take an Opportunity Attack on the way there (a list). The search stops at the first cost that has a hex, once its equals have been seen, and gives up after `maxProbes` asks or when
// `now()` passes `until`, or when `spent()` (the engine calls made so far, for a search whose probes cost many) reaches `budget` (#1869): a phone must not stall. Returns `{ ok: true, hex, key, cost, provokers, probes }` or `{ ok: false, gaveUp, probes }`.
// The cheapest hex; of those that cost the same, one that leaves no foe's reach, else the fewest Opportunity Attacks, else the first by key (the same whoever asks).
export function chooseWalk({ options, near, probe, provokes = () => [], maxProbes = 24, now = () => 0, until = Infinity, spent = () => 0, budget = Infinity }) {
  const cands = [];
  for (const [key, v] of options instanceof Map ? options : new Map(options)) if (v?.canStop && v.cost > 0 && v.h && near(v.h)) cands.push({ key, hex: v.h, cost: v.cost });
  cands.sort((a, b) => a.cost - b.cost || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const found = [];
  let probes = 0, best = Infinity, gaveUp = false, timedOut = false;
  for (const c of cands) {
    if (c.cost > best) break;
    if (probes >= maxProbes || now() > until || spent() >= budget) { gaveUp = !found.length; timedOut = !found.length && now() > until; break; }
    probes++;
    if (!probe(c.hex)) { found.push(c); best = c.cost; }
  }
  if (!found.length) return { ok: false, gaveUp, timedOut, probes };
  const ranked = found.map((c) => ({ ...c, provokers: provokes(c.hex) ?? [] }));
  ranked.sort((a, b) => (a.provokers.length > 0) - (b.provokers.length > 0) || a.provokers.length - b.provokers.length || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const r = ranked[0];
  return { ok: true, hex: r.hex, key: r.key, cost: r.cost, provokers: r.provokers, probes };
}

// Which of the foes to walk to: `plans` is a list of `{ id, plan, feet }` (`plan` from `chooseWalk`, `feet` how far the foe is now). The walks, cheapest first, then the nearer foe, then the id.
export function orderByWalk(plans) {
  return plans.filter((p) => p.plan?.ok).sort((a, b) => a.plan.cost - b.plan.cost || a.feet - b.feet || (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0)).map((p) => p.id);
}

// The order V and C go through the foes of an armed melee attack: those that can be struck from here first (in the order they were given), then those that can be walked to (cheapest walk first), then the rest.
export function keyOrder({ lit, foes, plans }) {
  const struck = new Set(lit), walk = orderByWalk(foes.filter((f) => !struck.has(f.id)).map((f) => ({ id: f.id, plan: plans.get(f.id) ?? null, feet: f.feet })));
  const walked = new Set(walk);
  return [...lit, ...walk, ...foes.filter((f) => !struck.has(f.id) && !walked.has(f.id)).map((f) => f.id)];
}

const ft = (n) => `${Math.round(n)} ft`;

// The hint bar's line for the foe a walk is offered to. `kind` is `whyNot`'s.
export function walkOfferWords({ foe, kind, feet, cost, more = false }) {
  const why = kind === 'wall' ? 'a wall is between' : kind === 'door' ? 'a shut door is between' : kind === 'far' ? `${ft(feet)} away, out of reach` : 'cannot be struck from here';
  return `${foe}: ${why}. Walk ${ft(cost)} to reach it${more ? '. V marks the next foe' : ''}`;
}

// What follows the engine's own words (or ours) when no hex this turn would do: said plainly. null for a refusal a walk would not have mended (`kind` 'other').
export const noWalkWords = (foe, kind) => (kind === 'wall' || kind === 'door' || kind === 'far' ? `${foe} cannot be reached this turn` : null);

// The line once the path and the hex are lit (the first tap or press): what the next one does, and the question a walk like any other asks (`ask`: the drop's or the Opportunity Attack's words, as a move's first tap says them).
export function shownWords({ foe, cost, ask = '' }) {
  return `${foe}: walk ${ft(cost)} to the lit hex. ${ask || `Tap again, or press Walk, to go. Then tap it to strike`}`;
}

// What the hint bar says of a foe marked by V or C that needs a walk (or cannot be reached): Enter shows the walk, Enter again goes. `touch` (#1874): the last thing used was a finger, which has no Enter:
// it taps the foe or presses Walk, as the first words (`shownWords`) say.
export function markWalkWords({ name, feet, plan, kind, why, touch = false }) {
  const head = `Marked: ${name}${Number.isFinite(feet) ? `, ${ft(feet)}` : ''}`, says = String(why ?? '').replace(/\.$/, '');
  if (plan?.ok) return touch ? `${head}. Tap it, or press Walk, to see the walk (${ft(plan.cost)}). Tap again to walk` : `${head}. Enter shows the walk (${ft(plan.cost)}), Enter again walks`;
  if (noWalkWords(name, kind)) return `${head}. ${name} cannot be reached this turn${why ? `. ${touch ? 'A tap' : 'Enter'} would say: ${says}` : ''}`;
  return `${head}.${why ? ` ${touch ? 'A tap' : 'Enter'} would say: ${says}.` : ''}`;
}

// #1874: was the last thing used a finger (or a pen)? `last` is the last input's kind ('touch', 'pen', 'mouse', 'keyboard' or null: nothing used yet); with none, a screen whose main pointer is coarse (`coarse`) is a finger's.
export const byFinger = (last, coarse = false) => (last ? last === 'touch' || last === 'pen' : !!coarse);

// The Opportunity Attack the walk can draw, as a move's own question puts it (`provokers`: names).
export const walkAsk = (provokers) => (provokers?.length ? provokeWords(provokers) : '');

// The foe's name for a line that must name several: kept here so the page and the tests say it the same way.
export const foeNames = (names) => nameList(names);

// #1856 review: what to do with the walk that was sent, on each update, until it is known to be done. `w` is `{ at, from, hex, sel, turn, modeSeq }` (when it was sent, where the hero stood, the hex asked for, who was selected,
// which turn, and the count of the player's choices of aim); `v` is `{ now, hero: { pos } | null, sel, turn, modeSeq, pending, refused, canStrike, ttl }`.
// 'wait': an update that is not the walk's own (the hero has not moved yet), or a question is on the way. 'arm': the hero stands on the hex, or has stopped elsewhere where the foe can be struck. 'drop': refused, the turn, the
// selection or the aim was changed by the player, the time is up, or the hero stopped short with the foe out of reach. Nothing else puts it away.
export function rearmStep(w, v) {
  if (v.refused || !v.hero?.pos || v.sel !== w.sel || v.turn !== w.turn || v.modeSeq !== w.modeSeq || v.now - w.at > (v.ttl ?? 30000)) return 'drop';
  const same = (a, b) => a.q === b.q && a.r === b.r && (a.z ?? 0) === (b.z ?? 0), at = v.hero.pos;
  if (same(at, w.from)) return 'wait';
  if (same(at, w.hex)) return 'arm';
  if (v.pending) return 'wait';
  return v.canStrike ? 'arm' : 'drop';
}

// ---------- #1874: a search that runs out of time is taken up again, and ends in the offer ----------
// The search of a refresh has a budget (so a phone does not stall); what it could not finish is not "no way". `memo` is the page's memo of one state of the table (`newWalkMemo`):
// the engine's answers to "could it strike from this hex" are kept in it, so the next try goes on where the last stopped, and the budget doubles each try (a slow machine gets there).
export const newWalkMemo = () => ({ sig: '', opts: null, plans: new Map(), keys: null, until: 0, retries: 0, asked: new Map() });
export const WALK_TRIES = 10, WALK_WAIT_MS = 60, WALK_BUDGET_CAP_MS = 800;
// The time one try of the search may take: `ms` the first time, double that the next, up to a cap.
export const walkBudgetMs = (ms, tries = 0) => Math.min(ms * 2 ** Math.min(tries, 6), Math.max(ms, WALK_BUDGET_CAP_MS));
// After a try the clock cut short: how long to wait before the next (the page is drawn again then), or null when enough tries have been made. Counts the try.
export const walkTakeUp = (memo) => (memo.retries++ < WALK_TRIES ? WALK_WAIT_MS : null);
// The plan for one foe, one try: `chooseWalk`, with the answers of earlier tries kept in the memo (`probe(h)` is asked once for a hex and a foe).
export function planWalk({ memo, foe, options, near, probe, provokes, now }) {
  const ask = (h) => { const k = `${foe}|${h.q},${h.r},${h.z ?? 0}`; if (!memo.asked.has(k)) memo.asked.set(k, probe(h)); return memo.asked.get(k); };
  return chooseWalk({ options, near, probe: ask, provokes, now, until: memo.until });
}
// What the bar says while the search is still going: not that there is no way.
export const lookingWords = (foe) => `Looking for a way to ${foe}`;
