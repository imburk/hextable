// The Flooded Mill in one tap (#2112): the build that ships it, the two starts (solo and hosted), and the guide that takes one player to the ending, each button's actions taken by the engine.
// The page itself is played in a browser by scripts/smoke/millstart.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), ROOT = join(here, '../../..'), tmp = mkdtempSync(join(tmpdir(), 'millstart-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/]test$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)));
const M = await load('millstart.js'), S = await load('startscreen.js'), Z = await load('modulezip.js'), F = await load('startflow.js'), I = await load('adventureimport.js');
const { canonical, fillStage, lintAdventure, startAdventure } = await load('shared/adventure.js');
const { apply } = await load('shared/engine.js');
const { run: assemble } = await import(pathToFileURL(join(ROOT, 'scripts/adventure.mjs')));

const ZIP = 'adventures/flooded-mill.hextable-adventure.zip';
const sha = (b) => createHash('sha256').update(b).digest('hex');
// The site built in a folder of its own, so the test never touches the repo's dist/. `leave`: what of the repo is not there (as in the Docker image's build stage).
function build(name, leave = []) {
  const dir = join(tmp, name); mkdirSync(dir);
  for (const d of ['packages', 'assets', 'examples', 'scripts'].filter((x) => !leave.includes(x))) symlinkSync(join(ROOT, d), join(dir, d));
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts/build.mjs')], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return { dir: join(dir, 'dist'), said: r.stdout + r.stderr };
}

const out = join(tmp, 'mill.zip');
assert.equal((await assemble(['build', join(ROOT, 'examples/adventures/flooded-mill'), '-o', out])).code, 0);
const bytes = new Uint8Array(readFileSync(out));
const fetched = () => M.fetchMill('mill.zip', async () => ({ ok: true, arrayBuffer: async () => bytes.slice().buffer }));
const { read } = await fetched();
const DM = { role: 'dm', userId: 'local' }, A = M.ALIAS;
const must = (s, a) => { const r = apply(s, a.type === 'stage' ? fillStage(s, { [A]: read }, a) : a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); };
const game = (seed = 3) => { const s = startAdventure(read, seed, { hash: sha(canonical(read)), alias: A }); for (const a of M.soloSteps(s)) must(s, a); return s; };
// A button pressed, as the guide presses it: its actions, then its second half once.
function press(s, what) {
  for (let i = 0; i < 2; i++) { const r = M.actionsOf(s, what, read.data); assert.equal(r.why, undefined, `${what}: ${r.why}`); r.actions.forEach((a) => must(s, a)); if (!r.then) return; }
}
// The fight won by the DM's hand: the foes of it fall.
const win = (s) => { for (const o of [...s.encounter.order]) if (s.encounter && s.entities[o.id]?.side === 'foe') must(s, { type: 'setHp', actor: o.id, hp: 0 }); assert.equal(s.encounter, null); };
const offers = (s) => M.cardOf(s, read.data)?.buttons.map((b) => b.do) ?? null;

test('the build ships the module, clean and the same each time, and tells the page where; a build without its folder still builds and offers nothing', async () => {
  const a = build('one'), b = build('two');
  const za = readFileSync(join(a.dir, ZIP)), zb = readFileSync(join(b.dir, ZIP));
  assert.equal(sha(za), sha(zb), 'the same bytes');
  const r = await Z.readModuleZip(new Uint8Array(za));
  assert.ok(r.ok, r.problems?.join(' '));
  const lint = lintAdventure({ manifest: r.manifest, data: r.data, found: r.found }, { found: r.found });
  assert.ok(lint.ok); assert.deepEqual(lint.missing, []);
  assert.ok(readFileSync(join(a.dir, 'index.html'), 'utf8').includes(`<meta name="hextable-mill" content="${ZIP}">`));
  const bare = build('bare', ['examples']);
  assert.ok(!existsSync(join(bare.dir, ZIP)));
  assert.doesNotMatch(readFileSync(join(bare.dir, 'index.html'), 'utf8'), /hextable-mill"/);
  assert.match(bare.said, /The Flooded Mill was not built/);
});

test('Play leads with it and Host leads with it, each hidden until the page is told the build has it', () => {
  const html = readFileSync(join(here, '../index.html'), 'utf8'), at = (id) => { const i = html.indexOf(`id="${id}"`); assert.ok(i > 0, id); return i; };
  assert.ok(at('start-play-panel') < at('lobby-mill') && at('lobby-mill') < at('lobby-join') && at('lobby-mill') < at('lobby-solo'));
  assert.ok(at('start-host-panel') < at('host-mill') && at('host-mill') < at('host-module'));
  assert.match(html, /id="lobby-mill">Play The Flooded Mill \(about 30 minutes\)</);
  for (const id of ['mill-play', 'host-opt-mill']) assert.match(html, new RegExp(`id="${id}"[^>]* hidden>`));
  assert.equal(S.panelFor('#lobby-mill', null), 'play'); assert.equal(S.panelFor('#host-mill', 'play'), 'host');
  assert.equal(M.millAt({ querySelector: () => null }), null);
  assert.equal(M.millAt({ querySelector: () => ({ getAttribute: () => ZIP }) }), ZIP);
});

test('solo: the module goes to startFromModule under the guide\'s own alias, with steps the engine takes; a refusal and a lost connection are said', async () => {
  let got = null;
  await M.soloMill({ from: fetched, start: async (r, o) => { got = { r, o }; return { ok: true }; } });
  assert.equal(got.r.manifest.module.id, M.MODULE); assert.equal(got.o.alias, A);
  const s = startAdventure(got.r, 9, { hash: sha(canonical(got.r)), alias: got.o.alias });
  for (const a of got.o.then(s)) must(s, a);
  assert.equal(M.stepOf(s), 'gate');
  await assert.rejects(M.soloMill({ from: fetched, start: async () => ({ ok: false, problems: ['no room.'] }) }), /could not be started: no room\./);
  await assert.rejects(M.fetchMill('x.zip', async () => ({ ok: false, status: 404 })), /could not be fetched/);
  await assert.rejects(M.fetchMill('x.zip', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) })), /could not be read/);
});

test('solo: the party stands in the yard with the map in view, a light for the cellar and four rats below; the opening is read and the goal said', () => {
  const s = game(), rats = Object.values(s.entities).filter((e) => e.enc === `${A}/cellar-rats`);
  assert.equal(s.scene, null, 'no scene over the map');
  assert.equal(rats.length, M.SOLO_RATS); assert.equal(Object.values(s.entities).filter((e) => e.kind === 'pc').length, 4);
  assert.ok(s.entities.fighter.light.bright >= 30);
  const c = M.cardOf(s, read.data);
  assert.match(c.aloud, /Water pours from under the mill door/); assert.match(c.goal, /ladder/); assert.equal(M.goalOf(s), c.goal);
  assert.ok(M.cardOf(s, null).buttons.length, 'without the module\'s text there is still a way on');
});

test('solo: played by the guide\'s buttons alone, each part is reached in turn and there is an ending', () => {
  const s = game();
  assert.deepEqual(offers(s), ['cellar', 'close']);
  press(s, 'cellar');
  assert.equal(M.stepOf(s), 'rats'); assert.ok(Object.values(s.entities).filter((e) => e.kind === 'pc').every((e) => e.pos.z === -10), 'all four came down the ladder');
  press(s, 'rats');
  assert.equal(M.stepOf(s), 'wait'); assert.equal(M.cardOf(s, read.data), null); assert.match(M.goalOf(s), /rats/);
  assert.equal(s.encounter.order.length, 4 + M.SOLO_RATS, 'everyone is in it');
  win(s);
  assert.deepEqual(offers(s), ['search']);
  press(s, 'search');
  assert.match(M.cardOf(s, read.data).aloud, /for the loft/); assert.deepEqual(offers(s), ['loft'], 'nobody is hurt: no rest is offered');
  press(s, 'loft');
  assert.equal(M.stepOf(s), 'goblins');
  press(s, 'goblins');
  assert.equal(s.encounter.order.filter((o) => s.entities[o.id].side === 'foe').length, 4); assert.match(M.goalOf(s), /goblins/);
  win(s);
  assert.deepEqual(offers(s), ['lever']);
  press(s, 'lever');
  const end = M.cardOf(s, read.data);
  assert.equal(end.step, 'end'); assert.equal(end.title, 'The end'); assert.match(end.aloud, /saved the mill/); assert.match(end.text, /You have finished The Flooded Mill/);
  assert.deepEqual(offers(s), ['again', 'leave', 'close']);
  for (const e of Object.values(s.entities)) if (e.kind === 'pc') assert.equal(e.coins.gp, 10, 'Oswin paid');
});

test('solo: heroes left at 0 are helped up by a button, a rest is offered when someone is hurt, and a fight ended early is offered again', () => {
  const s = game();
  press(s, 'cellar'); press(s, 'rats');
  must(s, { type: 'setHp', actor: 'wizard', hp: 0 }); must(s, { type: 'endEncounter' });
  assert.equal(M.stepOf(s), 'rats', 'the rats are still there'); press(s, 'rats');
  win(s);
  assert.deepEqual(offers(s), ['mend', 'search']); assert.match(M.cardOf(s, read.data).text, /Tavin is down/);
  press(s, 'mend'); assert.equal(s.entities.wizard.hp, 1);
  press(s, 'search'); assert.deepEqual(offers(s), ['loft', 'rest']);
  press(s, 'rest'); assert.equal(s.entities.wizard.hp, s.entities.wizard.maxHp); assert.deepEqual(offers(s), ['loft']);
});

test('solo: the loft first, or the lever by hand, still leads to the end; out of the cellar unsearched, the way back is said', () => {
  const s = game();
  press(s, 'loft'); assert.equal(M.stepOf(s), 'goblins'); press(s, 'goblins'); win(s);
  assert.equal(M.stepOf(s), 'gate', 'the cellar is still to do');
  press(s, 'lever'); assert.equal(M.stepOf(s), 'gate', 'the lever up with rats below is not the end');
  press(s, 'cellar'); press(s, 'rats'); win(s);
  assert.equal(M.stepOf(s), 'end');
  const t = game(); press(t, 'cellar'); press(t, 'rats'); win(t); must(t, { type: 'move', actor: 'fighter', to: { q: 4, r: 1, z: 0 } });
  for (const id of ['rogue', 'cleric', 'wizard']) t.entities[id].pos = { ...t.entities.fighter.pos };
  assert.equal(M.stepOf(t), 'back'); assert.deepEqual(offers(t), ['cellar', 'close']);
});

test('the same module from a file, the valley and a hosted table are not guided', () => {
  const plain = startAdventure(read, 3, { hash: sha(canonical(read)) });
  assert.equal(M.stepOf(plain), null); assert.equal(M.cardOf(plain, read.data), null); assert.equal(plain.scene?.open, true, 'its opening scene is open as before');
  assert.equal(M.stepOf(null), null);
});

test('hosted: the zip goes the way a chosen module goes, and the opening is said once the party is there: its read-aloud words and none of the notes', async () => {
  const pick = await M.hostMill({ from: fetched });
  assert.equal(pick.title, 'The Flooded Mill'); assert.equal(pick.heroes, false); assert.deepEqual(new Uint8Array(await pick.body.arrayBuffer()), bytes, 'the built file, byte for byte');
  const sent = [], r = await F.deliverHostModule(pick, { addModule: async (b) => { assert.equal(b, pick.body); return { status: 201, body: { module: { op: 'added', alias: 'flooded-mill', title: 'The Flooded Mill' }, settings: read.data.settings } }; }, answer: I.answerOf, send: (a) => sent.push(a), begun: async () => ({ ok: true }) });
  assert.equal(r.ok, true); assert.deepEqual(sent.at(-1), { type: 'stage', begin: 'flooded-mill' });
  assert.ok(sent.some((a) => a.type === 'setting' && a.key === 'autoEngage' && a.value === false));
  assert.ok(pick.opening.length && pick.opening.every((a) => a.type === 'say' && a.narration));
  const said = pick.opening.map((a) => a.text).join(' ');
  assert.equal(said, read.data.scenes[0].readAloud); assert.ok(!said.includes(read.data.scenes[0].notes) && !/ashamed|loft|rats/.test(said));
  const app = readFileSync(join(here, '../app.js'), 'utf8');
  assert.match(app, /if \(out\.ok\) \{ for \(const a of pick\.opening \?\? \[\]\) T\.send\(a\);/);
});

// ---------- #2109: what the review of the train found ----------
const gold = (s) => Object.values(s.entities).filter((e) => e.kind === 'pc').map((e) => e.coins?.gp ?? 0);
test('Oswin pays once, whichever way the lever goes up: by the guide\'s button, or pulled by hand and then taken at the end', () => {
  const s = game(); press(s, 'cellar'); press(s, 'rats'); win(s); press(s, 'search'); press(s, 'loft'); press(s, 'goblins'); win(s);
  const t = structuredClone(s);
  press(s, 'lever'); assert.deepEqual(gold(s), [10, 10, 10, 10]); assert.equal(M.paid(s), true); assert.deepEqual(offers(s), ['again', 'leave', 'close']);
  press(s, 'pay'); assert.deepEqual(gold(s), [10, 10, 10, 10], 'not twice');
  const walk = M.actionsOf(t, 'lever', read.data); assert.ok(walk.then); walk.actions.forEach((a) => must(t, a));
  must(t, M.actionsOf(t, 'lever', read.data).actions[0]);       // the lever alone, as a tap on it sends it
  assert.equal(M.stepOf(t), 'end'); assert.deepEqual(gold(t), [0, 0, 0, 0]); assert.deepEqual(offers(t), ['pay', 'again', 'leave', 'close']);
  press(t, 'pay'); assert.deepEqual(gold(t), [10, 10, 10, 10]); assert.deepEqual(offers(t), ['again', 'leave', 'close']);
});

test('after a total defeat the goal line leads on: the fight again (while its start is kept), or the adventure over', () => {
  const s = game(); press(s, 'cellar'); press(s, 'rats');
  for (const e of Object.values(s.entities)) if (e.kind === 'pc') { e.hp = 0; e.dead = true; }
  s.encounter = null;
  assert.equal(M.stepOf(s), 'fallen'); assert.match(M.goalOf(s), /fallen.*try again/i);
  assert.deepEqual(offers(s), ['retry', 'again', 'close']);
  assert.deepEqual(M.cardOf(s, read.data, { retry: false }).buttons.map((b) => b.do), ['again', 'close']);
  const src = readFileSync(join(here, '../millstart.js'), 'utf8'), app = readFileSync(join(here, '../app.js'), 'utf8');
  assert.match(src, /if \(step === 'fallen' && last !== 'fallen'\) folded = step;/, 'folded at first: the card of the fallen is up');
  assert.match(app, /again: \(btn, words\) => twoTap\(btn, words, '', playMill\)/, 'starting over asks with a second tap');
  assert.match(app, /if \(text && \$\('lobby'\)\.hidden\) toast\(text\);/, 'and a failure is told in the game, not in the lobby behind it');
});

test('a table or a game chosen while the adventure is on its way wins: nothing is started, and nothing is left held for the next solo game', async () => {
  let made = 0; const go = async (r, o) => { made++; try { o.then(startAdventure(r, 3, { hash: sha(canonical(r)), alias: A })); return { ok: true }; } catch (err) { return { ok: false, problems: [err.message] }; } };
  assert.equal(await M.soloMill({ from: fetched, start: go }), true); assert.equal(made, 1);
  assert.equal(await M.soloMill({ from: fetched, start: go, still: () => false }), false); assert.equal(made, 1, 'gone before it was made');
  let wanted = true; const slow = async (r, o) => { wanted = false; const x = await go(r, o); assert.equal(x.ok, false, 'refused in the step that would hold it'); return x; };
  assert.equal(await M.soloMill({ from: fetched, start: slow, still: () => wanted }), false, 'and no error is told');
  const app = readFileSync(join(here, '../app.js'), 'utf8');
  assert.match(app, /function start\(transport, map = null\) \{[^}]*soloGo\+\+;/s);
  assert.match(app, /const pick = await hostMill\(\); if \(still\(\)\) hostWithModule\(pick\);/);
});

test('#2139: "Look around first" turns the view to the mill door, halfway from the party to it', () => {
  const map = JSON.parse(readFileSync(join(ROOT, 'examples/adventures/flooded-mill/maps/mill.json'), 'utf8'));
  const door = map.objects.find((o) => o.id === 'door');
  const s = { map, entities: { p: { id: 'p', side: 'party', kind: 'pc', pos: { q: 0, r: 1, z: 0 } } } };
  assert.deepEqual(M.doorLook(s), { at: { level: 'ground', q: Math.round(door.at.q / 2), r: 1 }, hexes: [`${door.at.q},${door.at.r}`] });
  assert.equal(M.doorLook({ map: { objects: [] }, entities: {} }), null);
  assert.match(readFileSync(join(ROOT, 'packages/client/app.js'), 'utf8'), /look: \(to\) => R\.lookAt\(to\.at, to\.hexes, clearMap\(\)\)/);
});
