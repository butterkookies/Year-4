import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { audioEngine } from '../../audio/audioEngine';
import {
  createMagazineSheets,
  MAGAZINE_SHEET_COUNT,
  MAGAZINE_TOTAL_PAGES,
  type MagazineFaceSpec,
  type MagazineSheetSpec,
} from '../../data/magazineBook';
import {
  createLeatherBookMaterials,
  type LeatherBookMaterials,
} from '../../utils/leatherMaterial';
import {
  createMagazinePageComposer,
  type MagazinePageComposer,
} from '../../utils/magazinePageComposer';
import { addStudioSoftbox } from './studioHelpers';

// Exact A4 Landscape proportions (297.1 x 210.1 mm -> 1.41435:1)
const PAGE_W = 2.546;
const PAGE_H = 1.8;
const PAGE_CORNER_R = 0.044;

const COVER_W = 2.645;
const COVER_H = 1.87;
const COVER_THICKNESS = 0.038;
const COVER_CORNER_R = 0.062;

// Optimized mesh subdivisions: crisp curvature with minimal vertex cost
const TURN_SEG_X = 32;
const TURN_SEG_Y = 14;
const FAN_SEG_X = 18;
const FAN_SEG_Y = 8;

const POOL_SIZE = 3;
const SPINE_HALF_GAP = 0.024;
const PER_SHEET_THICKNESS = 0.0075;
const FAN_BINDS_PER_FRAME = 4;
const HOVER_THROTTLE_MS = 28;

interface SpringChannel {
  value: number;
  velocity: number;
  target: number;
  dir: 1 | -1;
  grabV: number;
  activeOrder: number;
}

interface RoundedPageGrid {
  geometry: THREE.BufferGeometry;
  baseX: Float32Array;
  baseY: Float32Array;
  baseU: Float32Array;
  segX: number;
  segY: number;
}

interface TurningSlot {
  frontMesh: THREE.Mesh;
  backMesh: THREE.Mesh;
  frontMat: THREE.MeshStandardMaterial;
  backMat: THREE.MeshStandardMaterial;
  grid: RoundedPageGrid;
  assignedSheetIndex: number;
  lastTextureKey: string;
  lastDeformP: number;
  lastDeformDir: 1 | -1;
  lastDeformGrabV: number;
}

interface FanSlot {
  frontMesh: THREE.Mesh;
  backMesh: THREE.Mesh;
  frontMat: THREE.MeshStandardMaterial;
  backMat: THREE.MeshStandardMaterial;
  grid: RoundedPageGrid;
  texturesBound: boolean;
  lastDeformP: number;
  lastPluck: number;
}

interface ScalarSpring {
  value: number;
  velocity: number;
  target: number;
}

type HitRole = 'closed-front' | 'closed-back' | 'left-side' | 'right-side';

interface DragState {
  pointerId: number;
  startX: number;
  lastX: number;
  lastTime: number;
  velocity: number;
  moved: boolean;
  hitRole: HitRole;
  grabV: number;
  activeKind: 'front' | 'back' | 'sheet' | null;
  activeDir: 1 | -1;
  activeSheetIndex: number;
}

interface FanDragState {
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  moved: boolean;
  hitSheetIndex: number;
}

export interface LandscapeJournalJumpRequest {
  step: number;
  nonce: number;
}

export interface LandscapeJournal3DProps {
  onAnnounce?: (message: string) => void;
  mode?: 'turn' | 'fan';
  onModeChange?: (mode: 'turn' | 'fan') => void;
  onBookStepChange?: (step: number, totalSteps: number) => void;
  closeRequestNonce?: number;
  jumpRequest?: LandscapeJournalJumpRequest | null;
  isPaused?: boolean;
  onActiveSpreadChange?: (leftPageNumber: number | null, rightPageNumber: number | null) => void;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function restingArchZ(u: number): number {
  return 0.014 * Math.sin(Math.PI * Math.pow(clamp01(u), 0.55)) * (1 - 0.65 * clamp01(u));
}

function createRightRoundedShape(width: number, height: number, radius: number): THREE.Shape {
  const halfH = height * 0.5;
  const r = Math.min(radius, width * 0.45, halfH * 0.45);
  const shape = new THREE.Shape();
  shape.moveTo(0, -halfH);
  shape.lineTo(width - r, -halfH);
  shape.absarc(width - r, -halfH + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(width, halfH - r);
  shape.absarc(width - r, halfH - r, r, 0, Math.PI / 2, false);
  shape.lineTo(0, halfH);
  shape.closePath();
  return shape;
}

function createLeftRoundedShape(width: number, height: number, radius: number): THREE.Shape {
  const halfH = height * 0.5;
  const r = Math.min(radius, width * 0.45, halfH * 0.45);
  const shape = new THREE.Shape();
  shape.moveTo(0, halfH);
  shape.lineTo(-width + r, halfH);
  shape.absarc(-width + r, halfH - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-width, -halfH + r);
  shape.absarc(-width + r, -halfH + r, r, Math.PI, Math.PI * 1.5, false);
  shape.lineTo(0, -halfH);
  shape.closePath();
  return shape;
}

function buildCoverBoardGeometry(outerIsPlusZ: boolean): THREE.BufferGeometry {
  const bevelT = 0.004;
  const bevelS = 0.003;
  const shape = createRightRoundedShape(COVER_W, COVER_H, COVER_CORNER_R);
  const raw = new THREE.ExtrudeGeometry(shape, {
    depth: COVER_THICKNESS - bevelT * 2,
    bevelEnabled: true,
    bevelThickness: bevelT,
    bevelSize: bevelS,
    bevelSegments: 2,
    curveSegments: 24,
  });

  raw.translate(0, 0, bevelT);
  const nonIndexed = raw.index ? raw.toNonIndexed() : raw;
  if (nonIndexed !== raw) {
    raw.dispose();
  }

  const posAttr = nonIndexed.getAttribute('position');
  const normAttr = nonIndexed.getAttribute('normal');
  const vertCount = posAttr.count;

  for (let i = 0; i < vertCount; i++) {
    if (posAttr.getX(i) < 0) {
      posAttr.setX(i, 0);
    }
  }

  const outerBucket: number[] = [];
  const innerBucket: number[] = [];
  const edgeBucket: number[] = [];

  for (let i = 0; i < vertCount; i += 3) {
    const nz = (normAttr.getZ(i) + normAttr.getZ(i + 1) + normAttr.getZ(i + 2)) / 3;
    if (nz > 0.9) {
      if (outerIsPlusZ) outerBucket.push(i);
      else innerBucket.push(i);
    } else if (nz < -0.9) {
      if (outerIsPlusZ) innerBucket.push(i);
      else outerBucket.push(i);
    } else {
      edgeBucket.push(i);
    }
  }

  const newPos = new Float32Array(vertCount * 3);
  const newNorm = new Float32Array(vertCount * 3);
  const newUv = new Float32Array(vertCount * 2);

  let writeVert = 0;
  const writeBucket = (bucket: number[], isCap: boolean) => {
    const start = writeVert;
    for (const triIdx of bucket) {
      for (let k = 0; k < 3; k++) {
        const src = triIdx + k;
        const x = posAttr.getX(src);
        const y = posAttr.getY(src);
        const z = posAttr.getZ(src);
        newPos[writeVert * 3] = x;
        newPos[writeVert * 3 + 1] = y;
        newPos[writeVert * 3 + 2] = z;

        newNorm[writeVert * 3] = normAttr.getX(src);
        newNorm[writeVert * 3 + 1] = normAttr.getY(src);
        newNorm[writeVert * 3 + 2] = normAttr.getZ(src);

        if (isCap) {
          newUv[writeVert * 2] = clamp01(x / COVER_W);
          newUv[writeVert * 2 + 1] = clamp01((y + COVER_H * 0.5) / COVER_H);
        } else {
          newUv[writeVert * 2] = (x + y) * 0.45;
          newUv[writeVert * 2 + 1] = z / COVER_THICKNESS;
        }
        writeVert++;
      }
    }
    return { start, count: writeVert - start };
  };

  const gOuter = writeBucket(outerBucket, true);
  const gInner = writeBucket(innerBucket, true);
  const gEdge = writeBucket(edgeBucket, false);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(newPos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(newNorm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(newUv, 2));
  geo.addGroup(gOuter.start, gOuter.count, 0);
  geo.addGroup(gInner.start, gInner.count, 1);
  geo.addGroup(gEdge.start, gEdge.count, 2);

  nonIndexed.dispose();
  return geo;
}

function buildPageBlockGeometry(side: 'left' | 'right'): THREE.BufferGeometry {
  const shape =
    side === 'right'
      ? createRightRoundedShape(PAGE_W, PAGE_H, PAGE_CORNER_R)
      : createLeftRoundedShape(PAGE_W, PAGE_H, PAGE_CORNER_R);
  const raw = new THREE.ExtrudeGeometry(shape, {
    depth: 1,
    bevelEnabled: false,
    curveSegments: 20,
  });

  const nonIndexed = raw.index ? raw.toNonIndexed() : raw;
  if (nonIndexed !== raw) {
    raw.dispose();
  }

  const posAttr = nonIndexed.getAttribute('position');
  const normAttr = nonIndexed.getAttribute('normal');
  const vertCount = posAttr.count;

  const capBucket: number[] = [];
  const edgeBucket: number[] = [];
  for (let i = 0; i < vertCount; i += 3) {
    const nz = (normAttr.getZ(i) + normAttr.getZ(i + 1) + normAttr.getZ(i + 2)) / 3;
    if (Math.abs(nz) > 0.9) capBucket.push(i);
    else edgeBucket.push(i);
  }

  const newPos = new Float32Array(vertCount * 3);
  const newNorm = new Float32Array(vertCount * 3);
  const newUv = new Float32Array(vertCount * 2);

  let writeVert = 0;
  const writeBucket = (bucket: number[], isCap: boolean) => {
    const start = writeVert;
    for (const triIdx of bucket) {
      for (let k = 0; k < 3; k++) {
        const src = triIdx + k;
        const x = posAttr.getX(src);
        const y = posAttr.getY(src);
        const z = posAttr.getZ(src);
        newPos[writeVert * 3] = x;
        newPos[writeVert * 3 + 1] = y;
        newPos[writeVert * 3 + 2] = z;

        newNorm[writeVert * 3] = normAttr.getX(src);
        newNorm[writeVert * 3 + 1] = normAttr.getY(src);
        newNorm[writeVert * 3 + 2] = normAttr.getZ(src);

        if (isCap) {
          newUv[writeVert * 2] =
            side === 'right' ? clamp01(x / PAGE_W) : clamp01((x + PAGE_W) / PAGE_W);
          newUv[writeVert * 2 + 1] = clamp01((y + PAGE_H * 0.5) / PAGE_H);
        } else {
          newUv[writeVert * 2] = (x + y) * 0.55;
          newUv[writeVert * 2 + 1] = z * 0.42;
        }
        writeVert++;
      }
    }
    return { start, count: writeVert - start };
  };

  const gCap = writeBucket(capBucket, true);
  const gEdge = writeBucket(edgeBucket, false);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(newPos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(newNorm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(newUv, 2));
  geo.addGroup(gCap.start, gCap.count, 0);
  geo.addGroup(gEdge.start, gEdge.count, 1);

  nonIndexed.dispose();
  return geo;
}

function createRoundedPageGrid(
  side: 'left' | 'right',
  segX: number,
  segY: number
): RoundedPageGrid {
  const cols = segX + 1;
  const rows = segY + 1;
  const count = cols * rows;
  const positions = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const baseX = new Float32Array(count);
  const baseY = new Float32Array(count);
  const baseU = new Float32Array(count);

  const halfH = PAGE_H * 0.5;
  const r = PAGE_CORNER_R;
  const innerX = PAGE_W - r;
  const innerY = halfH - r;

  for (let iy = 0; iy < rows; iy++) {
    const vNorm = iy / segY;
    const rawY = (vNorm - 0.5) * PAGE_H;

    for (let ix = 0; ix < cols; ix++) {
      const idx = iy * cols + ix;
      const uNorm = ix / segX;
      const distFromSpine = side === 'right' ? uNorm * PAGE_W : (1 - uNorm) * PAGE_W;

      let xAbs = distFromSpine;
      let y = rawY;

      if (xAbs > innerX && Math.abs(y) > innerY) {
        const nx = (xAbs - innerX) / r;
        const ny = (Math.abs(y) - innerY) / r;
        const sx = nx * Math.sqrt(Math.max(0, 1 - 0.5 * ny * ny));
        const sy = ny * Math.sqrt(Math.max(0, 1 - 0.5 * nx * nx));
        xAbs = innerX + sx * r;
        y = Math.sign(y) * (innerY + sy * r);
      }

      const signedX = side === 'right' ? xAbs : -xAbs;
      baseX[idx] = signedX;
      baseY[idx] = y;
      baseU[idx] = xAbs / PAGE_W;

      positions[idx * 3] = signedX;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = restingArchZ(xAbs / PAGE_W);

      uvs[idx * 2] = side === 'right' ? xAbs / PAGE_W : (signedX + PAGE_W) / PAGE_W;
      uvs[idx * 2 + 1] = (y + halfH) / PAGE_H;
    }
  }

  const indices: number[] = [];
  for (let iy = 0; iy < segY; iy++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iy * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, b, d);
      indices.push(a, d, c);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();

  return { geometry, baseX, baseY, baseU, segX, segY };
}

interface ArticulatedSpineMesh {
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  update: (
    frontPivotPos: THREE.Vector3,
    frontAngle: number,
    backPivotPos: THREE.Vector3,
    backAngle: number,
    frontOpen: number,
    backClose: number
  ) => void;
}

/**
 * Zero-allocation articulated hinged espresso leather spine bridge.
 */
function createArticulatedSpine(material: THREE.Material): ArticulatedSpineMesh {
  const segU = 18;
  const segY = 10;
  const ringPts = (segU + 1) * 2;
  const cols = ringPts + 1;
  const rows = segY + 1;

  const bodyVerts = cols * rows;
  const capVerts = segU * 4 * 2;
  const totalVerts = bodyVerts + capVerts;

  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices: number[] = [];

  for (let iy = 0; iy < segY; iy++) {
    for (let iu = 0; iu < ringPts; iu++) {
      const a = iy * cols + iu;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, b, d);
      indices.push(a, d, c);
    }
  }

  const capOffset = bodyVerts;
  for (let iu = 0; iu < segU; iu++) {
    const tBase = capOffset + iu * 4;
    indices.push(tBase, tBase + 1, tBase + 3);
    indices.push(tBase, tBase + 3, tBase + 2);

    const bBase = capOffset + segU * 4 + iu * 4;
    indices.push(bBase, bBase + 3, bBase + 1);
    indices.push(bBase, bBase + 2, bBase + 3);
  }

  for (let iy = 0; iy < rows; iy++) {
    const v = iy / segY;
    for (let iu = 0; iu < cols; iu++) {
      const idx = iy * cols + iu;
      uvs[idx * 2] = iu / ringPts;
      uvs[idx * 2 + 1] = v * 2.1;
    }
  }
  for (let i = capOffset; i < totalVerts; i++) {
    uvs[i * 2] = 0.5;
    uvs[i * 2 + 1] = 0.5;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));

  const mesh = new THREE.Mesh(geometry, material);

  // Pre-allocated scratch buffers so update() performs zero heap allocations per frame
  const profileX = new Float32Array(ringPts);
  const profileZ = new Float32Array(ringPts);
  const outerX = new Float32Array(segU + 1);
  const outerZ = new Float32Array(segU + 1);
  const innerX = new Float32Array(segU + 1);
  const innerZ = new Float32Array(segU + 1);

  const halfT = COVER_THICKNESS * 0.5;
  const halfH = COVER_H * 0.5;

  const update: ArticulatedSpineMesh['update'] = (
    frontPivotPos,
    frontAngle,
    backPivotPos,
    backAngle,
    frontOpen,
    backClose
  ) => {
    const cosF = Math.cos(frontAngle);
    const sinF = Math.sin(frontAngle);
    const cosB = Math.cos(backAngle);
    const sinB = Math.sin(backAngle);

    const fMidX = frontPivotPos.x + halfT * sinF;
    const fMidZ = frontPivotPos.z + halfT * cosF;
    const fTanX = -cosF;
    const fTanZ = sinF;

    const bMidX = backPivotPos.x + halfT * sinB;
    const bMidZ = backPivotPos.z + halfT * cosB;
    const bTanX = -cosB;
    const bTanZ = sinB;

    const closedAmount = Math.max(1 - frontOpen, backClose);
    const handleLen = THREE.MathUtils.lerp(0.018, 0.078, closedAmount);

    const p0x = bMidX;
    const p0z = bMidZ;
    const p1x = bMidX + bTanX * handleLen;
    const p1z = bMidZ + bTanZ * handleLen;
    const p2x = fMidX + fTanX * handleLen;
    const p2z = fMidZ + fTanZ * handleLen;
    const p3x = fMidX;
    const p3z = fMidZ;

    for (let i = 0; i <= segU; i++) {
      const t = i / segU;
      const omt = 1 - t;
      const omt2 = omt * omt;
      const t2 = t * t;

      const cx =
        omt2 * omt * p0x + 3 * omt2 * t * p1x + 3 * omt * t2 * p2x + t2 * t * p3x;
      const cz =
        omt2 * omt * p0z + 3 * omt2 * t * p1z + 3 * omt * t2 * p2z + t2 * t * p3z;

      let tx =
        3 * omt2 * (p1x - p0x) + 6 * omt * t * (p2x - p1x) + 3 * t2 * (p3x - p2x);
      let tz =
        3 * omt2 * (p1z - p0z) + 6 * omt * t * (p2z - p1z) + 3 * t2 * (p3z - p2z);
      const len = Math.hypot(tx, tz) || 1;
      tx /= len;
      tz /= len;

      const nx = -tz;
      const nz = tx;

      outerX[i] = cx + nx * halfT;
      outerZ[i] = cz + nz * halfT;
      innerX[i] = cx - nx * halfT;
      innerZ[i] = cz - nz * halfT;
    }

    for (let i = 0; i <= segU; i++) {
      profileX[i] = outerX[i];
      profileZ[i] = outerZ[i];
      profileX[segU + 1 + i] = innerX[segU - i];
      profileZ[segU + 1 + i] = innerZ[segU - i];
    }

    const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;

    for (let iy = 0; iy < rows; iy++) {
      const y = -halfH + (iy / segY) * COVER_H;
      for (let iu = 0; iu < cols; iu++) {
        const pi = iu % ringPts;
        const idx = iy * cols + iu;
        arr[idx * 3] = profileX[pi];
        arr[idx * 3 + 1] = y;
        arr[idx * 3 + 2] = profileZ[pi];
      }
    }

    for (let iu = 0; iu < segU; iu++) {
      const tBase = (capOffset + iu * 4) * 3;
      const bBase = (capOffset + segU * 4 + iu * 4) * 3;

      const ox0 = outerX[iu];
      const oz0 = outerZ[iu];
      const ox1 = outerX[iu + 1];
      const oz1 = outerZ[iu + 1];
      const ix0 = innerX[iu];
      const iz0 = innerZ[iu];
      const ix1 = innerX[iu + 1];
      const iz1 = innerZ[iu + 1];

      arr[tBase] = ox0; arr[tBase + 1] = halfH; arr[tBase + 2] = oz0;
      arr[tBase + 3] = ox1; arr[tBase + 4] = halfH; arr[tBase + 5] = oz1;
      arr[tBase + 6] = ix0; arr[tBase + 7] = halfH; arr[tBase + 8] = iz0;
      arr[tBase + 9] = ix1; arr[tBase + 10] = halfH; arr[tBase + 11] = iz1;

      arr[bBase] = ox0; arr[bBase + 1] = -halfH; arr[bBase + 2] = oz0;
      arr[bBase + 3] = ox1; arr[bBase + 4] = -halfH; arr[bBase + 5] = oz1;
      arr[bBase + 6] = ix0; arr[bBase + 7] = -halfH; arr[bBase + 8] = iz0;
      arr[bBase + 9] = ix1; arr[bBase + 10] = -halfH; arr[bBase + 11] = iz1;
    }

    posAttr.needsUpdate = true;
    geometry.computeVertexNormals();
  };

  return { mesh, geometry, update };
}

function deformTurningSheet(
  grid: RoundedPageGrid,
  progress: number,
  dir: 1 | -1,
  grabV: number,
  zRight: number,
  zLeft: number,
  microOffset: number,
  curveXScratch: Float32Array,
  curveZScratch: Float32Array
): void {
  const p = clamp01(progress);
  const posAttr = grid.geometry.getAttribute('position') as THREE.BufferAttribute;
  const arr = posAttr.array as Float32Array;
  const segX = grid.segX;
  const segY = grid.segY;
  const cols = segX + 1;
  const rows = segY + 1;
  const ds = PAGE_W / segX;

  const baseZ = zRight * (1 - p) + zLeft * p + microOffset;
  const midAir = Math.sin(Math.PI * p);
  const restBlend = 1 - midAir;
  const clampedGrab = clamp01(grabV);

  for (let iy = 0; iy < rows; iy++) {
    const v = iy / segY;
    const cornerLead = Math.max(0, 1 - Math.abs(v - clampedGrab));
    const cornerFocus = Math.pow(cornerLead, 1.45);
    const exp = 1.28 - 0.46 * cornerFocus;

    let rowP: number;
    if (p <= 0) {
      rowP = 0;
    } else if (p >= 1) {
      rowP = 1;
    } else if (dir === 1) {
      rowP = Math.pow(p, exp);
    } else {
      rowP = 1 - Math.pow(1 - p, exp);
    }

    const basePhi = Math.PI * rowP;
    const archSin = Math.sin(Math.PI * rowP);
    const phaseBias = Math.cos(Math.PI * rowP);
    const sweepTerm =
      dir === 1
        ? Math.sin(Math.PI * Math.pow(rowP, 0.85))
        : Math.sin(Math.PI * Math.pow(1 - rowP, 0.85));

    let cx = 0;
    let cz = baseZ;
    curveXScratch[0] = cx;
    curveZScratch[0] = cz;

    for (let k = 1; k <= segX; k++) {
      const u = k / segX;
      const cylinderCurl = 0.45 * archSin * phaseBias * Math.pow(u, 1.24);
      const airLag = (dir === 1 ? -0.23 : 0.23) * archSin * sweepTerm * Math.pow(u, 1.45);
      const gutterEase = -0.24 * archSin * phaseBias * Math.pow(1 - u, 2.05);
      const phi = clamp(basePhi + cylinderCurl + airLag + gutterEase, 0, Math.PI);

      cx += ds * Math.cos(phi);
      cz += ds * Math.sin(phi);

      const sag = -0.036 * archSin * Math.sin(Math.PI * u);
      curveXScratch[k] = cx;
      curveZScratch[k] = cz + sag;
    }

    for (let ix = 0; ix < cols; ix++) {
      const idx = iy * cols + ix;
      const uGeom = grid.baseU[idx];
      const t = uGeom * segX;
      const k0 = Math.min(segX - 1, Math.floor(t));
      const frac = t - k0;

      const x = curveXScratch[k0] + (curveXScratch[k0 + 1] - curveXScratch[k0]) * frac;
      const zCurve = curveZScratch[k0] + (curveZScratch[k0 + 1] - curveZScratch[k0]) * frac;
      const z = zCurve + restBlend * restingArchZ(uGeom);

      arr[idx * 3] = x;
      arr[idx * 3 + 1] = grid.baseY[idx];
      arr[idx * 3 + 2] = z;
    }
  }

  posAttr.needsUpdate = true;
  grid.geometry.computeVertexNormals();
}

export function LandscapeJournal3D({
  onAnnounce,
  mode = 'turn',
  onModeChange,
  onBookStepChange,
  closeRequestNonce = 0,
  jumpRequest = null,
  isPaused = false,
  onActiveSpreadChange,
}: LandscapeJournal3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [bookStep, setBookStep] = useState(0);
  const [totalSteps, setTotalSteps] = useState(MAGAZINE_SHEET_COUNT + 3);
  const [isTurning, setIsTurning] = useState(false);
  const [cursorMode, setCursorMode] = useState<'default' | 'grab' | 'grabbing' | 'pointer'>('default');
  const [webglUnsupported, setWebglUnsupported] = useState(false);

  const bookStepRef = useRef(0);
  const modeRef = useRef<'turn' | 'fan'>(mode);
  modeRef.current = mode;
  const isPausedRef = useRef(isPaused);
  isPausedRef.current = isPaused;

  const onAnnounceRef = useRef(onAnnounce);
  onAnnounceRef.current = onAnnounce;
  const onModeChangeRef = useRef(onModeChange);
  onModeChangeRef.current = onModeChange;
  const onBookStepChangeRef = useRef(onBookStepChange);
  onBookStepChangeRef.current = onBookStepChange;
  const onActiveSpreadChangeRef = useRef(onActiveSpreadChange);
  onActiveSpreadChangeRef.current = onActiveSpreadChange;
  const prevCloseNonceRef = useRef(closeRequestNonce);
  const prevJumpNonceRef = useRef(0);

  const stepActionsRef = useRef<{
    goToStep: (targetStep: number, grabV?: number) => void;
    stepForward: (grabV?: number) => void;
    stepBackward: (grabV?: number) => void;
    setMode: (nextMode: 'turn' | 'fan', playSfx?: boolean) => void;
    closeJournal: () => void;
    setPaused: (paused: boolean) => void;
  } | null>(null);

  useEffect(() => {
    onBookStepChangeRef.current?.(bookStep, totalSteps);
  }, [bookStep, totalSteps]);

  const announceStep = useCallback((step: number, sheetsData: MagazineSheetSpec[], max: number) => {
    if (step === 0) {
      onAnnounceRef.current?.(`Front cover: Page 1 of ${MAGAZINE_TOTAL_PAGES}`);
    } else if (step === max) {
      onAnnounceRef.current?.('Closed back cover');
    } else {
      const turned = clamp(step - 1, 0, sheetsData.length);
      const leftPage = turned > 0 ? sheetsData[turned - 1].back.pageNumber : null;
      const rightPage = turned < sheetsData.length ? sheetsData[turned].front.pageNumber : null;
      if (leftPage !== null && rightPage !== null) {
        onAnnounceRef.current?.(`Pages ${leftPage} and ${rightPage} of ${MAGAZINE_TOTAL_PAGES}`);
      } else if (rightPage !== null) {
        onAnnounceRef.current?.(`Page ${rightPage} of ${MAGAZINE_TOTAL_PAGES}`);
      } else if (leftPage !== null) {
        onAnnounceRef.current?.(`Page ${leftPage} of ${MAGAZINE_TOTAL_PAGES}`);
      }
    }
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const isCompactDevice =
      window.innerWidth <= 768 ||
      (navigator.maxTouchPoints > 0 && Math.min(window.innerWidth, window.innerHeight) <= 900);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglUnsupported(true);
      return;
    }

    const gl = renderer.getContext();
    if (!gl) {
      renderer.dispose();
      setWebglUnsupported(true);
      return;
    }

    const initialW = Math.max(container.clientWidth, 240);
    const initialH = Math.max(container.clientHeight, 240);
    const maxPixelRatio = isCompactDevice ? 1.35 : 1.5;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPixelRatio));
    renderer.setSize(initialW, initialH);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.shadowMap.enabled = false;
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.className = 'leather-journal-canvas';
    renderer.domElement.style.touchAction = 'none';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 40);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    pmremGenerator.compileEquirectangularShader();
    const roomEnv = new RoomEnvironment();
    const envRT = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.22;
    // Free PMREM builder resources immediately once envRT is generated
    roomEnv.dispose();
    pmremGenerator.dispose();

    // Neutral gallery daylight so pure white pages stay crisp white (no beige/yellow cast)
    const hemiLight = new THREE.HemisphereLight(0xffffff, 0xf2f3f5, 1.18);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.48);
    keyLight.position.set(-3.4, 2.4, 5.2);
    keyLight.target.position.set(0, 0, 0);
    keyLight.castShadow = false;
    scene.add(keyLight);
    scene.add(keyLight.target);

    const softboxLight = addStudioSoftbox(scene, {
      color: 0xffffff,
      intensity: 1.35,
      width: 6.6,
      height: 3.6,
      position: [2.8, -1.0, 4.4],
      lookAt: [0, 0, 0],
    });

    const maxAnisotropy = Math.min(
      isCompactDevice ? 4 : 8,
      renderer.capabilities.getMaxAnisotropy() || 4
    );
    const leatherMaterials: LeatherBookMaterials = createLeatherBookMaterials(maxAnisotropy);
    const magazineComposer: MagazinePageComposer = createMagazinePageComposer(
      maxAnisotropy,
      isCompactDevice
    );

    const placeholderData = new Uint8Array([255, 255, 255, 255]);
    const placeholderTex = new THREE.DataTexture(placeholderData, 1, 1, THREE.RGBAFormat);
    placeholderTex.colorSpace = THREE.SRGBColorSpace;
    placeholderTex.needsUpdate = true;

    const activeSheetCount = MAGAZINE_SHEET_COUNT; // 23 inner sheets (pages 2..47)
    const activeMaxStep = activeSheetCount + 2; // 25 (steps 0..25 -> 26 total states)
    const activeSheetsData: MagazineSheetSpec[] = createMagazineSheets(activeSheetCount);
    const perSheetThickness = PER_SHEET_THICKNESS;
    const totalStackThickness = activeSheetCount * perSheetThickness;

    setTotalSteps(activeMaxStep + 1);

    const bookGroup = new THREE.Group();
    bookGroup.rotation.order = 'YXZ';
    bookGroup.position.set(-COVER_W * 0.5, 0, 0);
    scene.add(bookGroup);

    let wakeLoopImpl = () => {};
    const wakeLoop = () => wakeLoopImpl();

    // Front cover outer displays PDF Page 1 on pure white matte hardcover stock
    const frontCoverOuterMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: magazineComposer.getCoverTexture(wakeLoop),
      bumpMap: magazineComposer.bumpMap,
      bumpScale: 0.0014,
      roughness: 0.84,
      metalness: 0.0,
      clearcoat: 0.04,
      clearcoatRoughness: 0.72,
    });

    const frontCoverGeo = buildCoverBoardGeometry(true);
    const frontCoverMesh = new THREE.Mesh(frontCoverGeo, [
      frontCoverOuterMat,
      magazineComposer.endpaperMaterial,
      leatherMaterials.coverEdge,
    ]);

    const frontCoverPivot = new THREE.Group();
    frontCoverPivot.position.set(0, 0, COVER_THICKNESS + totalStackThickness);
    frontCoverPivot.add(frontCoverMesh);
    bookGroup.add(frontCoverPivot);

    const backCoverGeo = buildCoverBoardGeometry(false);
    const backCoverMesh = new THREE.Mesh(backCoverGeo, [
      leatherMaterials.coverOuter,
      magazineComposer.endpaperMaterial,
      leatherMaterials.coverEdge,
    ]);

    const backCoverPivot = new THREE.Group();
    backCoverPivot.position.set(0, 0, 0);
    backCoverPivot.add(backCoverMesh);
    bookGroup.add(backCoverPivot);

    // Articulated Hinged Espresso Leather Spine
    const spine = createArticulatedSpine(leatherMaterials.coverEdge);
    bookGroup.add(spine.mesh);

    // Left & Right 3D Pure White Page-Block Stacks
    const blockCapMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.0,
    });
    const leftBlockGeo = buildPageBlockGeometry('left');
    const leftStackMesh = new THREE.Mesh(leftBlockGeo, [
      blockCapMat,
      magazineComposer.pageBlockEdgeMaterial,
    ]);
    leftStackMesh.position.z = COVER_THICKNESS;
    leftStackMesh.visible = false;
    bookGroup.add(leftStackMesh);

    const rightBlockGeo = buildPageBlockGeometry('right');
    const rightStackMesh = new THREE.Mesh(rightBlockGeo, [
      blockCapMat,
      magazineComposer.pageBlockEdgeMaterial,
    ]);
    rightStackMesh.position.z = COVER_THICKNESS;
    rightStackMesh.visible = false;
    bookGroup.add(rightStackMesh);

    const makePaperMaterial = (side: THREE.Side) =>
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: placeholderTex,
        bumpMap: magazineComposer.bumpMap,
        bumpScale: 0.0016,
        roughnessMap: magazineComposer.roughnessMap,
        roughness: 0.93,
        metalness: 0.0,
        side,
      });

    const leftRestingGrid = createRoundedPageGrid('left', TURN_SEG_X, TURN_SEG_Y);
    const leftRestingMat = makePaperMaterial(THREE.FrontSide);
    const leftRestingMesh = new THREE.Mesh(leftRestingGrid.geometry, leftRestingMat);
    leftRestingMesh.visible = false;
    bookGroup.add(leftRestingMesh);

    const rightRestingGrid = createRoundedPageGrid('right', TURN_SEG_X, TURN_SEG_Y);
    const rightRestingMat = makePaperMaterial(THREE.FrontSide);
    const rightRestingMesh = new THREE.Mesh(rightRestingGrid.geometry, rightRestingMat);
    bookGroup.add(rightRestingMesh);

    // 3-Slot Pool of Center-Anchored Deformable Turning Sheets
    const turningPool: TurningSlot[] = [];
    for (let s = 0; s < POOL_SIZE; s++) {
      const grid = createRoundedPageGrid('right', TURN_SEG_X, TURN_SEG_Y);
      const frontMat = makePaperMaterial(THREE.FrontSide);
      const backMat = makePaperMaterial(THREE.BackSide);
      const frontMesh = new THREE.Mesh(grid.geometry, frontMat);
      frontMesh.visible = false;
      const backMesh = new THREE.Mesh(grid.geometry, backMat);
      backMesh.visible = false;

      bookGroup.add(frontMesh);
      bookGroup.add(backMesh);

      turningPool.push({
        frontMesh,
        backMesh,
        frontMat,
        backMat,
        grid,
        assignedSheetIndex: -1,
        lastTextureKey: '',
        lastDeformP: -1,
        lastDeformDir: 1,
        lastDeformGrabV: -1,
      });
    }

    // Lighter Pool for Radial 3D Fan-Out Mode (23 sheets at FAN_SEG_X x FAN_SEG_Y)
    const fanPool: FanSlot[] = [];
    const fanRaycastTargets: THREE.Object3D[] = [];
    for (let s = 0; s < activeSheetCount; s++) {
      const grid = createRoundedPageGrid('right', FAN_SEG_X, FAN_SEG_Y);
      const frontMat = makePaperMaterial(THREE.FrontSide);
      const backMat = makePaperMaterial(THREE.BackSide);
      const frontMesh = new THREE.Mesh(grid.geometry, frontMat);
      frontMesh.visible = false;
      frontMesh.userData.fanSheetIndex = s;
      const backMesh = new THREE.Mesh(grid.geometry, backMat);
      backMesh.visible = false;
      backMesh.userData.fanSheetIndex = s;

      bookGroup.add(frontMesh);
      bookGroup.add(backMesh);
      fanRaycastTargets.push(frontMesh, backMesh);

      fanPool.push({
        frontMesh,
        backMesh,
        frontMat,
        backMat,
        grid,
        texturesBound: false,
        lastDeformP: -1,
        lastPluck: -1,
      });
    }

    // Simulation State
    const frontOpen: SpringChannel = {
      value: 0,
      velocity: 0,
      target: 0,
      dir: 1,
      grabV: 0.35,
      activeOrder: 0,
    };
    const backClose: SpringChannel = {
      value: 0,
      velocity: 0,
      target: 0,
      dir: 1,
      grabV: 0.35,
      activeOrder: 0,
    };
    const sheetChannels: SpringChannel[] = activeSheetsData.map(() => ({
      value: 0,
      velocity: 0,
      target: 0,
      dir: 1,
      grabV: 0.28,
      activeOrder: 0,
    }));

    let orderCounter = 1;
    let activeMode: 'turn' | 'fan' = modeRef.current;
    let activeDrag: DragState | null = null;
    let fanDrag: FanDragState | null = null;
    let hoveredFanIndex = -1;
    let hoverFocus: {
      kind: 'front' | 'back' | 'sheet';
      sheetIndex: number;
      target: number;
      grabV: number;
    } | null = null;

    const fanAmount: ScalarSpring = {
      value: activeMode === 'fan' ? 1 : 0,
      velocity: 0,
      target: activeMode === 'fan' ? 1 : 0,
    };
    const orbitYaw: ScalarSpring = {
      value: activeMode === 'fan' ? -0.42 : 0,
      velocity: 0,
      target: activeMode === 'fan' ? -0.42 : 0,
    };
    const orbitPitch: ScalarSpring = {
      value: activeMode === 'fan' ? 0.34 : 0,
      velocity: 0,
      target: activeMode === 'fan' ? 0.34 : 0,
    };
    const fanPluckValues = new Float32Array(activeSheetCount);

    if (activeMode === 'fan') {
      frontOpen.value = 1;
      frontOpen.target = 1;
      backClose.value = 0;
      backClose.target = 0;
    }

    let viewportW = initialW;
    let viewportH = initialH;
    let lastLeftRestKey = '';
    let lastRightRestKey = '';
    let currentLeftPageNum: number | null = null;
    let currentRightPageNum: number | null = null;
    let lastPinnedSig = '';

    let rafId: number | null = null;
    let lastFrameTime = performance.now();
    let isDirty = false;
    let isPageHidden = document.hidden;
    let isPausedLocal = isPausedRef.current;
    let wasTurningState = false;

    let prevSpineFrontOpen = -1;
    let prevSpineBackClose = -1;
    let prevCamFrontOpen = -1;
    let prevCamBackClose = -1;
    let prevCamFanAmount = -1;
    let prevCamW = -1;
    let prevCamH = -1;

    const activeSheetsScratch: number[] = [];
    const pinnedPagesScratch: number[] = [];
    const curveXScratch = new Float32Array(TURN_SEG_X + 1);
    const curveZScratch = new Float32Array(TURN_SEG_X + 1);
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const raycastTargets: THREE.Object3D[] = [];
    const raycastLocalPtScratch = new THREE.Vector3();
    let lastHoverClientX = Number.NaN;
    let lastHoverClientY = Number.NaN;
    let lastHoverTimeMs = 0;

    wakeLoopImpl = () => {
      isDirty = true;
      if (
        rafId === null &&
        !isPageHidden &&
        !isPausedLocal &&
        container.clientWidth >= 2 &&
        container.clientHeight >= 2
      ) {
        lastFrameTime = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const emitActiveSpread = () => {
      const step = bookStepRef.current;
      let nextLeft: number | null = null;
      let nextRight: number | null = null;
      if (step > 0 && step < activeMaxStep) {
        const turned = clamp(step - 1, 0, activeSheetCount);
        nextLeft = turned > 0 ? activeSheetsData[turned - 1].back.pageNumber : null;
        nextRight = turned < activeSheetCount ? activeSheetsData[turned].front.pageNumber : null;
      }
      if (nextLeft !== currentLeftPageNum || nextRight !== currentRightPageNum) {
        currentLeftPageNum = nextLeft;
        currentRightPageNum = nextRight;
        onActiveSpreadChangeRef.current?.(nextLeft, nextRight);
      }
    };

    magazineComposer.preloadWindow(0, activeSheetsData);
    emitActiveSpread();

    const assignRestingTextures = (
      mat: THREE.MeshStandardMaterial,
      face: MagazineFaceSpec,
      keyCache: 'left' | 'right'
    ) => {
      const key = `${face.filename}|${face.side}`;
      if (keyCache === 'left') {
        if (lastLeftRestKey === key) return;
        lastLeftRestKey = key;
      } else {
        if (lastRightRestKey === key) return;
        lastRightRestKey = key;
      }
      const composed = magazineComposer.getFaceTextures(face, wakeLoop);
      if (mat.map !== composed.map) {
        mat.map = composed.map;
      }
    };

    // 4-class responsive orthographic camera framing (portrait phone, landscape phone, tablet, desktop)
    const updateCameraTransform = () => {
      if (
        prevCamFrontOpen === frontOpen.value &&
        prevCamBackClose === backClose.value &&
        prevCamFanAmount === fanAmount.value &&
        prevCamW === viewportW &&
        prevCamH === viewportH
      ) {
        return;
      }
      prevCamFrontOpen = frontOpen.value;
      prevCamBackClose = backClose.value;
      prevCamFanAmount = fanAmount.value;
      prevCamW = viewportW;
      prevCamH = viewportH;

      const aspect = Math.max(0.32, viewportW / Math.max(1, viewportH));
      const fanW = clamp01(fanAmount.value);
      const openWeight = clamp01(frontOpen.value * (1 - backClose.value));
      const contentW = THREE.MathUtils.lerp(COVER_W, COVER_W * 2 + 0.08, Math.max(openWeight, fanW));
      const contentH = COVER_H;

      let basePadW: number;
      let basePadH: number;
      let lookY: number;

      if (aspect < 0.85) {
        // Portrait mobile
        basePadW = THREE.MathUtils.lerp(1.12, 1.06, openWeight);
        basePadH = THREE.MathUtils.lerp(1.44, 1.46, openWeight);
        lookY = -0.14;
      } else if (viewportH <= 500) {
        // Landscape mobile / very short viewport
        basePadW = THREE.MathUtils.lerp(1.18, 1.08, openWeight);
        basePadH = THREE.MathUtils.lerp(1.54, 1.52, openWeight);
        lookY = -0.14;
      } else if (viewportW <= 1100) {
        // Tablet
        basePadW = THREE.MathUtils.lerp(1.2, 1.1, openWeight);
        basePadH = THREE.MathUtils.lerp(1.36, 1.34, openWeight);
        lookY = -0.07;
      } else {
        // Desktop
        basePadW = THREE.MathUtils.lerp(1.24, 1.12, openWeight);
        basePadH = THREE.MathUtils.lerp(1.36, 1.3, openWeight);
        lookY = -0.06;
      }

      const fanPadW = aspect < 0.85 ? 1.26 : viewportW <= 1100 ? 1.34 : 1.4;
      const fanPadH = aspect < 0.85 ? 1.52 : viewportH <= 500 ? 1.58 : 1.5;
      const padW = THREE.MathUtils.lerp(basePadW, fanPadW, fanW);
      const padH = THREE.MathUtils.lerp(basePadH, fanPadH, fanW);

      const halfH = Math.max(contentH * 0.5 * padH, (contentW * 0.5 * padW) / aspect);
      const halfW = halfH * aspect;

      camera.left = -halfW;
      camera.right = halfW;
      camera.top = halfH;
      camera.bottom = -halfH;
      camera.position.set(0, lookY, 12);
      camera.lookAt(0, lookY, 0);
      camera.updateProjectionMatrix();
    };

    const stepSpringChannel = (
      ch: SpringChannel,
      target: number,
      dt: number,
      isCover: boolean
    ): boolean => {
      const diff = target - ch.value;
      if (Math.abs(diff) < 0.002 && Math.abs(ch.velocity) < 0.015) {
        ch.value = target;
        ch.velocity = 0;
        return false;
      }

      const nearLanding =
        (target === 1 && ch.value > 0.78) || (target === 0 && ch.value < 0.22);
      const stiffness = isCover ? (nearLanding ? 66 : 56) : nearLanding ? 74 : 62;
      const damping = isCover ? (nearLanding ? 15.8 : 13.6) : nearLanding ? 16.8 : 13.4;

      const accel = diff * stiffness - ch.velocity * damping;
      ch.velocity += accel * dt;
      ch.value += ch.velocity * dt;

      if (ch.value >= 1) {
        ch.value = 1;
        ch.velocity = target === 1 ? 0 : Math.min(0, ch.velocity);
      } else if (ch.value <= 0) {
        ch.value = 0;
        ch.velocity = target === 0 ? 0 : Math.max(0, ch.velocity);
      }
      return true;
    };

    const stepScalarSpring = (
      ch: ScalarSpring,
      target: number,
      dt: number,
      stiffness: number,
      damping: number,
      minVal = -Infinity,
      maxVal = Infinity
    ): boolean => {
      const diff = target - ch.value;
      if (Math.abs(diff) < 0.0015 && Math.abs(ch.velocity) < 0.01) {
        ch.value = target;
        ch.velocity = 0;
        return false;
      }
      const accel = diff * stiffness - ch.velocity * damping;
      ch.velocity += accel * dt;
      ch.value = clamp(ch.value + ch.velocity * dt, minVal, maxVal);
      return true;
    };

    const syncTargetsFromBookStep = (nextStep: number, grabV = 0.28) => {
      const turnedTarget = clamp(nextStep - 1, 0, activeSheetCount);
      frontOpen.target = nextStep >= 1 ? 1 : 0;
      backClose.target = nextStep >= activeMaxStep ? 1 : 0;

      for (let i = 0; i < activeSheetCount; i++) {
        const sTarget = i < turnedTarget ? 1 : 0;
        const ch = sheetChannels[i];
        if (ch.target !== sTarget) {
          ch.target = sTarget;
          ch.dir = sTarget === 1 ? 1 : -1;
          ch.grabV = grabV;
          ch.activeOrder = ++orderCounter;
        }
      }
    };

    const applyModeTransition = (nextMode: 'turn' | 'fan', playSfx = true) => {
      if (activeMode === nextMode) return;
      activeMode = nextMode;
      hoverFocus = null;
      activeDrag = null;
      fanDrag = null;
      hoveredFanIndex = -1;
      lastHoverClientX = Number.NaN;
      lastHoverClientY = Number.NaN;

      if (nextMode === 'fan') {
        if (playSfx) audioEngine.playPaperFanSfx();
        fanAmount.target = 1;
        frontOpen.target = 1;
        backClose.target = 0;
        orbitYaw.target = -0.42;
        orbitPitch.target = 0.34;
        setCursorMode('grab');
        onAnnounceRef.current?.('Magazine fanned out in 3D view');
      } else {
        fanAmount.target = 0;
        orbitYaw.target = 0;
        orbitPitch.target = 0;
        setCursorMode('default');
        syncTargetsFromBookStep(bookStepRef.current, 0.28);
      }
      wakeLoop();
    };

    const commitBookStep = (nextStep: number, grabV = 0.28, playSfx = true) => {
      hoverFocus = null;
      lastHoverClientX = Number.NaN;
      lastHoverClientY = Number.NaN;
      const clampedStep = clamp(nextStep, 0, activeMaxStep);
      const prevStep = bookStepRef.current;
      if (clampedStep === prevStep) {
        syncTargetsFromBookStep(clampedStep, grabV);
        wakeLoop();
        return;
      }

      bookStepRef.current = clampedStep;
      setBookStep(clampedStep);
      announceStep(clampedStep, activeSheetsData, activeMaxStep);
      emitActiveSpread();

      const preloadIdx = clamp(clampedStep - 1, 0, Math.max(0, activeSheetCount - 1));
      magazineComposer.preloadWindow(preloadIdx, activeSheetsData);

      if (playSfx) {
        const isCoverOpening =
          (prevStep === 0 && clampedStep > 0) ||
          (prevStep === activeMaxStep && clampedStep < activeMaxStep);
        const isCoverClosing =
          (prevStep > 0 && clampedStep === 0) ||
          (prevStep < activeMaxStep && clampedStep === activeMaxStep);

        if (isCoverOpening) {
          audioEngine.playCoverOpenSfx();
        } else if (isCoverClosing) {
          audioEngine.playCoverCloseSfx();
        } else {
          audioEngine.playPaperTurn(
            Math.min(1.25, 0.85 + Math.abs(clampedStep - prevStep) * 0.15)
          );
        }
      }

      syncTargetsFromBookStep(clampedStep, grabV);
      wakeLoop();
    };

    stepActionsRef.current = {
      goToStep: (targetStep: number, grabV = 0.28) => {
        if (activeMode === 'fan') {
          applyModeTransition('turn', false);
          onModeChangeRef.current?.('turn');
        }
        commitBookStep(targetStep, grabV, true);
      },
      stepForward: (grabV = 0.28) => {
        if (activeMode === 'fan') {
          applyModeTransition('turn', false);
          onModeChangeRef.current?.('turn');
        }
        commitBookStep(bookStepRef.current + 1, grabV, true);
      },
      stepBackward: (grabV = 0.28) => {
        if (activeMode === 'fan') {
          applyModeTransition('turn', false);
          onModeChangeRef.current?.('turn');
        }
        commitBookStep(bookStepRef.current - 1, grabV, true);
      },
      setMode: (nextMode: 'turn' | 'fan', playSfx = true) => {
        applyModeTransition(nextMode, playSfx);
      },
      closeJournal: () => {
        const wasFan = activeMode === 'fan' || fanAmount.target > 0.5;
        if (wasFan) {
          applyModeTransition('turn', false);
          onModeChangeRef.current?.('turn');
        }
        if (wasFan && bookStepRef.current === 0) {
          audioEngine.playCoverCloseSfx();
          syncTargetsFromBookStep(0, 0.35);
          wakeLoop();
          return;
        }
        commitBookStep(0, 0.35, true);
      },
      setPaused: (paused: boolean) => {
        if (isPausedLocal === paused) return;
        isPausedLocal = paused;
        if (paused) {
          if (rafId !== null) {
            window.cancelAnimationFrame(rafId);
            rafId = null;
          }
        } else {
          wakeLoop();
        }
      },
    };

    const renderSceneState = (): boolean => {
      let needsAnotherFrame = false;
      const fanW = clamp01(fanAmount.value);

      const turnCenterOffsetX =
        -COVER_W * 0.5 * (1 - frontOpen.value) + COVER_W * 0.5 * backClose.value;
      bookGroup.position.x = THREE.MathUtils.lerp(turnCenterOffsetX, 0, fanW);
      bookGroup.position.z = fanW * 1.6;
      bookGroup.rotation.x = orbitPitch.value;
      bookGroup.rotation.y = orbitYaw.value;

      const frontAngle = -frontOpen.value * Math.PI;
      const frontPivotX = -SPINE_HALF_GAP * frontOpen.value * (1 - backClose.value);
      const frontPivotZ =
        COVER_THICKNESS +
        totalStackThickness * (1 - smoothstep(0.15, 0.9, frontOpen.value));
      frontCoverPivot.position.set(frontPivotX, 0, frontPivotZ);
      frontCoverPivot.rotation.y = frontAngle;

      const backAngle = -backClose.value * Math.PI;
      const backPivotX = SPINE_HALF_GAP * frontOpen.value * (1 - backClose.value);
      const backPivotZ =
        COVER_THICKNESS * (1 - Math.cos(Math.PI * backClose.value)) +
        totalStackThickness * smoothstep(0.18, 0.9, backClose.value);
      backCoverPivot.position.set(backPivotX, 0, backPivotZ);
      backCoverPivot.rotation.y = backAngle;

      if (
        frontOpen.value !== prevSpineFrontOpen ||
        backClose.value !== prevSpineBackClose
      ) {
        prevSpineFrontOpen = frontOpen.value;
        prevSpineBackClose = backClose.value;
        spine.update(
          frontCoverPivot.position,
          frontAngle,
          backCoverPivot.position,
          backAngle,
          frontOpen.value,
          backClose.value
        );
      }

      let leftLandedCount = 0;
      let leftTopSheetIdx = -1;
      let rightRestCount = 0;
      let rightTopSheetIdx = -1;

      const activeSheets = activeSheetsScratch;
      activeSheets.length = 0;

      for (let i = 0; i < activeSheetCount; i++) {
        const p = sheetChannels[i].value;
        if (p >= 0.999) {
          leftLandedCount++;
          leftTopSheetIdx = i;
        } else if (p <= 0.001) {
          rightRestCount++;
          if (rightTopSheetIdx === -1) rightTopSheetIdx = i;
        } else {
          activeSheets.push(i);
        }
      }

      if (activeSheets.length > POOL_SIZE) {
        activeSheets.sort(
          (a, b) => sheetChannels[b].activeOrder - sheetChannels[a].activeOrder
        );
        for (let k = POOL_SIZE; k < activeSheets.length; k++) {
          const idx = activeSheets[k];
          const ch = sheetChannels[idx];
          ch.value = ch.target;
          ch.velocity = 0;
          if (ch.value >= 0.999) {
            leftLandedCount++;
            leftTopSheetIdx = Math.max(leftTopSheetIdx, idx);
          } else {
            rightRestCount++;
            if (rightTopSheetIdx === -1 || idx < rightTopSheetIdx) {
              rightTopSheetIdx = idx;
            }
          }
        }
        activeSheets.length = POOL_SIZE;
      }

      const leftThickness = leftLandedCount * perSheetThickness;
      const rightThickness = rightRestCount * perSheetThickness;
      const hideTurnMeshesForFan = fanW > 0.05;

      pinnedPagesScratch.length = 0;
      if (leftTopSheetIdx >= 0) {
        pinnedPagesScratch.push(activeSheetsData[leftTopSheetIdx].back.pageNumber);
      }
      if (rightTopSheetIdx >= 0) {
        pinnedPagesScratch.push(activeSheetsData[rightTopSheetIdx].front.pageNumber);
      }
      for (let i = 0; i < activeSheets.length; i++) {
        const s = activeSheetsData[activeSheets[i]];
        if (s) pinnedPagesScratch.push(s.front.pageNumber, s.back.pageNumber);
      }
      const pinSig = pinnedPagesScratch.join(',');
      if (pinSig !== lastPinnedSig) {
        lastPinnedSig = pinSig;
        magazineComposer.pinActiveFaces(pinnedPagesScratch);
      }

      if (!hideTurnMeshesForFan && leftLandedCount > 0 && leftTopSheetIdx >= 0) {
        leftStackMesh.visible = true;
        leftStackMesh.scale.z = Math.max(0.001, leftThickness);
        leftRestingMesh.visible = true;
        leftRestingMesh.position.z = COVER_THICKNESS + leftThickness + 0.0004;
        assignRestingTextures(leftRestingMat, activeSheetsData[leftTopSheetIdx].back, 'left');
      } else {
        leftStackMesh.visible = false;
        leftRestingMesh.visible = false;
      }

      if (!hideTurnMeshesForFan && rightRestCount > 0 && rightTopSheetIdx >= 0) {
        rightStackMesh.visible = true;
        rightStackMesh.scale.z = Math.max(0.001, rightThickness);
        rightRestingMesh.visible = true;
        rightRestingMesh.position.z = COVER_THICKNESS + rightThickness + 0.0004;
        assignRestingTextures(rightRestingMat, activeSheetsData[rightTopSheetIdx].front, 'right');
      } else {
        rightStackMesh.visible = false;
        rightRestingMesh.visible = false;
      }

      for (let s = 0; s < POOL_SIZE; s++) {
        const slot = turningPool[s];
        const sheetIdx = hideTurnMeshesForFan ? -1 : activeSheets[s] ?? -1;
        const sheetChanged = slot.assignedSheetIndex !== sheetIdx;
        slot.assignedSheetIndex = sheetIdx;

        if (sheetIdx < 0) {
          slot.frontMesh.visible = false;
          slot.backMesh.visible = false;
          slot.lastDeformP = -1;
          continue;
        }

        const sheet = activeSheetsData[sheetIdx];
        const texKey = sheet.id;
        if (slot.lastTextureKey !== texKey) {
          slot.lastTextureKey = texKey;
          const frontComposed = magazineComposer.getFaceTextures(sheet.front, wakeLoop);
          const backComposed = magazineComposer.getFaceTextures(sheet.back, wakeLoop);
          slot.frontMat.map = frontComposed.map;
          slot.backMat.map = backComposed.backMap;
        }

        const ch = sheetChannels[sheetIdx];
        if (
          sheetChanged ||
          slot.lastDeformP !== ch.value ||
          slot.lastDeformDir !== ch.dir ||
          slot.lastDeformGrabV !== ch.grabV
        ) {
          slot.lastDeformP = ch.value;
          slot.lastDeformDir = ch.dir;
          slot.lastDeformGrabV = ch.grabV;

          const zRight = COVER_THICKNESS + (activeSheetCount - sheetIdx) * perSheetThickness;
          const zLeft = COVER_THICKNESS + (sheetIdx + 1) * perSheetThickness;
          const microOffset = 0.001 + (sheetIdx % POOL_SIZE) * 0.00035;

          deformTurningSheet(
            slot.grid,
            ch.value,
            ch.dir,
            ch.grabV,
            zRight,
            zLeft,
            microOffset,
            curveXScratch,
            curveZScratch
          );
        }

        slot.frontMesh.visible = true;
        slot.backMesh.visible = true;
      }

      // Staggered Fan-mode texture binding prevents 46 simultaneous image decodes/GPU uploads
      const showFanMeshes = fanW > 0.004;
      let boundThisFrame = 0;
      for (let i = 0; i < activeSheetCount; i++) {
        const slot = fanPool[i];
        if (!showFanMeshes) {
          slot.frontMesh.visible = false;
          slot.backMesh.visible = false;
          slot.lastDeformP = -1;
          continue;
        }

        if (!slot.texturesBound) {
          if (boundThisFrame < FAN_BINDS_PER_FRAME) {
            slot.texturesBound = true;
            boundThisFrame++;
            const sheet = activeSheetsData[i];
            const frontComposed = magazineComposer.getFanFaceTextures(sheet.front, wakeLoop);
            const backComposed = magazineComposer.getFanFaceTextures(sheet.back, wakeLoop);
            slot.frontMat.map = frontComposed.map;
            slot.backMat.map = backComposed.backMap;
          } else {
            needsAnotherFrame = true;
          }
        }

        const tSpread = activeSheetCount > 1 ? i / (activeSheetCount - 1) : 0.5;
        const fanProgress = 0.05 + tSpread * 0.9;
        const p = THREE.MathUtils.lerp(sheetChannels[i].value, fanProgress, fanW);
        const pluck = fanPluckValues[i];

        if (
          Math.abs(slot.lastDeformP - p) > 0.0002 ||
          Math.abs(slot.lastPluck - pluck) > 0.0005
        ) {
          slot.lastDeformP = p;
          slot.lastPluck = pluck;
          const zRight = COVER_THICKNESS + (activeSheetCount - i) * perSheetThickness;
          const zLeft = COVER_THICKNESS + (i + 1) * perSheetThickness;
          const microOffset = 0.001 + i * 0.0004;

          deformTurningSheet(
            slot.grid,
            p,
            1,
            0.35,
            zRight,
            zLeft,
            microOffset,
            curveXScratch,
            curveZScratch
          );

          const pluckOffset = pluck * 0.045 * fanW;
          const angle = Math.PI * p;
          const px = Math.cos(angle) * pluckOffset * 0.65;
          const pz = pluckOffset;
          const py = pluck * 0.022 * fanW;
          slot.frontMesh.position.set(px, py, pz);
          slot.backMesh.position.set(px, py, pz);
        }

        slot.frontMesh.visible = true;
        slot.backMesh.visible = true;
      }

      const turningNow =
        activeSheets.length > 0 ||
        (frontOpen.value > 0.002 && frontOpen.value < 0.998) ||
        (backClose.value > 0.002 && backClose.value < 0.998) ||
        (fanAmount.value > 0.004 && fanAmount.value < 0.996);
      if (turningNow !== wasTurningState) {
        wasTurningState = turningNow;
        setIsTurning(turningNow);
      }

      return needsAnotherFrame;
    };

    const tick = (now: number) => {
      rafId = null;
      if (
        isPageHidden ||
        isPausedLocal ||
        container.clientWidth < 2 ||
        container.clientHeight < 2
      ) {
        return;
      }
      isDirty = false;

      const rawDt = (now - lastFrameTime) / 1000;
      lastFrameTime = now;
      const frameDt = clamp(rawDt, 0.004, 0.1);
      const subSteps = Math.max(1, Math.ceil(frameDt / 0.016));
      const dt = frameDt / subSteps;

      let stillMoving = false;

      for (let stepIdx = 0; stepIdx < subSteps; stepIdx++) {
        if (stepScalarSpring(fanAmount, fanAmount.target, dt, 48, 13.5, 0, 1)) {
          stillMoving = true;
        }
        if (stepScalarSpring(orbitYaw, orbitYaw.target, dt, 68, 15.2, -1.25, 1.25)) {
          stillMoving = true;
        }
        if (stepScalarSpring(orbitPitch, orbitPitch.target, dt, 68, 15.2, -0.55, 0.65)) {
          stillMoving = true;
        }

        const firstSheetCleared = sheetChannels[0].value < 0.45;
        const fDesiredTarget =
          frontOpen.target === 0 && !firstSheetCleared ? 1 : frontOpen.target;
        const fTarget =
          activeDrag?.activeKind === 'front'
            ? null
            : hoverFocus?.kind === 'front'
            ? hoverFocus.target
            : fDesiredTarget;

        if (fTarget !== null) {
          if (stepSpringChannel(frontOpen, fTarget, dt, true)) stillMoving = true;
        } else {
          stillMoving = true;
        }

        const lastSheetReady = sheetChannels[activeSheetCount - 1].value > 0.55;
        const bDesiredTarget =
          backClose.target === 1 && !lastSheetReady ? 0 : backClose.target;
        const bTarget =
          activeDrag?.activeKind === 'back'
            ? null
            : hoverFocus?.kind === 'back'
            ? hoverFocus.target
            : bDesiredTarget;

        if (bTarget !== null) {
          if (stepSpringChannel(backClose, bTarget, dt, true)) stillMoving = true;
        } else {
          stillMoving = true;
        }

        const frontCleared = frontOpen.value > 0.55;
        const backCleared = backClose.value < 0.45;

        for (let i = 0; i < activeSheetCount; i++) {
          const ch = sheetChannels[i];
          if (
            activeDrag?.activeKind === 'sheet' &&
            activeDrag.activeSheetIndex === i
          ) {
            stillMoving = true;
            continue;
          }

          let effectiveTarget = ch.target;
          if (effectiveTarget === 1 && !frontCleared) {
            effectiveTarget = 0;
          } else if (effectiveTarget === 0 && !backCleared) {
            effectiveTarget = 1;
          } else if (
            hoverFocus?.kind === 'sheet' &&
            hoverFocus.sheetIndex === i
          ) {
            effectiveTarget = hoverFocus.target;
            ch.grabV = hoverFocus.grabV;
          }

          if (stepSpringChannel(ch, effectiveTarget, dt, false)) {
            stillMoving = true;
          }
        }
      }

      for (let i = 0; i < activeSheetCount; i++) {
        const pluckTarget = activeMode === 'fan' && hoveredFanIndex === i ? 1 : 0;
        const diff = pluckTarget - fanPluckValues[i];
        if (Math.abs(diff) > 0.002) {
          fanPluckValues[i] += diff * Math.min(1, frameDt * 16);
          stillMoving = true;
        } else {
          fanPluckValues[i] = pluckTarget;
        }
      }

      if (fanDrag?.moved) stillMoving = true;

      updateCameraTransform();
      const hasPendingFanBinds = renderSceneState();
      renderer.render(scene, camera);

      if (stillMoving || isDirty || hasPendingFanBinds) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const raycastBook = (
      clientX: number,
      clientY: number
    ): { role: HitRole; u: number; v: number } | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;

      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);

      const step = bookStepRef.current;
      raycastTargets.length = 0;

      if (step === 0) {
        raycastTargets.push(frontCoverMesh, backCoverMesh);
        if (rightStackMesh.visible) raycastTargets.push(rightStackMesh);
        const hits = raycaster.intersectObjects(raycastTargets, false);
        if (hits.length === 0) return null;
        const localPt = frontCoverMesh.worldToLocal(raycastLocalPtScratch.copy(hits[0].point));
        return {
          role: 'closed-front',
          u: clamp01(localPt.x / COVER_W),
          v: clamp01((localPt.y + COVER_H * 0.5) / COVER_H),
        };
      }

      if (step === activeMaxStep) {
        raycastTargets.push(backCoverMesh, frontCoverMesh);
        if (leftStackMesh.visible) raycastTargets.push(leftStackMesh);
        if (leftRestingMesh.visible) raycastTargets.push(leftRestingMesh);
        const hits = raycaster.intersectObjects(raycastTargets, false);
        if (hits.length === 0) return null;
        const localPt = backCoverMesh.worldToLocal(raycastLocalPtScratch.copy(hits[0].point));
        return {
          role: 'closed-back',
          u: clamp01(1 - localPt.x / COVER_W),
          v: clamp01((localPt.y + COVER_H * 0.5) / COVER_H),
        };
      }

      if (rightRestingMesh.visible) raycastTargets.push(rightRestingMesh);
      if (rightStackMesh.visible) raycastTargets.push(rightStackMesh);
      raycastTargets.push(backCoverMesh);
      if (leftRestingMesh.visible) raycastTargets.push(leftRestingMesh);
      if (leftStackMesh.visible) raycastTargets.push(leftStackMesh);
      raycastTargets.push(frontCoverMesh);

      const hits = raycaster.intersectObjects(raycastTargets, false);
      if (hits.length === 0) return null;

      const bookPt = bookGroup.worldToLocal(raycastLocalPtScratch.copy(hits[0].point));
      const v = clamp01((bookPt.y + PAGE_H * 0.5) / PAGE_H);

      if (bookPt.x >= 0) {
        return {
          role: 'right-side',
          u: clamp01(bookPt.x / COVER_W),
          v,
        };
      }
      return {
        role: 'left-side',
        u: clamp01((bookPt.x + COVER_W) / COVER_W),
        v,
      };
    };

    const raycastFanSheet = (clientX: number, clientY: number): number => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0 || fanRaycastTargets.length === 0) return -1;

      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);

      const hits = raycaster.intersectObjects(fanRaycastTargets, false);
      if (hits.length === 0) return -1;
      const idx = hits[0].object.userData.fanSheetIndex;
      return typeof idx === 'number' ? idx : -1;
    };

    const handlePointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();

      if (fanDrag && fanDrag.pointerId === e.pointerId) {
        const totalDist = Math.hypot(e.clientX - fanDrag.startX, e.clientY - fanDrag.startY);
        if (!fanDrag.moved && totalDist >= 6) {
          fanDrag.moved = true;
          hoveredFanIndex = -1;
          setCursorMode('grabbing');
        }
        if (fanDrag.moved) {
          const stepDx = e.clientX - fanDrag.lastX;
          const stepDy = e.clientY - fanDrag.lastY;
          fanDrag.lastX = e.clientX;
          fanDrag.lastY = e.clientY;
          orbitYaw.target = clamp(orbitYaw.target + stepDx * 0.0065, -1.25, 1.25);
          orbitPitch.target = clamp(orbitPitch.target + stepDy * 0.0055, -0.55, 0.65);
          wakeLoop();
        }
        return;
      }

      if (activeDrag && activeDrag.pointerId === e.pointerId) {
        const dx = e.clientX - activeDrag.startX;
        const span = Math.max(120, rect.width * 0.34);

        if (!activeDrag.moved && Math.abs(dx) >= 6) {
          const step = bookStepRef.current;
          let kind: DragState['activeKind'] = null;
          let dir: 1 | -1 = 1;
          let sheetIdx = -1;

          if (step === 0) {
            if (dx < 0) {
              kind = 'front';
              dir = 1;
            }
          } else if (step === activeMaxStep) {
            if (dx > 0) {
              kind = 'back';
              dir = -1;
            }
          } else if (dx < 0) {
            const turned = clamp(step - 1, 0, activeSheetCount);
            if (turned < activeSheetCount) {
              kind = 'sheet';
              dir = 1;
              sheetIdx = turned;
            } else {
              kind = 'back';
              dir = 1;
            }
          } else if (dx > 0) {
            const turned = clamp(step - 1, 0, activeSheetCount);
            if (turned > 0) {
              kind = 'sheet';
              dir = -1;
              sheetIdx = turned - 1;
            } else {
              kind = 'front';
              dir = -1;
            }
          }

          if (kind) {
            activeDrag.moved = true;
            activeDrag.activeKind = kind;
            activeDrag.activeDir = dir;
            activeDrag.activeSheetIndex = sheetIdx;
            hoverFocus = null;
            setCursorMode('grabbing');

            if (kind === 'sheet' && sheetIdx >= 0) {
              sheetChannels[sheetIdx].dir = dir;
              sheetChannels[sheetIdx].grabV = activeDrag.grabV;
              sheetChannels[sheetIdx].activeOrder = ++orderCounter;
            }
          }
        }

        if (activeDrag.moved && activeDrag.activeKind) {
          const now = performance.now();
          const dt = Math.max(0.008, (now - activeDrag.lastTime) / 1000);
          const stepDx = e.clientX - activeDrag.lastX;
          activeDrag.velocity = -stepDx / span / dt;
          activeDrag.lastX = e.clientX;
          activeDrag.lastTime = now;

          if (rect.height > 0) {
            activeDrag.grabV = clamp01(1 - (e.clientY - rect.top) / rect.height);
          }

          const rawNorm = -dx / span;
          if (activeDrag.activeKind === 'front') {
            const base = activeDrag.activeDir === 1 ? 0 : 1;
            frontOpen.value = clamp01(base + rawNorm);
            frontOpen.velocity = activeDrag.velocity;
          } else if (activeDrag.activeKind === 'back') {
            const base = activeDrag.activeDir === 1 ? 0 : 1;
            backClose.value = clamp01(base + rawNorm);
            backClose.velocity = activeDrag.velocity;
          } else if (
            activeDrag.activeKind === 'sheet' &&
            activeDrag.activeSheetIndex >= 0
          ) {
            const ch = sheetChannels[activeDrag.activeSheetIndex];
            const base = activeDrag.activeDir === 1 ? 0 : 1;
            ch.value = clamp01(base + rawNorm);
            ch.velocity = activeDrag.velocity;
            ch.grabV = activeDrag.grabV;
          }
          wakeLoop();
        }
        return;
      }

      // Skip hover raycast on touch devices or while actively turning/animating
      if (e.pointerType === 'touch' || wasTurningState || isPausedLocal) return;

      const nowMs = performance.now();
      if (nowMs - lastHoverTimeMs < HOVER_THROTTLE_MS) return;

      const moveDx = e.clientX - lastHoverClientX;
      const moveDy = e.clientY - lastHoverClientY;
      if (moveDx * moveDx + moveDy * moveDy < 9) return;
      lastHoverTimeMs = nowMs;
      lastHoverClientX = e.clientX;
      lastHoverClientY = e.clientY;

      if (activeMode === 'fan') {
        const hitIdx = raycastFanSheet(e.clientX, e.clientY);
        if (hitIdx >= 0) {
          setCursorMode('pointer');
          if (hoveredFanIndex !== hitIdx) {
            hoveredFanIndex = hitIdx;
            wakeLoop();
          }
        } else {
          setCursorMode('grab');
          if (hoveredFanIndex !== -1) {
            hoveredFanIndex = -1;
            wakeLoop();
          }
        }
        return;
      }

      const hit = raycastBook(e.clientX, e.clientY);
      if (!hit) {
        if (hoverFocus !== null) {
          hoverFocus = null;
          wakeLoop();
        }
        setCursorMode('default');
        return;
      }

      setCursorMode('grab');
      const step = bookStepRef.current;

      if (hit.role === 'closed-front') {
        if (hoverFocus !== null) {
          hoverFocus = null;
          wakeLoop();
        }
      } else if (hit.role === 'closed-back' && hit.u < 0.35) {
        hoverFocus = { kind: 'back', sheetIndex: -1, target: 0.96, grabV: hit.v };
        wakeLoop();
      } else if (hit.role === 'right-side' && hit.u > 0.65) {
        const turned = clamp(step - 1, 0, activeSheetCount);
        if (turned < activeSheetCount) {
          hoverFocus = {
            kind: 'sheet',
            sheetIndex: turned,
            target: 0.08,
            grabV: hit.v,
          };
        } else {
          hoverFocus = { kind: 'back', sheetIndex: -1, target: 0.04, grabV: hit.v };
        }
        wakeLoop();
      } else if (hit.role === 'left-side' && hit.u < 0.35) {
        const turned = clamp(step - 1, 0, activeSheetCount);
        if (turned > 0) {
          hoverFocus = {
            kind: 'sheet',
            sheetIndex: turned - 1,
            target: 0.92,
            grabV: hit.v,
          };
        } else {
          hoverFocus = { kind: 'front', sheetIndex: -1, target: 0.96, grabV: hit.v };
        }
        wakeLoop();
      } else if (hoverFocus !== null) {
        hoverFocus = null;
        wakeLoop();
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (isPausedLocal) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      if (activeMode === 'fan') {
        const hitSheetIndex = raycastFanSheet(e.clientX, e.clientY);
        renderer.domElement.setPointerCapture(e.pointerId);
        fanDrag = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          lastX: e.clientX,
          lastY: e.clientY,
          moved: false,
          hitSheetIndex,
        };
        return;
      }

      const hit = raycastBook(e.clientX, e.clientY);
      if (!hit) return;

      hoverFocus = null;
      renderer.domElement.setPointerCapture(e.pointerId);
      activeDrag = {
        pointerId: e.pointerId,
        startX: e.clientX,
        lastX: e.clientX,
        lastTime: performance.now(),
        velocity: 0,
        moved: false,
        hitRole: hit.role,
        grabV: hit.v,
        activeKind: null,
        activeDir: hit.role === 'closed-front' || hit.role === 'right-side' ? 1 : -1,
        activeSheetIndex: -1,
      };
    };

    const finishPointer = (e: PointerEvent) => {
      if (fanDrag && fanDrag.pointerId === e.pointerId) {
        const dragFan = fanDrag;
        fanDrag = null;
        lastHoverClientX = Number.NaN;
        lastHoverClientY = Number.NaN;
        if (renderer.domElement.hasPointerCapture(e.pointerId)) {
          renderer.domElement.releasePointerCapture(e.pointerId);
        }

        if (!dragFan.moved && dragFan.hitSheetIndex >= 0) {
          applyModeTransition('turn', false);
          onModeChangeRef.current?.('turn');
          commitBookStep(dragFan.hitSheetIndex + 1, 0.35, true);
        } else {
          setCursorMode('grab');
        }
        return;
      }

      const drag = activeDrag;
      if (!drag || drag.pointerId !== e.pointerId) return;
      activeDrag = null;
      lastHoverClientX = Number.NaN;
      lastHoverClientY = Number.NaN;
      if (renderer.domElement.hasPointerCapture(e.pointerId)) {
        renderer.domElement.releasePointerCapture(e.pointerId);
      }
      setCursorMode('grab');

      if (drag.moved && drag.activeKind) {
        const currentStep = bookStepRef.current;
        let val = 0;
        if (drag.activeKind === 'front') val = frontOpen.value;
        else if (drag.activeKind === 'back') val = backClose.value;
        else if (drag.activeSheetIndex >= 0) {
          val = sheetChannels[drag.activeSheetIndex].value;
        }

        const projected = val + drag.velocity * 0.16;
        if (drag.activeDir === 1) {
          if (projected >= 0.34) {
            commitBookStep(currentStep + 1, drag.grabV, true);
          } else {
            syncTargetsFromBookStep(currentStep, drag.grabV);
            wakeLoop();
          }
        } else {
          if (projected <= 0.66) {
            commitBookStep(currentStep - 1, drag.grabV, true);
          } else {
            syncTargetsFromBookStep(currentStep, drag.grabV);
            wakeLoop();
          }
        }
        return;
      }

      if (drag.hitRole === 'closed-front' || drag.hitRole === 'right-side') {
        commitBookStep(bookStepRef.current + 1, drag.grabV, true);
      } else if (drag.hitRole === 'closed-back' || drag.hitRole === 'left-side') {
        commitBookStep(bookStepRef.current - 1, drag.grabV, true);
      }
    };

    const handlePointerLeave = () => {
      lastHoverClientX = Number.NaN;
      lastHoverClientY = Number.NaN;
      if (activeMode === 'fan') {
        if (!fanDrag) setCursorMode('default');
        if (hoveredFanIndex !== -1) {
          hoveredFanIndex = -1;
          wakeLoop();
        }
        return;
      }
      if (!activeDrag) setCursorMode('default');
      if (hoverFocus !== null) {
        hoverFocus = null;
        wakeLoop();
      }
    };

    const handleResize = (entries?: ResizeObserverEntry[]) => {
      const entry = entries?.[0];
      const rawW = entry ? entry.contentRect.width : container.clientWidth;
      const rawH = entry ? entry.contentRect.height : container.clientHeight;
      if (rawW < 2 || rawH < 2) {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        return;
      }
      viewportW = Math.max(Math.round(rawW), 240);
      viewportH = Math.max(Math.round(rawH), 240);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPixelRatio));
      renderer.setSize(viewportW, viewportH);
      updateCameraTransform();
      renderSceneState();
      renderer.render(scene, camera);
      isDirty = true;
      wakeLoop();
    };

    const handleVisibilityChange = () => {
      isPageHidden = document.hidden;
      if (!isPageHidden) {
        wakeLoop();
      } else if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const canvasEl = renderer.domElement;
    canvasEl.addEventListener('pointermove', handlePointerMove);
    canvasEl.addEventListener('pointerdown', handlePointerDown);
    canvasEl.addEventListener('pointerup', finishPointer);
    canvasEl.addEventListener('pointercancel', finishPointer);
    canvasEl.addEventListener('pointerleave', handlePointerLeave);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const ro = new ResizeObserver(handleResize);
    ro.observe(container);

    updateCameraTransform();
    renderSceneState();
    renderer.render(scene, camera);

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      stepActionsRef.current = null;
      ro.disconnect();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      canvasEl.removeEventListener('pointermove', handlePointerMove);
      canvasEl.removeEventListener('pointerdown', handlePointerDown);
      canvasEl.removeEventListener('pointerup', finishPointer);
      canvasEl.removeEventListener('pointercancel', finishPointer);
      canvasEl.removeEventListener('pointerleave', handlePointerLeave);

      frontCoverGeo.dispose();
      frontCoverOuterMat.dispose();
      backCoverGeo.dispose();
      spine.geometry.dispose();
      leftBlockGeo.dispose();
      rightBlockGeo.dispose();
      leftRestingGrid.geometry.dispose();
      rightRestingGrid.geometry.dispose();
      blockCapMat.dispose();
      leftRestingMat.dispose();
      rightRestingMat.dispose();

      for (const slot of turningPool) {
        slot.grid.geometry.dispose();
        slot.frontMat.dispose();
        slot.backMat.dispose();
      }

      for (const slot of fanPool) {
        slot.grid.geometry.dispose();
        slot.frontMat.dispose();
        slot.backMat.dispose();
      }

      placeholderTex.dispose();
      magazineComposer.dispose();
      leatherMaterials.dispose();
      softboxLight.dispose();
      envRT.dispose();
      renderer.dispose();

      if (canvasEl.parentElement === container) {
        container.removeChild(canvasEl);
      }
    };
  }, [announceStep]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isPausedRef.current) return;
      const el = containerRef.current;
      if (!el || el.clientWidth < 2 || el.clientHeight < 2) return;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        stepActionsRef.current?.stepForward();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        stepActionsRef.current?.stepBackward();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, []);

  useEffect(() => {
    stepActionsRef.current?.setMode(mode, true);
  }, [mode]);

  useEffect(() => {
    stepActionsRef.current?.setPaused(isPaused);
  }, [isPaused]);

  useEffect(() => {
    if (closeRequestNonce > 0 && closeRequestNonce !== prevCloseNonceRef.current) {
      prevCloseNonceRef.current = closeRequestNonce;
      stepActionsRef.current?.closeJournal();
    }
  }, [closeRequestNonce]);

  useEffect(() => {
    if (jumpRequest && jumpRequest.nonce !== prevJumpNonceRef.current) {
      prevJumpNonceRef.current = jumpRequest.nonce;
      stepActionsRef.current?.goToStep(jumpRequest.step, 0.32);
    }
  }, [jumpRequest]);

  if (webglUnsupported) {
    return (
      <div
        className="leather-journal-stage leather-journal-stage--fallback"
        data-book-step={bookStep}
        data-total-steps={totalSteps}
        data-turning="false"
        aria-label="Interactive A4 landscape magazine"
      >
        <div className="leather-journal-fallback-cover" aria-hidden="true" />
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="leather-journal-stage"
      data-book-step={bookStep}
      data-total-steps={totalSteps}
      data-turning={isTurning ? 'true' : 'false'}
      data-no-swipe
      style={{ cursor: cursorMode }}
      aria-label="Interactive 3D A4 landscape magazine"
    />
  );
}
