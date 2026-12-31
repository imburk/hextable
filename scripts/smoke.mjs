// Browser smoke test: `npm run smoke`. Not part of `npm test`.
//
// Builds the game, starts the table server on a free port, and drives the real page in headless
// Chromium: solo play at desktop size and at phone size with touch, multiplayer with two browser contexts,
// scenes, armed features, dice, reactions, the reaction question, import, the timeline, beats, table controls,
// class features, the renderer interface, Three.js, the drawer, defeat, rewards and the stock maps.
//
// Every step has an expected effect on `window.hextable.state`. The run fails (exit 1) on any page
// error, console error or step that does not do what it should, and says which step. Playwright is
// not a dependency: it is looked up in the global node_modules, and if it is not there the run is
// skipped with exit 0 (CI has no browser).
//
// This file is only the runner. Each pass is one file under scripts/smoke/, shared helpers are in
// scripts/smoke/lib.mjs. SMOKE_ONLY=<name> runs one registry entry alone; SMOKE_ONLY='a,b c' runs several (comma or space separated), in the
// order given, with one server and one browser; an unknown name exits 1 and lists the names. Each pass runs even if an earlier one failed or threw;
// the log ends with `smoke: FAILED in <pass>: <step>` for each failure. SMOKE_CHROME=<path> launches that Chrome (CI sets it) instead of Playwright's
// own Chromium. SMOKE_STUB_FONTS=1 answers Google Fonts locally (for a machine that cannot reach them). With SMOKE_SHOTS=<dir>, a pass's screenshots go in <dir>/<pass>/.
// SMOKE_RETRY=1 re-runs each failed pass once, alone, in the same process; the job is green only if every one passes then, and the log says `smoke: RETRY <pass> ok` (#1717). A pass that is split (homebrew) has one registry entry per part, each runnable alone; its shared code is in scripts/smoke/homebrew.mjs.
//
// To add a pass:
//   1. Create scripts/smoke/<name>.mjs. It imports what it needs from ./lib.mjs and does
//      `export default async function (browser, url) { ... }`, calling scenario(label, fn) for each run it makes
//      (see scripts/smoke/maps.mjs for a small one). A helper only your pass uses stays in your file.
//   2. Add one line to REGISTRY below: `name: ['<file>', ...]`. Order is the order of a full run.
import { mkdirSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { ARGS, startServer, stopServer, failures, seeded, slowAi, oldHand } from './smoke/lib.mjs';

// SMOKE_ONLY name -> the pass files (in scripts/smoke/) it runs, in order.
const REGISTRY = {
  base: ['solo', 'multiplayer'],
  armed: ['armed'],
  walkup: ['walkup'],
  aimrange: ['aimrange'],
  nextaims: ['nextaims'],
  cancelaim: ['cancelaim'],
  nametap: ['nametap'],       // #1881
  'nametap-large': ['nametap-large'],       // #2155: nametap's third run
  lobbywait: ['lobbywait', 'firststeps'],       // #1889; #2109
  turnsheet: ['turnsheet'],       // #2020 (T1a, T1b)
  menu: ['menu'],       // #2063 (docs/specs/menu.md, M1 and M2)
  tvsize: ['tvsize'],
  classfeatures: ['classfeatures'],
  objectaim: ['objectaim', 'objectstate', 'objectuse'],       // #1918: objectuse
  placeaim: ['placeaim'],
  walls: ['walls'],
  grounds: ['grounds'],       // #2068
  circle: ['circle'],
  healthbars: ['healthbars'],
  breath: ['breath'],
  dieconfirm: ['dieconfirm'],
  spellcard: ['spellcard'],
  upcast: ['upcast'],
  imbue: ['imbue'],
  dice: ['dice', 'findpair'],
  reactions: ['reactions'],
  scenes: ['scenes'],
  prompt: ['prompt'],
  import: ['import'],
  timeline: ['timeline'],
  beats: ['beats'],
  controls: ['controls'],
  classes: ['classes'],
  swapstab: ['swapstab'],
  interface: ['interface'],
  three: ['three'],
  drawer: ['drawer'],
  defeat: ['defeat'],
  rewards: ['rewards'],
  log: ['log'],
  'three-parity': ['three-parity'],
  maps: ['maps'],
  mapgen: ['mapgen'],       // #2384
  pitdepth: ['pitdepth'],
  waterdepth: ['waterdepth'],
  overgrowth: ['overgrowth'],
  pinch: ['pinch'],
  camera: ['camera'],       // #2179
  ping: ['ping'],
  newgame: ['newgame', 'millstart', 'workshop'],       // #2112: the example adventure's one-tap start is a start screen pass too; workshop (#2149): Make a map, and the Fantasy Grounds import, with no game
  actionpanel: ['actionpanel', 'restcard'],
  paneltabs: ['paneltabs'],
  items: ['items'],
  link: ['link', 'restart'],       // restart (#2104) has a server of its own
  square: ['square'],
  formation: ['formation', 'groupmove'],
  mychars: ['mychars', 'carry'],       // carry (#2311): a character's own homebrew, added in My characters
  companions: ['companions'],
  feedback: ['feedback'],
  keys: ['keys'],
  'homebrew-solo': ['homebrew-solo'],
  'homebrew-table': ['homebrew-table'],
  'homebrew-subclass': ['homebrew-subclass'],
  'homebrew-choice': ['homebrew-choice', 'homebrew'],       // homebrew (#2172): the spell builder
  grapple: ['grapple'],
  standin: ['standin'],
  slotforms: ['slotforms'],
  models: ['models', 'figures'],       // #2111: figures
  modelhost: ['modelhost'],
  allowance: ['allowance'],
  rolledhp: ['rolledhp'],
  windows: ['windows'],
  popout: ['popout'],       // #2278, #2279: the turn order, the log and the dice in windows of their own
  newversion: ['newversion'],
  strikefirst: ['strikefirst'],
  undobar: ['undobar', 'dmoverride'],
  todo: ['todo', 'todocards', 'waitnote'],
  spawnfind: ['spawnfind'],
  levelup: ['levelup'],
  followfight: ['followfight', 'joincard'],       // #2103: joincard
  fly: ['fly'],
  leap: ['leap'],
  wallpick: ['wallpick'],
  meld: ['meld'],
  menuclose: ['menuclose'],
  editorbar: ['editorbar'],
  water: ['water'],
  menushift: ['menushift'],
  seating: ['seating', 'desks', 'open-saved'],
  bringchar: ['bringchar'],
  legendary: ['legendary'],
  destaim: ['destaim'],
  bring: ['bring'],
  'cast-aims': ['castaims', 'lights'],       // #2300: lights
  revivify: ['revivify'],       // #2387: a body picked for Revivify
  stonewall: ['stonewall'],
  glyph: ['glyph'],
  symbol: ['symbol'],
  portal: ['portal'],
  again: ['again'],
  species: ['species'],
  speciesplay: ['speciesplay'],
  drift: ['drift'],
  fissures: ['fissures'],
  wallshape: ['wallshape'],
  cubes: ['cubes'],
  dmscreens: ['dmscreens', 'askroll', 'dmhero'],
  adventure: ['adventure'],
  pad: ['pad'],
  labelheap: ['labelheap'],
  hands: ['hands'],       // #1998
  shop: ['shop'],       // #2120
  outsidedice: ['outsidedice'],       // #2239 (docs/specs/outside-dice.md, O3): typed dice
  markets: ['markets'],       // #2134
  travel: ['travel'],       // #2153
  joinchar: ['joinchar'],       // #2262: join with a character, and the DM's review
  setaside: ['setaside'],       // #2272: a hero set aside from the screen, a DM and a phone player
};

const only = (process.env.SMOKE_ONLY ?? '').split(/[,\s]+/).filter(Boolean);
const unknown = only.filter((n) => !Object.hasOwn(REGISTRY, n));
if (unknown.length) {
  console.log(`smoke: unknown SMOKE_ONLY name ${unknown.map((n) => `"${n}"`).join(', ')}. Valid names: ${Object.keys(REGISTRY).join(', ')}`);
  process.exit(1);
}

let chromium;
try {
  const req = createRequire(execSync('npm root -g', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() + '/');
  ({ chromium } = req('playwright'));
} catch {
  console.log('smoke: skipped: playwright not found (install it globally to run the browser smoke test)');
  process.exit(0);
}

let browser = null;
const failedIn = [];
try {
  console.log('smoke: building and starting the table server');
  const url = await startServer();
  browser = await chromium.launch({ args: ARGS, ...(process.env.SMOKE_CHROME ? { executablePath: process.env.SMOKE_CHROME } : {}) });
  // Every page plays at pace `instant` (docs/specs/renderer.md, decision 3), so the passes that are not about pacing need not wait for
  // beats. A pass about pacing asks for another pace: browser.newContext(opts, { pace: 'wait' }).
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (opts, { pace = 'instant' } = {}) => {
    const c = await newContext(opts);
    await seeded(c);                                              // SMOKE_SEED=<n> replays a solo valley (lib.mjs)
    await slowAi(c);                                              // the monsters pause as long at `instant` as before #1862 (lib.mjs), so the passes are paced as they were
    await oldHand(c);                                             // no first-steps lines, End turn does not ask (lib.mjs, #2109)
    // Google Chrome (CI's SMOKE_CHROME) asks for /favicon.ico on a context's first page, unlike Playwright's Chromium; the game has none, and the
    // 404 is a console error that failed the first scenario of every job on #1129's first run. Answer it empty.
    await c.route('**/favicon.ico', (r) => r.fulfill({ status: 204, body: '' }));
    // SMOKE_STUB_FONTS=1 answers Google Fonts locally (an empty stylesheet, an empty font), for a machine that cannot reach them (a Claude cloud
    // workspace's proxy: ERR_TUNNEL_CONNECTION_FAILED, a console error that fails the first scenario). Off by default, so CI is unchanged.
    if (process.env.SMOKE_STUB_FONTS === '1') {
      await c.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
      await c.route('https://fonts.gstatic.com/**', (r) => r.fulfill({ status: 204, body: '' }));
    }
    await c.addInitScript((p) => { try { localStorage.setItem('hextable.pace', JSON.stringify(p)); } catch { /* storage unavailable */ } }, pace);
    return c;
  };
  const shotsBase = process.env.SMOKE_SHOTS;
  const names = only.length ? [...new Set(only)] : Object.keys(REGISTRY);
  // Runs one pass; returns the failures it added to `failures` (the objects themselves, so a retry can take them out again).
  const runPass = async (name) => {
    if (shotsBase) { process.env.SMOKE_SHOTS = `${shotsBase}/${name}`; mkdirSync(process.env.SMOKE_SHOTS, { recursive: true }); }
    const before = failures.length;
    try { for (const file of REGISTRY[name]) await (await import(`./smoke/${file}.mjs`)).default(browser, url); }
    catch (err) { failures.push(`pass threw: ${err.message}`); }
    return failures.slice(before);
  };
  const failedPasses = new Map();                                 // pass name -> its failures
  for (const name of names) {
    const added = await runPass(name);
    if (added.length) failedPasses.set(name, added);
  }
  // SMOKE_RETRY=1 (CI sets it): each pass that failed runs once more, alone. If it passes, its first failures are dropped, so the job is green,
  // and the log says `smoke: RETRY <pass> ok`, so a flaky pass stays visible. If it fails again, the failures of the retry are the ones reported.
  if (process.env.SMOKE_RETRY === '1') {
    for (const [name, first] of [...failedPasses]) {
      console.log(`\nsmoke: RETRY ${name}: it failed once (${first.length} failure${first.length === 1 ? '' : 's'}); running it again alone`);
      for (const f of first) failures.splice(failures.indexOf(f), 1);
      const again = await runPass(name);
      if (again.length) { console.log(`smoke: RETRY ${name} FAILED again`); failedPasses.set(name, again); }
      else { console.log(`smoke: RETRY ${name} ok`); failedPasses.delete(name); }
    }
  }
  for (const [name, list] of failedPasses) for (const f of list) failedIn.push(`smoke: FAILED in ${name}: ${f.replace(/^FAIL /, '')}`);
  if (shotsBase) process.env.SMOKE_SHOTS = shotsBase;
} catch (err) {
  failures.push(`smoke could not run: ${err.message}`);
} finally {
  await browser?.close().catch(() => {});
  stopServer();
}
if (failures.length) { console.log(`\nsmoke: FAILED\n${failures.map((f) => '  ' + f).join('\n')}`); if (failedIn.length) console.log(`\n${failedIn.join('\n')}`); process.exit(1); }
console.log('\nsmoke: all steps passed');
