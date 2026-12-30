// Bring a character (#757, #2264): a player already at a hosted table brings a character (built now, then one kept in My characters, then a Fantasy Grounds file). It goes to
// the server as a joining player's does: the DM reviews it (sheet, level meter, range, tick), accepts one and declines one, and the player is told. 1280x800 DM, 390x844 touch
// player. Screenshots go to SMOKE_SHOTS when it is set.
import { fileURLToPath } from 'node:url';
import { sleep, scenario, wait, waitShown, open, openMenu, fighterBasics } from './lib.mjs';

const shot = async (page, name, still = 900) => { if (!process.env.SMOKE_SHOTS) return; await sleep(still); await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }); };

export default async function bringchar(browser, url) {
  await scenario('bringchar: a player brings a character, the DM admits one and declines one', async (run) => {
    const dmCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const plCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const dm = await dmCtx.newPage(), pl = await plCtx.newPage();
      run.watch(dm, ' (DM)'); run.watch(pl, ' (player)');
      let code;

      await run.do('host a table, join from the phone, the DM lets the player in', async () => {
        await open(dm, url); await dm.fill('#lobby-name', 'Smoke DM'); await dm.click('#lobby-host');
        await wait(dm, () => window.hextable?.state?.entities);
        await wait(dm, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        code = await dm.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(pl, url); await pl.fill('#lobby-name', 'Smoke Player'); await pl.fill('#lobby-code', code); await pl.click('#lobby-join');
        await wait(pl, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openMenu(dm, 'dm'); await waitShown(dm, '#dm');
        await dm.click('#dm-table button:has-text("Let in")');
        await waitShown(pl, '#lobby', false);
        await wait(pl, () => window.hextable.state?.entities?.fighter);
      });

      await run.do('the DM\'s setup has the rule (own-trusted) with its words, and no level range', async () => {
        await openMenu(dm, 'dm');
        await wait(dm, () => document.querySelector('#dm-characters')?.value === 'own-trusted');
        const t = await dm.textContent('#dm-characters-text');
        if (!/tick that you have looked at its history/.test(t)) throw new Error(`the rule's words: ${t}`);
        if (!/No level range/.test(await dm.textContent('#dm-level-set'))) throw new Error('setup does not say there is no range');
      });

      await run.do('the player sees Bring a character and builds one from My characters; it goes to the server and the menu says Waiting for the DM, with the report on their own file', async () => {
        await wait(pl, () => window.hextable.drawer.isOpen && window.hextable.drawer.arc);
        await waitShown(pl, '#pick-bring');
        if ((await pl.textContent('#bring-open')) !== 'Bring a character') throw new Error('no Bring a character');
        await pl.tap('#bring-open');
        await waitShown(pl, '#mychars'); await waitShown(pl, '#mc-bring-note');
        await pl.tap('#mc-new'); await waitShown(pl, '#qb');
        await pl.fill('#qb-name', 'Brought Bran'); await pl.selectOption('#qb-class', 'fighter'); await pl.selectOption('#qb-levelsel', '3');
        await fighterBasics(pl);
        await wait(pl, () => document.querySelector('#qb-save') && !document.querySelector('#qb-save').disabled && document.querySelectorAll('#qb-problems li').length === 0);
        await pl.tap('#qb-save');
        await waitShown(pl, '#bring-wait');
        const t = await pl.textContent('#pick-bring');
        if (!/Waiting for the DM to read Brought Bran\./.test(t) || !/No table has signed|no history/i.test(t)) throw new Error(`waiting says ${t}`);
        if (/level range|tick that/i.test(t)) throw new Error(`a table setting is shown: ${t}`);
        if (await dm.evaluate(() => (window.hextable.state.offers ?? []).length)) throw new Error('the engine was sent an offer');
        await shot(pl, 'bringchar-waiting-phone');
      });

      await run.do('the DM reviews it: the sheet and the level meter are there; Accept is off until a range is set and the tick is made', async () => {
        await openMenu(dm, 'dm'); await waitShown(dm, '#dm-table .rc-offer');
        const row = await dm.textContent('#dm-table .rc-offer');
        if (!/Smoke Player offers a character/.test(row) || !/Brought Bran, level 3 Fighter, no history/.test(row)) throw new Error(`the offer says ${row}`);
        await dm.click('#dm-table .rc-offer button'); await waitShown(dm, '#rc-review');
        if ((await dm.textContent('#rc-rested')) !== 'Arrives rested: full hit points and spell slots.') throw new Error('the review does not say the hero arrives rested');
        if (process.env.SMOKE_SHOTS) await dm.screenshot({ path: `${process.env.SMOKE_SHOTS}/bringchar-review.png` });
        await waitShown(dm, '#rc-meter .lm-bar');
        await dm.click('#rc-sheet summary');
        if (!/\d+ Hit Points/.test(await dm.textContent('#rc-sheet'))) throw new Error('the sheet is not shown');
        if (!(await dm.isDisabled('#rc-accept'))) throw new Error('Accept is on with no range');
        await dm.selectOption('#rc-review [data-end="max"]', '5');
        await dm.click('#rc-review [data-set-level]');
        await wait(dm, () => window.hextable.state.settings.level?.max === 5 && !document.querySelector('#rc-review [data-set-level]'));
        if (!(await dm.isDisabled('#rc-accept'))) throw new Error('Accept is on without the tick');
        await dm.fill('#rc-note', 'welcome');
        await dm.check('#rc-ack');
        await wait(dm, () => !document.querySelector('#rc-accept').disabled);
        await shot(dm, 'bringchar-dm-offer-wide');
      });

      await run.do('Accept: the player controls the character and is told; the DM\'s row goes, the player\'s section goes', async () => {
        await dm.click('#rc-accept');
        await wait(pl, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Brought Bran' && e.owner));
        await wait(dm, () => !document.querySelector('#dm-table .rc-offer') && !document.querySelector('#dm-table .nochar'));
        await waitShown(pl, '#rc-outcome');
        const t = await pl.textContent('#rc-outcome');
        if (!/accepted Brought Bran.*welcome/.test(t)) throw new Error(`the outcome says ${t}`);
        await pl.tap('#rc-ok'); await waitShown(pl, '#rc-outcome', false);
        await waitShown(pl, '#menu-pick', false);
        const lvl = await pl.evaluate(() => Object.values(window.hextable.state.entities).find((x) => x.name === 'Brought Bran').level);
        if (lvl !== 3) throw new Error(`level ${lvl}`);
      });

      await run.do('a second offer, from My characters: the DM declines it with a note and the player is told why', async () => {
        const id = await dm.evaluate(() => Object.values(window.hextable.state.entities).find((x) => x.name === 'Brought Bran').id);
        await dm.evaluate((i) => window.hextable.act({ type: 'release', entity: i }), id);
        await wait(pl, () => !Object.values(window.hextable.state.entities).some((e) => e.name === 'Brought Bran' && e.owner));
        await wait(pl, () => window.hextable.drawer.isOpen);
        await waitShown(pl, '#bring-open');
        await sleep(10500);       // the server takes one offer from an address every ten seconds
        await pl.tap('#bring-open'); await waitShown(pl, '#mc-list');
        await pl.tap('#mychars .mc-row button:has-text("Offer to the DM")');
        await waitShown(pl, '#bring-wait');
        await openMenu(dm, 'dm'); await waitShown(dm, '#dm-table .rc-offer');
        await dm.click('#dm-table .rc-offer button'); await waitShown(dm, '#rc-review');
        await dm.fill('#rc-note', 'not this one');
        await dm.click('#rc-decline');
        await wait(dm, () => !document.querySelector('#dm-table .rc-offer'));
        if (await dm.evaluate(() => Object.values(window.hextable.state.entities).some((e) => e.name === 'Brought Bran' && e.owner))) throw new Error('a declined character was seated');
        await waitShown(pl, '#rc-outcome');
        const t = await pl.textContent('#rc-outcome');
        if (!/declined Brought Bran\. Why: not this one/.test(t)) throw new Error(`the outcome says ${t}`);
        await shot(pl, 'bringchar-declined-phone');
        await pl.tap('#rc-ok'); await waitShown(pl, '#rc-outcome', false);
        await waitShown(pl, '#bring-open');
      });

      await run.do('a third offer, from a Fantasy Grounds file: the player reads it, sees the review, saves and offers it; the DM sees the offer', async () => {
        await wait(pl, () => window.hextable.drawer.isOpen); await waitShown(pl, '#bring-open');
        await sleep(10500);
        await pl.tap('#bring-open'); await waitShown(pl, '#mc-list'); await waitShown(pl, '#mc-fg');
        const before = await pl.evaluate(() => JSON.parse(localStorage.getItem('hextable.characters')).length);
        const [chooser] = await Promise.all([pl.waitForEvent('filechooser'), pl.tap('#mc-fg')]);
        await chooser.setFiles(fileURLToPath(new URL('../../packages/rules/test/fixtures/fgxml-cleric.xml', import.meta.url)));
        await waitShown(pl, '#fgi-bring');
        await waitShown(pl, '#fgi-bring #fgi-summary');
        if (/Only the DM can import/.test(await pl.textContent('#fgi-bring'))) throw new Error('the DM-only note is shown to a player');
        if (!/offers it to the DM/.test(await pl.textContent('#fgi-bring #fgi-bring-note'))) throw new Error('the bring note is missing');
        if (!(await pl.textContent('#fgi-bring')).includes('Not on the sheet')) throw new Error('no review of what was not read');
        const noX = await pl.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
        if (!noX) throw new Error('the review scrolls sideways on the phone');
        await shot(pl, 'bringchar-import-review-phone');
        await pl.tap('#fgi-bring #fgi-add');
        await waitShown(pl, '#bring-wait'); await waitShown(pl, '#fgi-bring', false);
        const kept = await pl.evaluate(() => JSON.parse(localStorage.getItem('hextable.characters')).map((f) => [f.sheet.name, f.born.how]));
        if (kept.length !== before + 1 || !kept.some(([, how]) => how === 'imported-fgxml')) throw new Error(`My characters holds ${JSON.stringify(kept)}`);
        await openMenu(dm, 'dm'); await waitShown(dm, '#dm-table .rc-offer');
        const row = await dm.textContent('#dm-table .rc-offer');
        if (!/Smoke Player offers a character.+, level \d+ Cleric/.test(row)) throw new Error(`the offer says ${row}`);
        await shot(dm, 'bringchar-dm-offer-import');
      });
    } finally { await dmCtx.close(); await plCtx.close(); }
  });
}
