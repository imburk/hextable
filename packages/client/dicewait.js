// Updates that wait for the dice of this screen (#2029 items 7 and 12, the 20 Dec rehearsal). An update with dice is shown once its throw is done, and the ones behind it
// wait their turn, each for the beats before it. A tab that was away (hidden, where no frame is drawn so a throw never ends, or cut off from the table) came back to every
// throw it had missed, one after another, with an old bar saying "Your turn". `shed` gives them up: what waits is shown at once, in order, with no dice and no beats.
// Pure: no DOM, so it runs in Node under test.
//
//   const DW = createDiceWait({ idle: () => TL.whenIdle(), flush: () => TL.skip(), end: () => DICE.skip() });
//   DW.waiting          updates held back now
//   DW.add(roll, show)  `roll()` throws this update's dice (a promise; null when it has none), `show()` applies the update
//   DW.shed()           the tab is back, or the table is: nothing that was waiting is thrown or played
export function createDiceWait({ idle, flush, end }) {
  let waiting = 0, chain = Promise.resolve(), shed = 0;
  return {
    get waiting() { return waiting; },
    add(roll, show) {
      const at = shed;
      waiting++;
      chain = chain
        .then(() => (roll && at === shed ? idle().then(() => (at === shed ? roll() : null)) : null))
        .then(() => {
          waiting--;
          try { show(); if (at !== shed) flush(); } catch (e) { setTimeout(() => { throw e; }); }
        });
      return chain;
    },
    shed() { shed++; end(); flush(); },
  };
}

// The die was tapped for a spell (`confirming`) and the table has answered, but the throw is still to be shown: the aim is over, so its bar and the ringed die go now (item 12).
// Only a spell: an attack's aim is read again when the update is shown, to stay armed for the next swing (app.js `heldAim`).
export const aimSpent = (mode, confirming) => !!confirming && mode?.kind === 'spell';
