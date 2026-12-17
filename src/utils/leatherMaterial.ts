import * as THREE from 'three';

export interface LeatherBookMaterials {
  coverFrontOuter: THREE.MeshPhysicalMaterial; // deep espresso calfskin front cover + perimeter stitching + embossed bottom-right "IV"
  coverOuter: THREE.MeshPhysicalMaterial; // deep espresso calfskin plain unmarked back cover + perimeter stitching
  coverEdge: THREE.MeshPhysicalMaterial; // burnished espresso leather edge & spine
  endpaper: THREE.MeshStandardMaterial; // warm archival cream-linen inside cover endpaper
  pageBlockEdge: THREE.MeshStandardMaterial; // fine horizontal layered cotton-paper stack edges
  dispose: () => void;
}

function createSeededPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function createCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas context for leather material');
  }
  return [canvas, ctx];
}

function configureTexture(
  canvas: HTMLCanvasElement,
  colorSpace: THREE.ColorSpace,
  anisotropy: number,
  wrapMode: THREE.Wrapping = THREE.ClampToEdgeWrapping
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = colorSpace;
  tex.wrapS = wrapMode;
  tex.wrapT = wrapMode;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a rounded-rectangle perimeter path matching the cover's outer corner curvature.
 */
function traceRoundedPerimeter(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  rx: number,
  ry: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + rx, y);
  ctx.lineTo(x + w - rx, y);
  ctx.ellipse(x + w - rx, y + ry, rx, ry, 0, -Math.PI / 2, 0);
  ctx.lineTo(x + w, y + h - ry);
  ctx.ellipse(x + w - rx, y + h - ry, rx, ry, 0, 0, Math.PI / 2);
  ctx.lineTo(x + rx, y + h);
  ctx.ellipse(x + rx, y + h - ry, rx, ry, 0, Math.PI / 2, Math.PI);
  ctx.lineTo(x, y + ry);
  ctx.ellipse(x + rx, y + ry, rx, ry, 0, Math.PI, Math.PI * 1.5);
  ctx.closePath();
}

/**
 * Generates a single seamless 256x256 smooth calfskin grain tile (albedo, bump, roughness)
 * so the 3x3 Voronoi cellular pass runs only once at 256x256 instead of twice at 1024x1024.
 */
function createCalfskinGrainTile(): {
  colorTile: HTMLCanvasElement;
  bumpTile: HTMLCanvasElement;
  roughTile: HTMLCanvasElement;
} {
  const tileSize = 256;
  const rand = createSeededPrng(0x3c2017d1);

  const [colorTile, colorCtx] = createCanvas(tileSize);
  const [bumpTile, bumpCtx] = createCanvas(tileSize);
  const [roughTile, roughCtx] = createCanvas(tileSize);

  const colorImg = colorCtx.createImageData(tileSize, tileSize);
  const bumpImg = bumpCtx.createImageData(tileSize, tileSize);
  const roughImg = roughCtx.createImageData(tileSize, tileSize);

  const cData = colorImg.data;
  const bData = bumpImg.data;
  const rData = roughImg.data;

  // Fine calfskin cellular micro-grain (tiled 2x2 onto 512x512 cover -> 80 pores across cover)
  const gridN = 40;
  const cellPx = tileSize / gridN;
  const totalCells = gridN * gridN;
  const ptX = new Float32Array(totalCells);
  const ptY = new Float32Array(totalCells);
  const ptTone = new Float32Array(totalCells);

  for (let gy = 0; gy < gridN; gy++) {
    for (let gx = 0; gx < gridN; gx++) {
      const idx = gy * gridN + gx;
      ptX[idx] = (gx + 0.18 + rand() * 0.64) * cellPx;
      ptY[idx] = (gy + 0.18 + rand() * 0.64) * cellPx;
      ptTone[idx] = (rand() - 0.5) * 0.12;
    }
  }

  // Deep espresso / dark mahogany calfskin palette matching inspo reference
  const baseR = 68;
  const baseG = 35;
  const baseB = 24;
  const poreR = 45;
  const poreG = 21;
  const poreB = 14;

  const twoPiOverSize = (Math.PI * 2) / tileSize;
  const maxDistSqNorm = 1 / (cellPx * cellPx);

  for (let y = 0; y < tileSize; y++) {
    const gy = Math.min(gridN - 1, Math.floor((y * gridN) / tileSize));
    const ay = y * twoPiOverSize;

    for (let x = 0; x < tileSize; x++) {
      const gx = Math.min(gridN - 1, Math.floor((x * gridN) / tileSize));
      const ax = x * twoPiOverSize;

      let d1 = 1e9;
      let d2 = 1e9;
      let nearestTone = 0;

      for (let oy = -1; oy <= 1; oy++) {
        let cy = gy + oy;
        let wrapY = 0;
        if (cy < 0) {
          cy += gridN;
          wrapY = -tileSize;
        } else if (cy >= gridN) {
          cy -= gridN;
          wrapY = tileSize;
        }
        const rowOff = cy * gridN;

        for (let ox = -1; ox <= 1; ox++) {
          let cx = gx + ox;
          let wrapX = 0;
          if (cx < 0) {
            cx += gridN;
            wrapX = -tileSize;
          } else if (cx >= gridN) {
            cx -= gridN;
            wrapX = tileSize;
          }

          const cellIdx = rowOff + cx;
          const dx = x - (ptX[cellIdx] + wrapX);
          const dy = y - (ptY[cellIdx] + wrapY);
          const distSq = dx * dx + dy * dy;

          if (distSq < d1) {
            d2 = d1;
            d1 = distSq;
            nearestTone = ptTone[cellIdx];
          } else if (distSq < d2) {
            d2 = distSq;
          }
        }
      }

      const f1 = Math.sqrt(d1 * maxDistSqNorm);
      const f2 = Math.sqrt(d2 * maxDistSqNorm);
      const ridge = Math.max(0, f2 - f1);

      // Supple calfskin fine pore dome (low relief, smooth satin surface)
      const dome = Math.pow(smoothstep(0.02, 0.52, ridge), 0.55);
      const microPore =
        Math.sin(ax * 19 + ay * 11) * 0.32 +
        Math.cos(ax * 29 - ay * 21) * 0.32 +
        (rand() - 0.5) * 0.42;
      // Integer frequencies ensure the 256x256 tile wraps seamlessly
      const hideMottle =
        Math.sin(ax * 2 + 0.5) * Math.cos(ay * 2 - 0.25) * 0.055 +
        Math.sin((ax - ay) * 3) * 0.035;

      const pebbleT = Math.max(0, Math.min(1, dome + microPore * 0.04));
      const toneShift = 1 + nearestTone * 0.22 + hideMottle;

      const r = lerp(poreR, baseR, pebbleT) * toneShift + microPore * 1.6;
      const g = lerp(poreG, baseG, pebbleT) * toneShift + microPore * 1.1;
      const b = lerp(poreB, baseB, pebbleT) * toneShift + microPore * 0.8;

      const bumpVal = clampByte(108 + pebbleT * 64 + microPore * 5);
      const roughFloat = lerp(0.55, 0.41, pebbleT) + microPore * 0.012;
      const roughVal = clampByte(Math.max(0.32, Math.min(0.6, roughFloat)) * 255);

      const pxIdx = (y * tileSize + x) * 4;
      cData[pxIdx] = clampByte(r);
      cData[pxIdx + 1] = clampByte(g);
      cData[pxIdx + 2] = clampByte(b);
      cData[pxIdx + 3] = 255;

      bData[pxIdx] = bumpVal;
      bData[pxIdx + 1] = bumpVal;
      bData[pxIdx + 2] = bumpVal;
      bData[pxIdx + 3] = 255;

      rData[pxIdx] = roughVal;
      rData[pxIdx + 1] = roughVal;
      rData[pxIdx + 2] = roughVal;
      rData[pxIdx + 3] = 255;
    }
  }

  colorCtx.putImageData(colorImg, 0, 0);
  bumpCtx.putImageData(bumpImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  return { colorTile, bumpTile, roughTile };
}

function tileOntoCanvas(
  ctx: CanvasRenderingContext2D,
  tile: HTMLCanvasElement,
  size: number
): void {
  const pattern = ctx.createPattern(tile, 'repeat');
  if (pattern) {
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, size, size);
  } else {
    ctx.drawImage(tile, 0, 0, size, size);
  }
}

/**
 * Composes 512x512 front & back outer cover maps from a single 256x256 calfskin tile,
 * adding spine-shoulder satin sheen, perimeter saddle-stitching, and the front-only "IV" emboss.
 */
function createCoverOuterMapPair(anisotropy: number): {
  front: {
    map: THREE.CanvasTexture;
    bumpMap: THREE.CanvasTexture;
    roughnessMap: THREE.CanvasTexture;
  };
  back: {
    map: THREE.CanvasTexture;
    bumpMap: THREE.CanvasTexture;
    roughnessMap: THREE.CanvasTexture;
  };
} {
  const size = 512;
  const scale = size / 1024;
  const { colorTile, bumpTile, roughTile } = createCalfskinGrainTile();

  const [backColorCanvas, backColorCtx] = createCanvas(size);
  const [backBumpCanvas, backBumpCtx] = createCanvas(size);
  const [backRoughCanvas, backRoughCtx] = createCanvas(size);

  tileOntoCanvas(backColorCtx, colorTile, size);
  tileOntoCanvas(backBumpCtx, bumpTile, size);
  tileOntoCanvas(backRoughCtx, roughTile, size);

  // Spine-shoulder satin sheen & spine groove (fast 2D gradients instead of per-pixel pow/exp)
  const shoulderGrad = backColorCtx.createLinearGradient(0, 0, size * 0.24, 0);
  shoulderGrad.addColorStop(0, 'rgba(15, 6, 3, 0.14)');
  shoulderGrad.addColorStop(0.105, 'rgba(15, 6, 3, 0.26)');
  shoulderGrad.addColorStop(0.22, 'rgba(108, 63, 45, 0.26)');
  shoulderGrad.addColorStop(0.365, 'rgba(108, 63, 45, 0.52)');
  shoulderGrad.addColorStop(0.62, 'rgba(108, 63, 45, 0.18)');
  shoulderGrad.addColorStop(1, 'rgba(108, 63, 45, 0)');
  backColorCtx.fillStyle = shoulderGrad;
  backColorCtx.fillRect(0, 0, size * 0.24, size);

  // Subtle edge vignette darkening near outer perimeter
  const edgeGrad = backColorCtx.createRadialGradient(
    size * 0.5,
    size * 0.5,
    size * 0.34,
    size * 0.5,
    size * 0.5,
    size * 0.72
  );
  edgeGrad.addColorStop(0, 'rgba(14, 5, 2, 0)');
  edgeGrad.addColorStop(1, 'rgba(14, 5, 2, 0.22)');
  backColorCtx.fillStyle = edgeGrad;
  backColorCtx.fillRect(0, 0, size, size);

  // Spine groove recession in bump & lower roughness along spine shoulder
  const grooveBumpGrad = backBumpCtx.createLinearGradient(0, 0, size * 0.06, 0);
  grooveBumpGrad.addColorStop(0, 'rgba(20, 20, 20, 0.12)');
  grooveBumpGrad.addColorStop(0.42, 'rgba(20, 20, 20, 0.24)');
  grooveBumpGrad.addColorStop(1, 'rgba(20, 20, 20, 0)');
  backBumpCtx.fillStyle = grooveBumpGrad;
  backBumpCtx.fillRect(0, 0, size * 0.06, size);

  const shoulderRoughGrad = backRoughCtx.createLinearGradient(0, 0, size * 0.22, 0);
  shoulderRoughGrad.addColorStop(0, 'rgba(84, 84, 84, 0)');
  shoulderRoughGrad.addColorStop(0.4, 'rgba(84, 84, 84, 0.42)');
  shoulderRoughGrad.addColorStop(1, 'rgba(84, 84, 84, 0)');
  backRoughCtx.fillStyle = shoulderRoughGrad;
  backRoughCtx.fillRect(0, 0, size * 0.22, size);

  // Tight, refined dark-espresso perimeter saddle-stitching close to the outer edge
  const insetX = 18 * scale;
  const insetY = 14 * scale;
  const cornerRx = 26 * scale;
  const cornerRy = 20 * scale;
  const w = size - insetX * 2;
  const h = size - insetY * 2;

  // 1. Recessed perimeter stitch channel
  backColorCtx.save();
  traceRoundedPerimeter(backColorCtx, insetX, insetY, w, h, cornerRx, cornerRy);
  backColorCtx.strokeStyle = 'rgba(20, 8, 4, 0.52)';
  backColorCtx.lineWidth = 3.2 * scale;
  backColorCtx.stroke();
  backColorCtx.restore();

  backBumpCtx.save();
  traceRoundedPerimeter(backBumpCtx, insetX, insetY, w, h, cornerRx, cornerRy);
  backBumpCtx.strokeStyle = 'rgba(32, 32, 32, 0.65)';
  backBumpCtx.lineWidth = 3.6 * scale;
  backBumpCtx.stroke();
  backBumpCtx.restore();

  // 2. Tone-on-tone espresso waxed saddle stitches
  const dashOn = 7.5 * scale;
  const dashOff = 4.5 * scale;

  backColorCtx.save();
  traceRoundedPerimeter(backColorCtx, insetX, insetY, w, h, cornerRx, cornerRy);
  backColorCtx.setLineDash([dashOn, dashOff]);
  backColorCtx.lineCap = 'round';
  backColorCtx.strokeStyle = 'rgba(18, 7, 3, 0.85)';
  backColorCtx.lineWidth = 2.2 * scale;
  backColorCtx.stroke();

  backColorCtx.strokeStyle = '#6b3b27';
  backColorCtx.lineWidth = 1.35 * scale;
  backColorCtx.stroke();
  backColorCtx.restore();

  backBumpCtx.save();
  traceRoundedPerimeter(backBumpCtx, insetX, insetY, w, h, cornerRx, cornerRy);
  backBumpCtx.setLineDash([dashOn, dashOff]);
  backBumpCtx.lineCap = 'round';
  backBumpCtx.strokeStyle = 'rgba(218, 218, 218, 0.65)';
  backBumpCtx.lineWidth = 1.45 * scale;
  backBumpCtx.stroke();
  backBumpCtx.restore();

  backRoughCtx.save();
  traceRoundedPerimeter(backRoughCtx, insetX, insetY, w, h, cornerRx, cornerRy);
  backRoughCtx.setLineDash([dashOn, dashOff]);
  backRoughCtx.lineCap = 'round';
  backRoughCtx.strokeStyle = 'rgb(122, 122, 122)';
  backRoughCtx.lineWidth = 1.8 * scale;
  backRoughCtx.stroke();
  backRoughCtx.restore();

  // Front cover clones the finished 512x512 back base and stamps "IV" (no second Voronoi pass)
  const [frontColorCanvas, frontColorCtx] = createCanvas(size);
  const [frontBumpCanvas, frontBumpCtx] = createCanvas(size);
  const [frontRoughCanvas, frontRoughCtx] = createCanvas(size);

  frontColorCtx.drawImage(backColorCanvas, 0, 0);
  frontBumpCtx.drawImage(backBumpCanvas, 0, 0);
  frontRoughCtx.drawImage(backRoughCanvas, 0, 0);

  const drawEmboss = (
    ctx: CanvasRenderingContext2D,
    fillStyle: string,
    offsetX = 0,
    offsetY = 0
  ) => {
    ctx.save();
    // Compensate for 1.67 x 2.13 cover aspect ratio mapped from square UV
    ctx.translate(size * 0.905 + offsetX * scale, size * 0.935 + offsetY * scale);
    ctx.scale(2.13 / 1.67, 1);
    ctx.font = `italic 400 ${34 * scale}px "Cormorant Garamond", "Playfair Display", Georgia, serif`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = fillStyle;
    ctx.fillText('IV', 0, 0);
    ctx.restore();
  };

  // Debossed shadow & subtle champagne-gold foil sheen in albedo
  drawEmboss(frontColorCtx, 'rgba(18, 7, 3, 0.78)', -1.4, -1.2);
  drawEmboss(frontColorCtx, 'rgba(130, 82, 56, 0.35)', 1.2, 1.1);
  drawEmboss(frontColorCtx, '#c9a06c', 0, 0);

  // Crisp recessed deboss groove in bumpMap
  drawEmboss(frontBumpCtx, 'rgb(28, 28, 28)', -1.0, -0.8);
  drawEmboss(frontBumpCtx, 'rgb(198, 198, 198)', 1.2, 1.0);
  drawEmboss(frontBumpCtx, 'rgb(44, 44, 44)', 0, 0);

  // Slightly smoother burnished foil sheen in roughnessMap
  drawEmboss(frontRoughCtx, 'rgb(86, 86, 86)', 0, 0);

  return {
    front: {
      map: configureTexture(frontColorCanvas, THREE.SRGBColorSpace, anisotropy),
      bumpMap: configureTexture(frontBumpCanvas, THREE.NoColorSpace, anisotropy),
      roughnessMap: configureTexture(frontRoughCanvas, THREE.NoColorSpace, anisotropy),
    },
    back: {
      map: configureTexture(backColorCanvas, THREE.SRGBColorSpace, anisotropy),
      bumpMap: configureTexture(backBumpCanvas, THREE.NoColorSpace, anisotropy),
      roughnessMap: configureTexture(backRoughCanvas, THREE.NoColorSpace, anisotropy),
    },
  };
}

/**
 * Burnished cognac leather edge & spine material maps (256x256, seamless tile).
 */
function createCoverEdgeMaps(anisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 256;
  const rand = createSeededPrng(0x965d37a2);
  const [colorCanvas, colorCtx] = createCanvas(size);
  const [bumpCanvas, bumpCtx] = createCanvas(size);
  const [roughCanvas, roughCtx] = createCanvas(size);

  const colorImg = colorCtx.createImageData(size, size);
  const bumpImg = bumpCtx.createImageData(size, size);
  const roughImg = roughCtx.createImageData(size, size);

  const cData = colorImg.data;
  const bData = bumpImg.data;
  const rData = roughImg.data;
  const twoPiOverSize = (Math.PI * 2) / size;

  for (let y = 0; y < size; y++) {
    const ay = y * twoPiOverSize;
    const band = Math.sin(ay * 3) * 0.04 + Math.cos(ay * 7) * 0.025;
    for (let x = 0; x < size; x++) {
      const ax = x * twoPiOverSize;
      const grain =
        Math.sin(ax * 22 + ay * 5) * 0.4 +
        Math.cos(ax * 37 - ay * 11) * 0.35 +
        (rand() - 0.5) * 0.5;
      const burnish = 0.5 + 0.5 * Math.sin(ax * 2 + Math.cos(ay * 2));

      const r = clampByte(lerp(48, 76, burnish * 0.62) + band * 42 + grain * 3.5);
      const g = clampByte(lerp(23, 41, burnish * 0.62) + band * 24 + grain * 2.2);
      const b = clampByte(lerp(15, 28, burnish * 0.62) + band * 16 + grain * 1.6);
      const bumpVal = clampByte(128 + grain * 16 + band * 26);
      const roughVal = clampByte(lerp(0.5, 0.34, burnish * 0.72) * 255 + grain * 5);

      const idx = (y * size + x) * 4;
      cData[idx] = r;
      cData[idx + 1] = g;
      cData[idx + 2] = b;
      cData[idx + 3] = 255;

      bData[idx] = bumpVal;
      bData[idx + 1] = bumpVal;
      bData[idx + 2] = bumpVal;
      bData[idx + 3] = 255;

      rData[idx] = roughVal;
      rData[idx + 1] = roughVal;
      rData[idx + 2] = roughVal;
      rData[idx + 3] = 255;
    }
  }

  colorCtx.putImageData(colorImg, 0, 0);
  bumpCtx.putImageData(bumpImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  return {
    map: configureTexture(colorCanvas, THREE.SRGBColorSpace, anisotropy, THREE.RepeatWrapping),
    bumpMap: configureTexture(bumpCanvas, THREE.NoColorSpace, anisotropy, THREE.RepeatWrapping),
    roughnessMap: configureTexture(
      roughCanvas,
      THREE.NoColorSpace,
      anisotropy,
      THREE.RepeatWrapping
    ),
  };
}

/**
 * Warm archival cream-linen inside cover endpaper (256x256, seamless tile).
 */
function createEndpaperMaps(anisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 256;
  const rand = createSeededPrng(0xefe8d855);
  const [colorCanvas, colorCtx] = createCanvas(size);
  const [bumpCanvas, bumpCtx] = createCanvas(size);

  const colorImg = colorCtx.createImageData(size, size);
  const bumpImg = bumpCtx.createImageData(size, size);
  const cData = colorImg.data;
  const bData = bumpImg.data;
  const twoPiOverSize = (Math.PI * 2) / size;

  for (let y = 0; y < size; y++) {
    const ay = y * twoPiOverSize;
    for (let x = 0; x < size; x++) {
      const ax = x * twoPiOverSize;
      // Subtle orthogonal woven linen threads (48 cycles/tile * repeat(4, 4) = 192 threads across cover)
      const warp = Math.sin(ax * 48);
      const weft = Math.sin(ay * 48);
      const weave = warp * 0.5 + weft * 0.5;
      const tooth = (rand() - 0.5) * 0.45 + Math.sin(ax * 3 + ay * 2) * 0.2;

      const r = clampByte(241 + weave * 3.5 + tooth * 4);
      const g = clampByte(234 + weave * 3.4 + tooth * 4);
      const b = clampByte(219 + weave * 3.2 + tooth * 3.8);
      const bumpVal = clampByte(128 + weave * 20 + tooth * 10);

      const idx = (y * size + x) * 4;
      cData[idx] = r;
      cData[idx + 1] = g;
      cData[idx + 2] = b;
      cData[idx + 3] = 255;

      bData[idx] = bumpVal;
      bData[idx + 1] = bumpVal;
      bData[idx + 2] = bumpVal;
      bData[idx + 3] = 255;
    }
  }

  colorCtx.putImageData(colorImg, 0, 0);
  bumpCtx.putImageData(bumpImg, 0, 0);

  const map = configureTexture(colorCanvas, THREE.SRGBColorSpace, anisotropy, THREE.RepeatWrapping);
  map.repeat.set(4, 4);
  const bumpMap = configureTexture(bumpCanvas, THREE.NoColorSpace, anisotropy, THREE.RepeatWrapping);
  bumpMap.repeat.set(4, 4);
  return { map, bumpMap };
}

/**
 * Fine horizontal layered cotton-paper stack edges (256x256, seamless tile).
 */
function createPageBlockEdgeMaps(anisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 256;
  const rand = createSeededPrng(0xf3ede077);
  const [colorCanvas, colorCtx] = createCanvas(size);
  const [bumpCanvas, bumpCtx] = createCanvas(size);

  const colorImg = colorCtx.createImageData(size, size);
  const bumpImg = bumpCtx.createImageData(size, size);
  const cData = colorImg.data;
  const bData = bumpImg.data;

  // Precompute per-sheet tonal offsets along Y so striations run cleanly across the edge
  const rowTone = new Float32Array(size);
  for (let y = 0; y < size; y++) {
    const fineSheet = Math.sin((y / size) * Math.PI * 2 * 32);
    const microSheet = Math.sin((y / size) * Math.PI * 2 * 64);
    rowTone[y] = fineSheet * 0.55 + microSheet * 0.25 + (rand() - 0.5) * 0.6;
  }

  for (let y = 0; y < size; y++) {
    const strata = rowTone[y];
    for (let x = 0; x < size; x++) {
      const deckle = (rand() - 0.5) * 0.35 + Math.sin((x / size) * Math.PI * 6) * 0.12;
      const tone = strata + deckle;

      const r = clampByte(237 + tone * 8);
      const g = clampByte(229 + tone * 8.2);
      const b = clampByte(213 + tone * 8.5);
      const bumpVal = clampByte(128 + strata * 34 + deckle * 16);

      const idx = (y * size + x) * 4;
      cData[idx] = r;
      cData[idx + 1] = g;
      cData[idx + 2] = b;
      cData[idx + 3] = 255;

      bData[idx] = bumpVal;
      bData[idx + 1] = bumpVal;
      bData[idx + 2] = bumpVal;
      bData[idx + 3] = 255;
    }
  }

  colorCtx.putImageData(colorImg, 0, 0);
  bumpCtx.putImageData(bumpImg, 0, 0);

  const map = configureTexture(colorCanvas, THREE.SRGBColorSpace, anisotropy, THREE.RepeatWrapping);
  map.repeat.set(1, 2);
  const bumpMap = configureTexture(bumpCanvas, THREE.NoColorSpace, anisotropy, THREE.RepeatWrapping);
  bumpMap.repeat.set(1, 2);

  return { map, bumpMap };
}

export function createLeatherBookMaterials(maxAnisotropy: number): LeatherBookMaterials {
  const anisotropy = Math.max(1, Math.min(8, maxAnisotropy || 4));

  const { front: frontOuterMaps, back: backOuterMaps } = createCoverOuterMapPair(anisotropy);
  const edgeMaps = createCoverEdgeMaps(anisotropy);
  const endpaperMaps = createEndpaperMaps(anisotropy);
  const blockEdgeMaps = createPageBlockEdgeMaps(anisotropy);

  const coverFrontOuter = new THREE.MeshPhysicalMaterial({
    map: frontOuterMaps.map,
    bumpMap: frontOuterMaps.bumpMap,
    bumpScale: 0.0085,
    roughnessMap: frontOuterMaps.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    sheen: 0.28,
    sheenRoughness: 0.52,
    sheenColor: new THREE.Color(0x9d6448),
    clearcoat: 0.14,
    clearcoatRoughness: 0.38,
  });

  const coverOuter = new THREE.MeshPhysicalMaterial({
    map: backOuterMaps.map,
    bumpMap: backOuterMaps.bumpMap,
    bumpScale: 0.0085,
    roughnessMap: backOuterMaps.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    sheen: 0.28,
    sheenRoughness: 0.52,
    sheenColor: new THREE.Color(0x9d6448),
    clearcoat: 0.14,
    clearcoatRoughness: 0.38,
  });

  const coverEdge = new THREE.MeshPhysicalMaterial({
    map: edgeMaps.map,
    bumpMap: edgeMaps.bumpMap,
    bumpScale: 0.006,
    roughnessMap: edgeMaps.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    sheen: 0.28,
    sheenRoughness: 0.5,
    sheenColor: new THREE.Color(0x9d6448),
    clearcoat: 0.16,
    clearcoatRoughness: 0.34,
  });

  const endpaper = new THREE.MeshStandardMaterial({
    map: endpaperMaps.map,
    bumpMap: endpaperMaps.bumpMap,
    bumpScale: 0.004,
    roughness: 0.9,
    metalness: 0.0,
  });

  const pageBlockEdge = new THREE.MeshStandardMaterial({
    map: blockEdgeMaps.map,
    bumpMap: blockEdgeMaps.bumpMap,
    bumpScale: 0.006,
    roughness: 0.92,
    metalness: 0.0,
  });

  const textures: THREE.Texture[] = [
    frontOuterMaps.map,
    frontOuterMaps.bumpMap,
    frontOuterMaps.roughnessMap,
    backOuterMaps.map,
    backOuterMaps.bumpMap,
    backOuterMaps.roughnessMap,
    edgeMaps.map,
    edgeMaps.bumpMap,
    edgeMaps.roughnessMap,
    endpaperMaps.map,
    endpaperMaps.bumpMap,
    blockEdgeMaps.map,
    blockEdgeMaps.bumpMap,
  ];

  const materials: THREE.Material[] = [
    coverFrontOuter,
    coverOuter,
    coverEdge,
    endpaper,
    pageBlockEdge,
  ];

  return {
    coverFrontOuter,
    coverOuter,
    coverEdge,
    endpaper,
    pageBlockEdge,
    dispose: () => {
      for (const mat of materials) {
        mat.dispose();
      }
      for (const tex of textures) {
        tex.dispose();
      }
    },
  };
}
