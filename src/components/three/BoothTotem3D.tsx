import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  addStudioSoftbox,
  createMicroGrainRoughnessTexture,
  initRectAreaLight,
} from './studioHelpers';

export interface BoothTotem3DProps {
  modeLabel?: string;
  isConnected?: boolean;
}

function createNameplateTexture(label: string, maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#e2e0db';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle brushed hairline streaks
    ctx.strokeStyle = 'rgba(29, 29, 27, 0.04)';
    ctx.lineWidth = 1;
    for (let y = 4; y < canvas.height; y += 5) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(29, 29, 27, 0.68)';
    ctx.font = '500 26px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label.toUpperCase(), canvas.width / 2, canvas.height / 2 + 2);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.max(1, maxAnisotropy);
  texture.needsUpdate = true;
  return texture;
}

function createContactShadowTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 122);
    grad.addColorStop(0, 'rgba(29, 29, 27, 0.24)');
    grad.addColorStop(0.48, 'rgba(29, 29, 27, 0.11)');
    grad.addColorStop(1, 'rgba(29, 29, 27, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = Math.max(1, maxAnisotropy);
  texture.needsUpdate = true;
  return texture;
}

function createRoundedRectShape(width: number, height: number, radius: number): THREE.Shape {
  const shape = new THREE.Shape();
  const x = -width / 2;
  const y = -height / 2;
  const r = Math.min(radius, width / 2, height / 2);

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

export function BoothTotem3D({
  modeLabel = 'TWIN · IV',
  isConnected = false,
}: BoothTotem3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [fallback, setFallback] = useState(false);

  const modeLabelRef = useRef(modeLabel);
  modeLabelRef.current = modeLabel;
  const isConnectedRef = useRef(isConnected);
  isConnectedRef.current = isConnected;

  const nameplateMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const nameplateTexRef = useRef<THREE.CanvasTexture | null>(null);
  const indicatorMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const maxAnisotropyRef = useRef<number>(1);
  const renderOnceRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const container = mountRef.current;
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
      setFallback(true);
      return;
    }

    if (!renderer.getContext()) {
      renderer.dispose();
      setFallback(true);
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const width = Math.max(container.clientWidth || 280, 180);
    const height = Math.max(container.clientHeight || 220, 150);

    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 40);
    camera.position.set(0.18, 0.28, 5.25);
    camera.lookAt(0, 0.04, 0);

    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
    maxAnisotropyRef.current = maxAnisotropy;
    initRectAreaLight();

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    // Soft studio key + fill lights + softbox key catching convex dark glass lenses
    const keyLight = new THREE.DirectionalLight(0xfffdf8, 1.15);
    keyLight.position.set(3.2, 4.4, 4.8);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xf2f4f8, 0.55);
    rimLight.position.set(-3.6, 1.8, -2.5);
    scene.add(rimLight);

    const lensKeySoftbox = addStudioSoftbox(scene, {
      color: 0xfffef9,
      intensity: 3.6,
      width: 2.4,
      height: 1.4,
      position: [-2.2, 1.85, 3.4],
      lookAt: [0, 0.05, 0.5],
    });

    const disposables: {
      geometries: THREE.BufferGeometry[];
      materials: THREE.Material[];
      textures: THREE.Texture[];
    } = {
      geometries: [],
      materials: [],
      textures: [],
    };

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      disposables.geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      disposables.materials.push(m);
      return m;
    };
    const trackTex = <T extends THREE.Texture>(t: T): T => {
      disposables.textures.push(t);
      return t;
    };

    // Shared PBR Materials
    const anodizedRoughnessTex = trackTex(
      createMicroGrainRoughnessTexture('anodized', maxAnisotropy)
    );

    const matteWhiteMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf4f3ef,
        roughness: 0.74,
        roughnessMap: anodizedRoughnessTex,
        metalness: 0.04,
      })
    );

    const satinSilverMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd9d7d2,
        roughness: 0.25,
        roughnessMap: anodizedRoughnessTex,
        metalness: 0.84,
      })
    );

    const brushedDarkTrimMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x262624,
        roughness: 0.42,
        metalness: 0.35,
      })
    );

    const creviceAoMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x161614,
        roughness: 0.92,
        metalness: 0.05,
      })
    );

    const darkGlassMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x0b0e12,
        roughness: 0.05,
        metalness: 0.06,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        reflectivity: 0.98,
        ior: 1.54,
      })
    );

    const initialConnected = isConnectedRef.current;
    const indicatorMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: initialConnected ? 0x3b6e52 : 0x8a8883,
        emissive: initialConnected ? 0x234d36 : 0x000000,
        emissiveIntensity: initialConnected ? 0.55 : 0,
        roughness: 0.3,
        metalness: 0.2,
      })
    );
    indicatorMatRef.current = indicatorMat;

    const nameplateTex = createNameplateTexture(modeLabelRef.current, maxAnisotropy);
    nameplateTexRef.current = nameplateTex;
    const nameplateMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: nameplateTex,
        roughness: 0.35,
        metalness: 0.55,
      })
    );
    nameplateMatRef.current = nameplateMat;

    const totemGroup = new THREE.Group();
    totemGroup.position.set(0, 0.08, 0);
    scene.add(totemGroup);

    // Main twin-lens camera body (extruded rounded rectangle)
    const bodyShape = createRoundedRectShape(1.52, 2.08, 0.14);
    const bodyGeo = trackGeo(
      new THREE.ExtrudeGeometry(bodyShape, {
        depth: 0.78,
        bevelEnabled: true,
        bevelSegments: 4,
        steps: 1,
        bevelSize: 0.035,
        bevelThickness: 0.035,
      })
    );
    bodyGeo.center();
    const bodyMesh = new THREE.Mesh(bodyGeo, matteWhiteMat);
    totemGroup.add(bodyMesh);

    // Satin-silver top hood & bottom base plate
    const capShape = createRoundedRectShape(1.54, 0.16, 0.06);
    const capGeo = trackGeo(
      new THREE.ExtrudeGeometry(capShape, {
        depth: 0.82,
        bevelEnabled: true,
        bevelSegments: 2,
        steps: 1,
        bevelSize: 0.018,
        bevelThickness: 0.018,
      })
    );
    capGeo.center();

    const topCap = new THREE.Mesh(capGeo, satinSilverMat);
    topCap.position.set(0, 1.04, 0);
    totemGroup.add(topCap);

    const bottomBase = new THREE.Mesh(capGeo, satinSilverMat);
    bottomBase.position.set(0, -1.04, 0);
    totemGroup.add(bottomBase);

    // Engraved satin-silver front nameplate
    const plateGeo = trackGeo(new THREE.BoxGeometry(0.92, 0.21, 0.03));
    const plateMesh = new THREE.Mesh(plateGeo, nameplateMat);
    plateMesh.position.set(0, 0.78, 0.435);
    totemGroup.add(plateMesh);

    // Subtle status jewel on front top-right corner
    const jewelGeo = trackGeo(new THREE.CylinderGeometry(0.038, 0.038, 0.03, 24));
    jewelGeo.rotateX(Math.PI / 2);
    const jewelMesh = new THREE.Mesh(jewelGeo, indicatorMat);
    jewelMesh.position.set(0.56, 0.78, 0.435);
    totemGroup.add(jewelMesh);

    // Helper to build each analog TLR lens assembly
    const buildLensAssembly = (yPos: number, outerRadius: number, depth: number) => {
      const lensGroup = new THREE.Group();
      lensGroup.position.set(0, yPos, 0.43);

      // Subtle recessed dark ambient-occlusion crevice ring at barrel base
      const creviceGeo = trackGeo(
        new THREE.TorusGeometry(outerRadius * 1.032, 0.016, 16, 56)
      );
      const creviceMesh = new THREE.Mesh(creviceGeo, creviceAoMat);
      creviceMesh.position.z = 0.002;
      creviceMesh.scale.set(1, 1, 0.5);
      lensGroup.add(creviceMesh);

      // Outer satin-silver barrel
      const outerGeo = trackGeo(
        new THREE.CylinderGeometry(outerRadius, outerRadius * 1.03, depth, 48)
      );
      outerGeo.rotateX(Math.PI / 2);
      const outerMesh = new THREE.Mesh(outerGeo, satinSilverMat);
      outerMesh.position.z = depth / 2;
      lensGroup.add(outerMesh);

      // Precision bezel ring
      const ringGeo = trackGeo(
        new THREE.TorusGeometry(outerRadius * 0.94, 0.022, 16, 48)
      );
      const ringMesh = new THREE.Mesh(ringGeo, satinSilverMat);
      ringMesh.position.z = depth;
      lensGroup.add(ringMesh);

      // Matte charcoal inner baffle
      const baffleGeo = trackGeo(
        new THREE.CylinderGeometry(outerRadius * 0.84, outerRadius * 0.76, depth * 0.7, 40)
      );
      baffleGeo.rotateX(Math.PI / 2);
      const baffleMesh = new THREE.Mesh(baffleGeo, brushedDarkTrimMat);
      baffleMesh.position.z = depth * 0.52;
      lensGroup.add(baffleMesh);

      // Recessed dark coated convex glass element
      const glassGeo = trackGeo(
        new THREE.SphereGeometry(outerRadius * 0.74, 36, 24, 0, Math.PI * 2, 0, Math.PI * 0.42)
      );
      glassGeo.rotateX(Math.PI / 2);
      const glassMesh = new THREE.Mesh(glassGeo, darkGlassMat);
      glassMesh.position.z = depth * 0.48;
      glassMesh.scale.set(1, 1, 0.48);
      lensGroup.add(glassMesh);

      return lensGroup;
    };

    // Upper viewing lens & lower taking lens
    totemGroup.add(buildLensAssembly(0.26, 0.36, 0.24));
    totemGroup.add(buildLensAssembly(-0.42, 0.43, 0.3));

    // Top shutter button + dial + side film advance crank
    const shutterCollarGeo = trackGeo(new THREE.CylinderGeometry(0.095, 0.105, 0.06, 32));
    const shutterCollar = new THREE.Mesh(shutterCollarGeo, satinSilverMat);
    shutterCollar.position.set(0.46, 1.15, 0.12);
    totemGroup.add(shutterCollar);

    const shutterBtnGeo = trackGeo(new THREE.CylinderGeometry(0.058, 0.058, 0.08, 28));
    const shutterBtn = new THREE.Mesh(shutterBtnGeo, satinSilverMat);
    shutterBtn.position.set(0.46, 1.19, 0.12);
    totemGroup.add(shutterBtn);

    const dialGeo = trackGeo(new THREE.CylinderGeometry(0.16, 0.16, 0.08, 36));
    const dial = new THREE.Mesh(dialGeo, satinSilverMat);
    dial.position.set(-0.42, 1.15, -0.02);
    totemGroup.add(dial);

    // Side focus/wind knob
    const sideKnobGeo = trackGeo(new THREE.CylinderGeometry(0.17, 0.17, 0.12, 36));
    sideKnobGeo.rotateZ(Math.PI / 2);
    const sideKnob = new THREE.Mesh(sideKnobGeo, satinSilverMat);
    sideKnob.position.set(0.84, -0.34, 0);
    totemGroup.add(sideKnob);

    // Soft contact shadow plane beneath sculpture
    const shadowTex = trackTex(createContactShadowTexture(maxAnisotropy));
    const shadowGeo = trackGeo(new THREE.PlaneGeometry(3.2, 2.2));
    const shadowMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      })
    );
    const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.set(0, -1.26, 0);
    scene.add(shadowPlane);

    // Subtle initial sculptural angle
    const baseRotY = -0.26;
    const baseRotX = 0.06;
    const basePosY = 0.08;
    totemGroup.position.set(0, basePosY, 0);
    totemGroup.rotation.set(baseRotX, baseRotY, 0);

    let pointerX = 0;
    let pointerY = 0;
    let currentRotX = baseRotX;
    let currentRotY = baseRotY;
    let isHovered = false;
    let rafId: number | null = null;
    const startTime = performance.now();

    const isContainerVisible = () =>
      container.clientWidth >= 2 && container.clientHeight >= 2;

    const renderOnce = () => {
      if (isContainerVisible()) {
        renderer?.render(scene, camera);
      }
    };
    renderOnceRef.current = renderOnce;

    const renderScene = (now: number) => {
      if (!isContainerVisible() || document.hidden) {
        rafId = null;
        return;
      }

      const elapsed = (now - startTime) / 1000;
      const targetRotY = baseRotY + pointerX * 0.24;
      const targetRotX = baseRotX + pointerY * 0.15;
      const targetPosY = !isReducedMotion && isHovered ? basePosY + Math.sin(elapsed * 1.15) * 0.02 : basePosY;

      currentRotY += (targetRotY - currentRotY) * 0.12;
      currentRotX += (targetRotX - currentRotX) * 0.12;
      totemGroup.position.y += (targetPosY - totemGroup.position.y) * 0.14;

      if (!isReducedMotion) {
        const hoverSway = isHovered ? Math.sin(elapsed * 0.65) * 0.025 : 0;
        totemGroup.rotation.y = currentRotY + hoverSway;
        totemGroup.rotation.x = currentRotX;
      } else {
        totemGroup.position.y = basePosY;
        totemGroup.rotation.set(baseRotX, baseRotY, 0);
      }

      renderer?.render(scene, camera);

      const settled =
        !isHovered &&
        Math.abs(targetRotY - currentRotY) < 0.0008 &&
        Math.abs(targetRotX - currentRotX) < 0.0008 &&
        Math.abs(totemGroup.position.y - basePosY) < 0.0008;

      if (!isReducedMotion && !document.hidden && isContainerVisible() && (isHovered || !settled)) {
        rafId = window.requestAnimationFrame(renderScene);
      } else {
        if (settled) {
          currentRotY = baseRotY;
          currentRotX = baseRotX;
          totemGroup.position.y = basePosY;
          totemGroup.rotation.set(baseRotX, baseRotY, 0);
          renderer?.render(scene, camera);
        }
        rafId = null;
      }
    };

    const startLoop = () => {
      if (rafId !== null || isReducedMotion || document.hidden || !isContainerVisible()) return;
      rafId = window.requestAnimationFrame(renderScene);
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    // Render static initial pose without idling at 60fps
    renderer.render(scene, camera);

    const handlePointerMove = (e: PointerEvent) => {
      if (isReducedMotion) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      pointerX = Math.max(-1, Math.min(1, nx));
      pointerY = Math.max(-1, Math.min(1, ny));
      isHovered = true;
      startLoop();
    };

    const handlePointerLeave = () => {
      isHovered = false;
      pointerX = 0;
      pointerY = 0;
      if (!isReducedMotion) {
        startLoop();
      }
    };

    const resizeObserver = new ResizeObserver((entries) => {
      if (!renderer || !entries[0]) return;
      const rawW = entries[0].contentRect.width;
      const rawH = entries[0].contentRect.height;
      if (rawW < 2 || rawH < 2) {
        isHovered = false;
        stopLoop();
        return;
      }
      const nextW = Math.floor(rawW);
      const nextH = Math.floor(rawH);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.setSize(nextW, nextH);
      camera.aspect = nextW / nextH;
      camera.updateProjectionMatrix();
      renderer.render(scene, camera);
    });
    resizeObserver.observe(container);

    const handleVisibility = () => {
      if (document.hidden) {
        stopLoop();
      } else if (isContainerVisible()) {
        renderer?.render(scene, camera);
        if (isHovered) {
          startLoop();
        }
      }
    };

    const handleMotionChange = (e: MediaQueryListEvent) => {
      isReducedMotion = e.matches;
      if (isReducedMotion) {
        stopLoop();
        isHovered = false;
        totemGroup.position.y = basePosY;
        totemGroup.rotation.set(baseRotX, baseRotY, 0);
        renderer?.render(scene, camera);
      }
    };

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      stopLoop();
      setFallback(true);
    };

    container.addEventListener('pointermove', handlePointerMove, { passive: true });
    container.addEventListener('pointerleave', handlePointerLeave);
    document.addEventListener('visibilitychange', handleVisibility);
    motionQuery?.addEventListener('change', handleMotionChange);
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);

    return () => {
      stopLoop();
      renderOnceRef.current = null;
      nameplateMatRef.current = null;
      indicatorMatRef.current = null;
      resizeObserver.disconnect();
      container.removeEventListener('pointermove', handlePointerMove);
      container.removeEventListener('pointerleave', handlePointerLeave);
      document.removeEventListener('visibilitychange', handleVisibility);
      motionQuery?.removeEventListener('change', handleMotionChange);
      renderer?.domElement.removeEventListener('webglcontextlost', handleContextLost);

      disposables.geometries.forEach((g) => g.dispose());
      disposables.materials.forEach((m) => m.dispose());
      disposables.textures.forEach((t) => t.dispose());
      nameplateTexRef.current?.dispose();
      nameplateTexRef.current = null;
      scene.remove(lensKeySoftbox);
      lensKeySoftbox.dispose();
      keyLight.dispose();
      rimLight.dispose();
      scene.environment = null;
      envTarget.dispose();
      renderer?.dispose();

      if (renderer?.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Lightweight nameplate update without tearing down WebGL
  useEffect(() => {
    const mat = nameplateMatRef.current;
    if (!mat) return;
    const prevTex = nameplateTexRef.current;
    const nextTex = createNameplateTexture(modeLabel, maxAnisotropyRef.current);
    nameplateTexRef.current = nextTex;
    mat.map = nextTex;
    mat.needsUpdate = true;
    prevTex?.dispose();
    renderOnceRef.current?.();
  }, [modeLabel]);

  // Lightweight status jewel update without tearing down WebGL
  useEffect(() => {
    const mat = indicatorMatRef.current;
    if (!mat) return;
    mat.color.setHex(isConnected ? 0x3b6e52 : 0x8a8883);
    mat.emissive.setHex(isConnected ? 0x234d36 : 0x000000);
    mat.emissiveIntensity = isConnected ? 0.55 : 0;
    renderOnceRef.current?.();
  }, [isConnected]);

  if (fallback) {
    return (
      <div className="booth-totem-fallback" aria-hidden="true">
        <svg viewBox="0 0 180 180" className="booth-totem-fallback__svg">
          <rect
            x="48"
            y="24"
            width="84"
            height="128"
            rx="10"
            fill="#f4f3ef"
            stroke="rgba(29,29,27,0.22)"
            strokeWidth="1.5"
          />
          <rect
            x="47"
            y="24"
            width="86"
            height="14"
            rx="5"
            fill="#d9d7d2"
            stroke="rgba(29,29,27,0.2)"
            strokeWidth="1"
          />
          <rect
            x="47"
            y="138"
            width="86"
            height="14"
            rx="5"
            fill="#d9d7d2"
            stroke="rgba(29,29,27,0.2)"
            strokeWidth="1"
          />
          <circle cx="90" cy="68" r="20" fill="#d9d7d2" stroke="rgba(29,29,27,0.26)" strokeWidth="1.2" />
          <circle cx="90" cy="68" r="14" fill="#18191c" />
          <circle cx="85" cy="63" r="3.5" fill="rgba(255,255,255,0.25)" />
          <circle cx="90" cy="112" r="24" fill="#d9d7d2" stroke="rgba(29,29,27,0.26)" strokeWidth="1.2" />
          <circle cx="90" cy="112" r="17" fill="#14161a" />
          <circle cx="84" cy="106" r="4.5" fill="rgba(255,255,255,0.24)" />
          <ellipse cx="90" cy="164" rx="46" ry="6" fill="rgba(29,29,27,0.1)" />
        </svg>
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      className="booth-totem-canvas"
      aria-label="Twin-lens analog camera sculpture"
      role="img"
    />
  );
}
