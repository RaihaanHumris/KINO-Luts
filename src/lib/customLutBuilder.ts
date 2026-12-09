import { extractSwatchesFromLut, formatLutCode } from './cubeParser';
import type { LutPreset } from './types';

export interface CustomLutSettings {
  name: string;
  // Tone
  contrast: number; // -50..50
  fade: number; // 0..100 (matte black lift)
  highlights: number; // -50..50
  shadows: number; // -50..50
  // Color
  temperature: number; // -50 (Cool) .. +50 (Warm)
  tint: number; // -50 (Green) .. +50 (Magenta)
  saturation: number; // -100 (Mono B&W) .. +60 (Vivid)
  // Split Toning
  shadowHue: number; // 0..360 deg
  shadowAmount: number; // 0..100
  highlightHue: number; // 0..360 deg
  highlightAmount: number; // 0..100
}

export const DEFAULT_CUSTOM_LUT_SETTINGS: CustomLutSettings = {
  name: 'MY-FILM',
  contrast: 12,
  fade: 16,
  highlights: -8,
  shadows: 6,
  temperature: 8,
  tint: 0,
  saturation: -6,
  shadowHue: 198,
  shadowAmount: 18,
  highlightHue: 40,
  highlightAmount: 20,
};

export interface CustomStarterBase {
  id: string;
  label: string;
  settings: Omit<CustomLutSettings, 'name'>;
}

export const CUSTOM_STARTER_BASES: CustomStarterBase[] = [
  {
    id: 'neutral',
    label: 'Neutral',
    settings: {
      contrast: 0,
      fade: 0,
      highlights: 0,
      shadows: 0,
      temperature: 0,
      tint: 0,
      saturation: 0,
      shadowHue: 200,
      shadowAmount: 0,
      highlightHue: 40,
      highlightAmount: 0,
    },
  },
  {
    id: 'warm-film',
    label: 'Warm Film',
    settings: {
      contrast: 14,
      fade: 28,
      highlights: -14,
      shadows: 10,
      temperature: 22,
      tint: 4,
      saturation: -8,
      shadowHue: 175,
      shadowAmount: 16,
      highlightHue: 38,
      highlightAmount: 36,
    },
  },
  {
    id: 'airy-jp',
    label: 'Airy Pastel',
    settings: {
      contrast: -10,
      fade: 24,
      highlights: 10,
      shadows: 24,
      temperature: -6,
      tint: -4,
      saturation: -16,
      shadowHue: 195,
      shadowAmount: 28,
      highlightHue: 45,
      highlightAmount: 14,
    },
  },
  {
    id: 'teal-night',
    label: 'Teal Night',
    settings: {
      contrast: 28,
      fade: 10,
      highlights: -8,
      shadows: -12,
      temperature: -12,
      tint: -6,
      saturation: 8,
      shadowHue: 192,
      shadowAmount: 55,
      highlightHue: 28,
      highlightAmount: 48,
    },
  },
  {
    id: 'matte-mono',
    label: 'Matte B&W',
    settings: {
      contrast: 24,
      fade: 32,
      highlights: -10,
      shadows: -4,
      temperature: 0,
      tint: 0,
      saturation: -100,
      shadowHue: 210,
      shadowAmount: 8,
      highlightHue: 42,
      highlightAmount: 8,
    },
  },
];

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

function hueToRgbTint(deg: number): [number, number, number] {
  const h = (((deg % 360) + 360) % 360) / 60;
  const x = 1 - Math.abs((h % 2) - 1);
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 1) [r, g, b] = [1, x, 0];
  else if (h < 2) [r, g, b] = [x, 1, 0];
  else if (h < 3) [r, g, b] = [0, 1, x];
  else if (h < 4) [r, g, b] = [0, x, 1];
  else if (h < 5) [r, g, b] = [x, 0, 1];
  else [r, g, b] = [1, 0, x];
  // Zero-mean offset so split toning shifts chroma without heavily altering overall brightness
  const avg = (r + g + b) / 3;
  return [r - avg, g - avg, b - avg];
}

/**
 * Generates a 3D LUT Float32Array (R fastest -> G -> B) from CustomLutSettings.
 * Use size=17 for <0.5ms real-time slider scrubbing, and size=33 when saving/exporting.
 */
export function buildCustomLutData(settings: CustomLutSettings, size: number): Float32Array {
  const data = new Float32Array(size * size * size * 3);
  const denom = size - 1;

  const tempNorm = settings.temperature / 50; // -1..1
  const tintNorm = settings.tint / 50; // -1..1
  const contrastNorm = settings.contrast / 50; // -1..1
  const fadeLift = (settings.fade / 100) * 0.095; // 0..0.095
  const hiNorm = settings.highlights / 50; // -1..1
  const shNorm = settings.shadows / 50; // -1..1
  const satScale = 1 + settings.saturation / 100; // 0..1.6

  const shTint = hueToRgbTint(settings.shadowHue);
  const hiTint = hueToRgbTint(settings.highlightHue);
  const shStr = (settings.shadowAmount / 100) * 0.14;
  const hiStr = (settings.highlightAmount / 100) * 0.14;

  // Channel white balance multipliers
  const wbR = 1 + tempNorm * 0.14 + tintNorm * 0.07;
  const wbG = 1 - tintNorm * 0.09;
  const wbB = 1 - tempNorm * 0.14 + tintNorm * 0.07;

  let ptr = 0;

  for (let b = 0; b < size; b++) {
    const bf = b / denom;
    for (let g = 0; g < size; g++) {
      const gf = g / denom;
      for (let r = 0; r < size; r++) {
        const rf = r / denom;

        // 1. White balance (Temperature + Tint)
        let cr = clamp01(rf * wbR);
        let cg = clamp01(gf * wbG);
        let cb = clamp01(bf * wbB);

        // 2. Shadows & Highlights selective tonal recovery / boost
        const y0 = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
        const shMask = (1 - smoothstep(0.0, 0.55, y0)) * (1 - y0);
        const hiMask = smoothstep(0.45, 1.0, y0) * y0;
        const toneDelta = shNorm * 0.24 * shMask + hiNorm * 0.22 * hiMask;

        cr = clamp01(cr + toneDelta);
        cg = clamp01(cg + toneDelta);
        cb = clamp01(cb + toneDelta);

        // 3. Film S-curve Contrast
        if (Math.abs(contrastNorm) > 0.001) {
          const cAmt = contrastNorm * 0.65;
          const scR = cr * cr * (3 - 2 * cr);
          const scG = cg * cg * (3 - 2 * cg);
          const scB = cb * cb * (3 - 2 * cb);
          cr = clamp01(lerp(cr, scR, cAmt));
          cg = clamp01(lerp(cg, scG, cAmt));
          cb = clamp01(lerp(cb, scB, cAmt));
        }

        // 4. Saturation (-100 produces clean monochrome)
        if (Math.abs(satScale - 1) > 0.001) {
          const y1 = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
          cr = clamp01(lerp(y1, cr, satScale));
          cg = clamp01(lerp(y1, cg, satScale));
          cb = clamp01(lerp(y1, cb, satScale));
        }

        // 5. Split Toning (Shadows + Highlights)
        if (shStr > 0.0001 || hiStr > 0.0001) {
          const y2 = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
          const shW = (1 - smoothstep(0.05, 0.6, y2)) * shStr;
          const hiW = smoothstep(0.4, 0.95, y2) * hiStr;
          cr = clamp01(cr + shTint[0] * shW + hiTint[0] * hiW);
          cg = clamp01(cg + shTint[1] * shW + hiTint[1] * hiW);
          cb = clamp01(cb + shTint[2] * shW + hiTint[2] * hiW);
        }

        // 6. Matte Film Fade (lifted blacks)
        if (fadeLift > 0.0001) {
          cr = fadeLift + cr * (1 - fadeLift);
          cg = fadeLift + cg * (1 - fadeLift);
          cb = fadeLift + cb * (1 - fadeLift);
        }

        data[ptr++] = clamp01(cr);
        data[ptr++] = clamp01(cg);
        data[ptr++] = clamp01(cb);
      }
    }
  }

  return data;
}

export function buildCustomLutPreset(
  settings: CustomLutSettings,
  options: { id: string; size: number; revision?: number }
): LutPreset {
  const data = buildCustomLutData(settings, options.size);
  const swatches = extractSwatchesFromLut(options.size, data);
  const cleanName = settings.name.trim() || 'MY-FILM';
  const code = formatLutCode(cleanName);

  return {
    id: options.id,
    code,
    name: cleanName,
    subtitle: `Custom ${options.size}³ · T:${settings.temperature >= 0 ? '+' : ''}${settings.temperature} C:${settings.contrast >= 0 ? '+' : ''}${settings.contrast} S:${settings.saturation >= 0 ? '+' : ''}${settings.saturation}`,
    category: 'CUSTOM',
    size: options.size,
    data,
    swatches,
    isCustom: true,
    createdAt: Date.now(),
    revision: options.revision,
  };
}
