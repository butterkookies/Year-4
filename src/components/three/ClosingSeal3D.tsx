import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  addStudioSoftbox,
  createMicroGrainRoughnessTexture,
  initRectAreaLight,
} from './studioHelpers';

interface SealTextures {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

function createWaxSealTextures(maxAnisotropy: number): SealTextures {
  const size = 512;
  const center = size / 2;

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  if (cCtx && bCtx) {
    // Warm matte ivory/porcelain wax base
    const baseGrad = cCtx.createRadialGradient(
      center * 0.85,
      center * 0.82,
      20,
      center,
      center,
      size * 0.52
    );
    baseGrad.addColorStop(0, '#f7f4ed');
    baseGrad.addColorStop(0.62, '#ede9df');
    baseGrad.addColorStop(1, '#dfd9cd');
    cCtx.fillStyle = baseGrad;
    cCtx.fillRect(0, 0, size, size);

    // Subtle organic wax texture speckles
    for (let i = 0; i < 2200; i++) {
      const gx = (i * 89) % size;
      const gy = (i * 173) % size;
      cCtx.fillStyle = i % 3 === 0 ? 'rgba(29,29,27,0.014)' : 'rgba(255,255,255,0.025)';
      cCtx.fillRect(gx, gy, 1.8, 1.8);
    }

    // Recessed stamped well bump base (medium gray)
    bCtx.fillStyle = '#7c7c7c';
    bCtx.fillRect(0, 0, size, size);

    // Softly sloped outer rim elevation in bump map
    const rimGrad = bCtx.createRadialGradient(center, center, 165, center, center, 250);
    rimGrad.addColorStop(0, 'rgba(124, 124, 124, 0)');
    rimGrad.addColorStop(0.55, 'rgba(200, 200, 200, 0.65)');
    rimGrad.addColorStop(1, 'rgba(230, 230, 230, 0.9)');
    bCtx.fillStyle = rimGrad;
    bCtx.fillRect(0, 0, size, size);

    // Subtle tonal depth inside stamped well
    const wellShadow = cCtx.createRadialGradient(center, center, 80, center, center, 205);
    wellShadow.addColorStop(0, 'rgba(255, 255, 255, 0)');
    wellShadow.addColorStop(0.84, 'rgba(140, 134, 122, 0.08)');
    wellShadow.addColorStop(1, 'rgba(120, 114, 102, 0.16)');
    cCtx.fillStyle = wellShadow;
    cCtx.fillRect(0, 0, size, size);

    // Raised inner fine ring (embossed)
    cCtx.beginPath();
    cCtx.arc(center, center, 168, 0, Math.PI * 2);
    cCtx.strokeStyle = 'rgba(255, 253, 249, 0.65)';
    cCtx.lineWidth = 3.5;
    cCtx.stroke();

    cCtx.beginPath();
    cCtx.arc(center, center, 165, 0, Math.PI * 2);
    cCtx.strokeStyle = 'rgba(128, 122, 112, 0.18)';
    cCtx.lineWidth = 1.5;
    cCtx.stroke();

    bCtx.beginPath();
    bCtx.arc(center, center, 168, 0, Math.PI * 2);
    bCtx.strokeStyle = '#dcdcdc';
    bCtx.lineWidth = 5;
    bCtx.stroke();

    // Subtle dotted beaded inner crest ring
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const rx = center + Math.cos(a) * 148;
      const ry = center + Math.sin(a) * 148;

      cCtx.beginPath();
      cCtx.arc(rx, ry, 2.2, 0, Math.PI * 2);
      cCtx.fillStyle = 'rgba(255, 253, 248, 0.55)';
      cCtx.fill();

      bCtx.beginPath();
      bCtx.arc(rx, ry, 2.8, 0, Math.PI * 2);
      bCtx.fillStyle = '#d4d4d4';
      bCtx.fill();
    }

    // Embossed "IV" crest (bright in bumpMap = raised relief)
    cCtx.textAlign = 'center';
    cCtx.textBaseline = 'middle';
    cCtx.font = 'italic 500 138px "Cormorant Garamond", Georgia, "Times New Roman", serif';

    // Subtle soft shadow underneath the raised wax letter
    cCtx.fillStyle = 'rgba(130, 124, 114, 0.22)';
    cCtx.fillText('IV', center + 2, center + 8);

    // Raised ivory-porcelain wax letter face
    cCtx.fillStyle = '#faf8f3';
    cCtx.fillText('IV', center, center + 4);

    // Raised relief in bumpMap
    bCtx.textAlign = 'center';
    bCtx.textBaseline = 'middle';
    bCtx.font = 'italic 500 138px "Cormorant Garamond", Georgia, "Times New Roman", serif';
    bCtx.fillStyle = '#fafafa';
    bCtx.fillText('IV', center, center + 4);

    // Tiny subtle arch caption
    cCtx.font = '500 15px "JetBrains Mono", ui-monospace, monospace';
    cCtx.fillStyle = 'rgba(116, 111, 102, 0.38)';
    cCtx.fillText('ALIAH · IV', center, center + 90);

    bCtx.font = '500 15px "JetBrains Mono", ui-monospace, monospace';
    bCtx.fillStyle = '#c8c8c8';
    bCtx.fillText('ALIAH · IV', center, center + 90);
  }

  const anisotropy = Math.max(1, maxAnisotropy);
  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = anisotropy;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.anisotropy = anisotropy;

  return { map, bumpMap };
}

function createOrganicWaxRimGeometry(): THREE.TorusGeometry {
  const geo = new THREE.TorusGeometry(0.86, 0.145, 32, 128);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const angle = Math.atan2(y, x);
    const r = Math.hypot(x, y);

    // Organic hand-poured wax variation around perimeter
    const wave =
      Math.sin(angle * 5 + 0.6) * 0.032 +
      Math.cos(angle * 8 - 1.1) * 0.018 +
      Math.sin(angle * 13 + 2.2) * 0.008;

    const scale = r > 0.0001 ? (r + wave) / r : 1;
    const zWave = Math.cos(angle * 6 + 0.3) * 0.012;
    pos.setXYZ(i, x * scale, y * scale, z + zWave);
  }

  geo.computeVertexNormals();
  return geo;
}

function createSealShadowTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      8,
      size / 2,
      size / 2,
      size / 2
    );
    grad.addColorStop(0, 'rgba(29, 29, 27, 0.2)');
    grad.addColorStop(0.52, 'rgba(29, 29, 27, 0.08)');
    grad.addColorStop(1, 'rgba(29, 29, 27, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = Math.max(1, maxAnisotropy);
  return texture;
}

function ClosingSealFallbackSvg() {
  return (
    <div className="closing-seal__fallback" aria-hidden="true">
      <svg
        viewBox="0 0 160 160"
        className="closing-seal__fallback-svg"
        role="img"
        aria-label="Embossed ivory wax seal with Roman numeral IV"
      >
        <defs>
          <radialGradient id="sealRimGrad" cx="38%" cy="32%" r="68%">
            <stop offset="0%" stopColor="#faf8f3" />
            <stop offset="58%" stopColor="#ebe7dc" />
            <stop offset="100%" stopColor="#d5cfc2" />
          </radialGradient>
          <radialGradient id="sealWellGrad" cx="42%" cy="38%" r="62%">
            <stop offset="0%" stopColor="#f5f2ea" />
            <stop offset="72%" stopColor="#e8e3d8" />
            <stop offset="100%" stopColor="#dcd6c9" />
          </radialGradient>
          <radialGradient id="sealDropShadow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="rgba(29, 29, 27, 0.16)" />
            <stop offset="100%" stopColor="rgba(29, 29, 27, 0)" />
          </radialGradient>
        </defs>

        <circle cx="80" cy="84" r="66" fill="url(#sealDropShadow)" />
        {/* Organic scalloped wax edge */}
        <path
          d="M80 16 C96 15, 114 21, 126 33 C138 45, 145 63, 143 81 C142 99, 136 116, 123 128 C110 140, 94 145, 76 143 C58 142, 41 136, 30 123 C19 110, 15 92, 18 74 C21 56, 27 40, 41 29 C53 19, 66 17, 80 16 Z"
          fill="url(#sealRimGrad)"
          stroke="rgba(29, 29, 27, 0.12)"
          strokeWidth="1"
        />
        <circle
          cx="80"
          cy="80"
          r="46"
          fill="url(#sealWellGrad)"
          stroke="rgba(255, 255, 255, 0.65)"
          strokeWidth="1.5"
        />
        <circle
          cx="80"
          cy="80"
          r="41"
          fill="none"
          stroke="rgba(29, 29, 27, 0.12)"
          strokeWidth="0.75"
          strokeDasharray="2 3"
        />
        <text
          x="80"
          y="89"
          textAnchor="middle"
          fontFamily="'Cormorant Garamond', Georgia, serif"
          fontStyle="italic"
          fontWeight="500"
          fontSize="36"
          fill="#6e6b63"
        >
          IV
        </text>
      </svg>
    </div>
  );
}

export function ClosingSeal3D() {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [useFallback, setUseFallback] = useState(false);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let isReducedMotion = motionQuery?.matches ?? false;

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setUseFallback(true);
      return;
    }

    const gl = renderer.getContext();
    if (!gl) {
      renderer.dispose();
      setUseFallback(true);
      return;
    }

    const initialWidth = Math.max(container.clientWidth, 120);
    const initialHeight = Math.max(container.clientHeight, 120);
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    renderer.setPixelRatio(dpr);
    renderer.setSize(initialWidth, initialHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(30, initialWidth / initialHeight, 0.1, 24);
    camera.position.set(0, 0.1, 4.4);
    camera.lookAt(0, 0, 0);

    // Studio environment
    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
    initRectAreaLight();

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    pmremGenerator.compileEquirectangularShader();
    const roomEnv = new RoomEnvironment();
    const envRT = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;

    // Raking studio key light + warm afternoon grazing softbox so embossed "IV" catches relief
    const hemiLight = new THREE.HemisphereLight(0xffffff, 0xd8d3c8, 0.5);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfffaf0, 1.25);
    keyLight.position.set(2.4, 2.8, 2.8);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xeae8e3, 0.45);
    fillLight.position.set(-2.5, -1.2, 2.0);
    scene.add(fillLight);

    const afternoonGrazingLight = addStudioSoftbox(scene, {
      color: 0xffebd1,
      intensity: 3.4,
      width: 1.8,
      height: 2.8,
      position: [3.2, 1.4, 1.35],
      lookAt: [0, 0, 0],
    });

    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    const textures: THREE.Texture[] = [];

    const registerGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      geometries.push(g);
      return g;
    };
    const registerMat = <T extends THREE.Material>(m: T): T => {
      materials.push(m);
      return m;
    };

    const sealTextures = createWaxSealTextures(maxAnisotropy);
    const waxRoughnessTex = createMicroGrainRoughnessTexture('wax', maxAnisotropy);
    textures.push(sealTextures.map, sealTextures.bumpMap, waxRoughnessTex);

    // Warm beeswax PBR materials
    const waxRimMat = registerMat(
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#efe8d8'),
        metalness: 0.0,
        roughness: 0.56,
        roughnessMap: waxRoughnessTex,
        clearcoat: 0.16,
        clearcoatRoughness: 0.44,
        sheen: 0.24,
        sheenRoughness: 0.65,
        sheenColor: new THREE.Color('#fff7e6'),
        envMapIntensity: 0.78,
      })
    );

    const waxFaceMat = registerMat(
      new THREE.MeshPhysicalMaterial({
        map: sealTextures.map,
        bumpMap: sealTextures.bumpMap,
        bumpScale: 0.074,
        metalness: 0.0,
        roughness: 0.52,
        roughnessMap: waxRoughnessTex,
        clearcoat: 0.16,
        clearcoatRoughness: 0.44,
        sheen: 0.24,
        sheenRoughness: 0.65,
        sheenColor: new THREE.Color('#fff7e6'),
        envMapIntensity: 0.82,
      })
    );

    const sealGroup = new THREE.Group();
    scene.add(sealGroup);

    // 1. Organic poured-wax rim
    const rimGeo = registerGeo(createOrganicWaxRimGeometry());
    const rimMesh = new THREE.Mesh(rimGeo, waxRimMat);
    sealGroup.add(rimMesh);

    // 2. Stamped inner wax body + embossed "IV" face
    const bodyGeo = registerGeo(new THREE.CylinderGeometry(0.84, 0.88, 0.19, 88));
    const bodyMesh = new THREE.Mesh(bodyGeo, [waxRimMat, waxFaceMat, waxRimMat]);
    bodyMesh.rotation.x = Math.PI / 2;
    sealGroup.add(bodyMesh);

    // 3. Subtle pressed inner wax collar
    const collarGeo = registerGeo(new THREE.TorusGeometry(0.7, 0.036, 24, 96));
    const collarMesh = new THREE.Mesh(collarGeo, waxRimMat);
    collarMesh.position.z = 0.092;
    sealGroup.add(collarMesh);

    // 4. Soft backdrop shadow plane
    const shadowTex = createSealShadowTexture(maxAnisotropy);
    textures.push(shadowTex);
    const shadowGeo = registerGeo(new THREE.PlaneGeometry(2.7, 2.7));
    const shadowMat = registerMat(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
      })
    );
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.position.set(0.06, -0.08, -0.35);
    scene.add(shadowMesh);

    const targetPointer = new THREE.Vector2(0, 0);
    const currentPointer = new THREE.Vector2(0, 0);
    let elapsed = 0;
    let lastTime = performance.now();
    let rafId: number | null = null;

    const applyPose = (time: number, pointerX: number, pointerY: number) => {
      const idleX = isReducedMotion ? -0.08 : Math.cos(time * 0.48) * 0.055 - 0.06;
      const idleY = isReducedMotion ? 0.1 : Math.sin(time * 0.42) * 0.09 + 0.08;

      sealGroup.rotation.x = idleX + pointerY * 0.22;
      sealGroup.rotation.y = idleY + pointerX * 0.24;
      sealGroup.rotation.z = isReducedMotion ? -0.04 : Math.sin(time * 0.33) * 0.025 - 0.04;
    };

    const renderStaticFrame = () => {
      applyPose(elapsed, currentPointer.x, currentPointer.y);
      renderer?.render(scene, camera);
    };

    const tick = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      if (!isReducedMotion) {
        elapsed += dt;
        currentPointer.lerp(targetPointer, 0.07);
      }

      applyPose(elapsed, currentPointer.x, currentPointer.y);
      renderer?.render(scene, camera);

      if (!isReducedMotion && !document.hidden) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };

    const startLoop = () => {
      if (rafId !== null || isReducedMotion || document.hidden) return;
      lastTime = performance.now();
      rafId = window.requestAnimationFrame(tick);
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    renderStaticFrame();
    if (!isReducedMotion && !document.hidden) {
      startLoop();
    }

    const handleResize = () => {
      if (!renderer || !container) return;
      const w = Math.max(container.clientWidth, 96);
      const h = Math.max(container.clientHeight, 96);
      const nextDpr = Math.min(window.devicePixelRatio || 1, 1.5);
      renderer.setPixelRatio(nextDpr);
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderStaticFrame();
    };

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => handleResize())
        : null;
    resizeObserver?.observe(container);
    window.addEventListener('resize', handleResize);

    const handlePointerMove = (e: PointerEvent) => {
      if (isReducedMotion) return;
      const rect = container.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const normX = THREE.MathUtils.clamp((e.clientX - cx) / Math.max(window.innerWidth * 0.4, 160), -1, 1);
      const normY = THREE.MathUtils.clamp((e.clientY - cy) / Math.max(window.innerHeight * 0.4, 160), -1, 1);
      targetPointer.set(normX, normY);
    };

    const handlePointerLeave = () => {
      targetPointer.set(0, 0);
    };

    const handleVisibility = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        renderStaticFrame();
        startLoop();
      }
    };

    const handleMotionChange = (e: MediaQueryListEvent) => {
      isReducedMotion = e.matches;
      if (isReducedMotion) {
        stopLoop();
        currentPointer.set(0, 0);
        targetPointer.set(0, 0);
        renderStaticFrame();
      } else {
        startLoop();
      }
    };

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      stopLoop();
      setUseFallback(true);
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    document.addEventListener('pointerleave', handlePointerLeave);
    document.addEventListener('visibilitychange', handleVisibility);
    motionQuery?.addEventListener('change', handleMotionChange);
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);

    return () => {
      stopLoop();
      resizeObserver?.disconnect();
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('pointerleave', handlePointerLeave);
      document.removeEventListener('visibilitychange', handleVisibility);
      motionQuery?.removeEventListener('change', handleMotionChange);
      renderer?.domElement.removeEventListener('webglcontextlost', handleContextLost);

      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
      scene.remove(afternoonGrazingLight);
      afternoonGrazingLight.dispose();
      hemiLight.dispose();
      keyLight.dispose();
      fillLight.dispose();
      scene.environment = null;
      envRT.dispose();
      roomEnv.dispose();
      pmremGenerator.dispose();
      renderer?.dispose();

      if (renderer?.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      className="closing-seal"
      role="img"
      aria-label="Embossed matte ivory wax seal bearing the Roman numeral IV"
    >
      {useFallback ? (
        <ClosingSealFallbackSvg />
      ) : (
        <div ref={hostRef} className="closing-seal__canvas" />
      )}
    </div>
  );
}
