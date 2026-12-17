import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from 'react';
import * as THREE from 'three';
import { JOURNAL_PAGES, JOURNAL_SPREADS } from '../../data/memories';
import {
  getCachedJournalPage,
  loadJournalPage,
} from '../../utils/journalPageLoader';
import {
  disposePageTextureCache,
  getCottonPaperMaps,
} from '../../utils/pageTextureRenderer';
import { clamp01, type TurnDirection } from '../../utils/paperPhysics';

const SEG_X = 64;
const SEG_Y = 40;
const FOV_DEG = 32;
const BOOK_H = 2.0;
const CANVAS_SCALE_X = 1.2;
const CANVAS_SCALE_Y = 1.28;

export interface NotebookPageMesh3DHandle {
  renderFrame: (
    progress: number,
    direction: TurnDirection,
    grabV: number,
    isSingleLeaf: boolean,
    fromIndex: number,
    toIndex: number
  ) => void;
  clear: () => void;
}

export interface NotebookPageMesh3DProps {
  stageRef: React.RefObject<HTMLDivElement | null>;
  isActive: boolean;
  onWebGLUnsupported?: () => void;
}

interface ThreeRuntime {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  placeholderTex: THREE.DataTexture;
  geometry: THREE.PlaneGeometry;
  frontMat: THREE.MeshPhysicalMaterial;
  backMat: THREE.MeshPhysicalMaterial;
  frontMesh: THREE.Mesh;
  backMesh: THREE.Mesh;
  shadowPlane: THREE.Mesh;
  shadowMat: THREE.ShadowMaterial;
  dirLight: THREE.DirectionalLight;
  maxAnisotropy: number;
  stageW: number;
  stageH: number;
  leafW: number;
  leafH: number;
  meshBookH: number;
  bookW: number;
  pageW: number;
}

export const NotebookPageMesh3D = forwardRef<
  NotebookPageMesh3DHandle,
  NotebookPageMesh3DProps
>(function NotebookPageMesh3D({ stageRef, isActive, onWebGLUnsupported }, ref) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const runtimeRef = useRef<ThreeRuntime | null>(null);
  const lastTexKeyRef = useRef<string>('');
  const dissolveRafRef = useRef<number | null>(null);
  const wasActiveRef = useRef<boolean>(false);
  const onWebGLUnsupportedRef = useRef(onWebGLUnsupported);
  onWebGLUnsupportedRef.current = onWebGLUnsupported;

  useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;

    lastTexKeyRef.current = '';

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch {
      onWebGLUnsupportedRef.current?.();
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();

    // Neutral warm alabaster lighting calibrated so flat N=(0,0,1) matches
    // the resting #fcfaf5 <img> leaf tone with zero seam or brightness pop.
    const hemi = new THREE.HemisphereLight(0xfffdf8, 0xeae6dc, 1.13);
    scene.add(hemi);

    const ambient = new THREE.AmbientLight(0xffffff, 1.42);
    scene.add(ambient);

    const dirLight = new THREE.DirectionalLight(0xfffaf2, 0.84);
    dirLight.position.set(1.4, 1.8, 4.6);
    dirLight.target.position.set(0, 0, 0);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(1024, 1024);
    dirLight.shadow.radius = 4.5;
    dirLight.shadow.bias = -0.0004;
    dirLight.shadow.camera.near = 0.5;
    dirLight.shadow.camera.far = 12;
    scene.add(dirLight);
    scene.add(dirLight.target);

    const camera = new THREE.PerspectiveCamera(FOV_DEG, 1, 0.1, 40);

    const placeholderData = new Uint8Array([252, 250, 245, 255]);
    const placeholderTex = new THREE.DataTexture(placeholderData, 1, 1, THREE.RGBAFormat);
    placeholderTex.colorSpace = THREE.SRGBColorSpace;
    placeholderTex.needsUpdate = true;

    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
    const cottonMaps = getCottonPaperMaps(maxAnisotropy);

    const geometry = new THREE.PlaneGeometry(1, BOOK_H, SEG_X, SEG_Y);
    const frontMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: placeholderTex,
      bumpMap: cottonMaps.bumpMap,
      bumpScale: 0.0022,
      roughnessMap: cottonMaps.roughnessMap,
      roughness: 0.95,
      metalness: 0.0,
      sheen: 0.16,
      sheenRoughness: 0.84,
      sheenColor: new THREE.Color(0xfffbf2),
      side: THREE.FrontSide,
      transparent: true,
      opacity: 1,
    });
    const backMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: placeholderTex,
      bumpMap: cottonMaps.bumpMap,
      bumpScale: 0.0022,
      roughnessMap: cottonMaps.roughnessMap,
      roughness: 0.95,
      metalness: 0.0,
      sheen: 0.16,
      sheenRoughness: 0.84,
      sheenColor: new THREE.Color(0xfffbf2),
      side: THREE.BackSide,
      transparent: true,
      opacity: 1,
    });

    const frontMesh = new THREE.Mesh(geometry, frontMat);
    frontMesh.castShadow = true;
    frontMesh.receiveShadow = false;
    scene.add(frontMesh);

    const backMesh = new THREE.Mesh(geometry, backMat);
    backMesh.castShadow = true;
    backMesh.receiveShadow = false;
    scene.add(backMesh);

    const shadowMat = new THREE.ShadowMaterial({ opacity: 0.25 });
    const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, BOOK_H), shadowMat);
    shadowPlane.position.z = -0.003;
    shadowPlane.receiveShadow = true;
    scene.add(shadowPlane);

    const runtime: ThreeRuntime = {
      renderer,
      scene,
      camera,
      placeholderTex,
      geometry,
      frontMat,
      backMat,
      frontMesh,
      backMesh,
      shadowPlane,
      shadowMat,
      dirLight,
      maxAnisotropy,
      stageW: 800,
      stageH: 500,
      leafW: 400,
      leafH: 500,
      meshBookH: BOOK_H,
      bookW: 3.2,
      pageW: 1.6,
    };

    const updateDimensions = () => {
      const stageW = Math.max(240, stage.clientWidth);
      const stageH = Math.max(220, stage.clientHeight);
      const baseEl = stage.querySelector<HTMLElement>('.memories-book__base') ?? stage;
      const baseW = Math.max(240, baseEl.clientWidth);
      const baseH = Math.max(220, baseEl.clientHeight);
      const canvasW = Math.round(stageW * CANVAS_SCALE_X);
      const canvasH = Math.round(stageH * CANVAS_SCALE_Y);

      runtime.stageW = stageW;
      runtime.stageH = stageH;
      runtime.leafW = baseW / 2;
      runtime.leafH = baseH;
      runtime.meshBookH = BOOK_H * (baseH / stageH);
      runtime.bookW = BOOK_H * (baseW / stageH);
      runtime.pageW = runtime.bookW / 2;

      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(canvasW, canvasH, false);
      camera.aspect = canvasW / canvasH;
      const halfVisH = (BOOK_H * CANVAS_SCALE_Y) / 2;
      camera.position.set(0, 0, halfVisH / Math.tan((FOV_DEG * Math.PI) / 360));
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();

      shadowPlane.scale.set(runtime.bookW, runtime.meshBookH, 1);

      dirLight.shadow.camera.left = -runtime.bookW * 0.72;
      dirLight.shadow.camera.right = runtime.bookW * 0.72;
      dirLight.shadow.camera.top = runtime.meshBookH * 0.72;
      dirLight.shadow.camera.bottom = -runtime.meshBookH * 0.72;
      dirLight.shadow.camera.updateProjectionMatrix();
    };

    updateDimensions();
    const ro = new ResizeObserver(updateDimensions);
    ro.observe(stage);

    runtimeRef.current = runtime;

    return () => {
      if (dissolveRafRef.current !== null) {
        window.cancelAnimationFrame(dissolveRafRef.current);
        dissolveRafRef.current = null;
      }
      ro.disconnect();
      runtimeRef.current = null;
      lastTexKeyRef.current = '';
      frontMat.map = placeholderTex;
      backMat.map = placeholderTex;
      disposePageTextureCache();
      placeholderTex.dispose();
      geometry.dispose();
      shadowPlane.geometry.dispose();
      frontMat.dispose();
      backMat.dispose();
      shadowMat.dispose();
      renderer.dispose();
    };
  }, [stageRef]);

  const clearScene = (rt: ThreeRuntime) => {
    rt.frontMesh.visible = false;
    rt.backMesh.visible = false;
    rt.shadowPlane.visible = false;
    rt.renderer.clear();
  };

  const cancelDissolve = () => {
    if (dissolveRafRef.current !== null) {
      window.cancelAnimationFrame(dissolveRafRef.current);
      dissolveRafRef.current = null;
    }
  };

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (isActive) {
      cancelDissolve();
      wasActiveRef.current = true;
      canvas.style.opacity = '1';
      return;
    }

    if (!wasActiveRef.current) return;
    wasActiveRef.current = false;

    canvas.style.opacity = '1';
    const durationMs = 120;
    const startTime = performance.now();

    const tick = (now: number) => {
      const t = Math.min(1, (now - startTime) / durationMs);
      const opacity = (1 - t) * (1 - t);
      canvas.style.opacity = opacity.toFixed(4);
      if (t < 1) {
        dissolveRafRef.current = window.requestAnimationFrame(tick);
      } else {
        dissolveRafRef.current = null;
        canvas.style.opacity = '';
        const rt = runtimeRef.current;
        if (rt) clearScene(rt);
      }
    };

    dissolveRafRef.current = window.requestAnimationFrame(tick);
  }, [isActive]);

  useImperativeHandle(
    ref,
    () => ({
      renderFrame(rawProgress, dir, grabV, singleLeaf, fromIndex, toIndex) {
        const rt = runtimeRef.current;
        if (!rt) return;

        cancelDissolve();
        if (canvasRef.current) {
          canvasRef.current.style.opacity = '1';
        }

        const texKey = `${fromIndex}|${toIndex}|${dir}|${singleLeaf ? '1' : '0'}`;
        if (lastTexKeyRef.current !== texKey) {
          lastTexKeyRef.current = texKey;

          let frontSpec = null;
          let backSpec = null;

          if (singleLeaf) {
            const fromPage = JOURNAL_PAGES[fromIndex];
            const toPage = JOURNAL_PAGES[toIndex];
            if (fromPage && toPage) {
              frontSpec = dir === 1 ? fromPage : toPage;
              backSpec = dir === 1 ? toPage : fromPage;
            }
          } else {
            const fromSpread = JOURNAL_SPREADS[fromIndex];
            const toSpread = JOURNAL_SPREADS[toIndex];
            if (fromSpread && toSpread) {
              frontSpec = dir === 1 ? fromSpread.right : fromSpread.left;
              backSpec = dir === 1 ? toSpread.left : toSpread.right;
            }
          }

          if (frontSpec && backSpec) {
            const cachedFront = getCachedJournalPage(frontSpec.filename, rt.maxAnisotropy);
            const cachedBack = getCachedJournalPage(backSpec.filename, rt.maxAnisotropy);

            if (cachedFront) {
              rt.frontMat.map = cachedFront.frontTexture;
              rt.frontMat.needsUpdate = true;
            } else {
              rt.frontMat.map = rt.placeholderTex;
              rt.frontMat.needsUpdate = true;
              void loadJournalPage(frontSpec, rt.maxAnisotropy).then((loaded) => {
                if (runtimeRef.current === rt && lastTexKeyRef.current === texKey) {
                  rt.frontMat.map = loaded.frontTexture;
                  rt.frontMat.needsUpdate = true;
                  rt.renderer.render(rt.scene, rt.camera);
                }
              });
            }

            if (cachedBack) {
              rt.backMat.map = cachedBack.backTexture;
              rt.backMat.needsUpdate = true;
            } else {
              rt.backMat.map = rt.placeholderTex;
              rt.backMat.needsUpdate = true;
              void loadJournalPage(backSpec, rt.maxAnisotropy).then((loaded) => {
                if (runtimeRef.current === rt && lastTexKeyRef.current === texKey) {
                  rt.backMat.map = loaded.backTexture;
                  rt.backMat.needsUpdate = true;
                  rt.renderer.render(rt.scene, rt.camera);
                }
              });
            }
          }
        }

        const p = clamp01(rawProgress);
        const effP = singleLeaf && dir === -1 ? 1 - p : p;

        const sheetW = singleLeaf ? rt.bookW : rt.pageW;
        const spineX = singleLeaf ? -rt.bookW / 2 : 0;
        const maxAngle = singleLeaf ? Math.PI * 0.76 : Math.PI;
        const ds = sheetW / SEG_X;

        const pos = rt.geometry.attributes.position;
        const cols = SEG_X + 1;

        for (let iy = 0; iy <= SEG_Y; iy++) {
          const v = 1 - iy / SEG_Y; // 1 = top edge, 0 = bottom edge
          const yWorld = (0.5 - iy / SEG_Y) * rt.meshBookH;

          const cornerLead = Math.max(0, 1 - Math.abs(v - clamp01(grabV)));
          const cornerFocus = Math.pow(cornerLead, 1.5);
          // Gentle 140gsm cylindrical stiffness cone (guaranteed 0 at effP=0 and 1 at effP=1)
          const exp = 1.24 - 0.44 * cornerFocus;
          const rowP = effP <= 0 ? 0 : effP >= 1 ? 1 : Math.pow(effP, exp);

          const basePhi = maxAngle * rowP;
          const archSin = Math.sin(Math.PI * rowP);
          const phaseBias = Math.cos(Math.PI * rowP); // +1 lifting, 0 apex, -1 settling

          let curX = spineX;
          let curZ = 0.0015 * Math.sin(Math.PI * effP);

          for (let k = 0; k <= SEG_X; k++) {
            const ix = dir === 1 || singleLeaf ? k : SEG_X - k;
            const vertIndex = iy * cols + ix;

            if (k > 0) {
              const u = k / SEG_X;
              // Continuous cylindrical roll: lifts outer edge first, cushions outer edge down last
              const cylinderCurl = 0.44 * archSin * phaseBias * Math.pow(u, 1.25);
              // Soft aerodynamic sweep lag near apex
              const airLag =
                -0.22 * archSin * Math.sin(Math.PI * Math.pow(rowP, 0.85)) * Math.pow(u, 1.45);
              // Natural hardcover spine-gutter tangency near binding
              const gutterEase = -0.24 * archSin * phaseBias * Math.pow(1 - u, 2.0);
              const phi = Math.max(
                0,
                Math.min(maxAngle, basePhi + cylinderCurl + airLag + gutterEase)
              );

              if (dir === 1 || singleLeaf) {
                curX += ds * Math.cos(phi);
              } else {
                curX -= ds * Math.cos(phi);
              }
              curZ += ds * Math.sin(phi);
            }

            pos.setXYZ(vertIndex, curX, yWorld, curZ);
          }
        }

        pos.needsUpdate = true;
        rt.geometry.computeVertexNormals();

        if (singleLeaf) {
          let leafOp = 1;
          if (dir === 1 && p > 0.74) {
            leafOp = Math.max(0, 1 - (p - 0.74) / 0.26);
          } else if (dir === -1 && p < 0.24) {
            leafOp = Math.min(1, p / 0.24);
          }
          rt.frontMat.opacity = leafOp;
          rt.backMat.opacity = leafOp;
          rt.shadowMat.opacity = 0.22 * leafOp;
        } else {
          rt.frontMat.opacity = 1;
          rt.backMat.opacity = 1;
          rt.shadowMat.opacity = 0.25 * Math.sin(Math.PI * effP);
        }

        rt.frontMesh.visible = true;
        rt.backMesh.visible = true;
        rt.shadowPlane.visible = effP > 0.004 && effP < 0.996;
        rt.renderer.render(rt.scene, rt.camera);
      },
      clear() {
        cancelDissolve();
        if (canvasRef.current) {
          canvasRef.current.style.opacity = '';
        }
        const rt = runtimeRef.current;
        if (!rt) return;
        clearScene(rt);
      },
    }),
    [stageRef]
  );

  return (
    <canvas
      ref={canvasRef}
      className={`memories-webgl-canvas ${isActive ? 'is-active' : ''}`}
      aria-hidden="true"
    />
  );
});
