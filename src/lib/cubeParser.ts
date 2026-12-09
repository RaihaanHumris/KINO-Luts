import type { ParsedCubeLut } from './types';

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Parses an Adobe .cube 3D LUT file into a normalized Float32Array (R varies fastest, then G, then B).
 * Supports standard LUT_3D_SIZE values (17, 32, 33, 64, and other valid cube sizes 2..65).
 */
export function parseCubeFile(content: string, fallbackName = 'CUSTOM'): ParsedCubeLut {
  const lines = content.split(/\r?\n/);

  let title = fallbackName.replace(/\.cube$/i, '').trim() || 'CUSTOM';
  let size = 0;
  let has1D = false;
  const domainMin: [number, number, number] = [0, 0, 0];
  const domainMax: [number, number, number] = [1, 1, 1];

  const rawValues: number[] = [];

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].trim();
    if (!line || line.startsWith('#')) {
      continue;
    }

    // Strip inline comments
    const commentIdx = line.indexOf('#');
    if (commentIdx !== -1) {
      line = line.slice(0, commentIdx).trim();
      if (!line) continue;
    }

    // Header directives
    const upper = line.toUpperCase();
    if (upper.startsWith('TITLE')) {
      const match = line.match(/^TITLE\s+"?([^"]+)"?/i);
      if (match && match[1].trim()) {
        title = match[1].trim();
      }
      continue;
    }

    if (upper.startsWith('LUT_1D_SIZE')) {
      has1D = true;
      continue;
    }

    if (upper.startsWith('LUT_3D_SIZE')) {
      const parts = line.split(/\s+/);
      const parsedSize = Number.parseInt(parts[1] ?? '', 10);
      if (!Number.isFinite(parsedSize) || parsedSize < 2 || parsedSize > 65) {
        throw new Error('Ukuran LUT_3D_SIZE tidak didukung (gunakan 17, 32, 33, atau 64).');
      }
      size = parsedSize;
      continue;
    }

    if (upper.startsWith('DOMAIN_MIN')) {
      const parts = line.split(/\s+/);
      if (parts.length >= 4) {
        const r = Number.parseFloat(parts[1]);
        const g = Number.parseFloat(parts[2]);
        const b = Number.parseFloat(parts[3]);
        if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
          domainMin[0] = r;
          domainMin[1] = g;
          domainMin[2] = b;
        }
      }
      continue;
    }

    if (upper.startsWith('DOMAIN_MAX')) {
      const parts = line.split(/\s+/);
      if (parts.length >= 4) {
        const r = Number.parseFloat(parts[1]);
        const g = Number.parseFloat(parts[2]);
        const b = Number.parseFloat(parts[3]);
        if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
          domainMax[0] = r;
          domainMax[1] = g;
          domainMax[2] = b;
        }
      }
      continue;
    }

    // Ignore other Adobe/Resolve metadata tokens
    if (
      upper.startsWith('LUT_3D_INPUT_RANGE') ||
      upper.startsWith('LUT_1D_INPUT_RANGE') ||
      upper.startsWith('LUT_IN_VIDEO_RANGE') ||
      upper.startsWith('LUT_OUT_VIDEO_RANGE')
    ) {
      continue;
    }

    // Numeric RGB triplet
    const parts = line.split(/\s+/);
    if (parts.length >= 3) {
      const r = Number.parseFloat(parts[0]);
      const g = Number.parseFloat(parts[1]);
      const b = Number.parseFloat(parts[2]);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        rawValues.push(r, g, b);
      }
    }
  }

  if (size === 0) {
    if (has1D) {
      throw new Error('File .cube ini hanya berisi 1D LUT. KINO memerlukan 3D LUT.');
    }
    throw new Error('Header LUT_3D_SIZE tidak ditemukan dalam file .cube.');
  }

  const expectedCount = size * size * size * 3;
  if (rawValues.length < expectedCount) {
    throw new Error(
      `Data LUT tidak lengkap: ditemukan ${Math.floor(rawValues.length / 3)} entri, seharusnya ${size * size * size}.`
    );
  }

  const data = new Float32Array(expectedCount);
  const rangeR = domainMax[0] - domainMin[0] || 1;
  const rangeG = domainMax[1] - domainMin[1] || 1;
  const rangeB = domainMax[2] - domainMin[2] || 1;
  const needsDomainNorm =
    domainMin[0] !== 0 ||
    domainMin[1] !== 0 ||
    domainMin[2] !== 0 ||
    domainMax[0] !== 1 ||
    domainMax[1] !== 1 ||
    domainMax[2] !== 1;

  for (let i = 0; i < expectedCount; i += 3) {
    let r = rawValues[i];
    let g = rawValues[i + 1];
    let b = rawValues[i + 2];

    if (needsDomainNorm) {
      r = (r - domainMin[0]) / rangeR;
      g = (g - domainMin[1]) / rangeG;
      b = (b - domainMin[2]) / rangeB;
    }

    data[i] = clamp01(r);
    data[i + 1] = clamp01(g);
    data[i + 2] = clamp01(b);
  }

  return {
    title,
    size,
    data,
    domainMin,
    domainMax,
  };
}

/**
 * Converts RGB Float32Array (size^3 * 3) into RGBA Uint8Array (size^3 * 4)
 * ready for WebGL2 TEXTURE_3D upload (RGBA8 gives hardware trilinear LINEAR filtering everywhere).
 */
export function lutToRgbaUint8(data: Float32Array, size: number): Uint8Array {
  const totalVoxels = size * size * size;
  const rgba = new Uint8Array(totalVoxels * 4);
  for (let i = 0; i < totalVoxels; i++) {
    const src = i * 3;
    const dst = i * 4;
    rgba[dst] = Math.round(clamp01(data[src]) * 255);
    rgba[dst + 1] = Math.round(clamp01(data[src + 1]) * 255);
    rgba[dst + 2] = Math.round(clamp01(data[src + 2]) * 255);
    rgba[dst + 3] = 255;
  }
  return rgba;
}

/**
 * Samples a 3D LUT using trilinear interpolation at normalized (r, g, b) in [0, 1].
 */
export function sampleLutTrilinear(
  data: Float32Array,
  size: number,
  r: number,
  g: number,
  b: number
): [number, number, number] {
  const maxIdx = size - 1;
  const rx = clamp01(r) * maxIdx;
  const gx = clamp01(g) * maxIdx;
  const bx = clamp01(b) * maxIdx;

  const r0 = Math.floor(rx);
  const g0 = Math.floor(gx);
  const b0 = Math.floor(bx);
  const r1 = Math.min(r0 + 1, maxIdx);
  const g1 = Math.min(g0 + 1, maxIdx);
  const b1 = Math.min(b0 + 1, maxIdx);

  const fr = rx - r0;
  const fg = gx - g0;
  const fb = bx - b0;

  const idx = (ri: number, gi: number, bi: number) => (bi * size * size + gi * size + ri) * 3;

  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const c000 = data[idx(r0, g0, b0) + c];
    const c100 = data[idx(r1, g0, b0) + c];
    const c010 = data[idx(r0, g1, b0) + c];
    const c110 = data[idx(r1, g1, b0) + c];
    const c001 = data[idx(r0, g0, b1) + c];
    const c101 = data[idx(r1, g0, b1) + c];
    const c011 = data[idx(r0, g1, b1) + c];
    const c111 = data[idx(r1, g1, b1) + c];

    const c00 = c000 + (c100 - c000) * fr;
    const c10 = c010 + (c110 - c010) * fr;
    const c01 = c001 + (c101 - c001) * fr;
    const c11 = c011 + (c111 - c011) * fr;

    const c0 = c00 + (c10 - c00) * fg;
    const c1 = c01 + (c11 - c01) * fg;

    out[c] = clamp01(c0 + (c1 - c0) * fb);
  }
  return out;
}

/**
 * Packs a 3D LUT into a 2D horizontal strip texture (width = targetSize * targetSize, height = targetSize)
 * for WebGL1 fallback. Downsamples safely if size^2 exceeds GPU MAX_TEXTURE_SIZE.
 */
export function lutToWebGL1Strip(
  data: Float32Array,
  size: number,
  maxTextureSize: number
): { pixels: Uint8Array; effectiveSize: number; width: number; height: number } {
  let effectiveSize = size;
  while (effectiveSize * effectiveSize > maxTextureSize && effectiveSize > 17) {
    effectiveSize = effectiveSize > 33 ? 33 : 17;
  }

  const width = effectiveSize * effectiveSize;
  const height = effectiveSize;
  const pixels = new Uint8Array(width * height * 4);

  const denom = effectiveSize - 1;

  for (let b = 0; b < effectiveSize; b++) {
    for (let g = 0; g < effectiveSize; g++) {
      for (let r = 0; r < effectiveSize; r++) {
        let outR: number;
        let outG: number;
        let outB: number;

        if (effectiveSize === size) {
          const src = (b * size * size + g * size + r) * 3;
          outR = data[src];
          outG = data[src + 1];
          outB = data[src + 2];
        } else {
          [outR, outG, outB] = sampleLutTrilinear(data, size, r / denom, g / denom, b / denom);
        }

        const x = b * effectiveSize + r;
        const y = g;
        const dst = (y * width + x) * 4;
        pixels[dst] = Math.round(clamp01(outR) * 255);
        pixels[dst + 1] = Math.round(clamp01(outG) * 255);
        pixels[dst + 2] = Math.round(clamp01(outB) * 255);
        pixels[dst + 3] = 255;
      }
    }
  }

  return { pixels, effectiveSize, width, height };
}

function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) =>
    Math.round(clamp01(v) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

/**
 * Extracts 3 authentic representative color tones (shadow, midtone/foliage-skin, highlight)
 * by passing canonical neutral/editorial reference colors through the 3D LUT.
 */
export function extractSwatchesFromLut(
  size: number,
  data: Float32Array
): [string, string, string] {
  const shadow = sampleLutTrilinear(data, size, 0.14, 0.16, 0.19);
  const midtone = sampleLutTrilinear(data, size, 0.64, 0.56, 0.49);
  const highlight = sampleLutTrilinear(data, size, 0.86, 0.89, 0.91);
  return [
    rgbToHex(shadow[0], shadow[1], shadow[2]),
    rgbToHex(midtone[0], midtone[1], midtone[2]),
    rgbToHex(highlight[0], highlight[1], highlight[2]),
  ];
}

/**
 * Formats a clean monospace LUT code (max 11 chars) from an arbitrary filename or TITLE.
 */
export function formatLutCode(rawTitle: string): string {
  const cleaned = rawTitle
    .replace(/\.cube$/i, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!cleaned) return 'CUSTOM-LUT';
  return cleaned.slice(0, 11);
}

/**
 * Serializes a 3D LUT Float32Array into a valid standard Adobe .cube text file.
 */
export function serializeLutToCube(title: string, size: number, data: Float32Array): string {
  const safeTitle = title.replace(/"/g, '').trim() || 'KINO CUSTOM';
  const lines: string[] = [
    '# Created with KINO 3D LUT Studio',
    `TITLE "${safeTitle}"`,
    `LUT_3D_SIZE ${size}`,
    'DOMAIN_MIN 0.0 0.0 0.0',
    'DOMAIN_MAX 1.0 1.0 1.0',
    '',
  ];

  const total = size * size * size;
  for (let i = 0; i < total; i++) {
    const idx = i * 3;
    lines.push(
      `${data[idx].toFixed(6)} ${data[idx + 1].toFixed(6)} ${data[idx + 2].toFixed(6)}`
    );
  }
  return lines.join('\n');
}

