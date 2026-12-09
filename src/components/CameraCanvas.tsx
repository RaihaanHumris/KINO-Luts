import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { Camera, ImagePlus, Palette, RotateCcw, SunMedium } from 'lucide-react';
import {
  renderHighResPhoto,
  WebGLLutRenderer,
  type ImageSource,
} from '../lib/webglLutEngine';
import {
  formatDuration,
  getAspectRatioValue,
  type AspectRatio,
  type FacingMode,
  type GrainLevel,
  type LutPreset,
} from '../lib/types';
import {
  startCanvasVideoRecording,
  type RecordedVideoResult,
  type VideoRecorderSession,
} from '../lib/videoRecorder';

export interface VideoCaptureResult extends RecordedVideoResult {
  thumbnailBlob?: Blob;
}

export interface CameraCanvasHandle {
  capturePhoto: () => Promise<{ blob: Blob; width: number; height: number }>;
  startRecording: (
    includeAudio: boolean,
    onAudioFallback?: () => void
  ) => Promise<{ hasAudio: boolean; mimeType: string }>;
  stopRecording: () => Promise<VideoCaptureResult>;
  resumeCamera: () => void;
  retryCamera: () => void;
}

export interface CameraStatusInfo {
  mode: 'live' | 'photo' | 'chart' | 'loading' | 'error';
  width: number;
  height: number;
  webglVersion: 1 | 2;
}

interface CameraCanvasProps {
  activeLut: LutPreset;
  intensity: number; // 0..1
  exposure: number; // -1..1 EV
  onExposureChange: (ev: number) => void;
  grain: GrainLevel;
  aspectRatio: AspectRatio;
  showGrid: boolean;
  facingMode: FacingMode;
  uploadedSource: HTMLImageElement | HTMLCanvasElement | null;
  isCalibrationMode: boolean;
  isFlashing: boolean;
  isRecording: boolean;
  recordingSeconds: number;
  onStatusChange: (status: CameraStatusInfo) => void;
  onRequestUploadPhoto: () => void;
  onEnableCalibrationChart: () => void;
}

interface FocusPoint {
  x: number; // percentage 0..100 inside frame
  y: number;
  key: number;
}

interface ImageCaptureLike {
  takePhoto: () => Promise<Blob>;
}

declare global {
  interface Window {
    ImageCapture?: new (track: MediaStreamTrack) => ImageCaptureLike;
  }
}

export const CameraCanvas = forwardRef<CameraCanvasHandle, CameraCanvasProps>(
  function CameraCanvas(
    {
      activeLut,
      intensity,
      exposure,
      onExposureChange,
      grain,
      aspectRatio,
      showGrid,
      facingMode,
      uploadedSource,
      isCalibrationMode,
      isFlashing,
      isRecording,
      recordingSeconds,
      onStatusChange,
      onRequestUploadPhoto,
      onEnableCalibrationChart,
    },
    ref
  ) {
    const stageRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const rendererRef = useRef<WebGLLutRenderer | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const recorderSessionRef = useRef<VideoRecorderSession | null>(null);
    const recordingThumbRef = useRef<Promise<Blob | undefined> | null>(null);
    const isRecordingRef = useRef<boolean>(false);

    const [frameSize, setFrameSize] = useState<{ width: number; height: number }>({
      width: 360,
      height: 480,
    });
    const [cameraError, setCameraError] = useState<string | null>(null);
    const [cameraStage, setCameraStage] = useState<
      'starting' | 'needs_permission' | 'live' | 'denied' | 'error'
    >('starting');
    const requestIdRef = useRef<number>(0);

    // Interactive viewfinder states
    const [isComparingOriginal, setIsComparingOriginal] = useState<boolean>(false);
    const [focusPoint, setFocusPoint] = useState<FocusPoint | null>(null);
    const [showEvControl, setShowEvControl] = useState<boolean>(false);

    const holdTimerRef = useRef<number | null>(null);
    const focusHideTimerRef = useRef<number | null>(null);
    const evHideTimerRef = useRef<number | null>(null);
    const didHoldCompareRef = useRef<boolean>(false);

    // Keep latest render params in a ref for zero-recreation 60fps RAF loop
    const renderStateRef = useRef({
      activeLut,
      intensity,
      exposure,
      grain,
      aspectRatio,
      facingMode,
      uploadedSource,
      isComparingOriginal,
    });

    useEffect(() => {
      renderStateRef.current = {
        activeLut,
        intensity,
        exposure,
        grain,
        aspectRatio,
        facingMode,
        uploadedSource,
        isComparingOriginal,
      };
    }, [
      activeLut,
      intensity,
      exposure,
      grain,
      aspectRatio,
      facingMode,
      uploadedSource,
      isComparingOriginal,
    ]);

    // Upload new 3D LUT texture whenever activeLut changes
    useEffect(() => {
      if (rendererRef.current) {
        rendererRef.current.uploadLut(activeLut);
      }
    }, [activeLut]);

    // Compute exact fitted aspect-ratio frame dimensions inside the dark viewfinder stage
    const updateFrameLayout = useCallback(() => {
      const stage = stageRef.current;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      const availW = Math.max(1, rect.width);
      const availH = Math.max(1, rect.height);
      const targetRatio = getAspectRatioValue(aspectRatio);

      let width: number;
      let height: number;
      if (availW / availH > targetRatio) {
        height = availH;
        width = height * targetRatio;
      } else {
        width = availW;
        height = width / targetRatio;
      }

      setFrameSize({
        width: Math.max(1, Math.floor(width)),
        height: Math.max(1, Math.floor(height)),
      });
    }, [aspectRatio]);

    useEffect(() => {
      updateFrameLayout();
      const stage = stageRef.current;
      if (!stage || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => updateFrameLayout());
      observer.observe(stage);
      return () => observer.disconnect();
    }, [updateFrameLayout]);

    useEffect(() => {
      isRecordingRef.current = isRecording;
    }, [isRecording]);

    // Sync WebGL backing store pixel size at full sharpness (even dimensions required by H.264/MP4 encoders)
    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas || isRecordingRef.current) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rawW = Math.max(2, Math.round(frameSize.width * dpr));
      const rawH = Math.max(2, Math.round(frameSize.height * dpr));
      const targetW = rawW % 2 === 0 ? rawW : rawW - 1;
      const targetH = rawH % 2 === 0 ? rawH : rawH - 1;
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
    }, [frameSize]);

    // Initialize WebGL renderer once with full context-loss recovery and frame-deduped render loop
    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      const initRenderer = (): WebGLLutRenderer | null => {
        try {
          const next = new WebGLLutRenderer(canvas, false);
          next.uploadLut(renderStateRef.current.activeLut);
          rendererRef.current = next;
          return next;
        } catch (err) {
          setCameraError(
            err instanceof Error ? err.message : 'Gagal menginisialisasi WebGL renderer.'
          );
          return null;
        }
      };

      let renderer = initRenderer();
      if (!renderer) return;

      let rafId = 0;
      const startTime = performance.now();
      let isPausedForSystem = document.hidden;
      let isContextLost = false;
      let lastVideoTime = -1;
      let lastUploadedStaticSource: ImageSource | null = null;
      let lastRenderSig = '';
      let lastGrainTick = 0;

      const forceRedrawNextTick = () => {
        lastRenderSig = '';
        lastVideoTime = -1;
      };

      const handleContextLost = (e: Event) => {
        e.preventDefault();
        isContextLost = true;
      };

      const handleContextRestored = () => {
        isContextLost = false;
        renderer = initRenderer();
        forceRedrawNextTick();
      };

      const handleVisibilityChange = () => {
        isPausedForSystem = document.hidden;
        if (!isPausedForSystem) {
          forceRedrawNextTick();
        }
      };

      const handleInstallBusy = (e: Event) => {
        const busy = Boolean((e as CustomEvent<boolean>).detail);
        isPausedForSystem = busy || document.hidden;
        if (!isPausedForSystem) {
          forceRedrawNextTick();
        }
      };

      const handleWindowWake = () => {
        isPausedForSystem = document.hidden;
        forceRedrawNextTick();
      };

      canvas.addEventListener('webglcontextlost', handleContextLost, false);
      canvas.addEventListener('webglcontextrestored', handleContextRestored, false);
      document.addEventListener('visibilitychange', handleVisibilityChange);
      window.addEventListener('focus', handleWindowWake);
      window.addEventListener('pageshow', handleWindowWake);
      window.addEventListener('kino:pwa-installing', handleInstallBusy);

      const tick = (now: number) => {
        rafId = window.requestAnimationFrame(tick);
        if (isPausedForSystem || isContextLost) return;

        const state = renderStateRef.current;
        const activeRenderer = rendererRef.current;
        if (!activeRenderer || activeRenderer.isContextLost()) return;

        let source: ImageSource | null = null;
        let mirror = false;
        let isStaticSource = false;

        if (state.uploadedSource) {
          source = state.uploadedSource;
          mirror = false;
          isStaticSource = true;
        } else {
          const video = videoRef.current;
          if (video && video.readyState >= 2 && video.videoWidth > 0) {
            // If iOS Safari paused the camera <video> after a Share/Download sheet, resume it immediately
            if (video.paused) {
              video.play().catch(() => {});
            }
            source = video;
            mirror = state.facingMode === 'user';
          }
        }

        if (!source) return;

        const effectiveIntensity = state.isComparingOriginal ? 0 : state.intensity;
        const renderSig = `${state.activeLut.id}:${state.activeLut.revision ?? 0}:${effectiveIntensity.toFixed(3)}:${state.exposure.toFixed(2)}:${state.grain}:${mirror ? 1 : 0}:${state.aspectRatio}:${canvas.width}x${canvas.height}`;
        const paramsChanged = renderSig !== lastRenderSig;

        if (isStaticSource) {
          const sourceChanged = source !== lastUploadedStaticSource;
          const grainAnimateDue = state.grain !== 'OFF' && now - lastGrainTick >= 55;
          if (!sourceChanged && !paramsChanged && !grainAnimateDue) {
            return;
          }
          activeRenderer.uploadLut(state.activeLut);
          activeRenderer.renderFrame(
            source,
            {
              intensity: effectiveIntensity,
              exposure: state.exposure,
              grain: state.grain,
              mirror,
              aspectRatio: state.aspectRatio,
              time: ((now - startTime) * 0.001) % 1000,
            },
            !sourceChanged
          );
          lastUploadedStaticSource = source;
          lastRenderSig = renderSig;
          if (grainAnimateDue) lastGrainTick = now;
        } else {
          const video = source as HTMLVideoElement;
          const videoFrameChanged = video.currentTime !== lastVideoTime;
          if (!videoFrameChanged && !paramsChanged) {
            // Skip redundant GPU uploads on 90Hz/120Hz screens when camera is 30fps
            return;
          }
          activeRenderer.uploadLut(state.activeLut);
          activeRenderer.renderFrame(
            video,
            {
              intensity: effectiveIntensity,
              exposure: state.exposure,
              grain: state.grain,
              mirror,
              aspectRatio: state.aspectRatio,
              time: ((now - startTime) * 0.001) % 1000,
            },
            !videoFrameChanged
          );
          lastVideoTime = video.currentTime;
          lastUploadedStaticSource = null;
          lastRenderSig = renderSig;
        }
      };

      rafId = window.requestAnimationFrame(tick);

      return () => {
        window.cancelAnimationFrame(rafId);
        canvas.removeEventListener('webglcontextlost', handleContextLost, false);
        canvas.removeEventListener('webglcontextrestored', handleContextRestored, false);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        window.removeEventListener('focus', handleWindowWake);
        window.removeEventListener('pageshow', handleWindowWake);
        window.removeEventListener('kino:pwa-installing', handleInstallBusy);
        rendererRef.current?.dispose();
        rendererRef.current = null;
      };
    }, []);

    // Stop camera tracks cleanly helper
    const stopStream = useCallback(() => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    }, []);

    // Direct camera request function — can be called synchronously inside onClick to preserve user-gesture token
    const requestCameraStream = useCallback(
      async (targetFacingMode: FacingMode, initiatedByUser: boolean) => {
        const currentReqId = ++requestIdRef.current;
        stopStream();
        setCameraError(null);
        setCameraStage('starting');
        onStatusChange({
          mode: 'loading',
          width: 0,
          height: 0,
          webglVersion: rendererRef.current?.isWebGL2 ? 2 : 1,
        });

        if (
          typeof navigator === 'undefined' ||
          !navigator.mediaDevices ||
          !navigator.mediaDevices.getUserMedia
        ) {
          if (currentReqId !== requestIdRef.current) return;
          const nonHttpsHint =
            typeof window !== 'undefined' && !window.isSecureContext
              ? 'Browser memblokir kamera di alamat HTTP biasa. Buka aplikasi melalui HTTPS agar izin kamera dapat muncul.'
              : 'Browser ini tidak mendukung akses kamera langsung. Anda tetap dapat mengedit foto dari galeri.';
          setCameraError(nonHttpsHint);
          setCameraStage('error');
          onStatusChange({
            mode: 'error',
            width: 0,
            height: 0,
            webglVersion: rendererRef.current?.isWebGL2 ? 2 : 1,
          });
          return;
        }

        const constraintAttempts: MediaStreamConstraints[] = [
          {
            audio: false,
            video: {
              facingMode: { ideal: targetFacingMode },
              width: { ideal: 3840 },
              height: { ideal: 2160 },
            },
          },
          {
            audio: false,
            video: {
              facingMode: { ideal: targetFacingMode },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
          },
          {
            audio: false,
            video: true,
          },
        ];

        let stream: MediaStream | null = null;
        let lastErr: unknown = null;
        const startedAt = performance.now();

        for (const constraints of constraintAttempts) {
          try {
            stream = await navigator.mediaDevices.getUserMedia(constraints);
            break;
          } catch (err) {
            lastErr = err;
            if (
              err instanceof DOMException &&
              (err.name === 'NotAllowedError' ||
                err.name === 'PermissionDeniedError' ||
                err.name === 'SecurityError')
            ) {
              break;
            }
          }
        }

        if (currentReqId !== requestIdRef.current) {
          stream?.getTracks().forEach((t) => t.stop());
          return;
        }

        if (!stream) {
          const elapsedMs = performance.now() - startedAt;
          const isPermissionError =
            lastErr instanceof DOMException &&
            (lastErr.name === 'NotAllowedError' ||
              lastErr.name === 'PermissionDeniedError' ||
              lastErr.name === 'SecurityError');

          if (isPermissionError) {
            if (!initiatedByUser) {
              // Browser blocked auto-prompt without tap — show welcoming permission prompt CTA
              setCameraStage('needs_permission');
              setCameraError(
                'Ketuk tombol di bawah untuk memunculkan permintaan izin kamera dari browser Anda.'
              );
            } else {
              setCameraStage('denied');
              setCameraError(
                elapsedMs < 250
                  ? 'Izin kamera saat ini diblokir oleh pengaturan browser atau halaman ini. Ketuk ikon gembok / kamera di bilah alamat browser, pilih "Izinkan Kamera", lalu ketuk tombol di bawah.'
                  : 'Izin kamera ditolak. Ketuk "Izinkan & Buka Kamera" untuk meminta ulang, atau edit foto dari galeri.'
              );
            }
          } else if (
            lastErr instanceof DOMException &&
            (lastErr.name === 'NotFoundError' || lastErr.name === 'DevicesNotFoundError')
          ) {
            setCameraStage('error');
            setCameraError(
              'Perangkat kamera tidak ditemukan. Anda tetap dapat menerapkan 3D LUT pada foto dari galeri.'
            );
          } else if (lastErr instanceof DOMException && lastErr.name === 'NotReadableError') {
            setCameraStage('error');
            setCameraError(
              'Kamera sedang digunakan oleh aplikasi lain. Tutup aplikasi tersebut lalu coba lagi.'
            );
          } else {
            setCameraStage('needs_permission');
            setCameraError(
              'Ketuk tombol di bawah untuk mengizinkan dan membuka kamera.'
            );
          }

          onStatusChange({
            mode: 'error',
            width: 0,
            height: 0,
            webglVersion: rendererRef.current?.isWebGL2 ? 2 : 1,
          });
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;

        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack) {
          videoTrack.onunmute = () => {
            if (currentReqId !== requestIdRef.current) return;
            video.play().catch(() => {});
          };
          videoTrack.onended = () => {
            if (
              currentReqId !== requestIdRef.current ||
              document.hidden ||
              renderStateRef.current.uploadedSource
            ) {
              return;
            }
            // iOS Safari may end a camera track after system sheets — recover automatically
            window.setTimeout(() => {
              if (currentReqId === requestIdRef.current && !renderStateRef.current.uploadedSource) {
                requestCameraStream(renderStateRef.current.facingMode, false);
              }
            }, 300);
          };
        }

        const finishStart = () => {
          if (currentReqId !== requestIdRef.current) return;
          video.play().catch(() => {});
          setCameraStage('live');
          setCameraError(null);
          onStatusChange({
            mode: 'live',
            width: video.videoWidth,
            height: video.videoHeight,
            webglVersion: rendererRef.current?.isWebGL2 ? 2 : 1,
          });
        };

        if (video.readyState >= 1 && video.videoWidth > 0) {
          finishStart();
        } else {
          video.onloadedmetadata = finishStart;
        }
      },
      [stopStream, onStatusChange]
    );

    // Ensure iOS camera stream & <video> playback wake back up after Share Sheet / Download popover / background switch
    const ensureCameraAlive = useCallback(() => {
      if (renderStateRef.current.uploadedSource || document.hidden) return;

      const video = videoRef.current;
      const track = streamRef.current?.getVideoTracks()[0];

      if (!track || track.readyState === 'ended') {
        requestCameraStream(renderStateRef.current.facingMode, false);
        return;
      }

      if (video) {
        if (video.srcObject !== streamRef.current) {
          video.srcObject = streamRef.current;
        }
        if (video.paused || video.readyState < 2) {
          video.play().catch(() => {});
        }
      }
    }, [requestCameraStream]);

    useEffect(() => {
      const handleWake = () => {
        if (!document.hidden) {
          ensureCameraAlive();
        }
      };

      const video = videoRef.current;
      const handleVideoPause = () => {
        if (!document.hidden && !renderStateRef.current.uploadedSource) {
          const track = streamRef.current?.getVideoTracks()[0];
          if (track && track.readyState === 'live') {
            window.setTimeout(() => {
              if (!document.hidden && videoRef.current?.paused) {
                videoRef.current.play().catch(() => {});
              }
            }, 120);
          }
        }
      };

      document.addEventListener('visibilitychange', handleWake);
      window.addEventListener('focus', handleWake);
      window.addEventListener('pageshow', handleWake);
      video?.addEventListener('pause', handleVideoPause);

      return () => {
        document.removeEventListener('visibilitychange', handleWake);
        window.removeEventListener('focus', handleWake);
        window.removeEventListener('pageshow', handleWake);
        video?.removeEventListener('pause', handleVideoPause);
      };
    }, [ensureCameraAlive]);

    // Manage getUserMedia lifecycle + listen for live permission state changes
    useEffect(() => {
      if (uploadedSource) {
        requestIdRef.current += 1;
        stopStream();
        setCameraError(null);
        setCameraStage('live');
        const w =
          uploadedSource instanceof HTMLImageElement
            ? uploadedSource.naturalWidth || uploadedSource.width
            : uploadedSource.width;
        const h =
          uploadedSource instanceof HTMLImageElement
            ? uploadedSource.naturalHeight || uploadedSource.height
            : uploadedSource.height;
        onStatusChange({
          mode: isCalibrationMode ? 'chart' : 'photo',
          width: w,
          height: h,
          webglVersion: rendererRef.current?.isWebGL2 ? 2 : 1,
        });
        return;
      }

      let active = true;
      let permStatus: PermissionStatus | null = null;

      const initCameraWithPermissionCheck = async () => {
        if (
          typeof navigator !== 'undefined' &&
          navigator.permissions &&
          typeof navigator.permissions.query === 'function'
        ) {
          try {
            permStatus = await navigator.permissions.query({
              name: 'camera' as PermissionName,
            });
            if (!active) return;

            permStatus.onchange = () => {
              if (!active || renderStateRef.current.uploadedSource) return;
              if (permStatus?.state === 'granted') {
                requestCameraStream(renderStateRef.current.facingMode, false);
              }
            };

            if (permStatus.state === 'denied') {
              setCameraStage('denied');
              setCameraError(
                'Izin kamera sedang diblokir di browser. Ketuk ikon gembok / kamera di bilah alamat untuk memilih "Izinkan", atau ketuk tombol di bawah untuk meminta ulang.'
              );
              onStatusChange({
                mode: 'error',
                width: 0,
                height: 0,
                webglVersion: rendererRef.current?.isWebGL2 ? 2 : 1,
              });
              return;
            }
          } catch {
            // Safari / Firefox may not support permissions.query({ name: 'camera' }) — fall through to direct request
          }
        }

        if (active) {
          requestCameraStream(facingMode, false);
        }
      };

      initCameraWithPermissionCheck();

      return () => {
        active = false;
        requestIdRef.current += 1;
        if (permStatus) {
          permStatus.onchange = null;
        }
        stopStream();
      };
    }, [facingMode, uploadedSource, isCalibrationMode, requestCameraStream, stopStream, onStatusChange]);

    // Imperative photo capture pipeline (ImageCapture.takePhoto() -> video full-res fallback -> uploaded image)
    useImperativeHandle(
      ref,
      () => ({
        resumeCamera: () => {
          ensureCameraAlive();
        },
        retryCamera: () => {
          requestCameraStream(renderStateRef.current.facingMode, true);
        },
        capturePhoto: async () => {
          const state = renderStateRef.current;

          // Case 1: Editing an uploaded gallery photo or calibration chart
          if (state.uploadedSource) {
            return renderHighResPhoto(state.uploadedSource, state.activeLut, {
              intensity: state.intensity,
              exposure: state.exposure,
              grain: state.grain,
              mirror: false,
              aspectRatio: state.aspectRatio,
            });
          }

          // Case 2: Live Camera — ensure video playback / track is awake (iOS Share Sheet recovery)
          const video = videoRef.current;
          let track = streamRef.current?.getVideoTracks()[0];
          const mirror = state.facingMode === 'user';

          if (!track || track.readyState === 'ended') {
            await requestCameraStream(state.facingMode, true);
            track = streamRef.current?.getVideoTracks()[0];
          }

          if (video && video.paused && track && track.readyState === 'live') {
            await video.play().catch(() => {});
          }

          if (track && track.readyState === 'live' && typeof window.ImageCapture !== 'undefined') {
            try {
              const imageCapture = new window.ImageCapture(track);
              const photoBlob = await Promise.race([
                imageCapture.takePhoto(),
                new Promise<never>((_, reject) =>
                  window.setTimeout(() => reject(new Error('ImageCapture timeout')), 2500)
                ),
              ]);
              if (typeof createImageBitmap !== 'undefined') {
                const bitmap = await createImageBitmap(photoBlob);
                try {
                  return await renderHighResPhoto(bitmap, state.activeLut, {
                    intensity: state.intensity,
                    exposure: state.exposure,
                    grain: state.grain,
                    mirror,
                    aspectRatio: state.aspectRatio,
                  });
                } finally {
                  bitmap.close();
                }
              }
            } catch {
              // Gracefully fall back to full-resolution video frame (iOS Safari & some desktop webcams)
            }
          }

          if (!video || video.readyState < 2 || video.videoWidth === 0) {
            throw new Error('Kamera sedang memuat ulang. Tunggu sebentar lalu ketuk shutter lagi.');
          }

          return renderHighResPhoto(video, state.activeLut, {
            intensity: state.intensity,
            exposure: state.exposure,
            grain: state.grain,
            mirror,
            aspectRatio: state.aspectRatio,
          });
        },
        startRecording: async (includeAudio: boolean, onAudioFallback?: () => void) => {
          const canvas = canvasRef.current;
          const video = videoRef.current;
          const state = renderStateRef.current;
          if (!canvas) {
            throw new Error('Viewfinder belum siap untuk merekam video.');
          }
          if (!state.uploadedSource && (!video || video.readyState < 2 || video.videoWidth === 0)) {
            throw new Error('Kamera belum siap untuk merekam video.');
          }
          if (recorderSessionRef.current) {
            recorderSessionRef.current.cancel();
            recorderSessionRef.current = null;
          }

          // Capture a fast 480px LUT-graded JPEG poster thumbnail in parallel
          const thumbSource = state.uploadedSource ?? video;
          if (thumbSource) {
            recordingThumbRef.current = renderHighResPhoto(
              thumbSource,
              state.activeLut,
              {
                intensity: state.intensity,
                exposure: state.exposure,
                grain: state.grain,
                mirror: !state.uploadedSource && state.facingMode === 'user',
                aspectRatio: state.aspectRatio,
              },
              480
            )
              .then((res) => res.blob)
              .catch(() => undefined);
          } else {
            recordingThumbRef.current = null;
          }

          const session = await startCanvasVideoRecording(canvas, {
            includeAudio,
            onAudioFallback,
          });
          recorderSessionRef.current = session;
          return { hasAudio: session.hasAudio, mimeType: session.mimeType };
        },
        stopRecording: async () => {
          const session = recorderSessionRef.current;
          recorderSessionRef.current = null;
          if (!session) {
            throw new Error('Tidak ada perekaman video yang aktif.');
          }
          const result = await session.stop();
          const thumbnailBlob = recordingThumbRef.current
            ? await recordingThumbRef.current
            : undefined;
          recordingThumbRef.current = null;
          return { ...result, thumbnailBlob };
        },
      }),
      [ensureCameraAlive, requestCameraStream]
    );

    // Cleanup interaction timers & active recorder on unmount
    useEffect(() => {
      return () => {
        if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
        if (focusHideTimerRef.current) window.clearTimeout(focusHideTimerRef.current);
        if (evHideTimerRef.current) window.clearTimeout(evHideTimerRef.current);
        if (recorderSessionRef.current) {
          recorderSessionRef.current.cancel();
          recorderSessionRef.current = null;
        }
      };
    }, []);

    const scheduleEvAutoHide = useCallback(() => {
      if (evHideTimerRef.current) window.clearTimeout(evHideTimerRef.current);
      evHideTimerRef.current = window.setTimeout(() => {
        setShowEvControl(false);
      }, 3600);
    }, []);

    const handleFramePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      // Ignore interactions originating from the EV slider panel
      if ((e.target as HTMLElement).closest('[data-ev-control="true"]')) {
        return;
      }
      if (cameraError && !uploadedSource) return;

      didHoldCompareRef.current = false;
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);

      if (!isRecordingRef.current) {
        holdTimerRef.current = window.setTimeout(() => {
          didHoldCompareRef.current = true;
          setIsComparingOriginal(true);
        }, 220);
      }
    };

    const handleFramePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement).closest('[data-ev-control="true"]')) {
        return;
      }

      if (holdTimerRef.current) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }

      if (didHoldCompareRef.current) {
        setIsComparingOriginal(false);
        didHoldCompareRef.current = false;
        return;
      }

      // Short tap -> Focus reticle + reveal vertical EV slider
      if (cameraError && !uploadedSource) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const xPct = Math.max(8, Math.min(92, ((e.clientX - rect.left) / rect.width) * 100));
      const yPct = Math.max(8, Math.min(92, ((e.clientY - rect.top) / rect.height) * 100));

      setFocusPoint({ x: xPct, y: yPct, key: Date.now() });
      setShowEvControl(true);
      scheduleEvAutoHide();

      // Best-effort hardware focus point constraint on supported mobile browsers
      const track = streamRef.current?.getVideoTracks()[0];
      if (track && typeof track.applyConstraints === 'function') {
        try {
          const advancedConstraint = [
            { pointsOfInterest: [{ x: xPct / 100, y: yPct / 100 }] },
          ] as unknown as MediaTrackConstraintSet[];
          track.applyConstraints({ advanced: advancedConstraint }).catch(() => {});
        } catch {
          // Ignore unsupported hardware focus constraints
        }
      }

      if (focusHideTimerRef.current) window.clearTimeout(focusHideTimerRef.current);
      focusHideTimerRef.current = window.setTimeout(() => {
        setFocusPoint(null);
      }, 1300);
    };

    const handleFramePointerCancel = () => {
      if (holdTimerRef.current) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      if (didHoldCompareRef.current) {
        setIsComparingOriginal(false);
        didHoldCompareRef.current = false;
      }
    };

    const evFormatted = `${exposure >= 0 ? '+' : ''}${exposure.toFixed(1)} EV`;
    const isMediaReady = Boolean(uploadedSource) || cameraStage === 'live';

    return (
      <div
        ref={stageRef}
        className="relative flex-1 min-h-0 w-full bg-[#09090B] flex items-center justify-center overflow-hidden select-none touch-none"
      >
        {/* Keep native video in layout tree (opacity-0 1x1px, NOT display:none) so iOS Safari never freezes camera decoding */}
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          disablePictureInPicture
          className="pointer-events-none absolute top-0 left-0 w-px h-px opacity-0 -z-10"
          aria-hidden="true"
        />

        {/* Fitted Aspect-Ratio Optical Viewfinder Frame */}
        <div
          style={{ width: frameSize.width, height: frameSize.height }}
          onPointerDown={handleFramePointerDown}
          onPointerUp={handleFramePointerUp}
          onPointerLeave={handleFramePointerCancel}
          onPointerCancel={handleFramePointerCancel}
          className="relative bg-[#09090B] overflow-hidden ring-1 ring-white/10"
        >
          <canvas
            ref={canvasRef}
            className={`block w-full h-full transition-opacity duration-200 ${
              isMediaReady ? 'opacity-100' : 'opacity-0'
            }`}
          />

          {/* Rule of Thirds 3x3 Optical Grid */}
          {showGrid && isMediaReady && (
            <div className="pointer-events-none absolute inset-0" aria-hidden="true">
              <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/28" />
              <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/28" />
              <div className="absolute top-1/3 left-0 right-0 h-px bg-white/28" />
              <div className="absolute top-2/3 left-0 right-0 h-px bg-white/28" />
            </div>
          )}

          {/* Active LUT subtle optical corner readout (bottom-left of viewfinder) */}
          {isMediaReady && !isComparingOriginal && (
            <div className="pointer-events-none absolute left-3 bottom-2.5 flex items-center gap-2 font-mono text-[10px] tracking-wider text-white/85 drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]">
              <span>{activeLut.code}</span>
              <span className="opacity-50">·</span>
              <span className="tabular-nums">{Math.round(intensity * 100)}%</span>
              {Math.abs(exposure) >= 0.05 && (
                <>
                  <span className="opacity-50">·</span>
                  <span className="tabular-nums">{evFormatted}</span>
                </>
              )}
            </div>
          )}

          {/* Live REC Timecode Optical HUD */}
          {isRecording && (
            <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 px-2.5 py-1 bg-[#09090B]/85 border border-[#DC2626]/70 flex items-center gap-2 font-mono text-[11px] font-semibold tracking-[0.12em] text-white tabular-nums">
              <span
                className="w-2 h-2 rounded-full bg-[#DC2626] animate-pulse"
                aria-hidden="true"
              />
              <span>REC</span>
              <span className="text-white/90">{formatDuration(recordingSeconds)}</span>
            </div>
          )}

          {/* Hold-to-Compare ORIGINAL Indicator */}
          {isComparingOriginal && !isRecording && (
            <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 px-2.5 py-1 bg-[#09090B]/80 border border-white/25 font-mono text-[10px] tracking-[0.14em] text-white uppercase">
              ORIGINAL
            </div>
          )}

          {/* Tap-to-Focus Corner-Bracket Reticle */}
          {focusPoint && (
            <div
              key={focusPoint.key}
              style={{ left: `${focusPoint.x}%`, top: `${focusPoint.y}%` }}
              className="pointer-events-none absolute w-14 h-14 animate-focus-reticle"
              aria-hidden="true"
            >
              <span className="absolute top-0 left-0 w-3 h-3 border-t-2 border-l-2 border-white" />
              <span className="absolute top-0 right-0 w-3 h-3 border-t-2 border-r-2 border-white" />
              <span className="absolute bottom-0 left-0 w-3 h-3 border-b-2 border-l-2 border-white" />
              <span className="absolute bottom-0 right-0 w-3 h-3 border-b-2 border-r-2 border-white" />
              <span className="absolute top-1/2 left-1/2 w-1 h-1 -translate-x-1/2 -translate-y-1/2 bg-white/90" />
            </div>
          )}

          {/* Vertical Thin Exposure Compensation Slider */}
          {isMediaReady && (showEvControl || Math.abs(exposure) >= 0.05) && (
            <div
              data-ev-control="true"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 flex flex-col items-center gap-1.5 py-2 px-1.5 bg-[#09090B]/65 border border-white/15 backdrop-blur-xs"
            >
              <SunMedium className="w-3.5 h-3.5 text-white/90" strokeWidth={1.6} />
              <input
                type="range"
                min={-1}
                max={1}
                step={0.1}
                value={exposure}
                aria-label="Kompensasi Exposure"
                onChange={(e) => {
                  onExposureChange(Number.parseFloat(e.target.value));
                  scheduleEvAutoHide();
                }}
                onPointerDown={(e) => e.stopPropagation()}
                className="kino-ev-slider"
              />
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onExposureChange(0);
                  scheduleEvAutoHide();
                }}
                title="Reset Exposure ke 0.0 EV"
                className="font-mono text-[9px] tabular-nums text-white/90 hover:text-white leading-none px-1 py-0.5"
              >
                {exposure >= 0 ? `+${exposure.toFixed(1)}` : exposure.toFixed(1)}
              </button>
            </div>
          )}

          {/* 80ms White Mechanical Shutter Flash Overlay */}
          <div
            className={`pointer-events-none absolute inset-0 bg-white transition-opacity duration-75 ${
              isFlashing ? 'opacity-95' : 'opacity-0'
            }`}
            aria-hidden="true"
          />

          {/* Loading State */}
          {cameraStage === 'starting' && !uploadedSource && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center bg-[#09090B]">
              <div className="w-7 h-7 border border-white/25 border-t-white rounded-full animate-spin" />
              <p className="font-mono text-[11px] tracking-widest text-white/70 uppercase">
                Meminta Izin & Memuat Kamera...
              </p>
            </div>
          )}

          {/* Camera Permission Request / Denied / Unavailable Fallback */}
          {!uploadedSource &&
            (cameraStage === 'needs_permission' ||
              cameraStage === 'denied' ||
              cameraStage === 'error') && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                onPointerUp={(e) => e.stopPropagation()}
                className="absolute inset-0 flex items-center justify-center p-5 bg-[#09090B]"
              >
                <div className="w-full max-w-sm border border-white/15 bg-[#121215] p-6 text-left">
                  <div className="flex items-center gap-2 text-white mb-2">
                    <Camera className="w-4 h-4 text-[#DC2626]" strokeWidth={1.75} />
                    <h2 className="text-sm font-semibold tracking-tight">
                      {cameraStage === 'needs_permission'
                        ? 'Izinkan Akses Kamera'
                        : cameraStage === 'denied'
                          ? 'Izin Kamera Diperlukan'
                          : 'Kamera Tidak Tersedia'}
                    </h2>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-300 mb-5">
                    {cameraError ||
                      'KINO memerlukan izin kamera untuk menampilkan preview 3D LUT secara real-time.'}
                  </p>

                  <div className="flex flex-col gap-2.5">
                    {/* Direct synchronous onClick call to getUserMedia preserves mobile user-gesture activation */}
                    <button
                      type="button"
                      onClick={() => requestCameraStream(facingMode, true)}
                      className="w-full min-h-[44px] px-4 py-2.5 bg-white text-[#0F172A] text-xs font-semibold flex items-center justify-center gap-2 hover:bg-slate-100 active:scale-[0.99] transition"
                    >
                      {cameraStage === 'denied' ? (
                        <RotateCcw className="w-4 h-4 text-[#DC2626]" strokeWidth={1.75} />
                      ) : (
                        <Camera className="w-4 h-4 text-[#DC2626]" strokeWidth={1.75} />
                      )}
                      <span>Izinkan & Buka Kamera</span>
                    </button>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={onRequestUploadPhoto}
                        className="min-h-[40px] px-3 py-2 border border-white/20 text-white text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-white/10 transition"
                      >
                        <ImagePlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>Dari Galeri</span>
                      </button>
                      <button
                        type="button"
                        onClick={onEnableCalibrationChart}
                        className="min-h-[40px] px-3 py-2 border border-white/20 text-slate-200 text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-white/10 transition"
                      >
                        <Palette className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>Color Chart</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
        </div>
      </div>
    );
  }
);
