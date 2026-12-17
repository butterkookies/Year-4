import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

const VERTEX_SHADER = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position, 1.0);
  }
`;

const FRAGMENT_SHADER = `
  precision mediump float;
  varying vec2 vUv;
  uniform float uTime;
  uniform vec2 uResolution;
  uniform vec2 uPointer;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = rot * p * 2.02;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 aspect = vec2(uResolution.x / max(uResolution.y, 1.0), 1.0);
    vec2 uv = (vUv - 0.5) * aspect * 1.45;
    vec2 pointerShift = (uPointer - 0.5) * 0.22;

    float t = uTime * 0.075;

    vec2 q = vec2(
      fbm(uv + vec2(0.0, 0.0) + t * 0.65 + pointerShift),
      fbm(uv + vec2(5.2, 1.3) - t * 0.45)
    );

    vec2 r = vec2(
      fbm(uv + 2.4 * q + vec2(1.7, 9.2) + t * 0.35),
      fbm(uv + 2.4 * q + vec2(8.3, 2.8) - t * 0.30)
    );

    float silk = fbm(uv + 2.1 * r);
    float highlight = smoothstep(0.32, 0.86, silk);
    float crest = smoothstep(0.55, 0.95, length(q) * 0.68);

    // Late-afternoon sunset alabaster -> champagne parchment -> soft sunset stone
    vec3 colWhite = vec3(0.994, 0.980, 0.954); // warm sunlit alabaster
    vec3 colMid   = vec3(0.938, 0.896, 0.844); // champagne parchment
    vec3 colShade = vec3(0.878, 0.822, 0.764); // soft sunset stone

    vec3 color = mix(colShade, colMid, smoothstep(0.18, 0.68, silk));
    color = mix(color, colWhite, highlight * 0.82 + crest * 0.18);

    // Subtle upper-left-to-center diagonal golden-hour warmth bias
    float diag = clamp((1.0 - vUv.x) * 0.54 + vUv.y * 0.46, 0.0, 1.0);
    float upperLeftGlow = 1.0 - smoothstep(0.0, 1.25, length((vUv - vec2(0.08, 0.94)) * aspect));
    float warmthBias = clamp(smoothstep(0.18, 0.92, diag) * 0.55 + upperLeftGlow * 0.45, 0.0, 1.0);
    vec3 colSunset = vec3(1.0, 0.90, 0.77);
    color = mix(color, colSunset, warmthBias * 0.12);

    // Whisper-soft paper grain
    float grain = (hash(vUv * uResolution * 0.35) - 0.5) * 0.012;
    gl_FragColor = vec4(clamp(color + grain, 0.0, 1.0), 1.0);
  }
`;

export function LiquidBackground() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [fallbackMode, setFallbackMode] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let isReducedMotion = motionQuery?.matches ?? false;

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: false,
        alpha: false,
        powerPreference: 'low-power',
      });
    } catch {
      setFallbackMode(true);
      return;
    }

    const glContext = renderer.getContext();
    if (!glContext) {
      renderer.dispose();
      setFallbackMode(true);
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(dpr);
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    const uniforms = {
      uTime: { value: 2.5 },
      uResolution: { value: new THREE.Vector2(window.innerWidth, window.innerHeight) },
      uPointer: { value: new THREE.Vector2(0.5, 0.5) },
    };

    const geometry = new THREE.PlaneGeometry(2, 2);
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      uniforms,
      depthWrite: false,
      depthTest: false,
    });

    const quad = new THREE.Mesh(geometry, material);
    scene.add(quad);

    const targetPointer = new THREE.Vector2(0.5, 0.5);
    let rafId: number | null = null;
    let lastTimestamp = performance.now();

    const renderFrame = (now: number) => {
      const dt = Math.min((now - lastTimestamp) / 1000, 0.05);
      lastTimestamp = now;

      if (!isReducedMotion) {
        uniforms.uTime.value += dt;
        uniforms.uPointer.value.lerp(targetPointer, 0.04);
      }

      renderer?.render(scene, camera);

      if (!isReducedMotion && !document.hidden) {
        rafId = window.requestAnimationFrame(renderFrame);
      } else {
        rafId = null;
      }
    };

    const startLoop = () => {
      if (rafId !== null || document.hidden || isReducedMotion) return;
      lastTimestamp = performance.now();
      rafId = window.requestAnimationFrame(renderFrame);
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    // Always render initial static frame immediately
    renderer.render(scene, camera);
    if (!isReducedMotion && !document.hidden) {
      startLoop();
    }

    const handleResize = () => {
      if (!renderer) return;
      const nextDpr = Math.min(window.devicePixelRatio || 1, 1.5);
      renderer.setPixelRatio(nextDpr);
      renderer.setSize(window.innerWidth, window.innerHeight);
      uniforms.uResolution.value.set(window.innerWidth, window.innerHeight);
      renderer.render(scene, camera);
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (isReducedMotion) return;
      targetPointer.set(
        e.clientX / Math.max(window.innerWidth, 1),
        1 - e.clientY / Math.max(window.innerHeight, 1)
      );
    };

    const handleVisibility = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        renderer?.render(scene, camera);
        startLoop();
      }
    };

    const handleMotionChange = (e: MediaQueryListEvent) => {
      isReducedMotion = e.matches;
      if (isReducedMotion) {
        stopLoop();
        renderer?.render(scene, camera);
      } else {
        startLoop();
      }
    };

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      stopLoop();
      setFallbackMode(true);
    };

    window.addEventListener('resize', handleResize);
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    document.addEventListener('visibilitychange', handleVisibility);
    motionQuery?.addEventListener('change', handleMotionChange);
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);

    return () => {
      stopLoop();
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('visibilitychange', handleVisibility);
      motionQuery?.removeEventListener('change', handleMotionChange);
      renderer?.domElement.removeEventListener('webglcontextlost', handleContextLost);
      geometry.dispose();
      material.dispose();
      renderer?.dispose();
      if (renderer?.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 'var(--z-bg)' as unknown as number,
        pointerEvents: 'none',
        background: fallbackMode
          ? 'radial-gradient(120% 100% at 16% 12%, #fff8eb 0%, #f5ece0 46%, #e4d6c5 100%)'
          : '#f7f0e6',
      }}
    />
  );
}
