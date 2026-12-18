import type { CoursePlayGame } from '../courses/CoursePlayGame';
import { fetchCourseLive, loadBundledCourse, searchCoursesLive } from '../courses/LiveCourseFetcher';
import type { CourseSearchResult } from '../courses/types';

export interface CourseDrawerCallbacks {
  onCourseLoaded: () => void;
}

export class CourseDrawer {
  private backdrop: HTMLElement;
  private panel: HTMLElement;
  private courseGame: CoursePlayGame;
  private callbacks: CourseDrawerCallbacks;

  private searchQuery = '';
  private searchResults: CourseSearchResult[] = [];
  private statusMsg = '';
  private loading = false;

  constructor(
    backdrop: HTMLElement,
    panel: HTMLElement,
    courseGame: CoursePlayGame,
    callbacks: CourseDrawerCallbacks,
  ) {
    this.backdrop = backdrop;
    this.panel = panel;
    this.courseGame = courseGame;
    this.callbacks = callbacks;

    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.close();
    });
  }

  open(): void {
    this.backdrop.classList.remove('hidden');
    this.render();
  }

  close(): void {
    this.backdrop.classList.add('hidden');
  }

  isOpen(): boolean {
    return !this.backdrop.classList.contains('hidden');
  }

  private async selectBundled(id: 'american-legion-par3' | 'heritage-hill', refreshLive = false): Promise<void> {
    this.loading = true;
    this.statusMsg = refreshLive
      ? `Fetching live OpenStreetMap + USGS 3DEP 1m LiDAR for ${id === 'american-legion-par3' ? 'American Legion Par 3' : 'Heritage Hill'}...`
      : 'Loading course terrain...';
    this.render();
    try {
      const bundled = await loadBundledCourse(id);
      const bundle = refreshLive
        ? await fetchCourseLive({
            id: bundled.id,
            name: bundled.name,
            city: bundled.city,
            state: bundled.state,
            lat: (bundled.bbox.south + bundled.bbox.north) * 0.5,
            lon: (bundled.bbox.west + bundled.bbox.east) * 0.5,
            bbox: bundled.bbox,
            hasLimestoneOutcrops: bundled.defaultStyle?.hasLimestoneOutcrops,
            perimeterTrees: bundled.defaultStyle?.perimeterTrees,
          })
        : bundled;

      this.courseGame.setCourseBundle(bundle);
      this.statusMsg = `Loaded ${bundle.name} (${bundle.source})`;
      this.callbacks.onCourseLoaded();
      this.close();
    } catch (err) {
      this.statusMsg = `Load error: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      this.loading = false;
      this.render();
    }
  }

  private async doSearch(): Promise<void> {
    const q = this.searchQuery.trim();
    if (!q) return;
    this.loading = true;
    this.statusMsg = `Searching OpenGolfAPI & OpenStreetMap for "${q}"...`;
    this.render();
    try {
      this.searchResults = await searchCoursesLive(q);
      this.statusMsg =
        this.searchResults.length > 0
          ? `Found ${this.searchResults.length} courses. Pick one to build in 3D!`
          : 'No matching courses found — try adding city or state.';
    } catch (err) {
      this.statusMsg = `Search error: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      this.loading = false;
      this.render();
    }
  }

  private async loadLiveSearchResult(item: CourseSearchResult): Promise<void> {
    this.loading = true;
    this.statusMsg = `Building ${item.name} live from OpenStreetMap + USGS 3DEP LiDAR...`;
    this.render();
    try {
      const bundle = await fetchCourseLive({
        id: item.id,
        name: item.name,
        city: item.city,
        state: item.state,
        lat: item.lat,
        lon: item.lon,
      });
      this.courseGame.setCourseBundle(bundle);
      const holeCount = this.courseGame.getCourse()?.holes.length ?? 0;
      this.statusMsg = `Built ${bundle.name} (${holeCount} holes)!`;
      this.callbacks.onCourseLoaded();
      this.close();
    } catch (err) {
      this.statusMsg = `Live build failed: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      this.loading = false;
      this.render();
    }
  }

  render(): void {
    const activeCourse = this.courseGame.getCourse();
    const activeHoleIdx = this.courseGame.getHoleIndex();
    const scorecard = this.courseGame.getScorecard();
    const gimmeFt = this.courseGame.getGimmeFeet();

    this.panel.innerHTML = `
      <div class="panel-head">
        <div>
          <h2>Course Library & Live On-the-Fly Generator</h2>
          <span style="font-size:12px;color:var(--text-muted);">
            Play real Kentucky courses with USGS 1m LiDAR + OSM geometry, or search any course on Earth.
          </span>
        </div>
        <button class="hud-btn" id="close-course-drawer">Close</button>
      </div>

      ${
        this.statusMsg
          ? `<div style="padding:8px 12px;border-radius:10px;background:rgba(46,184,255,0.14);border:1px solid rgba(46,184,255,0.35);font-size:13px;">
              ${this.loading ? '⏳ ' : ''}${this.statusMsg}
            </div>`
          : ''
      }

      <div class="course-cards">
        <div class="course-card ${activeCourse?.id === 'american-legion-par3' ? 'active' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <h3>American Legion Park Par 3</h3>
            <span class="stat-pill">9 Holes · Par 27</span>
          </div>
          <p>Elizabethtown, KY · 1,076 yds · 90 ft LiDAR elevation relief · Real OSM holes & greens.</p>
          <div style="display:flex;gap:8px;margin-top:4px;">
            <button class="btn-primary" id="load-al-btn" ${this.loading ? 'disabled' : ''}>Play Course</button>
            <button class="btn-secondary" id="refresh-al-btn" ${this.loading ? 'disabled' : ''}>Refresh Live</button>
          </div>
        </div>

        <div class="course-card ${activeCourse?.id === 'heritage-hill' ? 'active' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <h3>Heritage Hill Golf Club</h3>
            <span class="stat-pill">18 Holes · Par 72</span>
          </div>
          <p>Shepherdsville, KY · 187 ft LiDAR relief · 34+ bunkers, wooded corridors & exposed Kentucky limestone ridges.</p>
          <div style="display:flex;gap:8px;margin-top:4px;">
            <button class="btn-primary" id="load-hh-btn" ${this.loading ? 'disabled' : ''}>Play Course</button>
            <button class="btn-secondary" id="refresh-hh-btn" ${this.loading ? 'disabled' : ''}>Refresh Live</button>
          </div>
        </div>
      </div>

      ${
        activeCourse
          ? `
        <div style="background:rgba(255,255,255,0.04);padding:12px;border-radius:12px;display:flex;flex-direction:column;gap:10px;">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
            <strong>${activeCourse.name} — Select Hole (${activeCourse.holes.length} holes)</strong>
            <label class="compact-select">
              <span>Gimme Circle</span>
              <select id="gimme-select">
                <option value="0" ${gimmeFt === 0 ? 'selected' : ''}>Cup Only (0 ft)</option>
                <option value="6" ${gimmeFt === 6 ? 'selected' : ''}>6 ft</option>
                <option value="8" ${gimmeFt === 8 ? 'selected' : ''}>8 ft (Default)</option>
                <option value="12" ${gimmeFt === 12 ? 'selected' : ''}>12 ft</option>
              </select>
            </label>
          </div>
          <div class="hole-grid">
            ${activeCourse.holes
              .map(
                (h, idx) => `
              <button class="hole-pill ${idx === activeHoleIdx ? 'active' : ''}" data-hole-idx="${idx}" title="Par ${h.par} · ${h.yardage}y · Elev ${h.elevDeltaFt > 0 ? '+' : ''}${h.elevDeltaFt}ft">
                #${h.number} (${h.yardage}y)
              </button>`,
              )
              .join('')}
          </div>
          ${
            scorecard.length > 0
              ? `<div style="font-size:12px;color:var(--text-muted);">
                  Scorecard: ${scorecard.map((s) => `H${s.holeNumber}: ${s.strokes}/${s.par}`).join(' · ')}
                </div>`
              : ''
          }
        </div>`
          : ''
      }

      <div style="display:flex;flex-direction:column;gap:8px;">
        <strong>Search & Generate Any Course On the Fly</strong>
        <div class="search-row">
          <input class="text-input" id="course-search-input" type="text" placeholder="Search e.g. Pebble Beach, Valhalla, Lincoln Trail, Doe Valley..." value="${this.searchQuery.replace(/"/g, '&quot;')}" />
          <button class="btn-primary" style="flex:0 0 auto;" id="course-search-btn" ${this.loading ? 'disabled' : ''}>Search</button>
        </div>
        <div class="search-results">
          ${this.searchResults
            .map(
              (r, i) => `
            <div class="search-item">
              <div>
                <strong>${r.name}</strong>
                <div style="font-size:12px;color:var(--text-muted);">${[r.city, r.state].filter(Boolean).join(', ')} (${r.source})</div>
              </div>
              <button class="btn-secondary" data-live-idx="${i}" ${this.loading ? 'disabled' : ''}>Build 3D Course</button>
            </div>`,
            )
            .join('')}
        </div>
      </div>
    `;

    this.panel.querySelector('#close-course-drawer')?.addEventListener('click', () => this.close());
    this.panel.querySelector('#load-al-btn')?.addEventListener('click', () => void this.selectBundled('american-legion-par3', false));
    this.panel.querySelector('#refresh-al-btn')?.addEventListener('click', () => void this.selectBundled('american-legion-par3', true));
    this.panel.querySelector('#load-hh-btn')?.addEventListener('click', () => void this.selectBundled('heritage-hill', false));
    this.panel.querySelector('#refresh-hh-btn')?.addEventListener('click', () => void this.selectBundled('heritage-hill', true));

    const gimmeSel = this.panel.querySelector('#gimme-select') as HTMLSelectElement | null;
    gimmeSel?.addEventListener('change', () => {
      this.courseGame.setGimmeFeet(parseInt(gimmeSel.value, 10));
    });

    this.panel.querySelectorAll<HTMLButtonElement>('[data-hole-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.holeIdx || '0', 10);
        this.courseGame.selectHole(idx);
        this.callbacks.onCourseLoaded();
        this.close();
      });
    });

    const input = this.panel.querySelector('#course-search-input') as HTMLInputElement | null;
    input?.addEventListener('input', () => {
      this.searchQuery = input.value;
    });
    input?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void this.doSearch();
    });
    this.panel.querySelector('#course-search-btn')?.addEventListener('click', () => void this.doSearch());

    this.panel.querySelectorAll<HTMLButtonElement>('[data-live-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.liveIdx || '0', 10);
        const item = this.searchResults[idx];
        if (item) void this.loadLiveSearchResult(item);
      });
    });
  }
}
