import React from 'react';
import { Camera, Grid3X3, ImagePlus } from 'lucide-react';
import type { AspectRatio } from '../lib/types';
import type { CameraStatusInfo } from './CameraCanvas';
import { PWAInstallButton } from './PWAInstallButton';

interface TopBarProps {
  cameraStatus: CameraStatusInfo;
  aspectRatio: AspectRatio;
  onCycleAspectRatio: () => void;
  showGrid: boolean;
  onToggleGrid: () => void;
  onUploadPhotoClick: () => void;
  isPhotoMode: boolean;
  isRecording: boolean;
  onReturnToCamera: () => void;
}

function formatResolutionReadout(status: CameraStatusInfo): string {
  if (status.mode === 'loading') return 'INIT';
  if (status.mode === 'error') return 'STANDBY';

  const maxDim = Math.max(status.width, status.height);
  if (status.mode === 'live') {
    if (maxDim >= 3840) return '4K UHD';
    if (maxDim >= 2560) return '2.5K';
    if (maxDim >= 1920) return '1080P';
    if (maxDim >= 1280) return '720P';
    if (status.width > 0) return `${status.width}×${status.height}`;
    return 'LIVE';
  }

  if (status.mode === 'chart') {
    return 'CHART · 1600×1200';
  }

  return status.width > 0 ? `IMG · ${status.width}×${status.height}` : 'PHOTO';
}

export const TopBar: React.FC<TopBarProps> = ({
  cameraStatus,
  aspectRatio,
  onCycleAspectRatio,
  showGrid,
  onToggleGrid,
  onUploadPhotoClick,
  isPhotoMode,
  isRecording,
  onReturnToCamera,
}) => {
  const resolutionLabel = formatResolutionReadout(cameraStatus);

  return (
    <header className="h-12 shrink-0 w-full bg-optical-grid border-b border-[#E2E8F0] px-3 sm:px-5 flex items-center justify-between gap-2 z-20">
      {/* Left: Brand Wordmark & Live Active Optical Readout */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-baseline whitespace-nowrap shrink-0">
          <span className="text-[15px] font-bold tracking-[-0.03em] text-[#0F172A]">
            KINO
          </span>
          <span className="font-mono text-[12px] font-semibold tracking-tight text-[#DC2626]">
            .LUT
          </span>
        </div>

        <span className="h-3.5 w-px bg-[#E2E8F0] shrink-0" aria-hidden="true" />

        <div className="flex items-center gap-1.5 min-w-0 font-mono text-[11px] tabular-nums text-[#64748B] truncate">
          {cameraStatus.mode === 'live' && (
            <span
              className="w-1.5 h-1.5 rounded-full bg-[#DC2626] shrink-0"
              aria-hidden="true"
            />
          )}
          <span className="truncate">{resolutionLabel}</span>
        </div>
      </div>

      {/* Right: Optical Utility Controls */}
      <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
        <PWAInstallButton />

        {isPhotoMode && (
          <button
            type="button"
            onClick={onReturnToCamera}
            title="Kembali ke Kamera Live"
            className="h-9 px-2 border border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F8FAFC] active:scale-[0.98] transition flex items-center gap-1 text-[11px] font-medium whitespace-nowrap shrink-0"
          >
            <Camera className="w-3.5 h-3.5 text-[#DC2626]" strokeWidth={1.75} />
            <span className="hidden sm:inline">Live</span>
          </button>
        )}

        {/* Aspect Ratio Cycle */}
        <button
          type="button"
          disabled={isRecording}
          onClick={onCycleAspectRatio}
          title={
            isRecording
              ? 'Rasio aspek terkunci saat merekam video'
              : `Rasio Aspek: ${aspectRatio} (klik untuk ganti)`
          }
          aria-label={`Ubah rasio aspek, saat ini ${aspectRatio}`}
          className="h-9 min-w-[44px] px-2.5 border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] active:scale-[0.98] disabled:opacity-45 disabled:cursor-not-allowed transition font-mono text-[11px] font-medium tabular-nums text-[#0F172A] flex items-center justify-center whitespace-nowrap shrink-0"
        >
          {aspectRatio}
        </button>

        {/* Grid 3x3 Toggle */}
        <button
          type="button"
          onClick={onToggleGrid}
          title={showGrid ? 'Sembunyikan Grid 3x3' : 'Tampilkan Grid 3x3'}
          aria-label="Toggle Grid 3x3"
          aria-pressed={showGrid}
          className={`h-9 w-9 border transition flex items-center justify-center shrink-0 active:scale-[0.96] ${
            showGrid
              ? 'border-[#0F172A] bg-[#0F172A] text-white'
              : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F8FAFC]'
          }`}
        >
          <Grid3X3 className="w-4 h-4" strokeWidth={1.6} />
        </button>

        {/* Upload Photo from Gallery */}
        <button
          type="button"
          disabled={isRecording}
          onClick={onUploadPhotoClick}
          title={isRecording ? 'Hentikan rekaman sebelum mengunggah foto' : 'Upload Foto dari Galeri'}
          aria-label="Upload Foto dari Galeri"
          className="h-9 px-2.5 sm:px-3 border border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F8FAFC] active:scale-[0.98] disabled:opacity-45 disabled:cursor-not-allowed transition flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0"
        >
          <ImagePlus className="w-4 h-4" strokeWidth={1.6} />
          <span className="hidden sm:inline">Upload Foto</span>
        </button>
      </div>
    </header>
  );
};
