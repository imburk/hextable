// Luck in the log (issue #1067, DEBT T123 (1)): a roll whose d20 showed a 1 and was rolled again by Halfling Luck carries
// `luck: [{ name, was, now }]`, one entry for each d20 rolled again. The log line says so in words: "Luck: rolled 1, rerolled 14."
// (several entries: "Luck: rolled 1, rerolled 14; rolled 1, rerolled 3."). Plain text, so it reads the same in every theme and aloud.
const whole = (n) => Number.isInteger(n) && n >= 1 && n <= 20;
export function luckWords(ev) {
  if (!Array.isArray(ev?.luck)) return '';
  const parts = ev.luck.filter((l) => l && whole(l.was) && whole(l.now)).map((l) => `rolled ${l.was}, rerolled ${l.now}`);
  return parts.length ? `Luck: ${parts.join('; ')}.` : '';
}
// The log's `[text, class, kind]` for an event with its Luck sentence added to the text (the line itself when there is none).
export function withLuck(line, ev) {
  const w = luckWords(ev);
  return line && w && typeof line[0] === 'string' ? [`${line[0]} ${w}`, ...line.slice(1)] : line;
}
