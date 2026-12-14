/**
 * Matemática de inclinación (Pitch β / Roll γ) para control por sensores móviles:
 * - Calibración neutral respecto a la postura actual del dispositivo.
 * - Zonas muertas: 10° en pitch (avance/retroceso) y 15° en roll (giro lateral).
 * - Arbitraje de conflicto de ejes: si ambos ejes superan el umbral simultáneo extremo (> 36°),
 *   se prioriza seguridad devolviendo `12 DETENER` con `conflict: true`.
 */
export class SensorTiltMath {
  static DEADZONE_PITCH_DEG = 10;
  static DEADZONE_ROLL_DEG = 15;
  static CONFLICT_THRESHOLD_DEG = 36;

  constructor() {
    this._zeroBeta = 0;
    this._zeroGamma = 0;
  }

  calibrate(beta = 0, gamma = 0) {
    this._zeroBeta = Number(beta) || 0;
    this._zeroGamma = Number(gamma) || 0;
  }

  resetCalibration() {
    this._zeroBeta = 0;
    this._zeroGamma = 0;
  }

  evaluate(rawBeta = 0, rawGamma = 0) {
    const pitch = (Number(rawBeta) || 0) - this._zeroBeta;
    const roll = (Number(rawGamma) || 0) - this._zeroGamma;

    const absP = Math.abs(pitch);
    const absR = Math.abs(roll);

    // Arbitraje de conflicto simultáneo severo -> 12 DETENER
    if (absP >= SensorTiltMath.CONFLICT_THRESHOLD_DEG && absR >= SensorTiltMath.CONFLICT_THRESHOLD_DEG) {
      return {
        pitch,
        roll,
        code: 12,
        label: "Conflicto de ejes · DETENER",
        conflict: true,
      };
    }

    const activePitch = absP >= SensorTiltMath.DEADZONE_PITCH_DEG;
    const activeRoll = absR >= SensorTiltMath.DEADZONE_ROLL_DEG;

    if (!activePitch && !activeRoll) {
      return { pitch, roll, code: 12, label: "Zona neutra · DETENER", conflict: false };
    }

    // Inclinación hacia adelante (pitch negativo o positivo según agarre; aquí pitch < -10° avanza)
    if (activePitch && activeRoll) {
      if (pitch < 0) {
        return {
          pitch,
          roll,
          code: roll > 0 ? 7 : 8,
          label: roll > 0 ? "Diagonal derecha" : "Diagonal izquierda",
          conflict: false,
        };
      }
      return { pitch, roll, code: 2, label: "Retroceder", conflict: false };
    }

    if (activePitch) {
      return pitch < 0
        ? { pitch, roll, code: 1, label: "Avanzar", conflict: false }
        : { pitch, roll, code: 2, label: "Retroceder", conflict: false };
    }

    return roll > 0
      ? { pitch, roll, code: 4, label: "Girar derecha", conflict: false }
      : { pitch, roll, code: 3, label: "Girar izquierda", conflict: false };
  }
}
