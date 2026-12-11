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

function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) =>
    Math.round(clamp01(v) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function extractSwatchesDirect(fn: ColorTransformFn): [string, string, string] {
  const s = fn(0.14, 0.16, 0.19);
  const m = fn(0.64, 0.56, 0.49);
  const h = fn(0.86, 0.89, 0.91);
  return [
    rgbToHex(s[0], s[1], s[2]),
    rgbToHex(m[0], m[1], m[2]),
    rgbToHex(h[0], h[1], h[2]),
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
  // ======================== JAPANESE ========================
  {
    id: 'jp-classic',
    code: 'JP-CLASSIC',
    name: 'Classic Chrome',
    subtitle: 'Creamy highlights, muted greens, soft documentary contrast',
    category: 'JAPANESE',
    transform: (r, g, b) => {
      let [h, s, v] = rgbToHsv(r, g, b);
      const greenW = hueWeight(h, 118, 52);
      const skyBlueW = hueWeight(h, 212, 42);
      const skinW = hueWeight(h, 24, 28);

      s *= 1 - 0.34 * greenW;
      h += 0.022 * greenW;
      h -= 0.018 * skyBlueW;
      s *= 1 - 0.14 * skyBlueW;
      s *= 1 - 0.06 * skinW;

      let [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      [cr, cg, cb] = adjustSaturation(cr, cg, cb, 0.88);

      cr = liftBlacks(filmShoulder(sCurve(cr, 0.24), 0.72, 0.55), 0.022);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.24), 0.72, 0.55), 0.025);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.24), 0.72, 0.55), 0.028);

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
      let cr = Math.pow(clamp01(r), 0.88);
      let cg = Math.pow(clamp01(g), 0.87);
      let cb = Math.pow(clamp01(b), 0.86);

      let [h, s, v] = rgbToHsv(cr, cg, cb);
      const greenW = hueWeight(h, 125, 50);
      const blueW = hueWeight(h, 210, 45);
      h += 0.03 * greenW;
      s *= 1 - 0.22 * greenW;
      h -= 0.025 * blueW;
      s *= 1 - 0.1 * blueW;

      [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      [cr, cg, cb] = adjustSaturation(cr, cg, cb, 0.86);

      cr = liftBlacks(sCurve(cr, -0.08), 0.032);
      cg = liftBlacks(sCurve(cg, -0.08), 0.042);
      cb = liftBlacks(sCurve(cb, -0.08), 0.052);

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
    id: 'fuji-pro400',
    code: 'FUJI-PRO400',
    name: 'Pro 400H',
    subtitle: 'Airy wedding negative, dreamy mint-sage greens, soft neutral skin',
    category: 'JAPANESE',
    transform: (r, g, b) => {
      // Fujicolor Pro 400H signature bright pastel overexposed look
      let cr = Math.pow(clamp01(r), 0.85) * 1.01;
      let cg = Math.pow(clamp01(g), 0.84) * 1.02;
      let cb = Math.pow(clamp01(b), 0.85) * 1.02;

      let [h, s, v] = rgbToHsv(clamp01(cr), clamp01(cg), clamp01(cb));
      const greenW = hueWeight(h, 118, 48);
      const yellowW = hueWeight(h, 55, 30);
      const skinW = hueWeight(h, 22, 24);
      // Signature pastel mint-cyan foliage
      h += 0.042 * greenW;
      s *= 1 - 0.24 * greenW;
      // Clean creamy neutral yellows
      s *= 1 - 0.2 * yellowW;
      s *= 1 - 0.06 * skinW;

      [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      [cr, cg, cb] = adjustSaturation(cr, cg, cb, 0.9);

      cr = liftBlacks(filmShoulder(sCurve(cr, -0.04), 0.76, 0.5), 0.03);
      cg = liftBlacks(filmShoulder(sCurve(cg, -0.04), 0.76, 0.5), 0.038);
      cb = liftBlacks(filmShoulder(sCurve(cb, -0.04), 0.76, 0.5), 0.036);

      return splitTone(cr, cg, cb, [-0.014, 0.028, 0.022], [0.018, 0.016, 0.012], 0.8);
    },
  },
  {
    id: 'eterna-cine',
    code: 'ETERNA-CINE',
    name: 'Eterna Cinema',
    subtitle: 'Motion picture latitude, understated colors, velvety shadows',
    category: 'JAPANESE',
    transform: (r, g, b) => {
      // Fujifilm ETERNA cinema print film emulation
      let [h, s, v] = rgbToHsv(r, g, b);
      const redW = hueWeight(h, 8, 30);
      const greenW = hueWeight(h, 125, 45);
      // Soft cinema desaturation with controlled reds & deep olive-teal greens
      s *= 1 - 0.14 * redW;
      h += 0.032 * greenW;
      s *= 1 - 0.28 * greenW;

      let [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      [cr, cg, cb] = adjustSaturation(cr, cg, cb, 0.76);

      // Gentle low-contrast cinema curve with rolled-off highlights & open shadows
      cr = liftBlacks(filmShoulder(sCurve(cr, -0.14), 0.66, 0.7), 0.042);
      cg = liftBlacks(filmShoulder(sCurve(cg, -0.14), 0.66, 0.7), 0.048);
      cb = liftBlacks(filmShoulder(sCurve(cb, -0.14), 0.66, 0.7), 0.046);

      return splitTone(cr, cg, cb, [-0.018, 0.016, 0.02], [0.022, 0.014, -0.008], 0.8);
    },
  },
  {
    id: 'shibuya-rain',
    code: 'SHIBUYA-RN',
    name: 'Shibuya Rain',
    subtitle: 'Moody blue-slate overcast, wet contrast, vivid red-amber pops',
    category: 'JAPANESE',
    transform: (r, g, b) => {
      let [h, s, v] = rgbToHsv(r, g, b);
      const redAmberW = hueWeight(h, 15, 36);
      const greenW = hueWeight(h, 115, 45);
      const blueW = hueWeight(h, 215, 45);

      s *= 1 + 0.18 * redAmberW;
      s *= 1 - 0.35 * greenW;
      h += 0.02 * greenW;
      s *= 1 + 0.08 * blueW;

      let [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      cr = filmShoulder(sCurve(cr, 0.32), 0.76, 0.45);
      cg = filmShoulder(sCurve(cg, 0.3), 0.76, 0.45);
      cb = filmShoulder(sCurve(cb, 0.28), 0.76, 0.45);

      cr = liftBlacks(cr, 0.016);
      cg = liftBlacks(cg, 0.024);
      cb = liftBlacks(cb, 0.036);

      return splitTone(cr, cg, cb, [-0.026, 0.008, 0.044], [0.012, 0.014, 0.024], 0.9);
    },
  },
  {
    id: 'classic-neg',
    code: 'CLASSIC-NEG',
    name: 'Classic Negative',
    subtitle: 'Copper-warm skin, deep teal-green shadows, punchy street contrast',
    category: 'JAPANESE',
    transform: (r, g, b) => {
      // Iconic Fujifilm Classic Negative (Superia 100 heritage)
      let [h, s, v] = rgbToHsv(r, g, b);
      const redSkinW = hueWeight(h, 16, 32);
      const greenW = hueWeight(h, 125, 48);
      const blueW = hueWeight(h, 212, 42);

      // Push reds slightly copper-orange, shift greens deep emerald-teal, cool crisp cyan skies
      h -= 0.012 * redSkinW;
      s *= 1 + 0.1 * redSkinW;
      h += 0.048 * greenW;
      s *= 1 - 0.16 * greenW;
      h -= 0.024 * blueW;

      let [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      cr = liftBlacks(filmShoulder(sCurve(cr, 0.36), 0.74, 0.55), 0.018);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.34), 0.74, 0.55), 0.028);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.34), 0.74, 0.55), 0.024);

      return splitTone(cr, cg, cb, [-0.024, 0.026, 0.02], [0.042, 0.014, -0.012], 0.9);
    },
  },
  {
    id: 'velvia-50',
    code: 'VELVIA-50',
    name: 'Velvia 50 Vivid',
    subtitle: 'Legendary Japanese slide film, lush emerald greens, vivid skies',
    category: 'JAPANESE',
    transform: (r, g, b) => {
      let [h, s, v] = rgbToHsv(r, g, b);
      const greenW = hueWeight(h, 128, 45);
      const blueW = hueWeight(h, 218, 45);
      const redW = hueWeight(h, 12, 34);

      s *= 1 + 0.24 * greenW;
      s *= 1 + 0.22 * blueW;
      s *= 1 + 0.16 * redW;

      let [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      [cr, cg, cb] = adjustSaturation(cr, cg, cb, 1.14);

      cr = filmShoulder(sCurve(cr, 0.38), 0.78, 0.45);
      cg = filmShoulder(sCurve(cg, 0.38), 0.78, 0.45);
      cb = filmShoulder(sCurve(cb, 0.38), 0.78, 0.45);

      return splitTone(cr, cg, cb, [-0.012, 0.008, 0.028], [0.022, 0.012, -0.008], 0.75);
    },
  },
  {
    id: 'kamakura-sea',
    code: 'KAMAKURA',
    name: 'Kamakura Sea',
    subtitle: 'Bright coastal Japanese summer, cerulean skies, airy salt-air whites',
    category: 'JAPANESE',
    transform: (r, g, b) => {
      let cr = Math.pow(clamp01(r), 0.89) * 1.01;
      let cg = Math.pow(clamp01(g), 0.88) * 1.02;
      let cb = Math.pow(clamp01(b), 0.85) * 1.05;

      let [h, s, v] = rgbToHsv(clamp01(cr), clamp01(cg), clamp01(cb));
      const skyW = hueWeight(h, 206, 46);
      const greenW = hueWeight(h, 122, 42);
      h -= 0.022 * skyW;
      s *= 1 + 0.14 * skyW;
      h += 0.02 * greenW;
      s *= 1 - 0.14 * greenW;

      [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      cr = liftBlacks(filmShoulder(sCurve(cr, 0.08), 0.76, 0.45), 0.024);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.08), 0.76, 0.45), 0.032);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.08), 0.76, 0.45), 0.04);

      return splitTone(cr, cg, cb, [-0.018, 0.018, 0.044], [0.028, 0.018, 0.004], 0.85);
    },
  },

  // ======================== 90S FILM ========================
  {
    id: '90s-gold',
    code: '90S-GOLD',
    name: 'Kodak Gold 90s',
    subtitle: 'Warm yellow-red midtones, lifted matte blacks, sunny nostalgia',
    category: '90S FILM',
    transform: (r, g, b) => {
      let cr = Math.pow(clamp01(r), 0.92) * 1.06;
      let cg = Math.pow(clamp01(g), 0.95) * 1.01;
      let cb = Math.pow(clamp01(b), 1.1) * 0.91;

      let [h, s, v] = rgbToHsv(clamp01(cr), clamp01(cg), clamp01(cb));
      const redYellowW = hueWeight(h, 30, 45);
      const blueW = hueWeight(h, 215, 40);
      s *= 1 + 0.14 * redYellowW;
      s *= 1 - 0.15 * blueW;

      [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);

      cr = liftBlacks(filmShoulder(sCurve(cr, 0.18), 0.7, 0.6), 0.048);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.18), 0.7, 0.6), 0.042);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.18), 0.7, 0.6), 0.034);

      return splitTone(cr, cg, cb, [0.022, 0.014, -0.01], [0.055, 0.034, -0.032], 0.9);
    },
  },
  {
    id: 'portra-400',
    code: 'PORTRA-400',
    name: 'Portra 400',
    subtitle: 'Editorial portrait gold standard, luminous skin, creamy warmth',
    category: '90S FILM',
    transform: (r, g, b) => {
      // Kodak Portra 400 overexposed editorial negative look
      let cr = Math.pow(clamp01(r), 0.9) * 1.03;
      let cg = Math.pow(clamp01(g), 0.91) * 1.01;
      let cb = Math.pow(clamp01(b), 0.95) * 0.97;

      let [h, s, v] = rgbToHsv(clamp01(cr), clamp01(cg), clamp01(cb));
      const skinW = hueWeight(h, 22, 26);
      const greenW = hueWeight(h, 118, 45);
      const blueW = hueWeight(h, 215, 40);

      // Luminous warm-peach skin with clean separation
      h -= 0.008 * skinW;
      s *= 1 - 0.04 * skinW;
      // Soft natural olive-warm greens
      h -= 0.016 * greenW;
      s *= 1 - 0.22 * greenW;
      // Gentle pastel sky
      s *= 1 - 0.12 * blueW;

      [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      [cr, cg, cb] = adjustSaturation(cr, cg, cb, 0.94);

      cr = liftBlacks(filmShoulder(sCurve(cr, 0.08), 0.72, 0.6), 0.028);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.08), 0.72, 0.6), 0.026);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.08), 0.72, 0.6), 0.024);

      return splitTone(cr, cg, cb, [0.014, 0.012, 0.008], [0.034, 0.02, -0.012], 0.85);
    },
  },
  {
    id: 'cinestill-800',
    code: 'CINE-800T',
    name: 'CineStill 800T',
    subtitle: 'Tungsten cinema film, cool cyan shadows, glowing warm highlights',
    category: '90S FILM',
    transform: (r, g, b) => {
      // Tungsten-balanced 35mm cinema stock (Kodak Vision3 500T / CineStill 800T)
      let cr = Math.pow(clamp01(r), 0.99) * 0.98;
      let cg = Math.pow(clamp01(g), 0.96) * 1.01;
      let cb = Math.pow(clamp01(b), 0.9) * 1.06;

      let [h, s, v] = rgbToHsv(clamp01(cr), clamp01(cg), clamp01(cb));
      const warmLightW = hueWeight(h, 24, 34);
      const cyanW = hueWeight(h, 195, 50);

      // Subtle halation pop on warm reds/oranges & crisp tungsten cyan blues
      s *= 1 + 0.18 * warmLightW;
      h -= 0.015 * warmLightW;
      s *= 1 + 0.1 * cyanW;

      [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);

      cr = liftBlacks(filmShoulder(sCurve(cr, 0.3), 0.74, 0.5), 0.016);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.28), 0.74, 0.5), 0.028);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.28), 0.74, 0.5), 0.038);

      return splitTone(cr, cg, cb, [-0.034, 0.022, 0.052], [0.052, 0.012, -0.022], 0.95);
    },
  },
  {
    id: 'agfa-vista',
    code: 'AGFA-200',
    name: 'Agfa Vista 200',
    subtitle: 'Punchy European 90s street film, vibrant reds, rich dark shadows',
    category: '90S FILM',
    transform: (r, g, b) => {
      let [h, s, v] = rgbToHsv(r, g, b);
      const redW = hueWeight(h, 4, 32);
      const yellowW = hueWeight(h, 46, 30);
      const greenW = hueWeight(h, 124, 42);

      // Signature Agfa punchy ruby reds & golden yellows
      s *= 1 + 0.22 * redW;
      s *= 1 + 0.12 * yellowW;
      h += 0.018 * greenW;
      s *= 1 - 0.1 * greenW;

      let [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);

      cr = liftBlacks(filmShoulder(sCurve(cr, 0.34), 0.76, 0.45), 0.022);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.34), 0.76, 0.45), 0.018);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.34), 0.76, 0.45), 0.02);

      return splitTone(cr, cg, cb, [0.016, -0.004, 0.018], [0.038, 0.018, -0.018], 0.85);
    },
  },
  {
    id: 'disposable',
    code: 'DISPOSABLE',
    name: '90s Disposable',
    subtitle: 'Faded green shadows, retro flash contrast, lo-fi analog tint',
    category: '90S FILM',
    transform: (r, g, b) => {
      let cr = sCurve(r, 0.28);
      let cg = sCurve(g, 0.24);
      let cb = sCurve(b, 0.3);

      cr = liftBlacks(cr, 0.042);
      cg = liftBlacks(cg, 0.068);
      cb = liftBlacks(cb, 0.056);

      [cr, cg, cb] = splitTone(cr, cg, cb, [-0.018, 0.042, 0.018], [0.034, 0.008, 0.018], 0.9);
      return adjustSaturation(cr, cg, cb, 0.92);
    },
  },
  {
    id: 'ektar-100',
    code: 'EKTAR-100',
    name: 'Kodak Ektar 100',
    subtitle: 'Ultra-vivid daylight negative, punchy reds, deep sapphire skies',
    category: '90S FILM',
    transform: (r, g, b) => {
      let [h, s, v] = rgbToHsv(r, g, b);
      const redOrangeW = hueWeight(h, 16, 36);
      const blueW = hueWeight(h, 214, 44);
      const greenW = hueWeight(h, 120, 42);

      s *= 1 + 0.24 * redOrangeW;
      s *= 1 + 0.2 * blueW;
      h += 0.012 * blueW;
      s *= 1 + 0.08 * greenW;

      let [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      [cr, cg, cb] = adjustSaturation(cr, cg, cb, 1.1);

      cr = liftBlacks(filmShoulder(sCurve(cr, 0.3), 0.78, 0.45), 0.014);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.3), 0.78, 0.45), 0.014);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.3), 0.78, 0.45), 0.018);

      return splitTone(cr, cg, cb, [-0.014, 0.004, 0.026], [0.032, 0.014, -0.014], 0.8);
    },
  },
  {
    id: 'portra-800',
    code: 'PORTRA-800',
    name: 'Portra 800 Gold',
    subtitle: 'Warm golden-hour negative, rich honey highlights, creamy depth',
    category: '90S FILM',
    transform: (r, g, b) => {
      let cr = Math.pow(clamp01(r), 0.9) * 1.05;
      let cg = Math.pow(clamp01(g), 0.92) * 1.01;
      let cb = Math.pow(clamp01(b), 1.0) * 0.93;

      let [h, s, v] = rgbToHsv(clamp01(cr), clamp01(cg), clamp01(cb));
      const skinW = hueWeight(h, 24, 28);
      const greenW = hueWeight(h, 118, 45);
      s *= 1 + 0.06 * skinW;
      h -= 0.022 * greenW;
      s *= 1 - 0.16 * greenW;

      [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      cr = liftBlacks(filmShoulder(sCurve(cr, 0.2), 0.72, 0.58), 0.026);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.2), 0.72, 0.58), 0.022);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.2), 0.72, 0.58), 0.018);

      return splitTone(cr, cg, cb, [0.022, 0.012, -0.008], [0.052, 0.03, -0.028], 0.9);
    },
  },
  {
    id: 'superia-400',
    code: 'SUPERIA-400',
    name: 'Superia X-TRA',
    subtitle: 'Classic 90s everyday film, signature emerald-mint shadows, warm skin',
    category: '90S FILM',
    transform: (r, g, b) => {
      let [h, s, v] = rgbToHsv(r, g, b);
      const greenW = hueWeight(h, 126, 46);
      const magentaW = hueWeight(h, 330, 38);
      h += 0.03 * greenW;
      s *= 1 + 0.08 * greenW;
      s *= 1 + 0.1 * magentaW;

      let [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      cr = liftBlacks(filmShoulder(sCurve(cr, 0.24), 0.74, 0.5), 0.024);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.22), 0.74, 0.5), 0.04);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.24), 0.74, 0.5), 0.03);

      return splitTone(cr, cg, cb, [-0.024, 0.036, 0.016], [0.036, 0.008, 0.016], 0.85);
    },
  },

  // ======================== CINEMA ========================
  {
    id: 'kodak-2383',
    code: 'KODAK-2383',
    name: 'Kodak 2383 Print',
    subtitle: 'Hollywood theatrical print film, sculpted teal blacks, warm highlights',
    category: 'CINEMA',
    transform: (r, g, b) => {
      let [h, s, v] = rgbToHsv(r, g, b);
      const cyanW = hueWeight(h, 198, 52);
      const skinWarmW = hueWeight(h, 24, 34);
      const greenW = hueWeight(h, 120, 44);

      h -= 0.018 * cyanW;
      s *= 1 + 0.12 * cyanW;
      s *= 1 + 0.08 * skinWarmW;
      h += 0.028 * greenW;
      s *= 1 - 0.18 * greenW;

      let [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      cr = liftBlacks(filmShoulder(sCurve(cr, 0.42), 0.72, 0.6), 0.012);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.4), 0.72, 0.6), 0.02);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.38), 0.72, 0.6), 0.024);

      return splitTone(cr, cg, cb, [-0.034, 0.022, 0.036], [0.052, 0.026, -0.024], 0.95);
    },
  },
  {
    id: 'teal-orange',
    code: 'TEAL-ORNG',
    name: 'Blockbuster T&O',
    subtitle: 'Modern cinema teal shadows & warm amber skin separation',
    category: 'CINEMA',
    transform: (r, g, b) => {
      let [h, s, v] = rgbToHsv(r, g, b);
      const blueCyanW = hueWeight(h, 206, 55);
      const orangeW = hueWeight(h, 26, 38);
      const greenW = hueWeight(h, 118, 45);

      // Pull greens & blues toward cinematic teal; enrich warm amber/orange
      h -= 0.038 * blueCyanW;
      s *= 1 + 0.18 * blueCyanW;
      h += 0.065 * greenW;
      s *= 1 - 0.12 * greenW;
      s *= 1 + 0.18 * orangeW;

      let [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      cr = filmShoulder(sCurve(cr, 0.36), 0.76, 0.5);
      cg = filmShoulder(sCurve(cg, 0.34), 0.76, 0.5);
      cb = filmShoulder(sCurve(cb, 0.34), 0.76, 0.5);

      return splitTone(cr, cg, cb, [-0.044, 0.032, 0.048], [0.058, 0.022, -0.036], 1.0);
    },
  },
  {
    id: 'bleach-bypass',
    code: 'BLEACH-BP',
    name: 'Bleach Bypass',
    subtitle: 'Silver-retention cinema, steely desaturated tones, gritty dark blacks',
    category: 'CINEMA',
    transform: (r, g, b) => {
      const y = luma(r, g, b);
      // Mix high-contrast monochrome silver layer with desaturated color layer
      const silver = sCurve(y, 0.56);
      let [cr, cg, cb] = adjustSaturation(r, g, b, 0.42);
      cr = lerp(cr, silver, 0.34);
      cg = lerp(cg, silver, 0.34);
      cb = lerp(cb, silver, 0.34);

      cr = liftBlacks(filmShoulder(sCurve(cr, 0.44), 0.76, 0.55), 0.008);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.44), 0.76, 0.55), 0.012);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.44), 0.76, 0.55), 0.015);

      return splitTone(cr, cg, cb, [-0.018, 0.006, 0.016], [0.016, 0.014, 0.004], 0.85);
    },
  },
  {
    id: 'wes-pastel',
    code: 'WES-PASTEL',
    name: 'Grand Pastel',
    subtitle: 'Storybook symmetry palette, sunlit cream, dusty rose & mint skies',
    category: 'CINEMA',
    transform: (r, g, b) => {
      let cr = Math.pow(clamp01(r), 0.88) * 1.04;
      let cg = Math.pow(clamp01(g), 0.9) * 1.01;
      let cb = Math.pow(clamp01(b), 0.92) * 0.97;

      let [h, s, v] = rgbToHsv(clamp01(cr), clamp01(cg), clamp01(cb));
      const yellowW = hueWeight(h, 48, 35);
      const blueW = hueWeight(h, 205, 48);
      const redW = hueWeight(h, 4, 34);

      s *= 1 + 0.16 * yellowW;
      h -= 0.042 * blueW;
      s *= 1 - 0.08 * blueW;
      h -= 0.018 * redW;

      [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      cr = liftBlacks(filmShoulder(sCurve(cr, 0.04), 0.78, 0.45), 0.036);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.04), 0.78, 0.45), 0.032);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.04), 0.78, 0.45), 0.028);

      return splitTone(cr, cg, cb, [0.016, 0.02, 0.012], [0.046, 0.024, 0.01], 0.85);
    },
  },
  {
    id: 'dune-amber',
    code: 'DUNE-AMBER',
    name: 'Desert Gold',
    subtitle: 'Epic sun-baked ochre cinema, bronze shadows, golden desert haze',
    category: 'CINEMA',
    transform: (r, g, b) => {
      let cr = Math.pow(clamp01(r), 0.9) * 1.08;
      let cg = Math.pow(clamp01(g), 0.96) * 0.99;
      let cb = Math.pow(clamp01(b), 1.14) * 0.84;

      let [h, s, v] = rgbToHsv(clamp01(cr), clamp01(cg), clamp01(cb));
      const blueW = hueWeight(h, 215, 55);
      const greenW = hueWeight(h, 120, 48);
      s *= 1 - 0.45 * blueW;
      h -= 0.05 * greenW;
      s *= 1 - 0.35 * greenW;

      [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      [cr, cg, cb] = adjustSaturation(cr, cg, cb, 0.9);

      cr = liftBlacks(filmShoulder(sCurve(cr, 0.28), 0.72, 0.6), 0.028);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.28), 0.72, 0.6), 0.02);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.28), 0.72, 0.6), 0.012);

      return splitTone(cr, cg, cb, [0.036, 0.016, -0.018], [0.064, 0.038, -0.036], 0.95);
    },
  },
  {
    id: 'a24-mood',
    code: 'A24-MOOD',
    name: 'Indie A24',
    subtitle: 'Quiet atmospheric cinema, deep moss-slate shadows, soft natural tone',
    category: 'CINEMA',
    transform: (r, g, b) => {
      let [h, s, v] = rgbToHsv(r, g, b);
      const greenW = hueWeight(h, 122, 48);
      const blueW = hueWeight(h, 215, 46);
      const skinW = hueWeight(h, 22, 26);

      h += 0.024 * greenW;
      s *= 1 - 0.32 * greenW;
      s *= 1 - 0.22 * blueW;
      s *= 1 - 0.05 * skinW;

      let [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      [cr, cg, cb] = adjustSaturation(cr, cg, cb, 0.82);

      cr = liftBlacks(filmShoulder(sCurve(cr, 0.16), 0.68, 0.65), 0.034);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.16), 0.68, 0.65), 0.04);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.16), 0.68, 0.65), 0.038);

      return splitTone(cr, cg, cb, [-0.022, 0.02, 0.016], [0.03, 0.02, -0.008], 0.85);
    },
  },

  // ======================== KOREAN ========================
  {
    id: 'seoul-clean',
    code: 'SEOUL-CLEAN',
    name: 'Seoul Soft',
    subtitle: 'Bright airy exposure, clean rosy-neutral skin, soft highlights',
    category: 'KOREAN',
    transform: (r, g, b) => {
      let cr = Math.pow(clamp01(r), 0.86) * 1.03;
      let cg = Math.pow(clamp01(g), 0.88) * 1.0;
      let cb = Math.pow(clamp01(b), 0.87) * 1.01;

      let [h, s, v] = rgbToHsv(clamp01(cr), clamp01(cg), clamp01(cb));
      const orangeYellowW = hueWeight(h, 38, 30);
      const skinW = hueWeight(h, 18, 22);
      h -= 0.016 * orangeYellowW;
      s *= 1 - 0.16 * orangeYellowW;
      s *= 1 - 0.08 * skinW;

      [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      [cr, cg, cb] = adjustSaturation(cr, cg, cb, 0.9);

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
      let cr = Math.pow(clamp01(r), 0.92);
      let cg = Math.pow(clamp01(g), 0.91);
      let cb = Math.pow(clamp01(b), 0.89);

      let [h, s, v] = rgbToHsv(cr, cg, cb);
      const blueW = hueWeight(h, 212, 42);
      const yellowW = hueWeight(h, 52, 32);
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
    id: 'jeju-spring',
    code: 'JEJU-SPRING',
    name: 'Jeju Breeze',
    subtitle: 'Sunlit coastal spring, creamy peach-blossom glow, fresh emerald',
    category: 'KOREAN',
    transform: (r, g, b) => {
      let cr = Math.pow(clamp01(r), 0.88) * 1.03;
      let cg = Math.pow(clamp01(g), 0.89) * 1.01;
      let cb = Math.pow(clamp01(b), 0.9) * 0.99;

      let [h, s, v] = rgbToHsv(clamp01(cr), clamp01(cg), clamp01(cb));
      const greenW = hueWeight(h, 130, 44);
      const pinkPeachW = hueWeight(h, 12, 30);
      const skyW = hueWeight(h, 204, 38);

      // Fresh bright coastal greenery & sunlit blossom warmth
      h += 0.018 * greenW;
      s *= 1 + 0.06 * greenW;
      s *= 1 + 0.08 * pinkPeachW;
      h -= 0.015 * skyW;

      [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      [cr, cg, cb] = adjustSaturation(cr, cg, cb, 0.96);

      cr = liftBlacks(filmShoulder(sCurve(cr, 0.06), 0.76, 0.45), 0.022);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.06), 0.76, 0.45), 0.024);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.06), 0.76, 0.45), 0.024);

      return splitTone(cr, cg, cb, [-0.008, 0.014, 0.024], [0.036, 0.02, 0.006], 0.8);
    },
  },
  {
    id: 'cafe-latte',
    code: 'CAFE-LATTE',
    name: 'Seongsu Café',
    subtitle: 'Minimalist warm beige highlights, soft espresso matte shadows',
    category: 'KOREAN',
    transform: (r, g, b) => {
      let cr = Math.pow(clamp01(r), 0.94) * 1.02;
      let cg = Math.pow(clamp01(g), 0.96) * 1.0;
      let cb = Math.pow(clamp01(b), 1.02) * 0.94;

      let [h, s, v] = rgbToHsv(clamp01(cr), clamp01(cg), clamp01(cb));
      const blueW = hueWeight(h, 215, 50);
      const greenW = hueWeight(h, 120, 45);
      // Mute cool blues & greens for cohesive editorial café minimalism
      s *= 1 - 0.34 * blueW;
      s *= 1 - 0.28 * greenW;

      [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      [cr, cg, cb] = adjustSaturation(cr, cg, cb, 0.8);

      cr = liftBlacks(filmShoulder(sCurve(cr, 0.06), 0.74, 0.55), 0.044);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.06), 0.74, 0.55), 0.036);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.06), 0.74, 0.55), 0.028);

      return splitTone(cr, cg, cb, [0.026, 0.014, -0.006], [0.034, 0.024, 0.004], 0.85);
    },
  },
  {
    id: 'busan-sun',
    code: 'BUSAN-SUN',
    name: 'Busan Sunset',
    subtitle: 'Pastel apricot-coral golden hour, coastal blues, dreamy soft glow',
    category: 'KOREAN',
    transform: (r, g, b) => {
      let cr = Math.pow(clamp01(r), 0.87) * 1.05;
      let cg = Math.pow(clamp01(g), 0.9) * 1.0;
      let cb = Math.pow(clamp01(b), 0.92) * 0.98;

      let [h, s, v] = rgbToHsv(clamp01(cr), clamp01(cg), clamp01(cb));
      const warmW = hueWeight(h, 20, 36);
      const skyW = hueWeight(h, 212, 44);
      s *= 1 + 0.14 * warmW;
      h -= 0.014 * skyW;

      [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      cr = liftBlacks(filmShoulder(sCurve(cr, 0.06), 0.74, 0.5), 0.026);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.06), 0.74, 0.5), 0.022);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.06), 0.74, 0.5), 0.032);

      return splitTone(cr, cg, cb, [0.012, 0.004, 0.036], [0.056, 0.024, 0.004], 0.85);
    },
  },
  {
    id: 'gangnam-ed',
    code: 'GANGNAM-ED',
    name: 'Editorial Clean',
    subtitle: 'Seoul fashion studio look, porcelain neutral skin, crisp silver depth',
    category: 'KOREAN',
    transform: (r, g, b) => {
      let cr = Math.pow(clamp01(r), 0.91);
      let cg = Math.pow(clamp01(g), 0.91);
      let cb = Math.pow(clamp01(b), 0.9);

      let [h, s, v] = rgbToHsv(cr, cg, cb);
      const yellowW = hueWeight(h, 46, 36);
      const orangeW = hueWeight(h, 24, 24);
      // Strip muddy yellow cast for ultra-clean fashion studio whites & skin
      s *= 1 - 0.28 * yellowW;
      s *= 1 - 0.08 * orangeW;

      [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      [cr, cg, cb] = adjustSaturation(cr, cg, cb, 0.92);

      cr = liftBlacks(filmShoulder(sCurve(cr, 0.18), 0.78, 0.4), 0.014);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.18), 0.78, 0.4), 0.015);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.18), 0.78, 0.4), 0.018);

      return splitTone(cr, cg, cb, [-0.008, 0.002, 0.016], [0.012, 0.01, 0.012], 0.75);
    },
  },

  // ======================== NIGHT ========================
  {
    id: 'tokyo-night',
    code: 'TOKYO-NIGHT',
    name: 'Tokyo Night',
    subtitle: 'Deep teal shadows, warm amber highlights, cinematic contrast',
    category: 'NIGHT',
    transform: (r, g, b) => {
      let [h, s, v] = rgbToHsv(r, g, b);
      const cyanBlueW = hueWeight(h, 200, 55);
      const warmW = hueWeight(h, 28, 38);

      h -= 0.025 * cyanBlueW;
      s *= 1 + 0.14 * cyanBlueW;
      s *= 1 + 0.12 * warmW;

      let [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);

      cr = filmShoulder(sCurve(cr, 0.36), 0.74, 0.55);
      cg = filmShoulder(sCurve(cg, 0.34), 0.74, 0.55);
      cb = filmShoulder(sCurve(cb, 0.32), 0.74, 0.55);

      cr = liftBlacks(cr, 0.012);
      cg = liftBlacks(cg, 0.026);
      cb = liftBlacks(cb, 0.034);

      return splitTone(cr, cg, cb, [-0.042, 0.028, 0.056], [0.068, 0.024, -0.042], 1.0);
    },
  },
  {
    id: 'wong-kar',
    code: 'HK-1994',
    name: 'HK 1994 Cinema',
    subtitle: 'Sultry emerald-jade shadows, rich amber midtones, film noir mood',
    category: 'NIGHT',
    transform: (r, g, b) => {
      // Wong Kar-wai / Chungking Express inspired green-gold night cinema
      let [h, s, v] = rgbToHsv(r, g, b);
      const redOrangeW = hueWeight(h, 22, 38);
      const blueW = hueWeight(h, 215, 50);

      // Push blues toward deep jade-emerald & enrich warm reds/ambers
      h -= 0.08 * blueW;
      s *= 1 + 0.16 * redOrangeW;

      let [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      cr = filmShoulder(sCurve(cr, 0.38), 0.72, 0.5);
      cg = filmShoulder(sCurve(cg, 0.34), 0.72, 0.5);
      cb = filmShoulder(sCurve(cb, 0.4), 0.72, 0.5);

      cr = liftBlacks(cr, 0.014);
      cg = liftBlacks(cg, 0.042);
      cb = liftBlacks(cb, 0.026);

      return splitTone(cr, cg, cb, [-0.036, 0.048, 0.018], [0.062, 0.034, -0.044], 1.0);
    },
  },
  {
    id: 'midnight-blue',
    code: 'COBALT-DUSK',
    name: 'Cobalt Dusk',
    subtitle: 'Blue-hour nocturnal editorial, deep indigo shadows, silver highlights',
    category: 'NIGHT',
    transform: (r, g, b) => {
      let cr = Math.pow(clamp01(r), 1.06) * 0.93;
      let cg = Math.pow(clamp01(g), 1.02) * 0.97;
      let cb = Math.pow(clamp01(b), 0.9) * 1.08;

      [cr, cg, cb] = adjustSaturation(clamp01(cr), clamp01(cg), clamp01(cb), 0.88);
      cr = liftBlacks(filmShoulder(sCurve(cr, 0.32), 0.76, 0.5), 0.014);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.32), 0.76, 0.5), 0.02);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.28), 0.76, 0.5), 0.044);

      return splitTone(cr, cg, cb, [-0.024, -0.004, 0.062], [0.006, 0.012, 0.024], 0.95);
    },
  },
  {
    id: 'y2k-ccd',
    code: 'Y2K-CCD',
    name: 'Y2K Digicam',
    subtitle: 'Cool CCD white balance, punchy contrast, crisp 2000s digital',
    category: 'NIGHT',
    transform: (r, g, b) => {
      let cr = Math.pow(clamp01(r), 1.03) * 0.96;
      let cg = Math.pow(clamp01(g), 0.99) * 1.0;
      let cb = Math.pow(clamp01(b), 0.92) * 1.07;

      cr = sCurve(cr, 0.42);
      cg = sCurve(cg, 0.4);
      cb = sCurve(cb, 0.38);

      [cr, cg, cb] = splitTone(cr, cg, cb, [-0.018, 0.008, 0.046], [-0.012, 0.006, 0.026], 0.9);
      return adjustSaturation(cr, cg, cb, 1.08);
    },
  },
  {
    id: 'neon-seoul',
    code: 'NEON-SEOUL',
    name: 'Neon Cyberpunk',
    subtitle: 'Electric magenta & cyan night streets, deep obsidian shadows',
    category: 'NIGHT',
    transform: (r, g, b) => {
      let [h, s, v] = rgbToHsv(r, g, b);
      const magentaRedW = hueWeight(h, 335, 48);
      const cyanBlueW = hueWeight(h, 198, 52);
      const greenW = hueWeight(h, 118, 42);

      s *= 1 + 0.28 * magentaRedW;
      s *= 1 + 0.24 * cyanBlueW;
      h += 0.06 * greenW;

      let [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      cr = filmShoulder(sCurve(cr, 0.42), 0.78, 0.45);
      cg = filmShoulder(sCurve(cg, 0.38), 0.78, 0.45);
      cb = filmShoulder(sCurve(cb, 0.38), 0.78, 0.45);

      return splitTone(cr, cg, cb, [-0.028, 0.014, 0.062], [0.048, -0.012, 0.042], 0.95);
    },
  },
  {
    id: 'late-diner',
    code: 'LATE-DINER',
    name: 'Midnight Diner',
    subtitle: 'Cozy late-night tungsten gold, rich dark-olive nostalgic shadows',
    category: 'NIGHT',
    transform: (r, g, b) => {
      let cr = Math.pow(clamp01(r), 0.93) * 1.05;
      let cg = Math.pow(clamp01(g), 0.96) * 1.01;
      let cb = Math.pow(clamp01(b), 1.08) * 0.88;

      let [h, s, v] = rgbToHsv(clamp01(cr), clamp01(cg), clamp01(cb));
      const warmW = hueWeight(h, 34, 42);
      s *= 1 + 0.14 * warmW;

      [cr, cg, cb] = hsvToRgb(h, clamp01(s), v);
      cr = liftBlacks(filmShoulder(sCurve(cr, 0.3), 0.72, 0.55), 0.018);
      cg = liftBlacks(filmShoulder(sCurve(cg, 0.28), 0.72, 0.55), 0.026);
      cb = liftBlacks(filmShoulder(sCurve(cb, 0.32), 0.72, 0.55), 0.014);

      return splitTone(cr, cg, cb, [-0.016, 0.028, -0.008], [0.062, 0.036, -0.042], 0.95);
    },
  },

  // ======================== MONO (B&W) ========================
  {
    id: 'acros-100',
    code: 'ACROS-100',
    name: 'Acros 100',
    subtitle: 'Fine-art B&W, dramatic skies, velvety deep blacks, luminous skin',
    category: 'MONO',
    transform: (r, g, b) => {
      // Orange/yellow filter channel weighting for luminous skin & darker skies
      const mono = clamp01(0.42 * r + 0.46 * g + 0.12 * b);
      const curved = liftBlacks(filmShoulder(sCurve(mono, 0.36), 0.78, 0.45), 0.012);
      // Subtle cool-silver archival darkroom tone
      return [
        clamp01(curved * 0.99),
        clamp01(curved),
        clamp01(curved * 1.015),
      ];
    },
  },
  {
    id: 'ilford-hp5',
    code: 'ILFORD-HP5',
    name: 'Ilford HP5',
    subtitle: 'Classic 400-speed matte street monochrome, lifted silver shadows',
    category: 'MONO',
    transform: (r, g, b) => {
      const mono = clamp01(0.3 * r + 0.56 * g + 0.14 * b);
      const curved = liftBlacks(filmShoulder(sCurve(mono, 0.16), 0.72, 0.55), 0.052);
      // Subtle warm silver-gelatin print patina
      return [
        clamp01(curved * 1.015),
        clamp01(curved * 1.005),
        clamp01(curved * 0.98),
      ];
    },
  },
  {
    id: 'leica-mono',
    code: 'LEICA-MONO',
    name: 'Leica Monochrom',
    subtitle: 'High-contrast architectural B&W, obsidian shadows, crisp highlights',
    category: 'MONO',
    transform: (r, g, b) => {
      const mono = clamp01(0.36 * r + 0.52 * g + 0.12 * b);
      const curved = sCurve(sCurve(mono, 0.48), 0.2);
      return [curved, curved, curved];
    },
  },
  {
    id: 'tri-x-400',
    code: 'TRI-X-400',
    name: 'Kodak Tri-X 400',
    subtitle: 'Iconic photojournalism B&W, punchy midtones, crisp silver whites',
    category: 'MONO',
    transform: (r, g, b) => {
      const mono = clamp01(0.38 * r + 0.5 * g + 0.12 * b);
      const curved = liftBlacks(filmShoulder(sCurve(mono, 0.44), 0.8, 0.4), 0.018);
      return [
        clamp01(curved * 1.005),
        clamp01(curved),
        clamp01(curved * 0.992),
      ];
    },
  },
  {
    id: 'sepia-1920',
    code: 'SEPIA-1920',
    name: 'Archival Sepia',
    subtitle: 'Warm vintage darkroom print, espresso shadows, ivory highlights',
    category: 'MONO',
    transform: (r, g, b) => {
      const mono = clamp01(0.34 * r + 0.54 * g + 0.12 * b);
      const curved = liftBlacks(filmShoulder(sCurve(mono, 0.22), 0.74, 0.55), 0.032);
      return [
        clamp01(curved * 1.09 + 0.02),
        clamp01(curved * 0.99 + 0.006),
        clamp01(curved * 0.82),
      ];
    },
  },
];

let cachedBuiltinPresets: LutPreset[] | null = null;

/**
 * Returns all 40 built-in film & cinema 3D LUT presets (33x33x33 tables).
 * Each LUT table is lazily computed and cached on first selection so initial startup stays instant.
 */
export function getBuiltinLutPresets(): LutPreset[] {
  if (cachedBuiltinPresets) {
    return cachedBuiltinPresets;
  }

  cachedBuiltinPresets = BUILTIN_SPECS.map((spec) => {
    const swatches = extractSwatchesDirect(spec.transform);
    let bakedTable: Float32Array | null = null;

    const preset: LutPreset = {
      id: spec.id,
      code: spec.code,
      name: spec.name,
      subtitle: spec.subtitle,
      category: spec.category,
      size: BUILTIN_LUT_SIZE,
      get data(): Float32Array {
        if (!bakedTable) {
          bakedTable = build3DLutTable(BUILTIN_LUT_SIZE, spec.transform);
        }
        return bakedTable;
      },
      swatches,
      isCustom: false,
    };

    return preset;
  });

  return cachedBuiltinPresets;
}
