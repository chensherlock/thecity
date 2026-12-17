import * as THREE from 'three';
import { PALETTE } from '../assets/Palette';
import type { WeatherSnapshot } from '../sim/WeatherSystem';

export type DayNightMode = 'auto' | 'day' | 'night';

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Dynamic stylized day/dusk/night/dawn lighting rig with soft shadows
 * centered on the player's current camera target.
 */
export class LightingRig {
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly rimLight: THREE.DirectionalLight;

  private readonly scene: THREE.Scene;
  private readonly sunOffset = new THREE.Vector3(85, 115, 65);

  private readonly cDaySky = new THREE.Color(PALETTE.skyHorizon);
  private readonly cDayFog = new THREE.Color(PALETTE.fog);
  private readonly cDawnSky = new THREE.Color(0xe8ae8b);
  private readonly cDuskSky = new THREE.Color(0xd98468);
  private readonly cNightSky = new THREE.Color(0x1b2742);
  private readonly cNightFog = new THREE.Color(0x1d2945);
  private readonly cHdrNightSky = new THREE.Color(0x283a60);
  private readonly cHdrNightFog = new THREE.Color(0x2b3d63);
  private readonly cStormSky = new THREE.Color(0x526173);
  private readonly cFoggySky = new THREE.Color(0xc8d4df);
  private readonly cSnowSky = new THREE.Color(0xcfe4f7);
  private readonly cHeatSky = new THREE.Color(0xffd7a3);

  private readonly cDaySun = new THREE.Color(PALETTE.sunLight);
  private readonly cDawnSun = new THREE.Color(0xffbe88);
  private readonly cDuskSun = new THREE.Color(0xff9c6e);
  private readonly cMoon = new THREE.Color(0x8ab0eb);
  private readonly cHdrMoon = new THREE.Color(0xb8d4ff);

  private readonly cDayHemiSky = new THREE.Color(PALETTE.hemiSky);
  private readonly cDayHemiGround = new THREE.Color(PALETTE.hemiGround);
  private readonly cNightHemiSky = new THREE.Color(0x3b4e7a);
  private readonly cNightHemiGround = new THREE.Color(0x1c2333);
  private readonly cHdrNightHemiSky = new THREE.Color(0x6c8cc4);
  private readonly cHdrNightHemiGround = new THREE.Color(0x3a4a68);

  private readonly cDayRim = new THREE.Color(0xcbe5ff);
  private readonly cNightRim = new THREE.Color(0x47689e);
  private readonly cHdrNightRim = new THREE.Color(0x8bb4eb);

  private readonly tmpSky = new THREE.Color();
  private readonly tmpFog = new THREE.Color();
  private readonly tmpSun = new THREE.Color();
  private readonly tmpSunDir = new THREE.Vector3(0.5, 0.75, 0.4).normalize();
  private lastFogDensity = 0.0022;
  private readonly cWhite = new THREE.Color(0xf8fbff);

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    scene.background = new THREE.Color(PALETTE.skyHorizon);
    scene.fog = new THREE.FogExp2(PALETTE.fog, 0.0024);

    // Warm golden-hour key sunlight
    this.sunLight = new THREE.DirectionalLight(PALETTE.sunLight, 2.35);
    this.sunLight.position.copy(this.sunOffset);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 30;
    this.sunLight.shadow.camera.far = 310;

    const frustum = 95;
    this.sunLight.shadow.camera.left = -frustum;
    this.sunLight.shadow.camera.right = frustum;
    this.sunLight.shadow.camera.top = frustum;
    this.sunLight.shadow.camera.bottom = -frustum;
    this.sunLight.shadow.bias = -0.00025;
    this.sunLight.shadow.normalBias = 0.025;

    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    // Cool sky / warm bounce fill light
    this.hemiLight = new THREE.HemisphereLight(PALETTE.hemiSky, PALETTE.hemiGround, 1.05);
    scene.add(this.hemiLight);

    // Subtle cool back-rim light to separate low-poly silhouettes
    this.rimLight = new THREE.DirectionalLight(0xcbe5ff, 0.45);
    this.rimLight.position.set(-70, 50, -80);
    scene.add(this.rimLight);
  }

  /**
   * Updates sun arc, HDR night-clarity boost, weather atmosphere, and returns nightFactor in [0, 1].
   */
  public updateTimeOfDay(
    dayProgress: number,
    mode: DayNightMode,
    hdrEnabled = false,
    weather?: WeatherSnapshot,
  ): number {
    const p = mode === 'day' ? 0.42 : mode === 'night' ? 0.92 : dayProgress;

    const nightSkyRef = hdrEnabled ? this.cHdrNightSky : this.cNightSky;
    const nightFogRef = hdrEnabled ? this.cHdrNightFog : this.cNightFog;
    const moonRef = hdrEnabled ? this.cHdrMoon : this.cMoon;
    const nightSunTarget = hdrEnabled ? 1.52 : 0.88;
    const nightHemiTarget = hdrEnabled ? 1.22 : 0.65;
    const nightRimTarget = hdrEnabled ? 0.78 : 0.3;

    let nightFactor = 0;
    let sunIntensity = 2.35;
    let hemiIntensity = 1.05;
    let rimIntensity = 0.45;

    if (p < 0.22 || p >= 0.82) {
      nightFactor = 1;
      this.tmpSky.copy(nightSkyRef);
      this.tmpFog.copy(nightFogRef);
      this.tmpSun.copy(moonRef);
      sunIntensity = nightSunTarget;
      hemiIntensity = nightHemiTarget;
      rimIntensity = nightRimTarget;
    } else if (p < 0.32) {
      const t = smoothstep(0.22, 0.32, p);
      nightFactor = 1 - t;
      if (t < 0.5) {
        const u = t * 2;
        this.tmpSky.copy(nightSkyRef).lerp(this.cDawnSky, u);
        this.tmpFog.copy(nightFogRef).lerp(this.cDawnSky, u);
        this.tmpSun.copy(moonRef).lerp(this.cDawnSun, u);
      } else {
        const u = (t - 0.5) * 2;
        this.tmpSky.copy(this.cDawnSky).lerp(this.cDaySky, u);
        this.tmpFog.copy(this.cDawnSky).lerp(this.cDayFog, u);
        this.tmpSun.copy(this.cDawnSun).lerp(this.cDaySun, u);
      }
      sunIntensity = nightSunTarget + (2.35 - nightSunTarget) * t;
      hemiIntensity = nightHemiTarget + (1.05 - nightHemiTarget) * t;
      rimIntensity = nightRimTarget + (0.45 - nightRimTarget) * t;
    } else if (p < 0.7) {
      nightFactor = 0;
      this.tmpSky.copy(this.cDaySky);
      this.tmpFog.copy(this.cDayFog);
      this.tmpSun.copy(this.cDaySun);
    } else {
      const t = smoothstep(0.7, 0.82, p);
      nightFactor = t;
      if (t < 0.5) {
        const u = t * 2;
        this.tmpSky.copy(this.cDaySky).lerp(this.cDuskSky, u);
        this.tmpFog.copy(this.cDayFog).lerp(this.cDuskSky, u);
        this.tmpSun.copy(this.cDaySun).lerp(this.cDuskSun, u);
      } else {
        const u = (t - 0.5) * 2;
        this.tmpSky.copy(this.cDuskSky).lerp(nightSkyRef, u);
        this.tmpFog.copy(this.cDuskSky).lerp(nightFogRef, u);
        this.tmpSun.copy(this.cDuskSun).lerp(moonRef, u);
      }
      sunIntensity = 2.35 - (2.35 - nightSunTarget) * t;
      hemiIntensity = 1.05 - (1.05 - nightHemiTarget) * t;
      rimIntensity = 0.45 - (0.45 - nightRimTarget) * t;
    }

    // Weather modulation (clouds, rain, fog, lightning flashes)
    let fogDensity = hdrEnabled && nightFactor > 0.5 ? 0.0018 : 0.0022;
    if (weather) {
      const gloom = Math.min(
        1,
        weather.cloudCover * 0.38 + weather.rainIntensity * 0.5 + weather.hailIntensity * 0.45,
      );
      if (gloom > 0.02) {
        const targetWeatherSky =
          nightFactor > 0.5 ? nightSkyRef : this.cStormSky;
        this.tmpSky.lerp(targetWeatherSky, gloom * 0.55);
        this.tmpFog.lerp(targetWeatherSky, gloom * 0.5);
        sunIntensity *= 1 - gloom * 0.32;
      }

      if (weather.snowIntensity > 0.05) {
        const snowCol = nightFactor > 0.5 ? nightFogRef : this.cSnowSky;
        this.tmpSky.lerp(snowCol, weather.snowIntensity * 0.55);
        this.tmpFog.lerp(snowCol, weather.snowIntensity * 0.6);
      }

      if (weather.heatHaze > 0.05 && nightFactor < 0.6) {
        const warmAmt = weather.heatHaze * (1 - nightFactor);
        this.tmpSky.lerp(this.cHeatSky, warmAmt * 0.38);
        this.tmpFog.lerp(this.cHeatSky, warmAmt * 0.42);
        this.tmpSun.lerp(this.cDawnSun, warmAmt * 0.45);
        sunIntensity *= 1 + warmAmt * 0.22;
      }

      if (weather.rainbowFactor > 0.05 && nightFactor < 0.6) {
        sunIntensity *= 1 + weather.rainbowFactor * 0.14;
      }

      if (weather.fogFactor > 0.35) {
        const mistBlend = Math.min(0.65, (weather.fogFactor - 0.35) * 0.9);
        const mistCol = nightFactor > 0.5 ? nightFogRef : this.cFoggySky;
        this.tmpSky.lerp(mistCol, mistBlend);
        this.tmpFog.lerp(mistCol, mistBlend);
      }

      fogDensity = (hdrEnabled && nightFactor > 0.5 ? 0.0016 : 0.002) + weather.fogFactor * 0.0018;

      if (weather.lightningFlash > 0.01) {
        this.tmpSky.lerp(this.cWhite, weather.lightningFlash * 0.48);
        this.tmpFog.lerp(this.cWhite, weather.lightningFlash * 0.35);
        sunIntensity += weather.lightningFlash * 2.2;
        hemiIntensity += weather.lightningFlash * 0.9;
      }
    }

    // Arc sun across sky while keeping elevation >= 56 so shadows stay clean
    const arc = (p - 0.25) * Math.PI * 2;
    this.sunOffset.set(
      Math.cos(arc) * 90,
      56 + Math.max(0, Math.sin(arc)) * 68,
      55 + Math.sin(arc * 0.5) * 25,
    );

    this.sunLight.color.copy(this.tmpSun);
    this.sunLight.intensity = sunIntensity;

    const nightHemiSky = hdrEnabled ? this.cHdrNightHemiSky : this.cNightHemiSky;
    const nightHemiGround = hdrEnabled ? this.cHdrNightHemiGround : this.cNightHemiGround;
    this.hemiLight.color.copy(this.cDayHemiSky).lerp(nightHemiSky, nightFactor);
    this.hemiLight.groundColor.copy(this.cDayHemiGround).lerp(nightHemiGround, nightFactor);
    this.hemiLight.intensity = hemiIntensity;

    const nightRim = hdrEnabled ? this.cHdrNightRim : this.cNightRim;
    this.rimLight.color.copy(this.cDayRim).lerp(nightRim, nightFactor);
    this.rimLight.intensity = rimIntensity;

    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.copy(this.tmpSky);
    }
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(this.tmpFog);
      this.scene.fog.density = fogDensity;
    }
    this.lastFogDensity = fogDensity;
    this.tmpSunDir.copy(this.sunOffset).normalize();

    return nightFactor;
  }

  public getOceanLighting(): {
    sunDir: THREE.Vector3;
    sunColor: THREE.Color;
    skyColor: THREE.Color;
    fogColor: THREE.Color;
    fogDensity: number;
  } {
    return {
      sunDir: this.tmpSunDir,
      sunColor: this.tmpSun,
      skyColor: this.tmpSky,
      fogColor: this.tmpFog,
      fogDensity: this.lastFogDensity,
    };
  }

  /** Keeps shadow frustum centered near the player's current focal point */
  public updateFocus(target: THREE.Vector3): void {
    // Snap to 2-unit increments to eliminate shadow swimming during camera pan
    const snapX = Math.round(target.x / 2) * 2;
    const snapZ = Math.round(target.z / 2) * 2;
    this.sunLight.target.position.set(snapX, 0, snapZ);
    this.sunLight.position.set(
      snapX + this.sunOffset.x,
      this.sunOffset.y,
      snapZ + this.sunOffset.z,
    );
    this.sunLight.target.updateMatrixWorld();
  }
}
