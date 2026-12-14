/**
 * Cliente WebSocket (WSS real) hacia `/ws/vehiculos/{id}?token=<JWT>`.
 * Heartbeat PING/PONG, reconexión con espera exponencial acotada y cierre definitivo
 * ante los códigos semánticos del backend (4401, 4403, 4404, 4410).
 */
export class WsClient {
  constructor({ config, onStatus, onEvent, onRevoked, onLog }) {
    this._cfg = config;
    this._onStatus = onStatus || (() => {});
    this._onEvent = onEvent || (() => {});
    this._onRevoked = onRevoked || (() => {});
    this._onLog = onLog || (() => {});

    this._socket = null;
    this._vehiculoId = null;
    this._token = null;
    this._attempts = 0;
    this._reconnects = 0;
    this._manualClose = false;
    this._heartbeatTimer = null;
    this._reconnectTimer = null;
    this._lastEventSummary = "Ninguno";
    this._lastPongAt = null;
  }

  get vehiculoId() {
    return this._vehiculoId;
  }

  isOpen() {
    return Boolean(this._socket) && this._socket.readyState === WebSocket.OPEN;
  }

  getDiagnostics() {
    return {
      wsUrl: this._vehiculoId
        ? `${this._cfg.WS_BASE_URL}/ws/vehiculos/${this._vehiculoId}`
        : `${this._cfg.WS_BASE_URL}/ws/vehiculos/{id}`,
      reconnects: this._reconnects,
      lastEventSummary: this._lastEventSummary,
      open: this.isOpen(),
    };
  }

  connect(vehiculoId, token) {
    this.disconnect();
    if (!vehiculoId || !token) {
      this._onStatus("warn", "Sin sesión");
      return;
    }
    this._vehiculoId = Number(vehiculoId);
    this._token = token;
    this._attempts = 0;
    this._manualClose = false;
    this._open();
  }

  disconnect() {
    this._manualClose = true;
    window.clearInterval(this._heartbeatTimer);
    window.clearTimeout(this._reconnectTimer);
    this._heartbeatTimer = null;
    this._reconnectTimer = null;
    if (this._socket) {
      const socket = this._socket;
      this._socket = null;
      try {
        socket.close(1000, "cliente");
      } catch {
        // Ya cerrado.
      }
    }
    this._onStatus("warn", "Desconectado");
  }

  _open() {
    if (!this._token || !this._vehiculoId) {
      return;
    }
    this._onStatus("warn", this._attempts === 0 ? "Conectando..." : `Reintentando (${this._attempts})`);
    const url = `${this._cfg.WS_BASE_URL}/ws/vehiculos/${this._vehiculoId}?token=${encodeURIComponent(this._token)}`;
    let socket;
    try {
      socket = new WebSocket(url);
    } catch {
      this._onStatus("error", "URL inválida");
      return;
    }
    this._socket = socket;

    socket.addEventListener("open", () => {
      this._attempts = 0;
      this._onStatus("ok", "Conectado");
      this._onLog("ok", "WSS conectado correctamente.");
      this._startHeartbeat();
    });

    socket.addEventListener("message", (event) => {
      this._handleMessage(event.data);
    });

    socket.addEventListener("error", () => {
      this._onLog("warn", "WSS reportó un error de transporte.");
    });

    socket.addEventListener("close", (event) => {
      window.clearInterval(this._heartbeatTimer);
      this._heartbeatTimer = null;
      if (this._socket !== socket) {
        return;
      }
      this._socket = null;
      if (this._manualClose) {
        this._onStatus("warn", "Desconectado");
        return;
      }
      if (this._cfg.WS_FATAL_CLOSE_CODES.includes(event.code)) {
        this._onStatus("error", "Acceso cerrado");
        this._onRevoked(event.code, event.reason || "El servidor cerró el canal.");
        return;
      }
      this._onStatus("error", "Desconectado");
      this._scheduleReconnect();
    });
  }

  _handleMessage(raw) {
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      return;
    }
    if (!payload || typeof payload !== "object") {
      return;
    }
    const kind = String(payload.evento || "").toUpperCase();
    if (kind === "PONG") {
      this._lastPongAt = Date.now();
      return;
    }
    this._lastEventSummary = `${kind || "EVENTO"} · ${new Date().toLocaleTimeString("es-MX", { hour12: false })}`;
    if (kind === "ACCESO_REVOCADO") {
      this._onRevoked(Number(payload.code) || 4403, String(payload.motivo || "Acceso revocado"));
    }
    this._onEvent(payload);
  }

  _startHeartbeat() {
    window.clearInterval(this._heartbeatTimer);
    this._heartbeatTimer = window.setInterval(() => {
      if (this.isOpen()) {
        try {
          this._socket.send("PING");
        } catch {
          // El evento close gestionará la reconexión.
        }
      }
    }, this._cfg.WS_HEARTBEAT_INTERVAL_MS);
  }

  _scheduleReconnect() {
    if (this._attempts >= this._cfg.WS_MAX_RECONNECT_ATTEMPTS) {
      this._onStatus("error", "Sin enlace");
      this._onLog("error", "WSS agotó los reintentos. Usa «Reconectar».");
      return;
    }
    this._attempts += 1;
    this._reconnects += 1;
    const delay = Math.min(
      this._cfg.WS_RECONNECT_MAX_MS,
      this._cfg.WS_RECONNECT_BASE_MS * 2 ** (this._attempts - 1)
    );
    this._onStatus("warn", `Reintentando (${this._attempts})`);
    window.clearTimeout(this._reconnectTimer);
    this._reconnectTimer = window.setTimeout(() => this._open(), delay);
  }
}
