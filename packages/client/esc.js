// HTML escaping for text put into innerHTML or an attribute: & < > " ' (one helper for the whole client).
const MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const RE = /[&<>"']/g;
// null and undefined become ''; anything else is written as String() would.
export const esc = (s) => String(s ?? '').replace(RE, (c) => MAP[c]);
// For the call sites that always had `String(s)`: null prints as "null", undefined as "undefined" (kept as it was).
export const escStrict = (s) => String(s).replace(RE, (c) => MAP[c]);
