// The atlas's ready map (#2369): one original picture of a stretch of country, for a DM who has no picture of their own.
// Drawn by code as an SVG and rasterised here, then kept and sent as any picture the DM uploads (atlas.js, `addMap`).
// No words and no names: what is drawn (coast, river, woods, hills, some buildings) is all it says. Every DM gets the same picture.

const W = 1600, H = 1200;
// The node's own numbers: its pixels, and the miles from side to side, from which the scale is set.
export const READY_MAP = { name: 'The countryside', scale: 'region', size: [2000, 1500], across: 60 };

// Seeded, so that the picture is the same every time.
function dice(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const n1 = (x) => Math.round(x * 10) / 10;
const pts = (list) => list.map((p) => `${n1(p[0])} ${n1(p[1])}`).join(' L');
const line = (list) => `M${pts(list)}`;
const area = (list) => `M${pts(list)}Z`;
// A line made ragged: each stretch halved and its middle pushed aside, `deep` times.
function ragged(list, rough, deep, r) {
  let out = list;
  for (let d = 0; d < deep; d++) {
    const next = [out[0]];
    for (let i = 1; i < out.length; i++) {
      const [x0, y0] = out[i - 1], [x1, y1] = out[i], k = (r() - 0.5) * rough;
      next.push([(x0 + x1) / 2 - (y1 - y0) * k, (y0 + y1) / 2 + (x1 - x0) * k], out[i]);
    }
    out = next;
  }
  return out;
}

// The sea is to the west and south of this line, from the top edge to the bottom one.
const COAST = [[300, -20], [262, 120], [330, 235], [250, 330], [150, 395], [205, 500], [300, 560], [262, 640], [345, 720], [455, 765], [500, 840], [440, 905], [520, 985], [650, 1010], [745, 1090], [905, 1120], [980, 1220]];
const RIVER = [[1345, 218], [1270, 300], [1150, 335], [1085, 430], [960, 455], [905, 555], [790, 590], [735, 690], [610, 700], [550, 790], [480, 822]];
const BROOK = [[1190, 700], [1090, 660], [1010, 690], [930, 640], [850, 640], [790, 590]];
const TRACKS = [
  [[478, 762], [545, 715], [588, 662], [668, 640], [800, 540], [850, 470], [985, 395], [1090, 310], [1185, 215], [1245, 95], [1290, -10]],
  [[668, 640], [745, 760], [870, 850], [1040, 862], [1180, 930], [1345, 935], [1480, 1010], [1610, 1030]],
  [[800, 540], [690, 420], [560, 350], [470, 235], [392, 170]],
  [[870, 850], [850, 960], [905, 1045]],
];
const LAKE = [1215, 705, 92, 58];
// Where buildings stand: [x, y, how many roofs].
const TOWNS = [[470, 775, 11], [668, 640, 5], [1040, 862, 5], [392, 170, 4], [1345, 935, 3], [985, 395, 3]];
// Woods: [x, y, half width, half height, trees].
const WOODS = [[640, 195, 190, 120, 210], [545, 480, 110, 75, 80], [1010, 1035, 150, 85, 110], [1395, 750, 140, 105, 100], [790, 320, 70, 50, 34], [1500, 500, 80, 100, 50]];
const PEAKS = [[975, 85, 56], [1045, 120, 80], [1125, 95, 98], [1345, 85, 90], [1335, 180, 122], [1425, 135, 104], [1520, 100, 80], [1500, 215, 108], [1420, 265, 84], [1525, 320, 82], [1165, 55, 62]];
const HILLS = [[1060, 235], [1140, 250], [1215, 290], [1325, 330], [1400, 385], [1470, 430], [1290, 410], [930, 175], [885, 110], [960, 250], [1200, 420], [1555, 640], [1300, 505], [1385, 520], [470, 620], [420, 585], [1235, 1060], [1310, 1100], [1420, 1085], [1180, 1120]];

const near = (list, x, y, d) => list.some((p, i) => {
  if (!i) return false;
  const [ax, ay] = list[i - 1], dx = p[0] - ax, dy = p[1] - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy) < d;
});

export function readySvg() {
  const r = dice(2369), out = [], put = (s) => out.push(s);
  const coast = ragged(COAST, 0.42, 4, r), river = ragged(RIVER, 0.34, 3, r), brook = ragged(BROOK, 0.36, 3, r);
  const tracks = TRACKS.map((t) => ragged(t, 0.16, 2, r));
  const sea = area([...coast, [-40, H + 40], [-40, -40]]);
  const shore = (x, y) => near(coast, x, y, 26);
  const atSea = (x, y) => { let left = false; for (let i = 1; i < coast.length; i++) { const [ax, ay] = coast[i - 1], [bx, by] = coast[i]; if ((ay > y) !== (by > y) && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) left = !left; } return left; };
  const lakeAt = (x, y, more = 0) => ((x - LAKE[0]) / (LAKE[2] + more)) ** 2 + ((y - LAKE[1]) / (LAKE[3] + more)) ** 2 < 1;
  // Ground that is open for a tree, a tuft or a field.
  const open = (x, y, pad = 0) => x > 8 && x < W - 8 && y > 8 && y < H - 8 && !atSea(x, y) && !shore(x, y) && !near(river, x, y, 20 + pad) && !near(brook, x, y, 14 + pad)
    && !tracks.some((t) => near(t, x, y, 14 + pad)) && !lakeAt(x, y, 14 + pad) && !TOWNS.some(([tx, ty, c]) => Math.hypot(x - tx, y - ty) < 32 + c * 5 + pad);

  put(`<svg xmlns="http://www.w3.org/2000/svg" width="${READY_MAP.size[0]}" height="${READY_MAP.size[1]}" viewBox="0 0 ${W} ${H}">`);
  put(`<rect width="${W}" height="${H}" fill="#d9d3a5"/>`);
  // Lighter and darker ground, so that the land is not one flat colour.
  const soft = (id, colour, most) => `<radialGradient id="${id}"><stop offset="0" stop-color="${colour}" stop-opacity="${most}"/><stop offset="1" stop-color="${colour}" stop-opacity="0"/></radialGradient>`;
  put(`<defs>${soft('g', '#9fb46c', 0.6)}${soft('d', '#c9ab72', 0.6)}${soft('l', '#eee6bd', 0.8)}${soft('s', '#b09a76', 0.75)}<clipPath id="wet"><path d="${sea}"/></clipPath></defs>`);
  const patch = (id, x, y, rx, ry) => put(`<ellipse cx="${n1(x)}" cy="${n1(y)}" rx="${n1(rx)}" ry="${n1(ry)}" fill="url(#${id})"/>`);
  for (let i = 0; i < 90; i++) patch(['g', 'g', 'd', 'l'][i % 4], r() * W, r() * H, 60 + r() * 170, 40 + r() * 120);
  patch('s', 1320, 220, 430, 290);

  // Fields round the buildings.
  for (const [tx, ty, c] of TOWNS) {
    const turn = r() * 40 - 20;
    for (let gy = -3, i = 0; gy <= 3; gy++) for (let gx = -3; gx <= 3; gx++) {
      const x = tx + gx * 37 + (gy % 2) * 12, y = ty + gy * 27, far = Math.hypot(x - tx, (y - ty) * 1.25);
      if (far < 44 + c * 5 || far > 76 + c * 7 || r() < 0.3 || !open(x, y, -6)) continue;
      const fill = ['#e6cd77', '#c5c775', '#d8b56c', '#b4c27a'][i++ % 4];
      put(`<g transform="translate(${n1(x)} ${n1(y)}) rotate(${n1(turn)})"><path d="M-17 -12H17V12H-17Z" fill="${fill}" stroke="#8f8750" stroke-width="1.6"/><path d="M-13 -6H13M-13 0H13M-13 6H13" stroke="#8f8750" stroke-width="1.1" opacity="0.7"/></g>`);
    }
  }

  // The sea, with shallows and ripples that follow the shore.
  put(`<path d="${sea}" fill="#7ba7b4"/>`);
  put('<g clip-path="url(#wet)" fill="none" stroke-linejoin="round" stroke-linecap="round">');
  for (const [wide, colour] of [[150, '#83afbb'], [96, '#91bbc3'], [52, '#a5c9cc'], [24, '#bdd9d6']]) put(`<path d="${line(coast)}" stroke="${colour}" stroke-width="${wide}"/>`);
  put('</g>');
  for (let i = 0; i < 170; i++) {
    const x = r() * 900, y = r() * H;
    if (!atSea(x, y) || !atSea(x + 45, y) || near(coast, x + 12, y, 60)) continue;
    put(`<path d="M${n1(x)} ${n1(y)}q7 -7 14 0t14 0" fill="none" stroke="#d5e8e6" stroke-width="2.4" stroke-linecap="round" opacity="0.75"/>`);
  }
  put(`<path d="${line(coast)}" fill="none" stroke="#4c6a6c" stroke-width="4" stroke-linejoin="round"/>`);
  // Small islands off the western shore.
  for (const [x, y, s] of [[105, 545, 34], [150, 600, 17], [225, 950, 40], [120, 210, 22]]) {
    const ring = Array.from({ length: 9 }, (_, i) => [x + Math.cos((i / 9) * 6.283) * s * (0.7 + r() * 0.6), y + Math.sin((i / 9) * 6.283) * s * (0.5 + r() * 0.45)]);
    const isle = area(ragged([...ring, ring[0]], 0.4, 2, r));
    put(`<path d="${isle}" fill="none" stroke="#bdd9d6" stroke-width="16" stroke-linejoin="round"/><path d="${isle}" fill="#d9d3a5" stroke="#4c6a6c" stroke-width="3" stroke-linejoin="round"/>`);
  }

  // Marsh by the southern shore.
  for (let i = 0; i < 130; i++) {
    const x = 560 + r() * 240, y = 880 + r() * 150;
    if (!open(x, y) || ((x - 680) / 130) ** 2 + ((y - 950) / 75) ** 2 > 1) continue;
    put(`<path d="M${n1(x - 8)} ${n1(y)}h16M${n1(x - 4)} ${n1(y)}l-3 -9M${n1(x)} ${n1(y)}v-12M${n1(x + 4)} ${n1(y)}l3 -9" stroke="#5f7d55" stroke-width="2" fill="none" stroke-linecap="round"/>`);
    if (i % 3 === 0) put(`<path d="M${n1(x - 12)} ${n1(y + 5)}h22" stroke="#7ba7b4" stroke-width="3" stroke-linecap="round"/>`);
  }

  // The lake, the river from the mountains, and the brook from the lake.
  const ring = Array.from({ length: 12 }, (_, i) => [LAKE[0] + Math.cos((i / 12) * 6.283) * LAKE[2] * (0.85 + r() * 0.3), LAKE[1] + Math.sin((i / 12) * 6.283) * LAKE[3] * (0.85 + r() * 0.3)]);
  const lake = area(ragged([...ring, ring[0]], 0.3, 2, r));
  const water = (list, from, to) => {
    for (const [extra, colour] of [[5, '#4c6a6c'], [0, '#8dbcc6']]) for (let i = 1; i < list.length; i++) {
      put(`<path d="M${pts([list[i - 1], list[i]])}" stroke="${colour}" stroke-width="${n1(from + ((to - from) * i) / list.length + extra)}" stroke-linecap="round" fill="none"/>`);
    }
  };
  water(brook, 7, 10);
  water(river, 6, 21);
  put(`<path d="${lake}" fill="#8dbcc6" stroke="#4c6a6c" stroke-width="3.5" stroke-linejoin="round"/>`);

  // Tracks, and a bridge where one crosses the water.
  for (const t of tracks) put(`<path d="${line(t)}" fill="none" stroke="#8a5f3a" stroke-width="4.5" stroke-dasharray="11 8" stroke-linecap="round" stroke-linejoin="round"/>`);
  const bridged = [];
  for (const t of tracks) for (const water2 of [river, brook]) for (let i = 1; i < t.length; i++) for (let j = 1; j < water2.length; j++) {
    const [ax, ay] = t[i - 1], [bx, by] = t[i], [cx, cy] = water2[j - 1], [dx, dy] = water2[j], den = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
    if (!den) continue;
    const u = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / den, v = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / den;
    if (u < 0 || u > 1 || v < 0 || v > 1) continue;
    const x = ax + u * (bx - ax), y = ay + u * (by - ay);
    if (bridged.some(([px, py]) => Math.hypot(px - x, py - y) < 60)) continue;
    bridged.push([x, y]);
    put(`<g transform="translate(${n1(x)} ${n1(y)}) rotate(${n1((Math.atan2(by - ay, bx - ax) * 180) / Math.PI)})"><rect x="-19" y="-8" width="38" height="16" rx="3" fill="#cbb58e" stroke="#4f3b28" stroke-width="2.5"/><path d="M-19 -8h38M-19 8h38" stroke="#4f3b28" stroke-width="4"/></g>`);
  }

  // Hills and mountains, the farther ones first.
  for (const [x, y] of [...HILLS].sort((a, b) => a[1] - b[1])) {
    const s = 30 + r() * 14;
    put(`<path d="M${n1(x - s)} ${y}Q${x} ${n1(y - s * 1.25)} ${n1(x + s)} ${y}Z" fill="#bcae72"/><path d="M${x} ${n1(y - s * 0.62)}Q${n1(x + s * 0.5)} ${n1(y - s * 0.5)} ${n1(x + s)} ${y}H${n1(x + s * 0.15)}Z" fill="#a39362"/><path d="M${n1(x - s)} ${y}Q${x} ${n1(y - s * 1.25)} ${n1(x + s)} ${y}" fill="none" stroke="#6f6440" stroke-width="3" stroke-linecap="round"/>`);
  }
  for (const [x, y, s] of [...PEAKS].sort((a, b) => a[1] - b[1])) {
    const top = [x + r() * 10 - 5, y - s * 0.78], foot = y + s * 0.28, left = x - s * 0.72, right = x + s * 0.72;
    const ridge = ragged([top, [x + s * 0.08, foot]], 0.3, 3, r), snow = s > 68;
    put(`<path d="M${n1(left)} ${n1(foot)}L${pts([top])}L${n1(right)} ${n1(foot)}Z" fill="#c4ae8b"/><path d="${line(ridge)}L${n1(right)} ${n1(foot)}L${pts([top])}Z" fill="#8f7a63"/>`);
    if (snow) {
      const cut = 0.34, l = [top[0] + (left - top[0]) * cut, top[1] + (foot - top[1]) * cut], rt = [top[0] + (right - top[0]) * cut, top[1] + (foot - top[1]) * cut];
      put(`<path d="M${pts([l, top, rt, [top[0] + s * 0.1, l[1] - 5], [top[0], l[1] + 7], [top[0] - s * 0.1, l[1] - 4]])}Z" fill="#f6f2e6"/>`);
    }
    put(`<path d="M${n1(left)} ${n1(foot)}L${pts([top])}L${n1(right)} ${n1(foot)}" fill="none" stroke="#54452f" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>`);
  }

  // Woods, the farther trees first, and a few trees standing alone.
  const trees = [];
  for (const [x, y, rx, ry, count] of WOODS) for (let i = 0, tries = 0; i < count && tries < count * 4; tries++) {
    const a = r() * 6.283, d = Math.sqrt(r()), tx = x + Math.cos(a) * d * rx, ty = y + Math.sin(a) * d * ry;
    if (!open(tx, ty)) continue;
    trees.push([tx, ty, 10 + r() * 6, d < 0.75 || r() < 0.5]); i++;
  }
  for (let i = 0, k = 0; i < 700 && k < 60; i++) { const x = r() * W, y = r() * H; if (open(x, y, 10)) { trees.push([x, y, 6 + r() * 4, false]); k++; } }
  for (const [x, y, s, dark] of trees.sort((a, b) => a[1] - b[1])) {
    put(`<ellipse cx="${n1(x + s * 0.3)}" cy="${n1(y + s * 0.75)}" rx="${n1(s)}" ry="${n1(s * 0.45)}" fill="#4c5a30" opacity="0.3"/><circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(s)}" fill="${dark ? '#5d7f47' : '#769456'}" stroke="#33492a" stroke-width="2"/><circle cx="${n1(x - s * 0.3)}" cy="${n1(y - s * 0.3)}" r="${n1(s * 0.38)}" fill="#97b06c"/>`);
  }

  // Buildings.
  const house = (x, y, s, roof) => put(`<g transform="translate(${n1(x)} ${n1(y)})"><ellipse cx="3" cy="${n1(s * 0.55)}" rx="${n1(s)}" ry="${n1(s * 0.35)}" fill="#4c3b22" opacity="0.28"/><path d="M${-s * 0.7} 0h${s * 1.4}v${s * 0.6}h${-s * 1.4}Z" fill="#f0e5c8" stroke="#4f3b28" stroke-width="2"/><path d="M${-s * 0.92} 1L0 ${-s * 0.8}L${s * 0.92} 1Z" fill="${roof}" stroke="#4f3b28" stroke-width="2.2" stroke-linejoin="round"/></g>`);
  for (const [x, y, count] of TOWNS) {
    const spots = [[0, 0], [-27, 11], [26, 13], [-12, -20], [17, -17], [2, 26], [-40, -10], [42, -5], [-26, 34], [30, 34], [3, -38]].slice(0, count);
    for (const [dx, dy] of spots.sort((a, b) => a[1] - b[1])) house(x + dx * 1.25 + r() * 4 - 2, y + dy * 1.25 + r() * 4 - 2, count > 6 && !dx && !dy ? 25 : 17, r() < 0.7 ? '#b4553c' : '#8d6a49');
  }
  // The harbour: a mole, two jetties and boats.
  put('<path d="M447 800L392 828M462 822L428 868" stroke="#4f3b28" stroke-width="7" stroke-linecap="round"/><path d="M447 800L392 828M462 822L428 868" stroke="#cbb58e" stroke-width="3.5" stroke-linecap="round"/>');
  const boat = (x, y, turn) => put(`<g transform="translate(${x} ${y}) rotate(${turn})"><path d="M-17 0H17L9 9H-10Z" fill="#8a5f3a" stroke="#3f2f1f" stroke-width="2" stroke-linejoin="round"/><path d="M0 -2V-24L15 -6Z" fill="#f6f2e6" stroke="#3f2f1f" stroke-width="2" stroke-linejoin="round"/></g>`);
  boat(372, 872, -8); boat(330, 810, 5); boat(196, 690, -4); boat(322, 1062, 6);
  // A tower on a hill above the eastern road.
  put('<g transform="translate(1180 868) scale(1.45)"><path d="M-44 36Q0 -12 44 36Z" fill="#bcae72" stroke="#6f6440" stroke-width="3"/><path d="M-12 18V-34H12V18Z" fill="#d8d2c2" stroke="#3f3a30" stroke-width="3"/><path d="M-16 -34H16V-48H9V-41H3V-48H-3V-41H-9V-48H-16Z" fill="#d8d2c2" stroke="#3f3a30" stroke-width="2.6" stroke-linejoin="round"/><path d="M-4 18V6a4 4 0 0 1 8 0V18Z" fill="#3f3a30"/></g>');
  // A broken ring of walls, far off any track.
  put('<g transform="translate(1455 865) scale(1.3)" fill="#d8d2c2" stroke="#3f3a30" stroke-width="2.6" stroke-linejoin="round"><path d="M-38 6V-24L-30 -18L-24 -30V8Z"/><path d="M-18 -6V-36L-6 -36V-22L2 -26V-4Z"/><path d="M14 8V-16L22 -12L30 -28L36 -20V14Z"/><path d="M-12 22h18v9h-18zM16 28h10v7h-10zM-34 22h11v7h-11z"/></g>');
  // Standing stones in the west.
  put('<g transform="translate(400 415) scale(1.4)" fill="#c9c4b6" stroke="#3f3a30" stroke-width="2.4">');
  for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.283, x = Math.cos(a) * 34, y = Math.sin(a) * 22; put(`<path d="M${n1(x - 5)} ${n1(y + 6)}V${n1(y - 8)}Q${n1(x)} ${n1(y - 16)} ${n1(x + 5)} ${n1(y - 8)}V${n1(y + 6)}Z"/>`); }
  put('</g>');
  // A dark opening at the foot of the mountains.
  put('<path d="M1060 154Q1062 127 1080 127Q1098 127 1100 154Z" fill="#2f271d" stroke="#8f7a63" stroke-width="5"/>');

  // A compass rose out at sea, and the frame.
  put('<g transform="translate(130 1055)"><circle r="54" fill="#d9d3a5" opacity="0.85" stroke="#4f3b28" stroke-width="3"/><circle r="43" fill="none" stroke="#4f3b28" stroke-width="1.4"/><path d="M0 -76L13 -13L0 0ZM76 0L13 13L0 0ZM0 76L-13 13L0 0ZM-76 0L-13 -13L0 0Z" fill="#4f3b28"/><path d="M0 -76L-13 -13L0 0ZM76 0L13 -13L0 0ZM0 76L13 13L0 0ZM-76 0L-13 13L0 0Z" fill="#f6f2e6" stroke="#4f3b28" stroke-width="2" stroke-linejoin="round"/><circle cy="-92" r="7" fill="#b4553c" stroke="#4f3b28" stroke-width="2"/></g>');
  put(`<rect x="7" y="7" width="${W - 14}" height="${H - 14}" fill="none" stroke="#4f3b28" stroke-width="14"/><rect x="21" y="21" width="${W - 42}" height="${H - 42}" fill="none" stroke="#4f3b28" stroke-width="2.5"/></svg>`);
  return out.join('');
}

// The picture as a file, for the atlas to keep as it keeps one the DM picked.
export async function readyPicture() {
  const url = URL.createObjectURL(new Blob([readySvg()], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise((done, no) => { img.onload = done; img.onerror = () => no(new Error('This browser could not draw the ready map.')); img.src = url; });
    const cv = document.createElement('canvas');
    [cv.width, cv.height] = READY_MAP.size;
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    const blob = await new Promise((done) => cv.toBlob(done, 'image/jpeg', 0.9));
    if (!blob) throw new Error('This browser could not draw the ready map.');
    return new File([blob], 'ready-map.jpg', { type: 'image/jpeg' });
  } finally { URL.revokeObjectURL(url); }
}
