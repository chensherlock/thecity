import * as THREE from 'three';

export interface ProceduralTextureSet {
  wallStucco: THREE.CanvasTexture;
  roofTile: THREE.CanvasTexture;
  metalCorrugated: THREE.CanvasTexture;
  windowResDay: THREE.CanvasTexture;
  windowResEmissive: THREE.CanvasTexture;
  windowComDay: THREE.CanvasTexture;
  windowComEmissive: THREE.CanvasTexture;
  asphalt: THREE.CanvasTexture;
  sidewalk: THREE.CanvasTexture;
}

let cachedTextures: ProceduralTextureSet | null | undefined;

function seededRand(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  return [canvas, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

function buildWallStucco(): THREE.CanvasTexture | null {
  const pair = makeCanvas(128);
  if (!pair) return null;
  const [canvas, ctx] = pair;
  const rand = seededRand(101);

  ctx.fillStyle = '#f2f2f2';
  ctx.fillRect(0, 0, 128, 128);

  // Subtle horizontal siding / masonry bands
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.065)';
  ctx.lineWidth = 1;
  for (let y = 16; y < 128; y += 16) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(128, y + 0.5);
    ctx.stroke();
  }

  // Fine plaster speckles
  for (let i = 0; i < 900; i++) {
    const x = Math.floor(rand() * 128);
    const y = Math.floor(rand() * 128);
    const v = rand() > 0.5 ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.06)';
    ctx.fillStyle = v;
    ctx.fillRect(x, y, 2, 2);
  }

  return finalizeTexture(canvas, true);
}

function buildRoofTile(): THREE.CanvasTexture | null {
  const pair = makeCanvas(128);
  if (!pair) return null;
  const [canvas, ctx] = pair;
  const rand = seededRand(202);

  ctx.fillStyle = '#e6e6e6';
  ctx.fillRect(0, 0, 128, 128);

  const rowH = 16;
  const colW = 16;
  for (let row = 0; row < 128 / rowH; row++) {
    const y = row * rowH;
    const offset = (row % 2) * (colW * 0.5);
    // Horizontal overlap shadow
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.fillRect(0, y + rowH - 2, 128, 2);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(0, y, 128, 2);

    for (let col = -1; col <= 128 / colW; col++) {
      const x = col * colW + offset;
      const shade = 225 + Math.floor((rand() - 0.5) * 26);
      ctx.fillStyle = `rgba(${shade}, ${shade}, ${shade}, 0.35)`;
      ctx.fillRect(x + 1, y + 2, colW - 2, rowH - 4);
      ctx.fillStyle = 'rgba(0,0,0,0.12)';
      ctx.fillRect(x, y, 1, rowH);
    }
  }

  return finalizeTexture(canvas, true);
}

function buildMetalCorrugated(): THREE.CanvasTexture | null {
  const pair = makeCanvas(128);
  if (!pair) return null;
  const [canvas, ctx] = pair;

  ctx.fillStyle = '#e4e4e4';
  ctx.fillRect(0, 0, 128, 128);

  for (let x = 0; x < 128; x += 8) {
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(x, 0, 3, 128);
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.fillRect(x + 5, 0, 2, 128);
  }

  // Subtle horizontal seam & rivets
  ctx.fillStyle = 'rgba(0,0,0,0.14)';
  ctx.fillRect(0, 63, 128, 2);
  ctx.fillRect(0, 126, 128, 2);

  return finalizeTexture(canvas, true);
}

function buildWindowTextures(
  cols: number,
  rows: number,
  seed: number,
  isCommercial: boolean,
): { day: THREE.CanvasTexture; emissive: THREE.CanvasTexture } | null {
  const dayPair = makeCanvas(128);
  const emPair = makeCanvas(128);
  if (!dayPair || !emPair) return null;

  const [dayCanvas, dCtx] = dayPair;
  const [emCanvas, eCtx] = emPair;
  const rand = seededRand(seed);

  // Outer frame base
  dCtx.fillStyle = isCommercial ? '#394b59' : '#e6dfd3';
  dCtx.fillRect(0, 0, 128, 128);

  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, 128, 128);

  const cellW = 128 / cols;
  const cellH = 128 / rows;
  const padX = isCommercial ? 2.2 : 3.4;
  const padY = isCommercial ? 2.8 : 3.8;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const px = c * cellW + padX;
      const py = r * cellH + padY;
      const pw = cellW - padX * 2;
      const ph = cellH - padY * 2;

      // Pane interior gradient for crisp daytime glass reflection
      const grad = dCtx.createLinearGradient(px, py, px + pw, py + ph);
      if (isCommercial) {
        grad.addColorStop(0, '#9bd0e8');
        grad.addColorStop(0.55, '#689db8');
        grad.addColorStop(1, '#4c7994');
      } else {
        grad.addColorStop(0, '#7ba4bd');
        grad.addColorStop(0.55, '#4b6c84');
        grad.addColorStop(1, '#334c61');
      }
      dCtx.fillStyle = grad;
      dCtx.fillRect(px, py, pw, ph);

      // Diagonal specular highlight streak
      dCtx.fillStyle = 'rgba(255, 255, 255, 0.22)';
      dCtx.beginPath();
      dCtx.moveTo(px + 2, py + 2);
      dCtx.lineTo(px + pw * 0.55, py + 2);
      dCtx.lineTo(px + 2, py + ph * 0.55);
      dCtx.closePath();
      dCtx.fill();

      // Inner mullion cross for residential windows
      if (!isCommercial) {
        dCtx.fillStyle = '#eae3d7';
        dCtx.fillRect(px + pw * 0.48, py, 1.8, ph);
        dCtx.fillRect(px, py + ph * 0.48, pw, 1.8);
      }

      // Sill accent
      dCtx.fillStyle = 'rgba(0,0,0,0.22)';
      dCtx.fillRect(px - 1, py + ph, pw + 2, 1.6);

      // Nighttime unit-by-unit illumination in emissive map
      const litRoll = rand();
      const litChance = isCommercial ? 0.62 : 0.56;
      if (litRoll < litChance) {
        const tone =
          litRoll < litChance * 0.55
            ? '#ffe099'
            : litRoll < litChance * 0.85
              ? '#ffc56b'
              : '#fff1d1';
        eCtx.fillStyle = tone;
        eCtx.fillRect(px + 1, py + 1, pw - 2, ph - 2);
        if (!isCommercial) {
          eCtx.fillStyle = '#22180c';
          eCtx.fillRect(px + pw * 0.48, py, 1.8, ph);
          eCtx.fillRect(px, py + ph * 0.48, pw, 1.8);
        }
      } else if (litRoll < litChance + 0.15) {
        // Dim occupied room
        eCtx.fillStyle = '#4f4028';
        eCtx.fillRect(px + 1, py + 1, pw - 2, ph - 2);
      }
    }
  }

  return {
    day: finalizeTexture(dayCanvas, true),
    emissive: finalizeTexture(emCanvas, true),
  };
}

function buildAsphalt(): THREE.CanvasTexture | null {
  const pair = makeCanvas(256);
  if (!pair) return null;
  const [canvas, ctx] = pair;
  const rand = seededRand(505);

  ctx.fillStyle = '#ebebeb';
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 4200; i++) {
    const x = Math.floor(rand() * 256);
    const y = Math.floor(rand() * 256);
    ctx.fillStyle = rand() > 0.45 ? 'rgba(0,0,0,0.095)' : 'rgba(255,255,255,0.08)';
    ctx.fillRect(x, y, rand() > 0.8 ? 2 : 1, rand() > 0.8 ? 2 : 1);
  }

  return finalizeTexture(canvas, true);
}

function buildSidewalk(): THREE.CanvasTexture | null {
  const pair = makeCanvas(256);
  if (!pair) return null;
  const [canvas, ctx] = pair;
  const rand = seededRand(606);

  ctx.fillStyle = '#f2f0ec';
  ctx.fillRect(0, 0, 256, 256);

  const step = 32;
  for (let r = 0; r < 256 / step; r++) {
    for (let c = 0; c < 256 / step; c++) {
      const tint = 240 + Math.floor((rand() - 0.5) * 14);
      ctx.fillStyle = `rgb(${tint},${tint},${tint})`;
      ctx.fillRect(c * step + 1, r * step + 1, step - 2, step - 2);
    }
  }

  ctx.strokeStyle = 'rgba(0,0,0,0.12)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i <= 256; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 256);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(256, i);
    ctx.stroke();
  }

  return finalizeTexture(canvas, true);
}

export function getProceduralTextures(): ProceduralTextureSet | null {
  if (cachedTextures !== undefined) return cachedTextures;

  const wallStucco = buildWallStucco();
  const roofTile = buildRoofTile();
  const metalCorrugated = buildMetalCorrugated();
  const resWin = buildWindowTextures(3, 3, 303, false);
  const comWin = buildWindowTextures(4, 4, 404, true);
  const asphalt = buildAsphalt();
  const sidewalk = buildSidewalk();

  if (
    !wallStucco ||
    !roofTile ||
    !metalCorrugated ||
    !resWin ||
    !comWin ||
    !asphalt ||
    !sidewalk
  ) {
    cachedTextures = null;
    return null;
  }

  cachedTextures = {
    wallStucco,
    roofTile,
    metalCorrugated,
    windowResDay: resWin.day,
    windowResEmissive: resWin.emissive,
    windowComDay: comWin.day,
    windowComEmissive: comWin.emissive,
    asphalt,
    sidewalk,
  };
  return cachedTextures;
}
