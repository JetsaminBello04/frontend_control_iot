import { CvCamera } from "./cv-camera.js";
import { CvGestureClassifier } from "./cv-gesture-classifier.js";

/**
 * Rastreador de mano en vivo con MediaPipe Tasks Vision 0.10.14 (carga diferida)
 * y overlay de 21 nodos en paleta orquídea (#9333ea / #f472b6) y menta (#10b981).
 */
export class CvHandTracker {
  static CONNECTIONS = Object.freeze([
    [0, 1], [1, 2], [2, 3], [3, 4],
    [0, 5], [5, 6], [6, 7], [7, 8],
    [5, 9], [9, 10], [10, 11], [11, 12],
    [9, 13], [13, 14], [14, 15], [15, 16],
    [13, 17], [17, 18], [18, 19], [19, 20],
    [0, 17],
  ]);

  static MEDIAPIPE_BUNDLE_URL =
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";
  static MEDIAPIPE_WASM_ROOT =
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
  static HAND_MODEL_URL =
    "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

  constructor({ video, canvas, onCommand, onStatus }) {
    this._video = video;
    this._canvas = canvas;
    this._ctx = canvas.getContext("2d");
    this._onCommand = onCommand || (() => {});
    this._onStatus = onStatus || (() => {});

    this._camera = new CvCamera(video);
    this._classifier = new CvGestureClassifier();
    this._landmarker = null;
    this._running = false;
    this._rafId = null;
    this._lastVideoTime = -1;
  }

  isRunning() {
    return this._running;
  }

  async _ensureLandmarker() {
    if (this._landmarker) {
      return this._landmarker;
    }
    this._onStatus({ state: "warn", label: "Cargando MediaPipe 0.10.14...", progress: 0 });
    const vision = await import(CvHandTracker.MEDIAPIPE_BUNDLE_URL);
    const fileset = await vision.FilesetResolver.forVisionTasks(CvHandTracker.MEDIAPIPE_WASM_ROOT);
    this._landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath: CvHandTracker.HAND_MODEL_URL,
        delegate: "GPU",
      },
      runningMode: "VIDEO",
      numHands: 1,
    });
    return this._landmarker;
  }

  async start() {
    if (this._running) {
      return;
    }
    this._classifier.reset();
    await this._camera.start();
    await this._ensureLandmarker();
    this._running = true;
    this._onStatus({ state: "ok", label: "Cámara activa · muestra tu mano", progress: 0 });
    this._loop();
  }

  async stop() {
    this._running = false;
    if (this._rafId !== null) {
      window.cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    this._camera.stop();
    this._classifier.reset();
    this._clearCanvas();
    this._onStatus({ state: "warn", label: "Cámara detenida", progress: 0 });
  }

  _clearCanvas() {
    if (this._ctx && this._canvas) {
      this._ctx.clearRect(0, 0, this._canvas.width, this._canvas.height);
    }
  }

  _drawOverlay(landmarks, confirmed) {
    const w = this._video.videoWidth || 640;
    const h = this._video.videoHeight || 480;
    if (this._canvas.width !== w || this._canvas.height !== h) {
      this._canvas.width = w;
      this._canvas.height = h;
    }
    const ctx = this._ctx;
    ctx.clearRect(0, 0, w, h);
    if (!landmarks) {
      return;
    }

    ctx.lineWidth = 3;
    ctx.strokeStyle = confirmed ? "#10b981" : "#c084fc";
    for (const [a, b] of CvHandTracker.CONNECTIONS) {
      const p1 = landmarks[a];
      const p2 = landmarks[b];
      ctx.beginPath();
      ctx.moveTo(p1.x * w, p1.y * h);
      ctx.lineTo(p2.x * w, p2.y * h);
      ctx.stroke();
    }

    for (let i = 0; i < landmarks.length; i += 1) {
      const p = landmarks[i];
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, i % 4 === 0 ? 5.5 : 3.8, 0, Math.PI * 2);
      ctx.fillStyle = confirmed ? "#10b981" : i % 4 === 0 ? "#ec4899" : "#9333ea";
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
  }

  _loop() {
    if (!this._running) {
      return;
    }
    const now = performance.now();
    if (this._video.readyState >= 2 && this._video.currentTime !== this._lastVideoTime) {
      this._lastVideoTime = this._video.currentTime;
      const result = this._landmarker.detectForVideo(this._video, now);
      const hand = result?.landmarks?.[0] || null;
      const evaluation = this._classifier.evaluate(hand, now);
      this._drawOverlay(hand, evaluation.progress >= 1 && evaluation.info.code !== 12);
      this._onStatus({
        state: hand ? "ok" : "warn",
        label: evaluation.info.label,
        progress: evaluation.progress,
        code: evaluation.info.code,
      });
      if (evaluation.triggerCode !== null) {
        this._onCommand(evaluation.triggerCode, "CV");
      }
    }
    this._rafId = window.requestAnimationFrame(() => this._loop());
  }
}
