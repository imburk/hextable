// Join with a character, and the DM's review (#2262, portable characters P8): a player on a phone joins with a level 12 character file carrying 7,000 GP; the DM reads the report,
// customs first, holds the coins above 6,000 GP and accepts; a second player offers one from My characters and is declined with a reason. DM 1280x800 (the review also at
// 390x844), players 390x844 with touch. Screenshots go to SMOKE_SHOTS when it is set.
import { pregens } from '../../packages/rules/src/content/srd52/pregens.js';
import { characterFile } from '../../packages/rules/src/characterfile.js';
import { sleep, scenario, wait, waitShown, open, openMenu } from './lib.mjs';

const shot = async (page, name, still = 500) => { if (!process.env.SMOKE_SHOTS) return; await sleep(still); await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }); };
const fileFor = (name, over = {}, extra = {}) => {
  const r = characterFile({ cid: name[0].toLowerCase().repeat(22), sheet: { ...structuredClone(pregens[0].sheet), name, ...over }, born: { level: over.level ?? 1, how: 'built', by: 'self' }, ...extra });
  if (!r.file) throw new Error(r.problems.join(' '));
  return r.file;
};
const fits = async (page, sel) => {
  const bad = await page.evaluate((s) => [...document.querySelectorAll(`${s} button, ${s} input[type="text"], ${s} input[type="number"], ${s} .rc-choices label, ${s} .rc-tick`)]
    .filter((e) => e.getClientRects().length).map((e) => [e.id || e.textContent.trim().slice(0, 30), Math.round(e.getBoundingClientRect().height)]).filter(([, h]) => h < 44), sel);
  if (bad.length) throw new Error(`under 44 px: ${JSON.stringify(bad)}`);
  const wide = await page.evaluate((s) => [...document.querySelectorAll(s)].some((e) => e.scrollWidth > e.clientWidth + 1), `${sel} .rc-card`);
  if (wide) throw new Error(`${sel} scrolls sideways`);
};

export default async function joinchar(browser, url) {
  await scenario('joinchar: a player joins with a character, the DM reviews it: accept with coins held, decline with a reason', async (run) => {
    const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
    const ctxs = [await browser.newContext({ viewport: { width: 1280, height: 800 } }), await browser.newContext(phone), await browser.newContext(phone)];
    try {
      const [dm, pl, two] = [await ctxs[0].newPage(), await ctxs[1].newPage(), await ctxs[2].newPage()];
      run.watch(dm, ' (DM)'); run.watch(pl, ' (player)'); run.watch(two, ' (second player)');
      let code;
      const joinWith = async (page, name) => {
        await open(page, url); await page.fill('#lobby-name', name); await page.fill('#lobby-code', code);
        await page.tap('#lobby-join-mine'); await waitShown(page, '#rc-pick');
      };

      await run.do('the DM hosts, with no level range yet', async () => {
        await open(dm, url); await dm.fill('#lobby-name', 'Smoke DM'); await dm.click('#lobby-host');
        await wait(dm, () => window.hextable?.state?.entities);
        await wait(dm, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        code = await dm.evaluate(() => document.querySelector('#dm-table code').textContent);
      });

      await run.do('the player joins with a file from the device and waits, shown a report on their own file and no table setting', async () => {
        await joinWith(pl, 'Smoke Player');
        await shot(pl, 'joinchar-pick-phone');
        const [chooser] = await Promise.all([pl.waitForEvent('filechooser'), pl.tap('#rc-from-file')]);
        const file = fileFor('Kerrin', { level: 12, subclass: 'champion', choices: { 'fighting-style': 'archery', 'additional-fighting-style': 'defense' }, items: [{ id: 'ring', item: 'ring-of-protection' }] }, { coins: { gp: 7000 } });
        await chooser.setFiles({ name: 'kerrin.hextable-character.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
        await wait(pl, () => document.querySelector('#rc-mine')?.dataset.status === 'waiting');
        const t = await pl.textContent('#lobby-waiting');
        if (!/Waiting for the DM to read Kerrin/.test(t) || !/7,?000 GP/.test(t)) throw new Error(`waiting says ${t}`);
        if (/level range|levels 1 to|adventure is for|tick that/i.test(t)) throw new Error(`a table setting is shown: ${t}`);
        await fits(pl, '#lobby-waiting');
        await pl.locator('#lobby-offer').scrollIntoViewIfNeeded();
        await shot(pl, 'joinchar-waiting-phone');
      });

      await run.do('a second offer too soon is refused, and says so', async () => {
        await pl.tap('#rc-choose'); await waitShown(pl, '#rc-pick');
        const [chooser] = await Promise.all([pl.waitForEvent('filechooser'), pl.tap('#rc-from-file')]);
        await chooser.setFiles({ name: 'zed.hextable-character.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fileFor('Zed'))) });
        await waitShown(pl, '#rc-problem');
        if (!/Waiting for the DM to read Kerrin/.test(await pl.textContent('#rc-mine'))) throw new Error('the first offer lost its name');
      });

      await run.do('the DM is told: the waiting list and the table row have the summary line with customs, and Review', async () => {
        await openMenu(dm, 'dm'); await waitShown(dm, '#dm-table .rc-offer');
        const line = await dm.textContent('#dm-table .rc-offer');
        if (!/Smoke Player offers a character/.test(line) || !/Kerrin, level 12 Fighter, no history, .*customs: coins and magic items/.test(line)) throw new Error(`the row says ${line}`);
        await shot(dm, 'joinchar-dm-row-wide');
        await dm.click('#dm-table .rc-offer button'); await waitShown(dm, '#rc-review');
      });

      await run.do('the review: customs first with its choices, Accept off until the history tick; at both sizes', async () => {
        const first = await dm.evaluate(() => document.querySelector('#rc-review section')?.id);
        if (first !== 'rc-customs') throw new Error(`the first section is ${first}`);
        await waitShown(dm, '#rc-meter .lm-bar');
        if ((await dm.inputValue('#rc-coins')) !== '6000') throw new Error(`the limit is ${await dm.inputValue('#rc-coins')}`);
        if (!(await dm.isDisabled('#rc-accept'))) throw new Error('Accept is on without the tick');
        if (await dm.evaluate(() => /allow/i.test([...document.querySelectorAll('#rc-review button')].map((b) => b.textContent).join(' ')))) throw new Error('an Allow is shown');
        await dm.click('#rc-sheet summary');
        if (!/Hit Points/.test(await dm.textContent('#rc-sheet'))) throw new Error('the short sheet is not shown');
        await fits(dm, '#rc-review');
        await shot(dm, 'joinchar-review-wide');
        await dm.setViewportSize({ width: 390, height: 844 });
        await fits(dm, '#rc-review');
        await shot(dm, 'joinchar-review-phone');
        await dm.setViewportSize({ width: 1280, height: 800 });
      });

      await run.do('tick the items and the coins, then set the levels inside the review: every choice stays', async () => {
        await dm.check('#rc-review input[name="rc-customs:coins"][value="hold"]');
        const item = '#rc-customs input[type="checkbox"]', hold = '#rc-review input[name="rc-customs:items"][value="hold"]';
        await dm.uncheck(item);
        if (!(await dm.isChecked(hold))) throw new Error('unticking an item did not choose Hold back');
        await dm.check(item); await dm.check('#rc-ack');
        await dm.click('#rc-review [data-set-level]');
        await wait(dm, () => window.hextable.state.settings.level?.max === 20 && !document.querySelector('#rc-review [data-set-level]'));
        if (!(await dm.isChecked(hold)) || !(await dm.isChecked('#rc-review input[name="rc-customs:coins"][value="hold"]')) || !(await dm.isChecked('#rc-ack'))) throw new Error('setting the levels lost a choice or the tick');
      });

      await run.do('hold the coins above 6,000 GP and accept: the character is the player\'s, with 6,000 GP, and the player is told of the change', async () => {
        await dm.fill('#rc-note', 'Welcome');
        const off = await dm.evaluate(() => { document.querySelector('#rc-accept').click(); return document.querySelector('#rc-decline').disabled; });
        if (!off) throw new Error('Decline is still on after a press');
        await waitShown(dm, '#rc-review', false);
        await waitShown(pl, '#lobby', false); await waitShown(pl, '#rc-outcome');
        await wait(pl, () => Object.values(window.hextable.state?.entities ?? {}).some((e) => e.name === 'Kerrin' && e.owner));
        const got = await dm.evaluate(() => { const e = Object.values(window.hextable.state.entities).find((x) => x.name === 'Kerrin'); return { coins: e.coins, owner: e.owner }; });
        const me = await pl.evaluate(() => Object.values(window.hextable.state.entities).find((x) => x.name === 'Kerrin').owner);
        if (got.coins?.gp !== 6000 || Object.keys(got.coins).length !== 1 || got.owner !== me) throw new Error(`admitted as ${JSON.stringify(got)}, player ${me}`);
        const t = await pl.textContent('#rc-outcome');
        if (!/accepted Kerrin, with changes\. Note: Welcome/.test(t)) throw new Error(`the outcome says ${t}`);
        if (!/Held back[^]*Ring of Protection[^]*1,?000 GP|Held back[^]*1,?000 GP[^]*Ring of Protection/.test(t)) throw new Error(`what was held back is not listed: ${t}`);
        await fits(pl, '#rc-outcome');
        await shot(pl, 'joinchar-accepted-phone');
        await pl.tap('#rc-ok'); await waitShown(pl, '#rc-outcome', false);
      });

      await run.do('a second player offers one from My characters; the DM declines it and the player is told why', async () => {
        const mine = fileFor('Zorblax', {}, { coins: { gp: 40 } });
        await ctxs[2].addInitScript((list) => { try { localStorage.setItem('hextable.characters', list); } catch { /* storage unavailable */ } }, JSON.stringify([mine]));
        await sleep(10500);       // the server takes one offer from an address every ten seconds, and both players are this machine
        await joinWith(two, 'Second');
        await two.tap('#rc-pick .rc-offer-mine');
        await wait(two, () => document.querySelector('#rc-mine')?.dataset.status === 'waiting');
        await openMenu(dm, 'dm'); await waitShown(dm, '#dm-table .rc-offer');
        await dm.click('#dm-table .rc-offer button'); await waitShown(dm, '#rc-review');
        await dm.fill('#rc-note', 'Too shiny'); await dm.click('#rc-decline');
        await waitShown(dm, '#rc-review', false);
        await wait(two, () => document.querySelector('#rc-mine')?.dataset.status === 'refused');
        await waitShown(two, '#rc-outcome');
        const t = await two.textContent('#rc-outcome');
        if (!/declined Zorblax\. Why: Too shiny/.test(t)) throw new Error(`the outcome says ${t}`);
        await shot(two, 'joinchar-declined-phone');
        await two.tap('#rc-ok'); await waitShown(two, '#lobby-waiting');
        if (await dm.evaluate(() => Object.values(window.hextable.state.entities).some((e) => e.name === 'Zorblax'))) throw new Error('a declined character was seated');
      });
    } finally { for (const c of ctxs) await c.close(); }
  });
}
