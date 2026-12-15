/**
 * Matemática de inclinación y rotación en 3 ejes (Pitch β / Roll γ / Yaw α) para sensores móviles:
 * - Calibración neutral respecto a la postura y orientación actual del dispositivo.
 * - Pitch (β, adelante/atrás, zona muerta 10°): Avanzar (1) / Retroceder (2).
 * - Roll (γ, inclinar a izquierda/derecha, zona muerta 15°): Diagonal izquierda (8) / Diagonal derecha (7).
 * - Yaw (α, rotar el teléfono a izquierda/derecha, zona muerta 15°): Girar izquierda (3) / Girar derecha (4).
 * - Arbitraje de conflicto de ejes: si 2 o más ejes superan el umbral simultáneo extremo (>= 36°),
 *   se prioriza seguridad devolviendo `12 DETENER` con `conflict: true`.
 */
export class SensorTiltMath {
  static DEADZONE_PITCH_DEG = 10;
  static DEADZONE_ROLL_DEG = 15;
  static DEADZONE_YAW_DEG = 15;
  static CONFLICT_THRESHOLD_DEG = 36;

  constructor() {
    this._zeroBeta = 0;
    this._zeroGamma = 0;
    this._zeroAlpha = 0;
  }

  /** Diferencia angular más corta (current - reference) normalizada en (-180, +180]. */
  static shortestAngleDelta(current = 0, reference = 0) {
    const diff = ((((Number(current) || 0) - (Number(reference) || 0)) % 360) + 540) % 360 - 180;
    return diff === -180 ? 180 : diff;
  }

  calibrate(beta = 0, gamma = 0, alpha = 0) {
    this._zeroBeta = Number(beta) || 0;
    this._zeroGamma = Number(gamma) || 0;
    this._zeroAlpha = Number(alpha) || 0;
  }

  calibrateAlpha(alpha = 0) {
    this._zeroAlpha = Number(alpha) || 0;
  }

  resetCalibration() {
    this._zeroBeta = 0;
    this._zeroGamma = 0;
    this._zeroAlpha = 0;
  }

  evaluate(rawBeta = 0, rawGamma = 0, rawAlpha = null) {
    const pitch = (Number(rawBeta) || 0) - this._zeroBeta;
    const roll = (Number(rawGamma) || 0) - this._zeroGamma;
    // W3C `alpha` crece en sentido antihorario (izquierda); negar asigna yaw < 0 a izquierda y yaw > 0 a derecha.
    const yaw =
      rawAlpha === null || rawAlpha === undefined
        ? 0
        : -SensorTiltMath.shortestAngleDelta(rawAlpha, this._zeroAlpha);

    const absP = Math.abs(pitch);
    const absR = Math.abs(roll);
    const absY = Math.abs(yaw);

    // Arbitraje de conflicto simultáneo severo entre 2 o más ejes -> 12 DETENER
    const severeCount = [absP, absR, absY].filter(
      (deg) => deg >= SensorTiltMath.CONFLICT_THRESHOLD_DEG
    ).length;
    if (severeCount >= 2) {
      return {
        pitch,
        roll,
        yaw,
        code: 12,
        label: "Conflicto de ejes · DETENER",
        conflict: true,
      };
    }

    const marginP = absP >= SensorTiltMath.DEADZONE_PITCH_DEG ? absP - SensorTiltMath.DEADZONE_PITCH_DEG : -1;
    const marginR = absR >= SensorTiltMath.DEADZONE_ROLL_DEG ? absR - SensorTiltMath.DEADZONE_ROLL_DEG : -1;
    const marginY = absY >= SensorTiltMath.DEADZONE_YAW_DEG ? absY - SensorTiltMath.DEADZONE_YAW_DEG : -1;

    if (marginP < 0 && marginR < 0 && marginY < 0) {
      return { pitch, roll, yaw, code: 12, label: "Zona neutra · DETENER", conflict: false };
    }

    if (marginY >= marginR && marginY >= marginP) {
      return yaw > 0
        ? { pitch, roll, yaw, code: 4, label: "Girar derecha", conflict: false }
        : { pitch, roll, yaw, code: 3, label: "Girar izquierda", conflict: false };
    }

    if (marginR >= marginP) {
      return roll > 0
        ? { pitch, roll, yaw, code: 7, label: "Diagonal derecha", conflict: false }
        : { pitch, roll, yaw, code: 8, label: "Diagonal izquierda", conflict: false };
    }

    return pitch < 0
      ? { pitch, roll, yaw, code: 1, label: "Avanzar", conflict: false }
      : { pitch, roll, yaw, code: 2, label: "Retroceder", conflict: false };
  }
}
