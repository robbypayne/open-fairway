import * as THREE from 'three';

export type CameraMode = 'tee' | 'follow' | 'overhead' | 'orbit';

export class CameraController {
  private camera: THREE.PerspectiveCamera;
  private domElement: HTMLElement;
  private mode: CameraMode = 'tee';

  private teeOrigin = new THREE.Vector3(0, 0, 0);
  private aimYawRad = 0;
  private targetPoint = new THREE.Vector3(0, 0, -140);
  private ballPos = new THREE.Vector3(0, 0, 0);
  private shotInFlight = false;
  private holeFocusDistM = 140;

  // Orbit offsets
  private orbitTheta = 0;
  private orbitPhi = 0.42;
  private orbitDist = 38;
  private orbitPan = new THREE.Vector3();

  private desiredPos = new THREE.Vector3(0, 4, 8);
  private desiredLook = new THREE.Vector3(0, 2, -60);
  private currentLook = new THREE.Vector3(0, 2, -60);

  private dragging = false;
  private lastPtr = { x: 0, y: 0 };

  private onPointerDownBound: (e: PointerEvent) => void;
  private onPointerMoveBound: (e: PointerEvent) => void;
  private onPointerUpBound: () => void;
  private onWheelBound: (e: WheelEvent) => void;

  constructor(camera: THREE.PerspectiveCamera, domElement: HTMLElement) {
    this.camera = camera;
    this.domElement = domElement;

    this.onPointerDownBound = (e) => this.onPointerDown(e);
    this.onPointerMoveBound = (e) => this.onPointerMove(e);
    this.onPointerUpBound = () => this.onPointerUp();
    this.onWheelBound = (e) => this.onWheel(e);

    domElement.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('pointermove', this.onPointerMoveBound);
    window.addEventListener('pointerup', this.onPointerUpBound);
    domElement.addEventListener('wheel', this.onWheelBound, { passive: true });
  }

  getMode(): CameraMode {
    return this.mode;
  }

  setMode(mode: CameraMode): void {
    this.mode = mode;
    if (mode === 'orbit') {
      this.orbitTheta = this.aimYawRad;
      this.orbitPhi = 0.45;
      this.orbitDist = Math.min(180, Math.max(26, this.holeFocusDistM * 0.55));
      this.orbitPan.copy(this.teeOrigin).lerp(this.targetPoint, 0.45);
    }
  }

  setTeeSetup(origin: THREE.Vector3, aimYawRad: number, targetPoint?: THREE.Vector3): void {
    this.teeOrigin.copy(origin);
    this.aimYawRad = aimYawRad;
    if (targetPoint) {
      this.targetPoint.copy(targetPoint);
      this.holeFocusDistM = Math.max(40, origin.distanceTo(targetPoint));
    } else {
      const fwd = new THREE.Vector3(Math.sin(aimYawRad), 0, -Math.cos(aimYawRad));
      this.targetPoint.copy(origin).addScaledVector(fwd, 150);
      this.holeFocusDistM = 150;
    }
    this.shotInFlight = false;
    this.ballPos.copy(origin);
    if (this.mode === 'tee') {
      this.snapToTee();
    }
  }

  snapToTee(): void {
    const fwd = new THREE.Vector3(Math.sin(this.aimYawRad), 0, -Math.cos(this.aimYawRad));
    this.desiredPos.copy(this.teeOrigin).addScaledVector(fwd, -5.8).add(new THREE.Vector3(0, 2.35, 0));
    this.desiredLook.copy(this.teeOrigin).addScaledVector(fwd, 55).add(new THREE.Vector3(0, 2.2, 0));
    this.camera.position.copy(this.desiredPos);
    this.currentLook.copy(this.desiredLook);
    this.camera.lookAt(this.currentLook);
  }

  setBallFlightState(inFlight: boolean, ballPosition: THREE.Vector3): void {
    this.shotInFlight = inFlight;
    this.ballPos.copy(ballPosition);
  }

  update(dt: number): void {
    const fwd = new THREE.Vector3(Math.sin(this.aimYawRad), 0, -Math.cos(this.aimYawRad));

    if (this.mode === 'tee' || (this.mode === 'follow' && !this.shotInFlight)) {
      this.desiredPos.copy(this.teeOrigin).addScaledVector(fwd, -5.8).add(new THREE.Vector3(0, 2.35, 0));
      this.desiredLook.copy(this.teeOrigin).addScaledVector(fwd, 55).add(new THREE.Vector3(0, 2.2, 0));
    } else if (this.mode === 'follow' && this.shotInFlight) {
      const ballHorizDist = Math.hypot(
        this.ballPos.x - this.teeOrigin.x,
        this.ballPos.z - this.teeOrigin.z,
      );
      const flightDir = new THREE.Vector3(
        this.ballPos.x - this.teeOrigin.x,
        0,
        this.ballPos.z - this.teeOrigin.z,
      );
      if (flightDir.lengthSq() > 4) {
        flightDir.normalize();
      } else {
        flightDir.copy(fwd);
      }

      if (ballHorizDist < 12) {
        // Launch phase: stay near tee watching it climb
        this.desiredPos.copy(this.teeOrigin).addScaledVector(fwd, -6.5).add(new THREE.Vector3(0, 2.7, 0));
        this.desiredLook.copy(this.ballPos).lerp(this.targetPoint, 0.25);
      } else {
        // Smooth dynamic chase camera behind & slightly above the ball
        this.desiredPos
          .copy(this.ballPos)
          .addScaledVector(flightDir, -13)
          .add(new THREE.Vector3(0, Math.max(3.2, 4.5 + this.ballPos.y * 0.08), 0));
        this.desiredLook.copy(this.ballPos).addScaledVector(flightDir, 18);
      }
    } else if (this.mode === 'overhead') {
      const mid = new THREE.Vector3().copy(this.teeOrigin).lerp(this.targetPoint, 0.52);
      const span = Math.max(95, this.holeFocusDistM * 0.92);
      this.desiredPos.copy(mid).addScaledVector(fwd, -span * 0.36).add(new THREE.Vector3(0, span * 0.85, 0));
      this.desiredLook.copy(mid).add(new THREE.Vector3(0, 0, 0));
    } else if (this.mode === 'orbit') {
      const sinP = Math.sin(this.orbitPhi);
      const cosP = Math.cos(this.orbitPhi);
      this.desiredPos.set(
        this.orbitPan.x + this.orbitDist * cosP * Math.sin(this.orbitTheta),
        this.orbitPan.y + this.orbitDist * sinP,
        this.orbitPan.z + this.orbitDist * cosP * Math.cos(this.orbitTheta),
      );
      this.desiredLook.copy(this.orbitPan);
    }

    const damp = 1 - Math.exp(-Math.min(0.1, dt) * (this.mode === 'orbit' ? 14 : 6.5));
    this.camera.position.lerp(this.desiredPos, damp);
    this.currentLook.lerp(this.desiredLook, damp);
    this.camera.lookAt(this.currentLook);
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.button !== 0 && e.button !== 2) return;
    this.dragging = true;
    this.lastPtr = { x: e.clientX, y: e.clientY };
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.dragging) return;
    const dx = e.clientX - this.lastPtr.x;
    const dy = e.clientY - this.lastPtr.y;
    this.lastPtr = { x: e.clientX, y: e.clientY };

    if (Math.abs(dx) + Math.abs(dy) < 1) return;
    if (this.mode !== 'orbit') {
      this.setMode('orbit');
    }
    this.orbitTheta -= dx * 0.006;
    this.orbitPhi = Math.max(0.12, Math.min(1.42, this.orbitPhi + dy * 0.005));
  }

  private onPointerUp(): void {
    this.dragging = false;
  }

  private onWheel(e: WheelEvent): void {
    if (this.mode !== 'orbit') {
      this.setMode('orbit');
    }
    this.orbitDist = Math.max(12, Math.min(340, this.orbitDist * (1 + e.deltaY * 0.001)));
  }

  dispose(): void {
    this.domElement.removeEventListener('pointerdown', this.onPointerDownBound);
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    window.removeEventListener('pointerup', this.onPointerUpBound);
    this.domElement.removeEventListener('wheel', this.onWheelBound);
  }
}
