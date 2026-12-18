import type { ShotInput, ShotResult, WindConditions } from '../physics/types';

export type GameModeId = 'trenches' | 'darts' | 'pinhunter' | 'course';

export interface PlayerState {
  id: number;
  name: string;
  colorHex: number;
  colorCss: string;
  score: number;
  shots: number;
  streak: number;
}

export const PLAYER_COLORS: Array<{ hex: number; css: string }> = [
  { hex: 0x38bdf8, css: '#38bdf8' },
  { hex: 0xf59e0b, css: '#f59e0b' },
  { hex: 0xf43f5e, css: '#f43f5e' },
  { hex: 0x22c55e, css: '#22c55e' },
];

export interface ModeHUDStatus {
  title: string;
  subtitle: string;
  distanceYards?: number;
  par?: number;
  elevationText?: string;
  lieSurface?: string;
  windText?: string;
  calloutText?: string;
  calloutTone?: 'gold' | 'green' | 'blue' | 'coral';
  roundComplete?: boolean;
  controlsHtml?: string;
}

export interface PlayableMode {
  readonly id: GameModeId;
  mount: () => void;
  unmount: () => void;
  update: (dt: number, elapsedSec: number) => void;
  setAimYawOffset: (deg: number) => void;
  getAimYawOffset: () => number;
  fireShot: (input: ShotInput, players: PlayerState[], activePlayerIdx: number) => {
    result: ShotResult;
    tracerColorHex: number;
    onLanding?: () => void;
    onComplete?: () => {
      advancePlayer: boolean;
      calloutText?: string;
      calloutTone?: 'gold' | 'green' | 'blue' | 'coral';
    };
  };
  getStatus: () => ModeHUDStatus;
  getSuggestedClubId: () => string;
  getWind: () => WindConditions;
  resetRound: (players: PlayerState[]) => void;
}
