import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';

export type MicroGrainVariant = 'porcelain' | 'wax' | 'anodized';

export interface StudioSoftboxOptions {
  color?: number;
  intensity: number;
  width: number;
  height: number;
  position: [number, number, number];
  lookAt?: [number, number, number];
}

let rectAreaInitialized = false;

/**
 * Idempotently initializes Three.js LTC lookup textures required for
 * physically calibrated RectAreaLight reflections on standard/physical materials.
 */
export function initRectAreaLight(): void {
  if (rectAreaInitialized) return;
  RectAreaLightUniformsLib.init();
  rectAreaInitialized = true;
}

/**
 * Deterministic 2D integer hash returning a normalized float in [0, 1).
 */
function hash2D(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/**
 * Generates a seamlessly tileable 256x256 procedural micro-roughness CanvasTexture
 * calibrated for porcelain glaze, organic beeswax, or bead-blasted anodized metal.
 */
export function createMicroGrainRoughnessTexture(
  variant: MicroGrainVariant,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const imageData = ctx.createImageData(size, size);
    const data = imageData.data;
    const tau = Math.PI * 2;

    for (let y = 0; y < size; y++) {
      const v = (y / size) * tau;
      for (let x = 0; x < size; x++) {
        const u = (x / size) * tau;
        let value = 232;

        if (variant === 'porcelain') {
          // Fine mineral glaze undulation + subtle bisque micro-pores
          const wave =
            Math.sin(u * 2 + v * 1) * 4 +
            Math.cos(u * 5 - v * 4) * 3 +
            Math.sin(u * 11 + v * 9) * 2;
          const pore = hash2D(x, y, 17);
          const fine = pore < 0.035 ? -18 : (pore - 0.5) * 10;
          value = 236 + wave + fine;
        } else if (variant === 'wax') {
          // Organic beeswax pooling + soft stippled micro-grain
          const swirl =
            Math.sin(u * 2 + Math.cos(v * 2)) * 8 +
            Math.cos(v * 3 - u * 2) * 6 +
            Math.sin(u * 7 + v * 6) * 4;
          const stipple = (hash2D(x, y, 43) - 0.5) * 16;
          const pit = hash2D(x >> 1, y >> 1, 71) < 0.08 ? -10 : 0;
          value = 228 + swirl + stipple + pit;
        } else {
          // Anodized fine bead-blast + subtle horizontal micro-brushing
          const streak =
            Math.sin(v * 24 + u * 1) * 5 +
            Math.cos(v * 53 - u * 2) * 4 +
            Math.sin(v * 97 + u * 3) * 3;
          const bead = (hash2D(x, y, 97) - 0.5) * 18;
          value = 230 + streak + bead;
        }

        const clamped = Math.max(175, Math.min(255, Math.round(value)));
        const idx = (y * size + x) * 4;
        data[idx] = clamped;
        data[idx + 1] = clamped;
        data[idx + 2] = clamped;
        data[idx + 3] = 255;
      }
    }

    ctx.putImageData(imageData, 0, 0);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  const repeat = variant === 'anodized' ? 3 : 2;
  texture.repeat.set(repeat, repeat);
  texture.anisotropy = Math.max(1, maxAnisotropy);
  texture.needsUpdate = true;
  return texture;
}

/**
 * Adds a calibrated rectangular studio softbox (THREE.RectAreaLight) to the scene
 * and returns it for lifecycle disposal on unmount.
 */
export function addStudioSoftbox(
  scene: THREE.Scene,
  opts: StudioSoftboxOptions
): THREE.RectAreaLight {
  initRectAreaLight();
  const light = new THREE.RectAreaLight(
    opts.color ?? 0xffffff,
    opts.intensity,
    opts.width,
    opts.height
  );
  light.position.set(opts.position[0], opts.position[1], opts.position[2]);
  const target = opts.lookAt ?? [0, 0, 0];
  light.lookAt(target[0], target[1], target[2]);
  scene.add(light);
  return light;
}
