import * as THREE from 'three';
import type { ThemePalette } from './quality';

export interface SkyDomeRig {
  mesh: THREE.Mesh;
  stars: THREE.Points;
  clouds: THREE.Group;
  update: (dt: number, palette: ThemePalette, cameraPos: THREE.Vector3) => void;
  dispose: () => void;
}

export function createSkyDome(initialPalette: ThemePalette, cloudCount: number): SkyDomeRig {
  const skyGeo = new THREE.SphereGeometry(2200, 32, 20);
  const uniforms = {
    uTopColor: { value: new THREE.Color(initialPalette.skyTop) },
    uHorizonColor: { value: new THREE.Color(initialPalette.skyHorizon) },
    uSunGlowColor: { value: new THREE.Color(initialPalette.skySunGlow) },
    uSunDir: { value: new THREE.Vector3(...initialPalette.sunDir).normalize() },
  };

  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uTopColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunGlowColor;
      uniform vec3 uSunDir;
      varying vec3 vWorldDir;
      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, 0.0, 1.0);
        float grad = pow(h, 0.58);
        vec3 col = mix(uHorizonColor, uTopColor, grad);
        float sunAmt = max(dot(dir, normalize(uSunDir)), 0.0);
        col += uSunGlowColor * pow(sunAmt, 14.0) * 0.42;
        float disc = smoothstep(0.9965, 0.9988, sunAmt);
        col = mix(col, vec3(1.0, 0.98, 0.92), disc * 0.9);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(skyGeo, skyMat);
  mesh.frustumCulled = false;

  // Stylized starfield visible at twilight/sunset
  const starCount = 360;
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(0.15 + Math.random() * 0.85);
    const r = 1950;
    starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    starPos[i * 3 + 1] = r * Math.cos(phi);
    starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0xe2f3ff,
    size: 7,
    sizeAttenuation: true,
    transparent: true,
    opacity: initialPalette.starsOpacity,
    depthWrite: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  stars.frustumCulled = false;

  // Low-poly stylized drifting clouds
  const clouds = new THREE.Group();
  const cloudGeo = new THREE.DodecahedronGeometry(1, 0);
  const cloudMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0.0,
    flatShading: true,
  });

  for (let i = 0; i < cloudCount; i++) {
    const cluster = new THREE.Group();
    const puffs = 3 + (i % 3);
    for (let p = 0; p < puffs; p++) {
      const m = new THREE.Mesh(cloudGeo, cloudMat);
      const sx = 24 + ((i * 7 + p * 11) % 18);
      const sy = 11 + ((i * 3 + p * 5) % 8);
      const sz = 18 + ((i * 5 + p * 9) % 14);
      m.scale.set(sx, sy, sz);
      m.position.set((p - (puffs - 1) * 0.5) * 22, (p % 2) * 5, ((p * 3) % 2 - 0.5) * 10);
      cluster.add(m);
    }
    const angle = (i / Math.max(1, cloudCount)) * Math.PI * 2;
    const dist = 500 + (i % 4) * 240;
    cluster.position.set(
      Math.cos(angle) * dist,
      210 + (i % 5) * 42,
      Math.sin(angle) * dist - 200,
    );
    cluster.userData.speed = 3.5 + (i % 4) * 1.4;
    clouds.add(cluster);
  }

  return {
    mesh,
    stars,
    clouds,
    update(dt, palette, cameraPos) {
      mesh.position.copy(cameraPos);
      stars.position.copy(cameraPos);
      uniforms.uTopColor.value.setHex(palette.skyTop);
      uniforms.uHorizonColor.value.setHex(palette.skyHorizon);
      uniforms.uSunGlowColor.value.setHex(palette.skySunGlow);
      uniforms.uSunDir.value.set(...palette.sunDir).normalize();
      starMat.opacity = palette.starsOpacity;
      stars.visible = palette.starsOpacity > 0.02;

      for (const c of clouds.children) {
        c.position.x += (c.userData.speed as number) * dt;
        if (c.position.x > 1400) c.position.x = -1400;
      }
      if (palette.id === 'twilight') {
        cloudMat.color.setHex(0x3a6185);
      } else if (palette.id === 'sunset') {
        cloudMat.color.setHex(0xffd2b3);
      } else {
        cloudMat.color.setHex(0xffffff);
      }
    },
    dispose() {
      skyGeo.dispose();
      skyMat.dispose();
      starGeo.dispose();
      starMat.dispose();
      cloudGeo.dispose();
      cloudMat.dispose();
    },
  };
}

export function createRangeTurfTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  // Stylized striped driving range turf
  const stripes = 16;
  const stripeW = canvas.width / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#32b856' : '#2aa64c';
    ctx.fillRect(i * stripeW, 0, stripeW, canvas.height);
  }
  // Subtle cross mowing bands
  ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
  for (let y = 0; y < canvas.height; y += 64) {
    ctx.fillRect(0, y, canvas.width, 32);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 26);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createStylizedWaterMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0x1cb8e8,
    emissive: 0x074b6e,
    emissiveIntensity: 0.35,
    roughness: 0.18,
    metalness: 0.12,
    flatShading: true,
  });
}

export function createSignTexture(
  label: string,
  bgColor = '#0f201a',
  accentColor = '#f5b82e',
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 10;
  ctx.strokeRect(8, 8, 240, 112);

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 58px Outfit, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 128, 66);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
