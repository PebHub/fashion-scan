// Guesses the colours of a garment. A suggestion only: light in the room changes colours a lot.

const SAMPLES = 20000;
const SECOND = 0.22; // a further colour needs at least this part of the garment
const MOST = 3;

// Folds and shadows make one colour look like its neighbour, which then needs a larger part.
const NEIGHBOURS = [
  ['black', 'grey'], ['grey', 'white'], ['white', 'beige'], ['beige', 'brown'], ['black', 'brown'], ['black', 'navy'],
  ['navy', 'blue'], ['red', 'brown'], ['red', 'pink'], ['red', 'orange'], ['orange', 'brown'], ['orange', 'yellow'],
  ['grey', 'beige'], ['grey', 'blue'], ['grey', 'navy'], ['purple', 'pink'], ['purple', 'navy'], ['purple', 'blue'], ['yellow', 'beige'],
];
const NEIGHBOUR = 0.4;
const areNeighbours = (a, b) => NEIGHBOURS.some((pair) => pair.includes(a) && pair.includes(b));

const linear = Float32Array.from({ length: 256 }, (_, v) => (v <= 10 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
const curve = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);

/** Lightness 0 to 100, strength from 0 for grey, and hue in degrees (CIE Lab). */
function lookOf(r, g, b) {
  const [lr, lg, lb] = [linear[r], linear[g], linear[b]];
  const x = curve((0.4124 * lr + 0.3576 * lg + 0.1805 * lb) / 0.9505);
  const y = curve(0.2126 * lr + 0.7152 * lg + 0.0722 * lb);
  const z = curve((0.0193 * lr + 0.1192 * lg + 0.9505 * lb) / 1.089);
  const [a, c] = [500 * (x - y), 200 * (y - z)];
  return { light: 116 * y - 16, strength: Math.hypot(a, c), hue: ((Math.atan2(c, a) * 180) / Math.PI + 360) % 360 };
}

/** The id in COLORS that fits one colour. */
export function nameOf(r, g, b) {
  const { light, strength, hue } = lookOf(r, g, b);
  if (strength < (light < 25 ? 7 : 9)) return light < 27 ? 'black' : light > 80 ? 'white' : 'grey';
  if (hue >= 225 && hue < 303) return light < 30 ? 'navy' : strength < 13 ? 'grey' : 'blue';
  if (hue >= 303 && hue < 330) return light > 68 ? 'pink' : 'purple';
  if (hue >= 112 && hue < 225) return light > 88 && strength < 12 ? 'white' : 'green';
  if (hue >= 330 || hue < 20) return light > 55 ? 'pink' : light < 14 ? 'black' : 'red';
  if (hue < 42) return light > 65 ? 'pink' : light < 14 ? 'black' : strength > 38 ? 'red' : 'brown';
  // From orange over brown and beige to yellow, strength and lightness tell more than the hue.
  if (light < 14) return 'black';
  if (strength > 48 && light > 52) return hue < 75 ? 'orange' : 'yellow';
  if (light > 90 && strength < 14) return 'white';
  if (light > 62) return 'beige';
  return hue > 98 ? 'green' : 'brown';
}

/** The main colours, largest first, of the [pixels] (RGBA) that [alpha] keeps. */
export function mainColors(pixels, alpha) {
  const count = {};
  let total = 0;
  const step = Math.max(1, Math.round(Math.sqrt(alpha.length / SAMPLES))) ** 2 + 1; // off the columns
  for (let i = 0; i < alpha.length; i += step) {
    if (alpha[i] < 250) continue;
    const name = nameOf(pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2]);
    count[name] = (count[name] ?? 0) + 1;
    total++;
  }
  const chosen = [];
  for (const [name, n] of Object.entries(count).sort((a, b) => b[1] - a[1])) {
    const needed = chosen.some((c) => areNeighbours(c, name)) ? NEIGHBOUR : SECOND;
    if (!chosen.length || n / total >= needed) chosen.push(name);
  }
  return chosen.slice(0, MOST);
}
