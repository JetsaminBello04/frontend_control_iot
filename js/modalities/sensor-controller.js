import { SensorShakeDetector } from "./sensor-shake-detector.js";
import { SensorTiltMath } from "./sensor-tilt-math.js";

/**
 * Controlador de Sensores Móviles (DeviceOrientation + DeviceMotion):
 * - Solicita permisos iOS 13+ cuando el navegador expone `requestPermission()`.
 * - Calibra postura neutra y emite comandos solo cuando cambia el código resuelto.
 * - Incluye entrada simulada para pruebas desde escritorio sin acelerómetro físico.
 */
export class SensorController {
  constructor({ onCommand, onStatus }) {
    this._onCommand = onCommand || (() => {});
    this._onStatus = onStatus || (() => {});
    this._tilt = new SensorTiltMath();
    this._shake = new SensorShakeDetector();

    this._active = false;
    this._lastBeta = 0;
    this._lastGamma = 0;
    this._lastCode = 12;

    this._boundOrientation = (event) => this._handleOrientation(event);
    this._boundMotion = (event) => this._handleMotion(event);
  }

  isActive() {
    return this._active;
  }

  async requestPermissionsAndStart() {
    if (this._active) {
      return;
    }
    try {
      if (typeof window.DeviceOrientationEvent?.requestPermission === "function") {
        const res = await window.DeviceOrientationEvent.requestPermission();
        if (res !== "granted") {
          throw new Error("Permiso de giroscopio denegado por el sistema.");
        }
      }
      if (typeof window.DeviceMotionEvent?.requestPermission === "function") {
        const res = await window.DeviceMotionEvent.requestPermission();
        if (res !== "granted") {
          throw new Error("Permiso de acelerómetro denegado por el sistema.");
        }
      }
    } catch (error) {
      this._onStatus({ state: "warn", label: error.message, pitch: 0, roll: 0, code: 12 });
      throw error;
    }

    this._active = true;
    this._lastCode = 12;
    this._shake.reset();
    window.addEventListener("deviceorientation", this._boundOrientation);
    window.addEventListener("devicemotion", this._boundMotion);
    this._onStatus({ state: "ok", label: "Sensores activos · calibra tu postura", pitch: 0, roll: 0, code: 12 });
  }

  stop() {
    if (!this._active) {
      return;
    }
    this._active = false;
    window.removeEventListener("deviceorientation", this._boundOrientation);
    window.removeEventListener("devicemotion", this._boundMotion);
    this._lastCode = 12;
    this._onStatus({ state: "warn", label: "Sensores detenidos", pitch: 0, roll: 0, code: 12 });
  }

  calibrateNeutral() {
    this._tilt.calibrate(this._lastBeta, this._lastGamma);
    this._lastCode = 12;
    this._onStatus({ state: "ok", label: "Posición neutra calibrada", pitch: 0, roll: 0, code: 12 });
  }

  _handleOrientation(event) {
    if (!this._active) {
      return;
    }
    if (event.beta === null && event.gamma === null) {
      return;
    }
    this._lastBeta = Number(event.beta) || 0;
    this._lastGamma = Number(event.gamma) || 0;
    this._processTilt(this._lastBeta, this._lastGamma);
  }

  _handleMotion(event) {
    if (!this._active) {
      return;
    }
    const acc = event.acceleration || event.accelerationIncludingGravity;
    if (!acc) {
      return;
    }
    const az = event.acceleration ? acc.z : (Number(acc.z) || 0) - 9.81;
    const hit = this._shake.evaluate(az);
    if (hit) {
      this._onStatus({
        state: "ok",
        label: hit.label,
        pitch: this._lastBeta,
        roll: this._lastGamma,
        code: hit.code,
      });
      this._onCommand(hit.code, "SENSOR");
    }
  }

  _processTilt(beta, gamma) {
    const res = this._tilt.evaluate(beta, gamma);
    this._onStatus({
      state: res.conflict ? "error" : "ok",
      label: res.label,
      pitch: Math.round(res.pitch),
      roll: Math.round(res.roll),
      code: res.code,
      conflict: res.conflict,
    });
    if (res.code !== this._lastCode) {
      this._lastCode = res.code;
      this._onCommand(res.code, "SENSOR");
    }
  }

  /** Simulador plegable para escritorio sin acelerómetro físico. */
  simulateTilt(beta, gamma) {
    this._lastBeta = Number(beta) || 0;
    this._lastGamma = Number(gamma) || 0;
    this._processTilt(this._lastBeta, this._lastGamma);
  }

  simulateShake(direction) {
    const az = direction === "up" ? 16 : -16;
    const hit = this._shake.evaluate(az);
    if (hit) {
      this._onStatus({
        state: "ok",
        label: `${hit.label} (simulado)`,
        pitch: Math.round(this._lastBeta),
        roll: Math.round(this._lastGamma),
        code: hit.code,
      });
      this._onCommand(hit.code, "SENSOR");
    }
  }
}
