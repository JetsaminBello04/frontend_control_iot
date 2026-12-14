/**
 * Clasificador de gestos de mano sobre 21 nodos (MediaPipe HandLandmarker)
 * con retención temporal (dwell) por seguridad:
 * - Puño cerrado -> `12 DETENER` (retención 0 ms: inmediato)
 * - Palma abierta -> `1 Avanzar` (250 ms)
 * - Índice apuntando arriba/derecha/izquierda -> `1` / `4` / `3` (250 ms)
 * - Dos dedos (paz) -> `9 Luces` (250 ms)
 * - Tres dedos -> `5 Alzar pala` (250 ms)
 * - Cuatro dedos -> `6 Bajar pala` (250 ms)
 * - Pulgar abajo -> `2 Retroceder` (250 ms)
 * - Gesto rock (índice + meñique) -> `11 Rutina` (550 ms)
 * - Gesto OK (pulgar + índice juntos) -> `10 Sonido` (250 ms)
 */
export class CvGestureClassifier {
  static HOLD_MS = Object.freeze({
    EMERGENCY: 0,
    STANDARD: 250,
    SENSITIVE: 550,
  });

  constructor() {
    this._candidate = null;
    this._candidateSince = 0;
    this._lastDispatchedCode = null;
  }

  reset() {
    this._candidate = null;
    this._candidateSince = 0;
    this._lastDispatchedCode = null;
  }

  static _dist(a, b) {
    return Math.hypot((a.x || 0) - (b.x || 0), (a.y || 0) - (b.y || 0));
  }

  /** Evalúa 21 landmarks normalizados y devuelve { gesture, label, code, holdMs }. */
  classify(landmarks) {
    if (!Array.isArray(landmarks) || landmarks.length < 21) {
      return { gesture: "SIN_MANO", label: "Sin mano detectada", code: 12, holdMs: CvGestureClassifier.HOLD_MS.EMERGENCY };
    }

    const indexUp = landmarks[8].y < landmarks[6].y;
    const middleUp = landmarks[12].y < landmarks[10].y;
    const ringUp = landmarks[16].y < landmarks[14].y;
    const pinkyUp = landmarks[20].y < landmarks[18].y;
    const thumbUp = landmarks[4].y < landmarks[3].y && landmarks[4].y < landmarks[2].y;
    const thumbDown = landmarks[4].y > landmarks[3].y && landmarks[4].y > landmarks[0].y + 0.04;
    const okPinch = CvGestureClassifier._dist(landmarks[4], landmarks[8]) < 0.055;

    const upCount = [indexUp, middleUp, ringUp, pinkyUp].filter(Boolean).length;

    // 1. Puño cerrado -> 12 DETENER (0 ms)
    if (upCount === 0 && !thumbUp && !thumbDown) {
      return { gesture: "PUNO", label: "Puño · DETENER", code: 12, holdMs: CvGestureClassifier.HOLD_MS.EMERGENCY };
    }

    // 2. Pulgar abajo -> 2 Retroceder (250 ms)
    if (upCount === 0 && thumbDown) {
      return { gesture: "PULGAR_ABAJO", label: "Pulgar abajo · Retroceder", code: 2, holdMs: CvGestureClassifier.HOLD_MS.STANDARD };
    }

    // 3. Gesto OK -> 10 Sonido (250 ms)
    if (okPinch && middleUp && ringUp) {
      return { gesture: "OK", label: "OK · Sonido", code: 10, holdMs: CvGestureClassifier.HOLD_MS.STANDARD };
    }

    // 4. Rock (índice + meñique) -> 11 Rutina (550 ms)
    if (indexUp && pinkyUp && !middleUp && !ringUp) {
      return { gesture: "ROCK", label: "Rock · Rutina fábrica", code: 11, holdMs: CvGestureClassifier.HOLD_MS.SENSITIVE };
    }

    // 5. Palma abierta (todos extendidos) -> 1 Avanzar (250 ms)
    if (upCount === 4 && thumbUp) {
      return { gesture: "PALMA", label: "Palma · Avanzar", code: 1, holdMs: CvGestureClassifier.HOLD_MS.STANDARD };
    }

    // 6. Cuatro dedos sin pulgar -> 6 Bajar pala (250 ms)
    if (upCount === 4 && !thumbUp) {
      return { gesture: "CUATRO_DEDOS", label: "4 dedos · Bajar pala", code: 6, holdMs: CvGestureClassifier.HOLD_MS.STANDARD };
    }

    // 7. Tres dedos -> 5 Alzar pala (250 ms)
    if (indexUp && middleUp && ringUp && !pinkyUp) {
      return { gesture: "TRES_DEDOS", label: "3 dedos · Alzar pala", code: 5, holdMs: CvGestureClassifier.HOLD_MS.STANDARD };
    }

    // 8. Paz (índice + medio) -> 9 Luces (250 ms)
    if (indexUp && middleUp && !ringUp && !pinkyUp) {
      return { gesture: "PAZ", label: "Paz · Luces", code: 9, holdMs: CvGestureClassifier.HOLD_MS.STANDARD };
    }

    // 9. Solo índice -> dirección horizontal izquierda/derecha según inclinación
    if (indexUp && !middleUp && !ringUp && !pinkyUp) {
      const dx = landmarks[8].x - landmarks[5].x;
      if (dx < -0.06) {
        return { gesture: "INDICE_DER", label: "Índice derecha · Girar der.", code: 4, holdMs: CvGestureClassifier.HOLD_MS.STANDARD };
      }
      if (dx > 0.06) {
        return { gesture: "INDICE_IZQ", label: "Índice izquierda · Girar izq.", code: 3, holdMs: CvGestureClassifier.HOLD_MS.STANDARD };
      }
      return { gesture: "INDICE_ARR", label: "Índice arriba · Avanzar", code: 1, holdMs: CvGestureClassifier.HOLD_MS.STANDARD };
    }

    return { gesture: "NEUTRO", label: "Gesto neutro", code: 12, holdMs: CvGestureClassifier.HOLD_MS.STANDARD };
  }

  /**
   * Aplica filtro de retención temporal (`holdMs`).
   * Devuelve `{ triggerCode, progress, info }` donde `triggerCode` solo es no nulo cuando debe enviarse.
   */
  evaluate(landmarks, nowMs = performance.now()) {
    const info = this.classify(landmarks);
    if (!this._candidate || this._candidate.code !== info.code) {
      this._candidate = info;
      this._candidateSince = nowMs;
    }

    const elapsed = nowMs - this._candidateSince;
    const progress = info.holdMs === 0 ? 1 : Math.min(1, elapsed / info.holdMs);
    let triggerCode = null;

    if (progress >= 1 && this._lastDispatchedCode !== info.code) {
      this._lastDispatchedCode = info.code;
      triggerCode = info.code;
    }

    return { triggerCode, progress, info };
  }
}
