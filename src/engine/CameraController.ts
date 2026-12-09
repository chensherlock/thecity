import * as THREE from 'three';

/**
 * Smooth damped RTS orbital camera:
 * - WASD / Arrow keys: pan relative to camera heading
 * - Left-drag or Middle-drag: ground pan
 * - Right-drag or Q/E: orbit yaw & tilt pitch
 * - Scroll wheel: smooth zoom with automatic diorama pitch framing
 */
export class CameraController {
  public readonly camera: THREE.PerspectiveCamera;
  public readonly target = new THREE.Vector3(0, 2, 0);

  private desiredTarget = new THREE.Vector3(0, 2, 0);
  private yaw = Math.PI * 0.25;
  private desiredYaw = Math.PI * 0.25;
  private pitch = 0.72; // radians from horizontal
  private desiredPitch = 0.72;
  private distance = 96;
  private desiredDistance = 96;

  private readonly minDistance = 24;
  private maxDistance = 210;
  private defaultDistance = 96;
  private readonly minPitch = 0.34;
  private readonly maxPitch = 1.32;
  private boundLimit: number;

  private readonly keys = new Set<string>();
  private dragMode: 'none' | 'pan' | 'orbit' = 'none';
  private lastPointerX = 0;
  private lastPointerY = 0;
  public allowLeftDragPan = true;
  public autoOrbit = false;
  public onManualPan?: () => void;

  constructor(private readonly domElement: HTMLElement, worldHalfSize: number) {
    this.boundLimit = worldHalfSize - 18;
    const width = domElement.clientWidth || window.innerWidth;
    const height = domElement.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(44, width / height, 1, 750);
    this.setWorldHalfSize(worldHalfSize, true);
    this.applyCameraTransform();
    this.bindEvents();
  }

  private bindEvents(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    this.domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    this.domElement.addEventListener('wheel', this.onWheel, { passive: false });
    this.domElement.addEventListener('contextmenu', this.onContextMenu);
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.domElement.removeEventListener('wheel', this.onWheel);
    this.domElement.removeEventListener('contextmenu', this.onContextMenu);
  }

  public resize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  public setWorldHalfSize(worldHalfSize: number, snapView = false): void {
    this.boundLimit = worldHalfSize - 18;
    this.maxDistance = Math.max(190, Math.round(worldHalfSize * 1.45));
    this.defaultDistance = Math.round(Math.max(84, Math.min(136, worldHalfSize * 0.62)));
    this.camera.far = Math.max(750, worldHalfSize * 5.2);
    this.camera.updateProjectionMatrix();

    if (snapView) {
      this.resetView();
    } else {
      this.desiredDistance = Math.max(this.minDistance, Math.min(this.maxDistance, this.desiredDistance));
      this.desiredTarget.x = Math.max(-this.boundLimit, Math.min(this.boundLimit, this.desiredTarget.x));
      this.desiredTarget.z = Math.max(-this.boundLimit, Math.min(this.boundLimit, this.desiredTarget.z));
    }
  }

  public resetView(): void {
    this.onManualPan?.();
    this.desiredTarget.set(0, 2, 0);
    this.desiredYaw = Math.PI * 0.25;
    this.desiredPitch = 0.72;
    this.desiredDistance = this.defaultDistance;
  }

  public followTarget(x: number, y: number, z: number): void {
    this.desiredTarget.set(
      Math.max(-this.boundLimit, Math.min(this.boundLimit, x)),
      y,
      Math.max(-this.boundLimit, Math.min(this.boundLimit, z)),
    );
  }

  public update(dt: number): void {
    const panSpeed = (30 + this.distance * 0.65) * dt;
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    let manualMove = false;

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) {
      this.desiredTarget.addScaledVector(forward, panSpeed);
      manualMove = true;
    }
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) {
      this.desiredTarget.addScaledVector(forward, -panSpeed);
      manualMove = true;
    }
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) {
      this.desiredTarget.addScaledVector(right, panSpeed);
      manualMove = true;
    }
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) {
      this.desiredTarget.addScaledVector(right, -panSpeed);
      manualMove = true;
    }
    if (manualMove) {
      this.onManualPan?.();
    }
    if (this.keys.has('KeyQ')) {
      this.desiredYaw += 1.45 * dt;
    }
    if (this.keys.has('KeyE')) {
      this.desiredYaw -= 1.45 * dt;
    }

    // Gentle diorama turntable when startup menu is open
    if (this.autoOrbit && this.dragMode === 'none') {
      this.desiredYaw += 0.085 * dt;
    }

    // Clamp target within playable valley
    this.desiredTarget.x = Math.max(-this.boundLimit, Math.min(this.boundLimit, this.desiredTarget.x));
    this.desiredTarget.z = Math.max(-this.boundLimit, Math.min(this.boundLimit, this.desiredTarget.z));

    // Exponential damping for silky-smooth motion
    const damp = 1 - Math.exp(-10 * dt);
    this.target.lerp(this.desiredTarget, damp);
    this.yaw += (this.desiredYaw - this.yaw) * damp;
    this.pitch += (this.desiredPitch - this.pitch) * damp;
    this.distance += (this.desiredDistance - this.distance) * damp;

    this.applyCameraTransform();
  }

  private applyCameraTransform(): void {
    const horiz = Math.cos(this.pitch) * this.distance;
    const vert = Math.sin(this.pitch) * this.distance;
    const offsetX = Math.sin(this.yaw) * horiz;
    const offsetZ = Math.cos(this.yaw) * horiz;

    this.camera.position.set(
      this.target.x + offsetX,
      this.target.y + vert,
      this.target.z + offsetZ,
    );
    this.camera.lookAt(this.target);
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    this.keys.add(e.code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private readonly onPointerDown = (e: PointerEvent): void => {
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    if (e.button === 2) {
      this.dragMode = 'orbit';
    } else if (e.button === 1 || (e.button === 0 && this.allowLeftDragPan)) {
      this.dragMode = 'pan';
    }
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (this.dragMode === 'none') return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    if (this.dragMode === 'orbit') {
      this.desiredYaw -= dx * 0.0065;
      this.desiredPitch = Math.max(
        this.minPitch,
        Math.min(this.maxPitch, this.desiredPitch + dy * 0.005),
      );
    } else if (this.dragMode === 'pan') {
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        this.onManualPan?.();
      }
      const scale = this.distance * 0.00145;
      const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      this.desiredTarget.addScaledVector(right, -dx * scale);
      this.desiredTarget.addScaledVector(forward, dy * scale);
    }
  };

  private readonly onPointerUp = (): void => {
    this.dragMode = 'none';
  };

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const zoomFactor = Math.exp(e.deltaY * 0.0011);
    this.desiredDistance = Math.max(
      this.minDistance,
      Math.min(this.maxDistance, this.desiredDistance * zoomFactor),
    );
  };
}
