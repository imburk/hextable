// Local preflight: picks the tests and smoke passes a change is known to trip, then runs the cheap checks in order.
//   node scripts/preflight.mjs [--list] [--base <ref>] [--head <ref>] [--smoke] [--issue N[,M...]] [--no-scope]
// --list prints the picks and which map line or rule made each, and runs nothing. Without --head the change is the
// working tree (committed, uncommitted and untracked) against the merge base with --base (default origin/main).
// Scope check (#1351), with the cheap checks and before any test: every file the change touches must be in the file list of its issue
// (the backticked paths of the issue's `**Files:**` paragraphs, plus lead comments that start `**Files**`, read with `gh`). The issue is
// --issue N[,M...], else the number in the branch name (`1350-x`; `train-1340-1342-x` is both); no number skips it, --no-scope skips it on purpose,
// an issue that cannot be read fails (never passes silently). scripts/preflight-map.json is always allowed.
// First of the other cheap checks, before any test: file size (#1153). For every file the change adds or modifies, in the working tree
// and in each commit between the merge base and HEAD (so a bad blob a later commit repairs still fails, naming its commit), fail
// when it is over 2 MB, or grew by more than 50% and more than 200 KB against its size at the merge base. reference/ is exempt, and
// a file already over 2 MB at the merge base is judged on growth only. It reads git objects only (sizes, no contents).
// The map is scripts/preflight-map.json (data only); a line may carry `pattern` (regex or list) matched against the added diff lines. Output is short on purpose: a failing test file shows only the
// names of its failing tests and the first line of each error, never a golden's expected/actual.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HUB = 12;                 // a module imported by more tests than this is not expanded: it would pick the full run

// ---- globs: `*` is within one path part, `**` crosses parts, `**/` may be empty ----
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*';
      } else re += '[^/]*';
    } else re += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}
export const globMatch = (glob, file) => globToRegExp(glob).test(file);

// ---- what a test file refers to: quoted relative paths, resolved from its folder (repo-relative) ----
export function refsOf(testFile, text) {
  const out = new Set();
  for (const m of text.matchAll(/['"`](\.{1,2}\/[^'"`\s]*\.(?:m?js|json))['"`]/g)) out.add(posix.normalize(posix.join(posix.dirname(testFile), m[1])));
  return [...out];
}

// ---- the registry of scripts/smoke.mjs, read as text (smoke.mjs runs a browser when imported) ----
export function parseRegistry(src) {
  const body = src.match(/const REGISTRY = \{\n([\s\S]*?)\n\};/);
  const out = new Map();
  if (!body) return out;
  for (const m of body[1].matchAll(/^\s*'?([\w-]+)'?:\s*\[([^\]]*)\]/gm)) out.set(m[1], [...m[2].matchAll(/'([^']+)'/g)].map((f) => f[1]));
  return out;
}

// ---- added lines of a unified diff (-U0), per file: Map file -> lines starting with `+`, not `+++` ----
export function addedLines(diff) {
  const out = new Map();
  let file = null;
  for (const l of diff.split('\n')) {
    const m = l.match(/^\+\+\+ (?:b\/(.*)|\/dev\/null)$/);
    if (m) { file = m[1] ?? null; if (file && !out.has(file)) out.set(file, []); continue; }
    if (file && l.startsWith('+') && !l.startsWith('+++')) out.get(file).push(l.slice(1));
  }
  return out;
}

// a map line's optional `pattern` (a string or a list of them): the first one found in the added lines of the files hit, or null.
// Without `pattern` the line fires as it always did (returns ''). With `added` unknown (null) it fires too: never narrow blind.
export function patternFired(line, hit, added) {
  if (line.pattern == null) return '';
  const pats = [].concat(line.pattern);
  if (!added) return `/${pats[0]}/`;
  for (const p of pats) {
    const re = new RegExp(p);
    if (hit.some((f) => (added.get(f) || []).some((l) => re.test(l)))) return `/${p}/`;
  }
  return null;
}

// ---- content entries (#1200): the ids of the entries a diff touches, and the tests that name them ----
// An entry is the outermost object literal holding its own `id: "<id>"`; nested ids (a monster's action) belong to it. Read as text:
// braces are counted outside strings, comments and template literals. Returns [{ id, from, to }] (1-based, inclusive lines).
export function entriesOf(text) {
  const out = [], stack = [];
  let line = 1, i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i], d = text[i + 1];
    if (c === '\n') { line++; i++; continue; }
    if (c === '/' && d === '/') { while (i < n && text[i] !== '\n') i++; continue; }
    if (c === '/' && d === '*') { i += 2; while (i < n && !(text[i] === '*' && text[i + 1] === '/')) { if (text[i] === '\n') line++; i++; } i += 2; continue; }
    if (c === '"' || c === "'" || c === '`') {
      const start = i; i++;
      while (i < n && text[i] !== c) { if (text[i] === '\\') i++; else if (text[i] === '\n') line++; i++; }
      i++;
      continue;
    }
    if (c === '{') { stack.push({ from: line, id: undefined, depth: stack.length }); i++; continue; }
    if (c === '}') {
      const o = stack.pop(); i++;
      if (o && o.id !== undefined && !stack.some((s) => s.id !== undefined)) out.push({ id: o.id, from: o.from, to: line });
      continue;
    }
    if (c === 'i' && d === 'd' && stack.length && !/[\w$.]/.test(text[i - 1] || ' ')) {
      const m = /^id:\s*(["'`])([^"'`\n]+)\1/.exec(text.slice(i, i + 120));
      const top = stack[stack.length - 1];
      if (m && top.id === undefined) top.id = m[2];
    }
    i++;
  }
  return out;
}
// hunks of a -U0 diff of one file: [{ oldFrom, oldCount, newFrom, newCount }]
export function hunksOf(diff) {
  return [...diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map((m) => ({ oldFrom: +m[1], oldCount: m[2] === undefined ? 1 : +m[2], newFrom: +m[3], newCount: m[4] === undefined ? 1 : +m[4] }));
}
// the ids whose lines a change touches: removed lines are looked up in the base text, added lines in the head text
export function touchedIds(baseText, headText, hunks) {
  const ids = new Set();
  const mark = (entries, from, count) => { const to = from + Math.max(count, 1) - 1; for (const e of entries) if (e.from <= to && e.to >= from) ids.add(e.id); };
  const b = entriesOf(baseText || ''), h = entriesOf(headText || '');
  for (const k of hunks) {
    if (k.oldCount > 0) mark(b, k.oldFrom, k.oldCount);
    if (k.newCount > 0) mark(h, k.newFrom, k.newCount);
  }
  return ids;
}
export const ID_HUB = 15;       // an id more test files name than this is not expanded
export const CONTENT_RE = /^packages\/rules\/src\/content\/srd52\/.*\.js$/;
// An entry is named in quotes ("fly"), or as a key of an upper-case table (`SPELLS.fly`, `MONSTERS.goblin`): the lead's full test caught a Fly tier pin the quotes missed (#1210).
const quoted = (text, id) => ['"', "'", '`'].some((q) => text.includes(q + id + q)) || (/^[A-Za-z_$][\w$]*$/.test(id) && new RegExp(`\\b[A-Z][A-Z0-9_]*\\.${id}\\b`).test(text));

// ---- the picks. changed: repo-relative files. refs: Map test file -> files it refers to. ----
// ids: Map entry id -> changed content file; texts: Map test file -> its text (both optional, for the entry rule).
export function pick(changed, { map, registry, refs, added = null, ids = null, texts = null }) {
  const tests = new Map(), smoke = new Map(), hubs = new Map(), idHubs = new Map();
  const add = (m, k, why) => { if (!m.has(k)) m.set(k, []); if (!m.get(k).includes(why)) m.get(k).push(why); };
  const isTest = (f) => /^packages\/[^/]+\/test\/[^/]+\.test\.js$/.test(f);
  for (const f of changed) {
    if (isTest(f) && existsSync(join(ROOT, f))) add(tests, f, 'changed itself');
    const sm = f.match(/^scripts\/smoke\/([^/]+)\.mjs$/);
    if (sm) for (const [pass, files] of registry) if (files.includes(sm[1])) add(smoke, pass, `registry pass listing ${sm[1]}`);
  }
  map.forEach((line, i) => {
    const hit = changed.filter((f) => line.when.some((g) => globMatch(g, f)));
    if (!hit.length) return;
    const fired = patternFired(line, hit.filter((f) => line.when.some((g) => globMatch(g, f))), added);
    if (fired === null) return;
    const why = `map line ${i + 1}${fired ? ` ${fired}` : ''}`;
    for (const t of line.tests || []) add(tests, t, why);
    for (const s of line.smoke || []) add(smoke, s, why);
  });
  const importers = new Map();
  for (const [t, rs] of refs) for (const r of rs) { if (!importers.has(r)) importers.set(r, []); importers.get(r).push(t); }
  for (const f of changed) {
    if (!/^packages\/[^/]+\/(src\/.*|test\/.*)$/.test(f) && !/^packages\/client\/[^/]+\.js$/.test(f)) continue;
    const who = (importers.get(f) || []).filter((t) => t !== f);
    if (who.length > HUB) { hubs.set(f, who.length); continue; }
    for (const t of who) add(tests, t, `imports ${f}`);
  }
  if (ids && texts) for (const id of ids.keys()) {
    const who = [...texts].filter(([t, x]) => isTest(t) && quoted(x, id)).map(([t]) => t);
    if (who.length > ID_HUB) { idHubs.set(id, who.length); continue; }
    for (const t of who) add(tests, t, `names entry ${id}`);
  }
  return { tests, smoke, hubs, idHubs };
}

// ---- git ----
const git = (args) => spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
function changedFiles(base, head) {
  if (head) {
    const r = git(['diff', '--name-only', `${base}...${head}`]);
    if (r.status !== 0) throw new Error(`git diff failed: ${(r.stderr || '').split('\n')[0]}`);
    return r.stdout.split('\n').filter(Boolean);
  }
  const mb = git(['merge-base', base, 'HEAD']);
  if (mb.status !== 0) throw new Error(`no merge base with ${base}: fetch it first (git fetch --depth=80 origin main)`);
  const a = git(['diff', '--name-only', mb.stdout.trim()]), b = git(['ls-files', '--others', '--exclude-standard']);
  return [...new Set([...a.stdout.split('\n'), ...b.stdout.split('\n')].filter(Boolean))];
}

function addedOf(base, head) {
  const mb = head ? `${base}...${head}` : git(['merge-base', base, 'HEAD']).stdout.trim();
  const r = git(['diff', '-U0', '--no-color', '--no-ext-diff', mb]);
  if (r.status !== 0) return null;
  const out = addedLines(r.stdout);
  if (!head) for (const f of git(['ls-files', '--others', '--exclude-standard']).stdout.split('\n').filter(Boolean)) {
    try { out.set(f, readFileSync(join(ROOT, f), 'utf8').split('\n')); } catch { /* unreadable: no lines */ }
  }
  return out;
}

// ids of the content entries the change touches: Map id -> file. Reads the base and head versions of each changed content file.
function touchedEntries(base, head, changed) {
  const mb = head ? `${base}...${head}` : git(['merge-base', base, 'HEAD']).stdout.trim();
  const baseRef = head ? git(['merge-base', base, head]).stdout.trim() : mb;
  const out = new Map();
  for (const f of changed.filter((x) => CONTENT_RE.test(x))) {
    const d = git(['diff', '-U0', '--no-color', '--no-ext-diff', mb, '--', f]);
    if (d.status !== 0) continue;
    const old = git(['show', `${baseRef}:${f}`]);
    let now = null;
    if (head) { const r = git(['show', `${head}:${f}`]); now = r.status === 0 ? r.stdout : ''; }
    else { try { now = readFileSync(join(ROOT, f), 'utf8'); } catch { now = ''; } }
    for (const id of touchedIds(old.status === 0 ? old.stdout : '', now, hunksOf(d.stdout))) if (!out.has(id)) out.set(id, f);
  }
  return out;
}

function testTexts() {
  const out = new Map();
  for (const pkg of readdirSync(join(ROOT, 'packages'))) {
    const dir = join(ROOT, 'packages', pkg, 'test');
    if (!existsSync(dir)) continue;
    for (const n of readdirSync(dir)) if (/\.test\.js$/.test(n)) out.set(`packages/${pkg}/test/${n}`, readFileSync(join(dir, n), 'utf8'));
  }
  return out;
}

function testRefs() {
  const refs = new Map();
  for (const pkg of readdirSync(join(ROOT, 'packages'))) {
    const dir = join(ROOT, 'packages', pkg, 'test');
    if (!existsSync(dir)) continue;
    for (const n of readdirSync(dir)) {
      if (!/\.(m?js)$/.test(n)) continue;
      const rel = `packages/${pkg}/test/${n}`;
      refs.set(rel, refsOf(rel, readFileSync(join(ROOT, rel), 'utf8')));
    }
  }
  return refs;
}

// ---- file size (#1153): a blob over the limit, or grown a lot, in the working tree or any commit since the merge base ----
export const SIZE_LIMIT = 2 * 1024 * 1024, GROWTH_MIN = 200 * 1024, GROWTH_RATIO = 1.5;
const kb = (n) => (n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);
export function sizeProblems(cwd, base, head = null) {
  const g = (args, input) => spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28, input });
  const tip = head || 'HEAD';
  const mb = head ? g(['merge-base', base, head]) : g(['merge-base', base, 'HEAD']);
  if (mb.status !== 0) return [`no merge base with ${base}`];
  const mbSha = mb.stdout.trim();
  const sizes = (specs) => {
    const r = g(['cat-file', '--batch-check=%(objectsize)'], specs.join('\n') + '\n');
    const lines = r.stdout.split('\n');
    return specs.map((_, i) => (/^\d+$/.test(lines[i] || '') ? Number(lines[i]) : null));
  };
  const cands = [];   // { path, size, where }
  const log = g(['log', '-m', '--raw', '--no-abbrev', '--no-renames', '--format=commit %H', `${mbSha}..${tip}`]);
  let sha = '';
  const blobs = [];
  for (const l of log.stdout.split('\n')) {
    if (l.startsWith('commit ')) { sha = l.slice(7, 19); continue; }
    const m = l.match(/^:\d+ \d+ \w+ (\w+) (\w)\t(.*)$/);
    if (m && m[2] !== 'D' && !/^0+$/.test(m[1])) blobs.push({ blob: m[1], path: m[3], where: `commit ${sha}` });
  }
  if (blobs.length) { const sz = sizes(blobs.map((b) => b.blob)); blobs.forEach((b, i) => { if (sz[i] != null) cands.push({ path: b.path, size: sz[i], where: b.where }); }); }
  if (!head) {
    const names = [...g(['diff', '--name-only', mbSha]).stdout.split('\n'), ...g(['ls-files', '--others', '--exclude-standard']).stdout.split('\n')].filter(Boolean);
    for (const f of new Set(names)) { try { const st = statSync(join(cwd, f)); if (st.isFile()) cands.push({ path: f, size: st.size, where: 'working tree' }); } catch { /* deleted */ } }
  }
  const live = cands.filter((c) => !c.path.startsWith('reference/'));
  const old = sizes(live.map((c) => `${mbSha}:${c.path}`));
  const out = [], seen = new Set();
  live.forEach((c, i) => {
    const o = old[i];
    const grew = o != null && c.size > o * GROWTH_RATIO && c.size - o > GROWTH_MIN;
    const big = c.size > SIZE_LIMIT && !(o != null && o > SIZE_LIMIT);
    if (!big && !grew) return;
    const key = c.path;   // one line per file: the newest place it is bad
    if (seen.has(key)) return;
    seen.add(key);
    out.push(`${c.path}: ${o == null ? 'new' : kb(o)} -> ${kb(c.size)} (${c.where})`);
  });
  return out;
}

// ---- shrinking docs (#1984): a rewrite from a truncated read cuts lines nobody meant to touch ----
// For each changed `.md` under docs/ (and AGENTS.md), against the merge base: fail when it loses more than SHRINK_LINES lines net or
// more than SHRINK_RATIO of its lines, unless the issue body carries a line `**Shrinks:** <path>` for that file.
export const SHRINK_LINES = 40, SHRINK_RATIO = 0.15;
export const SHRINK_RE = /^docs\/.*\.md$|^AGENTS\.md$/;
export function shrinksOf(...texts) {
  const out = [];
  for (const text of texts) for (const line of String(text || '').replace(/\r/g, '').split('\n')) {
    const m = line.match(/^\s*(?:[-*>]\s+)?\*\*Shrinks:\*\*\s*(.+)$/);
    if (m) for (const t of m[1].split(/[\s,]+/)) { const x = t.replace(/[`*]/g, '').replace(/^\.?\//, ''); if (x) out.push(x); }
  }
  return [...new Set(out)];
}
export function shrinkProblems(cwd, base, head = null, allowed = []) {
  const g = (args) => spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 });
  const mb = g(['merge-base', base, head || 'HEAD']);
  if (mb.status !== 0) return [`no merge base with ${base}`];
  const mbSha = mb.stdout.trim();
  const lines = (t) => (t === '' ? 0 : t.split('\n').length - (t.endsWith('\n') ? 1 : 0));
  const out = [];
  const names = g(['diff', '--name-only', '--no-renames', '--diff-filter=MD', mbSha, ...(head ? [head] : [])]).stdout.split('\n').filter((f) => SHRINK_RE.test(f));
  for (const f of names) {
    const was = g(['show', `${mbSha}:${f}`]);
    if (was.status !== 0) continue;
    let now;
    if (head) { const r = g(['show', `${head}:${f}`]); now = r.status === 0 ? r.stdout : ''; }
    else { try { now = readFileSync(join(cwd, f), 'utf8'); } catch { now = ''; } }
    const a = lines(was.stdout), b = lines(now), lost = a - b;
    if (lost <= 0 || (lost <= SHRINK_LINES && lost <= a * SHRINK_RATIO)) continue;
    if (allowed.includes(f)) continue;
    out.push(`shrink: ${f} goes from ${a} to ${b} lines (loses ${lost}, ${Math.round((lost / a) * 100)}%); the limit is ${SHRINK_LINES} lines and ${Math.round(SHRINK_RATIO * 100)}%. If the cut is real, add a line \`**Shrinks:** ${f}\` to the issue body; if not, the file was rewritten from a truncated read: restore it from ${base} and redo the edit`);
  }
  return out;
}

// ---- running ----
const clip = (s, n = 200) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

// ---- scope (#1351): the files a change touches, against the file list of its issue ----
// The list is every backticked token in a line or paragraph that starts `**Files:**` or `**Files**`; several paragraphs add up.
export function fileListOf(...texts) {
  const out = [];
  for (const text of texts) {
    let open = false;
    for (const line of String(text || '').replace(/\r/g, '').split('\n')) {
      if (!line.trim()) { open = false; continue; }
      if (/^\s*(?:[-*>]\s+)?\*\*Files(?::\*\*|\*\*)/.test(line)) open = true;
      if (open) for (const m of line.matchAll(/`([^`\n]+)`/g)) out.push(m[1].trim().replace(/^\.?\//, ''));
    }
  }
  return [...new Set(out.filter(Boolean))];
}
// a path is in a list when it equals an entry, lies under a folder entry (ends in `/`), or matches a glob entry (`*` or `**`)
export const SCOPE_ALWAYS = ['scripts/preflight-map.json'];
export const inFileList = (file, list) => list.some((p) => (p.endsWith('/') ? file.startsWith(p) : p.includes('*') ? globMatch(p, file) : file === p));
// the issues a branch is for: `1350-hit-die-size` -> [1350]; `train-1340-1342-x` -> [1340, 1342]; none -> []
export function issuesOfBranch(branch) {
  const b = String(branch || '').replace(/^(?:refs\/heads\/|refs\/remotes\/origin\/|origin\/)/, '');
  const t = b.match(/^train-(\d+(?:-\d+)*)(?:-|$)/) || b.match(/^(\d+)(?:-|$)/);
  return t ? t[1].split('-').map(Number) : [];
}
// changed: repo-relative files. read(n) -> { body, comments: [text] }, or throws. Returns { status: 'off'|'skip'|'ok'|'fail', note, problems, list, issues }.
export function scopeCheck(changed, { issues = [], branch = '', noScope = false, read }) {
  if (noScope) return { status: 'off', note: 'scope: skipped on purpose (--no-scope)', problems: [], list: [], issues: [] };
  const nums = issues.length ? issues : issuesOfBranch(branch);
  if (!nums.length) return { status: 'skip', note: `scope: no issue number in branch "${branch || 'unknown'}", so the check is skipped (--issue N to name one)`, problems: [], list: [], issues: [] };
  const lists = [], problems = [];
  for (const n of nums) {
    try {
      const r = read(n);
      lists.push(fileListOf(r.body, ...(r.comments || []).filter((c) => /^\s*\*\*Files/.test(String(c || '')))));
    } catch (e) { problems.push(`scope: cannot read #${n} (${clip(String((e && e.message) || e).split('\n')[0], 120)}); fix that, or pass --no-scope to skip this check`); }
  }
  if (problems.length) return { status: 'fail', problems, list: [], issues: nums };
  const list = [...new Set(lists.flat())];
  const who = nums.map((n) => `#${n}`).join('/');
  if (!list.length) return { status: 'fail', problems: [`scope: ${who} has no **Files:** paragraph with backticked paths, so every file is outside its list (add one, or pass --no-scope)`], list, issues: nums };
  const allowed = [...list, ...SCOPE_ALWAYS];
  const out = changed.filter((f) => !inFileList(f, allowed)).map((f) => `scope: ${f} is not in ${who}'s file list`);
  return { status: out.length ? 'fail' : 'ok', problems: out, list, issues: nums };
}
// the real reader: the issue's body and its comments, through `gh` (tests inject their own)
export function readIssue(n) {
  const gh = (args) => {
    const r = spawnSync('gh', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26, timeout: 30000 });
    if (r.error) throw new Error(r.error.code === 'ENOENT' ? 'gh is not installed' : r.error.message);
    if (r.status !== 0) throw new Error((r.stderr || '').trim().split('\n')[0] || `gh exited ${r.status}`);
    return r.stdout;
  };
  const body = gh(['api', `repos/imburk/hextable/issues/${n}`, '--jq', '.body // ""']);
  const comments = gh(['api', '--paginate', `repos/imburk/hextable/issues/${n}/comments`, '--jq', '.[] | .body | @json']).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { body, comments };
}
// ---- duplicated spec text (#1184): a merge that mangles an appended section repeats headings or list items ----
// In one spec's text: no `##`/`###` heading text twice, no numbered item line (longer than 60 characters, trimmed) twice verbatim.
// Short items ("1. **Tests.**") legitimately repeat across sections, so they are not counted. Fenced code blocks are skipped.
// A third kind, 'order': after any heading numbering resets, and each column-0 numbered line must be 1 or the previous number + 1.
// Returns [{ kind: 'heading' | 'item' | 'order', text, lines }]; `allowed` is a list of heading or item texts that may repeat.
// Allowed on main today, per spec file, by the item line's text (not its line number, which moves). No heading or item
// repeats today; the ten lines are numbered lists that skip a number (decision lists that kept their original numbers
// after an item was struck or moved: companions 1, homebrew 1, portable-characters 8).
export const SPEC_ALLOWED = {
  "companions.md": [
    "30. More is refused, to keep a table's state and the fight order bounded. A dead companion does not count toward the 30"
  ],
  "homebrew.md": [
    "10. **When the DM says no to one of a character's pieces, what happens to it?** The character still plays. *Default:*"
  ],
  "portable-characters.md": [
    "4. *What leaves.* **Everything, with the DM's sign-off at send-off.**",
    "7. *What an unapproved or refused player is told.* **About their own character:",
    "11. *A signed day.* **Date only in the history; anonymous statistics use UTC",
    "15. *Customs: should the DM be able to screen money and gear when a character is",
    "2. *Default table policy.* **Changed: bring-your-own characters is on from the start; the DM",
    "6. *Who sees the block-by-block details.* **Default confirmed: the owner and the DM",
    "10. *Fork id rule.* **Confirmed, in the owner's words:** \"We talked about a hash, that coupled",
    "12. *Operator trust lists.* **Changed: yes.** A self-hosting operator may list trusted keys"
  ]
};
export const SPEC_ITEM_MIN = 60;
export function specDupes(text, allowed = []) {
  const seen = { heading: new Map(), item: new Map() };
  const order = [];
  let fence = false, prev = 0;
  text.split('\n').forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) { fence = !fence; return; }
    if (fence) return;
    if (/^#{1,6} /.test(l)) prev = 0;
    const n = l.match(/^(\d+)[.)] /);
    if (n) {
      const num = +n[1];
      if (num !== 1 && num !== prev + 1 && !allowed.includes(l.trim())) order.push({ kind: 'order', text: l.trim(), lines: [i + 1] });
      prev = num;
    }
    const h = l.match(/^#{2,3} +(.*\S)/);
    const t = l.trim();
    const kind = h ? 'heading' : /^\d+[.)] /.test(t) && t.length > SPEC_ITEM_MIN ? 'item' : null;
    if (!kind) return;
    const key = h ? h[1].trim() : t;
    if (allowed.includes(key)) return;
    if (!seen[kind].has(key)) seen[kind].set(key, []);
    seen[kind].get(key).push(i + 1);
  });
  const out = [];
  for (const kind of ['heading', 'item']) for (const [text, lines] of seen[kind]) if (lines.length > 1) out.push({ kind, text, lines });
  return [...out, ...order];
}
export function specDupeProblems(root, allowed = {}) {
  const dir = join(root, 'docs/specs'), out = [];
  for (const n of readdirSync(dir).filter((f) => f.endsWith('.md')).sort())
    for (const d of specDupes(readFileSync(join(dir, n), 'utf8'), allowed[n] || []))
      out.push(`docs/specs/${n}: ${d.kind === 'order' ? 'numbering breaks' : d.kind + ' repeated'} on line${d.lines.length > 1 ? 's' : ''} ${d.lines.join(', ')}: ${d.text.length > 70 ? d.text.slice(0, 70) + '...' : d.text}`);
  return out;
}

function run(cmd, args, env) {
  const t = Date.now();
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, ...env }, timeout: 20 * 60 * 1000 });
  return { ...r, secs: Math.round((Date.now() - t) / 1000) };
}
const stage = (name, ok, secs, extra = []) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${secs != null ? ` (${secs}s)` : ''}`);
  for (const l of extra) console.log('     ' + l);
  return ok;
};

// failing test names and the first line of each error, from node's TAP output
export function failuresOf(tap) {
  const lines = tap.split('\n'), out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*not ok \d+ - (.*?)(?:\s+# .*)?$/);
    if (!m) continue;
    let err = '', kind = '';
    for (let j = i + 1; j < Math.min(i + 40, lines.length) && !/^\s*(not )?ok \d+ /.test(lines[j]); j++) {
      const f = lines[j].match(/^\s*failureType: '?([^']*)'?/);
      if (f) kind = f[1];
      const e = lines[j].match(/^\s*error: (.*)$/);
      if (e) { err = /^[|>][-+]?$/.test(e[1].trim()) ? (lines[j + 1] || '').trim() : e[1].replace(/^'|'$/g, '').split('\\n')[0]; break; }
    }
    if (kind === 'subtestsFailed') continue;
    out.push(clip(`${m[1]}: ${err.split('\n')[0]}`));
  }
  return out;
}

function main() {
  const a = process.argv.slice(2);
  const flag = (n) => a.includes(n), opt = (n, d) => (a.includes(n) ? a[a.indexOf(n) + 1] : d);
  const list = flag('--list'), withSmoke = flag('--smoke'), base = opt('--base', 'origin/main'), head = opt('--head', null);
  const map = JSON.parse(readFileSync(join(ROOT, 'scripts/preflight-map.json'), 'utf8'));
  const registry = parseRegistry(readFileSync(join(ROOT, 'scripts/smoke.mjs'), 'utf8'));
  const issues = [];
  if (flag('--issue')) for (const x of String(opt('--issue', '')).split(',')) { if (!/^\d+$/.test(x.trim())) { console.log(`preflight: --issue wants issue numbers like 1351 or 1340,1342, not "${x}"`); process.exit(2); } issues.push(Number(x)); }
  let changed;
  try { changed = changedFiles(base, head); } catch (e) { console.log('preflight: ' + e.message); process.exit(2); }
  const ids = touchedEntries(base, head, changed);
  const { tests, smoke, hubs, idHubs } = pick(changed, { map, registry, refs: testRefs(), added: map.some((l) => l.pattern != null) ? addedOf(base, head) : null, ids, texts: ids.size ? testTexts() : null });
  console.log(`changed: ${changed.length} files (${base}...${head || 'working tree'})`);
  const byWhy = new Map();
  for (const [t, whys] of tests) { const k = whys.join('; '); if (!byWhy.has(k)) byWhy.set(k, []); byWhy.get(k).push(t.replace(/^packages\/(\w+)\/test\//, '$1/')); }
  console.log(`tests: ${tests.size}`);
  for (const [k, ts] of byWhy) console.log(`  [${k}] ${ts.join(' ')}`);
  console.log(`smoke: ${smoke.size ? [...smoke].map(([p, w]) => `${p} (${w.join('; ')})`).join(', ') : 'none'}${withSmoke ? '' : '  (only with --smoke)'}`);
  if (hubs.size) console.log(`not expanded (imported by more than ${HUB} tests): ${[...hubs].map(([f, n]) => `${f} ${n}`).join(', ')}`);
  if (idHubs.size) console.log(`entries not expanded (named by more than ${ID_HUB} tests): ${[...idHubs].map(([id, n]) => `${id} ${n}`).join(', ')}`);
  const branch = head || git(['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim();
  const bodies = [];
  const t2 = Date.now(), sc = scopeCheck(changed, { issues, branch, noScope: flag('--no-scope'), read: (n) => { const r = readIssue(n); bodies.push(r.body, ...(r.comments || [])); return r; } }), scSecs = Math.round((Date.now() - t2) / 1000);
  if (list) {
    if (sc.note) console.log(sc.note);
    else {
      console.log(`scope files: ${changed.join(' ') || 'none'}`);
      console.log(`scope list (${sc.issues.map((n) => `#${n}`).join('/')}): ${sc.list.join(' ') || 'none read'}`);
      for (const l of sc.problems) console.log(l);
    }
    return;
  }

  console.log('--');
  const stop = (n) => { console.log(`preflight: stopped at ${n}`); process.exit(1); };
  const t0 = Date.now();
  const t1 = Date.now(), big = sizeProblems(ROOT, base, head);
  if (!stage('file sizes', !big.length, Math.round((Date.now() - t1) / 1000), big.slice(0, 8))) stop('file sizes');
  if (sc.note) console.log(sc.note);
  else if (!stage('scope', sc.status === 'ok', scSecs, sc.problems)) stop('scope');
  let r = run('grep', ['-rnI', '--exclude-dir=node_modules', '^<<<<<<<', 'docs', 'packages', 'scripts']);
  if (!stage('conflict markers', r.status === 1, r.secs, r.status === 1 ? [] : r.stdout.split('\n').filter(Boolean).slice(0, 5))) stop('conflict markers');
  const dupes = specDupeProblems(ROOT, SPEC_ALLOWED);
  if (!stage('spec duplicates', !dupes.length, null, dupes.slice(0, 8))) stop('spec duplicates');
  const shr = shrinkProblems(ROOT, base, head, shrinksOf(...bodies));
  if (!stage('doc shrink', !shr.length, null, shr.slice(0, 8))) stop('doc shrink');
  const smokeFiles = ['scripts/smoke.mjs', ...readdirSync(join(ROOT, 'scripts/smoke')).filter((n) => n.endsWith('.mjs')).map((n) => `scripts/smoke/${n}`)];
  const bad = smokeFiles.filter((f) => spawnSync('node', ['--check', f], { cwd: ROOT }).status !== 0);
  if (!stage('node --check smoke', !bad.length, null, bad.map((f) => `bad: ${f}`))) stop('node --check smoke');
  for (const t of tests.keys()) {
    if (!existsSync(join(ROOT, t))) { stage(t, false, 0, ['file not found']); stop(t); }
    r = run('node', ['--test', '--test-reporter=tap', t]);
    const ok = r.status === 0;
    const fails = ok ? [] : failuresOf(r.stdout || '');
    if (!stage(`test ${t.replace(/^packages\//, '')}`, ok, r.secs, ok ? [] : (fails.length ? fails.slice(0, 6) : [clip((r.stderr || r.stdout || 'no output').trim().split('\n').pop())]))) stop(t);
  }
  r = run('npm', ['run', 'content', '--silent']);
  if (!stage('npm run content', r.status === 0 && /No problems found/.test(r.stdout), r.secs, r.status === 0 ? [] : r.stdout.split('\n').filter((l) => !/^[│├└┌─]/.test(l) && l.trim()).slice(-4).map((l) => clip(l)))) stop('content');
  r = run('npm', ['run', 'build', '--silent']);
  if (!stage('npm run build', r.status === 0, r.secs, r.status === 0 ? [] : (r.stderr || r.stdout).trim().split('\n').slice(-3).map((l) => clip(l)))) stop('build');
  const dist = [];
  for (const d of ['dist', 'dist/shared', 'dist/shared/content']) if (existsSync(join(ROOT, d))) for (const n of readdirSync(join(ROOT, d))) if (n.endsWith('.js')) dist.push(`${d}/${n}`);
  const badDist = dist.filter((f) => spawnSync('node', ['--check', f], { cwd: ROOT }).status !== 0);
  if (!stage(`node --check dist (${dist.length} files)`, dist.length > 0 && !badDist.length, null, badDist.map((f) => `bad: ${f}`))) stop('dist check');
  // Google Fonts unreachable (a Claude cloud workspace's proxy) fails the first smoke scenario: stub them, unless SMOKE_STUB_FONTS is already set.
  let stubFonts = process.env.SMOKE_STUB_FONTS;
  if (withSmoke && smoke.size && stubFonts === undefined) {
    const probe = spawnSync('curl', ['-sS', '-o', '/dev/null', '-m', '3', 'https://fonts.googleapis.com/'], { stdio: 'ignore' });
    stubFonts = probe.error ? '' : probe.status !== 0 ? '1' : '';   // no curl: cannot tell, leave the fonts alone
    if (stubFonts === '1') console.log('note: fonts.googleapis.com unreachable within 3s; smoke runs with SMOKE_STUB_FONTS=1');
  }
  if (withSmoke) for (const p of smoke.keys()) {
    r = run('npm', ['run', 'smoke', '--silent'], { SMOKE_ONLY: p, ...(stubFonts ? { SMOKE_STUB_FONTS: stubFonts } : {}) });
    const tail = (r.stdout || '').trim().split('\n').slice(-3).map((l) => clip(l));
    if (!stage(`smoke ${p}`, r.status === 0, r.secs, r.status === 0 ? [] : tail)) stop(`smoke ${p}`);
  }
  const secs = Math.round((Date.now() - t0) / 1000);
  if (smoke.size && !withSmoke) console.log(`preflight: ${tests.size} test files and the cheap checks passed (${secs}s); NOT RUN: smoke ${[...smoke.keys()].join(', ')} was picked, run with --smoke`);
  else console.log(`preflight: all ${tests.size} test files and the cheap checks passed (${secs}s)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
