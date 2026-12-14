/**
 * Detector de sacudida vertical en eje Z para control del brazo/pala:
 * - Impulso vertical positivo (+Z) -> `5 Alzar pala`
 * - Impulso vertical negativo (-Z) -> `6 Bajar pala`
 * - Cooldown obligatorio de `700 ms` para evitar disparos repetidos.
 */
export class SensorShakeDetector {
  static COOLDOWN_MS = 700;
  static THRESHOLD_MPS2 = 12.5;

  constructor() {
    this._lastTriggerAt = 0;
  }

  reset() {
    this._lastTriggerAt = 0;
  }

  /** Evalúa aceleración vertical `az` (m/s² sin gravedad) y devuelve `{ code, label }` o `null`. */
  evaluate(az, nowMs = performance.now()) {
    const val = Number(az) || 0;
    if (Math.abs(val) < SensorShakeDetector.THRESHOLD_MPS2) {
      return null;
    }
    if (nowMs - this._lastTriggerAt < SensorShakeDetector.COOLDOWN_MS) {
      return null;
    }
    this._lastTriggerAt = nowMs;
    return val > 0
      ? { code: 5, label: "Sacudida +Z · Alzar pala" }
      : { code: 6, label: "Sacudida -Z · Bajar pala" };
  }
}
