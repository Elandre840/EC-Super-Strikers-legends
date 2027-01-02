import * as THREE from 'three';

export function createPitchTextures(
  maxAnisotropy: number,
  isStreetCage: boolean,
): { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  const w = 1024;
  const h = 640;

  // Color / Albedo map
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Natural mowed grass stripes (olive-emerald turf for clear ball contrast; Street Cage darker rich turf)
  const stripes = 14;
  const sw = w / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = isStreetCage
      ? i % 2 === 0 ? '#1b5835' : '#164b2d'
      : i % 2 === 0 ? '#246d3d' : '#1e5f34';
    ctx.fillRect(i * sw, 0, sw + 1, h);
  }

  // Very subtle cross-mowing bands for broadcast pitch depth
  const crossBands = 8;
  const bh = h / crossBands;
  for (let j = 0; j < crossBands; j++) {
    if (j % 2 === 0) {
      ctx.fillStyle = 'rgba(255, 250, 220, 0.024)';
      ctx.fillRect(0, j * bh, w, bh);
    } else {
      ctx.fillStyle = 'rgba(0, 18, 8, 0.028)';
      ctx.fillRect(0, j * bh, w, bh);
    }
  }

  // Subtle organic turf grain noise
  for (let i = 0; i < 18000; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,252,235,0.032)' : 'rgba(8,22,12,0.044)';
    ctx.fillRect(x, y, 2, 2);
  }

  // Subtle worn center & goal-mouth turf texture
  const wear = ctx.createRadialGradient(w * 0.5, h * 0.5, 22, w * 0.5, h * 0.5, 195);
  wear.addColorStop(0, 'rgba(72, 62, 36, 0.16)');
  wear.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = wear;
  ctx.fillRect(0, 0, w, h);

  // Pitch boundary & markings
  const padX = 48;
  const padY = 44;
  const pw = w - padX * 2;
  const ph = h - padY * 2;

  const lineColor = isStreetCage ? 'rgba(242, 183, 44, 0.90)' : 'rgba(248, 248, 242, 0.92)';
  ctx.strokeStyle = lineColor;
  ctx.lineWidth = 6;
  ctx.strokeRect(padX, padY, pw, ph);

  // Halfway line
  ctx.beginPath();
  ctx.moveTo(w / 2, padY);
  ctx.lineTo(w / 2, h - padY);
  ctx.stroke();

  // Center circle + spot
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, 74, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = isStreetCage ? '#f2b72c' : '#f8f8f2';
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, 7, 0, Math.PI * 2);
  ctx.fill();

  // Left & Right penalty boxes
  const boxW = 148;
  const boxH = 264;
  ctx.strokeRect(padX, h / 2 - boxH / 2, boxW, boxH);
  ctx.strokeRect(w - padX - boxW, h / 2 - boxH / 2, boxW, boxH);

  // Inner 6-yard goal areas (improved goal-area readability)
  const gBoxW = 54;
  const gBoxH = 128;
  ctx.fillStyle = isStreetCage ? 'rgba(242, 183, 44, 0.04)' : 'rgba(255, 255, 248, 0.045)';
  ctx.fillRect(padX, h / 2 - gBoxH / 2, gBoxW, gBoxH);
  ctx.fillRect(w - padX - gBoxW, h / 2 - gBoxH / 2, gBoxW, gBoxH);
  ctx.strokeRect(padX, h / 2 - gBoxH / 2, gBoxW, gBoxH);
  ctx.strokeRect(w - padX - gBoxW, h / 2 - gBoxH / 2, gBoxW, gBoxH);

  // Penalty spots
  ctx.fillStyle = isStreetCage ? '#f2b72c' : '#f8f8f2';
  ctx.beginPath();
  ctx.arc(padX + 104, h / 2, 5, 0, Math.PI * 2);
  ctx.arc(w - padX - 104, h / 2, 5, 0, Math.PI * 2);
  ctx.fill();

  // Penalty arcs
  ctx.beginPath();
  ctx.arc(padX + boxW - 22, h / 2, 56, -0.95, 0.95);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(w - padX - boxW + 22, h / 2, 56, Math.PI - 0.95, Math.PI + 0.95);
  ctx.stroke();

  // Corner arcs
  const cr = 20;
  [
    [padX, padY, 0, Math.PI / 2],
    [w - padX, padY, Math.PI / 2, Math.PI],
    [w - padX, h - padY, Math.PI, Math.PI * 1.5],
    [padX, h - padY, Math.PI * 1.5, Math.PI * 2],
  ].forEach(([cx, cy, a0, a1]) => {
    ctx.beginPath();
    ctx.arc(cx, cy, cr, a0, a1);
    ctx.stroke();
  });

  // Wet night roughness map (linear space — darker = glossier rain puddle sheen!)
  const rCanvas = document.createElement('canvas');
  rCanvas.width = 512;
  rCanvas.height = 320;
  const rCtx = rCanvas.getContext('2d')!;
  rCtx.fillStyle = '#b4b4b4';
  rCtx.fillRect(0, 0, 512, 320);
  for (let i = 0; i < 42; i++) {
    const px = Math.random() * 512;
    const py = Math.random() * 320;
    const rad = 18 + Math.random() * 48;
    const g = rCtx.createRadialGradient(px, py, 2, px, py, rad);
    g.addColorStop(0, 'rgba(40,40,40,0.65)');
    g.addColorStop(1, 'rgba(180,180,180,0)');
    rCtx.fillStyle = g;
    rCtx.fillRect(px - rad, py - rad, rad * 2, rad * 2);
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.anisotropy = Math.min(4, maxAnisotropy);

  return { map, roughnessMap };
}

export function createBallTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f8f6f0';
  ctx.fillRect(0, 0, 512, 256);

  // Bold classic + gold street panels so ball spin is unmistakably visible!
  ctx.fillStyle = '#14171f';
  const dots = [
    [64, 64], [192, 64], [320, 64], [448, 64],
    [128, 128], [256, 128], [384, 128], [0, 128], [512, 128],
    [64, 192], [192, 192], [320, 192], [448, 192],
  ];
  dots.forEach(([x, y]) => {
    ctx.beginPath();
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 - Math.PI / 2;
      const px = x + Math.cos(a) * 26;
      const py = y + Math.sin(a) * 26;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#f2b72c';
    ctx.lineWidth = 3;
    ctx.stroke();
  });

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createJerseyTexture(
  primaryHex: string,
  secondaryHex: string,
  jerseyNumber: number,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = primaryHex;
  ctx.fillRect(0, 0, 256, 256);

  // Athletic shoulder sash / band
  ctx.fillStyle = secondaryHex;
  ctx.fillRect(0, 18, 256, 26);
  ctx.fillStyle = 'rgba(242, 183, 44, 0.85)';
  ctx.fillRect(0, 44, 256, 8);

  // Dorsal & front number
  ctx.fillStyle = '#f8f7f2';
  ctx.font = 'bold 88px "Barlow Condensed", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = 'rgba(0,0,0,0.5)';
  ctx.lineWidth = 6;
  const num = String(jerseyNumber);
  ctx.strokeText(num, 64, 148);
  ctx.fillText(num, 64, 148);
  ctx.strokeText(num, 192, 148);
  ctx.fillText(num, 192, 148);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createBannerTexture(label: string, accentHex = '#f2b72c'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 96;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#101319';
  ctx.fillRect(0, 0, 512, 96);
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 512, 8);
  ctx.fillRect(0, 88, 512, 8);
  ctx.fillStyle = '#f6f4ee';
  ctx.font = '800 38px "Barlow Condensed", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label.toUpperCase(), 256, 50);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
  grad.addColorStop(0, 'rgba(0,0,0,0.62)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.28)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}
