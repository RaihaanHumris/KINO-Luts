export interface HardwareCameraCapabilities {
  supportsHardwareZoom: boolean;
  minZoom: number;
  maxZoom: number;
  zoomStep: number;
  supportsContinuousFocus: boolean;
  supportsContinuousExposure: boolean;
  supportsContinuousWB: boolean;
}

interface ExtendedMediaTrackCapabilities extends MediaTrackCapabilities {
  zoom?: { min?: number; max?: number; step?: number };
  focusMode?: string[];
  exposureMode?: string[];
  whiteBalanceMode?: string[];
  resizeMode?: string[];
}

interface DeviceMotionEventConstructorWithPermission {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

/**
 * Inspects native camera hardware capabilities safely across iOS Safari, Android Chrome, and Desktop.
 */
export function extractCameraCapabilities(
  track: MediaStreamTrack | undefined
): HardwareCameraCapabilities {
  const fallback: HardwareCameraCapabilities = {
    supportsHardwareZoom: false,
    minZoom: 1,
    maxZoom: 1,
    zoomStep: 0.1,
    supportsContinuousFocus: false,
    supportsContinuousExposure: false,
    supportsContinuousWB: false,
  };

  if (!track || typeof track.getCapabilities !== 'function') {
    return fallback;
  }

  try {
    const caps = track.getCapabilities() as ExtendedMediaTrackCapabilities;
    const zoomCap = caps.zoom;
    const hasZoom =
      Boolean(zoomCap) &&
      typeof zoomCap?.min === 'number' &&
      typeof zoomCap?.max === 'number' &&
      zoomCap.max > zoomCap.min;

    return {
      supportsHardwareZoom: hasZoom,
      minZoom: hasZoom && typeof zoomCap?.min === 'number' ? zoomCap.min : 1,
      maxZoom: hasZoom && typeof zoomCap?.max === 'number' ? zoomCap.max : 1,
      zoomStep: hasZoom && typeof zoomCap?.step === 'number' && zoomCap.step > 0 ? zoomCap.step : 0.1,
      supportsContinuousFocus:
        Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous'),
      supportsContinuousExposure:
        Array.isArray(caps.exposureMode) && caps.exposureMode.includes('continuous'),
      supportsContinuousWB:
        Array.isArray(caps.whiteBalanceMode) && caps.whiteBalanceMode.includes('continuous'),
    };
  } catch {
    return fallback;
  }
}

/**
 * Configures native camera ISP controls (continuous AF/AE/AWB + native resolution without software resize)
 * so the video feed feels stable and crisp like the phone's built-in camera app.
 */
export async function applyNativeISPStabilization(
  track: MediaStreamTrack,
  caps: HardwareCameraCapabilities
): Promise<void> {
  if (typeof track.applyConstraints !== 'function') return;

  const advanced: Record<string, unknown> = {};
  if (caps.supportsContinuousFocus) advanced.focusMode = 'continuous';
  if (caps.supportsContinuousExposure) advanced.exposureMode = 'continuous';
  if (caps.supportsContinuousWB) advanced.whiteBalanceMode = 'continuous';

  if (Object.keys(advanced).length > 0) {
    try {
      await track.applyConstraints({
        advanced: [advanced as MediaTrackConstraintSet],
      });
    } catch {
      // Ignore if device rejects one of the advanced ISP constraints
    }
  }
}

/**
 * Applies hardware optical/sensor zoom to the camera track safely.
 */
export async function applyHardwareZoom(
  track: MediaStreamTrack | undefined,
  hwZoom: number
): Promise<boolean> {
  if (!track || track.readyState !== 'live' || typeof track.applyConstraints !== 'function') {
    return false;
  }
  try {
    await track.applyConstraints({
      advanced: [{ zoom: hwZoom } as unknown as MediaTrackConstraintSet],
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Splits a user target zoom (e.g. 2.5x) into hardware optical/sensor zoom + WebGL digital zoom
 * so we always use native lens quality first and never double-zoom.
 */
export function splitHybridZoom(
  targetZoom: number,
  caps: HardwareCameraCapabilities
): { hwZoom: number; digitalZoom: number } {
  if (!caps.supportsHardwareZoom) {
    return {
      hwZoom: 1,
      digitalZoom: Math.max(1, targetZoom),
    };
  }

  const clampedHw = Math.max(caps.minZoom, Math.min(caps.maxZoom, targetZoom));
  // Round to hardware step if available
  const steppedHw =
    caps.zoomStep > 0
      ? Math.round(clampedHw / caps.zoomStep) * caps.zoomStep
      : clampedHw;
  const safeHw = Math.max(caps.minZoom, Math.min(caps.maxZoom, steppedHw));
  const digitalZoom = safeHw > 0 ? Math.max(1, targetZoom / safeHw) : 1;

  return {
    hwZoom: safeHw,
    digitalZoom,
  };
}

/**
 * Requests iOS 13+ DeviceMotion permission inside a user gesture when required.
 * Returns true if gyroscope motion data is available.
 */
export async function requestGyroStabilizerPermission(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof DeviceMotionEvent === 'undefined') {
    return false;
  }
  const ctor = DeviceMotionEvent as unknown as DeviceMotionEventConstructorWithPermission;
  if (typeof ctor.requestPermission === 'function') {
    try {
      const result = await ctor.requestPermission();
      return result === 'granted';
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Real-time high-pass + spring-damper gyroscope electronic image stabilizer (EIS).
 * Cancels rapid handheld micro-shake (> 1.5Hz) within a small overscan margin while
 * allowing smooth intentional pans with zero motion blur.
 */
export class GyroOpticalStabilizer {
  private offsetX = 0;
  private offsetY = 0;
  private lastSampleMs = 0;
  private active = false;
  private maxUvOffset = 0.028;

  public reset(): void {
    this.offsetX = 0;
    this.offsetY = 0;
    this.lastSampleMs = 0;
  }

  public isReceivingGyro(): boolean {
    return this.active && performance.now() - this.lastSampleMs < 1200;
  }

  public handleDeviceMotion = (
    event: DeviceMotionEvent,
    mirror: boolean
  ): void => {
    const rot = event.rotationRate;
    if (!rot) return;
    const alpha = typeof rot.alpha === 'number' ? rot.alpha : 0; // pitch rate (deg/s)
    const beta = typeof rot.beta === 'number' ? rot.beta : 0; // yaw/roll rate (deg/s)
    const gamma = typeof rot.gamma === 'number' ? rot.gamma : 0; // yaw rate in portrait (deg/s)

    if (alpha === 0 && beta === 0 && gamma === 0) return;

    const now = performance.now();
    const dt =
      this.lastSampleMs > 0
        ? Math.min(0.05, Math.max(0.004, (now - this.lastSampleMs) / 1000))
        : 0.016;
    this.lastSampleMs = now;
    this.active = true;

    const isLandscape = window.innerWidth > window.innerHeight;
    const yawDegPerSec = isLandscape ? beta : gamma;
    const pitchDegPerSec = isLandscape ? gamma : alpha;

    // Convert angular displacement (deg) to UV compensation (~60deg horizontal FOV)
    const uvPerDeg = 1 / 62;
    const dir = mirror ? -1 : 1;
    const dx = -yawDegPerSec * dt * uvPerDeg * dir * 0.72;
    const dy = pitchDegPerSec * dt * uvPerDeg * 0.72;

    // Integrate micro-shake and softly spring back toward center so intentional pans stay natural
    const decay = Math.exp(-5.2 * dt);
    this.offsetX = Math.max(
      -this.maxUvOffset,
      Math.min(this.maxUvOffset, this.offsetX * decay + dx)
    );
    this.offsetY = Math.max(
      -this.maxUvOffset,
      Math.min(this.maxUvOffset, this.offsetY * decay + dy)
    );
  };

  public getCompensation(enabled: boolean): {
    scale: number;
    offsetX: number;
    offsetY: number;
  } {
    if (!enabled) {
      return { scale: 1, offsetX: 0, offsetY: 0 };
    }
    if (!this.isReceivingGyro()) {
      // Gently decay back to center when stationary or on desktop without gyro
      this.offsetX *= 0.85;
      this.offsetY *= 0.85;
      return { scale: 1, offsetX: 0, offsetY: 0 };
    }
    return {
      scale: 1.06,
      offsetX: this.offsetX,
      offsetY: this.offsetY,
    };
  }
}
