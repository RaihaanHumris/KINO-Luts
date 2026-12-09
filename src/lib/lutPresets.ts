import { extractSwatchesFromLut } from './cubeParser';
import type { LutPreset, PresetCategory } from './types';

const BUILTIN_LUT_SIZE = 33;

type ColorTransformFn = (r: number, g: number, b: number) => [number, number, number];

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function luma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * S-curve contrast around pivot (0.5). Positive amount increases film contrast; negative softens it.
 */
function sCurve(v: number, amount: number): number {
  const x = clamp01(v);
  const s = x * x * (3 - 2 * x);
  return clamp01(lerp(x, s, amount));
}

/**
 * Smooth highlight roll-off (film shoulder) so bright regions feel creamy instead of harsh digital clipping.
 */
function filmShoulder(v: number, start: number, strength: number): number {
  if (v <= start) return v;
  const over = (v - start) / (1 - start);
  const compressed = 1 - Math.exp(-over * (1 + strength));
  const maxComp = 1 - Math.exp(-(1 + strength));
  return start + (compressed / maxComp) * (1 - start);
}

/**
 * Lifts deep blacks cleanly for analog film matte shadow response.
 */
function liftBlacks(v: number, lift: number): number {
  return lift + v * (1 - lift);
}

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  const s = max === 0 ? 0 : d / max;
  const v = max;

  if (d !== 0) {
    if (max === r) {
      h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    } else if (max === g) {
      h = ((b - r) / d + 2) / 6;
    } else {
      h = ((r - g) / d + 4) / 6;
    }
  }
  return [h, s, v];
}

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const hh = ((h % 1) + 1) % 1;
  const i = Math.floor(hh * 6);
  const f = hh * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  switch (i % 6) {
    case 0:
      return [v, t, p];
    case 1:
      return [q, v, p];
    case 2:
      return [p, v, t];
    case 3:
      return [p, q, v];
    case 4:
      return [t, p, v];
    default:
      return [v, p, q];
  }
}

/**
 * Computes angular proximity [0..1] to a target hue in degrees (0..360) with a soft width.
 */
function hueWeight(hNorm: number, centerDeg: number, halfWidthDeg: number): number {
  const hDeg = hNorm * 360;
  let diff = Math.abs(hDeg - centerDeg);
  if (diff > 180) diff = 360 - diff;
  return 1 - smoothstep(0, halfWidthDeg, diff);
}

function adjustSaturation(
  r: number,
  g: number,
  b: number,
  satScale: number
): [number, number, number] {
  const y = luma(r, g, b);
  return [
    clamp01(lerp(y, r, satScale)),
    clamp01(lerp(y, g, satScale)),
    clamp01(lerp(y, b, satScale)),
  ];
}

function splitTone(
  r: number,
  g: number,
  b: number,
  shadowTint: [number, number, number],
  highlightTint: [number, number, number],
  strength: number
): [number, number, number] {
  const y = luma(r, g, b);
  const shW = (1 - smoothstep(0.05, 0.58, y)) * strength;
  const hiW = smoothstep(0.45, 0.95, y) * strength;
  return [
    clamp01(r + shadowTint[0] * shW + highlightTint[0] * hiW),
    clamp01(g + shadowTint[1] * shW + highlightTint[1] * hiW),
    clamp01(b + shadowTint[2] * shW + highlightTint[2] * hiW),
  ];
}

function build3DLutTable(size: number, fn: ColorTransformFn): Float32Array {
  const data = new Float32Array(size * size * size * 3);
  const denom = size - 1;
  let ptr = 0;

  for (let b = 0; b < size; b++) {
    const bf = b / denom;
    for (let g = 0; g < size; g++) {
      const gf = g / denom;
      for (let r = 0; r < size; r++) {
        const rf = r / denom;
        const [or, og, ob] = fn(rf, gf, bf);
        data[ptr++] = clamp01(or);
        data[ptr++] = clamp01(og);
        data[ptr++] = clamp01(ob);
      }
    }
  }
  return data;
}

interface BuiltinSpec {
  id: string;
  code: string;
  name: string;
  subtitle: string;
  category: PresetCategory;
  transform: ColorTransformFn;
}

const BUILTIN_SPECS: BuiltinSpec[] = [
  {
    id: 'jp-classic',
    code: 'JP-CLASSIC',
    name: 'Classic Chrome',
    subtitle: 'Creamy highlights, muted greens, soft documentary contrast',
    category: 'JAPANESE',
    transform: (r, g, b) => {
      // Fujifilm Classic Chrome inspired color science
      let [h, s, v] = rgbToHsv(r, g, b);
      const greenW = hueWeight(h, 118, 52);
      const skyBlueW = hueWeight(h, 212, 42);
      const skinW = hueWeight(h, 24, 28);

      // Mute foliage greens and push gently toward olive/teal
      s *= 1 - 0.34 * greenW;
      h += 0.022 * greenW;
      // Shift sky blues subtly toward classic cyan-slate
      h -= 0.018 * skyBlueW;
      s *= 1 - 0.14 * skyBlueW;
      // Preserve gentle natural skin tones
      s *= 1 - 0.06 * skinW;

      let [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      [cr, cg, cb] = adjustSaturation(cr, cg, cb, 0.88);

      // Soft documentary S-curve + creamy highlight roll-off + slightly lifted matte shadows
      cr = liftBlacks(filmShoulder(sCurve(cr, 0.24), 0.72, 0.55), 0.022);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.24), 0.72, 0.55), 0.025);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.24), 0.72, 0.55), 0.028);

      // Cool slate shadows, creamy warm-ivory highlights
      return splitTone(cr, cg, cb, [-0.015, 0.008, 0.024], [0.028, 0.018, -0.014], 0.85);
    },
  },
  {
    id: 'kyoto-day',
    code: 'KYOTO-DAY',
    name: 'Kyoto Airy',
    subtitle: 'Bright pastel lift, clean cyan shadows, soft saturation',
    category: 'JAPANESE',
    transform: (r, g, b) => {
      // Bright airy Japanese daylight film (Hideaki Hamada inspired)
      let cr = Math.pow(clamp01(r), 0.88);
      let cg = Math.pow(clamp01(g), 0.87);
      let cb = Math.pow(clamp01(b), 0.86);

      let [h, s, v] = rgbToHsv(cr, cg, cb);
      const greenW = hueWeight(h, 125, 50);
      const blueW = hueWeight(h, 210, 45);
      // Push foliage slightly cooler-mint and lighten
      h += 0.03 * greenW;
      s *= 1 - 0.22 * greenW;
      // Soft pastel sky cyan
      h -= 0.025 * blueW;
      s *= 1 - 0.1 * blueW;

      [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      [cr, cg, cb] = adjustSaturation(cr, cg, cb, 0.86);

      // Gentle low contrast + airy shadow lift
      cr = liftBlacks(sCurve(cr, -0.08), 0.032);
      cg = liftBlacks(sCurve(cg, -0.08), 0.042);
      cb = liftBlacks(sCurve(cb, -0.08), 0.052);

      // Clean cyan shadows, delicate warm-white highlights
      return splitTone(cr, cg, cb, [-0.022, 0.024, 0.044], [0.022, 0.014, 0.006], 0.85);
    },
  },
  {
    id: 'osaka-film',
    code: 'OSAKA-FILM',
    name: 'Osaka Street',
    subtitle: 'Golden afternoon warmth, amber shadows, nostalgic film tone',
    category: 'JAPANESE',
    transform: (r, g, b) => {
      // Warm street photography Japanese negative film
      let cr = Math.pow(clamp01(r), 0.94) * 1.04;
      let cg = Math.pow(clamp01(g), 0.97) * 1.01;
      let cb = Math.pow(clamp01(b), 1.06) * 0.94;

      let [h, s, v] = rgbToHsv(clamp01(cr), clamp01(cg), clamp01(cb));
      const yellowW = hueWeight(h, 48, 35);
      const greenW = hueWeight(h, 120, 45);
      s *= 1 + 0.12 * yellowW;
      h -= 0.025 * greenW;
      s *= 1 - 0.18 * greenW;

      [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      cr = liftBlacks(filmShoulder(sCurve(cr, 0.22), 0.75, 0.45), 0.026);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.22), 0.75, 0.45), 0.02);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.22), 0.75, 0.45), 0.015);

      return splitTone(cr, cg, cb, [0.036, 0.012, -0.018], [0.048, 0.026, -0.026], 0.85);
    },
  },
  {
    id: '90s-gold',
    code: '90S-GOLD',
    name: 'Kodak Gold 90s',
    subtitle: 'Warm yellow-red midtones, lifted matte blacks, sunny nostalgia',
    category: '90S FILM',
    transform: (r, g, b) => {
      // Kodak Gold 200 color negative emulation
      let cr = Math.pow(clamp01(r), 0.92) * 1.06;
      let cg = Math.pow(clamp01(g), 0.95) * 1.01;
      let cb = Math.pow(clamp01(b), 1.1) * 0.91;

      let [h, s, v] = rgbToHsv(clamp01(cr), clamp01(cg), clamp01(cb));
      const redYellowW = hueWeight(h, 30, 45);
      const blueW = hueWeight(h, 215, 40);
      s *= 1 + 0.14 * redYellowW;
      s *= 1 - 0.15 * blueW;

      [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);

      // Signature lifted warm-gray blacks and golden midtone curve
      cr = liftBlacks(filmShoulder(sCurve(cr, 0.18), 0.7, 0.6), 0.048);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.18), 0.7, 0.6), 0.042);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.18), 0.7, 0.6), 0.034);

      return splitTone(cr, cg, cb, [0.022, 0.014, -0.01], [0.055, 0.034, -0.032], 0.9);
    },
  },
  {
    id: 'disposable',
    code: 'DISPOSABLE',
    name: '90s Disposable',
    subtitle: 'Faded green shadows, retro flash contrast, lo-fi analog tint',
    category: '90S FILM',
    transform: (r, g, b) => {
      // Fujifilm QuickSnap / 90s disposable point-and-shoot look
      let cr = sCurve(r, 0.28);
      let cg = sCurve(g, 0.24);
      let cb = sCurve(b, 0.3);

      // Lifted greenish-cyan shadow floor
      cr = liftBlacks(cr, 0.042);
      cg = liftBlacks(cg, 0.068);
      cb = liftBlacks(cb, 0.056);

      // Slight magenta/warm cast in upper midtones & highlights
      [cr, cg, cb] = splitTone(cr, cg, cb, [-0.018, 0.042, 0.018], [0.034, 0.008, 0.018], 0.9);
      return adjustSaturation(cr, cg, cb, 0.92);
    },
  },
  {
    id: 'seoul-clean',
    code: 'SEOUL-CLEAN',
    name: 'Seoul Soft',
    subtitle: 'Bright airy exposure, clean rosy-neutral skin, soft highlights',
    category: 'KOREAN',
    transform: (r, g, b) => {
      // Korean studio / café clean portrait look
      let cr = Math.pow(clamp01(r), 0.86) * 1.03;
      let cg = Math.pow(clamp01(g), 0.88) * 1.0;
      let cb = Math.pow(clamp01(b), 0.87) * 1.01;

      let [h, s, v] = rgbToHsv(clamp01(cr), clamp01(cg), clamp01(cb));
      const orangeYellowW = hueWeight(h, 38, 30);
      const skinW = hueWeight(h, 18, 22);
      // Remove yellow muddiness from skin tones, keeping clean rosy peach
      h -= 0.016 * orangeYellowW;
      s *= 1 - 0.16 * orangeYellowW;
      s *= 1 - 0.08 * skinW;

      [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      [cr, cg, cb] = adjustSaturation(cr, cg, cb, 0.9);

      // Clean open shadows, bright airy highlights
      cr = liftBlacks(filmShoulder(sCurve(cr, -0.05), 0.78, 0.4), 0.024);
      cg = liftBlacks(filmShoulder(sCurve(cg, -0.05), 0.78, 0.4), 0.022);
      cb = liftBlacks(filmShoulder(sCurve(cb, -0.05), 0.78, 0.4), 0.026);

      return splitTone(cr, cg, cb, [0.006, 0.004, 0.016], [0.024, 0.008, 0.016], 0.75);
    },
  },
  {
    id: 'han-river',
    code: 'HAN-RIVER',
    name: 'Han Daylight',
    subtitle: 'Crisp pure whites, gentle pastel blues, clear fresh tone',
    category: 'KOREAN',
    transform: (r, g, b) => {
      // Clean Korean daylight editorial (crisp whites, clear pastel sky)
      let cr = Math.pow(clamp01(r), 0.92);
      let cg = Math.pow(clamp01(g), 0.91);
      let cb = Math.pow(clamp01(b), 0.89);

      let [h, s, v] = rgbToHsv(cr, cg, cb);
      const blueW = hueWeight(h, 212, 42);
      const yellowW = hueWeight(h, 52, 32);
      // Clear fresh sky blue, neutralize dingy yellows
      s *= 1 + 0.12 * blueW;
      h -= 0.01 * blueW;
      s *= 1 - 0.2 * yellowW;

      [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      [cr, cg, cb] = adjustSaturation(cr, cg, cb, 0.94);

      cr = liftBlacks(sCurve(cr, 0.14), 0.012);
      cg = liftBlacks(sCurve(cg, 0.14), 0.016);
      cb = liftBlacks(sCurve(cb, 0.14), 0.024);

      return splitTone(cr, cg, cb, [-0.016, 0.006, 0.032], [0.004, 0.008, 0.014], 0.8);
    },
  },
  {
    id: 'tokyo-night',
    code: 'TOKYO-NIGHT',
    name: 'Tokyo Night',
    subtitle: 'Deep teal shadows, warm amber highlights, cinematic contrast',
    category: 'NIGHT',
    transform: (r, g, b) => {
      // Cinematic Cinestill 800T / Teal & Orange night look
      let [h, s, v] = rgbToHsv(r, g, b);
      const cyanBlueW = hueWeight(h, 200, 55);
      const warmW = hueWeight(h, 28, 38);

      h -= 0.025 * cyanBlueW;
      s *= 1 + 0.14 * cyanBlueW;
      s *= 1 + 0.12 * warmW;

      let [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);

      // Punchy cinematic S-curve with deep controlled shadows
      cr = filmShoulder(sCurve(cr, 0.36), 0.74, 0.55);
      cg = filmShoulder(sCurve(cg, 0.34), 0.74, 0.55);
      cb = filmShoulder(sCurve(cb, 0.32), 0.74, 0.55);

      cr = liftBlacks(cr, 0.012);
      cg = liftBlacks(cg, 0.026);
      cb = liftBlacks(cb, 0.034);

      // Deep teal shadows + glowing warm tungsten highlights
      return splitTone(cr, cg, cb, [-0.042, 0.028, 0.056], [0.068, 0.024, -0.042], 1.0);
    },
  },
  {
    id: 'y2k-ccd',
    code: 'Y2K-CCD',
    name: 'Y2K Digicam',
    subtitle: 'Cool CCD white balance, punchy contrast, crisp 2000s digital',
    category: 'NIGHT',
    transform: (r, g, b) => {
      // Early 2000s Sony Cyber-shot / Canon IXUS CCD sensor look
      let cr = Math.pow(clamp01(r), 1.03) * 0.96;
      let cg = Math.pow(clamp01(g), 0.99) * 1.0;
      let cb = Math.pow(clamp01(b), 0.92) * 1.07;

      // Punchy compact-camera contrast
      cr = sCurve(cr, 0.42);
      cg = sCurve(cg, 0.4);
      cb = sCurve(cb, 0.38);

      // Subtle cool violet-cyan digital shadow and crisp highlight edge
      [cr, cg, cb] = splitTone(cr, cg, cb, [-0.018, 0.008, 0.046], [-0.012, 0.006, 0.026], 0.9);
      return adjustSaturation(cr, cg, cb, 1.08);
    },
  },
];

let cachedBuiltinPresets: LutPreset[] | null = null;

/**
 * Generates and caches all built-in procedural 3D LUT presets (33x33x33 tables).
 * Runs 100% offline in milliseconds on the client.
 */
export function getBuiltinLutPresets(): LutPreset[] {
  if (cachedBuiltinPresets) {
    return cachedBuiltinPresets;
  }

  cachedBuiltinPresets = BUILTIN_SPECS.map((spec) => {
    const data = build3DLutTable(BUILTIN_LUT_SIZE, spec.transform);
    const swatches = extractSwatchesFromLut(BUILTIN_LUT_SIZE, data);
    return {
      id: spec.id,
      code: spec.code,
      name: spec.name,
      subtitle: spec.subtitle,
      category: spec.category,
      size: BUILTIN_LUT_SIZE,
      data,
      swatches,
      isCustom: false,
    };
  });

  return cachedBuiltinPresets;
}
