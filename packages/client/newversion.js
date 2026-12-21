// "A new version is ready" (#646, #2031). The page notes which build it was loaded as, and asks the server again at the moments below; if the
// build is another, a quiet chip ("New version: reload when ready") offers the reload. It never reloads by itself, and it is shown only at a calm
// moment: no fight on, nobody's turn running (`calm`). "Later" keeps it away until the next calm moment. The one thing that is not quiet: a table
// whose state version is not this page's (`stateVersion`), which this page cannot play, says so in plain words and asks for the reload at once.
// The comparison (`compareBuilds`) has no DOM and is tested in Node; `mountNewVersion` is the banner and the triggers.
//
// A build's id is the commit in build.json ({ commit, when, ... }); a build with no commit is told by its `when`. A stamp with neither,
// or a failed fetch, is "unknown", and unknown never shows a banner: a bad answer must not nag.

// The id of a build stamp, or null.
export function buildId(stamp) {
  if (!stamp || typeof stamp !== 'object') return null;
  for (const k of ['commit', 'when']) if (typeof stamp[k] === 'string' && stamp[k].trim()) return `${k}:${stamp[k].trim()}`;
  return null;
}
const field = (stamp, k) => (typeof stamp?.[k] === 'string' && stamp[k].trim() ? stamp[k].trim() : null);

// 'same' | 'different' | 'unknown', for the stamp the page was loaded with and the one the server answers now. Commits are compared when both
// stamps have one; otherwise the build time (a server told its commit by its host, and a page built where there was no git, still agree on `when`).
export function compareBuilds(loaded, now) {
  if (buildId(loaded) === null || buildId(now) === null) return 'unknown';
  const [a, b] = field(loaded, 'commit') && field(now, 'commit') ? [field(loaded, 'commit'), field(now, 'commit')] : [field(loaded, 'when'), field(now, 'when')];
  if (a === null || b === null) return 'unknown';
  return a === b ? 'same' : 'different';
}

// The stamp in the page's <meta name="hextable-build" content="<commit>|<when>"> (scripts/build.mjs), or null if it is missing or not that shape.
export function stampOfMeta(content) {
  const m = /^([0-9a-f]{7}|)\|(\S{1,40})$/i.exec(String(content ?? '').trim());
  return m ? { ...(m[1] && { commit: m[1] }), when: m[2] } : null;
}

// The build this page is: the one stamped into it when it has one; else (run from source) the first good answer of the server, as `first`.
export const chooseLoaded = (metaContent, first) => stampOfMeta(metaContent) ?? (buildId(first) !== null ? first : null);

// Should the banner show? `dismissed` is the id the player said "Later" to: it stays away until the server's build is yet another.
export const shouldOffer = (loaded, now, dismissed = null) => compareBuilds(loaded, now) === 'different' && buildId(now) !== dismissed;

// The words, one place. The chip is quiet; the other says what is wrong and what to do.
export const CHIP_WORDS = 'New version: reload when ready';
// Can this page play the table's state? Both are the state version (the page's from the rules it carries, the table's from the state it was sent).
// Null when they agree or either is unknown; else the plain sentence. The one case that must be reloaded at once.
export function stateMismatch(table, mine) {
  if (!Number.isInteger(table) || !Number.isInteger(mine) || table === mine) return null;
  return table > mine ? 'This table now runs a newer version of the game than this page, and this page cannot play it. Reload now to keep playing.'
    : 'This table runs an older version of the game than this page, and this page cannot play it. Reload now to match the table.';
}

// A seat whose socket has just come back (the DM's tracker): the report the DM holds is about the old socket, and the player's own judgement of the new
// one starts as "lost" and takes a few pings to recover. `seen` is linkquality's seenState for the seat; while it says lost, the table says the seat is
// online (`online`), and the socket came back (the seat's, or the DM's own) less than the grace ago, it is "Just reconnected" (shaky), never Lost.
// `since` is when (ms) the socket came back, or 0/undefined if it has not. After the grace the seat is judged as before.
export const RETURN_GRACE_MS = 20000;
export function afterReturn(seen, { online, since, now, staleMs = 40000 }) {
  if (!seen || seen.state !== 'lost' || online !== true || !since) return seen;
  if (now - since >= Math.min(staleMs, RETURN_GRACE_MS)) return seen;
  return { state: 'shaky', text: 'Just reconnected' };
}

// The chip and its triggers. fetchBuild() resolves to a stamp or rejects; `doc` and `reload` are injectable. Returns
// { check, onReconnect, solo, calm, stateVersion } : `check()` asks now; `onReconnect()` is for a table's transport when its socket opens again;
// `solo(isSolo)` starts the solo trigger (a check when the tab comes back into view, while `isSolo()`; a table has the reconnect instead);
// `calm(isCalm)` is told, whenever the game state changes, whether this is a calm moment (no fight, no turn running); `stateVersion(table, mine)` is
// told the table's state version and this page's.
export function mountNewVersion({ fetchBuild, doc = document, reload = () => location.reload() }) {
  let loaded = chooseLoaded(doc.querySelector?.('meta[name="hextable-build"]')?.getAttribute('content'), null), offered = null, away = false, isCalm = true, must = null, busy = false, again = false, el = null, text = null, later = null;
  const build = () => {
    el = doc.createElement('div'); el.id = 'new-version';
    text = doc.createElement('span');
    const go = doc.createElement('button'); go.type = 'button'; go.id = 'new-version-reload'; go.textContent = 'Reload'; go.onclick = () => reload();
    later = doc.createElement('button'); later.type = 'button'; later.id = 'new-version-later'; later.className = 'quiet'; later.textContent = 'Later'; later.setAttribute('aria-label', 'Dismiss the new version notice until the next calm moment');
    later.onclick = () => { away = true; render(); };
    el.append(text, go, later); doc.body.append(el);
  };
  // What shows: the sentence when the table cannot be played (always), else the chip, only at a calm moment and not after "Later".
  function render() {
    const showMust = must !== null, showChip = !showMust && offered !== null && isCalm && !away;
    if (!showMust && !showChip) { if (el) el.hidden = true; return; }
    if (!el) build();
    text.textContent = showMust ? must : CHIP_WORDS;
    el.setAttribute('role', showMust ? 'alert' : 'status'); el.className = showMust ? 'must' : 'chip';
    later.hidden = showMust; el.hidden = false;
  }
  // A check asked for while one is on its way is not dropped: it runs once more when that one ends, so a deploy
  // seen by the later trigger is never missed (the earlier answer may have been fetched before the deploy).
  async function check() {
    if (busy) { again = true; return; }
    busy = true;
    try {
      do {
        again = false;
        try {
          const now = await fetchBuild();
          if (loaded === null) { loaded = chooseLoaded(null, now); continue; } // run from source, no stamp in the page: the first answer is the build this page is
          if (compareBuilds(loaded, now) === 'different') { offered = buildId(now); render(); }
        } catch { /* offline or no build.json: say nothing */ }
      } while (again);
    } finally { busy = false; }
  }
  return {
    check, onReconnect: check,
    solo(isSolo = () => true) { doc.addEventListener('visibilitychange', () => { if (!doc.hidden && isSolo()) check(); }); },
    // A calm moment that comes after a busy one brings back a chip that was put away.
    calm(now) { now = !!now; if (now && !isCalm) away = false; if (now !== isCalm) { isCalm = now; render(); } },
    stateVersion(table, mine) { const said = stateMismatch(table, mine); if (said !== must) { must = said; render(); } },
  };
}
