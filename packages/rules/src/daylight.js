// The hour of the day: one table of its bands, read by the rules (how light it is outdoors) and by the renderer (the
// colour of the picture), so the two cannot disagree. A level or a region with `daylight: true` is outdoors: its ambient
// light is the hour's (sight.js `ambientAt`). Pure: a function of the world clock, which counts minutes from the first
// midnight. The SRD gives no hours of light, so the bands are a design choice. Design: docs/specs/travel.md, Decision 14.

const DAY = 1440;
// Each row starts at a minute of the day. `band` names the part of the day from there on; `grade` is the colour that multiplies
// the scene and `sky` how much of the sky's colour is left, both eased from one graded row to the next. Daytime is ungraded;
// night is blue and dimmer but never dark enough to hide a cell.
export const HOURS = [
  { at: 0, band: 'night', grade: [0.56, 0.63, 0.86], sky: 0.34 },
  { at: 270, band: 'dawn', grade: [0.58, 0.64, 0.86], sky: 0.36 },
  { at: 360, band: 'day', grade: [1.1, 0.84, 0.74], sky: 0.78 },
  { at: 480, grade: [1, 1, 1], sky: 1 },
  { at: 1020, grade: [1, 1, 1], sky: 1 },
  { at: 1080, band: 'dusk' },
  { at: 1110, grade: [1.12, 0.82, 0.66], sky: 0.8 },
  { at: 1200, band: 'night', grade: [0.74, 0.64, 0.8], sky: 0.5 },
  { at: 1290, grade: [0.56, 0.63, 0.86], sky: 0.34 },
  { at: DAY, grade: [0.56, 0.63, 0.86], sky: 0.34 },
];
const GRADED = HOURS.filter((r) => r.grade).map((r) => [r.at / 60, r.grade, r.sky]);
const LIGHT = { day: 'bright', dawn: 'dim', dusk: 'dim', night: 'dark' };

// The table rule `night`: how light a night outdoors is. Absent means the first.
export const NIGHTS = ['dark', 'moon'];

const minuteOf = (clock) => (Number.isFinite(clock) ? (((clock + 1e-6) % DAY) + DAY) % DAY : 720);       // no clock: noon. A fight's rounds are tenths of a minute, and ten of them fall a hair short of one
// 'day', 'dusk', 'night' or 'dawn'.
export function bandAt(clock) {
  const m = minuteOf(clock);
  return HOURS.findLast((r) => r.band && r.at <= m).band;
}
// The light of a place outdoors at this hour: 'bright', 'dim' or 'dark'.
export function hourLight(clock, night) {
  const band = bandAt(clock);
  return band === 'night' && night === 'moon' ? 'dim' : LIGHT[band];
}
export const lightNow = (s) => hourLight(s.clock, s.settings?.night);
// The colour of the picture at this hour: { light: [r, g, b], sky }.
export function gradeAt(clock) {
  const h = (((clock % DAY) + DAY) % DAY) / 60;
  let i = 1; while (i < GRADED.length - 1 && GRADED[i][0] < h) i++;
  const [h0, c0, s0] = GRADED[i - 1], [h1, c1, s1] = GRADED[i], k = (h - h0) / (h1 - h0 || 1);
  return { light: c0.map((v, j) => v + (c1[j] - v) * k), sky: s0 + (s1 - s0) * k };
}

// Is this place lit by the hour? `place` is a level or a region: its own `light` wins over its own `daylight`.
export const byHour = (place) => place?.daylight === true && place.light === undefined;
// The light a level or a region gives itself, `hour` being the hour's light; undefined where it says nothing.
export const ownLight = (place, hour) => (byHour(place) ? hour : place?.light);
export const hasDaylight = (map) => (map?.levels ?? []).some(byHour) || (map?.regions ?? []).some(byHour);

// The band changed while the clock moved on, on a map with a place lit by the hour: one event for the table, whatever was
// passed on the way (a rest from noon to midnight says "Night falls." once). `from` is the clock before the action.
export function bandChange(s, from) {
  if (!Number.isFinite(from) || !Number.isFinite(s.clock) || s.clock <= from || !hasDaylight(s.map)) return null;
  const band = bandAt(s.clock);
  return band === bandAt(from) ? null : { type: 'lightBand', band };
}
