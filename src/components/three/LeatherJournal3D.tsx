import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { audioEngine } from '../../audio/audioEngine';
import {
  createJournalSheets,
  JOURNAL_SHEET_COUNT,
  type JournalFaceSpec,
  type JournalSheetSpec,
} from '../../data/journalBook';
import type { JournalAttachment } from '../../types/journal';
import {
  createCottonPageComposer,
  type CottonPageComposer,
} from '../../utils/cottonPageComposer';
import {
  createLeatherBookMaterials,
  type LeatherBookMaterials,
} from '../../utils/leatherMaterial';
import { addStudioSoftbox } from './studioHelpers';

const PAGE_W = 1.6;
const PAGE_H = 2.0;
const PAGE_CORNER_R = 0.056;

const COVER_W = 1.67;
const COVER_H = 2.13;
const COVER_THICKNESS = 0.036;
const COVER_CORNER_R = 0.08;

const SEG_X = 32;
const SEG_Y = 20;
const POOL_SIZE = 3;
const SPINE_HALF_GAP = 0.022;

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

interface AttachmentDragState {
  pointerId: number;
  attachmentId: string;
  side: 'left' | 'right';
  pageNumber: number;
  startAttX: number;
  startAttY: number;
  startNx: number;
  startNy: number;
  moved: boolean;
}

interface HardwareSlot {
  root: THREE.Group;
  paperclipMesh: THREE.Mesh;
  binderGroup: THREE.Group;
  binderBodyMesh: THREE.Mesh;
  binderHandleAMesh: THREE.Mesh;
  binderHandleBMesh: THREE.Mesh;
  polaroidMesh: THREE.Mesh;
}

export interface LeatherJournal3DProps {
  onAnnounce?: (message: string) => void;
  mode?: 'turn' | 'fan';
  onModeChange?: (mode: 'turn' | 'fan') => void;
  onBookStepChange?: (step: number, totalSteps: number) => void;
  closeRequestNonce?: number;
  sheetCount?: number;
  attachments?: JournalAttachment[];
  designMode?: boolean;
  selectedAttachmentId?: string | null;
  onSelectAttachment?: (id: string | null) => void;
  onUpdateAttachment?: (id: string, patch: Partial<JournalAttachment>) => void;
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
  return 0.011 * Math.sin(Math.PI * Math.pow(clamp01(u), 0.55)) * (1 - 0.65 * clamp01(u));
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

/**
 * Rebuilds a non-indexed ExtrudeGeometry with triangles grouped into cap/edge buckets
 * and planar [0..1] UVs normalized cleanly across width x height.
 */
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
    curveSegments: 28,
  });

  raw.translate(0, 0, bevelT);
  const nonIndexed = raw.index ? raw.toNonIndexed() : raw;
  if (nonIndexed !== raw) {
    raw.dispose();
  }

  const posAttr = nonIndexed.getAttribute('position');
  const normAttr = nonIndexed.getAttribute('normal');
  const vertCount = posAttr.count;

  // Keep spine edge (x = 0) flush with the articulated spine bridge
  for (let i = 0; i < vertCount; i++) {
    const x = posAttr.getX(i);
    if (x < 0) {
      posAttr.setX(i, 0);
    }
  }

  const outerBucket: number[] = [];
  const innerBucket: number[] = [];
  const edgeBucket: number[] = [];

  for (let i = 0; i < vertCount; i += 3) {
    const nz =
      (normAttr.getZ(i) + normAttr.getZ(i + 1) + normAttr.getZ(i + 2)) / 3;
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

/**
 * Builds an extruded 3D cotton paper-block stack with horizontal layered edge UVs.
 * Material groups: 0 = top/bottom cap, 1 = paper stack edges.
 */
function buildPageBlockGeometry(side: 'left' | 'right'): THREE.BufferGeometry {
  const shape =
    side === 'right'
      ? createRightRoundedShape(PAGE_W, PAGE_H, PAGE_CORNER_R)
      : createLeftRoundedShape(PAGE_W, PAGE_H, PAGE_CORNER_R);
  const raw = new THREE.ExtrudeGeometry(shape, {
    depth: 1,
    bevelEnabled: false,
    curveSegments: 24,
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
    const nz =
      (normAttr.getZ(i) + normAttr.getZ(i + 1) + normAttr.getZ(i + 2)) / 3;
    if (Math.abs(nz) > 0.9) {
      capBucket.push(i);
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
          newUv[writeVert * 2] = side === 'right' ? clamp01(x / PAGE_W) : clamp01((x + PAGE_W) / PAGE_W);
          newUv[writeVert * 2 + 1] = clamp01((y + PAGE_H * 0.5) / PAGE_H);
        } else {
          // Horizontal strata in leatherMaterial.pageBlockEdge run along constant V
          newUv[writeVert * 2] = (x + y) * 0.55;
          newUv[writeVert * 2 + 1] = z * 0.35;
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

/**
 * Generates a high-subdivision grid with smooth analytical square-to-disc rounded
 * outer corners (PAGE_CORNER_R = 0.088) and [0..1] planar UVs matching PAGE_W x PAGE_H.
 */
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
    const vNorm = iy / segY; // 0 bottom .. 1 top
    const rawY = (vNorm - 0.5) * PAGE_H;

    for (let ix = 0; ix < cols; ix++) {
      const idx = iy * cols + ix;
      const uNorm = ix / segX; // 0 left .. 1 right (or 0 spine .. 1 outer for right)

      // Positive distance from spine in [0..PAGE_W]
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

  return { geometry, baseX, baseY, baseU };
}

/**
 * Builds the dynamic articulated leather spine bridge that spans cleanly between
 * front and back cover spine edges across closed-front, open-spread, and closed-back states.
 */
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

function createArticulatedSpine(material: THREE.Material): ArticulatedSpineMesh {
  const segU = 18;
  const segY = 12;
  const ringPts = (segU + 1) * 2; // top profile + bottom profile loop
  const cols = ringPts + 1; // close loop Seam
  const rows = segY + 1;

  // Body + top/bottom caps
  const bodyVerts = cols * rows;
  const capVerts = segU * 4 * 2; // 4 verts per strip quad across 2 caps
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

  // Cap triangles (top at y=+H/2, bottom at y=-H/2)
  const capOffset = bodyVerts;
  for (let iu = 0; iu < segU; iu++) {
    // Top cap (4 verts per strip segment mapped cleanly)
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
      uvs[idx * 2 + 1] = v * 2.4;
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
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const profileX = new Float32Array(ringPts);
  const profileZ = new Float32Array(ringPts);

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

    // Local spine center (0, 0, halfT) rotated by rotY(angle) + pivotPos
    const fMidX = frontPivotPos.x + halfT * sinF;
    const fMidZ = frontPivotPos.z + halfT * cosF;
    // Outward tangent away from front cover (-localX rotated by angle)
    const fTanX = -cosF;
    const fTanZ = sinF;

    const bMidX = backPivotPos.x + halfT * sinB;
    const bMidZ = backPivotPos.z + halfT * cosB;
    const bTanX = -cosB;
    const bTanZ = sinB;

    const closedAmount = Math.max(1 - frontOpen, backClose);
    const handleLen = THREE.MathUtils.lerp(0.016, 0.068, closedAmount);

    const p0x = bMidX;
    const p0z = bMidZ;
    const p1x = bMidX + bTanX * handleLen;
    const p1z = bMidZ + bTanZ * handleLen;
    const p2x = fMidX + fTanX * handleLen;
    const p2z = fMidZ + fTanZ * handleLen;
    const p3x = fMidX;
    const p3z = fMidZ;

    // Sample cubic Bezier center-line and offset ±halfT along curve normal
    const outerX = new Float32Array(segU + 1);
    const outerZ = new Float32Array(segU + 1);
    const innerX = new Float32Array(segU + 1);
    const innerZ = new Float32Array(segU + 1);

    for (let i = 0; i <= segU; i++) {
      const t = i / segU;
      const omt = 1 - t;
      const omt2 = omt * omt;
      const t2 = t * t;

      const cx =
        omt2 * omt * p0x +
        3 * omt2 * t * p1x +
        3 * omt * t2 * p2x +
        t2 * t * p3x;
      const cz =
        omt2 * omt * p0z +
        3 * omt2 * t * p1z +
        3 * omt * t2 * p2z +
        t2 * t * p3z;

      let tx =
        3 * omt2 * (p1x - p0x) +
        6 * omt * t * (p2x - p1x) +
        3 * t2 * (p3x - p2x);
      let tz =
        3 * omt2 * (p1z - p0z) +
        6 * omt * t * (p2z - p1z) +
        3 * t2 * (p3z - p2z);
      const len = Math.hypot(tx, tz) || 1;
      tx /= len;
      tz /= len;

      // Rotate tangent -90deg in XZ to point toward outer cover face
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

    // Write top & bottom end-cap strips
    for (let iu = 0; iu < segU; iu++) {
      const tBase = capOffset + iu * 4;
      const ptsTop = [
        [outerX[iu], outerZ[iu]],
        [outerX[iu + 1], outerZ[iu + 1]],
        [innerX[iu], innerZ[iu]],
        [innerX[iu + 1], innerZ[iu + 1]],
      ];
      for (let k = 0; k < 4; k++) {
        arr[(tBase + k) * 3] = ptsTop[k][0];
        arr[(tBase + k) * 3 + 1] = halfH;
        arr[(tBase + k) * 3 + 2] = ptsTop[k][1];
      }

      const bBase = capOffset + segU * 4 + iu * 4;
      for (let k = 0; k < 4; k++) {
        arr[(bBase + k) * 3] = ptsTop[k][0];
        arr[(bBase + k) * 3 + 1] = -halfH;
        arr[(bBase + k) * 3 + 2] = ptsTop[k][1];
      }
    }

    posAttr.needsUpdate = true;
    geometry.computeVertexNormals();
  };

  return { mesh, geometry, update };
}

/**
 * Deforms a turning-sheet BufferGeometry cleanly around its center spine anchor (x = 0)
 * with cylindrical S-curve bend, early-peaking outer-corner peel, gravity arch sag,
 * and air-resistance deceleration cushion.
 */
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
  const cols = SEG_X + 1;
  const rows = SEG_Y + 1;
  const ds = PAGE_W / SEG_X;

  const baseZ = zRight * (1 - p) + zLeft * p + microOffset;
  const midAir = Math.sin(Math.PI * p);
  const restBlend = 1 - midAir;
  const clampedGrab = clamp01(grabV);

  for (let iy = 0; iy < rows; iy++) {
    const v = iy / SEG_Y; // 0 bottom .. 1 top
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

    for (let k = 1; k <= SEG_X; k++) {
      const u = k / SEG_X;
      const cylinderCurl = 0.45 * archSin * phaseBias * Math.pow(u, 1.24);
      const airLag = (dir === 1 ? -0.23 : 0.23) * archSin * sweepTerm * Math.pow(u, 1.45);
      const gutterEase = -0.24 * archSin * phaseBias * Math.pow(1 - u, 2.05);
      const phi = clamp(basePhi + cylinderCurl + airLag + gutterEase, 0, Math.PI);

      cx += ds * Math.cos(phi);
      cz += ds * Math.sin(phi);

      // Subtle soft catenary gravity sag across the mid-air arch
      const sag = -0.028 * archSin * Math.sin(Math.PI * u);
      curveXScratch[k] = cx;
      curveZScratch[k] = cz + sag;
    }

    for (let ix = 0; ix < cols; ix++) {
      const idx = iy * cols + ix;
      const uGeom = grid.baseU[idx];
      const t = uGeom * SEG_X;
      const k0 = Math.min(SEG_X - 1, Math.floor(t));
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

function createPaperclipGeometry(): THREE.TubeGeometry {
  // Classic double-loop bent wire paperclip lying in XY plane
  const pts = [
    new THREE.Vector3(-0.012, 0.018, 0.002),
    new THREE.Vector3(-0.014, -0.044, 0.0025),
    new THREE.Vector3(0.0, -0.056, 0.0025),
    new THREE.Vector3(0.015, -0.044, 0.0025),
    new THREE.Vector3(0.016, 0.036, 0.004),
    new THREE.Vector3(0.0, 0.052, 0.0045),
    new THREE.Vector3(-0.016, 0.036, 0.004),
    new THREE.Vector3(-0.015, -0.032, 0.003),
    new THREE.Vector3(0.0, -0.042, 0.003),
    new THREE.Vector3(0.01, -0.03, 0.003),
    new THREE.Vector3(0.009, 0.024, 0.005),
    new THREE.Vector3(0.0, 0.034, 0.0052),
    new THREE.Vector3(-0.008, 0.024, 0.005),
  ];
  const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.45);
  return new THREE.TubeGeometry(curve, 36, 0.0038, 7, false);
}

function createBinderHandleGeometry(): THREE.TubeGeometry {
  const pts = [
    new THREE.Vector3(-0.022, 0.0, 0.0),
    new THREE.Vector3(-0.026, 0.032, 0.006),
    new THREE.Vector3(-0.014, 0.058, 0.008),
    new THREE.Vector3(0.0, 0.064, 0.008),
    new THREE.Vector3(0.014, 0.058, 0.008),
    new THREE.Vector3(0.026, 0.032, 0.006),
    new THREE.Vector3(0.022, 0.0, 0.0),
  ];
  const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.4);
  return new THREE.TubeGeometry(curve, 20, 0.0028, 6, false);
}

function createPolaroidFrameGeometry(): THREE.ExtrudeGeometry {
  // Unit 1x1 Polaroid bezel with deeper bottom chin matching cottonPageComposer cutout ratios
  const outer = new THREE.Shape();
  outer.moveTo(-0.5, -0.5);
  outer.lineTo(0.5, -0.5);
  outer.lineTo(0.5, 0.5);
  outer.lineTo(-0.5, 0.5);
  outer.closePath();

  const hole = new THREE.Path();
  // Bottom chin is 0.22 -> inner bottom is -0.5 + 0.22 = -0.28; top/sides pad = 0.075 -> ±0.425
  hole.moveTo(-0.425, -0.28);
  hole.lineTo(0.425, -0.28);
  hole.lineTo(0.425, 0.425);
  hole.lineTo(-0.425, 0.425);
  hole.closePath();
  outer.holes.push(hole);

  return new THREE.ExtrudeGeometry(outer, {
    depth: 0.0032,
    bevelEnabled: false,
    curveSegments: 1,
  });
}

export function LeatherJournal3D({
  onAnnounce,
  mode = 'turn',
  onModeChange,
  onBookStepChange,
  closeRequestNonce = 0,
  sheetCount: sheetCountProp = JOURNAL_SHEET_COUNT,
  attachments = [],
  designMode = false,
  selectedAttachmentId = null,
  onSelectAttachment,
  onUpdateAttachment,
  onActiveSpreadChange,
}: LeatherJournal3DProps) {
  const initialSheetCount = clamp(Math.floor(sheetCountProp || JOURNAL_SHEET_COUNT), 2, 24);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [bookStep, setBookStep] = useState(0);
  const [totalSteps, setTotalSteps] = useState(initialSheetCount + 3);
  const [isTurning, setIsTurning] = useState(false);
  const [cursorMode, setCursorMode] = useState<'default' | 'grab' | 'grabbing' | 'pointer'>('default');
  const [webglUnsupported, setWebglUnsupported] = useState(false);

  const bookStepRef = useRef(0);
  const modeRef = useRef<'turn' | 'fan'>(mode);
  modeRef.current = mode;
  const sheetCountRef = useRef(initialSheetCount);
  sheetCountRef.current = clamp(Math.floor(sheetCountProp || JOURNAL_SHEET_COUNT), 2, 24);
  const attachmentsRef = useRef<JournalAttachment[]>(attachments);
  attachmentsRef.current = attachments;
  const designModeRef = useRef(designMode);
  designModeRef.current = designMode;
  const selectedAttachmentIdRef = useRef<string | null>(selectedAttachmentId);
  selectedAttachmentIdRef.current = selectedAttachmentId;

  const onAnnounceRef = useRef(onAnnounce);
  onAnnounceRef.current = onAnnounce;
  const onModeChangeRef = useRef(onModeChange);
  onModeChangeRef.current = onModeChange;
  const onBookStepChangeRef = useRef(onBookStepChange);
  onBookStepChangeRef.current = onBookStepChange;
  const onSelectAttachmentRef = useRef(onSelectAttachment);
  onSelectAttachmentRef.current = onSelectAttachment;
  const onUpdateAttachmentRef = useRef(onUpdateAttachment);
  onUpdateAttachmentRef.current = onUpdateAttachment;
  const onActiveSpreadChangeRef = useRef(onActiveSpreadChange);
  onActiveSpreadChangeRef.current = onActiveSpreadChange;
  const prevCloseNonceRef = useRef(closeRequestNonce);

  const stepActionsRef = useRef<{
    goToStep: (targetStep: number, grabV?: number) => void;
    stepForward: (grabV?: number) => void;
    stepBackward: (grabV?: number) => void;
    setMode: (nextMode: 'turn' | 'fan', playSfx?: boolean) => void;
    closeJournal: () => void;
    setSheetCount: (nextCount: number) => void;
    syncAttachments: (nextAttachments: JournalAttachment[], nextSelectedId: string | null) => void;
  } | null>(null);

  useEffect(() => {
    onBookStepChangeRef.current?.(bookStep, totalSteps);
  }, [bookStep, totalSteps]);

  const announceStep = useCallback((step: number, count: number, max: number) => {
    if (step === 0) {
      onAnnounceRef.current?.('Closed leather journal front cover');
    } else if (step === max) {
      onAnnounceRef.current?.('Closed leather journal back cover');
    } else {
      const turned = clamp(step - 1, 0, count);
      onAnnounceRef.current?.(`Journal spread ${turned + 1} of ${count + 1}`);
    }
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    // The page-turn motion IS the product: always animate it, even when the OS
    // reports reduced motion (otherwise every flip becomes an instant snap).
    const prefersReducedMotion = false;
    const handleMotionChange = () => undefined;
    motionQuery?.addEventListener('change', handleMotionChange);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglUnsupported(true);
      motionQuery?.removeEventListener('change', handleMotionChange);
      return;
    }

    const gl = renderer.getContext();
    if (!gl) {
      renderer.dispose();
      setWebglUnsupported(true);
      motionQuery?.removeEventListener('change', handleMotionChange);
      return;
    }

    const initialW = Math.max(container.clientWidth, 300);
    const initialH = Math.max(container.clientHeight, 300);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(initialW, initialH);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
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
    scene.environmentIntensity = 0.24;

    // Golden-hour afternoon window lighting calibrated for cognac leather & warm cotton paper
    const hemiLight = new THREE.HemisphereLight(0xfff7eb, 0xdecbb3, 1.08);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xffe9c7, 1.72);
    keyLight.position.set(-2.9, 2.3, 4.7);
    keyLight.target.position.set(0, 0, 0);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.radius = 3.5;
    keyLight.shadow.bias = -0.0003;
    keyLight.shadow.normalBias = 0.015;
    keyLight.shadow.camera.left = -3.2;
    keyLight.shadow.camera.right = 3.2;
    keyLight.shadow.camera.top = 2.6;
    keyLight.shadow.camera.bottom = -2.6;
    keyLight.shadow.camera.near = 0.4;
    keyLight.shadow.camera.far = 14;
    scene.add(keyLight);
    scene.add(keyLight.target);

    const softboxLight = addStudioSoftbox(scene, {
      color: 0xfff5e6,
      intensity: 1.45,
      width: 4.4,
      height: 3.0,
      position: [2.4, -1.1, 3.9],
      lookAt: [0, 0, 0],
    });

    const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 4);
    const leatherMaterials: LeatherBookMaterials = createLeatherBookMaterials(maxAnisotropy);
    const cottonComposer: CottonPageComposer = createCottonPageComposer(maxAnisotropy);
    cottonComposer.setAttachments(attachmentsRef.current, selectedAttachmentIdRef.current);

    const placeholderData = new Uint8Array([248, 244, 235, 255]);
    const placeholderTex = new THREE.DataTexture(placeholderData, 1, 1, THREE.RGBAFormat);
    placeholderTex.colorSpace = THREE.SRGBColorSpace;
    placeholderTex.needsUpdate = true;

    // Dynamic stack thickness scaled from activeSheetCount
    let activeSheetCount = sheetCountRef.current;
    let activeMaxStep = activeSheetCount + 2;
    let activeSheetsData: JournalSheetSpec[] = createJournalSheets(activeSheetCount);
    let perSheetThickness = clamp(0.14 / Math.max(1, activeSheetCount), 0.006, 0.015);
    let totalStackThickness = activeSheetCount * perSheetThickness;

    // Root book group (auto-centers horizontally across closed-front, open, closed-back)
    const bookGroup = new THREE.Group();
    bookGroup.rotation.order = 'YXZ';
    bookGroup.position.set(-COVER_W * 0.5, 0, 0);
    scene.add(bookGroup);

    // Transparent ShadowMaterial desk plane beneath the book
    const deskShadowGeo = new THREE.PlaneGeometry(14, 10);
    const deskShadowMat = new THREE.ShadowMaterial({ opacity: 0.24, color: 0x2b1d12 });
    const deskShadowPlane = new THREE.Mesh(deskShadowGeo, deskShadowMat);
    deskShadowPlane.position.z = -0.002;
    deskShadowPlane.receiveShadow = true;
    scene.add(deskShadowPlane);

    // Front & Back Hardcover Boards
    const frontCoverGeo = buildCoverBoardGeometry(true);
    const frontCoverMatList = [
      leatherMaterials.coverFrontOuter,
      leatherMaterials.endpaper,
      leatherMaterials.coverEdge,
    ];
    const frontCoverMesh = new THREE.Mesh(frontCoverGeo, frontCoverMatList);
    frontCoverMesh.castShadow = true;
    frontCoverMesh.receiveShadow = true;

    const frontCoverPivot = new THREE.Group();
    frontCoverPivot.position.set(0, 0, COVER_THICKNESS + totalStackThickness);
    frontCoverPivot.add(frontCoverMesh);
    bookGroup.add(frontCoverPivot);

    const backCoverGeo = buildCoverBoardGeometry(false);
    const backCoverMatList = [
      leatherMaterials.coverOuter,
      leatherMaterials.endpaper,
      leatherMaterials.coverEdge,
    ];
    const backCoverMesh = new THREE.Mesh(backCoverGeo, backCoverMatList);
    backCoverMesh.castShadow = true;
    backCoverMesh.receiveShadow = true;

    const backCoverPivot = new THREE.Group();
    backCoverPivot.position.set(0, 0, 0);
    backCoverPivot.add(backCoverMesh);
    bookGroup.add(backCoverPivot);

    // Articulated Hinged Leather Spine
    const spine = createArticulatedSpine(leatherMaterials.coverEdge);
    bookGroup.add(spine.mesh);

    // Left & Right 3D Page-Block Stacks
    const blockCapMat = new THREE.MeshStandardMaterial({
      color: 0xf8f4eb,
      roughness: 0.94,
      metalness: 0.0,
    });
    const leftBlockGeo = buildPageBlockGeometry('left');
    const leftStackMesh = new THREE.Mesh(leftBlockGeo, [
      blockCapMat,
      leatherMaterials.pageBlockEdge,
    ]);
    leftStackMesh.position.z = COVER_THICKNESS;
    leftStackMesh.castShadow = true;
    leftStackMesh.receiveShadow = true;
    leftStackMesh.visible = false;
    bookGroup.add(leftStackMesh);

    const rightBlockGeo = buildPageBlockGeometry('right');
    const rightStackMesh = new THREE.Mesh(rightBlockGeo, [
      blockCapMat,
      leatherMaterials.pageBlockEdge,
    ]);
    rightStackMesh.position.z = COVER_THICKNESS;
    rightStackMesh.castShadow = true;
    rightStackMesh.receiveShadow = true;
    bookGroup.add(rightStackMesh);

    // Resting Left & Right Curved Top-of-Stack Sheets (matching matte cotton paper material)
    const makePaperMaterial = (side: THREE.Side) =>
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: placeholderTex,
        bumpMap: cottonComposer.bumpMap,
        bumpScale: 0.0022,
        roughnessMap: cottonComposer.roughnessMap,
        roughness: 0.94,
        metalness: 0.0,
        side,
        shadowSide: side === THREE.FrontSide ? THREE.DoubleSide : undefined,
      });

    const leftRestingGrid = createRoundedPageGrid('left', SEG_X, SEG_Y);
    const leftRestingMat = makePaperMaterial(THREE.FrontSide);
    const leftRestingMesh = new THREE.Mesh(leftRestingGrid.geometry, leftRestingMat);
    leftRestingMesh.castShadow = true;
    leftRestingMesh.receiveShadow = true;
    leftRestingMesh.visible = false;
    bookGroup.add(leftRestingMesh);

    const rightRestingGrid = createRoundedPageGrid('right', SEG_X, SEG_Y);
    const rightRestingMat = makePaperMaterial(THREE.FrontSide);
    const rightRestingMesh = new THREE.Mesh(rightRestingGrid.geometry, rightRestingMat);
    rightRestingMesh.castShadow = true;
    rightRestingMesh.receiveShadow = true;
    bookGroup.add(rightRestingMesh);

    // 3-Slot Pool of Center-Anchored Deformable Turning Sheets
    const turningPool: TurningSlot[] = [];
    for (let s = 0; s < POOL_SIZE; s++) {
      const grid = createRoundedPageGrid('right', SEG_X, SEG_Y);
      const frontMat = makePaperMaterial(THREE.FrontSide);
      const backMat = makePaperMaterial(THREE.BackSide);
      const frontMesh = new THREE.Mesh(grid.geometry, frontMat);
      frontMesh.castShadow = true;
      frontMesh.receiveShadow = true;
      frontMesh.visible = false;
      const backMesh = new THREE.Mesh(grid.geometry, backMat);
      backMesh.castShadow = false;
      backMesh.receiveShadow = true;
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

    // Dedicated dynamic Pool for Radial 3D Fan-Out Mode
    let fanPool: FanSlot[] = [];
    const fanRaycastTargets: THREE.Object3D[] = [];
    const buildFanPool = (count: number) => {
      fanPool = [];
      fanRaycastTargets.length = 0;
      for (let s = 0; s < count; s++) {
        const grid = createRoundedPageGrid('right', SEG_X, SEG_Y);
        const frontMat = makePaperMaterial(THREE.FrontSide);
        const backMat = makePaperMaterial(THREE.BackSide);
        const frontMesh = new THREE.Mesh(grid.geometry, frontMat);
        frontMesh.castShadow = true;
        frontMesh.receiveShadow = true;
        frontMesh.visible = false;
        frontMesh.userData.fanSheetIndex = s;
        const backMesh = new THREE.Mesh(grid.geometry, backMat);
        backMesh.castShadow = false;
        backMesh.receiveShadow = true;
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
    };
    buildFanPool(activeSheetCount);

    // Reusable 3D Raised Hardware Meshes (Paperclips, Binder Clips, Polaroid Cardstock Bezels)
    const paperclipGeo = createPaperclipGeometry();
    const binderBodyGeo = new THREE.CylinderGeometry(0.022, 0.024, 0.11, 3);
    binderBodyGeo.rotateZ(Math.PI * 0.5);
    const binderHandleGeo = createBinderHandleGeometry();
    const polaroidFrameGeo = createPolaroidFrameGeometry();

    const finishMats: Record<'silver' | 'brass' | 'matte-black', THREE.MeshStandardMaterial> = {
      silver: new THREE.MeshStandardMaterial({
        color: 0xd8dce2,
        metalness: 0.9,
        roughness: 0.22,
      }),
      brass: new THREE.MeshStandardMaterial({
        color: 0xd4a957,
        metalness: 0.88,
        roughness: 0.26,
      }),
      'matte-black': new THREE.MeshStandardMaterial({
        color: 0x262524,
        metalness: 0.42,
        roughness: 0.56,
      }),
    };
    const polaroidCardMat = new THREE.MeshStandardMaterial({
      color: 0xfaf7f0,
      roughness: 0.86,
      metalness: 0.0,
    });

    const hardwareGroup = new THREE.Group();
    bookGroup.add(hardwareGroup);
    const hardwarePool: HardwareSlot[] = [];

    const ensureHardwareSlot = (idx: number): HardwareSlot => {
      while (hardwarePool.length <= idx) {
        const root = new THREE.Group();
        root.visible = false;

        const paperclipMesh = new THREE.Mesh(paperclipGeo, finishMats.silver);
        paperclipMesh.castShadow = true;
        paperclipMesh.receiveShadow = true;
        paperclipMesh.visible = false;

        const binderGroup = new THREE.Group();
        binderGroup.visible = false;
        const binderBodyMesh = new THREE.Mesh(binderBodyGeo, finishMats['matte-black']);
        binderBodyMesh.castShadow = true;
        binderBodyMesh.receiveShadow = true;
        const binderHandleAMesh = new THREE.Mesh(binderHandleGeo, finishMats.silver);
        binderHandleAMesh.position.set(0, 0.012, 0.008);
        binderHandleAMesh.castShadow = true;
        const binderHandleBMesh = new THREE.Mesh(binderHandleGeo, finishMats.silver);
        binderHandleBMesh.position.set(0, 0.012, -0.006);
        binderHandleBMesh.rotation.x = Math.PI * 0.12;
        binderHandleBMesh.castShadow = true;
        binderGroup.add(binderBodyMesh, binderHandleAMesh, binderHandleBMesh);

        const polaroidMesh = new THREE.Mesh(polaroidFrameGeo, polaroidCardMat);
        polaroidMesh.castShadow = true;
        polaroidMesh.receiveShadow = true;
        polaroidMesh.visible = false;

        root.add(paperclipMesh, binderGroup, polaroidMesh);
        hardwareGroup.add(root);
        hardwarePool.push({
          root,
          paperclipMesh,
          binderGroup,
          binderBodyMesh,
          binderHandleAMesh,
          binderHandleBMesh,
          polaroidMesh,
        });
      }
      return hardwarePool[idx];
    };

    // Invisible pointer-plane fallback for raycast dragging mid-turn
    const hitPlaneGeo = new THREE.PlaneGeometry(12, 10);
    const hitPlaneMat = new THREE.MeshBasicMaterial({ visible: false });
    const hitPlaneMesh = new THREE.Mesh(hitPlaneGeo, hitPlaneMat);
    hitPlaneMesh.position.z = COVER_THICKNESS + totalStackThickness * 0.5;
    scene.add(hitPlaneMesh);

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
    let sheetChannels: SpringChannel[] = activeSheetsData.map(() => ({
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
    let attachmentDrag: AttachmentDragState | null = null;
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
    let fanPluckValues = new Float32Array(activeSheetCount);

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
    let lastDevRefreshMs = 0;
    let currentLeftPageNum: number | null = null;
    let currentRightPageNum: number | null = null;
    let lastHardwareSig = '';

    let rafId: number | null = null;
    let lastFrameTime = performance.now();
    let isDirty = false;
    let needsShadowUpdate = true;
    let isPageHidden = document.hidden;
    let wasTurningState = false;

    let prevSpineFrontOpen = -1;
    let prevSpineBackClose = -1;
    let prevCamFrontOpen = -1;
    let prevCamBackClose = -1;
    let prevCamFanAmount = -1;
    let prevCamW = -1;
    let prevCamH = -1;
    let prevShadowFrontOpen = -1;
    let prevShadowBackClose = -1;
    let prevShadowFanAmount = -1;
    let prevShadowOrbitYaw = 0;
    let prevShadowOrbitPitch = 0;
    let prevShadowHoveredFan = -1;
    let prevShadowLeftCount = -1;
    let prevShadowRightCount = -1;
    let prevShadowActiveCount = 0;

    const activeSheetsScratch: number[] = [];
    const curveXScratch = new Float32Array(SEG_X + 1);
    const curveZScratch = new Float32Array(SEG_X + 1);
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const raycastTargets: THREE.Object3D[] = [];
    const raycastLocalPtScratch = new THREE.Vector3();
    let lastHoverClientX = Number.NaN;
    let lastHoverClientY = Number.NaN;

    const wakeLoop = () => {
      isDirty = true;
      if (
        rafId === null &&
        !isPageHidden &&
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

    // Preload initial first spread window cleanly
    cottonComposer.preloadWindow(0, activeSheetsData);
    emitActiveSpread();

    const assignRestingTextures = (
      mat: THREE.MeshStandardMaterial,
      face: JournalFaceSpec,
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
      const composed = cottonComposer.getFaceTextures(face, () => {
        wakeLoop();
      });
      if (mat.map !== composed.map) {
        mat.map = composed.map;
      }
    };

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

      const isNarrow = viewportW <= 768;
      const basePadW = isNarrow ? 1.16 : 1.36;
      const basePadH = isNarrow ? 1.48 : 1.54;
      const padW = THREE.MathUtils.lerp(basePadW, isNarrow ? 1.45 : 1.65, fanW);
      const padH = THREE.MathUtils.lerp(basePadH, 1.65, fanW);

      // Fixed straight-on orthographic view (no tilt, no parallax)
      const halfH = Math.max(contentH * 0.5 * padH, (contentW * 0.5 * padW) / aspect);
      const halfW = halfH * aspect;
      const lookY = isNarrow ? -0.1 : 0;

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
        if (playSfx) {
          audioEngine.playPaperFanSfx();
        }
        fanAmount.target = 1;
        frontOpen.target = 1;
        backClose.target = 0;
        orbitYaw.target = -0.42;
        orbitPitch.target = 0.34;
        setCursorMode('grab');
        onAnnounceRef.current?.('Journal fanned out in 3D view');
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
      announceStep(clampedStep, activeSheetCount, activeMaxStep);
      emitActiveSpread();

      const preloadIdx = clamp(clampedStep - 1, 0, Math.max(0, activeSheetCount - 1));
      cottonComposer.preloadWindow(preloadIdx, activeSheetsData);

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

      if (prefersReducedMotion) {
        frontOpen.value = frontOpen.target;
        frontOpen.velocity = 0;
        backClose.value = backClose.target;
        backClose.velocity = 0;
        for (let i = 0; i < activeSheetCount; i++) {
          sheetChannels[i].value = sheetChannels[i].target;
          sheetChannels[i].velocity = 0;
        }
      }

      wakeLoop();
    };

    const rebuildSheetCount = (nextRawCount: number) => {
      const nextCount = clamp(Math.floor(nextRawCount || JOURNAL_SHEET_COUNT), 2, 24);
      if (nextCount === activeSheetCount) return;

      const prevCount = activeSheetCount;
      activeSheetCount = nextCount;
      activeMaxStep = nextCount + 2;
      activeSheetsData = createJournalSheets(nextCount);
      perSheetThickness = clamp(0.14 / Math.max(1, nextCount), 0.006, 0.015);
      totalStackThickness = nextCount * perSheetThickness;
      hitPlaneMesh.position.z = COVER_THICKNESS + totalStackThickness * 0.5;

      const clampedStep = clamp(bookStepRef.current, 0, activeMaxStep);
      const turnedTarget = clamp(clampedStep - 1, 0, nextCount);
      const nextChannels: SpringChannel[] = [];
      for (let i = 0; i < nextCount; i++) {
        if (i < prevCount && sheetChannels[i]) {
          nextChannels.push(sheetChannels[i]);
        } else {
          const initialVal = i < turnedTarget ? 1 : 0;
          nextChannels.push({
            value: initialVal,
            velocity: 0,
            target: initialVal,
            dir: 1,
            grabV: 0.28,
            activeOrder: 0,
          });
        }
      }
      sheetChannels = nextChannels;

      // Dispose old fanPool GPU resources cleanly before rebuilding
      for (const slot of fanPool) {
        bookGroup.remove(slot.frontMesh);
        bookGroup.remove(slot.backMesh);
        slot.grid.geometry.dispose();
        slot.frontMat.dispose();
        slot.backMat.dispose();
      }
      buildFanPool(nextCount);
      fanPluckValues = new Float32Array(nextCount);
      hoveredFanIndex = -1;

      for (const slot of turningPool) {
        slot.assignedSheetIndex = -1;
        slot.lastTextureKey = '';
      }
      lastLeftRestKey = '';
      lastRightRestKey = '';
      lastHardwareSig = '';

      bookStepRef.current = clampedStep;
      setBookStep(clampedStep);
      setTotalSteps(activeMaxStep + 1);
      syncTargetsFromBookStep(clampedStep, 0.28);
      emitActiveSpread();
      needsShadowUpdate = true;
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
      setSheetCount: (nextCount: number) => {
        rebuildSheetCount(nextCount);
      },
      syncAttachments: (nextAttachments: JournalAttachment[], nextSelectedId: string | null) => {
        cottonComposer.setAttachments(nextAttachments, nextSelectedId);
        lastLeftRestKey = '';
        lastRightRestKey = '';
        lastHardwareSig = '';
        for (const slot of turningPool) {
          slot.lastTextureKey = '';
        }
        for (const slot of fanPool) {
          slot.texturesBound = false;
        }
        needsShadowUpdate = true;
        wakeLoop();
      },
    };

    const renderSceneState = () => {
      const fanW = clamp01(fanAmount.value);

      // 1. Horizontal auto-centering & 3D orbit lift/rotation
      const turnCenterOffsetX =
        -COVER_W * 0.5 * (1 - frontOpen.value) + COVER_W * 0.5 * backClose.value;
      bookGroup.position.x = THREE.MathUtils.lerp(turnCenterOffsetX, 0, fanW);
      bookGroup.position.z = fanW * 1.35;
      bookGroup.rotation.x = orbitPitch.value;
      bookGroup.rotation.y = orbitYaw.value;

      // 2. Front & Back Cover Hinges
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

      // 3. Determine resting stacks & active turning sheets from live progress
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
          if (rightTopSheetIdx === -1) {
            rightTopSheetIdx = i;
          }
        } else {
          activeSheets.push(i);
        }
      }

      // Limit active mid-air sheets to pool capacity (3); settle oldest extras cleanly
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

      // Sync 3D Raised Hardware Meshes (Paperclips, Binder Clips, Polaroid Cardstock Bezels) on Resting Spread
      const leftHwPage =
        !hideTurnMeshesForFan && leftRestingMesh.visible && leftTopSheetIdx >= 0
          ? activeSheetsData[leftTopSheetIdx].back.pageNumber
          : -1;
      const rightHwPage =
        !hideTurnMeshesForFan && rightRestingMesh.visible && rightTopSheetIdx >= 0
          ? activeSheetsData[rightTopSheetIdx].front.pageNumber
          : -1;
      const leftAtts = leftHwPage > 0 ? cottonComposer.getFaceAttachments(leftHwPage) : [];
      const rightAtts = rightHwPage > 0 ? cottonComposer.getFaceAttachments(rightHwPage) : [];

      let hwSig = `${leftHwPage}:${leftRestingMesh.position.z.toFixed(4)}|${rightHwPage}:${rightRestingMesh.position.z.toFixed(4)}`;
      for (const a of leftAtts) {
        if (a.kind === 'paperclip' || a.kind === 'binder_clip' || a.kind === 'polaroid') {
          hwSig += `|L:${a.id}:${a.x.toFixed(4)}:${a.y.toFixed(4)}:${a.width.toFixed(4)}:${a.height.toFixed(4)}:${a.rotation.toFixed(2)}:${a.protrudeEdge ?? ''}:${a.clipFinish ?? ''}`;
        }
      }
      for (const a of rightAtts) {
        if (a.kind === 'paperclip' || a.kind === 'binder_clip' || a.kind === 'polaroid') {
          hwSig += `|R:${a.id}:${a.x.toFixed(4)}:${a.y.toFixed(4)}:${a.width.toFixed(4)}:${a.height.toFixed(4)}:${a.rotation.toFixed(2)}:${a.protrudeEdge ?? ''}:${a.clipFinish ?? ''}`;
        }
      }

      if (hwSig !== lastHardwareSig) {
        lastHardwareSig = hwSig;
        for (let h = 0; h < hardwarePool.length; h++) {
          hardwarePool[h].root.visible = false;
        }
        let hwCursor = 0;

        const placeFaceHardware = (
          atts: JournalAttachment[],
          side: 'left' | 'right',
          baseZ: number
        ) => {
          for (let i = 0; i < atts.length; i++) {
            const att = atts[i];
            if (
              att.kind !== 'paperclip' &&
              att.kind !== 'binder_clip' &&
              att.kind !== 'polaroid'
            ) {
              continue;
            }
            const slot = ensureHardwareSlot(hwCursor++);
            slot.root.visible = true;
            slot.paperclipMesh.visible = att.kind === 'paperclip';
            slot.binderGroup.visible = att.kind === 'binder_clip';
            slot.polaroidMesh.visible = att.kind === 'polaroid';

            let nx = att.x;
            let ny = att.y;
            if (att.protrudeEdge === 'top') ny = 0.015;
            else if (att.protrudeEdge === 'bottom') ny = 0.985;
            else if (att.protrudeEdge === 'left') nx = 0.015;
            else if (att.protrudeEdge === 'right') nx = 0.985;

            const u = side === 'right' ? clamp01(nx) : clamp01(1 - nx);
            const lx = side === 'right' ? nx * PAGE_W : (nx - 1) * PAGE_W;
            const ly = (0.5 - ny) * PAGE_H;
            const lz = baseZ + restingArchZ(u) + 0.0012;

            slot.root.position.set(lx, ly, lz);
            slot.root.rotation.set(0, 0, -(att.rotation * Math.PI) / 180);

            if (att.kind === 'paperclip') {
              const finish = att.clipFinish ?? 'silver';
              slot.paperclipMesh.material = finishMats[finish];
              const scaleFactor = clamp((att.height * PAGE_H) / 0.11, 0.75, 2.2);
              slot.paperclipMesh.scale.setScalar(scaleFactor);
              slot.paperclipMesh.position.set(0, 0, 0.002);
            } else if (att.kind === 'binder_clip') {
              const finish = att.clipFinish ?? 'matte-black';
              slot.binderBodyMesh.material = finishMats[finish];
              const handleMat = finish === 'brass' ? finishMats.brass : finishMats.silver;
              slot.binderHandleAMesh.material = handleMat;
              slot.binderHandleBMesh.material = handleMat;
              const scaleFactor = clamp((att.width * PAGE_W) / 0.12, 0.75, 2.2);
              slot.binderGroup.scale.setScalar(scaleFactor);
              slot.binderGroup.position.set(0, 0, 0.016);
            } else if (att.kind === 'polaroid') {
              slot.polaroidMesh.scale.set(
                Math.max(0.05, att.width * PAGE_W),
                Math.max(0.05, att.height * PAGE_H),
                1
              );
              slot.polaroidMesh.position.set(0, 0, 0);
            }
          }
        };

        if (leftHwPage > 0) {
          placeFaceHardware(leftAtts, 'left', leftRestingMesh.position.z);
        }
        if (rightHwPage > 0) {
          placeFaceHardware(rightAtts, 'right', rightRestingMesh.position.z);
        }
        needsShadowUpdate = true;
      }

      // 4. Update 3-slot deformable turning sheets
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
          const frontComposed = cottonComposer.getFaceTextures(sheet.front, wakeLoop);
          const backComposed = cottonComposer.getFaceTextures(sheet.back, wakeLoop);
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

      // 5. Update Dynamic Radial 3D Fan-Out Pool
      const showFanMeshes = fanW > 0.004;
      for (let i = 0; i < activeSheetCount; i++) {
        const slot = fanPool[i];
        if (!showFanMeshes) {
          slot.frontMesh.visible = false;
          slot.backMesh.visible = false;
          slot.lastDeformP = -1;
          continue;
        }

        const sheet = activeSheetsData[i];
        if (!slot.texturesBound) {
          slot.texturesBound = true;
          const frontComposed = cottonComposer.getFaceTextures(sheet.front, wakeLoop);
          const backComposed = cottonComposer.getFaceTextures(sheet.back, wakeLoop);
          slot.frontMat.map = frontComposed.map;
          slot.backMat.map = backComposed.backMap;
        }

        const tSpread = activeSheetCount > 1 ? i / (activeSheetCount - 1) : 0.5;
        const fanProgress = 0.06 + tSpread * 0.88;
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

          const pluckOffset = pluck * 0.04 * fanW;
          const angle = Math.PI * p;
          const px = Math.cos(angle) * pluckOffset * 0.65;
          const pz = pluckOffset;
          const py = pluck * 0.02 * fanW;
          slot.frontMesh.position.set(px, py, pz);
          slot.backMesh.position.set(px, py, pz);
          needsShadowUpdate = true;
        }

        slot.frontMesh.visible = true;
        slot.backMesh.visible = true;
      }

      if (
        frontOpen.value !== prevShadowFrontOpen ||
        backClose.value !== prevShadowBackClose ||
        fanAmount.value !== prevShadowFanAmount ||
        orbitYaw.value !== prevShadowOrbitYaw ||
        orbitPitch.value !== prevShadowOrbitPitch ||
        hoveredFanIndex !== prevShadowHoveredFan ||
        leftLandedCount !== prevShadowLeftCount ||
        rightRestCount !== prevShadowRightCount ||
        activeSheets.length > 0 ||
        prevShadowActiveCount > 0
      ) {
        needsShadowUpdate = true;
        prevShadowFrontOpen = frontOpen.value;
        prevShadowBackClose = backClose.value;
        prevShadowFanAmount = fanAmount.value;
        prevShadowOrbitYaw = orbitYaw.value;
        prevShadowOrbitPitch = orbitPitch.value;
        prevShadowHoveredFan = hoveredFanIndex;
        prevShadowLeftCount = leftLandedCount;
        prevShadowRightCount = rightRestCount;
      }
      prevShadowActiveCount = activeSheets.length;

      const turningNow =
        activeSheets.length > 0 ||
        (frontOpen.value > 0.002 && frontOpen.value < 0.998) ||
        (backClose.value > 0.002 && backClose.value < 0.998) ||
        (fanAmount.value > 0.004 && fanAmount.value < 0.996);
      if (turningNow !== wasTurningState) {
        wasTurningState = turningNow;
        setIsTurning(turningNow);
      }
    };

    const tick = (now: number) => {
      rafId = null;
      if (
        isPageHidden ||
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

        // Determine effective spring targets (accounting for active drag / hover / gating)
        // Gate front cover closing until sheet 0 clears right side
        const firstSheetCleared = activeSheetCount === 0 || sheetChannels[0].value < 0.45;
        const fDesiredTarget =
          frontOpen.target === 0 && !firstSheetCleared ? 1 : frontOpen.target;
        const fTarget =
          activeDrag?.activeKind === 'front'
            ? null
            : hoverFocus?.kind === 'front'
            ? hoverFocus.target
            : fDesiredTarget;

        if (fTarget !== null) {
          if (stepSpringChannel(frontOpen, fTarget, dt, true)) {
            stillMoving = true;
          }
        } else {
          stillMoving = true;
        }

        // Gate back cover closing until last sheet clears left side
        const lastSheetReady =
          activeSheetCount === 0 || sheetChannels[activeSheetCount - 1].value > 0.55;
        const bDesiredTarget =
          backClose.target === 1 && !lastSheetReady ? 0 : backClose.target;
        const bTarget =
          activeDrag?.activeKind === 'back'
            ? null
            : hoverFocus?.kind === 'back'
            ? hoverFocus.target
            : bDesiredTarget;

        if (bTarget !== null) {
          if (stepSpringChannel(backClose, bTarget, dt, true)) {
            stillMoving = true;
          }
        } else {
          stillMoving = true;
        }

        // Gate sheet turning until front cover opens past ~100deg (or back cover opens)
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

      if (fanDrag?.moved) {
        stillMoving = true;
      }

      // Chemical development fade-in refresh (~30fps) for recently snapped Polaroids
      const visiblePages: number[] = [];
      if (currentLeftPageNum !== null) visiblePages.push(currentLeftPageNum);
      if (currentRightPageNum !== null) visiblePages.push(currentRightPageNum);
      if (visiblePages.length > 0 && activeMode === 'turn') {
        const nowEpoch = Date.now();
        if (cottonComposer.hasDevelopingAttachments(visiblePages, nowEpoch)) {
          if (now - lastDevRefreshMs >= 32) {
            lastDevRefreshMs = now;
            cottonComposer.refreshDevelopingFaces(visiblePages, nowEpoch);
          }
          stillMoving = true;
        } else if (now - lastDevRefreshMs < 200 && lastDevRefreshMs > 0) {
          // Final crisp 100% developed paint pass
          lastDevRefreshMs = 0;
          cottonComposer.refreshDevelopingFaces(visiblePages, nowEpoch);
        }
      }

      updateCameraTransform();

      renderSceneState();
      if (needsShadowUpdate) {
        renderer.shadowMap.needsUpdate = true;
        needsShadowUpdate = false;
      }
      renderer.render(scene, camera);

      if (stillMoving || isDirty) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    // Raycast helper returning book-space role and normalized [u, v]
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

      // Open spread (1 .. activeSheetCount + 1)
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

    const raycastRestingPage = (
      clientX: number,
      clientY: number
    ): { side: 'left' | 'right'; pageNumber: number; nx: number; ny: number } | null => {
      const step = bookStepRef.current;
      if (step <= 0 || step >= activeMaxStep) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;

      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);

      raycastTargets.length = 0;
      if (rightRestingMesh.visible) raycastTargets.push(rightRestingMesh);
      if (leftRestingMesh.visible) raycastTargets.push(leftRestingMesh);
      if (raycastTargets.length === 0) return null;

      const hits = raycaster.intersectObjects(raycastTargets, false);
      if (hits.length === 0 || !hits[0].uv) return null;

      const turned = clamp(step - 1, 0, activeSheetCount);
      const isRight = hits[0].object === rightRestingMesh;
      const pageNumber = isRight
        ? turned < activeSheetCount
          ? activeSheetsData[turned].front.pageNumber
          : -1
        : turned > 0
        ? activeSheetsData[turned - 1].back.pageNumber
        : -1;
      if (pageNumber <= 0) return null;

      return {
        side: isRight ? 'right' : 'left',
        pageNumber,
        nx: clamp01(hits[0].uv.x),
        ny: clamp01(1 - hits[0].uv.y),
      };
    };

    const pageDragPlaneScratch = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const projectPointerToPageSide = (
      clientX: number,
      clientY: number,
      side: 'left' | 'right'
    ): { nx: number; ny: number } | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);

      const zPlane =
        side === 'right' ? rightRestingMesh.position.z : leftRestingMesh.position.z;
      pageDragPlaneScratch.set(new THREE.Vector3(0, 0, 1), -zPlane);
      if (!raycaster.ray.intersectPlane(pageDragPlaneScratch, raycastLocalPtScratch)) {
        return null;
      }
      bookGroup.worldToLocal(raycastLocalPtScratch);
      const nx =
        side === 'right'
          ? raycastLocalPtScratch.x / PAGE_W
          : (raycastLocalPtScratch.x + PAGE_W) / PAGE_W;
      const ny = 0.5 - raycastLocalPtScratch.y / PAGE_H;
      return { nx, ny };
    };

    const hitTestAttachment = (
      pageNumber: number,
      nx: number,
      ny: number
    ): JournalAttachment | null => {
      const list = cottonComposer.getFaceAttachments(pageNumber);
      if (list.length === 0) return null;
      const aspect = PAGE_W / PAGE_H;

      for (let i = list.length - 1; i >= 0; i--) {
        const att = list[i];
        let effX = att.x;
        let effY = att.y;
        if (att.kind === 'paperclip' || att.kind === 'binder_clip') {
          if (att.protrudeEdge === 'top') effY = 0.015;
          else if (att.protrudeEdge === 'bottom') effY = 0.985;
          else if (att.protrudeEdge === 'left') effX = 0.015;
          else if (att.protrudeEdge === 'right') effX = 0.985;
        }
        const dx = (nx - effX) * aspect;
        const dy = ny - effY;
        const rad = (-att.rotation * Math.PI) / 180;
        const cosR = Math.cos(rad);
        const sinR = Math.sin(rad);
        const lx = dx * cosR - dy * sinR;
        const ly = dx * sinR + dy * cosR;

        const halfW = Math.max(att.width * aspect * 0.5, 0.055);
        const halfH = Math.max(att.height * 0.5, 0.055);
        if (Math.abs(lx) <= halfW && Math.abs(ly) <= halfH) {
          return att;
        }
      }
      return null;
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

      if (activeMode === 'fan') {
        if (e.pointerType === 'touch' || prefersReducedMotion) return;
        const moveDx = e.clientX - lastHoverClientX;
        const moveDy = e.clientY - lastHoverClientY;
        if (moveDx * moveDx + moveDy * moveDy < 4) return;
        lastHoverClientX = e.clientX;
        lastHoverClientY = e.clientY;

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

      if (attachmentDrag && attachmentDrag.pointerId === e.pointerId) {
        const proj = projectPointerToPageSide(e.clientX, e.clientY, attachmentDrag.side);
        if (proj) {
          const dx = proj.nx - attachmentDrag.startNx;
          const dy = proj.ny - attachmentDrag.startNy;
          if (!attachmentDrag.moved && (Math.abs(dx) > 0.004 || Math.abs(dy) > 0.004)) {
            attachmentDrag.moved = true;
          }
          const nextX = clamp(attachmentDrag.startAttX + dx, 0.01, 0.99);
          const nextY = clamp(attachmentDrag.startAttY + dy, 0.01, 0.99);
          onUpdateAttachmentRef.current?.(attachmentDrag.attachmentId, {
            x: nextX,
            y: nextY,
          });
          setCursorMode('grabbing');
        }
        return;
      }

      if (activeDrag && activeDrag.pointerId === e.pointerId) {
        if (prefersReducedMotion) return;
        const dx = e.clientX - activeDrag.startX;
        const span = Math.max(150, rect.width * 0.36);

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
            // Dragging left -> advance forward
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
            // Dragging right -> turn backward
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
          // Progress velocity in [0..1] per second (+1 toward left, -1 toward right)
          activeDrag.velocity = -stepDx / span / dt;
          activeDrag.lastX = e.clientX;
          activeDrag.lastTime = now;

          if (rect.height > 0) {
            activeDrag.grabV = clamp01(1 - (e.clientY - rect.top) / rect.height);
          }

          const rawNorm = -dx / span; // + when dragging left, - when dragging right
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

      if (e.pointerType === 'touch' || prefersReducedMotion) return;

      const moveDx = e.clientX - lastHoverClientX;
      const moveDy = e.clientY - lastHoverClientY;
      if (moveDx * moveDx + moveDy * moveDy < 4) return;
      lastHoverClientX = e.clientX;
      lastHoverClientY = e.clientY;

      if (designModeRef.current && !wasTurningState) {
        const restHit = raycastRestingPage(e.clientX, e.clientY);
        if (restHit) {
          const attHit = hitTestAttachment(restHit.pageNumber, restHit.nx, restHit.ny);
          if (attHit) {
            setCursorMode('grab');
            if (hoverFocus !== null) {
              hoverFocus = null;
              wakeLoop();
            }
            return;
          }
        }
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

      if (designModeRef.current && !wasTurningState) {
        const restHit = raycastRestingPage(e.clientX, e.clientY);
        if (restHit) {
          const attHit = hitTestAttachment(restHit.pageNumber, restHit.nx, restHit.ny);
          if (attHit) {
            hoverFocus = null;
            onSelectAttachmentRef.current?.(attHit.id);
            const proj = projectPointerToPageSide(e.clientX, e.clientY, restHit.side);
            renderer.domElement.setPointerCapture(e.pointerId);
            attachmentDrag = {
              pointerId: e.pointerId,
              attachmentId: attHit.id,
              side: restHit.side,
              pageNumber: restHit.pageNumber,
              startAttX: attHit.x,
              startAttY: attHit.y,
              startNx: proj ? proj.nx : restHit.nx,
              startNy: proj ? proj.ny : restHit.ny,
              moved: false,
            };
            setCursorMode('grabbing');
            return;
          }
          if (selectedAttachmentIdRef.current !== null) {
            onSelectAttachmentRef.current?.(null);
          }
        } else if (selectedAttachmentIdRef.current !== null) {
          onSelectAttachmentRef.current?.(null);
        }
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
      if (attachmentDrag && attachmentDrag.pointerId === e.pointerId) {
        attachmentDrag = null;
        lastHoverClientX = Number.NaN;
        lastHoverClientY = Number.NaN;
        if (renderer.domElement.hasPointerCapture(e.pointerId)) {
          renderer.domElement.releasePointerCapture(e.pointerId);
        }
        setCursorMode('grab');
        return;
      }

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

      // Tap / Click turn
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
        if (!fanDrag) {
          setCursorMode('default');
        }
        if (hoveredFanIndex !== -1) {
          hoveredFanIndex = -1;
          wakeLoop();
        }
        return;
      }
      if (!activeDrag) {
        setCursorMode('default');
      }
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
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.setSize(viewportW, viewportH);
      updateCameraTransform();
      renderSceneState();
      renderer.shadowMap.needsUpdate = true;
      needsShadowUpdate = false;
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

    // Initial synchronous frame render
    updateCameraTransform();
    renderSceneState();
    if (needsShadowUpdate) {
      renderer.shadowMap.needsUpdate = true;
      needsShadowUpdate = false;
    }
    renderer.render(scene, camera);

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      stepActionsRef.current = null;
      motionQuery?.removeEventListener('change', handleMotionChange);
      ro.disconnect();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      canvasEl.removeEventListener('pointermove', handlePointerMove);
      canvasEl.removeEventListener('pointerdown', handlePointerDown);
      canvasEl.removeEventListener('pointerup', finishPointer);
      canvasEl.removeEventListener('pointercancel', finishPointer);
      canvasEl.removeEventListener('pointerleave', handlePointerLeave);

      frontCoverGeo.dispose();
      backCoverGeo.dispose();
      spine.geometry.dispose();
      leftBlockGeo.dispose();
      rightBlockGeo.dispose();
      leftRestingGrid.geometry.dispose();
      rightRestingGrid.geometry.dispose();
      deskShadowGeo.dispose();
      deskShadowMat.dispose();
      hitPlaneGeo.dispose();
      hitPlaneMat.dispose();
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

      paperclipGeo.dispose();
      binderBodyGeo.dispose();
      binderHandleGeo.dispose();
      polaroidFrameGeo.dispose();
      finishMats.silver.dispose();
      finishMats.brass.dispose();
      finishMats['matte-black'].dispose();
      polaroidCardMat.dispose();

      placeholderTex.dispose();
      cottonComposer.dispose();
      leatherMaterials.dispose();
      softboxLight.dispose();
      envRT.dispose();
      roomEnv.dispose();
      pmremGenerator.dispose();
      renderer.dispose();

      if (canvasEl.parentElement === container) {
        container.removeChild(canvasEl);
      }
    };
  }, [announceStep]);

  // Keyboard Left/Right Arrow Navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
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

  // Sync external Turn / Fan mode prop transitions
  useEffect(() => {
    stepActionsRef.current?.setMode(mode, true);
  }, [mode]);

  // Handle external Close button requests
  useEffect(() => {
    if (closeRequestNonce > 0 && closeRequestNonce !== prevCloseNonceRef.current) {
      prevCloseNonceRef.current = closeRequestNonce;
      stepActionsRef.current?.closeJournal();
    }
  }, [closeRequestNonce]);

  // Dynamic sheetCount rebuild without tearing down WebGL
  useEffect(() => {
    stepActionsRef.current?.setSheetCount(sheetCountProp);
  }, [sheetCountProp]);

  // Sync attachments & selection state into cottonPageComposer and 3D hardware
  useEffect(() => {
    stepActionsRef.current?.syncAttachments(attachments, selectedAttachmentId);
  }, [attachments, selectedAttachmentId]);

  if (webglUnsupported) {
    return (
      <div
        className="leather-journal-stage leather-journal-stage--fallback"
        data-book-step={bookStep}
        data-total-steps={totalSteps}
        data-turning="false"
        aria-label="Interactive leather journal"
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
      aria-label="Interactive 3D leather memory journal"
    />
  );
}
