import React from 'react';
import {
  Camera,
  FileUp,
  Image as ImageIcon,
  Mic,
  MicOff,
  Play,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import {
  formatDuration,
  LUT_CATEGORIES,
  type CapturedPhoto,
  type CaptureMode,
  type GrainLevel,
  type LutCategory,
  type LutPreset,
} from '../lib/types';

interface BottomControlDeckProps {
  intensity: number; // 0..1
  onIntensityChange: (val: number) => void;
  grain: GrainLevel;
  onCycleGrain: () => void;
  activeCategory: LutCategory;
  onCategoryChange: (cat: LutCategory) => void;
  presets: LutPreset[];
  activeLutId: string;
  onSelectLut: (preset: LutPreset) => void;
  onDeleteCustomLut: (id: string) => void;
  latestPhoto: CapturedPhoto | null;
  photoCount: number;
  onOpenGalleryModal: () => void;
  captureMode: CaptureMode;
  onCaptureModeChange: (mode: CaptureMode) => void;
  includeAudio: boolean;
  onToggleAudio: () => void;
  isRecording: boolean;
  recordingSeconds: number;
  onCapture: () => void;
  isCapturing: boolean;
  canCapture: boolean;
  onImportCubeClick: () => void;
  onOpenCustomStudio: () => void;
  onFlipCamera: () => void;
  isPhotoMode: boolean;
  onReturnToCamera: () => void;
}

export const BottomControlDeck: React.FC<BottomControlDeckProps> = ({
  intensity,
  onIntensityChange,
  grain,
  onCycleGrain,
  activeCategory,
  onCategoryChange,
  presets,
  activeLutId,
  onSelectLut,
  onDeleteCustomLut,
  latestPhoto,
  photoCount,
  onOpenGalleryModal,
  captureMode,
  onCaptureModeChange,
  includeAudio,
  onToggleAudio,
  isRecording,
  recordingSeconds,
  onCapture,
  isCapturing,
  canCapture,
  onImportCubeClick,
  onOpenCustomStudio,
  onFlipCamera,
  isPhotoMode,
  onReturnToCamera,
}) => {
  const intensityPercent = Math.round(intensity * 100);
  const latestThumbSrc = latestPhoto
    ? latestPhoto.mediaType === 'video'
      ? latestPhoto.thumbnailUrl
      : latestPhoto.url
    : undefined;

  return (
    <section
      aria-label="Panel Kontrol Kamera"
      className="shrink-0 w-full bg-optical-grid border-t border-[#E2E8F0] z-20 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
    >
      <div className="w-full max-w-3xl mx-auto flex flex-col">
        {/* Row 1: Thin LUT Intensity Slider (0-100%, default 85%) + GRAIN toggle */}
        <div className="px-3.5 sm:px-5 pt-2 pb-1 flex items-center gap-3">
          <div className="flex items-center gap-2.5 flex-1 min-w-0">
            <label
              htmlFor="kino-lut-intensity"
              className="font-mono text-[10px] font-medium tracking-[0.08em] text-[#64748B] uppercase shrink-0"
            >
              LUT
            </label>
            <input
              id="kino-lut-intensity"
              type="range"
              min={0}
              max={100}
              step={1}
              value={intensityPercent}
              onChange={(e) => onIntensityChange(Number(e.target.value) / 100)}
              className="kino-slider flex-1 min-w-0"
            />
            <span className="font-mono text-[11px] font-medium tabular-nums text-[#0F172A] w-8 text-right shrink-0">
              {intensityPercent}%
            </span>
          </div>

          <span className="h-3.5 w-px bg-[#E2E8F0] shrink-0" aria-hidden="true" />

          <button
            type="button"
            onClick={onCycleGrain}
            title="Ubah intensitas film grain (OFF / LOW / HIGH)"
            className={`h-7 px-2 border font-mono text-[10px] font-medium tracking-[0.05em] transition flex items-center gap-1 whitespace-nowrap shrink-0 active:scale-[0.97] ${
              grain === 'OFF'
                ? 'border-[#E2E8F0] bg-white text-[#64748B] hover:text-[#0F172A]'
                : 'border-[#0F172A] bg-[#0F172A] text-white'
            }`}
          >
            <span>GRAIN</span>
            <span className={grain === 'OFF' ? 'text-[#0F172A]' : 'text-[#FCA5A5]'}>
              {grain}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenCustomStudio}
            title="Buat dan atur Custom LUT sendiri"
            className="h-7 px-2 border border-[#E2E8F0] bg-white hover:border-[#0F172A] text-[#0F172A] font-mono text-[10px] font-medium tracking-[0.05em] transition flex items-center gap-1 whitespace-nowrap shrink-0 active:scale-[0.97]"
          >
            <SlidersHorizontal className="w-3 h-3 text-[#DC2626]" strokeWidth={1.8} />
            <span>CUSTOM</span>
          </button>
        </div>

        {/* Row 2: Category Tabs */}
        <div
          role="tablist"
          aria-label="Kategori Preset LUT"
          className="px-3.5 sm:px-5 flex items-center gap-4 overflow-x-auto no-scrollbar border-b border-[#E2E8F0]"
        >
          {LUT_CATEGORIES.map((category) => {
            const isActive = activeCategory === category;
            return (
              <button
                key={category}
                role="tab"
                type="button"
                aria-selected={isActive}
                onClick={() => onCategoryChange(category)}
                className={`relative py-2 text-[11px] tracking-[0.05em] whitespace-nowrap shrink-0 transition-colors ${
                  isActive
                    ? 'font-semibold text-[#0F172A]'
                    : 'font-medium text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {category}
                {isActive && (
                  <span
                    className="absolute left-0 right-0 bottom-0 h-[2px] bg-[#DC2626]"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Row 3: Horizontal LUT Preset Carousel */}
        <div className="px-3.5 sm:px-5 py-2 overflow-x-auto no-scrollbar">
          {presets.length === 0 ? (
            <div className="h-[74px] flex items-center justify-between gap-2.5 px-3 border border-dashed border-[#CBD5E1] bg-white/80">
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#0F172A] truncate">
                  Belum ada custom LUT
                </p>
                <p className="text-[11px] text-[#64748B] truncate">
                  Buat LUT dengan settingan sendiri atau impor file .cube.
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={onOpenCustomStudio}
                  className="h-8 px-2.5 bg-[#0F172A] text-white text-[11px] font-medium whitespace-nowrap flex items-center gap-1 hover:bg-slate-800 transition"
                >
                  <SlidersHorizontal className="w-3 h-3 text-[#FCA5A5]" strokeWidth={1.8} />
                  <span>Buat LUT</span>
                </button>
                <button
                  type="button"
                  onClick={onImportCubeClick}
                  className="h-8 px-2.5 border border-[#E2E8F0] bg-white text-[#0F172A] text-[11px] font-medium whitespace-nowrap flex items-center gap-1 hover:bg-[#F8FAFC] transition"
                >
                  <FileUp className="w-3 h-3" strokeWidth={1.75} />
                  <span>.cube</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-stretch gap-2 snap-x snap-mandatory">
              {activeCategory === 'CUSTOM' && (
                <button
                  type="button"
                  onClick={onOpenCustomStudio}
                  title="Buat Custom LUT baru"
                  className="snap-start shrink-0 w-[74px] h-[74px] rounded-[6px] border border-dashed border-[#94A3B8] bg-white hover:border-[#0F172A] flex flex-col items-center justify-center gap-1 text-[#0F172A] transition active:scale-[0.97]"
                >
                  <Plus className="w-4 h-4 text-[#DC2626]" strokeWidth={2} />
                  <span className="font-mono text-[9px] font-semibold tracking-tight">
                    BUAT LUT
                  </span>
                </button>
              )}
              {presets.map((preset) => {
                const isSelected = preset.id === activeLutId;
                return (
                  <div
                    key={preset.id}
                    className="relative snap-start shrink-0 group"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectLut(preset)}
                      title={`${preset.name} — ${preset.subtitle}`}
                      className={`relative w-[74px] h-[74px] rounded-[6px] bg-white border overflow-hidden flex flex-col justify-between transition active:scale-[0.97] ${
                        isSelected
                          ? 'border-[#0F172A]'
                          : 'border-[#E2E8F0] hover:border-[#94A3B8]'
                      }`}
                    >
                      {/* Optical 3-Band Tone Preview Swatch derived from the 3D LUT */}
                      <div className="w-full flex-1 flex flex-col overflow-hidden">
                        <div
                          className="w-full h-3/5"
                          style={{
                            background: `linear-gradient(120deg, ${preset.swatches[0]} 0%, ${preset.swatches[1]} 52%, ${preset.swatches[2]} 100%)`,
                          }}
                        />
                        <div className="w-full h-2/5 grid grid-cols-3 border-t border-black/5">
                          <span style={{ backgroundColor: preset.swatches[0] }} />
                          <span style={{ backgroundColor: preset.swatches[1] }} />
                          <span style={{ backgroundColor: preset.swatches[2] }} />
                        </div>
                      </div>

                      {/* Monospace LUT Code Label */}
                      <div className="w-full px-1 py-1 bg-white border-t border-[#F1F5F9] flex items-center justify-center">
                        <span
                          className={`font-mono text-[9px] leading-none tracking-[0.02em] truncate ${
                            isSelected ? 'font-semibold text-[#0F172A]' : 'font-medium text-[#64748B]'
                          }`}
                        >
                          {preset.code}
                        </span>
                      </div>

                      {/* Active Red Camera Hairline Indicator */}
                      {isSelected && (
                        <span
                          className="absolute left-0 right-0 bottom-0 h-[2.5px] bg-[#DC2626]"
                          aria-hidden="true"
                        />
                      )}
                    </button>

                    {/* Delete button for user-imported Custom LUTs */}
                    {preset.isCustom && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteCustomLut(preset.id);
                        }}
                        title={`Hapus custom LUT ${preset.code}`}
                        aria-label={`Hapus ${preset.code}`}
                        className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-white border border-[#E2E8F0] text-[#64748B] hover:text-[#DC2626] hover:border-[#DC2626] flex items-center justify-center transition"
                      >
                        <Trash2 className="w-2.5 h-2.5" strokeWidth={2} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Row 4: Mode Selector (FOTO / VIDEO) + Optional Mic Toggle */}
        <div className="px-4 sm:px-6 pt-0.5 pb-1 flex items-center justify-between gap-2">
          <div className="w-20 flex items-center justify-start">
            {captureMode === 'video' && (
              <button
                type="button"
                disabled={isRecording}
                onClick={onToggleAudio}
                title={
                  isRecording
                    ? 'Pengaturan mikrofon terkunci saat merekam'
                    : includeAudio
                      ? 'Mikrofon aktif (ketuk untuk bisukan)'
                      : 'Mikrofon mati (ketuk untuk aktifkan)'
                }
                aria-label={includeAudio ? 'Matikan mikrofon' : 'Aktifkan mikrofon'}
                className={`h-7 px-2 border font-mono text-[10px] font-medium tracking-[0.04em] transition flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50 ${
                  includeAudio
                    ? 'border-[#E2E8F0] bg-white text-[#0F172A] hover:border-[#0F172A]'
                    : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]'
                }`}
              >
                {includeAudio ? (
                  <Mic className="w-3 h-3 text-[#DC2626]" strokeWidth={1.8} />
                ) : (
                  <MicOff className="w-3 h-3 text-[#94A3B8]" strokeWidth={1.8} />
                )}
                <span>{includeAudio ? 'MIC' : 'MUTE'}</span>
              </button>
            )}
          </div>

          <div
            role="tablist"
            aria-label="Mode Pengambilan Kamera"
            className="flex items-center gap-5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={captureMode === 'photo'}
              disabled={isRecording}
              onClick={() => onCaptureModeChange('photo')}
              className={`relative py-1 font-mono text-[11px] tracking-[0.08em] uppercase transition-colors whitespace-nowrap disabled:opacity-45 ${
                captureMode === 'photo'
                  ? 'font-semibold text-[#0F172A]'
                  : 'font-medium text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              FOTO
              {captureMode === 'photo' && (
                <span
                  className="absolute left-0 right-0 bottom-0 h-[2px] bg-[#DC2626]"
                  aria-hidden="true"
                />
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={captureMode === 'video'}
              disabled={isRecording}
              onClick={() => onCaptureModeChange('video')}
              className={`relative py-1 font-mono text-[11px] tracking-[0.08em] uppercase transition-colors whitespace-nowrap disabled:opacity-45 ${
                captureMode === 'video'
                  ? 'font-semibold text-[#0F172A]'
                  : 'font-medium text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              VIDEO
              {captureMode === 'video' && (
                <span
                  className="absolute left-0 right-0 bottom-0 h-[2px] bg-[#DC2626]"
                  aria-hidden="true"
                />
              )}
            </button>
          </div>

          <div className="w-20 flex items-center justify-end">
            {isRecording && (
              <span className="font-mono text-[10px] font-semibold tabular-nums text-[#DC2626]">
                {formatDuration(recordingSeconds)}
              </span>
            )}
          </div>
        </div>

        {/* Row 5: Primary Shutter Dock */}
        <div className="px-4 sm:px-6 pt-0.5 pb-2 flex items-center justify-between gap-4">
          {/* Left: Last Captured Media Thumbnail */}
          <div className="w-24 flex items-center justify-start">
            <button
              type="button"
              onClick={onOpenGalleryModal}
              disabled={!latestPhoto || isRecording}
              title={
                latestPhoto
                  ? latestPhoto.mediaType === 'video'
                    ? 'Lihat & Simpan Video Terakhir'
                    : 'Lihat & Simpan Foto Terakhir'
                  : 'Belum ada foto atau video yang diambil'
              }
              aria-label="Buka pratinjau hasil media"
              className={`relative w-12 h-12 rounded-[6px] border overflow-hidden flex items-center justify-center transition ${
                latestPhoto && !isRecording
                  ? 'border-[#0F172A] bg-[#09090B] active:scale-[0.95] cursor-pointer'
                  : 'border-[#E2E8F0] bg-white text-[#94A3B8] cursor-default opacity-60'
              }`}
            >
              {latestPhoto ? (
                <>
                  {latestThumbSrc ? (
                    <img
                      src={latestThumbSrc}
                      alt={`Hasil ${latestPhoto.mediaType === 'video' ? 'video' : 'foto'} ${latestPhoto.lutCode}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Play className="w-4 h-4 text-white fill-white" />
                  )}
                  {latestPhoto.mediaType === 'video' && (
                    <span className="absolute top-0.5 left-0.5 w-4 h-4 bg-[#09090B]/75 flex items-center justify-center">
                      <Play className="w-2.5 h-2.5 text-white fill-white" />
                    </span>
                  )}
                  {photoCount > 1 && (
                    <span className="absolute bottom-0.5 right-0.5 px-1 bg-[#09090B]/80 font-mono text-[9px] tabular-nums text-white leading-tight">
                      {photoCount}
                    </span>
                  )}
                </>
              ) : (
                <ImageIcon className="w-4 h-4" strokeWidth={1.5} />
              )}
            </button>
          </div>

          {/* Center: Tactile Mechanical 66px Shutter / Video Record Button */}
          <button
            type="button"
            onClick={onCapture}
            disabled={!canCapture || isCapturing}
            aria-label={
              captureMode === 'video'
                ? isRecording
                  ? 'Hentikan Rekaman Video'
                  : 'Mulai Rekam Video'
                : isPhotoMode
                  ? 'Simpan Hasil Edit Foto'
                  : 'Ambil Foto'
            }
            className={`relative w-[66px] h-[66px] rounded-full border-2 bg-white p-[4px] flex items-center justify-center transition-transform duration-100 active:scale-[0.93] ${
              isRecording ? 'border-[#DC2626]' : 'border-[#0F172A]'
            } ${!canCapture ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}
          >
            {captureMode === 'video' ? (
              <span
                className={`transition-all duration-150 bg-[#DC2626] ${
                  isRecording
                    ? 'w-6 h-6 rounded-[4px]'
                    : 'w-full h-full rounded-full hover:bg-[#B91C1C]'
                }`}
              />
            ) : (
              <span
                className={`w-full h-full rounded-full border border-[#CBD5E1] transition-colors duration-100 ${
                  isCapturing ? 'bg-[#DC2626] border-[#DC2626]' : 'bg-white hover:bg-[#F8FAFC]'
                }`}
              />
            )}
          </button>

          {/* Right: Import .cube & Flip Camera */}
          <div className="w-24 flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={onImportCubeClick}
              disabled={isRecording}
              title="Import file 3D LUT (.cube)"
              aria-label="Import file .cube"
              className="h-11 px-2 border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] active:scale-[0.96] disabled:opacity-45 disabled:cursor-not-allowed transition flex flex-col items-center justify-center gap-0.5 text-[#0F172A] shrink-0"
            >
              <FileUp className="w-3.5 h-3.5" strokeWidth={1.6} />
              <span className="font-mono text-[8px] font-medium tracking-tight leading-none text-[#64748B]">
                .CUBE
              </span>
            </button>

            <button
              type="button"
              onClick={isPhotoMode ? onReturnToCamera : onFlipCamera}
              title={isPhotoMode ? 'Kembali ke Kamera Live' : 'Putar Kamera (Depan / Belakang)'}
              aria-label={isPhotoMode ? 'Kembali ke Kamera Live' : 'Flip Camera'}
              className="w-11 h-11 border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] active:scale-[0.96] transition flex items-center justify-center text-[#0F172A] shrink-0"
            >
              {isPhotoMode ? (
                <Camera className="w-4 h-4 text-[#DC2626]" strokeWidth={1.6} />
              ) : (
                <RefreshCw className="w-4 h-4" strokeWidth={1.6} />
              )}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
