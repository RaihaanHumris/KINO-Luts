export type AspectRatio = '4:3' | '9:16' | '16:9' | '1:1';

export type GrainLevel = 'OFF' | 'LOW' | 'HIGH';

export type LutCategory =
  | 'ALL'
  | 'JAPANESE'
  | '90S FILM'
  | 'CINEMA'
  | 'KOREAN'
  | 'NIGHT'
  | 'MONO'
  | 'CUSTOM';

export type PresetCategory = Exclude<LutCategory, 'ALL'>;

export type FacingMode = 'environment' | 'user';

export type CaptureMode = 'photo' | 'video';

export interface ParsedCubeLut {
  title: string;
  size: number;
  data: Float32Array; // length = size * size * size * 3, R fastest -> G -> B
  domainMin: [number, number, number];
  domainMax: [number, number, number];
}

export interface LutPreset {
  id: string;
  code: string;
  name: string;
  subtitle: string;
  category: PresetCategory;
  size: number;
  data: Float32Array;
  swatches: [string, string, string];
  isCustom?: boolean;
  createdAt?: number;
  revision?: number;
}

export interface CapturedPhoto {
  id: string;
  mediaType: 'photo' | 'video';
  mimeType: string;
  blob: Blob;
  url: string;
  thumbnailUrl?: string;
  durationSec?: number;
  width: number;
  height: number;
  lutCode: string;
  lutName: string;
  aspectRatio: AspectRatio;
  intensity: number;
  exposure: number;
  grain: GrainLevel;
  timestamp: number;
}

export interface ToastMessage {
  id: string;
  text: string;
  type: 'info' | 'error' | 'success';
}

export const ASPECT_RATIOS: AspectRatio[] = ['4:3', '9:16', '16:9', '1:1'];

export const GRAIN_LEVELS: GrainLevel[] = ['OFF', 'LOW', 'HIGH'];

export const LUT_CATEGORIES: LutCategory[] = [
  'ALL',
  'JAPANESE',
  '90S FILM',
  'CINEMA',
  'KOREAN',
  'NIGHT',
  'MONO',
  'CUSTOM',
];

export function getAspectRatioValue(ratio: AspectRatio): number {
  switch (ratio) {
    case '4:3':
      return 4 / 3;
    case '9:16':
      return 9 / 16;
    case '16:9':
      return 16 / 9;
    case '1:1':
      return 1;
  }
}

export function getGrainUniformValue(grain: GrainLevel): number {
  switch (grain) {
    case 'OFF':
      return 0;
    case 'LOW':
      return 0.036;
    case 'HIGH':
      return 0.082;
  }
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
