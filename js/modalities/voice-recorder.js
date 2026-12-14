/**
 * Grabadora de voz (`MediaRecorder`) con tope estricto de 8 segundos y 2 MB,
 * más visualizador de forma de onda en `<canvas>` usando `AnalyserNode`.
 */
export class VoiceRecorder {
  static MAX_DURATION_MS = 8000;
  static MAX_BYTES = 2 * 1024 * 1024;

  constructor({ canvas, onLevel, onComplete, onError }) {
    this._canvas = canvas;
    this._ctx = canvas ? canvas.getContext("2d") : null;
    this._onLevel = onLevel || (() => {});
    this._onComplete = onComplete || (() => {});
    this._onError = onError || (() => {});

    this._stream = null;
    this._recorder = null;
    this._audioCtx = null;
    this._analyser = null;
    this._chunks = [];
    this._rafId = null;
    this._stopTimer = null;
    this._recording = false;
  }

  isRecording() {
    return this._recording;
  }

  async start() {
    if (this._recording) {
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof window.MediaRecorder === "undefined") {
      throw new Error("Tu navegador no soporta grabación de audio MediaRecorder.");
    }

    this._stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : MediaRecorder.isTypeSupported("audio/webm")
      ? "audio/webm"
      : "";

    this._chunks = [];
    this._recorder = mime ? new MediaRecorder(this._stream, { mimeType: mime }) : new MediaRecorder(this._stream);
    this._recorder.addEventListener("dataavailable", (event) => {
      if (event.data && event.data.size > 0) {
        this._chunks.push(event.data);
      }
    });
    this._recorder.addEventListener("stop", () => {
      const blob = new Blob(this._chunks, { type: this._recorder?.mimeType || "audio/webm" });
      this._cleanupResources();
      if (blob.size > VoiceRecorder.MAX_BYTES) {
        this._onError("El audio excede el límite máximo de 2 MB.");
        return;
      }
      if (blob.size > 0) {
        this._onComplete(blob);
      }
    });

    this._setupWaveform();
    this._recording = true;
    this._recorder.start();
    this._stopTimer = window.setTimeout(() => this.stop(), VoiceRecorder.MAX_DURATION_MS);
  }

  stop() {
    if (!this._recording) {
      return;
    }
    this._recording = false;
    window.clearTimeout(this._stopTimer);
    this._stopTimer = null;
    if (this._recorder && this._recorder.state !== "inactive") {
      this._recorder.stop();
    } else {
      this._cleanupResources();
    }
  }

  _setupWaveform() {
    if (!this._ctx || !this._stream) {
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      return;
    }
    this._audioCtx = new AudioCtx();
    const source = this._audioCtx.createMediaStreamSource(this._stream);
    this._analyser = this._audioCtx.createAnalyser();
    this._analyser.fftSize = 256;
    source.connect(this._analyser);
    const buffer = new Uint8Array(this._analyser.frequencyBinCount);

    const draw = () => {
      if (!this._recording || !this._analyser) {
        return;
      }
      this._analyser.getByteTimeDomainData(buffer);
      const w = this._canvas.width;
      const h = this._canvas.height;
      const ctx = this._ctx;
      ctx.fillStyle = "#faf5ff";
      ctx.fillRect(0, 0, w, h);

      ctx.lineWidth = 2.4;
      ctx.strokeStyle = "#9333ea";
      ctx.beginPath();
      const slice = w / buffer.length;
      let x = 0;
      let peak = 0;
      for (let i = 0; i < buffer.length; i += 1) {
        const v = buffer[i] / 128.0;
        peak = Math.max(peak, Math.abs(v - 1));
        const y = (v * h) / 2;
        if (i === 0) {
          ctx.moveTo(x, y);
        } else {
          ctx.lineTo(x, y);
        }
        x += slice;
      }
      ctx.lineTo(w, h / 2);
      ctx.stroke();
      this._onLevel(peak);
      this._rafId = window.requestAnimationFrame(draw);
    };
    draw();
  }

  _cleanupResources() {
    this._recording = false;
    window.clearTimeout(this._stopTimer);
    this._stopTimer = null;
    if (this._rafId !== null) {
      window.cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    if (this._stream) {
      for (const track of this._stream.getTracks()) {
        track.stop();
      }
      this._stream = null;
    }
    if (this._audioCtx) {
      this._audioCtx.close().catch(() => {});
      this._audioCtx = null;
    }
    this._analyser = null;
    if (this._ctx && this._canvas) {
      this._ctx.fillStyle = "#faf5ff";
      this._ctx.fillRect(0, 0, this._canvas.width, this._canvas.height);
      this._ctx.strokeStyle = "#e9d5ff";
      this._ctx.beginPath();
      this._ctx.moveTo(0, this._canvas.height / 2);
      this._ctx.lineTo(this._canvas.width, this._canvas.height / 2);
      this._ctx.stroke();
    }
  }
}
