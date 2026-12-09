import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Play, X } from 'lucide-react';
import { BottomControlDeck } from './components/BottomControlDeck';
import {
  CameraCanvas,
  type CameraCanvasHandle,
  type CameraStatusInfo,
} from './components/CameraCanvas';
import { CustomLutPanel } from './components/CustomLutPanel';
import {
  buildPhotoFilename,
  PhotoPreviewModal,
} from './components/PhotoPreviewModal';
import { TopBar } from './components/TopBar';
import { createCalibrationChartCanvas } from './lib/calibrationChart';
import {
  extractSwatchesFromLut,
  formatLutCode,
  parseCubeFile,
  serializeLutToCube,
} from './lib/cubeParser';
import {
  buildCustomLutPreset,
  DEFAULT_CUSTOM_LUT_SETTINGS,
  type CustomLutSettings,
} from './lib/customLutBuilder';
import { getBuiltinLutPresets } from './lib/lutPresets';
import {
  deleteCustomLut,
  loadCustomLuts,
  saveCustomLut,
} from './lib/lutStorage';
import {
  playRecordStartSound,
  playRecordStopSound,
  playShutterSound,
} from './lib/shutterAudio';
import {
  ASPECT_RATIOS,
  formatDuration,
  GRAIN_LEVELS,
  type AspectRatio,
  type CapturedPhoto,
  type CaptureMode,
  type FacingMode,
  type GrainLevel,
  type LutCategory,
  type LutPreset,
  type ToastMessage,
} from './lib/types';

export default function App() {
  // Initialize 22 built-in 33x33x33 procedural 3D LUT presets (lazy-baked on first select)
  const builtinPresets = useMemo(() => getBuiltinLutPresets(), []);

  const [customPresets, setCustomPresets] = useState<LutPreset[]>([]);
  const [activeCategory, setActiveCategory] = useState<LutCategory>('ALL');
  const [activeLutId, setActiveLutId] = useState<string>(builtinPresets[0].id);

  // Live Custom LUT Studio state
  const [isCustomStudioOpen, setIsCustomStudioOpen] = useState<boolean>(false);
  const [customSettings, setCustomSettings] = useState<CustomLutSettings>(
    DEFAULT_CUSTOM_LUT_SETTINGS
  );
  const [draftRevision, setDraftRevision] = useState<number>(1);

  // Camera & grading controls (default intensity: 85%)
  const [intensity, setIntensity] = useState<number>(0.85);
  const [exposure, setExposure] = useState<number>(0);
  const [grain, setGrain] = useState<GrainLevel>('OFF');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('4:3');
  const [showGrid, setShowGrid] = useState<boolean>(false);
  const [facingMode, setFacingMode] = useState<FacingMode>('environment');
  const [captureMode, setCaptureMode] = useState<CaptureMode>('photo');
  const [includeAudio, setIncludeAudio] = useState<boolean>(true);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordingSeconds, setRecordingSeconds] = useState<number>(0);

  // Gallery upload / Calibration Chart photo edit state
  const [uploadedSource, setUploadedSource] = useState<
    HTMLImageElement | HTMLCanvasElement | null
  >(null);
  const [isCalibrationMode, setIsCalibrationMode] = useState<boolean>(false);

  // Capture & session gallery state
  const [capturedPhotos, setCapturedPhotos] = useState<CapturedPhoto[]>([]);
  const [previewPhotoId, setPreviewPhotoId] = useState<string | null>(null);
  const [quickSavePhotoId, setQuickSavePhotoId] = useState<string | null>(null);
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
  const quickSaveTimerRef = useRef<number | null>(null);

  const cameraRef = useRef<CameraCanvasHandle | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const cubeInputRef = useRef<HTMLInputElement | null>(null);
  const capturedUrlsRef = useRef<Set<string>>(new Set());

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

  // Update live recording duration timer once per second while recording
  useEffect(() => {
    if (!isRecording) {
      setRecordingSeconds(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setRecordingSeconds(Math.floor((Date.now() - started) / 1000));
    }, 250);
    return () => window.clearInterval(timer);
  }, [isRecording]);

  // Revoke any remaining object URLs on unmount to keep memory clean
  useEffect(() => {
    const urlSet = capturedUrlsRef.current;
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (quickSaveTimerRef.current) window.clearTimeout(quickSaveTimerRef.current);
      urlSet.forEach((url) => URL.revokeObjectURL(url));
      urlSet.clear();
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

  // Fast 17^3 real-time preview LUT while editing in Custom LUT Studio (<0.5ms per slider tick)
  const liveDraftLut = useMemo(() => {
    if (!isCustomStudioOpen) return null;
    return buildCustomLutPreset(customSettings, {
      id: 'kino-live-draft',
      size: 17,
      revision: draftRevision,
    });
  }, [isCustomStudioOpen, customSettings, draftRevision]);

  const selectedPreset = useMemo(() => {
    return allPresets.find((p) => p.id === activeLutId) ?? builtinPresets[0];
  }, [allPresets, activeLutId, builtinPresets]);

  // Active LUT sent to WebGL viewfinder (live draft while Studio is open)
  const activeLut = liveDraftLut ?? selectedPreset;

  const handleOpenCustomStudio = useCallback(() => {
    const nextNum = customPresets.length + 1;
    setCustomSettings((prev) => ({
      ...prev,
      name: `MY-LUT-${String(nextNum).padStart(2, '0')}`,
    }));
    setDraftRevision((r) => r + 1);
    setIsCustomStudioOpen(true);
  }, [customPresets.length]);

  const handleCustomSettingsChange = useCallback((next: CustomLutSettings) => {
    setCustomSettings(next);
    setDraftRevision((r) => r + 1);
  }, []);

  const handleSaveCustomLut = useCallback(async () => {
    const newPreset = buildCustomLutPreset(customSettings, {
      id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      size: 33,
    });

    try {
      await saveCustomLut(newPreset);
    } catch {
      // Keep active in session even if IndexedDB is restricted in private mode
    }

    setCustomPresets((prev) => [newPreset, ...prev]);
    setActiveCategory('CUSTOM');
    setActiveLutId(newPreset.id);
    setIsCustomStudioOpen(false);
    showToast(`Custom LUT ${newPreset.code} (33³) disimpan permanen.`, 'success');
  }, [customSettings, showToast]);

  const handleExportCustomCube = useCallback(() => {
    const fullPreset = buildCustomLutPreset(customSettings, {
      id: 'export-temp',
      size: 33,
    });
    const cubeText = serializeLutToCube(fullPreset.name, fullPreset.size, fullPreset.data);
    const blob = new Blob([cubeText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const filename = `KINO-${fullPreset.code}.cube`;
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`File ${filename} berhasil diunduh.`, 'success');
  }, [customSettings, showToast]);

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

  const handleCaptureModeChange = useCallback(
    (nextMode: CaptureMode) => {
      if (isRecording) return;
      setCaptureMode(nextMode);
      if (nextMode === 'video' && uploadedSource) {
        setUploadedSource(null);
        setIsCalibrationMode(false);
        setExposure(0);
        showToast('Kembali ke kamera live untuk mode rekam video.', 'info');
      }
    },
    [isRecording, uploadedSource, showToast]
  );

  const handleEnableCalibrationChart = useCallback(() => {
    const chartCanvas = createCalibrationChartCanvas(1600, 1200);
    setUploadedSource(chartCanvas);
    setIsCalibrationMode(true);
    setCaptureMode('photo');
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
        setCaptureMode('photo');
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
        setIsCustomStudioOpen(false);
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

  // Delete a single captured photo or video from session gallery
  const handleDeletePhoto = useCallback(
    (id: string) => {
      setCapturedPhotos((prev) => {
        const idx = prev.findIndex((p) => p.id === id);
        if (idx === -1) return prev;

        const target = prev[idx];
        URL.revokeObjectURL(target.url);
        capturedUrlsRef.current.delete(target.url);
        if (target.thumbnailUrl) {
          URL.revokeObjectURL(target.thumbnailUrl);
          capturedUrlsRef.current.delete(target.thumbnailUrl);
        }

        const next = prev.filter((p) => p.id !== id);
        if (next.length === 0) {
          setPreviewPhotoId(null);
        } else if (previewPhotoId === id) {
          const fallbackPhoto = next[Math.min(idx, next.length - 1)];
          setPreviewPhotoId(fallbackPhoto.id);
        }
        if (quickSavePhotoId === id) {
          setQuickSavePhotoId(null);
        }
        return next;
      });
      showToast('Media dihapus dari sesi.', 'info');
    },
    [previewPhotoId, quickSavePhotoId, showToast]
  );

  // Clear all captured media in current session
  const handleDeleteAllPhotos = useCallback(() => {
    setCapturedPhotos((prev) => {
      prev.forEach((p) => {
        URL.revokeObjectURL(p.url);
        capturedUrlsRef.current.delete(p.url);
        if (p.thumbnailUrl) {
          URL.revokeObjectURL(p.thumbnailUrl);
          capturedUrlsRef.current.delete(p.thumbnailUrl);
        }
      });
      return [];
    });
    setPreviewPhotoId(null);
    setQuickSavePhotoId(null);
    showToast('Semua foto & video sesi telah dihapus.', 'info');
  }, [showToast]);

  // High-Resolution Photo Shutter Capture
  const handleCapturePhoto = useCallback(async () => {
    if (isCapturing || !cameraRef.current) return;

    setIsCapturing(true);
    setIsFlashing(true);
    playShutterSound();

    window.setTimeout(() => {
      setIsFlashing(false);
    }, 80);

    try {
      const result = await Promise.race([
        cameraRef.current.capturePhoto(),
        new Promise<never>((_, reject) =>
          window.setTimeout(
            () => reject(new Error('Proses foto terlalu lama. Coba ketuk shutter lagi.')),
            9000
          )
        ),
      ]);
      const url = URL.createObjectURL(result.blob);
      capturedUrlsRef.current.add(url);

      const newPhoto: CapturedPhoto = {
        id: `photo-${Date.now()}`,
        mediaType: 'photo',
        mimeType: 'image/jpeg',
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

      if (uploadedSource) {
        setPreviewPhotoId(newPhoto.id);
      } else {
        setQuickSavePhotoId(newPhoto.id);
        if (quickSaveTimerRef.current) window.clearTimeout(quickSaveTimerRef.current);
        quickSaveTimerRef.current = window.setTimeout(() => {
          setQuickSavePhotoId(null);
        }, 9000);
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

  // Start / Stop Real-Time 3D LUT Video Recording
  const handleToggleVideoRecord = useCallback(async () => {
    if (isCapturing || !cameraRef.current) return;

    if (!isRecording) {
      setIsCapturing(true);
      setQuickSavePhotoId(null);
      try {
        await cameraRef.current.startRecording(includeAudio, () => {
          showToast('Merekam tanpa audio (izin mikrofon tidak aktif).', 'info');
        });
        playRecordStartSound();
        setIsRecording(true);
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Gagal memulai perekaman video.',
          'error'
        );
      } finally {
        setIsCapturing(false);
      }
      return;
    }

    setIsCapturing(true);
    setIsRecording(false);
    playRecordStopSound();

    try {
      const result = await cameraRef.current.stopRecording();
      const url = URL.createObjectURL(result.blob);
      capturedUrlsRef.current.add(url);

      let thumbnailUrl: string | undefined;
      if (result.thumbnailBlob) {
        thumbnailUrl = URL.createObjectURL(result.thumbnailBlob);
        capturedUrlsRef.current.add(thumbnailUrl);
      }

      const newVideo: CapturedPhoto = {
        id: `video-${Date.now()}`,
        mediaType: 'video',
        mimeType: result.mimeType,
        blob: result.blob,
        url,
        thumbnailUrl,
        durationSec: result.durationSec,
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

      setCapturedPhotos((prev) => [newVideo, ...prev]);
      setQuickSavePhotoId(newVideo.id);
      if (quickSaveTimerRef.current) window.clearTimeout(quickSaveTimerRef.current);
      quickSaveTimerRef.current = window.setTimeout(() => {
        setQuickSavePhotoId(null);
      }, 12000);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Gagal menyimpan rekaman video.',
        'error'
      );
    } finally {
      setIsCapturing(false);
    }
  }, [
    isCapturing,
    isRecording,
    includeAudio,
    activeLut,
    aspectRatio,
    intensity,
    exposure,
    grain,
    showToast,
  ]);

  const handlePrimaryShutter = useCallback(() => {
    if (captureMode === 'video') {
      void handleToggleVideoRecord();
    } else {
      void handleCapturePhoto();
    }
  }, [captureMode, handleToggleVideoRecord, handleCapturePhoto]);

  const latestPhoto = capturedPhotos[0] ?? null;
  const quickSavePhoto = useMemo(
    () => capturedPhotos.find((p) => p.id === quickSavePhotoId) ?? null,
    [capturedPhotos, quickSavePhotoId]
  );
  const canCapture =
    Boolean(uploadedSource) || cameraStatus.mode === 'live';

  const isIOS =
    typeof navigator !== 'undefined' &&
    (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

  const resumeLiveCameraSoon = useCallback(() => {
    window.setTimeout(() => {
      cameraRef.current?.resumeCamera();
    }, 120);
  }, []);

  const handleIOSQuickSave = useCallback(
    async (item: CapturedPhoto) => {
      const filename = buildPhotoFilename(item);
      const fileMime =
        item.mimeType || (item.mediaType === 'video' ? 'video/mp4' : 'image/jpeg');

      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function'
      ) {
        try {
          const file = new File([item.blob], filename, { type: fileMime });
          if (navigator.canShare({ files: [file] })) {
            await navigator.share({
              files: [file],
              title: item.mediaType === 'video' ? 'KINO Video' : 'KINO Photo',
            });
            showToast(
              item.mediaType === 'video'
                ? 'Pilih "Save Video" untuk menyimpan ke Galeri iPhone.'
                : 'Pilih "Save Image" untuk menyimpan ke Galeri iPhone.',
              'success'
            );
            setQuickSavePhotoId(null);
            resumeLiveCameraSoon();
            return;
          }
        } catch (err) {
          resumeLiveCameraSoon();
          if (err instanceof DOMException && err.name === 'AbortError') {
            return;
          }
        }
      }

      // Fallback if Web Share is unavailable: open preview modal
      setPreviewPhotoId(item.id);
      setQuickSavePhotoId(null);
    },
    [showToast, resumeLiveCameraSoon]
  );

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
        isRecording={isRecording}
        onReturnToCamera={handleReturnToCamera}
      />

      {/* 2. Center Obsidian Viewfinder Canvas (flex-1) */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        <CameraCanvas
          ref={cameraRef}
          activeLut={activeLut}
          intensity={isCustomStudioOpen ? 1 : intensity}
          exposure={exposure}
          onExposureChange={setExposure}
          grain={grain}
          aspectRatio={aspectRatio}
          showGrid={showGrid}
          facingMode={facingMode}
          uploadedSource={uploadedSource}
          isCalibrationMode={isCalibrationMode}
          isFlashing={isFlashing}
          isRecording={isRecording}
          recordingSeconds={recordingSeconds}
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

        {/* Instant Post-Capture Quick Download Bar (one-tap Unduh Sekarang for Photos & Videos) */}
        {quickSavePhoto && !previewPhotoId && !isCustomStudioOpen && !isRecording && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 w-[calc(100%-1.5rem)] max-w-md bg-white border border-[#E2E8F0] p-2 flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setPreviewPhotoId(quickSavePhoto.id);
                setQuickSavePhotoId(null);
              }}
              className="relative w-10 h-10 shrink-0 border border-[#E2E8F0] bg-[#09090B] overflow-hidden flex items-center justify-center"
              title="Buka pratinjau penuh"
            >
              {quickSavePhoto.mediaType === 'video' ? (
                <>
                  {quickSavePhoto.thumbnailUrl ? (
                    <img
                      src={quickSavePhoto.thumbnailUrl}
                      alt={quickSavePhoto.lutCode}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : null}
                  <span className="absolute inset-0 bg-black/30 flex items-center justify-center">
                    <Play className="w-3.5 h-3.5 text-white fill-white" />
                  </span>
                </>
              ) : (
                <img
                  src={quickSavePhoto.url}
                  alt={quickSavePhoto.lutCode}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              )}
            </button>

            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold text-[#0F172A] truncate">
                {quickSavePhoto.mediaType === 'video'
                  ? `Video siap disimpan${typeof quickSavePhoto.durationSec === 'number' ? ` · ${formatDuration(quickSavePhoto.durationSec)}` : ''}`
                  : 'Foto siap disimpan'}
              </p>
              <p className="font-mono text-[10px] text-[#64748B] tabular-nums truncate">
                {quickSavePhoto.lutCode} · {quickSavePhoto.width}×{quickSavePhoto.height}
              </p>
            </div>

            {isIOS ? (
              <button
                type="button"
                onClick={() => {
                  void handleIOSQuickSave(quickSavePhoto);
                }}
                className="h-9 px-3 bg-[#0F172A] hover:bg-slate-800 active:scale-[0.98] text-white text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition"
              >
                <Download className="w-3.5 h-3.5" strokeWidth={1.8} />
                <span>Simpan</span>
              </button>
            ) : (
              <a
                href={quickSavePhoto.url}
                download={buildPhotoFilename(quickSavePhoto)}
                onClick={() => {
                  showToast(
                    quickSavePhoto.mediaType === 'video'
                      ? 'Mengunduh video ke penyimpanan HP...'
                      : 'Mengunduh foto ke penyimpanan HP...',
                    'success'
                  );
                  setQuickSavePhotoId(null);
                  resumeLiveCameraSoon();
                }}
                className="h-9 px-3 bg-[#0F172A] hover:bg-slate-800 active:scale-[0.98] text-white text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition"
              >
                <Download className="w-3.5 h-3.5" strokeWidth={1.8} />
                <span>Unduh Sekarang</span>
              </a>
            )}

            <button
              type="button"
              onClick={() => setQuickSavePhotoId(null)}
              aria-label="Tutup banner unduh"
              className="w-8 h-8 flex items-center justify-center text-[#64748B] hover:text-[#0F172A] shrink-0"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>
        )}
      </div>

      {/* 3. Bottom Control Deck OR Live Custom LUT Studio */}
      {isCustomStudioOpen && liveDraftLut ? (
        <CustomLutPanel
          settings={customSettings}
          swatches={liveDraftLut.swatches}
          onChange={handleCustomSettingsChange}
          onSave={handleSaveCustomLut}
          onExportCube={handleExportCustomCube}
          onCancel={() => setIsCustomStudioOpen(false)}
        />
      ) : (
        <BottomControlDeck
          intensity={intensity}
          onIntensityChange={setIntensity}
          grain={grain}
          onCycleGrain={handleCycleGrain}
          activeCategory={activeCategory}
          onCategoryChange={setActiveCategory}
          presets={visiblePresets}
          activeLutId={selectedPreset.id}
          onSelectLut={(preset) => setActiveLutId(preset.id)}
          onDeleteCustomLut={handleDeleteCustomLut}
          latestPhoto={latestPhoto}
          photoCount={capturedPhotos.length}
          onOpenGalleryModal={() => {
            if (latestPhoto) setPreviewPhotoId(latestPhoto.id);
          }}
          captureMode={captureMode}
          onCaptureModeChange={handleCaptureModeChange}
          includeAudio={includeAudio}
          onToggleAudio={() => setIncludeAudio((a) => !a)}
          isRecording={isRecording}
          recordingSeconds={recordingSeconds}
          onCapture={handlePrimaryShutter}
          isCapturing={isCapturing}
          canCapture={canCapture}
          onImportCubeClick={() => cubeInputRef.current?.click()}
          onOpenCustomStudio={handleOpenCustomStudio}
          onFlipCamera={handleFlipCamera}
          isPhotoMode={Boolean(uploadedSource)}
          onReturnToCamera={handleReturnToCamera}
        />
      )}

      {/* Fullscreen Photo & Video Preview / Save / Delete Modal */}
      {previewPhotoId && (
        <PhotoPreviewModal
          photos={capturedPhotos}
          selectedPhotoId={previewPhotoId}
          onSelectPhoto={setPreviewPhotoId}
          onDeletePhoto={handleDeletePhoto}
          onDeleteAllPhotos={handleDeleteAllPhotos}
          onAfterSave={resumeLiveCameraSoon}
          onClose={() => {
            setPreviewPhotoId(null);
            resumeLiveCameraSoon();
          }}
          onNotify={showToast}
        />
      )}
    </main>
  );
}
