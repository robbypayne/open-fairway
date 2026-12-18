export type QualityPresetId = 'mobile' | 'chromebook' | 'ultra';
export type SkyThemeId = 'day' | 'sunset' | 'twilight';

export interface QualityConfig {
  id: QualityPresetId;
  label: string;
  dprCap: number;
  shadowsEnabled: boolean;
  shadowMapSize: number;
  terrainSegs: number;
  treeBudget: number;
  canvasRes: number;
  cloudCount: number;
}

export const QUALITY_PRESETS: Record<QualityPresetId, QualityConfig> = {
  mobile: {
    id: 'mobile',
    label: 'Mobile / Saver',
    dprCap: 1.25,
    shadowsEnabled: false,
    shadowMapSize: 512,
    terrainSegs: 72,
    treeBudget: 180,
    canvasRes: 1024,
    cloudCount: 5,
  },
  chromebook: {
    id: 'chromebook',
    label: 'Chromebook / Balanced',
    dprCap: 1.5,
    shadowsEnabled: true,
    shadowMapSize: 1024,
    terrainSegs: 112,
    treeBudget: 480,
    canvasRes: 1536,
    cloudCount: 10,
  },
  ultra: {
    id: 'ultra',
    label: 'Sim Bay Ultra',
    dprCap: 2.0,
    shadowsEnabled: true,
    shadowMapSize: 2048,
    terrainSegs: 160,
    treeBudget: 950,
    canvasRes: 2048,
    cloudCount: 16,
  },
};

export interface ThemePalette {
  id: SkyThemeId;
  label: string;
  skyTop: number;
  skyHorizon: number;
  skySunGlow: number;
  sunColor: number;
  sunDir: [number, number, number];
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  fogColor: number;
  fogDensity: number;
  emissiveBoost: number;
  starsOpacity: number;
}

export const SKY_THEMES: Record<SkyThemeId, ThemePalette> = {
  day: {
    id: 'day',
    label: 'Fortnite Sunny',
    skyTop: 0x1d8cf8,
    skyHorizon: 0x9be2ff,
    skySunGlow: 0xfff3c4,
    sunColor: 0xfff6dd,
    sunDir: [0.45, 0.72, -0.52],
    sunIntensity: 2.2,
    hemiSky: 0x8cd8ff,
    hemiGround: 0x3b6e3c,
    hemiIntensity: 1.05,
    fogColor: 0xa6e4ff,
    fogDensity: 0.00075,
    emissiveBoost: 0.55,
    starsOpacity: 0,
  },
  sunset: {
    id: 'sunset',
    label: 'Golden Hour',
    skyTop: 0x264878,
    skyHorizon: 0xff9a5a,
    skySunGlow: 0xffe082,
    sunColor: 0xffb76b,
    sunDir: [-0.62, 0.28, -0.73],
    sunIntensity: 2.1,
    hemiSky: 0xffb07a,
    hemiGround: 0x3a4d34,
    hemiIntensity: 0.95,
    fogColor: 0xf4a476,
    fogDensity: 0.00095,
    emissiveBoost: 0.85,
    starsOpacity: 0.22,
  },
  twilight: {
    id: 'twilight',
    label: 'Twilight Neon Bay',
    skyTop: 0x0b172a,
    skyHorizon: 0x1c4a6b,
    skySunGlow: 0x38bdf8,
    sunColor: 0xa5d8ff,
    sunDir: [0.3, 0.55, -0.78],
    sunIntensity: 1.25,
    hemiSky: 0x4ba3e3,
    hemiGround: 0x163128,
    hemiIntensity: 0.85,
    fogColor: 0x12324a,
    fogDensity: 0.00105,
    emissiveBoost: 1.45,
    starsOpacity: 0.85,
  },
};

const QUALITY_STORAGE_KEY = 'openfairway:quality';
const THEME_STORAGE_KEY = 'openfairway:theme';

export function detectDefaultQuality(): QualityPresetId {
  try {
    const saved = localStorage.getItem(QUALITY_STORAGE_KEY);
    if (saved === 'mobile' || saved === 'chromebook' || saved === 'ultra') {
      return saved;
    }
  } catch {
    // ignore storage failures
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  const width = typeof window !== 'undefined' ? window.innerWidth : 1280;

  if (/Android|iPhone|iPad|iPod/i.test(ua) || width < 768) {
    return 'mobile';
  }
  if (/CrOS/i.test(ua) || cores <= 6) {
    return 'chromebook';
  }
  return 'ultra';
}

export function saveQualityPreference(id: QualityPresetId): void {
  try {
    localStorage.setItem(QUALITY_STORAGE_KEY, id);
  } catch {
    // ignore
  }
}

export function loadThemePreference(): SkyThemeId {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'day' || saved === 'sunset' || saved === 'twilight') {
      return saved;
    }
  } catch {
    // ignore
  }
  return 'day';
}

export function saveThemePreference(id: SkyThemeId): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, id);
  } catch {
    // ignore
  }
}
