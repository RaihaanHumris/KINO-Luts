/**
 * Generates an optical Macbeth-inspired studio color checker + tonal gradient test canvas
 * so users without a webcam or uploaded photo can still preview 3D LUT accuracy live.
 */
export function createCalibrationChartCanvas(width = 1600, height = 1200): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  // Soft studio daylight backdrop gradient (sky -> warm neutral studio wall -> slate shadow)
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#c8dceb');
  bg.addColorStop(0.42, '#ebe4da');
  bg.addColorStop(0.75, '#c5b8a8');
  bg.addColorStop(1, '#262b30');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Subtle architectural light shafts (tests highlight shoulder & split toning)
  const sunGlow = ctx.createRadialGradient(
    width * 0.24,
    height * 0.22,
    40,
    width * 0.24,
    height * 0.22,
    width * 0.55
  );
  sunGlow.addColorStop(0, 'rgba(255, 249, 238, 0.85)');
  sunGlow.addColorStop(0.5, 'rgba(255, 240, 218, 0.2)');
  sunGlow.addColorStop(1, 'rgba(255, 240, 218, 0)');
  ctx.fillStyle = sunGlow;
  ctx.fillRect(0, 0, width, height);

  // Dark matte optical chart board in center
  const boardW = Math.round(width * 0.72);
  const boardH = Math.round(height * 0.54);
  const boardX = Math.round((width - boardW) / 2);
  const boardY = Math.round((height - boardH) / 2);

  ctx.fillStyle = '#18181b';
  ctx.fillRect(boardX, boardY, boardW, boardH);

  // 24 ColorChecker Classic reference patches (4 rows x 6 cols)
  const patches = [
    // Row 1: Natural tones (skin, foliage, sky)
    '#735244', '#c29682', '#627a9d', '#576c43', '#8580b1', '#67bdaa',
    // Row 2: Rich chromatics
    '#d67e2c', '#505ba6', '#c15a63', '#5e3c6c', '#9dbc40', '#e0a32e',
    // Row 3: Primaries & secondaries
    '#383d96', '#469449', '#af363c', '#e7c71f', '#bb5695', '#0885a1',
    // Row 4: Neutral gray ramp (white to deep black)
    '#f3f3f2', '#c8c8c8', '#a0a0a0', '#7a7a79', '#555555', '#2a2a2a',
  ];

  const cols = 6;
  const rows = 4;
  const pad = Math.round(boardW * 0.035);
  const gap = Math.round(boardW * 0.02);
  const cellW = (boardW - pad * 2 - gap * (cols - 1)) / cols;
  const cellH = (boardH - pad * 2 - gap * (rows - 1)) / rows;

  patches.forEach((hex, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = boardX + pad + col * (cellW + gap);
    const y = boardY + pad + row * (cellH + gap);
    ctx.fillStyle = hex;
    ctx.fillRect(x, y, cellW, cellH);
  });

  // Smooth skin-to-sky continuous ramp above & below chart
  const rampY = boardY - Math.round(height * 0.08);
  const rampH = Math.round(height * 0.045);
  const skinRamp = ctx.createLinearGradient(boardX, 0, boardX + boardW, 0);
  skinRamp.addColorStop(0, '#161b22');
  skinRamp.addColorStop(0.25, '#8c5f4c');
  skinRamp.addColorStop(0.5, '#d8b099');
  skinRamp.addColorStop(0.75, '#7294b4');
  skinRamp.addColorStop(1, '#f7f8fa');
  ctx.fillStyle = skinRamp;
  ctx.fillRect(boardX, rampY, boardW, rampH);

  // Subtle chart label
  ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.font = '500 22px monospace';
  ctx.fillText('KINO OPTICAL COLOR REFERENCE · 24-PATCH', boardX, boardY + boardH + 38);

  return canvas;
}
