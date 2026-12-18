import type { ShotInput } from '../physics/types';
import {
  ALL_METRIC_KEYS,
  isNewTrackmanShot,
  parseGsproOpenConnectJson,
  parseTrackmanMetricValue,
  parseTrackmanReadingMap,
  type TrackmanMetricKey,
} from './parseTrackman';

export interface NormalizedRect {
  x: number; // 0..1
  y: number; // 0..1
  w: number; // 0..1
  h: number; // 0..1
}

export interface BridgePreset {
  regions: Partial<Record<TrackmanMetricKey, NormalizedRect>>;
  invertTiles: boolean;
  settleDelayMs: number;
}

export interface BridgePreviewSample {
  key: TrackmanMetricKey;
  rawOcr: string;
  parsedValue: number | null;
  previewDataUrl: string;
}

export interface BridgeCallbacks {
  onStatusChange?: (status: string, active: boolean) => void;
  onShotDetected?: (shot: ShotInput, source: 'ocr' | 'ws') => void;
  onPreviewsUpdated?: (samples: BridgePreviewSample[]) => void;
}

const STORAGE_KEY = 'openfairway:trackman-bridge-preset';

export class ScreenBridge {
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement;
  private pollTimer: number | null = null;
  private settleTimer: number | null = null;
  private workerPromise: Promise<import('tesseract.js').Worker> | null = null;
  private ocrBusy = false;

  private preset: BridgePreset = {
    regions: {},
    invertTiles: true,
    settleDelayMs: 350,
  };

  private lastSignature: Partial<Record<TrackmanMetricKey, Uint8Array>> = {};
  private lastShot: ShotInput | null = null;
  private callbacks: BridgeCallbacks;
  private ws: WebSocket | null = null;

  constructor(callbacks: BridgeCallbacks) {
    this.callbacks = callbacks;
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.loadPreset();
  }

  isScreenCaptureSupported(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function')
    );
  }

  isCapturing(): boolean {
    return Boolean(this.stream && this.stream.active);
  }

  getVideoElement(): HTMLVideoElement {
    return this.video;
  }

  getPreset(): BridgePreset {
    return this.preset;
  }

  setRegion(key: TrackmanMetricKey, rect: NormalizedRect): void {
    this.preset.regions[key] = rect;
    delete this.lastSignature[key];
    this.savePreset();
  }

  clearRegion(key: TrackmanMetricKey): void {
    delete this.preset.regions[key];
    delete this.lastSignature[key];
    this.savePreset();
  }

  setInvertTiles(invert: boolean): void {
    this.preset.invertTiles = invert;
    this.savePreset();
  }

  setSettleDelayMs(ms: number): void {
    this.preset.settleDelayMs = Math.max(100, Math.min(1200, ms));
    this.savePreset();
  }

  applyMockDefaultLayout(): void {
    // Matches public/mock-trackman.html grid coordinates cleanly for instant testing
    this.preset.regions = {
      ballSpeed: { x: 0.055, y: 0.24, w: 0.28, h: 0.2 },
      launchAngle: { x: 0.36, y: 0.24, w: 0.28, h: 0.2 },
      launchDirection: { x: 0.665, y: 0.24, w: 0.28, h: 0.2 },
      spinRate: { x: 0.055, y: 0.52, w: 0.28, h: 0.2 },
      spinAxis: { x: 0.36, y: 0.52, w: 0.28, h: 0.2 },
      clubSpeed: { x: 0.665, y: 0.52, w: 0.28, h: 0.2 },
      carry: { x: 0.055, y: 0.78, w: 0.28, h: 0.16 },
    };
    this.preset.invertTiles = true;
    this.lastSignature = {};
    this.savePreset();
  }

  exportPresetJson(): string {
    return JSON.stringify(this.preset, null, 2);
  }

  importPresetJson(json: string): void {
    const parsed = JSON.parse(json) as Partial<BridgePreset>;
    this.preset = {
      regions: parsed.regions || {},
      invertTiles: typeof parsed.invertTiles === 'boolean' ? parsed.invertTiles : true,
      settleDelayMs: typeof parsed.settleDelayMs === 'number' ? parsed.settleDelayMs : 350,
    };
    this.lastSignature = {};
    this.savePreset();
  }

  private loadPreset(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        this.importPresetJson(raw);
      }
    } catch {
      // ignore invalid storage
    }
  }

  private savePreset(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.preset));
    } catch {
      // ignore
    }
  }

  async startScreenCapture(): Promise<void> {
    if (!this.isScreenCaptureSupported()) {
      throw new Error('Screen Capture (getDisplayMedia) is not supported on this browser/device.');
    }
    this.stopScreenCapture();

    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 10 },
      audio: false,
    });
    this.stream = stream;
    this.video.srcObject = stream;
    await this.video.play();

    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      this.stopScreenCapture();
    });

    this.lastSignature = {};
    this.callbacks.onStatusChange?.('Watching TrackMan Screen', true);
    this.pollTimer = window.setInterval(() => this.pollFrameDiff(), 130);
  }

  stopScreenCapture(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.settleTimer !== null) {
      clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.video.srcObject = null;
    this.callbacks.onStatusChange?.(
      this.ws && this.ws.readyState === WebSocket.OPEN ? 'WS Relay Active' : 'Disconnected',
      Boolean(this.ws && this.ws.readyState === WebSocket.OPEN),
    );
  }

  private async getOcrWorker(): Promise<import('tesseract.js').Worker> {
    if (!this.workerPromise) {
      this.workerPromise = (async () => {
        const { createWorker } = await import('tesseract.js');
        const worker = await createWorker('eng');
        await worker.setParameters({
          tessedit_char_whitelist: '0123456789.-+LR,',
        });
        return worker;
      })();
    }
    return this.workerPromise;
  }

  private pollFrameDiff(): void {
    if (!this.isCapturing() || this.ocrBusy) return;
    if (this.video.readyState < 2 || this.video.videoWidth === 0) return;

    const activeKeys = ALL_METRIC_KEYS.filter((k) => Boolean(this.preset.regions[k]));
    if (activeKeys.length < 3) return;

    const cw = 48;
    const ch = 24;
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = cw;
    sampleCanvas.height = ch;
    const sctx = sampleCanvas.getContext('2d', { willReadFrequently: true })!;

    let changed = false;
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;

    for (const k of activeKeys) {
      const r = this.preset.regions[k]!;
      sctx.drawImage(
        this.video,
        r.x * vw,
        r.y * vh,
        Math.max(4, r.w * vw),
        Math.max(4, r.h * vh),
        0,
        0,
        cw,
        ch,
      );
      const img = sctx.getImageData(0, 0, cw, ch).data;
      const gray = new Uint8Array(cw * ch);
      for (let i = 0; i < gray.length; i++) {
        gray[i] = (img[i * 4] * 3 + img[i * 4 + 1] * 6 + img[i * 4 + 2]) / 10;
      }

      const prev = this.lastSignature[k];
      if (!prev) {
        this.lastSignature[k] = gray;
        changed = true;
      } else {
        let diffSum = 0;
        for (let i = 0; i < gray.length; i++) {
          diffSum += Math.abs(gray[i] - prev[i]);
        }
        const mad = diffSum / gray.length;
        if (mad > 6.5) {
          this.lastSignature[k] = gray;
          changed = true;
        }
      }
    }

    if (changed) {
      if (this.settleTimer !== null) clearTimeout(this.settleTimer);
      this.settleTimer = window.setTimeout(() => {
        void this.readNow(true);
      }, this.preset.settleDelayMs);
    }
  }

  private renderPreprocessedCrop(rect: NormalizedRect): HTMLCanvasElement {
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    const sx = Math.max(0, Math.floor(rect.x * vw));
    const sy = Math.max(0, Math.floor(rect.y * vh));
    const sw = Math.max(8, Math.floor(rect.w * vw));
    const sh = Math.max(8, Math.floor(rect.h * vh));

    const scale = 3;
    const pad = 16;
    const canvas = document.createElement('canvas');
    canvas.width = sw * scale + pad * 2;
    canvas.height = sh * scale + pad * 2;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.video, sx, sy, sw, sh, pad, pad, sw * scale, sh * scale);

    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      let lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (this.preset.invertTiles) lum = 255 - lum;
      // Crisp high-contrast soft-binarization for Tesseract
      const contrasted = lum < 128 ? Math.max(0, (lum - 40) * 0.7) : Math.min(255, 195 + (lum - 128) * 0.6);
      d[i] = contrasted;
      d[i + 1] = contrasted;
      d[i + 2] = contrasted;
    }
    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  async readNow(autoFireIfNew = false): Promise<ShotInput | null> {
    if (!this.isCapturing() || this.video.videoWidth === 0 || this.ocrBusy) return null;
    this.ocrBusy = true;
    try {
      const worker = await this.getOcrWorker();
      const readings: Partial<Record<TrackmanMetricKey, string>> = {};
      const previews: BridgePreviewSample[] = [];

      for (const k of ALL_METRIC_KEYS) {
        const rect = this.preset.regions[k];
        if (!rect) continue;
        const cropCanvas = this.renderPreprocessedCrop(rect);
        const {
          data: { text },
        } = await worker.recognize(cropCanvas);
        const trimmed = text.trim();
        readings[k] = trimmed;
        previews.push({
          key: k,
          rawOcr: trimmed,
          parsedValue: parseTrackmanMetricValue(k, trimmed),
          previewDataUrl: cropCanvas.toDataURL('image/png'),
        });
      }

      this.callbacks.onPreviewsUpdated?.(previews);
      const parsedShot = parseTrackmanReadingMap(readings);
      if (parsedShot) {
        if (!autoFireIfNew || isNewTrackmanShot(this.lastShot, parsedShot)) {
          this.lastShot = parsedShot;
          this.callbacks.onShotDetected?.(parsedShot, 'ocr');
        }
      }
      return parsedShot;
    } finally {
      this.ocrBusy = false;
    }
  }

  connectWebSocket(url: string): void {
    this.disconnectWebSocket();
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      this.callbacks.onStatusChange?.('WS Relay Connected', true);
    };
    ws.onmessage = (ev) => {
      const shot = parseGsproOpenConnectJson(String(ev.data));
      if (shot) {
        this.callbacks.onShotDetected?.(shot, 'ws');
      }
    };
    ws.onerror = () => {
      this.callbacks.onStatusChange?.('WS Relay Error', this.isCapturing());
    };
    ws.onclose = () => {
      if (!this.isCapturing()) {
        this.callbacks.onStatusChange?.('Disconnected', false);
      }
    };
  }

  disconnectWebSocket(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  dispose(): void {
    this.stopScreenCapture();
    this.disconnectWebSocket();
    if (this.workerPromise) {
      void this.workerPromise.then((w) => w.terminate());
      this.workerPromise = null;
    }
  }
}
