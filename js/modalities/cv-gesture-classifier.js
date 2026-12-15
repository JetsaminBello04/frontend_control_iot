/**
 * Clasificador bimanual de gestos sobre 21 nodos (MediaPipe HandLandmarker, numHands: 2):
 * 1. PARO PRIORITARIO DE SEGURIDAD (una o ambas manos en puño cerrado): `12 DETENER` (0 ms, inmediato).
 * 2. MANO IZQUIERDA — Desplazamiento por inclinación del vector muñeca (0) → nudillo medio (9):
 *    - Vertical centrada: Zona muerta / Neutral (`12`)
 *    - Adelante / arriba: Avanzar (`1`)
 *    - Atrás / abajo: Retroceder (`2`)
 *    - Izquierda / Derecha: Girar izquierda (`3`) / Girar derecha (`4`)
 *    - Diagonal izquierda / derecha: Diagonal izquierda (`8`) / Diagonal derecha (`7`)
 * 3. MANO DERECHA — Brazo y auxiliares por conteo de dedos y gestos:
 *    - 1 dedo / 2 dedos: Alzar pala (`5`) / Bajar pala (`6`)
 *    - Pinza OK (pulgar 4 + índice 8 juntos): Luces (`9`)
 *    - Shaka (pulgar y meñique extendidos): Sonido / Claxon (`10`)
 *    - Pulgar arriba / Pulgar abajo: Encender (`13`) / Apagar (`14`)
 */
export class CvGestureClassifier {
  static HOLD_MS = Object.freeze({
    EMERGENCY: 0,
    NEUTRAL: 120,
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
    return Math.hypot((a?.x || 0) - (b?.x || 0), (a?.y || 0) - (b?.y || 0));
  }

  static _normalizeHands(input) {
    if (!input) {
      return [];
    }
    if (Array.isArray(input) && input.length === 21 && input[0] && typeof input[0].x === "number") {
      const side = input[0].x >= 0.5 ? "LEFT" : "RIGHT";
      return [{ side, landmarks: input }];
    }
    if (!Array.isArray(input)) {
      return [];
    }
    return input.filter((h) => h && Array.isArray(h.landmarks) && h.landmarks.length >= 21);
  }

  static _analyzePose(lm) {
    const palmScale = Math.max(0.04, CvGestureClassifier._dist(lm[0], lm[9]));
    const fingerUp = (mcp, pip, tip) =>
      CvGestureClassifier._dist(lm[0], lm[tip]) > CvGestureClassifier._dist(lm[0], lm[pip]) * 1.15 &&
      CvGestureClassifier._dist(lm[mcp], lm[tip]) > palmScale * 0.55;

    const indexUp = fingerUp(5, 6, 8);
    const middleUp = fingerUp(9, 10, 12);
    const ringUp = fingerUp(13, 14, 16);
    const pinkyUp = fingerUp(17, 18, 20);
    const upCount = [indexUp, middleUp, ringUp, pinkyUp].filter(Boolean).length;

    const thumbOut = CvGestureClassifier._dist(lm[4], lm[5]) > palmScale * 0.48;
    const thumbUp =
      thumbOut &&
      lm[4].y < lm[3].y - palmScale * 0.14 &&
      lm[4].y < lm[5].y - palmScale * 0.12 &&
      CvGestureClassifier._dist(lm[4], lm[9]) > palmScale * 0.52;
    const thumbDown =
      thumbOut &&
      lm[4].y > lm[3].y + palmScale * 0.14 &&
      lm[4].y > lm[17].y + palmScale * 0.08 &&
      CvGestureClassifier._dist(lm[4], lm[9]) > palmScale * 0.52;

    const pinchOk =
      CvGestureClassifier._dist(lm[4], lm[8]) < palmScale * 0.36 &&
      (middleUp || ringUp || pinkyUp);

    const isFist =
      upCount === 0 &&
      !thumbUp &&
      !thumbDown &&
      !pinchOk &&
      (CvGestureClassifier._dist(lm[4], lm[5]) < palmScale * 0.68 ||
        CvGestureClassifier._dist(lm[4], lm[9]) < palmScale * 0.72);

    return {
      palmScale,
      indexUp,
      middleUp,
      ringUp,
      pinkyUp,
      upCount,
      thumbOut,
      thumbUp,
      thumbDown,
      pinchOk,
      isFist,
    };
  }

  /**
   * Mano izquierda: desplazamiento según inclinación del vector muñeca (0) → nudillo medio (9).
   * Como la vista previa usa espejo horizontal (`scaleX(-1)`), `dxScreen = -(lm[9].x - lm[0].x)`.
   */
  static _classifyLeftDrive(lm) {
    const dxScreen = -(lm[9].x - lm[0].x);
    const dyUp = -(lm[9].y - lm[0].y);
    const dz = (lm[9].z || 0) - (lm[0].z || 0);
    const len2d = Math.hypot(dxScreen, dyUp) || 0.0001;

    const nx = dxScreen / len2d;
    const nz = dz / len2d;

    const left = nx <= -0.32;
    const right = nx >= 0.32;
    const forward = nz <= -0.22 || (lm[9].y < 0.30 && dyUp > 0);
    const backward = dyUp < -0.025 || nz >= 0.22 || (lm[0].y > 0.80 && dyUp >= 0);

    if (forward && left) {
      return { gesture: "IZQ_DIAG_IZQ", label: "Izq · Diagonal izquierda (8)", code: 8, holdMs: CvGestureClassifier.HOLD_MS.STANDARD, emergency: false, handSide: "LEFT" };
    }
    if (forward && right) {
      return { gesture: "IZQ_DIAG_DER", label: "Izq · Diagonal derecha (7)", code: 7, holdMs: CvGestureClassifier.HOLD_MS.STANDARD, emergency: false, handSide: "LEFT" };
    }
    if (forward) {
      return { gesture: "IZQ_AVANZAR", label: "Izq · Avanzar (1)", code: 1, holdMs: CvGestureClassifier.HOLD_MS.STANDARD, emergency: false, handSide: "LEFT" };
    }
    if (backward) {
      return { gesture: "IZQ_RETROCEDER", label: "Izq · Retroceder (2)", code: 2, holdMs: CvGestureClassifier.HOLD_MS.STANDARD, emergency: false, handSide: "LEFT" };
    }
    if (left) {
      return { gesture: "IZQ_GIRO_IZQ", label: "Izq · Girar izquierda (3)", code: 3, holdMs: CvGestureClassifier.HOLD_MS.STANDARD, emergency: false, handSide: "LEFT" };
    }
    if (right) {
      return { gesture: "IZQ_GIRO_DER", label: "Izq · Girar derecha (4)", code: 4, holdMs: CvGestureClassifier.HOLD_MS.STANDARD, emergency: false, handSide: "LEFT" };
    }

    return { gesture: "IZQ_NEUTRAL", label: "Izq · Zona muerta / Neutral", code: 12, holdMs: CvGestureClassifier.HOLD_MS.NEUTRAL, emergency: false, handSide: "LEFT" };
  }

  /** Mano derecha: brazo y auxiliares por conteo de dedos y gestos. */
  static _classifyRightAux(lm, pose) {
    if (pose.pinchOk) {
      return { gesture: "DER_PINZA_OK", label: "Der · Pinza OK → Luces (9)", code: 9, holdMs: CvGestureClassifier.HOLD_MS.STANDARD, emergency: false, handSide: "RIGHT" };
    }
    if (pose.thumbOut && pose.pinkyUp && !pose.indexUp && !pose.middleUp && !pose.ringUp) {
      return { gesture: "DER_SHAKA", label: "Der · Shaka → Sonido (10)", code: 10, holdMs: CvGestureClassifier.HOLD_MS.STANDARD, emergency: false, handSide: "RIGHT" };
    }
    if (pose.upCount === 0 && pose.thumbUp) {
      return { gesture: "DER_PULGAR_ARR", label: "Der · Pulgar ↑ → Encender (13)", code: 13, holdMs: CvGestureClassifier.HOLD_MS.STANDARD, emergency: false, handSide: "RIGHT" };
    }
    if (pose.upCount === 0 && pose.thumbDown) {
      return { gesture: "DER_PULGAR_ABJ", label: "Der · Pulgar ↓ → Apagar (14)", code: 14, holdMs: CvGestureClassifier.HOLD_MS.SENSITIVE, emergency: false, handSide: "RIGHT" };
    }
    if (pose.indexUp && !pose.middleUp && !pose.ringUp && !pose.pinkyUp) {
      return { gesture: "DER_1_DEDO", label: "Der · 1 dedo → Alzar pala (5)", code: 5, holdMs: CvGestureClassifier.HOLD_MS.STANDARD, emergency: false, handSide: "RIGHT" };
    }
    if (pose.indexUp && pose.middleUp && !pose.ringUp && !pose.pinkyUp) {
      return { gesture: "DER_2_DEDOS", label: "Der · 2 dedos → Bajar pala (6)", code: 6, holdMs: CvGestureClassifier.HOLD_MS.STANDARD, emergency: false, handSide: "RIGHT" };
    }
    return null;
  }

  /** Evalúa 0, 1 o 2 manos detectadas y devuelve `{ gesture, label, code, holdMs, emergency, handSide }`. */
  classify(handsInput) {
    const hands = CvGestureClassifier._normalizeHands(handsInput);
    if (hands.length === 0) {
      return { gesture: "SIN_MANO", label: "Sin manos detectadas", code: 12, holdMs: CvGestureClassifier.HOLD_MS.EMERGENCY, emergency: false, handSide: null };
    }

    const analyzed = hands.map((h) => ({
      side: h.side,
      landmarks: h.landmarks,
      pose: CvGestureClassifier._analyzePose(h.landmarks),
    }));

    // 1. PARO PRIORITARIO DE SEGURIDAD: Puño cerrado (una o ambas manos) -> 12 DETENER (0 ms)
    const fistHands = analyzed.filter((h) => h.pose.isFist);
    if (fistHands.length > 0) {
      const both = fistHands.length >= 2;
      return {
        gesture: "PUNO_EMERGENCIA",
        label: both ? "PARO PRIORITARIO · Ambas manos (12)" : "PARO PRIORITARIO · Puño (12)",
        code: 12,
        holdMs: CvGestureClassifier.HOLD_MS.EMERGENCY,
        emergency: true,
        handSide: both ? "BOTH" : fistHands[0].side,
      };
    }

    // 2. Mano Derecha (Brazo y auxiliares)
    const rightHand = analyzed.find((h) => h.side === "RIGHT");
    if (rightHand) {
      const aux = CvGestureClassifier._classifyRightAux(rightHand.landmarks, rightHand.pose);
      if (aux) {
        return aux;
      }
    }

    // 3. Mano Izquierda (Desplazamiento vector 0 -> 9)
    const leftHand = analyzed.find((h) => h.side === "LEFT");
    if (leftHand) {
      return CvGestureClassifier._classifyLeftDrive(leftHand.landmarks);
    }

    return {
      gesture: "DER_NEUTRAL",
      label: "Mano derecha en reposo",
      code: 12,
      holdMs: CvGestureClassifier.HOLD_MS.NEUTRAL,
      emergency: false,
      handSide: "RIGHT",
    };
  }

  /**
   * Aplica filtro de retención temporal (`holdMs`).
   * Devuelve `{ triggerCode, progress, info }` donde `triggerCode` solo es no nulo cuando debe enviarse.
   */
  evaluate(handsInput, nowMs = performance.now()) {
    const info = this.classify(handsInput);
    if (!this._candidate || this._candidate.code !== info.code || this._candidate.gesture !== info.gesture) {
      this._candidate = info;
      this._candidateSince = nowMs;
    }

    const elapsed = nowMs - this._candidateSince;
    const progress = info.holdMs === 0 ? 1 : Math.min(1, elapsed / info.holdMs);
    let triggerCode = null;

    if (progress >= 1 && (this._lastDispatchedCode !== info.code || info.emergency)) {
      const isDuplicateEmergency = info.emergency && this._lastDispatchedCode === info.code && this._candidate?.emergency;
      if (!isDuplicateEmergency) {
        this._lastDispatchedCode = info.code;
        triggerCode = info.code;
      }
    }

    return { triggerCode, progress, info };
  }
}
