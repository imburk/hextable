// #1900: the buttons of the Wild Shape card. In a form, the card has two ways on: change the form, and leave it. Reached from the "End form" chip the player asked to leave, so "Leave the form" is the
// main (gold) button and "Change form" the plain one beside it; reached any other way (the Features row, the sheet's Use) the card is as it was: "Change form" main, "Leave the form" plain. Out of a form there is one button.
// Pure; the button objects are classes.js's own ({ label, primary, id, disabled, send }).
export function formButtons({ now, leave = false, off = false, change, leaveSend }) {
  if (!now) return [{ label: 'Take the form', primary: true, id: 'cp-use', disabled: off, send: change }];
  const go = { label: 'Change form', id: 'cp-use', disabled: off, send: change }, out = { label: 'Leave the form', id: 'cp-leave', send: leaveSend };
  return leave ? [{ ...out, primary: true }, go] : [{ ...go, primary: true }, out];
}
