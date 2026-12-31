// The one way the engine reads a declared table rule (content/srd52/table-rules.js; docs/specs/rules-expansion.md, R12). It imports the data
// file alone, so any module may use it. Absent means the rule's default, so no saved game changes.
import { tableRules } from './content/srd52/table-rules.js';

const RULES = Object.fromEntries(tableRules.map((r) => [r.id, r]));
export const tableRule = (s, id) => s?.settings?.[id] ?? RULES[id]?.default;
