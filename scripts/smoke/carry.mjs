// Carrying a character's own homebrew (#2311, portable characters P11): at 390x844 a player adds a homebrew spell and its companion to a character from a pack file,
// exports it, imports it on a second device (1280x800) with the bundle unchanged, is refused what may not be carried, and still has every piece after a DM declines one.
// Screenshots go to SMOKE_SHOTS when it is set.
import { readFileSync } from 'node:fs';
import { pregens } from '../../packages/rules/src/content/srd52/pregens.js';
import { characterFile, entryHash } from '../../packages/rules/src/characterfile.js';
import { sleep, scenario, wait, waitShown, open, openMenu, ROOT } from './lib.mjs';

const shot = async (page, name) => { if (!process.env.SMOKE_SHOTS) return; await sleep(400); await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }); };
const fixture = (n) => JSON.parse(readFileSync(`${ROOT}/packages/rules/test/fixtures/${n}.json`, 'utf8'));

export default async function carry(browser, url) {
  const SAMPLE = fixture('sample-pack'), RK = fixture('reader-kinds-pack');
  const dart = SAMPLE.spells[0], jaw = { ...RK.monsters[0], id: 'hb-sample-jaw', source: 'homebrew:sample', name: 'Jaw' };
  const call = { ...structuredClone(SAMPLE.spells.find((x) => x.id === 'hb-sample-call-wisp')), id: 'hb-sample-call-jaw', name: 'Call Jaw' };
  call.effects = [{ summon: jaw.id, bond: call.effects[0].bond }];
  const stranger = { ...structuredClone(dart), id: 'hb-sample-stranger', name: 'Stranger' };
  const pack = { format: 'hextable-pack', v: 1, pack: SAMPLE.pack, spells: [dart, call, stranger], monsters: [jaw, { ...jaw, id: 'hb-sample-loose', name: 'Loose' }] };
  const wizard = pregens.find((p) => p.sheet.class === 'wizard').sheet;
  const made = (cid, name, spells, extra = {}) => {
    const r = characterFile({ cid: cid.repeat(22), sheet: { ...structuredClone(wizard), name, spells: [...wizard.spells, ...spells] }, born: { level: 1, how: 'built', by: 'self' }, ...extra });
    if (!r.file) throw new Error(r.problems.join(' '));
    return r.file;
  };
  const json = (name, data) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
  const choose = async (page, sel, file) => { const [c] = await Promise.all([page.waitForEvent('filechooser'), page.click(sel)]); await c.setFiles(file); };
  const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('hextable.characters') ?? '[]'));
  const says = (page, re) => wait(page, (s) => new RegExp(s).test(document.querySelector('#mc-msg')?.textContent ?? ''), re);
  const fits = async (page) => {
    const bad = await page.evaluate(() => ({ low: [...document.querySelectorAll('#mychars button')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < 44).map((e) => e.textContent),
      wide: document.querySelector('#mychars').scrollWidth > document.querySelector('#mychars').clientWidth + 1 }));
    if (bad.low.length || bad.wide) throw new Error(`My characters does not fit: ${JSON.stringify(bad)}`);
  };

  await scenario('carry: a player adds a homebrew spell and a companion to a character, moves it to a second device, and keeps them after a DM declines', async (run) => {
    const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, acceptDownloads: true };
    const ctxs = [await browser.newContext(phone), await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true }), await browser.newContext({ viewport: { width: 1280, height: 800 } })];
    try {
      const [one, two, dm] = [await ctxs[0].newPage(), await ctxs[1].newPage(), await ctxs[2].newPage()];
      run.watch(one, ' (phone)'); run.watch(two, ' (second device)'); run.watch(dm, ' (DM)');
      const cid = 'a'.repeat(22);
      let exported;

      await run.do('at phone size: a file that names homebrew is imported, and a spell and its companion are added from a pack file', async () => {
        await open(one, url); await one.click('#lobby-mychars'); await waitShown(one, '#mychars');
        await choose(one, '#mc-import', json('ora.hextable-character.json', made('a', 'Ora', [dart.id, call.id])));
        await waitShown(one, `#mc-hb-${cid}`);
        await one.tap(`#mc-hb-${cid}`); await waitShown(one, '#mc-pack-choose');
        if (!/48 of 48 pieces, 96 of 96 KB/.test(await one.textContent('#mc-room'))) throw new Error(await one.textContent('#mc-room'));
        await choose(one, '#mc-pack-choose', json('sample.json', pack));
        await waitShown(one, '#mc-pieces');
        await one.tap('button[aria-label="Add Jaw"]'); await says(one, 'Add Call Jaw first');
        await one.tap('button[aria-label="Add Call Jaw"]'); await says(one, 'Call Jaw was added');
        await one.tap('button[aria-label="Add Jaw"]'); await says(one, 'Jaw was added');
        await one.tap(`button[aria-label="Add ${dart.name}"]`); await says(one, 'was added');
        await one.tap('button[aria-label="Add Stranger"]'); await says(one, 'Stranger was not added: not part of this character');
        await one.tap('button[aria-label="Add Loose"]'); await says(one, 'Loose was not added: that belongs in a table pack, ask the DM to add it');
        if (!/45 of 48 pieces/.test(await one.textContent('#mc-room'))) throw new Error(await one.textContent('#mc-room'));
        await fits(one); await shot(one, 'carry-add-phone');
        await one.tap('#mc-hb-back'); await waitShown(one, `#mc-export-${cid}`);
        const [dl] = await Promise.all([one.waitForEvent('download'), one.tap(`#mc-export-${cid}`)]);
        exported = readFileSync(await dl.path(), 'utf8');
      });

      await run.do('a piece past the size guard is refused with the sentence', async () => {
        const many = Array.from({ length: 49 }, (_, i) => ({ ...structuredClone(dart), id: `hb-sample-d${i}`, name: `Dart ${i}.` }));
        const full = made('f', 'Full', many.map((e) => e.id), { needs: { packs: [], homebrew: many.slice(0, 48).map((e) => ({ id: e.id, pack: 'sample', hash: entryHash(e) })) }, bundle: { spells: many.slice(0, 48) } });
        await choose(one, '#mc-import', json('full.hextable-character.json', full));
        await one.tap(`#mc-hb-${'f'.repeat(22)}`); await waitShown(one, '#mc-pack-choose');
        await choose(one, '#mc-pack-choose', json('many.json', { ...pack, spells: many, monsters: [] }));
        await one.tap('button[aria-label="Add Dart 48."]'); await says(one, 'more than 48 pieces');
        await shot(one, 'carry-full-phone');
      });

      await run.do('the second device imports the exported file: the same bundle, and both ids and hashes in what it needs', async () => {
        await open(two, url); await two.click('#lobby-mychars'); await waitShown(two, '#mychars');
        await choose(two, '#mc-import', { name: 'ora.hextable-character.json', mimeType: 'application/json', buffer: Buffer.from(exported) });
        await waitShown(two, `#mc-hb-${cid}`);
        const [f] = await stored(two), a = JSON.parse(exported);
        if (JSON.stringify(f.homebrew) !== JSON.stringify(a.homebrew) || JSON.stringify(f.needs) !== JSON.stringify(a.needs)) throw new Error('the bundle or what it needs changed');
        const listed = f.needs.homebrew.map((x) => `${x.id} ${x.hash}`);
        for (const e of [call, jaw, dart]) if (!listed.includes(`${e.id} ${entryHash(e)}`)) throw new Error(`${e.id} is not listed with its hash`);
        await two.click(`#mc-hb-${cid}`); await waitShown(two, '#mc-carried');
        await fits(two); await shot(two, 'carry-second-wide');
      });

      await run.do('offered at a table and accepted with pieces declined, the file still holds them', async () => {
        await open(dm, url); await dm.fill('#lobby-name', 'Smoke DM'); await dm.click('#lobby-host');
        await wait(dm, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        const code = await dm.evaluate(() => document.querySelector('#dm-table code').textContent);
        const before = JSON.stringify((await stored(two))[0]);
        await open(two, url); await two.fill('#lobby-name', 'Second'); await two.fill('#lobby-code', code);
        await two.click('#lobby-join-mine'); await waitShown(two, '#rc-pick');
        await two.click('#rc-pick .rc-offer-mine');
        await wait(two, () => document.querySelector('#rc-mine')?.dataset.status === 'waiting');
        await openMenu(dm, 'dm'); await waitShown(dm, '#dm-table .rc-offer');
        await dm.click('#dm-table .rc-offer button'); await waitShown(dm, '#rc-review');
        await dm.click('#rc-review [data-set-level]');
        await wait(dm, () => window.hextable.state.settings.level?.max === 20 && !document.querySelector('#rc-review [data-set-level]'));
        await dm.check(`#rc-pieces input[name="rc-allow-spell:${dart.id}"][value="allow"]`);
        for (const v of [`rc-allow-spell:${call.id}`, `rc-allow-piece:${jaw.id}`]) if (!(await dm.isChecked(`#rc-pieces input[name="${v}"][value="deny"]`))) throw new Error(`${v} is not denied already`);
        await dm.check('#rc-ack');
        await dm.click('#rc-accept'); await waitShown(dm, '#rc-review', false);
        await waitShown(two, '#rc-outcome');
        const after = JSON.stringify((await stored(two))[0]);
        if (after !== before) throw new Error('the player\'s file changed');
      });
    } finally { for (const c of ctxs) await c.close(); }
  });
}
