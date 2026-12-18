import { CLUB_PRESETS, type ClubPreset, type ShotInput } from '../physics/types';
import {
  analyzeSwipeSwing,
  type SwipeSample,
  type SwipeSwingAnalysis,
} from './swipeSwingMath';

export interface SwingDockCallbacks {
  onAimChange: (deg: number) => void;
  onFireShot: (input: ShotInput) => void;
}

const SWIPE_REST_Y = 0.36;

export class SwingControls {
  private container: HTMLElement;
  private callbacks: SwingDockCallbacks;

  private activeTab: 'swipe' | 'meter' | 'lab' = 'swipe';
  private selectedClub: ClubPreset = CLUB_PRESETS[3]; // 7i default
  private aimDeg = 0;
  private collapsed = false;

  // Swipe gesture pad state
  private swiping = false;
  private swipeSamples: SwipeSample[] = [];
  private lastSwipeResult: SwipeSwingAnalysis | null = null;
  private lastSwipePath: SwipeSample[] = [];

  // 2-tap meter state
  private swingPhase: 'idle' | 'power' | 'accuracy' = 'idle';
  private cursorPos = 0; // 0..1
  private cursorDir = 1;
  private lockedPower = 1.0;
  private animId = 0;
  private lastTs = 0;

  // Shot Lab manual overrides
  private labBallSpeed = 120;
  private labLaunchAngle = 16.3;
  private labLaunchDir = 0;
  private labSpinRate = 7097;
  private labSpinAxis = 0;

  constructor(container: HTMLElement, callbacks: SwingDockCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.syncLabToClub(this.selectedClub);
    this.render();
    window.addEventListener('keydown', this.onKeyDown);
  }

  setSuggestedClub(clubId: string): void {
    const found = CLUB_PRESETS.find((c) => c.id === clubId);
    if (found) {
      this.selectedClub = found;
      this.syncLabToClub(found);
      this.render();
    }
  }

  setAimDisplay(deg: number): void {
    this.aimDeg = deg;
    const slider = this.container.querySelector('#aim-slider') as HTMLInputElement | null;
    const val = this.container.querySelector('#aim-val');
    if (slider) slider.value = String(Math.round(deg));
    if (val) val.textContent = `${deg === 0 ? '0°' : `${Math.abs(Math.round(deg))}°${deg < 0 ? 'L' : 'R'}`}`;
  }

  private syncLabToClub(club: ClubPreset): void {
    this.labBallSpeed = club.ballSpeedMph;
    this.labLaunchAngle = club.launchAngleDeg;
    this.labLaunchDir = 0;
    this.labSpinRate = club.spinRateRpm;
    this.labSpinAxis = 0;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.code === 'Space') {
      e.preventDefault();
      if (this.activeTab === 'meter') {
        this.advanceSwing();
      } else if (this.activeTab === 'lab') {
        this.fireLabShot();
      } else {
        this.fireTestShot(false);
      }
    } else if (e.key === 't' || e.key === 'T') {
      this.fireTestShot(false);
    } else if (e.key === 'a' || e.key === 'A' || e.key === 'ArrowLeft') {
      this.callbacks.onAimChange(Math.max(-35, this.aimDeg - 2));
    } else if (e.key === 'd' || e.key === 'D' || e.key === 'ArrowRight') {
      this.callbacks.onAimChange(Math.min(35, this.aimDeg + 2));
    }
  };

  private advanceSwing(): void {
    if (this.swingPhase === 'idle') {
      this.swingPhase = 'power';
      this.cursorPos = 0.05;
      this.cursorDir = 1;
      this.lastTs = performance.now();
      this.updateSwingButtonLabel();
      this.tickMeter();
    } else if (this.swingPhase === 'power') {
      this.lockedPower = Math.max(0.25, Math.min(1.06, 0.35 + this.cursorPos * 0.78));
      this.swingPhase = 'accuracy';
      this.cursorDir = -1;
      this.updateSwingButtonLabel();
    } else if (this.swingPhase === 'accuracy') {
      cancelAnimationFrame(this.animId);
      const timingError = this.cursorPos - 0.14;
      const club = this.selectedClub;
      const power = this.lockedPower;

      const shot: ShotInput = {
        ballSpeedMph: Math.round(club.ballSpeedMph * power * 10) / 10,
        launchAngleDeg: club.launchAngleDeg,
        launchDirectionDeg: Math.round(timingError * 4.5 * 10) / 10,
        spinRateRpm: Math.round(club.spinRateRpm * (0.9 + power * 0.1)),
        spinAxisDeg: Math.round(timingError * 14 * 10) / 10,
        clubName: club.name,
      };
      this.swingPhase = 'idle';
      this.cursorPos = 0;
      this.updateSwingButtonLabel();
      this.updateCursorDom();
      this.callbacks.onFireShot(shot);
    }
  }

  private tickMeter = (): void => {
    if (this.swingPhase === 'idle') return;
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastTs) / 1000);
    this.lastTs = now;

    this.cursorPos += this.cursorDir * dt * 1.45;
    if (this.swingPhase === 'power' && this.cursorPos >= 1) {
      this.cursorPos = 1;
      this.cursorDir = -1;
    } else if (this.swingPhase === 'power' && this.cursorPos <= 0) {
      this.cursorPos = 0;
      this.cursorDir = 1;
    } else if (this.swingPhase === 'accuracy' && this.cursorPos <= 0) {
      this.cursorPos = 0.14;
      this.advanceSwing();
      return;
    }

    this.updateCursorDom();
    this.animId = requestAnimationFrame(this.tickMeter);
  };

  private updateCursorDom(): void {
    const cur = this.container.querySelector('#swing-cursor') as HTMLElement | null;
    if (cur) cur.style.left = `${Math.round(this.cursorPos * 100)}%`;
  }

  private updateSwingButtonLabel(): void {
    const btn = this.container.querySelector('#swing-action-btn') as HTMLButtonElement | null;
    if (!btn) return;
    if (this.swingPhase === 'idle') btn.textContent = 'Start Swing (Space)';
    else if (this.swingPhase === 'power') btn.textContent = 'Set Power!';
    else btn.textContent = 'Strike Now!';
  }

  private fireTestShot(withBayVariance: boolean): void {
    const c = this.selectedClub;
    if (!withBayVariance) {
      this.callbacks.onFireShot({
        ballSpeedMph: c.ballSpeedMph,
        launchAngleDeg: c.launchAngleDeg,
        launchDirectionDeg: 0,
        spinRateRpm: c.spinRateRpm,
        spinAxisDeg: 0,
        clubName: c.name,
      });
      return;
    }

    const speedDelta = (Math.random() - 0.5) * 6.0;
    const hla = (Math.random() - 0.5) * 4.0;
    const axis = (Math.random() - 0.5) * 12.0;
    const spinDelta = (Math.random() - 0.5) * 500;
    this.callbacks.onFireShot({
      ballSpeedMph: Math.max(8, Math.round((c.ballSpeedMph + speedDelta) * 10) / 10),
      launchAngleDeg: c.launchAngleDeg,
      launchDirectionDeg: Math.round(hla * 10) / 10,
      spinRateRpm: Math.max(150, Math.round(c.spinRateRpm + spinDelta)),
      spinAxisDeg: Math.round(axis * 10) / 10,
      clubName: c.name,
    });
  }

  private fireLabShot(): void {
    this.callbacks.onFireShot({
      ballSpeedMph: this.labBallSpeed,
      launchAngleDeg: this.labLaunchAngle,
      launchDirectionDeg: this.labLaunchDir,
      spinRateRpm: this.labSpinRate,
      spinAxisDeg: this.labSpinAxis,
      clubName: 'Shot Lab',
    });
  }

  private toSwipeSample(e: PointerEvent, canvas: HTMLCanvasElement): SwipeSample {
    const rect = canvas.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    return {
      x: (nx - 0.5) * 2,
      y: ny,
      t: performance.now(),
    };
  }

  private drawSwipePad(): void {
    const canvas = this.container.querySelector('#swipe-swing-canvas') as HTMLCanvasElement | null;
    if (!canvas) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = canvas.clientWidth || 316;
    const cssH = canvas.clientHeight || 168;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    const w = cssW;
    const h = cssH;
    const cx = w * 0.5;
    const restY = h * SWIPE_REST_Y;

    // Turf lane background
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, '#0f281e');
    bgGrad.addColorStop(1, '#091711');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Sweet center corridor
    const corridorW = w * 0.14;
    ctx.fillStyle = 'rgba(37, 193, 90, 0.12)';
    ctx.fillRect(cx - corridorW * 0.5, 0, corridorW, h);

    // Dashed centerline
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(cx, 12);
    ctx.lineTo(cx, h - 10);
    ctx.stroke();
    ctx.setLineDash([]);

    // Target gate line near top
    ctx.strokeStyle = 'rgba(46, 184, 255, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(w * 0.2, h * 0.14);
    ctx.lineTo(w * 0.8, h * 0.14);
    ctx.stroke();

    // Backswing power arcs (50%, 75%, 100%)
    const nom = this.selectedClub.nominalCarryYards;
    const arcs = [
      { frac: 0.23, label: `50% · ${Math.round(nom * 0.5)}y`, color: 'rgba(46, 184, 255, 0.35)' },
      { frac: 0.34, label: `75% · ${Math.round(nom * 0.75)}y`, color: 'rgba(37, 193, 90, 0.42)' },
      { frac: 0.46, label: `100% · ${nom}y`, color: 'rgba(245, 184, 46, 0.55)' },
    ];
    ctx.font = '700 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    for (const a of arcs) {
      const rPx = h * a.frac;
      ctx.strokeStyle = a.color;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(cx, restY, rPx, Math.PI * 0.15, Math.PI * 0.85);
      ctx.stroke();
      ctx.fillStyle = 'rgba(226, 232, 240, 0.65)';
      ctx.fillText(a.label, w - 8, Math.min(h - 6, restY + rPx + 2));
    }

    // Previous or active swing path
    const pathPts = this.swiping ? this.swipeSamples : this.lastSwipePath;
    if (pathPts.length >= 2) {
      ctx.beginPath();
      pathPts.forEach((pt, idx) => {
        const px = cx + pt.x * (w * 0.5);
        const py = pt.y * h;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.strokeStyle = this.swiping ? '#38bdf8' : 'rgba(37, 193, 90, 0.7)';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    }

    // Compute live pull visuals when swiping
    let ballX = cx;
    let ballY = restY;
    let livePowerPct = 0;

    if (this.swiping && this.swipeSamples.length > 0) {
      const curr = this.swipeSamples[this.swipeSamples.length - 1];
      const start = this.swipeSamples[0];
      const currPx = cx + curr.x * (w * 0.5);
      const currPy = curr.y * h;

      // Elastic tether from rest ball to thumb/cursor
      const pullDepth = Math.max(0, curr.y - start.y);
      livePowerPct = Math.round(Math.min(106, (0.38 + (pullDepth / 0.46) * 0.62) * 100));

      ctx.strokeStyle = livePowerPct >= 95 ? '#f5b82e' : '#25c15a';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(cx, restY);
      ctx.lineTo(currPx, currPy);
      ctx.stroke();

      // Draw moving handle/clubhead indicator
      ctx.fillStyle = livePowerPct >= 95 ? '#f5b82e' : '#38bdf8';
      ctx.beginPath();
      ctx.arc(currPx, currPy, 9, 0, Math.PI * 2);
      ctx.fill();

      // Live projected carry badge
      const projYards = Math.round((nom * livePowerPct) / 100);
      ctx.fillStyle = 'rgba(13, 29, 22, 0.9)';
      ctx.fillRect(8, 8, 128, 22);
      ctx.strokeStyle = 'rgba(255,255,255,0.2)';
      ctx.strokeRect(8, 8, 128, 22);
      ctx.fillStyle = '#f5b82e';
      ctx.textAlign = 'left';
      ctx.font = '800 11px "JetBrains Mono", monospace';
      ctx.fillText(`${livePowerPct}% · ~${projYards} yds`, 14, 23);

      // Slight visual pullback on ball when pulling back
      if (curr.y > restY / h) {
        ballX = cx + (currPx - cx) * 0.16;
        ballY = restY + (currPy - restY) * 0.16;
      }
    }

    // Golf ball glow + dimpled orb at rest/pull position
    const halo = ctx.createRadialGradient(ballX, ballY, 4, ballX, ballY, 22);
    halo.addColorStop(0, 'rgba(255, 255, 255, 0.42)');
    halo.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(ballX, ballY, 22, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(ballX, ballY, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Subtle hint when idle
    if (!this.swiping) {
      ctx.fillStyle = 'rgba(245, 249, 246, 0.78)';
      ctx.font = '700 11px "Outfit", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('Drag down & flick up (or pull & release)', 10, 20);
    }

    ctx.restore();
  }

  private bindSwipeCanvas(): void {
    const canvas = this.container.querySelector('#swipe-swing-canvas') as HTMLCanvasElement | null;
    if (!canvas) return;

    this.drawSwipePad();

    const finishSwipe = (e: PointerEvent) => {
      if (!this.swiping) return;
      e.stopPropagation();
      this.swiping = false;
      try {
        if (canvas.hasPointerCapture(e.pointerId)) {
          canvas.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore release errors
      }
      this.swipeSamples.push(this.toSwipeSample(e, canvas));
      const analysis = analyzeSwipeSwing(this.swipeSamples, this.selectedClub, SWIPE_REST_Y);
      if (analysis) {
        this.lastSwipeResult = analysis;
        this.lastSwipePath = [...this.swipeSamples];
        this.updateSwipeFeedbackDom();
        this.drawSwipePad();
        this.callbacks.onFireShot(analysis.shot);
      } else {
        this.drawSwipePad();
      }
    };

    canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic events without active pointer
      }
      this.swiping = true;
      this.swipeSamples = [this.toSwipeSample(e, canvas)];
      this.drawSwipePad();
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!this.swiping) return;
      e.preventDefault();
      e.stopPropagation();
      this.swipeSamples.push(this.toSwipeSample(e, canvas));
      this.drawSwipePad();
    });

    canvas.addEventListener('pointerup', finishSwipe);
    canvas.addEventListener('pointercancel', finishSwipe);
  }

  private updateSwipeFeedbackDom(): void {
    const fb = this.container.querySelector('#swipe-feedback-bar');
    if (!fb) return;
    if (!this.lastSwipeResult) {
      fb.textContent = `Ready · ${this.selectedClub.name} (~${this.selectedClub.nominalCarryYards} yds)`;
      return;
    }
    const r = this.lastSwipeResult;
    fb.textContent = `${r.tempoLabel} ${r.powerPct}% · ${r.shapeLabel} (${r.gestureStyle})`;
    fb.setAttribute('data-tier', r.qualityTier);
  }

  render(): void {
    const aimStr =
      this.aimDeg === 0 ? '0°' : `${Math.abs(Math.round(this.aimDeg))}°${this.aimDeg < 0 ? 'L' : 'R'}`;

    this.container.innerHTML = `
      <div class="dock-header">
        <div class="dock-tabs">
          <button class="dock-tab ${this.activeTab === 'swipe' ? 'active' : ''}" id="tab-swipe">Swipe Swing</button>
          <button class="dock-tab ${this.activeTab === 'meter' ? 'active' : ''}" id="tab-meter">Meter</button>
          <button class="dock-tab ${this.activeTab === 'lab' ? 'active' : ''}" id="tab-lab">Shot Lab</button>
        </div>
        <div class="dock-quick-actions">
          <button class="test-shot-btn" id="test-shot-btn" title="Fire a pure test shot with ${this.selectedClub.name} (Key: T)">Test Shot</button>
          <button class="mini-btn" id="random-shot-btn" title="Fire test shot with realistic bay dispersion">+Var</button>
          <button class="mini-btn" id="dock-collapse-btn">${this.collapsed ? 'Show' : 'Hide'}</button>
        </div>
      </div>

      <div class="${this.collapsed ? 'hidden' : ''}">
        <div class="club-strip" id="club-strip">
          ${CLUB_PRESETS.map(
            (c) => `
            <button class="club-pill ${c.id === this.selectedClub.id ? 'active' : ''}" data-club="${c.id}" title="${c.name} (~${c.nominalCarryYards}y)">
              ${c.shortName}
            </button>`,
          ).join('')}
        </div>

        <div class="aim-row" style="margin-top:8px;">
          <span>Aim</span>
          <button class="mini-btn" id="aim-left-btn">◀ L</button>
          <input type="range" id="aim-slider" min="-35" max="35" step="1" value="${Math.round(this.aimDeg)}" />
          <button class="mini-btn" id="aim-right-btn">R ▶</button>
          <span id="aim-val" style="font-family:var(--font-mono);min-width:34px;text-align:right;">${aimStr}</span>
        </div>

        ${
          this.activeTab === 'swipe'
            ? `
          <div class="swipe-pad-wrap" style="margin-top:8px;">
            <canvas id="swipe-swing-canvas"></canvas>
            <div class="swipe-feedback-bar" id="swipe-feedback-bar" data-tier="${this.lastSwipeResult?.qualityTier ?? 'pure'}">
              ${
                this.lastSwipeResult
                  ? `${this.lastSwipeResult.tempoLabel} ${this.lastSwipeResult.powerPct}% · ${this.lastSwipeResult.shapeLabel} (${this.lastSwipeResult.gestureStyle})`
                  : `Ready · ${this.selectedClub.name} (~${this.selectedClub.nominalCarryYards} yds)`
              }
            </div>
          </div>`
            : this.activeTab === 'meter'
              ? `
          <div class="swing-meter-wrap" style="margin-top:8px;">
            <div class="swing-track" id="swing-track">
              <div class="swing-sweetspot"></div>
              <div class="swing-cursor" id="swing-cursor" style="left:${Math.round(this.cursorPos * 100)}%"></div>
            </div>
            <div class="swing-buttons">
              <button class="btn-primary" id="swing-action-btn">Start Swing (Space)</button>
            </div>
          </div>`
              : `
          <div class="lab-grid" style="margin-top:8px;">
            <label class="lab-slider">
              <span>Ball Speed</span>
              <input type="range" id="lab-bs" min="10" max="200" step="0.5" value="${this.labBallSpeed}" />
              <span class="val" id="lab-bs-val">${this.labBallSpeed} mph</span>
            </label>
            <label class="lab-slider">
              <span>Launch Ang</span>
              <input type="range" id="lab-vla" min="1" max="45" step="0.2" value="${this.labLaunchAngle}" />
              <span class="val" id="lab-vla-val">${this.labLaunchAngle}°</span>
            </label>
            <label class="lab-slider">
              <span>Launch Dir</span>
              <input type="range" id="lab-hla" min="-15" max="15" step="0.2" value="${this.labLaunchDir}" />
              <span class="val" id="lab-hla-val">${this.labLaunchDir}°</span>
            </label>
            <label class="lab-slider">
              <span>Spin Rate</span>
              <input type="range" id="lab-spin" min="200" max="12000" step="50" value="${this.labSpinRate}" />
              <span class="val" id="lab-spin-val">${this.labSpinRate}</span>
            </label>
            <label class="lab-slider">
              <span>Spin Axis</span>
              <input type="range" id="lab-axis" min="-25" max="25" step="0.5" value="${this.labSpinAxis}" />
              <span class="val" id="lab-axis-val">${this.labSpinAxis}°</span>
            </label>
            <button class="btn-primary" id="fire-lab-btn">Fire Test Shot</button>
          </div>`
        }
      </div>
    `;

    this.container.querySelector('#tab-swipe')?.addEventListener('click', () => {
      this.activeTab = 'swipe';
      this.collapsed = false;
      this.render();
    });
    this.container.querySelector('#tab-meter')?.addEventListener('click', () => {
      this.activeTab = 'meter';
      this.collapsed = false;
      this.render();
    });
    this.container.querySelector('#tab-lab')?.addEventListener('click', () => {
      this.activeTab = 'lab';
      this.collapsed = false;
      this.render();
    });

    this.container.querySelector('#test-shot-btn')?.addEventListener('click', () => this.fireTestShot(false));
    this.container.querySelector('#random-shot-btn')?.addEventListener('click', () => this.fireTestShot(true));

    this.container.querySelector('#dock-collapse-btn')?.addEventListener('click', () => {
      this.collapsed = !this.collapsed;
      this.render();
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-club]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const club = CLUB_PRESETS.find((c) => c.id === btn.dataset.club);
        if (club) {
          this.selectedClub = club;
          this.syncLabToClub(club);
          this.render();
        }
      });
    });

    const aimSlider = this.container.querySelector('#aim-slider') as HTMLInputElement | null;
    aimSlider?.addEventListener('input', () => {
      this.callbacks.onAimChange(parseFloat(aimSlider.value));
    });
    this.container.querySelector('#aim-left-btn')?.addEventListener('click', () => {
      this.callbacks.onAimChange(Math.max(-35, this.aimDeg - 2));
    });
    this.container.querySelector('#aim-right-btn')?.addEventListener('click', () => {
      this.callbacks.onAimChange(Math.min(35, this.aimDeg + 2));
    });

    if (this.activeTab === 'swipe' && !this.collapsed) {
      this.bindSwipeCanvas();
    } else if (this.activeTab === 'meter') {
      this.container.querySelector('#swing-action-btn')?.addEventListener('click', () => this.advanceSwing());
    } else if (this.activeTab === 'lab') {
      const bindLab = (id: string, valId: string, fmt: (n: number) => string, setter: (n: number) => void) => {
        const el = this.container.querySelector(id) as HTMLInputElement | null;
        const valEl = this.container.querySelector(valId);
        el?.addEventListener('input', () => {
          const v = parseFloat(el.value);
          setter(v);
          if (valEl) valEl.textContent = fmt(v);
        });
      };
      bindLab('#lab-bs', '#lab-bs-val', (n) => `${n} mph`, (n) => (this.labBallSpeed = n));
      bindLab('#lab-vla', '#lab-vla-val', (n) => `${n}°`, (n) => (this.labLaunchAngle = n));
      bindLab('#lab-hla', '#lab-hla-val', (n) => `${n}°`, (n) => (this.labLaunchDir = n));
      bindLab('#lab-spin', '#lab-spin-val', (n) => `${n}`, (n) => (this.labSpinRate = n));
      bindLab('#lab-axis', '#lab-axis-val', (n) => `${n}°`, (n) => (this.labSpinAxis = n));
      this.container.querySelector('#fire-lab-btn')?.addEventListener('click', () => this.fireLabShot());
    }
  }

  dispose(): void {
    cancelAnimationFrame(this.animId);
    window.removeEventListener('keydown', this.onKeyDown);
  }
}
