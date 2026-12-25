// Looking down on the map (#2179): what two fingers on it do, and the From above button. Pure: no DOM and no Three.js, so Node tests it.
//
// Two fingers that go up or down together tilt the view; anything else they do pinches and turns it. Which it is is settled once, when
// they have moved far enough to tell, and holds until a finger lands or lifts: a pinch never tilts, and a tilt never zooms or turns.

export const TILT_RATE = 0.006;       // radians a pixel: the mouse's right-drag (render-three.js), down the screen is toward straight down
const SLOP = 12;          // the pixels each finger moves before the two are judged
const ALONE = 28;         // one finger moving while the other rests is a pinch or a turn, judged once it has gone this far and either ...
const ALONE_MOVES = 3;    // ... has made this many moves in a row (on a busy page a move of one finger can come in long before the other's), or both have been heard from this often and one has stayed all but still

const spread = ([a, b]) => ({ dist: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, ang: Math.atan2(a[1] - b[1], a[0] - b[0]) });

// `a`, `b`: where the two fingers are, as [x, y], when the gesture begins. `move(i, p)`: finger i (0 or 1) is now at p. It answers what
// the view does: { tilt } radians, or { zoom, turn } (a factor of the camera's distance, and radians of yaw), or null while neither is clear.
export function twoFingers(a, b) {
  const start = [a, b], now = [a, b];
  let kind = null, was = spread(start), mover = -1, run = 0;
  const moves = [0, 0];
  return {
    move(i, p) {
      const dy = p[1] - now[i][1];
      now[i] = p;
      if (kind === 'tilt') return { tilt: (dy / 2) * TILT_RATE };
      if (!kind) {
        run = i === mover ? run + 1 : 1; mover = i; moves[i]++;
        const d = now.map((q, n) => [q[0] - start[n][0], q[1] - start[n][1]]), far = d.map(([x, y]) => Math.hypot(x, y));
        const lead = Math.max(...far), trail = Math.min(...far);
        if (trail >= SLOP) {
          const upright = d.every(([x, y]) => Math.abs(y) > 1.5 * Math.abs(x));
          kind = upright && Math.sign(d[0][1]) === Math.sign(d[1][1]) && trail >= 0.4 * lead ? 'tilt' : 'turn';
        } else if (lead >= ALONE && (run >= ALONE_MOVES || (Math.min(...moves) >= ALONE_MOVES && trail < lead / 4))) kind = 'turn';
        if (!kind) return null;
        if (kind === 'tilt') return { tilt: ((d[0][1] + d[1][1]) / 2) * TILT_RATE };       // all of the way they have come
      }
      const is = spread(now), swung = is.ang - was.ang, out = { zoom: was.dist / is.dist, turn: Math.atan2(Math.sin(swung), Math.cos(swung)) };       // the first of them is from where the fingers began
      was = is;
      return out;
    },
    get kind() { return kind; },
  };
}

// ---------- the From above button ----------
export const ABOVE = 1.45;          // nearly straight down: as far as the camera tilts (render-three.js)
export const USUAL = 0.95;          // where the camera starts; the way back from a view that was tilted to the top by hand
export const isAbove = (pitch) => pitch >= ABOVE - 0.03;
// A tap on the button, with the camera at `pitch` (or on its way there) and `back` the tilt kept by the tap that took it up:
// { to: the tilt to ease to, back: what to keep, up: this tap goes to look from above }.
export function aboveTap(pitch, back = null) {
  return isAbove(pitch) ? { to: back ?? USUAL, back: null, up: false } : { to: ABOVE, back: pitch, up: true };
}
