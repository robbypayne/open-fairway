import {
  ALL_METRIC_KEYS,
  METRIC_LABELS,
  type TrackmanMetricKey,
} from '../bridge/parseTrackman';
import type { BridgePreviewSample, ScreenBridge } from '../bridge/ScreenBridge';

const METRIC_COLORS: Record<TrackmanMetricKey, string> = {
  ballSpeed: '#25c15a',
  launchAngle: '#2eb8ff',
  launchDirection: '#f5b82e',
  spinRate: '#ff5a36',
  spinAxis: '#f472b6',
  clubSpeed: '#a3e635',
  carry: '#e2e8f0',
};

export class BridgeModal {
  private backdrop: HTMLElement;
  private panel: HTMLElement;
  private bridge: ScreenBridge;

  private selectedKey: TrackmanMetricKey = 'ballSpeed';
  private previews: BridgePreviewSample[] = [];
  private statusText = '';
  private wsUrl = 'ws://localhost:9210';
  private previewAnimId = 0;

  private dragging = false;
  private dragStart = { x: 0, y: 0 };
  private dragCurr = { x: 0, y: 0 };

  constructor(backdrop: HTMLElement, panel: HTMLElement, bridge: ScreenBridge) {
    this.backdrop = backdrop;
    this.panel = panel;
    this.bridge = bridge;

    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.close();
    });
  }

  open(): void {
    this.backdrop.classList.remove('hidden');
    this.render();
    this.startPreviewLoop();
  }

  close(): void {
    this.backdrop.classList.add('hidden');
    cancelAnimationFrame(this.previewAnimId);
  }

  setPreviews(samples: BridgePreviewSample[]): void {
    this.previews = samples;
    if (!this.backdrop.classList.contains('hidden')) {
      this.renderPreviewsList();
    }
  }

  private startPreviewLoop(): void {
    cancelAnimationFrame(this.previewAnimId);
    const tick = () => {
      if (this.backdrop.classList.contains('hidden')) return;
      this.drawPreviewFrame();
      this.previewAnimId = requestAnimationFrame(tick);
    };
    this.previewAnimId = requestAnimationFrame(tick);
  }

  private drawPreviewFrame(): void {
    const canvas = this.panel.querySelector('#bridge-preview-canvas') as HTMLCanvasElement | null;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const video = this.bridge.getVideoElement();
    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#091510';
    ctx.fillRect(0, 0, w, h);

    if (this.bridge.isCapturing() && video.readyState >= 2 && video.videoWidth > 0) {
      ctx.drawImage(video, 0, 0, w, h);
    } else {
      ctx.fillStyle = '#89a396';
      ctx.font = '600 15px Outfit, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Click "Start Screen Capture" and share your TrackMan or Mock window', w / 2, h / 2 - 10);
      ctx.font = '500 13px Outfit, sans-serif';
      ctx.fillStyle = '#5e796c';
      ctx.fillText('Then select a metric chip and drag a highlight box over that number', w / 2, h / 2 + 16);
    }

    // Draw saved metric boxes
    const regions = this.bridge.getPreset().regions;
    for (const k of ALL_METRIC_KEYS) {
      const r = regions[k];
      if (!r) continue;
      const rx = r.x * w;
      const ry = r.y * h;
      const rw = r.w * w;
      const rh = r.h * h;
      const col = METRIC_COLORS[k];

      ctx.strokeStyle = col;
      ctx.lineWidth = k === this.selectedKey ? 3 : 2;
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.fillStyle = col;
      ctx.fillRect(rx, Math.max(0, ry - 16), 115, 16);
      ctx.fillStyle = '#07130d';
      ctx.font = '800 10px Outfit, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(k.toUpperCase(), rx + 4, Math.max(11, ry - 4));
    }

    // Active drag box
    if (this.dragging) {
      const x0 = Math.min(this.dragStart.x, this.dragCurr.x) * w;
      const y0 = Math.min(this.dragStart.y, this.dragCurr.y) * h;
      const bw = Math.abs(this.dragCurr.x - this.dragStart.x) * w;
      const bh = Math.abs(this.dragCurr.y - this.dragStart.y) * h;
      ctx.strokeStyle = '#ffffff';
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 2;
      ctx.strokeRect(x0, y0, bw, bh);
      ctx.setLineDash([]);
    }
  }

  private renderPreviewsList(): void {
    const list = this.panel.querySelector('#ocr-preview-list');
    if (!list) return;
    if (this.previews.length === 0) {
      list.innerHTML = `<div style="font-size:12px;color:var(--text-muted);">No OCR reads yet. Capture screen & click "Test Read Now".</div>`;
      return;
    }
    list.innerHTML = this.previews
      .map(
        (p) => `
      <div class="ocr-preview-card">
        <div style="display:flex;justify-content:space-between;font-weight:700;">
          <span>${p.key}</span>
          <span style="color:var(--emerald);font-family:var(--font-mono);">${p.parsedValue ?? '—'}</span>
        </div>
        <img src="${p.previewDataUrl}" alt="${p.key} OCR crop" />
        <div style="font-family:var(--font-mono);color:var(--text-muted);">OCR: "${p.rawOcr || '—'}"</div>
      </div>`,
      )
      .join('');
  }

  render(): void {
    const supported = this.bridge.isScreenCaptureSupported();
    const capturing = this.bridge.isCapturing();
    const preset = this.bridge.getPreset();

    this.panel.innerHTML = `
      <div class="panel-head">
        <div>
          <h2>TrackMan Screen-Capture OCR Bridge</h2>
          <span style="font-size:12px;color:var(--text-muted);">
            Share a second monitor or TrackMan fitting window, draw highlight boxes over numbers, and stream live shots straight into OpenFairway.
          </span>
        </div>
        <button class="hud-btn" id="close-bridge-modal">Close</button>
      </div>

      ${
        !supported
          ? `<div style="padding:10px 12px;border-radius:10px;background:rgba(255,90,54,0.16);border:1px solid rgba(255,90,54,0.45);font-size:13px;">
              Screen Capture (<code>getDisplayMedia</code>) is not available on this mobile browser. You can still use the WebSocket Relay below or desktop Chrome / Chromebook!
            </div>`
          : ''
      }

      ${
        this.statusText
          ? `<div style="padding:8px 12px;border-radius:10px;background:rgba(37,193,90,0.14);border:1px solid rgba(37,193,90,0.35);font-size:13px;">
              ${this.statusText}
            </div>`
          : ''
      }

      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
        <button class="btn-primary" style="flex:0 0 auto;" id="bridge-capture-btn" ${!supported ? 'disabled' : ''}>
          ${capturing ? 'Stop Screen Capture' : 'Start Screen Capture'}
        </button>
        <button class="btn-secondary" id="launch-mock-tm-btn">Launch Mock TrackMan Window</button>
        <button class="btn-secondary" id="apply-mock-layout-btn">Apply Mock Layout</button>
        <button class="btn-secondary" id="test-read-now-btn" ${!capturing ? 'disabled' : ''}>Test Read Now</button>
      </div>

      <div class="bridge-grid">
        <div style="display:flex;flex-direction:column;gap:8px;">
          <div style="font-size:12px;color:var(--text-muted);">
            1) Pick a metric chip below · 2) Click & drag over that numeric tile on the shared preview:
          </div>
          <div class="metric-palette">
            ${ALL_METRIC_KEYS.map((k) => {
              const mapped = Boolean(preset.regions[k]);
              const sel = k === this.selectedKey;
              return `<button class="metric-chip ${sel ? 'selected' : ''} ${mapped ? 'mapped' : ''}" data-metric-key="${k}">
                ${METRIC_LABELS[k]}${mapped ? ' ✓' : ''}
              </button>`;
            }).join('')}
          </div>
          <div class="bridge-canvas-wrap">
            <canvas id="bridge-preview-canvas" width="640" height="380"></canvas>
          </div>
        </div>

        <div style="display:flex;flex-direction:column;gap:10px;">
          <div style="background:rgba(255,255,255,0.04);padding:11px;border-radius:12px;display:flex;flex-direction:column;gap:8px;">
            <strong>OCR Calibration & Presets</strong>
            <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer;">
              <input type="checkbox" id="bridge-invert-chk" ${preset.invertTiles ? 'checked' : ''} />
              Dark TrackMan Tiles (Invert to Black-on-White)
            </label>
            <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">
              <span>Settle Delay after shot detected: <strong id="settle-val">${preset.settleDelayMs} ms</strong></span>
              <input type="range" id="settle-slider" min="150" max="1000" step="50" value="${preset.settleDelayMs}" />
            </label>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button class="mini-btn" id="clear-metric-btn">Clear Selected Box</button>
              <button class="mini-btn" id="export-preset-btn">Copy Preset JSON</button>
              <button class="mini-btn" id="import-preset-btn">Paste Preset JSON</button>
            </div>
          </div>

          <div style="background:rgba(255,255,255,0.04);padding:11px;border-radius:12px;display:flex;flex-direction:column;gap:8px;">
            <strong>Optional WebSocket Relay (GSPro Open Connect JSON)</strong>
            <div style="display:flex;gap:6px;">
              <input class="text-input" id="ws-url-input" value="${this.wsUrl}" style="font-size:12px;padding:6px 9px;" />
              <button class="btn-secondary" id="ws-connect-btn" style="padding:6px 10px;">Connect</button>
            </div>
          </div>

          <div>
            <strong style="font-size:13px;">Live OCR Previews</strong>
            <div class="ocr-preview-list" id="ocr-preview-list" style="margin-top:6px;"></div>
          </div>
        </div>
      </div>
    `;

    this.renderPreviewsList();

    this.panel.querySelector('#close-bridge-modal')?.addEventListener('click', () => this.close());
    this.panel.querySelector('#launch-mock-tm-btn')?.addEventListener('click', () => {
      window.open(`${import.meta.env.BASE_URL}mock-trackman.html`, 'openfairwayMockTM', 'width=1060,height=700');
      this.statusText = 'Opened Mock TrackMan Window! Click "Start Screen Capture" and share that window or tab.';
      this.render();
    });

    this.panel.querySelector('#apply-mock-layout-btn')?.addEventListener('click', () => {
      this.bridge.applyMockDefaultLayout();
      this.statusText = 'Applied Mock TrackMan readout box layout!';
      this.render();
    });

    this.panel.querySelector('#bridge-capture-btn')?.addEventListener('click', async () => {
      if (this.bridge.isCapturing()) {
        this.bridge.stopScreenCapture();
        this.statusText = 'Screen capture stopped.';
        this.render();
      } else {
        try {
          await this.bridge.startScreenCapture();
          this.statusText = 'Screen capture active! Watching highlighted metric tiles.';
          this.render();
          this.startPreviewLoop();
        } catch (err) {
          this.statusText = `Capture canceled or failed: ${err instanceof Error ? err.message : String(err)}`;
          this.render();
        }
      }
    });

    this.panel.querySelector('#test-read-now-btn')?.addEventListener('click', async () => {
      this.statusText = 'Running OCR across mapped boxes...';
      this.render();
      const shot = await this.bridge.readNow(false);
      this.statusText = shot
        ? `OCR Success: ${shot.ballSpeedMph} mph, ${shot.launchAngleDeg}° VLA, ${shot.spinRateRpm} rpm!`
        : 'OCR could not parse all required metrics (Ball Speed, Launch Angle, Spin Rate). Check boxes & invert toggle.';
      this.render();
    });

    this.panel.querySelectorAll<HTMLButtonElement>('[data-metric-key]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedKey = btn.dataset.metricKey as TrackmanMetricKey;
        this.render();
      });
    });

    const invertChk = this.panel.querySelector('#bridge-invert-chk') as HTMLInputElement | null;
    invertChk?.addEventListener('change', () => {
      this.bridge.setInvertTiles(invertChk.checked);
    });

    const settleSlider = this.panel.querySelector('#settle-slider') as HTMLInputElement | null;
    const settleVal = this.panel.querySelector('#settle-val');
    settleSlider?.addEventListener('input', () => {
      const ms = parseInt(settleSlider.value, 10);
      this.bridge.setSettleDelayMs(ms);
      if (settleVal) settleVal.textContent = `${ms} ms`;
    });

    this.panel.querySelector('#clear-metric-btn')?.addEventListener('click', () => {
      this.bridge.clearRegion(this.selectedKey);
      this.render();
    });

    this.panel.querySelector('#export-preset-btn')?.addEventListener('click', async () => {
      const json = this.bridge.exportPresetJson();
      try {
        await navigator.clipboard.writeText(json);
        this.statusText = 'Copied preset JSON to clipboard!';
      } catch {
        window.prompt('Copy preset JSON:', json);
      }
      this.render();
    });

    this.panel.querySelector('#import-preset-btn')?.addEventListener('click', () => {
      const txt = window.prompt('Paste bridge preset JSON:');
      if (!txt) return;
      try {
        this.bridge.importPresetJson(txt);
        this.statusText = 'Imported bridge preset JSON!';
      } catch {
        this.statusText = 'Invalid JSON preset.';
      }
      this.render();
    });

    const wsInput = this.panel.querySelector('#ws-url-input') as HTMLInputElement | null;
    wsInput?.addEventListener('input', () => (this.wsUrl = wsInput.value));
    this.panel.querySelector('#ws-connect-btn')?.addEventListener('click', () => {
      try {
        this.bridge.connectWebSocket(this.wsUrl);
        this.statusText = `Connecting WebSocket to ${this.wsUrl}...`;
      } catch (err) {
        this.statusText = `WebSocket error: ${err instanceof Error ? err.message : String(err)}`;
      }
      this.render();
    });

    // Interactive rectangle drawing on preview canvas
    const canvas = this.panel.querySelector('#bridge-preview-canvas') as HTMLCanvasElement | null;
    if (canvas) {
      const normPoint = (e: PointerEvent) => {
        const rect = canvas.getBoundingClientRect();
        return {
          x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
          y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
        };
      };

      canvas.addEventListener('pointerdown', (e) => {
        this.dragging = true;
        this.dragStart = normPoint(e);
        this.dragCurr = { ...this.dragStart };
      });
      canvas.addEventListener('pointermove', (e) => {
        if (!this.dragging) return;
        this.dragCurr = normPoint(e);
      });
      canvas.addEventListener('pointerup', () => {
        if (!this.dragging) return;
        this.dragging = false;
        const x = Math.min(this.dragStart.x, this.dragCurr.x);
        const y = Math.min(this.dragStart.y, this.dragCurr.y);
        const w = Math.abs(this.dragCurr.x - this.dragStart.x);
        const h = Math.abs(this.dragCurr.y - this.dragStart.y);
        if (w > 0.02 && h > 0.02) {
          this.bridge.setRegion(this.selectedKey, { x, y, w, h });
          // Auto-advance to next unmapped metric for quick setup
          const nextUnmapped = ALL_METRIC_KEYS.find((k) => !this.bridge.getPreset().regions[k]);
          if (nextUnmapped) this.selectedKey = nextUnmapped;
          this.render();
        }
      });
    }
  }
}
