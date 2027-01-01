// Join with a character, and the DM's review (#2262, portable characters P8): a player on a phone joins with a level 12 character file carrying 7,000 GP; the DM reads the report,
// customs first, holds the coins above 6,000 GP and accepts; a second player offers one from My characters and is declined with a reason. DM 1280x800 (the review also at
// 390x844), players 390x844 with touch. Screenshots go to SMOKE_SHOTS when it is set.
import { pregens } from '../../packages/rules/src/content/srd52/pregens.js';
import { characterFile, entryHash } from '../../packages/rules/src/characterfile.js';
import { sleep, scenario, wait, waitShown, open, openMenu } from './lib.mjs';

const shot = async (page, name, still = 500) => { if (!process.env.SMOKE_SHOTS) return; await sleep(still); await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }); };
const fileFor = (name, over = {}, extra = {}) => {
  const r = characterFile({ cid: name[0].toLowerCase().repeat(22), sheet: { ...structuredClone(pregens[0].sheet), name, ...over }, born: { level: over.level ?? 1, how: 'built', by: 'self' }, ...extra });
  if (!r.file) throw new Error(r.problems.join(' '));
  return r.file;
};
// An invented oath in a pack of the DM's, for a file whose import had Oath of Devotion stand in for it (#2267).
const TIN = { format: 'hextable-pack', v: 1, pack: { id: 'tin', name: 'Tin', version: 1, license: 'CC0, by the author', attribution: 'Written for a test.' }, subclasses: [{ id: 'hb-tin-oath-of-the-tin-cup', name: 'Oath of the Tin Cup', class: 'paladin',
  source: 'homebrew:tin', checked: false, text: 'An oath sworn over tin.', features: [{ id: 'hb-tin-cup-rite', name: 'Cup Rite', level: 3, tier: 'manual', checked: false, text: 'A rite of tin.' }] }] };
const SWORN = { name: 'Kerrin', class: 'paladin', level: 3, subclass: 'devotion', abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 10, cha: 16 }, skills: ['athletics', 'persuasion'], choices: { 'fighting-style': 'defense' }, weapons: ['longsword'], spells: [] };
// An invented cantrip a wizard carries in the file, for the DM's Allow (homebrew.md, B8).
const DART = { id: 'hb-pot-tin-dart', name: 'Tin Dart', source: 'homebrew:pot', level: 0, school: 'evocation', classes: ['wizard'], time: 'action', range: 120, components: ['v', 's'], duration: 'instant', concentration: false, ritual: false,
  target: { creature: { count: 1 } }, effects: [{ attack: 'ranged', kind: 'spell', onHit: [{ damage: '1d10', type: 'fire' }] }], tier: 'auto', checked: false, text: 'A dart of hot tin.' };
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
        await wait(dm, () => /Kerrin/.test(document.querySelector('#host-card [data-review]')?.closest('li')?.textContent ?? ''));       // #2293: the card says a character is offered
        await shot(dm, 'joinchar-host-card-wide');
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

      await run.do('a Fantasy Grounds .xml picked as a character is said to be one, with the way to import it (#2267)', async () => {
        await two.tap('#rc-choose'); await waitShown(two, '#rc-pick');
        const [chooser] = await Promise.all([two.waitForEvent('filechooser'), two.tap('#rc-from-file')]);
        await chooser.setFiles({ name: 'odo.xml', mimeType: 'text/xml', buffer: Buffer.from(`<?xml version="1.0"?><root>${' '.repeat(200 * 1024)}</root>`) });
        await waitShown(two, '#rc-pick-problem');
        const t = await two.textContent('#rc-pick-problem');
        if (!/Fantasy Grounds file/.test(t) || !/Import a Fantasy Grounds file/.test(t) || /KB/.test(t)) throw new Error(`it says ${t}`);
        await fits(two, '#rc-pick');
        await shot(two, 'joinchar-xml-phone');
        await two.tap('#rc-pick-cancel');
      });

      await run.do('a file whose import had a stand-in: the DM is warned of the same name, goes from the top line to what is undecided, and takes the table\'s own oath (#2267)', async () => {
        await openMenu(dm, 'dm'); await dm.click('#pm-open');
        await dm.setInputFiles('#pm-file', { name: 'tin.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(TIN)) });
        await waitShown(dm, '#pm-review'); await dm.click('#pm-go');
        await wait(dm, () => window.hextable.state.packs?.some((p) => p.id === 'tin'));
        await dm.click('#pm .pm-close');
        await sleep(10500);       // one offer from an address every ten seconds
        const r = characterFile({ cid: 'o'.repeat(22), sheet: SWORN, born: { level: 3, how: 'imported-fgxml', by: 'self' }, standIns: [{ what: 'subclass', name: 'Oath of the Tin Cup', id: 'devotion', class: 'paladin' }] });
        if (!r.file) throw new Error(r.problems.join(' '));
        await two.tap('#rc-choose'); await waitShown(two, '#rc-pick');
        const [chooser] = await Promise.all([two.waitForEvent('filechooser'), two.tap('#rc-from-file')]);
        await chooser.setFiles({ name: 'odo.hextable-character.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(r.file)) });
        await wait(two, () => document.querySelector('#rc-mine')?.dataset.status === 'waiting');
        const mine = await two.textContent('#lobby-offer');
        if (!/Oath of the Tin Cup on the sheet; Oath of Devotion stands in\./.test(mine) || /This table has/.test(mine)) throw new Error(`the player is told ${mine}`);
        await openMenu(dm, 'dm'); await waitShown(dm, '#dm-table .rc-offer');
        await dm.click('#dm-table .rc-offer button'); await waitShown(dm, '#rc-review');
        await dm.setViewportSize({ width: 390, height: 844 });
        await waitShown(dm, '#rc-same'); await waitShown(dm, '#rc-why');
        const warn = await dm.textContent('#rc-same');
        if (!/already has a hero named Kerrin: Smoke Player plays it/.test(warn)) throw new Error(`the warning says ${warn}`);
        const seen = (s) => dm.evaluate((sel) => { const b = document.querySelector(sel).getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; }, s);
        if (!(await seen('#rc-why'))) throw new Error('the line that says what is undecided is off screen');
        if (!/Still to decide: .*history/.test(await dm.textContent('#rc-why'))) throw new Error(await dm.textContent('#rc-why'));
        await shot(dm, 'joinchar-standin-top-phone');
        await dm.click('#rc-why'); await wait(dm, () => document.activeElement?.id === 'rc-ack');
        if (!(await seen('#rc-ack'))) throw new Error('the tap did not show what is undecided');
        if ((await dm.inputValue('#rc-note')) !== '') throw new Error(`the note of the offer declined before is still in the box: ${await dm.inputValue('#rc-note')}`);
        const use = '#rc-review input[name="rc-standin:subclass:paladin"][value="use"]';
        if (!(await dm.isChecked(use))) throw new Error('the table\'s own oath is not chosen already');
        if (!/This table has Oath of the Tin Cup: use it/.test(await dm.textContent('#rc-decide'))) throw new Error('the offer is not worded');
        await fits(dm, '#rc-review');
        await shot(dm, 'joinchar-standin-review-phone');
        await dm.setViewportSize({ width: 1280, height: 800 });
        await dm.check('#rc-ack');
        await wait(dm, () => document.querySelector('#rc-why').hidden);
        if ((await dm.inputValue('#rc-name')) !== 'Kerrin 2') throw new Error('no name to tell the two apart is offered');       // #2409
        await dm.click('#rc-accept'); await waitShown(dm, '#rc-review', false);
        await waitShown(two, '#rc-outcome');
        await wait(dm, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Kerrin 2'));
        const t = await two.textContent('#rc-outcome');
        if (!/You were admitted with Oath of the Tin Cup/.test(t)) throw new Error(`the outcome says ${t}`);
        const sub = await dm.evaluate(() => Object.values(window.hextable.state.entities).find((e) => e.name === 'Kerrin 2' && e.sheet?.class === 'paladin')?.sheet.subclass);
        if (sub !== 'hb-tin-oath-of-the-tin-cup') throw new Error(`admitted with ${sub}`);
      });

      await run.do('a third player brings a homebrew cantrip: the DM reads it at phone size, allows it, and it is the table\'s for that character (B8)', async () => {
        ctxs.push(await browser.newContext(phone));
        const three = await ctxs[3].newPage(); run.watch(three, ' (third player)');
        const wizard = pregens.find((p) => p.sheet.class === 'wizard').sheet;
        const r = characterFile({ cid: 'w'.repeat(22), sheet: { ...structuredClone(wizard), name: 'Wim', spells: [...wizard.spells, DART.id] }, born: { level: 1, how: 'built', by: 'self' },
          needs: { packs: [], homebrew: [{ id: DART.id, pack: 'pot', hash: entryHash(DART) }] }, bundle: { spells: [DART] } });
        if (!r.file) throw new Error(r.problems.join(' '));
        await sleep(10500);       // one offer from an address every ten seconds
        await joinWith(three, 'Third');
        const [chooser] = await Promise.all([three.waitForEvent('filechooser'), three.tap('#rc-from-file')]);
        await chooser.setFiles({ name: 'wim.hextable-character.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(r.file)) });
        await wait(three, () => document.querySelector('#rc-mine')?.dataset.status === 'waiting');
        await openMenu(dm, 'dm'); await waitShown(dm, '#dm-table .rc-offer');
        await dm.click('#dm-table .rc-offer button'); await waitShown(dm, '#rc-review');
        await dm.setViewportSize({ width: 390, height: 844 });
        const radio = (v) => `#rc-pieces input[name="rc-allow-spell:${DART.id}"][value="${v}"]`;
        if (!(await dm.isChecked(radio('deny')))) throw new Error('Deny is not chosen already');
        await dm.click('#rc-pieces .rc-reading summary');
        if (!/1d10/i.test(await dm.textContent('#rc-pieces .rc-reading'))) throw new Error('the piece is not read');
        await dm.click('#rc-allow-all');
        if (!(await dm.isChecked(radio('allow')))) throw new Error('Allow all did not tick it');
        if (await dm.evaluate(() => window.hextable.state.packs?.some((p) => p.id === 'pot'))) throw new Error('ticking let it in');
        await dm.locator('#rc-allow-all').scrollIntoViewIfNeeded();
        await fits(dm, '#rc-review');
        await shot(dm, 'joinchar-allow-phone');
        await dm.setViewportSize({ width: 1280, height: 800 });
        await fits(dm, '#rc-review');
        await shot(dm, 'joinchar-allow-wide');
        await dm.check('#rc-ack');
        await dm.click('#rc-accept'); await waitShown(dm, '#rc-review', false);
        await waitShown(three, '#rc-outcome');
        const t = await three.textContent('#rc-outcome');
        if (!/Let in: it plays here/.test(t)) throw new Error(`the outcome says ${t}`);
        const has = (page) => wait(page, (id) => Object.values(window.hextable.state?.entities ?? {}).some((e) => e.name === 'Wim' && e.spells?.includes(id)), DART.id);
        await has(dm); await has(three);
        await openMenu(dm, 'dm'); await dm.click('#pm-open'); await waitShown(dm, '#pm-guests');
        const g = await dm.textContent('#pm-guests');
        if (!/Brought by characters/.test(g) || !/Tin Dart/.test(g) || !/with Wim/.test(g)) throw new Error(`the manager says ${g}`);
        await shot(dm, 'joinchar-guests-wide');
        await dm.click('#pm .pm-close');
      });

      await run.do('the send-off (P9): Leave offers the file first, the DM ticks at phone size, the player confirms, keeps it and leaves', async () => {
        await dm.selectOption('#dm-takeaway', 'level-only').catch(() => dm.evaluate(() => window.hextable.act({ type: 'setting', key: 'takeaway', value: 'level-only' })));
        const hero = await dm.evaluate(() => Object.values(window.hextable.state.entities).find((e) => e.name === 'Kerrin' && e.sheet?.class === 'fighter').id);
        await dm.evaluate((id) => window.hextable.act({ type: 'give', actor: id, item: 'bag-of-holding' }), hero);
        await wait(pl, (id) => window.hextable.state.entities[id]?.sheet?.items?.some((i) => i.item === 'bag-of-holding'), hero);
        await pl.evaluate(() => document.getElementById('btn-leave').click());
        await waitShown(pl, '#so-take');
        await fits(pl, '#sendoff'); await shot(pl, 'joinchar-leave-phone');
        await pl.tap('#so-take');
        await waitShown(pl, '#so-wait');
        if (!(await pl.isDisabled('#so-confirm'))) throw new Error('the player can confirm before the DM has had a minute');
        await openMenu(dm, 'dm'); await waitShown(dm, '#dm-table .so-row button');
        await dm.setViewportSize({ width: 390, height: 844 });
        // #2299: the row counts the wait down, says what confirming ends, and one tap answers with the rule's ticks; "Waiting for you" has the same, and its list is not redrawn as the seconds go.
        const left = () => dm.textContent('#dm-table .so-row [data-so-left]');
        const was = await left();
        if (!/\(\d+ s left\)/.test(was)) throw new Error(`the row says ${was}`);
        await wait(dm, (w) => { const e = document.querySelector('#dm-table .so-row [data-so-left]'); return !!e && e.textContent !== w; }, was, 15000);      // the row counts down; a slow runner's timer is late
        if (!/earlier steps can no longer be undone/.test(await dm.textContent('#dm-table .so-row'))) throw new Error('the row does not say what confirming ends');
        await dm.locator('#dm-table .so-row').scrollIntoViewIfNeeded();
        await fits(dm, '#dm-table .so-row'); await shot(dm, 'joinchar-row-phone');
        await openMenu(dm, []); await waitShown(dm, '#waiting-list [data-wait^="takeas:"]');
        const item = await dm.$('#waiting-list [data-wait^="takeas:"]');
        const secs = (await dm.textContent('#waiting-list')).match(/\((\d+) s left\)/)?.[1];
        if (!secs) throw new Error('the waiting item does not count down');
        await wait(dm, (w) => { const n = document.querySelector('#waiting-list').textContent.match(/\((\d+) s left\)/)?.[1]; return !!n && n !== w; }, secs, 15000);
        if (!(await item.evaluate((n) => n.isConnected))) throw new Error('the waiting list was drawn again as the seconds went');
        if ((await item.boundingBox()).height < 44) throw new Error('the one tap is under 44 px');
        await shot(dm, 'joinchar-waiting-phone');
        await dm.setViewportSize({ width: 1280, height: 800 }); await shot(dm, 'joinchar-waiting-wide'); await dm.setViewportSize({ width: 390, height: 844 });
        await item.click();
        await wait(pl, () => document.querySelector('#so-confirm') && !document.querySelector('#so-confirm').disabled && /signed this off/.test(document.querySelector('#so-wait').textContent));
        await openMenu(dm, 'dm'); await waitShown(dm, '#dm-table .so-row button');
        await dm.click('#dm-table .so-row button'); await waitShown(dm, '#so-send');
        if (!/leaves the table, and earlier steps can then not be undone/.test(await dm.textContent('#so-final'))) throw new Error('the sheet of ticks does not say what it ends');
        if (await dm.isChecked('#so-item-0')) throw new Error('level-only ticked an item');
        await fits(dm, '#sendoff'); await shot(dm, 'joinchar-ticks-phone');
        await dm.setViewportSize({ width: 1280, height: 800 });
        await shot(dm, 'joinchar-ticks-wide');
        await dm.check('#so-item-0'); await dm.click('#so-send');
        await wait(pl, () => document.querySelector('#so-confirm') && !document.querySelector('#so-confirm').disabled);
        const t = await pl.textContent('#sendoff');
        if (!/Bag of Holding/.test(t)) throw new Error(`the player is shown ${t}`);
        await fits(pl, '#sendoff'); await shot(pl, 'joinchar-confirm-phone');
        await pl.tap('#so-confirm'); await waitShown(pl, '#so-leave');
        const kept = await pl.textContent('#so-kept');
        if (!/saved in My characters/.test(kept)) throw new Error(kept);
        await shot(pl, 'joinchar-taken-phone');
        const [dl] = await Promise.all([pl.waitForEvent('download'), pl.tap('#so-file')]);
        if (!/\.hextable-character\.json$/.test(dl.suggestedFilename())) throw new Error(dl.suggestedFilename());
        await wait(dm, () => /took Kerrin home\. Undo starts again from here/.test(document.body.textContent));
        // The seat still holds the file: the DM's row offers to remove it, after a second tap.
        await openMenu(dm, 'dm'); await waitShown(dm, '#dm-table [id^="so-drop-"]');
        await dm.setViewportSize({ width: 390, height: 844 });
        await dm.click('#dm-table [id^="so-drop-"]');
        if (!/the file is lost/.test(await dm.textContent('#dm-table [id^="so-drop-"]'))) throw new Error('the first tap does not say the file is lost');
        await dm.locator('#dm-table [id^="so-drop-"]').scrollIntoViewIfNeeded();
        await shot(dm, 'joinchar-unkept-phone');
        await dm.setViewportSize({ width: 1280, height: 800 });
        await shot(dm, 'joinchar-unkept-wide');
        await fits(pl, '#sendoff');
        await pl.setViewportSize({ width: 1280, height: 800 });
        await shot(pl, 'joinchar-taken-wide');
        await pl.setViewportSize({ width: 390, height: 844 });
        // Closed, not left: a reload does not open it again, and the DM's row is gone.
        await pl.tap('#so-shut'); await waitShown(pl, '#so-shut', false);
        await wait(dm, () => !document.querySelector('#dm-table [id^="so-drop-"]'));
        await pl.reload(); await wait(pl, () => window.hextable?.state?.entities, null, 30000);       // a page and its table over again: 8 s was too short on a slow runner
        await sleep(1500);
        if (await pl.evaluate(() => !document.querySelector('#sendoff').hidden)) throw new Error('a reload opened the closed send-off again');
        await pl.evaluate(() => document.getElementById('btn-leave').click());
        await pl.evaluate(() => document.getElementById('btn-leave').click());
        await wait(pl, () => /You left the table/.test(document.querySelector('#lobby-msg')?.textContent ?? ''));
        const mine = await pl.evaluate(() => JSON.parse(localStorage.getItem('hextable.characters') ?? '[]').map((f) => [f.sheet.name, (f.sheet.items ?? []).map((i) => i.item).join(), f.blocks.length > 0]));
        if (!mine.some(([n, items, signed]) => n === 'Kerrin' && items.includes('bag-of-holding') && signed)) throw new Error(`My characters holds ${JSON.stringify(mine)}`);
        await wait(dm, (id) => !window.hextable.state.entities[id], hero);      // the file is the end of it: the hero left with it
      });
    } finally { for (const c of ctxs) await c.close(); }
  });

  await scenario('joinchar: a player with two heroes (#2342) brings the second, and on leaving is asked about each before the seat goes', async (run) => {
    const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
    const ctxs = [await browser.newContext({ viewport: { width: 1280, height: 800 } }), await browser.newContext(phone)];
    try {
      const [dm, pl] = [await ctxs[0].newPage(), await ctxs[1].newPage()];
      run.watch(dm, ' (DM)'); run.watch(pl, ' (player)');
      const both = async (name) => { await shot(pl, `joinchar-two-${name}-phone`); await pl.setViewportSize({ width: 1280, height: 800 }); await shot(pl, `joinchar-two-${name}-wide`); await pl.setViewportSize({ width: 390, height: 844 }); };
      const bringIn = async () => {
        await openMenu(dm, 'dm'); await waitShown(dm, '#dm-table .rc-offer');
        await dm.click('#dm-table .rc-offer button'); await waitShown(dm, '#rc-review');
        await dm.check('#rc-ack'); await dm.click('#rc-accept'); await waitShown(dm, '#rc-review', false);
        await waitShown(pl, '#rc-outcome'); await pl.tap('#rc-ok'); await waitShown(pl, '#rc-outcome', false);
      };
      const takeOne = async (name) => {
        await pl.tap('#so-take'); await waitShown(pl, '#so-wait');
        await openMenu(dm, []); await waitShown(dm, '#waiting-list [data-wait^="takeas:"]');
        await dm.click('#waiting-list [data-wait^="takeas:"]');
        await wait(pl, (n) => document.querySelector('#so-title').textContent === `Take ${n} home` && !document.querySelector('#so-confirm').disabled, name);
        await pl.tap('#so-confirm'); await waitShown(pl, '#so-leave');
      };
      let code;
      await run.do('the DM allows more than one hero; a player joins with Kerrin and then brings Vex from the menu', async () => {
        await open(dm, url); await dm.fill('#lobby-name', 'Smoke DM'); await dm.click('#lobby-host');
        await wait(dm, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        code = await dm.evaluate(() => document.querySelector('#dm-table code').textContent);
        await dm.evaluate(() => { window.hextable.act({ type: 'setting', key: 'level', value: { min: 1, max: 5 } }); window.hextable.act({ type: 'setting', key: 'moreHeroes', value: 'on' }); });
        await ctxs[1].addInitScript((list) => { try { if (!localStorage.getItem('hextable.characters')) localStorage.setItem('hextable.characters', list); } catch { /* storage unavailable */ } }, JSON.stringify([fileFor('Vex')]));
        await sleep(10500);       // one offer from an address every ten seconds
        await open(pl, url); await pl.fill('#lobby-name', 'Twice'); await pl.fill('#lobby-code', code);
        await pl.tap('#lobby-join-mine'); await waitShown(pl, '#rc-pick');
        const [chooser] = await Promise.all([pl.waitForEvent('filechooser'), pl.tap('#rc-from-file')]);
        await chooser.setFiles({ name: 'kerrin.hextable-character.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fileFor('Kerrin'))) });
        await wait(pl, () => document.querySelector('#rc-mine')?.dataset.status === 'waiting');
        await bringIn();
        await wait(pl, () => Object.values(window.hextable.state?.entities ?? {}).some((e) => e.name === 'Kerrin' && e.owner));
        await sleep(10500);
        await openMenu(pl, []); await waitShown(pl, '#pick-more'); await pl.tap('#pick-more');
        await waitShown(pl, '#bring-open'); await both('bring');
        await pl.tap('#bring-open'); await waitShown(pl, '#mc-list');
        await pl.locator('#mc-list [data-cid="vvvvvvvvvvvvvvvvvvvvvv"]').getByRole('button', { name: 'Offer to the DM' }).tap();
        // The offer of a second hero is said to be sent, and stays in the menu until the DM answers.
        await wait(pl, () => /Vex was sent to the DM/.test(document.querySelector('#toast')?.textContent ?? ''));
        await waitShown(pl, '#bring-wait'); await waitShown(pl, '#bring-again'); await both('sent');
        await pl.evaluate(() => window.hextable.drawer.close(false));
        await openMenu(pl, []); await waitShown(pl, '#bring-wait');
        await bringIn();
        await wait(pl, () => Object.values(window.hextable.state.entities).filter((e) => e.kind === 'pc' && e.owner).length === 2);
      });

      await run.do('Leave offers each hero: a file for the first, then the second is asked about before anyone leaves', async () => {
        await pl.evaluate(() => document.getElementById('btn-leave').click());
        await waitShown(pl, '#so-take'); await fits(pl, '#sendoff');
        const first = (await pl.textContent('#so-title')).match(/^Take (.+) home\?$/)[1], other = first === 'Kerrin' ? 'Vex' : 'Kerrin';
        await both('ask');
        await takeOne(first);
        if (!(await pl.textContent('#so-others')).includes(other)) throw new Error('the other hero is not named');
        await fits(pl, '#sendoff'); await both('taken');
        await pl.tap('#so-leave');
        await wait(pl, (n) => document.querySelector('#so-title').textContent === `Take ${n} home?`, other);
        await fits(pl, '#sendoff'); await both('second');
        if (!(await dm.evaluate((n) => Object.values(window.hextable.state.entities).some((e) => e.name === n && e.owner), other))) throw new Error(`${other} was released unasked`);
        await takeOne(other);
        await pl.tap('#so-leave');
        await wait(pl, () => /You left the table/.test(document.querySelector('#lobby-msg')?.textContent ?? ''));
        const mine = await pl.evaluate(() => JSON.parse(localStorage.getItem('hextable.characters') ?? '[]').filter((f) => f.blocks?.length).map((f) => f.sheet.name).sort().join());
        if (mine !== 'Kerrin,Vex') throw new Error(`signed files held: ${mine}`);
        await wait(dm, () => !Object.values(window.hextable.state.entities).some((e) => e.name === 'Kerrin' || e.name === 'Vex'));
      });
    } finally { for (const c of ctxs) await c.close(); }
  });
}
