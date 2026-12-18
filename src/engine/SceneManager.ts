import * as THREE from 'three';
import { CameraController } from './CameraController';
import {
  QUALITY_PRESETS,
  SKY_THEMES,
  type QualityConfig,
  type QualityPresetId,
  type SkyThemeId,
  type ThemePalette,
} from './quality';
import { ShotVisualizer } from './ShotVisualizer';
import { createSkyDome, type SkyDomeRig } from './StylizedMaterials';

export function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    const mat = (mesh as { material?: THREE.Material | THREE.Material[] }).material;
    if (Array.isArray(mat)) {
      mat.forEach((m) => m.dispose());
    } else if (mat) {
      mat.dispose();
    }
  });
}

export class SceneManager {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly cameraController: CameraController;
  readonly visualizer: ShotVisualizer;

  private container: HTMLElement;
  private quality: QualityConfig;
  private theme: ThemePalette;

  private hemiLight: THREE.HemisphereLight;
  private sunLight: THREE.DirectionalLight;
  private skyRig: SkyDomeRig;
  private modeGroup: THREE.Group;

  private rafId = 0;
  private lastTime = 0;
  private elapsedSec = 0;
  private frameHook?: (dt: number, elapsedSec: number) => void;
  private resizeObserver: ResizeObserver;

  constructor(container: HTMLElement, initialQuality: QualityPresetId, initialTheme: SkyThemeId) {
    this.container = container;
    this.quality = QUALITY_PRESETS[initialQuality];
    this.theme = SKY_THEMES[initialTheme];

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: initialQuality !== 'mobile',
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.quality.dprCap));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = this.quality.shadowsEnabled;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(this.theme.fogColor, this.theme.fogDensity);

    this.camera = new THREE.PerspectiveCamera(50, width / height, 0.25, 3200);
    this.cameraController = new CameraController(this.camera, this.renderer.domElement);

    this.hemiLight = new THREE.HemisphereLight(
      this.theme.hemiSky,
      this.theme.hemiGround,
      this.theme.hemiIntensity,
    );
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(this.theme.sunColor, this.theme.sunIntensity);
    this.sunLight.position.set(
      this.theme.sunDir[0] * 260,
      this.theme.sunDir[1] * 260,
      this.theme.sunDir[2] * 260,
    );
    this.sunLight.castShadow = this.quality.shadowsEnabled;
    this.sunLight.shadow.mapSize.set(this.quality.shadowMapSize, this.quality.shadowMapSize);
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 700;
    const d = 180;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.skyRig = createSkyDome(this.theme, this.quality.cloudCount);
    this.scene.add(this.skyRig.mesh, this.skyRig.stars, this.skyRig.clouds);

    this.modeGroup = new THREE.Group();
    this.scene.add(this.modeGroup);

    this.visualizer = new ShotVisualizer(this.scene);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);
    window.addEventListener('resize', this.handleResizeBound);

    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  private handleResizeBound = () => this.handleResize();

  getQuality(): QualityConfig {
    return this.quality;
  }

  getTheme(): ThemePalette {
    return this.theme;
  }

  setFrameHook(hook: (dt: number, elapsedSec: number) => void): void {
    this.frameHook = hook;
  }

  setModeRoot(group: THREE.Group): void {
    this.scene.remove(this.modeGroup);
    disposeObject3D(this.modeGroup);
    this.modeGroup = group;
    this.scene.add(this.modeGroup);
  }

  setQuality(id: QualityPresetId): void {
    this.quality = QUALITY_PRESETS[id];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.quality.dprCap));
    this.renderer.shadowMap.enabled = this.quality.shadowsEnabled;
    this.sunLight.castShadow = this.quality.shadowsEnabled;
    this.sunLight.shadow.mapSize.set(this.quality.shadowMapSize, this.quality.shadowMapSize);
    if (this.sunLight.shadow.map) {
      this.sunLight.shadow.map.dispose();
      this.sunLight.shadow.map = null;
    }

    // Rebuild clouds to match new cloud budget
    this.scene.remove(this.skyRig.mesh, this.skyRig.stars, this.skyRig.clouds);
    this.skyRig.dispose();
    this.skyRig = createSkyDome(this.theme, this.quality.cloudCount);
    this.scene.add(this.skyRig.mesh, this.skyRig.stars, this.skyRig.clouds);
    this.handleResize();
  }

  setTheme(id: SkyThemeId): void {
    this.theme = SKY_THEMES[id];
    this.scene.fog = new THREE.FogExp2(this.theme.fogColor, this.theme.fogDensity);
    this.hemiLight.color.setHex(this.theme.hemiSky);
    this.hemiLight.groundColor.setHex(this.theme.hemiGround);
    this.hemiLight.intensity = this.theme.hemiIntensity;
    this.sunLight.color.setHex(this.theme.sunColor);
    this.sunLight.intensity = this.theme.sunIntensity;
    this.sunLight.position.set(
      this.theme.sunDir[0] * 260,
      this.theme.sunDir[1] * 260,
      this.theme.sunDir[2] * 260,
    );
  }

  centerSunAround(pos: THREE.Vector3): void {
    this.sunLight.target.position.copy(pos);
    this.sunLight.position.set(
      pos.x + this.theme.sunDir[0] * 260,
      pos.y + this.theme.sunDir[1] * 260,
      pos.z + this.theme.sunDir[2] * 260,
    );
  }

  handleResize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.elapsedSec += dt;

    this.visualizer.update(dt);
    if (this.visualizer.isAnimating()) {
      this.cameraController.setBallFlightState(true, this.visualizer.getBallPosition());
    } else {
      this.cameraController.setBallFlightState(false, this.visualizer.getBallPosition());
    }

    this.cameraController.update(dt);
    this.skyRig.update(dt, this.theme, this.camera.position);
    this.frameHook?.(dt, this.elapsedSec);

    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    window.removeEventListener('resize', this.handleResizeBound);
    this.cameraController.dispose();
    this.visualizer.dispose();
    this.skyRig.dispose();
    disposeObject3D(this.modeGroup);
    this.renderer.dispose();
  }
}
