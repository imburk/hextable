// The table UI: selection, action bar, character sheet, log, DM tools, lobby.
// It asks the engine what is legal (to grey things out and explain why) and sends
// intents through the transport. It never changes game state itself.
import { key as cellKey, col as cellCol, gridOf, pathTo, parse as parseKey } from './shared/grid.js';
import { dyingHeroes as restDying, foeStillUp, initShortRest, longRestAsk } from './features.js';
import { destOf, askNow, originOf, offered, destWords } from './destaim.js';
import { bringOf, offers as bringOffers, toggled as bringToggled, bringWords, bringLabel } from './bringaim.js';
import { hasExcept, toggled, shaded, exceptArg, exceptWords } from './exceptaim.js';
import { isPortalSpell, portalTap, portalDests, portalDest, portalArgs, portalPreview, portalWords, destOptions, worldWarningText, farKind, farDests, farOptions, recallOptions, farWho, farPicked, farArgs, farNews, rowOptions, worldWords } from './portalaim.js';
import { isGlyphSpell, isSymbol, symbolOptions, holdsSpell, glyphTap, closableAt, glyphArgs, glyphKeys, glyphPreview, glyphWords, onOptions, feetOptions, whoOptions, typeOptions, toggleType, storable, storedOptions, storedSlots, storedSlotOptions } from './glyphaim.js';
import { drifters, driftMode, driftAct, driftWords, driftCells } from './driftaim.js';
import { isPlaceSpell, coveringAt, litCells, placeWords, placeFloor, placeFloorWords, floorName, placedWords, placeCut, startLook } from './placeaim.js';
import { objectsFor, objectAt, objectOptions, objectWords, isObjectAim } from './objectaim.js';
import { lightObjects, lightPick, lightOptions, lightArg, lightWords, itemAim, spotObjects, spotOptions } from './lightaim.js';       // #1541: Light on an object
import { wallsFor, wallAt, wallOptions, stoneWords, wallArg, isWallAim, wallNeeded } from './wallpick.js';
import { luckWords, withLuck } from './luck.js';
import { strikeOf, isWallAttack, wallTarget, wallResult, wallFloat, wallSub, wallable, wallsToHit, wallTapped, wallHovered, hoverWords, hitWallAction, hitWords, litWall, wallOk, strayWords } from './hitwall.js';
import { initNextTarget, visibleRect, inView, outOfView, nextTake, fightLookIds, bodyBox } from './nexttarget.js';       // #1765, #1823; #2084; #2249
import { floatDelay, savedFloat, ownHeroes } from './labels.js';       // #2084: numbers over one creature spaced out
import { foeWords, nobodyWords, outOfReach, featureWords, DIE_HELP, dieHelp, TURN_HELP, foldAnswered, provokeWords, saveHow, foeHow, counterWords, TAP_WORDS, playingTapWords, doubtWords, doubtGo, allDarts, dartWords, tappable, strikeFollows, goneWords, spentCoinWords, stillHeld, hearFalls, pitWords, ofThisFight, whoJoins, cannotWords, saysDark, darkAttack, darkAttackWords, nightWords, dmTurnWords, dmStrikeWords, ringQuiet, restSaid } from './hints.js';       // #1750, #1820, #1884, #1910, #2095, #2108, #2137, #2249
import { floorOfFriend, foeUnderFinger, markUnder, nameMay, takeName } from './tilepick.js';       // #1820, #1823, #1881, #1935
import { nameDoubt, tagDoubt, labelBehind, headOverFloor } from './tilepick.js';       // #1884, #1913
import { tagTap, tagHit, meleeInstead, openTap, firstHeroes, memoFor, askStamp, askStands, strikeWords, strikeAsked, strikePress } from './armedtap.js';       // #1897
import { aimableIn, armedWords, workedWords, ownUses } from './objectuse.js';       // #1939
import { newMemory as newLastSeen, see as lastSeen_ } from './lastseen.js';       // #1961
import { sightHelp } from './sightwords.js';       // #1900
import { provokers } from './provokes.js';
import { initObjectCard } from './objectcard.js';       // #1918
import { whyNot, orderByWalk, keyOrder, rearmStep, walkOfferWords, noWalkWords, shownWords, markWalkWords, walkAsk, newWalkMemo, walkBudgetMs, walkTakeUp, planWalk, lookingWords, byFinger, WALK_TRIES, WALK_WAIT_MS } from './walkup.js';       // #1856
import { againAct, againChoice, againChoiceWhy, againMode, againLine, castsUnaimed, aimSpell, laterSpell, laterTargets, laterWhy, exploredOnly, moveOf, moveHexes, moveWhy, moveEdge, moveWords, moveAct, isDirection, directionAct, directionWhy, directionWords } from './againaim.js';
import { isFissureSpell, newFissures, fissureEdge, fissureTap, fissureUndo, fissureBegun, fissureArgs, fissureKeys, fissureProblem, fissureWords, mountFissureBar } from './fissureaim.js';
import { lampStep, lampsNow, hangTap, moveTap, movedPoints, lampAct, looseLamps, hangWords, shiftWords, orbTap } from './lampaim.js';
import { isCubes, cubeMost, cubeTap, looseCubes, cubeArgs, cubeWords } from './cubeaim.js';
import { wallTap, wallToward, towardArg, wallWords, isWall, isPathWall, hasRing, isRing, pathMost, pathTap, ringCells, shapeArgs, pathWords, ringWords, shapeOptions, isStone, stoneMost, panelFeet, chainTap, chainPanels, stoneArgs, panelKeys, stonePreview, panelWords, rollMode, rollWords, rollAct, rollers, isWard, wardKinds, wardToggle, wardArg, wardWords, wardOptions, reverseOptions } from './wallaim.js';
import { leapState } from './leapui.js';
import { usesFor, moveOptions, acShown, knownCover, current, inFight, up, hostile, targetsFor, areaHexes, areaTargets, aimArea, clockText, recall, passive, aloft, FT, fromPool, attacksLeft, actionSpent, ownerOf, BOND_KINDS, apply, controllerOf, rollMode as attackRollMode, ACTION_TYPES } from './shared/engine.js';
import { shelterWords, walledOff } from './walledoff.js';
import { actionProfile, featureProfile, rangeAt, targetCount, spellRoll } from './shared/effects.js';
import { armed as imbued, baked, fitting, isWeapon, weaponsFor } from './shared/imbue.js';
import { SKILLS, CHOICES } from './shared/content/schema.js';
import { gap, under, hasColumn, footprint, regionAt, landing } from './shared/space.js';
import { tapAttack, attackScore, granted, rearm, hintOf as flurryHint, spentWords, tapPlan, tapWords, leftWords, stillArmed } from './flurry.js';
import { coverOf } from './shared/sight.js';
import { aimLight, closeWords } from './aimlight.js';      // #1966: light and "unseen" beside the cover words, from the engine's own `sees`
import { SAVES_PAST_COVER } from './shared/effects.js';      // #1763: the saves the engine judges with no cover (Sacred Flame), so the aim hint names none
import { autoPlays } from './shared/ai.js';
import { aiAction } from './standin.js';
import { conditionName, conditionPhrase } from './shared/modifiers.js';
import { holdWords, heldEndText, noteText, previewState, targetRefusals } from './grapple.js';
import { slotMenu, slotFor, sizedAt, slotChoices } from './upcast.js';
import { inReach, aimFeet, reachEdge, farWords, inTheWay, coverWhy } from './aimrange.js';
import { warnsFriends, friendsIn, tapAgainCasts, wallFriendWords, clearAim, aimReach, whereWords, friendWords, aimClearWords, aimClearFull, CAST_HERE, chooseAimWalk, spanOf, newAimWalkMemo, spareList, unspared, catchWords, aimsAtBody, bodyAimWords, noBodyWords } from './castaims.js';       // #1869: chooseAimWalk, spanOf; #2387: bodies
import { offerOf, offers, reachOf, moveLabel, forgoLabel, offerWords, waitWords, giveUpLabel, unclaimed, deskWaits, turnLineWhy, lapseStep, deskWaitWords, LAPSE_MS } from './allowance.js';
import { initSpawnFind, mountFolds, FOLDS as FOLD_DEFS, FOLD_FALLBACK, keepAboveKeyboard, roomsAndFoes, foesLine, joinWords } from './spawnfind.js';
import { CONTENT, SPELLS, MONSTERS } from './shared/content/index.js';
import { hpFraction, LAMP_FT } from './three-build.js';
import { createRenderer, rendererKind } from './renderer.js';
import { createTracker, shownName, screenTurnLine, inTheFight, yourTurnId, turnTitle, turnHome, turnMine, endsItself, leaderIds, leadChange, takesLeadWords, deathRollWords, walkedFoe, asideWatch, opensTurns } from './tracker.js';
import { initWaiting, homebrewLine, noteWords, effectEndWords, awayTurnWords, turnMovedWords, questionWords, QUESTION_ENGINE, whoseTurn, dmAwayWords } from './waiting.js';
import { symbol } from './symbols.js';
import { mountDot } from './linkdot.js';
import { menuPlan, pickPlan, heroState, livingHeroOf, overrideStandIn } from './menuplan.js';       // docs/specs/menu.md: the rows of the menu's list and the turn chip's words
import { seenState } from './linkquality.js';
import { copyAnswers, sheetSpells } from './spellpicks.js';          // the sheet's list of spells, and the window a rest opens to change them (#2127)
import { faceSum } from './shared/rng.js';
import { initActionPanel, restOpenFor, findWords, playsIt, reachWords, blockedDoor, imbuedAttack, lightRow, shortNow } from './actionpanel.js';
import { partsEndWords } from './shared/durations.js';
import { initAskRoll } from './askroll.js';
import { initGivePanel, spawnHint, pinWords, removeAsk, canRename, renameAction } from './givepanel.js';
import { initCompanions, isSummon, orderText, companionBond, defaultCompanionKind, ownerWords } from './companions.js';
import { initFormation, initLeadAsks, formationWhy, leads, whyNoFormation, followersOf, leadAction, lastShape, rememberShape } from './formation.js';
import * as GM from './groupmove.js';       // #1761: the party walks to a tapped hex together
import { initDrawer } from './drawer.js';
import { initSettings, WALK_FIRST_PREF } from './settings.js';
import { initUiScale, pageRect, currentK, inRoot, edgeNow } from './uiscale.js';       // #1848: size of text and panels, the edge margin, and rectangles in page pixels
import { aboutHTML } from './about.js';
import { VERSION } from './shared/migrate.js';
import { THEMES, setLook } from './themes.js';
import { localTransport, serverTransport, savedSession, lastSession, hasSoloGame, forgetSession, forgetLastSession, forgetSolo, windowSoloKey, setWindowSoloKey, newCopyKey, SOLO_KEY, WORKSHOP_KEY, prefs, downloadTable, askDesk, askPair, usePair, askDevices, signOutOthers, removeDevice, rescueOpen, rescueDesks, rescueSignIn, openMessage, deskKey, openSavedTable, workshopMap, carryPictures, forgetTableForm } from './transport.js';
import { claimWriter } from './solowriter.js';
import { drawSheet } from './sheetpage.js';
import { createPopOwner } from './popowner.js';
import { Editor, lightEdit, lightShown, blankMap, readMapFile } from './editor.js';
import { initQuickEntry } from './quickentry.js';
import { initWater, tideWords } from './water.js';
import { initObjectState, blockerFor, blockerWords, useChecks } from './objectstate.js';
import { waysIntoUnseen } from './objectstate.js';       // #2009
import { roomsNearParty, unsentBeside, revealAction } from './objectstate.js';       // #2035
import { marginTap, walkSpot } from './tilepick.js';       // #2090
import { pastEdge } from './tilepick.js';       // #2035
import { pickCut, isBody } from './tilepick.js';       // #2248; #2387: isBody
import { levelInView } from './objectstate.js';       // #2248
import { foeFigure, pastWayWords, otherStorey, wayStep, STEP_CLOSER_WORDS, PAST_FAR_WORDS } from './tilepick.js';       // #2009, #2103, #2108
import { crosses, distToSegment, objectHexes, objectSegment } from './shared/walls.js';       // #2103
import { initHandouts } from './handouts.js';
import { initDmNotes } from './dmnotes.js';
import { askedToHaggle, boughtWords, dmShop, echoesOf, initShop, jointWords, quotedWords, shopWords, soldWords, tookWords } from './shop.js';
import { initShopsDM } from './shops-dm.js';
import { changedWords } from './changecoins.js';
import { initMarkets } from './markets.js';
import { middleOf, outlines } from './shopareas.js';
import { initAdventurePanel } from './adventurepanel.js';
import { hostMill, initMill, millAt, soloMill } from './millstart.js';       // #2112: The Flooded Mill in one tap, and its guide for one player
import { initTodo, waitingWords } from './todo.js';
import { broughtMonster, initPacks } from './packmanager.js';
import { initHomebrew } from './homebrew.js';
import { itemForm } from './homebrewitem.js';
import { monsterForm } from './homebrewmonster.js';
import { featForm } from './homebrewfeat.js';
import { objectForm, refreshObjectList } from './homebrewobject.js';
import { initScenes } from './scenes.js';
import { initAtlas } from './atlas.js';
import { awayList, initAwaySheet, watchingIds } from './awayparty.js';
import { travelWords, wentNotice, ownWays } from './travel.js';
import { initReactionPrompt, timeUpWords, questionUp as askUp, deskForm, undoWords as askUndoWords } from './reactionprompt.js';
import { initDiceIn, diceFromHTML, diceLine, rolledHTML, rolledWords, rollsOwn, outsideOn, JOIN_LINE, kindsWords } from './dicein.js';
import { initLegendary, creaturesHtml, bindSwitches, selfPlay } from './legendary.js';
import { initClasses, formOf, formName, rememberForm } from './classes.js';
import { createDice, MAX_DICE, titleOf, nextSource, checkDice, checkSub } from './dice.js';
import { createDiceWait, aimSpent } from './dicewait.js';
import { createTimeline, paceFor, settle, placingSkips, placingStays, hitRollSource } from './timeline.js';
import { aiPause, hurryHolds, hurryAtRest, hurrying, diceFrom, skipHurries, autoSends, skipOffered, AI_PAUSE_PREF, createRunWatch, RUN_TIP, RUN_TIP_PREF, tipYields } from './pace.js';      // #1860: the monsters' pause between steps, and a skip that hurries a run of foe turns
import { initLogView, lineHTML, lineId, kindOf, stdLine, objectLogWords, restLine, sayAs, sayWords, handsLine, fallLine, fellToast, noticeToast, lastLineOwns, askTheDm, undoWords, lastLineEvent, manualLine, setOffWords, helpLine } from './logview.js';
import { weaponName as heldName, attackRefusal, reloadRefusal, spareStrike } from './shared/weapons.js';
import * as LL from './lastline.js';
import { showSkills, foeFirst, sideFirst, tapSide, needsConfirm } from './pickui.js';
import { objectDef } from './shared/walls.js';
import { refreshReport } from './refresh.js';
import { classTitle } from './buildsheet.js';
import { initTableControls, loadStock, gridWords, aimedWords, settingChangeWords, regionAbove, WAITS_WORDS, TAKEAWAY_NAMES, ownMapKept, mapLoadAsk } from './tablecontrols.js';
import { initMapMaker } from './mapmaker.js';
import { initReviewChar, offerLine } from './reviewchar.js';
import { initSendOff } from './sendoff.js';
import { initMyCharacters, ROOT as SOLO_ROOT, PARTY_KEY, readSheet, classNames, makeFile } from './mycharacters.js';
import { itemName, levelOf } from './shared/derive.js';
import { levelOfPos, onLevelShown, cutFor, ownCut, stepsFor } from './floors.js';
import { breathView } from './breath.js';
import { SETTINGS, SETTING_TEXT } from './shared/engine.js';
import { initStartScreen } from './startscreen.js';
import { initStartPage, pingServer, rememberedName, keepName } from './start.js';
import { titleOf as trailTitle, loadDraft, saveDraft, keepFront, hasDraft, deskRows, deskNote, deskRefusal, deskSays, DESK_WORDS, pairCodeText, cleanPairCode, pairLeft, deviceLabel, deviceRows, devicesNote, REMOVED_NOTE, rescueRows, cleanSeatCode, seatCodeText, seatLeft, seatSays, savedFileProblem, savedProgress, savedRefusal, savedNotes } from './startflow.js';
import { loadHostLast, keepHostLast, hostPrefers, hostLastLine, hostCoverLine, deliverHostModule, HOST_MS } from './startflow.js';       // #2019: Host asks what you are running first
import { stillAfter, stillLine, withdrawnWords, askAgain, seatGone, keepAsk, dropAsk, loadAsk } from './startflow.js';       // #1889: waiting to be let in, and a request the server withdrew
import { initDefeat } from './defeat.js';
import { initHostCard } from './hostcard.js';
import { createFirstSteps, stepWords, foeToMeet, wayWords, asksEnd, shouldAskEnd, endWords, END_AGAIN_MS, offerItems, inviteFrom, withoutInvite, inviteWords, inviteBack, INVITE_BAD, heldSeat, heldWords } from './firststeps.js';       // #2109
import { walkWay, walkWords } from './walkfirst.js';       // #2455
import { initConclusion, logLine, dyingHeroes, dyingLine, tapAsk as dropAskOf } from './conclusion.js';
import { levelUpHtml, levelReady, levelNext, initLevelCard } from './levelup.js';
import { heightsOf, livePick, makePick, rowOf, stepRow, cellAt, inRow, columnHl, planeHl, stateLine, cellWords, flyState, pickStamp, waysLeft, band, blockAtPoint, blockNearest, pitchFor, frameNudge, fallWarning, pickedWords, placeList, columned, mostOf, rowName, takenWords } from './heights.js';
import { aboveTap, isAbove, wellInside, turnFoes } from './fromabove.js';
import { homeHero, onScreen, freeSpot } from './homeback.js';       // #2358
import { HEIGHT_ACTIONS, ACTIONS, actionOf, presetOf, leaveAlone, createWalker, yawFacing } from './keys.js';
import { orderTargets, stepMark, keepMark, markWords, aimKey } from './targetkeys.js';       // #1839: a turn by keys
import { initFeedback } from './feedback.js';
import { mountNewVersion, afterReturn } from './newversion.js';
import { wire as wireUndo, nameOf } from './undobar.js';
import { createHold, HOLD_MS } from './hold.js';
import { createPings, cellAtPoint, pingColor } from './ping.js';
import { isPair, targetNote, slotOptions, pickOptions, weaponOptions } from './confirm.js';
import { escStrict as esc } from './esc.js';
// #1419: the fonts stylesheet is added here, not in index.html's head: a stylesheet in the head holds the module scripts back, so a slow font host kept the lobby hidden. Loaded as print and switched to all on load, so the page paints and runs while it comes.
{ const fonts = document.createElement('link'); fonts.rel = 'stylesheet'; fonts.media = 'print'; fonts.onload = () => { fonts.media = 'all'; }; fonts.href = 'https://fonts.googleapis.com/css2?family=Baloo+2:wght@600;700&family=Nunito:wght@400;600;800&family=Silkscreen&family=Source+Sans+3:wght@400;600;700&family=Vollkorn+SC:wght@600&display=swap'; document.head.append(fonts); }

const $ = (id) => document.getElementById(id);
const signed = (n) => (n >= 0 ? `+${n}` : `${n}`);
const MOVE = { kind: 'move' };
let areasFor = -1;       // #2125: the update (`stamp`) the shop areas were last drawn from: a solo table changes its one state in place
let placeMarksOf = () => [];       // #2022 (adventure-places.md, P4): the marks of the module's places on the map in play, the Adventure box's (set once it is made)
// #750: the d20 confirms. `waitFor` is what waits for a confirm right now ({ name, most, n }: most and n only when targets are being chosen), set by refresh() and read by the die
// (tokenState), the note at the top and the Enter key. `confirming` is when a confirm was sent (its answer is the next update, or an error); `aimRefusal` is the engine's reason for a refusal.
// `lastTap` is the last tap on a creature while its targets are chosen, for the double-tap that takes one off.
let waitFor = null, confirming = 0, aimRefusal = null, lastTap = null;
const OWED = { kind: 'owed' };     // the Move button of an Opportunity Attack's movement was pressed (allowance.js): the next tap on a shaded place is the move
// The height picked for a flyer's next move (heights.js, docs/specs/fly-swim-control.md C1): one pick, kept only while nothing has changed under it. A move, a fall,
// a landing, a turn change or the loss of the flight makes it stale, and the move then goes to the height the creature is at.
let flyPick = null, flyMemo = null;
// The heights `e` can end a move at now, from the engine's own search (looked up once a refresh).
const flyH = (e) => { if (flyMemo?.id !== e.id || flyMemo.S !== S) flyMemo = { id: e.id, S, H: heightsOf(S, e, { reach: moveOptions(previewState(S, e), e) }) }; return flyMemo.H; };
// The block its next move goes to: the live pick's, else the one it is at. null for a creature that cannot fly now.
// ---------- the column of heights and the plane of places (fly-swim-control.md, C2) ----------
// The mode `{ kind: 'fly', id, stamp, hover, point }`: the column is open on the creature's own cell and the plane hangs at the picked height. `hover` is the block the
// pointer is over (its plane previews), `point` the key of the place pointed at (a line runs down from it). Nothing of it is sent: only the ordinary `move` is.
const flyCan = (e) => !!e && mine(e) && up(e) && flyState(S, e).can && flyH(e).can;
function flyOpen(e, armed = false, list = false) {
  if (armed || (mode.kind === 'fly' && !list)) return setMode(MOVE);
  if (mode.kind === 'fly') return $('hint-fly').focus();
  const st = flyState(S, e, shownName(S, e));
  if (!st.has) return;
  if (!st.can) return toast(st.why);
  if (!flyH(e).can) return toast(`${shownName(S, e)} has no movement left.`);
  R.focus(e.id, reducedMotion());                // the column stands on the creature's own cell: the view goes to it (its turn of the map is left alone)
  setMode({ kind: 'fly', id: e.id, stamp: pickStamp(S, e), hover: null, point: null, marked: false });
  if (list) $('hint-fly').focus();
}
// Pick a block: by its height (a tap on it), or one step up or down, or the ground or the top.
function flyPickZ(e, z) { if (flyH(e).heights.some((r) => r.z === z && r.cells.length)) { flyPick = makePick(S, e, z); if (mode.kind === 'fly') { mode.point = null; mode.hover = null; mode.marked = false; } refresh(); } }
function flyStep(e, how) {
  const H = flyH(e), row = flyRow(e), live = H.heights.filter((r) => r.cells.length);
  const next = how === 'ground' ? live[0] : how === 'top' ? live.at(-1) : row ? stepRow(H, row, how) : null;
  if (next) flyPickZ(e, next.z);
}
// #2180: a tap on the block already picked, on the creature's own column, goes straight up or down to it, as the line under the column says; where that place is held, it says by whom.
function flyStraight(e) {
  const row = flyRow(e);
  if (!row || row.here || skipping()) return;
  const cell = row.cells.find((c) => c.key === row.own);
  if (cell) return flySend(e, cell);
  toast(row.taken ? `${takenWords(flyH(e), row, name)}.` : `${shownName(S, e)} can't go straight ${row.z > e.pos.z ? 'up' : 'down'} there.`, true, 3200);
}
function flyGo() { const e = S.entities[selId], c = e && mode.point ? flyRow(e)?.cells.find((x) => x.key === mode.point) : null; if (c && !skipping()) flySend(e, c); }
function flySend(e, cell) { lastMove = { hex: cell.h, at: Date.now() }; act({ type: 'move', actor: e.id, to: cell.h }); }
function flyTap(e, hit) {
  const row = flyRow(e);
  if (hit.block !== undefined) return flyPickZ(e, hit.block);
  const cell = !row ? null : hit.plane ? row.cells.find((c) => c.key === cellKey(hit.hex)) ?? null : cellAt(row, hit.hex);
  if (cell) {
    // On touch a place in the air takes two taps (the plane hangs above the ground, so the first tap marks: the line down, the cost, Go); a mouse click, and a tap on the ground, send at once.
    const touch = hit.pointer === 'touch' || hit.pointer === 'pen';
    if (!touch || row.ground || row.surface || (mode.marked && mode.point === cell.key)) return flySend(e, cell);
    mode.point = cell.key; mode.marked = true; flySay(cellWords(flyH(e), cell));
    return refresh();
  }
  if (hit.id && hit.id !== e.id) { select(hit.id); return refresh(); }
  toast(row && !row.ground ? `${shownName(S, e)} can't reach that ${atRow(e, row)}.` : `${shownName(S, e)} can't get there.`);
}
const atRow = (e, row) => (row.surface ? 'at the surface' : row.water ? rowName(flyH(e), row) : `at ${row.ft} ft up`);
// What a screen reader is told when the pick or the marked place changes (the aria-live line).
function flySay(text) { const el = $('fly-live'); if (el.textContent !== text) el.textContent = text; }
// Where the blocks of the column are on the screen now: [{ z, x, top, bottom }] in pixels (heights.js picks among them).
const FOOT = Math.sqrt(3) / 5;            // drawing units a foot (three-build.js UNIT)
function flyBlocksPx(e) {
  const w = gridOf(S.map).toWorld(e.pos), x = w.x / FOOT, y = w.z / FOOT;
  return flyH(e).heights.map((r) => { const a = R.screenPoint(x, y, r.z), b = R.screenPoint(x, y, r.z + 4.8); return a && b ? { z: r.z, x: a.x, top: b.y, bottom: a.y, live: r.cells.length > 0 } : null; }).filter(Boolean);
}
// A press on a block picks it, and a drag along the column moves the pick one block at a time under the finger, with the height lifted clear of the finger and a short
// tick at each block where the device has one. A press anywhere else is not the column's: the map pans and taps as it always does.
const FLY_DRAG = (() => {
  let on = false, last = null, again = null;       // `again`: a press on the block already picked, a tap unless the finger moves (#2180)
  const PICKED_MS = 350;                           // a double tap picks and does not send
  let pickedAt = 0;
  const tip = (x, y, z) => { const el = $('fly-tip'), e = S?.entities[selId], row = e && flyH(e).heights.find((r) => r.z === z); el.hidden = !row; if (row) { el.textContent = rowName(flyH(e), row, true); el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y - 56)}px) translate(-50%, -100%)`; } };
  const pick = (z, x, y) => { if (z === null || z === last) return; last = z; const e = S.entities[selId], was = flyRow(e)?.z; flyPickZ(e, z); if (was !== z) pickedAt = Date.now(); tip(x, y, z); try { navigator.vibrate?.(8); } catch { /* no haptics */ } };
  return {
    down(x, y) { const e = S?.entities[selId]; if (mode.kind !== 'fly' || !e || skipping()) return false; const z = blockAtPoint(flyBlocksPx(e), y, x); if (z === null) return false; on = true; last = null; again = flyRow(e)?.z === z && Date.now() - pickedAt > PICKED_MS ? { x, y } : null; pick(z, x, y); tip(x, y, z); return true; },
    move(x, y) { const e = S?.entities[selId]; if (!on || mode.kind !== 'fly' || !e) return; if (again && Math.hypot(x - again.x, y - again.y) > 8) again = null; pick(blockNearest(flyBlocksPx(e).filter((b) => b.live), y), x, y); if (last !== null) tip(x, y, last); },
    end() { on = false; $('fly-tip').hidden = true; const e = S?.entities[selId], go = !!again; again = null; if (go && mode.kind === 'fly' && e) flyStraight(e); }, cancel() { on = false; again = null; $('fly-tip').hidden = true; },
  };
})();
// The camera when the column opens and closes (fly-swim-control.md, "Camera"): a view steeper than 1.05 rad eases to 0.9 over 0.5 s (at once with reduced motion) and goes
// back when the column closes, unless the player turned or tilted the view meanwhile; and the picture is slid down so the top block is under the aim bar, not off the screen.
let flyWas = false, flyTilt = null, flyNudge = 0;
let easing = 0;       // #2179: a new ease stops the one under way
function easeTilt(d, done) {
  if (!d) return done?.();
  const my = ++easing;
  if (reducedMotion() || TL.pace === 'instant') { R.tilt(d); return done?.(); }
  const t0 = performance.now(); let gone = 0;
  const step = (t) => { if (my !== easing) return; const k = Math.min(1, (t - t0) / 500), want = d * k * k * (3 - 2 * k); R.tilt(want - gone); gone = want; if (k < 1) requestAnimationFrame(step); else done?.(); };
  requestAnimationFrame(step);
}
// #2179: From above. One tap eases to nearly straight down over whoever is looked at, a second goes back to the tilt before (fromabove.js).
let topBack = null, topGoing = null;       // `topGoing`: where an ease of this button is heading, so a second tap on the way is read as from there
function topTap() {
  if (skipping()) return;
  const at = R.cameraAngles().pitch, t = aboveTap(topGoing?.ease === easing ? topGoing.to : at, topBack);
  // #2306: on a phone, the tap that tilts back still brings a hero off the screen or near its edge to the middle. Judged before the button is marked: reading where things are drawn says the tilt as it is (`hextable-tilt`).
  const body = innerWidth <= NARROW_PX && selId ? R.bodyOf(selId) : null, lost = !!body && !inView(body, wellInside(clearMap()));
  topBack = t.back; topPressed(t.to);
  if (selId && (t.up || lost)) R.focus(selId, reducedMotion());
  topGoing = { to: t.to, ease: easing + 1 };
  easeTilt(t.to - at, () => { topGoing = null; });
}
const topPressed = (pitch) => $('cam-top').setAttribute('aria-pressed', String(isAbove(pitch)));
addEventListener('hextable-tilt', (ev) => { if (topGoing?.ease !== easing) topPressed(ev.detail); });
function flyFrame() {
  flyNudge = 0; sizeDock();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const e = S?.entities[selId]; if (mode.kind !== 'fly' || !e) return;
    const px = flyBlocksPx(e); if (!px.length) return;
    flyNudge = frameNudge({ top: px.at(-1).top, margin: pageRect($('hint')).bottom + 10, foot: px[0].bottom, floor: (pageRect($('btn-menu')).top || innerHeight) - 24 });
    sizeDock();
  }));
}
function flyCamera(open) {
  if (!ED.on) R.onDrag = open ? FLY_DRAG : null;
  if (!open) { $('fly-tip').hidden = true; flySay(''); flyNudge = 0; const t = flyTilt; flyTilt = null; if (t && t.turns !== null && R.cameraAngles().turns === t.turns) easeTilt(t.back - R.cameraAngles().pitch); return; }
  const a = R.cameraAngles(), to = pitchFor(a.pitch);
  if (to === null) return flyFrame();
  const own = (flyTilt = { back: a.pitch, turns: null });
  easeTilt(to - a.pitch, () => { own.turns = R.cameraAngles().turns; if (flyTilt === own) flyFrame(); });
}
// The aim bar while the column is open: the stepper (the sure way on a phone), the list of places in words, and Go once a place is marked.
let flyListSig = '';
// #2084 (#2029 item 3): the floor a DM's placing tap lands on (placeaim.js `placeFloor`), from the height the drawing is cut at (as `R.setCeiling` is given it).
const placeFloorNow = () => placeFloor(S?.map.levels, lookZ() ?? (S?.entities[selId] ? ownCut(S.map, S.entities[selId].pos) : Infinity));
function placeStep(dir) {       // ▲ / ▼ while placing: the drawing is cut over the next floor up or down, so the tap lands there (the look `showPlace` uses)
  const f = placeFloorNow(), to = f && (dir > 0 ? f.up : f.down);
  if (!to) return;
  placeLook = { z: to.z + 9, sel: selId, from: S.map.from };
  refresh();
  showFloor(to);
}
// #2428: a floor with none of its cells in the clear part of the map is a black screen: the view goes to its middle.
function showFloor({ ids }) {
  const G = gridOf(S.map), rect = clearMap();
  const floors = S.map.levels.filter((l) => ids.includes(l.id)).map((l) => ({ l, cells: Object.keys(l.tiles ?? {}) })).filter((x) => x.cells.length);
  if (!floors.length || floors.some(({ l, cells }) => cells.some((k) => inView(R.screenOf({ ...G.parse(k), z: l.z + (l.tiles[k].h ?? 0) }), rect)))) return;
  const { l, cells } = floors[0], at = middleOf(S.map, { level: l.id, hexes: cells });
  if (at) R.lookAt({ level: l.id, ...at }, [], rect);
}
function flyBar(e) {
  const open = mode.kind === 'fly' && !!e, step = $('hint-step'), list = $('hint-fly');
  const pf = !open && mode.kind === 'place' && e ? placeFloorNow() : null, placing = !!pf?.many;
  step.hidden = !(open || placing); list.hidden = !open;
  if (placing) {       // #2084: the stepper names the floor while placing
    $('hint-ft').textContent = pf.level.name; $('hint-ft').title = floorName(pf.level);
    $('hint-up').disabled = !pf.up; $('hint-down').disabled = !pf.down;
    $('hint-up').setAttribute('aria-label', 'The floor above'); $('hint-down').setAttribute('aria-label', 'The floor below');
  } else { $('hint-ft').removeAttribute('title'); $('hint-up').setAttribute('aria-label', 'One block higher'); $('hint-down').setAttribute('aria-label', 'One block lower'); }
  if (!open) { flyListSig = ''; return; }
  const H = flyH(e), row = flyRow(e);
  $('hint-ft').textContent = rowName(H, row, true);
  const verb = flyState(S, e).verb ?? 'Fly';
  list.setAttribute('aria-label', `${verb} to a place`);
  $('hint-up').disabled = !stepRow(H, row, 1); $('hint-down').disabled = !stepRow(H, row, -1);
  const places = placeList(gridOf(S.map), e, H, row, name), count = places.filter((pl) => !pl.disabled).length, sig = `${verb}|${e.id}|${row.z}|${places.length}|${places[0]?.text ?? ''}|${places.at(-1)?.text ?? ''}`;
  if (sig !== flyListSig) {
    flyListSig = sig;
    list.replaceChildren(Object.assign(document.createElement('option'), { value: '', textContent: `${verb} to\u2026 (${count})` }), ...places.map((pl) => Object.assign(document.createElement('option'), { value: pl.key, textContent: pl.text, disabled: !!pl.disabled })));
  }
  list.value = mode.marked && mode.point ? mode.point : '';
  flySay(mode.marked && mode.point ? `Marked: ${places.find((pl) => pl.key === mode.point)?.text ?? ''}` : pickedWords(H, row, name));
}
const flyRow = (e) => { if (!columned(S, e)) return null; const H = flyH(e), live = livePick(flyPick, S, e, H); if (flyPick?.id === e.id && !live) flyPick = null; return rowOf(H, live); };

const SCORE_EVENTS = ['scoresRolled', 'scoreRerolled'];
const soloRecall = (types, limit = 200) => [...olderTl.filter((e) => types.includes(e.type)), ...recall(S, { types, limit })].slice(-limit);       // the whole solo timeline, the late-read part first
let popSel = null;       // the selection the pop-outs were last told of
let T = null, S = null, selId = null, mode = MOVE, aiTimer = null, aiDue = false, toastTimer = null, aiSent = null;      // aiDue: the next step of the monsters is scheduled and not yet sent (#1873)
// #1848: the size of text and panels and the edge margin are put on the page before anything on it is measured. What is measured here is in page pixels (innerWidth, rectangles through pageRect, clientX).
const UI = initUiScale(prefs);
let themeId = THEMES[prefs.get('hextable.theme')] ? prefs.get('hextable.theme') : 'classic';
let seeded = false;      // whether the log has been given the table's recent history yet
let olderTl = [];         // solo: a timeline that was read after its deadline (T196): shown in front of the live one, never put in the state (undo counts its entries)
let chron = [];          // the DM's chronicle when playing online; solo reads it from the local state

function applyTheme() {
  for (const [k, v] of Object.entries(THEMES[themeId].ui)) document.documentElement.style.setProperty(k, v);
}
applyTheme();
const R = createRenderer(rendererKind(location.search, prefs.get('hextable.renderer')), $('gl'), $('labels'), THEMES[themeId]);      // 'three' (the 3D view; the only one that draws) or 'none' (?renderer=none): renderer.js

// The timeline (docs/specs/renderer.md, decisions 2 and 3): the events of an update play as beats, one after another. The log
// line and the floating text of an event come on its beat, the picture is brought to what the beats have shown, and in `wait`
// the player's controls skip instead of acting until the beats are done. The pace is this device's own preference
// (`hextable.pace`: 'wait', 'flow' or 'instant'; unset follows the table, then reduced motion), read only through pace().
// The table setting `pace` (state.settings.pace) is read too once the engine has it; a player may only make it quicker.
const turnAlertOn = () => prefs.get('hextable.turnAlert') !== false;       // #1806: the page title marks, and a phone buzzes, when the turn is this viewer's (Settings, default on)
const turnSoundOn = () => prefs.get('hextable.turnSound') === true;        // and a short tone (Settings, default off)
const followTurn = () => prefs.get('hextable.followTurn') !== false;      // #1802: the DM's camera follows whose turn it is (Settings, default on)
const reducedMotion = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
const pace = () => paceFor({ table: S?.settings?.pace, mine: prefs.get('hextable.pace'), reduced: reducedMotion() });
let hurry = false;          // #1860 (pace.js): a skip pressed while a foe's turn plays shows the rest of the run of foe turns at once, until a hero's turn or the end of the fight. #1886: false, true, or 'held' (a question waits: nothing is hurried, and the hurry goes on once it is answered)
let dicing = null;          // #1870: the state of the update whose dice are flying now (set in `received`), else null
let tookBack = false, snapping = false, floatRun = { id: 0, n: 0 }; const floatFree = new Map();      // snapping: the update being pushed is shown at once (R4: the renderer then animates nothing)
const played = [];          // the last beats played on this device with their times, for tests: window.hextable.played
const LASTSEEN = newLastSeen(), lastSeen = (st, ev, o) => lastSeen_(LASTSEEN, st, ev, o);
// Only the renderer knows the figure that is drawn: it is asked by a page event, answered at once (or not at all).
const attackTimes = (ev, state) => { const detail = { ev, state, times: null }; window.dispatchEvent(new CustomEvent('hextable-attack-times', { detail })); return detail.times; };
const TL = createTimeline({
  clock: () => performance.now() / 1000,
  pace: pace(),
  gridOf: (st) => gridOf(st?.map),
  timesOf: (ev, st) => (reducedMotion() ? null : attackTimes(ev, st)),       // #2245: a model pack's hit times; with reduced motion nothing waits for one
  onBeat: (ev, ctx) => beat(ev, ctx),
  onShow: (state, events, land, spans) => {
    if (!S) return;
    const shown = shownState(state);
    R.setState(shown, events, { land, spans, instant: TL.pace === 'instant' || snapping, lastSeen: lastSeen(shown, events, { dm: isDM() }) });      // #1961: markers where creatures that left the party's view were last seen: built only from the states shown (lastseen.js); the DM and a solo table have none
    // A new place or a module begun: the party is looked at once the picture has it (the beat comes before, when the new heroes have no figure yet), never a bare dark map (#1728).
    if (events?.some((ev) => ev.type === 'map' || ev.type === 'begun')) firstLook(shown);
    // #2268: on a phone, a monster's walk in its own turn ends with the monster in the middle of the free screen (`walkedFoe`).
    else if (innerWidth <= NARROW_PX && (!isDM() || followTurn()) && walkedFoe(shown, events)) bringIn(walkedFoe(shown, events));
    // #2253 (T484): the selected creature's walk is looked at where it ends, once the picture has it. Once, here: a view moved since is left alone. A turn's look that came after the walk stands.
    else if (events?.findLastIndex((ev) => ev.type === 'moved' && ev.id === selId) > events?.findLastIndex((ev) => ev.type === 'commandedTurn' || ((ev.type === 'turn' || ev.type === 'encounterStart') && (!isDM() || followTurn())))) { const me = S.entities[selId]; if (!(innerWidth <= NARROW_PX && R.frame([selId], clearMap(), { walk: me && flyState(S, me).has ? 'centre' : true }))) R.focus(selId); }       // #2306: a phone moves only if it must, and leaves a finger and a pan alone; a flyer or swimmer it does move to is centred
    // #2247: the hero this player has selected, put somewhere by the DM (Move...), is looked at once the picture has it there (at the beat the figure still stands where it was).
    else if ((T.solo || !isDM()) && events?.some((ev) => ev.type === 'placed' && ev.id === selId && !ev.quiet) && S.entities[selId] && mine(S.entities[selId])) R.focus(selId);
  },
  // The first look at a table is at the player's hero; a player with none yet (they have still to pick) is shown the party, never the bare map's middle (#1737).
  onDone: (u) => { if (S && u.meta.first) lookWhenDrawn(selId || partyFocus(S)); },
  onIdle: (skipped) => { if (skipped) window.dispatchEvent(new CustomEvent('hextable-unwait')); R.settle(); idled(); },        // whatever the renderer is still easing (a door, a fall) is brought to its end state
});
setInterval(() => TL.tick(), 33);
// A player who goes quiet becomes lost in the DM's tracker with no message to say so (linkquality.js, seenState): look now and then.
// #2272: the same look asks the DM about a hero whose player asked to step away, or whose link has been lost a while in a fight (tracker.js `asideWatch`). The card only offers: a tap sends the action.
let linkKey = '', asideAsk = null;
const AS = asideWatch();
function lookLinks() {
  const dm = !!S && !!T && !T.solo && isDM(), off = dm && isOffline();
  if (off) AS.pause();      // #2276: the DM's own link is down: what is held of the players' is old, and nobody is "back" for the DM coming back
  const now = dm && !off ? AS.see(S, { link: linkOf, ms: T.linkCfg?.asideMs }) : null;
  asideAsk = now;
  $('aside-card').hidden = !now;
  if (now && $('aside-text').textContent !== now.text) $('aside-text').textContent = now.text;
  if (now) $('aside-yes').textContent = now.yes;
  if (!dm) return;
  const key = Object.values(S.entities).map((e) => linkOf(e)?.state ?? '').join() + [...AS.lost].join();
  if (key !== linkKey) { linkKey = key; tracker.render(); }
}
setInterval(lookLinks, 1000);
$('aside-yes').onclick = () => { if (asideAsk && act({ type: asideAsk.send, actor: asideAsk.id })) $('aside-card').hidden = true; };
$('aside-no').onclick = () => { AS.dismiss(asideAsk?.id); lookLinks(); };
document.addEventListener('visibilitychange', () => { if (!document.hidden) DW.shed(); });      // a tab that was hidden shows everything at once on its return, the dice it owes too (#2029 item 7)
// A tap on a control or the map, while beats play in `wait`, skips them instead of acting.
// #1860: a skip during a foe's turn hurries the foes' turns that follow. #1870: also during the dice of a foe's attack: they end, and the hurry starts. `dicing` is the state of the update whose dice
// fly, and that is the one that says whose turn it is: `S` is the state BEFORE that update (onUpdate has not run for it yet), so it can still be the previous turn. With no dice in the air `S` is current.
// #1873: a press between two steps hurries too: the step that waits for its pause is sent after the short one.
const skipRun = () => { const was = hurry; hurry = skipHurries(S, dicing); DICE.skip(); const r = TL.skip(); if (hurrying(hurry) && !hurrying(was) && aiDue) autoStep(); syncPlaying(); return r; };
const skipping = () => TL.pace === 'wait' && TL.busy() && skipRun();
// #1784: a tap or button that only skipped the beats, or that the engine refuses because a question waits, says so: the question is drawn at once (the beats are finished) and the words are told.
const askedWords = () => (S ? questionWords(S, isDM()) : '');
const skippedBy = () => { if (!skipping()) return false; const w = askedWords(); if (w) toast(w, true, 3200); return true; };
// #1820 (playtest ana21): a tap on the map while beats play says what is playing ("Playing Odessa's turn. Tap again to skip.") and the next tap, within MOVE_ASK_MS, skips them; it used to skip with nothing said, and the
// player saw no outcome. A question that waits is told at once, as before (`skippedBy`). A button or an action sent while beats play still skips on the first tap (renderer.md, Decision 3).
let playingSaid = 0;
function tapSkips() {
  if (!(TL.pace === 'wait' && TL.busy())) { playingSaid = 0; return false; }
  if (askedWords() || Date.now() - playingSaid < MOVE_ASK_MS) { playingSaid = 0; return skippedBy(); }
  playingSaid = Date.now();
  const who = whoseTurn(S);
  toast(playingTapWords(who && !who.unseen ? who.name : ''), true, 3200);
  return true;
}
// #1860: at `flow` the "…" skip is offered while a foe's turn plays. #1870: a foe's dice in the air offer it at every pace (the timeline is not busy then, and at `instant` it never is); a hero's own dice do not.
// #1873: on the screen that plays the monsters it is offered for the whole run of foe turns, moving or not (pace.js `skipOffered`: one answer for the button, Escape and the waiting note).
const skipShown = () => !!S && skipOffered({ S, pace: TL.pace, busy: TL.busy(), dicing, hurry, sends: autoSends(autoNow()) });
// #1907: a long run of monsters' turns the DM has not skipped: one line, once on this device, says where to make them quicker (pace.js `createRunWatch`).
const runWatch = createRunWatch();
let runTipSaid = false;
const runTip = () => {
  if (!S || !T) return;
  const t = $('toast'), yields = tipYields(S, (id) => { const el = $(id); return !!el && !el.hidden; });
  if (yields && !t.hidden && t.textContent === RUN_TIP) t.hidden = true;       // #2453
  if (yields) return;
  if (!runWatch.see({ S, dm: isDM(), sends: !!autoSends(autoNow()), hurry: !!hurry }) || runTipSaid) return;
  runTipSaid = true;      // once a visit, whatever storage says
  if (prefs.get(RUN_TIP_PREF) === true) return;
  prefs.set(RUN_TIP_PREF, true);
  toast(RUN_TIP, true, 9000);
};
setInterval(runTip, 1000);      // a long beat between two updates is still counted
const syncPlaying = () => { runTip(); const on = TL.pace === 'wait' && TL.busy(), offered = skipShown(); $('pace-wait').hidden = !offered; document.body.classList.toggle('playing', on); WAIT.playing(offered, hurrying(hurry)); };
$('pace-wait').onclick = () => skipRun();
// What is told while something else has the turn (waiting.js): whose turn plays and how to skip it, a long turn's timer, a foe's health word.
const WAIT = initWaiting({ state: () => S, isDM: () => isDM(), plays: (e) => plays(e), skip: () => skipRun(), sheet: () => openTurnSheet({ cancel: true }), mine: (e) => !T?.readOnly && mine(e), back: (id) => act({ type: 'stepBack', actor: id }), note: $('hp-note'), said: () => noteSaid(), dmAway: () => !isDM() && !!T?.dmAway, prefs });

let LLS = LL.create(), llShown = '', llTimer = 0, llEntry = null;      // the last-thing line's record (lastline.js; wired below, by the log)
const isDM = () => T?.you?.role === 'dm';
// Whose creature it is: its own player's, or for a companion its master's player (the rules' own ownerOf, companions.md Decision 1).
// A foe the party's caster holds by a Dominate spell is theirs on the turn commanded (#1703): actionpanel.js `playsIt` reads the mark the view gives it.
const mine = (e) => !!e && (isDM() || playsIt(S, e, T.you.userId));
// #1809: at a hosted table a hero (or a companion) another person plays is not the DM's own, though the DM may act for it by choosing it on purpose. Solo has no other player.
const playedByOther = (e) => { const o = isDM() && !T?.solo && e ? ownerOf(S, e) : null; return !!o && o !== T.you.userId; };
const playerName = (e) => { const o = e ? ownerOf(S, e) : null; return (o && (T?.lobby?.members ?? []).find((m) => m.id === o)?.name) || e?.ownerName || S?.entities[e?.bond?.to]?.ownerName || ''; };
// A creature's name in the log. One that has left the state (a companion that vanished) is still called what it was, by the name seen last.
const known = new Map();
// The state as the screen draws it: a companion's name reads as its master's ("Brenna's wolf", tracker.js shownName). The renderer's pawn
// labels and the reaction question take the name from the creature, so they are given a copy with those names put in. Only a bonded creature
// whose shown name differs is copied; the rest of the state is the same object.
function shownState(st) {
  if (!st) return st;
  st = { ...st, barRule: barRuleNow(st) };      // what the health bars over creatures show (three-build.js barFor): the renderer reads it from here
  let ents = null;
  for (const e of Object.values(st.entities ?? {})) {
    if (!e.bond) continue;
    const nm = shownName(st, e);
    if (nm !== e.name) (ents ??= { ...st.entities })[e.id] = { ...e, name: nm };
  }
  return ents ? { ...st, entities: ents } : st;
}
// The health bars (docs/specs/one-token-menu.md, Decision 7a): this device's preference, the table's rule for foes, and whether this is the DM.
const BAR_PREFS = ['always', 'fight', 'never'];
const barRuleNow = (st) => ({ dm: isDM(), pref: BAR_PREFS.includes(prefs.get('hextable.bars')) ? prefs.get('hextable.bars') : 'always', foeHealth: st?.settings?.foeHealth === 'hidden' ? 'hidden' : 'rough' });
// What a summoned creature is: its name without its master's ("Giant Wasp"), else its template's.
const summonedName = (st, e) => {
  const m = st.entities[e?.bond?.to];
  const base = (m && e.name.startsWith(`${m.name}'s `) ? e.name.slice(m.name.length + 3) : e?.name ?? '').replace(/ \d+$/, '');
  const t = MONSTERS[e?.tpl]?.name ?? (typeof CONTENT.summons[e?.tpl]?.name === 'string' ? CONTENT.summons[e.tpl].name : null);
  return base || t || 'creature';
};
const name = (id) => (S.entities[id] ? shownName(S, S.entities[id]) : known.get(id) ?? S.away?.[id]?.record?.name ?? 'Someone');

const questionUp = () => { if (!S || !answersAsk()) return false; const q = isDM() ? S.pending : S.prompt; return !!q && !q.waiting; };       // #1837: the card of a reaction question is up for this viewer (reactionprompt.js draws it)
const answersAsk = () => !isDM() || !!T?.solo;       // #1824: the viewer a reaction question waits for: a player, or the one at a solo table (the DM at a shared table may answer, but is not waited for)
let rpInset = 0;       // #1824: the height of the reaction card, so the map's middle is the clear part above it (sizeDock)
function toast(msg, info = false, ms = info ? 1600 : 3200) {
  if (answersAsk() && (($('rp') && !$('rp').hidden) || ($('di') && !$('di').hidden && !$('di').classList.contains('di-folded'))) && msg !== askedWords()) return;       // #1824: a question waits for this player: its card is the one thing said (a refusal of the answer shows in the card); the one line that says a question waits (#1784) is the exception
  const el = $('toast');
  el.textContent = msg; el.classList.toggle('info', info); el.hidden = false;
  el.onclick = null; el.classList.remove('di-tap');       // #2244: only the own-dice message is tapped (diceOffer)
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (el.hidden = true), ms);
  toastClear(); setTimeout(toastClear, 400);       // #1902: the menu may still be sliding open
}
// #1902: while "Pick who you play" is open a toast stands clear of its title and buttons: above the box (its foot 8 px over the box's top), or under it where there is no room above. A toast that does not reach the box
// (a menu in a column at the side) stays where it is. Measured in page pixels and given to the toast in its own, as `inRoot` says (it is a zoomed root at Large and TV).
function toastClear() {
  const el = $('toast'), box = $('menu-pick');
  if (!el || el.hidden) return;
  toastStrip(el);
  if (el.classList.contains('clear-pick') || el.classList.contains('clear-pick-below')) el.classList.remove('clear-pick', 'clear-pick-below');       // #1915: no write when there is nothing to take off (it rewrote the class attribute: one toast looked like two)
  if (!document.body.classList.contains('drawer-open') || box.hidden || !box.getClientRects().length) return;
  const t = pageRect(el), b = pageRect(box);
  if (!(t.left < b.right && t.right > b.left)) return;
  const k = currentK(), room = b.top - 8 - Math.max(8, edgeNow().t) >= t.height;
  el.style.setProperty('--pick-gap', `${inRoot(room ? innerHeight - b.top + 8 : b.bottom + 8, k)}px`);
  el.classList.add(room ? 'clear-pick' : 'clear-pick-below');
}
// #2142: the foot of the toast is 6 px over the highest thing that stands at the foot of the screen: the die, the lines over it, the join bar, a reaction card.
function toastStrip(el) {
  const tops = ['btn-menu', 'turn-end', 'chips', 'hp-note', 'wait-note', 'wait-why', 'lastline', 'join', 'rp', 'ap-ask'].map((id) => $(id)).filter((x) => x && !x.hidden && x.getClientRects().length)
    .map((x) => pageRect(x)).filter((r) => r.height && r.top > innerHeight / 2).map((r) => r.top);       // one in the top half (a phone on its side) is no part of the foot
  if (tops.length) el.style.setProperty('--toast-bottom', `${Math.round(inRoot(innerHeight - Math.min(...tops) + 6, currentK()))}px`); else el.style.removeProperty('--toast-bottom');
}
let foldSheet = () => {};      // as `foldMenu`, but the menu remembers where it was: the die returns to it
let columnsNow = () => true;      // set once the menu exists: whether the menu stands beside the map (a wide screen, a phone on its side) and not over it
// #2049 (dress rehearsal KT50, finding 5): an aimed spell armed from the sheet on a phone, whose choices (the slot, the pick) already have an answer, has no need of the sheet over the map it asks to be tapped: it folds, and the die brings it back (drawer.js `fold`).
function foldedAim() {
  if (!S || mode.kind !== 'spell' || columnsNow() || !S.entities[selId] || !SPELLS[mode.id]) return false;
  if (lampStep(SPELLS[mode.id])) return true;       // #2295: the lights are tapped on the map; the form starts answered (lights), and the die brings the sheet back
  const c = choicesFor();
  const sp = aimOf();
  return !!c && foldAnswered({ groups: c.groups, aimed: !!sp.area && !unaimed(sp), columns: false });       // an area is aimed by a tap on the map, which the sheet covers; a creature is chosen as well from its list and the sheet's choices are in reach of the hint bar
}
let foldMenu = () => {};      // set once the menu exists: an armed action is aimed on the map, so the menu folds away (one overlay at a time)
// #1244: a tap on a foe attacks on its tap-er's own turn (`tapsFoes`), a foe being one the tap may attack (`tapsAt`). The hint bar says which attack the tap makes (`tapNow`).
const tapsFoes = (e) => {
  const drives = !isDM() || T.solo || ownerOf(S, e) === T.you.userId || e?.kind !== 'pc';       // #1227: the DM drives only what the DM plays
  return !!(e && mine(e) && drives && S.encounter && current(S) === e.id);
};
const tapsAt = (e, f) => !!f && f.id !== e.id && hostile(f, e) && !f.dead && !f.melded && !e.bond?.noAttack;
// #1910: the strike beside an armed cantrip, read afresh from what the creature holds (hints.js `strikeFollows`); null when the foe or the weapon is gone. The mode keeps what it found, so a tap sends what the chip says.
function liveStrike(e) {
  const k = mode.kind === 'spell' ? mode.strike : null, f = k && S.entities[k.foe];
  if (!f || !e || !e.pos || !f.pos) return null;
  const now = strikeFollows(k, tapPlan(S, e, gap(S, e.pos, f.pos) * FT, f).weapon);
  if (now) mode.strike = now;
  return now;
}
const stoodOut = new Map();       // #2051: hero id -> { enc, text }: the engine's words for why the DM's Bring them in left it out of the running fight
// The line for a hero of this screen's who stands outside the fight it was refused entry to (why, and to walk in): while the fight is the same one and the hero is not in it.
function outsideHint(e) {
  const o = e && stoodOut.get(e.id);
  if (!o) return '';
  if (!S.encounter || S.encounter.id !== o.enc || inFight(S, e.id) || !up(e)) { stoodOut.delete(e.id); return ''; }
  return o.text;
}
const tapMemos = {};       // #2080: the suggestion's own walk memos (armedtap.js `memoFor`), apart from the armed walk's `walkMemo`
// #2080: the attack a tap on `foe` would rather make than a ranged one at Disadvantage (armedtap.js `meleeInstead`): { id, walk? } or null. A granted attack (Flurry of Blows) is left as picked.
function meleeOver(e, foe, d, id) {
  const pick = (e.attacks ?? []).find((a) => a.id === id);
  if (!pick || pick.type !== 'ranged' || granted(S, e)) return null;
  const melee = e.attacks.filter((a) => a.type === 'melee' && a.time !== 'bonus' && !spareStrike(e, a) && !attackRefusal(S, e, a, true))
    .map((a) => ({ a, v: attackScore(S, e, a, d, foe).value })).sort((x, y) => y.v - x.v).map((x) => x.a);
  return meleeInstead(pick, {
    melee,
    disadvantaged: (a, from) => {       // a melee attack whose roll cannot be judged is not offered
      try {
        const at = from ? { ...S, entities: { ...S.entities, [e.id]: { ...e, pos: { ...from } } } } : S, me = at.entities[e.id];
        return attackRollMode(at, me, foe, imbued(at, me, a)).mode === 'dis';
      } catch { return a.type !== 'ranged'; }
    },
    inReach: (a) => { try { return targetsFor(S, e, { attack: a.id }).includes(foe.id); } catch { return false; } },
    walkTo: (a) => {
      if (!walkOk(e)) return null;
      const memo = memoFor(tapMemos, stamp, `${e.id}|${a.id}`, newWalkMemo, WALK_TRIES);
      if (!memo) return null;
      memo.until = performance.now() + walkBudgetMs(300, memo.retries);
      const plan = walkPlan(e, foe.id, { id: a.id }, memo);
      return plan.ok && !tapAsk(S, e, plan.hex, () => memo.opts) ? plan : null;
    },
  });
}
// What a tap on a foe does on its tap-er's own turn: attack with whatever reaches. The map's tap, and (#2249) the DM's button beside a foe it has selected: `button` marks the question as the button's own.
const formAction = (e, tapped) => {       // a monster's form: the first of its attacks that reaches, from what a Multiattack left if it did
  const b = S.encounter.budget;
  return e.actions.map(actionProfile).filter((p) => p.roll && p.roll !== 'save' && p.aim === 'creature' && !actionSpent(e, p) && (!b.attacks || fromPool(b, p.id)) && targetsFor(S, e, { action: p.id }).includes(tapped.id))[0];
};
function tapFoe(e, tapped, pointer, asked, button = false) {
  const d = gap(S, e.pos, tapped.pos) * FT;
  if (e.actions) {             // a monster: the first of its attacks that reaches, from what a Multiattack left if it did
    const x = formAction(e, tapped);
    if (x) return act({ type: 'act', actor: e.id, action: x.id, target: tapped.id });
    return toast(`${tapped.name} is ${d} ft away. Move closer, or pick an action.`);
  }
  const open = openTap(tapPlan(S, e, d, tapped), (it, c) => tapNo(e, tapped, d, it, c));       // #2339: nothing is armed or asked that the engine will refuse
  { const pl = open.plan;       // #1388, #2202: where an attack cantrip does more than the weapon: arm the cantrip, the strike one tap away in the hint bar
    if (pl.cantrip && pl.weapon) {
      toast(`${pl.cantrip.name} is ready. Tap the die to cast it, or tap ${pl.weapon.name} in the bar to strike.`, true, 4200);
      return setMode({ kind: 'spell', id: pl.cantrip.id, aim: null, keep: false, picked: [tapped.id], strike: { foe: tapped.id, attack: pl.weapon.id, name: pl.weapon.name } });
    } }
  let a = tapAttack(S, e, d, null, tapped);      // a granted attack (Flurry of Blows) first, then one the Attack action allows, then the first that reaches
  const over = a ? meleeOver(e, tapped, d, a) : null;       // #2080: not a ranged attack at Disadvantage while a melee one reaches or can be walked to
  if (over) a = over.id;
  if (a) {
    // #1812 (item 7): nothing is armed, so the tap is a guess at what was meant. Not within half a second of the menu opening or closing (the tap that shut it may have been this one's twin); on a touch screen the
    // first tap says which attack at whom and the same foe tapped again within MOVE_ASK_MS sends it (a mouse, whose click is deliberate, sends at once).
    if (performance.now() - D.changedAt < DRAWER_QUIET_MS) return toast(TAP_WORDS.menuShut, true, 1200);       // #1820: said, not silent
    const no = over?.walk || S.pending || S.prompt ? '' : dry({ type: 'attack', actor: e.id, target: tapped.id, attack: a });
    if (no) { queueMicrotask(refresh); return toast(no, false, 4500); }       // #2339: said on the first tap, not after "tap again"
    if (over?.walk) { setMode({ kind: 'attack', id: over.id }); walkTap(e, tapped, null); return; }       // #2080: the melee attack armed, the walk lit: the tap again walks
    const touch = (pointer === 'touch' || pointer === 'pen') && !S.pending && !S.prompt, k = `foe:${tapped.id}`;       // while a question waits nothing is asked: the table answers that the question comes first
    if (touch) {
      if (!(asked && asked.id === e.id && asked.k === k && asked.a === a && askStands(asked, S))) {       // #2109: no clock: it stands until something it was about changes, or a tap elsewhere
        const note = [coverOnly(e, [tapped.id], 'attack').get(tapped.id), closeOf(e, [tapped.id], 'attack', a)].filter(Boolean).join(', ');       // #2355: what the roll is up against is said before the tap that rolls; #2449: and the foe beside
        const say = `${e.attacks.find((x) => x.id === a)?.name ?? 'Attack'} at ${name(tapped.id)}${note ? ` (${note})` : ''}: tap again to attack`;
        moveAsk = { id: e.id, k, a, foe: tapped.id, stamp: askStamp(S, e.id, tapped.id), at: Date.now(), say, button }; refresh();
        // #2428: the hint bar says it; a toast too only where no bar does (said once).
        if ($('hint').hidden || !$('hint-text').textContent.includes(say)) return toast(say, true, 4500);
        $('toast').hidden = true; return;
      }
      liftAsk(); queueMicrotask(refresh);       // #2339: answered: the bar stops asking, whatever the table says
    }
    return act({ type: 'attack', actor: e.id, target: tapped.id, attack: a });
  }
  if (open.why && !open.plan.cantrip) return toast(open.why, false, 4500);       // #2339
  { const c = open.plan.cantrip; if (c) return setMode({ kind: 'spell', id: c.id, aim: null, keep: false, picked: [tapped.id] }); }       // #1244: nothing in hand reaches but an attack cantrip does: the tap chooses the foe, the die casts
  return toast(`${tapped.name} is ${d} ft away. Move closer, or pick a spell.`);
}
// #2249: the DM's tap on a foe selects it (#1227), also on the turn of a hero no connected player plays, so the tap meant as an attack made none. The hint bar then says whose turn it is and offers that attack on a button:
// what the hero's own player's tap would do (`tapFoe`), greyed with the reason where it cannot be done. After a first press that asked (a touch screen) the hero is selected and the button still stands.
let dmStrikeShown = false;
function dmOffer() {
  if (!S?.encounter || S.encounter.between || !T || !isDM() || T.readOnly || ED.on || mode !== MOVE) return null;
  const e = S.entities[current(S)], f = e && S.entities[moveAsk?.button && selId === e.id ? moveAsk.foe : selId];
  // #2249: a hero nobody at the table plays (a solo player's own heroes are tapped as ever); #2418: any other creature the DM runs by hand (a foe with auto-play off).
  const runs = !!e && (e.kind === 'pc' && e.side === 'party' ? !T.solo && !(playedByOther(e) && playerHere(e.id)) : turnMine(S, turnWho()));
  if (!runs || !e.pos || !up(e) || !f?.pos || !tapsAt(e, f) || !ofThisFight(S, f.id)) return null;
  const d = gap(S, e.pos, f.pos) * FT, far = `${name(f.id)} is ${d} ft away. Move closer, or pick ${e.actions ? 'an action' : 'a spell'}.`, out = { e, f, attack: '', walk: null, why: '' };
  if (e.actions) { const x = formAction(e, f); return x ? { ...out, attack: e.actions.find((a) => a.id === x.id)?.name ?? 'Attack', why: dry({ type: 'act', actor: e.id, action: x.id, target: f.id }) } : { ...out, why: far }; }
  const pl = tapPlan(S, e, d, f);
  if (pl.cantrip && pl.weapon) return { ...out, attack: pl.cantrip.name, arms: true };
  let a = tapAttack(S, e, d, null, f);
  const over = a ? meleeOver(e, f, d, a) : null;
  if (over) a = over.id;
  if (!a) return pl.cantrip ? { ...out, attack: pl.cantrip.name, arms: true } : { ...out, why: far };
  const walk = over?.walk ? Math.round(over.walk.cost) : null;
  return { ...out, attack: e.attacks.find((x) => x.id === a)?.name ?? 'Attack', walk, why: walk === null ? dry({ type: 'attack', actor: e.id, target: f.id, attack: a }) : '' };
}
function dmStrike() {
  const o = dmOffer(); if (!o || o.why || skipping()) return;
  const asked = moveAsk?.button ? moveAsk : null;
  liftAsk(); moveAsk = null; select(o.e.id);
  tapFoe(o.e, o.f, fingerNow() ? 'touch' : 'mouse', asked, true);
  refresh();
}
let tapNow = null, tapOver = null, tapUi = false;       // the foe and attack cantrip the hint bar offers; the foe the pointer is over
let strikeAsk = null;      // #2332: the strike button's question (armedtap.js `strikePress`): any other tap, another aim or selection, or Esc puts it away
// What the strike button would do now: beside an armed cantrip (`sk`), else beside the cantrip the tap hint names. { id, foe, attack, weapon } or null.
function strikeWant(e, sk = liveStrike(e)) {
  if (sk) return !S.pending && !S.prompt && dry({ type: 'attack', actor: e.id, target: sk.foe, attack: sk.attack }) ? null : { id: e.id, foe: sk.foe, attack: sk.attack, weapon: sk.name };       // #2339: no button the engine would refuse
  return tapNow && e ? { id: e.id, foe: tapNow.foe, attack: tapNow.strike, weapon: tapNow.words } : null;
}
// A press on it: true where nothing is to be sent. A finger's first press only asks.
function strikeAsks(e) {
  const want = strikeWant(e); if (!want || skipping() || !S.entities[want.foe]) return true;
  const press = strikePress(strikeAsk, want, S, fingerNow()); strikeAsk = press.ask;
  if (!press.send) refresh();
  return !press.send;
}
// #2339: the engine's refusal of what a tap on `foe` would do, on a copy of the state this screen holds ('' if it would go through, or a question waits): a wall the viewer was not sent is not in it.
function tapNo(e, foe, d, it, cantrip) {
  if (S.pending || S.prompt) return '';
  if (cantrip) return dry({ type: 'cast', actor: e.id, spell: it.id, target: foe.id });
  const over = meleeOver(e, foe, d, it.id);       // #2080: a walk to a melee strike is its own offer
  return over?.walk ? '' : dry({ type: 'attack', actor: e.id, target: foe.id, attack: over?.id ?? it.id });
}
function tapHint(e) {
  tapNow = null;
  if (!e || e.actions || !tapsFoes(e) || !up(e) || mode !== MOVE || T.readOnly || S.prompt || S.pending) return '';       // #2290: no tap hint while the table waits for an answer
  const rows = [];
  for (const f of Object.values(S.entities)) {
    if (!tapsAt(e, f) || !ofThisFight(S, f.id)) continue;       // #2108: not a creature that stands apart from the fight
    const d = gap(S, e.pos, f.pos) * FT, said = tapPlan(S, e, d, f);
    const plan = said.weapon && reloadRefusal(S, e, e.attacks.find((a) => a.id === said.weapon.id)) ? { ...said, weapon: null } : said;      // an unloaded Sling is not promised (#2089)
    if (!plan.weapon && !plan.cantrip) continue;
    rows.push({ f, d, plan });
  }
  let best = null;       // #2339: the foe pointed at, else the nearest, that the engine would take an attack on
  for (const r of rows.sort((a, b) => (b.f.id === tapOver) - (a.f.id === tapOver) || a.d - b.d)) {
    const { plan } = openTap(r.plan, (it, c) => tapNo(e, r.f, r.d, it, c));
    if (plan.weapon || plan.cantrip) { best = { ...r, plan }; break; }
  }
  if (!best) return '';
  const left = best.plan.weapon ? leftWords(S, e, best.plan.weapon.id) : '', more = left ? `${left}. ` : '';       // #2161
  if (best.plan.weapon && best.plan.cantrip) tapNow = { foe: best.f.id, strike: best.plan.weapon.id, words: best.plan.weapon.name };       // #2202: the cantrip is named first; the weapon beside it
  const over = !best.plan.cantrip && best.plan.weapon && meleeOver(e, best.f, best.d, best.plan.weapon.id);       // #2080
  if (!over) return more + tapWords(best.plan, name(best.f.id));
  const a = e.attacks.find((x) => x.id === over.id), w = imbuedAttack(S, e, a);
  const words = tapWords({ ...best.plan, weapon: { id: a.id, name: a.name, bonus: w.bonus ?? 0, damage: w.damage } }, name(best.f.id));
  return more + (over.walk ? words.replace(': ', `: walk ${Math.round(over.walk.cost)} ft, then `) : words);
}
// #2109: the first-steps lines of a solo game (firststeps.js), a line of the hint bar with its own Hide tips.
const FS = createFirstSteps({ prefs });
function stepNow(step) {
  const me = S.entities[selId]?.side === 'party' ? S.entities[selId] : Object.values(S.entities).find((x) => x.side === 'party' && x.pos), valley = /^valley/.test(String(S.map?.id ?? ''));
  const foe = step === 'meet' || step === 'after' ? foeToMeet(S, me, (a, b) => gap(S, a, b)) : null;
  return stepWords(step, { way: foe ? wayWords(R.screenOf(me.pos), R.screenOf(foe.pos)) : '', ruins: foe?.tpl === 'skeleton', foes: valley ? !!foe : null, auto: S.settings?.autoEngage !== false });
}
function firstTip(words) {
  let el = $('first-tip');
  if (!el) {
    if (!words) return;
    el = Object.assign(document.createElement('span'), { id: 'first-tip' }); el.append(document.createElement('span'), Object.assign(document.createElement('button'), { type: 'button', id: 'tips-hide', textContent: 'Hide tips' }));
    $('hint').append(el); $('tips-hide').onclick = () => { FS.hide(); $('set-tips').checked = false; refresh(); };
  }
  el.hidden = !words; if (words && el.firstChild.textContent !== words) el.firstChild.textContent = words;
}
// #1846: a spell armed from the sheet that folded it (nothing to choose) gives it back on Cancel, open at the group it came from. `sheetBeforeAim` is set by that fold and forgotten when the aim ends or the menu is shut again (the person put it away).
let sheetBeforeAim = false;
function cancelAim() { const back = sheetBeforeAim; setMode(MOVE); if (back && S && !D.isOpen) D.open('sheet'); }
// #2413: a DM tool that asks for a tap on the map puts the atlas away first, so its hint is read; the atlas is back when the tool is done.
let atlasAway = null;      // { place, table }: what the atlas was put away over
const atlasTapMode = (m) => m.kind === 'spawn' || m.kind === 'place' || m.kind === 'encounter' || m.kind === 'follow';
function atlasPutAway() { if (isDM() && AT.isOpen()) { atlasAway = { place: S?.place, table: T }; AT.close(); } }
function atlasBack() {
  if (!atlasAway || atlasTapMode(mode) || ED.on || WT.picking() || OS.picking()) return;
  const was = atlasAway; atlasAway = null;
  if (S && T === was.table && S.place === was.place && !S.encounter && !AT.isOpen()) AT.open({ keepMenu: D.isOpen });
}
let modeSeq = 0;       // #1856: counts the player's choices of aim (setMode), so a walk's re-arming knows the aim was changed meanwhile
function setMode(m) { if (atlasTapMode(m)) atlasPutAway(); modeSeq++; friendAsk = null; strikeAsk = null; const was = mode === MOVE && D.isOpen && D.tab === 'sheet'; if (m === MOVE) sheetBeforeAim = false; mode = m; if (m !== MOVE) { const answered = foldedAim(); if (answered || !choicesFor()) { if (answered) foldSheet(); else foldMenu(); if (was && m.kind === 'spell') sheetBeforeAim = true; } } refresh(); }
R.assetUrl = (id) => (T?.assets ? T.assets.url(id) : Promise.reject(new Error('Not at a table.')));      // level pictures come through the table's file store
R.onPicture = () => { if (ED.on) refresh(); };
window.addEventListener('hextable-first-view', () => { if (S) firstLook(S); });       // #2339: a backdrop map's far first view
const DICE = createDice($('dice'), prefs, () => R.cameraAngles(), () => { hurry = skipHurries(S, dicing); });      // a tap on the dice ends the throw (dice.js), and on a foe's hurries the run

// ---------- dice: who throws, and what is thrown (docs/specs/dice.md) ----------
// Under the table rule diceThrow 'throw' an action that rolls is armed, a tray shows its dice,
// and it is sent at the throw: nothing is decided before it. Cancel sends nothing.
const ROLLING = new Set(['attack', 'hitWall', 'cast', 'again', 'act', 'check', 'search', 'hide', 'secondWind']);
const autoMonsters = () => prefs.get('hextable.diceMonsters') !== false;       // per device, on unless turned off
const autoMine = () => prefs.get('hextable.diceAutoMine') === true;
function rollsDice(a) {
  if (a.type === 'search' && a.mode === 'aura') return false;       // the Magic action of a Detect Magic rolls nothing (#1574)
  if (a.type === 'act' && a.action === 'reload' && !S.entities[a.actor]?.actions) return false;      // a character's Reload rolls nothing (#2089)
  if (ROLLING.has(a.type)) return true;
  if (a.type === 'feature') return /\d+d\d+/.test(JSON.stringify(S.entities[a.actor]?.feats?.find((f) => f.id === a.feature)?.action?.effects ?? ''));
  if (a.type !== 'use') return false;
  return useChecks(S, a);       // #1221: the definition's list is `use`, not `uses`
}
// `byAI`: the DM's auto-play sent it. A character it plays (a stand-in) is nobody's own roll to throw: it is thrown or not as a monster's is, by this device's
// monster setting (the player's own dice are the player's; a stand-in is played by the DM's screen).
function toThrow(a, byAI = false) {
  if (S?.settings?.diceThrow !== 'throw' || !rollsDice(a)) return false;
  const e = S.entities[a.actor];
  if (!e) return false;
  if (rollsOwn(S, e).some((k) => (OWN_ROLL[a.type] ?? ['attack', 'damage', 'heal']).includes(k))) return false;       // outside dice: their own die is the throw, and the card asks for it
  return e.side === 'party' && !(byAI && e.kind === 'pc') ? !autoMine() : !autoMonsters();
}
const OWN_ROLL = { attack: ['attack'], hitWall: ['attack'], check: ['check'], search: ['check'], hide: ['check'], secondWind: ['heal'] };       // the kind of the roll an armed action would throw
const colorOf = (state, id) => { const e = state?.entities[id]; return !e ? '#8a8a8a' : e.side === 'party' ? e.look?.color || '#e6dcc0' : '#a8322b'; };
// The dice an action will roll, as far as the action says: the tray's promise of when, not what.
function preview(e, a) {
  const dice = [], from = (text) => { for (const m of String(text ?? '').matchAll(/(\d+)d(\d+)/g)) for (let i = 0; i < Math.min(+m[1], 6); i++) dice.push(+m[2]); };
  let what = 'Roll', sub = '';
  if (a.type === 'attack' || a.type === 'hitWall') { const x = e.attacks?.find((y) => y.id === a.attack); dice.push(20); what = x?.name ?? e.actions?.find((y) => y.id === a.attack)?.name ?? 'Attack'; if (x) { const w = imbued(S, e, x); sub = `${signed(w.bonus)} to hit, ${w.damage} ${[w.dtype, ...(w.alt ?? [])].join(' or ')} on a hit`; } }
  else if (a.type === 'act') { const def = e.actions?.find((d) => d.id === a.action), p = def ? actionProfile(def) : null; what = p?.name ?? 'Action'; if (p?.roll === 'melee' || p?.roll === 'ranged') dice.push(20); from(p?.short); sub = p?.short ?? ''; }
  else if (a.type === 'again') { const sp = SPELLS[S.effects?.find((x) => x.id === a.effect)?.spell]; what = sp ? `${sp.name} again` : 'Spell'; from(sp?.short); sub = sp?.long ?? ''; }
  else if (a.type === 'cast') { const sp = SPELLS[a.spell]; what = sp?.name ?? 'Spell'; if (/spell attack/.test(sp?.long ?? '')) dice.push(20); from(sp?.heal ? sp.heal.dice : sp && shortNow(sp, e.level)); sub = sp?.long ?? ''; }
  else if (a.type === 'feature') { const f = e.feats?.find((y) => y.id === a.feature); what = f?.name ?? 'Feature'; from(JSON.stringify(f?.action?.effects ?? '')); sub = f?.text ?? ''; }
  else if (a.type === 'secondWind') { what = 'Second Wind'; dice.push(10); sub = `heal 1d10+${e.level}`; }
  else { dice.push(20); what = a.type === 'check' ? `${(a.skill ?? a.ability ?? '').replace(/-/g, ' ')} check` : a.type === 'search' ? (a.mode === 'study' ? 'Study' : a.mode === 'aura' ? 'Aura' : 'Search') : a.type === 'hide' ? 'Hide' : 'Check'; }
  if (!dice.length) dice.push(20);
  return { dice: dice.slice(0, MAX_DICE), what, sub };
}
const SHAPE_WORDS = { column: 'in single file', pairs: 'two abreast', line: 'four across', wedge: 'in a wedge', held: 'as they stand' };
let flick = null, closeTray = null, armed = null;
// #1765: the creatures that wait for a tap (what an attack, an action or a spell lit), and "Next target", which brings one that is off the visible map to its middle.
let tapLitIds = [];
// #1839: the creature V and C marked among the lit ones ({ id, aim, turn, sel }, kept by targetkeys.js `keepMark`), and what the hint bar says of it, with what a tap on it would say.
let keyMark = null;
const turnKeyNow = () => (S?.encounter ? `${S.encounter.id ?? 0}:${S.encounter.round}:${S.encounter.turn}` : 'none');
function markInfo(e, id) {
  const t = S.entities[id];
  if (!t?.pos) return { name: name(id) };
  const probe = mode.kind === 'attack' ? { type: 'attack', actor: e.id, target: id, attack: mode.id, ...(mode.extra ?? {}) }
    : mode.kind === 'action' ? { type: 'act', actor: e.id, action: mode.id, target: id }
    : mode.kind === 'feature' && !mode.area ? { type: 'feature', actor: e.id, feature: mode.id, target: id, ...(mode.extra ?? {}) }
    : mode.kind === 'spell' && !mode.deliver ? castAct({ target: id }) : null;
  return { name: name(id), feet: Math.round(gap(S, e.pos, t.pos) * FT), cover: [coverOnly(e, [id]).get(id), closeOf(e, [id])].filter(Boolean).join(', '), why: probe ? dry(probe) : '', friend: (mode.kind === 'attack' || mode.kind === 'action') && !hostile(t, e) };
}
// The boxes over the map (#1799: on a desk the hint bar and the action row are not bands: each is a hole), and the part of the map that shows between them (#1823).
function mapCovers() {
  const box = (sel, edge, solid) => { const el = document.querySelector(sel); if (!el || el.hidden || !el.getClientRects().length) return null; const r = pageRect(el); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, edge, solid }; };
  // #1848: the margin the picture is cut by is a band the map does not show in, on each side that has one.
  const e = UI.edge, vw = innerWidth, vh = innerHeight, bands = [e.t && { top: 0, bottom: e.t, left: 0, right: vw, edge: 'top' }, e.b && { top: vh - e.b, bottom: vh, left: 0, right: vw, edge: 'bottom' }, e.l && { top: 0, bottom: vh, left: 0, right: e.l, edge: 'left' }, e.r && { top: 0, bottom: vh, left: vw - e.r, right: vw, edge: 'right' }];
  return [...bands, box('#hint', undefined, true), box('#menu-open', undefined, true), box('#turn-chip', undefined, true), box('#btn-menu', 'bottom'), box('#drawer'), ...edgeButtons(), ...(innerWidth <= NARROW_PX ? [box('#mill-goal'), box('#mill-card')] : [])].filter(Boolean);       // #2306: on a phone the example adventure's goal and card are bands over the map
}
// #2306: on a phone the camera buttons at the right edge hide what is under them too: a tap there is the button's.
function edgeButtons() {
  if (innerWidth > NARROW_PX) return [];
  return ['#cam', '#cam-fly', '#cam-party', '#cam-top'].map((s) => document.querySelector(s)).filter((el) => el && !el.hidden && el.getClientRects().length).map((el) => { const r = pageRect(el); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, solid: true }; });
}
const clearMap = () => visibleRect({ vw: innerWidth, vh: innerHeight, covers: mapCovers() });
const NT = initNextTarget({
  button: $('hint-next'), lit: () => tapLitIds,
  // #1823: where a creature is drawn is its body, not the point at its feet: a token cut by the edge is off the map, and so is one under a bar that no finger could take.
  screenOf: (id) => { const e = S?.entities[id]; return e?.pos ? (R.bodyOf(id) ?? R.screenOf(e.pos)) : null; },
  size: () => ({ vw: innerWidth, vh: innerHeight }),
  covers: mapCovers,
  drawn: () => { const c = R.cameraAngles(); return !!c.at && !!c.project?.(...c.at); },       // #2108: a camera draws the point it looks at
  focus: (id, rect) => { turnFramed = null; if (!R.frame([id], rect, { centre: true, zoom: false })) R.focus(id); },       // to the middle of the part of the map that shows, clear of the hint bar
  // #2084 (#2029 item 10): and chosen, for a spell at one creature (a tap would only choose it; the die then casts). The tap is the map's own (`R.onTap`), so every refusal is the engine's.
  took: (id) => {
    const t = S?.entities[id];
    if (t?.pos && nextTake({ kind: mode.kind, most: waitFor?.most, picked: mode.picked }, id) === 'take') R.onTap({ hex: { ...t.pos }, id, along: [id], pointer: 'keyboard' });
  },
});
// #1839: the same, for the creature a key marked (kept apart from the line above, which phone-turns-1837.test.js pins by its text).
function bringIn(id, rect = clearMap()) { turnFramed = null; if (!R.frame([id], rect, { centre: true, zoom: false })) R.focus(id); }
let friendAsk = null, friendUi = false;       // #1659 (T323 (2)): a tap that would attack a creature that is no foe waits here for its confirm ({ id, send }); friendUi: the hint bar shows it
let bringUi = false;       // #1088: the teleport's destination is marked and waits for who comes (Done / Bring nobody, hintWords)
let fissureUi = false;       // #1408: Earthquake's centre is marked and its fissures are being named (fissureaim.js; hintWords: Done, with Undo last and Skip beside it)
let exceptUi = false;       // #934: Plant Growth's aim is marked and waits for its Done (hintWords)
let owedUi = null, owedWho = [];      // what the hint bar is saying about an Opportunity Attack's movement: 'offer' (to its holder) or 'wait' (to the DM, whose auto-play waits for owedWho)
let owedDesk = [], lapse = null, lapseDrawn = null;      // #1990: of owedWho, those no connected player plays (Move and Don't move on the bar, and the countdown `lapse` that gives them up by itself)
let placeAsk = null;     // #2157: set when the DM taps to add or place a creature: the update that does it says where it landed
let refreshAsk = null;   // set when the DM taps Refresh from sheet or Refresh the party: the next update says what was remade (refresh.js)
let acted = 0;           // actions sent or armed, so a key's step can tell whether its tap sent one
const dieAsked = new Map();      // #1255: the creatures a Hit Die was asked for just now: the roll is told when it comes back (the events say neither who asked nor by whom)
const WAYS_SENT = ownWays();       // #2404: the DM's own jumps, which need no notice
const USES_SENT = ownUses();       // #2449: the DM's own uses of objects, which need no notice
function act(action, byAI = false) {       // truthy when the action went out (or is armed to), falsy when it was dropped
  if (byAI ? skipping() : skippedBy()) return;
  if (isOffline()) { if (!byAI) toast(OFFLINE_WHY); return false; }      // M6: said, not sent; the table has the last word when the link is back
  acted++;
  WAYS_SENT.sent(action);
  USES_SENT.sent(action);
  if (action.type === 'spendHitDie') dieAsked.set(String(action.id), Date.now());
  action = CLS.decorate(action);
  // #2439: at a server table the DM's own use of an object for a hero is not the hero's deed in the DM's Undo words (history.js `byDM`). In solo play one person is both.
  if (action.type === 'use' && action.object !== undefined && !T.solo && isDM() && S.entities[action.actor]?.kind === 'pc') action = { ...action, byDM: true };
  if (!toThrow(action, byAI)) { T.send(action); return true; }
  closeTray?.();
  const e = S.entities[action.actor], p = preview(e, action);
  armed = action;
  closeTray = DICE.tray({ dice: p.dice, label: `${e.name}: ${p.what}`, sub: [p.sub, 'flick, tap or click the dice to throw'].filter(Boolean).join(' · '), color: colorOf(S, e.id),
    onThrow: (f) => { closeTray = null; armed = null; flick = f ?? { x: 0, y: -1 }; T.send(action); },
    onCancel: () => { closeTray = null; armed = null; if (aiSent === action.actor) aiSent = null; } });
  return true;
}
// What a viewer's events throw: one group a roll, in order. The dice are the faces the events
// carry, so nothing is shown that this viewer was not sent. Rolls made inside someone else's
// action (a save, an opportunity attack) are thrown on the roller's behalf and say whose they are.
// `from` (#1905, pace.js `diceFrom`): the events before this index are read for what they say (who acts, what a roll answers) but their dice are not thrown.
function throwsOf(state, events, from = 0) {
  const nm = (id) => state.entities[id]?.name ?? 'Someone', groups = [];
  let actor = null, src = null;                 // src: the attack, spell or action under way, for titles (dice.js)
  let hitCast = null;                           // #2084: a spell cast on a hit, and the attack it rode on (timeline.js `hitRollSource`)
  const behalf = (who) => (state.settings?.diceThrow === 'throw' && who && who !== actor && state.entities[who]?.side === 'party' ? ' (thrown for them)' : '');
  for (const [i, ev] of events.entries()) {
    const was = src; src = nextSource(src, ev);
    if (ev.type === 'attack' || (ev.type === 'cast' && !ev.hit) || ev.type === 'act') hitCast = null;
    if (ev.type === 'cast' && ev.hit && was?.kind === 'attack') hitCast = { atk: was, types: (SPELLS[ev.spell]?.def?.effects ?? []).map((x) => x?.type).filter(Boolean) };
    if (ev.type === 'attack' && !ev.opportunity || ev.type === 'cast' || ev.type === 'act') actor = ev.actor ?? actor;
    if (i < from) continue;
    if (ev.type === 'encounterStart') {
      const ds = ev.order.filter((o) => o.dice).flatMap((o) => o.dice.map((d) => ({ ...d, color: colorOf(state, o.id) })));
      if (ds.length) groups.push({ type: 'initiative', ids: ev.order.filter((o) => o.dice).map((o) => o.id), dice: ds, label: 'Initiative', sub: ev.order.filter((o) => o.init !== undefined).map((o) => `${nm(o.id)} ${o.init}`).join(', '), from: 'bottom' });
      continue;
    }
    if (!ev.dice?.length) continue;
    const who = ev.type === 'attack' ? ev.actor : ['damage', 'heal', 'tempHp'].includes(ev.type) ? (ev.by !== undefined ? ev.by : actor) : ev.id;
    const g = { ...(ev.outside ? { out: rolledWords(ev.outside), still: !!ev.outside.from } : {}), type: ev.type, side: state.entities[who]?.side ?? null, dice: ev.type === 'check' ? checkDice(ev) : ev.dice, color: colorOf(state, who), from: state.entities[who]?.side === 'party' ? 'bottom' : 'top', label: titleOf(ev, state, hitRollSource(was, hitCast, ev), isDM()) || 'The dice' };
    switch (ev.type) {
      case 'attack': g.label += behalf(ev.opportunity ? who : null); g.sub = wallSub(ev); g.mark = ev.crit ? 'crit' : ev.nat === 1 ? 'fumble' : null; break;
      case 'damage': g.sub = `${ev.rolled ?? ev.amount} ${ev.dtype}`; g.key = JSON.stringify([ev.dice, ev.bonus, ev.dtype]); g.to = nm(ev.target); break;
      case 'heal': g.sub = `${ev.rolled ?? ev.amount} Hit Points`; g.key = JSON.stringify([ev.dice, ev.bonus, 'heal']); g.to = nm(ev.target); break;
      case 'tempHp': g.sub = `${ev.rolled ?? ev.amount}`; break;
      case 'save': g.label += behalf(who); g.sub = `${ev.total}${ev.dc !== undefined ? ` vs DC ${ev.dc}` : ''} · ${ev.success ? 'Saved' : 'Failed'}${ev.mode === 'adv' ? ' · Advantage' : ev.mode === 'dis' ? ' · Disadvantage' : ''}`; break;
      case 'concentration': g.label += behalf(who); g.sub = `${ev.total} vs DC ${ev.dc} · ${ev.success ? 'Held' : 'Lost'}`; break;
      case 'check': g.sub = checkSub(ev); break;
      case 'deathSave': g.label += behalf(who); g.sub = deathRollWords(ev); g.mark = ev.roll === 20 ? 'crit' : ev.roll === 1 ? 'fumble' : null; break;
      case 'recharge': g.sub = ev.ready ? 'recharged' : 'not yet'; break;
      case 'joined': g.sub = `${ev.init}`; break;
      default: g.sub = '';
    }
    const last = groups.at(-1);
    if (g.key && last?.key === g.key) { last.n = (last.n ?? 1) + 1; last.sub = `${g.sub} · ${last.n} targets`; continue; }      // one area roll shared by many
    if (g.to) g.sub += ` to ${g.to}`;
    groups.push(g);
  }
  if (groups.length > 4) {                                    // a long update is summed up: the first three, then the rest together
    // A roll entered from a real table (outside dice) is not summed in either: it lies still, by itself.
    const rest = groups.splice(3), more = rest.filter((g) => g.type !== 'deathSave').filter((g) => !g.still), saves = rest.filter((g) => g.type === 'deathSave' || g.still);
    if (more.length === 1) groups.push(more[0]);
    else if (more.length) groups.push({ dice: more.flatMap((g) => g.dice.map((d) => ({ ...d, color: d.color ?? g.color }))), label: `${more.length} more rolls`, sub: '', from: 'top' });
    groups.push(...saves);
  }
  return groups;
}
// Updates wait while dice are in the air on this client, so the log, hit points and floaters do
// not give the roll away early. The server never waits; with dice off nothing does.
const DW = createDiceWait({ idle: () => TL.whenIdle(), flush: () => TL.skip(), end: () => DICE.skip() });      // #2029 items 7 and 12 (dicewait.js)
// #1870: while these dice fly, `dicing` is the state they belong to, so the skip is offered, and decided, by that turn (see `skipRun`).
const throwFor = (state, groups) => { dicing = state; syncPlaying(); return DICE.play(groups).finally(() => { dicing = null; syncPlaying(); }); };
const thrown = [];          // the last rolls thrown on this device, for tests: window.hextable.thrown
function received(state, events, fresh) {
  POP.update(T.you, state, events, fresh);       // pop-out windows are given what this window is given (popowner.js)
  const made = S && !fresh ? throwsOf(state, events) : [];
  POP.throws(made);       // a dice window throws them itself, whatever this screen's own setting; and they are kept for one opened later (#2299)
  if (!fresh) for (const ev of events) if (ev.type === 'ping') PG.ping({ at: ev.at, name: ev.name, color: pingColor(state, ev.from) });      // at once, not on a beat: nobody waits to be shown where to look
  const groups = DICE.show === 'off' ? [] : made;
  thrown.push(...groups); thrown.splice(0, Math.max(0, thrown.length - 60));
  if (groups[0] && flick) groups[0].flick = flick;
  flick = null;
  if (groups.length && DI.up() && !(isDM() ? state.pending?.ask?.kind === 'dice' : state.prompt?.kind === 'dice')) DI.done();       // outside dice: the typed dice are shown with no card over them
  if (!groups.length && !DW.waiting) return onUpdate(state, events, fresh);
  if (aimSpent(mode, confirming)) { confirming = 0; mode = MOVE; refresh(); }      // the cast is answered: its bar does not stand while its dice fly
  const broken = fresh || events.some((e) => e.type === 'undone' || e.type === 'redone');
  DW.add(groups.length ? () => {      // the dice of an update are thrown once the beats before it are done, but not in a run of foe turns that a skip hurries (#1867: they took 3.8 s a foe attack after the skip; the rolls are in the log)
    const from = diceFrom(state, hurry, events, { broken });      // judged now, with the hurry as it is now (a Skip pressed while earlier dice flew counts), not when the update arrived; #1905: in the update that ends the run, only the hero's own dice are thrown
    const mine = from ? throwsOf(state, events, from) : groups;
    return mine.length ? throwFor(state, mine) : null;
  } : null, () => onUpdate(state, events, fresh));
}

// Press and hold on the map for a second to point out the cell to everyone (#599; docs/specs/table-ui.md, "Ping"). The hold is hold.js's, the marks ping.js's.
const PG = createPings({ screenOf: (h) => R.screenOf(h), host: (() => { const d = document.createElement('div'); d.id = 'pings'; document.body.append(d); return d; })() });
let pressed = null;          // the cell under the press when it began
const HOLD = createHold({
  onStart: (x, y) => { PG.start(x, y, HOLD_MS); pressed = S && cellAtPoint(S, (px, py, feet) => R.planeHex(px, py, feet), x, y); },
  onCancel: () => PG.stop(),
  onFire: (x, y) => {
    PG.stop();
    const cell = S && T && cellAtPoint(S, (px, py, feet) => R.planeHex(px, py, feet), x, y);
    if (!cell || !pressed || pressed.q !== cell.q || pressed.r !== cell.r) return;      // the camera moved under the press: not the cell it began on
    navigator.vibrate?.(20);
    T.send({ type: 'ping', at: cell });
  },
});
{
  const el = $('gl'), at = (e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  // The map editor owns the pointer while it is open (it paints and traces), and no table is open in the lobby.
  el.addEventListener('pointerdown', (e) => { pressedTap = S && T && e.isPrimary ? { at: at(e), cell: cellUnder(...at(e)), t: performance.now() } : null; });       // #1741 (steady)
  el.addEventListener('pointerdown', (e) => HOLD.down(e.pointerId, ...at(e), { button: e.button, enabled: !!S && !!T && !R.onPoint && !R.onDrag }));
  el.addEventListener('pointermove', (e) => HOLD.move(e.pointerId, ...at(e)));
  el.addEventListener('pointerup', (e) => HOLD.up(e.pointerId));
  el.addEventListener('pointercancel', (e) => HOLD.up(e.pointerId));
  el.addEventListener('wheel', () => HOLD.cancel(), { passive: true });
}

const ED = new Editor({ R, act, toast, state: () => S, isDM, refresh: () => refresh(), assets: () => T?.assets });     // the DM's map editor
let dieTold = (() => { try { return prefs.get('hextable.dieTold') === true; } catch { return false; } })();       // #1750: the d20-as-confirm has been explained on this device
let dieHelpNow = false;       // #2084: the first-time words about the die are a line of the hint bar until that first aim ends
// #2084 (#2029 item 11): that line, made once beside the aim note (style.css `#aim-help`).
const aimHelp = () => $('aim-help') ?? (() => { const el = Object.assign(document.createElement('span'), { id: 'aim-help', textContent: DIE_HELP, hidden: true }); $('aim-note').after(el); return el; })();
let farAsk = null;        // #2198: the DM running an unplayed hero tapped a foe nothing reaches: the next tap on the same foe, on the same turn, selects it ({ id, stamp })
let sheetAsk = null;      // #1820 (playtest ben2): a hero picked by a tap on its token offers its sheet to the next tap on the same token within MOVE_ASK_MS: { id, at }
let moveAsk = null;       // #1724: a move that asked first (a drop, an open pit): { id, k, at, say }; the same tap on the same hex within MOVE_ASK_MS sends it
// #1741: a question put away (another creature selected, Esc) is no longer on the screen: its toast goes with it, so nobody taps "again" on a question that is gone.
// #2109: the attack question that stands (armedtap.js `askStands`): the hint bar keeps its words and the foe its ring after the toast has gone. One whose turn or creatures have changed is put away here, at the next drawing.
function foeAsk() {
  if (!moveAsk?.foe) return null;
  if (moveAsk.id === selId && mode === MOVE && askStands(moveAsk, S)) return moveAsk;
  liftAsk(); moveAsk = null; return null;
}
// A tap anywhere but the map puts it away too (the map's own taps do so in `onTap`); turning or zooming the camera to look at the foe does not.
document.addEventListener('click', (ev) => { if (moveAsk?.foe && ev.target?.id !== 'gl' && !ev.target?.closest?.('#cam, #cam-top, #toast') && !(moveAsk.button && ev.target?.closest?.('#hint-tap'))) { liftAsk(); moveAsk = null; setTimeout(() => { if (S && T) refresh(); }); } }, true);       // drawn after the click has done its work: a redraw under it would lose it
document.addEventListener('click', (ev) => { if (strikeAsk && ev.target?.id !== 'gl' && !ev.target?.closest?.('#cam, #cam-top, #toast, #hint-tap')) { strikeAsk = null; setTimeout(() => { if (S && T) refresh(); }); } }, true);       // #2332: a tap on the map drops it in `onTap`
function liftAsk() { const t = $('toast'); if (moveAsk?.say && !t.hidden && t.textContent === moveAsk.say) t.hidden = true; }
// Nobody is selected: said, and every question armed for the one before is put away (the DM tools' Creature list, "Nobody").
function deselect() { liftAsk(); moveAsk = null; friendAsk = null; selId = null; mode = MOVE; toast('Nobody is selected.', true); }
// #1731: whoever is selected, a confirm armed for another creature is put away: the move that asked first, and the DM's Remove that is waiting for its Yes.
// #2055 (docs/specs/adventure-places.md, Decision 4): the level Show on the map lifted the floors to, `{ z, sel, from }`, until another creature is selected, the map changes, the view is called back or the party acts.
let placeLook = null;
// #2202: the floor last shown on the map stays in mind after another creature is selected: Move... starts on it (`armPlace`), not on the floor the creature stands on, until the party walks or the view is called back.
let shownLook = null;       // { z, map, from }
function armPlace() {
  placeLook = startLook(shownLook, S?.map, selId) ?? placeLook;
  setMode({ kind: 'place' });
}
const lookZ = () => { if (placeLook && (placeLook.sel !== selId || placeLook.from !== S?.map.from)) placeLook = null; return placeLook?.z ?? null; };
// #1897: the aim of the hero whose turn it is, when the selection leaves that hero: the die (its ring is lit on that hero's turn) brings the selection back and arms it again, on the same turn only.
let lostAim = null;       // { id, mode, stamp }
// #1900: the engine's refusal for a spell that needs a creature the caster can see, with what would do (sightwords.js)
const sightSay = (msg) => sightHelp(msg, { e: S?.entities[selId], S, spells: SPELLS, dm: isDM() });
const turnStamp = () => (S?.encounter ? `${S.encounter.round}:${S.encounter.turn}:${current(S)}` : '');
function keepAim() {
  const e = S && selId ? S.entities[selId] : null;
  if (e && S.encounter && current(S) === e.id && mine(e) && ['attack', 'action', 'spell', 'feature'].includes(mode.kind)) lostAim = { id: e.id, mode, stamp: turnStamp() };
}
const lostAimNow = (now) => (lostAim && now && lostAim.id === now.id && lostAim.stamp === turnStamp() ? lostAim : null);
function select(id) { if (id !== selId) { keepAim(); liftAsk(); moveAsk = null; friendAsk = null; strikeAsk = null; const rm = document.getElementById('dm-remove-sure'); if (rm) rm.hidden = true; } selId = id; mode = MOVE; }

// ---------- events -> log lines and floating numbers ----------
// For the hint line: which of these targets the attacker would find behind cover.
function coverHint(e, ids, spellId) {
  if (SAVES_PAST_COVER.has(spellId)) return '';      // #1763: the engine rolls this save with no cover at all (#1749), so the hint must not tell of any
  ids = inTheFight(S, ids);      // #1390: in a fight, a creature that is not in it is no target of the action, so no cover is told of it
  const all = Object.values(S.entities), tags = [], light = sightOf(e, ids, spellId);
  // The DM holds every creature, hidden ones too: ask what the engine will roll with (`knownCover`, #1465); a player's state holds only what the player is sent, so `coverOf` agrees with the roll already.
  for (const id of ids) {
    const t = S.entities[id], k = isDM() ? knownCover(S, e, t, all, e) : { cover: coverOf(S, e, t, all), lost: null };
    const cv = COVER_NAME[k.cover], c = [cv ? coverWhy(cv, inTheWay(S, e, t)) : '', ...(light.get(id) ?? [])].filter(Boolean).join(', ');       // #2355: the cover says what makes it, as a weapon's line does
    if (c) tags.push(`${name(id)}: ${c}`);
    else if (k.lost) tags.push(`${name(id)}: no cover (${COVER_NAME[coverOf(S, e, t, all)].replace(' cover', '')} from a hidden creature: not counted)`);
  }
  return tags.length ? ` (${tags.join(', ')})` : '';
}
const COVER_NAME = { half: 'half cover', threeQuarters: 'three-quarters cover' };
// #2290: on a phone (upright or on its side) the aiming card is short: a spell's cover list is folded behind one tap (`#hint-cover`, kept open in `mode.coverOpen`). A desk reads it in the line.
const shortCard = () => typeof matchMedia === 'function' && matchMedia('(max-width: 480px), (max-height: 500px) and (pointer: coarse)').matches;
const coverButton = () => $('hint-cover') ?? (() => { const el = Object.assign(document.createElement('button'), { type: 'button', id: 'hint-cover', hidden: true }); el.onclick = () => { mode.coverOpen = !mode.coverOpen; refresh(); }; $('aim-note').before(el); return el; })();
// #1966: what light and sight do to the roll against each of these targets, in the engine's own words (aimlight.js); a player is told only from the state they were sent.
const sightOf = (e, ids, spellId, kind = mode.kind) => (kind === 'attack' || spellId ? aimLight(S, e, ids, { kind: spellId ? 'spell' : 'attack', sp: spellId ? SPELLS[spellId] : null, dm: isDM() }) : new Map());
// #2449: a foe beside the shooter, for a ranged weapon or spell attack (aimlight.js `closeWords`): '' otherwise.
const closeOf = (e, ids, kind = mode.kind, id = mode.id) => (kind === 'attack' || kind === 'spell' ? closeWords(S, e, inTheFight(S, ids), { ...(kind === 'attack' ? { atk: strikeOf(e, id) } : { sp: SPELLS[id] }), dm: isDM() }) : '');
const closeSentence = (words) => (words ? `. ${words[0].toUpperCase()}${words.slice(1)}` : '');
// #1750: the cover each of these targets stands behind, as words, for the ones that have any (the aim line names a foe with its cover beside it).
function coverOnly(e, ids, kind = mode.kind) {
  ids = inTheFight(S, ids);
  const all = Object.values(S.entities), out = new Map(), light = sightOf(e, ids, kind === 'spell' ? mode.id : null, kind);
  for (const id of ids) {
    const t = S.entities[id], cv = COVER_NAME[(isDM() ? knownCover(S, e, t, all, e) : { cover: coverOf(S, e, t, all) }).cover];
    const c = [cv ? coverWhy(cv, inTheWay(S, e, t)) : '', ...(light.get(id) ?? [])].filter(Boolean).join(', ');       // #2084 (#2029 item 1): the cover says what makes it (a window, a closed door)
    if (c) out.set(id, c);
  }
  return out;
}
// #1750: when an armed attack or feature has no one to tap, the nearest foe of the fight and why it is no target: `probe(id)` is the engine's own refusal for it on a copy of the state ('' if none).
// A foe out of reach is named with how far it is; one in reach that the engine still refuses (a wall between) is named with the engine's words. null when no foe is left to name.
function nearestFoe(e, reach, probe) {
  const ids = inTheFight(S, Object.values(S.entities).filter((f) => tapsAt(e, f) && !f.hidden && f.pos).map((f) => f.id));
  let best = null;
  for (const id of ids) { const d = gap(S, e.pos, S.entities[id].pos) * FT; if (!best || d < best.d) best = { id, d }; }
  if (!best) return null;
  if (best.d <= reach) { const why = probe(best.id); return why ? { name: name(best.id), feet: best.d, why } : null; }
  return { name: name(best.id), feet: best.d };
}
// The engine's answer on a copy to this armed attack or action aimed at `id`: '' if it would go through.
// A tap on a foe the armed attack cannot reach: the engine's refusal for it (how far it is, a wall between), or ours. The aim stays, so another can be tapped.
function refuseReach(e, tapped, atk, probe) {
  const d = gap(S, e.pos, tapped.pos) * FT, reach = atk ? (atk.type === 'melee' ? atk.reach ?? 5 : atk.range?.[1] ?? 0) : 0;
  toast(outOfReach(probe(tapped.id), tapped.name, d, atk?.name ?? mode.name ?? 'It', reach), false, 4500);
}
// ---------- #1856: a melee attack is armed and a foe cannot be struck from here: the game offers the walk (walkup.js chooses the hex and says the words; this part lends the engine's answers) ----------
let walkShow = null, walkRearm = null, walkUi = false, walkNow = null;       // walkShow: the walk path and hex lit, the next tap (or Walk) goes; walkRearm: the attack is armed again once the walk is done
const walkMemo = newWalkMemo();
const walkBudget = (ms) => { walkMemo.until = performance.now() + walkBudgetMs(ms, walkMemo.retries); };       // #1874: a try the clock cut short is taken up again with twice the time
let lastInput = null;       // #1874: what was used last ('touch', 'pen', 'mouse', 'keyboard'): the words say Enter for keys and a tap for a finger
for (const [ev, kind] of [['pointerdown', null], ['keydown', 'keyboard']]) window.addEventListener(ev, (x) => { lastInput = kind ?? x.pointerType ?? null; }, true);
const fingerNow = () => byFinger(lastInput, typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);       // one budget for the whole search of a refresh, a key press or a tap: what is not planned in time keeps the old words and is planned at the next step
const foeIds = (e) => inTheFight(S, Object.values(S.entities).filter((f) => tapsAt(e, f) && !f.hidden && f.pos).map((f) => f.id));
const walkOk = (e) => !!e?.pos && !ED.on && mine(e) && up(e) && !T.readOnly && !S.pending && !S.prompt && !offerOf(S, e) && !aloft(S, e);       // #1869: what every walk offer asks first (the walk to a foe, the walk to a clear aim)
function walkAtk() {       // the melee attack armed for a walk offer, or null
  const e = S?.entities[selId];
  if (!walkOk(e) || mode.kind !== 'attack' || mode.flurry || !S.encounter || current(S) !== e.id) return null;       // #1874: the DM who armed the attack of a hero a player holds is offered the walk as the player is (an armed attack is the DM's own aim; #1227 only decides what a bare tap does)
  const a = strikeOf(e, mode.id);
  return a?.type === 'melee' ? a : null;
}
// The walk to a foe, asked once for each state of the table: the engine's own move options (the preview's) and its answer to the strike from each hex near the foe, cheapest first, on one copy.
function walkSync(e, am = mode, m = walkMemo) {       // the memo is for one state of the table, one hero and one attack
  const sig = `${stamp}|${e.id}|${am.id}|${JSON.stringify(am.extra ?? null)}`;
  if (m.sig !== sig) { m.sig = sig; m.opts = null; m.plans = new Map(); m.keys = null; m.retries = 0; m.asked = new Map(); }
  return m;
}
function walkPlan(e, foeId, am = mode, memo = walkMemo) {       // `am`: the attack planned for, { id, extra? }: the armed one, or the one a tap would suggest, in its own memo (#2080)
  const m = walkSync(e, am, memo), sig = m.sig;
  if (m.plans.has(foeId)) return m.plans.get(foeId);
  const foe = S.entities[foeId], G = gridOf(S.map), reach = strikeOf(e, am.id)?.reach ?? 5, ctx = { role: T.you.role, userId: T.you.userId };
  if (performance.now() > m.until) return { ok: false, gaveUp: true, timedOut: true, probes: 0 };       // out of time: not kept, asked again at the next step
  let plan = { ok: false, gaveUp: true, probes: 0 }, work = null;
  try {
    m.opts ??= moveOptions(previewState(S, e), e);
    const near = (h) => footprint(foe, foe.pos, G).some((a) => footprint(e, h, G).some((b) => gap(S, a, b) * FT <= reach));
    const probe = (h) => {
      work ??= structuredClone({ ...S, timeline: [] });
      work.entities[e.id].pos = { ...h };
      try { const r = apply(work, { type: 'attack', actor: e.id, target: foeId, attack: am.id, ...(am.extra ?? {}) }, ctx); if (r.ok) work = null; return r.ok ? '' : r.error; } catch { work = null; return ''; }       // a refusal changes nothing; a copy that took the attack is dropped; a view that cannot run it is no answer, as `dry` has it
    };
    plan = planWalk({ memo: m, foe: foeId, options: m.opts, near, probe, provokes: (h) => provokers(S, e, [e.pos, ...pathTo(m.opts, cellKey(h))]).map((o) => name(o.id)), now: () => performance.now() });
  } catch { /* no plan: the old words stand */ }
  if (!plan.timedOut) m.plans.set(foeId, plan);
  else { const wait = walkTakeUp(m); if (wait !== null) setTimeout(() => { if (S && m.sig === sig && sig.startsWith(`${stamp}|`)) refresh(); }, wait); }       // #1874: what the clock cut off is taken up again by itself, from where it stopped, with more time each try
  return plan;
}
// How far apart two creatures are, body to body (footprint to footprint, as `near` measures a hex), in feet: a Large foe that touches the hero is 5 ft away.
const bodyFeet = (e, f) => { const G = gridOf(S.map); let best = Infinity; for (const a of footprint(f, f.pos, G)) for (const b of footprint(e, e.pos, G)) best = Math.min(best, gap(S, a, b) * FT); return best; };
// What a foe that cannot be struck from here comes to: why, how far, and the walk (none for a refusal a walk does not mend).
function walkRow(e, id) {
  const reach = strikeOf(e, mode.id)?.reach ?? 5, feet = bodyFeet(e, S.entities[id]), why = strikeProbe(e)(id), kind = whyNot({ why, feet, reach });
  return { id, feet, why, kind, plan: kind === 'other' ? null : walkPlan(e, id) };
}
// The nearest few foes that are not lit, each with its walk, and the one to offer (the cheapest walk, then the nearer foe).
function walkOffer(e, lit, only = null) {       // `only`: the foe V marked: the offer and the button are for that one
  const rows = only ? [walkRow(e, only)] : foeIds(e).filter((id) => !lit.includes(id)).map((id) => ({ id, d: bodyFeet(e, S.entities[id]) })).sort((a, b) => a.d - b.d).slice(0, 4).map((r) => walkRow(e, r.id));
  const id = orderByWalk(rows)[0];
  return { rows, pick: rows.find((r) => r.id === id) ?? null };
}
const walkPool = () => (walkAtk() ? [...new Set([...tapLitIds, ...foeIds(S.entities[selId])])] : tapLitIds);       // the creatures V and C go through
function walkKeys(e, G, lit) {       // V and C: the foes that can be struck first, then those that can be walked to, then the rest. Worked out once for a state of the table, so the order holds between presses
  const m = walkSync(e), k = lit.join(',');
  if (m.keys?.k === k) return m.keys.order;
  walkBudget(400);
  const reach = strikeOf(e, mode.id)?.reach ?? 5, plans = new Map();
  const foes = orderTargets(G, e.pos, foeIds(e), (x) => S.entities[x]?.pos ?? null).map((id) => ({ id, feet: bodyFeet(e, S.entities[id]) }));
  for (const f of foes) if (!lit.includes(f.id) && whyNot({ why: strikeProbe(e)(f.id), feet: f.feet, reach }) !== 'other') plans.set(f.id, walkPlan(e, f.id));
  const order = keyOrder({ lit, foes, plans });
  m.keys = { k, order };       // kept even if the clock cut a plan short: the order must not change between presses
  return order;
}
function walkMarkLine(e, id) {       // the hint's words for a marked foe that is not lit: what Enter does
  if (!walkAtk() || tapLitIds.includes(id) || !S.entities[id]?.pos) return null;
  const r = walkRow(e, id);
  return markWalkWords({ name: name(id), feet: Math.round(r.feet), plan: r.plan, kind: r.kind, why: r.why, touch: fingerNow() });
}
// A tap on a foe that cannot be struck from here (or the Walk button, or Enter on the marked one): the first shows the path and the hex, the next walks. false: not ours (the old refusal stands).
function walkTap(e, tapped, was) {
  const a = walkAtk();
  if (!a || !e || !hostile(tapped, e)) return false;
  walkBudget(300);
  const r = walkRow(e, tapped.id);
  if (r.kind === 'other') return false;
  if (r.plan?.timedOut) return toast(`${lookingWords(tapped.name)}. Tap again in a moment.`, true, 2500), true;       // #1874: not "out of reach": the search is going on (it takes itself up again) and the offer comes by itself
  if (!r.plan.ok) { toast(`${outOfReach(r.why, tapped.name, Math.round(r.feet), a.name, a.reach ?? 5)} ${noWalkWords(tapped.name, r.kind)}.`, false, 4500); return true; }
  const plan = r.plan;
  if (was && was.foe === tapped.id && was.key === plan.key) return walkGo(e, was), true;
  const ask = tapAsk(S, e, plan.hex, () => walkMemo.opts) || walkAsk(plan.provokers);
  walkShow = { foe: tapped.id, key: plan.key, hex: plan.hex, cost: plan.cost, path: pathTo(walkMemo.opts, plan.key).map(cellKey), ask, mode, sel: selId, stamp };
  keyMark = { id: tapped.id, aim: aimKey(mode), turn: turnKeyNow(), sel: selId, taken: false };
  refresh();
  return true;
}
function walkGo(e, w) {       // the move goes by the tap's own send; the attack is armed again, the foe marked, when it is done (onUpdate, rearmWalk). The walk never strikes by itself.
  const n = acted;
  walkRearm = { actor: e.id, mode: w.mode, foe: w.foe, aim: w.aim ?? null, sel: selId, turn: turnKeyNow(), at: Date.now(), from: { ...e.pos }, hex: { ...w.hex }, modeSeq };
  walkShow = null; $('toast').hidden = true;
  lastMove = { hex: w.hex, at: Date.now() };
  act({ type: 'move', actor: e.id, to: w.hex });
  if (acted === n) walkRearm = null;
  refresh();
}
function rearmWalk() {       // on each update after the walk was sent: wait for its own echo; arm the same attack and mark the foe once the hero stands where it was sent (rearmStep says which)
  const w = walkRearm;
  if (!w) return null;
  const e = S.entities[w.actor];
  let canStrike = false; if (!w.aim) try { canStrike = !!e && targetsFor(S, e, { attack: w.mode.id }).includes(w.foe); } catch { canStrike = false; }
  const step = rearmStep(w, { now: Date.now(), hero: e?.pos && up(e) && mine(e) && (w.aim || (S.entities[w.foe] && e.attacks?.some((x) => x.id === w.mode.id))) ? e : null, sel: selId, turn: turnKeyNow(), modeSeq, pending: !!(S.prompt || S.pending), canStrike });
  if (step === 'wait') return null;
  walkRearm = null;
  if (step !== 'arm') return null;
  if (w.aim) { aimRefusal = null; pinnedAt = Date.now(); w.mode.aim = { ...w.aim }; w.mode.pinned = true; return w.mode; }       // #1869: the spell is aimed at the hex found, as a tap on it would; the walk's own result comes first, and nothing is cast
  keyMark = { id: w.foe, aim: aimKey(w.mode), turn: w.turn, sel: w.sel, taken: false };
  return w.mode;
}
// #1837: an armed spell with no creature lit: the nearest foe and the engine's own reason it is none (a wall between, how far it is), as an armed attack says it; "nobody within N ft" only where no foe is there to name.
function spellNobody(e, sp) {
  const far = rangeAt(sp.def, e.level), near = sp.harmful && Number.isFinite(far) ? nearestFoe(e, far, (id) => dry(castAct({ target: id }))) : null;
  return near ? nobodyWords(sp.name, far, near) : `${sp.name}: nobody within ${sp.range} ft`;
}
const strikeProbe = (e) => (id) => dry(mode.kind === 'action' ? { type: 'act', actor: e.id, action: mode.id, target: id } : { type: 'attack', actor: e.id, target: id, attack: mode.id, ...(mode.extra ?? {}) });
const behind = (c) => (COVER_NAME[c] ? ` behind ${COVER_NAME[c]}` : '');

// #1887: a tide that moved at the start of a round: the words of its log line and toast (water.js `tideWords`), made once for an event.
const TIDE_MS = 4500;
const tideSaid = new WeakMap();
const tideSay = (ev) => {
  if (ev?.type !== 'water') return null;
  if (!tideSaid.has(ev)) tideSaid.set(ev, tideWords(ev, { S, dm: isDM(), heroes: Object.values(S?.entities ?? {}).filter((e) => e.side === 'party' && e.kind === 'pc' && e.pos && !e.dead && mine(e)) }));
  return tideSaid.get(ev);
};
// The log's line for an event: [text, class, kind], kind being what the log filters by (logview.js). null when the event says nothing.
// #1945: the `follow` events of an update that put a new leader at the head of the party (tracker.js `leadChange`), found by the update that brought them; the log's line for one says so.
const takesLead = new WeakSet();
let leadsSeen = new Set();       // who led after the last update: a solo table's state is one object changed in place, so the update before cannot be looked back at
// #2120: the `gear` events a trade's own line already told (shop.js `echoesOf`), marked as a run of events arrives; and a run of them with their words, for the log.
const saidByTrade = new WeakSet(), markTrades = (events) => { for (const ev of echoesOf(events)) saidByTrade.add(ev); };
const toLines = (events) => { markTrades(events); return events.map((e) => [e, describe(e)]); };
function describe(ev) {
  const t = tideSay(ev);
  if (t) return withLuck([t.line, '', kindOf(ev)], ev);
  if (ev.type === 'follow' && ev.leader && takesLead.has(ev)) return withLuck([`${takesLeadWords(name(ev.leader))} ${name(ev.id)} follows ${name(ev.leader)}.`, '', kindOf(ev)], ev);       // the follow that put somebody behind a new leader (kept out of `words`: follow-line.test.js reads that case alone)
  if (['respell', 'corrected'].includes(ev.type)) return ev.text ? [ev.text, 'good', kindOf(ev)] : null;       // spells changed after a rest or at a level, or put right by the DM (#2127), in the engine's words (kept out of `words`, as the hands are)
  const dl = diceLine(ev, name);       // outside dice: who rolls their own, a wait that ran out (kept out of `words`, as the countered spell is)
  if (dl) return withLuck([dl, '', kindOf(ev)], ev);
  if (ev.type === 'reactionAnswered') return ev.by === 'clock' ? [timeUpWords(ev, name(ev.id)), 'head', kindOf(ev)] : null;       // #2338 (kept out of `words`, as the hands are)
  const hl = handsLine(ev, name, (id, k) => (S.entities[id] ? heldName(S.entities[id], k) : null));       // handsrow.js: a weapon drawn or stowed (kept out of `words`, as the countered spell is: the feedback doc's kinds stay as they are)
  if (hl) return withLuck([hl, '', kindOf(ev)], ev);
  const c = counterWords(ev, name);       // #1750: a spell that was countered says so (hints.js; not in `words`, so LINE_KINDS and the feedback doc stay as they are: an unclassified line is kept out of a report)
  const d = c ? [c, ''] : words(ev);
  return d ? withLuck([d[0], d[1] || '', kindOf(ev)], ev) : null;
}
function words(ev) {
  const n = name;
  switch (ev.type) {
    // Luck's reroll of a creature's Initiative (#1070) is said after the order, by name: `luck` is on each entry of `order`, not on the event.
    case 'encounterStart': return ['Roll initiative! ' + ev.order.map((o) => (o.init === undefined ? n(o.id) : `${n(o.id)} ${o.init}`)).join(', ') + ev.order.filter((o) => luckWords(o)).map((o) => ` ${n(o.id)}: ${luckWords(o)}`).join(''), 'head'];
    case 'encounterEnd': return [{ victory: 'The fight is won.', defeat: 'The party has fallen.', ended: 'The DM ends the fight.', stalemate: 'The fight ends.' }[ev.result] + ` (${ev.rounds} round${ev.rounds > 1 ? 's' : ''})` + (ev.result === 'victory' && S?.conclusion?.fight === ev.fight && dyingHeroes(S).length ? ` ${dyingLine(dyingHeroes(S))}` : ''), 'head'];     // the heroes still down when it ends, by the state as it is now (the current fight's own line only)
    case 'turn': return [ev.someone ? `Round ${ev.round}: something moves where you cannot see` : `Round ${ev.round}: ${n(ev.id)}'s turn`, 'head'];
    // Stepping away (E20), as the table is told of it (the view sends these for a party creature only). Set aside under `standIn` on its own turn there is no
    // `awayTurn` until its next one, so this is the line that says the DM's screen plays from now.
    case 'away': return [ev.asked ? `${n(ev.id)} asks to step away.` : ev.how === 'standIn' ? `${n(ev.id)} steps away: the stand-in plays ${n(ev.id)}'s turns.` : `${n(ev.id)} steps away.`];
    case 'back': return [ev.asked ? `${n(ev.id)} takes back asking to step away.` : `${n(ev.id)} is back.`];
    // A character set aside under `standIn` (E20): its turn starts as any does and the DM's screen plays it with the AI (ai-casting.md, AC2). The other
    // ways to set a turn aside are the engine's alone, and say nothing here.
    case 'awayTurn': return ev.how === 'standIn' ? [`${n(ev.id)} is played by the stand-in.`] : awayTurnWords(ev, n);      // a turn the engine passes over by itself is said too (#1756)
    case 'skipped': return [`The DM skipped ${n(ev.id)}'s turn.`];      // the DM's Skip turn on a player's creature (#1770)
    case 'joined': return [`${n(ev.id)} joins the fight${ev.init === undefined ? '' : ` (initiative ${ev.init})`}.`];
    case 'attack': {
      const how = `${ev.actor === null ? `The ${ev.name.toLowerCase()}` : n(ev.actor)} ${ev.opportunity ? 'makes an Opportunity Attack on' : 'attacks'} ${ev.wall ? wallTarget(ev) : n(ev.target)}${behind(ev.cover)}${ev.actor === null ? '' : ` with ${ev.name}`}`;
      const result = ev.wall ? wallResult(ev) : ev.crit ? 'Critical hit!' : ev.hit ? 'Hit.' : typeof ev.ward === 'string' && ev.ward ? `Miss: ${ev.ward} turned it.` : 'Miss.';       // #1910: `ward` is the reaction that raised the Armor Class above a roll that had hit (the engine sets it, the view sends it with that reaction)       // #981: an attack at a wall has no `target`
      // A monster's roll stays behind the DM's screen: players get the outcome only.
      if (!ev.rolls) return [`${how}${foeHow(ev)}. ${result}`];       // #2355
      // #2413: the die, then the total, in words that cannot be read as a change of Hit Points.
      const nat = ev.nat === 20 || ev.nat === 1 ? `a natural ${ev.nat}` : `${ev.nat}`;
      const dice = ev.rolls.length > 1 ? `${ev.rolls.join(' and ')} with ${ev.mode === 'adv' ? 'Advantage' : 'Disadvantage'} (${ev.why.join(', ')}), keeps ${nat}` : nat;
      return [`${how}: rolls ${dice}, ${ev.total} in all${ev.ac === undefined ? '' : ` vs AC ${ev.ac}`}. ${result}`];
    }
    case 'damage': return [`${n(ev.target)} takes ${ev.amount} ${ev.dtype} damage${ev.note ? ` (${ev.note})` : ''}.`, 'bad'];
    case 'heal': return [`${n(ev.target)} regains ${ev.amount} Hit Points.`, 'good'];
    case 'cast': return [`${n(ev.actor)} casts ${ev.name}.`];
    case 'act': return [againLine(ev, n(ev.actor)) ?? `${n(ev.actor)} uses ${ev.name}.`];
    case 'legendary': return [`${n(ev.actor)} takes a legendary action: ${ev.name}.`];
    case 'recharge': return [`${n(ev.id)} rolls ${ev.roll} for ${ev.name}: ${ev.ready ? 'ready again' : 'not yet'}.`];
    case 'save': {
      const cv = behind(ev.cover);       // half or three-quarters cover helps a Dexterity save
      // A failed save rolled again for a use of a feature (Indomitable, Disciplined Survivor): `reroll` is { name, was, add? } (`true` for a plain reroll, Countercharm).
      const again = ev.reroll && typeof ev.reroll === 'object' ? ` ${ev.reroll.name}: rolled again, the first roll was ${ev.reroll.was}${ev.reroll.add ? ` and ${signed(ev.reroll.add)} is added` : ''}.` : ev.reroll ? ' Rolled again.' : '';
      if (!('roll' in ev)) return [`${n(ev.id)} makes a ${ev.abil.toUpperCase()} save${ev.dc === undefined ? '' : ` against DC ${ev.dc}`}${cv}. ${ev.success ? 'Saved.' : 'Failed.'}${again}`];
      return [`${n(ev.id)} ${ev.roll ? `rolls a ${ev.abil.toUpperCase()} save${saveHow(ev)}: ${ev.total}${ev.dc === undefined ? '' : ` vs DC ${ev.dc}`}${cv}.` : `automatically fails the ${ev.abil.toUpperCase()} save.`} ${ev.success ? 'Saved.' : 'Failed.'}${again}`];
    }
    case 'down': return [`${n(ev.id)} drops to 0 Hit Points and is dying.`, 'bad'];
    case 'died': return [`${n(ev.id)} dies.`, 'bad'];
    case 'deathSave': return [`${n(ev.id)} rolls a Death Save: ${ev.roll}. ${ev.hp > 0 ? 'Back on their feet with 1 Hit Point!' : ev.dead ? 'Dead.' : ev.stable ? 'Stable.' : `${ev.s} success${ev.s === 1 ? '' : 'es'}, ${ev.f} failure${ev.f === 1 ? '' : 's'}.`}`, ev.dead ? 'bad' : ''];
    case 'std': return [spentWords(S.entities[ev.id], ev) || stdLine(n(ev.id), ev.action)];
    case 'help': return [helpLine(ev, n)];
    case 'note': return [noteText(ev, n)];
    case 'cond': return [ev.cond === 'prone' ? `${n(ev.id)} is knocked Prone.` : `${n(ev.id)} ${conditionPhrase(ev.cond)}${ev.level ? ` (level ${ev.level})` : ''}.`];
    case 'condEnd': return [ev.cond === 'grappled' ? heldEndText(ev, n) : `${n(ev.id)} no longer ${conditionPhrase(ev.cond)}.`];
    case 'inspired': return [ev.on ? `${n(ev.id)} has Heroic Inspiration${ev.why ? ` (${ev.why})` : ''}.` : `${n(ev.id)} no longer has Heroic Inspiration${ev.why ? ` (${ev.why})` : ''}.`];
    case 'manual': return [manualLine(ev), 'head'];       // #2102: "Knock: Knock:" no more
    case 'zoneMoved': return [`${n(ev.by)} moves ${ev.name}${ev.met ? ` into ${n(ev.met)}` : ''}.`];
    case 'effectStart': {       // #2200: "until its parts end" is said as when it ends, while the effect is there to read; else not at all
      const lasts = ev.lasts === 'until its parts end' ? partsEndWords(S, (S.effects ?? []).find((x) => x.id === ev.fx), n) : ev.lasts;
      return [`${ev.name} takes hold${ev.conc ? ` (${n(ev.source)} is concentrating)` : ''}${lasts ? `: ${lasts}` : ''}.`];
    }
    case 'effectEnd': return [effectEndWords(ev)];      // #1907: spent or out of time reads as one plain sentence
    case 'concentration': return [`${n(ev.id)} rolls to keep Concentration on ${ev.name}: ${ev.total} vs DC ${ev.dc}. ${ev.success ? 'Held.' : 'Lost.'}`];
    case 'stood': return [`${n(ev.id)} stands up${ev.free ? '' : ' (half their Speed)'}.`];
    case 'chronicle': return [`Chronicle: ${ev.title}`, 'head'];
    case 'time': return [`Time passes. It is now ${clockText(ev.t ?? S.clock)}.`];
    case 'lightBand': { const w = { dusk: 'Dusk falls.', night: 'Night falls.', dawn: 'Dawn breaks.', day: 'It is full day.' }[ev.band]; return w ? [w, 'head'] : null; }       // #2132: the light outdoors changed with the hour (docs/specs/travel.md, Decision 14)
    case 'rest': case 'restClosed': return [restLine(ev), 'good'];                    // #1582: `open` says a Short Rest stays open for Hit Point Dice (it begins, and `restClosed` finishes it); any other is finished as it is told
    case 'tempHp': return ev.kept ? [`${n(ev.id)} keeps ${ev.tempHp} Temporary Hit Points.`, ''] : ev.amount > 0 ? [`${n(ev.id)} gains ${ev.amount} Temporary Hit Points.`, 'good'] : [`${n(ev.id)} loses their Temporary Hit Points.`, ''];
    case 'claimed': return [`${ev.userName || 'The DM'} now plays ${n(ev.id)}.`];
    case 'released': return [`${n(ev.id)} is free for someone to play.`];
    case 'spawned': return ev.quiet ? null : [`${n(ev.id)} appears.`];
    case 'summoned': { const e = S.entities[ev.id], w = e ? summonedName(S, e) : 'creature'; return [`${n(ev.by)} summons ${/^[aeiou]/i.test(w) ? 'an' : 'a'} ${w}.`]; }
    case 'bonded': return [`${n(ev.id)} is now ${n(ev.to)}'s ${ev.kind}${ev.side ? ` and fights on the ${ev.side}'s side` : ''}.`];
    case 'unbonded': if (ev.why === 'lapsed') return [`${n(ev.id)} no longer obeys ${ev.from !== undefined ? n(ev.from) : 'its master'}.`]; return [`${n(ev.id)} is no longer ${ev.from !== undefined ? `${n(ev.from)}'s` : 'anyone\'s'} companion.`];
    case 'commanded': return [`${n(ev.by)} commands ${ev.ids.length === 1 ? n(ev.ids[0]) : `${ev.ids.length} companions`}${typeof ev.order === 'string' && ev.order ? `: "${ev.order}"` : ''}.`];
    case 'commandedTurn': return [String(ev.text ?? `${n(ev.id)} is yours this turn.`)];
    case 'companionOrder': return [`${n(ev.id)} will act ${ev.order} ${n(ev.by)}${ev.next ? ' from the next round' : ''}.`];
    case 'pocketed': return [`${n(ev.by)} sends ${ev.name ?? n(ev.id)} to a pocket dimension.`];
    case 'recalled': return [`${n(ev.by)} calls ${n(ev.id)} back.`];
    case 'reformed': return [`${n(ev.id)} takes a new form: ${ev.name ?? ev.form}.`];
    case 'delivered': return [`${n(ev.id)} delivers ${n(ev.by)}'s ${SPELLS[ev.spell]?.name ?? 'spell'}.`];
    case 'reasserted': return [`${n(ev.by)} keeps ${n(ev.id)} under control again.`];
    case 'mounted': return [`${n(ev.id)} mounts ${n(ev.mount)}.`];
    case 'dismounted': if (ev.why === 'apart') return [`The DM set ${n(ev.id)} and ${n(ev.mount)} down apart, so ${n(ev.id)} is no longer riding.`];       // #2447: only the DM's placing parts them so
      return [`${n(ev.id)} ${ev.fell ? 'falls off' : 'dismounts from'} ${n(ev.mount)}${{ prone: ': knocked Prone', pushed: ': pushed', pulled: ': pulled', teleport: ': teleported', size: ': its size changed' }[ev.why] ?? ''}.`, ev.fell ? 'bad' : ''];
    case 'companion': return [`${n(ev.id)} ${ev.auto ? 'acts on its own now' : 'waits for its player\'s orders'}.`];
    case 'vanished': {
      const w = { hp0: 'drops to 0 Hit Points and vanishes', master: 'vanishes: its master is gone', leash: 'strays too far and vanishes', dismissed: 'is dismissed', replaced: 'is replaced by a new one', ended: 'ends with its spell' }[ev.why] ?? 'vanishes';
      return [`${ev.name && !known.has(ev.id) ? ev.name : n(ev.id)} ${w}.`, ev.why === 'hp0' ? 'bad' : ''];
    }
    case 'map': return ev.map === 'holding' ? null : [`The scene changes: ${ev.name}.`];       // the holding map is the engine's own (map.js): nobody is told of it
    case 'region': return regionAbove(S?.map, S?.entities, ev.region) ? null : [`The party sees ${ev.name}.`];       // #2016: a roof or ceiling layer's name is not a place the party is in
    // A group came to a place of the world (travel.md; the view sends it only for a place and a group the viewer may know of).
    case 'arrived': {
      const who = (Array.isArray(ev.ids) ? ev.ids : []).map(n);
      if (!who.length || typeof ev.name !== 'string') return null;
      return [`${who.length > 1 ? `${who.slice(0, -1).join(', ')} and ${who[who.length - 1]}` : who[0]} ${who.length > 1 ? 'arrive' : 'arrives'} at ${ev.name}.`];
    }
    case 'check': {
      const fw = findWords(ev), what = fw ? fw.verb : ev.hide ? 'tries to hide' : ev.escape !== undefined ? `tries to break free of ${ev.effect ?? (ev.escape === 'someone' ? 'someone' : n(ev.escape))} (${(ev.skill ?? ev.ability ?? 'a check').replace(/-/g, ' ')})` : ev.what ? `tries: ${ev.what}` : `rolls ${ev.skill ? `${SKILLS[ev.skill].toUpperCase()} (${ev.skill.replace(/-/g, ' ')})` : ev.ability.toUpperCase()}`;
      const how = ev.mode === 'adv' ? ` with Advantage${ev.why?.includes('Help') ? ' (Help)' : ''}` : ev.mode === 'dis' ? ' with Disadvantage' : '';
      const end = fw ? fw.end : ev.success === true ? ' Success.' : ev.success === false ? ' Failed.' : '';
      // Reliable Talent and the like: `floor` is { name, value, was }; the dice show the real face, the d20 counted as `value`.
      const floor = ev.floor ? ` ${ev.floor.name}: the d20 showed ${ev.floor.was} and counts as ${ev.floor.value}.` : '';
      // A Search that holds a mark to find by (Hunter's Mark, #1358): `find` is { why, mode, roll, total, rolls? }, the marked creature's own count of the check's d20s. Said only when the event carries it.
      const f = ev.search && ev.find && typeof ev.find === 'object' ? ev.find : null, gap = f ? f.total - f.roll : 0;
      const mark = f ? ` For the marked creature (${[].concat(f.why ?? 'a mark').join(' and ')}): ${Array.isArray(f.rolls) ? `${f.rolls[0]} and ${f.rolls[1]} with Advantage, the ${f.roll} counts` : `${f.roll}, no Advantage here`}, ${f.roll}${gap ? ` ${gap < 0 ? '-' : '+'} ${Math.abs(gap)}` : ''} = ${f.total}.` : '';
      return [`${n(ev.id)} ${what}${how}: ${ev.total}${ev.dc !== undefined ? ` vs DC ${ev.dc}` : ''}${ev.search ? '' : '.'}${end}${floor}${mark}`];
    }
    case 'noticed': return [`${n(ev.id)} notices a ${ev.name.toLowerCase()}.`];
    case 'triggered': return [setOffWords(n(ev.id), ev)];       // #2108       // #2095: an open pit sets nothing off
    case 'fell': return [fallLine(ev, n)];
    case 'size': return [`${n(ev.id)} is now ${ev.size[0].toUpperCase()}${ev.size.slice(1)}.`];
    case 'burden': return [ev.band === 'clear' ? `${n(ev.id)} is no longer slowed by what they carry.` : `${n(ev.id)} carries ${ev.pounds} lb of ${ev.carry}: ${{ half: 'over half, Speed 10 ft less', over: 'too much, Speed 5 ft at most', drag: 'more than they can drag, Speed 0' }[ev.band]}.`];
    case 'speed': return [ev.feet ? `${n(ev.id)} now has a ${ev.mode === 'walk' ? '' : `${ev.mode[0].toUpperCase()}${ev.mode.slice(1)} `}Speed of ${ev.feet} ft.` : `${n(ev.id)} no longer has a ${ev.mode} speed.`];
    case 'object':
      // A pile of dropped things (E17): never what is on it; the `gear` event names the thing for those who may know it.
      if (ev.verb === 'drop') return [`${n(ev.actor)} ${ev.placed ? 'leaves a pile on the ground' : 'adds to the pile on the ground'}.`];
      if (ev.verb === 'pickup') return [ev.gone ? 'The pile on the ground is gone.' : `${n(ev.actor)} takes something from the pile on the ground.`];
      return [objectLogWords(ev, n, S.map ? gridOf(S.map).dist : null)];
    case 'gear': {
      if (saidByTrade.has(ev)) return null;       // #2120: the trade's own line said it
      const other = ev.with !== undefined && S.entities[ev.with] ? n(ev.with) : null;      // who it went to or came from, if the viewer was told
      const off = ev.unattuned ? ' (no longer attuned)' : '';
      if (ev.why === 'pass' && other) return [ev.taken ? `${n(ev.id)} gave ${other} ${ev.item}${off}.` : `${n(ev.id)} received ${ev.item} from ${other}.`];
      if (ev.why === 'drop') return [`${n(ev.id)} dropped ${ev.item}${off}.`];
      if (ev.why === 'pickup') return [`${n(ev.id)} picked up ${ev.item}.`];
      if (!ev.taken) return [`${n(ev.id)} receives ${ev.item}.`];
      return [goneWords(n(ev.id), ev, off, T.solo || isDM() ? 0 : stillHeld(S, ev, (x) => CONTENT.items[x.item] && itemName(CONTENT.items[x.item], x)))];       // #2095
    }
    case 'coins': { if (ev.why === 'spell') return [spentCoinWords(n(ev.id), ev)]; if (ev.why === 'exchange') return [changedWords(ev, n)]; if (ev.why !== 'dm' && ev.why !== 'loot') return null; const c = Object.entries(ev.taken ?? ev.given ?? {}).map(([k, v]) => `${v.toLocaleString('en')} ${k.toUpperCase()}`).join(', '); return [ev.taken ? `${n(ev.id)} loses ${c}.` : `${n(ev.id)} receives ${c}.`]; }
    case 'bought': return [boughtWords(ev, n, S.shops)];       // #2120
    case 'sold': return [soldWords(ev, n, S.shops)];
    case 'jointOpened': case 'pledged': case 'jointEnded': { const w = jointWords(ev, n, S.shops); return w && [w]; }
    case 'shopShown': case 'shopHidden': case 'shopClosed': case 'goodsRevealed': case 'shopOpened': case 'shopEdited': return saidByTrade.has(ev) ? null : [shopWords(ev, isDM(), S.shops)];
    case 'quoted': return [quotedWords(ev, n, S.shops)];
    case 'checkAsked': if (ev.about) return [askedToHaggle(ev, n, isDM() ? S.shops.map((x) => dmShop(S, x)) : S.shops), 'private']; return SC.describe(ev);       // to haggle over a line (docs/specs/shops.md, Decision 6)
    case 'took': return [tookWords(ev, n, S.shops)];
    case 'revealed': return [`${n(ev.id)} comes into view!`, 'head'];
    case 'concealed': return [`${n(ev.id)} is now hidden from the players.`];
    case 'hid': return [`${n(ev.id)} is hidden.`];
    case 'unhidden': return [ev.why === 'found' ? `${n(ev.id)} has been found${ev.by ? ` by ${n(ev.by)}` : ''}!` : ev.why === 'attack' ? `${n(ev.id)} gives itself away by attacking!` : ev.why === 'spell' ? `${n(ev.id)} gives itself away by casting!` : `${n(ev.id)} is heard and no longer hidden.`, 'head'];
    // Magic items (E18): a use, putting on and taking off, Attunement. A creature the viewer does not control is told what was used, never its charges.
    case 'item': if (ev.auto) return [`${n(ev.id)}'s ${ev.item} is switched off.`];
      return [`${n(ev.id)} uses ${ev.item}: ${ev.use}${ev.target ? ` on ${n(ev.target)}` : ''}${ev.charges !== undefined ? ` (${ev.charges}/${ev.max} charges left)` : ''}${ev.consumed ? ', used up' : ''}.`];
    case 'shield': return [`${n(ev.id)} ${ev.on ? 'takes up' : 'puts away'} their ${ev.item ?? 'Shield'}.`];
    case 'equip': return [`${n(ev.id)} ${ev.on ? 'readies' : 'puts away'} ${Object.hasOwn(CONTENT.weapons, ev.key) ? `${/^[aeiou]/i.test(ev.item) ? 'an' : 'a'} ` : ''}${ev.item}${ev.minutes ? ` (${ev.minutes === 1 ? '1 minute' : ev.minutes + ' minutes'})` : ''}.`];
    case 'attuning': return [ev.cleared ? `${n(ev.id)} no longer means to attune to anything.` : ev.end ? `${n(ev.id)} will end their Attunement to ${ev.item} at the next Short Rest.` : `${n(ev.id)} will attune to ${ev.item} at the next Short Rest.`];
    case 'attuned': return [ev.failed ? `${n(ev.id)} couldn't ${ev.end ? 'end the Attunement to' : 'attune to'} ${ev.item}: ${ev.failed}` : `${n(ev.id)} ${ev.end ? 'is no longer attuned to' : 'is now attuned to'} ${ev.item}.`];
    case 'light': return [ev.bright || ev.dim ? `${n(ev.id)} carries ${ev.name ? `a ${ev.name.toLowerCase()}` : 'a light'}.` : `${n(ev.id)}'s light goes out.`];
    case 'follow': return [ev.leader ? `${n(ev.id)} follows ${n(ev.leader)}.` : ev.why === 'fell' ? `${n(ev.id)} fell and stops following ${n(ev.was)}.` : ev.why ? `${n(ev.id)} stops following ${n(ev.was)}: ${ev.why}${ev.hazard ? ` (${ev.hazard})` : ''}.` : `${n(ev.id)} stops following ${n(ev.was)}.`];
    case 'formation': return [ev.shape === 'custom' ? `Places behind ${n(ev.id)} were changed.` : `The party walks behind ${n(ev.id)} ${SHAPE_WORDS[ev.shape] ?? 'in a formation'}.`];
    case 'marchingOrder': return [`Marching order: ${ev.order.map(n).join(', ')}.`];
    case 'rewound': return [`The DM took the table back to ${ev.to === 'rest' ? 'the last rest' : 'the start of the fight'}.`, 'head'];
    case 'conclusion': return [logLine(ev, name), 'head'];
    case 'levelReady': return [`${n(ev.id)} has enough experience to reach level ${ev.level}.`, 'good'];
    case 'conclusionSkipped': return ['The fight gives no rewards.'];
    case 'conclusionReady': return ['The fight is over. Its rewards are waiting for you.', 'head'];
    case 'xp': case 'conclusionEdited': return null;
    // Ability scores rolled at the table (scores.js): the numbers only for the DM and the roller; the rest are told that it happened.
    case 'scoresRolled': return [ev.sets ? `Ability scores rolled: ${ev.sets.map((x) => x.total).join(', ')}.` : 'Someone rolled their ability scores.'];
    case 'scoreRerolled': return [ev.from ? `Ability score ${ev.index + 1} rolled again: ${ev.from.total}, then ${ev.to.total}; ${ev.stands === 'old' ? 'the first stands' : 'the new roll stands'} (${ev.total}).` : 'Someone rolled one ability score again.'];
    // Hit Points rolled at a rolled table (hitpoints.js): told to everyone, each die shown.
    case 'hpRolled': return [`${ev.name} rolls Hit Points: ${(ev.levels ?? []).map((l) => `${l.className} ${l.level}: ${l.dice.map((d) => (d.drop ? `${d.value} (rolled again)` : d.low ? `${d.value} (fixed value instead)` : d.value)).join(' then ')} of d${l.die} = ${l.hp}`).join('; ')}. +${ev.total} in all.`];
    case 'hpRerolled': return [`${ev.name} rolls Hit Points again for ${ev.levels[0].className} ${ev.levels[0].level}: ${ev.from}, then ${ev.levels[0].value} (${ev.levels[0].hp} Hit Points).`];
    case 'undone': case 'redone': return [undoWords(ev, T.solo || isDM()), 'head'];
    // The transcript of a scene, one line each, until the scene screen is built.
    // #1830: narration (Read aloud) is the words alone; the DM's typed line, "As the DM", reads "DM: ..." (logview.js `sayWords`).
    case 'say': return sayWords(ev);
    default: return holdWords(ev, n) ?? turnMovedWords(ev, n) ?? HO.describe(ev) ?? SC.describe(ev) ?? ADV.describe(ev) ?? travelWords(ev, n, isDM());       // handouts and private notes; scenes
  }
}
// The floating text an event throws, as [id, text, class], or null.
function floatOf(ev) {
  if (isWallAttack(ev)) return wallFloat(ev);
  if (ev.type === 'attack') return !ev.hit ? [ev.target, 'Miss', 'miss'] : ev.crit ? [ev.target, 'Critical!', 'crit'] : null;
  if (ev.type === 'damage') return [ev.target, ev.amount ? `−${ev.amount}` : 'Immune', 'dmg'];
  if (ev.type === 'heal') return [ev.target, `+${ev.amount}`, 'heal'];
  if (ev.type === 'save' && ev.success) return [ev.id, 'Saved', 'miss'];
  if (ev.type === 'note') return [ev.id, ev.text, 'crit'];
  if (ev.type === 'std') return [ev.id, ev.action, ''];
  if (ev.type === 'cond') return [ev.id, conditionName(ev.cond), ''];
  if (ev.type === 'down') return [ev.id, 'Down!', 'dmg'];
  if (ev.type === 'revealed') return [ev.id, 'Spotted!', 'crit'];
  if (ev.type === 'cast') return [ev.actor, ev.name, ''];
  if (ev.type === 'deathSave') return [ev.id, `Death Save ${ev.roll}`, ev.roll >= 10 ? 'heal' : 'dmg'];
  return null;
}
// An event plays: its log line, its floating text, and where the camera goes. With pace `instant` the floaters are
// staggered by 0.28 s as they always were; on a beat they come when the beat does.
// Whom the camera goes to in a new place: the selected creature if it is still there (a module's Begin may have replaced the ready-made heroes), else the first of the party.
// #1731: a level whose name already carries its depth ("the cellars (-30 ft)") is not followed by the same figure again: "down to the cellars (30 ft)".
const saidOnce = (t) => (typeof t === 'string' ? t.replace(/\((-?\d+) ft\) \((\d+) ft\)(?=\. Tap again$)/, (m, a, b) => (Math.abs(+a) === +b ? `(${b} ft)` : m)) : t);
// The renderer has no figure for anyone yet when the first update of a table is done (`focus` then returns false and does nothing):
// the first look waits, a frame at a time, until the figure is there and `focus` returns true (#1737). Gives up after about two seconds (a creature the viewer is not shown has none).
function lookWhenDrawn(id, tries = 40) {
  if (!id || !S) return;
  if (firstLook(S)) return;
  if (tries > 0) setTimeout(() => lookWhenDrawn(id, tries - 1), 50);
}
// #2339: the first look at a map takes in the viewer's own heroes, else the party. A phone's far first view of a place comes in to them; the tilt and turn stay. false: no figure yet.
function firstLook(st) {
  const player = !isDM() && !T.solo, ids = firstHeroes(Object.values(st?.entities ?? {}), { own: player ? mine : null, first: selId });
  if (!ids.length || !R.focus(ids[0], true, player ? 'hero' : 'first')) return false;       // #2344, #2352: a player's own hero, or the party while they have none, is looked at from the ordinary tilt
  if (ids.length > 1) R.frame(ids, clearMap(), { snap: true });
  return true;
}
const partyFocus = (st) => (st?.entities[selId]?.pos ? selId : Object.values(st?.entities ?? {}).find((e) => e.side === 'party' && e.pos)?.id);
// #1823: on a narrow screen the start of a turn the viewer plays shows the hero with the foes nearest it, not the hero alone with the foes half off the edge: the middle slides towards them and the camera
// comes in or pulls back (#2198: in from a far start, no nearer than the ordinary look at one hero, and not over a zoom of the player's own in this fight), never past the zoom a player may use, the hero and every foe shown whole in the clear part of the map (nexttarget.js `fitCamera`, the renderer's `frame`). Only creatures of the viewer's own state are
// looked at, never a hidden one. Where all of them show already, or none can be fitted, this does nothing and the caller looks at the hero as before. The view then belongs to the player: a pan or a zoom of theirs drops the move.
const NARROW_PX = 600, FRAME_FOES = 12, FRAME_REACH = 14;       // a phone's width (style.css); the foes nearest the hero it tries to fit (#1837: all of a fight's, not six: the 7th and 8th stood cut by the edge with the zoom still to give; `fitCamera` lets the farthest go where they do not fit); and how far off (hexes: 70 ft) a foe is one that belongs to the turn
// #1837: `refit` is the same look asked again when the clear part of the map has changed (the hint bar grows when an attack is armed): the renderer does it only while the player has not panned, zoomed or turned the view since; `turnFramed` is the hero whose turn-start look is
// still the camera's, and Next target (which brings one creature to the middle) lets it go.
let turnFramed = null, framedAt = 0;
const FRAME_EASE_MS = 1500;       // #2249: how long the camera may still be easing to a turn's look
function turnFrame(id, refit = false) {
  const e = S?.entities[id];
  if (innerWidth > NARROW_PX || !e?.pos || (isDM() ? !(e.side === 'party' && e.kind === 'pc') : !mine(e))) return false;
  const G = gridOf(S.map), near = turnFoes(S.entities, e, { dist: (a, b) => G.dist(a, b), hostile, reach: FRAME_REACH, most: FRAME_FOES });
  if (!near.length) return false;
  const got = R.frame([id, ...near], { ...clearMap(), clear: edgeButtons() }, { snap: reducedMotion(), refit, near: true });
  if (!refit) { turnFramed = id; framedAt = performance.now(); }
  return got;
}
// #2103: at a fight's start the DM's camera goes to the fight. A creature left selected on another storey would keep its ceiling over (or under) it: the creature up is selected then, as "Go to active" does.
// #2249: and it takes in the fight's creatures, as a phone's turn look does (`turnFrame`, the renderer's `frame`): it comes in or pulls back as far as it must. Once: the first turn's own event leaves this look alone
// (`fightOpened`), and nothing asks for it again, so a view the DM has moved since stays. Where all show already and none can be fitted better, the view is left as it is.
// A wide screen only: a phone looks at the creature up as it did, and its own turns are framed by `turnFrame`.
let fightOpened = null;
function lookAtFight() {
  const up = S.entities[current(S)];
  if (!up?.pos) return;
  if (otherStorey(S.entities[selId], up) && !placingStays(mode, S, selId)) select(up.id);
  placeLook = null; refresh(); fightOpened = null;
  if (innerWidth <= NARROW_PX) return void R.focus(up.id, reducedMotion());
  const G = gridOf(S.map), ids = fightLookIds(S, up.id, (a, b) => G.dist(a, b)), rect = clearMap();
  fightOpened = up.id; turnFramed = null;
  if (!R.frame(ids, rect, { snap: reducedMotion(), near: true }) && outOfView(ids, Object.fromEntries(ids.map((id) => [id, R.bodyOf(id)])), rect).length) R.focus(up.id, reducedMotion());
}
// #2345: at a fight's start the DM's wide screen puts the turn order beside the map (tracker.js `opensTurns`; Setup's "Open the turn order when a fight starts").
let turnsOpenedFor = null;
function turnsByItself(ev) {
  const fight = S.encounter?.id ?? null, k = currentK();
  if (!S.encounter || T.readOnly || ED.on || !opensTurns({ event: ev.type, dm: isDM(), solo: !!T.solo, width: innerWidth / k, height: innerHeight / k, wanted: prefs.get('hextable.turnsOnFight') !== false, screen: D.isOpen || D.fanned, aiming: mode !== MOVE, question: questionUp(), fight, done: turnsOpenedFor })) return;
  if (D.stand()) turnsOpenedFor = fight;
}
// #2137: the dark under sight `rooms` and `los`, told to the players whose hero it hurts (hints.js): once for each hero and fight, and again after the light outdoors changes.
const darkTold = new Set();
const darkHero = (e) => ({ name: shownName(S, e), lit: !!e.light, darkvision: e.senses?.darkvision ?? 0, torch: ((r) => (r.why ? null : r.label))(lightRow({ ...S, encounter: null }, e)) });
function darkSay(ev) {
  if (ev.type === 'lightBand') darkTold.clear();
  if (!(T.solo || !isDM()) || !saysDark(S.settings)) return;
  const isHero = (id) => { const e = S.entities[id]; return !!e && e.kind === 'pc' && e.side === 'party' && !e.dead && mine(e); };
  const night = nightWords(ev, S.settings, Object.keys(S.entities).filter(isHero).map((id) => darkHero(S.entities[id])));
  if (night) toast(night, true, 6000);
  const d = darkAttack(ev, isHero), key = d && `${S.map.id}|${S.encounter?.id}|${d.hero}`;
  if (!d || darkTold.has(key)) return;
  darkTold.add(key);
  toast(darkAttackWords({ kind: d.kind, hero: darkHero(S.entities[d.hero]), foe: name(d.foe), magic: (S.effects ?? []).some((fx) => fx.terrain?.dark) }), true, 6000);
}
// #2449: a player worked an object: the DM's screen says so (objectuse.js `workedWords`), and a tap on the words shows where. The hosted DM still gets no last-thing line (the log has it all): this is this one kind of
// news, and it goes by itself, sooner in a fight.
function workedSay(ev, line) {
  const words = workedWords(ev, line, { dm: isDM(), solo: !!T.solo, played: !!playedByOther(S.entities[ev.actor]), own: USES_SENT.took(ev) });
  if (!words) return;
  const o = S.map.objects?.find((x) => x.id === ev.object);
  toast(o?.at ? `${words} Tap to look.` : words, true, S.encounter ? 3500 : 7000);
  const el = $('toast'); if (o?.at && !el.hidden) { el.classList.add('di-tap'); el.onclick = () => { el.hidden = true; showArea({ level: o.level, hexes: [cellKey(o.at)] }); }; }
}
function beat(ev, ctx) {
  if (!S) return;
  if (ev.type === 'form' && ev.form) prefs.set(formsKey(ev.id), rememberForm(prefs.get(formsKey(ev.id)), ev.form));       // #2198
  played.push({ type: ev.type, t: performance.now(), hp: TL.shown()?.entities[ev.target ?? ev.id]?.hp }); played.splice(0, Math.max(0, played.length - 80));
  WAIT.beat(ev);
  const line = describe(ev);
  const logged = LV.add(ev, line, S.clock); FB.shown(line, ev.type);
  if (ev.type === 'undone' && !T.solo && !isDM() && line) toast(rollTaken ? `The DM took your roll back${ev.label === 'the last step' ? '' : `: ${ev.label}`}.` : line[0], true, rollTaken ? 6000 : 4500);      // KT50: a phone is told that the DM took a step back; #2244: and that it was their roll
  if (T.solo || !isDM()) { LL.feed(LLS, farNews(lastLineEvent(ev, T.solo || isDM())), line, { owns: lastLineOwns(ev, llOwns), now: Date.now(), entry: logged ?? null }); lastLineSync(); }
  if (ev.type === 'handoutShown' && !T.solo && !isDM()) handoutTold(ev, logged);       // #2304: sent only to those it is shown to
  if (ev.type === 'deathSave' && (T.solo || !isDM()) && S.entities[ev.id] && mine(S.entities[ev.id])) toast(`${shownName(S, S.entities[ev.id])}, Death Save: ${deathRollWords(ev)}`, true, 6000);       // #2090: the engine rolls it, so the hero's player is told the number, with dice off too
  if (ev.type === 'burden' && line && (T.solo || !isDM()) && S.entities[ev.id] && mine(S.entities[ev.id])) toast(line[0], true, 4500);      // #2381: what a hero carries changed their Speed: told to their own player, in the log's words
  if (ev.type === 'std' && S.entities[ev.id] && mine(S.entities[ev.id]) && spentWords(S.entities[ev.id], ev)) toast(line[0], true);      // the cost of Flurry of Blows, and what is left
  if (ev.type === 'jumped' && !T.solo && isDM()) { const said = wentNotice(ev, name); if (!WAYS_SENT.took() && said) toast(said, true, 6000); }       // #2404: a player's Go there moved the party and the clock
  if (restSaid(ev, line)) toast(line[0], true, 4500);      // #2392: a Long Rest is told on every screen: the atlas and the road scene lie over the log and the last line
  if (fellToast(ev) && line) toast(line[0], true, 4500);      // #2010: a fall through a pit or trapdoor is told on every screen that was sent it, the DM's too, as the log tells it
  { const nt = noticeToast(ev, line, { map: S.map, items: ctx?.update?.items }); if (nt && (T.solo || !isDM() || ev.type === 'skipped')) toast(nt.text, true, nt.ms); }      // #2041: a room the DM showed, a turn the DM skipped: told on the phones, not only in the log (the DM who did the first needs no toast; the second is public)
  const tide = tideSay(ev);
  if (tide) toast(tide.toast, true, TIDE_MS);       // #1887: a tide moved at the start of a round, in a short line (the log has the longer one); #1900: as long as the game's other important words (a refusal's 4500 ms), not three seconds: a player who looked away learns of it from the log as well
  darkSay(ev);       // #2137
  if (ev.type === 'object') workedSay(ev, line);
  const f = floatOf(ev), words = f && savedFloat(ctx.update.events, ev, f[1]);       // #2457: a save and its damage are one number
  if (words) {
    if (floatRun.id !== ctx.update.id) floatRun = { id: ctx.update.id, n: 0 };
    R.floater(f[0], words, f[2], floatDelay(floatFree, f[0], performance.now() / 1000, ctx.instant ? floatRun.n++ * 0.28 : ctx.land ?? 0), ctx.land ?? 0);       // #2084: two numbers over one creature do not overlap; #2245: "Miss" and "Critical!" wait for the blow
  }
  if (ev.type === 'encounterStart' && isDM()) turnsByItself(ev);       // #2345: before the look at the fight below, so that it takes the drawer into account
  // A commanded creature's turn is its player's (A2): say so, and hand the card to them. `commandedTurn` is sent to that player alone.
  // A foe the party's caster holds by a Dominate spell (#1703): the prompt may come before the view marks it theirs (`commanded`), so it is said and the creature selected either way.
  if (ev.type === 'commandedTurn' && S.entities[ev.id] && (mine(S.entities[ev.id]) || !isDM())) { select(ev.id); R.focus(ev.id, false, true); toast(String(ev.text ?? 'Its turn is yours.'), true); }
  else if (['pocketed', 'recalled', 'mounted', 'dismounted'].includes(ev.type) && line && S.entities[ev.by ?? ev.id] && mine(S.entities[ev.by ?? ev.id])) toast(line[0], true);
  if (ev.type === 'claimed' && S.entities[ev.id] && S.entities[ev.id].owner === T.you?.userId && !isDM()) { select(ev.id); R.focus(ev.id, true); }       // #1731: a player who takes a hero is shown it, never a bare dark map
  else if (ev.type === 'turn' && ev.id) { const opened = fightOpened === ev.id; fightOpened = null; if (mine(S.entities[ev.id]) && S.entities[ev.id].kind === 'pc' && !placingStays(mode, S, selId)) select(ev.id); if (!isDM()) { if (!turnFrame(ev.id)) R.focus(ev.id, false, true); } else if (followTurn() && !opened && !turnFrame(ev.id)) R.focus(ev.id, reducedMotion(), true); }      // #1802: the DM's view follows a turn change unless the setting is off (Go to active and G always work); a player's is as before
  else if (ev.type === 'encounterStart' && isDM() && followTurn()) lookAtFight();
  else if (ev.type === 'map' || ev.type === 'begun') R.focus(partyFocus(S), true);     // a new place: look at the party
  if (ev.type === 'claimed' && S.entities[ev.id]?.owner === T.you?.userId && !isDM()) R.focus(ev.id, true, 'hero');       // #2344: and on a phone it is come in to, from the ordinary tilt
}

// ---------- state updates ----------
let rollTaken = false;      // #2244: the player's dice card was up when the DM's Undo came
const copyAsked = new Map();      // #2299: the copies this player waits for (spellpicks.js `copyAnswers`)
let settingsSeen = null, heldAim = null;       // #2161: the weapon that was armed when an update put it down (flurry.js `stillArmed`)
function onUpdate(state, events, fresh) {
  const first = !S || fresh;
  if (first) { known.clear(); stoodOut.clear(); fellHeard.clear(); }
  const hadOffer = new Set(first ? [] : offers(S).map((o) => o.id));      // who held movement from an Opportunity Attack before this update
  for (const e of Object.values(S?.entities ?? {})) known.set(e.id, shownName(S, e));      // what a creature that vanishes in these events was called
  const hadAsk = !first && askUp(S, isDM());
  const setSay = first ? '' : settingChangeWords(settingsSeen, state.settings);       // #2012: a table rule that changed is told to every screen, in the words the desk shows for it (a solo table hands over the one state it changes in place, so the last settings seen are kept as a copy)
  const diceSay = first || (settingsSeen?.outsideDice ?? 'off') === (state.settings.outsideDice ?? 'off') ? '' : settingChangeWords({ outsideDice: settingsSeen?.outsideDice }, { outsideDice: state.settings.outsideDice });
  const diceOn = !!diceSay && outsideOn(state.settings) && !outsideOn(settingsSeen);
  settingsSeen = { ...state.settings };
  S = state; stamp++; dryCache.clear();
  if (first) copyAsked.clear();
  hearCopies(events, first);
  { const said = copyAnswers(copyAsked, state, events, (e) => !T.solo && !isDM() && mine(e)); if (said.length) setTimeout(() => toast(said.join(' '), true, 6000), 0); }       // #2299: the DM's answer to a copy this player asked for
  if (diceSay) LV.add({ type: 'settingSaid' }, [diceSay, 'head', 'explore'], S.clock);       // outside dice turned on or off: every seat's log says it
  if (events?.length) rollTaken = !first && !isDM() && DI.up() && events.some((e) => e.type === 'undone');
  DI.heard(events);
  if (!first && !isDM() && DI.up() && events.some((e) => e.type === 'rewound')) { DI.refresh(); toast('The DM took the table back.', true, 4000); }      // the question is withdrawn with the fight (Decision 7)
  hearFalls(fellHeard, S.map?.id, events);
  AT.heard(events);
  NV.calm(calmNow()); if (T && !T.solo) NV.stateVersion(S.version, VERSION);      // #2031
  if (moduleWait && S.campaign?.modules?.[moduleWait.alias]?.begun != null) moduleWait.done({ ok: true });
  if (refreshAsk && Date.now() - refreshAsk.at > 8000) refreshAsk = null;
  if (refreshAsk) { const say = refreshReport(events, (id) => known.get(id) ?? S.entities[id]?.name ?? 'Someone', refreshAsk); if (say) { refreshAsk = null; toast(say, !/Not refreshed/.test(say)); } }
  for (const e of Object.values(S.entities)) known.set(e.id, shownName(S, e));
  if (mode.kind === 'place' && events?.some((ev) => ev.type === 'placed' && ev.id === selId)) mode = MOVE;       // #2202: accepted
  if (events?.some((ev) => ev.type === 'moved' && S.entities[ev.id]?.side === 'party')) shownLook = null;
  if (placeAsk && isDM()) for (const ev of events) {       // #2157
    const e = (ev.type === 'spawned' || ev.type === 'placed') && !ev.quiet ? S.entities[ev.id] : null;
    if (!e?.pos || e.pos.q !== placeAsk.hex.q || e.pos.r !== placeAsk.hex.r || Date.now() - placeAsk.at > 8000) continue;
    placeAsk = null; toast(placedWords(shownName(S, e), under(S.map, e.pos)?.level, e.pos.z ?? 0, ev.type === 'spawned' ? 'added' : 'placed'), true, 6000); break;
  }
  for (const ev of events) if (ev.type === 'manual' && ev.sentHome !== undefined) toast(String(ev.text), false, 9000);       // a hero gone home (the send-off): the DM's alone
  for (const ev of events) if (ev.type === 'note' && ev.why === 'joinFight') { toast(String(ev.text), true, 6000); if (typeof ev.id === 'string' && S.encounter) stoodOut.set(ev.id, { enc: S.encounter.id, text: String(ev.text) }); }      // a hero who could not get into the fight (`joinFight`): said to every screen, and kept as a line on the hero's owner's screen while it stands outside (#2051: a phone showed no turn and no hint)
  { const ch = leadChange(first ? null : leadsSeen, S, events); leadsSeen = leaderIds(S);       // #1945 (T3b): a new leader is in the log, and the player who led before is told (not the one who took it, who knows)
    for (const t of ch.takes) { takesLead.add(t.ev); const l = S.entities[t.id]; if (l && !mine(l) && ch.left.some((id) => S.entities[id] && mine(S.entities[id]))) toast(takesLeadWords(shownName(S, l)), true, 4500); } }
  { const say = GM.stoppedWords(events, (id) => (T.solo || !isDM()) && mine(S.entities[id])); if (say) toast(say, true); }      // #1908: followers left behind by a leader who fell or walked on: said once, to the player who leads (the DM's own desk has the log)
  { const lost = (events ?? []).filter((ev) => ev?.type === 'follow' && !ev.leader && ev.why && ev.was !== undefined && S.entities[ev.id] && (T.solo || !isDM()) && mine(S.entities[ev.id]) && !(S.entities[ev.was] && mine(S.entities[ev.was])));       // #2010: a follower's "stops following" is told to the player of the follower (the leader's player has the line above)
    if (lost.length) toast([...lost.map((ev) => describe(ev)?.[0]).filter(Boolean), GM.helpWords(S, lost)].filter(Boolean).join(' '), true, GM.helpWords(S, lost) ? 9000 : 4500); }
  { const solo = T.solo || !isDM(), walked = solo || (lastMove && Date.now() - lastMove.at < 8000);       // #2180: whoever leads (the DM too, for a walk just sent from here) is told who dropped off and why
    const gone = walked ? GM.toldStops(events, (id) => !!S.entities[id] && mine(S.entities[id]), solo) : [];
    if (gone.length) sayWalk([...gone.map((ev) => describe(ev)?.[0]).filter(Boolean), GM.helpWords(S, gone)].filter(Boolean).join(' ')); }      // #2210: and once, what gets them past a trap
  if (setSay) toast(setSay, true, 4500);
  if (diceOn) diceOffer(setSay);
  TL.setPace(pace());
  if (first) {
    ADV.fresh(state); TC.fresh();
    LV.reset(); LLS = LL.create(); selId = null; mode = MOVE; chron = []; olderTl = []; seeded = false; SC.fresh(); AT.fresh(); AW.fresh(); RP.fresh(); DI.fresh(); LG.fresh(); AP.fresh(); CP.fresh(); DF.fresh(); CC.fresh(); D.reset(); HC.reset(); LC.reset();
    if (!(pendingModule && !T.solo && isDM())) splashDone();       // #2019: a table hosted with a module stays covered until the party is on the module's map
    if (T.solo) { MODELS.resume(); MP?.reload(); } else MODELS.hosted();
    if (hostFresh && !T.solo && isDM()) HC.open();
    hostFresh = false;
    QE.fresh();
    if (!T.solo && isDM()) T.history({ types: ['chronicle'], limit: 200 });
    if (!T.solo) T.history({ types: SCORE_EVENTS, limit: 200 });      // this member's own rolled scores, for the build sheet (the answer is in T.on.history)
    if (T.solo) { QE.events(soloRecall(SCORE_EVENTS, Infinity)); QE.scoresChecked(); }
    if (T.solo) { seeded = true; LV.seed(toLines(recall(S, { limit: Infinity }))); }      // the whole timeline is here: a reload rebuilds the groups
  }
  if (first && pendingModule && !T.solo && isDM()) runHostModule();
  if (first && pendingMap && isDM()) sendPendingMap();      // the lobby's chosen map, once the new table has its first state
  if (first && T.saveKey === WORKSHOP_KEY) queueMicrotask(() => ED.start());       // Make a map: the editor is what was asked for (start-page.md S3)
  if (first) { SHOP.reset(); SHOPS.reset(); }
  markTrades(events);
  SHOP.events(events); SHOPS.events(events);
  QE.events(events);
  TD.events(events);      // a player's note asking to level up becomes a card (the DM's state has no timeline); TD.sync runs in the render below
  ASKS.feed(events, fresh); ASKS.sync();
  SC.events(events);
  AP.updated(events);
  RC.updated();
  if (first || (events ?? []).some((ev) => S.entities[ev.actor ?? ev.id]?.side === 'party')) { placeLook = null; $('adv-chip').hidden = true; }      // #2055: the party's next action plays
  // #1255: a Hit Die spent at an open Short Rest says what it rolled, whoever's it was (the creature's player, or the DM in solo).
  for (const ev of events) {
    const asked = ev.type === 'heal' && Array.isArray(ev.dice) && Date.now() - (dieAsked.get(ev.target) ?? 0) < 8000, t = asked ? S.entities[ev.target] : null;
    if (asked) dieAsked.delete(ev.target);
    if (t && S.restOpen && mine(t)) toast(`${name(t.id)} rolled ${faceSum(ev.dice)}${ev.bonus ? ` ${ev.bonus < 0 ? '-' : '+'} ${Math.abs(ev.bonus)}` : ''} and regains ${ev.amount} Hit Points (${t.hp}/${t.maxHp}, ${t.hd ?? 0} Hit Point ${t.hd === 1 ? 'Die' : 'Dice'} left).`, true, 4500);
  }
  for (const ev of events) if (ev.type === 'chronicle') chron.push({ t: S.clock, ...ev });
  if (!S.entities[selId]) {
    const picks = Object.values(S.entities).filter((e) => e.kind === 'pc' && (isDM() ? !playedByOther(e) : e.owner === T.you.userId)), own = picks.find((e) => !e.dead) ?? picks[0];      // #2367: a living hero before a dead one       // #1809: the DM's first pick is a hero nobody plays, else nobody
    selId = own?.id ?? null;
  }
  if (confirming) { confirming = 0; mode = MOVE; }       // #750: the table took the confirm
  if (mode !== MOVE && mode.kind !== 'legendary' && !placingStays(mode, S, selId) && (!S.entities[selId] || !up(S.entities[selId]))) mode = MOVE;      // #895: the DM's legendary aim is the window's, not the selected creature's (legendary.js puts it down when the window moves on)
  if (mode.kind === 'drift' && !drifters(S, S.entities[selId]).some((d) => d.id === mode.effect)) mode = MOVE;      // #1103: the drift is put down once it is made or no longer due
  if (mode.kind === 'owed' && !offerOf(S, S.entities[selId])) mode = MOVE;
  if (mode.kind === 'leap' && (!S.entities[selId] || leapState(S, S.entities[selId]).why || (mode.spell && !leapState(S, S.entities[selId]).spellFree))) mode = MOVE;      // #818: the leap is put down when it can't be made now
  // A player is shown the movement an Opportunity Attack gave as soon as it comes: their creature is selected and looked at (the DM keeps their own choice; solo is both).
  if (!isDM() || T.solo) { const o = offers(S).find((x) => !hadOffer.has(x.id) && mine(S.entities[x.id])); if (o) { select(o.id); R.focus(o.id); } }
  if (mode.kind === 'attack') heldAim = { mode, sel: selId, turn: turnKeyNow(), modeSeq };
  if (mode.kind === 'attack' || mode.kind === 'famAttack' || (mode.kind === 'feature' && !mode.area) || (mode.kind === 'action' && !mode.area) || (mode.kind === 'spell' && !mode.keep)) mode = MOVE;
  UC.updated(S, events);       // #1918: the walk for a use is followed by the use; an open card is drawn again
  { const back = rearmWalk(); if (back && (mode === MOVE || mode === back)) mode = back; }       // #1856: the attack the walk was for is armed again
  // Attacks a feature granted (Flurry of Blows) are armed for the player at once, and again after each strike, so a tap on a foe makes them (flurry.js).
  { const me = S.entities[selId], fl = me && mine(me) && up(me) ? rearm(S, me, events) : null; if (fl && mode === MOVE) mode = fl; }
  // #2161: Extra Attack. The weapon stays armed while the Attack action has an attack left; a question in between (Divine Smite, Shield) is waited for, and a choice made meanwhile wins.
  if (heldAim && (heldAim.sel !== selId || heldAim.turn !== turnKeyNow() || heldAim.modeSeq !== modeSeq)) heldAim = null;
  if (heldAim && !S.prompt && !S.pending) { const me = S.entities[selId], back = me && mine(me) && up(me) ? stillArmed(S, me, heldAim.mode) : null; if (back && mode === MOVE) mode = back; heldAim = null; }
  if (hadAsk && !askUp(S, isDM())) { RP.refresh(); DI.refresh(); }      // #2001: a question answered (by the desk, for the player) closes its card at once, not after the beats queued behind it
  clearTimeout(aiTimer); aiDue = false;
  aiSent = null;
  tookBack = events.some((e) => e.type === 'undone' || e.type === 'redone');     // a monster would only do the same again
  // Undo and redo take the table back, and a question waiting for an answer must not sit behind queued beats: both show at once.
  const urgent = !!(S.prompt || S.pending);
  hurry = hurryHolds(S, hurry, { broken: first || tookBack });      // #1860; #1886: a question holds it, an undo, a redo or a table sent anew (a reconnect) ends it
  snapping = first || tookBack || urgent || hurrying(hurry);
  // A companion that vanished fades like a creature removed: the renderer reads that event (the engine sends `vanished` for it).
  // A creature summoned appears as one spawned does: the renderer reads `spawned` (the `quiet` one has no log line of its own).
  const beats = events.flatMap((ev) => (ev.type === 'vanished' ? [ev, { type: 'removed', id: ev.id }] : ev.type === 'summoned' ? [ev, { type: 'spawned', id: ev.id, quiet: true }] : [ev]));
  TL.push(S, beats, { first, fresh: first, flush: tookBack || urgent, instant: tookBack || urgent || hurrying(hurry) });
  KB.update((id) => events.some((ev) => ev.id === id || ev.actor === id), urgent);      // the keys' step waits for this (keyboard.md)
  snapping = false;
  if (D.isOpen && D.tab === 'sheet' && events.some((ev) => (ev.type === 'gear' || ev.type === 'item') && ev.id === selId)) refresh();      // #2103: a count on the open sheet (a potion drunk) follows its update, as the log does, not the end of the beats
  syncPlaying();
  turnAlert(true);
}
// ---------- "your turn" alert (#1806) ----------
// Whose turn this screen must act on: a player's own hero; the DM's: a foe that the screen's auto-play does not take, and in solo a hero too (the DM is the player there).
const baseTitle = document.title;
let turnNow = null, turnSeen = false;
const pageAway = () => { try { return document.hidden || !document.hasFocus(); } catch { return false; } };
const waitsOnMe = (e) => {
  if (!T) return false;
  if (!isDM()) return playsIt(S, e, T.you.userId);
  const auto = autoPlays(S, e.id, { offline: offlineOf });
  return e.side === 'party' ? !!T.solo && !auto : !($('dm-auto').checked && auto);
};
function tone() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    turnTone ??= new AC(); const c = turnTone, o = c.createOscillator(), g = c.createGain(), t = c.currentTime;
    o.type = 'sine'; o.frequency.value = 880; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.4);
  } catch { /* no audio here: the title and the buzz are enough */ }
}
let turnTone = null;
// `starting`: the turn has just become this viewer's (buzz, tone). The title follows state and focus alone, so it clears when the page is focused or the turn ends.
function turnAlert(starting = false) {
  const id = S ? yourTurnId(S, waitsOnMe) : null;
  const began = !!id && id !== turnNow && turnSeen && starting;
  turnNow = id; turnSeen = true;
  const marked = turnAlertOn() && !!id && pageAway();
  if (document.title !== turnTitle(baseTitle, marked)) document.title = turnTitle(baseTitle, marked);
  if (!began) return;
  if (turnAlertOn() && !reducedMotion()) { try { navigator.vibrate?.([120, 60, 120]); } catch { /* not supported */ } }
  if (turnSoundOn()) tone();
}
for (const ev of ['focus', 'blur']) window.addEventListener(ev, () => turnAlert());
document.addEventListener('visibilitychange', () => turnAlert());

const offlineOf = (uid) => !!T && !T.solo && (T.lobby?.members ?? []).some((m) => m.id === uid && m.online === false);
// #1990: a connected person plays this creature (its player, or its master's, at the table now; a solo table's one person plays all). Not one with no player, or whose player's link is lost.
const playerHere = (id) => { const e = S?.entities[id], o = e ? ownerOf(S, e) : null; return !e || !!T?.solo || (!!o && (T?.lobby?.members ?? []).some((m) => m.id === o && m.online !== false)); };
// The party creatures the DM's auto-play is waiting for now (allowance.js): none unless this screen would play the current turn.
function autoWaits() {
  return S?.encounter && isDM() ? deskWaits(S, { auto: $('dm-auto').checked, offline: offlineOf, claimed: playerHere }) : [];
}
// #1990: the countdown of a free move nobody is there to take (allowance.js `lapseStep`, set in refresh): the seconds and the bar's run are redrawn here, and at zero the
// movement is given up as the DM's Don't move does. A beat playing holds it (act is dropped then and the next tick tries again); an offline desk sends nothing.
setInterval(() => {
  if (!lapse || !S?.encounter || !isDM()) return;
  const waits = autoWaits(), desk = mode.kind === 'owed' ? [] : unclaimed(waits, playerHere);
  if (!desk.length) { lapse = null; return; }
  lapse = lapseStep(lapse, desk, Date.now(), { turn: `${S.encounter.round}.${S.encounter.turn}` });
  const bar = $('hint');
  bar.style.setProperty('--lapse', String(lapse.left / LAPSE_MS));
  if (!lapse.due) { if (owedUi === 'wait' && owedDesk.length) { const w = deskWaitWords(desk, lapse.secs, waits.filter((x) => !desk.some((d) => d.id === x.id)), { auto: $('dm-auto').checked }); if ($('hint-text').textContent !== w) $('hint-text').textContent = w; } else if (owedUi === 'offer' && lapseDrawn !== lapse.secs) { lapseDrawn = lapse.secs; refresh(); } return; }
  if (lapse.sent || skipping() || isOffline() || T?.readOnly) return;
  lapse.sent = true;
  for (const d of desk) act({ type: 'forgoMove', actor: d.id }, true);
}, 250);
// The beats of everything received have played: the screen is in line with the table.
function idled() {
  if (!S || !T) return;
  played.push({ type: 'idle', t: performance.now() });
  refresh();
  syncCards();
  const cur = S.entities[current(S)];
  // The DM's auto-play (companions.md, Decision 9; the brain, C7; ai-casting.md, AC2): what plays is what `autoPlays` (ai.js) says: a monster, a companion
  // when the brain plays it (the DM's own, `bond.auto`, never commanded, its master's player offline or stepped away, its master Incapacitated), and a
  // character set aside under the table rule `standIn`; otherwise it waits for its player or the DM. This screen is the DM's alone (`isDM()`), so a
  // stand-in is never played from two screens; what it does is only an action sent to the table, which the engine answers as for anyone.
  const plays = cur && autoPlays(S, cur.id, { offline: offlineOf });
  hurry = hurryAtRest(hurry, { dm: isDM(), plays, auto: $('dm-auto').checked });      // #1860: the DM has something to do (#1886: held by a question or not)
  // It also waits while a party creature holds movement from an Opportunity Attack (DEBT T93 4b): ending the mover's turn would lapse it before its player can act.
  // The DM's screen says who it waits for and can give the movement up for them (refresh, below).
  // Legendary actions that play by themselves (legendary.md, Decision 8): between two turns, when every creature still to choose is set to "By themselves", the pick (or the skip)
  // is sent after the usual pause, worked out from the state as it is then. One set to Suggest: nothing is sent, the bar waits for the DM.
  autoStep();
  syncPlaying();      // #1873: what the screen sends next is known now, and so is whether the skip is offered
}
// What this screen sends next by itself, from the state it shows (pace.js `autoSends` says which of the two it is, or none: the offer of the skip is read from the same).
function autoNow() {
  const cur = S?.encounter ? current(S) : null, auto = $('dm-auto').checked;
  return { dm: !!T && isDM(), readOnly: !!T?.readOnly, tookBack, auto, between: !!S?.encounter?.between, selfPlays: !!(S?.encounter?.between && selfPlay(S, auto)), plays: !!cur && autoPlays(S, cur, { offline: offlineOf }), waits: !!cur && autoWaits().length > 0 };
}
// Schedules the next step: a short pause after the picture is still, so monsters act at the pace the DM sees; the server never waits (how long: pace.js). The table's homebrew is
// installed around the call (standin.js). The step is worked out from the state as it is when the pause is over.
function autoStep() {
  clearTimeout(aiTimer); aiDue = false;
  const how = autoSends(autoNow());
  if (!how) return;
  const cur = current(S), offline = offlineOf;
  aiDue = true;
  aiTimer = setTimeout(() => {
    aiDue = false;
    if (how === 'window') { const p = selfPlay(S, $('dm-auto').checked); if (p) { toast(p.text); act(p.action, true); } return; }
    const a = aiAction(S, cur, { offline }, PK.store.installed()); if (a) { aiSent = cur; act(a, true); }
  }, aiPause({ pace: TL.pace, hurry: hurrying(hurry), instantMs: prefs.get(AI_PAUSE_PREF) }));
}

// ---------- companions (companions.js): what the engine would answer ----------
// The engine's own answer to an action, on a copy of the state this screen holds: '' if it would be accepted, else its words. A copy that cannot be
// run (a player's view holds no dice) is no answer, and the button is left open for the engine to decide when it is pressed. One answer a state.
let stamp = 0; const dryCache = new Map();
function dry(action) {
  if (!S || !T) return '';
  const k = JSON.stringify(action), hit = dryCache.get(k);
  if (hit !== undefined) return hit;
  let why = '';
  try { const r = apply(structuredClone({ ...S, timeline: [] }), action, { role: T.you.role, userId: T.you.userId }); why = r.ok ? '' : r.error; } catch { why = ''; }
  dryCache.set(k, why);
  return why;
}
// #981 (hitwall.js): the walls an armed attack could be aimed at. The DM's screen and a solo one ask the engine on a copy of the state (`dry`); an online player's holds no dice, so the table refuses after Send.
function hitOffers(e) {
  if (!wallable(mode)) return [];
  const atk = strikeOf(e, mode.id);
  return wallsToHit(S, e, atk, isDM() || T.solo ? wallOk(e.id, mode.id, dry) : null);
}
// A mouse over a space lights, apart from the other offered walls, the one wall a click there would attack (`mode.hoverWall`, as Stone Shape's pick does); the hint names it. Returns the hovered offer or null.
function hitHover(walls, hl) {
  const o = walls.find((x) => x.id === mode.hoverWall);
  hl.range = walls.filter((x) => x !== o).flatMap((x) => x.hexes);
  hl.area = o ? o.hexes : [];
  return o ?? null;
}
const CP = initCompanions({ state: () => S, act: (a) => act(a), toast: (m) => toast(m), dry, setMode: (m) => { setMode(m); if (m.kind === 'recall' && innerWidth <= NARROW_PX) bringIn(m.actor); }, move: MOVE, mode: () => mode, render: () => refresh(), selected: () => selId });

// ---------- rendering the UI ----------
// Cast a spell that has nothing to aim on the spot, or arm it (or put it down again if it is armed).
// A spell cast from an item (the Items tab arms it with `mode.item = { key, which, base, level? }`) is sent as `use` with the same aim fields; a class's own casting as `cast`.
// An item casts at the lowest caster level, at `level` when extra charges raise it. The object it is cast on goes as `cast: { object }` (`object` beside `item` is a map object's own use; #1560, T308).
const castAct = (aim) => (mode.again
  ? againAct(selId, mode.again, aim, !!againChoice(SPELLS[mode.id]), !!mode.other)       // #1011: a spell's later action: the cast's own aim, sent as `again`
  : mode.item
  ? { type: 'use', actor: selId, item: mode.item.key, which: mode.item.which, ...(mode.item.level > mode.item.base ? { level: mode.item.level } : {}), ...itemAim(aim) }
  : { type: 'cast', actor: selId, spell: mode.id, ...(mode.deliver ? { deliver: mode.deliver } : {}), ...slotArg(S.entities[selId], SPELLS[mode.id]), ...ritualArg(S.entities[selId], SPELLS[mode.id]), ...aim });
// The slot a levelled spell is cast with (issue #604): the one chosen in the hint bar while it is armed, else the lowest left at its level or above.
// Sent as `slot` only above the spell's own level (the engine's default); a spell from an item has its own level. The engine checks it.
const slotOf = (e, sp) => slotFor(e, sp, mode.kind === 'spell' && mode.id === sp.id && !mode.item && !mode.again ? mode.slot : null);
// #1726: a prepared Ritual spell, out of a fight, may be cast as a Ritual (10 minutes longer, no slot; the engine's `cast { ritual: true }`). It is the default; the sheet's "Cast how?" choice sets `mode.ritual = false` for a slot.
const ritualFor = (e, sp) => !!e && !!sp && sp.level > 0 && sp.def.ritual === true && !S?.encounter && !!e.spells?.includes(sp.id);
const ritualArg = (e, sp) => (ritualFor(e, sp) && !mode.item && !mode.again && mode.ritual !== false ? { ritual: true } : {});
const slotArg = (e, sp) => { if (ritualArg(e, sp).ritual) return {}; const l = e && sp.level > 0 ? slotOf(e, sp) : null; return l && l > sp.level ? { slot: l } : {}; };
// A monster's free cast at a level (a Night Hag's level 4 Magic Missile) aims as from a slot of that level (#2139 review).
const freeSlot = (e, sp) => (e.kind === 'pc' ? undefined : (e.feats ?? []).find((f) => f.freeCast?.level && f.freeCast.spells?.includes(sp.id))?.freeCast.level);
const spellMost = (e, sp) => (mode.item ? targetCount(sp.def, 1, mode.item.level ?? mode.item.base) : CLS.most(e, sp, targetCount(sp.def, e.level, freeSlot(e, sp) ?? slotOf(e, sp) ?? sp.level), slotOf(e, sp)));
// A spell with nothing to aim is cast on the spot, unless there is a slot to choose first: then it is armed, and the hint bar asks (Cast / Cancel).
const selfCast = (e, id) => {
  const sp = SPELLS[id];
  if (isPortalSpell(sp)) return setMode({ kind: 'spell', id, aim: null, keep: false, picked: [], cells: [], pdest: null });       // #967: a portal is drawn on cells the caster taps, to a circle it names
  if (isGlyphSpell(sp)) return setMode({ kind: 'spell', id, aim: null, keep: false, picked: [], cells: [], within: null });       // #958: a glyph is inscribed on cells the caster taps
  if (farKind(S, sp) || destOf(sp) || slotMenu(e, sp) || ritualFor(e, sp) || choicesOf(sp) || lightObjects(S, e, sp).length) return setMode({ kind: 'spell', id, aim: null, keep: false, picked: [], dest: null });       // Light with an object in reach asks where first (#1541)
  act({ type: 'cast', actor: e.id, spell: id, ...slotArg(e, sp), ...chosen(sp) });
};
// A spell with nothing to aim when it is cast: one on its caster, or (#1019) one whose cast only opens its later action (`again.open`: the engine reads no aim), unless the mode is that later action's.
const unaimed = (sp) => castsUnaimed(sp, !!mode.again, !!mode.other);
const bodyAim = () => aimsAtBody(mode, SPELLS[mode.id]);       // #2387: a spell of the dead is aimed
// #1541: the objects Light may be put on, for the spell being aimed (none for a later action; an item's cast names one as `cast: { object }`, #1560).
const lightFor = (e, sp) => (unaimed(sp) && !mode.again ? lightObjects(S, e, sp) : []);
const spotsFor = (e, sp) => (!mode.again ? spotObjects(S, e, sp) : []);       // #2295: Darkness and Daylight on an object
const spotChosen = (e, sp) => spotsFor(e, sp).find((o) => o.id === mode.object) ?? null;
// #1034: the spell the aim reads: the later action's own record when the mode is a later action with an aim of its own (its target and range), else the spell.
// #1064: the area is laid out at the slot picked (or the item's level), as the engine casts it; a later action of a running spell has its own area.
const aimOf = () => { const sp = aimSpell(SPELLS[mode.id], !!mode.again, !!mode.other); return mode.again ? sp : sizedAt(sp, mode.item ? mode.item.level ?? mode.item.base : slotOf(S.entities[selId], sp)); };
// Who a spell mode may be aimed at, as the engine lists them (a later action of its own: by its own range).
const spellTargets = (e, sp) => (mode.again && laterSpell(SPELLS[mode.id], !!mode.other) ? laterTargets(S, e, sp) : weaponSpell(sp) ? (strikeIds(e).length ? targetsFor(S, e, { attack: chosen(sp).weapon ?? strikeIds(e)[0] }) : []) : targetsFor(S, e, { spell: mode.id }));
// #1011: a spell's later action. Nothing to aim ('same', or a spell on its caster): one tap sends it. Otherwise the cast's own aim (area, line, creatures) is armed with `mode.again`.
// The zone move being aimed (#1019), or null: { name, feet, from, area } of the running effect `mode.again`, read from the state each time (the area may have moved).
// #1689: a later action that names a direction (Compulsion's, Gust of Wind's turn): the effect `mode.again`, or false.
const dirAgain = () => mode.kind === 'spell' && mode.again && !mode.other && isDirection(SPELLS[mode.id]);
const zoneMove = () => (mode.kind === 'spell' && mode.again && !mode.other && SPELLS[mode.id]?.def.again?.move ? moveOf(S, mode.again) : null);
function startAgain(e, o, armed) {
  const sp = SPELLS[o.spell];
  if (armed) return setMode(MOVE);
  if (o.aim !== 'new' && o.aim !== 'move' && o.aim !== 'direction' && o.aim !== 'lights') return act(againAct(e.id, o.effect, {}, false, !!o.other));
  setMode(againMode(o, sp));       // 'move' (#1019): the same mode; the hint, the highlight and the action sent are the zone's move (`zoneMove`)
}
function startSpell(e, id, armed) {
  const sp = SPELLS[id];
  if (isSummon(id)) { if (armed) return setMode(MOVE); foldMenu(); return CP.openChooser(e, id); }       // a summon asks for its picks first (companions.js)
  if (castsUnaimed(sp)) { if (armed) setMode(MOVE); else selfCast(e, id); }
  else setMode(armed ? MOVE : { kind: 'spell', id, aim: null, keep: !!sp.area, picked: [], ...(isWard(sp) ? { wards: [], reverse: false } : {}) });
}
// A choice made in casting (Guidance's skill, Resistance's damage type): a menu beside the hint.
const CALM_LABELS = { immunity: 'Immunity (to Charmed and Frightened)', indifference: 'Indifference (toward hostile creatures you pick)' };       // Calm Emotions' two values, in words (DEBT W98 (2))
// Wall of Fire's hot side (#1353), in words: a ring's inside or outside; a straight wall's left or right looking the way it was turned to run, or with no way named (it lies across the caster's line) the far side and the near.
const sideLabel = (v) => (v === 'inside' ? 'Inside the ring' : v === 'outside' ? 'Outside the ring' : mode.toward && mode.aim && !(mode.toward.q === mode.aim.q && mode.toward.r === mode.aim.r) ? `${v === 'left' ? 'Left' : 'Right'} of the wall, looking from its spot the way it runs` : v === 'left' ? 'The far side (away from the caster)' : 'The near side (the caster\'s)');
const choiceLabel = (of, v) => (of === 'calm' && Object.hasOwn(CALM_LABELS, v) ? CALM_LABELS[v] : of === 'side' ? sideLabel(v) : choiceWord(of, v));
const choiceWord = (of, v) => (of === 'ability' ? v.toUpperCase() : v.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()));
// A spell that changes a weapon (Shillelagh, Magic Weapon; imbue.js) asks which weapon when more than one fits, and uses the only one otherwise.
const imbueOf = (sp) => (sp?.def.effects ?? []).find((st) => st.imbue)?.imbue ?? null;
// `holder`: the creature whose weapon it changes: the caster for a spell on itself, else the creature tapped (`mode.holder`), whose weapons are listed, not the caster's.
const weaponsOf = (e, sp) => { const spec = imbueOf(sp); return e && spec ? fitting(S, e, spec, skipOf(sp)) : []; };
// A spell that attacks with a weapon (True Strike, `weaponAttack`; docs/specs/on-hit.md, O5) names the attack record: the caster's weapon attacks, each [record, why not]; the cast is aimed by that weapon's reach or range.
const weaponSpell = (sp) => !!sp && !mode.again && (sp.def.effects ?? []).some((st) => st.weaponAttack);
const strikePairs = (e) => (e?.attacks ?? []).filter(isWeapon).map((a) => [a, !baked(a) ? 'made before the engine could change a weapon: remake it first' : a.untrained ? 'not a weapon it is proficient with' : '']);
const strikeIds = (e) => strikePairs(e).filter(([, why]) => !why).map(([a]) => a.id);
const holderOf = (sp) => (unaimed(sp) ? selId : mode.holder ?? null);
const choicesOf = (sp) => {
  if (weaponSpell(sp)) { const list = strikeIds(S.entities[selId]); return list.length > 1 ? list : null; }
  if (imbueOf(sp)) { const h = holderOf(sp), list = h ? weaponsOf(S.entities[h], sp) : []; return list.length > 1 ? list.map((a) => a.id) : null; }
  if (isWard(sp)) return null;       // Magic Circle's kinds are a list kept in `mode.wards`, not one pick (wallaim.js)
  if (sp?.def.choice?.of === 'side') return isRing(sp, mode) ? ['inside', 'outside'] : ['left', 'right'];       // #1353: a ring has an inside and an outside, a straight wall a left and a right; the engine refuses the other pair
  return sp?.def.choice ? sp.def.choice.from ?? CHOICES[sp.def.choice.of] : null;
};
const weaponName = (id) => S.entities[holderOf(SPELLS[mode.id]) ?? selId]?.attacks?.find((a) => a.id === id)?.name ?? id;
function chosen(sp, holder = null) {
  if (isWard(sp)) return wardArg(sp, mode);
  if (weaponSpell(sp)) {
    const list = strikeIds(S.entities[selId]);
    if (list.length < 2) return {};
    if (!list.includes(mode.choice)) mode.choice = list[0];
    return { weapon: mode.choice };
  }
  if (imbueOf(sp)) {
    const list = weaponsOf(S.entities[holder ?? selId], sp).map((a) => a.id);
    if (list.length < 2) return {};
    if (!list.includes(mode.choice)) mode.choice = list[0];
    return { weapon: mode.choice };
  }
  const list = choicesOf(sp);
  if (!list) return {};
  if (mode.again) return list.includes(mode.choice) ? { choice: mode.choice } : {};       // #1052: a later action's choice is made each time, never defaulted (castAimed refuses without it)
  if (!list.includes(mode.choice)) mode.choice = list[0];
  return { choice: mode.choice };
}
// #750 part 2 (docs/specs/one-token-menu.md "Build notes: the d20 confirms, part 2"): what an armed spell waits to be told is shown on the character's sheet, no longer in a menu in the hint bar.
// `choicesFor()` is { key, name, groups: [{ id: 'slot' | 'pick', label, options }] } (confirm.js says what an option is), or null. actionpanel.js draws it at the top of the sheet's list.
// A tap on an option comes back as `choose(group, value)`; one that cannot be used says why (a toast) and changes nothing.
const skipOf = (sp) => ({ fx }) => fx.source === selId && fx.spell === sp.id;
const pickLabel = (sp) => (weaponSpell(sp) ? `Which weapon does ${sp.name} attack with?` : imbueOf(sp) ? `Which weapon does ${sp.name} change?` : sp.def.choice?.of === 'side' ? `Which side of ${sp.name} burns those within 10 feet?` : `Which ${(sp.def.choice?.of ?? 'one').replace(/([A-Z])/g, ' $1').toLowerCase()} for ${sp.name}?`);
function choicesFor() {
  if (!S || mode.kind !== 'spell') return null;
  const e = S.entities[selId], sp = SPELLS[mode.id];
  if (!e || !sp) return null;
  const groups = [], menu = !mode.item && !mode.again ? slotMenu(e, sp) : null, ritual = !mode.item && !mode.again && ritualFor(e, sp), asRitual = ritual && mode.ritual !== false;
  if (ritual) groups.push({ id: 'ritual', label: `How is ${sp.name} cast?`, options: [
    { value: 'ritual', label: 'As a Ritual', sub: '10 minutes longer, no slot', on: asRitual, why: '' },
    { value: 'slot', label: 'With a slot', sub: '', on: !asRitual, why: slotChoices(e, sp).length ? '' : `No level ${sp.level} spell slot left.` }] });
  if (menu && !asRitual) groups.push({ id: 'slot', label: `Cast ${sp.name} at which level?`, options: slotOptions(e.slots, sp.level, menu, slotOf(e, sp)) });
  { const offers = lightFor(e, sp); if (offers.length) groups.push({ id: 'lit', label: `Where does ${sp.name} shine?`, options: lightOptions(offers, mode.object ?? null) }); }       // #1541
  { const offers = spotsFor(e, sp); if (offers.length) groups.push({ id: 'spot', label: `Where is ${sp.name} cast?`, options: spotOptions(offers, mode.object ?? null) }); }       // #2295
  if (isObjectAim(sp)) { const offers = objectsFor(S, e, sp); if (offers.length) groups.push({ id: 'object', label: `Which object does ${sp.name} work on?`, options: objectOptions(offers, mode.object ?? null) }); }
  if (isWard(sp)) {
    groups.push({ id: 'ward', multi: true, label: `Which kinds of creature does ${sp.name} work against? (one or more)`, options: wardOptions(wardKinds(sp), mode.wards ?? []) });
    if (sp.def.zone?.ward !== 'bar') groups.push({ id: 'reverse', multi: true, label: 'Which way round?', options: reverseOptions(mode.reverse) });      // Hallow's ward has no reverse
  }
  if (hasRing(sp)) groups.push({ id: 'shape', label: `Which shape is ${sp.name}?`, options: shapeOptions(sp, mode) });       // #1107: Straight or Ring
  if (isStone(sp)) {       // #947: how the wall is laid, how thick, and which side a creature it cuts is pushed to
    const opt = (value, label, on) => ({ value, label, sub: '', on, why: '' }), st = stoneSt(false);
    groups.push({ id: 'laying', label: `How is ${sp.name} laid?`, options: [opt('straight', 'Straight (two taps)', st.laying === 'straight'), opt('chain', `Chain of panels (up to ${stoneMost(sp)})`, st.laying === 'chain')] });
    groups.push({ id: 'thick', label: 'How thick?', options: [opt('thick', '6 inches: 10 ft panels, 180 Hit Points each', st.thick !== false), opt('thin', '3 inches: 20 ft panels, 90 Hit Points each', st.thick === false)] });
    groups.push({ id: 'side', label: 'Which side is a creature the wall cuts moved to?', options: [opt('near', 'Near side (yours)', st.side !== 'far'), opt('far', 'Far side', st.side === 'far')] });
  }
  if (isPortalSpell(sp)) { const list = portalDests(S, selId); if (list.length) groups.push({ id: 'dest', label: `Which circle does ${sp.name} open to?`, options: destOptions(list, portalDest(list, mode.pdest)) }); }       // #967 (portalaim.js)
  if (isGlyphSpell(sp)) {       // #958 (glyphaim.js): when it goes off, for whom, which kinds, and a stored spell
    const st = glyphSt(), slot = slotOf(e, sp) ?? sp.level;
    if (!st.within) groups.push({ id: 'on', label: `When does ${sp.name} go off?`, options: onOptions(st) });
    if (!st.within && st.on === 'near') groups.push({ id: 'feet', label: 'How near?', options: feetOptions(st) });
    groups.push({ id: 'who', label: 'For whom?', options: whoOptions(st) });
    groups.push({ id: 'gtypes', multi: true, label: 'Only these kinds of creature (none picked: any)', options: typeOptions(st) });
    if (holdsSpell(sp) && !mode.item) {
      const list = storable(e, SPELLS, slot), now = list.some((x) => x.id === mode.stored) ? mode.stored : null;
      if (list.length) groups.push({ id: 'stored', label: 'Store a spell in it (a Spell Glyph)?', options: storedOptions(list, now) });
      const lv = now ? storedSlots(e, SPELLS[now].level, slot) : [];
      if (lv.length) groups.push({ id: 'storedSlot', label: `Cast ${SPELLS[now].name} with which slot?`, options: storedSlotOptions(lv, lv.includes(mode.storedSlot) ? mode.storedSlot : lv[0]) });
    }
  }
  const far = farNow(e, sp);       // #2207 (portalaim.js): where a Teleport or a Word of Recall goes in the world, and who goes
  if (far) {
    groups.push(far.kind === 'recall' ? { id: 'far', label: `What does ${sp.name} do?`, options: recallOptions(far.make) } : { id: 'far', label: `Where does ${sp.name} go?`, options: farOptions(farDests(S), far.dest?.value) });
    if (far.rows) groups.push({ id: 'farrow', label: `How well does ${e.name} know it? (your word, for this casting)`, options: rowOptions(far.rows, far.row, (v) => choiceLabel('familiarity', v)) });
    if (far.on && !far.make && far.who.length) groups.push({ id: 'farwho', multi: true, label: `Who goes with ${e.name}? (up to ${far.count})`, options: far.who.map((c) => ({ value: c.id, label: c.name, sub: '', on: far.picked.includes(c.id), why: '' })) });
  }
  const list = far?.on || (mode.again && lampStep(SPELLS[mode.id])) ? null : choicesOf(sp);       // #2295: a move of lights picks no form
  if (list) {
    const now = list.includes(mode.choice) ? mode.choice : mode.again ? null : list[0];
    groups.push({ id: 'pick', label: pickLabel(sp), options: weaponSpell(sp) ? weaponOptions(strikePairs(S.entities[selId]), now) : imbueOf(sp) ? weaponOptions(weaponsFor(S, S.entities[holderOf(sp)], imbueOf(sp), skipOf(sp)), now) : isSymbol(sp) ? symbolOptions(now) : pickOptions(list, now, (v) => choiceLabel(sp.def.choice.of, v)) });
    if (wallNeeded(sp, now)) { const offers = wallsFor(S, e, sp); if (offers.length) groups.push({ id: 'wall', label: `Which wall does ${sp.name} cut?`, options: wallOptions(offers, mode.wall?.id ?? null) }); }
  }
  return groups.length ? { key: `${selId}|${mode.id}|${mode.holder ?? ''}`, name: sp.name, groups } : null;
}
// #2207: what the armed spell does across the world, or null: { kind, on (it goes to a place, not to a space on this map), dest, make (Word of Recall makes a sanctuary), who, picked, count }.
function farNow(e, sp) {
  const kind = e && mode.kind === 'spell' && !mode.again ? farKind(S, sp) : null;
  if (!kind) return null;
  const bring = kind === 'recall' ? sp.recall.bring : sp.teleport.bring, make = kind === 'recall' && mode.far === 'make', dest = kind === 'teleport' ? farDests(S).find((d) => d.value === mode.far) ?? null : null;
  const who = farWho(S, e, bring), count = bring?.count ?? 0;
  const rows = dest && isDM() ? choicesOf(sp) : null, row = rows?.includes(mode.farrow) ? mode.farrow : null;       // the DM alone says how well the caster knows it; a player's word is not read
  return { kind, on: kind === 'recall' || !!dest, dest, make, who, picked: farPicked(who, mode.farwho, count), count, rows, row };
}
const farAct = (f) => castAct(farArgs(f.kind, f.dest, f.picked, f.make, f.row));
let choicesNow = null, choicesKey = '', menuCloses = 0, showSheet = () => {};      // `showSheet` is set once the menu exists (like foldMenu)
// New choices to make (an action just armed, or a weapon's owner just tapped) and the menu is not on the sheet: it opens there, at the choices. The menu already open on the sheet is left as it is.
function openChoices() {
  const k = choicesNow?.key ?? '';
  if (k && k !== choicesKey) { const c = menuCloses; setTimeout(() => { if (c === menuCloses && !foldedAim()) showSheet(); }, 350); }      // a person who shuts the menu in that moment is not met with it opening again; not at once: a tap on the map that brought the choices (a weapon's owner) is followed by the browser's own click, which would land on the new menu's dimmed map and close it
  choicesKey = k;
}
function chooseOption(group, value) {
  if (group === 'slot') mode.slot = +value;
  else if (group === 'ritual') mode.ritual = value !== 'slot';
  else if (group === 'pick') mode.choice = value;
  else if (group === 'shape') { aimRefusal = null; mode.shape = value === 'ring' ? 'ring' : 'straight'; mode.aim = null; mode.toward = null; mode.hoverTo = null; mode.pinned = false; }       // #1107
  else if (group === 'laying') { aimRefusal = null; mode.laying = value === 'chain' ? 'chain' : 'straight'; mode.chain = []; mode.aim = null; mode.toward = null; mode.hoverTo = null; mode.pinned = value === 'chain'; }
  else if (group === 'thick') { aimRefusal = null; mode.thick = value !== 'thin'; mode.chain = []; }       // the panels' length changes: the ends laid so far no longer fit
  else if (group === 'side') { aimRefusal = null; mode.side = value === 'far' ? 'far' : 'near'; }
  else if (group === 'dest') { const d = portalDests(S, selId)[+value]; if (!d || d.here) return toast('That circle is in this place: pick one in another place.'); aimRefusal = null; mode.pdest = { node: d.node, entry: d.entry }; }
  else if (group === 'far') { aimRefusal = null; mode.far = value === 'map' || value === 'home' ? null : String(value); mode.dest = null; mode.bring = []; }       // #2207
  else if (group === 'farrow') { aimRefusal = null; mode.farrow = value === 'kept' ? null : value; }
  else if (group === 'farwho') {
    const f = farNow(S.entities[selId], SPELLS[mode.id]); if (!f) return;
    aimRefusal = null;
    if (f.picked.includes(value)) mode.farwho = f.picked.filter((id) => id !== value);
    else if (f.picked.length >= f.count) return toast(`${f.count} chosen. Tap one again to take it off.`);
    else mode.farwho = [...f.picked, String(value)];
  }
  else if (group === 'on') { aimRefusal = null; mode.on = value === 'near' ? 'near' : 'enter'; }
  else if (group === 'feet') { aimRefusal = null; mode.feet = +value; }
  else if (group === 'who') { aimRefusal = null; mode.who = value === 'foes' ? 'foes' : 'any'; }
  else if (group === 'gtypes') { aimRefusal = null; mode.gtypes = toggleType(mode.gtypes ?? [], value); }
  else if (group === 'stored') { aimRefusal = null; mode.stored = value === 'none' ? null : String(value); mode.storedSlot = null; }
  else if (group === 'storedSlot') { aimRefusal = null; mode.storedSlot = +value; }
  else if (group === 'ward') { aimRefusal = null; mode.wards = wardToggle(mode.wards ?? [], value); }
  else if (group === 'reverse') { aimRefusal = null; mode.reverse = !mode.reverse; }
  else if (group === 'object') { aimRefusal = null; mode.object = String(value); }
  else if (group === 'spot') { aimRefusal = null; mode.object = String(value); }       // #2295: an object's id, or POINT, which names none
  else if (group === 'lit') { aimRefusal = null; mode.object = lightPick(lightFor(S.entities[selId], SPELLS[mode.id]), String(value)); }       // #1541: an object, or yourself
  else if (group === 'wall') { const o = wallsFor(S, S.entities[selId], SPELLS[mode.id]).find((x) => x.id === String(value)); if (!o) return; aimRefusal = null; mode.wall = { id: o.id, point: o.near }; }
  else return;
  refresh();
}

// What to tap to aim an area. Cones, Lines and Self cubes are aimed by direction; the rest at a spot in range.
function aimHow(area, range) {
  const what = `${area.size} ft ${area.shape}${area.shape === 'line' && area.width > 5 ? ` (${area.width} ft wide)` : ''}`;
  if (area.shape === 'cone' || area.shape === 'line' || (area.shape === 'cube' && !(range > 0))) return gridWords(`tap a hex to aim the ${what}`, gridOf(S?.map));
  return area.shape === 'cube' ? `tap where the near side of the ${what} goes (within ${range} ft)` : `tap where the ${what} goes (within ${range} ft)`;
}
// An area aimed at a spot in range (issue #600): the edge of the caster's reach goes on the map, and a spot beyond it is drawn red and cannot be cast at.
// Returns the words for a spot out of reach, or null. Preview only: the engine's own check (aimArea) is the one that refuses.
const atSpot = (area, range) => area.shape !== 'emanation' && area.shape !== 'cone' && area.shape !== 'line' && !(area.shape === 'cube' && !(range > 0)) && range > 0;
function reachAim(e, hl, name, area, range) {
  if (!atSpot(area, range)) return null;
  hl.range = reachEdge(S, e, range);
  if (!mode.aim || inReach(S, e, mode.aim, range)) return null;
  hl.areaBad = true;
  return farWords(name, aimFeet(S, e, mode.aim), range);
}
// #1771: a harmful area that catches a friend says what to do about it. Who each spot would catch is asked of the engine once per state of the table (not per pointer move; castaims.js `clearAim` keeps it).
// #1864: the search reaches as far from a foe as the area does (at most AIM_CAP spots), and the hint bar's go button aims at the hex found, as a tap on it would: `clearNow` is what that button does.
let friendMemo = null, clearNow = null, aimUi = false;
function friendHint(e, sp, caught, hl) {
  const friends = friendsIn(caught, e, hostile);
  if (!friends.length) return null;
  const G = gridOf(S.map), live = Object.values(S.entities).filter((x) => !x.dead && x.pos), fromSelf = !atSpot(sp.area, sp.range);
  const key = `${stamp}|${S.map.id}|${e.id}|${sp.id ?? sp.name}`, reach = aimReach(sp.area, sp.range);       // one state of the table, one caster, one spell: an update asks again
  const r = clearAim(friendMemo, key, {
    G, e, hostile, now: mode.aim, foes: live.filter((x) => !x.melded && !x.hidden && hostile(x, e)),
    radius: (f) => reach + (reach > 2 ? Math.max(0, ...footprint(f, f.pos, G).map((h) => G.dist(f.pos, h))) : 0),       // a Large foe is caught by an area that reaches its far side
    ok: (h) => hasColumn(S.map, h) && inReach(S, e, h, sp.range),
    caught: (h) => areaCaught(aimArea, S, e, sp, h),
  });
  friendMemo = r.memo;
  const alt = r.alt;
  if (alt) { hl.range = [...(hl.range ?? []), cellKey(alt.hex)]; clearNow = { hex: { q: alt.hex.q, r: alt.hex.r }, foes: alt.foes.length, full: aimClearFull(alt.foes.length, gridWords(whereWords(G, e, alt.hex), G), alt.foes.map((x) => x.name)), stamp, mode, sel: selId }; }
  const wk = !alt && !r.cut && fromSelf ? aimWalkFor(e, sp, G, live.filter((x) => !x.melded && !x.hidden && hostile(x, e)), reach, hl) : null;       // #1869
  return friendWords(sp.name, { friends: friends.map((x) => x.name), fromSelf, cut: r.cut, alt: alt && { where: whereWords(G, e, alt.hex), foes: alt.foes.map((x) => x.name) }, walk: wk?.walk ?? null, noWalk: !!wk?.none, tap: !mode.pinned });
}
// #1869: no hex from here spares the friends, the spell is aimed from the caster (a Cone, a Line, a Cube from Self) and the caster has movement left: the nearest place to stand from which one exists (castaims.js `chooseAimWalk`,
// asked once for a state of the table, in `walkMemo` beside the walk to a foe). The first press of the bar's Walk lights the path and the place (`walkShow`, the one walk shown at a time), the next goes (`walkGo`); the aim is set when the walk's own result comes (`rearmWalk`). Never casts.
const aimMemos = new WeakMap();       // #1882: the search's memo for each state of the table (keyed by the walk memo's plans, which a new state replaces)
function aimWalkFor(e, sp, G, foes, reach, hl) {
  if (!walkOk(e) || mode.kind !== 'spell') return null;
  const m = walkSync(e), id = `aim|${sp.id ?? sp.name}`, sig = m.sig;
  let plan = m.plans.get(id);
  if (!plan) {
    const memos = aimMemos.get(m.plans) ?? aimMemos.set(m.plans, new Map()).get(m.plans), memo = memos.get(id) ?? memos.set(id, newAimWalkMemo()).get(id);
    try {
      m.opts ??= moveOptions(previewState(S, e), e);
      const view = (from) => { const who = { ...e, pos: from }; return [{ ...S, entities: { ...S.entities, [e.id]: who } }, who]; };       // the caster stands there; nothing else of the state is copied
      plan = chooseAimWalk({
        options: m.opts, G, e, foes, hostile, memo, span: (f) => spanOf(sp.area) + 1 + Math.max(0, ...footprint(f, f.pos, G).map((h) => G.dist(f.pos, h))),
        radius: (f) => reach + (reach > 2 ? Math.max(0, ...footprint(f, f.pos, G).map((h) => G.dist(f.pos, h))) : 0),
        ok: (from, h) => hasColumn(S.map, h) && inReach(S, { ...e, pos: from }, h, sp.range),
        caughtFrom: (from, h) => { const [W, who] = view(from); return areaCaught(aimArea, W, who, sp, h); },
        provokes: (h) => provokers(S, e, [e.pos, ...pathTo(m.opts, cellKey(h))]).map((o) => name(o.id)),
      });
    } catch { plan = { ok: false, gaveUp: true, calls: 0 }; }
    // #1882: a step that ran out of calls is not the end: the next goes on from the places this one settled, each no longer than the first, a few times
    if (plan.more && memo.steps <= WALK_TRIES) setTimeout(() => { if (S && walkMemo === m && m.sig === sig) refresh(); }, WALK_WAIT_MS);
    else m.plans.set(id, plan);
  }
  if (!plan.ok) return plan.gaveUp ? null : { none: [...m.opts.values()].some((v) => v.canStop && v.cost > 0) };       // a search that ran out says nothing; a place to stand is not offered with no movement left
  const shown = walkShow?.aim && walkShow.key === plan.key ? walkShow : null, walk = { cost: plan.cost, foes: plan.foes, ...(shown ? { shown: true, ask: shown.ask } : {}) };
  if (shown) hl.range = [...(hl.range ?? []), ...shown.path, shown.key];
  walkUi = true; walkNow = { aim: true, cost: plan.cost, plan, stamp, mode, sel: selId };
  return { walk };
}
// The Walk button's first press lights the path and the place, the next (or a tap on nothing else in between) goes. `n` is the plan the hint was drawn from.
function aimWalkTap(e, n, was) {
  if (!n || !walkOk(e) || mode.kind !== 'spell' || walkNow?.stamp !== stamp || walkNow.mode !== mode || walkNow.sel !== selId) return refresh();       // a press that finds the bar drawn for an older state (the page is drawn again only when the beats are done) only draws it again, as aimClearGo does
  if (was?.aim && was.key === n.key) return walkGo(e, was);
  const ask = tapAsk(S, e, n.hex, () => walkMemo.opts) || walkAsk(n.provokers);
  walkShow = { foe: null, aim: n.aim, key: n.key, hex: n.hex, cost: n.cost, path: pathTo(walkMemo.opts, n.key).map(cellKey), ask, mode, sel: selId, stamp };
  refresh();
}
// The go button's press while the clear aim is offered: the aim moves to that hex and is marked, as a tap on it does (aimTap); nothing is cast. An update that came since the button was drawn puts it away and draws it again from the new state.
function aimClearGo() {
  const a = clearNow;
  if (!a || skipping()) return;
  if (a.stamp !== stamp || a.mode !== mode || a.sel !== selId || mode.kind !== 'spell') return void refresh();
  aimRefusal = null; pinnedAt = Date.now(); mode.aim = { ...a.hex }; mode.pinned = true;
  refresh();
}
// The height an area being aimed lies at, for drawing it (#2210): the caster's for one that starts there, else that of the place aimed at.
const aimHeight = (e, area) => (mode.aim && !['cone', 'line', 'emanation'].includes(area?.shape) ? landing(S.map, mode.aim, e.pos.z ?? 0)?.z : undefined) ?? e.pos.z ?? 0;
// Highlights and the hint for an action being aimed.
const areaCaught = (aim, S, e, sp, at, toward) => { try { return aim(S, e, sp.name, sp.area, sp.range, at, toward).targets; } catch { return []; } };       // #1707: who an area catches is the engine's own answer (height and all), never a filter on columns; a lay it refuses catches nobody, as the cast would
function actionAim(e, hl) {
  const def = e.actions.find((x) => x.id === mode.id), p = actionProfile(def);
  if (!p.area) {
    hl.targets = aimableIn(S, targetsFor(S, e, { action: def.id })).filter((id) => hostile(S.entities[id], e));       // #1939: not a creature outside the fight's order
    const walls = hitOffers(e), over = hitHover(walls, hl);       // #986 (hitwall.js): a single weapon attack of its own may be aimed at a wall too
    if (over) return { hint: hoverWords(over), go: false };
    const cover = coverOnly(e, hl.targets), near = hl.targets.length ? null : nearestFoe(e, p.far, strikeProbe(e));       // #1750
    return { hint: hl.targets.length ? foeWords(def.name, hl.targets.map((id) => ({ name: name(id), cover: cover.get(id) })), hitWords(def.name, walls, true)) : walls.length ? `${nobodyWords(def.name, p.far, near)}. Tap ${litWall(walls)} to attack it` : nobodyWords(def.name, p.far, near), go: false };
  }
  const aimed = !!mode.aim || p.area.shape === 'emanation';
  hl.area = aimed ? areaHexes(S, e, { area: p.area }, mode.aim).map(cellKey) : []; hl.areaZ = aimHeight(e, p.area);
  const caught = aimed ? areaTargets(S, e, def, mode.aim) ?? [] : [];
  const how = aimHow(p.area, p.range), far = reachAim(e, hl, def.name, p.area, p.range);
  if (far) return { hint: far, go: false };
  mode.tapCasts = tapAgainCasts(true, caught, e, hostile);       // #2058
  const shelter = aimed ? shelterWords(walledOff(aimArea, S, e, def.name, p.area, p.area.range ?? 0, mode.aim, undefined, caught)) : '';       // #2202
  return { hint: aimed ? `${def.name} catches ${caught.length ? caught.map((x) => x.name).join(', ') : 'nobody'}${shelter}${mode.pinned ? `. ${aimedWords(gridOf(S.map), mode.tapCasts)}` : ''}` : `${def.name}: ${how}`, go: aimed && hl.area.length > 0 };
}

// A feature's area being aimed (a mode of Breath Weapon: Cone or Line; T121 (1)): the area lit where the pointer or the last tap is, the names it catches, and the die waiting once it is marked.
// The engine's own check (`aimArea`) is the one that refuses; this is the preview.
function featureAim(e, hl) {
  const aimed = !!mode.aim;
  hl.area = aimed ? areaHexes(S, e, { area: mode.area }, mode.aim).map(cellKey) : []; hl.areaZ = aimHeight(e, mode.area);
  let caught = [];
  if (aimed) try { caught = aimArea(S, e, mode.name, mode.area, 0, mode.aim).targets; } catch { caught = []; }
  mode.tapCasts = tapAgainCasts(true, caught, e, hostile);       // #2058
  const how = aimHow(mode.area, 0);
  return { hint: aimed ? `${mode.name} catches ${caught.length ? caught.map((x) => x.name).join(', ') : 'nobody'}${mode.pinned ? `. ${aimedWords(gridOf(S.map), mode.tapCasts)}` : ''}` : `${mode.name}: ${how}`, go: aimed && hl.area.length > 0 };
}

// The column and the plane as highlights, and the one line of words under them (the aim bar's text).
function flyAim(e, hl) {
  const H = flyH(e), row = flyRow(e), over = mode.hover != null ? H.heights.find((r) => r.z === mode.hover && r.cells.length) ?? null : null, shown = over && over !== row ? over : row;
  if (mode.point && !row.cells.some((c) => c.key === mode.point)) mode.point = null;
  hl.column = columnHl(e, H, row, { hover: mode.hover, color: e.look?.color ?? null });
  hl.plane = planeHl(S.map, H, shown, { faint: shown !== row, point: shown === row ? mode.point : null });
  hl.move = [];                                   // the ground reach is not drawn under a plane: two layers would fight
  const cell = mode.point ? row.cells.find((c) => c.key === mode.point) : null, pt = hl.plane.point;
  if (cell) return `${cellWords(H, cell)}${row.ground ? '' : ` \u00b7 ${rowName(H, row)}`}${pt && pt.drop ? ` \u00b7 ${pt.drop} ft above the ${pt.wet ? 'bed' : 'floor'}` : ''}${pt?.bad ? ` \u00b7 ${pt.bad}` : ''}${pt?.drop && !pt.wet ? ((w) => (w ? `. ${w}` : ''))(fallWarning(S, e, pt.drop)) : ''}${mode.marked ? '. Tap again or tap the die' : ''}`;
  return `${stateLine(H, shown, name)}${shown === row && !row.here && row.own ? ' Tap that block again to go.' : ''}`;
}
// The hint bar's two buttons, put to the words of the movement an Opportunity Attack gave (and back to the aiming ones, 'Cast' and 'Cancel', when it is not that).
// 44 px high, the size of a thumb: the bar's own are smaller.
function hintWords(offer, waits) {
  const go = $('hint-go'), cancel = $('hint-cancel'), big = owedUi || friendUi || exceptUi || bringUi || fissureUi || mode.kind === 'fly' ? '44px' : '';      // a thumb's size too while a flyer's column is open: Go sends a move
  go.style.minHeight = cancel.style.minHeight = big;
  const deskBar = owedUi === 'wait' && owedDesk.length > 0;       // #1990: a free move nobody is there to take: Move and Don't move
  cancel.hidden = (owedUi === 'wait' && !deskBar) || (tapUi && !strikeAsk) || !$('hint-text').textContent;       // #1244: the tap hint is a line to read, there is nothing to cancel
  cancel.textContent = owedUi === 'offer' || deskBar ? forgoLabel : 'Cancel';
  go.textContent = owedUi === 'offer' ? moveLabel(offer) : deskBar ? 'Move' : owedUi === 'wait' ? giveUpLabel(waits) : exceptUi || fissureUi ? 'Done' : bringUi ? bringLabel(mode.bring?.length ?? 0) : '';
  if (exceptUi || bringUi || fissureUi) go.hidden = false;
  if (friendUi) { go.hidden = false; go.textContent = friendAsk.doubt ? doubtGo(doubtVerb(), name(friendAsk.id)) : `Attack ${name(friendAsk.id)}`; }
  if (walkUi && walkNow) { go.hidden = false; go.textContent = `Walk ${Math.round(walkNow.cost)} ft`; go.style.minHeight = cancel.style.minHeight = '44px'; }       // #1856
  aimUi = !!clearNow && !(walkUi || friendUi || exceptUi || bringUi || fissureUi || owedUi || questionUp());       // #1864: the clear aim, when nothing else has the button
  go.removeAttribute('aria-label');
  if (aimUi) { go.hidden = false; go.textContent = aimClearWords(clearNow.foes); go.setAttribute('aria-label', clearNow.full); go.style.minHeight = cancel.style.minHeight = '44px'; }
  FQ.show(fissureUi, { canUndo: fissureBegun(mode.fiss) });
  if (owedUi === 'offer') go.hidden = mode.kind === 'owed';       // pressed: the next tap on a shaded place is the move
  else if (owedUi === 'wait') go.hidden = false;
}
// The words of a turn (tracker.js `screenTurnLine`) and of its End turn and Skip. The turn line itself is gone (#2020, T1b): the turn chip says whose turn it is, End turn is beside the die (menu.md), the note over the die has the rest.
let skipAsk = null;       // #1809: the DM's first tap on Skip turn on the row of a hero another player plays (Turns), or key N on its turn: { id, at }; the second within SKIP_ASK_MS sends it
const SKIP_ASK_MS = 6000;
// The creature whose Skip was asked once and waits for its second tap (the row of Turns says "Tap again to skip"), or null.
const skipAsked = () => (skipAsk && Date.now() - skipAsk.at < SKIP_ASK_MS ? skipAsk.id : null);
// #2020 (T1a): the turn line's words as the screen has them, before the wait adds whose turn it is; the note over the die says what the turn chip does not (waiting.js `noteWords`).
const rawTurnLine = () => screenTurnLine(S, plays, { dm: isDM(), choiceSaid: true, youIn: !isDM() || !!T?.solo, player: (e) => (playedByOther(e) ? playerName(e) || ' ' : null) });
const yoursNow = (o) => !isDM() && playsIt(S, S.entities[o.id], T.you.userId);
function noteSaid() {
  if (!S?.encounter || !T) return '';
  const tl = rawTurnLine(), why = tl ? turnLineWhy(S, tl, yoursNow) : '';
  return noteWords(S, tl, why);
}
// Whether the turn that is up is one this person runs (turn-from-sheet.md, Decision 3; menu.md, Decision 3): `sheet` then (the die's ring is lit, End turn stands beside it, the die's sheet is that creature's), else `arc`
// (the old name for "not mine": the die is then the sheet of my own character). `byAI`: the engine's own answer for what the auto-play plays.
const turnWho = () => ({ plays, dm: isDM(), auto: $('dm-auto').checked, byAI: (e) => autoPlays(S, e.id, { offline: offlineOf }) });
const turnHomeNow = () => (S && T ? turnHome(S, turnWho()) : 'arc');
const endsTurn = () => !!S && !!T && !T.readOnly && turnMine(S, turnWho()) && !endsItself(S, { dm: isDM(), dmAway: T.dmAway });       // End turn beside the die: my creature's turn, at 0 Hit Points too (the ring is dark then)
// The die on a turn I run: the creature up is selected and looked at, and its Character screen opens. An aim that selecting another creature lost is armed again as it was (`goToActive`), and the
// sheet stays shut for it (an armed action folds the menu: the aim is on the map), and false is returned so the die falls through (`dieSheet`) rather than doing nothing. Returns whether the sheet opened.
// `cancel`: the long-turn nudge's tap (a live button that must do something): the armed aim is put down and the sheet opens, with End turn outlined (style.css `body.turn-nudge #turn-end`).
function openTurnSheet({ cancel = false } = {}) {
  const e = S?.encounter && S.entities[current(S)]; if (!e || !goToActive({ keep: true })) return false;
  if (mode.kind !== 'move') {
    if (!cancel) return false;       // an aim is armed (no target chosen yet): this does not open the sheet
    setMode(MOVE);
  }
  D.open('sheet');
  return true;
}
// The die's creature (docs/specs/menu.md, Decision 2): "my character" is the creature I run that is up (`openTurnSheet`), or else the one selected, or else the first I play. For the DM it is the creature run by
// hand that is up, or else whatever creature is selected (a monster's sheet is its stat block and its rows). Null when there is none: a player who has not picked a character, a DM with nothing selected.
function dieChar() {
  if (!S || !T) return null;
  const sel = S.entities[selId];
  if (sel && mine(sel)) return sel;
  const all = Object.values(S.entities);
  return all.find((x) => x.kind === 'pc' && !x.dead && plays(x)) ?? all.find((x) => x.kind === 'pc' && plays(x)) ?? (isDM() ? null : all.find((x) => mine(x)) ?? null);
}
// The die pulls out that creature's sheet. Returns whether it did (false: nobody to show, and the die opens the menu, where "Pick who you play" is).
function dieSheet() {
  if (turnHomeNow() === 'sheet' && openTurnSheet()) return true;
  const e = dieChar(); if (!e) return false;
  if (e.id !== selId) select(e.id);
  D.open('sheet', $('btn-menu'));
  return true;
}
// The rows of the menu's list and the turn chip's words (menuplan.js), from what this person was sent and what the app knows of the table.
function planNow() {
  if (!S || !T) return menuPlan(null);
  return menuPlan(S, { dm: isDM(), plays, dmWaiting: $('dm-badge').hidden ? 0 : Number($('dm-badge').textContent) || 0,
    turn: { choiceSaid: true, youIn: !isDM() || !!T?.solo, player: (e) => (playedByOther(e) ? playerName(e) || ' ' : null) }, home: turnHomeNow() });
}
// The turn chip and End turn (docs/specs/menu.md, Decisions 3 and 4). The chip stands right of the menu button through a fight: one line that says the round and who is up, and a tap on it opens Turns
// (the one tracker). It shows only what the turn line showed (`screenTurnLine`): a turn nobody is sent is still "Something moves unseen". End turn stands beside the die only on a turn this person runs:
// the rule that lights the die's ring (`turnHomeNow`). Whose turn it is is also said (`#order-live`, a live region: the turn line it replaced was one).
let turnChipSig = '';
function orderSaid(text) { const live = $('order-live'); if (live && live.textContent !== text) live.textContent = text; }       // #order-live: role=status, aria-live=polite
function showTurn() {
  const chip = $('turn-chip'), end = $('turn-end'), on = !!S?.encounter && !!T;
  document.body.classList.toggle('menu-on', !!S && !!T);
  const c = on ? planNow().chip : null;
  chip.hidden = !c;
  const gone = on && !isDM() && T.dmAway ? dmAwayWords(S) : '';       // #2418: the wait for a DM who is away is said in the turn line's place
  if (gone) orderSaid(gone); else orderSaid(on ? rawTurnLine()?.text ?? '' : '');
  if (!c) turnChipSig = '';
  else if (c.text !== turnChipSig || chip.classList.contains('mine') !== c.mine) {
    turnChipSig = c.text; chip.dataset.text = c.text; chip.classList.toggle('mine', c.mine);
    chip.querySelector('.tc-round').textContent = c.round ? `${c.round}${c.who || c.rest ? ' \u00b7' : ''}` : '';
    chip.querySelector('.tc-who').textContent = c.who;
    chip.querySelector('.tc-rest').textContent = c.rest ? `\u00b7 ${c.rest}` : '';
    chip.setAttribute('aria-label', `${c.label}. Open Turns`); chip.title = c.text;
  }
  const ends = endsTurn();
  end.hidden = !ends; document.body.classList.toggle('end-on', ends);
}
$('turn-chip').onclick = (ev) => D.open('turns', ev.currentTarget);
// Go to active (#1802): select the creature up and frame it as a tap on it in Turns does (its level is the one shown, as the selected creature's always is). Nothing if it is gone.
function goToActive({ keep = false } = {}) {
  if (!S?.encounter) return false;
  const e = S.entities[current(S)]; if (!e) return false;
  if (!isDM() && !(mine(e) && plays(e))) return false;
  if (e.id !== selId) select(e.id);
  placeLook = null;
  const l = lostAimNow(e); lostAim = null;
  if (l && mode === MOVE && !S.encounter.between) { const m = l.mode; setMode({ ...m, ...(Array.isArray(m.picked) ? { picked: [] } : {}) }); }       // #1897: the attack still to be made is armed again, with nothing chosen yet
  refresh();
  // #2249: the die's sheet on a phone (`keep`) does not throw away the turn's look, which shows the hero with the foes: it centred on the hero alone, and stayed there when the sheet shut over an armed area. A hero who is not on the map is still looked at.
  const coming = turnFramed === e.id && performance.now() - framedAt < FRAME_EASE_MS;       // the turn's look is still on its way: what is drawn now is not where the camera is going
  if (!(keep && innerWidth <= NARROW_PX && (coming || inView(R.bodyOf(e.id), clearMap())))) R.focus(e.id, reducedMotion());
  return true;
}
// ---------- M6: the states of Decision 7 (docs/specs/one-token-menu.md) ----------
// Offline: the link to the table is lost (linkquality.js). A bar across the top, the token greyed and crossed, the rows greyed with the sentence, and nothing is sent.
const OFFLINE_WHY = 'Nothing you do is sent until the table is back.';
const isOffline = () => !!T && !T.solo && !!T.link?.known && T.link.state === 'lost';
let wasOffline = false;
function showOffline() {
  const off = isOffline();
  document.body.classList.toggle('offline', off);
  $('offline-bar').hidden = !off; $('offline-why').hidden = !off;
  if (wasOffline && !off && S) toast('Back at the table.', true);
  wasOffline = off;
}
// The creatures this person plays for the words "your turn": their own; for the DM (and in solo) the party, not the foes.
const plays = (e) => mine(e) && (!isDM() || (e.side === 'party' && !playedByOther(e)));       // #1809: not a hero another person plays
// The banner: "Your turn, Wren" for 1.6 s when a turn of mine starts, once a turn. It takes no tap. Joining a table in the middle of my turn shows nothing: it is not news.
let bannerKey, bannerTimer = null;
function turnStarts() {
  const enc = S.encounter, now = enc ? S.entities[current(S)] : null, key = enc ? `${enc.id ?? ''}/${enc.round}/${enc.turn}/${now?.id ?? ''}` : null;
  if (key === bannerKey) return;
  const first = bannerKey === undefined;
  bannerKey = key;
  if (first || !now || !up(now)) return;
  turnSheet();
  if (!plays(now)) return;
  const b = $('turn-banner');
  b.textContent = `Your turn, ${shownName(S, now)}`; b.hidden = false; b.classList.remove('go'); void b.offsetWidth; b.classList.add('go');
  clearTimeout(bannerTimer); bannerTimer = setTimeout(() => { b.hidden = true; }, 1600);
  // A player looking at a character's page is moved to the character whose turn it is; the menu's list, Turns and every other page are left alone (someone watching the
  // order keeps it), and a closed menu stays closed (question 3).
  if (!isDM() && D.isOpen && D.path.join('/') === 'sheet') { if (selId !== now.id) select(now.id); D.open('sheet', null, true); }
}
// A turn I run starts (turn-from-sheet.md, Decision 3; the die's own rule, `turnHomeNow`): with Setup's "Open my sheet when my turn starts" on, its sheet opens, unless something else holds the screen
// (another page of the menu, a question, an aim). With it off, the first such turn on a device says what the die does.
let turnTold = (() => { try { return prefs.get('hextable.turnTold') === true; } catch { return false; } })();
function turnSheet() {
  if (T?.readOnly || turnHomeNow() !== 'sheet') return;
  if (prefs.get('hextable.sheetOnTurn') === true) {
    const turn = bannerKey;       // after the refresh that called this has finished: opening selects the creature up, which refreshes again
    setTimeout(() => { if (turn === bannerKey && mode === MOVE && !questionUp() && turnHomeNow() === 'sheet' && (!D.isOpen || D.path.join('/') === 'sheet')) openTurnSheet(); });
  } else if (!turnTold) { turnTold = true; try { prefs.set('hextable.turnTold', true); } catch { /* storage unavailable: it is said again next time */ } toast(TURN_HELP, true, 6000); }
}
// What the token shows of the selected character (drawer.js draws it): the health arc, the lit ring on a turn of mine, the flat bar when down, grey when dead or offline; and its spoken name.
let hpSeen = null, hpTimer = null;
function tokenState() {
  if (!S) return null;
  const e = S.entities[selId], known = !!e?.abil && typeof e.maxHp === 'number' && (mine(e) || e.side === 'party');
  const turn = turnHomeNow() === 'sheet';       // #2020: the ring is lit exactly when the die is this turn's sheet
  const frac = known ? Math.max(0, Math.min(1, e.hp / Math.max(1, e.maxHp))) : null;
  const now = turn ? S.entities[current(S)] : null, theirs = !!now && isDM() && !T.solo && !!e && e.id !== now.id && now.kind === 'pc' && hostile(e, now);       // #2249: the DM looks at a foe on a hero's turn: the words say whose turn it is
  const words = [turn ? (theirs ? `${shownName(S, now)}'s turn` : 'Your turn') : '', known ? (e.dead ? `${shownName(S, e)} has died` : `${shownName(S, e)}, ${e.hp} of ${e.maxHp} Hit Points`) : '', waitFor ? (waitFor.most && !waitFor.n ? 'No target yet: tap one, then the die' : 'Tap to confirm') : '', isOffline() ? 'The link to the table is lost' : ''].filter(Boolean);
  return { wait: waitFor?.name ?? null, hp: frac, low: known && e.hp <= e.maxHp / 2, down: known && !e.dead && e.hp <= 0, dead: known && !!e.dead, turn, offline: isOffline(), says: words.length ? `${words.join('. ')}.` : '' };
}
// The health label: "Wren 3 / 8 HP" beside the token for 3 s whenever the selected character's Hit Points change.
function hpNote() {
  const e = S.entities[selId], known = !!e?.abil && typeof e.maxHp === 'number' && (mine(e) || e.side === 'party');
  const was = hpSeen; hpSeen = known ? { id: e.id, hp: e.hp } : null;
  if (!known || !was || was.id !== e.id || was.hp === e.hp) return;
  const n = $('hp-note'); n.textContent = `${shownName(S, e)} ${e.hp} / ${e.maxHp} HP`; n.hidden = false; n.classList.toggle('bad', e.hp < was.hp);
  clearTimeout(hpTimer); hpTimer = setTimeout(() => { n.hidden = true; }, 3000);
}
// Waiting for you: what the token's badge counts, in words, at the top of the first level, each with its way in. A player's: handouts not opened yet, a level their
// character can take (the DM's to give). The DM's: players waiting to join, rewards not settled, and under them the cards of the to-do tray (todo.js draws those).
const offersWait = () => (T.solo ? [] : [...offerItems(S.offers, (id) => T.lobby?.members?.find((m) => m.id === id)?.name, (sheet) => `level ${levelOf(sheet)} ${classNames(sheet)}`), ...(T.lobby?.offers ?? []).map((o) => ({ text: `${o.player} offers a character: ${offerLine(o)}`, short: `${o.player} offers ${o.name}`, label: 'Review', act: `review:${o.userId}` })), ...SO.waitItems()]);       // #2109: the characters offered (the DM's alone), firststeps.js
// The offer's own row in DM tools, with its sheet open to read.
function openOffer(user) {
  offerUi.set(user, { ...(offerUi.get(user) ?? {}), open: true }); D.open('dm'); refresh();
  requestAnimationFrame(() => { const row = [...document.querySelectorAll('#dm-table .offer')].find((r) => r.dataset.user === user); row?.scrollIntoView({ block: 'start' }); row?.querySelector('summary')?.focus?.({ preventScroll: true }); });
}
function waitItems() {
  const items = [];
  if (isDM()) {
    for (const p of (T.lobby?.pending ?? [])) items.push({ text: `${p.name} is waiting to join`, short: `${p.name} asks to join`, label: 'Let in', act: `in:${p.id}` });
    items.push(...offersWait());       // #2109
    items.push(...SHOP.waiting().map((a) => ({ text: a.text, short: a.short, label: 'Look', act: `haggle:${a.key}` })));       // #2447: a haggle asked and not answered, after a reload too
    if (S.conclusion && S.conclusion.published === false) items.push({ text: 'A fight is over and its rewards are not settled', short: 'rewards to settle', label: 'Settle', act: 'rewards' });
    for (const r of roomsNearParty(S)) items.push({ text: `The party is close to ${r.name}, which the players have not been shown`, short: `${r.name} is close and not shown`, label: 'Reveal', act: `reveal:${r.id}` });       // #2035: open floor between, no door: the engine shows nothing until one stands beside it
  } else {
    for (const h of HO.unseen()) items.push({ text: `New handout: ${h.title || 'untitled'}`, short: `a new handout (${h.title || 'untitled'})`, label: 'Open', act: `ho:${h.id}` });
    for (const e of Object.values(S.entities)) if (e.kind === 'pc' && !e.dead && e.owner === T.you.userId && levelReady(e)) items.push({ text: `${shownName(S, e)} can reach level ${levelNext(e)}. Your DM levels them up.`, short: `${shownName(S, e)} can reach level ${levelNext(e)}`, label: 'Open', act: `sheet:${e.id}` });
  }
  return items;
}
// The words of what the badges count, from the same sources as the count (#844): the title and aria-label of both badges, and the DM tools' first row.
function badgeWords(items = waitItems()) {
  const w = waitingWords(items.map((i) => i.short), TD.dueCards());
  for (const id of ['menu-badge', 'dm-badge']) { const b = $(id); if (b.title !== w.text) { b.title = w.text; b.setAttribute('aria-label', w.text); } }
  const row = $('dm-waiting-li'); if (row) { row.hidden = !w.n || !isDM(); $('dm-waiting-n').textContent = w.n; $('dm-waiting-says').textContent = w.text.replace(/^\d+ waiting: /, ''); }
  return w;
}
function renderWaiting() {
  const items = waitItems();
  const n = items.length + TD.due(), box = $('menu-waiting');
  box.dataset.count = String(n); box.hidden = !n && $('todo-mount').hidden; $('waiting-title').textContent = n ? 'Waiting for you' : 'Nothing waits for you'; badgeWords(items);
  const tap = (b) => `<button type="button" data-wait="${esc(b.act)}">${esc(b.label)}</button>`;
  // #2299: a send-off has a countdown (filled by sendoff.js `tick`, so the list and its signature do not change each second), a note and a second button.
  const html = items.map((i) => `<li${i.also ? ' class="so-wait-row"' : ''}><span>${esc(i.text)}${i.left ? `<span data-so-left="${esc(i.left)}" aria-hidden="true"></span>` : ''}${i.note ? `<small class="note">${esc(i.note)}</small>` : ''}</span>${tap(i)}${i.also ? tap(i.also) : ''}</li>`).join('');
  if ($('waiting-list').dataset.sig !== html) { $('waiting-list').dataset.sig = html; $('waiting-list').innerHTML = html; SO.tick(); }
  $('waiting-list').hidden = !items.length;
}
// Pick who you play (#756): at a hosted table a player with no character is shown the characters nobody plays, each with "Play as <name>" (a second tap
// claims it: the engine's own claim, no approval). The menu opens on it when they join and again when they lose their character or one becomes free, not
// again after they close it until one of those happens. `pickSeen` is the free characters they have been shown since they last had none.
const pickSeen = new Set();
// #1722: the menu this opens is the pick's own. `pickMenu` is the count of menu closes when it was opened (-1: not open for the pick); once the player has a
// character the pick is gone, and a menu still standing on its first level (the list, opened for the pick) is folded away. A menu the
// player closed, or went into a screen of, in the meantime is left as they have it.
let pickMenu = -1;
// #1816: the list does not re-lay itself under a tap. While the menu stands open, a character another player takes keeps its row, greyed, with who took it; a row
// that appears later is added at the end, and a row is only ever changed in place (so a row the player has armed stays armed when another one changes). The rows
// are forgotten when the menu is closed. `pickRows` is the ids shown, in the order they were first shown.
let pickRows = [];
let pickMore = -1;       // #2340: "Play another hero" was tapped: how many heroes they had then (-1: not asked)
const pickRow = (x, free) => {
  const who = x.ownerName || 'another player', name = shownName(S, x);
  const small = free ? `Level ${esc(x.level)} ${esc(classTitle(x))}` : `Taken by ${esc(who)}`;
  return `<span><b>${esc(name)}</b><small>${small}</small></span>${free
    ? `<button type="button" data-pick="${esc(x.id)}">Play as ${esc(name)}</button>`
    : `<button type="button" disabled aria-label="${esc(name)}, taken by ${esc(who)}">Play as ${esc(name)}</button>`}`;
};
function pickList(free, eligible) {
  const ul = $('pick-list');
  pickRows = eligible && D.isOpen ? pickRows.filter((id) => S.entities[id]?.kind === 'pc' && !S.entities[id].dead) : [];
  for (const x of free) if (!pickRows.includes(x.id)) pickRows.push(x.id);
  const want = pickRows.map((id) => S.entities[id]);
  for (const li of [...ul.children]) if (!pickRows.includes(li.dataset.row)) li.remove();
  want.forEach((x, i) => {
    const isFree = !x.owner, html = pickRow(x, isFree);
    let li = [...ul.children].find((c) => c.dataset.row === x.id);
    if (li && li.dataset.sig === html) { if (ul.children[i] !== li) ul.insertBefore(li, ul.children[i] ?? null); return; }
    const fresh = document.createElement('li');
    fresh.dataset.row = x.id; fresh.dataset.sig = html; fresh.classList.toggle('taken', !isFree); fresh.innerHTML = html;
    if (li) li.replaceWith(fresh); else ul.insertBefore(fresh, ul.children[i] ?? null);
  });
  return want.length;
}
// The toast that asked for a second tap goes as soon as the pick has gone through.
function pickToastGone() { const t = $('toast'); if (!t.hidden && /^Tap again to play as /.test(t.textContent)) { clearTimeout(toastTimer); t.hidden = true; } }
function renderPick() {
  const box = $('menu-pick'), me = T?.you?.userId;
  const takes = !!S && !T.solo && !isDM() && (S.settings.characters ?? 'own-trusted') !== 'new';      // #757: a table that takes characters people bring
  const plan = pickPlan(S, { me, dm: !!S && isDM(), solo: !!(T?.solo || T?.readOnly), takes }), hasChar = plan.has;
  if (hasChar && pickMenu >= 0) { const was = pickMenu; pickMenu = -1; if (was === menuCloses && D.arc) D.close(false); }
  // #2340: the list asked for again is put away when the hero is theirs (the menu with it, as the first time), and when the menu, the rule or their first hero goes.
  const taken = pickMore >= 0 && plan.held > pickMore;
  if (taken || !D.isOpen || !hasChar || S.settings.moreHeroes !== 'on') pickMore = -1;
  if (taken && D.arc) D.close(false);
  const more = pickMore >= 0, free = hasChar ? [] : plan.open;
  $('pick-more').hidden = !plan.another || more;
  const bring = takes && (!hasChar || more || !!RC.waiting());       // #2342: and for another hero, where the rule allows one; an offer that waits stays in sight
  const rows = pickList(more ? plan.open : free, !!S && !T.solo && !isDM() && (!hasChar || more));
  box.hidden = !rows && !bring;
  // #1737: a section that is not shown says nothing either, so no read of the page still says "Pick who you play" to a player who has a hero.
  for (const [id, words] of [['pick-title', hasChar ? 'Play another hero' : 'Pick who you play'], ['pick-note', hasChar && !more ? '' : 'Or ask the DM to give you one']]) { const w = box.hidden ? '' : words; if ($(id).textContent !== w) $(id).textContent = w; }
  bringHtml(bring);
  { const says = outsideOn(S?.settings) && !more ? JOIN_LINE : '', p = $('pick-dice'); p.hidden = !says; if (p.textContent !== says) p.textContent = says; }       // outside dice: what a joining player is told (Decision 1)
  if (hasChar && !more) pickToastGone();       // the pick has succeeded: its "Tap again" is no longer true
  if (!free.length) { if (hasChar || !S) pickSeen.clear(); return; }
  if (!$('lobby').hidden) return;
  const fresh = free.filter((x) => !pickSeen.has(x.id));
  pickSeen.clear(); for (const x of free) pickSeen.add(x.id);
  if (fresh.length && !D.isOpen) { D.open(); pickMenu = menuCloses; }
}
// Bring a character (#757, #2264): "Bring a character" opens My characters (or the build sheet) to choose or make a character, whose whole file goes to the table server
// as a joining player's does (reviewchar.js, `offer`): the server makes the report, and this player is told what the DM answers. The engine's own `offer` action is no
// longer sent from here; a saved game that holds one still shows it to the DM (`offerRows`).
let bringMore = null, bringSay = false;       // #2342: the name of another hero brought by a player who has one, and whether "sent" is still to be said
function bringOffer(sheet, file = makeFile(sheet)) {
  bringMore = pickPlan(S, { me: T?.you?.userId }).has ? String(sheet.name ?? 'Your character') : null; bringSay = !!bringMore;
  RC.send({ text: JSON.stringify(file), name: String(sheet.name ?? '') });
  renderPick(); D.open();
}
function bringHtml(on) {
  const box = $('pick-bring'), sent = on ? RC.waiting() : null, r = on ? S.settings.level : null;
  box.hidden = !on;
  const range = r && Number.isInteger(r.min) && Number.isInteger(r.max) ? (r.min === r.max ? `level ${r.min}` : `levels ${r.min} to ${r.max}`) : '';
  const html = !on ? '' : sent
    ? `<p class="bring-text" id="bring-wait" role="status"><b>Waiting for the DM</b> to read ${esc(sent.name || 'your character')}.</p><button type="button" id="bring-again" data-bring>Offer a different character</button>`
    : `<button type="button" id="bring-open" data-bring>Bring a character</button><p class="bring-text">From My characters on this device, or built now. The DM reads it and lets it in or not.${range ? ` This adventure is for ${esc(range)}.` : ''}</p>`;
  const sig = `${html}${JSON.stringify(sent?.report ?? null)}`;
  if (box.dataset.sig !== sig) { box.dataset.sig = sig; box.innerHTML = html; const report = sent && RC.ownReport(); if (report) box.append(report); }       // the report on their own file, as the waiting card shows it
}
// Dead: the character's page says so, with the way to what happened.
function deadLine(e) {
  const d = $('dead-line'), on = !!e && e.kind === 'pc' && !!e.dead && mine(e);
  d.hidden = !on;
  const html = on ? `${esc(shownName(S, e))} has died. ${isDM() ? 'You decide what happens next.' : 'Your DM decides what happens next.'} <button type="button" class="link" data-menu-open="log">Open the log</button>` : '';
  if (d.dataset.sig !== html) { d.dataset.sig = html; d.innerHTML = html; }
}
// Breath under water (breath.js, DEBT T110 (1)): a line under the character's Hit Points, "Holding breath: 2 rounds left" or "Out of breath". It is made here, beside the
// status pills, and is empty for a creature not under the surface, one that needs no air, or one whose breath we were not sent.
function breathLine(e) {
  let p = $('c-breath');
  if (!p) { p = document.createElement('p'); p.id = 'c-breath'; p.setAttribute('role', 'status'); p.hidden = true; $('c-hp').after(p); }
  const v = e ? breathView(S, e) : null;
  p.hidden = !v; p.classList.toggle('warn', !!v?.warn);
  if (p.textContent !== (v?.words ?? '')) p.textContent = v?.words ?? '';
}
function sizeDock() { const t = pageRect($('btn-menu')); R.inset = Math.max((t.height ? Math.max(0, innerHeight - t.top + 12) * 0.85 : 0), rpInset) - 2 * flyNudge; }      // a flyer's column slides the picture down (an inset of 2 px moves it 1 px) so its top is on the screen      // the dock is gone (M4): the map keeps clear of the token's strip, as it did of the empty dock
let joinNo = null;               // the fight whose "Bring the others in?" was put off
// The party members a running fight has left outside, who could be brought in: alive, able, on their own feet (a rider goes with its mount).
const outsiders = (st) => Object.values(st.entities).filter((x) => x.side === 'party' && !x.dead && up(x) && !x.riding && !x.hidden && x.bond?.turn !== 'none' && !st.encounter.order.some((o) => o.id === x.id));
// #2108: of those, whom the engine would bring in now, asked once for each state of the table.
let joinAsked = null;
function joinable(out) {
  const key = `${stamp}|${S.encounter.id}|${out.map((x) => x.id)}`;
  if (joinAsked?.key !== key) joinAsked = { key, who: whoJoins(S, out.map((x) => x.id), apply) };
  return joinAsked.who;
}
// The open Short Rest's chip (#1255): shown to whoever controls a creature the rest names with a die to spend, until it closes. The DM at a table has the card and the Rest group instead.
function restChip() {
  const who = S && (!isDM() || T.solo) ? Object.values(S.entities).filter((x) => restOpenFor(S, x) && mine(x) && x.hp > 0 && (x.hd ?? 0) > 0) : [];
  $('rest-chip').hidden = !who.length; $('rest-chip').dataset.who = who.map((x) => x.id).join(' ');
}
$('rest-chip').onclick = () => {
  const ids = $('rest-chip').dataset.who.split(' ').filter(Boolean), id = ids.includes(selId) ? selId : ids[0];
  if (!id) return;
  select(id); D.open('sheet'); refresh(); AP.openGroup('rest');
};
function joinTop() { document.body.style.setProperty('--join-top', `${Math.max(0, Math.round(innerHeight - $('join').getBoundingClientRect().top))}px`); }       // #2040: where the bring-in bar's top is, for the foes' card above it
function refresh() {
  if (!S) return;
  if (selId !== popSel) { popSel = selId; POP.ui(); }       // a sheet pop-out follows the selection
  restChip();
  flyMemo = null;
  if (mode.kind === 'fly') { const fe = S.entities[selId]; if (!fe || fe.id !== mode.id || mode.stamp !== pickStamp(S, fe) || !flyCan(fe)) mode = MOVE; }      // the column closes after a move, a fall, a turn change, the loss of flight
  const enc = S.encounter, cur = current(S), e = S.entities[selId];
  document.body.classList.toggle('fight', !!enc);
  // A fight with party members outside it: the DM (in solo, the player) is asked once per fight whether to bring them in (`joinFight`, #671).
  const out = enc && isDM() && !T.readOnly && joinNo !== enc.id ? outsiders(S) : [];
  $('join').hidden = !out.length;
  // #2040: the foes' card (adventurepanel.css `.ap-ask`) stands above this bar, not over it: where the bar's top is, measured once it is up.
  document.body.classList.toggle('join-up', !!out.length);
  if (!out.length) document.body.style.removeProperty('--join-top');
  if (out.length) {       // #2108: the button offers only those who can be brought in; the rest are named, with the engine's reason
    const who = joinable(out), can = who ? out.filter((x) => who.can.includes(x.id)) : out, w = joinWords(can.map((x) => shownName(S, x))), all = joinWords(out.map((x) => shownName(S, x))).who;
    const why = cannotWords((who?.cannot ?? []).map((c) => ({ name: S.entities[c.id].name, why: c.why })));
    const ask = can.length ? `${w.ask}${why ? ` ${why}` : ''}` : `Nobody can be brought into the fight. ${why}`;
    if ($('join-text').textContent !== ask) $('join-text').textContent = ask;
    $('join-yes').hidden = !can.length; $('join-yes').textContent = `Bring ${w.who} in`; $('join-no').setAttribute('aria-label', `Not now: leave ${all} out of the fight`); joinTop();
  }
  showTurn(); turnStarts(); showOffline(); hpNote(); deadLine(e); WAIT.refresh();
  // Setup's last section: leaving this game for the starting screen (a solo game stays saved on this device; a new one starts from the lobby).
  $('btn-leave').hidden = false; $('set-sec-leave').hidden = !!T.readOnly;
  { const n = leaveNote(); if ($('set-leave-note').textContent !== n) $('set-leave-note').textContent = n; }
  showUndo();

  // The characters (Decision 4b): one place for each creature this person controls, rows of the menu's list (menu.md, Decision 5: a tap pulls out that sheet), in turn order
  // (in a fight) or in the party's order; a companion comes after its master. A tap opens that creature's Character screen and selects it. A player with one character sees one.
  {
    const party = $('party');
    // A player's rows are their character and its companions ("Brenna's wolf"); the DM picks a companion on the map or in the tracker.
    const mineRows = Object.values(S.entities).filter((x) => (x.kind === 'pc' || (x.bond && !isDM() && !x.dead)) && mine(x));       // #2080: who nobody plays is offered once, in "Pick who you play" (renderPick), not again here
    const rank = (x) => (enc ? S.encounter.order.findIndex((o) => o.id === x.id) : 0);
    const masters = mineRows.filter((x) => !x.bond).sort((p, q) => (enc ? (rank(p) < 0 ? 99 : rank(p)) - (rank(q) < 0 ? 99 : rank(q)) : 0));      // M8: a row keeps its place in the list when another character is selected
    const list = [];
    const push = (x, under) => {
      list.push({ x, under });
      for (const c of mineRows.filter((k) => k.bond?.to === x.id)) push(c, true);
    };
    for (const m of masters) push(m, false);
    for (const c of mineRows.filter((k) => k.bond && !list.some((l) => l.x === k))) list.push({ x: c, under: true });
    const leading = leaderIds(S);
    const html = list.map(({ x, under }) => {
      const boss = x.bond ? S.entities[x.bond.to] : null;
      const leads = leading.has(x.id), sub0 = x.bond ? `${MONSTERS[x.tpl]?.name ?? x.bond.kind} \u00b7 ${boss ? shownName(S, boss) : 'someone'}'s ${x.bond.kind}` : `Level ${x.level} ${classTitle(x)}`, sub = leads ? `${sub0} \u00b7 leads the party` : sub0;
      const state = heroState(x, enc && x.id === cur, playedByOther(x) ? playerName(x) : null);       // #2358
      const frac = Math.round(Math.max(0, Math.min(1, hpFraction(x))) * 100);
      return `<button type="button" class="pr${leads ? ' lead' : ''}${x.id === selId ? ' sel' : ''}${enc && x.id === cur ? ' now' : ''}${under ? ' under' : ''}" data-id="${esc(x.id)}" data-place="c:${esc(x.id)}"><span class="pr-sig${x.bond ? ' comp' : ''}" style="--c:${esc(x.look?.color || '#888')};--hp:${frac}%" aria-hidden="true"><b>${esc((x.bond ? x.name : shownName(S, x)).slice(0, 1).toUpperCase())}</b></span><span class="pr-txt"><strong>${esc(shownName(S, x))}</strong><small>${esc(sub)}</small></span><span class="pr-state">${esc(state)}</span><span class="mr-chev" aria-hidden="true">&rsaquo;</span></button>`;
    }).join('');
    // #2183: those of the party who are not where the table is come after, each by its place; a tap reads their sheet. The DM is told which player is only watching.
    const watch = isDM() && !T.solo ? watchingIds(S) : new Set();
    const elsewhere = awayList(S, isDM()).filter((r) => r.e.kind === 'pc' || (r.e.bond && !isDM() && controllerOf(r, r.e) === T.you.userId));
    const all = html + elsewhere.map(({ id, e: x, where, entities }) => {
      const owner = watch.size ? controllerOf({ entities }, x) : null, m = watch.has(owner) ? T.lobby?.members.find((y) => y.id === owner) : null;
      const frac = Math.round(Math.max(0, Math.min(1, hpFraction(x))) * 100);
      return `<button type="button" class="pr away" data-away="${esc(id)}"><span class="pr-sig" style="--c:${esc(x.look?.color || '#888')};--hp:${frac}%" aria-hidden="true"><b>${esc(x.name.slice(0, 1).toUpperCase())}</b></span><span class="pr-txt"><strong>${esc(x.name)}</strong><small>${esc(where)}</small>${m ? `<small class="pr-watch">${esc(m.name)} is watching</small>` : ''}</span><span class="pr-state">${x.dead ? 'Dead' : x.abil ? `${x.hp} / ${x.maxHp} HP` : ''}</span><span class="mr-chev" aria-hidden="true">&rsaquo;</span></button>`;
    }).join('');
    if (party.dataset.sig !== all) { party.dataset.sig = all; party.innerHTML = all; }
    AW.sync();
  }

  // selected creature card
  const hl = { selected: selId, turn: enc ? cur : null, own: ownHeroes(S, { dm: isDM() || !!T.solo, mine }) };
  reachMemo = null;
  let hint = '', go = false, multi = null;
  let coverSaid = '';       // #2290: the spell's line whose cover list a phone folds
  let tapLit = false;       // #1765: the aim waits for a tap on a creature
  let featLit = [];       // #1799: a class feature aimed at a creature (Divine Spark) lights none on the map; the creatures it may reach stand for them
  let spotLit = [];       // #1789: a harmful spell aimed at a spot has no lit creature; the foes within its reach stand for them, so Next target can bring one in
  exceptUi = false; bringUi = false; fissureUi = false; friendUi = false; walkUi = false; walkNow = null; clearNow = null; aimUi = false;
  if (walkShow?.aim && (walkShow.mode !== mode || walkShow.stamp !== stamp || walkShow.sel !== selId)) walkShow = null;       // #1869: the aim walk shown goes with the state, the spell and the creature it was shown for
  choicesNow = e && mine(e) && !ED.on ? choicesFor() : null;
  AP.render(e, mode, { my: !!e && mine(e), full: !!e?.abil });
  breathLine(e);
  if (e) {
    // full: we were sent this creature's whole record (a party member, or anything if we are the DM).
    const my = mine(e), full = !!e.abil;
    const myTurn = enc && cur === e.id && up(e);
    // The spell buttons, Metamagic and everything else a creature can do are rows in the action panel's tabs (actionpanel.js).
    if (my && up(e)) {
      // highlights and hint for the armed action
      // A flyer's highlights are the places at the height it has chosen; everyone else's are on the ground.
      if (mode.kind === 'move' && myTurn) {
        // The reach is shaded by cost (C3): the nearest third of what the creature has left, the middle third, the farthest. A flyer's is the places of its height.
        const row = flyRow(e), left = waysLeft(S, e), most = Math.max(left.walk, left.climb, left.fly);
        const opts = row ? null : moveOptions(previewState(S, e), e);
        const stops = row ? row.cells.map((c) => [c.key, c.cost, mostOf(flyH(e), c)]) : [...opts].filter(([, v]) => v.canStop).map(([k, v]) => [k, v.cost, most]);
        hl.move = stops.map(([k]) => k); hl.moveBand = Object.fromEntries(stops.map(([k, cost, of]) => [k, band(cost, of)]));
        reachMemo = { id: e.id, opts, most: row ? Math.max(...stops.map(([, , of]) => of), 0) : most, costs: new Map(stops.map(([k, cost]) => [k, cost])), from: cellKey(e.pos) };       // the cost of a space and the path to it, for the pointer's label (reachLabel)
      }
      // #1750: an attack armed with a weapon the creature no longer has (it was put away, dropped or changed by a spell that ended) is put down, and said, not drawn from a record that is gone
      if (mode.kind === 'attack' && !e.attacks?.some((x) => x.id === mode.id)) { const gone = mode.name ?? mode.label ?? 'That attack'; mode = MOVE; toast(`${gone} is no longer in hand.`, true); }
      if (mode.kind === 'attack') {
        const a = e.attacks.find((x) => x.id === mode.id);
        hl.targets = aimableIn(S, targetsFor(S, e, { attack: mode.id })).filter((id) => hostile(S.entities[id], e)); tapLit = true;       // #1939
        // Grapple, Shove and Punch and Grab: a target the engine would refuse (too big, no hand free) is not offered, and the hint says why (grapple.js).
        const bad = targetRefusals(S, e, mode.id, mode.extra, hl.targets, dry);
        if (bad.length) hl.targets = hl.targets.filter((id) => !bad.some((b) => b.id === id));
        // #981 (hitwall.js): a wall within reach is a thing to attack too, lit where the engine would take it.
        const walls = hitOffers(e), over = hitHover(walls, hl);
        // #1750: the foes in reach are named (with their cover); with none, the nearest foe says why it is no target (too far, a wall between) before the lit wall is offered.
        const what = `${a.name}${mode.label ? ` with ${mode.label}` : ''}`, reach = a.type === 'melee' ? a.reach : a.range[1], cover = coverOnly(e, hl.targets);
        const near = hl.targets.length || bad.length ? null : nearestFoe(e, reach, strikeProbe(e));
        if (walkShow && (walkShow.mode !== mode || walkShow.stamp !== stamp || walkShow.sel !== selId || !walkAtk())) walkShow = null;
        // #1856: a foe that cannot be struck from here, and the walk to a hex where it can be (walkup.js); with none lit the hint offers it, the lit wall last
        walkBudget(120);       // one budget for every foe asked about in this refresh
        const marked = keyMark && !hl.targets.includes(keyMark.id) && S.entities[keyMark.id]?.pos ? keyMark.id : null;       // with a foe marked by V the line, the button and Enter are about that one
        const wk = hl.targets.length || bad.length || walkShow ? null : walkAtk() ? walkOffer(e, [], marked) : null, r0 = marked && wk ? wk.rows[0] : null;
        const nearF = r0 ? { name: name(r0.id), feet: Math.round(r0.feet), ...(r0.feet <= reach && r0.why ? { why: r0.why } : {}) } : near, nobodyRow = nearF && wk ? wk.rows.find((r) => name(r.id) === nearF.name) : null;
        const noWalk = nobodyRow && !nobodyRow.plan?.ok && !nobodyRow.plan?.gaveUp && nobodyRow.kind !== 'other' ? noWalkWords(nearF.name, nobodyRow.kind) : nobodyRow?.plan?.timedOut && nobodyRow.kind !== 'other' ? lookingWords(nearF.name) : null;       // #1874: a search the clock cut short says it is going on, never that there is no way
        const tail = walls.length ? `. Tap ${litWall(walls)} to attack it` : '';
        hint = hl.targets.length ? foeWords(what, hl.targets.map((id) => ({ name: name(id), cover: cover.get(id) })), `${hitWords(a.name, walls, true)}${bad.length ? ` (${bad[0].why})` : ''}${closeSentence(closeOf(e, hl.targets))}`)
          : bad.length ? `${a.name} with ${mode.label}: ${bad[0].why}` : wk?.pick ? `${walkOfferWords({ foe: name(wk.pick.id), kind: wk.pick.kind, feet: Math.round(wk.pick.feet), cost: wk.pick.plan.cost, more: !keyMark && foeIds(e).length > 1 })}${tail}`
          : `${nobodyWords(a.name, reach, nearF)}${noWalk ? `. ${noWalk}` : ''}${tail}`;
        if (wk?.pick) { walkUi = true; walkNow = { foe: wk.pick.id, cost: wk.pick.plan.cost }; }
        if (over) hint = hoverWords(over);
        else if (walkShow) {       // the path and the hex are lit before anything moves; the next tap on the foe, or Walk, goes
          hint = shownWords({ foe: name(walkShow.foe), cost: walkShow.cost, ask: walkShow.ask });
          hl.range = [...(hl.range ?? []), ...walkShow.path]; hl.area = [...(hl.area ?? []), walkShow.key];
          walkUi = true; walkNow = { foe: walkShow.foe, cost: walkShow.cost };
        }
      }
      if (mode.kind === 'attack' && mode.flurry && hl.targets.length) hint = flurryHint(S, e, mode) || hint;
      else if (mode.kind === 'attack' && leftWords(S, e, mode.id)) hint = `${leftWords(S, e, mode.id)}. ${hint}`;       // #2161
      if (mode.kind === 'feature' && mode.area) ({ hint, go } = featureAim(e, hl));
      else if (mode.kind === 'feature') {       // #1750: how far it reaches is drawn and said before a target is chosen (Divine Spark: "40 ft away" came after the tap)
        const far = featureReading(e)?.far ?? 0;
        if (far > 5) hl.range = reachEdge(S, e, far);
        const unchosen = !!(e.feats ?? []).find((x) => x.id === mode.id)?.action?.modes && mode.extra?.mode === undefined;       // a mode not yet chosen names no target
        let ids = null; try { if (far > 0 && !unchosen) ids = targetsFor(S, e, { feature: mode.id, mode: mode.extra?.mode }); } catch { ids = null; }
        featLit = ids ?? [];       // #1799: the creatures it may be aimed at wait for a tap as an attack's do
        hint = featureWords(mode.name, far, ids);
      }
      if (mode.kind === 'fly') hint = flyAim(e, hl);
      if (mode.kind === 'leap') hint = gridWords(`Tap a hex to leap${mode.spell ? ' (Jump)' : ''}`, gridOf(S.map));
      if (mode.kind === 'drift') {       // #1103 (driftaim.js): the spaces the engine would accept are lit; it refuses any other in its own words
        hl.range = driftCells(S, e, { effect: mode.effect }, gridOf(S.map), (h) => hasColumn(S.map, h));
        hint = driftWords(mode.name, drifters(S, e).find((d) => d.id === mode.effect)?.feet ?? 10);
      }
      if (mode.kind === 'roll') hint = rollWords(mode.name, rollers(S, e).find((r) => r.id === mode.effect)?.feet ?? 30, !!mode.pack);
      if (mode.kind === 'action') { ({ hint, go } = actionAim(e, hl)); const d = e.actions.find((x) => x.id === mode.id); tapLit = !!d && !actionProfile(d).area; }
      if (mode.kind === 'spell') {
        const sp = aimOf(), far = farNow(e, sp);
        if (far?.on) {       // #2207: to a place of the world: nothing to tap on this map; the engine's own refusal is shown where the screen can ask it
          const why = S.world ? dry(farAct(far)) : '';       // a player's view holds no world to ask
          hl.allies = far.make ? [] : far.picked.slice();
          hint = worldWords(sp.name, far.kind, far.dest, far.picked.map(name), far.make, why); go = !why;
        }
        else if (isPortalSpell(sp)) {       // #967: the circle and the cells; the preview is the engine's own answer to the cast
          const list = portalDests(S, selId), dest = portalDest(list, mode.pdest), a = portalArgs(dest, mode.cells), pv = a ? portalPv(castAct({ ...a, ...chosen(sp) })) : { ok: null };
          hl.area = (mode.cells ?? []).map(cellKey);
          if (pv.ok === false && hl.area.length) hl.areaBad = true;
          hint = portalWords(sp.name, list, dest, mode.cells, pv);
          go = !!a && pv.ok !== false;
        }
        else if (isGlyphSpell(sp)) {       // #958: the cells (or the container) it is inscribed on; the preview is the engine's own answer to the cast
          const st = glyphSt(), a = glyphArgs(st, !mode.item), pv = a ? glyphPv(castAct({ ...a, ...chosen(sp) })) : { ok: null };
          hl.area = glyphKeys(st, S.map.objects);
          if (pv.ok === false && hl.area.length) hl.areaBad = true;
          hint = glyphWords(sp.name, st, pv, isSymbol(sp) ? mode.choice ?? choicesOf(sp)?.[0] : null);
          go = !!a && pv.ok !== false;
        }
        else if (spotChosen(e, sp)) {       // #2295: Darkness and Daylight on an object: the object is marked and the die casts
          const o = spotChosen(e, sp);
          hl.area = o.hexes; hint = `${sp.name} on the ${o.name.toLowerCase()}: tap the die, or choose "At a point on the map"`; go = true;
        }
        else if (lightFor(e, sp).length) {       // #1541: Light: on the caster, or on an object within reach
          const offers = lightFor(e, sp);
          mode.object = lightPick(offers, mode.object);       // it went out of reach, or out of view: the choice goes back to the caster
          hl.range = offers.filter((o) => o.id !== mode.object).flatMap((o) => o.hexes);
          hl.area = offers.find((o) => o.id === mode.object)?.hexes ?? [];
          hint = lightWords(sp.name, offers, mode.object);
          go = true;
        }
        else if (lampStep(SPELLS[mode.id])) {       // #2295: Dancing Lights: a tap for each light, or (on a later turn) a light and then where it goes
          const step = lampStep(sp), spell = SPELLS[mode.id].def;
          if (mode.again) {
            const was = lampsNow(S, mode.again), list = (mode.lamps ??= was), moved = movedPoints(was, list).length, held = mode.held ?? null;
            hl.area = list.map(cellKey); if (held !== null) hl.range = list.filter((p) => p.n === held).map(cellKey);
            hint = shiftWords(sp.name, spell.again.lights, step.apart, { held, moved, loose: looseLamps(S.map, list, step.apart, FT) });
            go = moved > 0;
          } else {
            const form = mode.choice === 'form', list = (mode.points ??= []);
            if (form && list.length > 1) list.length = 1;
            hl.area = list.map(cellKey);
            hint = hangWords(sp.name, step, list.length, { form, loose: looseLamps(S.map, list, step.apart, FT), range: spell.range });
            go = list.length > 0;
          }
        }
        else if (dirAgain()) {       // #1689: one tap on a space; the engine refuses the caster's own, in its words
          const why = mode.aim ? directionWhy(S, e, sp.name, mode.aim) : '';
          if (mode.aim) hl.area = [cellKey(mode.aim)];
          if (why) hl.areaBad = true;
          hint = why ? `${sp.name}: ${why}` : gridWords(directionWords(sp.name, !!mode.aim), gridOf(S.map));
          go = !!mode.aim && !why;
        }
        else if (unaimed(sp)) { hint = `${sp.name}: choose the ${imbueOf(sp) ? 'weapon' : ritualFor(e, sp) && !mode.item ? (mode.ritual === false ? 'slot' : 'way to cast (as a Ritual: no slot)') : choicesOf(sp) && !slotMenu(e, sp) ? 'option' : 'slot'}, then tap the die`; go = true; }
        else if (zoneMove()) {       // #1019: a zone's later action puts its area somewhere else: the reach is from where the area is, and a player is offered only what the party has seen
          const m = zoneMove(), player = !isDM(), why = mode.aim ? moveWhy(S, e, m, mode.aim, { player }) : '';
          hl.range = moveEdge(S, m, { player });
          hl.area = (mode.aim ? moveHexes(S, e, m, mode.aim) : []).map(cellKey);
          if (mode.aim && !hl.area.length) hl.area = [cellKey(mode.aim)];       // nothing can be laid out there: the spot itself is shown refused
          if (why) hl.areaBad = true;
          const caught = why ? [] : Object.values(S.entities).filter((x) => !x.dead && hl.area.includes(cellCol(x.pos)));
          mode.tapCasts = tapAgainCasts(sp.harmful, caught, e, hostile);       // #2058
          hint = why ? `${sp.name}: ${why}` : gridWords(moveWords(m, { aimed: !!mode.aim, names: caught.map((x) => name(x.id)), tail: mode.pinned ? aimedWords(gridOf(S.map), mode.tapCasts) : '' }), gridOf(S.map));
          go = !!mode.aim && !why;
        }
        else if (isObjectAim(sp)) {
          const offers = objectsFor(S, e, sp);
          if (!offers.some((o) => o.id === mode.object)) mode.object = null;       // it went out of reach, or out of view: the choice goes with it
          hl.range = offers.filter((o) => o.id !== mode.object).flatMap((o) => o.hexes);
          hl.area = offers.find((o) => o.id === mode.object)?.hexes ?? [];
          hint = objectWords(sp.name, offers, mode.object);
          go = !!mode.object;
        }
        else if (isWallAim(sp)) {
          if (!wallNeeded(sp, mode.choice ?? choicesOf(sp)?.[0])) { mode.wall = null; hint = `${sp.name}: another shape names no wall. Tap the die, the DM applies it`; go = true; }
          else {
            const offers = wallsFor(S, e, sp);
            if (!offers.some((o) => o.id === mode.wall?.id)) mode.wall = null;       // it went out of reach, or out of view: the choice goes with it
            const on = mode.wall?.id ?? (mode.hoverWall && offers.some((o) => o.id === mode.hoverWall) ? mode.hoverWall : null);
            hl.range = offers.filter((o) => o.id !== on).flatMap((o) => o.hexes);
            hl.area = offers.find((o) => o.id === on)?.hexes ?? [];
            hint = stoneWords(sp.name, offers, mode.wall?.id);
            go = !!mode.wall;
          }
        }
        else if (isStone(sp)) {       // #947: Wall of Stone, a straight wall or a chain of panels; the preview is the engine's own answer to the cast
          const st = stoneSt(true), a = stoneArgs(st), pv = a ? stonePv(castAct(a)) : { ok: null }, G = gridOf(S.map);
          const drawn = pv.ok ? pv.panels : st.laying === 'chain' ? chainPanels(st.chain) : [];
          hl.area = drawn.length ? panelKeys(drawn, G) : st.laying === 'chain' && st.chain.length ? panelKeys([{ a: st.chain[0], b: st.chain[0] }], G) : [];
          if (pv.ok === false && drawn.length) hl.areaBad = true;
          hl.targets = pv.ok ? pv.moved.map((m) => m.id) : [];
          hint = panelWords(sp.name, st, pv, name, stoneMost(sp));
          go = !!a && pv.ok !== false;
        }
        else if (sp.area) {
          const cubes = isCubes(sp);       // #1111: Fire Storm's cubes, a tap on a space for each
          const aimed = !!mode.aim || sp.area.shape === 'emanation' || isPathWall(sp) || cubes;       // an emanation surrounds the caster: nothing to aim
          const path = isPathWall(sp), ring = isRing(sp, mode), wall = isWall(sp) && !path && !ring && !!mode.aim;
          const form = path ? { path: mode.path ?? [] } : ring ? { ring: true } : null;       // #1107: the wall the caster shapes; the engine is asked on a copy and says why it would refuse
          let shown = null, shapeWhy = '';
          if (form && (path ? form.path.length : mode.aim)) { try { shown = aimArea(S, e, sp.name, sp.area, sp.range, mode.aim ?? undefined, undefined, { ...form, player: !isDM() }); } catch (err) { shapeWhy = String(err?.message ?? err); } }
          let cubeSt = null;
          if (cubes) {       // each cube is laid out as the engine would, alone; the whole is asked of it on a copy, and a cube that touches no other is warned about, not blocked
            const list = mode.cubes ?? [], one = { ...sp.area, count: undefined }, G = gridOf(S.map), lays = [];
            for (const c of list) { try { lays.push(aimArea(S, e, sp.name, one, sp.range, c, undefined, { player: !isDM() }).hexes); } catch { lays.push([]); } }
            let all = null, why = '';
            if (list.length) { try { all = aimArea(S, e, sp.name, sp.area, sp.range, undefined, undefined, { cubes: list, player: !isDM() }); } catch (err) { why = String(err?.message ?? err); } }
            const loose = looseCubes(lays, G), touch = /must touch another/.test(why);
            cubeSt = { lays, all, loose: loose.length, why: touch ? '' : why, bad: !!why && !touch, hexes: [...new Map(lays.flat().map((h) => [cellKey(h), h])).values()] };
          }
          const hexes = cubes ? cubeSt.hexes : path ? (mode.path ?? []) : ring ? (shown?.hexes ?? (mode.aim ? ringCells(mode.aim, sp.area.ring.size, gridOf(S.map)) : [])) : aimed ? areaHexes(S, e, sp, mode.aim, wall ? wallToward(mode) : undefined) : [];
          hl.area = hexes.map(cellKey); hl.areaZ = aimHeight(e, sp.area);
          if (hasExcept(sp)) { if (!aimed || !mode.pinned) mode.except = []; else { const out = (mode.except ??= []).filter((k) => hl.area.includes(k)); mode.except = out; hl.area = shaded(hl.area, out); } }       // #934: Plant Growth's cells left out are shown unshaded
          const caught = unspared(sp, cubeSt?.all ? cubeSt.all.targets : shown ? shown.targets : areaCaught(aimArea, S, e, sp, mode.aim ?? undefined, wall ? wallToward(mode) : undefined), e, hostile);       // #2161: not those the cast will spare
          const how = aimHow(sp.area, sp.range);
          mode.tapCasts = !!sp.area.choose || tapAgainCasts(sp.harmful, caught, e, hostile);       // #2058: a pick among those caught leaves the friends out
          // An area whose caster picks among those caught (Slow, Mass Cure Wounds): foes for a harmful one, friends for a kind one.
          if (sp.area.choose && aimed) mode.picked = caught.filter((x) => hostile(x, e) === sp.harmful).slice(0, spellMost(e, sp)).map((x) => x.id);
          const shelter = aimed && !cubes && !path && !ring && !wall && sp.area.shape !== 'emanation' ? shelterWords(walledOff(aimArea, S, e, sp.name, sp.area, sp.range, mode.aim, undefined, areaCaught(aimArea, S, e, sp, mode.aim))) : '';       // #2202: who a wall keeps out
          const named = sp.area.choose ? (mode.picked ?? []).map(name) : caught.map((x) => x.name);
          hint = cubes ? cubeWords(sp.name, (mode.cubes ?? []).length, cubeMost(sp), caught.map((x) => x.name), { why: cubeSt.why, loose: cubeSt.loose }) : path ? pathWords(sp.name, hexes.length, pathMost(sp), mode.pathWhy || shapeWhy) : ring ? (shapeWhy ? `${sp.name}: ${shapeWhy}` : ringWords(sp.name, named)) : wall ? wallWords(sp.name, mode, named) : aimed ? `${sp.name} ${sp.area.choose ? 'affects' : 'catches'} ${named.length ? named.join(', ') : 'nobody'}${shelter}${mode.pinned ? `. ${aimedWords(gridOf(S.map), mode.tapCasts)}` : ''}` : `${sp.name}: ${how}`;
          if (wall && !mode.tapCasts) hint = wallFriendWords(hint.split('. ')[0]);
          go = aimed && hexes.length > 0 && !((path || ring) && shapeWhy) && !(cubes && cubeSt.bad);
          if (cubes && cubeSt.bad) hl.areaBad = true;
          if (path && shapeWhy) hl.areaBad = true;
          { const ask = isWard(sp) && aimed ? wardWords(sp, mode) : null; if (ask) { hint = ask; go = false; } }       // Magic Circle: at least one kind before the die confirms
          const far = reachAim(e, hl, sp.name, sp.area, sp.range);
          if (sp.harmful && atSpot(sp.area, sp.range) && !cubes && !path && !ring && !wall) spotLit = Object.values(S.entities).filter((x) => x.pos && up(x) && hostile(x, e) && inReach(S, e, x.pos, sp.range)).map((x) => x.id);
          if (far) { hint = far; go = false; }
          else if (warnsFriends(sp) && aimed && !!mode.aim && !cubes && !path && !ring && !wall) { const warn = friendHint(e, sp, caught, hl); if (warn) hint = `${catchWords(sp.name, caught.length - friendsIn(caught, e, hostile).length)}${shelter}${mode.pinned && !warn.includes(CAST_HERE) ? `. ${aimedWords(gridOf(S.map), mode.tapCasts)}` : ''}. ${gridWords(warn, gridOf(S.map))}`; }       // #1771; #2249: the foes are counted, the friends named once
          if (mode.again && laterSpell(SPELLS[mode.id], !!mode.other) && sp.area.shape !== 'emanation') {       // #1034: a player is offered only cells the party has seen for a point aim, as the engine holds them to
            const player = !isDM(), why = laterWhy(S, e, sp, mode.aim, { player });
            if (player && hl.range) hl.range = exploredOnly(S, e, hl.range);
            if (why) { hint = why; go = false; hl.areaBad = true; clearNow = null; }
          }
          if (!far && isFissureSpell(sp) && aimed && mode.pinned && mode.aim && !mode.again) {       // #1408 (fissureaim.js): the fissures are named on the circle's edge; the circle is shaded, the edge outlined, each band lit as the engine would open it
            const G = gridOf(S.map), st = (mode.fiss ??= newFissures()), fe = fissureEdge(S, e, sp, mode.aim, G, { player: !isDM() }), bad = fissureProblem(G, fe.cells, st, sp.name, fe.sent);
            hl.move = [...fe.cells]; hl.range = fe.edge.map(cellKey); hl.area = fissureKeys(st, fe.cells, G);
            if (bad) hl.areaBad = true;
            hint = gridWords(fissureWords(sp.name, st, bad), G); go = true; fissureUi = true;
          }
          if (!far && hasExcept(sp) && aimed && mode.pinned) { hint = gridWords(exceptWords(sp.name, mode.except.length), gridOf(S.map)); exceptUi = go; }
          if (hasExcept(sp) && aimed && mode.pinned && mode.except?.length) hl.range = [...(hl.range ?? []), ...mode.except];       // the cells left out, outlined where they sit
        } else {
          const ids = aimableIn(S, spellTargets(e, sp)); tapLit = true;       // #1939
          { const far = rangeAt(sp.def, e.level); if (Number.isFinite(far) && far > 5 && !mode.again && !hl.range) hl.range = reachEdge(S, e, far); }       // #1750: the reach, drawn before a target is chosen
          // A save that one being fought succeeds on (Enthrall, #2295) is for anyone not yet fought, the other side above all: every valid target but the caster is lit.
          if (bodyAim()) { hl.bodies = true; hl.allies = ids.filter((id) => !hostile(S.entities[id], e)); hl.targets = ids.filter((id) => hostile(S.entities[id], e)); }       // #2387: every body in reach, a friend's or a foe's
          else if (sp.def.effects.some((st) => st.succeedIf)) hl.targets = ids.filter((id) => id !== e.id);
          else if (!sp.harmful) hl.allies = ids.filter((id) => !hostile(S.entities[id], e));
          else hl.targets = ids.filter((id) => hostile(S.entities[id], e));
          // Several targets (Magic Missile's darts, Bless): each tap adds one until there are enough, or Cast.
          const most = spellMost(e, sp), picked = mode.picked ?? [];
          if (picked.length || (hl.allies || hl.targets).length || (hl.bodies && hl.targets.length)) multi = { most, n: picked.length };
          if (imbueOf(sp) && mode.holder) { hint = `${sp.name} on ${name(mode.holder)}: choose the weapon, then tap the die`; go = true; }
          else if (picked.length) {
            const told = spellRoll(sp.def) === 'attack' ? coverOnly(e, picked.filter((x) => S.entities[x]?.pos)) : new Map();       // #2355: cover and dark are said before the die, not only in the log after it
            const who = (x) => name(x) + (sp.harmful && S.entities[x] && !hostile(S.entities[x], e) ? ' (a friend)' : '') + (told.get(x) ? ` (${told.get(x)})` : '');
            hint = sp.repeat && most > 1 ? `${sp.name}: ${dartWords(picked, most, who)}, then tap the die${closeSentence(closeOf(e, picked))}` : `${sp.name}: ${picked.map(who).join(', ')}${closeSentence(closeOf(e, picked))}. ${most > 1 ? 'Tap another, double-tap one to take it off' : 'Tap another to swap it'}, then tap the die`;       // #2139: the darts not tapped are said before the die
          }
          else if (hl.bodies) hint = hl.allies.length || hl.targets.length ? bodyAimWords(sp.name) : noBodyWords(sp.name, sp.range);       // #2387
          else hint = (hl.allies || hl.targets).length ? ((cover) => {       // #2290
            const folds = !!cover && shortCard(), line = `${sp.name}: tap ${most > 1 ? `up to ${most} ${sp.repeat ? 'times' : 'targets'}, then the die` : 'a target, then the die'}${closeSentence(closeOf(e, hl.targets ?? []))}${folds && !mode.coverOpen ? '' : cover}`;       // #2449: never folded away
            if (folds) coverSaid = line;
            return line;
          })(coverHint(e, hl.targets ?? [], sp.id)) : spellNobody(e, sp);
        }
        // #1097 (placeaim.js): Dispel Magic aimed at a place: the place is marked, the lasting spells that cover it are lit, and the die waits.
        if (isPlaceSpell(sp)) {
          if (mode.place && (mode.picked ?? []).length) mode.place = null;
          if (mode.place) {
            const cover = coveringAt(S, mode.place);
            hl.range = litCells(cover).filter((k) => k !== cellKey(mode.place)); hl.area = [cellKey(mode.place)]; hl.targets = []; hl.allies = [];
            hint = gridWords(placeWords(sp.name, cover), gridOf(S.map)); go = true; multi = null;
          } else if (!(mode.picked ?? []).length) hint = gridWords(`${sp.name}: tap a creature, or an empty hex to dispel the lasting spells there, then the die`, gridOf(S.map));
        }
        // #912: a teleport or a chosen-space move asks for one more tap, the space; the engine's own answer says which spaces it would take (destaim.js).
        if (askNow(sp, mode.picked) && !far?.on) {
          const d = destOf(sp), spots = destSpots(e, sp), G = gridOf(S.map);
          tapLit = false;       // #1765: the space is what waits for the tap
          if (mode.dest && spots.tried && !spots.lit.some((h) => cellKey(h) === cellKey(mode.dest))) mode.dest = null;
          hl.range = spots.lit.filter((h) => !mode.dest || cellKey(h) !== cellKey(mode.dest)).map(cellKey);
          hl.area = mode.dest ? [cellKey(mode.dest)] : [];
          hint = gridWords(destWords(sp.name, d, { chosen: !!mode.dest, who: name(mode.picked?.[0]), tried: spots.tried, none: spots.why }), G);
          go = !!mode.dest; multi = null;
          const b = bringOf(sp);
          if (b && mode.dest) {       // #1088: Dimension Door and Teleport: who comes along, named after the space
            const list = bringList(e, sp, b), ok = list.filter((x) => !x.why).map((x) => x.id);
            mode.bring = (mode.bring ?? []).filter((id) => ok.includes(id));
            hl.allies = ok.filter((id) => !mode.bring.includes(id)); hl.targets = mode.bring.slice();
            hint = gridWords(bringWords(sp.name, b, mode.bring.map(name), { none: !ok.length }), G);
            bringUi = true;
          }
        }
      }
    }
  }
  // Movement an Opportunity Attack gave (allowance.js): to its holder, the reach shaded with Move and Don't move; to the DM whose auto-play waits for it, who is waiting
  // and a button to give it up. A line in the hint bar today; the one-token menu will show it as a prompt arriving while it is closed.
  const waits = autoWaits(), offer = !hint && e && mine(e) && (mode === MOVE || mode.kind === 'owed') ? offerOf(S, e) : null;
  owedUi = null; owedDesk = [];
  // #1990: the waited-for creatures no connected player plays lapse by themselves, unless the desk has pressed Move (armed) and is choosing the place.
  const desk = mode.kind === 'owed' ? [] : unclaimed(waits, playerHere);
  lapse = lapseStep(lapse, desk, Date.now(), { turn: S?.encounter ? `${S.encounter.round}.${S.encounter.turn}` : '' });
  if (offer) {
    owedUi = 'offer'; hint = offerWords(offer, { armed: mode.kind === 'owed', waiting: waits.some((w) => w.id === offer.id), secs: lapse && desk.some((d) => d.id === offer.id) ? lapse.secs : null, auto: $('dm-auto').checked });
    { const row = flyRow(e); hl.move = reachOf(S, e, (v) => inRow(S.map, row, v.h)); }
  } else if (!hint && mode === MOVE && waits.length) {
    owedUi = 'wait'; owedWho = waits.map((w) => w.id); hint = waitWords(waits);
    if (desk.length) { owedDesk = desk.map((d) => d.id); hint = deskWaitWords(desk, lapse.secs, waits.filter((w) => !desk.some((d) => d.id === w.id)), { auto: $('dm-auto').checked }); }
  }
  document.getElementById('hint').classList.toggle('owed-desk', owedUi === 'wait' && owedDesk.length > 0);
  if (lapse) document.getElementById('hint').style.setProperty('--lapse', String(lapse.left / LAPSE_MS));
  if (!hint && !ED.on && !owedUi && mode === MOVE && S.entities[selId] && mine(S.entities[selId])) { hint = tapHint(S.entities[selId]) || outsideHint(S.entities[selId]); tapUi = !!hint; }       // #1244; #2051
  else { tapNow = null; tapUi = false; }
  const dmo = !hint && !owedUi && !S.prompt && !S.pending ? dmOffer() : null; dmStrikeShown = !!dmo;       // #2249
  if (dmo) { hint = dmTurnWords(shownName(S, dmo.e), name(dmo.f.id), dmo.why); tapUi = true; }
  if (hint && mode.kind === 'spell' && S.entities[selId]) hint += CLS.hint(S.entities[selId], mode.id);
  if (hint && mode.kind === 'spell' && mode.again && againChoiceWhy(SPELLS[mode.id], mode.choice)) hint += ` (choose an option on the sheet first)`;       // #1052
  if (WT.picking() && isDM()) hint = WT.hint();
  if (OS.picking() && isDM()) hint = OS.hint();
  if (mode.kind === 'spawn') hint = gridWords(spawnHint(MONSTERS[mode.monster].name, mode.name, pinWords(S)), gridOf(S.map));       // #1725: the mode stays on after a tap
  if (mode.kind === 'place') hint = gridWords(placeFloorWords(name(selId), placeFloorNow()), gridOf(S.map)).replace(`place ${name(selId)}`, (m) => `${m}${pinWords(S, selId)}`);      // #2413: on a navigation map, its pin       // #2084 (#2029 item 3): the floor the tap puts them on, and the arrows that change it
  if (mode.kind === 'encounter') hint = gridWords('Tap the hex where the fight breaks out', gridOf(S.map));
  if (mode.kind === 'follow') hint = `Tap the party member ${name(selId)} should follow`;
  if (mode.kind === 'party') {       // #1761: the party's walk (no reach is shaded: outside a fight the whole map is in reach, and the wash only dulled it); the engine answers each tap
    const lead = S.entities[mode.id];
    hint = lead ? GM.hintWords(lead, gridOf(S.map).kind) : '';
  }
  if (mode.kind === 'recall' || mode.kind === 'famAttack' || mode.kind === 'cmdTp') hint = CP.hintFor(mode);
  if (mode.kind === 'legendary') hint = LG.hintFor(mode);
  let auxLit = [];       // #1799: a familiar's attack is a creature to tap too
  { const h = CP.render(); if (h) { hl.area = h.area; hl.targets = h.targets; hl.allies = h.allies; if (mode.kind === 'famAttack') auxLit = h.targets ?? []; } }
  { const h = LG.render(); if (h) { hl.move = h.move; hl.moveBand = h.moveBand; hl.area = h.area; hl.targets = h.targets; } }
  if (mode.kind === 'fly') go = !!(mode.marked && mode.point);
  // #750: what waits for the die. Not the movement an Opportunity Attack gave: that keeps its own two buttons.
  waitFor = hint && !owedUi && (go || multi) ? { name: mode.kind === 'fly' ? 'move' : mode.kind === 'action' ? e.actions.find((x) => x.id === mode.id)?.name ?? 'action' : mode.kind === 'spell' ? SPELLS[mode.id].name : mode.name ?? 'action', ...(multi ?? {}) } : null;
  if (!waitFor) { confirming = 0; aimRefusal = null; }
  else if (!dieTold) { dieTold = true; try { prefs.set('hextable.dieTold', true); } catch { /* storage unavailable: it is said again next time */ } dieHelpNow = true; }       // #1750: what the die is for, said the first time one waits on this device; #2084: in the aim note, not over the map
  if (!waitFor || waitFor.n) dieHelpNow = false;       // #2084: said until the first target is chosen (the note then counts them) or the aim ends
  { const note = targetNote(waitFor?.most, waitFor?.n, aimRefusal), n = $('aim-note');
    n.hidden = !note; if (n.textContent !== note) n.textContent = note; }
  if (mode.pinned) dieHelpNow = false;       // #2084: a tap that laid an area has chosen its target: the aim bar, with what it catches and its buttons, keeps its height on a phone
  aimHelp().hidden = !dieHelpNow; aimHelp().textContent = dieHelp(mode.kind === 'spell');       // #2084 (#2029 item 11): the first-time words about the die, a line of the hint bar (a band the map is measured clear of), not a toast over the foe
  if (friendAsk && (!S.entities[friendAsk.id] || !(mode.kind === 'attack' || mode.kind === 'action' || (mode.kind === 'feature' && friendAsk.doubt)))) friendAsk = null;
  if (keyMark?.doubt && !friendAsk?.doubt) keyMark = null;       // #1884: the mark the question set goes with it
  if (friendAsk?.doubt) { hint = doubtWords({ took: name(friendAsk.id), other: name(friendAsk.doubt.other), verb: doubtVerb(), touch: fingerNow() }); friendUi = true; waitFor = null; }       // #1884
  else if (friendAsk) { hint = `${name(friendAsk.id)} is not your enemy. Attack them anyway? (tap them again to confirm)`; friendUi = true; waitFor = null; }       // #1659
  tapLitIds = ED.on ? [] : tapLit ? [...new Set([...(hl.targets ?? []), ...(hl.allies ?? [])])].sort() : [...new Set([...spotLit, ...featLit, ...auxLit])].sort();       // #1839: before the hint, which names the marked one
  const stands = ED.on ? null : foeAsk(); if (stands && tapUi) hint = stands.say;       // #2109: a cantrip offered beside the weapon stays offered
  keyMark = keepMark(keyMark, { lit: walkPool(), aim: aimKey(mode), turn: turnKeyNow(), sel: selId });       // #1856: with a melee attack armed the foes that need a walk are marked by V too
  if (keyMark && hint && e && !friendUi && !walkShow) hint = `${hint}. ${walkMarkLine(e, keyMark.id) ?? markWords({ ...markInfo(e, keyMark.id), taken: keyMark.taken, touch: fingerNow() })}`;
  const step = FS.see(S, { on: T.solo && !T.readOnly && !ED.on, mine: endsTurn() }), tip = step && (!hint || tapUi) && mode === MOVE && !owedUi && !S.prompt && !S.pending && !llBlocked() && !(S.conclusion && S.conclusion.published !== true) && !(MILL.on() && step !== 'turn') ? stepNow(step) : '';       // #2109: a first-steps line, under the hint or alone; not while a fight's rewards wait (their button stands there), and in the guided mill the goal says where to go: only the turn's line is said
  if (hint) hint = gridWords(hint, gridOf(S.map));       // #2413: whatever the bar says of a "hex" says "square" on squares
  firstTip(tip);
  $('hint').hidden = !hint || questionUp(); if (tip && !questionUp()) $('hint').hidden = false; $('hint-text').textContent = hint; $('hint-text').hidden = !hint; $('hint-go').hidden = true;       // #1837: while the reaction question waits the aim's bar is put away; the aim stays and the bar is back when it is answered
  { const t = $('hint-tap'), sk = liveStrike(S.entities[selId]);       // #1388: the strike beside an armed cantrip; #1910: as the hero holds now, not as it did when the cantrip was armed
    const dmw = dmo ? dmStrikeWords(dmo.attack, shownName(S, dmo.e), dmo.walk, dmo.arms) : '';
    const want = strikeWant(S.entities[selId], sk), said = want ? strikeWords(want.weapon, name(want.foe)) : dmw;       // #2332: the button names the foe, and says so while it waits for the second tap
    if (strikeAsk && !strikeAsked(strikeAsk, want, S)) strikeAsk = null;       // a new turn, another foe or weapon: the question is over
    const words = strikeAsk ? armedWords(said) : said;
    t.hidden = !want && !dmo; t.textContent = words; t.disabled = !!dmo?.why; t.setAttribute('aria-label', words); }
  flyBar(S.entities[selId]);
  { const b = coverButton(), on = !!coverSaid && hint.startsWith(coverSaid);       // #2290: only while the line that folded it is the one said
    b.hidden = !on; if (on) { b.textContent = mode.coverOpen ? 'Hide cover' : 'Cover'; b.setAttribute('aria-expanded', String(!!mode.coverOpen)); } }
  document.body.classList.toggle('spell-aim', !ED.on && mode.kind === 'spell' && !!SPELLS[mode.id] && !!S.entities[selId] && !aimOf().area && !unaimed(aimOf()) && !lampStep(aimOf()));       // #2290: a spell tapped onto creatures keeps the sheet up: style.css leaves a strip of map over it (an area folds it, #2049, and the die brings it back whole)
  if ((mode.kind === 'fly') !== flyWas) { flyWas = mode.kind === 'fly'; flyCamera(flyWas); }
  hintWords(offer, waits);
  $('cam-top').hidden = ED.on || !S.map;       // #2179
  { const fe = S.entities[selId], st = fe && mine(fe) && !ED.on ? flyState(S, fe) : null, b = $('cam-fly'), verb = st?.verb ?? 'Fly'; b.hidden = !st?.has;
    if (b.lastChild.textContent !== ` ${verb}`) { b.lastChild.textContent = ` ${verb}`; b.setAttribute('aria-label', `${verb}: choose a height`); b.title = `${verb}: choose a height (Page Up)`; } b.setAttribute('aria-pressed', String(mode.kind === 'fly')); b.classList.toggle('off', !!st && !st.can); }
  openChoices();
  const pick = !ED.on && isDM() && OS.picking() ? lookZ() ?? (S.entities[selId]?.pos ? cutFor(S.map, S.entities[selId].pos) : pickCut(null, S.map?.levels.find((l) => l.id === levelInView(S, selId)))) : null;       // #2248: picking a thing: no roof between the tap and it
  const pf = !ED.on && mode.kind === 'place' && S.entities[selId] ? placeFloorNow() : null, cut = !!pf?.many || pick !== null;       // #2198: placing on a map of floors, the drawing, the banner and the landing are the one floor
  const top = ED.on ? ED.ceiling() : pick ?? (cut ? placeCut(pf) : lookZ() ?? (S.entities[selId] ? cutFor(S.map, S.entities[selId].pos) : Infinity)); const steps = ED.on || cut ? [] : stepsFor(S.map, S.entities[selId]?.pos, top);       // #2273: a creature on a stair is drawn with it; #2331: and the steps up from it
  R.setCeiling(top, cut, steps);     // floors above whoever is selected (or the place Show on the map looks at, or the floor being placed on) are lifted out of the way
  if (!ED.on && hl.move) hl.move = tappable(hl.move, (k) => { const h = parseKey(k), sf = under(S.map, h); return sf && steps.includes(`${sf.level.id}:${cellCol(h)}`) ? top : sf?.level.z; }, top);       // #2139: nothing is lit that a tap refuses
  placeMarks(); shopAreas();
  { const b = $('cam-party'), lead = GM.leaderFor(S, selId, mine), why = GM.groupWhy(S, lead);       // #1761: the control for walking the party together
    if (mode.kind === 'party' && (why || !S.entities[mode.id])) { mode = MOVE; refresh(); return; }
    b.hidden = ED.on || !!S.encounter || !lead; b.classList.toggle('off', !!why); b.setAttribute('aria-pressed', String(mode.kind === 'party'));
    b.title = why || gridWords('Walk the whole party to a hex', gridOf(S.map)); b.setAttribute('aria-label', gridWords('Move the party: tap a hex to walk everyone there', gridOf(S.map))); }
  if (FM.isOpen()) hl.move = [...(hl.move ?? []), ...FM.ghosts()];     // the places being chosen, as faint cells on the map
  { const w = ED.on ? [] : [...WT.marks(), ...OS.marks()]; if (w.length) hl.area = [...(hl.area ?? []), ...w]; }      // the cells the DM chose for the water
  if (!ED.on && mode.kind !== 'fly') { if (WT.picking()) R.onDrag = WT.drag; else if (R.onDrag === WT.drag) R.onDrag = null; }
  hl.marked = keyMark?.id ?? stands?.foe ?? null;       // #1839: the creature the keys marked
  hl.asked = (isDM() ? S.pending?.ask : S.prompt)?.target ?? null;       // #2343: whom a question is about keeps its name; only the player asked and the DM are sent one
  { const a = ED.on ? null : wayDrawn(); if (a) hl.area = [...(hl.area ?? []), a.way.at(-1)];       // #2455: the way of a walk asked about, and its end
    if (!ED.on) { hl.path = a?.way ?? reachPath(); hlNow = hl; } else hlNow = null; }
  R.setHighlights(ED.on ? ED.marks() : hl);
  reachLabel();
  sizeDock();
  NT.sync();
  ED.sync();
  FM.sync();

  if (!$('log').hidden) renderLog();
  SPL.sync(S);
  if (!$('sheet').hidden) { if (S.entities[selId]?.abil) renderSheet(); else $('sheet-body').innerHTML = '<p class="note">Select one of the characters to see its sheet.</p>'; }
  tracker.render();
  TC.sync(S);
  if (isDM()) renderDM();
  TD.sync(); TD.waiting(); LG.sync();
  HO.refresh(); DMN.refresh(); SHOP.refresh(); SHOPS.sync(); syncSay();
  ADV.sync(S); MILL.sync(); MP?.sync(); MODELS.sync(S);
  renderWaiting(); renderPick();
  SC.refresh();
  AT.sync();
  atlasBack();
  PK.worldSync();
  RP.refresh(); DI.refresh();
  CLS.sync(mode);
  D.sync(S);
  aimFold();
  ST.sync(S);
  syncCards();
  lastLineSync();
  if (!$('about').hidden) renderAbout();
}

// The log by combat (logview.js).
const LV = initLogView({
  root: $('log'), list: $('log-list'), prefs, isDM: () => isDM(), nameOf: (id) => (S?.entities[id] ? shownName(S, S.entities[id]) : 'Someone'), clockText,
  line: lineHTML, changed: () => POP.log(),
  outside: () => outsideOn(S?.settings),
  ask: (fight) => T.history({ fight }),
});
// The last-thing line (lastline.js, player-screen.md Decision 5): the log's own words for the newest event that names one of my creatures. A solo player's party is theirs; at a table it
// is the player's own, and the DM's desk (the log has it all) gets no line. The words come from `describe` through the log; the state is read only for whose a creature is.
const llOwns = (id) => { const e = S?.entities[id]; return !!e && (T?.solo ? e.side === 'party' : !isDM() && mine(e)); };
const llBlocked = () => ['cc', 'df', 'rp', 'di'].some((id) => { const el = document.getElementById(id); return !!el && !el.hidden; });
// Just above the note over the die (and the line above it that says what the timer is) when it is up, else above the d20 (the line never covers either, nor the chat button beside the d20).
function lastLinePlace() {
  const box = $('lastline'); if (box.hidden) return;
  const lit = ['wait-why', 'wait-note'].map((i) => $(i)).filter((x) => x && !x.hidden && x.getClientRects().length), anchor = lit.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0] ?? $('btn-menu');       // the highest of the note over the die and the line that says what its timer is
  const top = anchor.getBoundingClientRect().top;
  if (top > 0) box.style.setProperty('--ll-bottom', `${Math.round(innerHeight - top + 6)}px`);
  const r = box.getBoundingClientRect();       // #2227: where the level chip stands clear of the line (style.css); a line not drawn has no place
  if (r.height) document.body.style.setProperty('--ll-clear', `${Math.round(innerHeight - r.top + 4)}px`);
}
// #2304: a handout shown to this player is said on their screen, not only counted on the menu: a toast and the last-thing line, each opening it with a tap.
let llHandout = null;       // { entry, id }: the last-thing line's entry that stands for a handout
const lineHandout = () => (llHandout && llEntry === llHandout.entry && S?.handouts?.some((h) => h.id === llHandout.id) ? llHandout.id : null);
function handoutTold(ev, logged) {
  const words = `New handout: ${ev.title}`, entry = logged ?? {};
  llHandout = { entry, id: ev.handout };
  LL.feed(LLS, { type: 'std', id: '' }, [words, 'head'], { owns: () => true, now: Date.now(), entry }); lastLineSync();
  toast(`${words}. Tap to open it.`, true, 8000);
  const el = $('toast'); if (!el.hidden) { el.classList.add('di-tap'); el.onclick = () => { el.hidden = true; HO.open(ev.handout); }; }       // hidden while a question waits: the line stays
}
function lastLineSync() {
  const box = $('lastline'), now = Date.now();
  const pick = S && (T?.solo || !isDM()) ? LL.choose(LLS, { now, blocked: llBlocked(), any: Object.keys(S.entities).some(llOwns) }) : null;
  const key = pick ? `${pick.muted ? 'm' : 'n'}|${pick.text}` : '';
  if (key !== llShown) {
    llShown = key; box.hidden = !pick;
    if (pick) { $('lastline-text').textContent = pick.text; box.classList.toggle('muted', pick.muted); box.dataset.cls = pick.cls; llEntry = pick.entry; }
    document.body.classList.toggle('has-lastline', !!pick);
  } else if (pick) llEntry = pick.entry;
  $('lastline-go').setAttribute('aria-label', lineHandout() ? 'Open the handout' : 'Open the log at this line');
  lastLinePlace();
  clearTimeout(llTimer);
  const left = LL.expiry(LLS, now);
  if (left !== null) llTimer = setTimeout(lastLineSync, left + 50);
}
addEventListener('resize', lastLinePlace);
addEventListener('resize', () => { if (!$('join').hidden) joinTop(); });       // #2044: the bar moves with a turned phone, so its height is measured again

if (typeof ResizeObserver === 'function') { const ro = new ResizeObserver(lastLinePlace); ro.observe($('wait-note')); ro.observe($('wait-why')); }
$('lastline-text').addEventListener('click', () => { const id = lineHandout(); if (id) HO.open(id); });
$('lastline-go').addEventListener('click', () => { const e = llEntry, id = lineHandout(); if (id) return void HO.open(id); D.open('log/log'); setTimeout(() => { if (!LV.reveal(e)) LV.render(); }, 0); });
function renderLog() { $('log-pops').hidden = !POP.can(); const c = $('log-clock'), t = S && Number.isFinite(S.clock) ? `It is ${clockText(S.clock)}.` : ''; c.hidden = !t; if (c.textContent !== t) c.textContent = t; LV.render(); }      // the clock heads Log and chat, as it heads Turns (M5)

const SPL = sheetSpells({ act: (a) => act(a) });
const openSpells = () => { D.open('sheet'); AP.openGroup('sheet'); const l = $('ap-list'), at = $('sheet-spells'); if (l && at) l.scrollTop += at.getBoundingClientRect().top - l.getBoundingClientRect().top; };       // the list alone: scrollIntoView would move the drawer's own boxes too
// #2244: the ticks for one's own dice are far down the character's page. While the table's rule is on, the head of the page (what the die opens) has a button to them, and the message
// that the rule was turned on is tapped to get there.
const choosesDice = (e) => !!e && (!!T.solo || (!isDM() && mine(e))) && !!diceFromHTML(S, e, { mine: true });
function openOwnDice(id) {
  select(id); D.open('sheet'); refresh(); AP.openGroup('sheet');
  const l = $('ap-list'), at = $('sheet-dice'); if (l && at) l.scrollTop += at.getBoundingClientRect().top - l.getBoundingClientRect().top;       // the list alone, as openSpells
}
function diceOffer(said) {
  const e = [S.entities[selId], ...Object.values(S.entities).filter((x) => x.side === 'party')].find(choosesDice), el = $('toast');
  if (!e) return;
  toast(`${said}. Tap here to choose your rolls.`, true, 9000);
  if (el.hidden || !el.textContent.endsWith('choose your rolls.')) return;       // a question's card is the one thing said
  el.classList.add('di-tap');
  el.onclick = () => { el.hidden = true; openOwnDice(e.id); };
}
function diceHead(e) {
  let b = $('c-dice');
  if (!b) { b = document.createElement('button'); b.type = 'button'; b.id = 'c-dice'; $('c-level').after(b); }
  b.hidden = !choosesDice(e);
  if (b.hidden) return;
  const kinds = rollsOwn(S, e);
  b.textContent = kinds.length ? `Your own dice: ${kindsWords(kinds)}. Change` : 'Roll your own dice: choose which';
  b.onclick = () => openOwnDice(e.id);
}
// The sheet's page is drawn by sheetpage.js, the same for this window and a sheet pop-out; here is what this window lends it.
function renderSheet() {
  const e = S.entities[selId]; diceHead(e); if (!e) return;
  drawSheet($('sheet-body'), e, {
    S, dm: isDM(), solo: !!T.solo, mine, act, dry, spells: SPL, chron: () => (T.solo ? soloRecall(['chronicle']) : chron),
    levelUp: levelUpHtml(S, e, { dm: isDM(), tag: 'sheet', me: T?.you?.userId ?? null }), onLevelUp: (id) => QE.levelUp(id),
    banner: () => CLS.sheetBanner(e), bindBanner: (root) => CLS.bindSheet(root, e), takeHome: SO.can() && mine(e) && e.sheet ? () => SO.ask(e.id) : null, popOut: POP.can() ? () => POP.open('character') : null,
    isHomebrew: (id) => PK.isHomebrew(id), packOf: (id) => PK.packOf(id), reading: (id) => PK.reading(id),
    refresh: () => { refreshAsk = { party: false, block: e.kind === 'npc', at: Date.now() }; act({ type: 'refresh', actor: e.id }); },
  });
}

// DM override (#1733): the unsticking tools on the first screen of DM tools. Each sends an action that already exists (harm, mend, setHp, place, endTurn, legendary done, undo); none is new to the engine.
// The creature is the selected one (the same `selId` the other DM tools use), chosen here from a list so no tap on the map is needed first.
function renderOverride() {
  const box = $('dm-override'); if (!box) return;
  box.hidden = !isDM() || !S;
  if (box.hidden) return;
  const id0 = ovId(), who = $('dmo-who'), list = Object.values(S.entities).filter((x) => !x.object).sort((x, y) => (x.side === 'party' ? 0 : 1) - (y.side === 'party' ? 0 : 1));
  const sig = JSON.stringify([id0, list.map((x) => [x.id, shownName(S, x), x.dead ? 1 : 0])]);
  if (who.dataset.sig !== sig && document.activeElement !== who) {
    who.dataset.sig = sig;
    who.innerHTML = `<option value="">Creature&hellip;</option>${list.map((x) => `<option value="${esc(x.id)}">${esc(shownName(S, x))}${x.dead ? ' (dead)' : ''}</option>`).join('')}`;
    who.value = S.entities[id0] && !S.entities[id0].object ? id0 : '';
  }
  const e = S.entities[id0], hp = typeof e?.maxHp === 'number', enc = S.encounter, cur = enc && !enc.between ? S.entities[current(S)] : null;
  for (const id of ['dmo-heal', 'dmo-dmg', 'dmo-full']) $(id).disabled = !hp;
  $('dmo-move').disabled = !e;
  $('dmo-cond-set').disabled = !e; $('dmo-cond-clear').disabled = !e || !e.cond?.[$('dmo-cond').value];
  { const t = dmoTorch(); t.disabled = !e; t.textContent = e?.light ? 'Put out the light' : 'Give a torch'; }      // #2010: the light of the selected creature, beside Condition (the same `setLight` as the Map screen's button)
  $('dmo-skip').disabled = !cur; $('dmo-skip').textContent = cur ? `Skip ${shownName(S, cur)}'s turn` : 'Skip turn';
  $('dmo-window').hidden = !enc?.between;
  { const r = $('dm-rests'); if (r) r.hidden = !!enc; }       // #2058: no rest in a fight
}
const dmoTorch = () => $('dm-override').querySelector('[data-dmo="torch"]');      // no id: menusections.test.js lists the ids that may stand above the list of DM screens
// #2419: where DM tools opens with a dead creature selected, the override's box shows a living one (`ovStand`, menuplan.js). The selection itself stays
// (Creatures may be about to remove the body) until a button of the override is pressed.
let ovStand = null, ovDm = false;
const ovId = () => (ovStand && ovStand.sel === selId && S?.entities[ovStand.id] && !S.entities[ovStand.id].dead ? ovStand.id : selId);
function ovOpened(why) {
  const dm = why !== 'close' && D.tab === 'dm';
  if (dm && !ovDm) { const id = S && isDM() ? overrideStandIn(S, selId, S.encounter && !S.encounter.between ? current(S) : null) : null; ovStand = id ? { id, sel: selId } : null; }
  ovDm = dm;
}
const ovTake = () => { const id = ovId(); if (id !== selId) { select(id); refresh(); } ovStand = null; };
// Whatever the block does to a creature is done to the one its box shows.
$('dm-override').addEventListener('click', (ev) => { if (ev.target.closest('button:not(#dmo-skip, #dmo-undo, #dmo-window)')) ovTake(); }, true);
const overridePick = () => { const e = S?.entities[selId]; if (!e) toast('Choose a creature first.'); return e; };
function overrideHp(sign) {
  const e = overridePick(); if (!e) return;
  const n = Math.floor(Number($('dmo-amt').value));
  if (!(n > 0)) return toast('Type an amount first.');
  // By the rules (Temporary Hit Points, Resistance, Concentration, death saves); raising the dead is a ruling and sets Hit Points, as the Turns list does.
  if (e.dead) return act({ type: 'setHp', actor: e.id, hp: sign > 0 ? Math.min(e.maxHp, n) : 0 });
  act(sign < 0 ? { type: 'harm', actor: e.id, amount: n } : { type: 'mend', actor: e.id, amount: n });
}
$('dmo-who').onchange = (ev) => { ovStand = null; const id = ev.target.value; if (id) select(id); else deselect(); refresh(); };
$('dmo-heal').onclick = () => overrideHp(1);
$('dmo-dmg').onclick = () => overrideHp(-1);
$('dmo-full').onclick = () => { const e = overridePick(); if (e) act({ type: 'setHp', actor: e.id, hp: e.maxHp }); };
$('dmo-cond').onchange = () => refresh();
$('dmo-cond-set').onclick = () => condSet($('dmo-cond').value);
$('dmo-cond-clear').onclick = () => condClear($('dmo-cond').value);
dmoTorch().onclick = () => { const e = overridePick(); if (e) act({ type: 'setLight', actor: e.id, item: e.light ? null : 'torch' }); };
$('dmo-move').onclick = () => { if (!overridePick()) return; closeDM(); armPlace(); };
$('dmo-skip').onclick = () => { if (S?.encounter && !S.encounter.between) act({ type: 'endTurn', actor: current(S), skip: true }); };
$('dmo-window').onclick = () => act({ type: 'legendary', done: true });

function renderDM() {
  SR.sync(S);
  for (const [id, on] of [['dm-start', !S.encounter], ['dm-end', !!S.encounter]]) { $(id).hidden = !on; $(id).disabled = !on; }      // #2419: one button at the top of DM tools
  $('dm-engage').checked = S.settings.autoEngage; $('dm-passive').value = S.settings.passiveFind ?? 'off'; $('dm-engage-range').value = String(S.settings.engageRange ?? 10);
  renderMarch();
  if (isDM()) { ASK.sync(); GIVE.sync(); }
  { const box = $('dm-legendary'), html = creaturesHtml(S); if (box.dataset.sig !== html && !box.contains(document.activeElement)) { box.dataset.sig = html; box.innerHTML = html; } }
  $('dm-legendary-windows').checked = S.settings.legendaryWindows !== false; $('dm-legendary-resistance').checked = S.settings.legendaryResistance !== false;
  $('dm-sight').value = S.settings.sight ?? 'rooms';
  $('dm-unseen-turns').value = S.settings.unseenTurns ?? 'say'; $('dm-night').value = S.settings.night ?? 'dark';
  $('dm-foe-health').value = S.settings.foeHealth ?? 'rough';
  $('dm-dice-throw').value = S.settings.diceThrow ?? 'auto';
  const lvl = dmLevel(); $('dm-ambient').value = lightShown(lvl); $('dm-ambient-level').textContent = lvl ? lvl.name : '';
  const lit = S.entities[selId]?.light; $('dm-torch').disabled = !S.entities[selId]; $('dm-torch').textContent = lit ? 'Put out selected\'s light' : 'Give selected a torch';
  $('dm-vertical').value = S.settings.vertical ?? 'max'; $('dm-cover').value = S.settings.cover ?? 'on'; $('dm-creature-cover').checked = S.settings.creatureCover !== 'off'; $('dm-climb').checked = S.settings.climbing !== 'off';
  const picked = S.entities[selId], hideable = picked && picked.side !== 'party' && !picked.dead;
  $('dm-hide').disabled = !hideable || (!picked.hidden && inFight(S, picked.id));
  $('dm-hide').textContent = picked?.hidden ? 'Reveal selected' : 'Hide selected';
  $('dm-remove').disabled = !picked; if (!picked || $('dm-remove-sure').dataset.id !== picked.id) $('dm-remove-sure').hidden = true;
  $('dm-size').disabled = !picked; if (picked) $('dm-size').value = picked.size ?? 'medium';
  $('dm-fly').disabled = !picked; $('dm-fly').textContent = picked?.speeds?.fly ? 'Take flight from selected' : 'Give selected flight';
  syncRename(picked); syncBond(picked);
  renderOverride();
  QE.sync(S, selId); WT.sync(S); OS.sync(S);
  $('dm-solo').hidden = !T.solo;
  const lb = T.lobby || { members: [], pending: [] }, table = $('dm-table');
  const owed = lb.pending.length + SHOP.waiting().length + (S.conclusion && S.conclusion.published === false ? 1 : 0) + offersWait().length + TD.due();       // players waiting to be let in, characters offered, and rewards waiting to be settled
  $('dm-badge').hidden = !owed; $('dm-badge').textContent = owed; badgeWords();
  // #2293: an arrival, an offered character or a copy request is said once, after whatever else this update says of it.
  { const news = T.solo ? '' : HC.arrivals(S.todo?.cards ?? []); if (news) setTimeout(() => toast(news, true, 6000), 0); }
  table.textContent = '';
  if (!T.solo) {
    table.innerHTML = `<p class="note">Table code</p><code>${esc(T.you.code)}</code><p class="note">At the table: ${lb.members.map((m) => `${esc(m.name)}${m.online ? '' : ' (away)'}`).join(', ')}</p>`;
    const again = document.createElement('button'); again.type = 'button'; again.id = 'dm-host-card'; again.textContent = 'Show the code and who is waiting as a card';
    again.onclick = () => { closeDM(); HC.open(); };
    table.append(again);
    HC.sync();
    for (const p of lb.pending) {
      const row = document.createElement('div'); row.className = 'req';
      row.innerHTML = `<span><b>${esc(p.name)}</b> wants to join</span><span class="row"></span>`;
      const yes = document.createElement('button'), no = document.createElement('button');
      yes.type = no.type = 'button'; yes.textContent = 'Let in'; no.textContent = 'Decline';
      yes.onclick = () => T.approve(p.id, true); no.onclick = () => T.approve(p.id, false);
      row.lastChild.append(yes, no); table.append(row);
    }
    // A player who lost their seat: "Give a new seat" makes a one-time code, shown here to this DM alone (dm-desks.md, step 5). Kept in memory only, until it ends or the table changes.
    for (const m of lb.members.filter((m) => m.role === 'player')) {
      const row = document.createElement('div'); row.className = 'seatrow'; row.dataset.seat = m.id;
      const held = seatCodes.get(m.id), left = held ? seatLeft(held.expires) : '';
      row.innerHTML = `<div class="row"><span><b>${esc(m.name)}</b></span></div>`;
      const give = document.createElement('button'); give.type = 'button'; give.textContent = held && left ? 'Make another code' : 'Give a new seat';
      give.setAttribute('aria-label', `${give.textContent} to ${m.name}`);
      give.onclick = () => { give.disabled = true; T.reseatCode(m.id).then((r) => { seatCodes.set(m.id, r); seatNote.delete(m.id); }, (e) => seatNote.set(m.id, seatSays(e.error))).finally(() => { if (S) refresh(); }); };
      row.firstChild.append(give);
      if (held && left) { const box = document.createElement('div'); box.className = 'seatcode'; box.setAttribute('role', 'status'); box.innerHTML = `<span class="note">Give ${esc(m.name)} this seat code with the table code. It works once, for ${esc(left)}.</span><b aria-label="Seat code ${esc(seatCodeText(held.code).split('').join(' '))}">${esc(seatCodeText(held.code))}</b>`; row.append(box); }
      else if (held) seatCodes.delete(m.id);
      if (seatNote.has(m.id)) { const n = document.createElement('p'); n.className = 'note'; n.textContent = seatNote.get(m.id); row.append(n); }
      table.append(row);
    }
    // Players at the table with no character (#756): a line each, and a way to the list that gives one.
    for (const m of lb.members.filter((m) => m.role === 'player' && !livingHeroOf(S, m.id))) {       // #2367: a dead hero is none; one left elsewhere is theirs
      const row = document.createElement('div'); row.className = 'req nochar';
      row.innerHTML = `<span><b>${esc(m.name)}</b> has no character</span><span class="row"></span>`;
      const give = document.createElement('button'); give.type = 'button'; give.textContent = 'Give a character';
      give.onclick = () => { D.open('dm/creatures'); FOLDS.open('chars'); };
      row.lastChild.append(give); table.append(row);
    }
    offerRows(table, lb);
    serverOfferRows(table, lb);
    SO.rows(table, lb);
  }
  // Places: the map's regions, whether the players have been shown each, and the foes standing in each (#1738, read from the state; the foes in no region come last).
  const places = $('dm-places'); places.textContent = '';
  $('dm-places-box').hidden = !S.map.regions.length;
  $('dmq-room').disabled = !S.map.regions.length; $('dmq-room').title = S.map.regions.length ? '' : 'This map has no rooms to show';
  const RF = roomsAndFoes(S, { under, regionAt });
  for (const r of RF.rooms) {
    const row = document.createElement('div'); row.className = 'req rf-room';
    row.innerHTML = `<span><b>${esc(r.name)}</b> ${r.revealed ? 'revealed' : 'unseen'}<small class="rf-foes">${esc(foesLine(r.foes))}</small></span><span class="row"></span>`;
    const b = document.createElement('button'); b.type = 'button'; b.textContent = r.revealed ? 'Hide' : 'Reveal';
    b.setAttribute('aria-label', `${r.revealed ? 'Hide' : 'Reveal'} ${r.name}`);
    b.onclick = () => act({ type: 'revealRegion', region: r.id, revealed: !r.revealed });
    row.lastChild.append(b); places.append(row);
  }
  if (RF.elsewhere.length) { const row = document.createElement('div'); row.className = 'req rf-room rf-else'; row.innerHTML = `<span><b>Elsewhere on the map</b><small class="rf-foes">${esc(foesLine(RF.elsewhere))}</small></span>`; places.append(row); }
  // Who plays whom: the DM can hand any character to any player, or take it back.
  const players = lb.members.filter((m) => m.role === 'player');
  $('dm-chars-box').hidden = T.solo; $('dm-leave-box').hidden = T.solo;
  bringSetup();
  const chars = $('dm-chars'); chars.textContent = '';
  if (!T.solo) for (const x of Object.values(S.entities).filter((x) => x.kind === 'pc')) {
    const row = document.createElement('label'); row.className = 'assign';
    const sel = document.createElement('select');
    const known = players.some((m) => m.id === x.owner);
    sel.innerHTML = `<option value="">Nobody (DM)</option>${players.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')}${x.owner && !known ? `<option value="${esc(x.owner)}">${esc(x.ownerName || 'Someone')} (left)</option>` : ''}`;
    sel.value = x.owner || '';
    sel.onchange = () => {
      const m = players.find((p) => p.id === sel.value);
      act(m ? { type: 'claim', entity: x.id, user: m.id, userName: m.name } : { type: 'release', entity: x.id });
    };
    row.append(document.createTextNode(x.name), sel); chars.append(row);
  }
  TC.showHeld();       // #2016: a setting still held keeps the value chosen, not the table's old one
  $('chron-list').innerHTML = (T.solo ? soloRecall(['chronicle']) : chron).slice().reverse().map((c) => `<li><time>${clockText(c.t)}</time>${esc(c.title)}</li>`).join('');
}

// A character offered to the table server (portable characters, P8): the player's choice and report, and the DM's review.
const SO = initSendOff({ getT: () => T, getState: () => S, leave: (kept) => reallyLeave(kept), toast: (text, ms = 6000) => toast(text, false, ms), twoTap });       // a character taken home (sendoff.js)
const RC = initReviewChar({ getT: () => T, levelControl: () => levelControl('setup'), toast: (text) => toast(text, false, 6000),
  heroes: () => Object.values(S?.entities ?? {}).filter((e) => e.kind === 'pc'), rename: (action) => (skipping() ? 'busy' : act(action)) });

// Characters people bring (#757). The offers wait in `S.offers` (the DM's alone). Each is a row under the player's "has no character" line: who offered what, a way to
// read the sheet, the tick for a history nobody vouches for (under `own-trusted`, the default), a note, and Admit or Decline. What the DM has typed or ticked is kept in
// `offerUi` so the next update of the table does not take it away.
const offerUi = new Map();
const LEVEL_RANGE = (S0) => { const r = S0?.settings?.level; return r && Number.isInteger(r.min) && Number.isInteger(r.max) ? r : null; };
const NAMES_RULE = { 'own-trusted': 'bring a character; I tick that I looked at its history', own: 'bring a character; no tick', new: 'not bring one: I make them or give them out' };
// The level range: two levels and Set. Used under an offer when none is set, and in Setup.
function levelControl(id) {
  const ui = offerUi.get(id) ?? {}, r = LEVEL_RANGE(S), mn = ui.min ?? r?.min ?? 1, mx = ui.max ?? r?.max ?? 20;
  const wrap = document.createElement('div'); wrap.className = 'row levelset';
  const opts = Array.from({ length: 20 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');
  wrap.innerHTML = `<label>From level <select data-end="min" aria-label="Lowest level">${opts}</select></label><label>to <select data-end="max" aria-label="Highest level">${opts}</select></label><button type="button" data-set-level>Set the levels</button>`;
  const [a, b] = wrap.querySelectorAll('select'); a.value = String(mn); b.value = String(mx);
  const keep = () => offerUi.set(id, { ...(offerUi.get(id) ?? {}), min: +a.value, max: +b.value });
  a.onchange = b.onchange = keep;
  wrap.querySelector('button').onclick = () => { keep(); if (TC.setting('level', { min: +a.value, max: +b.value })) toast(`${WAITS_WORDS}.`); };       // #2016: held while the monsters play (there is no control to carry the note)
  return wrap;
}
function offerRows(table, lb) {
  const rule = S.settings.characters ?? 'own-trusted', range = LEVEL_RANGE(S), offers = Array.isArray(S.offers) ? S.offers : [];
  for (const k of [...offerUi.keys()]) if (k !== 'setup' && !offers.some((o) => o.user === k)) offerUi.delete(k);
  for (const o of offers) {
    const who = lb.members.find((m) => m.id === o.user), name = who?.name ?? 'Someone who left', ui = offerUi.get(o.user) ?? {};
    const level = levelOf(o.sheet), row = document.createElement('div'); row.className = 'req offer'; row.dataset.user = o.user;
    const need = rule === 'own-trusted';
    row.innerHTML = `<span class="offer-head"><b>${esc(name)}</b> offered <b>${esc(o.sheet.name)}</b>, level ${esc(level)} ${esc(classNames(o.sheet))}</span>
      <details class="offer-sheet"${ui.open ? ' open' : ''}><summary>Read the sheet</summary><dl>${readSheet(o.sheet).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></details>
      ${range ? `<p class="note">This adventure is for ${range.min === range.max ? `level ${range.min}` : `levels ${range.min} to ${range.max}`}.${level < range.min ? ' This one is below it.' : ''}${level > range.max ? ' This one is above it and will not be let in.' : ''}</p>` : `<p class="note offer-held">Set a level range before admitting characters.</p>`}
      ${need ? `<label class="check"><input type="checkbox" data-tick${ui.tick ? ' checked' : ''}> I've looked at its history</label>` : ''}
      <label class="assign">Note <input type="text" maxlength="80" data-note placeholder="Optional, a few words" value="${esc(ui.note ?? '')}"></label>
      <span class="row"><button type="button" data-admit>Admit</button><button type="button" data-decline>Decline</button></span>`;
    const admit = row.querySelector('[data-admit]'), tick = row.querySelector('[data-tick]');
    const gate = () => { const why = !range ? 'Set a level range first.' : need && !tick.checked ? 'Tick that you have looked at its history first.' : ''; admit.disabled = !!why; admit.title = why; };
    row.querySelector('details').ontoggle = (ev) => offerUi.set(o.user, { ...(offerUi.get(o.user) ?? {}), open: ev.target.open });
    if (tick) tick.onchange = () => { offerUi.set(o.user, { ...(offerUi.get(o.user) ?? {}), tick: tick.checked }); gate(); };
    row.querySelector('[data-note]').oninput = (ev) => offerUi.set(o.user, { ...(offerUi.get(o.user) ?? {}), note: ev.target.value });
    gate();
    admit.onclick = () => act({ type: 'admit', user: o.user, ...(who ? { userName: who.name } : {}), ...(need ? { ack: tick.checked } : {}) });
    row.querySelector('[data-decline]').onclick = () => { const note = row.querySelector('[data-note]').value.trim(); act({ type: 'decline', user: o.user, ...(note ? { note } : {}) }); };
    if (!range) row.insertBefore(levelControl(o.user), row.querySelector('.assign'));
    table.append(row);
  }
}
// The characters offered through the server (lobby.offers, the DM's alone): under its player, the summary line and the way into the review.
function serverOfferRows(table, lb) {
  for (const o of lb.offers ?? []) {
    const row = document.createElement('div'); row.className = 'req rc-offer'; row.dataset.user = o.userId;
    row.innerHTML = `<span><b>${esc(o.player)}</b> offers a character<small class="rc-offer-line">${esc(offerLine(o))}</small></span>`;
    const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Review'; b.setAttribute('aria-label', `Review ${o.name}, offered by ${o.player}`);
    b.onclick = () => RC.open(o.userId);
    row.append(b); table.append(row);
  }
}
// Setup: whether players may bring characters, and the adventure's levels.
const ruleSel = $('dm-characters');
ruleSel.innerHTML = SETTINGS.characters.map((v) => `<option value="${esc(v)}">${esc(NAMES_RULE[v] ?? v)}</option>`).join('');
ruleSel.onchange = (ev) => held('characters', ev.target.value);
const takeSel = $('dm-takeaway');
takeSel.innerHTML = SETTINGS.takeaway.map((v) => `<option value="${esc(v)}">${esc(TAKEAWAY_NAMES[v] ?? v)}</option>`).join('');
takeSel.onchange = (ev) => held('takeaway', ev.target.value);
function bringSetup() {
  $('dm-bring-box').hidden = T.solo;
  if (T.solo) return;
  const v = S.settings.characters ?? SETTINGS.characters[0];
  if (document.activeElement !== ruleSel) ruleSel.value = v;
  $('dm-characters-text').textContent = SETTING_TEXT.characters[v] ?? '';
  const leaves = S.settings.takeaway ?? SETTINGS.takeaway[0];
  if (document.activeElement !== takeSel) takeSel.value = leaves;
  $('dm-takeaway-text').textContent = SETTING_TEXT.takeaway[leaves] ?? '';
  const r = LEVEL_RANGE(S), sig = r ? `${r.min}-${r.max}` : '-', box = $('dm-level-set');
  if (box.dataset.sig !== sig || !box.firstChild) {
    if (!box.contains(document.activeElement)) {
      box.dataset.sig = sig; offerUi.delete('setup');
      box.replaceChildren(Object.assign(document.createElement('p'), { className: 'note', id: 'dm-level-text', textContent: r ? `The adventure's levels: ${r.min === r.max ? r.min : `${r.min} to ${r.max}`}. A character above it is not let in; one below it is, and you are told.` : 'No level range is set. A character cannot be admitted until it is.' }), levelControl('setup'));
    }
  }
}

// The marching order as a list, first to last, with buttons to move someone up or down.
function renderMarch() {
  const party = Object.values(S.entities).filter((x) => x.side === 'party').sort((a, b) => (a.march ?? Infinity) - (b.march ?? Infinity));
  const list = $('dm-march'); list.textContent = '';
  party.forEach((x, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<span>${i + 1}. ${esc(x.name)}${x.follow && S.entities[x.follow] ? ` <small>follows ${esc(S.entities[x.follow].name)}</small>` : ''}</span>`;
    for (const [label, d, aria] of [['▲', -1, 'up'], ['▼', 1, 'down']]) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = label;
      b.setAttribute('aria-label', `Move ${x.name} ${aria}`);
      b.disabled = !party[i + d];
      b.onclick = () => { const order = party.map((p) => p.id); [order[i], order[i + d]] = [order[i + d], order[i]]; act({ type: 'marchingOrder', order }); };
      li.append(b);
    }
    // The formation control: for the DM on anyone. "Lead..." gathers the party behind them first, "Formation..." arranges those following.
    if (isDM()) {
      const leading = leads(S, x), why = formationWhy(S, x, { dm: true, mine: true });
      const b = document.createElement('button'); b.type = 'button'; b.className = 'fm-march'; b.textContent = leading ? 'Formation…' : 'Lead…';
      b.setAttribute('aria-label', `${leading ? 'Formation behind' : 'Lead the party with'} ${x.name}`);
      b.disabled = !!why; b.title = why;
      b.onclick = () => (leading ? formationFor(x) : lead(x));
      li.append(b);
    }
    list.append(li);
  });
}

// ---------- undo: the DM's Undo and Redo buttons say what they will take back ----------
const CHIP_IDS = new Set(['btn-undo', 'btn-redo']);
let chipsUntil = 0, chipTimer = null, chipSig = null;
// The DM's undo and redo chips beside the token show for 8 s after each action (and while a finger or the pointer rests on them), then go; the same two are
// always the first row of DM tools (docs/specs/one-token-menu.md, "Every control today"). They are the standard curved arrows, not words.
function chipsShow(on) { const dm = isDM(); $('btn-undo').hidden = $('btn-redo').hidden = !(dm && on); }
function raiseChips() {
  chipsShow(true); clearTimeout(chipTimer);
  // They stay while a mouse rests on them or a keyboard has the focus in them (a tap leaves neither behind), then go.
  const held = () => { const c = $('chips'), f = document.activeElement; return (matchMedia('(hover: hover)').matches && c.matches(':hover')) || (c.contains(f) && f.matches(':focus-visible')); };
  chipTimer = setTimeout(function tick() { if (held()) { chipTimer = setTimeout(tick, 1500); return; } chipsShow(false); }, 8000);
}
// #2316: the engine labels every `respell` step "changed their spells"; where the last one was a copy (asked, refused, taken back or made), Undo says it in the event's words.
const copySaid = new Map();       // character's name -> those words
function hearCopies(events, first) {
  if (first || events?.some((ev) => ev.type === 'undone' || ev.type === 'rewound')) copySaid.clear();       // an older step is on top again: its own label
  for (const ev of events ?? []) if (ev.type === 'respell') { if (ev.after === 'copy' && ev.text) copySaid.set(ev.name, ev.text); else copySaid.delete(ev.name); }
}
const undoLabels = (list = []) => { const name = /^(.*) changed their spells$/.exec(list[0] ?? '')?.[1], said = copySaid.get(name); return said ? [said, ...list.slice(1)] : list; };
function showUndo() {
  const info = T?.undoInfo ?? {}, undo = undoLabels(info.undo), redo = undoLabels(info.redo), dm = isDM();
  for (const [id, list, verb] of [['btn-undo', undo, 'Undo'], ['btn-redo', redo, 'Redo'], ['ed-undo', undo, 'Undo'], ['dm-undo', undo, 'Undo'], ['dm-redo', redo, 'Redo'], ['dmo-undo', undo, 'Undo']]) {
    const b = $(id);
    b.disabled = !dm || !list.length;
    b.setAttribute('aria-label', nameOf(verb, list));
    if (!CHIP_IDS.has(id)) b.title = nameOf(verb, list);            // the chips say it on a hold or a long hover (undobar.js), not in a browser tooltip
    const sub = b.querySelector('small'); if (sub) sub.textContent = list[0] ?? 'Nothing';
  }
  // A change in what there is to take back or put back is an action: the chips come up for 8 s. What was there on arrival is not news.
  const sig = JSON.stringify([undo.length, redo.length, undo[0], redo[0]]);
  if (chipSig !== null && sig !== chipSig && dm && (undo.length || redo.length)) raiseChips();
  chipSig = sig;
  if (!dm) chipsShow(false);
}
for (const [id, key] of [['btn-undo', 'undo'], ['btn-redo', 'redo'], ['dm-undo', 'undo'], ['dm-redo', 'redo'], ['dmo-undo', 'undo']]) { const b = $(id), slot = b.querySelector('.sym-slot'); (slot ?? b).innerHTML = symbol(key); }
wireUndo($('btn-undo'), 'Undo', () => undoLabels(T?.undoInfo?.undo)); wireUndo($('btn-redo'), 'Redo', () => undoLabels(T?.undoInfo?.redo));
const undo = () => isDM() && T.undo?.(), redo = () => isDM() && T.redo?.();
$('btn-undo').onclick = undo; $('btn-redo').onclick = redo; $('ed-undo').onclick = undo; $('dm-undo').onclick = undo; $('dm-redo').onclick = redo; $('dmo-undo').onclick = undo;

// ---------- taps ----------
let lastMove = null;
// #1221: the engine refuses a walk behind a closed way with "Can't get there." alone. What the party's own view shows in the way (a gate, a door) is named, with the verbs it offers.
// #1820: a tap speaks only of objects on the level it was made on (floors.js `onLevelShown`); a cellar door is no answer to a tap on the yard's grass above it.
function blockedWords(e, hex) {
  const b = blockerFor(onLevelShown(S, e, hex), e, hex);
  return b ? blockerWords(b, usesFor(S, e).some((u) => u.object === b.id)) : '';
}
// #2103: does the object `id` stand between the creature and the cell of its own floor under the finger? A door or gate across the straight line, or a thing whose cell the line passes through.
function wayBetween(e, at, id) {
  const G = gridOf(S.map), o = S.map.objects.find((x) => x.id === id), cell = o && R.planeHex(at[0], at[1], e.pos.z);
  if (!cell) return false;
  const a = G.center(e.pos), b = G.center(cell), seg = objectSegment(o, G);
  return seg ? crosses(a, b, seg[0], seg[1]) : objectHexes(o, G).some((h) => distToSegment(G.center(h), [a, b]) <= G.cornerReach);
}
// #2009: a player's tap that met no tile, near an open way beside ground nobody was sent: the way is open and the room past it is not shown yet, which is the DM's to change. '' where it is no such tap.
function pastWords(e, at) {
  if (isDM() || !e?.pos || !at) return '';
  const ways = waysIntoUnseen(onLevelShown(S, e, null)).map((w) => ({ id: w.id, name: w.name, spots: w.hexes.map((h) => R.screenOf({ q: h.q, r: h.r, z: e.pos.z })) }));
  const way = pastWayWords(ways, { at, between: (w) => wayBetween(e, at, w.id) });       // #2108: a way between is one to step closer to
  return (way && way !== PAST_FAR_WORDS ? STEP_CLOSER_WORDS : way) || askTheDm(pastEdge(unsentBeside(onLevelShown(S, e, null), e).map((h) => R.screenOf({ q: h.q, r: h.r, z: e.pos.z })), { at }));       // #2035; #2041: and who to ask: no way between: the same words for a room, rock or nothing, said of what the player was sent alone
}
// #2108: past an open way, the seen cell to walk to on the way to the tapped one (tilepick.js `wayStep`), or null. Only the player's own state is read, so a thing not shown changes nothing.
function stepToward(e, at) {
  if (!mine(e)) return null;
  try {
    const cells = [...moveOptions(previewState(S, e), e).values()].filter((v) => v.canStop).map((v) => v.h);
    return wayStep(gridOf(S.map), e.pos, R.planeHex(at[0], at[1], e.pos.z), cells);
  } catch { return null; }
}
// A player's tap past what has been shown: it walks up where it can (the walk asks what any walk asks), else its words stay long enough to be read. False where it is no such tap.
function pastTap(e, raw0) {
  const past = pastWords(e, raw0.at);
  if (!past) return false;
  const to = past === STEP_CLOSER_WORDS ? stepToward(e, raw0.at) : null;
  if (to) R.onTap({ hex: { q: to.q, r: to.r, z: to.z }, id: null, along: [], pointer: raw0.pointer, noObject: true });
  else toast(past, true, 3200);
  return true;
}
// A tap while aiming an area: the first puts the area there (on touch there is no hover, so this is the preview); a second on the same spot casts, as the Cast button does.
// #2058: unless the area harms and a friend is in it (`mode.tapCasts`, set with the hint): then only the die casts.
// A spot out of reach is shown but never cast (the hint says how far it is, and Cast is hidden). A second tap straight after the first is a double tap and waits.
let pinnedAt = 0;
// #947 (wallaim.js): what Wall of Stone is being laid as. `preview` takes the direction a mouse hovers over; the cast takes only the one tapped.
const stoneSt = (preview) => ({ laying: mode.laying ?? 'straight', chain: mode.chain ?? [], aim: mode.aim, toward: preview ? wallToward(mode) : mode.toward, thick: mode.thick, side: mode.side });
let stoneMemo = null;
function stonePv(action) {       // the engine's answer on a copy, once for each state and action
  const k = JSON.stringify(action);
  if (stoneMemo?.S === S && stoneMemo.k === k) return stoneMemo.pv;
  const pv = stonePreview(S, action, (copy, a) => apply(copy, a, { role: T.you.role, userId: T.you.userId }));
  stoneMemo = { S, k, pv };
  return pv;
}
// #958 (glyphaim.js): what Glyph of Warding is being inscribed as, and the engine's answer to the cast on a copy.
const glyphSt = () => ({ cells: mode.cells ?? [], within: mode.within ?? null, on: mode.on ?? 'enter', feet: mode.feet ?? 5, who: mode.who ?? 'any', types: mode.gtypes ?? [], stored: mode.stored ?? null, storedSlot: mode.storedSlot ?? null });
let glyphMemo = null;
function glyphPv(action) {
  const k = JSON.stringify(action);
  if (glyphMemo?.S === S && glyphMemo.k === k) return glyphMemo.pv;
  const pv = glyphPreview(S, action, (copy, a) => apply(copy, a, { role: T.you.role, userId: T.you.userId }));
  glyphMemo = { S, k, pv };
  return pv;
}
// #967 (portalaim.js): the engine's answer to a Teleportation Circle cast on a copy, and a tap on a cell while it is aimed (the first cell, or one touching it).
let portalMemo = null;
function portalPv(action) {
  const k = JSON.stringify(action);
  if (portalMemo?.S === S && portalMemo.k === k) return portalMemo.pv;
  const pv = portalPreview(S, action, (copy, a) => apply(copy, a, { role: T.you.role, userId: T.you.userId }));
  portalMemo = { S, k, pv };
  return pv;
}
function portalTapAt(hex) {
  if (!hex) return;
  aimRefusal = null;
  const r = portalTap(mode.cells ?? [], hex, gridOf(S.map));
  if (r.why) return toast(r.why);
  mode.cells = r.cells;
  refresh();
}
// A tap while a glyph is aimed: a closable container is the glyph's place; any other cell is the first cell, or one touching it (added, or taken off if it was in).
function glyphTapAt(hex) {
  if (!hex) return;
  aimRefusal = null;
  const box = closableAt(S.map.objects, hex, objectDef);
  if (box) { mode.within = mode.within === box.id ? null : box.id; mode.cells = []; return refresh(); }
  const r = glyphTap(mode.within ? [] : mode.cells ?? [], hex, gridOf(S.map));
  if (r.why) return toast(r.why);
  mode.within = null; mode.cells = r.cells;
  refresh();
}
function aimTap(hex, at) {       // `at`: where the finger was, for the lights (#2300)
  if (walkRearm?.aim) walkRearm = null;       // #1869: the player has aimed it themselves while the walk was on its way: the walk's own aim is not put over theirs
  if (mode.kind === 'spell' && isStone(aimOf()) && mode.laying === 'chain') {       // #947: tap an end, then each next end; the last end again takes it off
    const r = chainTap(mode.chain ?? [], hex, panelFeet(mode), gridOf(S.map), stoneMost(aimOf()));
    mode.pinned = true;
    if (r.why) toast(r.why); else mode.chain = r.chain;
    return refresh();
  }
  // #934: once Plant Growth's area is marked, a tap on a cell inside it leaves that cell out (or puts it back); the cast waits for Done or the die. A tap beyond the area moves the area.
  if (mode.kind === 'spell' && mode.pinned && mode.aim && hasExcept(aimOf()) && hex) {
    const next = toggled(mode.except ?? [], hex, areaHexes(S, S.entities[selId], aimOf(), mode.aim).map(cellKey));
    if (next) { mode.except = next; return refresh(); }
    mode.except = [];
  }
  if (mode.kind === 'spell' && lampStep(SPELLS[mode.id])) {       // #2295
    aimRefusal = null; mode.pinned = true;
    if (mode.again) { const list = mode.lamps ?? lampsNow(S, mode.again), held = mode.held ?? null, r = moveTap(S.map, list, held, orbTap(S, mode.again, list, held, hex, at, (p) => R.screenOf(p, LAMP_FT * FOOT))); mode.lamps = r.list; mode.held = r.held; }
    else { const r = hangTap(mode.points ?? [], hex, mode.choice === 'form' ? 1 : lampStep(SPELLS[mode.id]).count); if (r.why) toast(r.why); else mode.points = r.points; }
    return refresh();
  }
  if (mode.kind === 'spell' && isCubes(aimOf())) {       // #1111: Fire Storm's cubes: a tap puts one down (the engine says if it is out of reach), a tap on a placed one takes it off
    const sp = aimOf(), list = mode.cubes ?? [], r = cubeTap(list, hex, cubeMost(sp));
    aimRefusal = null; mode.pinned = true;
    if (!r.why && r.cubes.length > list.length) { try { aimArea(S, S.entities[selId], sp.name, sp.area, sp.range, undefined, undefined, { cubes: [hex], player: !isDM() }); } catch (err) { r.why = String(err?.message ?? err); } }
    if (r.why) toast(r.why); else mode.cubes = r.cubes;
    return refresh();
  }
  if (mode.kind === 'spell' && isPathWall(aimOf())) {       // #1107: Wind Wall is drawn, a tap on each cell beside the last (taps only: no drag)
    const sp = aimOf(), r = pathTap(mode.path ?? [], hex, gridOf(S.map), pathMost(sp));
    aimRefusal = null; mode.pinned = true;
    if (r.why) toast(r.why); else mode.path = r.path;
    return refresh();
  }
  if (mode.kind === 'spell' && isWall(aimOf()) && !isRing(aimOf(), mode)) {
    const next = wallTap(mode.pinned ? mode : { aim: null }, hex);       // a mouse's hover has set `aim` before the tap: only a tapped spot counts
    if (next.cast && Date.now() - pinnedAt > 400 && waitFor && mode.tapCasts !== false) return confirmDie();
    if (next.cast) return;       // a double tap straight after the last waits
    pinnedAt = Date.now(); mode.aim = next.aim; mode.toward = next.toward; mode.hoverTo = null; mode.pinned = true;
    return refresh();
  }
  if (mode.kind === 'spell' && mode.pinned && mode.aim && hex && isFissureSpell(aimOf()) && !mode.again && cellKey(hex) !== cellKey(mode.aim)) {       // #1408: a tap on the circle's edge names a fissure; once one is begun a tap elsewhere does not move the centre
    const sp = aimOf(), st = (mode.fiss ??= newFissures()), fe = fissureEdge(S, S.entities[selId], sp, mode.aim, gridOf(S.map), { player: !isDM() });
    if (fissureBegun(st) || fe.edge.some((c) => c.q === hex.q && c.r === hex.r)) {
      const r = fissureTap(st, hex, fe.edge);
      aimRefusal = null;
      if (r.why) toast(r.why); else mode.fiss = r.st;
      return refresh();
    }
  }
  const same = mode.pinned && mode.aim && cellKey(mode.aim) === cellKey(hex);
  if (same && Date.now() - pinnedAt > 400 && waitFor && mode.tapCasts !== false) return confirmDie();       // #2058: not with a friend in it
  if (!same) pinnedAt = Date.now();
  mode.aim = hex; mode.pinned = true;
  refresh();
}
// #912 (destaim.js): the space a teleport (Misty Step) or a chosen-space move (Telekinesis) goes to. A tap on a space the engine would refuse says its words and keeps the aim; a tap on the space
// already marked (a moment later) confirms, as an area's does. `destAct` is the cast with a space, the one `dry` asks the engine about.
const destArg = () => (mode.kind === 'spell' && mode.dest && destOf(SPELLS[mode.id]) ? { hex: { q: mode.dest.q, r: mode.dest.r }, ...(bringOf(SPELLS[mode.id]) && mode.bring?.length ? { targets: mode.bring.slice() } : {}) } : {});
// #1088 (bringaim.js): the creatures a teleport could bring, each asked of the engine with the cast naming it and the marked space (a player's screen holds no dice: the rules are read there too).
const bringList = (e, sp, b) => bringOffers(S, e, b, { dm: isDM(), ask: (id) => dry(castAct({ hex: { q: mode.dest.q, r: mode.dest.r }, targets: [id], ...chosen(sp) })) });
function bringTap(e, sp, c) {
  const b = bringOf(sp), got = bringList(e, sp, b).find((x) => x.id === c.id);
  if (!got || got.why) return toast(got?.why || `${c.name} cannot come.`);
  const now = bringToggled(mode.bring ?? [], c.id, b.count);
  if (now.full) return toast(`${b.count} chosen. Tap one again to take it off, or Done.`);
  aimRefusal = null; mode.bring = now;
  refresh();
}
const destAct = (sp, hex) => castAct({ ...(sp.aim === 'creature' ? { target: mode.picked?.[0] } : {}), hex: { q: hex.q, r: hex.r }, ...chosen(sp, mode.picked?.[0] ?? null) });
let destMemo = null;
function destSpots(e, sp) {
  const d = destOf(sp), who = mode.picked?.[0], origin = originOf(S, e, d, who), k = `${selId}|${mode.id}|${who ?? ''}|${slotOf(e, sp) ?? ''}|${mode.choice ?? ''}|${origin?.q},${origin?.r}`;
  if (destMemo?.k === k && destMemo.S === S) return destMemo.v;
  const v = origin ? offered(S, origin, d.feet, (h) => dry(destAct(sp, h))) : { lit: [], tried: false, why: '' };
  destMemo = { k, S, v };
  return v;
}
function destTap(e, sp, hex) {
  if (!hex) return;
  const why = dry(destAct(sp, hex));
  if (why) return toast(why);
  aimRefusal = null;
  const same = mode.dest && cellKey(mode.dest) === cellKey(hex);
  if (same && Date.now() - pinnedAt > 400 && waitFor && !bringOf(sp)) return confirmDie();       // #1088: a teleport that brings others waits for Done
  if (!same) pinnedAt = Date.now();
  mode.dest = { q: hex.q, r: hex.r };
  refresh();
}
// #1097 (placeaim.js): a tap on an empty space while Dispel Magic is armed names that place. The engine's answer on a copy says why not (range, unseen, no clear line); a second tap on it confirms.
function placeTap(e, sp, hex) {
  const why = dry(castAct({ hex: { q: hex.q, r: hex.r }, ...chosen(sp) }));
  if (why) return toast(why);
  aimRefusal = null;
  const same = mode.place && cellKey(mode.place) === cellKey(hex);
  if (same && Date.now() - pinnedAt > 400 && waitFor) return confirmDie();
  if (!same) pinnedAt = Date.now();
  mode.place = { q: hex.q, r: hex.r }; mode.picked = [];
  refresh();
}
// A tap while aiming a spell at an object (Knock): a lit object is chosen (another tap swaps it; a second tap on the chosen one confirms, as an area's does); a tap elsewhere says so and changes nothing.
function objectTap(e, sp, hex) {
  const id = objectAt(S, objectsFor(S, e, sp), hex);
  if (!id) return toast(`${sp.name} needs one of the lit objects.`, true);
  aimRefusal = null;
  const same = mode.object === id;
  if (same && Date.now() - pinnedAt > 400 && waitFor) return confirmDie();
  if (!same) pinnedAt = Date.now();
  mode.object = id;
  refresh();
}
// A tap while aiming a spell at a wall (Stone Shape): the nearest lit wall to the tap is chosen with the point of it nearest the tap (another tap swaps it; a second tap on the chosen one confirms);
// a tap away from every lit wall says so and changes nothing. The engine judges the rest.
function stoneTap(e, sp, hex) {
  if (!wallNeeded(sp, mode.choice ?? choicesOf(sp)?.[0])) return;
  const G = gridOf(S.map), got = wallAt(S, wallsFor(S, e, sp), hex, rangeAt(sp.def, e.level), G.center(e.pos));
  if (!got) return toast(`${sp.name} needs one of the lit walls.`, true);
  aimRefusal = null;
  const same = mode.wall?.id === got.id;
  if (same && Date.now() - pinnedAt > 400 && waitFor) { mode.wall = got; return confirmDie(); }
  if (!same) pinnedAt = Date.now();
  mode.wall = got;
  refresh();
}
// #1387: an attack, or a spell that harms, aimed at one creature takes the first foe the tap's ray meets, not a friend drawn in front of it; a friend is picked
// only where the ray meets no foe. #1599: a spell that helps, aimed at one creature, is the mirror: the first friend (not hostile to the caster) along the ray, else the creature met first.
// T339: so is a class feature aimed at one creature, by what its steps do (rules `featureProfile`, of the mode chosen where it has modes): a feature that harms takes the first foe, one that helps
// the first friend, and one with no side (no steps, a choice not yet made) keeps the creature met first.
// `ids` are the creatures the pending action may target (`targetsFor`, for a feature too: T352).
function featureReading(e) {
  const a = (e.feats ?? []).find((x) => x.id === mode.id)?.action;
  return a ? featureProfile(a, mode.extra?.mode) : null;
}
function foeUnderTap(e, hit) {
  const feature = mode.kind === 'feature' && !mode.area && e ? featureReading(e) : null;
  const side = tapSide({ kind: mode.kind, spell: mode.kind === 'spell' ? SPELLS[mode.id] : null, feature });
  if (!side || !e || !hit.id || ((hit.along?.length ?? 0) < 2 && !hit.under?.length)) return hit.id;
  let ids; try { ids = mode.kind === 'spell' ? spellTargets(e, aimOf()) : targetsFor(S, e, mode.kind === 'attack' ? { attack: mode.id } : mode.kind === 'feature' ? { feature: mode.id, mode: mode.extra?.mode } : { action: mode.id }); } catch { return hit.id; }      // a feature's too (T352): who the engine's `feature` action would not refuse (reach or range, cover, a shell, the dead)
  const valid = (x) => ids.includes(x) && !!S.entities[x] && !S.entities[x].melded;
  const want = (x) => hostile(S.entities[x], e) === (side === 'foe'), first = sideFirst(hit.along, hit.id, { valid, want });
  const picked = side === 'foe' ? foeUnderFinger(first, { under: hit.under, valid, want }) : first;       // #1823: a foe's body under the finger, where the ray went by it and met a friend, is meant
  return mode.kind === 'spell' && spellMost(e, SPELLS[mode.id]) <= 1 ? markUnder(picked, { marked: mode.picked ?? [], under: hit.under, valid, want }) : picked;       // #1935: a second tap on the creature already marked is for another body under the finger
}
// #1907: a tap that ends in a refusal and was on a drawn name speaks of the name's creature (tilepick.js `labelBehind`): the entity of a label the tap is inside of whose creature the armed action cannot be aimed at, or null.
// Words only: where the tap goes is decided before this is asked, and nothing here sends anything.
function labelFoe(e, raw0, tapped) {
  if (!e || !raw0?.named?.length || !['attack', 'action', 'spell', 'feature'].includes(mode.kind) || mode.area) return null;
  let ids; try { ids = mode.kind === 'spell' ? spellTargets(e, aimOf()) : targetsFor(S, e, mode.kind === 'attack' ? { attack: mode.id } : mode.kind === 'feature' ? { feature: mode.id, mode: mode.extra?.mode } : { action: mode.id }); } catch { return null; }
  const foes = mode.kind === 'attack' || mode.kind === 'action';
  const id = labelBehind(raw0, { tapped: tapped?.id ?? null, self: e.id, ok: (x) => { const f = S.entities[x]; return !!f && !f.dead && !f.melded && !!f.pos && !f.hidden && (!foes || hostile(f, e)); }, aim: (x) => ids.includes(x) });
  return id ? S.entities[id] : null;
}
// #1659 (T323 (2)): a tap that would attack a creature that is no foe of the attacker asks first (a line and two buttons in the hint bar, as the Opportunity Attack offer does); a foe is sent at once.
// A second tap on the same creature confirms; Esc, Cancel or a tap elsewhere takes it back.
// #1884: a tap a name took from another creature's body or name (`doubt`, tilepick.js `nameDoubt`) asks the same way: the creature it is taken for is marked (the ring of the V key's mark; Enter takes it) and named with the other, and the same tap again sends.
function friendGate(e, tapped, send, doubt = null) {
  if (friendAsk?.id === tapped.id) { friendAsk = null; return send(); }
  if (!doubt && !needsConfirm({ kind: mode.kind, foe: !e || hostile(tapped, e) })) return send();
  friendAsk = { id: tapped.id, send, ...(doubt ? { doubt } : {}) };
  if (doubt) keyMark = { id: tapped.id, aim: aimKey(mode), turn: turnKeyNow(), sel: selId, taken: false, doubt: true };
  refresh();
}
// What the armed aim does, for the words of a tap in doubt: "attack", or "use Shove on".
const doubtVerb = () => mode.kind === 'attack' ? 'attack' : `use ${mode.name ?? S.entities[selId]?.actions?.find((x) => x.id === mode.id)?.name ?? 'it'} on`;
// #1750: a step that leaves a foe's reach on the hero's own turn can draw an Opportunity Attack (the V103 playtest had no word of it before): asked first, as a drop is (the same tap again goes).
function oaAsk(e, to) {
  if (!S.encounter || e.side !== 'party' || current(S) !== e.id) return null;
  try {
    const reach = moveOptions(previewState(S, e), e), k = cellKey(to);
    if (!reach.get(k)?.canStop) return null;
    const who = provokers(S, e, [e.pos, ...pathTo(reach, k)]);
    return who.length ? provokeWords(who.map((o) => name(o.id))) : null;
  } catch { return null; }
}
// #1820 (ben6): the three questions `floorOfFriend` asks of the hex under a tap that landed on a friend's picture: is it one of the friend's own cells, does a living creature's space include it (the mover's own counts), and can the
// selected hero end a move there (asked of the engine's reach once, and only when the first two do not already say). In a fight, off the hero's turn, nothing is in reach: the friend is the tap.
function floorProbe(e, tapped) {
  const G = gridOf(S.map), within = (o, h) => footprint(o, o.pos, G).some((f) => f.q === h.q && f.r === h.r);
  let reach = null;
  return {
    own: (h) => within(tapped, h),
    filled: (h) => Object.values(S.entities).some((o) => o.pos && !o.dead && !o.melded && (o.pos.z ?? 0) === (h.z ?? 0) && within(o, h)),
    canStop: (h) => { try { reach ??= moveOptions(previewState(S, e), e); } catch { reach = new Map(); } return !!reach.get(cellKey(h))?.canStop; },
  };
}
// #2455 (walkfirst.js): the way of a long walk outside a fight, drawn before it is taken. It stands in `moveAsk` (`way`, `stamp`) until another tap, another hero or a change to what it was asked about; no clock.
const longWay = (e, to) => (prefs.get(WALK_FIRST_PREF) === false ? null : walkWay(previewState(S, e), e, to));
const wayAsk = (id, to, way, say) => ({ id, k: cellKey(to), at: Date.now(), say, ...(way ? { way: way.way, stamp: askStamp(S, id) } : {}) });
// Was this very walk the one asked about? With a way to show, the way now must be the one that was drawn (no clock); else (a drop, an Opportunity Attack) the question lasts MOVE_ASK_MS, at each call.
const askedWay = (asked, id, to, way) => !!asked && asked.id === id && asked.k === cellKey(to) && asked.way?.join() === way.way.join();
function wayDrawn() {
  const a = moveAsk; if (!a?.way) return null;
  if (a.id === (mode.kind === 'party' ? mode.id : selId) && (mode === MOVE || mode.kind === 'party') && a.stamp === askStamp(S, a.id)) return a;
  liftAsk(); moveAsk = null; return null;
}
const HIDDEN_FLOOR = 'That floor is hidden: select someone on it, or raise the view.';
const MOVE_ASK_MS = 6000;
const fellHeard = new Map();       // #2095: the pit falls this screen was told of (hints.js), so an open pit's question gives its real depth
const tapAsk = (st, e, to, ways) => pitWords(dropAskOf(st, e, to, ways), st, to, fellHeard, !T.solo && !isDM());
const SHEET_AFTER_MS = 350;       // #1820: the sheet a second tap opens comes up after the click a touch screen sends once the finger lifts (the dimmed map shuts the menu on a click)
const DRAWER_QUIET_MS = 500;       // #1812: no attack the tap guessed at goes out this soon after the menu opened or closed
// #1741: a tap is the hex that was under the pointer when it went down. The view can move between the press and the lift (the camera follows a creature, a turn begins), and the renderer
// picks at the lift: where the same pixel now shows another hex, the hex the press began on is the tap's. A still view changes nothing.
let pressedTap = null;       // the press that may become a tap: { at: [x, y], cell, t }
const cellUnder = (x, y) => cellAtPoint(S, (px, py, feet) => R.planeHex(px, py, feet), x, y);
function steady(hit) {
  const d = pressedTap; pressedTap = null;
  if (!d?.cell || !S || !hit.at || hit.hidden || hit.body || performance.now() - d.t > 1500 || Math.hypot(hit.at[0] - d.at[0], hit.at[1] - d.at[1]) > 12) return hit;
  const now = cellUnder(...hit.at);
  if (!now || (now.q === d.cell.q && now.r === d.cell.r && now.z === d.cell.z)) return hit;
  const G = gridOf(S.map), here = Object.values(S.entities).find((x) => (bodyAim() ? isBody(x) : !x.dead && !x.melded) && x.pos.z === d.cell.z && footprint(x, x.pos, G).some((f) => f.q === d.cell.q && f.r === d.cell.r));
  return { hex: d.cell, id: here?.id ?? null, along: here ? [here.id] : [], pointer: hit.pointer, at: hit.at };
}
// #1881: a name or bar drawn over a creature is a tap on it where a creature is what the tap is for: an attack, an action, a spell or a feature aimed at one creature, and the choice of who to follow. In every other mode (a move, an area or a place aimed,
// a destination, a wall, an object, nothing armed) a tap on a name is a tap on the ground it is drawn over, as it was: the hex under a name is the player's to choose.
// Returns null (no name counts), or `{ may(id), margin }`: which creatures' names count and whether the margin of a label does. The acting hero's own name never counts. An attack or an action takes the names of its foes only (a friend's name is ground, a tap on a
// friend's body still asks first); a spell or a feature aimed at one creature, the names of the creatures it can be aimed at. Where the ground under a tap that met no body is a lit wall's (an attack's offer, #981), a foe's name wins only where the tap is inside the label.
function namesWanted(raw0) {
  const e = S?.entities[selId], known = (id) => !!S.entities[id];
  if (mode.kind === 'follow') return { may: (id) => known(id) && nameMay(id, { self: selId }), margin: true };
  if (!e || !['attack', 'action', 'spell', 'feature'].includes(mode.kind)) return null;
  const feature = mode.kind === 'feature' && !mode.area ? featureReading(e) : null;
  if (!tapSide({ kind: mode.kind, spell: mode.kind === 'spell' ? SPELLS[mode.id] : null, feature })) return null;
  if (mode.kind === 'attack' || mode.kind === 'action') {
    if (mode.area) return null;
    let margin = true;
    if (!raw0.id && raw0.hex) { const walls = hitOffers(e); margin = !(walls.length && wallTapped(S, walls, raw0.hex, strikeOf(e, mode.id), e, gridOf(S.map))); }
    let ids = null; try { ids = targetsFor(S, e, mode.kind === 'attack' ? { attack: mode.id } : { action: mode.id }); } catch { /* none can be aimed at: no doubt */ }
    return { may: (id) => known(id) && nameMay(id, { self: selId, foe: (x) => hostile(S.entities[x], e) }), margin, aim: (id) => !!ids?.includes(id) };       // #1884: `aim`: the action can be aimed at it now
  }
  let ids;
  if (mode.kind === 'spell') {
    const sp = aimOf();
    if (!(sp?.aim === 'creature' && !sp.area && !dirAgain() && !unaimed(sp) && !askNow(sp, mode.picked) && !isObjectAim(sp) && !isWallAim(sp) && !isPortalSpell(sp) && !isGlyphSpell(sp))) return null;
    try { ids = spellTargets(e, sp); } catch { return null; }
  } else {
    if (mode.area) return null;
    try { ids = targetsFor(S, e, { feature: mode.id, mode: mode.extra?.mode }); } catch { return null; }
  }
  return { may: (id) => known(id) && nameMay(id, { self: selId, ids }), margin: true, ...(mode.kind === 'feature' ? { aim: (id) => ids.includes(id) } : { marked: mode.picked ?? [], bodyWins: spellMost(e, SPELLS[mode.id]) <= 1 }) };       // #1884: a feature goes on the tap as an attack does; a spell marks first and the die casts; #1938: a spell that marks one creature lets the body under the finger beat a nearer name (`bodyWins`); #1929: and its second tap on the creature a name took is for the body under the finger (tilepick.js `markBehind`, asked by `takeName`)
}
// #2103: with nothing armed, a finger or a pointer on a foe's drawn figure is the foe's, though a hero stands in front of it (tilepick.js `foeFigure`). A tap a name took is as it was.
function figureTap(hit, id, named) {
  const picked = S.entities[id];
  if (mode.kind !== 'move' || named || picked?.side !== 'party' || !['touch', 'pen', 'mouse'].includes(hit.pointer)) return id;       // #2108: a desk's click too
  return foeFigure(id, { along: hit.along, under: hit.under, at: hit.at, body: (x) => R.bodyOf(x), foe: (x) => { const f = S.entities[x]; return !!f && f.side !== 'party' && !f.dead && !f.melded && hostile(f, picked); } });
}
// #2049: an armed aim that takes a spot of the map (an area spell, a feature's or an action's area), as the shell's roof may be tapped for: not a walk, not a creature's aim.
function spotAimed() {
  if (!S || !S.entities[selId]) return false;
  if (mode.kind === 'feature' || mode.kind === 'action') return !!mode.area;
  if (mode.kind !== 'spell' || !SPELLS[mode.id]) return false;
  if (lampStep(SPELLS[mode.id])) return true;       // #2295
  const sp = aimOf();
  return !!sp.area && !unaimed(sp);
}
R.onTap = (raw0) => {
  if (!S || !T) return;
  if (placingSkips(S, isDM(), mode.kind) && !askedWords()) skipping();       // #1902: the DM's placing tap skips what plays and is then done (timeline.js); a question that waits is told as before (`tapSkips`)
  else if (tapSkips()) return;
  if (raw0.none && raw0.shellHex && spotAimed()) { const { none, shellHex, ...rest } = raw0; raw0 = { ...rest, hex: shellHex, shell: true }; }       // #2049: a tap on the closed keep's shell aims an armed area at the floor under it (a hex the table sent; never a walk)
  const names = raw0.named?.length ? namesWanted(raw0) : null, raw = names ? takeName(raw0, (id) => (S.entities[id] && !S.entities[id].dead && !S.entities[id].melded ? S.entities[id].pos : null), names) : raw0;       // #1881
  const doubt = raw.tagDoubt ?? (raw.byName && names.aim ? nameDoubt(raw0, names) : null);       // #1884: a name that took the tap from another body or name, where the armed action could be aimed at either: asked first
  if (raw.none && mode.kind === 'move') { if (UC.tap(raw0, raw, null) || pastTap(S.entities[selId], raw0)) return; }       // #2009: a tap past an open way into a room nobody was sent says why, after the object card had its turn; #2108: or walks up to it
  if (raw.none && mode.kind === 'party' && pastTap(S.entities[mode.id], raw0)) return;       // #2090: the Party walk's tap on a place not shown says so too
  if (raw.none) return mode.kind === 'move' && UC.tap(raw0, raw, null) ? undefined : toast(TAP_WORDS.void, true);       // #1820: a tap that met nothing drawn at all (past the edge of the map) is told so; the renderer used to drop it
  // #1792: a tap on the silhouette of a creature under a floor selects it where a tap selects (mode move); in every other mode the hit is the floor hex under the finger, as it was. The silhouette is no `ground` hit: it is the token itself.
  const under = raw.ghost ?? (S.encounter ? raw.self : undefined);       // #2418: `self`, in a fight the selected creature's figure over ground in front of it
  const ghosted = under && mode.kind === 'move' && S.entities[under]?.pos ? { id: under, hex: S.entities[under].pos, along: [under], pointer: raw.pointer, at: raw.at } : raw;
  const hit = steady(ghosted), { hex } = hit;
  const asked = moveAsk; moveAsk = null;       // any tap takes the question back, unless it is the second tap on the same hex (below)
  if (asked?.way) queueMicrotask(refresh);       // #2455: and its way is no longer drawn
  if (strikeAsk) { strikeAsk = null; queueMicrotask(refresh); }       // #2332
  const wasWalk = walkShow; walkShow = null; if (wasWalk) queueMicrotask(() => { if (!walkShow) refresh(); });       // #1856: the walk shown is put away by any tap but the second on its foe
  const sheetQ = sheetAsk; sheetAsk = null;       // #1820: likewise the offer of the sheet (a second tap on the selected hero's token)
  const farQ = farAsk; farAsk = null;       // #2198: and the far foe's second tap
  if (hit.hidden) {       // #1711 (T407 (1)): the tap fell on a floor the ceiling lifts out of the drawing; a DM placing something is told, any other tap does nothing as before
    if (['spawn', 'place', 'encounter'].includes(mode.kind)) toast(HIDDEN_FLOOR);
    if (mode.kind === 'party' || mode.kind === 'move') toast(HIDDEN_FLOOR, true);       // #1820: a plain tap on it says so too
    return;
  }
  const e = S.entities[selId], id = figureTap(hit, foeUnderTap(e, hit), !!doubt || !!raw.byName), seen = id ? S.entities[id] : null, tapped = seen?.melded && mode.kind !== 'move' ? null : seen;       // a creature merged with stone (Meld into Stone) is no target: a tap on its marker only selects it
  if (friendAsk && friendAsk.id !== id) { const was = friendAsk; friendAsk = null; if (was.doubt) queueMicrotask(refresh); }       // #1659: a tap elsewhere takes the question back; #1884: and the mark and the words of a doubt
  const inZone = [...new Set(R.zonesAt(hex))];
  if (inZone.length && mode.kind === 'move') toast(inZone.join(', '), true);      // a lasting zone's name, for a tap (hover shows it on a mouse)
  if (WT.tap(hex)) return;
  if (OS.tap(hex)) return;
  if (CP.tap(mode, hex, id)) return;
  if (LG.tap(mode, hex, id)) return;
  if (mode.kind === 'party') return partyTap(asked, hit === ghosted ? partySpot(hit, raw0) : hit.hex, raw0.at);       // #2090: a hit the press moved (`steady`) is the floor's own
  if (mode.kind === 'spawn') { FIND.note(mode.monster); placeAsk = { hex, at: Date.now() }; return act({ type: 'spawn', monster: mode.monster, at: hex, hidden: $('dm-hidden').checked, ...(mode.name ? { name: mode.name, unique: true } : {}) }); }
  if (mode.kind === 'place') { placeAsk = { hex, at: Date.now() }; return act({ type: 'place', actor: selId, to: hex }); }       // #2202: placing stays on until the table accepts the place (the update) or it is cancelled, so the tap after a refusal does not walk anyone
  if (mode.kind === 'encounter') { if (!ADV.askCall(hex)) act({ type: 'startEncounter', center: hex }); return setMode(MOVE); }       // #2463: asked first where a staged encounter would be left out
  if (mode.kind === 'follow') {
    if (tapped && tapped.id !== selId && tapped.side === 'party') { setMode(MOVE); return act({ type: 'follow', actor: selId, leader: tapped.id }); }
    return toast(tapped ? 'Only another member of the party can be followed.' : TAP_WORDS.follow);       // #1820: a tap on no one says what to tap; #1897: and the aim stays
  }
  if (mode.kind === 'fly' && e) return flyTap(e, hit);
  if (mode.kind === 'leap' && e) { const m = mode; setMode(MOVE); return hex ? act({ type: 'leap', actor: selId, to: hex, ...(m.spell ? { spell: true } : {}) }) : undefined; }      // #818
  if (mode.kind === 'drift') {       // #1103: a tap off the lit spaces keeps the aim (the engine would refuse it); a tap on one sends the drift
    if (!e || !hex) return setMode(MOVE);
    if (!driftCells(S, e, mode, gridOf(S.map), (h) => hasColumn(S.map, h)).includes(cellKey(hex))) return toast('Tap one of the lit spaces.');
    const m = mode; setMode(MOVE); return act(driftAct(selId, m, hex));
  }
  if (mode.kind === 'roll') { const m = mode; setMode(MOVE); return e && hex ? act(rollAct(selId, m, hex)) : undefined; }
  if (mode.kind === 'attack') {
    if (tapped && tapped.id !== selId && e && hostile(tapped, e) && !targetsFor(S, e, { attack: mode.id }).includes(tapped.id)) { const lf = labelFoe(e, raw0, tapped); if (lf) return refuseReach(e, lf, strikeOf(e, mode.id), strikeProbe(e)); }       // #1907: a tap on a name that is refused speaks of the name's creature (and offers no walk to another body)
    if (tapped && tapped.id !== selId && e && hostile(tapped, e) && !targetsFor(S, e, { attack: mode.id }).includes(tapped.id)) return walkTap(e, tapped, wasWalk) || refuseReach(e, tapped, strikeOf(e, mode.id), strikeProbe(e));       // #1750: out of reach or behind a wall: said, and the aim stays; #1856: the walk to it is offered first
    if (tapped && tapped.id !== selId) { const m = mode; return friendGate(e, tapped, () => act({ type: 'attack', actor: selId, target: id, attack: m.id, ...(m.extra ?? {}) }), doubt); }
    const walls = e && hex ? hitOffers(e) : [], got = walls.length ? wallTapped(S, walls, hex, strikeOf(e, mode.id), e, gridOf(S.map)) : null;       // #981: a tap beside a lit wall attacks it
    if (got) { const m = mode; setMode(MOVE); return act(hitWallAction(selId, m.id, got, walls)); }
    return toast(strayWords(mode.name ?? strikeOf(e, mode.id)?.name ?? 'Attack', walls), true, 3200);       // #1812: a tap on no foe and no wall (the space of one that fell, open floor) spends nothing; it says what can be tapped, and the aim stays
  }
  if (mode.kind === 'feature' && mode.area) return aimTap(hex);       // T121 (1): an area aimed at a hex; the second tap on it (or the die) sends
  if (mode.kind === 'feature' && tapped && e && tapped.id !== selId && !targetsFor(S, e, { feature: mode.id, mode: mode.extra?.mode }).includes(tapped.id)) {       // #1750: a creature the feature cannot reach: the engine's words, and the aim stays (Divine Spark dropped out of it)
    const lf = labelFoe(e, raw0, tapped), at = lf ?? tapped;       // #1907
    const why = dry({ type: 'feature', actor: selId, feature: mode.id, target: at.id, ...(mode.extra ?? {}) });
    return toast(why || `${at.name} is out of reach of ${mode.name}.`, false, 4500);
  }
  if (mode.kind === 'feature') {
    const f = mode.id, mode0 = mode, send = () => { setMode(MOVE); return act({ type: 'feature', actor: selId, feature: f, target: id, ...(mode0.extra ?? {}) }); };
    if (tapped && (doubt || friendAsk?.id === tapped.id)) return friendGate(e, tapped, send, doubt);       // #1884
    if (!tapped) { const lf = labelFoe(e, raw0, null); if (lf) return toast(dry({ type: 'feature', actor: selId, feature: f, target: lf.id, ...(mode0.extra ?? {}) }) || `${lf.name} is out of reach of ${mode0.name}.`, false, 4500); }       // #1907: a tap on the name of a creature the feature cannot reach says so of that creature
    if (!tapped) return toast(TAP_WORDS.noCreature(mode0.name ?? 'The feature'), true);       // #1820: said, not dropped; #1897: and the aim stays
    setMode(MOVE); return act({ type: 'feature', actor: selId, feature: f, target: id, ...(mode0.extra ?? {}) });
  }
  if (mode.kind === 'action') {
    if (mode.area) return aimTap(hex);
    if (tapped && tapped.id !== selId && e && hostile(tapped, e) && !targetsFor(S, e, { action: mode.id }).includes(tapped.id)) return refuseReach(e, labelFoe(e, raw0, tapped) ?? tapped, strikeOf(e, mode.id), strikeProbe(e));       // #1750; #1907: a tap on a name that is refused speaks of the name's creature
    if (tapped && tapped.id !== selId) { const m = mode; return friendGate(e, tapped, () => act({ type: 'act', actor: selId, action: m.id, target: id }), doubt); }
    const walls = e && hex ? hitOffers(e) : [], got = walls.length ? wallTapped(S, walls, hex, strikeOf(e, mode.id), e, gridOf(S.map)) : null;       // #986: a tap beside a lit wall attacks it with this action
    if (got) { const m = mode; setMode(MOVE); return act(hitWallAction(selId, m.id, got, walls)); }
    return toast(strayWords(mode.name ?? strikeOf(e, mode.id)?.name ?? 'Attack', walls), true, 3200);       // #1812: as above
  }
  if (mode.kind === 'spell') {
    const sp = aimOf();
    if (farNow(e, sp)?.on) return;       // #2207: the sheet names the place and who goes
    if (dirAgain()) return hex ? aimTap(hex) : undefined;       // #1689: a direction is a space, whatever stands on it
    if (lampStep(SPELLS[mode.id])) return hex ? aimTap(hex, raw0.at) : undefined;       // #2295: a light goes over a space, whatever stands on it
    if (askNow(sp, mode.picked) && bringOf(sp) && mode.dest && tapped) return bringTap(e, sp, tapped);       // #1088: a tap on a creature names who comes
    if (askNow(sp, mode.picked) && (unaimed(sp) || !tapped)) return destTap(e, sp, hex);       // #912: the space a teleport or a chosen move goes to
    if (isPortalSpell(sp)) return portalTapAt(hex);       // #967
    if (isGlyphSpell(sp)) return glyphTapAt(hex);       // #958
    if (lightFor(e, sp).length) {       // #1541: a tap on a lit object puts the light there (the same again takes it back to the caster); a tap elsewhere changes nothing
      const offers = lightFor(e, sp), id = objectAt(S, offers, hex);
      if (id) { aimRefusal = null; mode.object = mode.object === id ? null : id; refresh(); }
      return;
    }
    if (unaimed(sp)) return;       // armed only to choose the slot: Cast or Cancel in the hint bar
    if (isObjectAim(sp)) return objectTap(e, sp, hex);
    if (isWallAim(sp)) return stoneTap(e, sp, hex);
    if (sp.area) return aimTap(hex);
    if (!tapped && isPlaceSpell(sp) && hex) return placeTap(e, sp, hex);       // #1097: an empty space is a place
    if (!tapped) { const lf = labelFoe(e, raw0, null); if (lf && !mode.deliver) return toast(sightSay(dry(castAct({ target: lf.id }))) || `${sp.name} can't reach ${lf.name}.`, false, 4500); }       // #1907: a tap on the name of a creature the spell cannot reach says so of that creature
    if (!tapped && bodyAim()) return toast(TAP_WORDS.noBody(sp.name), true);       // #2387
    if (!tapped) { const was = sp.name; return toast(TAP_WORDS.noCreature(was), true); }       // #1820: a spell aimed at one creature, tapped on none, says so; #1897: and stays armed (Cancel, Escape and the chip's second tap put it away)
    if (!mode.deliver && !spellTargets(e, sp).includes(id)) { const lf = labelFoe(e, raw0, tapped); if (lf) return toast(sightSay(dry(castAct({ target: lf.id }))) || `${sp.name} can't reach ${lf.name}.`, false, 4500); }       // #1907: a tap on a name that is refused speaks of the name's creature
    if (!mode.deliver && !spellTargets(e, sp).includes(id)) return toast(sightSay(dry(castAct({ target: id }))) || `${sp.name} can't reach ${tapped.name}.`, false, 4500);       // #1837: the engine's own reason (a wall between), not only "can't reach"
    const most = spellMost(e, sp);
    // A spell that changes a weapon, aimed at a creature with more than one it could change: the menu lists that creature's weapons, and Cast follows the choice.
    if (imbueOf(sp) && most <= 1 && mode.holder !== id && weaponsOf(S.entities[id], sp).length > 1) { mode.holder = id; mode.choice = null; mode.picked = [id]; return refresh(); }
    if (most <= 1) { aimRefusal = null; lastTap = null; mode.picked = [id]; mode.dest = null; mode.place = null; return refresh(); }       // one target: the tap chooses it (another tap swaps it) and the die casts
    // Several targets (#750): each tap on the map chooses one and nothing is sent until the die is tapped. A double-tap (two taps within DOUBLE_MS and DOUBLE_PX on the same
    // creature) takes a target that was chosen before the pair off (not for darts: each tap on one is another dart, so a quick second tap is not a pair); on one that was not chosen it chooses it once (the pair's second tap does nothing more).
    const picked = mode.picked ?? (mode.picked = []), now = Date.now(), at = hit.at ?? null;
    const pair = !sp.repeat && isPair(lastTap, { id, at: now, xy: at });      // darts (Magic Missile) are tapped fast at one target: each tap is a dart, no pair
    aimRefusal = null;
    if (pair) {
      const was = lastTap.was; lastTap = null;
      if (was) mode.picked = picked.filter((x) => x !== id);
      return refresh();
    }
    lastTap = { id, at: now, xy: at, was: picked.includes(id) };
    if (!picked.includes(id) || sp.repeat) {
      if (picked.length >= most) return toast(sp.repeat ? `${most} chosen. Tap the die.` : `${most} chosen. Double-tap one to take it off, or tap the die.`, true);
      picked.push(id);
    }
    return refresh();
  }
  if (mode.kind === 'move' && UC.tap(raw0, hit, tapped)) return;       // #1918: a tap on a lever, chest or door the hero could use offers its uses (objectcard.js)
  // #1724: a tap on the hex beside or behind a party member's token is a tap on that hex (the ray meets the token first): the selected hero goes there. A tap that is on the token itself selects it, and says so.
  // A creature drawn away from its space (merged with stone: the marker is on the wall; or aloft) is only ever tapped on its own marker: its ground hex is not beside it, so it is not a stray tap.
  const floor0 = hit.ground;
  if (tapped?.id === selId && !(mode.kind === 'move' && !S.encounter && headOverFloor(hit.at, R.bodyOf(selId), raw0.named, selId))) hit.ground = null;       // #1741: a tap on the selected hero's own body is a tap on the hero (it selects), never on the hex its body is drawn over; #1913: but out of a fight its head and shoulders, drawn over the next hex's floor, are that hex's where it is empty and in reach (the stray test below); #2418: in a fight a wrong step costs movement, so there the whole figure is the hero's
  if (tapped?.id === selId && mode.kind === 'move' && marginTap(hit.at, R.bodyOf(selId), { named: raw0.named, id: selId, pointer: hit.pointer })) hit.ground = floor0;       // #2090: nor is a finger beside the figure, in the margin a phone allows it, a tap on the hero: the floor under it is meant
  // #1820 (playtest ben6): the floor is the tap's only where that hex is empty and in reach of a move (tilepick.js `floorOfFriend`); a friend's picture over a hex that is full, or out of reach, is the friend's, and selects.
  const stray = tapped && tapped.side === 'party' && mode.kind === 'move' && e && mine(e) && hit.ground && !tapped.melded && !aloft(S, tapped) ? floorOfFriend(hit.ground, floorProbe(e, tapped)) : null;
  if (tapped && !stray) {
    // #1227: at an online table the DM's tap on a creature selects it, when the one up is another player's or nobody's hero: the DM's tools (a condition, damage) read the selection, and the DM attacks with the Attacks tab
    const myTurn = tapsFoes(e);
    if (myTurn && tapped.id !== e.id && tapsAt(e, tapped)) return tapFoe(e, tapped, hit.pointer, asked);         // tap an enemy on your turn: attack with whatever reaches
    // #2198: the DM running a hero no one at the table plays taps a foe nothing reaches: said as the player's screen says it, and the hero stays selected (the foe selected took the next hex tap as its own walk). The same foe tapped again selects it.
    if (!myTurn && mode.kind === 'move' && isDM() && e && e.kind === 'pc' && S.encounter && current(S) === e.id && !playerHere(e.id) && tapsAt(e, tapped) && !(farQ?.id === tapped.id && farQ.stamp === turnStamp())) {
      const d = gap(S, e.pos, tapped.pos) * FT;
      if (!tapAttack(S, e, d, null, tapped) && !tapPlan(S, e, d, tapped).cantrip) { farAsk = { id: tapped.id, stamp: turnStamp() }; return toast(`${tapped.name} is ${d} ft away. Move closer, or pick a spell. Tap it again to select it.`, true, 4500); }
    }
    const same = tapped.id === selId, sheet = mode.kind === 'move' && (mine(tapped) || isDM());
    // #1820 (ben2): the tap that picks a hero offers its sheet; the next tap on the same token (nothing sent, nothing moved) opens it. The turn line's name already opens Turns, so it is left as it was.
    if (same && sheet && sheetQ?.id === tapped.id && Date.now() - sheetQ.at < MOVE_ASK_MS) { $('toast').hidden = true; return void setTimeout(() => { if (selId === tapped.id) D.open('sheet'); }, SHEET_AFTER_MS); }       // after the click a touch screen sends once the finger lifts: it would land on the dimmed map and shut the sheet at once
    select(tapped.id); refresh();
    const on = S.map.levels.length > 1 && tapped.pos ? levelOfPos(S.map, tapped.pos) : null, where = on ? ` On ${on.words}.` : '';       // #1792: on a map of several levels, a creature picked says which it is on
    if (sheet) sheetAsk = { id: tapped.id, at: Date.now() };
    const notUp = !!S.encounter && isDM() && tapped.id !== current(S) && turnMine(S, turnWho());       // #2418: on a turn the DM runs, nothing tells of moving a creature other than the one up
    if (dmStrikeShown) return void ($('toast').hidden = true);       // #2254: the bar offers the hero's attack on this foe: nothing says "Selected ... Tap a hex to move" of it
    toast(`${same ? `${name(tapped.id)} is selected.` : `Selected ${name(tapped.id)}.`}${where}${mine(tapped) && !notUp ? gridWords(' Tap a hex to move.', gridOf(S.map)) : ''}${sheet ? ' Tap again for the sheet.' : ''}`, true, sheet ? 3000 : 1600);       // #1724: a tap that only selects says so
    return;
  }
  const to = stray ?? hex;
  if (!(e && mine(e) && to)) return mode.kind === 'move' ? toast(!e ? TAP_WORDS.noOne : !mine(e) ? TAP_WORDS.notYours(name(e.id)) : TAP_WORDS.void, true) : undefined;       // #1820: a tap that can move nobody says why
  {
    // Movement an Opportunity Attack gave is spent only once the Move button was pressed (allowance.js), so that a tap that meant something else does not spend it.
    if (offerOf(S, e) && mode.kind !== 'owed') return toast(`Press Move up to ${offerOf(S, e).feet} ft first, or Don't move.`);
    // A flyer goes to the tapped hex at its chosen height; if it cannot stop there, say so.
    { const row = flyRow(e);
      if (row && !row.ground) {
        const spot = cellAt(row, to);
        if (!spot) return toast(`${e.name} can't reach that ${atRow(e, row)}.`);
        const way = longWay(e, spot.h), say = way && walkWords(way.feet, isDM() && !T.solo ? name(e.id) : '');
        if (way && !askedWay(asked, e.id, spot.h, way)) { moveAsk = wayAsk(e.id, spot.h, way, say); refresh(); return toast(say, true, 4500); }
        return act({ type: 'move', actor: e.id, to: spot.h });
      } }
    // #1741: a tap on the space the creature already stands in is no move ("Can't get there"): it says so.
    if (!aloft(S, e) && (to.z ?? e.pos.z ?? 0) === (e.pos.z ?? 0) && to.q === e.pos.q && to.r === e.pos.r) return toast(`${shownName(S, e)} is already there. ${gridWords('Tap a hex to move.', gridOf(S.map))}`, true);
    // #1724: a way down with no ladder, or a step onto a pit that is open, asks first (tap the same hex again); a flyer or a swimmer does not fall
    const ask = aloft(S, e) ? null : tapAsk(S, e, to, () => moveOptions(previewState(S, e), e)) ?? oaAsk(e, to);
    const theirs = playedByOther(e) ? `${playerName(e) || 'Another player'} plays ${shownName(S, e)}.` : '';       // #1809: a hero another person plays is moved on the second tap
    const way = longWay(e, to);       // #2455
    const say = theirs ? (ask ? `${theirs} ${ask}` : `${theirs} Tap again to move them.`) : ask ?? (way && walkWords(way.feet, isDM() && !T.solo ? name(e.id) : ''));
    if (say) {
      if (!(way ? askedWay(asked, e.id, to, way) : asked && !asked.way && asked.id === e.id && asked.k === cellKey(to) && Date.now() - asked.at < MOVE_ASK_MS)) { moveAsk = wayAsk(e.id, to, way, saidOnce(say)); if (way) refresh(); return toast(saidOnce(say), true, 4500); }
      $('toast').hidden = true;       // the question is answered
    } else if (isDM() && !T.solo && e.side === 'party') toast(`Moving ${name(e.id)}.`, true);       // #1724: the DM's tap moves the selected hero: say which
    lastMove = { hex: to, at: Date.now() };       // if the arena refuses it, the edge nearest this hex flashes (T.on.error)
    act({ type: 'move', actor: e.id, to });
  }
};
// The cost of a space (player-screen.md, Decision 3). A mouse over a space of the reach, or a press of 400 ms on a touch screen (render-three.js, `how` is 'press'), draws the path to it and says "15 ft · 15 left" beside it; outside the reach, "Too far: 40 ft".
// A press never moves: it returns true, and the renderer then lets the lift of the finger go by as no tap. The label is a page element over the map, kept clear of the last-thing line.
let reachMemo = null, reachAt = null, hlNow = null, reachTimer = 0;
const reachBox = (() => { const el = document.createElement('div'); el.id = 'reach-label'; el.hidden = true; el.setAttribute('aria-hidden', 'true'); document.body.append(el); return el; })();
function reachPath() {
  const m = reachMemo, o = m?.opts?.get(reachAt?.key);
  if (!m || m.id !== selId || !o?.canStop || !S) return [];
  return [m.from, ...pathTo(m.opts, reachAt.key).map(cellKey)];
}
function reachWordsAt(key) {
  const m = reachMemo, e = S?.entities[selId]; if (!m || !e || m.id !== selId) return null;
  const G = gridOf(S.map), h = parseKey(key), cost = m.costs.get(key);
  return reachWords(S, { cost: cost ?? null, most: m.most, ft: G.dist(e.pos, h) * FT });
}
// #2023: a wall, window, door or thing the pointer is over names itself in the same box ({ text, x, y, press }): a mouse's hover, or a phone's press of 400 ms (the renderer's `press`, as for the walk's cost). The reach label gives way to it.
let thingNow = null, thingTimer = 0;
function reachLabel() {
  const t = thingNow, text = t ? t.text : reachAt && S ? reachWordsAt(reachAt.key) : null, e = S?.entities[selId], p = t ? t : text && e ? R.screenOf({ ...parseKey(reachAt.key), z: e.pos.z }) : null;
  if (!p) { reachBox.hidden = true; return; }
  reachBox.textContent = text; reachBox.hidden = false; reachBox.dataset.far = String(t ? false : !reachMemo.costs.has(reachAt.key));
  const w = reachBox.offsetWidth, h = reachBox.offsetHeight, up = (t ? t.press : reachAt.press) ? 52 : 26, ll = $('lastline');
  let x = Math.max(6, Math.min(innerWidth - w - 6, p.x - w / 2)), y = Math.max(6, p.y - up - h);
  if (!ll.hidden) { const r = ll.getBoundingClientRect(); if (y + h > r.top - 4 && y < r.bottom && x + w > r.left && x < r.right) y = Math.max(6, r.top - 4 - h); }       // never over the last-thing line
  reachBox.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}
function thingHover(hit, how) {
  const t = how === 'clear' ? null : hit?.thing ? { ...hit.thing, press: how === 'press' } : null;
  // #2022: a thing in the cell a module places something in says so to the DM ("Chest · A torn ledger page is found here").
  if (t?.tag?.k === 'object' && S && isDM()) { const o = S.map.objects?.find((x) => x.id === t.tag.id), f = o?.at ? ADV.foundAt(o.level, o.at.q, o.at.r) : null; if (f) t.text = `${t.text} \u00b7 ${f}`; }
  clearTimeout(thingTimer);
  if (t?.press) thingTimer = setTimeout(() => { thingNow = null; reachLabel(); }, 5000);       // a finger has lifted: the name stays a while, then goes
  const same = (thingNow?.text ?? null) === (t?.text ?? null) && thingNow?.x === t?.x && thingNow?.y === t?.y;
  thingNow = t;
  if (!same) reachLabel();
  return !!t;
}
function reachHover(hex, hit, how) {
  const keep = how !== 'clear' && hex && !hit?.id && !hit?.thing && !hit?.hidden && !ED.on && mode.kind === 'move' && reachMemo && reachMemo.id === selId && !!S?.entities[selId];
  const key = keep ? cellKey(hex) : null, here = keep && S.entities[selId].pos, at = keep && key !== cellKey(here) ? { key, press: how === 'press' } : null;
  clearTimeout(reachTimer);
  if (!at) { if (reachAt) { reachAt = null; if (hlNow) R.setHighlights({ ...hlNow, path: [] }); reachLabel(); } return false; }
  const path = (reachAt = at, reachPath());
  if (hlNow && (hlNow.path ?? []).join('|') !== path.join('|')) { hlNow = { ...hlNow, path }; R.setHighlights(hlNow); }
  reachLabel();
  if (at.press) reachTimer = setTimeout(() => { if (reachAt === at) { reachAt = null; if (hlNow) R.setHighlights({ ...hlNow, path: [] }); reachLabel(); } }, 5000);       // a finger has lifted: the label stays a while, then goes
  return true;
}
R.onHover = (hex, hit, how) => {
  { const named = thingHover(hit, how), took = reachHover(hex, hit, how); if (how === 'press' || how === 'clear') return took || named; }
  if (mode === MOVE && S && !ED.on) {       // #1244: a mouse over a foe makes the tap hint speak of that foe (a touch screen has no hover: the hint names the nearest foe)
    const over = hit?.id && S.entities[hit.id] ? hit.id : null;
    if (over !== tapOver) { tapOver = over; if (tapUi || over) refresh(); }
  }
  if (wallable(mode) && S?.entities[selId]) {       // #1001: a mouse over a space lights the one wall a click there would attack
    const k = hex ? `${hex.q},${hex.r},${hit?.id ?? ''}` : '';
    if (k === (mode.hoverKey ?? '')) return;       // the engine is asked once for each space the pointer enters
    mode.hoverKey = k;
    const e = S.entities[selId], walls = hitOffers(e), o = walls.length && hex ? wallHovered(S, walls, hex, strikeOf(e, mode.id), e, gridOf(S.map), hit?.id) : null;
    if ((o?.id ?? null) !== (mode.hoverWall ?? null)) { mode.hoverWall = o?.id ?? null; refresh(); }
    return;
  }
  if (mode.kind === 'spell' && isWallAim(SPELLS[mode.id]) && S?.entities[selId]) {       // a mouse over a lit wall lights that wall alone
    const sp = SPELLS[mode.id], e = S.entities[selId], over = wallAt(S, wallsFor(S, e, sp), hex)?.id ?? null;
    if (over !== (mode.hoverWall ?? null)) { mode.hoverWall = over; refresh(); }
    return;
  }
  if (mode.kind === 'fly') {       // a mouse over the column lights a block and previews its plane; over the plane it points at a place
    const e = S?.entities[selId], row = e ? flyRow(e) : null, over = hit?.block ?? null;
    const cell = !row || over !== null || !hit ? null : hit.plane ? row.cells.find((c) => c.key === cellKey(hit.hex)) ?? null : cellAt(row, hit.hex), point = cell?.key ?? null;
    if (over !== mode.hover || point !== mode.point) { mode.hover = over; mode.point = point; mode.marked = false; refresh(); }
    return;
  }
  if (mode.kind === 'spell' && isPathWall(SPELLS[mode.id])) return;       // #1107: the path is drawn by taps
  if (mode.kind === 'spell' && (isCubes(SPELLS[mode.id]) || lampStep(SPELLS[mode.id]))) return;       // #1111, #2295: the cubes and the lights are put down by taps
  if (mode.kind === 'spell' && isWall(SPELLS[mode.id]) && !isRing(SPELLS[mode.id], mode) && mode.pinned && mode.aim && !mode.toward && hex && (!mode.hoverTo || cellKey(mode.hoverTo) !== cellKey(hex))) { mode.hoverTo = hex; refresh(); return; }
  if (((mode.kind === 'spell' && aimOf().area) || ((mode.kind === 'action' || mode.kind === 'feature') && mode.area)) && hex && !mode.pinned && cellKey(hex) !== (mode.aim && cellKey(mode.aim))) { mode.aim = hex; refresh(); } };

// ---------- controls ----------
// #2109: a hero's turn with its Action left and a foe it can hit from where it stands is asked about once (firststeps.js `shouldAskEnd`). Returns whether the press only asked. A creature the DM runs by hand is not asked for.
let endAsked = null, soloGo = 0;       // { turn, at, say }: the turn asked about last
function hitNow(e) {       // the nearest foe a weapon in hand or an attack cantrip reaches now: its name, or ''
  let best = null;
  for (const f of Object.values(S.entities)) {
    if (!f.pos || !tapsAt(e, f) || !ofThisFight(S, f.id)) continue;
    const d = gap(S, e.pos, f.pos) * FT; if (best && best.d <= d) continue;
    try {
      const p = tapPlan(S, e, d, f), w = p.weapon && !reloadRefusal(S, e, e.attacks.find((a) => a.id === p.weapon.id)) && targetsFor(S, e, { attack: p.weapon.id }).includes(f.id);
      if (w || (p.cantrip && spellTargets(e, SPELLS[p.cantrip.id]).includes(f.id))) best = { f, d };
    } catch { /* it cannot be judged: not asked about */ }
  }
  return best ? name(best.f.id) : '';
}
function askUnused(id) {
  const e = S.entities[id], enc = S.encounter, turn = enc ? `${enc.id ?? ''}/${enc.round}/${enc.turn}/${id}` : null;
  if (endAsked?.turn === turn) { if (Date.now() - endAsked.at < END_AGAIN_MS) return true; if ($('toast').textContent === endAsked.say) $('toast').hidden = true; return false; }       // answered: the question goes with the turn
  const on = !!e && !e.actions && plays(e) && up(e) && asksEnd(prefs) && !isOffline() && !askedWords() && !(TL.pace === 'wait' && TL.busy());
  if (!on || !enc.budget?.action) return false;
  const foe = hitNow(e); if (!shouldAskEnd({ on, turn, asked: endAsked?.turn, action: true, foe })) return false;
  const say = endWords(shownName(S, e), foe); endAsked = { turn, at: Date.now(), say }; toast(say, true, 6000);
  return true;
}
const endTurn = (id) => { if (CLS.askCure(S.entities[id])) return false; if (askUnused(id)) return false; if (skippedBy()) { if (!askedWords()) toast('What was playing is skipped. Tap again to end the turn.', true, 3200); return false; } return !!act({ type: 'endTurn', actor: id }); };       // Self-Restoration with a choice asks first
// End turn, or for the DM on another player's turn Skip (#1809), which asks once more: End turn beside the die (`#turn-end`, menu.md Decision 3), Skip turn on that hero's row of Turns, and key N.
// #2040: a phone's sheet covers the map, so once End turn is sent it folds away (the die brings it back); a wide screen's column stays.
function endOrSkip(id) {
  const e = S.entities[id];
  if (!playedByOther(e)) { if (endTurn(id) && D.isOpen && !D.columns && D.tab === 'sheet') foldMenu(); return; }
  if (skippedBy()) { if (!askedWords()) toast('What was playing is skipped. Tap again to skip the turn.', true, 3200); return; }       // the beats are playing: the tap only skips them, and the question is kept as it was (#2050: and says so)
  // #1809: another player's turn: the DM skips it, after one more tap (the same pattern as a move that asks first)
  if (!(skipAsk && skipAsk.id === id && Date.now() - skipAsk.at < SKIP_ASK_MS)) { skipAsk = { id, at: Date.now() }; refresh(); if (!D.isOpen || D.path[0] !== 'turns') toast(`Skip ${shownName(S, e)}'s turn? Press N again, or tap Skip turn again.`, true, 3200);       // the row of Turns says it when it is in view
    setTimeout(() => { if (skipAsk && Date.now() - skipAsk.at >= SKIP_ASK_MS) { skipAsk = null; if (S) refresh(); } }, SKIP_ASK_MS + 50); return; }
  // #2050: the ask is cleared only when the skip went out. `act` drops an action while beats play or the link is down (and says why only for a waiting question or the link): a dropped skip keeps its ask and says why.
  if (act({ type: 'endTurn', actor: id, skip: true })) { skipAsk = null; return; }
  if (!isOffline() && !askedWords()) toast(`Not skipped: the table was still playing. Tap again to skip ${shownName(S, e)}'s turn.`, true, 3200);       // the ask stays as it was (it ends by itself at SKIP_ASK_MS)
}
$('turn-end').onclick = () => { const now = endNow(); if (now && endsTurn()) endOrSkip(now.id); };       // End turn beside the die: the creature up, which this person runs (Self-Restoration with a choice asks first, in `endTurn`)
// #2108: the card goes only when the click brings somebody in: a tap dropped while the table plays, or one with nobody to bring, keeps it up.
$('join-yes').onclick = () => {
  if (!S?.encounter) return;
  const out = outsiders(S), who = joinable(out), id = S.encounter.id;
  if (who && !who.can.length) return refresh();
  if (act({ type: 'joinFight' })) { if (!S.pending) joinNo = id ?? null; } else if (!isOffline() && !askedWords()) toast('The table was still playing. Tap again to bring them in.', true, 3200);
  refresh();
};
$('join-no').onclick = () => { joinNo = S?.encounter?.id ?? null; refresh(); };
$('hint-cancel').onclick = () => (OS.picking() ? (OS.stop(), refresh()) : WT.picking() ? (WT.stop(), refresh()) : owedUi === 'offer' ? act({ type: 'forgoMove', actor: selId }) : owedUi === 'wait' && owedDesk.length ? owedDesk.forEach((id) => act({ type: 'forgoMove', actor: id })) : cancelAim());
$('hint-tap').onclick = () => {       // #1244: the foe the hint names, the attack cantrip beside the weapon: armed with the foe chosen, so the die casts
  if (dmStrikeShown) return void dmStrike();       // #2249
  const t = tapNow, e = S?.entities[selId];
  if (mode.kind === 'spell' && mode.strike && e) {       // #1388: the Unarmed Strike instead of the armed cantrip
    if (strikeAsks(e)) return;       // #2332
    const k = liveStrike(e); if (skipping() || !k) return;
    setMode(MOVE); return act({ type: 'attack', actor: e.id, target: k.foe, attack: k.attack });
  }
  if (!t || !e || skipping() || !S.entities[t.foe] || strikeAsks(e)) return;
  act({ type: 'attack', actor: e.id, target: t.foe, attack: t.strike });
};
const FQ = mountFissureBar($('hint'), $('hint-go'), {       // #1408: Undo last takes back the last thing named; Skip casts with none named
  onUndo: () => { if (mode.fiss && !skipping()) { mode.fiss = fissureUndo(mode.fiss); refresh(); } },
  onSkip: () => { if (skipping()) return; mode.fiss = newFissures(); confirmDie(); },
});
$('hint-go').onclick = () => {
  if (aimUi && clearNow) return aimClearGo();       // #1864
  if (walkUi && walkNow?.aim) { const e = S?.entities[selId]; if (!e || skipping()) return; return void aimWalkTap(e, walkNow.plan, walkShow); }       // #1869
  if (walkUi && walkNow) { const e = S?.entities[selId], t = S?.entities[walkNow.foe]; if (!e || !t || skipping()) return; return void (walkTap(e, t, walkShow) || refresh()); }       // #1856: the button does what a tap on the foe does
  if (friendUi && friendAsk) { const f = friendAsk; friendAsk = null; return skipping() ? refresh() : f.send(); }       // #1659
  if (exceptUi || bringUi || fissureUi) return void confirmDie();       // #934: Done sends the Plant Growth cast with the cells left out      // only the movement an Opportunity Attack gave (Move up to, Give it up): every other confirm is the die's (#750)
  if (owedUi === 'offer') return setMode(OWED);
  if (owedUi === 'wait' && owedDesk.length) { const id = owedDesk[0]; select(id); return setMode(OWED); }       // #1990: Move: the creature is selected and its reach shaded, as for its holder
  if (owedUi === 'wait') return owedWho.forEach((id) => act({ type: 'forgoMove', actor: id }));      // the DM gives it up for them; the engine lets the DM
};
function castAimed() {
  if (mode.kind === 'action') act({ type: 'act', actor: selId, action: mode.id, hex: mode.aim ?? undefined });
  else if (mode.kind === 'feature') act({ type: 'feature', actor: selId, feature: mode.id, hex: mode.aim ?? undefined, ...(mode.extra ?? {}) });       // T121 (1): a feature's area (Breath Weapon's Cone or Line)
  else if (farNow(S.entities[selId], SPELLS[mode.id])?.on) act(farAct(farNow(S.entities[selId], SPELLS[mode.id])));       // #2207
  else if (isPortalSpell(SPELLS[mode.id])) { const a = portalArgs(portalDest(portalDests(S, selId), mode.pdest), mode.cells); if (a) act(castAct({ ...a, ...chosen(SPELLS[mode.id]) })); else confirming = 0; }       // #967
  else if (isGlyphSpell(SPELLS[mode.id])) { const a = glyphArgs(glyphSt(), !mode.item); if (a) act(castAct({ ...a, ...chosen(SPELLS[mode.id]) })); else confirming = 0; }       // #958
  else if (lampStep(SPELLS[mode.id]) && mode.again) { const moved = movedPoints(lampsNow(S, mode.again), mode.lamps ?? []); if (moved.length) act(lampAct(selId, mode.again, moved)); else confirming = 0; }       // #2295
  else if (lampStep(SPELLS[mode.id])) { if (mode.points?.length) act(castAct({ points: mode.points, ...chosen(SPELLS[mode.id]) })); else confirming = 0; }
  else if (spotChosen(S.entities[selId], SPELLS[mode.id])) act(castAct({ object: mode.object, ...chosen(SPELLS[mode.id]) }));       // #2295
  else if (unaimed(SPELLS[mode.id])) act(castAct({ ...chosen(SPELLS[mode.id]), ...destArg(), ...(lightFor(S.entities[selId], SPELLS[mode.id]).length ? lightArg(lightFor(S.entities[selId], SPELLS[mode.id]), mode.object) : {}) }));
  else if (dirAgain()) { if (mode.aim) act(directionAct(selId, mode.again, mode.aim)); else confirming = 0; }       // #1689: the space alone
  else if (zoneMove()) { if (mode.aim) act(moveAct(selId, mode.again, mode.aim)); else confirming = 0; }       // #1019: the point alone
  else if (isObjectAim(SPELLS[mode.id])) act(castAct({ object: mode.object, ...chosen(SPELLS[mode.id]) }));
  else if (isWallAim(SPELLS[mode.id])) {
    const sp = SPELLS[mode.id], pick = chosen(sp), o = wallNeeded(sp, pick.choice) && mode.wall ? wallsFor(S, S.entities[selId], sp).find((x) => x.id === mode.wall.id) : null;
    act(castAct({ ...(o ? wallArg(o, mode.wall.point) : {}), ...pick }));
  }
  else if (isStone(SPELLS[mode.id])) { const a = stoneArgs(stoneSt(false)); if (a) act(castAct({ ...a, ...chosen(SPELLS[mode.id]) })); else confirming = 0; }       // #947
  else if (aimOf().area) {
    const sp = aimOf(), me = S.entities[selId];
    // A zone that spares whom the caster names (Spirit Guardians) spares the caster's side.
    const spare = sp.def.zone?.spare ? spareList(S.entities, me, hostile) : null;
    if (isCubes(sp)) { const a = cubeArgs(mode); if (!a) return void (confirming = 0); return act(castAct({ ...a, ...chosen(sp) })); }       // #1111: Fire Storm's cubes
    const shape = shapeArgs(sp, mode);       // #1107: Wind Wall's path, a ring's `ring: true`
    if (!shape) return void (confirming = 0);
    act(castAct({ hex: mode.aim ?? undefined, ...(hasExcept(sp) ? exceptArg(mode.except ?? [], areaHexes(S, me, sp, mode.aim).map(cellKey)) : {}), ...(isWall(sp) && !isRing(sp, mode) && !isPathWall(sp) ? towardArg(mode) : {}), ...shape, ...(sp.area.choose ? { targets: mode.picked ?? [] } : {}), ...(isFissureSpell(sp) && !mode.again ? fissureArgs(mode.fiss) : {}), ...(spare ? { spare } : {}), ...chosen(sp) }));
  }
  else if (isPlaceSpell(aimOf()) && mode.place) act(castAct({ hex: { q: mode.place.q, r: mode.place.r }, ...chosen(aimOf()) }));       // #1097
  else { const sp = aimOf(), most = spellMost(S.entities[selId], sp), one = most <= 1 && !imbueOf(sp); act(castAct({ ...(one ? { target: mode.picked?.[0] } : { targets: sp.repeat ? allDarts(mode.picked ?? [], most) : mode.picked ?? [] }), ...chosen(sp, mode.picked?.[0] ?? null), ...destArg() })); }
}
// The die (or Enter, or the second tap on an aimed spot) confirms what waits (#750). Nothing is sent before this. The action is the one the Cast button sent. The aim stays up until
// the table has answered: a refusal leaves the choices where they were, with the reason in the note (T.on.error); an update ends it. Returns whether the tap was the confirm's.
function confirmDie() {
  if (!waitFor || !S || !T || skipping()) return false;
  if (confirming && Date.now() - confirming < 8000) return true;       // sent, and the answer has not come
  if (waitFor.most && !waitFor.n) { aimRefusal = null; refresh(); return true; }       // none chosen: the die does nothing, the note says so
  if (isOffline()) { toast(OFFLINE_WHY); return true; }
  aimRefusal = null;
  if (mode.kind === 'fly') { flyGo(); return true; }
  if (mode.kind === 'spell' && mode.again) { const why = againChoiceWhy(SPELLS[mode.id], mode.choice); if (why) { aimRefusal = why; toast(why); refresh(); return true; } }       // #1052: the later action's choice, made first
  confirming = Date.now();
  castAimed();
  if (armed) { confirming = 0; mode = MOVE; refresh(); }       // a throw waits in the dice tray: the aim is done, the tray sends it
  return true;
}
// Alt (or Ctrl, where Alt is taken) and the wheel step the pick by one block while the column is open; the wheel alone still zooms. This listener is on the canvas before
// the renderer's own, so it can keep the step from zooming as well.
$('gl').addEventListener('wheel', (ev) => {
  if (mode.kind !== 'fly' || !(ev.altKey || ev.ctrlKey) || !S?.entities[selId]) return;
  ev.preventDefault(); ev.stopImmediatePropagation();
  flyStep(S.entities[selId], ev.deltaY < 0 ? 1 : -1);
}, { passive: false });
$('hint-up').onclick = () => { const e = S?.entities[selId]; if (e && mode.kind === 'fly') flyStep(e, 1); else if (e && mode.kind === 'place') placeStep(1); };
$('hint-down').onclick = () => { const e = S?.entities[selId]; if (e && mode.kind === 'fly') flyStep(e, -1); else if (e && mode.kind === 'place') placeStep(-1); };
$('hint-fly').onchange = (ev) => { if (mode.kind !== 'fly') return; mode.point = ev.target.value || null; mode.marked = !!mode.point; refresh(); };
// A tap on a creature's height tag (the renderer says which): its own opens the column, another's selects it as a tap on the token does.
// #1897: with an aim armed (armedtap.js) the tag of another creature is a tap on that creature, as its body is: the tag is drawn over its name and its bar and takes their taps, and a selection put the armed attack away without a word.
addEventListener('hextable-height-tag', (ev) => {
  const e = S?.entities[ev.detail?.id]; if (!e || skipping()) return;
  if (mode.kind === 'party' && e.id !== selId && e.pos) return R.onTap(tagHit(e, ev.detail?.pointer));       // #2180: with Party armed the tag over another creature is a tap on where it stands, and the walk says why it cannot go there
  if (tagTap({ kind: mode.kind, own: e.id === selId }) === 'aim' && e.pos) {
    // the tag lies over a name, a bar, often another creature's body: where the point is also on one the action may be aimed at, the tap is in doubt and asked first, as a name over a body is (#1884); a spell marks first and the die casts, so it is not asked
    const at = ev.detail?.at, nm = at && R.hitAt ? namesWanted({}) : null, raw = nm?.aim ? R.hitAt(at[0], at[1], ev.detail?.pointer) : null;
    return R.onTap(tagHit(e, ev.detail?.pointer, raw ? tagDoubt(raw, e.id, nm) : null));
  }
  if (e.id !== selId) { select(e.id); refresh(); } if (mine(e) && mode.kind !== 'fly') flyOpen(e);
});
// #2358: "To Brenna". Looked at a few times a second, because a drag moves the map with no update of the game. It comes only when two looks in a row find the map where it was (never while the camera eases to a turn)
// and no hero of the viewer's on the screen; it goes at the first look that finds one. The DM of a hosted table has no hero of their own.
let homeSeen = '';
function homeLook() {
  const b = $('cam-home'), hero = S?.map && T && !ED.on && (!isDM() || T.solo) && !D.isOpen && R.cameraAngles().at ? homeHero(S.entities, mine, selId) : null;
  const vw = innerWidth, vh = innerHeight, box = (id) => { const f = R.bodyOf(id); return f ? bodyBox(f) : null; };
  const shows = !hero || Object.values(S.entities).some((e) => e.kind === 'pc' && e.pos && mine(e) && (!e.dead || hero.dead) && onScreen(box(e.id), vw, vh));
  const a = R.cameraAngles(), at = shows ? '' : JSON.stringify([R.screenOf(hero.pos), a.at, a.yaw, a.pitch, a.turns]);
  const still = at === homeSeen; homeSeen = at;
  if (shows || !still) { b.hidden = true; return; }
  const words = `To ${shownName(S, hero)}`;
  if (b.textContent !== words) b.textContent = words;
  b.dataset.id = hero.id; b.hidden = false;
  const rect = (el) => { const r = el.getClientRects().length ? pageRect(el) : null; return r?.width ? r : null; };
  const taken = [...Object.keys(S.entities).map(box), ...[...document.querySelectorAll('#labels .label > *, .level-corner, #hint, #toast, #lastline, #turn-end, #turn-chip, #wait-note, #join')].map(rect)].filter(Boolean);
  const { width: w, height: h } = pageRect(b), die = pageRect($('btn-menu')).top || vh, left = (vw - w) / 2;
  const spot = (x, y) => ({ left: x, top: y, right: x + w, bottom: y + h });
  const s = freeSpot([spot(left, die - h - 64), spot(left, die - h - 124), spot(left, 120), spot(8, vh / 2), spot(left, vh / 2)], taken);
  b.style.left = `${inRoot(s.left, currentK())}px`; b.style.top = `${inRoot(s.top, currentK())}px`;
}
setInterval(homeLook, 250);
$('cam-home').onclick = () => {
  const b = $('cam-home'), e = S?.entities[b.dataset.id];
  if (!e?.pos || skipping()) return;
  b.hidden = true; placeLook = null;
  if (e.id !== selId) select(e.id);
  refresh();
  R.focus(e.id, reducedMotion());
};
// #1761: the party walks together. The button arms the walk (or puts it down); a tap on a hex sends the engine's `partyFollow` if the others are not yet behind the leader, then the leader's `move`.
let partyDown = null;       // #1919: where the press on the button began (the touch adjustment moves a tap near the button onto it: it was a tap on the map)
$('cam-party').addEventListener('pointerdown', (ev) => { partyDown = { x: ev.clientX, y: ev.clientY }; });
$('cam-party').onclick = () => {
  const stray = GM.strayPress(partyDown, $('cam-party').getBoundingClientRect()); partyDown = null;
  if (stray) return void (document.elementFromPoint(stray.x, stray.y)?.id === 'gl' && R.tapAt(stray.x, stray.y));       // #1919: it goes where it was aimed, as a tap on the map; it never arms the walk
  if (!S || skipping()) return;
  if (mode.kind === 'party') return setMode(MOVE);
  const lead = GM.leaderFor(S, selId, mine), why = GM.groupWhy(S, lead);
  if (why) return toast(why, true);
  setMode({ kind: 'party', id: lead.id });
};
// #2090: the space a tap walks the party to (tilepick.js `walkSpot`): a finger beside a hero's figure, or on the part of it drawn over the floor behind, means that floor.
function partySpot(hit, raw0) {
  const x = hit.id ? S.entities[hit.id] : null, G = gridOf(S.map);
  return walkSpot(hit, { party: x?.side === 'party' && !x.melded, body: x ? R.bodyOf(x.id) : null, named: raw0.named, own: (h) => (h.z ?? 0) === (x.pos.z ?? 0) && footprint(x, x.pos, G).some((f) => f.q === h.q && f.r === h.r) });
}
function partyTap(asked, hex, at) {
  const lead = S.entities[mode.id];
  if (!lead) return;
  if (!hex) return toast(pastWords(lead, at) || TAP_WORDS.void, true, 3200);
  const to = { q: hex.q, r: hex.r, z: hex.z ?? lead.pos.z ?? 0 };
  if (!aloft(S, lead) && (to.z === (lead.pos.z ?? 0)) && to.q === lead.pos.q && to.r === lead.pos.r) return toast(`${shownName(S, lead)} is already there. ${gridWords('Tap another hex.', gridOf(S.map))}`, true);
  const p = GM.plan(S, lead, to, { role: T.you.role, userId: T.you.userId }, ASKS.asked);
  if (p.why) return toast(p.why, true, 4500);       // the engine's own words; nothing was sent, the walk stays armed
  const way = longWay(lead, to);       // #2455: the leader's way; the others walk after
  const ask = (aloft(S, lead) ? null : tapAsk(S, lead, to, () => moveOptions(previewState(S, lead), lead))) ?? (way && walkWords(way.feet, shownName(S, lead)));
  if (ask) {
    if (!(way ? askedWay(asked, lead.id, to, way) : asked && !asked.way && asked.id === lead.id && asked.k === cellKey(to) && Date.now() - asked.at < MOVE_ASK_MS)) { moveAsk = wayAsk(lead.id, to, way, saidOnce(ask)); if (way) refresh(); return toast(saidOnce(ask), true, 4500); }
    $('toast').hidden = true;
  }
  lastMove = { hex: to, at: Date.now() };
  setMode(MOVE);
  walkSaid = { at: Date.now(), words: '' };
  for (const a of p.actions) act(a);
  if (p.stays.length) sayWalk(GM.stayWords(p.stays, (id) => shownName(S, S.entities[id]), shownName(S, lead)));       // #2090: who the walk left where they are
}
// #2180: what a walk says of those who did not come (who stays put, who dropped off and why) is one toast, whichever of the two is told first.
let walkSaid = null;
function sayWalk(words) {
  if (walkSaid && Date.now() - walkSaid.at < 2500) words = walkSaid.words = `${walkSaid.words} ${words}`.trim();
  toast(words, true, words.length > 160 ? 9000 : 5000);
}
$('cam-fly').onclick = () => { const e = S?.entities[selId]; if (e && !skipping()) flyOpen(e); };
let topDown = null;       // as the Party button's (#1919): a tap beside the button that the touch adjustment moved onto it was a tap on the map
$('cam-top').addEventListener('pointerdown', (ev) => { topDown = { x: ev.clientX, y: ev.clientY }; });
$('cam-top').onclick = () => {
  const stray = GM.strayPress(topDown, $('cam-top').getBoundingClientRect()); topDown = null;
  if (stray) return void (document.elementFromPoint(stray.x, stray.y)?.id === 'gl' && R.tapAt(stray.x, stray.y));
  topTap();
};
$('cam-l').onclick = () => R.rotate(-Math.PI / 6); $('cam-r').onclick = () => R.rotate(Math.PI / 6);
$('cam-in').onclick = () => R.zoom(0.8); $('cam-out').onclick = () => R.zoom(1.25);
// The connection (linkdot.js, issue #246; menu.md, Decision 5): a line at the foot of the menu at a table, a mark on the menu button when it is not good, and the DM's view of each player's in the tracker.
const DOT = mountDot({ transport: () => T, line: $('link-line'), mark: $('menu-link') });
const seatBackAt = new Map(), seatWas = new Map();      // #2031: when each seat's socket last came back (the lobby said it was offline, then online); and what the lobby last said of it
let dmBackAt = 0;                                       // when the DM's own socket last came back
const linkOf = (e, st = S) => {
  const who = ownerOf(st, e);      // a companion shows its master's player
  if (!who || T.solo) return null;
  const m = (T.lobby?.members ?? []).find((x) => x.id === who), now = Date.now();
  // #2031: a seat whose socket is back (or the DM's own, after a restart) is not Lost while the reports held are about the old one (newversion.js, afterReturn).
  const seen = afterReturn(seenState(T.links?.get(who), m?.online, now, T.linkCfg), { online: m?.online, since: Math.max(seatBackAt.get(who) ?? 0, dmBackAt), now, staleMs: T.linkCfg?.staleMs });
  return { ...seen, who: m?.name };
};
// ---------- pop-out windows (#626, docs/specs/popout-windows.md) ----------
// What a panel follows besides the view: the look, and what this screen knows of who plays whom (the DM's dots and the second tap on another player's turn).
function popUi(state) {
  const dm = isDM(), all = Object.values(state.entities ?? {}), me = T?.you?.userId;
  const link = {};
  if (dm) for (const e of all) { const l = linkOf(e, state); if (l) link[e.id] = { state: l.state, who: l.who, text: l.text }; }
  return { selId, solo: !!T?.solo, theme: themeId, reducedMotion: reducedMotion(), waiting: isOffline(), mine: all.filter((e) => dm || playsIt(state, e, me)).map((e) => e.id),
    others: dm && !T.solo ? all.filter((e) => { const o = ownerOf(state, e); return o && o !== me; }).map((e) => e.id) : [], link, lost: [...AS.lost] };
}
// A pop-out's action goes through `act()`, as a tap here would. It shows the table as it stands, so what still plays here finishes first: its tap is never only a skip.
function popAct(action, reply) {
  if (!S || !T) return reply({ ok: false, code: 'not-ready', error: 'The main window is not in a game.' });
  settle(TL);
  let went;
  const unsent = () => (went ? 'The dice wait to be thrown in the main window.' : isOffline() ? OFFLINE_WHY : askedWords() || 'The main window did not send that. Try again.');
  T.ask(action, () => { went = act(action); }).then((a) => reply(a.code === 'not-sent' ? { ...a, error: unsent() } : a));
}
const POP = createPopOwner({ ui: popUi, known: (type) => ACTION_TYPES.includes(type), act: popAct, told: (words) => toast(words, true, 6000),
  log: () => LV.shared(), older: (fight) => LV.open(fight),
  packs: () => PK.store.lent(),
  focus: (id, sheet) => { if (!S?.entities[id]) return; if (sheet) TRACKER.openSheet(id); else TRACKER.pick(id); window.focus(); } });
// The Log section's own buttons (the turn order's is in its head, tracker.js): not offered on a phone (Decision 7), and shown or hidden as the window crosses that width.
for (const b of $('log-pops').querySelectorAll('[data-pop]')) b.onclick = () => POP.open(b.dataset.pop);
addEventListener('resize', () => { $('log-pops').hidden = !POP.can(); });
const TRACKER = { root: $('tracker'), state: () => S, isDM, mine, act, busy: () => skipping(), toast, link: linkOf, lost: () => AS.lost,
  // A tap on a row's name picks that creature and looks at it; on the row that is up it is Go to active (#1802: an aim that selecting another creature lost is armed again), which the lit chip of the strip was.
  pick: (id) => { if (!(S?.encounter && !S.encounter.between && id === current(S) && goToActive())) { select(id); R.focus(id); refresh(); } if (!D.wide) D.close(); },      // on a phone the map is what was asked for
  popOut: { can: () => POP.can(), open: () => POP.open('turns') },
  // Skip turn on a row (menu.md, Decision 3): a hero another player plays asks for a second tap (#1809, `endOrSkip`); the DM's own creature is skipped at once, as before.
  skip: (id) => { const e = S?.entities[id]; if (!e) return; if (playedByOther(e)) endOrSkip(id); else act({ type: 'endTurn', actor: id, skip: true }); }, skipAsked: () => skipAsked(),
  openSheet: (id) => { select(id); D.open('sheet'); refresh(); } };
const tracker = createTracker(TRACKER);
// The drawer holds every panel (drawer.js); what it shows is rendered here once its tab is the one open.
// The feedback button (feedback.js): a report is built only from what was shown or sent here.
// A new build on the server (newversion.js, #646): checked on load, when a table's socket opens again, and (solo) when the tab is shown again.
const NV = mountNewVersion({ fetchBuild: () => fetch('./build.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error('no build.json')))) });
NV.check(); NV.solo(() => !T || T.solo);
// #2031: the quiet chip is for a calm moment only (no fight on, nobody's turn running); a table whose state this page cannot play says so at once.
const calmNow = () => !S?.encounter;
setInterval(() => NV.calm(calmNow()), 1000);      // a solo table's state is one object changed in place, and its update waits for the beats: the state itself is looked at too
const FB = initFeedback({ onBuild: () => renderAbout(), look: () => ({ S, T, selId, themeId, mine, renderer: rendererKind(location.search, prefs.get('hextable.renderer')) }) });

// A character's row in the menu opens that creature's Character screen and selects it (the one already selected keeps what it has armed).
// #2387: while a spell of the dead is aimed, a dead hero's row under Party is its target, as a tap on the body is: the menu folds and the die casts. False where the row is not that (the row then behaves as ever).
function pickBody(id) {
  const e = S?.entities[selId];
  if (!e || !bodyAim() || !isBody(S.entities[id])) return false;
  const sp = aimOf();
  D.close(false);
  if (!spellTargets(e, sp).includes(id)) toast(sightSay(dry(castAct({ target: id }))) || `${sp.name} can't reach ${name(id)}.`, false, 4500);
  else { aimRefusal = null; lastTap = null; mode.picked = [id]; refresh(); }
  return true;
}
function pickChar(id) {
  const x = S?.entities[id]; if (!x) return;
  if (x.id !== selId) select(x.id);
  R.focus(x.id);
  D.open('sheet'); refresh();
}
// The workshop (Make a map, start-page.md S3) has no menu: M does not open it. Added before the drawer's own listener, so that it comes first.
addEventListener('keydown', (ev) => { if (ev.key.toLowerCase() === 'm' && document.body.classList.contains('workshop') && !/^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName)) ev.stopImmediatePropagation(); }, true);
const D = initDrawer({ prefs, state: () => S, isDM, token: () => tokenState(), confirm: () => confirmDie(), selected: () => (S && selId ? S.entities[selId] ?? null : null), charName: () => (S && selId && S.entities[selId] ? shownName(S, S.entities[selId]) : null), pickChar, dieSheet: () => dieSheet(), hasChar: () => turnHomeNow() === 'sheet' || !!dieChar(), myTurn: () => turnHomeNow() === 'sheet', plan: () => planNow(), theirs: (e) => playedByOther(e) || ringQuiet(e),
  passTap: () => !!choicesNow && D.tab === 'sheet' && !(mode.kind === 'spell' && lampStep(SPELLS[mode.id])),       // #2300: the lights gather places by taps, so the tap that closes the sheet only closes it
  tapMap: (x, y, type) => R.tapAt(x, y, type),
  change: (why) => { ovOpened(why); if (why === 'open' || why === 'tab') $('adv-chip').hidden = true; if (why === 'close') { sheetBeforeAim = false; menuCloses++; keyboardToMap(); } refresh(); if (!$('about').hidden) renderAbout(); showWaiting(); } });
const openPanel = (id) => D.open(id);
// #2293: DM tools opened with something waiting shows the waiting rows, not the place it was left at. Run a frame after the next, so that it comes after the adventure's own
// scroll to the party's place (adventurepanel.js, on the box appearing). Not when the open asked for something in the page (its focus is there).
let dmShown = false;
function showWaiting() {
  const on = D.isOpen && D.tab === 'dm';
  if (on === dmShown) return;
  dmShown = on;
  if (!on || $('dm-badge').hidden) return;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const panel = $('dm-table').closest('[data-flat]');
    if (!panel || panel.contains(document.activeElement)) return;
    const row = document.querySelector('#dm-table .rc-offer, #dm-table .offer, #dm-table .so-row, #dm-table .req:not(.nochar), #dm-rewards:not([hidden])') ?? $('dm-waiting-li');
    let box = row.parentElement; while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    if (!box) return;
    const r = row.getBoundingClientRect(), b = box.getBoundingClientRect();
    box.scrollTop += r.top + r.height / 2 - (b.top + b.height / 2);
  }));
}
// #1839: the menu was shut by keys (Escape, M) with an aim armed: the focus came back to the handle that opened it (the die or the menu button), where Enter would press the button and V, C and Enter would not be the map's.
// A person using the keyboard (the focus is visible) has it put on the page; a mouse or a finger keeps what it has.
function keyboardToMap() { const a = document.activeElement; if (mode.kind === 'move' || (a?.id !== 'btn-menu' && a?.id !== 'menu-open')) return;       // either handle: the die, or the menu button (key M opens the menu from it)
  try { if (a.matches(':focus-visible')) a.blur(); } catch { /* no :focus-visible: the focus stays */ } }
foldMenu = () => { if (D.isOpen) D.close(false); };
columnsNow = () => D.columns;
foldSheet = () => D.fold();
showSheet = () => { if (choicesNow && !(D.isOpen && D.tab === 'sheet')) D.open('sheet'); };
// #1731: the sheet stays up at its choices when an aim is armed (#750, #793), but a person who drags the dimmed map is asking for the map: the sheet (a phone's bottom sheet) folds down to its handle,
// a small tab above the token, and the scrim goes. A tap on the tab brings the sheet back as it was; so does the end of the aim (Cancel, the cast) or the next aim. A column on a wide screen does not fold.
let aimNow = '', aimTucked = false;
const aimingNow = () => {
  const sp = mode.kind === 'spell' ? SPELLS[mode.id] : null;
  return !!S && mode !== MOVE && !['owed', 'legendary', 'fly'].includes(mode.kind) && !(sp && unaimed(sp));
};
function aimFold() {
  const aiming = aimingNow(), key = aiming ? `${selId}|${mode.kind}|${mode.id ?? ''}|${mode.again ? 1 : 0}` : '';
  if (key !== aimNow) { aimNow = key; aimTucked = false; }
  const fold = aiming && aimTucked && D.isOpen && !D.columns && D.tab === 'sheet';
  document.body.classList.toggle('aim-fold', fold);
  const h = $('drawer-handle'), label = fold ? 'Show the menu again' : 'Close menu';
  if (h.getAttribute('aria-label') !== label) h.setAttribute('aria-label', label);
}
{ let down = null;       // a drag that began on the dimmed map (a tap there is the scrim's own: it closes the sheet and passes the tap on)
  const scrim = $('drawer-scrim');
  scrim.addEventListener('pointerdown', (ev) => { down = { id: ev.pointerId, x: ev.clientX, y: ev.clientY }; });
  scrim.addEventListener('pointermove', (ev) => {
    if (!down || down.id !== ev.pointerId || Math.hypot(ev.clientX - down.x, ev.clientY - down.y) < 14) return;
    down = null;
    if (aimingNow() && D.isOpen && !D.columns && D.tab === 'sheet') { aimTucked = true; aimFold(); }
  });
  for (const t of ['pointerup', 'pointercancel']) scrim.addEventListener(t, () => { down = null; });
  scrim.addEventListener('wheel', () => { if (aimingNow() && D.isOpen && !D.columns && D.tab === 'sheet') { aimTucked = true; aimFold(); } }, { passive: true });
}
$('drawer-handle').addEventListener('click', (ev) => {       // folded to its handle, a tap opens the sheet again instead of closing it
  if (!document.body.classList.contains('aim-fold')) return;
  ev.stopImmediatePropagation(); aimTucked = false; aimFold();
}, true);
// #1731: the sheet never rises over the hint bar, so its Cancel stays in reach: the bar's height is told to the style sheet.
// #1848: the style sheet reads it inside a zoomed root, where a length is multiplied by the zoom: so it is the page's pixels divided by it. The bar's own size does not change when the zoom does, so a change of size says it again.
const hintBottom = () => document.documentElement.style.setProperty('--hint-bottom', $('hint').hidden ? '0px' : `${Math.ceil(pageRect($('hint')).bottom / currentK() * 10) / 10}px`);
window.addEventListener('hextable-ui', () => { hintBottom(); sizeDock(); });
if (typeof ResizeObserver === 'function') new ResizeObserver(() => {
  hintBottom();
  if (turnFramed && S?.encounter && current(S) === turnFramed && !$('hint').hidden) turnFrame(turnFramed, true);       // #1837: the bar grew over the map the turn was framed in: the same look, in what is left
}).observe($('hint'));
$('party').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-id], button[data-away]'); if (b?.dataset.away) AW.open(b.dataset.away); else if (b && !pickBody(b.dataset.id)) pickChar(b.dataset.id); });
// Help and feedback is a row of the menu; its panel is its own overlay, so the menu folds away first (one overlay at a time).
$('fb-btn').addEventListener('click', () => { if (D.isOpen) D.close(false); }, true);
$('pick-list').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-pick]'); if (!b || !S) return;
  const x = S.entities[b.dataset.pick]; if (!x) return;
  const was = b.classList.contains('sure');
  for (const o of $('pick-list').querySelectorAll('button.sure')) if (o !== b) disarm(o);       // #1741: one "tap again" at a time: asking about another character puts the first away
  if (!was) toast(`Tap again to play as ${shownName(S, x)}`, true, ARM_MS);       // #1389
  twoTap(b, `Tap again to play ${shownName(S, x)}`, '', () => { if (!x.owner) act({ type: 'claim', entity: x.id, user: T.you.userId, userName: T.you.name }); });
  if (b.classList.contains('sure')) clearTimeout(armTimers.get(b));       // #2109: this question waits for a slow reader: its button says what the next tap does until a tap elsewhere (below)
});
document.addEventListener('click', (ev) => { for (const o of $('pick-list').querySelectorAll('button.sure')) if (!o.contains(ev.target)) disarm(o); }, true);
$('pick-more').addEventListener('click', () => {       // #2340: the same list and two taps as the first time
  if (!S || !T) return;
  pickMore = pickPlan(S, { me: T.you.userId }).held; renderPick();
  $('menu-pick').scrollIntoView({ block: 'nearest' }); $('pick-list').querySelector('button[data-pick]')?.focus({ preventScroll: true });
});
$('pick-bring').addEventListener('click', (ev) => {
  if (!ev.target.closest('[data-bring]') || !S) return;
  if (D.isOpen) D.close(false);
  MC.bring(bringOffer);
});
// A long press on a badge says in a toast what it counts (a phone has no hover for the title): the same words, and the press that said it does not open the menu.
for (const id of ['menu-badge', 'dm-badge']) {
  let timer = null, said = false;
  const b = $(id), stop = () => { clearTimeout(timer); timer = null; };
  b.addEventListener('pointerdown', (ev) => { said = false; stop(); if (ev.pointerType === 'mouse') return; timer = setTimeout(() => { timer = null; said = true; if (b.title) toast(b.title, true, 4000); }, 500); });
  for (const t of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(t, stop);
  b.addEventListener('contextmenu', (ev) => ev.preventDefault());
  b.addEventListener('click', (ev) => { if (said) { said = false; ev.stopPropagation(); ev.preventDefault(); } }, true);
}
$('dm-waiting').onclick = () => D.open([]);       // the DM tools' first row: the d20 menu's first level, where "Waiting for you" and the to-do cards are (one-token-menu.md, Decision 4)
$('waiting-list').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-wait]'); if (!b || !S) return;
  const [kind, id] = [b.dataset.wait.split(':')[0], b.dataset.wait.split(':').slice(1).join(':')];
  if (kind === 'in') T.approve?.(id, true);
  else if (kind === 'offer') openOffer(id);
  else if (kind === 'review') RC.open(id);
  else if (kind === 'takehome') SO.openDM(id);
  else if (kind === 'takeas') SO.letTake(id);
  else if (kind === 'rewards') { foldMenu(); $('dm-rewards-open').click(); }
  else if (kind === 'reveal') { const a = revealAction(S, id); if (a) act(a); }       // #2035: the Rooms and foes list's own action
  else if (kind === 'ho') { foldMenu(); HO.open(id); }
  else if (kind === 'haggle') SHOP.look(id);
  else if (kind === 'sheet') { select(id); D.open('sheet'); refresh(); }
});
$('set-follow').checked = followTurn();
$('set-tips').checked = !FS.hidden; $('set-tips').onchange = (ev) => { if (ev.target.checked) FS.show(); else FS.hide(); if (S && T) refresh(); };       // #2109
$('set-turnalert').checked = turnAlertOn();
$('set-turnsound').checked = turnSoundOn();
$('set-turnalert').onchange = (ev) => { prefs.set('hextable.turnAlert', ev.target.checked); turnAlert(); };
$('set-turnsound').onchange = (ev) => { prefs.set('hextable.turnSound', ev.target.checked); if (ev.target.checked) tone(); };       // the tone plays once as a test, which also lets the browser start its audio
$('dm-auto').addEventListener('change', () => turnAlert());
$('set-follow').onchange = (ev) => prefs.set('hextable.followTurn', ev.target.checked);
$('lobby-about').onclick = (ev) => D.open('about', ev.currentTarget);
$('splash-about').onclick = (ev) => D.open('about', ev.currentTarget);
// The operator's address for take-down requests, asked of the server once, when About is first shown. Undefined until it answers.
let contact, contactAsked = false;
function askContact() {
  if (contactAsked || $('about').hidden) return;
  contactAsked = true;
  fetch('./api/about', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => { contact = typeof j?.contact === 'string' ? j.contact : ''; renderAbout(); }).catch(() => { contactAsked = false; });
}
const renderAbout = () => { askContact(); const html = aboutHTML({ stateVersion: VERSION, tableVersion: S?.version, buildLine: FB.buildLine(), contact }); if ($('about').dataset.sig !== html) { $('about').dataset.sig = html; $('about').innerHTML = html; } };
const setTheme = (id) => { if (!THEMES[id]) return; themeId = id; prefs.set('hextable.theme', themeId); applyTheme(); R.setTheme(THEMES[themeId]); POP.ui(); };
const ST = initSettings({ prefs, ui: UI, themeId: () => themeId, setTheme, look: (k, v) => { if (setLook(k, v)) R.setTheme(THEMES[themeId]); }, dice: DICE, repace: () => { TL.setPace(pace()); syncPlaying(); }, drawer: D, isDM, bars: () => { const st = TL.shown(); if (st) R.setState(shownState(st), []); } });
// Where the drawer covers the map, a DM tool that asks for a tap on the map closes it first.
const closeDM = () => { D.close(); };
$('dm-edit').addEventListener('click', () => { closeDM(); atlasPutAway(); });
$('dm-start').onclick = () => { closeDM(); if (!AT.callFight()) setMode({ kind: 'encounter' }); else { atlasAway = null; if (mode !== MOVE) setMode(MOVE); } };   // no battle map: the "Fight here" chooser (#2405)
// #2198: ending a fight with a foe still up, and a Long Rest (which closes an open Short Rest), ask with a second tap. A tap that only skips the beats asks nothing and changes nothing.
$('dm-end').onclick = () => { if (skipping()) return; const go = () => act({ type: 'endEncounter' }); if (!foeStillUp(S)) { disarm($('dm-end')); return go(); } twoTap($('dm-end'), 'Tap again: end it, foes still up', '', go); };
$('dm-place').onclick = () => { if (!selId) return toast('Select a creature first.'); closeDM(); armPlace(); };
// The host card: the table code and the players waiting, shown once when a table is hosted (hostcard.js, #1240).
let hostFresh = false;
const HC = initHostCard({ approve: (id, yes) => T.approve(id, yes), review: (id) => RC.open(id), code: () => T?.you?.code ?? '', lobby: () => T?.lobby });
const LC = initLevelCard({ state: () => S, isDM, userId: () => T?.you?.userId, levelUp: (id) => QE.levelUp(id) });
const SR = initShortRest({ host: $('dm-rest-all'), act, getState: () => S, chip: $('sr-chip'), isDM, after: (box) => CLS.restRows(box) });       // Arcane Recovery and Natural Recovery rows (classes.js), after the box is drawn
$('dm-short-rest').addEventListener('click', () => foldMenu());       // Arcane Recovery and Natural Recovery rows (classes.js), after the box is drawn
// #2058: the rests have a row of their own on DM tools' first screen, out of a fight, not under Add monsters. The same buttons, moved (the page's own list of what stands above the screens is unchanged).
const restsBox = Object.assign(document.createElement('section'), { id: 'dm-rests', hidden: true });
restsBox.append(Object.assign(document.createElement('h3'), { textContent: 'Rest' }), Object.assign(document.createElement('div'), { className: 'row' }));
restsBox.lastChild.append($('dm-rest'), $('dm-short-rest'), $('dm-rest-all'), $('dm-rest-all-dying'));
$('dm-table').before(restsBox);
$('dm-rest').onclick = () => { if (!skipping()) twoTap($('dm-rest'), longRestAsk(S), '', () => act({ type: 'rest' })); };
$('dm-refresh-party').onclick = () => { refreshAsk = { party: true, at: Date.now() }; act({ type: 'refresh' }); };
// While a hero is dying features.js has asked already, with its own words (#1991): the tap that gets here then is the second.
$('dm-rest-all').onclick = () => { if (skipping()) return; const go = () => act({ type: 'rest', ids: Object.values(S.entities).filter((e) => !e.dead).map((e) => e.id) }); if (restDying(S).length) return go(); twoTap($('dm-rest-all'), longRestAsk(S, true), '', go); };
// Conditions: pick one, then put it on the selected creature or take it off.
$('dm-cond').innerHTML = Object.values(CONTENT.conditions).map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
function condSet(id) {
  const e = S.entities[selId];
  if (!e) return toast('Select a creature first.');
  const def = CONTENT.conditions[id], level = e.cond[id]?.level ?? 0;
  if (!e.cond[id]) act({ type: 'condition', actor: e.id, condition: id, on: true });
  else if (def.levels && level < def.levels) act({ type: 'condition', actor: e.id, condition: id, on: true, level: level + 1 });   // tap again to stack a level
  else act({ type: 'condition', actor: e.id, condition: id, on: false });
}
function condClear(id) { const e = S.entities[selId]; if (e?.cond[id]) act({ type: 'condition', actor: e.id, condition: id, on: false }); else toast(e ? `${e.name} doesn't have that condition.` : 'Select a creature first.'); }
$('dm-cond-set').onclick = () => condSet($('dm-cond').value);
$('dm-cond-clear').onclick = () => condClear($('dm-cond').value);
$('dmo-cond').innerHTML = $('dm-cond').innerHTML;   // the override box (#1995) offers the same list
// Remove selected (#1725): asked again on the page, beside the button, before the engine's `remove` is sent. It names who, and shuts if the selection moves to someone else.
let removeTimer = 0;
const removeSure = $('dm-remove-sure');
$('dm-remove').onclick = () => { const e = S.entities[selId]; if (!e) return toast('Select a creature first.'); removeSure.dataset.id = e.id; $('dm-remove-ask').textContent = removeAsk(e); removeSure.hidden = false; removeSure.scrollIntoView({ block: 'nearest' }); clearTimeout(removeTimer); removeTimer = setTimeout(() => { removeSure.hidden = true; }, 8000); };
$('dm-remove-yes').onclick = () => { removeSure.hidden = true; if (S.entities[removeSure.dataset.id]) act({ type: 'remove', actor: removeSure.dataset.id }); };
$('dm-remove-no').onclick = () => { removeSure.hidden = true; };
// Rename selected (#2138): the box holds the name now; what the DM is typing is left alone while the same creature is selected, and is kept if the tap falls while the beats play.
$('dm-rename-row').onsubmit = (ev) => {
  ev.preventDefault();
  const e = S.entities[$('dm-rename').dataset.id], a = renameAction(e, $('dm-rename').value);
  if (!a) return toast(e ? 'Type a new name first.' : 'Select a creature first.');
  if (act(a)) $('dm-rename').blur();
};
function syncRename(e) {
  const box = $('dm-rename'), on = canRename(e); $('dm-rename-row').hidden = !on;
  if (!on) { box.dataset.id = ''; return; }
  if (box.dataset.id !== e.id || box.dataset.was !== e.name) { box.dataset.id = e.id; box.dataset.was = e.name; box.value = e.name; }
}
$('dm-hide').onclick = () => { const e = S.entities[selId]; if (e) act({ type: 'reveal', actor: e.id, hidden: !e.hidden }); };
// #2016: the desk's other table rules go through the same held sender as the Table rules (tablecontrols.js): a choice made while the monsters' beats play is kept on its control and sent when the table is still.
const held = (key, value) => { TC.setting(key, value); };
$('dm-engage').onchange = (ev) => held('autoEngage', ev.target.checked);
$('dm-vertical').onchange = (ev) => held('vertical', ev.target.value);
$('dm-cover').onchange = (ev) => held('cover', ev.target.value);
$('dm-creature-cover').onchange = (ev) => held('creatureCover', ev.target.checked ? 'on' : 'off');
bindSwitches($('dm-legendary'), (a) => act(a));
$('dm-legendary-windows').onchange = (ev) => held('legendaryWindows', ev.target.checked);
$('dm-legendary-resistance').onchange = (ev) => held('legendaryResistance', ev.target.checked);
$('dm-climb').onchange = (ev) => held('climbing', ev.target.checked ? 'on' : 'off');
$('dm-size').onchange = (ev) => { if (S.entities[selId]) act({ type: 'setSize', actor: selId, size: ev.target.value }); };
// The DM's Ask for a roll (askroll.js): a save or a check with a DC for the picked creatures.
const ASK = initAskRoll({ host: $('dm-askroll'), state: () => S, act: (a) => act(a), selected: () => selId, toast: (m) => toast(m) });
// The DM's Give (givepanel.js, #1708): an item or coins for the selected creature, through the engine's `give`.
const GIVE = initGivePanel({ host: $('dm-give'), state: () => S, act: (a) => act(a), selected: () => selId, toast: (m) => toast(m) });
// The DM's Bond control (companions.md, Decision 1): bind the selected creature to a master as a familiar, steed, pet and so on, or free it.
// The engine says no in its own words (a player's character, a creature already bound, a master that is a companion), and those words reach the DM as a toast.
const bondRow = document.createElement('div');
bondRow.className = 'row'; bondRow.id = 'dm-bond-row';
bondRow.innerHTML = `<select id="dm-bond-to" aria-label="Master of the selected creature"></select>
  <select id="dm-bond-kind" aria-label="What the companion is">${BOND_KINDS.map((k) => `<option value="${k}">${k[0].toUpperCase()}${k.slice(1)}</option>`).join('')}</select>
  <label class="check"><input type="checkbox" id="dm-bond-noattack"> Can't attack</label>
  <button type="button" id="dm-bond" disabled>Bond selected</button><button type="button" id="dm-bond-free" disabled>Free selected</button>`;
$('dm-fly').parentElement.after(bondRow);
// #2430: the same bond, beside the selected creature too, where a DM looks for it. Only for a creature that can be bound.
const compRow = document.createElement('div');
compRow.className = 'row'; compRow.id = 'dm-comp-row'; compRow.hidden = true;
compRow.innerHTML = `<label class="assign">Companion of... <select id="dm-comp-to"></select></label>
  <label class="assign">as a <select id="dm-comp-kind" aria-label="What kind of companion"><option value="mount">Mount</option>${$('dm-bond-kind').innerHTML}</select></label><button type="button" id="dm-comp">Make companion</button>`;
$('dm-rename-row').after(compRow);
// #2433: once bound, the same place says whose it is, with Free beside it.
const ownRow = document.createElement('div');
ownRow.className = 'row'; ownRow.id = 'dm-comp-owner'; ownRow.hidden = true;
ownRow.innerHTML = '<span id="dm-comp-of"></span><button type="button" id="dm-comp-free">Free</button>';
compRow.after(ownRow);
let compFor = '';
// The kind is set when the creature or the master changes, so the DM's own choice stands over updates.
function syncCompKind(picked) {
  const master = S.entities[$('dm-comp-to').value], key = `${picked?.id}:${master?.id}`;
  if (key !== compFor) { compFor = key; $('dm-comp-kind').value = defaultCompanionKind(picked, master); }
}
$('dm-comp-to').onchange = () => syncCompKind(S.entities[selId]);
let bondSig = '';
function syncBond(picked) {
  const masters = Object.values(S.entities).filter((x) => x.id !== picked?.id && !x.dead && !x.bond && !x.hidden);
  const sig = masters.map((x) => `${x.id}:${x.name}`).join('|');
  const sel = $('dm-bond-to');
  if (sig !== bondSig) { bondSig = sig; for (const s of [sel, $('dm-comp-to')]) { const keep = s.value; s.innerHTML = masters.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join(''); if (masters.some((x) => x.id === keep)) s.value = keep; } }
  const bound = !!picked?.bond;
  $('dm-bond').disabled = !picked || bound || picked.kind === 'pc' || !masters.length;
  $('dm-bond-free').disabled = !bound;
  compRow.hidden = $('dm-bond').disabled;
  if (!compRow.hidden) syncCompKind(picked);
  ownRow.hidden = !bound;
  if (bound) $('dm-comp-of').textContent = ownerWords(S, picked);
  bondRow.title = bound ? `${picked.name} is ${S.entities[picked.bond.to]?.name ?? 'someone'}'s ${picked.bond.kind}.` : '';
  bondRow.dataset.bond = bound ? picked.bond.to : '';
}
$('dm-bond').onclick = () => {
  const e = S.entities[selId], to = $('dm-bond-to').value;
  if (e && to) act({ type: 'bond', actor: e.id, to, kind: $('dm-bond-kind').value, ...($('dm-bond-noattack').checked ? { noAttack: true } : {}) });
};
$('dm-comp').onclick = () => {
  const e = S.entities[selId], to = $('dm-comp-to').value;
  if (e && to) act({ type: 'bond', actor: e.id, to, ...companionBond($('dm-comp-kind').value) });
};
$('dm-bond-free').onclick = $('dm-comp-free').onclick = () => { const e = S.entities[selId]; if (e?.bond) act({ type: 'bond', actor: e.id, to: null }); };
$('dm-fly').onclick = () => { const e = S.entities[selId]; if (e) act({ type: 'setSpeed', actor: e.id, mode: 'fly', feet: e.speeds?.fly ? 0 : 60 }); };
$('dm-engage-range').onchange = (ev) => held('engageRange', +ev.target.value);
$('dm-passive').onchange = (ev) => held('passiveFind', ev.target.value);
// Sight and light (docs/specs/sight.md). Ambient light is set on the level the selected creature stands on, or the first level.
function dmLevel() { const e = S?.entities[selId]; return (e && under(S.map, e.pos)?.level) || S?.map.levels[0] || null; }
$('dm-sight').onchange = (ev) => held('sight', ev.target.value);
$('dm-night').onchange = (ev) => held('night', ev.target.value);
$('dm-unseen-turns').onchange = (ev) => held('unseenTurns', ev.target.value);
$('dm-foe-health').onchange = (ev) => held('foeHealth', ev.target.value);
$('dm-dice-throw').onchange = (ev) => held('diceThrow', ev.target.value);
$('dm-ambient').onchange = (ev) => { const l = dmLevel(); if (l) act({ type: 'mapEdit', ops: [{ op: 'level', level: { id: l.id, ...lightEdit(ev.target.value) } }] }); };
$('dm-torch').onclick = () => { const e = S.entities[selId]; if (e) act({ type: 'setLight', actor: e.id, item: e.light ? null : 'torch' }); };
$('dm-auto').onchange = () => S && onUpdate(S, []);
$('dm-export').onclick = () => T.export().then((table) => {
  downloadTable(table);
  const n = table.assetsSkipped?.length ?? 0;
  if (n) toast(`Saved. ${n} picture${n === 1 ? ' was' : 's were'} too much to include (the limit is ${Math.round(table.assetLimit / 1048576)} MB of pictures).`);
}, (e) => toast(e.message));
// Anything that discards a game takes two taps, so a stray one can't. The first arms the button for 3 seconds
// and shows what it will do; the second does it.
const armTimers = new Map();
const ARM_MS = 6000;       // #1389: long enough for a slow reader; the label on the button says what the second tap does
function twoTap(btn, armed, note, go) {
  if (!btn.classList.contains('sure')) {
    btn.dataset.label = btn.textContent;
    btn.classList.add('sure'); btn.textContent = armed;
    clearTimeout(armTimers.get(btn)); armTimers.set(btn, setTimeout(() => disarm(btn), ARM_MS));
    return;
  }
  clearTimeout(armTimers.get(btn)); disarm(btn); go();
}
function disarm(btn) {
  if (!btn.classList.contains('sure')) return;
  btn.classList.remove('sure'); btn.textContent = btn.dataset.label;
}
const SOLO_LEAVE_NOTE = 'Your game stays saved on this device. Start a new one from the starting screen.';
const LEAVE_NOTE = 'Leaving forgets this table on this device.';
const leaveNote = () => (T?.solo ? SOLO_LEAVE_NOTE : isDM() ? `${LEAVE_NOTE} Your players stay, but nobody can let new players in.` : LEAVE_NOTE);
function leaveTable(btn) { if (SO.ask()) return; twoTap(btn, 'Tap again to leave', leaveNote(), reallyLeave); }
function reallyLeave(kept) {      // `kept`: this device has the character's file (sendoff.js), so the seat may go with it
  ED.stop();       // #2304: an editor left open (the workshop's Done, Back to the start) would stay drawn behind the start page
  POP.leave(); TL.skip(); WAIT.fresh(); MODELS.away(); T.leave?.(kept === true); T = null; S = null; PK.clear(); HB.clear(); SC.fresh(); AT.fresh(); AW.fresh(); RP.fresh(); DI.fresh(); LG.fresh(); DF.fresh(); CC.fresh(); DMN.fresh(); LC.reset(); $('scene').hidden = true; document.body.classList.remove('in-scene'); $('cam-top').hidden = true; topBack = null; selId = null; clearTimeout(aiTimer);
  D.close(false); D.reset();
  for (const id of ['card', 'viewer']) $(id).hidden = true;
  $('btn-leave').hidden = $('set-sec-leave').hidden = $('btn-undo').hidden = $('btn-redo').hidden = $('turn-chip').hidden = $('turn-end').hidden = true; document.body.classList.remove('menu-on', 'end-on'); turnChipSig = '';
  D.sync(null); MILL.sync(); SO.reset();
  lobbyBusy(false); showLobby('You left the table.');
}
$('btn-leave').onclick = (ev) => leaveTable(ev.currentTarget);
$('dm-leave').onclick = (ev) => leaveTable(ev.currentTarget);
const newWorld = (ev) => twoTap(ev.currentTarget, 'Tap again to start over', 'This replaces the game saved on this device with a new one.', () => { D.close(); endAsked = null; FS.fresh(); T.reset?.({ grid: TC.valleyGrid(), party: MC.party().party ?? undefined }); });
$('dm-new').onclick = newWorld;
// The DM's "Add a monster" buttons: the monsters the page knows now. Built again when the table's packs change (DEBT T34), so a homebrew monster can be added.
// A player's page is never given one, and the DM's drawer is not theirs.
// A search box, a CR filter and a "recent" row sit above the buttons (spawnfind.js, #673); the recent list is kept per table on this device.
const FIND = initSpawnFind({ list: $('dm-spawn'), store: prefs, key: () => `hextable.recent.monsters.${T?.you?.code ?? 'solo'}`, pick: (id, name) => { closeDM(); setMode({ kind: 'spawn', monster: id, name }); } });
function buildSpawn() { FIND.set(Object.entries(MONSTERS).filter(([id]) => !broughtMonster(id)), CONTENT.monsters); }
buildSpawn();
// DM tools > Creatures is seven bars (#1735). DM tools is one page with one scroll (#2021): a bar opens or shuts its own section in place, any number at once (the
// colour band and indent of what sits under a section are in style.css). The ways in that name a section open it and bring it to the top: "Give a character" (Who plays whom) and Setup's row of the same name.
// Advanced (#2143): the rare tools leave their screens for one row, before the folds are made (so legendary creatures gets no fold of its own).
$('dm-adv-body').append($('dm-water'), $('dm-legendary-box'), $('dm-models'));
$('dm-adv-bar').onclick = () => { const body = $('dm-adv-body'); body.hidden = !body.hidden; $('dm-adv-bar').setAttribute('aria-expanded', String(!body.hidden)); };
const FOLDS = (() => {
  const screen = $('dm-sec-creatures'), keys = mountFolds(screen).keys, def = (k) => FOLD_DEFS.find((d) => d.key === k);
  const set = (k, on) => { const bar = $(`dm-fold-${k}`); if (!bar) return; bar.setAttribute('aria-expanded', String(on)); $(def(k).id).classList.toggle('open', on); };
  for (const k of keys) { const bar = $(`dm-fold-${k}`); bar.onclick = () => set(k, bar.getAttribute('aria-expanded') !== 'true'); }
  return {
    keys,
    // Opens a section (or the one that stands in for it when it is hidden) without shutting the others, and brings its bar into view.
    open(key) {
      let k = key;
      while (k && $(def(k)?.id)?.hidden) k = FOLD_FALLBACK[k];
      if (!k || !def(k)) return '';
      set(k, true);
      requestAnimationFrame(() => $(`dm-fold-${k}`)?.scrollIntoView({ block: 'start' }));
      return k;
    },
  };
})();
document.addEventListener('click', (ev) => { if (ev.target.closest?.('#set-chars-dm [data-menu-open="dm/creatures"]')) FOLDS.open('chars'); });
// The four everyday tools at the top of DM tools (#2143). A finger gets no keyboard it did not ask for: a box is focused for a mouse only.
const mouse = () => matchMedia('(pointer: fine)').matches;
$('dmq-add').onclick = () => { D.open('dm/creatures'); FOLDS.open('creatures'); if (mouse()) $('dm-monster-search')?.focus({ preventScroll: true }); };
$('dmq-roll').onclick = () => { D.open('dm/creatures'); FOLDS.open('askroll'); };
$('dmq-room').onclick = () => { D.open('dm/map'); requestAnimationFrame(() => requestAnimationFrame(() => $('dm-places-box').scrollIntoView({ block: 'start' }))); };
$('dmq-hurt').onclick = () => { $('dm-override').scrollIntoView({ block: 'start' }); $(S?.entities[selId] && mouse() ? 'dmo-amt' : 'dmo-who').focus({ preventScroll: true }); };
for (const b of document.querySelectorAll('[data-time]')) b.onclick = () => act({ type: 'advanceTime', minutes: +b.dataset.time });
$('dm-chron').onsubmit = (ev) => { ev.preventDefault(); const t = $('chron-title').value.trim(); if (t) { act({ type: 'chronicle', title: t }); $('chron-title').value = ''; } };
addEventListener('keydown', (ev) => {
  if (ev.target.tagName === 'INPUT') return;
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') { ev.preventDefault(); return ev.shiftKey ? redo() : undo(); }
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y') { ev.preventDefault(); return redo(); }
  if (ev.key === 'Escape' && skipping()) return;
  if (ev.key === 'Escape' && mode === MOVE && skipShown()) { skipRun(); return; }      // #1860, #1870, #1873: Esc does what the "…" button does whenever it is offered (a foe's dice, the beats at `flow`, a run of foe turns): nothing is armed to cancel. A hero's own dice are left to a tap
  if (ev.key === 'Escape' && !armed) {       // #1741: what Esc put away is said, and that the creature is still selected (it deselects nothing)
    const put = mode !== MOVE || (moveAsk && (moveAsk.foe || moveAsk.way || Date.now() - moveAsk.at < MOVE_ASK_MS)) || friendAsk || strikeAsk, who = S?.entities[selId];
    liftAsk(); moveAsk = null; cancelAim();
    if (put) toast(`Cancelled.${who ? ` ${shownName(S, who)} is still selected.` : ''}`, true);
  }
  if (!S || !$('lobby').hidden) return;
  if (ev.key === 'Shift') { KB.shift(true); return; }
  // #750: Enter confirms what waits (the die's job), unless a control has the focus or a dice tray is open. #1839: a creature marked by V or C and not taken yet comes first (V, Enter, V, Enter, then Enter casts).
  if (ev.key === 'Enter' && waitFor && !markWaits() && mode.kind !== 'fly' && !closeTray && !ev.repeat && !leaveAlone(ev, document) && !ev.target.closest?.('button, a[href], summary, [role="button"]')) { ev.preventDefault(); confirmDie(); return; }
  // While the column is open Enter and Space go to the marked place.
  if (mode.kind === 'fly' && (ev.key === 'Enter' || ev.code === 'Space') && !leaveAlone(ev, document)) { ev.preventDefault(); flyGo(); return; }
  const a = actionOf(ev, keyMap());
  if (!a || leaveAlone(ev, document) || (a === 'recentre' && closeTray)) return;
  const K = KEYED[a];
  if (K) {       // #1839: a turn by keys. A key with nothing to do is the browser's (Enter on a button, V and C in a page); a held one does its job once.
    if (a === 'confirmTarget' && ev.target.closest?.('button, a[href], summary, [role="button"], [role="tab"], select, label')) return;
    if (!K.can()) return;
    ev.preventDefault();
    if (!ev.repeat) K.run();
    return;
  }
  if (HEIGHT_ACTIONS.includes(a) && !flyKeys()) return;      // the dice tray keeps Space
  ev.preventDefault();
  KB.shift(ev.shiftKey);
  if (ACTIONS[a].kind === 'press') PRESS[a](); else KB.down(a, ev.repeat);
});

// ---------- keyboard movement, the follow camera and key maps (docs/specs/keyboard.md, keys.js) ----------
// A walk key sends the ordinary move for one space through the tap's own path; the walker sends the next only once this one is answered.
const keyMap = () => presetOf(prefs.get('hextable.keys'));
const lastDir = {};            // each creature's last direction of travel by the keys, as a camera yaw
const walkable = () => { const e = S?.entities[selId]; return e && mine(e) && mode.kind === 'move' && !S.prompt && !S.pending && $('lobby').hidden ? selId : null; };
const KB = createWalker({
  now: () => performance.now(),
  actor: walkable,
  start() {
    if (walkable() || !S || mode.kind !== 'move') return walkable();
    const own = Object.values(S.entities).find((e) => e.kind === 'pc' && !e.dead && mine(e) && (!isDM() || e.side === 'party'));
    if (own) { select(own.id); refresh(); }
    return walkable();
  },
  fight: () => !!S?.encounter,
  yaw: () => R.cameraAngles().yaw,
  turns: () => R.cameraAngles().turns ?? 0,
  turnKey: turnKeyNow,
  grid: () => gridOf(S.map),
  busy: () => (TL.pace === 'wait' && TL.busy()) || DW.waiting > 0 || !!armed,
  send(id, d) { const e = S.entities[id], n = acted; R.onTap({ hex: { q: e.pos.q + d.dq, r: e.pos.r + d.dr }, id: null }); return acted > n; },
  look(dy, dp) { if (dy) R.rotate(dy); if (dp) R.tilt(dp); },
  pan(dx, dy) { R.pan(dx, dy); },       // #1840: the view slides as a drag would slide it; counted as a manual turn, so following stops
  stepped(id, d, follow, ahead) {
    if (ahead) lastDir[id] = yawFacing(gridOf(S.map), d.dq, d.dr);      // a step back or to the side leaves the view (and Space) where it was
    if (ahead && follow) R.face(lastDir[id], reducedMotion());
    const b = S.encounter?.budget;
    if (b && current(S) === id) toast(`${name(id)}: Move ${Math.floor(waysLeft(S, S.entities[id]).walk)} ft left`, true);       // a rider's are its mount's (#2443)
  },
});
function flyKey(how) { const e = S.entities[selId]; if (mode.kind !== 'fly') return flyOpen(e); flyStep(e, how); }
// The height keys are a flyer's; for anyone else they stay the browser's (Page Up scrolls).
const flyKeys = () => { const e = S?.entities[selId]; return !!e && mine(e) && (mode.kind === 'fly' || (mode.kind === 'move' && flyState(S, e).has)) && !S.prompt && !S.pending; };
// #1839 (docs/specs/keyboard.md, "A turn by keys"): each key's `can` says whether it has a job now, `run` does it by the paths a tap and a button use; nothing else is written to attack or end a turn.
const litNow = () => !!S && !ED.on && walkPool().length > 0 && !!S.entities[selId]?.pos;
function pickMark(dir) {
  const e = S.entities[selId], G = gridOf(S.map);
  const lit = orderTargets(G, e.pos, tapLitIds, (x) => S.entities[x]?.pos ?? null);
  const id = stepMark(walkAtk() ? walkKeys(e, G, lit) : lit, keyMark?.id, dir);       // #1856: the foes that can be struck, then those that can be walked to, then the rest
  if (!id) return;
  keyMark = { id, aim: aimKey(mode), turn: turnKeyNow(), sel: selId, taken: false };
  if (walkShow && walkShow.foe !== id) walkShow = null;       // #1856: V moved the mark: the walk shown to the other foe is put away
  const rect = clearMap();
  if (!inView(R.bodyOf(id) ?? R.screenOf(S.entities[id].pos), rect)) bringIn(id, rect);       // off the map or under a bar: brought to the clear part, as Next target does
  refresh();
}
function takeMark() {       // exactly a tap on the marked creature: the same function, so a friend asks first and every refusal is the engine's
  const t = S.entities[keyMark.id], n = waitFor?.n ?? 0;
  R.onTap({ hex: { ...t.pos }, id: t.id, along: [t.id], pointer: 'keyboard' });
  if (keyMark && waitFor && (waitFor.n ?? 0) !== n) { keyMark.taken = true; refresh(); }       // it is chosen (or put back): the next Enter is the die's
}
// The marked creature waits for its Enter: the keys chose it and it has not been taken yet.
const markWaits = () => !!keyMark && !keyMark.taken && KEYED.confirmTarget.can();
// Key N: End turn (or Skip, for the DM on another player's turn, which asks once more) for the creature up, when it is the viewer's to end.
const endNow = () => { const now = S?.encounter && !S.encounter.between ? S.entities[current(S)] : null; return now && mine(now) && !T.readOnly ? now : null; };
const KEYED = {
  endTurn: { can: () => !!S && !!endNow(), run: () => endOrSkip(endNow().id) },       // End turn's own questions (Self-Restoration, skipping another's turn) and refusals
  targetNext: { can: litNow, run: () => pickMark(1) },
  targetPrev: { can: litNow, run: () => pickMark(-1) },
  confirmTarget: { can: () => litNow() && !!keyMark && walkPool().includes(keyMark.id) && !!S.entities[keyMark.id]?.pos, run: takeMark },
};
const PRESS = {
  rotateLeft: () => R.rotate(-Math.PI / 12), rotateRight: () => R.rotate(Math.PI / 12),
  zoomIn: () => R.zoom(0.9), zoomOut: () => R.zoom(1.1),
  sheet: () => D.open('sheet'),
  goActive: () => { goToActive(); },
  chat: () => { if (chatOk()) chatOpen(true); },
  // A flyer's height: the first press opens the column, each press after moves the pick one block; Home the ground, End the top.
  heightUp: () => flyKey(1), heightDown: () => flyKey(-1), heightGround: () => flyKey('ground'), heightTop: () => flyKey('top'),
  recentre() { if (!S?.entities[selId]) return; placeLook = null; shownLook = null; refresh(); const rm = reducedMotion(); R.focus(selId, rm); if (lastDir[selId] !== undefined) R.face(lastDir[selId], rm); KB.resume(); },
};
addEventListener('keyup', (ev) => { if (ev.key === 'Shift') KB.shift(false); const a = actionOf({ code: ev.code }, keyMap()); if (a) KB.up(a); });
addEventListener('blur', () => KB.release());
document.addEventListener('visibilitychange', () => { if (document.hidden) KB.release(); });
setInterval(() => KB.tick(), 30);

const WT = initWater({ act, toast: (m) => toast(m), getState: () => S, closeMenu: () => { closeDM(); atlasPutAway(); }, refresh: () => refresh(), tileHex: (x, y, l) => R.tileHex(x, y, l), dmLevel: () => dmLevel() });      // the DM's water and tides (water.js)
const UC = initObjectCard({ state: () => S, selected: () => selId, mine, isDM, act, toast, skipping, body: (id) => R.bodyOf(id), screen: (p, up) => R.screenOf(p, up), moved: (hex) => { lastMove = { hex, at: Date.now() }; }, retap: (raw) => R.onTap({ ...raw, noObject: true }), armChanged: () => refresh(),       // #1918; #1939: the Use list's row shows the ask the card keeps: the card at a map object, and the walk to use it
  options: (e) => moveOptions(previewState(S, e), e), provokes: (e, h, opts) => provokers(S, e, [e.pos, ...pathTo(opts, cellKey(h))]).map((o) => name(o.id)), ttl: MOVE_ASK_MS,
  drop: (e, h, opts) => (aloft(S, e) ? null : tapAsk(S, e, h, () => opts)), gate: (e) => (offerOf(S, e) && mode.kind !== 'owed' ? `Press Move up to ${offerOf(S, e).feet} ft first, or Don't move.` : null),
  question: (e, h) => { const ask = aloft(S, e) ? null : tapAsk(S, e, h, () => moveOptions(previewState(S, e), e)) ?? oaAsk(e, h), theirs = playedByOther(e) ? `${playerName(e) || 'Another player'} plays ${shownName(S, e)}.` : ''; const way = longWay(e, h); if (way) { moveAsk = wayAsk(e.id, h, way); queueMicrotask(refresh); } return theirs ? (ask ? `${theirs} ${ask}` : `${theirs} Tap again to move them.`) : ask ?? (way && walkWords(way.feet, '', '')); } });       // #2455: the walk to use a thing shows its way too
const OS = initObjectState({ act, toast: (m, q) => toast(m, q), getState: () => S, closeMenu: () => { closeDM(); atlasPutAway(); }, reopen: () => setTimeout(() => { D.open('dm/map'); requestAnimationFrame(() => requestAnimationFrame(() => OS.show())); }, 350), refresh: () => refresh(), selected: () => selId });      // the DM's object states (objectstate.js)
const QE = initQuickEntry({ act, toast, getState: () => S, getSelected: () => selId, me: () => T?.you?.userId });
// Homebrew packs (packmanager.js): kept installed while a table is open. When they change, what names a pack's entry is dropped or drawn again.
const PK = initPacks({ transport: () => T, isDM, toast, world: () => (isDM() ? S?.world ?? null : null), changed: () => {
  buildSpawn();
  if (mode.kind === 'spawn' && !MONSTERS[mode.monster]) mode = MOVE;
  if (mode.kind === 'spell' && !SPELLS[mode.id]) mode = MOVE;
  refreshObjectList(ED);
  if (S) refresh();
  HB.sync();
} });
const HB = initHomebrew({ transport: () => T, isDM, packs: PK, item: itemForm, monster: monsterForm, feat: featForm, object: objectForm });      // the builders: spell (homebrew.js), magic item (homebrewitem.js), monster, feat, map object
const TD = initTodo({ mount: $('todo-mount'), state: () => S, isDM, act, busy: () => skipping(), toast, waitLine: $('todo-wait'), atlas: () => { closeDM(); AT.open(); }, levelUp: (id) => QE.levelUp(id), show: (at) => { showPlace(at, null); $('adv-chip').hidden = true; }, place: (id) => { select(id); closeDM(); armPlace(); toast('Tap where it goes.', true); }, give: (id) => { GIVE.aim(id); D.open('dm/creatures'); FOLDS.open('give'); requestAnimationFrame(() => requestAnimationFrame(() => $('dm-give').scrollIntoView({ block: 'start' }))); } });      // the DM's to-do tray (todo.js)
const HO = initHandouts({ act, toast, transport: () => T, state: () => S, isDM, openPanel });
const DMN = initDmNotes({ mount: $('dm-notes'), state: () => S, isDM, act, busy: () => skippedBy() });      // the DM's own notebook (#2333)
const SHOP = initShop({ act, state: () => S, me: () => T?.you?.userId, isPlayer: () => !!T && !isDM(), isDM: () => !!T && isDM(), toast: (m) => toast(m), name: (id) => name(id), selected: () => selId, foldMenu: () => foldMenu(), busy: () => skippedBy(), assetUrl: (id) => Promise.resolve(T.assets.url(id)), pan: (area) => showArea(area) });      // the storefront (#2120)
const MK = initMarkets({ twoTap });      // My markets, on the start page (#2134)
const SHOPS = initShopsDM({ mine: MK, mount: $('dm-shops'), act, state: () => S, isDM: () => !!T && isDM(), players: () => (T?.lobby?.members ?? []).filter((m) => m.role === 'player').map((m) => ({ id: m.id, name: m.name })), open: (id) => SHOP.open(id) });      // the DM's shop controls (#2123)
// One tap to talk (#1816): a button beside the chips (or T on a keyboard) opens a one-line bar; Enter sends the line and closes it. It speaks as the speaker the Say box of
// Log and chat has (that box builds the choices: here they are copied), and the choice either one makes is kept on this device (`hextable.sayAs`).
const SAY_KEY = 'hextable.sayAs';
const chatOk = () => !!S && !!T && $('lobby').hidden && !T.readOnly && !document.body.classList.contains('in-scene') && !document.body.classList.contains('in-atlas');
function fillSay() {
  const sel = $('say-as'), q = $('qchat-as'), opts = [...sel.options].map((o) => [o.value, o.textContent]);
  const saved = prefs.get(SAY_KEY), want = sayAs(opts, typeof saved === 'string' ? saved : null, isDM());
  if (sel.value !== want) sel.value = want;
  const sig = JSON.stringify(opts);
  if (q.dataset.sig !== sig) { q.dataset.sig = sig; q.innerHTML = sel.innerHTML; }
  if (q.value !== want) q.value = want;
}
function syncSay() {
  fillSay();
  const ok = chatOk();
  $('chat-open').hidden = !ok;
  if ((!ok || (D.isOpen && !D.standing)) && !$('qchat').hidden) chatOpen(false);       // the menu covers the map: one overlay at a time
}
function chatOpen(on) {
  const f = $('qchat'), b = $('chat-open');
  if (on && !chatOk()) return;
  if (on && D.isOpen && !D.standing) D.close(false);
  f.hidden = !on; b.setAttribute('aria-expanded', String(on));
  if (on) { fillSay(); $('qchat-text').focus(); } else { $('qchat-text').blur(); }
}
function chatSend() {
  const text = $('qchat-text').value.trim();
  if (!text) return chatOpen(false);
  if (skipping() || !chatOk()) return;       // the beats were skipped by this press: the line is kept, and sent by the next
  act({ type: 'say', as: $('qchat-as').value || null, text, userName: T?.you?.name });
  $('qchat-text').value = ''; chatOpen(false);
}
{
  const b = document.createElement('button');
  b.type = 'button'; b.id = 'chat-open'; b.hidden = true; b.setAttribute('aria-label', 'Say something to the table'); b.setAttribute('aria-expanded', 'false'); b.title = 'Say something (T)';
  b.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16v11H9l-5 4z"/></svg>';
  b.onclick = () => chatOpen($('qchat').hidden);
  $('chips').append(b);
  $('qchat').onsubmit = (ev) => { ev.preventDefault(); chatSend(); };
  $('qchat-close').onclick = () => chatOpen(false);
  $('qchat').addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); chatOpen(false); } });
  $('qchat').addEventListener('focusout', (ev) => { if (!$('qchat').contains(ev.relatedTarget) && !$('qchat-text').value.trim()) setTimeout(() => { if (!$('qchat').contains(document.activeElement)) chatOpen(false); }, 0); });
  for (const sel of [$('say-as'), $('qchat-as')]) sel.addEventListener('change', () => { prefs.set(SAY_KEY, sel.value); syncSay(); });
}
const ADV = initAdventurePanel({ mount: $('dm-adventure'), stable: $('dm-qe'), state: () => S, isDM, act, busy: () => skipping(), toast, transport: () => T, monsters: () => CONTENT.monsters, show: (spot, id) => showPlace(spot, id), prefs, onMarks: () => { placeMarks(); MILL.sync(); }, quiet: () => MILL.on(), openBox: () => { D.open('dm/scenes'); requestAnimationFrame(() => requestAnimationFrame(() => ADV.back())); }, map: { hitAt: (...a) => R.hitAt(...a), tapAt: (...a) => R.tapAt(...a) }, aim: () => setMode({ kind: 'encounter' }) });      // the DM's module panel (adventurepanel.js, A6)
placeMarksOf = () => ADV.marks();
// #2112: the guide of the Flooded Mill played solo from Play (millstart.js): the goal beside the menu button and a card for each part of the story. In any other game it draws nothing. `busy` only asks (`skipping()` would skip the beats, and it is asked in the middle of one).
const MILL = initMill({ state: () => S, solo: () => !!T?.solo && !T.readOnly, act, busy: () => TL.busy(), toast, module: (alias) => ADV.copies.get(alias) ?? null, look: (to) => R.lookAt(to.at, to.hexes, clearMap()), again: (btn, words) => twoTap(btn, words, '', playMill), leave: () => reallyLeave(),       // it replaces the game played: asked with a second tap, as the start screen's button is
  retry: () => (T?.undoInfo?.pinsError || T?.undoInfo?.pins?.fight === false ? null : () => T.rewind?.('fight')) });
// #2125: the outlines of the shop areas this viewer has (shopareas.js).
function shopAreas() { if (areasFor !== stamp) { areasFor = stamp; R.setAreas(S ? outlines(S, isDM()) : []); } }
// The storefront's line about where the shop is, tapped: the map moves to the area and its cells are lit (as Show on the map does, with no way back to the Adventure box).
function showArea(area) {
  const lv = S?.map.levels.find((l) => l.id === area.level), at = lv && middleOf(S.map, area); if (!at) return;
  placeLook = { z: lv.z + 9, sel: selId, from: S.map.from }; shownLook = { z: placeLook.z, map: S.map.id, from: S.map.from }; turnFramed = null; refresh();
  R.lookAt({ level: area.level, ...at }, area.hexes, clearMap());
}
// #2022 (adventure-places.md, Decision 5): the marks of the module's places, for the DM alone (the renderer draws none in the players' look). Small and taking no taps in a fight, while an action is armed or the editor is open.
function placeMarks() { R.setPlaceMarks(S && isDM() ? placeMarksOf() : [], { small: !!S?.encounter || mode !== MOVE || ED.on }); }
// A tap on a mark opens the Adventure box at that place; a mouse over it, or a press, names what is there in the #2023 box.
R.onPlaceMark = (key) => { if (!isDM()) return; $('adv-chip').hidden = true; D.open('dm/scenes'); requestAnimationFrame(() => requestAnimationFrame(() => ADV.openPlace(key))); };
R.onMarkHover = (m, how, at) => { thingHover(m && at ? { thing: { text: m.words, x: at.x, y: at.y } } : null, m ? how : 'clear'); };
// #2055: Show on the map. Nothing is sent: only this screen's view changes. Where the menu is a column (900 px) it stays and the place is put in the part of the map it leaves;
// where it covers the map it closes, and the chip by the die brings the box back at the row.
function showPlace(spot, id) {
  const lv = S?.map.levels.find((l) => l.id === spot.level);
  if (!lv) return;
  if (id && S.entities[id]) select(id);
  placeLook = { z: lv.z + 9, sel: selId, from: S.map.from };
  shownLook = { z: placeLook.z, map: S.map.id, from: S.map.from };
  turnFramed = null;
  AT.close();
  if (document.body.classList.contains('in-scene')) document.getElementById('sc-map')?.click();       // an open scene covers the map: its own Map button (the scene goes on)
  const beside = D.wide;
  if (!beside) D.close();
  refresh();
  R.lookAt({ level: spot.level, q: spot.q, r: spot.r }, spot.hexes, beside ? clearMap() : null);
  $('adv-chip').hidden = beside;
}
$('adv-chip').onclick = () => {
  $('adv-chip').hidden = true;
  D.open('dm/scenes');
  requestAnimationFrame(() => requestAnimationFrame(() => ADV.back()));       // after the menu's own scroll to the section
};
const SC = initScenes({ act, toast, transport: () => T, state: () => S, isDM, startFight: () => { if (S.encounter || AT.callFight()) return; setMode({ kind: 'encounter' }); toast('Tap where the fight is: an open scene ends when it starts.', true); } });
const TC = initTableControls({ act, getState: () => S, isDM, toast, busy: () => TL.pace === 'wait' && TL.busy(), onStill: (cb) => { TL.whenIdle().then(cb); }, isSolo: () => !!T?.solo, ownMap: (size) => workshopMap(undefined, size), ownKey: WORKSHOP_KEY });       // #2012: a table rule chosen while the monsters' beats play is held, not dropped, and sent when the timeline is still
const RP = initReactionPrompt({ act, state: () => shownState(S), isDM, undo: () => T?.undo?.(),
  bring: (id, px) => { rpInset = id ? px : 0; sizeDock(); if (id) R.focus(id); },       // #1824: on a phone the creature a question speaks of is brought into the map above its card
  hush: () => { if (answersAsk() && $('toast').textContent !== askedWords()) { clearTimeout(toastTimer); $('toast').hidden = true; } } });       // #1824: a toast left from the aim does not stand over a question; #2026: `undo` is the desk bar's Undo, the one control left while a question waits
// The card for typed dice (dicein.js; outside dice, stage O3): beside the reaction card, which leaves a question for dice alone.
const DI = initDiceIn({ act, state: () => shownState(S), isDM, solo: () => !!T?.solo, deskForm, refolded: () => refresh(), links: () => window.hextable?.links, undo: () => T?.undo?.(), told: (words) => toast(words, true, 6000),
  against: (id) => (S?.entities[id] ? { name: shownName(S, S.entities[id]), ac: acShown(S, S.entities[id], isDM()).ac } : null),
  name: (id) => (S?.entities[id] ? shownName(S, S.entities[id]) : undefined), line: (ev) => describe(ev)?.[0],
  bring: (id, px) => { if (innerWidth > 600 && id) return; rpInset = id ? px : 0; sizeDock(); if (id) R.focus(id); },       // on a phone the creature the roll is about is brought into the map above the card; a desk's card stands aside
  hush: () => { if (answersAsk() && $('toast').textContent !== askedWords()) { clearTimeout(toastTimer); $('toast').hidden = true; } } });
// The atlas: its maps, the ways between places, and journeys (docs/specs/travel.md, W9).
const AW = initAwaySheet({ state: () => S, isDM: () => isDM() });
const AT = initAtlas({ state: () => S, isDM, act: (a) => act(a), busy: () => skipping(), toast: (m) => toast(m), transport: () => T, mine: (e) => mine(e), setting: (k, v) => held(k, v), closeMenu: () => D.close(), drawing: { blank: blankMap, open: () => ED.start() }, toStart: () => { D.open(['dm', 'map']); requestAnimationFrame(() => { $('dm-atlas').scrollIntoView({ block: 'nearest' }); $('dm-atlas-begin').focus({ preventScroll: true }); }); } });
const LG = initLegendary({ mount: document.body.appendChild(document.createElement('div')), skip: () => skipping(), auto: () => $('dm-auto').checked, state: () => S, isDM, act: (a) => act(a), toast: (m) => toast(m), dry, mode: () => mode, setMode: (m) => setMode(m), move: MOVE, render: () => refresh() });      // the DM's legendary window (legendary.js)
// The cards that come after a fight: the party has fallen (defeat.js). Drawn from the state once the beats that led to it have played.
const DF = initDefeat({ state: () => S, isDM, solo: () => !!T?.solo, info: () => T?.undoInfo ?? {}, rewind: (to) => T.rewind?.(to) });
const CC = initConclusion({ act, state: () => S, isDM, userId: () => T?.you?.userId ?? null, owns: (e) => !isDM() && ownerOf(S, e) === T?.you?.userId, solo: () => !!T?.solo, code: () => T?.you?.code ?? 'solo', prefs, levelUp: (id) => QE.levelUp(id) });
// Decision 2 (one overlay at a time): a card (rewards, defeat) folds the menu as a prompt does, once, as it comes, and the menu does not come back by itself.
// The cards show and hide themselves (a chip, a button of the DM's tools, a sync), so what is watched is the page: the class each puts on the body.
{ let up = false;
  new MutationObserver(() => {
    const now = document.body.classList.contains('df-open') || document.body.classList.contains('cc-open');
    if (now && !up) D.fold();
    up = now;
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] }); }
function syncCards() {
  const calm = !TL.busy();
  DF.sync(S, { calm }); CC.sync(S, { calm }); LC.sync();
  $('log-rewards').hidden = !CC.reopenable(S);
}
// Class features that need a choice first (classes.js): Divine Spark's mode, a Wild Shape form, Metamagic...
// #2198: the forms each character has taken at this table, kept on this device, so the Wild Shape card opens on them.
const formsKey = (id) => `hextable.forms.${T?.you?.code ?? 'solo'}.${id}`;
const CLS = initClasses({ act, state: () => S, mine, isDM, toast, formsUsed: (id) => prefs.get(formsKey(id)),
  arm: (m) => setMode({ kind: 'feature', ...m }),
  armAttack: (m) => setMode({ kind: 'attack', ...m }),
  castSpell: (e, id) => { const sp = SPELLS[id]; if (isSummon(id)) { foldMenu(); CP.openChooser(e, id); } else if (castsUnaimed(sp)) selfCast(e, id); else setMode({ kind: 'spell', id, aim: null, keep: !!sp.area, picked: [] }); } });

// The action panel (actionpanel.js): the card's head and status, the filters, and the one list with a row for everything a creature can do.
$('c-level').addEventListener('click', (ev) => { if (ev.target.closest('[data-respell]')) return openSpells(); const b = ev.target.closest('[data-levelup]'); if (b && !b.disabled) QE.levelUp(b.dataset.levelup); });
// The Items tab arms a spell from an item that is aimed (a Light with an object in reach is one: `needsAim` in actionpanel.js `itemRows`, #1562); the hint bar asks where it shines as it does for the spell itself.
const armItem = (e, r, level, armed) => { const sp = SPELLS[r.spell]; setMode(armed ? MOVE : { kind: 'spell', id: r.spell, item: { key: r.send.item, which: r.send.which, base: r.level, ...(level ? { level } : {}) }, aim: null, keep: !!sp.area, picked: [] }); };
// The characters this person plays, for the symbols at the top of the sheet (menu.md, Decision 2; M3): the rows the menu's list has (`#party .pr`, drawn just before the panel), so the two never differ.
const sheetChars = () => [...$('party').querySelectorAll('.pr[data-id]')].filter((b) => !b.querySelector('.pr-pre')).map((b) => ({ id: b.dataset.id, name: b.querySelector('strong')?.textContent ?? '', sel: b.classList.contains('sel'), now: b.classList.contains('now'), sig: b.querySelector('.pr-sig')?.outerHTML ?? '' }));
const AP = initActionPanel({ userId: () => T?.you?.userId ?? null, chars: sheetChars, pickChar: (id) => pickChar(id), comp: CP, dry, canDry: () => isDM() || T.solo, prefs, choices: () => choicesNow, choose: chooseOption, state: () => S, isDM, mine, act, toast, skipping, setMode, move: MOVE, render: () => refresh(), selected: () => selId,
  castSpell: startSpell, again: startAgain, openSheet: () => { D.open('sheet'); AP.openGroup('sheet'); showSkills(null, $('sheet-body')); }, lead: (e) => lead(e), formation: (e) => formationFor(e), walkUse: (e, w) => UC.go(e, w.object, w.verb), shortRest: () => $('dm-short-rest').click(), hpFraction, formLabel: (e) => (formOf(e) ? formName(e) : ''),
  budget: (e) => ({ ...S.encounter.budget, attacksLeft: attacksLeft(S.encounter.budget) }),
  openFeature: (e, id, o) => { foldMenu(); CLS.openFeature(e, id, o); }, openAttack: (e, id) => { foldMenu(); CLS.openAttack(e, id); }, metamagic: (e) => CLS.buttons(e).find((b) => b.feature === 'metamagic') ?? null, flyInfo: (e) => { const st = flyState(S, e, shownName(S, e)); if (!st.has) return null; const row = flyRow(e); if (!columned(S, e)) return { has: true, why: st.why, aloft: false }; const H = flyH(e); return { has: true, verb: st.verb, names: Object.fromEntries(H.heights.filter((r) => r.water || r.surface).map((r) => [r.ft, rowName(H, r)])), why: st.why || (H.can ? '' : 'No movement left.'), words: row ? stateLine(H, H.heights.find((r) => r.here) ?? row) : '', aloft: true, alt: row?.ft ?? H.here, up: row ? stepRow(H, row, 1)?.ft ?? null : null, down: row ? stepRow(H, row, -1)?.ft ?? null : null }; },
  armItem,
  fly: (e, delta) => { const row = flyRow(e), next = row ? stepRow(flyH(e), row, Math.sign(delta)) : null; if (next) flyPick = makePick(S, e, next.z); refresh(); },
  flyOpen: (e, armed, list) => flyOpen(e, armed, list) });
// #1731: two search boxes that had no id: the DM's monster search (spawnfind.js) and the spell finder (actionpanel.js), reachable by a label or a script.
{ const q = document.querySelector('.spawn-find input.sf-q'), f = document.querySelector('input[data-find]'); if (q && !q.id) q.id = 'dm-monster-search'; if (f && !f.id) f.id = 'spell-search'; }
// #1735: a finder's results stay above a phone's keyboard (the DM's monster search, the spell finder, the Give panel's item search).
keepAboveKeyboard([['#dm-monster-search', '#dm-spawn'], ['#spell-search', '.ap-spellres'], ['#gv-q', '#gv-results'], ['#at-card input[data-in="foe"]', '#at-found']]);
// The formation popup (formation.js). #1828: Lead sends `partyFollow` with the shape last used at this table (the engine's own default the first time) and
// nothing opens; the shape is "Formation..." one tap on. Nothing waits for the table to answer, so a Lead that is dropped or refused leaves nothing behind.
const leadTable = () => T?.you?.code ?? 'solo';
const FM = initFormation({ state: () => S, act, isDM, mine, refresh: () => refresh(), remember: (shape) => rememberShape(prefs, leadTable(), shape) });
// #1811: a player's Lead asks the heroes they do not control; the page of whoever does shows one card, "Follow X?", for all of them (formation.js, #2083). With nobody fallen in, the formation popup is not waited for.
const ASKS = initLeadAsks({ state: () => S, act, isDM, mine, toast, skipping, name: (e) => shownName(S, e)});
const lead = (e) => act(leadAction(e.id, lastShape(prefs, leadTable())));
const formationFor = (e) => { foldMenu(); if (!FM.open(e.id)) toast(whyNoFormation(S, e, { dm: isDM(), mine: mine(e) }) || 'Nobody can be placed yet.'); };

// The DM's own models (docs/specs/model-packs.md, stages M2a and M3b). The device keeps the pack (IndexedDB); this page reads it only when the preference below says one is there
// (or the panel is open), so a game with no pack opens no database and fetches nothing. A solo game draws from it. At a hosted table:
//   the DM's browser keeps drawing from its own pack and sends the table its list and, after each update, the files the table lacks for the creatures in play (modelpanel.js `uploader`);
//   every other browser is sent its own sheet by the table (the `models` frame, `frame`) and fetches the files of it by HTTP with the token header (transport.js modelpackClient).
//   A DM at a hosted table with no pack on this device is given a sheet like anyone's. The player's page never holds the list.
const MODELS = (() => {
  let store = null, up = null, last = null, watcher = null, status = null, starting = null;
  const get = async () => (store ??= (await import('./modelstore.js')).modelStore());
  const hosted = () => !!T && !T.solo;
  const hostedDM = () => hosted() && isDM();
  const use = async () => { const st = await get(), m = await st.manifest(); await R.setModelPack(m ? m.manifest : null, m ? (sha) => st.file(sha) : null); return m ? m.manifest : null; };
  // The sheet the table gave this browser goes to the renderer, with the way to fetch a file of it. (A pack of the DM's own on this device is not replaced by a sheet: the renderer sees to it.)
  const apply = () => { const tr = T; if (hosted()) R.setModelSheet(last, (sha) => tr.modelpack.file(sha)); };
  const note = (st) => { status = st; try { watcher?.(st); } catch { /* the panel's own */ } };
  // The DM's list goes to the table and the files for the creatures in play follow.
  async function startHosted() {
    if (!hostedDM() || !(prefs.get('hextable.modelpack') || watcher)) return;
    const tr = T;
    const [m, pm, st] = await Promise.all([import('./shared/modelpack.js'), import('./modelpanel.js'), get()]);
    if (T !== tr || !hostedDM()) return;
    up?.stop();
    up = pm.uploader({
      client: tr.modelpack, store: { manifest: () => st.manifest(), file: (sha) => st.file(sha) }, hashOf: m.packHash, onChange: note,
      refs: (manifest, state) => { const sh = m.sheetOf(manifest, state, (tpl) => CONTENT.monsters[tpl]?.type); return new Set([...sh.models.map((x) => x.ref), ...sh.rigs]); },
    });
    await up.publish();
    up.sync(S);
  }
  const savedKey = () => (T?.you?.code ? `hextable.modelsaved.${T.you.code}` : null);
  const dropSaved = () => { const k = savedKey(); if (k) prefs.del(k); };
  const begin = () => { starting = startHosted().catch(() => {}).finally(() => { starting = null; }); return starting; };
  return {
    async load(file, opts) {
      const r = await (await get()).load(file, opts);
      if (r.ok) { dropSaved(); prefs.set('hextable.modelpack', r.hash); await use(); if (hostedDM()) await begin(); }
      return r;
    },
    async remove() {
      const ok = await (await get()).remove(); prefs.del('hextable.modelpack'); dropSaved(); await R.setModelPack(null, null);
      if (hostedDM()) { const sending = starting; up?.stop(); up = null; if (sending) await sending; await T.modelpack.remove(); }       // a list still on its way is waited for, so the DELETE is the last word
      return ok;
    },
    // The pack a saved table was played with, kept for that table on this device until a pack is loaded or Remove is pressed (the panel says it in words).
    saved: () => { const k = savedKey(); return k && isDM() ? prefs.get(k) : null; },
    keepSaved(code, rec) { if (code && rec && typeof rec === 'object') prefs.set(`hextable.modelsaved.${code}`, rec); },
    resume() { if (prefs.get('hextable.modelpack')) use().catch(() => {}); },
    // A hosted table has begun for this page: the DM draws from the pack on this device and sends it; everyone else is given a sheet by the table.
    hosted() {
      up?.stop(); up = null;
      if (isDM() && prefs.get('hextable.modelpack')) { use().catch(() => {}); begin(); }
      else { R.setModelPack(null, null); apply(); if (isDM() && watcher) begin(); }
    },
    frame(msg) { if (!hosted()) return; last = msg; apply(); },
    sync(state) { up?.sync(state); },
    retry() { up?.retry(); },
    watch(fn) { watcher = fn; if (status) fn(status); if (hostedDM() && !up && !starting) begin(); },
    // Another table, or none: nothing of this one is kept, and the models are put away (the pack stays on this device).
    away() { up?.stop(); up = null; last = null; status = null; R.setModelPack(null, null); R.setModelSheet(null, null); },
    report: async () => (await get()).report(),
    manifest: async () => (await get()).manifest(),
    use,
  };
})();

// The DM's model panel (modelpanel.js, stage M2b): under DM tools' Advanced row, fetched when that row is first opened.
let MP = null;
{ const host = $('dm-adv-body');       // the panel is under DM tools' Advanced row (#2143): fetched when that is first opened
  const open = async () => { if (MP || host.hidden) return; MP = (await import('./modelpanel.js')).initModelPanel({ mount: $('dm-models'), models: MODELS, solo: () => !!T?.solo, isDM }); };
  new MutationObserver(open).observe(host, { attributes: true, attributeFilter: ['hidden'] }); open(); }

// For the browser console, tests and future automation.
window.hextable = { R /* the smoke script's test surface: it may read the default renderer's insides; the app may not */, ui: UI /* the size of text and panels and the edge margin (uiscale.js), for the smoke pass */, models: MODELS /* load(zip bytes or Blob) -> the report; remove(); report(): the DM's model pack, for the smoke pass */, describe: (ev) => describe(ev)?.[0] ?? null /* the log's words for an event, for the smoke passes */, get home() { return turnHomeNow(); } /* where the die goes now: 'sheet' or 'arc' (#2020), for the smoke pass */, get packs() { return PK.peek(); }, get link() { return T?.link; }, get links() { return T?.links; }, dropSocket: () => T?.dropSocket?.(), drawer: D, ED, act: (action, byAI) => { settle(TL); return act(action, byAI); } /* programmatic: the beats finish first, then it is sent, never dropped (#705); the UI's own controls skip instead (renderer.md Decision 3) */, timeline: TL, pace, played, dice: DICE, thrown, get armed() { return armed; }, get waiting() { return DW.waiting; }, get assets() { return T?.assets; }, select: (id) => { select(id); refresh(); }, get state() { return S; }, get mode() { return mode; }, get keys() { return KB; } /* the keyboard walker, for the smoke pass */ };

// ---------- the splash ----------
// The page shows its name and a line at once (index.html, drawer.css); it goes when there is a table to look at or a lobby to
// choose from, and in any case after a few seconds (drawer.css also takes it away by itself if this script never runs).
const splashDone = () => { const sp = $('splash'); if (sp.hidden || sp.classList.contains('done')) return; sp.classList.add('done'); setTimeout(() => { sp.hidden = true; }, 300); };
new MutationObserver(() => { if (!$('lobby').hidden) splashDone(); }).observe($('lobby'), { attributes: true, attributeFilter: ['hidden'] });
setTimeout(splashDone, 10000);

// ---------- joining a table ----------
// While a host or join request is in flight, the buttons are off so a second tap can't send a second request.
const seatCodes = new Map(), seatNote = new Map();      // the DM's seat codes by player id, shown on this screen only (never saved, never sent on); cleared with the table
const lobbyBusy = (on) => { $('lobby-host').disabled = $('lobby-join').disabled = $('lobby-join-mine').disabled = on || SP.server() === 'down'; };
// Waiting to be let in: a card says so in place of the choices (and the join form among them); `lobbyWaiting(null)` gives them back. Its text sits beside #lobby-msg, which keeps saying it too.
const lobbyWaiting = (code) => { $('lobby-waiting').hidden = !code; $('start-choices').hidden = !!code; $('lobby-withdrawn').hidden = true; if (code) $('lobby-waiting-code').textContent = `Table ${code}`; stillWatch(code); if (code) RC.drawMine(); };
// #1889: a request to join, as asked (`waiting` once the server has answered that the DM must let this device in). The server withdraws it when the socket closes; showLobby then offers to ask again.
let asked = null, stillSince = null, stillTimer = 0;
// After a while "Waiting for the DM" adds a line saying where the DM looks. The clock runs from the first answer for this table (a reconnect that is still waiting does not start it again).
function stillWatch(code) {
  clearTimeout(stillTimer); stillTimer = 0;
  const line = $('lobby-waiting-still'); line.hidden = true; line.textContent = '';
  if (!code) { stillSince = null; homebrewSay(0); return; }
  if (stillSince?.code !== code) stillSince = { code, at: Date.now() };
  const after = stillAfter(location.search), say = () => { const t = stillLine(Date.now() - stillSince.at, after); line.textContent = t; line.hidden = !t; return !!t; };
  if (!say()) stillTimer = setTimeout(say, Math.max(0, after - (Date.now() - stillSince.at)));
}
// Under the code while waiting: that the table uses homebrew, as a count and no more (B15).
function homebrewSay(n) { const line = $('lobby-waiting-homebrew'), text = homebrewLine(n); line.textContent = text; line.hidden = !text; }
// The lobby after the server withdrew a request that was waiting: the code and the name are put back, and one button asks again.
function lobbyWithdrawn() {
  const w = asked?.waiting ? asked : null; if (!w) return;
  w.waiting = false; dropAsk();
  const words = withdrawnWords(w);
  $('lobby-withdrawn-title').textContent = words.title; $('lobby-withdrawn-who').textContent = words.who; $('lobby-withdrawn-note').textContent = words.note; $('lobby-ask-again').textContent = words.button;
  $('lobby-msg').textContent = ''; $('lobby-code').value = w.code; if (!$('lobby-name').value.trim()) $('lobby-name').value = w.name; saveFront();
  $('lobby-withdrawn').hidden = false; $('lobby-ask-again').focus?.({ preventScroll: true });
}
let pendingMap = null, pendingModule = null, moduleWait = null, coverTimer = 0;
// #2304: the pictures under a map of the DM's own are files of this device, so at a hosted table they are put up before the map is sent.
function sendPendingMap() {
  const a = pendingMap, t = T; pendingMap = null;
  if (t.solo || !a.map.levels.some((l) => l.image)) return void act(a);
  carryPictures(a.map, t.assets).then(({ map, lost }) => {
    if (T !== t) return;
    t.send({ ...a, map });
    if (lost) toast(`${lost === 1 ? 'A picture' : `${lost} pictures`} under your map could not be sent to the table, so the map was sent without.`, false, 12000);
  });
}
function start(transport, map = null) {
  pendingModule = null; pendingMap = map; asked = null; offerToSend = null; RC.reset();       // #1889: a request is one this start was made for (askToJoin, rejoinAtLoad and lobby-rejoin say so after it)
  soloGo++; endAsked = null; FS.fresh();       // #2112: whatever is started wins over an adventure still being fetched; #2109: a new game has had no question and no walk
  bannerKey = undefined; hpSeen = null; $('turn-banner').hidden = true; $('hp-note').hidden = true;      // a new table: its first turn seen is not news
  TL.skip();                    // what is still playing belongs to the old table
  T?.close?.();                 // only ever one connection to a table
  ED.stop();
  workshopUi(transport.saveKey === WORKSHOP_KEY);
  MODELS.away();       // models of the table left (a pack stays on this device)
  T = transport; S = null; DMN.fresh(); POP.reset(); seatCodes.clear(); seatNote.clear();
  seatBackAt.clear(); seatWas.clear(); dmBackAt = 0; AS.reset();       // #2031: a new table has no returns yet
  if (!T.solo) { soloClaim?.release(); soloClaim = null; }       // a table is not a solo save: let the claim go
  $('readonly-bar').hidden = $('readonly-frame').hidden = !T.readOnly; document.body.classList.toggle('readonly', !!T.readOnly);
  T.on.models = (msg) => MODELS.frame(msg);       // this member's own sheet of models, outside the updates (modelpack, Decision 4)
  T.on.modules = T.on.module = (msg) => ADV.feed(msg);       // the DM's copies of the modules, for the panel (adventurepanel.js)
  T.on.world = (msg) => { const w = isDM() ? worldWarningText(msg) : null; if (w) toast(w, false, 12000); };       // #974: the pack's warnings, once, to the DM that loaded it
  T.on.reconnected = () => { dmBackAt = Date.now(); AS.pause(); DW.shed(); NV.onReconnect(); tracker.render(); DI.reconnected(); };       // a table that comes back may have been redeployed meanwhile; the seats' reports held here are about the old connections (#2031)
  T.on.diceClock = (msg) => { DI.clock(msg); RP.clock(msg); };       // the time left for a question, for its card's countdown: dice (outside dice, stage O2) or a reaction and a choice after a roll (prompts.md, P3)
  T.on.older = (entries) => {      // T196: the solo timeline answered after the read's deadline
    olderTl = entries.slice();
    LV.seed(toLines(olderTl));
    QE.events(olderTl.filter((e) => SCORE_EVENTS.includes(e.type)));
  };
  T.on.note = (msg) => toast(msg, true, 4000);               // one quiet line (a claim of an old table that did not go through)
  T.on.saveError = (msg) => toast(msg, false, 12000);          // the browser would not keep the game (review R17)
  PK.attach(T);                 // the table's homebrew packs: kept while this table is open (packmanager.js)
  $('splash-text').textContent = T.solo ? 'Opening your game\u2026' : 'Connecting to the table\u2026';
  lobbyBusy(!T.solo);
  T.on.update = received;
  closeTray?.(); armed = null; DICE.skip();
  T.on.offerResult = (msg) => {
    RC.result(msg); if (S) refresh();
    if (bringSay && msg.status === 'waiting') { bringSay = false; toast(`${bringMore} was sent to the DM. The menu shows the offer until they answer.`, true, 6000); }
    if (bringMore && msg.status === 'dropped') toast('The DM allows one hero each.', false, 6000);       // only the rule going off drops the offer of a player who had a hero
    if (msg.status !== 'waiting') bringMore = null;
  };
  T.on.takeResult = (msg) => SO.result(msg);
  T.on.error = (msg, expired) => {
    if (!expired && T.you && RC.refused(msg)) return;       // a refused offer or answer is said where it was made (reviewchar.js)
    if ((msg === QUESTION_ENGINE || msg === 'The table is waiting for dice to be rolled.') && askedWords()) msg = askedWords();       // #1784: the engine's words say a reaction is awaited; they do not say it is the player's to answer
    // The engine refused a step the monster AI chose: end its turn rather than ask again.
    flick = null; refreshAsk = null; WAYS_SENT.refused();
    if (moduleWait) moduleWait.done({ ok: false, why: String(msg).replace(/\.?$/, '') });       // #2019: the table refused the module's Begin
    if (!T.you) pendingModule = null;
    if (confirming) { confirming = 0; aimRefusal = String(msg).replace(/\.?$/, '.'); if (S) refresh(); }       // #750: a refused confirm changes nothing: the choices stay, with the reason
    if (aiSent && S && current(S) === aiSent && !expired) { const id = aiSent; aiSent = null; act({ type: 'endTurn', actor: id }); }
    if (TC.refused() && S && isDM()) renderDM();       // #2016: the desk's own controls go back to the table's values too
    WT.refused(msg); OS.refused(msg); KB.refused(); CLS.refused(msg); DF.refused(msg); CC.refused(msg); SC.refused(); RP.refused(msg); DI.refused(msg); QE.refused(msg); UC.refused();
    if (!T.solo && !T.you && !expired) {                // refused before a seat: nothing is open, so the lobby is as it was (a desk's refusals come this way)
      T.close(); lobbyBusy(false); if (deskRefusal(msg) === 'forget') deskKey.clear();
      showLobby(msg); checkServer(); return;       // #2146: a server that has stopped since the page loaded is said, with Try again
    }
    if (expired) { if (rejoinedLast) forgetLastSession(); rejoinedLast = false; TL.skip(); S = null; POP.leave(); PK.clear(); HB.clear(); RC.reset(); lobbyBusy(false); showLobby(msg); if (seatGone(msg)) lobbyWithdrawn(); else { asked = null; dropAsk(); } }
    else if (/arena is locked/i.test(msg)) {       // the fight's rule, said in words, and the edge nearest the tap lights up (three-build.js, arenaFlashCells)
      toast(`${msg} Nobody leaves the lit area of the fight before then.`);
      if (lastMove && Date.now() - lastMove.at < 4000) window.dispatchEvent(new CustomEvent('hextable-arena-flash', { detail: lastMove.hex }));
    } else if (/^Can't get there\.(?: (?:The .+|A door|A wall|A wall and a door) (?:is|are) in the way\.)?$/.test(msg) && lastMove && Date.now() - lastMove.at < 4000 && S?.entities[selId] && blockedWords(S.entities[selId], lastMove.hex)) {
      const e = S.entities[selId], bd = mine(e) ? blockedDoor(onLevelShown(S, e, lastMove.hex), e, lastMove.hex, (p) => R.screenOf(p)) : null;
      if (bd && UC.tap({ at: bd.at }, { hex: bd.hex }, null)) toast(bd.words, true, 2600);       // #2033: a door in the way is offered to open, there and then (the card walks to it first when it is out of reach), not told to be found in the Use list
      else toast(blockedWords(e, lastMove.hex));
    }       // #1221: a lowered portcullis or a closed door in the way is named, with what the hero may do about it
    else if (askedWords() && msg === askedWords()) { toast(msg, true, 2600); RP.refresh(); DI.refresh(); }       // #1784: a quiet line (the question's own card is the loud thing), and the question drawn if it was not yet
    else toast(sightSay(msg));       // #1900: a caster who cannot see the target is told what would do, from the player's own sheet and view
    walkRearm = null; lastMove = null; };       // #1856: a refused move puts the re-arming away at once
  T.on.lobby = (msg) => {
    for (const m of msg?.members ?? []) { if (seatWas.get(m.id) === false && m.online) seatBackAt.set(m.id, Date.now()); seatWas.set(m.id, m.online); }      // #2031: a seat's socket is back
    RC.lobby(); SO.lobby();
    if (S) refresh();
  };
  T.on.link = () => { DOT.render(); if (S) { showOffline(); D.paint(); } POP.ui(); };
  T.on.links = () => { if (S) { tracker.render(); DOT.render(); WAIT.refresh(); showTurn(); } POP.ui(); };
  DOT.render();
  T.on.undoable = () => { if (S) { showUndo(); syncCards(); } };
  T.on.history = (msg) => {
    if (!S) return;
    if (msg.types?.includes('scoresRolled')) { QE.events(msg.entries); QE.scoresChecked(); return; }      // the build sheet's own question: nothing else is in it
    if (msg.recent) QE.events(msg.entries.filter((e) => SCORE_EVENTS.includes(e.type)));
    if (msg.recent) hearFalls(fellHeard, S.map?.id, msg.entries);       // #2095: a fall seen before a reload still says how deep
    if (msg.recent) {             // what happened before we sat down, so the log has some context
      if (seeded) return;         // a reconnect sends it again; the log already has it
      seeded = true;
      LV.seed(toLines(msg.entries), true);
      T.history({ types: ['encounterStart', 'encounterEnd', 'conclusion'], limit: 200 });      // older fights, one collapsed entry each
    } else if (msg.fight !== undefined) {
      LV.record(msg.fight, toLines(msg.entries), msg.cut);      // one fight's blow-by-blow, asked for when it was opened
      return;
    } else if (msg.types?.includes('encounterEnd')) {
      LV.merge(toLines(msg.entries));
      return;
    } else {
      // An answer says which types it was asked for (older servers do not: those are chronicle requests).
      if (!msg.types || msg.types.includes('chronicle')) chron = msg.entries.filter((e) => e.type === 'chronicle');
      if (msg.types?.includes('say')) SC.history(msg.entries.filter((e) => e.type === 'say'));
    }
    refresh();
  };
  T.on.welcome = (you) => {
    SC.resync(); $('lobby').hidden = you.approved; if (you.approved) $('lobby-rejoining').hidden = true;
    $('lobby-code').value = ''; saveFront();                    // the code did its job
    if (you.approved) { asked = null; dropAsk(); } else { asked ??= { code: you.code, name: you.name }; asked.waiting = true; const s = savedSession(); if (s) keepAsk({ code: s.code, token: s.token, name: asked.name }); }       // #1889: noted for a reload (startflow.js keepAsk)
    if (!you.approved) { $('lobby-remember').hidden = true; lobbyAt(['Join a table', `Table ${you.code}`, 'Waiting for the DM'], leaveWaiting); $('lobby-msg').textContent = `Table ${you.code}: waiting for the DM to let you in…`; lobbyWaiting(you.code); homebrewSay(you.packCount); }
    if (offerToSend) { const file = offerToSend; offerToSend = null; RC.send(file); }       // Join with a character: it goes as soon as there is a seat
  };
  T.on.packCount = (n) => { if (!$('lobby-waiting').hidden) homebrewSay(n); };
  FB.attach(T);                 // feedback.js notes the actions sent and the answers (nothing else is read from the transport)
  T.start();
}
// The lobby says what this device holds: a remembered table (Rejoin or Forget) and a saved solo game (Continue or New game).
// A table belongs to the window that joined it (#625): this window's own seat, or, for a window with none, the one the device used last, offered as a suggestion.
function showLobby(msg = '') {
  HC.reset();
  const own = savedSession(), last = own ? null : lastSession(), sess = own ?? last, solo = hasSoloGame(windowSoloKey());
  $('mill-play').hidden = !millAt();
  $('lobby-rejoining').hidden = true; lobbyWaiting(null);
  wasOffline = false; document.body.classList.remove('offline'); $('offline-bar').hidden = true; $('offline-why').hidden = true;       // #2106: no table behind the lobby, so its lost-link bar goes too
  $('lobby-remember').hidden = !sess;
  $('lobby-else').hidden = !last;
  if (own) { $('lobby-table').textContent = `This window remembers table ${own.code}.`; $('lobby-rejoin').textContent = 'Rejoin'; }
  else if (last) { $('lobby-table').textContent = `This window has no seat yet. This device last sat at table ${last.code}${last.name ? ` as ${last.name}` : ''}.`; $('lobby-rejoin').textContent = `Rejoin ${last.code}${last.name ? ` as ${last.name}` : ''}`; }
  $('lobby-new').hidden = !solo;
  $('lobby-msg').textContent = msg;
  $('lobby-card').classList.remove('invited');       // #2118: openInvite says so again
  TC.refreshOwn(); $('start-map-where').hidden = true;       // #2304: before SP.refresh says which map is chosen
  syncWhere(); syncStartOver(); syncHost(); SP.refresh(solo, msg);
  workshopUi(false); mapStep(false);
  $('lobby').hidden = false;
  showDesk(); { const bad = /seat code/i.test(msg); $('seat-msg').textContent = bad ? seatSays(msg) : ''; if (bad) { $('seat-form').hidden = false; $('seat-open').setAttribute('aria-expanded', 'true'); } }
  if (sess) $('lobby-rejoin').focus?.({ preventScroll: true }); else SP.focus();
}
// ---------- My tables (docs/specs/dm-desks.md, step 3) ----------
// A browser that holds a desk key lists the desk's tables on the start screen; a row opens that table in THIS window (per-window seats stay).
// A server with no desks, or no key held, leaves the start screen as it was. The key itself is never shown: only table names and codes are.
let deskServer = false, deskAsk = 0;
function showDesk() {
  const box = $('lobby-desk');
  $('lobby-pair').hidden = !deskServer || deskKey.has();                 // a browser with no key can be given one by a code from another device
  if (!deskServer || !deskKey.has()) { box.hidden = true; hidePairing(); showRescue(); return; }
  $('lobby-rescue').hidden = true;
  const n = ++deskAsk;
  askDesk().then(({ tables }) => {
    if (n !== deskAsk) return;
    const rows = deskRows(tables), list = $('lobby-desk-list');
    list.textContent = '';
    for (const r of rows) {
      const li = document.createElement('li'), b = document.createElement('button'), name = document.createElement('span'), when = document.createElement('span');
      b.type = 'button'; b.className = 'desk-row'; b.dataset.code = r.code; b.setAttribute('aria-label', `Open ${r.text}`);
      name.className = 'desk-name'; name.textContent = r.label; when.className = r.live ? 'desk-when live' : 'desk-when'; when.textContent = r.when;
      b.append(name, when); li.append(b); list.append(li);
    }
    $('lobby-desk-note').textContent = deskNote(rows); box.hidden = false;
  }, (e) => {
    if (n !== deskAsk) return;
    const how = deskRefusal(e.said);
    if (how === 'forget') { deskKey.clear(); box.hidden = true; hidePairing(); $('lobby-pair').hidden = false; showRescue(); return; }      // a key the server no longer knows: this device can be added again by a code
    if (how === 'silent' || !e.error) { box.hidden = true; return; }
    $('lobby-desk-list').textContent = ''; $('lobby-desk-note').textContent = e.error; box.hidden = false;
  });
}
$('lobby-desk-list').onclick = (ev) => {
  const b = ev.target.closest('button.desk-row'); if (!b || $('lobby-host').disabled) return;
  const code = b.dataset.code; $('lobby-msg').textContent = '';
  lobbyAt(['My tables', `Table ${code}`, 'Connecting'], leaveWaiting); start(serverTransport(openMessage(code)));
};
// The localhost rescue panel: only where the server answers that this connection is local (it asks once per start screen, and only where no key is held).
let rescueAsk = 0;
function showRescue() {
  const box = $('lobby-rescue'), n = ++rescueAsk; box.hidden = true;
  if (!deskServer || deskKey.has()) return;
  rescueOpen().then((open) => {
    if (n !== rescueAsk || !open) return;
    return rescueDesks().then((desks) => {
      if (n !== rescueAsk) return;
      const list = $('rescue-list'); list.textContent = ''; $('rescue-msg').textContent = '';
      for (const r of rescueRows(desks)) { const li = document.createElement('li'), b = document.createElement('button'); b.type = 'button'; b.dataset.desk = r.desk; b.textContent = r.label; b.setAttribute('aria-label', `Sign this device in to ${r.text}`); li.append(b); list.append(li); }
      if (!list.children.length) $('rescue-msg').textContent = 'No desks on this server yet.';
      box.hidden = false;
    });
  }).catch(() => { /* the panel stays hidden */ });
}
$('rescue-list').onclick = (ev) => {
  const b = ev.target.closest('button[data-desk]'); if (!b || b.disabled) return;
  const all = [...$('rescue-list').querySelectorAll('button')]; all.forEach((x) => { x.disabled = true; }); $('rescue-msg').textContent = 'Signing in';
  rescueSignIn(b.dataset.desk, deviceLabel()).then(() => { $('rescue-msg').textContent = ''; $('lobby-msg').textContent = 'This device is added. Your tables are listed below.'; showDesk(); },
    (e) => { $('rescue-msg').textContent = e.error || deskSays(''); all.forEach((x) => { x.disabled = false; }); });
};
// ---------- Devices (dm-desks.md, step 4) ----------
// "Add a device" shows a 9-digit code on this signed-in device; "Use a code" on a new one takes it and keeps the key it is given (the transport keeps it;
// this page never sees it). "Devices" lists them, and "Sign out other devices" ends every other key. The code is shown only on the screen that asked.
let pairTimer = 0, signOutArmed = 0;
function hidePairing() { clearInterval(pairTimer); pairTimer = 0; $('desk-pairing').hidden = true; $('desk-code').textContent = ''; $('desk-devlist').hidden = true; $('desk-devices').setAttribute('aria-expanded', 'false'); $('desk-dev-msg').textContent = ''; }
const deskMsg = (text) => { $('desk-dev-msg').textContent = text; };
$('desk-add').onclick = () => {
  const b = $('desk-add'); if (b.disabled) return;
  b.disabled = true; deskMsg(''); $('desk-devlist').hidden = true; $('desk-devices').setAttribute('aria-expanded', 'false');
  askPair().then(({ code }) => {
    const since = Date.now();
    $('desk-code').textContent = pairCodeText(code); $('desk-code').setAttribute('aria-label', `Pairing code ${code.split('').join(' ')}`); $('desk-pairing').hidden = false;
    clearInterval(pairTimer);
    const tick = () => { const left = pairLeft(since); $('desk-code-left').textContent = left ? `Good for ${left} more.` : 'That code has expired. Choose Add a device for a new one.'; if (!left) { clearInterval(pairTimer); pairTimer = 0; $('desk-code').textContent = ''; } };
    tick(); pairTimer = setInterval(tick, 1000);
  }, (e) => { hidePairing(); deskMsg(e.error || deskSays('')); }).finally(() => { b.disabled = false; });
};
async function showDevices(keep = '') {
  disarmRemove();
  const list = $('desk-devices-list'); list.textContent = '';
  try {
    const { devices } = await askDevices(), rows = deviceRows(devices);
    for (const r of rows) {
      const li = document.createElement('li'), name = document.createElement('span'), when = document.createElement('span');
      name.className = 'dev-name'; name.textContent = r.current ? `${r.label} (this device)` : r.label; when.className = 'dev-when'; when.textContent = r.when;
      li.setAttribute('aria-label', r.text); li.append(name, when);
      if (r.removable) {
        const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'quiet dev-remove'; rm.textContent = 'Remove'; rm.dataset.device = r.id; rm.setAttribute('aria-label', `Remove ${r.label}`);
        li.append(rm);
      }
      list.append(li);
    }
    $('desk-signout').disabled = rows.filter((r) => !r.current).length === 0; deskMsg(devicesNote(rows.length, keep));
  } catch (e) { deskMsg(e.error || deskSays('')); }
}
$('desk-devices').onclick = () => {
  const open = $('desk-devlist').hidden; signOutArmed = 0; $('desk-signout').textContent = 'Sign out other devices';
  $('desk-devlist').hidden = !open; $('desk-devices').setAttribute('aria-expanded', String(open));
  if (open) { $('desk-pairing').hidden = true; showDevices(); } else deskMsg('');
};
// Remove one device: two taps, as sign-out has. The id is the list's own; the first tap arms that button (and disarms any other), the second sends.
let removeArmed = null;
const disarmRemove = () => { if (removeArmed) { clearTimeout(removeArmed.timer); removeArmed.b.textContent = 'Remove'; removeArmed = null; } };
$('desk-devices-list').onclick = (ev) => {
  const b = ev.target.closest('button.dev-remove'); if (!b || b.disabled) return;
  if (removeArmed?.b !== b) { disarmRemove(); b.textContent = 'Tap again to remove'; removeArmed = { b, timer: setTimeout(disarmRemove, 6000) }; return; }
  disarmRemove(); b.disabled = true;
  removeDevice(b.dataset.device).then(() => { deskMsg(REMOVED_NOTE); return showDevices(REMOVED_NOTE); }, (e) => { deskMsg(e.error || deskSays('')); b.disabled = false; });
};
$('desk-signout').onclick = () => {
  const b = $('desk-signout');
  if (!signOutArmed) { signOutArmed = setTimeout(() => { signOutArmed = 0; b.textContent = 'Sign out other devices'; }, 6000); b.textContent = 'Tap again to sign out the others'; return; }
  clearTimeout(signOutArmed); signOutArmed = 0; b.textContent = 'Sign out other devices'; b.disabled = true;
  signOutOthers().then(({ removed }) => { const said = removed ? `Signed out ${removed} other device${removed === 1 ? '' : 's'}. They need a new code to come back.` : 'There were no other devices.'; deskMsg(said); return showDevices(said); }, (e) => deskMsg(e.error || deskSays(''))).finally(() => { b.disabled = false; });
};
$('pair-open').onclick = () => { const open = $('pair-form').hidden; $('pair-form').hidden = !open; $('pair-open').setAttribute('aria-expanded', String(open)); if (open) $('pair-code').focus?.({ preventScroll: true }); };
$('pair-code').oninput = () => { const e = $('pair-code'), c = cleanPairCode(e.value); e.value = c.replace(/(\d{3})(?=\d)/g, '$1 '); };
$('pair-code').onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); $('pair-go').click(); } };      // the page's card is a form, so this is not one
$('pair-go').onclick = () => {
  const code = cleanPairCode($('pair-code').value), msg = $('pair-msg'), go = $('pair-go');
  if (code.length !== 9) { msg.textContent = 'Type the 9 digits shown on your other device.'; return; }
  go.disabled = true; msg.textContent = 'Checking';
  usePair(code, deviceLabel()).then(() => { $('pair-code').value = ''; msg.textContent = ''; $('pair-form').hidden = true; $('lobby-msg').textContent = 'This device is added. Your tables are listed below.'; showDesk(); },
    (e) => { msg.textContent = e.error || deskSays(''); }).finally(() => { go.disabled = false; });
};
$('seat-open').onclick = () => { const open = $('seat-form').hidden; $('seat-form').hidden = !open; $('seat-open').setAttribute('aria-expanded', String(open)); if (open) $('seat-code').focus?.({ preventScroll: true }); };
$('seat-code').oninput = () => { const e = $('seat-code'); e.value = seatCodeText(e.value); };
$('seat-code').onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); $('seat-go').click(); } };
// "I have a seat code": the table code above and the code the DM made. The server seats this window as the same player; the answer is a welcome as for a join.
$('seat-go').onclick = () => {
  const code = $('lobby-code').value.trim(), seat = cleanSeatCode($('seat-code').value), msg = $('seat-msg');
  if (!code) { msg.textContent = 'Type the table code your DM gave you, above.'; return; }
  if (seat.length !== 10) { msg.textContent = 'Type the 10 characters of the seat code.'; return; }
  msg.textContent = ''; $('seat-code').value = '';
  lobbyAt(['Join a table', `Table ${code.toUpperCase()}`, 'Taking your seat'], leaveWaiting); start(serverTransport({ t: 'reseat', code, reseat: seat }));
};
let rejoinedLast = false;         // the table being rejoined came from the device's suggestion, not this window's own seat
$('lobby-else').onclick = () => {
  const last = lastSession(); $('lobby-remember').hidden = true;
  if (last) $('lobby-code').value = last.code;
  $('lobby-msg').textContent = 'Enter your name and Join: the DM lets you in as a new seat.'; $('lobby-name').focus?.({ preventScroll: true });
};
// A reload rejoins by itself when this window has its OWN seat (#1164); the device's suggestion is only ever offered. "Back to the lobby" stops it and keeps the seat.
// #1889: a seat resumed that was waiting to be let in when the page went (it was noted, by token): if the server has withdrawn it, the lobby says so as it does for a page that stayed.
function askedBefore(sess) { const a = loadAsk(sess); asked = a ? { ...a, waiting: true } : null; }
function rejoinAtLoad(own) {
  rejoinedLast = false; showLobby(); $('lobby-remember').hidden = true; $('lobby-else').hidden = true; $('lobby-rejoining').hidden = false;
  $('lobby-rejoining-text').textContent = `Rejoining table ${own.code}\u2026`; $('lobby-msg').textContent = '';
  lobbyBusy(true); $('lobby-stop').focus?.({ preventScroll: true });
  start(serverTransport({ t: 'resume', code: own.code, token: own.token })); askedBefore(own);
}
$('lobby-stop').onclick = () => { MODELS.away(); T?.close?.(); T = null; S = null; PK.clear(); HB.clear(); TL.skip(); lobbyBusy(false); showLobby(); };
$('lobby-rejoin').onclick = () => { const own = savedSession(), sess = own ?? lastSession(); if (!sess) return showLobby(); rejoinedLast = !own; $('lobby-msg').textContent = `Rejoining table ${sess.code}\u2026`; start(serverTransport({ t: 'resume', code: sess.code, token: sess.token })); askedBefore(sess); };
$('lobby-forget').onclick = (ev) => twoTap(ev.currentTarget, 'Tap again to forget', '', () => { forgetTableForm((savedSession() ?? lastSession())?.code); if (savedSession()) forgetSession(); else forgetLastSession(); dropAsk(); showLobby('Table forgotten.'); });
// A new solo game starts with the party chosen in the lobby (mycharacters.js); one that cannot be played is said, and nothing starts.
const MC = initMyCharacters({ twoTap, toast, hostModule: (pick) => hostWithModule(pick) });
function newSolo(key = windowSoloKey()) {
  const { party, problems } = MC.party();
  if (!party) { SS.open('setup'); $('lobby-party').open = true; $('lobby-msg').textContent = `The party is not ready. ${problems[0]}`; return false; }
  $('lobby').hidden = true; start(localTransport({ grid: TC.lobbyGrid(), party, saveKey: key }), TC.lobbyChoice());
  return true;
}
// ---------- one writer to a solo save (#625; solowriter.js) ----------
// A window that plays a solo game holds it. A second window of this browser that asks for the same save is told, and may only look (read-only) or play on a copy.
let soloClaim = null;
async function soloGuard() {
  const key = windowSoloKey();
  if (soloClaim?.key === key) return key;
  soloClaim?.release(); soloClaim = null;
  const got = await claimWriter(key.slice('hextable.'.length));
  if (got.ok) { soloClaim = { ...got, key }; return key; }
  soloBusy(key); return null;
}
function soloBusy(key) {
  const box = $('solo-busy'); box.hidden = false;
  $('solo-busy-read').onclick = () => { box.hidden = true; $('lobby').hidden = true; start(localTransport({ saveKey: key, readOnly: true })); };
  $('solo-busy-copy').onclick = async () => {
    const copy = newCopyKey(), got = await claimWriter(copy.slice('hextable.'.length));
    if (!got.ok) { $('solo-busy-msg').textContent = 'That copy could not be made. Try again.'; return; }
    soloClaim?.release(); soloClaim = { ...got, key: copy }; setWindowSoloKey(copy); box.hidden = true; $('lobby').hidden = true;
    start(localTransport({ saveKey: copy, copyOf: key, grid: TC.lobbyGrid(), party: MC.party().party ?? undefined }));
  };
  $('solo-busy-close').onclick = () => { box.hidden = true; };
  $('solo-busy-read').focus?.({ preventScroll: true });
}
$('readonly-copy').onclick = () => soloBusy(windowSoloKey());
// ---------- Make a map with no game (start-page.md S3, Decision 3) ----------
// The workshop: the solo engine with a save of its own, so the saved solo game is never read or written. The choice is the editor's own `loadMap`, and the
// editor is started on it. One map at a time: a new one replaces it, asked with a second tap.
function workshopUi(on) { document.body.classList.toggle('workshop', on); $('workshop-bar').hidden = !on; }
function mapStep(open) {
  $('start-map-step').hidden = !open; $('start-map').setAttribute('aria-expanded', String(open)); $('map-msg').textContent = '';
  if (!open) return;
  $('map-continue').hidden = !hasSoloGame(WORKSHOP_KEY);
  $('map-stock').replaceChildren(...[...$('lobby-map').options].filter((o) => o.value && !o.value.startsWith('own')).map((o) => o.cloneNode(true)));
  $('start-map-h').focus();
}
async function workshop(map = null) {
  if (soloClaim?.key !== WORKSHOP_KEY) {
    soloClaim?.release(); soloClaim = null;
    const got = await claimWriter(WORKSHOP_KEY.slice('hextable.'.length));
    if (!got.ok) { $('map-msg').textContent = 'The map you are making is open in another window.'; return; }
    soloClaim = { ...got, key: WORKSHOP_KEY };
  }
  if (map) forgetSolo(WORKSHOP_KEY);
  $('lobby').hidden = true; start(localTransport({ saveKey: WORKSHOP_KEY, grid: map?.grid, heroless: true }), map && { type: 'loadMap', map });
}
function leaveWorkshop() {
  T?.flushSaves?.(); reallyLeave(); $('lobby-msg').textContent = '';
  const where = $('start-map-where'); where.textContent = ownMapKept(workshopMap()); where.hidden = !where.textContent;       // #2304: where the map can be used
  $('start-map').focus({ preventScroll: true }); where.scrollIntoView?.({ block: 'nearest' });
}
// #2304: a chosen map that cannot go is said, and nothing starts.
const mapRefused = (hosted) => { const why = TC.lobbyProblem(hosted, hosted ? undefined : MC.party().party?.length); if (why) $('lobby-msg').textContent = why; return !!why; };
// A new, opened or stock map takes the place of the one being made.
const newMapFrom = (btn, map) => (hasSoloGame(WORKSHOP_KEY) ? twoTap(btn, 'Tap again to replace your map', '', () => workshop(map)) : workshop(map));
ED.onDone = () => (T?.saveKey === WORKSHOP_KEY ? leaveWorkshop() : ED.stop());
$('workshop-back').onclick = leaveWorkshop;
$('start-map').onclick = () => mapStep($('start-map-step').hidden);
initMapMaker({ state: () => S, isDM, act: (a) => act(a), busy: () => skipping(), toast: (m, i) => toast(m, i), editor: ED, ask: mapLoadAsk, startGrid: () => TC.valleyGrid(), replaces: () => hasSoloGame(WORKSHOP_KEY), workshop });       // #2384
$('map-back').onclick = () => { mapStep(false); $('start-map').focus(); };
$('start-map-step').onkeydown = (ev) => { if (ev.key === 'Escape') $('map-back').click(); };
$('map-continue').onclick = () => workshop();
for (const g of ['square', 'hex']) $(`map-new-${g}`).onclick = (ev) => newMapFrom(ev.currentTarget, blankMap(g));
$('map-stock-go').onclick = (ev) => newMapFrom(ev.currentTarget, loadStock($('map-stock').value)?.map);
$('map-open').onclick = () => $('map-file').click();
$('map-file').onchange = async () => {
  const file = $('map-file').files?.[0]; $('map-file').value = '';
  if (!file) return;
  const { map, error } = await readMapFile(file);
  if (error) { $('map-msg').textContent = error; return; }
  newMapFrom($('map-open'), map);
};
$('lobby-new').onclick = (ev) => twoTap(ev.currentTarget, 'Tap again to erase the saved game', '', async () => { if (mapRefused(false)) return; const key = await soloGuard(); if (!key) return; if (!MC.party().party) return newSolo(key); forgetSolo(key); newSolo(key); });
const lobbyName = () => $('lobby-name').value.trim() || 'Adventurer';
$('lobby-host').onclick = () => { if (!SP.needName()) return; hostFresh = true; if (mapRefused(true)) return void (hostFresh = false); lobbyAt(['Host a table', 'Connecting'], leaveWaiting); start(serverTransport({ t: 'host', name: lobbyName(), grid: TC.lobbyGrid() }), TC.lobbyChoice()); };
// Host: what are you running? (#2019; startflow.js). The module's file was checked and reported by the same dialog Add a module uses (adventureimport.js, how: 'host') and is held as `pick`.
// The table is hosted as usual; when its first state arrives (and before the DM is shown it) the zip is sent by the route Add a module uses, the module's settings and Begin follow, and the
// splash is kept over the table until the party is on the module's map. The server stays the authority: a refusal leaves the table on the starter valley, with the reason said.
function hostWithModule(pick) {
  hostFresh = true; lobbyAt(['Host a table', 'Connecting'], leaveWaiting);
  start(serverTransport({ t: 'host', name: lobbyName(), grid: TC.lobbyGrid() }), null);
  pendingModule = pick;
  const was = T.on.welcome;
  T.on.welcome = (you) => { was?.(you); if (you.approved && pendingModule) coverTable(hostCoverLine(pendingModule.title)); };
}
function coverTable(text) {       // the splash again, over the table, in place of the lobby that has just gone
  const sp = $('splash'); sp.style.animation = 'none'; sp.hidden = false; sp.classList.remove('done'); $('splash-text').textContent = text;
  clearTimeout(coverTimer); coverTimer = setTimeout(() => { if (moduleWait) moduleWait.done({ ok: false, why: 'the table did not answer in time' }); else uncoverTable(); }, HOST_MS.cover);
}
function uncoverTable() { clearTimeout(coverTimer); splashDone(); }
async function runHostModule() {
  const pick = pendingModule; pendingModule = null;
  coverTable(hostCoverLine(pick.title));
  let out;
  try {
    const { answerOf } = await import('./adventureimport.js');
    out = await deliverHostModule(pick, {
      addModule: (body) => T.addModule(body), answer: answerOf, send: (a) => T.send(a),
      begun: (alias) => new Promise((resolve) => {
        const done = (r) => { clearTimeout(moduleWait?.timer); moduleWait = null; resolve(r); };
        moduleWait = { alias, done, timer: setTimeout(() => done({ ok: false, why: 'it took too long' }), HOST_MS.begin) };
        if (S?.campaign?.modules?.[alias]?.begun != null) done({ ok: true });
      }),
    });
  } catch (err) { out = { ok: false, text: `${pick.title} could not be hosted: ${String(err?.message ?? err).slice(0, 200)}` }; }
  moduleWait = null; uncoverTable();
  if (out.ok) { for (const a of pick.opening ?? []) T.send(a); if (pick.opening?.length) ADV.saidAloud(); keepHostLast(out.title); syncHost(); if (out.notes.length) toast(out.notes.map((n) => (/[.!?]$/.test(n) ? n : `${n}.`)).join(' '), true, 12000); }
  else toast(out.text, false, 15000);
}
// The Host choices lead with the module, always, as the filled button (#2039); once this device has hosted one the starter valley's button goes quiet. The valley and a saved table are still there, one tap each.
function syncHost() {
  const last = loadHostLast(), module = hostPrefers(last) === 'module';
  $('host-what').classList.toggle('module-first', module);
  $('host-module').classList.toggle('quiet', !module); $('lobby-host').classList.toggle('quiet', module && !!last);
  $('host-module-last').textContent = hostLastLine(last); $('host-module-last').hidden = !last;
}
// Open a saved table (#1818): the file goes to the server, which makes a NEW table of it; this window is then seated as its DM. `savedWhere` says which line shows the progress.
let savedWhere = 'lobby', savedBusy = false;
const savedSay = (text) => { if (savedWhere === 'dm') $('dm-open-msg').textContent = text; else $('lobby-msg').textContent = text; };
$('lobby-open').onclick = () => { savedWhere = 'lobby'; $('open-file').value = ''; $('open-file').click(); };
$('dm-open').onclick = () => { savedWhere = 'dm'; $('open-file').value = ''; $('open-file').click(); };
$('open-file').onchange = async () => {
  const file = $('open-file').files?.[0]; $('open-file').value = '';
  if (savedBusy) return;
  const problem = savedFileProblem(file); if (problem) return savedSay(problem);
  savedBusy = true; $('lobby-open').disabled = $('dm-open').disabled = true; savedSay(savedProgress(null));
  const res = await openSavedTable(file, { name: lobbyName(), onProgress: (p) => savedSay(savedProgress(p)) });
  savedBusy = false; $('lobby-open').disabled = $('dm-open').disabled = false;
  if (res.status !== 201) return savedSay(savedRefusal(res));
  savedSay(''); hostFresh = true; $('lobby').hidden = true;
  start(serverTransport({ t: 'resume', code: res.body.code, token: res.body.token }));
  MODELS.keepSaved(res.body.code, res.body.modelPack);
  const was = T.on.welcome; T.on.welcome = (you) => { was?.(you); toast(savedNotes(res.body).join(' '), true, 15000); };
};
// #2112: the example adventure, in one tap. Solo it replaces the saved game (asked with a second tap, as New game is); hosted it goes the way a chosen module's file goes. The buttons show only in a build that has it.
// `soloGo` counts the games and tables started (`start`): a Join, a Host or another solo game chosen while the adventure is still on its way wins, and what was on its way is dropped (`still` says whether it is wanted).
let millBusy = false;
async function millGo(go) {
  if (millBusy) return;
  const turn = soloGo, still = () => turn === soloGo, say = (text) => { if (still()) { $('lobby-msg').textContent = text; if (text && $('lobby').hidden) toast(text); } };       // asked for from inside a game ("Play it again"), it is told there
  millBusy = true; $('lobby-mill').disabled = $('lobby-try').disabled = $('host-mill').disabled = true; say('Opening The Flooded Mill\u2026');
  try { await go(still); say(''); } catch (err) { say(String(err?.message ?? err)); }
  millBusy = false; $('lobby-mill').disabled = $('lobby-try').disabled = $('host-mill').disabled = false;
}
const playMill = () => millGo(async (still) => { const key = await soloGuard(); if (!key || !still()) return; if (!(await soloMill({ still })) || !still()) return; $('lobby').hidden = true; start(localTransport({ saveKey: key })); });
const tapMill = (ev) => (hasSoloGame(windowSoloKey()) ? twoTap(ev.currentTarget, 'Tap again to replace the saved game', '', playMill) : playMill());
$('lobby-mill').onclick = tapMill;
$('lobby-try').onclick = (ev) => (millAt() ? tapMill(ev) : $('lobby-solo').click());       // #2118: the front page's one tap; a build without the mill starts (or goes on with) an ordinary solo game
$('host-mill').onclick = () => millGo(async (still) => { const pick = await hostMill(); if (still()) hostWithModule(pick); });
$('host-opt-mill').hidden = !millAt();       // Play's own is shown by showLobby
function askToJoin(code, name) { $('lobby-withdrawn').hidden = true; lobbyAt(['Join a table', `Table ${code.toUpperCase()}`, 'Connecting'], leaveWaiting); start(serverTransport({ t: 'join', code, name })); asked = { code: code.toUpperCase(), name }; }
$('lobby-ask-again').onclick = () => { const m = askAgain(asked); if (m && !$('lobby-join').disabled) askToJoin(m.code, m.name); };
$('lobby-join').onclick = (ev) => {
  const code = $('lobby-code').value.trim(); if (!code) return void (SP.placeMsg(true), $('lobby-msg').textContent = 'Enter the table code your DM gave you.');
  if (!SP.needName()) return;
  const held = heldSeat(savedSession(), lastSession(), code);       // #2109: joining replaces a seat this window holds at another table, or the one this device's DM comes back by: said, and asked with a second tap
  if (!held) { disarm(ev.currentTarget); return askToJoin(code, lobbyName()); }
  $('lobby-msg').textContent = heldWords(held); twoTap(ev.currentTarget, 'Tap again to join', '', () => askToJoin($('lobby-code').value.trim(), lobbyName()));
};
// Join with a character from this device (portable characters, P8): the same join, and the character chosen first is offered to the DM once seated.
let offerToSend = null;
const joinWith = (code) => RC.pick((file) => { askToJoin(code, lobbyName()); offerToSend = file; });
$('lobby-join-mine').onclick = (ev) => {
  const code = $('lobby-code').value.trim(); if (!code) return void (SP.placeMsg(true), $('lobby-msg').textContent = 'Enter the table code your DM gave you.');
  if (!SP.needName()) return;
  const held = heldSeat(savedSession(), lastSession(), code);
  if (!held) { disarm(ev.currentTarget); return joinWith(code); }
  $('lobby-msg').textContent = heldWords(held); twoTap(ev.currentTarget, 'Tap again to join', '', () => joinWith($('lobby-code').value.trim()));
};
$('lobby-code').addEventListener('input', () => disarm($('lobby-join')));       // another code is another question
$('lobby-code').onkeydown = (ev) => { if (ev.key === 'Enter' && !ev.repeat) { ev.preventDefault(); $('lobby-join').click(); } };      // #2227: Enter joins; a held seat is asked about first, as with the button
$('lobby-solo').onclick = async () => { const key = await soloGuard(); if (!key) return; if (hasSoloGame(key)) { $('lobby').hidden = true; start(localTransport({ grid: TC.lobbyGrid(), saveKey: key })); } else if (!mapRefused(false)) newSolo(key); };       // Continue goes on with the saved game as it is: the starting map is a new game's (#2304)
// #2109: an invite link (hostcard.js) fills Join's box; the person still says who they are and presses Join, and the DM still lets them in. An address with no code we can read says so and fills nothing.
function openInvite({ code }) {
  const own = savedSession(), last = own ?? lastSession(), back = !!code && last?.code === code, held = code ? heldSeat(own, last, code) : null;
  showLobby(!code ? INVITE_BAD : back ? inviteBack(code) : `${inviteWords(code)}${held ? ` ${heldWords(held)}` : ''}`); SP.placeMsg(false);
  $('mill-play').hidden = true;       // they came to join: that is the first thing here (showLobby offers it again)
  $('lobby-card').classList.add('invited');       // #2118: no Try it now over Join, and Join is the gold button
  if (code) { $('lobby-code').value = code; saveFront(); }
  (back ? $('lobby-rejoin') : !code ? $('lobby-code') : $('lobby-name').value.trim() ? $('lobby-join') : $('lobby-name')).focus?.({ preventScroll: true });
}
$('lobby-card').onsubmit = (ev) => ev.preventDefault();

// ---------- the start flow says where you are, has a Back, and keeps what was filled in (issue #556; startflow.js) ----------
// The front page's title is "Start a game". Opening the solo party makes it "New solo game \u203a Party", with a Back to the front; a host or join
// that is connecting or waiting for the DM says so and its Back gives the request up. My characters and the build screen have their own bars.
let lobbyBack = null;
function lobbyAt(trail, back = null) {
  lobbyBack = back;
  $('lobby-where').textContent = trailTitle(trail);
  $('lobby-back').hidden = !back; $('lobby-intro').hidden = !!back;
}
const syncWhere = () => { const p = $('lobby-party'); if (p.open) lobbyAt([SOLO_ROOT, 'Party'], () => { p.open = false; $('lobby-party-sum').focus?.({ preventScroll: true }); }); else lobbyAt(['Start a game']); };
$('lobby-party').addEventListener('toggle', syncWhere);
// #2146: the start page (start.js; Host's options and the Map and party sheet in startscreen.js); the Solo party's "Manage my characters" is the Tools row.
const SS = initStartScreen();
const SP = initStartPage({ openDrawer: (tab, from) => D.open(tab, from), onRetry: () => checkServer() });
$('lobby-party-chars').onclick = () => $('lobby-mychars').click();
$('lobby-back').onclick = () => lobbyBack?.();
$('lobby-cancel').onclick = () => leaveWaiting();
// Backing out of a host or join that has not got in: the connection is closed, the lobby is back as it was, what was typed is still there.
function leaveWaiting() { asked = null; dropAsk(); pendingModule = null; T?.close?.(); S = null; lobbyBusy(false); showLobby('You went back. Nothing was started.'); }
// The draft: the name, code and map are saved as they are typed; the grid and the party already keep themselves (tablecontrols.js, mycharacters.js), so they are not copied here.
const frontNow = () => ({ name: $('lobby-name').value, code: $('lobby-code').value, map: $('lobby-map').value });
function saveFront() { saveDraft(keepFront(loadDraft(), frontNow())); syncStartOver(); }
function syncStartOver() {
  let party = false; try { party = localStorage.getItem(PARTY_KEY) != null; } catch { /* storage unavailable */ }
  $('lobby-draft').hidden = !(hasDraft(loadDraft()) || party);
}
{
  const d = loadDraft().front;
  $('lobby-name').value = d.name ?? rememberedName();
  if (d.code) $('lobby-code').value = d.code;
  if (d.map && [...$('lobby-map').options].some((o) => o.value === d.map)) { $('lobby-map').value = d.map; $('lobby-map').dispatchEvent(new Event('change')); }
}
$('lobby-card').addEventListener('input', saveFront);
$('lobby-card').addEventListener('change', saveFront);
$('lobby-startover').onclick = (ev) => twoTap(ev.currentTarget, 'Tap again to clear what you typed', '', () => {
  $('lobby-name').value = ''; keepName(''); $('lobby-code').value = ''; $('lobby-map').value = ''; $('lobby-map').dispatchEvent(new Event('change'));
  const sq = [...document.getElementsByName('lobby-grid')].find((x) => x.value === 'square'); if (sq) { sq.checked = true; sq.dispatchEvent(new Event('change')); }
  MC.resetParty(); saveDraft({ v: 1, front: {}, build: {} });
  $('lobby-msg').textContent = 'Cleared. Your saved characters are still in My characters.'; syncStartOver();
});

// #2146: with no table server (the GitHub Pages build) the page is still shown, and Play alone and the tools work; one that cannot be reached greys Join and Host, with Try again.
async function checkServer() {
  const state = await pingServer();
  deskServer = state === 'ok'; SP.setServer(state);
  return state;
}
(async () => {
  const state = await checkServer();
  if (state !== 'ok') return showLobby();
  const own = savedSession(), invite = inviteFrom(location.search);
  if (invite) history.replaceState(history.state, '', withoutInvite(location.href));       // #2109: an invite is asked once, not at every reload
  if (invite && (!own || own.code !== invite.code)) openInvite(invite); else if (own) rejoinAtLoad(own); else showLobby();
})();
