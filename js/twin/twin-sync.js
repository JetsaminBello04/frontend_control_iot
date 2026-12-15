import { APP_CONFIG } from "../config.js";

/**
 * Máquina de estados de sincronización del Gemelo Digital 3D:
 * - Modo `DEMO`: cero peticiones POST REST; anima el modelo 3D inmediatamente en local.
 * - Modo `REAL` (`DESARMADO` / `ARMADO`): exige estar `ARMADO` para emitir POST REST
 *   (excepto `12 DETENER` de emergencia que siempre se permite) y anima la cinemática
 *   exclusivamente al confirmar el evento `COMANDO_EJECUTADO` por WSS, midiendo `WSS -> render` en ms.
 */
export class TwinSync {
  constructor({ api, kinematics, onTelemetry, onLog, onNotice }) {
    this._api = api;
    this._kinematics = kinematics;
    this._onTelemetry = onTelemetry || (() => {});
    this._onLog = onLog || (() => {});
    this._onNotice = onNotice || (() => {});

    this._mode = "DEMO"; // "DEMO" | "REAL"
    this._armed = false;
    this._vehiculoId = null;
    this._lastSentAt = 0;
    this._lastWsLatencyMs = null;
    this._pendingWsReceivedAt = null;
    this._demoStopTimer = null;
  }

  clearDemoTimer() {
    if (this._demoStopTimer !== null) {
      window.clearTimeout(this._demoStopTimer);
      this._demoStopTimer = null;
    }
  }

  getMode() {
    return this._mode;
  }

  isReal() {
    return this._mode === "REAL";
  }

  isArmed() {
    return this._armed;
  }

  getLastWsLatencyMs() {
    return this._lastWsLatencyMs;
  }

  setVehiculo(vehiculoId) {
    this._vehiculoId = vehiculoId ? Number(vehiculoId) : null;
  }

  setMode(mode) {
    this.clearDemoTimer();
    const next = mode === "REAL" ? "REAL" : "DEMO";
    this._mode = next;
    if (next === "DEMO") {
      this._armed = false;
    }
    this._onTelemetry({ mode: this._mode, armed: this._armed });
  }

  setArmed(armed) {
    this._armed = this._mode === "REAL" && Boolean(armed);
    this._onTelemetry({ mode: this._mode, armed: this._armed });
  }

  /** Envía un comando desde cualquiera de las 4 modalidades (Manual, CV, Sensores, Voz IA). */
  async sendCommand({ codigo, origen = "WEB", duracionMs = null, esEmergencia = false, keepalive = false }) {
    const code = Number(codigo);
    const isStop = code === APP_CONFIG.STOP_CODE || esEmergencia;

    if (this._mode === "DEMO") {
      this.clearDemoTimer();
      this._kinematics.applyCommand(code);
      this._onLog("info", `[DEMO · ${origen}] Código ${code}${duracionMs ? ` (${duracionMs} ms)` : ""}`);
      if (duracionMs && !isStop) {
        const clampedMs = Math.min(10000, Math.max(100, Number(duracionMs)));
        this._demoStopTimer = window.setTimeout(() => {
          this._demoStopTimer = null;
          if (this._mode === "DEMO" && this._kinematics.getState().comandoActivo === code) {
            this._kinematics.applyCommand(APP_CONFIG.STOP_CODE);
            this._onTelemetry({ timedRunning: false, activeCode: APP_CONFIG.STOP_CODE });
          }
        }, clampedMs);
      }
      return { ok: true, mode: "DEMO" };
    }

    // Modo REAL
    if (!this._vehiculoId) {
      this._onNotice("Selecciona una unidad real antes de enviar órdenes.");
      return { ok: false };
    }
    if (!this._armed && !isStop) {
      this._onNotice("El enlace REAL está DESARMADO. Ármalo para enviar órdenes al hardware.");
      return { ok: false };
    }

    const now = performance.now();
    if (!isStop && now - this._lastSentAt < APP_CONFIG.COMMAND_THROTTLE_MS) {
      return { ok: false, throttled: true };
    }
    this._lastSentAt = now;

    const body = { codigo: code, origen };
    if (duracionMs) {
      body.duracion_ms = Number(duracionMs);
    }
    if (isStop) {
      body.es_emergencia = true;
    }

    try {
      const ack = await this._api.ejecutar(this._vehiculoId, body, { keepalive: Boolean(keepalive || isStop) });
      this._onLog("ok", `[REAL · ${origen}] HTTP OK #${ack.evento_id} (código ${code})`);
      return { ok: true, ack };
    } catch (error) {
      this._onLog("error", `[REAL · ${origen}] Error: ${error.message}`);
      this._onNotice(error.message);
      return { ok: false, error };
    }
  }

  /**
   * Llamado al recibir `COMANDO_EJECUTADO` por WSS en modo REAL.
   * Anima exclusivamente cuando el backend confirma y mide el tiempo hasta el siguiente frame renderizado.
   */
  handleWsCommand(payload) {
    if (this._mode !== "REAL") {
      return;
    }
    const receivedAt = performance.now();
    const code = Number(payload.codigo_fisico ?? payload.codigo ?? APP_CONFIG.STOP_CODE);
    this._kinematics.applyCommand(code);
    this._pendingWsReceivedAt = receivedAt;
    this._onLog("info", `[WSS confirmado] ${payload.nombre || `Código ${code}`} (${payload.origen || "WSS"})`);
  }

  /** Debe llamarse justo después de `scene.render()` en el loop de animación para medir `WSS -> render`. */
  markRendered() {
    if (this._pendingWsReceivedAt !== null) {
      this._lastWsLatencyMs = Math.max(1, Math.round(performance.now() - this._pendingWsReceivedAt));
      this._pendingWsReceivedAt = null;
      this._onTelemetry({ wsRenderMs: this._lastWsLatencyMs });
    }
  }

  /** Salida segura (`pagehide` / `beforeunload`): emite 12 DETENER con `keepalive` si está en REAL. */
  safeExitStop() {
    this.clearDemoTimer();
    this._kinematics.applyCommand(APP_CONFIG.STOP_CODE);
    if (this._mode === "REAL" && this._vehiculoId && this._api.isAuthenticated()) {
      this._api
        .ejecutar(
          this._vehiculoId,
          { codigo: APP_CONFIG.STOP_CODE, origen: "SISTEMA", es_emergencia: true },
          { keepalive: true }
        )
        .catch(() => {});
    }
  }
}
