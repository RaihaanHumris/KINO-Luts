import { lutToRgbaUint8, lutToWebGL1Strip } from './cubeParser';
import {
  getAspectRatioValue,
  getGrainUniformValue,
  type AspectRatio,
  type GrainLevel,
  type LutPreset,
} from './types';

export interface RenderParams {
  intensity: number; // 0..1
  exposure: number; // -1..1 EV
  grain: GrainLevel;
  mirror: boolean;
  aspectRatio: AspectRatio;
  time: number;
  digitalZoom?: number; // >= 1.0
  stabScale?: number; // >= 1.0 (e.g. 1.06 when EIS active)
  stabOffsetX?: number; // UV compensation X
  stabOffsetY?: number; // UV compensation Y
  sharpness?: number; // 0..1 Contrast-Adaptive Sharpening strength
  clarity?: number; // 0..0.25 subtle optical micro-contrast
}

export type ImageSource =
  | HTMLVideoElement
  | HTMLImageElement
  | HTMLCanvasElement
  | ImageBitmap;

const VERT_WEBGL2 = `#version 300 es
in vec2 a_position;
out vec2 v_texCoord;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
  // Flip Y for HTML video/image source while keeping LUT texture unflipped
  v_texCoord = vec2(a_position.x * 0.5 + 0.5, 0.5 - a_position.y * 0.5);
}
`;

const FRAG_WEBGL2 = `#version 300 es
precision highp float;
precision highp sampler3D;

uniform sampler2D u_image;
uniform sampler3D u_lut;
uniform float u_lutSize;
uniform float u_intensity;
uniform float u_exposure;
uniform float u_grainAmount;
uniform float u_time;
uniform float u_mirror;
uniform vec4 u_cropRect;
uniform vec2 u_texelSize;
uniform float u_sharpness;
uniform float u_clarity;

in vec2 v_texCoord;
out vec4 outColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 sampleCrisp(vec2 uv) {
  vec3 c = texture(u_image, uv).rgb;
  if (u_sharpness <= 0.001) {
    return c;
  }
  vec3 n = texture(u_image, uv + vec2(0.0, -u_texelSize.y)).rgb;
  vec3 s = texture(u_image, uv + vec2(0.0,  u_texelSize.y)).rgb;
  vec3 w = texture(u_image, uv + vec2(-u_texelSize.x, 0.0)).rgb;
  vec3 e = texture(u_image, uv + vec2( u_texelSize.x, 0.0)).rgb;

  vec3 mn = min(c, min(min(n, s), min(w, e)));
  vec3 mx = max(c, max(max(n, s), max(w, e)));

  // Contrast-Adaptive Sharpening (CAS) — crisp detail with zero harsh halos
  vec3 amp = clamp(min(mn, 1.0 - mx) / max(mx, vec3(0.0001)), 0.0, 1.0);
  amp = sqrt(amp);

  vec3 avg = (n + s + w + e) * 0.25;
  vec3 sharpened = c + (c - avg) * (amp * u_sharpness);
  return clamp(sharpened, mn * 0.96, mx * 1.04);
}

vec3 applyOpticalClarity(vec3 c, float clarity) {
  if (clarity <= 0.0001) return c;
  // Gentle optical S-curve micro-contrast centered on midtones for clean, vivid depth
  vec3 sCurve = c * c * (3.0 - 2.0 * c);
  return clamp(mix(c, sCurve, clarity), 0.0, 1.0);
}

vec3 applyExposure(vec3 c, float ev) {
  vec3 scaled = c * pow(2.0, ev);
  // Soft highlight shoulder for positive EV
  vec3 over = max(scaled - vec3(0.85), vec3(0.0));
  vec3 compressed = vec3(0.85) + (vec3(0.15) * (1.0 - exp(-over * 4.5)));
  return clamp(mix(scaled, compressed, step(vec3(0.85), scaled)), 0.0, 1.0);
}

void main() {
  vec2 uv = v_texCoord;
  if (u_mirror > 0.5) {
    uv.x = 1.0 - uv.x;
  }

  vec2 sampleUv = u_cropRect.xy + uv * u_cropRect.zw;
  vec3 original = sampleCrisp(sampleUv);
  vec3 clarified = applyOpticalClarity(original, u_clarity);
  vec3 exposed = applyExposure(clarified, u_exposure);

  vec3 lutCoord = (exposed * (u_lutSize - 1.0) + 0.5) / u_lutSize;
  vec3 graded = texture(u_lut, lutCoord).rgb;

  vec3 color = mix(exposed, graded, clamp(u_intensity, 0.0, 1.0));

  if (u_grainAmount > 0.0001) {
    float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
    // Organic film grain peaks in midtones and tapers gently in deep blacks/pure whites
    float midWeight = 1.0 - abs(luma * 2.0 - 1.0) * 0.55;
    float n1 = hash12(gl_FragCoord.xy + vec2(u_time * 13.7, u_time * 29.3));
    float n2 = hash12(gl_FragCoord.xy * 0.5 + vec2(u_time * 7.1, u_time * 19.9));
    float grain = ((n1 + n2) - 1.0) * u_grainAmount * midWeight;
    color = clamp(color + vec3(grain), 0.0, 1.0);
  }

  outColor = vec4(color, 1.0);
}
`;

const VERT_WEBGL1 = `
attribute vec2 a_position;
varying vec2 v_texCoord;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
  v_texCoord = vec2(a_position.x * 0.5 + 0.5, 0.5 - a_position.y * 0.5);
}
`;

const FRAG_WEBGL1 = `
precision highp float;

uniform sampler2D u_image;
uniform sampler2D u_lut;
uniform float u_lutSize;
uniform float u_intensity;
uniform float u_exposure;
uniform float u_grainAmount;
uniform float u_time;
uniform float u_mirror;
uniform vec4 u_cropRect;
uniform vec2 u_texelSize;
uniform float u_sharpness;
uniform float u_clarity;

varying vec2 v_texCoord;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 sampleCrisp(vec2 uv) {
  vec3 c = texture2D(u_image, uv).rgb;
  if (u_sharpness <= 0.001) {
    return c;
  }
  vec3 n = texture2D(u_image, uv + vec2(0.0, -u_texelSize.y)).rgb;
  vec3 s = texture2D(u_image, uv + vec2(0.0,  u_texelSize.y)).rgb;
  vec3 w = texture2D(u_image, uv + vec2(-u_texelSize.x, 0.0)).rgb;
  vec3 e = texture2D(u_image, uv + vec2( u_texelSize.x, 0.0)).rgb;

  vec3 mn = min(c, min(min(n, s), min(w, e)));
  vec3 mx = max(c, max(max(n, s), max(w, e)));

  vec3 amp = clamp(min(mn, 1.0 - mx) / max(mx, vec3(0.0001)), 0.0, 1.0);
  amp = sqrt(amp);

  vec3 avg = (n + s + w + e) * 0.25;
  vec3 sharpened = c + (c - avg) * (amp * u_sharpness);
  return clamp(sharpened, mn * 0.96, mx * 1.04);
}

vec3 applyOpticalClarity(vec3 c, float clarity) {
  if (clarity <= 0.0001) return c;
  vec3 sCurve = c * c * (3.0 - 2.0 * c);
  return clamp(mix(c, sCurve, clarity), 0.0, 1.0);
}

vec3 applyExposure(vec3 c, float ev) {
  vec3 scaled = c * pow(2.0, ev);
  vec3 over = max(scaled - vec3(0.85), vec3(0.0));
  vec3 compressed = vec3(0.85) + (vec3(0.15) * (1.0 - exp(-over * 4.5)));
  return clamp(mix(scaled, compressed, step(vec3(0.85), scaled)), 0.0, 1.0);
}

vec3 sampleLut2D(vec3 color) {
  float N = u_lutSize;
  float maxIdx = N - 1.0;
  float bScaled = clamp(color.b, 0.0, 1.0) * maxIdx;
  float b0 = floor(bScaled);
  float b1 = min(b0 + 1.0, maxIdx);
  float fb = bScaled - b0;

  float rCoord = clamp(color.r, 0.0, 1.0) * maxIdx;
  float gCoord = clamp(color.g, 0.0, 1.0) * maxIdx;

  float u0 = (b0 * N + rCoord + 0.5) / (N * N);
  float u1 = (b1 * N + rCoord + 0.5) / (N * N);
  float v = (gCoord + 0.5) / N;

  vec3 c0 = texture2D(u_lut, vec2(u0, v)).rgb;
  vec3 c1 = texture2D(u_lut, vec2(u1, v)).rgb;
  return mix(c0, c1, fb);
}

void main() {
  vec2 uv = v_texCoord;
  if (u_mirror > 0.5) {
    uv.x = 1.0 - uv.x;
  }

  vec2 sampleUv = u_cropRect.xy + uv * u_cropRect.zw;
  vec3 original = sampleCrisp(sampleUv);
  vec3 clarified = applyOpticalClarity(original, u_clarity);
  vec3 exposed = applyExposure(clarified, u_exposure);
  vec3 graded = sampleLut2D(exposed);

  vec3 color = mix(exposed, graded, clamp(u_intensity, 0.0, 1.0));

  if (u_grainAmount > 0.0001) {
    float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
    float midWeight = 1.0 - abs(luma * 2.0 - 1.0) * 0.55;
    float n1 = hash12(gl_FragCoord.xy + vec2(u_time * 13.7, u_time * 29.3));
    float n2 = hash12(gl_FragCoord.xy * 0.5 + vec2(u_time * 7.1, u_time * 19.9));
    float grain = ((n1 + n2) - 1.0) * u_grainAmount * midWeight;
    color = clamp(color + vec3(grain), 0.0, 1.0);
  }

  gl_FragColor = vec4(color, 1.0);
}
`;

export function computeCropRect(
  srcWidth: number,
  srcHeight: number,
  aspectRatio: AspectRatio,
  digitalZoom = 1,
  stabScale = 1,
  stabOffsetX = 0,
  stabOffsetY = 0
): [number, number, number, number] {
  if (srcWidth <= 0 || srcHeight <= 0) {
    return [0, 0, 1, 1];
  }
  const srcRatio = srcWidth / srcHeight;
  const targetRatio = getAspectRatioValue(aspectRatio);

  let baseX = 0;
  let baseY = 0;
  let baseW = 1;
  let baseH = 1;

  if (Math.abs(srcRatio - targetRatio) >= 0.001) {
    if (srcRatio > targetRatio) {
      baseW = targetRatio / srcRatio;
      baseX = (1 - baseW) * 0.5;
    } else {
      baseH = srcRatio / targetRatio;
      baseY = (1 - baseH) * 0.5;
    }
  }

  const totalZoom = Math.max(1, digitalZoom) * Math.max(1, stabScale);
  if (totalZoom <= 1.0005 && Math.abs(stabOffsetX) < 0.0001 && Math.abs(stabOffsetY) < 0.0001) {
    return [baseX, baseY, baseW, baseH];
  }

  const zw = baseW / totalZoom;
  const zh = baseH / totalZoom;
  const maxShiftX = (baseW - zw) * 0.48;
  const maxShiftY = (baseH - zh) * 0.48;
  const clampedOffX = Math.max(-maxShiftX, Math.min(maxShiftX, stabOffsetX));
  const clampedOffY = Math.max(-maxShiftY, Math.min(maxShiftY, stabOffsetY));

  const zx = Math.max(0, Math.min(1 - zw, baseX + (baseW - zw) * 0.5 + clampedOffX));
  const zy = Math.max(0, Math.min(1 - zh, baseY + (baseH - zh) * 0.5 + clampedOffY));
  return [zx, zy, zw, zh];
}

export function getSourceDimensions(source: ImageSource): { width: number; height: number } {
  if (source instanceof HTMLVideoElement) {
    return { width: source.videoWidth, height: source.videoHeight };
  }
  if (source instanceof HTMLImageElement) {
    return {
      width: source.naturalWidth || source.width,
      height: source.naturalHeight || source.height,
    };
  }
  return { width: source.width, height: source.height };
}

function compileShader(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  type: number,
  source: string
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error('Tidak dapat membuat WebGL shader.');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? 'Unknown shader error';
    gl.deleteShader(shader);
    throw new Error(`Shader compile error: ${log}`);
  }
  return shader;
}

function createProgram(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  vertSrc: string,
  fragSrc: string
): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  const program = gl.createProgram();
  if (!program) {
    throw new Error('Tidak dapat membuat WebGL program.');
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? 'Unknown link error';
    gl.deleteProgram(program);
    throw new Error(`Program link error: ${log}`);
  }
  return program;
}

export class WebGLLutRenderer {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | WebGLRenderingContext;
  public readonly isWebGL2: boolean;
  private program: WebGLProgram;
  private vertexBuffer: WebGLBuffer;
  private imageTexture: WebGLTexture;
  private lutTexture: WebGLTexture;
  private activeLutSize = 33;
  private activeLutId: string | null = null;

  private uniforms: {
    u_image: WebGLUniformLocation | null;
    u_lut: WebGLUniformLocation | null;
    u_lutSize: WebGLUniformLocation | null;
    u_intensity: WebGLUniformLocation | null;
    u_exposure: WebGLUniformLocation | null;
    u_grainAmount: WebGLUniformLocation | null;
    u_time: WebGLUniformLocation | null;
    u_mirror: WebGLUniformLocation | null;
    u_cropRect: WebGLUniformLocation | null;
    u_texelSize: WebGLUniformLocation | null;
    u_sharpness: WebGLUniformLocation | null;
    u_clarity: WebGLUniformLocation | null;
  };

  constructor(canvas: HTMLCanvasElement, preserveDrawingBuffer = false) {
    this.canvas = canvas;
    const contextAttrs: WebGLContextAttributes = {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer,
    };

    const gl2 = canvas.getContext('webgl2', contextAttrs) as WebGL2RenderingContext | null;
    if (gl2) {
      this.gl = gl2;
      this.isWebGL2 = true;
    } else {
      const gl1 =
        (canvas.getContext('webgl', contextAttrs) as WebGLRenderingContext | null) ||
        (canvas.getContext('experimental-webgl', contextAttrs) as WebGLRenderingContext | null);
      if (!gl1) {
        throw new Error('Browser ini tidak mendukung WebGL.');
      }
      this.gl = gl1;
      this.isWebGL2 = false;
    }

    const gl = this.gl;
    this.program = createProgram(
      gl,
      this.isWebGL2 ? VERT_WEBGL2 : VERT_WEBGL1,
      this.isWebGL2 ? FRAG_WEBGL2 : FRAG_WEBGL1
    );

    const vbo = gl.createBuffer();
    if (!vbo) throw new Error('Gagal membuat vertex buffer.');
    this.vertexBuffer = vbo;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const posLoc = gl.getAttribLocation(this.program, 'a_position');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const imgTex = gl.createTexture();
    const lutTex = gl.createTexture();
    if (!imgTex || !lutTex) {
      throw new Error('Gagal membuat tekstur WebGL.');
    }
    this.imageTexture = imgTex;
    this.lutTexture = lutTex;

    // Configure source image texture
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.imageTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    this.uniforms = {
      u_image: gl.getUniformLocation(this.program, 'u_image'),
      u_lut: gl.getUniformLocation(this.program, 'u_lut'),
      u_lutSize: gl.getUniformLocation(this.program, 'u_lutSize'),
      u_intensity: gl.getUniformLocation(this.program, 'u_intensity'),
      u_exposure: gl.getUniformLocation(this.program, 'u_exposure'),
      u_grainAmount: gl.getUniformLocation(this.program, 'u_grainAmount'),
      u_time: gl.getUniformLocation(this.program, 'u_time'),
      u_mirror: gl.getUniformLocation(this.program, 'u_mirror'),
      u_cropRect: gl.getUniformLocation(this.program, 'u_cropRect'),
      u_texelSize: gl.getUniformLocation(this.program, 'u_texelSize'),
      u_sharpness: gl.getUniformLocation(this.program, 'u_sharpness'),
      u_clarity: gl.getUniformLocation(this.program, 'u_clarity'),
    };
  }

  public getMaxTextureSize(): number {
    return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number;
  }

  public isContextLost(): boolean {
    return this.gl.isContextLost();
  }

  public uploadLut(preset: LutPreset): void {
    const cacheKey = `${preset.id}:${preset.revision ?? 0}`;
    if (this.activeLutId === cacheKey) {
      return;
    }

    const gl = this.gl;
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

    if (this.isWebGL2) {
      const gl2 = gl as WebGL2RenderingContext;
      const rgba = lutToRgbaUint8(preset.data, preset.size);

      gl2.activeTexture(gl2.TEXTURE1);
      gl2.bindTexture(gl2.TEXTURE_3D, this.lutTexture);
      gl2.texParameteri(gl2.TEXTURE_3D, gl2.TEXTURE_WRAP_S, gl2.CLAMP_TO_EDGE);
      gl2.texParameteri(gl2.TEXTURE_3D, gl2.TEXTURE_WRAP_T, gl2.CLAMP_TO_EDGE);
      gl2.texParameteri(gl2.TEXTURE_3D, gl2.TEXTURE_WRAP_R, gl2.CLAMP_TO_EDGE);
      gl2.texParameteri(gl2.TEXTURE_3D, gl2.TEXTURE_MIN_FILTER, gl2.LINEAR);
      gl2.texParameteri(gl2.TEXTURE_3D, gl2.TEXTURE_MAG_FILTER, gl2.LINEAR);

      gl2.texImage3D(
        gl2.TEXTURE_3D,
        0,
        gl2.RGBA,
        preset.size,
        preset.size,
        preset.size,
        0,
        gl2.RGBA,
        gl2.UNSIGNED_BYTE,
        rgba
      );
      this.activeLutSize = preset.size;
    } else {
      const maxTex = this.getMaxTextureSize();
      const { pixels, effectiveSize, width, height } = lutToWebGL1Strip(
        preset.data,
        preset.size,
        maxTex
      );

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.lutTexture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        width,
        height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        pixels
      );
      this.activeLutSize = effectiveSize;
    }

    this.activeLutId = cacheKey;
  }

  public renderFrame(
    source: ImageSource,
    params: RenderParams,
    skipImageUpload = false
  ): void {
    const { width: srcW, height: srcH } = getSourceDimensions(source);
    if (srcW === 0 || srcH === 0) return;

    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.program);

    // Upload current video/image frame only when new frame or new image arrives
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.imageTexture);
    if (!skipImageUpload) {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    }

    // Bind LUT texture on unit 1
    gl.activeTexture(gl.TEXTURE1);
    if (this.isWebGL2) {
      const gl2 = gl as WebGL2RenderingContext;
      gl2.bindTexture(gl2.TEXTURE_3D, this.lutTexture);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, this.lutTexture);
    }

    const digitalZoom = Math.max(1, params.digitalZoom ?? 1);
    const stabScale = Math.max(1, params.stabScale ?? 1);
    const [cropX, cropY, cropW, cropH] = computeCropRect(
      srcW,
      srcH,
      params.aspectRatio,
      digitalZoom,
      stabScale,
      params.stabOffsetX ?? 0,
      params.stabOffsetY ?? 0
    );

    // Subtle optical clarity + Contrast-Adaptive Sharpening (boosted gently when digitally zoomed)
    const defaultSharp = Math.min(0.82, 0.52 + Math.max(0, digitalZoom - 1) * 0.14);
    const sharpness = params.sharpness ?? defaultSharp;
    const clarity = params.clarity ?? 0.08;

    gl.uniform1i(this.uniforms.u_image, 0);
    gl.uniform1i(this.uniforms.u_lut, 1);
    gl.uniform1f(this.uniforms.u_lutSize, this.activeLutSize);
    gl.uniform1f(this.uniforms.u_intensity, params.intensity);
    gl.uniform1f(this.uniforms.u_exposure, params.exposure);
    gl.uniform1f(this.uniforms.u_grainAmount, getGrainUniformValue(params.grain));
    gl.uniform1f(this.uniforms.u_time, params.time);
    gl.uniform1f(this.uniforms.u_mirror, params.mirror ? 1.0 : 0.0);
    gl.uniform4f(this.uniforms.u_cropRect, cropX, cropY, cropW, cropH);
    gl.uniform2f(this.uniforms.u_texelSize, 1.0 / srcW, 1.0 / srcH);
    gl.uniform1f(this.uniforms.u_sharpness, sharpness);
    gl.uniform1f(this.uniforms.u_clarity, clarity);

    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  public dispose(): void {
    const gl = this.gl;
    gl.deleteTexture(this.imageTexture);
    gl.deleteTexture(this.lutTexture);
    gl.deleteBuffer(this.vertexBuffer);
    gl.deleteProgram(this.program);
    const loseExt = gl.getExtension('WEBGL_lose_context');
    if (loseExt) {
      loseExt.loseContext();
    }
  }
}

interface SharedExportPipeline {
  canvas: HTMLCanvasElement;
  renderer: WebGLLutRenderer;
}

let sharedExportPipeline: SharedExportPipeline | null = null;

function getSharedExportPipeline(): SharedExportPipeline {
  if (sharedExportPipeline && !sharedExportPipeline.renderer.isContextLost()) {
    return sharedExportPipeline;
  }
  if (sharedExportPipeline) {
    try {
      sharedExportPipeline.renderer.dispose();
    } catch {
      // Ignore cleanup errors on lost context
    }
    sharedExportPipeline = null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const renderer = new WebGLLutRenderer(canvas, true);
  sharedExportPipeline = { canvas, renderer };
  return sharedExportPipeline;
}

function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  const mimeMatch = parts[0]?.match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const binary = atob(parts[1] || '');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

function canvasToJpegBlobSafe(canvas: HTMLCanvasElement, quality = 0.95): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    let settled = false;

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        const fallbackUrl = canvas.toDataURL('image/jpeg', quality);
        resolve(dataUrlToBlob(fallbackUrl));
      } catch {
        reject(new Error('Ekspor gambar melewati batas waktu. Coba ambil foto ulang.'));
      }
    }, 5500);

    try {
      canvas.toBlob(
        (result) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          if (result && result.size > 0) {
            resolve(result);
            return;
          }
          try {
            const fallbackUrl = canvas.toDataURL('image/jpeg', quality);
            resolve(dataUrlToBlob(fallbackUrl));
          } catch {
            reject(new Error('Gagal mengekspor gambar JPEG resolusi tinggi.'));
          }
        },
        'image/jpeg',
        quality
      );
    } catch {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try {
        const fallbackUrl = canvas.toDataURL('image/jpeg', quality);
        resolve(dataUrlToBlob(fallbackUrl));
      } catch {
        reject(new Error('Gagal mengekspor gambar JPEG resolusi tinggi.'));
      }
    }
  });
}

/**
 * Renders a high-resolution photo through a reusable offscreen WebGL LUT pipeline.
 * Reusing one offscreen context and shrinking its backing buffer back to 1x1 after export
 * prevents iOS Safari WebKit from evicting the live camera WebGL context under 4K GPU load.
 */
export async function renderHighResPhoto(
  source: ImageSource,
  preset: LutPreset,
  params: Omit<RenderParams, 'time'>,
  maxEdgeLimit = 4096
): Promise<{ blob: Blob; width: number; height: number }> {
  const { width: srcW, height: srcH } = getSourceDimensions(source);
  if (srcW === 0 || srcH === 0) {
    throw new Error('Sumber gambar belum siap untuk diproses.');
  }

  const { canvas: offscreen, renderer } = getSharedExportPipeline();

  try {
    const maxEdge = Math.min(maxEdgeLimit, renderer.getMaxTextureSize());
    const [, , cropScaleX, cropScaleY] = computeCropRect(
      srcW,
      srcH,
      params.aspectRatio,
      1,
      1
    );

    let outW = Math.round(srcW * cropScaleX);
    let outH = Math.round(srcH * cropScaleY);

    const longest = Math.max(outW, outH);
    if (longest > maxEdge) {
      const scale = maxEdge / longest;
      outW = Math.max(1, Math.round(outW * scale));
      outH = Math.max(1, Math.round(outH * scale));
    }

    offscreen.width = outW;
    offscreen.height = outH;

    renderer.uploadLut(preset);
    renderer.renderFrame(source, {
      ...params,
      time: 42.17,
    });

    const blob = await canvasToJpegBlobSafe(offscreen, 0.97);
    return { blob, width: outW, height: outH };
  } finally {
    // Immediately release 4K offscreen framebuffer RAM while keeping the context warm
    offscreen.width = 1;
    offscreen.height = 1;
  }
}
