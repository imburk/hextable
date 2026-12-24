// What the build screen offers a new character (#2110): the class's suggested ability scores, its SRD starting kit, our own short list of spells,
// and what is still not chosen. Pure (no DOM), so it runs in Node under test. It decides no rule: `derive` and `validate` do.
// Line numbers are those of reference/srd52/srd52-flow.txt; a test reads the file and checks every class against it.
import { ABILITIES } from './shared/content/schema.js';
import { ARRAY_BY_CLASS } from './shared/scores.js';

// ---------- ability scores ----------
// SRD "Standard Array by Class" (line 2923). A class the table does not list gets 10s, as before.
export const suggestedScores = (cls) => (Object.hasOwn(ARRAY_BY_CLASS, cls) ? { ...ARRAY_BY_CLASS[cls] } : Object.fromEntries(ABILITIES.map((a) => [a, 10])));
