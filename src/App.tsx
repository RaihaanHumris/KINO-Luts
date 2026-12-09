import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BottomControlDeck } from './components/BottomControlDeck';
import {
  CameraCanvas,
  type CameraCanvasHandle,
  type CameraStatusInfo,
} from './components/CameraCanvas';
import { PhotoPreviewModal } from './components/PhotoPreviewModal';
import { TopBar } from './components/TopBar';
import { createCalibrationChartCanvas } from './lib/calibrationChart';
import {
  extractSwatchesFromLut,
  formatLutCode,
  parseCubeFile,
} from './lib/cubeParser';
import { getBuiltinLutPresets } from './lib/lutPresets';
import {
  deleteCustomLut,
  loadCustomLuts,
  saveCustomLut,
} from './lib/lutStorage';
import { playShutterSound } from './lib/shutterAudio';
import {
  ASPECT_RATIOS,
  GRAIN_LEVELS,
  type AspectRatio,
  type CapturedPhoto,
  type FacingMode,
  type GrainLevel,
  type LutCategory,
  type LutPreset,
  type ToastMessage,
} from './lib/types';

export default function App() {
  // Initialize 9 built-in 33x33x33 procedural 3D LUT presets synchronously
  const builtinPresets = useMemo(() => getBuiltinLutPresets(), []);

  const [customPresets, setCustomPresets] = useState<LutPreset[]>([]);
  const [activeCategory, setActiveCategory] = useState<LutCategory>('ALL');
  const [activeLutId, setActiveLutId] = useState<string>(builtinPresets[0].id);

  // Camera & grading controls (default intensity: 85%)
  const [intensity, setIntensity] = useState<number>(0.85);
  const [exposure, setExposure] = useState<number>(0);
  const [grain, setGrain] = useState<GrainLevel>('OFF');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('4:3');
  const [showGrid, setShowGrid] = useState<boolean>(false);
  const [facingMode, setFacingMode] = useState<FacingMode>('environment');

  // Gallery upload / Calibration Chart photo edit state
  const [uploadedSource, setUploadedSource] = useState<
    HTMLImageElement | HTMLCanvasElement | null
  >(null);
  const [isCalibrationMode, setIsCalibrationMode] = useState<boolean>(false);

  // Capture & session gallery state
  const [capturedPhotos, setCapturedPhotos] = useState<CapturedPhoto[]>([]);
  const [previewPhotoId, setPreviewPhotoId] = useState<string | null>(null);
  const [isCapturing, setIsCapturing] = useState<boolean>(false);
  const [isFlashing, setIsFlashing] = useState<boolean>(false);
  const [cameraStatus, setCameraStatus] = useState<CameraStatusInfo>({
    mode: 'loading',
    width: 0,
    height: 0,
    webglVersion: 2,
  });

  // Subtle toast notification
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const cameraRef = useRef<CameraCanvasHandle | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const cubeInputRef = useRef<HTMLInputElement | null>(null);
  const capturedUrlsRef = useRef<string[]>([]);

  const showToast = useCallback(
    (text: string, type: ToastMessage['type'] = 'info') => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      setToast({ id: String(Date.now()), text, type });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
      }, 3200);
    },
    []
  );

  // Load persisted custom .cube LUTs from IndexedDB on mount
  useEffect(() => {
    let active = true;
    loadCustomLuts().then((loaded) => {
      if (active && loaded.length > 0) {
        setCustomPresets(loaded);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Revoke object URLs on unmount to keep memory clean
  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      capturedUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  const allPresets = useMemo(
    () => [...builtinPresets, ...customPresets],
    [builtinPresets, customPresets]
  );

  const visiblePresets = useMemo(() => {
    if (activeCategory === 'ALL') return allPresets;
    if (activeCategory === 'CUSTOM') return customPresets;
    return builtinPresets.filter((p) => p.category === activeCategory);
  }, [activeCategory, allPresets, builtinPresets, customPresets]);

  const activeLut = useMemo(() => {
    return allPresets.find((p) => p.id === activeLutId) ?? builtinPresets[0];
  }, [allPresets, activeLutId, builtinPresets]);

  const handleCycleAspectRatio = useCallback(() => {
    setAspectRatio((prev) => {
      const idx = ASPECT_RATIOS.indexOf(prev);
      return ASPECT_RATIOS[(idx + 1) % ASPECT_RATIOS.length];
    });
  }, []);

  const handleCycleGrain = useCallback(() => {
    setGrain((prev) => {
      const idx = GRAIN_LEVELS.indexOf(prev);
      return GRAIN_LEVELS[(idx + 1) % GRAIN_LEVELS.length];
    });
  }, []);

  const handleFlipCamera = useCallback(() => {
    setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
  }, []);

  const handleReturnToCamera = useCallback(() => {
    setUploadedSource(null);
    setIsCalibrationMode(false);
    setExposure(0);
  }, []);

  const handleEnableCalibrationChart = useCallback(() => {
    const chartCanvas = createCalibrationChartCanvas(1600, 1200);
    setUploadedSource(chartCanvas);
    setIsCalibrationMode(true);
    showToast('Mode Color Chart aktif — uji semua 3D LUT secara real-time.', 'info');
  }, [showToast]);

  // Handle Gallery Photo Upload (JPEG / PNG / WebP)
  const handlePhotoFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;

      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(objectUrl);
        setUploadedSource(img);
        setIsCalibrationMode(false);
        setExposure(0);
        showToast(
          `Foto dimuat (${img.naturalWidth}×${img.naturalHeight}). Tekan shutter untuk simpan hasil LUT.`,
          'success'
        );
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        showToast('Gagal memuat gambar. Pastikan format JPEG, PNG, atau WebP.', 'error');
      };
      img.src = objectUrl;
    },
    [showToast]
  );

  // Handle Custom .cube 3D LUT File Import -> Parse -> IndexedDB
  const handleCubeFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;

      try {
        const text = await file.text();
        const parsed = parseCubeFile(text, file.name);
        const swatches = extractSwatchesFromLut(parsed.size, parsed.data);
        const code = formatLutCode(parsed.title || file.name);

        const newPreset: LutPreset = {
          id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          code,
          name: parsed.title || code,
          subtitle: `Custom ${parsed.size}³ .cube 3D LUT`,
          category: 'CUSTOM',
          size: parsed.size,
          data: parsed.data,
          swatches,
          isCustom: true,
          createdAt: Date.now(),
        };

        try {
          await saveCustomLut(newPreset);
        } catch {
          // Even if IndexedDB is blocked in private mode, keep it active in session
        }

        setCustomPresets((prev) => [newPreset, ...prev]);
        setActiveCategory('CUSTOM');
        setActiveLutId(newPreset.id);
        showToast(`LUT ${code} (${parsed.size}³) berhasil diimpor.`, 'success');
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'File .cube tidak valid.',
          'error'
        );
      }
    },
    [showToast]
  );

  const handleDeleteCustomLut = useCallback(
    async (id: string) => {
      try {
        await deleteCustomLut(id);
      } catch {
        // Ignore storage error
      }
      setCustomPresets((prev) => prev.filter((p) => p.id !== id));
      if (activeLutId === id) {
        setActiveLutId(builtinPresets[0].id);
      }
      showToast('Custom LUT dihapus.', 'info');
    },
    [activeLutId, builtinPresets, showToast]
  );

  // High-Resolution Shutter Capture (80ms white flash + Web Audio shutter sound + Offscreen WebGL export)
  const handleCapture = useCallback(async () => {
    if (isCapturing || !cameraRef.current) return;

    setIsCapturing(true);
    setIsFlashing(true);
    playShutterSound();

    window.setTimeout(() => {
      setIsFlashing(false);
    }, 80);

    try {
      const result = await cameraRef.current.capturePhoto();
      const url = URL.createObjectURL(result.blob);
      capturedUrlsRef.current.push(url);

      const newPhoto: CapturedPhoto = {
        id: `photo-${Date.now()}`,
        blob: result.blob,
        url,
        width: result.width,
        height: result.height,
        lutCode: activeLut.code,
        lutName: activeLut.name,
        aspectRatio,
        intensity,
        exposure,
        grain,
        timestamp: Date.now(),
      };

      setCapturedPhotos((prev) => [newPhoto, ...prev]);

      // In Photo Edit mode, open preview modal immediately so user can save right away
      if (uploadedSource) {
        setPreviewPhotoId(newPhoto.id);
      } else {
        showToast(
          `Foto tersimpan (${result.width}×${result.height}) — ketuk thumbnail kiri untuk unduh.`,
          'success'
        );
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Gagal menangkap foto.',
        'error'
      );
    } finally {
      setIsCapturing(false);
    }
  }, [
    isCapturing,
    activeLut,
    aspectRatio,
    intensity,
    exposure,
    grain,
    uploadedSource,
    showToast,
  ]);

  const latestPhoto = capturedPhotos[0] ?? null;
  const canCapture =
    Boolean(uploadedSource) || cameraStatus.mode === 'live';

  return (
    <main className="h-[100dvh] w-full overflow-hidden flex flex-col bg-white text-[#0F172A]">
      {/* Hidden native file inputs for Photo Upload and .cube LUT Import */}
      <input
        ref={photoInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/*"
        onChange={handlePhotoFileChange}
        className="hidden"
        aria-hidden="true"
      />
      <input
        ref={cubeInputRef}
        type="file"
        accept=".cube,text/plain,*/*"
        onChange={handleCubeFileChange}
        className="hidden"
        aria-hidden="true"
      />

      {/* 1. Top Utility Bar (48px) */}
      <TopBar
        cameraStatus={cameraStatus}
        aspectRatio={aspectRatio}
        onCycleAspectRatio={handleCycleAspectRatio}
        showGrid={showGrid}
        onToggleGrid={() => setShowGrid((g) => !g)}
        onUploadPhotoClick={() => photoInputRef.current?.click()}
        isPhotoMode={Boolean(uploadedSource)}
        onReturnToCamera={handleReturnToCamera}
      />

      {/* 2. Center Obsidian Viewfinder Canvas (flex-1) */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        <CameraCanvas
          ref={cameraRef}
          activeLut={activeLut}
          intensity={intensity}
          exposure={exposure}
          onExposureChange={setExposure}
          grain={grain}
          aspectRatio={aspectRatio}
          showGrid={showGrid}
          facingMode={facingMode}
          uploadedSource={uploadedSource}
          isCalibrationMode={isCalibrationMode}
          isFlashing={isFlashing}
          onStatusChange={setCameraStatus}
          onRequestUploadPhoto={() => photoInputRef.current?.click()}
          onEnableCalibrationChart={handleEnableCalibrationChart}
        />

        {/* Subtle Editorial Toast Feedback */}
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className={`pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-30 max-w-[90%] px-3.5 py-2 border text-[11px] font-medium tracking-tight text-center transition-opacity ${
              toast.type === 'error'
                ? 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                : 'bg-white/95 border-[#E2E8F0] text-[#0F172A]'
            }`}
          >
            {toast.text}
          </div>
        )}
      </div>

      {/* 3. Bottom Control Deck (4 Rows) */}
      <BottomControlDeck
        intensity={intensity}
        onIntensityChange={setIntensity}
        grain={grain}
        onCycleGrain={handleCycleGrain}
        activeCategory={activeCategory}
        onCategoryChange={setActiveCategory}
        presets={visiblePresets}
        activeLutId={activeLut.id}
        onSelectLut={(preset) => setActiveLutId(preset.id)}
        onDeleteCustomLut={handleDeleteCustomLut}
        latestPhoto={latestPhoto}
        photoCount={capturedPhotos.length}
        onOpenGalleryModal={() => {
          if (latestPhoto) setPreviewPhotoId(latestPhoto.id);
        }}
        onCapture={handleCapture}
        isCapturing={isCapturing}
        canCapture={canCapture}
        onImportCubeClick={() => cubeInputRef.current?.click()}
        onFlipCamera={handleFlipCamera}
        isPhotoMode={Boolean(uploadedSource)}
        onReturnToCamera={handleReturnToCamera}
      />

      {/* Fullscreen Photo Preview & Save to Gallery Modal */}
      {previewPhotoId && (
        <PhotoPreviewModal
          photos={capturedPhotos}
          selectedPhotoId={previewPhotoId}
          onSelectPhoto={setPreviewPhotoId}
          onClose={() => setPreviewPhotoId(null)}
          onNotify={showToast}
        />
      )}
    </main>
  );
}
