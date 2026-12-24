// What the build screen offers a new character (#2110): the class's suggested ability scores, its SRD starting kit, our own short list of spells,
// and what is still not chosen. Pure (no DOM), so it runs in Node under test. It decides no rule: `derive` and `validate` do.
// Line numbers are those of reference/srd52/srd52-flow.txt; a test reads the file and checks every class against it.
import { ABILITIES } from './shared/content/schema.js';
import { ARRAY_BY_CLASS } from './shared/scores.js';

// ---------- ability scores ----------
// SRD "Standard Array by Class" (line 2923). A class the table does not list gets 10s, as before.
export const suggestedScores = (cls) => (Object.hasOwn(ARRAY_BY_CLASS, cls) ? { ...ARRAY_BY_CLASS[cls] } : Object.fromEntries(ABILITIES.map((a) => [a, 10])));

// ---------- what is still to choose ----------
// The lines shown beside Save. They warn and jump to their section; whether Save is on is `validate`'s word alone.
// `s`: { weapons: [ids], armour: id|null, offerArmour, skills: how many are still to tick, casters: [{ name, cantrips: [have, most], prepared: [have, most] }] }.
export function missingLines(s) {
  const out = [], n = (k, one) => `${k} ${one}${k === 1 ? '' : 's'}`;
  if (!s.weapons?.length) out.push({ key: 'weapon', sec: 'gear', t: 'No weapon chosen' });
  if (s.offerArmour && !s.armour) out.push({ key: 'armour', sec: 'gear', t: 'No armour chosen' });
  if (s.skills > 0) out.push({ key: 'skills', sec: 'skills', t: `${n(s.skills, 'skill')} not chosen` });
  const many = (s.casters?.length ?? 0) > 1;
  (s.casters ?? []).forEach((q, i) => {
    for (const [key, word] of [['cantrips', 'cantrip'], ['prepared', 'spell']]) {
      const left = q[key][1] - q[key][0];
      if (left > 0) out.push({ key: `${key}-${i}`, sec: 'spells', t: `${many ? `${q.name}: ` : ''}${n(left, word)} not chosen` });
    }
  });
  return out;
}
