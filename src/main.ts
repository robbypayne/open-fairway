import './styles/main.css';
import { ScreenBridge } from './bridge/ScreenBridge';
import { CoursePlayGame } from './courses/CoursePlayGame';
import { loadBundledCourse } from './courses/LiveCourseFetcher';
import {
  detectDefaultQuality,
  loadThemePreference,
  saveQualityPreference,
  saveThemePreference,
  type QualityPresetId,
  type SkyThemeId,
} from './engine/quality';
import type { CameraMode } from './engine/CameraController';
import { SceneManager } from './engine/SceneManager';
import { SoundEngine } from './engine/SoundEngine';
import { PinHunterGame } from './games/PinHunterGame';
import { RangeDartsGame } from './games/RangeDartsGame';
import { TargetTrenchesGame } from './games/TargetTrenchesGame';
import {
  PLAYER_COLORS,
  type GameModeId,
  type PlayableMode,
  type PlayerState,
} from './games/types';
import type { ShotInput, ShotResult } from './physics/types';
import { BridgeModal } from './ui/BridgeModal';
import { CourseDrawer } from './ui/CourseDrawer';
import { SwingControls } from './ui/SwingControls';

function main(): void {
  const viewport = document.getElementById('viewport-container')!;
  const initialQuality = detectDefaultQuality();
  const initialTheme = loadThemePreference();

  const sound = new SoundEngine();
  const sceneMgr = new SceneManager(viewport, initialQuality, initialTheme);

  const players: PlayerState[] = [
    {
      id: 1,
      name: 'P1',
      colorHex: PLAYER_COLORS[0].hex,
      colorCss: PLAYER_COLORS[0].css,
      score: 0,
      shots: 0,
      streak: 0,
    },
  ];
  let activePlayerIdx = 0;

  const trenchesGame = new TargetTrenchesGame(sceneMgr, sound);
  const dartsGame = new RangeDartsGame(sceneMgr, sound);
  const pinHunterGame = new PinHunterGame(sceneMgr, sound);
  const courseGame = new CoursePlayGame(sceneMgr, sound, () => {
    refreshHud();
    if (activeMode.id === 'course') {
      swingDock.setSuggestedClub(courseGame.getSuggestedClubId());
    }
  });

  const modes: Record<GameModeId, PlayableMode> = {
    trenches: trenchesGame,
    darts: dartsGame,
    pinhunter: pinHunterGame,
    course: courseGame,
  };

  let activeMode: PlayableMode = trenchesGame;
  let courseLoadedOnce = false;

  // Preload American Legion Par 3 silently in background so switching to Course Play is instant
  void loadBundledCourse('american-legion-par3').then((bundle) => {
    if (!courseLoadedOnce) {
      courseGame.setCourseBundle(bundle);
      courseLoadedOnce = true;
    }
  });

  // UI elements
  const modeBtns = document.querySelectorAll<HTMLButtonElement>('.mode-tab');
  const cameraSelect = document.getElementById('camera-select') as HTMLSelectElement;
  const themeSelect = document.getElementById('theme-select') as HTMLSelectElement;
  const qualitySelect = document.getElementById('quality-select') as HTMLSelectElement;
  const bayModeBtn = document.getElementById('bay-mode-btn')!;
  const soundBtn = document.getElementById('sound-btn')!;
  const openBridgeBtn = document.getElementById('open-bridge-btn')!;
  const bridgeDot = document.getElementById('bridge-dot')!;
  const bridgeBtnLabel = document.getElementById('bridge-btn-label')!;

  const stageTitle = document.getElementById('stage-title')!;
  const stageSubtitle = document.getElementById('stage-subtitle')!;
  const stagePills = document.getElementById('stage-pills')!;
  const stageContextActions = document.getElementById('stage-context-actions')!;
  const calloutBanner = document.getElementById('callout-banner')!;
  const playersList = document.getElementById('players-list')!;
  const addPlayerBtn = document.getElementById('add-player-btn')!;
  const resetRoundBtn = document.getElementById('reset-round-btn')!;

  const minimapCard = document.getElementById('course-minimap-card')!;
  const minimapHoleLabel = document.getElementById('minimap-hole-label')!;
  const minimapCanvas = document.getElementById('course-minimap') as HTMLCanvasElement;
  const toggleCourseDrawerBtn = document.getElementById('toggle-course-drawer-btn')!;

  // Sync top selectors
  themeSelect.value = initialTheme;
  qualitySelect.value = initialQuality;
  sceneMgr.cameraController.setMode(cameraSelect.value as CameraMode);
  soundBtn.textContent = sound.isMuted() ? 'SFX Off' : 'SFX On';

  // TrackMan Bridge
  let bridgeModal: BridgeModal;
  const bridge = new ScreenBridge({
    onStatusChange: (status, active) => {
      bridgeDot.classList.toggle('live', active);
      bridgeBtnLabel.textContent = active ? `Live: ${status}` : 'TrackMan Bridge';
    },
    onShotDetected: (shot, source) => {
      fireUnifiedShot(shot, source === 'ocr' ? 'TrackMan OCR' : 'WS Relay');
    },
    onPreviewsUpdated: (samples) => {
      bridgeModal.setPreviews(samples);
    },
  });

  bridgeModal = new BridgeModal(
    document.getElementById('bridge-modal-backdrop')!,
    document.getElementById('bridge-modal-panel')!,
    bridge,
  );

  const courseDrawer = new CourseDrawer(
    document.getElementById('course-drawer-backdrop')!,
    document.getElementById('course-drawer-panel')!,
    courseGame,
    {
      onCourseLoaded: () => {
        courseLoadedOnce = true;
        swingDock.setSuggestedClub(courseGame.getSuggestedClubId());
        refreshHud();
      },
    },
  );

  const swingDock = new SwingControls(document.getElementById('shot-dock')!, {
    onAimChange: (deg) => {
      activeMode.setAimYawOffset(deg);
      swingDock.setAimDisplay(activeMode.getAimYawOffset());
      if (activeMode.id === 'course') {
        courseGame.renderMinimap(minimapCanvas);
      }
    },
    onFireShot: (shot) => {
      fireUnifiedShot(shot);
    },
  });

  function updateTelemetry(result: ShotResult): void {
    document.getElementById('tele-carry')!.textContent = result.carryYards.toFixed(1);
    document.getElementById('tele-total')!.textContent = result.totalYards.toFixed(1);
    document.getElementById('tele-speed')!.textContent = result.input.ballSpeedMph.toFixed(1);
    document.getElementById('tele-launch')!.textContent = result.input.launchAngleDeg.toFixed(1);
    document.getElementById('tele-spin')!.textContent = String(Math.round(result.input.spinRateRpm));
    document.getElementById('tele-apex')!.textContent = result.apexYards.toFixed(1);
    const off = result.offlineYards;
    document.getElementById('tele-offline')!.textContent =
      Math.abs(off) < 0.2 ? '0.0' : `${Math.abs(off).toFixed(1)}${off < 0 ? 'L' : 'R'}`;
  }

  function fireUnifiedShot(input: ShotInput, bridgeLabel?: string): void {
    sound.playSwingImpact(input.ballSpeedMph);
    const action = activeMode.fireShot(input, players, activePlayerIdx);
    updateTelemetry(action.result);

    if (bridgeLabel) {
      calloutBanner.dataset.tone = 'blue';
      calloutBanner.textContent = `${bridgeLabel}: ${input.ballSpeedMph} mph · ${input.spinRateRpm} rpm`;
    }

    sceneMgr.visualizer.playShot(action.result, action.tracerColorHex, {
      onLanding: action.onLanding,
      onComplete: () => {
        const res = action.onComplete?.();
        if (res?.advancePlayer && players.length > 1) {
          activePlayerIdx = (activePlayerIdx + 1) % players.length;
        }
        if (res?.calloutText) {
          calloutBanner.textContent = res.calloutText;
          calloutBanner.dataset.tone = res.calloutTone || 'green';
        }
        refreshHud();
        if (activeMode.id === 'trenches' || activeMode.id === 'pinhunter' || activeMode.id === 'course') {
          swingDock.setSuggestedClub(activeMode.getSuggestedClubId());
        }
      },
    });
  }

  function renderContextControls(): void {
    stageContextActions.innerHTML = '';

    if (activeMode.id === 'darts') {
      const dist = dartsGame.getDistanceYards();
      const variant = dartsGame.getScoringVariant();

      for (const d of [85, 135, 175] as const) {
        const b = document.createElement('button');
        b.className = `mini-btn`;
        if (dist === d) b.style.borderColor = 'var(--amber)';
        b.textContent = `${d}y`;
        b.onclick = () => {
          dartsGame.setVariant(d, variant, players);
          swingDock.setSuggestedClub(dartsGame.getSuggestedClubId());
          refreshHud();
        };
        stageContextActions.appendChild(b);
      }

      for (const [v, label] of [
        ['highscore', 'High Score'],
        ['301', '301'],
      ] as const) {
        const b = document.createElement('button');
        b.className = `mini-btn`;
        if (variant === v) b.style.borderColor = 'var(--cyan)';
        b.textContent = label;
        b.onclick = () => {
          dartsGame.setVariant(dist, v, players);
          refreshHud();
        };
        stageContextActions.appendChild(b);
      }
    } else if (activeMode.id === 'pinhunter') {
      const nextBtn = document.createElement('button');
      nextBtn.className = 'mini-btn';
      nextBtn.textContent = 'Next Island Pin →';
      nextBtn.onclick = () => {
        pinHunterGame.nextPin();
        swingDock.setSuggestedClub(pinHunterGame.getSuggestedClubId());
        refreshHud();
      };
      stageContextActions.appendChild(nextBtn);
    } else if (activeMode.id === 'course') {
      const libBtn = document.createElement('button');
      libBtn.className = 'mini-btn';
      libBtn.textContent = 'Courses & Live Search';
      libBtn.onclick = () => courseDrawer.open();
      stageContextActions.appendChild(libBtn);

      const prevBtn = document.createElement('button');
      prevBtn.className = 'mini-btn';
      prevBtn.textContent = '◀ Prev Hole';
      prevBtn.onclick = () => {
        const c = courseGame.getCourse();
        if (!c) return;
        const idx = (courseGame.getHoleIndex() - 1 + c.holes.length) % c.holes.length;
        courseGame.selectHole(idx);
        swingDock.setSuggestedClub(courseGame.getSuggestedClubId());
        refreshHud();
      };
      stageContextActions.appendChild(prevBtn);

      const nextBtn = document.createElement('button');
      nextBtn.className = 'mini-btn';
      nextBtn.textContent = 'Next Hole ▶';
      nextBtn.onclick = () => {
        courseGame.nextHole();
        swingDock.setSuggestedClub(courseGame.getSuggestedClubId());
        refreshHud();
      };
      stageContextActions.appendChild(nextBtn);
    }
  }

  function refreshHud(): void {
    const status = activeMode.getStatus();
    stageTitle.textContent = status.title;
    stageSubtitle.textContent = status.subtitle;

    const pills: string[] = [];
    if (typeof status.distanceYards === 'number') pills.push(`${status.distanceYards} yds`);
    if (status.elevationText) pills.push(status.elevationText);
    if (status.lieSurface) pills.push(status.lieSurface);
    if (status.windText) pills.push(`Wind ${status.windText}`);
    stagePills.innerHTML = pills.map((p) => `<span class="stat-pill">${p}</span>`).join('');

    if (status.calloutText) {
      calloutBanner.textContent = status.calloutText;
      calloutBanner.dataset.tone = status.calloutTone || 'green';
    }

    playersList.innerHTML = players
      .map(
        (p, idx) => `
      <div class="player-chip ${idx === activePlayerIdx ? 'active' : ''}">
        <span class="player-swatch" style="background:${p.colorCss}"></span>
        <span>${p.name}</span>
        <span class="player-score">${p.score}</span>
      </div>`,
      )
      .join('');

    renderContextControls();
    swingDock.setAimDisplay(activeMode.getAimYawOffset());

    const isCourse = activeMode.id === 'course';
    minimapCard.classList.toggle('hidden', !isCourse);
    if (isCourse) {
      const hole = courseGame.getCurrentHole();
      if (hole) {
        minimapHoleLabel.textContent = `Hole ${hole.number} · Par ${hole.par} (${hole.yardage}y)`;
      }
      courseGame.renderMinimap(minimapCanvas);
    }
  }

  async function switchMode(id: GameModeId): Promise<void> {
    if (activeMode.id === id) return;
    sceneMgr.visualizer.skipToEnd();
    sceneMgr.visualizer.clearTrails();
    activeMode.unmount();

    modeBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === id));
    activeMode = modes[id];

    activePlayerIdx = 0;
    players.forEach((p) => {
      p.score = id === 'darts' && dartsGame.getScoringVariant() === '301' ? 301 : 0;
      p.shots = 0;
      p.streak = 0;
    });

    if (id === 'course' && !courseGame.getCourse()) {
      const bundle = await loadBundledCourse('american-legion-par3');
      courseGame.setCourseBundle(bundle);
      courseLoadedOnce = true;
    }
    activeMode.mount();

    swingDock.setSuggestedClub(activeMode.getSuggestedClubId());
    refreshHud();
  }

  // Mount initial mode
  activeMode.mount();
  swingDock.setSuggestedClub(activeMode.getSuggestedClubId());
  refreshHud();

  sceneMgr.setFrameHook((dt, elapsedSec) => {
    activeMode.update(dt, elapsedSec);
  });

  // Event wiring
  modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      void switchMode(btn.dataset.mode as GameModeId);
    });
  });

  cameraSelect.addEventListener('change', () => {
    sceneMgr.cameraController.setMode(cameraSelect.value as CameraMode);
  });

  themeSelect.addEventListener('change', () => {
    const theme = themeSelect.value as SkyThemeId;
    saveThemePreference(theme);
    sceneMgr.setTheme(theme);
    // Remount range modes to update emissive boost
    if (activeMode.id !== 'course') {
      activeMode.unmount();
      activeMode.mount();
    }
  });

  qualitySelect.addEventListener('change', () => {
    const q = qualitySelect.value as QualityPresetId;
    saveQualityPreference(q);
    sceneMgr.setQuality(q);
    if (activeMode.id === 'course') {
      courseGame.rebuildForQuality();
    } else {
      activeMode.unmount();
      activeMode.mount();
    }
  });

  bayModeBtn.addEventListener('click', () => {
    const active = document.body.classList.toggle('bay-mode');
    bayModeBtn.classList.toggle('active', active);
  });

  soundBtn.addEventListener('click', () => {
    const muted = sound.toggleMute();
    soundBtn.textContent = muted ? 'SFX Off' : 'SFX On';
  });

  openBridgeBtn.addEventListener('click', () => bridgeModal.open());
  toggleCourseDrawerBtn.addEventListener('click', () => courseDrawer.open());

  addPlayerBtn.addEventListener('click', () => {
    if (players.length >= 4) {
      // Cycle back to 1 player if already at 4
      players.splice(1);
      activePlayerIdx = 0;
      addPlayerBtn.textContent = '+ Player';
    } else {
      const idx = players.length;
      players.push({
        id: idx + 1,
        name: `P${idx + 1}`,
        colorHex: PLAYER_COLORS[idx].hex,
        colorCss: PLAYER_COLORS[idx].css,
        score: activeMode.id === 'darts' && dartsGame.getScoringVariant() === '301' ? 301 : 0,
        shots: 0,
        streak: 0,
      });
      if (players.length === 4) addPlayerBtn.textContent = '1P Only';
    }
    refreshHud();
  });

  resetRoundBtn.addEventListener('click', () => {
    activePlayerIdx = 0;
    activeMode.resetRound(players);
    refreshHud();
  });

  minimapCanvas.addEventListener('click', (e) => {
    const raw = minimapCanvas.dataset.bounds;
    if (!raw) return;
    const { minX, maxX, minZ, maxZ } = JSON.parse(raw) as {
      minX: number;
      maxX: number;
      minZ: number;
      maxZ: number;
    };
    const rect = minimapCanvas.getBoundingClientRect();
    const u = (e.clientX - rect.left) / rect.width;
    const v = (e.clientY - rect.top) / rect.height;
    const wx = minX + u * (maxX - minX);
    const wz = minZ + v * (maxZ - minZ);
    courseGame.aimTowardWorldPoint(wx, wz);
    swingDock.setAimDisplay(courseGame.getAimYawOffset());
    courseGame.renderMinimap(minimapCanvas);
  });
}

main();
