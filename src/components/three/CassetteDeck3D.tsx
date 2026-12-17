import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import type { TapeTrack } from '../../types/journal';

export type DeckAction = 'prev' | 'play' | 'next' | 'eject';

export interface CassetteDeck3DProps {
  tape: TapeTrack;
  isPlaying: boolean;
  isEjecting: boolean;
  progress: number;
  onTogglePlay?: () => void;
  onPrevTape?: () => void;
  onNextTape?: () => void;
  onEject?: () => void;
  onTapeInserted?: () => void;
  onDoorClosed?: () => void;
  onSwapComplete?: () => void;
  className?: string;
}

const TAPE_R_MIN = 0.2;
const TAPE_R_MAX = 0.42;
const WALKMAN_SPOOL_R_MAX = 0.295;

// 5-phase mechanical swap timing (seconds)
const PHASE_OPEN_DUR = 0.28;
const PHASE_DISCARD_DUR = 0.42;
const PHASE_PAUSE_DUR = 0.5; // Exact 500ms empty-bay pause
const PHASE_MOUNT_DUR = 0.46;
const PHASE_CLOSE_DUR = 0.3;

interface CassetteDesignPalette {
  variant: 'bronze-metallic' | 'ivory-terracotta' | 'charcoal-cobalt';
  shellHex: number;
  bridgeHex: number;
  hubHex: number;
  shellMetalness: number;
  shellRoughness: number;
  shellClearcoat: number;
  shellClearcoatRoughness: number;
  shellEnvMapIntensity: number;
  shellBumpScale: number;
  useMetallicBump: boolean;
  bridgeMetalness: number;
  bridgeRoughness: number;
  bridgeEnvMapIntensity: number;
  paperTop: string;
  paperMid: string;
  paperBot: string;
  headerBg: string | null;
  stripePrimary: string;
  stripeSecondary: string;
  inkPrimary: string;
  inkMuted: string;
  headerInk: string;
  pillBorder: string;
  frameBorder: string;
  typeLabelTop: string;
  typeLabelBot: string;
  editionLabel: string;
}

function getCassetteDesign(tape: TapeTrack): CassetteDesignPalette {
  if (tape.id === 'tape-01' || tape.title === 'Your Favorites') {
    return {
      variant: 'bronze-metallic',
      shellHex: 0x6e452a,
      bridgeHex: 0x9c734b,
      hubHex: 0xe6d3b3,
      shellMetalness: 0.78,
      shellRoughness: 0.28,
      shellClearcoat: 0.36,
      shellClearcoatRoughness: 0.22,
      shellEnvMapIntensity: 1.45,
      shellBumpScale: 0.004,
      useMetallicBump: true,
      bridgeMetalness: 0.72,
      bridgeRoughness: 0.3,
      bridgeEnvMapIntensity: 1.35,
      paperTop: '#f1e7d6',
      paperMid: '#eadcc5',
      paperBot: '#e0ceb2',
      headerBg: '#3a2214',
      stripePrimary: '#c99652',
      stripeSecondary: '#8a542d',
      inkPrimary: '#24170e',
      inkMuted: '#63452d',
      headerInk: '#f6eedf',
      pillBorder: 'rgba(201, 150, 82, 0.72)',
      frameBorder: 'rgba(58, 34, 20, 0.34)',
      typeLabelTop: 'BRONZE',
      typeLabelBot: 'ALLOY',
      editionLabel: 'SPECIAL EDITION / YOUR FAVORITES',
    };
  }

  if (tape.id === 'tape-02') {
    return {
      variant: 'ivory-terracotta',
      shellHex: 0xf2efe8,
      bridgeHex: 0xe3ded2,
      hubHex: 0xfaf8f2,
      shellMetalness: 0.05,
      shellRoughness: 0.4,
      shellClearcoat: 0,
      shellClearcoatRoughness: 0,
      shellEnvMapIntensity: 0.95,
      shellBumpScale: 0,
      useMetallicBump: false,
      bridgeMetalness: 0.06,
      bridgeRoughness: 0.5,
      bridgeEnvMapIntensity: 0.9,
      paperTop: '#fcfbf8',
      paperMid: '#f6f2ea',
      paperBot: '#ece6da',
      headerBg: null,
      stripePrimary: '#c95c37',
      stripeSecondary: '#df9b49',
      inkPrimary: '#1d1d1b',
      inkMuted: '#686763',
      headerInk: '#1d1d1b',
      pillBorder: 'rgba(201, 92, 55, 0.62)',
      frameBorder: 'rgba(29, 29, 27, 0.16)',
      typeLabelTop: 'TYPE II',
      typeLabelBot: 'CrO2',
      editionLabel: 'EDITION 01 / ARCHIVAL IVORY',
    };
  }

  return {
    variant: 'charcoal-cobalt',
    shellHex: 0x24272d,
    bridgeHex: 0x353a44,
    hubHex: 0xefe8d8,
    shellMetalness: 0.08,
    shellRoughness: 0.46,
    shellClearcoat: 0,
    shellClearcoatRoughness: 0,
    shellEnvMapIntensity: 0.95,
    shellBumpScale: 0,
    useMetallicBump: false,
    bridgeMetalness: 0.08,
    bridgeRoughness: 0.5,
    bridgeEnvMapIntensity: 0.9,
    paperTop: '#e7eceb',
    paperMid: '#dfe6e4',
    paperBot: '#d3dcda',
    headerBg: '#193763',
    stripePrimary: '#4ea187',
    stripeSecondary: '#193763',
    inkPrimary: '#181c22',
    inkMuted: '#4e5964',
    headerInk: '#f6f5f0',
    pillBorder: 'rgba(246, 245, 240, 0.58)',
    frameBorder: 'rgba(25, 55, 99, 0.28)',
    typeLabelTop: 'TYPE IV',
    typeLabelBot: 'METAL',
    editionLabel: 'EDITION 02 / MIDNIGHT SLATE',
  };
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

function easeInCubic(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * c;
}

function easeInOutCubic(t: number): number {
  const c = clamp(t, 0, 1);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

function computeSpoolRadii(progress: number): { left: number; right: number } {
  const p = clamp(progress, 0, 1);
  const rMinSq = TAPE_R_MIN * TAPE_R_MIN;
  const spanSq = TAPE_R_MAX * TAPE_R_MAX - rMinSq;
  return {
    left: Math.sqrt(rMinSq + (1 - p) * spanSq),
    right: Math.sqrt(rMinSq + p * spanSq),
  };
}

/**
 * Seamless 512px brushed-aluminum color, roughness & bump maps via fast ImageData buffer.
 */
function createBrushedSilverTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  if (cCtx && rCtx && bCtx) {
    const cImg = cCtx.createImageData(size, size);
    const rImg = rCtx.createImageData(size, size);
    const bImg = bCtx.createImageData(size, size);
    const cd = cImg.data;
    const rd = rImg.data;
    const bd = bImg.data;

    for (let y = 0; y < size; y++) {
      const baseShade = 194 + Math.floor(Math.sin(y * 0.42) * 5 + ((y * 29) % 11));
      const baseRough = 72 + ((y * 23) % 30);
      const baseBump = 120 + ((y * 37) % 18);
      const rowOffset = y * size * 4;
      for (let x = 0; x < size; x++) {
        const streak = ((x * 7 + y * 53) % 19) === 0 ? 10 : ((x * 13 + y * 31) % 23) === 0 ? -7 : 0;
        const idx = rowOffset + x * 4;
        cd[idx] = clamp(baseShade + streak, 0, 255);
        cd[idx + 1] = clamp(baseShade + 1 + streak, 0, 255);
        cd[idx + 2] = clamp(baseShade + 4 + streak, 0, 255);
        cd[idx + 3] = 255;

        rd[idx] = baseRough;
        rd[idx + 1] = baseRough;
        rd[idx + 2] = baseRough;
        rd[idx + 3] = 255;

        const bumpVal = clamp(baseBump + streak, 0, 255);
        bd[idx] = bumpVal;
        bd[idx + 1] = bumpVal;
        bd[idx + 2] = bumpVal;
        bd[idx + 3] = 255;
      }
    }

    cCtx.putImageData(cImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    bCtx.putImageData(bImg, 0, 0);
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);
  map.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(2, 2);
  roughnessMap.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 2);
  bumpMap.anisotropy = maxAnisotropy;

  return { map, roughnessMap, bumpMap };
}

/**
 * Seamless 512px anodized cobalt-blue alloy color, roughness & bead-blasted bump maps via ImageData.
 */
function createCobaltBlueTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  if (cCtx && rCtx && bCtx) {
    const cImg = cCtx.createImageData(size, size);
    const rImg = rCtx.createImageData(size, size);
    const bImg = bCtx.createImageData(size, size);
    const cd = cImg.data;
    const rd = rImg.data;
    const bd = bImg.data;

    for (let y = 0; y < size; y++) {
      const rowRough = 66 + ((y * 19) % 24);
      const rowTint = y % 2 === 0 ? 2 : -2;
      const rowOffset = y * size * 4;
      for (let x = 0; x < size; x++) {
        const flake = ((x * 37 + y * 97) % 29) === 0 ? 7 : ((x * 19 + y * 61) % 31) === 0 ? -5 : 0;
        const idx = rowOffset + x * 4;
        cd[idx] = clamp(25 + rowTint + flake, 0, 255);
        cd[idx + 1] = clamp(56 + rowTint + flake, 0, 255);
        cd[idx + 2] = clamp(100 + rowTint + flake, 0, 255);
        cd[idx + 3] = 255;

        rd[idx] = rowRough;
        rd[idx + 1] = rowRough;
        rd[idx + 2] = rowRough;
        rd[idx + 3] = 255;

        const bumpVal = clamp(128 + flake * 3, 0, 255);
        bd[idx] = bumpVal;
        bd[idx + 1] = bumpVal;
        bd[idx + 2] = bumpVal;
        bd[idx + 3] = 255;
      }
    }

    cCtx.putImageData(cImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    bCtx.putImageData(bImg, 0, 0);
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);
  map.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(2, 2);
  roughnessMap.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 2);
  bumpMap.anisotropy = maxAnisotropy;

  return { map, roughnessMap, bumpMap };
}

/**
 * Tiled 256px micro-grooved knurling texture with batched stroke paths.
 */
function createKnurledTexture(
  baseGray: number,
  maxAnisotropy: number
): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 256;
  const cCanvas = document.createElement('canvas');
  cCanvas.width = size;
  cCanvas.height = size;
  const cCtx = cCanvas.getContext('2d');

  const bCanvas = document.createElement('canvas');
  bCanvas.width = size;
  bCanvas.height = size;
  const bCtx = bCanvas.getContext('2d');

  if (cCtx && bCtx) {
    cCtx.fillStyle = `rgb(${baseGray}, ${baseGray}, ${baseGray + 3})`;
    cCtx.fillRect(0, 0, size, size);

    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, size, size);

    const step = 16;
    cCtx.strokeStyle = 'rgba(18, 20, 24, 0.34)';
    cCtx.lineWidth = 2.5;
    bCtx.strokeStyle = 'rgba(18, 18, 18, 0.88)';
    bCtx.lineWidth = 2.5;

    cCtx.beginPath();
    bCtx.beginPath();
    for (let i = -size; i < size * 2; i += step) {
      cCtx.moveTo(i, 0);
      cCtx.lineTo(i + size, size);
      cCtx.moveTo(i + size, 0);
      cCtx.lineTo(i, size);

      bCtx.moveTo(i, 0);
      bCtx.lineTo(i + size, size);
      bCtx.moveTo(i + size, 0);
      bCtx.lineTo(i, size);
    }
    cCtx.stroke();
    bCtx.stroke();

    cCtx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    bCtx.fillStyle = '#dcdcdc';
    for (let y = 0; y < size; y += 8) {
      cCtx.fillRect(0, y, size, 2);
      bCtx.fillRect(0, y, size, 2);
    }
  }

  const map = new THREE.CanvasTexture(cCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(3, 3);
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(3, 3);
  bumpMap.anisotropy = maxAnisotropy;

  return { map, bumpMap };
}

/**
 * Soft radial ground contact shadow texture beneath the Walkman on the table.
 */
function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 512, 512);
    const grad = ctx.createRadialGradient(256, 256, 42, 256, 256, 244);
    grad.addColorStop(0, 'rgba(29, 29, 27, 0.34)');
    grad.addColorStop(0.5, 'rgba(29, 29, 27, 0.16)');
    grad.addColorStop(0.84, 'rgba(29, 29, 27, 0.04)');
    grad.addColorStop(1, 'rgba(29, 29, 27, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Blue cassette door front typography overlay (1024x2048):
 * - Top: SONY serif wordmark
 * - Right of window: vertical upward hollow outline arrow
 * - Bottom: iconic 1979 WALKMAN stencil typography
 */
function createBlueDoorDecalTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 1024;
  const h = 2048;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, w, h);

    // 1. Top SONY slab-serif wordmark
    ctx.fillStyle = 'rgba(246, 248, 252, 0.96)';
    ctx.font = '700 104px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const sonyLetters = ['S', 'O', 'N', 'Y'];
    const sonyStartX = 276;
    const sonyStep = 152;
    sonyLetters.forEach((ch, idx) => {
      ctx.fillText(ch, sonyStartX + idx * sonyStep, 232);
    });

    // 2. Vertical upward hollow outline arrow to the right of the window
    const ax = 824;
    const ayTop = 920;
    const ayHeadBase = 1022;
    const ayBot = 1170;
    ctx.strokeStyle = 'rgba(246, 248, 252, 0.93)';
    ctx.lineWidth = 10;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(ax, ayTop);
    ctx.lineTo(ax + 68, ayHeadBase);
    ctx.lineTo(ax + 26, ayHeadBase);
    ctx.lineTo(ax + 26, ayBot);
    ctx.lineTo(ax - 26, ayBot);
    ctx.lineTo(ax - 26, ayHeadBase);
    ctx.lineTo(ax - 68, ayHeadBase);
    ctx.closePath();
    ctx.stroke();

    // 3. Bottom WALKMAN 1979 rounded stencil typography
    ctx.strokeStyle = 'rgba(246, 248, 252, 0.95)';
    ctx.lineWidth = 18;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const baseY = 1796;
    const topY = 1692;
    const midY = 1742;

    // W
    ctx.beginPath();
    ctx.moveTo(148, topY);
    ctx.lineTo(148, baseY - 22);
    ctx.arc(171, baseY - 22, 23, Math.PI, 0, true);
    ctx.lineTo(194, topY + 26);
    ctx.moveTo(194, baseY - 22);
    ctx.arc(217, baseY - 22, 23, Math.PI, 0, true);
    ctx.lineTo(240, topY);
    ctx.stroke();

    // A
    ctx.beginPath();
    ctx.moveTo(266, baseY);
    ctx.lineTo(266, topY + 28);
    ctx.arc(298, topY + 28, 32, Math.PI, 0, false);
    ctx.lineTo(330, baseY);
    ctx.moveTo(270, midY + 8);
    ctx.lineTo(326, midY + 8);
    ctx.stroke();

    // L
    ctx.beginPath();
    ctx.moveTo(358, topY);
    ctx.lineTo(358, baseY - 14);
    ctx.quadraticCurveTo(358, baseY, 372, baseY);
    ctx.lineTo(418, baseY);
    ctx.stroke();

    // K
    ctx.beginPath();
    ctx.moveTo(444, topY);
    ctx.lineTo(444, baseY);
    ctx.moveTo(506, topY);
    ctx.lineTo(448, midY + 4);
    ctx.lineTo(508, baseY);
    ctx.stroke();

    // M
    ctx.beginPath();
    ctx.moveTo(534, baseY);
    ctx.lineTo(534, topY + 24);
    ctx.arc(557, topY + 24, 23, Math.PI, 0, false);
    ctx.lineTo(580, baseY);
    ctx.moveTo(580, topY + 24);
    ctx.arc(603, topY + 24, 23, Math.PI, 0, false);
    ctx.lineTo(626, baseY);
    ctx.stroke();

    // A
    ctx.beginPath();
    ctx.moveTo(652, baseY);
    ctx.lineTo(652, topY + 28);
    ctx.arc(684, topY + 28, 32, Math.PI, 0, false);
    ctx.lineTo(716, baseY);
    ctx.moveTo(656, midY + 8);
    ctx.lineTo(712, midY + 8);
    ctx.stroke();

    // N
    ctx.beginPath();
    ctx.moveTo(744, baseY);
    ctx.lineTo(744, topY + 32);
    ctx.arc(776, topY + 32, 32, Math.PI, 0, false);
    ctx.lineTo(808, baseY);
    ctx.stroke();

    ctx.clearRect(256, 544, 392, 990);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Top panel markings: HOT LINE badge, HEADPHONES A / B, OPERATION LED text.
 */
function createTopPanelDecalTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(242, 245, 248, 0.88)';
    ctx.lineWidth = 4;
    ctx.strokeRect(200, 124, 168, 44);
    ctx.fillStyle = 'rgba(242, 245, 248, 0.94)';
    ctx.font = '700 24px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('HOT LINE', 284, 146);

    ctx.fillStyle = 'rgba(242, 245, 248, 0.88)';
    ctx.font = '600 22px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText('HEADPHONES', 744, 210);
    ctx.font = '600 20px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText('A', 675, 256);
    ctx.fillText('B', 813, 256);

    ctx.textAlign = 'right';
    ctx.font = '600 20px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText('OPERATION', 888, 187);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Silver front fascia bottom SONY mark (512x2048).
 */
function createSilverFrontDecalTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 512;
  const h = 2048;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(22, 24, 28, 0.9)';
    ctx.font = '700 68px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('SONY', 264, 1916);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Perforated white-silver MIC grille plate.
 */
function createMicGrilleTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#eceae4';
    ctx.fillRect(0, 0, size, size);

    ctx.strokeStyle = 'rgba(29, 29, 27, 0.25)';
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, size - 16, size - 16);

    const cols = 5;
    const rows = 5;
    const pad = 42;
    const span = size - pad * 2;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if ((r === 0 || r === 4) && (c === 0 || c === 4)) continue;
        const cx = pad + (c / (cols - 1)) * span;
        const cy = pad + (r / (rows - 1)) * span;
        ctx.fillStyle = '#1b1c1f';
        ctx.beginPath();
        ctx.arc(cx, cy, 12, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Right-side mechanical control plate engravings:
 * MIC, STOP/EJECT, FF/REW/PLAY arrows, dual 0-10 VOLUME scales, LEFT/RIGHT VOLUME, DC IN 3V.
 */
function createRightSideDecalTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 512;
  const h = 2048;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(24, 25, 28, 0.9)';
    ctx.strokeStyle = 'rgba(24, 25, 28, 0.88)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.font = '600 22px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText('MIC', 116, 240);

    ctx.font = '600 22px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText('STOP', 116, 704);
    ctx.fillText('EJECT', 116, 730);

    const drawTri = (cx: number, cy: number, dir: 'up' | 'down', r = 10) => {
      ctx.beginPath();
      if (dir === 'up') {
        ctx.moveTo(cx, cy - r);
        ctx.lineTo(cx + r * 0.85, cy + r * 0.75);
        ctx.lineTo(cx - r * 0.85, cy + r * 0.75);
      } else {
        ctx.moveTo(cx, cy + r);
        ctx.lineTo(cx + r * 0.85, cy - r * 0.75);
        ctx.lineTo(cx - r * 0.85, cy - r * 0.75);
      }
      ctx.closePath();
      ctx.fill();
    };

    drawTri(228, 158, 'up', 9);
    drawTri(228, 180, 'up', 9);
    drawTri(228, 357, 'down', 9);
    drawTri(228, 379, 'down', 9);
    drawTri(228, 626, 'up', 12);

    const scaleTop = 972;
    const scaleBot = 1418;
    ctx.font = '600 18px "JetBrains Mono", ui-monospace, monospace';
    for (let i = 0; i <= 10; i++) {
      const y = scaleBot - (i / 10) * (scaleBot - scaleTop);
      const isMajor = i === 0 || i === 5 || i === 10;
      const tickW = isMajor ? 16 : 10;
      ctx.lineWidth = isMajor ? 2.8 : 1.8;

      ctx.beginPath();
      ctx.moveTo(176 - tickW, y);
      ctx.lineTo(176, y);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(336, y);
      ctx.lineTo(336 + tickW, y);
      ctx.stroke();

      if (isMajor) {
        ctx.textAlign = 'right';
        ctx.fillText(String(i), 154, y);
        ctx.textAlign = 'left';
        ctx.fillText(String(i), 358, y);
      }
    }

    ctx.textAlign = 'center';
    ctx.font = '600 18px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText('LEFT', 214, 1502);
    ctx.fillText('RIGHT', 298, 1502);
    ctx.font = '700 22px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText('VOLUME', 256, 1540);

    ctx.font = '600 21px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText('DC IN 3V', 256, 1898);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * High-res 1024x512 horizontal archival cotton-paper cassette label tailored per tape design,
 * oriented upright in world space when the Walkman sits horizontally (rotation.z = +PI/2),
 * with a transparent center cutout aligned 1:1 with the dual spools.
 */
function createCassetteLabelTexture(
  tape: TapeTrack,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const palette = getCassetteDesign(tape);
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const paperGrad = ctx.createLinearGradient(0, 0, 0, h);
    paperGrad.addColorStop(0, palette.paperTop);
    paperGrad.addColorStop(0.5, palette.paperMid);
    paperGrad.addColorStop(1, palette.paperBot);
    ctx.fillStyle = paperGrad;
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(29,29,27,0.03)';
    for (let i = 0; i < 420; i += 2) {
      ctx.fillRect((i * 173) % w, (i * 109) % h, 2, 2);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.2)';
    for (let i = 1; i < 420; i += 2) {
      ctx.fillRect((i * 173) % w, (i * 109) % h, 2, 2);
    }

    // Distinct header band / racing stripes per tape design
    if (palette.headerBg) {
      // Tape 02: Deep midnight-cobalt header band + sage-teal racing stripes
      ctx.fillStyle = palette.headerBg;
      ctx.fillRect(14, 12, w - 28, 76);
      ctx.fillStyle = palette.stripePrimary;
      ctx.fillRect(14, 82, w - 28, 8);
      ctx.fillRect(14, 404, w - 28, 10);
      ctx.fillStyle = palette.stripeSecondary;
      ctx.fillRect(14, 418, w - 28, 5);
    } else {
      // Tape 01: Warm terracotta & ochre twin archival racing stripes
      ctx.fillStyle = palette.stripePrimary;
      ctx.fillRect(14, 76, w - 28, 8);
      ctx.fillStyle = palette.stripeSecondary;
      ctx.fillRect(14, 86, w - 28, 4);

      ctx.fillStyle = palette.stripePrimary;
      ctx.fillRect(14, 404, w - 28, 10);
      ctx.fillStyle = palette.stripeSecondary;
      ctx.fillRect(14, 418, w - 28, 5);
    }

    ctx.strokeStyle = palette.frameBorder;
    ctx.lineWidth = 3;
    ctx.strokeRect(14, 12, w - 28, h - 24);

    // Header row (above window, y = 12..88)
    ctx.fillStyle = palette.headerInk;
    ctx.font = '600 20px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('SIDE A', 44, 44);

    ctx.strokeStyle = palette.pillBorder;
    ctx.lineWidth = 2.5;
    ctx.strokeRect(32, 26, 98, 34);

    ctx.fillStyle = palette.headerBg ? palette.headerInk : palette.inkMuted;
    ctx.font = '500 19px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`TAPE ${tape.number} · ${tape.duration}`, w - 34, 44);

    ctx.fillStyle = palette.headerInk;
    ctx.textAlign = 'center';
    ctx.font =
      palette.variant === 'bronze-metallic'
        ? '600 34px "Cormorant Garamond", Georgia, serif'
        : '400 36px "Cormorant Garamond", Georgia, serif';
    const displayTitle =
      palette.variant === 'bronze-metallic' ? tape.title.toUpperCase() : tape.title;
    ctx.fillText(displayTitle, w / 2, 44, 520);

    // Side accent bars flanking the window so colorway pops clearly through smoked acrylic
    ctx.fillStyle = palette.stripePrimary;
    ctx.fillRect(36, 114, 24, 260);
    ctx.fillRect(w - 60, 114, 24, 260);
    ctx.fillStyle = palette.stripeSecondary;
    ctx.fillRect(70, 114, 10, 260);
    ctx.fillRect(w - 80, 114, 10, 260);

    ctx.fillStyle = palette.inkMuted;
    ctx.font = '600 15px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(palette.typeLabelTop, 128, 244);
    ctx.fillText(palette.typeLabelBot, w - 128, 244);

    // Footer metadata band (below window, y = 426..500)
    ctx.fillStyle = palette.inkPrimary;
    ctx.font = '400 19px "Plus Jakarta Sans", -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(tape.subtitle, w / 2, 448, w - 120);

    ctx.fillStyle = palette.inkMuted;
    ctx.font = '500 15px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.fillText('YEAR IV · ALIAH', 34, 480);

    ctx.textAlign = 'right';
    ctx.fillText(palette.editionLabel, w - 34, 480);

    // Transparent cutout aligned 1:1 with the cassette front shell window (1.56 x 0.78 plane)
    const winX = 177;
    const winY = 98;
    const winW = 670;
    const winH = 289;
    ctx.clearRect(winX, winY, winW, winH);

    ctx.strokeStyle = palette.frameBorder;
    ctx.lineWidth = 3;
    ctx.strokeRect(winX, winY, winW, winH);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Smoked acrylic window border, subtle tick marks & studio glass reflection sheen.
 */
function createAcrylicWindowTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 512;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, w, h);

    const sheenGrad = ctx.createLinearGradient(0, 0, w, h * 0.72);
    sheenGrad.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
    sheenGrad.addColorStop(0.3, 'rgba(255, 255, 255, 0.04)');
    sheenGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0)');
    sheenGrad.addColorStop(0.85, 'rgba(255, 255, 255, 0.06)');
    sheenGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = sheenGrad;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
    ctx.lineWidth = 4;
    ctx.strokeRect(10, 10, w - 20, h - 20);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.44)';
    ctx.lineWidth = 2.5;
    for (let i = 0; i <= 12; i++) {
      const ty = 250 + i * 43.7;
      const tickW = i % 4 === 0 ? 24 : 14;
      ctx.beginPath();
      ctx.moveTo(w - 30, ty);
      ctx.lineTo(w - 30 - tickW, ty);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Radial warm amber-coral halo texture for the OPERATION indicator LED.
 */
function createLedHaloTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const half = size / 2;
    const grad = ctx.createRadialGradient(half, half, 2, half, half, half);
    grad.addColorStop(0, 'rgba(255, 196, 132, 0.95)');
    grad.addColorStop(0.28, 'rgba(244, 128, 66, 0.58)');
    grad.addColorStop(0.62, 'rgba(232, 98, 48, 0.16)');
    grad.addColorStop(1, 'rgba(232, 98, 48, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRoundedRectShape(width: number, height: number, radius: number): THREE.Shape {
  const x = -width / 2;
  const y = -height / 2;
  const r = Math.min(radius, width / 2, height / 2);
  const shape = new THREE.Shape();
  shape.moveTo(x + r, y);
  shape.lineTo(x + width - r, y);
  shape.quadraticCurveTo(x + width, y, x + width, y + r);
  shape.lineTo(x + width, y + height - r);
  shape.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  shape.lineTo(x + r, y + height);
  shape.quadraticCurveTo(x, y + height, x, y + height - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);
  return shape;
}

function createRoundedRectPath(
  cx: number,
  cy: number,
  width: number,
  height: number,
  radius: number
): THREE.Path {
  const x = cx - width / 2;
  const y = cy - height / 2;
  const r = Math.min(radius, width / 2, height / 2);
  const path = new THREE.Path();
  path.moveTo(x + r, y);
  path.quadraticCurveTo(x, y, x, y + r);
  path.lineTo(x, y + height - r);
  path.quadraticCurveTo(x, y + height, x + r, y + height);
  path.lineTo(x + width - r, y + height);
  path.quadraticCurveTo(x + width, y + height, x + width, y + height - r);
  path.lineTo(x + width, y + r);
  path.quadraticCurveTo(x + width, y, x + width - r, y);
  path.closePath();
  return path;
}

function createTrapezoidShape(
  bottomWidth: number,
  topWidth: number,
  height: number,
  radius: number
): THREE.Shape {
  const bw = bottomWidth / 2;
  const tw = topWidth / 2;
  const hh = height / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-bw + radius, -hh);
  shape.lineTo(bw - radius, -hh);
  shape.quadraticCurveTo(bw, -hh, bw - radius * 0.3, -hh + radius);
  shape.lineTo(tw + radius * 0.4, hh - radius);
  shape.quadraticCurveTo(tw, hh, tw - radius, hh);
  shape.lineTo(-tw + radius, hh);
  shape.quadraticCurveTo(-tw, hh, -tw - radius * 0.4, hh - radius);
  shape.lineTo(-bw + radius * 0.3, -hh + radius);
  shape.quadraticCurveTo(-bw, -hh, -bw + radius, -hh);
  return shape;
}

function createToothedHubMesh(material: THREE.Material): THREE.Group {
  const hub = new THREE.Group();

  const outerRingShape = new THREE.Shape();
  outerRingShape.absarc(0, 0, 0.142, 0, Math.PI * 2, false);
  const innerHole = new THREE.Path();
  innerHole.absarc(0, 0, 0.084, 0, Math.PI * 2, true);
  outerRingShape.holes.push(innerHole);

  const ringGeo = new THREE.ExtrudeGeometry(outerRingShape, {
    depth: 0.068,
    bevelEnabled: false,
    curveSegments: 28,
  });
  ringGeo.translate(0, 0, -0.034);
  const ringMesh = new THREE.Mesh(ringGeo, material);
  hub.add(ringMesh);

  const toothGeo = new THREE.BoxGeometry(0.02, 0.032, 0.064);
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2;
    const tooth = new THREE.Mesh(toothGeo, material);
    const r = 0.078;
    tooth.position.set(Math.cos(angle) * r, Math.sin(angle) * r, 0);
    tooth.rotation.z = angle + Math.PI / 2;
    hub.add(tooth);
  }

  const spokeGeo = new THREE.BoxGeometry(0.013, 0.052, 0.01);
  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * Math.PI * 2;
    const spoke = new THREE.Mesh(spokeGeo, material);
    const r = 0.114;
    spoke.position.set(Math.cos(angle) * r, Math.sin(angle) * r, 0.035);
    spoke.rotation.z = angle + Math.PI / 2;
    hub.add(spoke);
  }

  return hub;
}

export function CassetteDeck3D({
  tape,
  isPlaying,
  isEjecting,
  progress,
  onTogglePlay,
  onPrevTape,
  onNextTape,
  onEject,
  onTapeInserted,
  onDoorClosed,
  onSwapComplete,
  className = '',
}: CassetteDeck3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  const isPlayingRef = useRef(isPlaying);
  const isEjectingRef = useRef(isEjecting);
  const progressRef = useRef(progress);
  const targetTapeRef = useRef(tape);
  const onTogglePlayRef = useRef(onTogglePlay);
  const onPrevTapeRef = useRef(onPrevTape);
  const onNextTapeRef = useRef(onNextTape);
  const onEjectRef = useRef(onEject);
  const onTapeInsertedRef = useRef(onTapeInserted);
  const onDoorClosedRef = useRef(onDoorClosed);
  const onSwapCompleteRef = useRef(onSwapComplete);
  const needsRenderRef = useRef(true);
  const triggerRenderRef = useRef<(() => void) | null>(null);

  const wakeIfVisible = () => {
    const el = containerRef.current;
    if (el && el.clientWidth >= 2 && el.clientHeight >= 2) {
      triggerRenderRef.current?.();
    }
  };

  useEffect(() => {
    isPlayingRef.current = isPlaying;
    needsRenderRef.current = true;
    wakeIfVisible();
  }, [isPlaying]);

  useEffect(() => {
    isEjectingRef.current = isEjecting;
    needsRenderRef.current = true;
    wakeIfVisible();
  }, [isEjecting]);

  useEffect(() => {
    progressRef.current = progress;
    needsRenderRef.current = true;
    wakeIfVisible();
  }, [progress]);

  useEffect(() => {
    targetTapeRef.current = tape;
    needsRenderRef.current = true;
    wakeIfVisible();
  }, [tape]);

  useEffect(() => {
    onTogglePlayRef.current = onTogglePlay;
  }, [onTogglePlay]);

  useEffect(() => {
    onPrevTapeRef.current = onPrevTape;
  }, [onPrevTape]);

  useEffect(() => {
    onNextTapeRef.current = onNextTape;
  }, [onNextTape]);

  useEffect(() => {
    onEjectRef.current = onEject;
  }, [onEject]);

  useEffect(() => {
    onTapeInsertedRef.current = onTapeInserted;
  }, [onTapeInserted]);

  useEffect(() => {
    onDoorClosedRef.current = onDoorClosed;
  }, [onDoorClosed]);

  useEffect(() => {
    onSwapCompleteRef.current = onSwapComplete;
  }, [onSwapComplete]);

  // WebGL fallback swap completion notification when tape changes or eject triggers
  const fallbackPrevTapeIdRef = useRef(tape.id);
  useEffect(() => {
    if (!webglUnavailable) return;
    const tapeChanged = tape.id !== fallbackPrevTapeIdRef.current;
    fallbackPrevTapeIdRef.current = tape.id;
    if (!tapeChanged && !isEjecting) return;

    const timer = window.setTimeout(() => {
      onTapeInsertedRef.current?.();
      onDoorClosedRef.current?.();
      onSwapCompleteRef.current?.();
    }, 520);
    return () => window.clearTimeout(timer);
  }, [webglUnavailable, tape.id, isEjecting]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    const gl = renderer.getContext();
    if (!gl) {
      renderer.dispose();
      setWebglUnavailable(true);
      return;
    }

    const initialWidth = Math.max(container.clientWidth || window.innerWidth, 320);
    const initialHeight = Math.max(container.clientHeight || window.innerHeight, 240);
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    renderer.setPixelRatio(dpr);
    renderer.setSize(initialWidth, initialHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.touchAction = 'none';
    renderer.domElement.style.cursor = 'default';
    container.appendChild(renderer.domElement);

    const maxAnisotropy = Math.max(1, renderer.capabilities.getMaxAnisotropy());

    const scene = new THREE.Scene();

    // Studio PBR IBL Environment
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    const BASE_ROOT_Y = 0.02;
    const CASSETTE_BASE_X = -0.3;
    const CASSETTE_BASE_Y = 0;
    const CASSETTE_BASE_Z = 0.045;
    const CASSETTE_CLEAR_Z = 0.58;
    let offscreenLocalDx = 3.6;

    // Preserve exact 2x horizontal Walkman scale inside the full-viewport canvas
    const getOrthoHalfExtents = (w: number, h: number) => {
      const stageW = Math.min(960, w * 0.94);
      const stageH = clamp(h * 0.52, 320, 520);
      const stageAspect = stageW / Math.max(stageH, 1);
      const stageHalfH = stageAspect < 1.48 ? Math.max(1.22, 1.82 / stageAspect) : 1.22;
      const halfH = stageHalfH * (h / Math.max(stageH, 1));
      const halfW = halfH * (w / Math.max(h, 1));
      return { halfW, halfH };
    };

    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 40);

    const updateCameraFrustum = (w: number, h: number) => {
      const safeW = Math.max(w, 1);
      const safeH = Math.max(h, 1);
      const { halfW, halfH } = getOrthoHalfExtents(safeW, safeH);
      const containerRect = container.getBoundingClientRect();
      const stageRect = container.parentElement?.getBoundingClientRect();
      let cameraX = 0;
      let cameraY = BASE_ROOT_Y;
      if (
        stageRect &&
        stageRect.width > 0 &&
        stageRect.height > 0 &&
        containerRect.width > 0 &&
        containerRect.height > 0
      ) {
        const stageCenterX = stageRect.left + stageRect.width / 2;
        const containerCenterX = containerRect.left + containerRect.width / 2;
        const offsetXWorld =
          ((stageCenterX - containerCenterX) / containerRect.width) * (2 * halfW);
        cameraX = -offsetXWorld;

        const stageCenterY = stageRect.top + stageRect.height / 2;
        const containerCenterY = containerRect.top + containerRect.height / 2;
        const offsetYWorld =
          ((stageCenterY - containerCenterY) / containerRect.height) * (2 * halfH);
        cameraY = BASE_ROOT_Y + offsetYWorld;
      }

      camera.left = -halfW;
      camera.right = halfW;
      camera.top = halfH;
      camera.bottom = -halfH;
      camera.position.set(cameraX, cameraY, 6.2);
      camera.lookAt(cameraX, cameraY, 0);
      camera.updateProjectionMatrix();

      offscreenLocalDx = Math.max(
        3.4,
        cameraY + halfH - (BASE_ROOT_Y + CASSETTE_BASE_X) + 1.15
      );
    };

    updateCameraFrustum(initialWidth, initialHeight);

    // Multi-key studio softbox + grazing alloy rim light + warm directional key shadow
    RectAreaLightUniformsLib.init();

    const hemiLight = new THREE.HemisphereLight(0xffffff, 0xd8d5ce, 0.72);
    scene.add(hemiLight);

    const softboxLight = new THREE.RectAreaLight(0xfffcf5, 2.25, 5.8, 2.5);
    softboxLight.position.set(0.3, 4.4, 2.1);
    softboxLight.lookAt(0, 0, 0);
    scene.add(softboxLight);

    const keyLight = new THREE.DirectionalLight(0xfffdf8, 1.6);
    keyLight.position.set(3.2, 4.6, 5.2);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 16;
    keyLight.shadow.camera.left = -2.5;
    keyLight.shadow.camera.right = 2.5;
    keyLight.shadow.camera.top = 2.8;
    keyLight.shadow.camera.bottom = -2.4;
    keyLight.shadow.bias = -0.0002;
    keyLight.shadow.normalBias = 0.02;
    keyLight.shadow.radius = 2.6;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xf6f8fc, 0.56);
    fillLight.position.set(-3.2, 3.6, 3.8);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xf5f2eb, 0.92);
    rimLight.position.set(-4.2, 2.6, -2.5);
    scene.add(rimLight);

    // High-resolution procedural alloy & decal textures
    const {
      map: silverMap,
      roughnessMap: silverRoughMap,
      bumpMap: silverBumpMap,
    } = createBrushedSilverTextures(maxAnisotropy);
    const {
      map: blueMap,
      roughnessMap: blueRoughMap,
      bumpMap: blueBumpMap,
    } = createCobaltBlueTextures(maxAnisotropy);
    const { map: knurlMap, bumpMap: knurlBumpMap } = createKnurledTexture(196, maxAnisotropy);
    const { map: darkKnurlMap, bumpMap: darkKnurlBumpMap } = createKnurledTexture(
      92,
      maxAnisotropy
    );
    const contactShadowTex = createContactShadowTexture();
    const blueDoorDecalTex = createBlueDoorDecalTexture(maxAnisotropy);
    const topPanelDecalTex = createTopPanelDecalTexture(maxAnisotropy);
    const silverFrontDecalTex = createSilverFrontDecalTexture(maxAnisotropy);
    const rightSideDecalTex = createRightSideDecalTexture(maxAnisotropy);
    const micGrilleTex = createMicGrilleTexture(maxAnisotropy);
    const acrylicTex = createAcrylicWindowTexture(maxAnisotropy);
    const ledHaloTex = createLedHaloTexture();

    const initialDesign = getCassetteDesign(targetTapeRef.current);
    let activeLabelTex = createCassetteLabelTexture(targetTapeRef.current, maxAnisotropy);
    let renderedTapeId = targetTapeRef.current.id;

    // Shared PBR Metal / Alloy Materials (strictly clean parameters, no undefined properties)
    const cobaltBlueMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: blueMap,
      roughnessMap: blueRoughMap,
      bumpMap: blueBumpMap,
      bumpScale: 0.004,
      roughness: 0.28,
      metalness: 0.84,
      clearcoat: 0.35,
      clearcoatRoughness: 0.22,
      envMapIntensity: 1.4,
    });

    const brushedSilverMat = new THREE.MeshStandardMaterial({
      color: 0xd8dadf,
      map: silverMap,
      roughnessMap: silverRoughMap,
      bumpMap: silverBumpMap,
      bumpScale: 0.005,
      roughness: 0.26,
      metalness: 0.9,
      envMapIntensity: 1.55,
    });

    const knurledSilverMat = new THREE.MeshStandardMaterial({
      color: 0xcdd0d6,
      map: knurlMap,
      bumpMap: knurlBumpMap,
      bumpScale: 0.022,
      roughness: 0.3,
      metalness: 0.88,
      envMapIntensity: 1.45,
    });

    const knurledSliderMat = new THREE.MeshStandardMaterial({
      color: 0x6f737a,
      map: darkKnurlMap,
      bumpMap: darkKnurlBumpMap,
      bumpScale: 0.018,
      roughness: 0.44,
      metalness: 0.62,
      envMapIntensity: 1.15,
    });

    const darkAnodizedMat = new THREE.MeshStandardMaterial({
      color: 0x181a1e,
      roughness: 0.44,
      metalness: 0.52,
      envMapIntensity: 1.05,
    });

    const windowTrimMat = new THREE.MeshStandardMaterial({
      color: 0x15181e,
      roughness: 0.34,
      metalness: 0.58,
      envMapIntensity: 1.05,
    });

    const chromeSteelMat = new THREE.MeshStandardMaterial({
      color: 0xdcdfe3,
      roughness: 0.14,
      metalness: 0.96,
      envMapIntensity: 1.5,
    });

    const rubberMat = new THREE.MeshStandardMaterial({
      color: 0x242322,
      roughness: 0.88,
      metalness: 0.02,
    });

    const hotLineOrangeMat = new THREE.MeshStandardMaterial({
      color: 0xea6b1c,
      roughness: 0.36,
      metalness: 0.04,
      envMapIntensity: 0.95,
    });

    const jackGreenMat = new THREE.MeshStandardMaterial({
      color: 0x1e804c,
      roughness: 0.34,
      metalness: 0.18,
      envMapIntensity: 1.0,
    });

    const cassetteShellMat = new THREE.MeshPhysicalMaterial({
      color: initialDesign.shellHex,
      roughness: initialDesign.shellRoughness,
      metalness: initialDesign.shellMetalness,
      clearcoat: initialDesign.shellClearcoat,
      clearcoatRoughness: initialDesign.shellClearcoatRoughness,
      envMapIntensity: initialDesign.shellEnvMapIntensity,
      bumpMap: initialDesign.useMetallicBump ? silverBumpMap : null,
      bumpScale: initialDesign.shellBumpScale,
    });

    const cassetteBridgeMat = new THREE.MeshStandardMaterial({
      color: initialDesign.bridgeHex,
      roughness: initialDesign.bridgeRoughness,
      metalness: initialDesign.bridgeMetalness,
      envMapIntensity: initialDesign.bridgeEnvMapIntensity,
    });

    const tapeOxideMat = new THREE.MeshStandardMaterial({
      color: 0x231e1b,
      roughness: 0.45,
      metalness: 0.12,
    });

    const hubMat = new THREE.MeshStandardMaterial({
      color: initialDesign.hubHex,
      roughness: 0.36,
      metalness: 0.06,
    });

    // Keep transparent: false with alphaTest so the label renders into Three.js's
    // transmission pass and remains crisp through smokedAcrylicMat.
    const labelMat = new THREE.MeshStandardMaterial({
      map: activeLabelTex,
      transparent: false,
      alphaTest: 0.15,
      roughness: 0.8,
      metalness: 0.0,
    });

    // Transparent smoked acrylic (avoids double-scene transmission FBO pass)
    const smokedAcrylicMat = new THREE.MeshPhysicalMaterial({
      color: 0x262c36,
      transparent: true,
      opacity: 0.38,
      roughness: 0.12,
      metalness: 0.08,
      clearcoat: 0.9,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.5,
      depthWrite: false,
    });

    const operationLedMat = new THREE.MeshStandardMaterial({
      color: 0x3b2c25,
      emissive: new THREE.Color(0xff8c42),
      emissiveIntensity: 0.05,
      roughness: 0.22,
      metalness: 0.1,
    });

    // Root Walkman Group: rotated 90 deg CCW (horizontal), strictly fixed on the matte white table
    const rootGroup = new THREE.Group();
    rootGroup.position.set(0, BASE_ROOT_Y, 0);
    rootGroup.rotation.set(0, 0, Math.PI / 2);
    scene.add(rootGroup);

    // Full-viewport matte white table shadow catcher at z = -0.365 + ambient-occlusion contact shadow
    const tableShadowGeo = new THREE.PlaneGeometry(32, 24);
    const tableShadowMat = new THREE.ShadowMaterial({ opacity: 0.28 });
    const tableShadowPlane = new THREE.Mesh(tableShadowGeo, tableShadowMat);
    tableShadowPlane.position.set(0, 0, -0.365);
    tableShadowPlane.receiveShadow = true;
    scene.add(tableShadowPlane);

    const contactShadowGeo = new THREE.PlaneGeometry(3.45, 2.45);
    const contactShadowMat = new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.7,
    });
    const contactShadowPlane = new THREE.Mesh(contactShadowGeo, contactShadowMat);
    contactShadowPlane.position.set(0, BASE_ROOT_Y, -0.362);
    scene.add(contactShadowPlane);

    // =========================================================================
    // 1. SONY WALKMAN TPS-L2 ALLOY SHELL (Rotated 90° CCW -> Horizontal)
    // =========================================================================

    const blueBackGeo = new RoundedBoxGeometry(1.32, 2.86, 0.24, 4, 0.055);
    const blueBackMesh = new THREE.Mesh(blueBackGeo, cobaltBlueMat);
    blueBackMesh.position.set(-0.28, 0, -0.22);
    blueBackMesh.castShadow = true;
    blueBackMesh.receiveShadow = true;
    rootGroup.add(blueBackMesh);

    const blueShellShape = createRoundedRectShape(1.296, 2.836, 0.045);
    blueShellShape.holes.push(createRoundedRectPath(-0.01, 0, 1.14, 1.84, 0.035));
    const blueShellGeo = new THREE.ExtrudeGeometry(blueShellShape, {
      depth: 0.31,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.012,
      bevelSegments: 3,
      curveSegments: 14,
    });
    const blueShellMesh = new THREE.Mesh(blueShellGeo, cobaltBlueMat);
    blueShellMesh.position.set(-0.28, 0, -0.11);
    blueShellMesh.castShadow = true;
    blueShellMesh.receiveShadow = true;
    rootGroup.add(blueShellMesh);

    const silverFasciaGeo = new RoundedBoxGeometry(0.32, 2.86, 0.62, 4, 0.035);
    const silverFasciaMesh = new THREE.Mesh(silverFasciaGeo, brushedSilverMat);
    silverFasciaMesh.position.set(0.54, 0, -0.03);
    silverFasciaMesh.castShadow = true;
    silverFasciaMesh.receiveShadow = true;
    rootGroup.add(silverFasciaMesh);

    const silverRightGeo = new RoundedBoxGeometry(0.28, 2.84, 0.56, 4, 0.03);
    const silverRightMesh = new THREE.Mesh(silverRightGeo, brushedSilverMat);
    silverRightMesh.position.set(0.8, 0, -0.055);
    silverRightMesh.castShadow = true;
    silverRightMesh.receiveShadow = true;
    rootGroup.add(silverRightMesh);

    // Chamfered metallic rivet/screw detail on front silver fascia left seam
    const rivetCollarGeo = new THREE.CylinderGeometry(0.044, 0.044, 0.012, 20);
    rivetCollarGeo.rotateX(Math.PI / 2);
    const rivetCollar = new THREE.Mesh(rivetCollarGeo, darkAnodizedMat);
    rivetCollar.position.set(0.452, -0.34, 0.278);
    rootGroup.add(rivetCollar);

    const rivetPinGeo = new THREE.CylinderGeometry(0.031, 0.031, 0.014, 20);
    rivetPinGeo.rotateX(Math.PI / 2);
    const rivetPin = new THREE.Mesh(rivetPinGeo, chromeSteelMat);
    rivetPin.position.set(0.452, -0.34, 0.281);
    rootGroup.add(rivetPin);

    const silverFrontDecalMat = new THREE.MeshBasicMaterial({
      map: silverFrontDecalTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const silverFrontDecal = new THREE.Mesh(
      new THREE.PlaneGeometry(0.3, 2.76),
      silverFrontDecalMat
    );
    silverFrontDecal.position.set(0.54, 0, 0.282);
    rootGroup.add(silverFrontDecal);

    // =========================================================================
    // 2. TOP PANEL DETAILS (Rotated to Left Edge: HOT LINE, HEADPHONES, LED)
    // =========================================================================
    const topPanelDecalMat = new THREE.MeshBasicMaterial({
      map: topPanelDecalTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const topPanelDecal = new THREE.Mesh(
      new THREE.PlaneGeometry(1.26, 0.56),
      topPanelDecalMat
    );
    topPanelDecal.rotation.x = -Math.PI / 2;
    topPanelDecal.position.set(-0.28, 1.433, -0.02);
    rootGroup.add(topPanelDecal);

    const hotLinePocket = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.024, 0.16),
      darkAnodizedMat
    );
    hotLinePocket.position.set(-0.56, 1.425, 0.04);
    rootGroup.add(hotLinePocket);

    const HOT_LINE_REST_Y = 1.472;
    const hotLineBtnGeo = new RoundedBoxGeometry(0.24, 0.13, 0.13, 3, 0.018);
    const hotLineBtn = new THREE.Mesh(hotLineBtnGeo, hotLineOrangeMat);
    hotLineBtn.position.set(-0.56, HOT_LINE_REST_Y, 0.04);
    hotLineBtn.castShadow = true;
    hotLineBtn.userData.controlId = 'hotline';
    rootGroup.add(hotLineBtn);

    const jackRingGeo = new THREE.CylinderGeometry(0.056, 0.056, 0.022, 24);
    const jackSleeveGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.025, 20);
    const jackBoreGeo = new THREE.CylinderGeometry(0.024, 0.024, 0.028, 16);
    for (const jx of [-0.08, 0.09]) {
      const ring = new THREE.Mesh(jackRingGeo, jackGreenMat);
      ring.position.set(jx, 1.43, 0.075);
      rootGroup.add(ring);

      const sleeve = new THREE.Mesh(jackSleeveGeo, chromeSteelMat);
      sleeve.position.set(jx, 1.431, 0.075);
      rootGroup.add(sleeve);

      const bore = new THREE.Mesh(jackBoreGeo, darkAnodizedMat);
      bore.position.set(jx, 1.432, 0.075);
      rootGroup.add(bore);
    }

    const opBezel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.034, 0.034, 0.016, 16),
      darkAnodizedMat
    );
    opBezel.position.set(0.24, 1.43, -0.095);
    rootGroup.add(opBezel);

    const opLedMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.024, 16, 12),
      operationLedMat
    );
    opLedMesh.position.set(0.24, 1.442, -0.095);
    rootGroup.add(opLedMesh);

    const ledHaloMat = new THREE.SpriteMaterial({
      map: ledHaloTex,
      color: 0xffa654,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ledHaloSprite = new THREE.Sprite(ledHaloMat);
    ledHaloSprite.position.set(0.24, 1.47, -0.095);
    ledHaloSprite.scale.set(0.2, 0.2, 1);
    ledHaloSprite.renderOrder = 4;
    rootGroup.add(ledHaloSprite);

    const ledPointLight = new THREE.PointLight(0xff9648, 0, 0.9, 2);
    ledPointLight.position.set(0.24, 1.52, -0.095);
    rootGroup.add(ledPointLight);

    // =========================================================================
    // 3. RIGHT-SIDE CONTROLS (Rotated to Top Edge: MIC, STOP/EJECT, FF/REW/PLAY, VOLUME, DC IN 3V)
    // =========================================================================
    const rightSideDecalMat = new THREE.MeshBasicMaterial({
      map: rightSideDecalTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const rightSideDecal = new THREE.Mesh(
      new THREE.PlaneGeometry(0.55, 2.78),
      rightSideDecalMat
    );
    rightSideDecal.rotation.y = Math.PI / 2;
    rightSideDecal.position.set(0.942, 0, -0.055);
    rootGroup.add(rightSideDecal);

    const micPlateMat = new THREE.MeshStandardMaterial({
      map: micGrilleTex,
      roughness: 0.45,
      metalness: 0.28,
    });
    const micGrilleMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.016, 0.18, 0.16),
      micPlateMat
    );
    micGrilleMesh.position.set(0.937, 1.21, 0.095);
    rootGroup.add(micGrilleMesh);

    const ejectSlotRecess = new THREE.Mesh(
      new THREE.BoxGeometry(0.04, 0.56, 0.15),
      darkAnodizedMat
    );
    ejectSlotRecess.position.set(0.925, 0.78, 0.095);
    rootGroup.add(ejectSlotRecess);

    const EJECT_REST_Y = 0.8;
    const EJECT_REST_X = 0.968;
    const ejectLatchGroup = new THREE.Group();
    ejectLatchGroup.position.set(EJECT_REST_X, EJECT_REST_Y, 0.095);
    rootGroup.add(ejectLatchGroup);

    const ejectLatchBody = new THREE.Mesh(
      new RoundedBoxGeometry(0.078, 0.36, 0.13, 3, 0.012),
      brushedSilverMat
    );
    ejectLatchBody.castShadow = true;
    ejectLatchBody.userData.action = 'eject' satisfies DeckAction;
    ejectLatchBody.userData.controlId = 'eject';
    ejectLatchGroup.add(ejectLatchBody);

    const ejectLatchRib = new THREE.Mesh(
      new THREE.BoxGeometry(0.022, 0.32, 0.022),
      chromeSteelMat
    );
    ejectLatchRib.position.set(0.035, 0, 0);
    ejectLatchRib.userData.action = 'eject' satisfies DeckAction;
    ejectLatchRib.userData.controlId = 'eject';
    ejectLatchGroup.add(ejectLatchRib);

    const keyConfigs: {
      action: DeckAction;
      controlId: 'ff' | 'rew' | 'play';
      y: number;
      height: number;
    }[] = [
      { action: 'next', controlId: 'ff', y: 1.16, height: 0.21 },
      { action: 'prev', controlId: 'rew', y: 0.89, height: 0.21 },
      { action: 'play', controlId: 'play', y: 0.54, height: 0.38 },
    ];

    const KEY_REST_X = 0.972;
    const transportKeyGroups: THREE.Group[] = [];
    const transportHitMeshes: THREE.Object3D[] = [];

    for (let i = 0; i < keyConfigs.length; i++) {
      const cfg = keyConfigs[i];
      const keyGroup = new THREE.Group();
      keyGroup.position.set(KEY_REST_X, cfg.y, -0.145);
      rootGroup.add(keyGroup);
      transportKeyGroups.push(keyGroup);

      const keyBody = new THREE.Mesh(
        new RoundedBoxGeometry(0.125, cfg.height, 0.175, 3, 0.014),
        brushedSilverMat
      );
      keyBody.castShadow = true;
      keyBody.userData.action = cfg.action;
      keyBody.userData.controlId = cfg.controlId;
      keyBody.userData.keyIndex = i;
      keyGroup.add(keyBody);
      transportHitMeshes.push(keyBody);

      const knurlCap = new THREE.Mesh(
        new RoundedBoxGeometry(0.028, cfg.height - 0.024, 0.15, 2, 0.006),
        knurledSilverMat
      );
      knurlCap.position.set(0.056, 0, 0);
      knurlCap.userData.action = cfg.action;
      knurlCap.userData.controlId = cfg.controlId;
      knurlCap.userData.keyIndex = i;
      keyGroup.add(knurlCap);
      transportHitMeshes.push(knurlCap);
    }

    const volRecess = new THREE.Mesh(
      new THREE.BoxGeometry(0.04, 0.72, 0.16),
      darkAnodizedMat
    );
    volRecess.position.set(0.924, -0.25, -0.055);
    rootGroup.add(volRecess);

    const sliderKnobGeo = new RoundedBoxGeometry(0.048, 0.18, 0.064, 2, 0.008);
    const leftVolSlider = new THREE.Mesh(sliderKnobGeo, knurledSliderMat);
    const rightVolSlider = new THREE.Mesh(sliderKnobGeo, knurledSliderMat);
    const VOL_DEFAULT_Y = -0.51 + 0.65 * (0.01 - -0.51);
    leftVolSlider.position.set(0.946, VOL_DEFAULT_Y, -0.012);
    rootGroup.add(leftVolSlider);

    rightVolSlider.position.set(0.946, VOL_DEFAULT_Y, -0.098);
    rootGroup.add(rightVolSlider);

    const dcJackOuter = new THREE.Mesh(
      new THREE.CylinderGeometry(0.068, 0.068, 0.022, 22),
      darkAnodizedMat
    );
    dcJackOuter.rotation.z = Math.PI / 2;
    dcJackOuter.position.set(0.934, -1.04, -0.055);
    rootGroup.add(dcJackOuter);

    const dcJackPin = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.018, 0.026, 12),
      chromeSteelMat
    );
    dcJackPin.rotation.z = Math.PI / 2;
    dcJackPin.position.set(0.936, -1.04, -0.055);
    rootGroup.add(dcJackPin);

    // =========================================================================
    // 4. RECESSED CASSETTE BAY & MECHANICAL TRANSPORT INTERNALS
    // =========================================================================
    const bayBack = new THREE.Mesh(new THREE.PlaneGeometry(1.16, 1.88), darkAnodizedMat);
    bayBack.position.set(-0.29, 0, -0.095);
    bayBack.receiveShadow = true;
    rootGroup.add(bayBack);

    const spindleBaseGeo = new THREE.CylinderGeometry(0.088, 0.1, 0.07, 24);
    spindleBaseGeo.rotateX(Math.PI / 2);
    const spindleTipGeo = new THREE.CylinderGeometry(0.044, 0.05, 0.11, 6);
    spindleTipGeo.rotateX(Math.PI / 2);

    for (const sy of [-0.34, 0.34]) {
      const sBase = new THREE.Mesh(spindleBaseGeo, chromeSteelMat);
      sBase.position.set(-0.36, sy, -0.06);
      rootGroup.add(sBase);

      const sTip = new THREE.Mesh(spindleTipGeo, chromeSteelMat);
      sTip.position.set(-0.36, sy, -0.03);
      rootGroup.add(sTip);
    }

    const tapeHead = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.2, 0.085), chromeSteelMat);
    tapeHead.position.set(0.2, 0, -0.035);
    rootGroup.add(tapeHead);

    const pinchRollerGeo = new THREE.CylinderGeometry(0.054, 0.054, 0.09, 20);
    pinchRollerGeo.rotateX(Math.PI / 2);
    const pinchRoller = new THREE.Mesh(pinchRollerGeo, rubberMat);
    pinchRoller.position.set(0.2, -0.36, -0.035);
    rootGroup.add(pinchRoller);

    const capstanGeo = new THREE.CylinderGeometry(0.017, 0.017, 0.13, 16);
    capstanGeo.rotateX(Math.PI / 2);
    const capstan = new THREE.Mesh(capstanGeo, chromeSteelMat);
    capstan.position.set(0.14, -0.36, -0.02);
    rootGroup.add(capstan);

    const guidePost = new THREE.Mesh(capstanGeo, chromeSteelMat);
    guidePost.position.set(0.16, 0.36, -0.02);
    rootGroup.add(guidePost);

    // =========================================================================
    // 5. SWAPPABLE PHYSICAL CASSETTE ASSEMBLY (2 Distinct Designs)
    // =========================================================================
    const cassetteGroup = new THREE.Group();
    cassetteGroup.position.set(CASSETTE_BASE_X, CASSETTE_BASE_Y, CASSETTE_BASE_Z);
    rootGroup.add(cassetteGroup);

    const cassetteBackShape = createRoundedRectShape(1.02, 1.7, 0.04);
    const cassetteBackGeo = new THREE.ExtrudeGeometry(cassetteBackShape, {
      depth: 0.026,
      bevelEnabled: false,
      curveSegments: 12,
    });
    const cassetteBackMesh = new THREE.Mesh(cassetteBackGeo, cassetteShellMat);
    cassetteBackMesh.position.set(0, 0, -0.085);
    cassetteBackMesh.castShadow = true;
    cassetteGroup.add(cassetteBackMesh);

    const cassetteCavity = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 1.18), darkAnodizedMat);
    cassetteCavity.position.set(-0.06, 0, -0.055);
    cassetteGroup.add(cassetteCavity);

    const spoolGeo = new THREE.CylinderGeometry(1, 1, 0.06, 36);
    const topSpool = new THREE.Mesh(spoolGeo, tapeOxideMat);
    topSpool.rotation.x = Math.PI / 2;
    topSpool.position.set(-0.06, 0.34, -0.01);
    cassetteGroup.add(topSpool);

    const bottomSpool = new THREE.Mesh(spoolGeo, tapeOxideMat);
    bottomSpool.rotation.x = Math.PI / 2;
    bottomSpool.position.set(-0.06, -0.34, -0.01);
    cassetteGroup.add(bottomSpool);

    const topHub = createToothedHubMesh(hubMat);
    topHub.position.set(-0.06, 0.34, 0.0);
    cassetteGroup.add(topHub);

    const bottomHub = createToothedHubMesh(hubMat);
    bottomHub.position.set(-0.06, -0.34, 0.0);
    cassetteGroup.add(bottomHub);

    const tapeRunRight = new THREE.Mesh(new THREE.BoxGeometry(0.012, 1.24, 0.05), tapeOxideMat);
    tapeRunRight.position.set(0.45, 0, -0.01);
    cassetteGroup.add(tapeRunRight);

    const cassetteFrontShape = createRoundedRectShape(1.006, 1.686, 0.04);
    cassetteFrontShape.holes.push(createRoundedRectPath(-0.06, 0, 0.454, 1.034, 0.022));
    const cassetteFrontGeo = new THREE.ExtrudeGeometry(cassetteFrontShape, {
      depth: 0.11,
      bevelEnabled: true,
      bevelThickness: 0.007,
      bevelSize: 0.007,
      bevelSegments: 2,
      curveSegments: 12,
    });
    const cassetteFrontMesh = new THREE.Mesh(cassetteFrontGeo, cassetteShellMat);
    cassetteFrontMesh.position.set(0, 0, -0.04);
    cassetteFrontMesh.castShadow = true;
    cassetteFrontMesh.receiveShadow = true;
    cassetteFrontMesh.userData.action = 'play' satisfies DeckAction;
    cassetteGroup.add(cassetteFrontMesh);

    const bridgeShape = createTrapezoidShape(1.16, 1.02, 0.18, 0.025);
    const bridgeGeo = new THREE.ExtrudeGeometry(bridgeShape, {
      depth: 0.028,
      bevelEnabled: true,
      bevelThickness: 0.005,
      bevelSize: 0.005,
      bevelSegments: 2,
    });
    const bridgeMesh = new THREE.Mesh(bridgeGeo, cassetteBridgeMat);
    bridgeMesh.rotation.z = Math.PI / 2;
    bridgeMesh.position.set(0.42, 0, 0.072);
    cassetteGroup.add(bridgeMesh);

    const guideHoleGeo = new THREE.CylinderGeometry(0.026, 0.026, 0.014, 14);
    guideHoleGeo.rotateX(Math.PI / 2);
    for (const gy of [-0.36, 0, 0.36]) {
      const gh = new THREE.Mesh(guideHoleGeo, darkAnodizedMat);
      gh.position.set(0.43, gy, 0.102);
      cassetteGroup.add(gh);
    }

    const cScrewGeo = new THREE.CylinderGeometry(0.017, 0.017, 0.01, 12);
    cScrewGeo.rotateX(Math.PI / 2);
    const cScrewCoords: [number, number][] = [
      [-0.43, 0.76],
      [0.43, 0.76],
      [-0.43, -0.76],
      [0.43, -0.76],
      [0.35, 0],
    ];
    for (const [cx, cy] of cScrewCoords) {
      const cs = new THREE.Mesh(cScrewGeo, chromeSteelMat);
      cs.position.set(cx, cy, 0.078);
      cassetteGroup.add(cs);
    }

    // Horizontal label rotated -PI/2 inside rootGroup (+PI/2) so text is upright in world space
    const labelMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.56, 0.78), labelMat);
    labelMesh.position.set(-0.08, 0, 0.082);
    labelMesh.rotation.z = -Math.PI / 2;
    labelMesh.userData.action = 'play' satisfies DeckAction;
    cassetteGroup.add(labelMesh);

    const initRadii = computeSpoolRadii(progressRef.current);
    const initTopScale = (initRadii.left / TAPE_R_MAX) * WALKMAN_SPOOL_R_MAX;
    const initBotScale = (initRadii.right / TAPE_R_MAX) * WALKMAN_SPOOL_R_MAX;
    topSpool.scale.set(initTopScale, 1, initTopScale);
    bottomSpool.scale.set(initBotScale, 1, initBotScale);

    // =========================================================================
    // 6. HINGED COBALT-BLUE ALLOY DOOR WITH BEVELED SMOKED ACRYLIC WINDOW
    //    Pivots along bottom horizontal spine (local x = -0.94 -> world y = -0.94)
    // =========================================================================
    const doorGroup = new THREE.Group();
    doorGroup.position.set(-0.94, 0, 0.215);
    rootGroup.add(doorGroup);

    const doorShape = new THREE.Shape();
    const dwMin = 0.011;
    const dwMax = 1.298;
    const hy = 1.409;
    const dr = 0.04;
    doorShape.moveTo(dwMin + dr, -hy);
    doorShape.lineTo(dwMax - dr, -hy);
    doorShape.quadraticCurveTo(dwMax, -hy, dwMax, -hy + dr);
    doorShape.lineTo(dwMax, hy - dr);
    doorShape.quadraticCurveTo(dwMax, hy, dwMax - dr, hy);
    doorShape.lineTo(dwMin + dr, hy);
    doorShape.quadraticCurveTo(dwMin, hy, dwMin, hy - dr);
    doorShape.lineTo(dwMin, -hy + dr);
    doorShape.quadraticCurveTo(dwMin, -hy, dwMin + dr, -hy);

    doorShape.holes.push(createRoundedRectPath(0.58, -0.02, 0.502, 1.362, 0.025));

    const doorShellGeo = new THREE.ExtrudeGeometry(doorShape, {
      depth: 0.052,
      bevelEnabled: true,
      bevelThickness: 0.011,
      bevelSize: 0.011,
      bevelSegments: 3,
      curveSegments: 14,
    });
    const doorShellMesh = new THREE.Mesh(doorShellGeo, cobaltBlueMat);
    doorShellMesh.position.set(0, 0, 0);
    doorShellMesh.castShadow = true;
    doorShellMesh.receiveShadow = true;
    doorShellMesh.userData.action = 'play' satisfies DeckAction;
    doorGroup.add(doorShellMesh);

    const winBezelShape = createRoundedRectShape(0.49, 1.35, 0.022);
    winBezelShape.holes.push(createRoundedRectPath(0, 0, 0.445, 1.305, 0.015));
    const winBezelGeo = new THREE.ExtrudeGeometry(winBezelShape, {
      depth: 0.024,
      bevelEnabled: true,
      bevelThickness: 0.004,
      bevelSize: 0.004,
      bevelSegments: 2,
    });
    const doorWindowTrim = new THREE.Mesh(winBezelGeo, windowTrimMat);
    doorWindowTrim.position.set(0.58, -0.02, 0.028);
    doorWindowTrim.userData.action = 'play' satisfies DeckAction;
    doorGroup.add(doorWindowTrim);

    const doorWindowPane = new THREE.Mesh(
      new THREE.BoxGeometry(0.48, 1.34, 0.02),
      smokedAcrylicMat
    );
    doorWindowPane.position.set(0.58, -0.02, 0.032);
    doorWindowPane.renderOrder = 1;
    doorWindowPane.userData.action = 'play' satisfies DeckAction;
    doorGroup.add(doorWindowPane);

    const doorWindowScaleMat = new THREE.MeshBasicMaterial({
      map: acrylicTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const doorWindowScale = new THREE.Mesh(
      new THREE.PlaneGeometry(0.432, 1.292),
      doorWindowScaleMat
    );
    doorWindowScale.position.set(0.58, -0.02, 0.044);
    doorWindowScale.renderOrder = 2;
    doorWindowScale.userData.action = 'play' satisfies DeckAction;
    doorGroup.add(doorWindowScale);

    const blueDoorDecalMat = new THREE.MeshBasicMaterial({
      map: blueDoorDecalTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const blueDoorDecal = new THREE.Mesh(
      new THREE.PlaneGeometry(1.28, 2.8),
      blueDoorDecalMat
    );
    blueDoorDecal.position.set(0.655, 0, 0.065);
    blueDoorDecal.renderOrder = 3;
    blueDoorDecal.userData.action = 'play' satisfies DeckAction;
    doorGroup.add(blueDoorDecal);

    // =========================================================================
    // 7. RAYCASTING & FIXED NON-MOVEABLE MECHANICAL CONTROLS
    // =========================================================================
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();

    const interactiveTargets: THREE.Object3D[] = [
      ...transportHitMeshes,
      ejectLatchBody,
      ejectLatchRib,
      hotLineBtn,
      doorWindowScale,
      doorWindowPane,
      doorWindowTrim,
      doorShellMesh,
      blueDoorDecal,
      cassetteFrontMesh,
      labelMesh,
    ];

    const raycastTargets: THREE.Object3D[] = [
      ...interactiveTargets,
      blueBackMesh,
      blueShellMesh,
      silverFasciaMesh,
      silverRightMesh,
      micGrilleMesh,
    ];

    type ControlId = 'ff' | 'rew' | 'play' | 'eject' | 'hotline';
    let hoveredKeyIndex: number | null = null;
    let hoveredControlId: ControlId | null = null;

    const keyHoverAmounts = [0, 0, 0];
    const keyRecoilPos = [0, 0, 0];
    const keyRecoilVel = [0, 0, 0];

    let ejectRecoilPos = 0;
    let ejectRecoilVel = 0;
    let hotLineRecoilPos = 0;
    let hotLineRecoilVel = 0;

    const triggerKeyRecoil = (index: number) => {
      if (index < 0 || index > 2) return;
      keyRecoilPos[index] = Math.max(keyRecoilPos[index], 0.016);
      keyRecoilVel[index] = 0.28;
    };

    const pickDeckTarget = (
      clientX: number,
      clientY: number,
      rect: DOMRect
    ): { action?: DeckAction; controlId?: ControlId; keyIndex: number | null } | null => {
      if (
        clientX < rect.left ||
        clientX > rect.right ||
        clientY < rect.top ||
        clientY > rect.bottom
      ) {
        return null;
      }
      pointerNdc.x = ((clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1;

      raycaster.setFromCamera(pointerNdc, camera);
      const intersects = raycaster.intersectObjects(raycastTargets, false);
      if (intersects.length === 0) return null;

      const hit = intersects[0].object;
      const action = hit.userData?.action as DeckAction | undefined;
      const controlId = hit.userData?.controlId as ControlId | undefined;
      if (!action && !controlId) return null;
      const keyIndex =
        typeof hit.userData?.keyIndex === 'number' ? hit.userData.keyIndex : null;
      return { action, controlId, keyIndex };
    };

    const invokeDeckAction = (picked: {
      action?: DeckAction;
      controlId?: ControlId;
      keyIndex: number | null;
    }) => {
      if (picked.controlId === 'hotline') {
        hotLineRecoilPos = 0.022;
        hotLineRecoilVel = 0.34;
        return;
      }
      if (picked.action === 'next') {
        triggerKeyRecoil(0);
        onNextTapeRef.current?.();
      } else if (picked.action === 'prev') {
        triggerKeyRecoil(1);
        onPrevTapeRef.current?.();
      } else if (picked.action === 'play') {
        triggerKeyRecoil(picked.keyIndex ?? 2);
        onTogglePlayRef.current?.();
      } else if (picked.action === 'eject') {
        ejectRecoilPos = 0.025;
        ejectRecoilVel = 0.32;
        onEjectRef.current?.();
      }
    };

    let pointerDownPos: { x: number; y: number } | null = null;
    let pointerTravel = 0;
    let lastPointerPos = { x: 0, y: 0 };

    // Always-active 5-Phase Mechanical Cassette-Swap Choreography State
    type SwapPhase = 'idle' | 'opening' | 'discarding' | 'pause' | 'mounting' | 'closing';
    let swapPhase: SwapPhase = 'idle';
    let phaseTime = 0;
    let prevIsEjecting = isEjectingRef.current;

    let doorOpen = 0;
    let ejectLatchEngage = 0;
    let reelSpinSpeed = 0;
    let playLatchAmount = 0;
    let ledGlow = 0;

    const applyCassetteDesign = (nextTape: TapeTrack) => {
      const nextDesign = getCassetteDesign(nextTape);
      cassetteShellMat.color.setHex(nextDesign.shellHex);
      cassetteShellMat.metalness = nextDesign.shellMetalness;
      cassetteShellMat.roughness = nextDesign.shellRoughness;
      cassetteShellMat.clearcoat = nextDesign.shellClearcoat;
      cassetteShellMat.clearcoatRoughness = nextDesign.shellClearcoatRoughness;
      cassetteShellMat.envMapIntensity = nextDesign.shellEnvMapIntensity;
      cassetteShellMat.bumpMap = nextDesign.useMetallicBump ? silverBumpMap : null;
      cassetteShellMat.bumpScale = nextDesign.shellBumpScale;
      cassetteShellMat.needsUpdate = true;

      cassetteBridgeMat.color.setHex(nextDesign.bridgeHex);
      cassetteBridgeMat.metalness = nextDesign.bridgeMetalness;
      cassetteBridgeMat.roughness = nextDesign.bridgeRoughness;
      cassetteBridgeMat.envMapIntensity = nextDesign.bridgeEnvMapIntensity;
      cassetteBridgeMat.needsUpdate = true;

      hubMat.color.setHex(nextDesign.hubHex);
      hubMat.needsUpdate = true;

      const nextTex = createCassetteLabelTexture(nextTape, maxAnisotropy);
      const prevTex = activeLabelTex;
      activeLabelTex = nextTex;
      labelMat.map = nextTex;
      labelMat.needsUpdate = true;
      prevTex.dispose();
      renderedTapeId = nextTape.id;
    };

    const handlePointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
      lastPointerPos = { x: e.clientX, y: e.clientY };
      pointerTravel = 0;
      if (renderer) {
        const rect = renderer.domElement.getBoundingClientRect();
        const picked = pickDeckTarget(e.clientX, e.clientY, rect);
        renderer.domElement.style.cursor = picked ? 'pointer' : 'default';
      }
      needsRenderRef.current = true;
      startLoop();
    };

    const handlePointerMove = (e: PointerEvent) => {
      const rect = renderer?.domElement.getBoundingClientRect();
      if (!rect || !renderer) return;

      if (pointerDownPos) {
        const dx = e.clientX - lastPointerPos.x;
        const dy = e.clientY - lastPointerPos.y;
        pointerTravel += Math.hypot(dx, dy);
        lastPointerPos = { x: e.clientX, y: e.clientY };
      } else if (e.target !== renderer.domElement) {
        if (hoveredKeyIndex !== null || hoveredControlId !== null) {
          hoveredKeyIndex = null;
          hoveredControlId = null;
          renderer.domElement.style.cursor = 'default';
          needsRenderRef.current = true;
          startLoop();
        }
        return;
      }

      const picked = pickDeckTarget(e.clientX, e.clientY, rect);
      const nextKeyIndex = picked?.keyIndex ?? null;
      const nextControlId = picked?.controlId ?? null;
      const nextCursor = picked ? 'pointer' : 'default';
      if (renderer.domElement.style.cursor !== nextCursor) {
        renderer.domElement.style.cursor = nextCursor;
      }
      if (nextKeyIndex !== hoveredKeyIndex || nextControlId !== hoveredControlId) {
        hoveredKeyIndex = nextKeyIndex;
        hoveredControlId = nextControlId;
        needsRenderRef.current = true;
        startLoop();
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (!pointerDownPos) return;
      const startPos = pointerDownPos;
      pointerDownPos = null;

      const rect = renderer?.domElement.getBoundingClientRect();
      const dist = Math.hypot(e.clientX - startPos.x, e.clientY - startPos.y);
      const picked = rect ? pickDeckTarget(e.clientX, e.clientY, rect) : null;

      if (renderer) {
        renderer.domElement.style.cursor = picked ? 'pointer' : 'default';
      }

      if (dist < 6 && pointerTravel < 8 && picked) {
        invokeDeckAction(picked);
      }
      needsRenderRef.current = true;
      startLoop();
    };

    const handlePointerLeave = () => {
      const hadHover = hoveredKeyIndex !== null || hoveredControlId !== null;
      hoveredKeyIndex = null;
      hoveredControlId = null;
      if (renderer) {
        renderer.domElement.style.cursor = 'default';
      }
      if (hadHover) {
        needsRenderRef.current = true;
        startLoop();
      }
    };

    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', handlePointerUp);
    renderer.domElement.addEventListener('pointerleave', handlePointerLeave);

    let rafId: number | null = null;
    let lastTime = performance.now();

    const stepSimulation = (dt: number): boolean => {
      const ejecting = isEjectingRef.current;
      const ejectRisingEdge = ejecting && !prevIsEjecting;
      prevIsEjecting = ejecting;

      const latestTape = targetTapeRef.current;
      const tapeChanged = latestTape.id !== renderedTapeId;
      const isSwapping = swapPhase !== 'idle';
      const playing = isPlayingRef.current && !ejecting && !isSwapping;
      let geometryMoved = false;

      if (swapPhase === 'idle' && (tapeChanged || ejectRisingEdge)) {
        swapPhase = 'opening';
        phaseTime = 0;
      } else if (swapPhase === 'closing' && tapeChanged) {
        swapPhase = 'opening';
        phaseTime = (1 - doorOpen) * PHASE_OPEN_DUR;
      }

      if (swapPhase === 'opening') {
        phaseTime += dt;
        const t = clamp(phaseTime / PHASE_OPEN_DUR, 0, 1);
        const eased = easeOutCubic(t);
        doorOpen = eased;
        ejectLatchEngage = eased;
        cassetteGroup.visible = true;
        cassetteGroup.position.set(CASSETTE_BASE_X, CASSETTE_BASE_Y, CASSETTE_BASE_Z);
        cassetteGroup.rotation.set(0, 0, 0);
        if (t >= 1) {
          swapPhase = 'discarding';
          phaseTime = 0;
        }
      } else if (swapPhase === 'discarding') {
        phaseTime += dt;
        const t = clamp(phaseTime / PHASE_DISCARD_DUR, 0, 1);
        doorOpen = 1;
        ejectLatchEngage = 1;
        cassetteGroup.visible = true;

        // Clear bay along +Z first, then slide upward (+Y world = +X local) off-frame
        const zSplit = 0.28;
        if (t <= zSplit) {
          const zt = easeOutCubic(t / zSplit);
          cassetteGroup.position.set(
            CASSETTE_BASE_X,
            CASSETTE_BASE_Y,
            CASSETTE_BASE_Z + (CASSETTE_CLEAR_Z - CASSETTE_BASE_Z) * zt
          );
          cassetteGroup.rotation.y = -zt * 0.08;
        } else {
          const yt = easeInCubic((t - zSplit) / (1 - zSplit));
          cassetteGroup.position.set(
            CASSETTE_BASE_X + offscreenLocalDx * yt,
            CASSETTE_BASE_Y,
            CASSETTE_CLEAR_Z
          );
          cassetteGroup.rotation.y = -(0.08 + yt * 0.14);
        }

        if (t >= 1) {
          swapPhase = 'pause';
          phaseTime = 0;
          cassetteGroup.visible = false;
        }
      } else if (swapPhase === 'pause') {
        // Phase 3: Exact 0.5s (500ms) pause with bay empty & door open
        phaseTime += dt;
        doorOpen = 1;
        ejectLatchEngage = 1;
        cassetteGroup.visible = false;

        if (phaseTime >= PHASE_PAUSE_DUR) {
          applyCassetteDesign(targetTapeRef.current);
          swapPhase = 'mounting';
          phaseTime = 0;
          cassetteGroup.visible = true;
          cassetteGroup.position.set(
            CASSETTE_BASE_X + offscreenLocalDx,
            CASSETTE_BASE_Y,
            CASSETTE_CLEAR_Z
          );
          cassetteGroup.rotation.y = -0.22;
        }
      } else if (swapPhase === 'mounting') {
        // Phase 4: Slide new cassette in from same top off-screen direction & seat onto hubs
        phaseTime += dt;
        const t = clamp(phaseTime / PHASE_MOUNT_DUR, 0, 1);
        doorOpen = 1;
        ejectLatchEngage = 1;
        cassetteGroup.visible = true;

        const ySplit = 0.72;
        if (t <= ySplit) {
          const yt = easeOutCubic(t / ySplit);
          cassetteGroup.position.set(
            CASSETTE_BASE_X + offscreenLocalDx * (1 - yt),
            CASSETTE_BASE_Y,
            CASSETTE_CLEAR_Z
          );
          cassetteGroup.rotation.y = -(0.22 * (1 - yt) + 0.08 * yt);
        } else {
          const zt = easeInOutCubic((t - ySplit) / (1 - ySplit));
          cassetteGroup.position.set(
            CASSETTE_BASE_X,
            CASSETTE_BASE_Y,
            CASSETTE_CLEAR_Z + (CASSETTE_BASE_Z - CASSETTE_CLEAR_Z) * zt
          );
          cassetteGroup.rotation.y = -0.08 * (1 - zt);
        }

        if (t >= 1) {
          cassetteGroup.position.set(CASSETTE_BASE_X, CASSETTE_BASE_Y, CASSETTE_BASE_Z);
          cassetteGroup.rotation.set(0, 0, 0);
          onTapeInsertedRef.current?.();
          swapPhase = 'closing';
          phaseTime = 0;
        }
      } else if (swapPhase === 'closing') {
        // Phase 5: Close blue alloy door cleanly & release STOP/EJECT latch, then fire callbacks
        phaseTime += dt;
        const t = clamp(phaseTime / PHASE_CLOSE_DUR, 0, 1);
        const eased = easeInOutCubic(t);
        doorOpen = 1 - eased;
        ejectLatchEngage = 1 - eased;
        cassetteGroup.visible = true;
        cassetteGroup.position.set(CASSETTE_BASE_X, CASSETTE_BASE_Y, CASSETTE_BASE_Z);
        cassetteGroup.rotation.set(0, 0, 0);

        if (t >= 1) {
          doorOpen = 0;
          ejectLatchEngage = 0;
          swapPhase = 'idle';
          phaseTime = 0;
          onDoorClosedRef.current?.();
          onSwapCompleteRef.current?.();
        }
      } else {
        doorOpen = 0;
        ejectLatchEngage = 0;
        cassetteGroup.visible = true;
        cassetteGroup.position.set(CASSETTE_BASE_X, CASSETTE_BASE_Y, CASSETTE_BASE_Z);
        cassetteGroup.rotation.set(0, 0, 0);
      }

      doorGroup.rotation.y = -doorOpen * 1.42;

      const targetSpin = playing ? 1.85 : 0;
      reelSpinSpeed += (targetSpin - reelSpinSpeed) * Math.min(1, dt * 8);
      if (!playing && reelSpinSpeed <= 0.002) {
        reelSpinSpeed = 0;
      }
      const currentRadii = computeSpoolRadii(progressRef.current);
      if (reelSpinSpeed > 0.002) {
        topHub.rotation.z -= reelSpinSpeed * dt * (0.3 / currentRadii.left);
        bottomHub.rotation.z -= reelSpinSpeed * dt * (0.3 / currentRadii.right);
      }

      const topScale = (currentRadii.left / TAPE_R_MAX) * WALKMAN_SPOOL_R_MAX;
      const botScale = (currentRadii.right / TAPE_R_MAX) * WALKMAN_SPOOL_R_MAX;
      topSpool.scale.set(topScale, 1, topScale);
      bottomSpool.scale.set(botScale, 1, botScale);

      const targetLedFactor = playing ? 1 : 0;
      ledGlow += (targetLedFactor - ledGlow) * Math.min(1, dt * 10);
      if (Math.abs(ledGlow - targetLedFactor) < 0.002) {
        ledGlow = targetLedFactor;
      }
      operationLedMat.emissiveIntensity = 0.06 + ledGlow * 2.1;
      ledHaloMat.opacity = ledGlow * 0.88;
      const haloScale = 0.16 + ledGlow * 0.11;
      ledHaloSprite.scale.set(haloScale, haloScale, 1);
      ledPointLight.intensity = ledGlow * 0.65;

      const targetPlayLatch = playing ? 1 : 0;
      playLatchAmount += (targetPlayLatch - playLatchAmount) * Math.min(1, dt * 14);
      if (Math.abs(playLatchAmount - targetPlayLatch) < 0.002) {
        playLatchAmount = targetPlayLatch;
      } else {
        geometryMoved = true;
      }

      const springK = 260;
      const springDamp = 22;
      let anyHoverSettling = false;
      for (let i = 0; i < 3; i++) {
        const targetHover = hoveredKeyIndex === i ? 1 : 0;
        keyHoverAmounts[i] += (targetHover - keyHoverAmounts[i]) * Math.min(1, dt * 16);
        if (Math.abs(keyHoverAmounts[i] - targetHover) < 0.002) {
          keyHoverAmounts[i] = targetHover;
        } else {
          anyHoverSettling = true;
        }

        const force = -springK * keyRecoilPos[i] - springDamp * keyRecoilVel[i];
        keyRecoilVel[i] += force * dt;
        keyRecoilPos[i] += keyRecoilVel[i] * dt;
        if (Math.abs(keyRecoilPos[i]) < 0.0002 && Math.abs(keyRecoilVel[i]) < 0.0002) {
          keyRecoilPos[i] = 0;
          keyRecoilVel[i] = 0;
        } else {
          geometryMoved = true;
        }

        const latchOffset = i === 2 ? playLatchAmount * 0.028 : 0;
        const hoverOffset = keyHoverAmounts[i] * 0.01;
        const recoilOffset = clamp(keyRecoilPos[i], -0.008, 0.036);
        transportKeyGroups[i].position.x =
          KEY_REST_X - latchOffset - hoverOffset - recoilOffset;
      }

      const eForce = -springK * ejectRecoilPos - springDamp * ejectRecoilVel;
      ejectRecoilVel += eForce * dt;
      ejectRecoilPos += ejectRecoilVel * dt;
      if (Math.abs(ejectRecoilPos) < 0.0002 && Math.abs(ejectRecoilVel) < 0.0002) {
        ejectRecoilPos = 0;
        ejectRecoilVel = 0;
      } else {
        geometryMoved = true;
      }
      const ejectHover = hoveredControlId === 'eject' ? 0.008 : 0;
      ejectLatchGroup.position.y =
        EJECT_REST_Y - ejectLatchEngage * 0.14 - clamp(ejectRecoilPos, -0.01, 0.04);
      ejectLatchGroup.position.x = EJECT_REST_X - ejectHover - ejectLatchEngage * 0.014;

      const hForce = -springK * hotLineRecoilPos - springDamp * hotLineRecoilVel;
      hotLineRecoilVel += hForce * dt;
      hotLineRecoilPos += hotLineRecoilVel * dt;
      if (Math.abs(hotLineRecoilPos) < 0.0002 && Math.abs(hotLineRecoilVel) < 0.0002) {
        hotLineRecoilPos = 0;
        hotLineRecoilVel = 0;
      } else {
        geometryMoved = true;
      }
      const hotHover = hoveredControlId === 'hotline' ? 0.008 : 0;
      hotLineBtn.position.y =
        HOT_LINE_REST_Y - hotHover - clamp(hotLineRecoilPos, -0.008, 0.036);

      // Strictly fixed 90° CCW horizontal Walkman pose laying flat on the matte white table
      rootGroup.position.set(0, BASE_ROOT_Y, 0);
      rootGroup.rotation.set(0, 0, Math.PI / 2);

      const keysSettling =
        anyHoverSettling ||
        keyRecoilPos.some((p, i) => p !== 0 || keyRecoilVel[i] !== 0) ||
        ejectRecoilPos !== 0 ||
        ejectRecoilVel !== 0 ||
        hotLineRecoilPos !== 0 ||
        hotLineRecoilVel !== 0;

      if (renderer && (swapPhase !== 'idle' || geometryMoved || needsRenderRef.current)) {
        renderer.shadowMap.needsUpdate = true;
      }

      return (
        playing ||
        swapPhase !== 'idle' ||
        reelSpinSpeed > 0.002 ||
        Math.abs(ledGlow - targetLedFactor) > 0.005 ||
        Math.abs(playLatchAmount - targetPlayLatch) > 0.005 ||
        keysSettling
      );
    };

    const isContainerVisible = () =>
      container.clientWidth >= 2 && container.clientHeight >= 2;

    const renderFrame = (now: number) => {
      if (document.hidden || !isContainerVisible()) {
        rafId = null;
        return;
      }

      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const shouldContinue = stepSimulation(dt);
      renderer?.render(scene, camera);
      const pendingRender = needsRenderRef.current;
      needsRenderRef.current = false;

      if (!document.hidden && isContainerVisible() && (shouldContinue || pendingRender)) {
        rafId = window.requestAnimationFrame(renderFrame);
      } else {
        rafId = null;
      }
    };

    const startLoop = () => {
      if (rafId !== null || document.hidden || !isContainerVisible()) return;
      lastTime = performance.now();
      rafId = window.requestAnimationFrame(renderFrame);
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    triggerRenderRef.current = startLoop;

    // Initial render (demand-driven loop parks automatically when idle)
    const initialActive = stepSimulation(0.016);
    if (isContainerVisible()) {
      renderer.render(scene, camera);
      if (initialActive) {
        startLoop();
      }
    }

    // ResizeObserver for full-viewport canvas & hidden/visible page caching
    const syncViewportSize = () => {
      if (!renderer) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w < 2 || h < 2) {
        stopLoop();
        return;
      }
      const nextDpr = Math.min(window.devicePixelRatio || 1, 1.5);
      renderer.setPixelRatio(nextDpr);
      renderer.setSize(w, h);
      updateCameraFrustum(w, h);
      renderer.shadowMap.needsUpdate = true;
      needsRenderRef.current = true;
      const shouldContinue = stepSimulation(0.016);
      renderer.render(scene, camera);
      needsRenderRef.current = false;
      if (shouldContinue) {
        startLoop();
      }
    };

    const resizeObserver = new ResizeObserver((entries) => {
      const containerEntry = entries.find((entry) => entry.target === container);
      if (
        containerEntry &&
        (containerEntry.contentRect.width < 2 || containerEntry.contentRect.height < 2)
      ) {
        stopLoop();
        return;
      }
      syncViewportSize();
    });
    resizeObserver.observe(container);
    if (container.parentElement) {
      resizeObserver.observe(container.parentElement);
    }
    const mountAlignRafId = window.requestAnimationFrame(syncViewportSize);
    const mountAlignTimerId = window.setTimeout(syncViewportSize, 80);
    window.addEventListener('resize', syncViewportSize, { passive: true });

    const handleVisibility = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        needsRenderRef.current = true;
        startLoop();
      }
    };

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      stopLoop();
      setWebglUnavailable(true);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);

    return () => {
      triggerRenderRef.current = null;
      window.cancelAnimationFrame(mountAlignRafId);
      window.clearTimeout(mountAlignTimerId);
      window.removeEventListener('resize', syncViewportSize);
      stopLoop();
      resizeObserver.disconnect();
      document.removeEventListener('visibilitychange', handleVisibility);
      renderer?.domElement.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      renderer?.domElement.removeEventListener('pointerleave', handlePointerLeave);
      renderer?.domElement.removeEventListener('webglcontextlost', handleContextLost);

      // Clean GPU resource disposal
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material.dispose();
          }
        } else if (obj instanceof THREE.Sprite) {
          obj.material.dispose();
        }
      });

      softboxLight.dispose();
      ledPointLight.dispose();
      keyLight.dispose();
      fillLight.dispose();
      rimLight.dispose();
      hemiLight.dispose();

      activeLabelTex.dispose();
      silverMap.dispose();
      silverRoughMap.dispose();
      silverBumpMap.dispose();
      blueMap.dispose();
      blueRoughMap.dispose();
      blueBumpMap.dispose();
      knurlMap.dispose();
      knurlBumpMap.dispose();
      darkKnurlMap.dispose();
      darkKnurlBumpMap.dispose();
      contactShadowTex.dispose();
      blueDoorDecalTex.dispose();
      topPanelDecalTex.dispose();
      silverFrontDecalTex.dispose();
      rightSideDecalTex.dispose();
      micGrilleTex.dispose();
      acrylicTex.dispose();
      ledHaloTex.dispose();
      envRT.dispose();

      renderer?.dispose();
      if (renderer?.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      onTogglePlayRef.current?.();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onPrevTapeRef.current?.();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      onNextTapeRef.current?.();
    } else if (e.key === 'e' || e.key === 'E') {
      e.preventDefault();
      onEjectRef.current?.();
    }
  };

  if (webglUnavailable) {
    const radii = computeSpoolRadii(progress);
    const leftScale = radii.left / TAPE_R_MAX;
    const rightScale = radii.right / TAPE_R_MAX;
    const fallbackDesign = getCassetteDesign(tape);
    const isBronze = fallbackDesign.variant === 'bronze-metallic';
    const isCharcoal = fallbackDesign.variant === 'charcoal-cobalt';

    return (
      <div
        className={`cassette-deck-fallback ${isEjecting ? 'is-ejecting' : ''} ${
          isPlaying ? 'is-playing' : ''
        } ${className}`}
        role="img"
        tabIndex={0}
        onKeyDown={handleKeyDown}
        aria-label={`Sony Walkman TPS-L2 playing Tape ${tape.number}: ${tape.title}`}
      >
        <div className="cassette-fallback-chassis">
          <div className="cassette-fallback-faceplate">
            <div className="cassette-fallback-bay">
              <div
                className="cassette-fallback-cassette"
                key={tape.id}
                style={
                  isBronze
                    ? {
                        background: 'linear-gradient(155deg, #7e5032 0%, #5b3821 55%, #462a18 100%)',
                        borderColor: 'rgba(201, 150, 82, 0.55)',
                      }
                    : isCharcoal
                      ? {
                          background: 'linear-gradient(180deg, #2a2e36 0%, #1e2127 100%)',
                          borderColor: 'rgba(78, 161, 135, 0.45)',
                        }
                      : undefined
                }
              >
                <div
                  className="cassette-fallback-label"
                  style={
                    isBronze
                      ? {
                          background: '#f1e7d6',
                          borderTop: '4px solid #3a2214',
                          borderBottom: '3px solid #c99652',
                        }
                      : isCharcoal
                        ? {
                            background: '#e7eceb',
                            borderTop: '4px solid #193763',
                            borderBottom: '3px solid #4ea187',
                          }
                        : {
                            borderTop: '4px solid #c95c37',
                            borderBottom: '3px solid #df9b49',
                          }
                  }
                >
                  <div className="cassette-fallback-label-top">
                    <span className="cassette-fallback-side">SIDE A</span>
                    <span>
                      TAPE {tape.number} · {tape.duration}
                    </span>
                  </div>
                  <div className="cassette-fallback-title">{tape.title}</div>
                  <div className="cassette-fallback-subtitle">{tape.subtitle}</div>
                </div>
                <div className="cassette-fallback-window">
                  <div className="cassette-fallback-reel-wrap">
                    <div
                      className="cassette-fallback-spool"
                      style={{ transform: `scale(${leftScale.toFixed(3)})` }}
                    />
                    <div className="cassette-fallback-hub" />
                  </div>
                  <div className="cassette-fallback-reel-wrap">
                    <div
                      className="cassette-fallback-spool"
                      style={{ transform: `scale(${rightScale.toFixed(3)})` }}
                    />
                    <div className="cassette-fallback-hub" />
                  </div>
                </div>
              </div>
              <div className="cassette-fallback-acrylic" aria-hidden="true" />
            </div>
            <div className="cassette-fallback-deck-footer">
              <span>SONY WALKMAN TPS-L2 · STEREO CASSETTE</span>
              <span className={`cassette-fallback-led ${isPlaying && !isEjecting ? 'is-on' : ''}`} />
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={`cassette-deck-canvas-wrap ${className}`}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onTouchStart={(e) => e.stopPropagation()}
      aria-label={`Interactive 3D Sony Walkman TPS-L2 loaded with Tape ${tape.number}: ${tape.title}. Press Space or tap window to ${
        isPlaying ? 'pause' : 'play'
      }, or press E to eject.`}
      role="img"
    />
  );
}
