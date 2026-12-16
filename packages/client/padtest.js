// The pad check page (pad.html, #1836): what a browser delivers from a controller, keys, a pointer and the machine itself.
// A classic script in plain syntax (var, function, no optional chaining): it must run in an older Chromium and must never throw.
// It loads no game code and sends nothing anywhere. A test that gets nothing says "nothing arrived"; nothing is assumed about a console.
(function () {
  'use strict';
  var NONE = 'nothing arrived';
  var STEP_SECONDS = 6;     // a guided step skips itself after this long
  var GRACE_MS = 500;       // after the first arrival, wait this long for the other sources of the same press (pad and key together)
  var DOWN_AT = 0;

  // ---------- small helpers (pure ones are exported for the Node test) ----------
  function str(v) { try { return String(v); } catch (e) { return '?'; } }
  function count(n) { return n > 0 ? String(n) : NONE; }
  function clip(s, n) { s = str(s); return s.length > n ? s.slice(0, n - 1) + '~' : s; }
  function secs(ms) { return (Math.round(ms / 100) / 10).toFixed(1) + ' s'; }
  function round2(x) { return Math.round(x * 100) / 100; }
  // One summary row per fact: [label, value]. The table and the text box are both made from these.
  function toText(rows, guide) {
    var out = [], i;
    for (i = 0; i < rows.length; i++) out.push(rows[i][0] + ': ' + rows[i][1]);
    if (guide && guide.length) { out.push('Guided list (run 1 | run 2):'); for (i = 0; i < guide.length; i++) out.push('  ' + guide[i][0] + ': ' + guide[i].slice(1).join(' | ')); }
    return out.join('\n');
  }
  var STEPS = [
    ['A', 'Press A', 'any'], ['B', 'Press B', 'any'], ['X', 'Press X', 'any'], ['Y', 'Press Y', 'any'],
    ['LB', 'Press the left bumper', 'any'], ['RB', 'Press the right bumper', 'any'],
    ['LT', 'Squeeze the left trigger', 'any'], ['RT', 'Squeeze the right trigger', 'any'],
    ['Up', 'Press D-pad up', 'any'], ['Down', 'Press D-pad down', 'any'], ['Left', 'Press D-pad left', 'any'], ['Right', 'Press D-pad right', 'any'],
    ['LStick', 'Push the left stick', 'move'], ['RStick', 'Push the right stick', 'move'],
    ['L3', 'Press the left stick in', 'any'], ['R3', 'Press the right stick in', 'any'],
    ['View', 'Press View (the two squares)', 'any'], ['Menu', 'Press Menu (the three lines)', 'any'],
    ['Drag', 'Hold the cursor button and drag across the box', 'drag'],
    ['Wheel', 'Turn the wheel over the box (or tilt a stick up and down there)', 'wheel'],
    ['Hold', 'Press and hold the cursor button in the box for 3 seconds', 'hold'],
    ['Focus', 'Move to another button in the Focus box with the D-pad or Tab, then press A or Enter on it', 'focus'],
    ['Text', 'Select the text field and type a letter, then Enter (skip it if you cannot)', 'text', 12, true],
    ['Number', 'Select the number field and type a digit (skip it if you cannot)', 'text', 12, true],
    ['Edge', 'Answer the border question in card 8 (skip it if you cannot)', 'answer', 12, true],
    ['Size', 'Press the smallest line of text you can read from the couch (skip it if you cannot)', 'answer', 12, true],
    ['Pad 2', 'Connect a second controller and press a button on it (skips itself)', 'pad2', 10, true]
  ];
  var ACCEPT = {
    any: ['padbtn', 'padaxis', 'key', 'down', 'pop'],
    move: ['padbtn', 'padaxis', 'key', 'move', 'wheel', 'down'],
    drag: ['drag'], wheel: ['wheel'], hold: ['hold'], focus: ['focusmove', 'keyclick'], text: ['input'], answer: ['answer'], pad2: ['pad2']
  };

  if (typeof window === 'undefined') return;
  window.padPure = { toText: toText, count: count, clip: clip, secs: secs, STEPS: STEPS, ACCEPT: ACCEPT, NONE: NONE };
  if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;

  var T0 = Date.now();
  function now() { return Date.now() - T0; }
  function $(id) { try { return document.getElementById(id); } catch (e) { return null; } }
  function setText(id, t) { var el = $(id); if (el && el.textContent !== t) el.textContent = t; }
  function on(target, type, fn, opt) { try { if (target && target.addEventListener) target.addEventListener(type, fn, opt); } catch (e) { /* not supported here */ } }
  function guard(fn) { return function () { try { return fn.apply(this, arguments); } catch (e) { S.errors.push(clip(e && e.message, 80)); } }; }
  function closest(el, sel) { try { return el && el.closest ? el.closest(sel) : null; } catch (e) { return null; } }

  var S = {
    errors: [],
    pads: { api: false, error: '', polls: 0, withPad: 0, connected: 0, disconnected: 0, btnChanges: 0, axisChanges: 0, last: '', count: 0, ids: {}, movesWithPad: 0, rest: {}, prevB: {}, prevA: {}, latch: {}, sig: '' },
    keys: { down: 0, up: 0, last: [], codes: {}, order: [] },
    ptr: { types: {}, moves: 0, downs: 0, ups: 0, cancels: 0, clicks: 0, dragMoves: 0, maxDrag: 0, wheel: 0, lastWheel: '', ctx: 0, held: 0, maxHold: 0, down: false, sx: 0, sy: 0, dragged: false, cursorMoves: 0, boxDrag: 0, boxDist: 0, boxMax: 0, holdFired: false },
    emu: { has: false, orig: null, first: '', gp: null, back: null },
    env: { gl2: NONE, renderer: '', maxTex: '', fullOk: '', fullTry: 'not tried', idb: 'testing', ls: '', file: 'not tried' },
    guide: { on: false, run: 0, wait: false, waitT0: 0, modes: ['', ''], i: -1, t0: 0, got: null, gotAt: 0, results: [[], []], done: false },
    nav: { loads: 0, leaves: 0, pops: 0, focusMoves: 0, keyClicks: 0, lastFocus: '', stored: 'no', lastPtr: 0, maxPads: 0 },
    txt: { focus: 0, input: 0, enter: 0, value: '', base: 0, minH: 0, resizes: 0, active: '' },
    fps: { text: 'not run yet', frames: 0, lost: 0 },
    ans: { edge: '', size: 0 },
    media: ''
  };

  // ---------- gamepads ----------
  function getPads() {
    var list = null, out = [], i;
    try {
      if (typeof navigator.getGamepads === 'function') { S.pads.api = true; list = navigator.getGamepads(); }
      else if (typeof navigator.webkitGetGamepads === 'function') { S.pads.api = true; list = navigator.webkitGetGamepads(); }
    } catch (e) { S.pads.error = clip(e && e.message, 80); }
    if (list) for (i = 0; i < list.length; i++) if (list[i]) out.push(list[i]);
    return out;
  }
  function pressed(b) { return typeof b === 'object' && b ? (b.pressed || b.value > 0.5) : !!b; }
  function pollPads() {
    var P = S.pads, pads = getPads(), sig = [], i, j;
    P.polls++;
    P.count = pads.length; if (pads.length > S.nav.maxPads) S.nav.maxPads = pads.length;
    if (pads.length) P.withPad++;
    for (i = 0; i < pads.length; i++) {
      var g = pads[i], key = 'p' + g.index, btns = g.buttons || [], axes = g.axes || [], head;
      P.ids[key] = clip(g.id, 70) + ' | mapping "' + str(g.mapping) + '" | index ' + str(g.index);
      head = '#' + g.index + ' ' + P.ids[key] + (g.connected === false ? ' | NOT connected' : '');
      var cells = [], pb = P.prevB[key], pa = P.prevA[key];
      if (!pb) { pb = P.prevB[key] = []; pa = P.prevA[key] = []; P.rest[key] = []; P.latch[key] = []; for (j = 0; j < axes.length; j++) P.rest[key][j] = axes[j]; }
      for (j = 0; j < btns.length && j < 32; j++) {
        var on1 = pressed(btns[j]), v = btns[j] && typeof btns[j] === 'object' ? btns[j].value : (on1 ? 1 : 0);
        if (pb[j] !== undefined && pb[j] !== on1) { P.btnChanges++; P.last = 'pad ' + g.index + ' button ' + j + (on1 ? ' down' : ' up'); if (on1) { arrive('padbtn', 'pad button ' + j); if (i > 0) arrive('pad2', 'second pad (#' + g.index + ') button ' + j); } }
        pb[j] = on1;
        cells.push((on1 ? '*' : '') + j + ':' + round2(v));
      }
      var acells = [];
      for (j = 0; j < axes.length && j < 12; j++) {
        var a = axes[j];
        if (pa[j] !== undefined && Math.abs(a - pa[j]) > 0.15) { P.axisChanges++; P.last = 'pad ' + g.index + ' axis ' + j + ' ' + round2(a); }
        pa[j] = a;
        var d = Math.abs(a - (P.rest[key][j] === undefined ? 0 : P.rest[key][j]));
        if (d > 0.5 && !P.latch[key][j]) { P.latch[key][j] = true; arrive('padaxis', 'pad axis ' + j + ' ' + round2(a)); }
        else if (d < 0.25) P.latch[key][j] = false;
        acells.push(j + ':' + round2(a));
      }
      sig.push(head + '\nB ' + cells.join(' ') + '\nA ' + acells.join(' '));
    }
    var s = sig.join('\n\n');
    if (s !== P.sig) { P.sig = s; drawPads(pads); }
    var st = !P.api ? 'Gamepad API: not present (' + NONE + ')'
      : P.error ? 'Gamepad API: error ' + P.error
      : 'Gamepad API present. Pads listed now: ' + pads.length + (P.withPad ? '' : ' (' + NONE + ')') + '. Button changes ' + count(P.btnChanges) + ', axis changes ' + count(P.axisChanges) + '. Connect events ' + count(P.connected) + '.';
    setText('p-state', st);
  }
  function drawPads(pads) {
    var box = $('p-list'), i, j;
    if (!box) return;
    while (box.firstChild) box.removeChild(box.firstChild);
    for (i = 0; i < pads.length && i < 4; i++) {
      var g = pads[i], head = document.createElement('div');
      head.className = 'padhead'; head.textContent = '#' + g.index + ' ' + clip(g.id, 90) + ' | mapping "' + str(g.mapping) + '"' + (g.connected === false ? ' | NOT connected' : '');
      box.appendChild(head);
      var bw = document.createElement('div'); bw.className = 'cells';
      for (j = 0; j < (g.buttons || []).length && j < 32; j++) {
        var b = g.buttons[j], c = document.createElement('span'), v = b && typeof b === 'object' ? b.value : (b ? 1 : 0);
        c.className = 'cell' + (pressed(b) ? ' on' : ''); c.textContent = 'B' + j + ' ' + round2(v); bw.appendChild(c);
      }
      box.appendChild(bw);
      var aw = document.createElement('div'); aw.className = 'cells';
      for (j = 0; j < (g.axes || []).length && j < 12; j++) {
        var c2 = document.createElement('span'); c2.className = 'cell'; c2.textContent = 'A' + j + ' ' + round2(g.axes[j]); aw.appendChild(c2);
      }
      box.appendChild(aw);
    }
  }

  // ---------- keys ----------
  function onKey(e) {
    var K = S.keys, down = e.type === 'keydown', label;
    if (down) K.down++; else K.up++;
    label = (down ? 'down ' : 'up   ') + 'key=' + str(e.key) + ' code=' + str(e.code) + (e.repeat ? ' repeat' : '') + ' @' + secs(now());
    K.last.unshift(label); if (K.last.length > 10) K.last.length = 10;
    var c = str(e.code || e.key);
    if (!K.codes[c]) { K.codes[c] = 0; K.order.push(c); }
    K.codes[c]++;
    if (down && e.key === 'Enter' && e.target && (e.target.id === 't-text' || e.target.id === 't-num')) S.txt.enter++;
    if (down && !e.repeat) arrive('key', 'key ' + str(e.key) + ' / ' + str(e.code));
    if (down && /^(Arrow|Page)|^ $/.test(str(e.key)) && !closest(e.target, 'textarea')) { try { e.preventDefault(); } catch (x) { /* ok */ } }
    drawKeys();
  }
  function drawKeys() {
    var K = S.keys;
    setText('k-state', 'Key downs ' + count(K.down) + ', ups ' + count(K.up) + '. Distinct codes: ' + (K.order.length ? K.order.slice(0, 14).join(' ') : NONE));
    var ol = $('k-list'), i;
    if (!ol) return;
    var want = K.last.join('\n');
    if (ol.getAttribute('data-sig') === want) return;
    ol.setAttribute('data-sig', want);
    while (ol.firstChild) ol.removeChild(ol.firstChild);
    for (i = 0; i < K.last.length; i++) { var li = document.createElement('li'); li.textContent = K.last[i]; ol.appendChild(li); }
  }

  // ---------- pointer ----------
  var box = null;
  function inBox(el) { return !!box && (el === box || (box.contains && box.contains(el))); }
  function ptype(e) { return str(e.pointerType || (e.type.indexOf('touch') === 0 ? 'touch' : 'mouse')); }
  function onDown(e) {
    var M = S.ptr, t = ptype(e); S.nav.lastPtr = now();
    M.types[t] = (M.types[t] || 0) + 1; M.downs++; M.down = true; M.dragged = false; M.holdFired = false;
    M.sx = e.clientX; M.sy = e.clientY; DOWN_AT = now(); M.held = 0; M.boxDrag = 0; M.boxDist = 0;
    if (inBox(e.target) && box) { box.className = 'held'; box.id = 'box'; }
    if (!closest(e.target, '.ui')) arrive('down', 'pointer down (' + t + ')');
    else S.guide.uiDown = true;
  }
  function onMove(e) {
    var M = S.ptr, t = ptype(e), held = e.buttons !== undefined ? e.buttons !== 0 : M.down;
    M.types[t] = M.types[t] || 0; M.moves++; M.cursorMoves++;
    if (S.pads.count) S.pads.movesWithPad++;
    if (M.down || held) {
      var d = Math.sqrt(Math.pow(e.clientX - M.sx, 2) + Math.pow(e.clientY - M.sy, 2));
      if (held) { M.dragMoves++; if (d > M.maxDrag) M.maxDrag = d; M.dragged = true; if (inBox(e.target)) { M.boxDrag++; M.boxDist = d; if (d > M.boxMax) M.boxMax = d; } }
      if (inBox(e.target) && M.boxDrag >= 3 && M.boxDist >= 80) arrive('drag', 'drag: ' + M.boxDrag + ' moves with button held, ' + Math.round(M.boxDist) + ' px');
    }
    arrive('move', 'pointer move (' + t + ')');
  }
  function onUp(e) {
    var M = S.ptr;
    if (e.type === 'pointercancel') M.cancels++; else M.ups++;
    if (M.down) { var h = now() - DOWN_AT; M.held = h; if (h > M.maxHold) M.maxHold = h; }
    M.down = false;
    if (box) box.className = '';
    S.guide.uiDown = false;
  }
  function onWheel(e) {
    var M = S.ptr;
    M.wheel++; M.lastWheel = 'deltaY ' + str(e.deltaY) + ' deltaX ' + str(e.deltaX) + ' mode ' + str(e.deltaMode);
    if (inBox(e.target)) { arrive('wheel', 'wheel ' + M.lastWheel); try { e.preventDefault(); } catch (x) { /* passive */ } }
    else arrive('wheel-any', 'wheel');
  }
  function onCtx(e) { S.ptr.ctx++; if (inBox(e.target)) { try { e.preventDefault(); } catch (x) { /* ok */ } } }
  function onClick(e) {
    S.ptr.clicks++;
    if (!closest(e.target, '.ui')) arrive('down', 'click');
    if (e.detail === 0 && e.target && e.target.tagName === 'BUTTON') { S.nav.keyClicks++; arrive('keyclick', 'press without pointer on ' + str(e.target.id)); }
  }
  function onFocus(e) {
    if (now() - S.nav.lastPtr > 400 && e.target && e.target.id) { S.nav.focusMoves++; S.nav.lastFocus = str(e.target.id); arrive('focusmove', 'focus moved to ' + S.nav.lastFocus); }
    var t = e.target;
    if (t && (t.id === 't-text' || t.id === 't-num')) { S.txt.focus++; S.txt.active = t.id; S.txt.base = window.innerHeight; S.txt.minH = window.innerHeight; }
  }
  function onBlur(e) { if (e.target && (e.target.id === 't-text' || e.target.id === 't-num')) S.txt.active = ''; }
  function onInput(e) { var t = e.target; if (t && (t.id === 't-text' || t.id === 't-num')) { S.txt.input++; S.txt.value = clip(t.value, 20); arrive('input', 'typed in ' + t.id); } }
  function onResize() {
    S.txt.resizes++;
    var h = window.visualViewport ? Math.min(window.visualViewport.height, window.innerHeight) : window.innerHeight;
    if (S.txt.active && h < S.txt.minH) S.txt.minH = h;
  }
  function drawPtr() {
    var M = S.ptr, types = [], k;
    for (k in M.types) if (Object.prototype.hasOwnProperty.call(M.types, k)) types.push(k + ' ' + M.types[k]);
    var holdNow = M.down ? ' | holding now ' + secs(now() - DOWN_AT) : '';
    if (M.down && !M.holdFired && inBox(box) && now() - DOWN_AT >= 3000) { M.holdFired = true; arrive('hold', 'held ' + secs(now() - DOWN_AT) + ' without cancel'); }
    setText('m-state', 'Moves ' + count(M.moves) + '. Downs ' + count(M.downs) + ', ups ' + count(M.ups) + ', cancels ' + M.cancels + ', clicks ' + count(M.clicks) + '. Types: ' + (types.length ? types.join(', ') : NONE) +
      '. Moves with a button held: ' + count(M.dragMoves) + (M.dragMoves ? ' (up to ' + Math.round(M.maxDrag) + ' px from the press)' : '') +
      '. Wheel ' + count(M.wheel) + (M.lastWheel ? ' (' + M.lastWheel + ')' : '') + '. Context menu ' + count(M.ctx) +
      '. Longest press ' + (M.maxHold ? secs(M.maxHold) : NONE) + holdNow + '.');
  }

  // ---------- gamepadInputEmulation ----------
  function emuRead() {
    var has = false, v = '';
    try { has = 'gamepadInputEmulation' in navigator; if (has) v = str(navigator.gamepadInputEmulation); } catch (e) { v = 'error: ' + clip(e && e.message, 60); }
    return { has: has, value: v };
  }
  function snap() { return { moves: S.ptr.moves, keys: S.keys.down, pad: S.pads.btnChanges + S.pads.axisChanges, polls: S.pads.withPad }; }
  function emuSet(slot, value) {
    var E = S.emu, before = emuRead(), err = '';
    if (!before.has) { E[slot] = { text: 'not present: nothing to set (' + NONE + ')' }; return; }
    try { navigator.gamepadInputEmulation = value; } catch (e) { err = ' error: ' + clip(e && e.message, 60); }
    var after = emuRead();
    E[slot] = { text: 'set "' + value + '": was "' + before.value + '", now "' + after.value + '"' + (before.value === after.value ? ' (unchanged)' : '') + err, at: snap() };
  }
  function emuLine(name, rec) {
    if (!rec) return name + ': not pressed yet.';
    if (!rec.at) return name + ': ' + rec.text + '.';
    var n = snap();
    return name + ': ' + rec.text + '. Since: cursor moves +' + (n.moves - rec.at.moves) + ', key downs +' + (n.keys - rec.at.keys) + ', pad changes +' + (n.pad - rec.at.pad) + '.';
  }
  function drawEmu() {
    var cur = emuRead();
    setText('e-state', cur.has ? 'Present. Value now: "' + cur.value + '". Value at load: "' + S.emu.first + '".' : 'Not present (' + NONE + ').');
    setText('e-log', emuLine('Set to gamepad', S.emu.gp) + ' ' + emuLine('Set back', S.emu.back));
  }

  // ---------- this browser ----------
  function probeEnv() {
    var V = S.env, gl = null, c, ext;
    try {
      c = document.createElement('canvas');
      gl = c.getContext('webgl2');
      if (gl) {
        V.gl2 = 'yes';
        ext = gl.getExtension('WEBGL_debug_renderer_info');
        V.renderer = clip(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER), 70);
        V.maxTex = str(gl.getParameter(gl.MAX_TEXTURE_SIZE));
        try { var lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext(); } catch (e2) { /* ok */ }
      } else V.gl2 = 'no (' + NONE + ')';
    } catch (e) { V.gl2 = 'error: ' + clip(e && e.message, 60); }
    try { V.fullOk = (document.fullscreenEnabled || document.webkitFullscreenEnabled) ? 'allowed' : 'not allowed'; if (document.fullscreenEnabled === undefined && document.webkitFullscreenEnabled === undefined) V.fullOk = 'not reported'; } catch (e3) { V.fullOk = 'error'; }
    try { localStorage.setItem('padtest', '1'); V.ls = localStorage.getItem('padtest') === '1' ? 'works' : 'wrote, read back differently'; localStorage.removeItem('padtest'); } catch (e4) { V.ls = 'refused: ' + clip(e4 && e4.name, 40); }
    try {
      if (!window.indexedDB) V.idb = 'not present';
      else {
        var done = false, req = indexedDB.open('padtest');
        setTimeout(function () { if (!done) { done = true; V.idb = 'no answer in 3 s (' + NONE + ')'; } }, 3000);
        req.onsuccess = function () { if (done) return; done = true; V.idb = 'works'; try { req.result.close(); indexedDB.deleteDatabase('padtest'); } catch (x) { /* ok */ } };
        req.onerror = function () { if (done) return; done = true; V.idb = 'refused: ' + clip(req.error && req.error.name, 40); };
      }
    } catch (e5) { V.idb = 'error: ' + clip(e5 && e5.message, 60); }
  }
  function mm(q) { try { return window.matchMedia && window.matchMedia(q).matches; } catch (e) { return false; } }
  function pick(name, vals) { var i; if (!window.matchMedia) return '?'; for (i = 0; i < vals.length; i++) if (mm('(' + name + ': ' + vals[i] + ')')) return vals[i]; return 'none matched'; }
  function mediaText() { return 'pointer ' + pick('pointer', ['fine', 'coarse', 'none']) + ', hover ' + pick('hover', ['hover', 'none']) + ', any-pointer ' + pick('any-pointer', ['fine', 'coarse', 'none']) + ', any-hover ' + pick('any-hover', ['hover', 'none']); }
  function viewport() {
    var dpr = window.devicePixelRatio, sc = window.screen || {};
    return 'viewport ' + window.innerWidth + 'x' + window.innerHeight + ', screen ' + sc.width + 'x' + sc.height + ' (avail ' + sc.availWidth + 'x' + sc.availHeight + '), pixel ratio ' + str(dpr);
  }
  function touchPoints() { try { return 'maxTouchPoints' in navigator ? str(navigator.maxTouchPoints) : 'not reported'; } catch (e) { return 'error'; } }
  function drawFocus() {
    var N = S.nav, X = S.txt;
    setText('f-state', 'Focus moved without pointer: ' + count(N.focusMoves) + (N.lastFocus ? ' (last ' + N.lastFocus + ')' : '') + '. Presses without pointer: ' + count(N.keyClicks) + '.');
    setText('f-text', 'Fields: focus ' + count(X.focus) + ', typed ' + count(X.input) + ', Enter ' + count(X.enter) + (X.focus ? ', page height lost while focused ' + (X.base - X.minH) + ' px of ' + X.base : '') + '.');
  }
  function drawEnv() {
    var V = S.env;
    setText('v-state', 'WebGL 2: ' + V.gl2 + (V.renderer ? ', ' + V.renderer + ', largest texture ' + V.maxTex : '') + '. ' + viewport() + '. Touch points ' + touchPoints() +
      '. Media: ' + S.media + '. Scene: ' + S.fps.text + '. Full screen: ' + V.fullOk + ', try: ' + V.fullTry + '. IndexedDB: ' + V.idb + '. Local storage: ' + V.ls + '. File chooser: ' + V.file + '.');
  }
  function tryFull() {
    var V = S.env, el = document.documentElement, p, done = false;
    V.fullTry = 'asked, waiting';
    function fin(t) { if (!done) { done = true; V.fullTry = t; } }
    setTimeout(function () { fin(NONE + ' in 2 s'); }, 2000);
    try {
      var fn = el.requestFullscreen || el.webkitRequestFullscreen;
      if (!fn) { fin('not present'); return; }
      p = fn.call(el);
      if (p && typeof p.then === 'function') p.then(function () { fin('worked'); }, function (e) { fin('refused: ' + clip(e && e.message, 50)); });
    } catch (e) { fin('refused: ' + clip(e && e.message, 50)); }
    on(document, 'fullscreenchange', function () { fin(document.fullscreenElement ? 'worked' : 'left'); });
    on(document, 'webkitfullscreenchange', function () { fin(document.webkitFullscreenElement ? 'worked' : 'left'); });
  }
  function tryFile() {
    var V = S.env, inp = $('v-input'), done = false;
    if (!inp) { V.file = 'no input on the page'; return; }
    V.file = 'asked, waiting';
    var t = setTimeout(function () { if (!done) V.file = NONE + ' in 6 s (no change, no cancel, no focus loss)'; }, 6000);
    function fin(s) { done = true; clearTimeout(t); V.file = s; }
    on(inp, 'change', function () { fin(inp.files && inp.files.length ? 'a file was chosen' : 'closed with no file'); }, { once: true });
    on(inp, 'cancel', function () { fin('chooser opened and was cancelled'); }, { once: true });
    on(window, 'blur', function () { if (!done) V.file = 'page lost focus (a chooser probably opened); waiting for a choice'; }, { once: true });
    try { inp.value = ''; inp.click(); } catch (e) { fin('refused: ' + clip(e && e.message, 50)); }
  }

  // ---------- guided list ----------
  // Run 1 is in the mode the visit opened in; the person then holds Menu to switch Edge's mode, and run 2 repeats the steps (the ones marked once are not asked again).
  var G = S.guide;
  function arrive(cat, desc) {
    if (!G.on || G.wait || G.i < 0 || G.i >= STEPS.length) return;
    var acc = ACCEPT[STEPS[G.i][2]], ok = false, i;
    for (i = 0; i < acc.length; i++) if (acc[i] === cat) ok = true;
    if (cat === 'wheel-any' && STEPS[G.i][2] === 'move') ok = true;
    if (!ok) return;
    if (G.uiDown && cat !== 'padbtn' && cat !== 'padaxis' && cat !== 'key') return;
    if (!G.got) { G.got = []; G.gotAt = now(); }
    if (G.got.length < 4 && G.got.join('|').indexOf(desc) < 0) G.got.push(desc);
  }
  function stepSecs(i) { return STEPS[i][3] || STEP_SECONDS; }
  function nextIdx(i) { i++; while (i < STEPS.length && G.run === 1 && STEPS[i][4]) i++; return i; }
  function modeNow() { var e = emuRead(); return (e.has ? 'emulation "' + e.value + '"' : 'no emulation property') + ', ' + getPads().length + ' pad(s) listed, cursor moves so far ' + S.ptr.cursorMoves; }
  function startRun(r) { G.on = true; G.run = r; G.wait = false; G.i = 0; G.t0 = now(); G.got = null; G.uiDown = false; G.done = false; G.modes[r] = modeNow(); if (r === 0) G.results = [[], []]; }
  function stepEnd(why) {
    if (!G.on || G.wait) return;
    G.results[G.run][G.i] = G.got ? G.got.join(' + ') : (why === 'skip' ? 'skipped by you' : NONE);
    G.got = null; G.i = nextIdx(G.i); G.t0 = now(); G.uiDown = false;
    if (G.i >= STEPS.length) {
      if (G.run === 0) { G.wait = true; G.waitT0 = now(); }
      else { G.on = false; G.done = true; showSummary(true); }
    }
    store();
  }
  function guideTick() {
    if (!G.on) { if (!G.startedOnce && now() > 20000) { G.startedOnce = true; startRun(0); } return; }
    var t = now();
    if (G.wait) { if (t - G.waitT0 > 20000) startRun(1); return; }
    if (G.got && t - G.gotAt > GRACE_MS) stepEnd('got');
    else if (!G.got && t - G.t0 > stepSecs(G.i) * 1000) stepEnd('time');
  }
  function resText(r) { return r === undefined ? '' : r; }
  function drawGuide() {
    var s = STEPS[G.i], i, ol = $('g-list');
    if (G.on && G.wait) { setText('g-now', 'Run 1 done. Now hold Menu to switch the mode. Run 2 starts in ' + Math.max(0, Math.ceil(20 - (now() - G.waitT0) / 1000)) + ' s, or press Skip.'); setText('g-left', ''); }
    else if (G.on && s) { setText('g-now', 'Run ' + (G.run + 1) + ' of 2, step ' + (G.i + 1) + ' of ' + STEPS.length + ': ' + s[1]); setText('g-left', G.got ? 'Got: ' + G.got.join(' + ') : Math.max(0, Math.ceil(stepSecs(G.i) - (now() - G.t0) / 1000)) + ' s left'); }
    else if (G.done) { setText('g-now', 'Guided list finished. Press Summary and photograph the TV.'); setText('g-left', ''); }
    else { setText('g-now', 'Press Start (or wait: it starts by itself). Every step skips itself.'); setText('g-left', startLeft()); }
    if (!ol) return;
    if (!ol.firstChild) for (i = 0; i < STEPS.length; i++) ol.appendChild(document.createElement('li'));
    for (i = 0; i < STEPS.length; i++) {
      var li = ol.childNodes[i], r0 = G.results[0][i], r1 = G.results[1][i], r = r1 !== undefined ? r1 : r0;
      var txt = STEPS[i][1] + (r0 !== undefined ? ' -> ' + r0 : '') + (r1 !== undefined ? ' | ' + r1 : '');
      var cls = r === undefined ? (G.on && !G.wait && i === G.i ? 'cur' : '') : (r === NONE || r === 'skipped by you' ? 'gone' : 'got');
      if (li.textContent !== txt) li.textContent = txt;
      if (li.className !== cls) li.className = cls;
    }
  }
  function startLeft() { return G.startedOnce || G.on ? '' : 'Starts by itself in ' + Math.max(0, Math.ceil(20 - now() / 1000)) + ' s.'; }
  function startGuide() { G.startedOnce = true; startRun(0); }
  function skipGuide() { if (!G.on) return; if (G.wait) { startRun(1); return; } G.got = null; stepEnd('skip'); }

  // ---------- what survives a reload (B may leave the page) ----------
  function store() {
    try {
      sessionStorage.setItem('padtest', JSON.stringify({ r: G.results, m: G.modes, d: G.done, a: S.ans, f: S.fps.text, pops: S.nav.pops, leaves: S.nav.leaves, loads: S.nav.loads, kc: S.nav.keyClicks, fm: S.nav.focusMoves }));
      S.nav.stored = 'works';
    } catch (e) { S.nav.stored = 'refused (' + NONE + ')'; }
  }
  function restore() {
    var j = null;
    try { j = JSON.parse(sessionStorage.getItem('padtest') || 'null'); S.nav.stored = 'works'; } catch (e) { S.nav.stored = 'refused (' + NONE + ')'; }
    if (j) {
      if (j.r && j.r.length === 2) G.results = j.r; if (j.m) G.modes = j.m; G.done = !!j.d; if (j.a) S.ans = j.a;
      if (j.f) S.fps.text = j.f + ' (before reload)'; S.nav.pops = j.pops || 0; S.nav.leaves = j.leaves || 0; S.nav.loads = j.loads || 0; S.nav.keyClicks = j.kc || 0; S.nav.focusMoves = j.fm || 0;
      if (G.done || G.results[0].length) G.startedOnce = true;
    }
    S.nav.loads++;
    try { history.pushState({ pad: 1 }, '', location.href); } catch (e2) { /* no history */ }
    on(window, 'popstate', function () { S.nav.pops++; try { history.pushState({ pad: 1 }, '', location.href); } catch (e3) { /* ok */ } arrive('pop', 'B went back, page stayed'); store(); });
    on(window, 'pagehide', function () { S.nav.leaves++; store(); });
  }

  // ---------- a small WebGL 2 scene for five seconds ----------
  var scene = null;
  function runScene() {
    var F = S.fps, c = $('v-canvas'), gl, t0, last, worst = 0, frames = 0, ended = false;
    if (F.running) return;
    try {
      if (!c) { F.text = 'no canvas'; return; }
      gl = c.getContext('webgl2');
      if (!gl) { F.text = 'no WebGL 2 (' + NONE + ')'; return; }
      if (!scene) {
        var vs = '#version 300 es\nuniform float t;out vec2 p;void main(){vec2 v=vec2(float(gl_VertexID&1),float(gl_VertexID>>1))*2.0-1.0;p=v+vec2(sin(t),cos(t))*0.3;gl_Position=vec4(v,0.0,1.0);}';
        var fs = '#version 300 es\nprecision highp float;in vec2 p;uniform float t;out vec4 o;void main(){float a=0.0;vec2 q=p;for(int i=0;i<24;i++){q=vec2(q.x*q.x-q.y*q.y,2.0*q.x*q.y)+vec2(0.3*sin(t),0.3);a+=exp(-length(q));}o=vec4(a*0.1,0.5+0.5*sin(t+p.x),0.5+0.5*cos(t+p.y),1.0);}';
        var pr = gl.createProgram(), sh, k, srcs = [vs, fs], types = [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER];
        for (k = 0; k < 2; k++) { sh = gl.createShader(types[k]); gl.shaderSource(sh, srcs[k]); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { F.text = 'shader refused: ' + clip(gl.getShaderInfoLog(sh), 60); return; } gl.attachShader(pr, sh); }
        gl.linkProgram(pr);
        if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { F.text = 'program refused'; return; }
        scene = { gl: gl, pr: pr, loc: gl.getUniformLocation(pr, 't') };
        on(c, 'webglcontextlost', function () { F.lost++; });
      }
      F.running = true; F.text = 'running'; t0 = last = Date.now();
      var step = function () {
        if (ended) return;
        var n = Date.now();
        try {
          if (n - t0 >= 5000) { ended = true; F.running = false; F.text = round2(frames / ((n - t0) / 1000)) + ' frames/s over ' + secs(n - t0) + ', worst frame ' + worst + ' ms, context lost: ' + (F.lost || scene.gl.isContextLost() ? 'YES' : 'no'); store(); return; }
          if (n - last > worst) worst = n - last; last = n;
          scene.gl.viewport(0, 0, c.width, c.height); scene.gl.useProgram(scene.pr); scene.gl.uniform1f(scene.loc, (n - t0) / 400); scene.gl.drawArrays(scene.gl.TRIANGLE_STRIP, 0, 4); frames++;
        } catch (e) { ended = true; F.running = false; F.text = 'error: ' + clip(e && e.message, 60); return; }
        if (window.requestAnimationFrame) window.requestAnimationFrame(step); else setTimeout(step, 16);
      };
      step();
      setTimeout(function () { if (!ended) { ended = true; F.running = false; F.text = frames ? frames + ' frames in 6 s, stalled' : NONE + ' (no frame in 6 s)'; } }, 6500);
    } catch (e2) { F.running = false; F.text = 'error: ' + clip(e2 && e2.message, 60); }
  }

  // ---------- summary ----------
  function sinceText(rec) { if (!rec.at) return ''; var n = snap(); return ' (since: moves +' + (n.moves - rec.at.moves) + ', keys +' + (n.keys - rec.at.keys) + ', pad +' + (n.pad - rec.at.pad) + ')'; }
  function rows() {
    var P = S.pads, K = S.keys, M = S.ptr, V = S.env, E = emuRead(), N = S.nav, X = S.txt, r = [], k, ids = [], types = [], t;
    for (k in P.ids) if (Object.prototype.hasOwnProperty.call(P.ids, k)) ids.push(P.ids[k]);
    for (t in M.types) if (Object.prototype.hasOwnProperty.call(M.types, t)) types.push(t + ' ' + M.types[t]);
    r.push(['Gamepad API', (P.api ? (P.error ? 'error ' + P.error : 'present') : 'not present (' + NONE + ')') + '; pads now ' + P.count + ', most at once ' + N.maxPads]);
    r.push(['Pads seen', ids.length ? ids.length + ': ' + ids.join(' ; ') : NONE]);
    r.push(['Pad data', 'buttons ' + count(P.btnChanges) + ', axes ' + count(P.axisChanges) + ', connect events ' + count(P.connected)]);
    r.push(['Cursor and pad', 'cursor moves ' + count(M.cursorMoves) + '; a pad was listed during ' + P.movesWithPad + ' of them']);
    r.push(['Keys', 'downs ' + count(K.down) + (K.order.length ? ', codes: ' + K.order.slice(0, 12).join(' ') : '')]);
    r.push(['Pointer', 'types ' + (types.length ? types.join(', ') : NONE) + '; moves ' + count(M.moves) + '; down ' + count(M.downs) + '; up ' + count(M.ups) + '; cancel ' + M.cancels]);
    r.push(['Drag, wheel, press', 'drag ' + (M.dragMoves ? 'yes, ' + M.dragMoves + ' moves' : NONE) + '; wheel ' + count(M.wheel) + '; menu ' + count(M.ctx) + '; longest press ' + (M.maxHold ? secs(M.maxHold) : NONE)]);
    r.push(['Media', mediaText()]);
    r.push(['gamepadInputEmulation', E.has ? 'present, now "' + E.value + '", at load "' + S.emu.first + '"' : 'not present']);
    r.push(['Set to gamepad', S.emu.gp ? S.emu.gp.text + sinceText(S.emu.gp) : 'not pressed']);
    r.push(['Set back', S.emu.back ? S.emu.back.text + sinceText(S.emu.back) : 'not pressed']);
    r.push(['Mode of run 1 / 2', (G.modes[0] || NONE) + ' // ' + (G.modes[1] || NONE)]);
    r.push(['Page loads, B', 'loads ' + N.loads + ', left ' + N.leaves + ', B held back by history ' + count(N.pops) + ', session storage ' + N.stored]);
    r.push(['Focus', 'moved without pointer ' + count(N.focusMoves) + (N.lastFocus ? ' (last ' + N.lastFocus + ')' : '') + '; presses without pointer ' + count(N.keyClicks)]);
    r.push(['Text fields', 'focus ' + count(X.focus) + ', typed ' + count(X.input) + (X.value ? ' "' + X.value + '"' : '') + ', Enter ' + count(X.enter) + '; height lost while focused ' + (X.focus ? (X.base - X.minH) + ' px of ' + X.base : NONE)]);
    r.push(['WebGL 2 scene', S.fps.text]);
    r.push(['Edge, text size', 'four sides: ' + (S.ans.edge || NONE) + '; smallest readable: ' + (S.ans.size ? S.ans.size + ' px' : NONE)]);
    r.push(['WebGL 2', V.gl2 + (V.renderer ? ', ' + V.renderer + ', texture ' + V.maxTex : '')]);
    r.push(['Viewport, screen', window.innerWidth + 'x' + window.innerHeight + ', dpr ' + str(window.devicePixelRatio) + ', screen ' + (window.screen ? window.screen.width + 'x' + window.screen.height : '?') + ', touch ' + touchPoints()]);
    r.push(['Full screen', V.fullOk + ', try: ' + V.fullTry]);
    r.push(['IndexedDB / storage', V.idb + ' / ' + V.ls]);
    r.push(['File chooser', V.file]);
    r.push(['Browser', clip(navigator.userAgent, 70)]);
    r.push(['Page errors', S.errors.length ? S.errors.length + ': ' + S.errors[0] : 'none']);
    return r;
  }
  function guideRows() {
    var out = [], i;
    for (i = 0; i < STEPS.length; i++) {
      var r0 = G.results[0][i], r1 = G.results[1][i];
      out.push([STEPS[i][0], r0 === undefined ? 'not reached' : r0, r1 === undefined ? (STEPS[i][4] ? '-' : 'not reached') : r1]);
    }
    return out;
  }
  function fillTable(id, data, cut) {
    var body = $(id), i, j, tr, td;
    if (!body) return;
    body = body.tagName === 'TBODY' ? body : (body.querySelector ? body.querySelector('tbody') : body);
    while (body.firstChild) body.removeChild(body.firstChild);
    for (i = 0; i < data.length; i++) {
      tr = document.createElement('tr');
      for (j = 0; j < data[i].length; j++) { td = document.createElement('td'); td.textContent = cut && j > 0 ? clip(data[i][j], cut) : data[i][j]; tr.appendChild(td); }
      body.appendChild(tr);
    }
  }
  function showSummary(open) {
    var el = $('summary');
    if (!el) return;
    if (open) el.hidden = false;
    if (el.hidden) return;
    var rs = rows(), gs = guideRows();
    fillTable('s-main', rs); fillTable('s-guide', gs, 22);
    var ta = $('s-text'), txt = toText(rs, gs) + '\nLast keys: ' + (S.keys.last.length ? S.keys.last.join(' / ') : NONE) + '\nFull browser: ' + str(navigator.userAgent);
    if (ta && !(document.activeElement === ta)) ta.value = txt;
    setText('s-when', 'after ' + secs(now()));
  }
  function copyText() {
    var ta = $('s-text');
    if (!ta) return;
    try { ta.focus(); ta.select(); } catch (e) { /* ok */ }
    try { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(ta.value).then(function () {}, function () {}); else if (document.execCommand) document.execCommand('copy'); } catch (e2) { /* the text stays selected */ }
  }

  // ---------- wiring ----------
  function wire() {
    box = $('box');
    var E = emuRead();
    S.emu.has = E.has; S.emu.first = E.has ? E.value : '-';
    S.emu.orig = E.has && E.value && E.value.indexOf('error') !== 0 ? E.value : null;
    restore();
    probeEnv();
    S.media = mediaText();
    on(document, 'focusin', guard(onFocus)); on(document, 'focusout', guard(onBlur)); on(document, 'input', guard(onInput), true); on(window, 'resize', guard(onResize));
    if (window.visualViewport) on(window.visualViewport, 'resize', guard(onResize));
    on(window, 'webglcontextlost', function () { S.fps.lost++; }, true);
    var ee = $('a-edge-ok'), eb = $('a-edge-bad'), sz = document.querySelectorAll ? document.querySelectorAll('.sz') : [];
    on(ee, 'click', guard(function () { S.ans.edge = 'all four visible'; arrive('answer', 'edge: all four'); store(); })); on(eb, 'click', guard(function () { S.ans.edge = 'a side is cut off'; arrive('answer', 'edge: cut off'); store(); }));
    for (var zi = 0; zi < sz.length; zi++) on(sz[zi], 'click', guard(function (ev) { var n = Number(ev.currentTarget.getAttribute('data-px')); if (!S.ans.size || n < S.ans.size) S.ans.size = n; arrive('answer', 'readable: ' + n + ' px'); store(); }));
    on($('v-scene'), 'click', guard(runScene)); setTimeout(guard(runScene), 1500);
    var st = $('g-start'); try { if (st && st.focus) st.focus(); } catch (e0) { /* no focus */ }
    on(window, 'keydown', guard(onKey), true); on(window, 'keyup', guard(onKey), true);
    if (window.PointerEvent) {
      on(document, 'pointerdown', guard(onDown), true); on(document, 'pointermove', guard(onMove), true);
      on(document, 'pointerup', guard(onUp), true); on(document, 'pointercancel', guard(onUp), true);
    } else {
      on(document, 'mousedown', guard(onDown), true); on(document, 'mousemove', guard(onMove), true); on(document, 'mouseup', guard(onUp), true);
      on(document, 'touchstart', guard(onDown), true); on(document, 'touchmove', guard(onMove), true); on(document, 'touchend', guard(onUp), true); on(document, 'touchcancel', guard(onUp), true);
    }
    on(document, 'wheel', guard(onWheel), { capture: true, passive: false });
    on(document, 'contextmenu', guard(onCtx), true);
    on(document, 'click', guard(onClick), true);
    on(window, 'gamepadconnected', guard(function () { S.pads.connected++; }));
    on(window, 'gamepaddisconnected', guard(function () { S.pads.disconnected++; }));
    on(window, 'error', function (e) { S.errors.push(clip(e && e.message, 80)); });
    on($('g-start'), 'click', guard(startGuide)); on($('g-stop'), 'click', guard(function () { G.on = false; G.wait = false; }));
    on($('g-skip'), 'click', guard(skipGuide));
    on($('e-gp'), 'click', guard(function () { emuSet('gp', 'gamepad'); }));
    on($('e-back'), 'click', guard(function () { emuSet('back', S.emu.orig === null || S.emu.orig === 'gamepad' ? 'mouse' : S.emu.orig); }));
    on($('v-full'), 'click', guard(tryFull)); on($('v-file'), 'click', guard(tryFile));
    on($('b-summary'), 'click', guard(function () { showSummary(true); }));
    on($('s-close'), 'click', guard(function () { var el = $('summary'); if (el) el.hidden = true; }));
    on($('s-copy'), 'click', guard(copyText));
    tick();
    setInterval(guard(tick), 100);
  }
  var lastSummary = 0;
  function tick() {
    pollPads(); guideTick(); drawKeys(); drawPtr(); drawEmu(); drawEnv(); drawFocus(); drawGuide();
    setText('clock', 'running ' + secs(now()));
    if (now() - lastSummary > 500) { lastSummary = now(); showSummary(false); }
  }
  // A frame loop as well, where there is one, so a pad is read at the display's rate and not only every tenth of a second.
  function frame() { try { pollPads(); } catch (e) { S.errors.push(clip(e && e.message, 80)); } if (window.requestAnimationFrame) window.requestAnimationFrame(frame); }

  function start() { try { wire(); if (window.requestAnimationFrame) window.requestAnimationFrame(frame); } catch (e) { S.errors.push(clip(e && e.message, 80)); var n = $('clock'); if (n) n.textContent = 'start failed: ' + clip(e && e.message, 80); } }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
}());
