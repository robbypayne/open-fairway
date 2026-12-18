import { CLUB_PRESETS, type ClubPreset, type ShotInput } from '../physics/types';

export interface SwingDockCallbacks {
  onAimChange: (deg: number) => void;
  onFireShot: (input: ShotInput) => void;
}

export class SwingControls {
  private container: HTMLElement;
  private callbacks: SwingDockCallbacks;

  private activeTab: 'swing' | 'lab' = 'swing';
  private selectedClub: ClubPreset = CLUB_PRESETS[3]; // 7i default
  private aimDeg = 0;
  private collapsed = false;

  // 2-tap swing state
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
      if (this.activeTab === 'swing') {
        this.advanceSwing();
      } else {
        this.fireLabShot();
      }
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
      // Lock power (sweetspot at 0.83 = 100% power)
      this.lockedPower = Math.max(0.25, Math.min(1.06, 0.35 + this.cursorPos * 0.78));
      this.swingPhase = 'accuracy';
      this.cursorDir = -1;
      this.updateSwingButtonLabel();
    } else if (this.swingPhase === 'accuracy') {
      cancelAnimationFrame(this.animId);
      const timingError = this.cursorPos - 0.14; // ideal sweet center near left return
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
      // Auto-complete at end of return sweep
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

  private fireQuickPure(): void {
    const c = this.selectedClub;
    this.callbacks.onFireShot({
      ballSpeedMph: c.ballSpeedMph,
      launchAngleDeg: c.launchAngleDeg,
      launchDirectionDeg: 0,
      spinRateRpm: c.spinRateRpm,
      spinAxisDeg: 0,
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

  render(): void {
    const aimStr =
      this.aimDeg === 0 ? '0°' : `${Math.abs(Math.round(this.aimDeg))}°${this.aimDeg < 0 ? 'L' : 'R'}`;

    this.container.innerHTML = `
      <div class="dock-header">
        <div class="dock-tabs">
          <button class="dock-tab ${this.activeTab === 'swing' ? 'active' : ''}" id="tab-swing">Swing Meter</button>
          <button class="dock-tab ${this.activeTab === 'lab' ? 'active' : ''}" id="tab-lab">Shot Lab</button>
        </div>
        <button class="mini-btn" id="dock-collapse-btn">${this.collapsed ? 'Expand' : 'Hide'}</button>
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
          this.activeTab === 'swing'
            ? `
          <div class="swing-meter-wrap" style="margin-top:8px;">
            <div class="swing-track" id="swing-track">
              <div class="swing-sweetspot"></div>
              <div class="swing-cursor" id="swing-cursor" style="left:${Math.round(this.cursorPos * 100)}%"></div>
            </div>
            <div class="swing-buttons">
              <button class="btn-primary" id="swing-action-btn">Start Swing (Space)</button>
              <button class="btn-secondary" id="quick-hit-btn" title="Instant pure strike with ${this.selectedClub.name}">Quick Hit</button>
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

    this.container.querySelector('#tab-swing')?.addEventListener('click', () => {
      this.activeTab = 'swing';
      this.collapsed = false;
      this.render();
    });
    this.container.querySelector('#tab-lab')?.addEventListener('click', () => {
      this.activeTab = 'lab';
      this.collapsed = false;
      this.render();
    });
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

    if (this.activeTab === 'swing') {
      this.container.querySelector('#swing-action-btn')?.addEventListener('click', () => this.advanceSwing());
      this.container.querySelector('#quick-hit-btn')?.addEventListener('click', () => this.fireQuickPure());
    } else {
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
