/**
 * Gestor de cámara local WebRTC (`getUserMedia`) para la modalidad Visión CV.
 * Libera todas las pistas de video al detener para evitar fugas de hardware.
 */
export class CvCamera {
  constructor(videoElement) {
    this._video = videoElement;
    this._stream = null;
  }

  isRunning() {
    return Boolean(this._stream);
  }

  async start() {
    if (this._stream) {
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Este navegador no soporta acceso a cámara WebRTC.");
    }
    this._stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: "user",
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
      audio: false,
    });
    this._video.srcObject = this._stream;
    await this._video.play();
  }

  stop() {
    if (this._stream) {
      for (const track of this._stream.getTracks()) {
        track.stop();
      }
      this._stream = null;
    }
    if (this._video) {
      this._video.pause();
      this._video.srcObject = null;
    }
  }
}
