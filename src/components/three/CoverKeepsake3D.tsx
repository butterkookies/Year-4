import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  addStudioSoftbox,
  createMicroGrainRoughnessTexture,
  initRectAreaLight,
} from './studioHelpers';

interface MedallionTextures {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

function createMedallionTextures(maxAnisotropy: number): MedallionTextures {
  const size = 512;
  const center = size / 2;

  // Color / albedo canvas
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');

  // Bump / engraving heightmap canvas (white = raised, dark = recessed)
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  if (cCtx && bCtx) {
    // Warm porcelain base
    const grad = cCtx.createRadialGradient(
      center * 0.85,
      center * 0.8,
      20,
      center,
      center,
      size * 0.52
    );
    grad.addColorStop(0, '#fcfbf8');
    grad.addColorStop(0.65, '#f2f0ea');
    grad.addColorStop(1, '#e4e1d9');
    cCtx.fillStyle = grad;
    cCtx.fillRect(0, 0, size, size);

    // Subtle matte grain on porcelain
    for (let i = 0; i < 1800; i++) {
      const gx = ((i * 73) % size);
      const gy = ((i * 197) % size);
      cCtx.fillStyle = i % 2 === 0 ? 'rgba(29,29,27,0.015)' : 'rgba(255,255,255,0.025)';
      cCtx.fillRect(gx, gy, 1.5, 1.5);
    }

    // Neutral flat bump base
    bCtx.fillStyle = '#d8d8d8';
    bCtx.fillRect(0, 0, size, size);

    // Outer & inner hairline engraved rings
    const drawEngravedRing = (radius: number, lineWidth: number, colorAlpha: number) => {
      cCtx.beginPath();
      cCtx.arc(center, center, radius, 0, Math.PI * 2);
      cCtx.strokeStyle = `rgba(110, 108, 102, ${colorAlpha})`;
      cCtx.lineWidth = lineWidth;
      cCtx.stroke();

      bCtx.beginPath();
      bCtx.arc(center, center, radius, 0, Math.PI * 2);
      bCtx.strokeStyle = '#707070';
      bCtx.lineWidth = lineWidth + 1;
      bCtx.stroke();
    };

    drawEngravedRing(212, 2.2, 0.34);
    drawEngravedRing(196, 1.2, 0.22);

    // Delicate 12-hour hairline ticks around the perimeter
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2 - Math.PI / 2;
      const innerR = i % 3 === 0 ? 180 : 187;
      const outerR = 194;
      const x1 = center + Math.cos(angle) * innerR;
      const y1 = center + Math.sin(angle) * innerR;
      const x2 = center + Math.cos(angle) * outerR;
      const y2 = center + Math.sin(angle) * outerR;

      cCtx.beginPath();
      cCtx.moveTo(x1, y1);
      cCtx.lineTo(x2, y2);
      cCtx.strokeStyle = i % 3 === 0 ? 'rgba(85, 84, 79, 0.36)' : 'rgba(115, 113, 108, 0.22)';
      cCtx.lineWidth = i % 3 === 0 ? 2 : 1.2;
      cCtx.stroke();

      bCtx.beginPath();
      bCtx.moveTo(x1, y1);
      bCtx.lineTo(x2, y2);
      bCtx.strokeStyle = '#858585';
      bCtx.lineWidth = 2;
      bCtx.stroke();
    }

    // Engraved Roman numeral "IV"
    cCtx.textAlign = 'center';
    cCtx.textBaseline = 'middle';
    cCtx.font = 'italic 500 132px "Cormorant Garamond", Georgia, "Times New Roman", serif';

    // Subtle light catch on lower rim of engraving
    cCtx.fillStyle = 'rgba(255, 255, 255, 0.68)';
    cCtx.fillText('IV', center + 1.5, center + 6.5);

    // Recessed warm graphite-silver ink tone
    cCtx.fillStyle = '#75736c';
    cCtx.fillText('IV', center, center + 4);

    // Bump recess for "IV"
    bCtx.textAlign = 'center';
    bCtx.textBaseline = 'middle';
    bCtx.font = 'italic 500 132px "Cormorant Garamond", Georgia, "Times New Roman", serif';
    bCtx.fillStyle = '#383838';
    bCtx.fillText('IV', center, center + 4);

    // Subtle micro-caption below "IV"
    cCtx.font = '500 16px "JetBrains Mono", ui-monospace, monospace';
    cCtx.fillStyle = 'rgba(104, 103, 99, 0.42)';
    cCtx.fillText('YEAR FOUR', center, center + 88);

    bCtx.font = '500 16px "JetBrains Mono", ui-monospace, monospace';
    bCtx.fillStyle = '#8c8c8c';
    bCtx.fillText('YEAR FOUR', center, center + 88);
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

function createContactShadowTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      4,
      size / 2,
      size / 2,
      size / 2
    );
    grad.addColorStop(0, 'rgba(29, 29, 27, 0.24)');
    grad.addColorStop(0.38, 'rgba(29, 29, 27, 0.11)');
    grad.addColorStop(0.72, 'rgba(29, 29, 27, 0.03)');
    grad.addColorStop(1, 'rgba(29, 29, 27, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = Math.max(1, maxAnisotropy);
  return texture;
}

function KeepsakeFallbackSvg() {
  return (
    <div className="cover-keepsake__fallback" aria-hidden="true">
      <svg
        viewBox="0 0 280 280"
        className="cover-keepsake__fallback-svg"
        role="img"
        aria-label="Interlocking silver and porcelain Year IV keepsake emblem"
      >
        <defs>
          <radialGradient id="keepsakeShadow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="rgba(29, 29, 27, 0.18)" />
            <stop offset="65%" stopColor="rgba(29, 29, 27, 0.05)" />
            <stop offset="100%" stopColor="rgba(29, 29, 27, 0)" />
          </radialGradient>
          <linearGradient id="silverBand" x1="15%" y1="10%" x2="85%" y2="90%">
            <stop offset="0%" stopColor="#f3f3f0" />
            <stop offset="38%" stopColor="#c9c8c2" />
            <stop offset="70%" stopColor="#ecebe6" />
            <stop offset="100%" stopColor="#a9a8a1" />
          </linearGradient>
          <linearGradient id="porcelainBand" x1="80%" y1="15%" x2="20%" y2="85%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="55%" stopColor="#f1efe9" />
            <stop offset="100%" stopColor="#dddad2" />
          </linearGradient>
          <radialGradient id="medallionFace" cx="42%" cy="36%" r="60%">
            <stop offset="0%" stopColor="#fcfbf8" />
            <stop offset="70%" stopColor="#efede7" />
            <stop offset="100%" stopColor="#dedbd2" />
          </radialGradient>
        </defs>

        {/* Soft ground contact shadow */}
        <ellipse cx="140" cy="242" rx="76" ry="14" fill="url(#keepsakeShadow)" />

        {/* Outer porcelain ellipse */}
        <g transform="rotate(-24 140 132)">
          <ellipse
            cx="140"
            cy="132"
            rx="94"
            ry="54"
            fill="none"
            stroke="url(#porcelainBand)"
            strokeWidth="12"
          />
          <ellipse
            cx="140"
            cy="132"
            rx="94"
            ry="54"
            fill="none"
            stroke="rgba(29, 29, 27, 0.1)"
            strokeWidth="1"
          />
        </g>

        {/* Satin-silver interlocking ring */}
        <g transform="rotate(28 140 132)">
          <ellipse
            cx="140"
            cy="132"
            rx="98"
            ry="52"
            fill="none"
            stroke="url(#silverBand)"
            strokeWidth="9"
          />
          <ellipse
            cx="140"
            cy="132"
            rx="98"
            ry="52"
            fill="none"
            stroke="rgba(255, 255, 255, 0.65)"
            strokeWidth="1.2"
          />
        </g>

        {/* Central engraved medallion */}
        <circle
          cx="140"
          cy="132"
          r="50"
          fill="url(#medallionFace)"
          stroke="url(#silverBand)"
          strokeWidth="4.5"
        />
        <circle
          cx="140"
          cy="132"
          r="42"
          fill="none"
          stroke="rgba(29, 29, 27, 0.16)"
          strokeWidth="0.9"
        />
        <text
          x="140"
          y="141"
          textAnchor="middle"
          fontFamily="'Cormorant Garamond', Georgia, serif"
          fontStyle="italic"
          fontWeight="500"
          fontSize="34"
          fill="#686763"
        >
          IV
        </text>
      </svg>
    </div>
  );
}

export function CoverKeepsake3D() {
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

    const initialWidth = Math.max(container.clientWidth, 220);
    const initialHeight = Math.max(container.clientHeight, 220);
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    renderer.setPixelRatio(dpr);
    renderer.setSize(initialWidth, initialHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, initialWidth / initialHeight, 0.1, 30);
    camera.position.set(0, 0.18, 5.15);
    camera.lookAt(0, -0.04, 0);

    // Studio environment reflections via RoomEnvironment + PMREMGenerator
    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
    initRectAreaLight();

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    pmremGenerator.compileEquirectangularShader();
    const roomEnv = new RoomEnvironment();
    const envRT = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;

    // Gentle directional studio accent lights + softbox reflection across satin-silver rings
    const hemiLight = new THREE.HemisphereLight(0xffffff, 0xdedbd2, 0.45);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfffdf8, 1.1);
    keyLight.position.set(2.8, 3.6, 3.4);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xe5e6e2, 0.55);
    rimLight.position.set(-3.2, 1.2, -2.5);
    scene.add(rimLight);

    const softboxLight = addStudioSoftbox(scene, {
      color: 0xfffcf5,
      intensity: 3.2,
      width: 3.6,
      height: 1.4,
      position: [-2.4, 2.2, 3.0],
      lookAt: [0, 0.08, 0],
    });

    // Track disposable resources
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

    // PBR Materials
    const satinSilverMat = registerMat(
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#e6e5e0'),
        metalness: 0.9,
        roughness: 0.23,
        clearcoat: 0.22,
        clearcoatRoughness: 0.28,
        envMapIntensity: 1.25,
      })
    );

    const porcelainRoughnessTex = createMicroGrainRoughnessTexture('porcelain', maxAnisotropy);
    textures.push(porcelainRoughnessTex);

    const porcelainMat = registerMat(
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#f7f5f0'),
        metalness: 0.02,
        roughness: 0.36,
        roughnessMap: porcelainRoughnessTex,
        clearcoat: 0.58,
        clearcoatRoughness: 0.2,
        sheen: 0.32,
        sheenRoughness: 0.55,
        sheenColor: new THREE.Color('#ffffff'),
        envMapIntensity: 0.92,
      })
    );

    const medallionTextures = createMedallionTextures(maxAnisotropy);
    textures.push(medallionTextures.map, medallionTextures.bumpMap);

    const medallionFaceMat = registerMat(
      new THREE.MeshPhysicalMaterial({
        map: medallionTextures.map,
        bumpMap: medallionTextures.bumpMap,
        bumpScale: 0.024,
        roughnessMap: porcelainRoughnessTex,
        metalness: 0.02,
        roughness: 0.42,
        clearcoat: 0.24,
        clearcoatRoughness: 0.36,
        sheen: 0.12,
        sheenRoughness: 0.55,
        sheenColor: new THREE.Color('#ffffff'),
        envMapIntensity: 0.95,
      })
    );

    const medallionBackMat = registerMat(
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#f1efe9'),
        roughnessMap: porcelainRoughnessTex,
        metalness: 0.02,
        roughness: 0.42,
        clearcoat: 0.24,
        clearcoatRoughness: 0.36,
        sheen: 0.12,
        sheenRoughness: 0.55,
        sheenColor: new THREE.Color('#ffffff'),
        envMapIntensity: 0.9,
      })
    );

    // Keepsake sculptural hierarchy
    const keepsakePivot = new THREE.Group();
    keepsakePivot.position.set(0, 0.08, 0);
    scene.add(keepsakePivot);

    // 1. Outer Satin-Silver Ring
    const outerSilverGeo = registerGeo(new THREE.TorusGeometry(1.04, 0.062, 40, 120));
    const outerSilverMesh = new THREE.Mesh(outerSilverGeo, satinSilverMat);
    outerSilverMesh.rotation.set(0.52, -0.34, 0.28);
    keepsakePivot.add(outerSilverMesh);

    // 2. Interlocking Warm Porcelain Ring
    const porcelainRingGeo = registerGeo(new THREE.TorusGeometry(0.86, 0.082, 40, 120));
    const porcelainRingMesh = new THREE.Mesh(porcelainRingGeo, porcelainMat);
    porcelainRingMesh.rotation.set(-0.56, 0.48, -0.32);
    keepsakePivot.add(porcelainRingMesh);

    // 3. Delicate Inner Satin-Silver Halo
    const innerHaloGeo = registerGeo(new THREE.TorusGeometry(0.66, 0.018, 24, 96));
    const innerHaloMesh = new THREE.Mesh(innerHaloGeo, satinSilverMat);
    innerHaloMesh.rotation.set(0.18, 0.14, 0);
    keepsakePivot.add(innerHaloMesh);

    // 4. Central Engraved "IV" Medallion Locket
    const medallionGroup = new THREE.Group();
    keepsakePivot.add(medallionGroup);

    const discGeo = registerGeo(new THREE.CylinderGeometry(0.5, 0.5, 0.072, 72));
    // Cylinder side -> satin silver, top (+Y) -> engraved face, bottom (-Y) -> porcelain back
    const medallionDisc = new THREE.Mesh(discGeo, [
      satinSilverMat,
      medallionFaceMat,
      medallionBackMat,
    ]);
    // Rotate cylinder so top face points toward +Z camera
    medallionDisc.rotation.x = Math.PI / 2;
    medallionGroup.add(medallionDisc);

    // Beveled satin-silver bezel collar around the medallion
    const bezelGeo = registerGeo(new THREE.TorusGeometry(0.505, 0.022, 24, 96));
    const bezelMesh = new THREE.Mesh(bezelGeo, satinSilverMat);
    bezelMesh.position.z = 0.024;
    medallionGroup.add(bezelMesh);

    const backBezelMesh = new THREE.Mesh(bezelGeo, satinSilverMat);
    backBezelMesh.position.z = -0.024;
    medallionGroup.add(backBezelMesh);

    // Top locket bail loop
    const bailGeo = registerGeo(new THREE.TorusGeometry(0.085, 0.018, 18, 48));
    const bailMesh = new THREE.Mesh(bailGeo, satinSilverMat);
    bailMesh.position.set(0, 0.57, 0);
    bailMesh.rotation.y = Math.PI / 2;
    medallionGroup.add(bailMesh);

    // 5. Soft Ground Contact Shadow
    const shadowTex = createContactShadowTexture(maxAnisotropy);
    textures.push(shadowTex);
    const shadowGeo = registerGeo(new THREE.PlaneGeometry(3.1, 3.1));
    const shadowMat = registerMat(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      })
    );
    const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.set(0, -1.26, 0);
    scene.add(shadowPlane);

    // Pointer-reactive tilt + slow organic float
    const targetPointer = new THREE.Vector2(0, 0);
    const currentPointer = new THREE.Vector2(0, 0);
    let elapsed = 0;
    let lastTime = performance.now();
    let rafId: number | null = null;

    const applyPose = (time: number, pointerX: number, pointerY: number) => {
      const floatY = isReducedMotion ? 0 : Math.sin(time * 0.92) * 0.068;
      const idleYaw = isReducedMotion ? -0.18 : Math.sin(time * 0.38) * 0.24 - 0.1;
      const idlePitch = isReducedMotion ? 0.08 : Math.cos(time * 0.31) * 0.07 + 0.06;

      keepsakePivot.position.y = 0.08 + floatY;
      keepsakePivot.rotation.y = idleYaw + pointerX * 0.28;
      keepsakePivot.rotation.x = idlePitch + pointerY * 0.18;
      keepsakePivot.rotation.z = isReducedMotion ? 0 : Math.sin(time * 0.27) * 0.035;

      if (!isReducedMotion) {
        outerSilverMesh.rotation.z = 0.28 + Math.sin(time * 0.45) * 0.08;
        porcelainRingMesh.rotation.z = -0.32 - Math.cos(time * 0.4) * 0.07;
        innerHaloMesh.rotation.y = 0.14 + Math.sin(time * 0.5) * 0.12;
      }

      // Shadow subtly responds to float height
      const shadowScale = 1 - floatY * 1.15;
      shadowPlane.scale.set(shadowScale, shadowScale * 0.65, 1);
      shadowMat.opacity = 0.78 - floatY * 1.6;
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
        currentPointer.lerp(targetPointer, 0.06);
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

    // Initial render
    renderStaticFrame();
    if (!isReducedMotion && !document.hidden) {
      startLoop();
    }

    const handleResize = () => {
      if (!renderer || !container) return;
      const w = Math.max(container.clientWidth, 160);
      const h = Math.max(container.clientHeight, 160);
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
      const normX = THREE.MathUtils.clamp((e.clientX - cx) / Math.max(window.innerWidth * 0.45, 180), -1, 1);
      const normY = THREE.MathUtils.clamp((e.clientY - cy) / Math.max(window.innerHeight * 0.45, 180), -1, 1);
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
      scene.remove(softboxLight);
      softboxLight.dispose();
      hemiLight.dispose();
      keyLight.dispose();
      rimLight.dispose();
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
      className="cover-keepsake"
      role="img"
      aria-label="Floating silver and porcelain Year IV keepsake emblem"
    >
      {useFallback ? (
        <KeepsakeFallbackSvg />
      ) : (
        <div ref={hostRef} className="cover-keepsake__canvas" />
      )}
    </div>
  );
}
