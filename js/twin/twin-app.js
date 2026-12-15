import { ApiClient } from "../api-client.js";
import { APP_CONFIG } from "../config.js";
import { JoystickPad } from "../joystick-pad.js";
import { CvHandTracker } from "../modalities/cv-hand-tracker.js";
import { ModalityManager } from "../modalities/modality-manager.js";
import { SensorController } from "../modalities/sensor-controller.js";
import { VoiceAiClient } from "../modalities/voice-ai-client.js";
import { VoiceRecorder } from "../modalities/voice-recorder.js";
import { SessionBridge } from "../session-bridge.js";
import { formatTime, h } from "../ui.js";
import { WsClient } from "../ws-client.js";
import { TwinKinematics } from "./twin-kinematics.js";
import { TwinScene } from "./twin-scene.js";
import { TwinSync } from "./twin-sync.js";

/**
 * Orquestador del Estudio Gemelo Digital 3D (`estudio-gemelo.html`).
 * Integra el modelo procedural 1:64, sincronización DEMO/REAL con WSS,
 * las 4 modalidades con exclusión mutua y salida segura con 12 DETENER.
 */
export class TwinStudioApp {
  static COMMAND_NAMES = Object.freeze({
    1: "Avanzar",
    2: "Retroceder",
    3: "Girar izquierda",
    4: "Girar derecha",
    5: "Alzar pala",
    6: "Bajar pala",
    7: "Diagonal derecha",
    8: "Diagonal izquierda",
    9: "Luces",
    10: "Sonido",
    11: "Rutina fábrica",
    12: "Detener",
    13: "Encender",
    14: "Apagar",
  });

  static KEY_MAP = Object.freeze({
    KeyW: 1,
    ArrowUp: 1,
    KeyS: 2,
    ArrowDown: 2,
    KeyA: 3,
    ArrowLeft: 3,
    KeyD: 4,
    ArrowRight: 4,
    KeyQ: 5,
    KeyE: 6,
  });

  constructor() {
    this.$ = (id) => document.getElementById(id);
    this._bridge = new SessionBridge();
    this._api = new ApiClient(APP_CONFIG, this._bridge);
    this._query = SessionBridge.parseQuery();
    this._selectedVehicleId = this._query.vehiculo || this._bridge.getSelectedVehicleId();
    this._vehicles = [];
    this._rutinas = [];
    this._activeKey = null;
    this._pendingVoiceProposal = null;
    this._lastFrameTime = performance.now();
    this._timedDurationMs = null;
    this._timedUiTimer = null;
    this._activeDemoKey = null;
    this._demoClearTimer = null;
    this._powerOffArmedAt = 0;
    this._auxState = new Map([
      [9, false],
      [10, false],
    ]);
    this._joystick = null;

    this._kinematics = new TwinKinematics();
    this._scene = new TwinScene(this.$("twin-viewport"));
    Object.defineProperty(window, "__TWIN_METRICS__", {
      get: () => this._scene.getMetrics(),
      configurable: true,
    });

    this._sync = new TwinSync({
      api: this._api,
      kinematics: this._kinematics,
      onTelemetry: (info) => this._updateSyncUi(info),
      onLog: (level, msg) => this._log(level, msg),
      onNotice: (msg) => this._toast(msg, "warn"),
    });

    this._ws = new WsClient({
      config: APP_CONFIG,
      onStatus: (state, text) => this._setLink("wss", state, text),
      onEvent: (payload) => this._handleWsEvent(payload),
      onRevoked: (code, reason) => {
        this._sync.setArmed(false);
        this._setAlert(`Canal WSS cerrado (${code}): ${reason}`);
        this._log("error", `WSS revocado (${code}): ${reason}`);
      },
      onLog: (level, msg) => this._log(level, msg),
    });

    this._cv = new CvHandTracker({
      video: this.$("cv-video"),
      canvas: this.$("cv-overlay"),
      onCommand: (code, origen) => this._dispatchModalityCommand(code, origen),
      onStatus: (info) => this._updateCvUi(info),
    });

    this._sensors = new SensorController({
      onCommand: (code, origen) => this._dispatchModalityCommand(code, origen),
      onStatus: (info) => this._updateSensorUi(info),
    });

    this._voiceClient = new VoiceAiClient(this._api);
    this._voiceRecorder = new VoiceRecorder({
      canvas: this.$("voice-wave"),
      onComplete: (blob) => this._interpretVoice({ audioBlob: blob }),
      onError: (msg) => this._toast(msg, "warn"),
    });

    this._modalities = new ModalityManager({
      onStopCommand: (code, origen) => this._sync.sendCommand({ codigo: code, origen, esEmergencia: true }),
      onChange: (active) => this._renderModalityTabs(active),
    });

    this._modalities.register("manual", {
      activate: () => {},
      deactivate: () => {
        this._joystick?.reset();
        this._activeKey = null;
        this._clearTimedUi();
      },
    });
    this._modalities.register("cv", {
      activate: () => {},
      deactivate: async () => {
        await this._cv.stop();
        this.$("btn-cv-start").disabled = false;
        this.$("btn-cv-stop").disabled = true;
      },
    });
    this._modalities.register("sensores", {
      activate: () => {},
      deactivate: () => {
        this._sensors.stop();
        this.$("btn-sensor-start").disabled = false;
        this.$("btn-sensor-stop").disabled = true;
      },
    });
    this._modalities.register("voz", {
      activate: () => this._refreshVoiceHealth(),
      deactivate: () => {
        this._voiceRecorder.stop();
        this._updateVoiceRecordBtn(false);
      },
    });
  }

  async init() {
    this._bindEvents();
    this._setLink("api", "warn", "Verificando");
    this._setLink("rds", "warn", "Sin verificar");
    this._setLink("wss", "warn", "Desconectado");
    this._setHardware(null);
    this._renderSession();

    const initialState = this._kinematics.getState();
    this._scene.applyKinematics(initialState, 0);
    this._scene.render();
    this._renderTelemetry(initialState);
    this._setTimedDuration(0);
    this._renderTwinDemos();
    this._startRenderLoop();
    this._log("ok", "Estudio Gemelo Digital 3D (1:64) listo en modo DEMO.");

    await Promise.all([this._pollHealth(), this._loadSessionVehicles(), this._refreshVoiceHealth()]);
    window.setInterval(() => this._pollHealth(), APP_CONFIG.HEALTH_POLL_INTERVAL_MS);
  }

  // ------------------------------------------------------------------ loop 3D
  _startRenderLoop() {
    const tick = (now) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - this._lastFrameTime) / 1000));
      this._lastFrameTime = now;
      const state = this._kinematics.step(dt);
      this._scene.applyKinematics(state, dt);
      this._scene.render();
      this._sync.markRendered();
      this._renderTelemetry(state);
      window.requestAnimationFrame(tick);
    };
    window.requestAnimationFrame(tick);
  }

  _renderTelemetry(state) {
    const cmdName = TwinStudioApp.COMMAND_NAMES[state.comandoActivo] || `Código ${state.comandoActivo}`;
    this.$("tele-cmd").textContent = `${state.comandoActivo} · ${cmdName}`;
    this.$("tele-turret").textContent = `${Math.round(state.torretaDeg)}°`;
    this.$("tele-arm").textContent = `${Math.round(state.brazoDeg)}° / ${Math.round(state.balancinDeg)}°`;
    this.$("tele-clearance").textContent = `${(state.alturaMinCucharon * 1000).toFixed(1)} mm`;

    const syncSlider = (sliderId, labelId, deg) => {
      const slider = this.$(sliderId);
      const rounded = Math.round(deg);
      if (slider && document.activeElement !== slider && Number(slider.value) !== rounded) {
        slider.value = String(rounded);
      }
      const label = this.$(labelId);
      if (label) {
        label.textContent = `${rounded}°`;
      }
    };
    syncSlider("slider-turret", "val-turret", state.torretaDeg);
    syncSlider("slider-boom", "val-boom", state.brazoDeg);
    syncSlider("slider-stick", "val-stick", state.balancinDeg);
    syncSlider("slider-bucket", "val-bucket", state.cucharonDeg);

    if (!this._sync.isReal()) {
      this._auxState.set(9, Boolean(state.luces));
      this._auxState.set(10, Boolean(state.sonido));
      this._syncAuxUi(state.comandoActivo);
      if (this._activeDemoKey === "factory-11" && !state.rutinaActiva && state.comandoActivo === APP_CONFIG.STOP_CODE) {
        this._setActiveDemo(null);
      }
    }
  }

  // ------------------------------------------------------------------ enlaces y sesión
  _setLink(kind, state, text) {
    const labels = { api: "API", rds: "RDS", wss: "WSS" };
    const pill = this.$(`link-${kind}`);
    if (!pill) {
      return;
    }
    pill.dataset.state = state;
    this.$(`link-${kind}-text`).textContent = text;
    const detail = `${labels[kind]}: ${text}`;
    pill.setAttribute("title", detail);
    pill.setAttribute("aria-label", detail);
  }

  _setHardware(connected) {
    const pill = this.$("twin-hw-pill");
    const state = connected === true ? "ok" : "warn";
    const text = connected === true ? "En línea" : connected === false ? "Desconectado" : "Sin verificar";
    pill.dataset.state = state;
    this.$("twin-hw-text").textContent = text;
    pill.setAttribute("title", `Hardware físico: ${text}`);
    pill.setAttribute("aria-label", `Hardware físico: ${text}`);
  }

  _renderSession() {
    const user = this._api.getUsuario();
    const chip = this.$("twin-session-chip");
    const loggedIn = Boolean(user && this._api.isAuthenticated());
    const text = loggedIn ? `${user.rol} · ${user.nombre}` : "Sin sesión (DEMO)";
    chip.dataset.state = loggedIn ? "ok" : "warn";
    this.$("twin-session-text").textContent = text;
    chip.setAttribute("title", `Sesión: ${text}`);
    chip.setAttribute("aria-label", `Sesión: ${text}`);
    this.$("twin-login-link").classList.toggle("d-none", loggedIn);
  }

  async _pollHealth() {
    try {
      const data = await this._api.health();
      this._setLink("api", "ok", "Conectada");
      const db = data?.database || {};
      if (db.status === "ok") {
        const ms = db.latency_ms !== null && db.latency_ms !== undefined ? ` (${db.latency_ms} ms)` : "";
        this._setLink("rds", "ok", `Conectada${ms}`);
      } else {
        this._setLink("rds", "error", "Con fallo");
      }
    } catch {
      this._setLink("api", "error", "Desconectada");
      this._setLink("rds", "warn", "Sin verificar");
    }
  }

  async _loadSessionVehicles() {
    const select = this.$("twin-vehicle-select");
    if (!this._api.isAuthenticated()) {
      select.replaceChildren(h("option", { value: "", text: "Simulador local 1:64 (sin sesión)" }));
      return;
    }
    try {
      if (this._api.isGuest()) {
        const reserva = this._api.getReserva();
        const guestId = Number(reserva?.vehiculo_id || this._selectedVehicleId || 0);
        if (guestId > 0) {
          let unit = null;
          try {
            unit = await this._api.vehiculo(guestId);
          } catch {
            unit = {
              id: guestId,
              nombre: reserva?.vehiculo_nombre || `Unidad #${guestId}`,
              estado_comercial: "EXHIBICION",
              hw_en_linea: false,
            };
          }
          this._vehicles = unit ? [unit] : [];
        } else {
          this._vehicles = [];
        }
      } else {
        const res = await this._api.vehiculos();
        this._vehicles = res?.items || [];
      }
      if (!this._vehicles.length) {
        select.replaceChildren(h("option", { value: "", text: "Sin unidades asignadas" }));
        return;
      }
      if (!this._vehicles.some((v) => Number(v.id) === Number(this._selectedVehicleId))) {
        this._selectedVehicleId = Number(this._vehicles[0].id);
      }
      select.replaceChildren(
        ...this._vehicles.map((u) =>
          h("option", {
            value: u.id,
            text: `#${u.id} · ${u.nombre} (${u.estado_comercial})`,
            selected: Number(u.id) === Number(this._selectedVehicleId),
          })
        )
      );
      this._sync.setVehiculo(this._selectedVehicleId);
      const current = this._vehicles.find((u) => Number(u.id) === Number(this._selectedVehicleId));
      this._setHardware(current ? Boolean(current.hw_en_linea) : null);
      await this._loadTwinRoutines();
    } catch {
      select.replaceChildren(h("option", { value: "", text: "Simulador local 1:64" }));
    }
  }

  async _loadTwinRoutines() {
    if (!this._api.isAuthenticated() || !this._selectedVehicleId) {
      this._rutinas = [];
      this._renderTwinDemos();
      return;
    }
    try {
      const res = await this._api.rutinas(this._selectedVehicleId);
      this._rutinas = res?.items || [];
    } catch {
      this._rutinas = [];
    }
    this._renderTwinDemos();
  }

  _setTimedDuration(ms) {
    const num = Number(ms);
    this._timedDurationMs = num > 0 ? Math.max(100, Math.min(10000, num)) : null;
    this._clearTimedUi();
  }

  _clearTimedUi() {
    if (this._timedUiTimer !== null) {
      window.clearTimeout(this._timedUiTimer);
      this._timedUiTimer = null;
    }
    const selectedMs = this._timedDurationMs || 0;
    for (const btn of document.querySelectorAll("#twin-gamepad [data-duration-ms]")) {
      const active = Number(btn.dataset.durationMs) === selectedMs;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    }
    const badge = this.$("twin-timer-status");
    if (badge) {
      const secs = selectedMs > 0 ? `${selectedMs >= 1000 && selectedMs % 1000 === 0 ? selectedMs / 1000 : (selectedMs / 1000).toFixed(1)} s` : "";
      badge.classList.remove("is-running");
      badge.textContent = selectedMs > 0 ? `Temporizado: ${secs}` : "Modo: Continuo";
    }
  }

  _startTimedUi(durationMs) {
    if (this._timedUiTimer !== null) {
      window.clearTimeout(this._timedUiTimer);
    }
    const ms = Number(durationMs);
    const secs = `${ms >= 1000 && ms % 1000 === 0 ? ms / 1000 : (ms / 1000).toFixed(1)} s`;
    const badge = this.$("twin-timer-status");
    if (badge) {
      badge.classList.add("is-running");
      badge.textContent = `Ejecutando ${secs}...`;
    }
    this._timedUiTimer = window.setTimeout(() => {
      this._timedUiTimer = null;
      this._clearTimedUi();
    }, ms);
  }

  _syncAuxUi(activeCode = null) {
    for (const btn of document.querySelectorAll("#twin-gamepad [data-aux-toggle]")) {
      const code = Number(btn.dataset.auxToggle);
      const on = Boolean(this._auxState.get(code));
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    }
    for (const btn of document.querySelectorAll("#twin-gamepad [data-aux-hold]")) {
      btn.classList.toggle("is-active", activeCode !== null && Number(btn.dataset.auxHold) === Number(activeCode));
    }
  }

  _setActiveDemo(key, autoClearMs = 0) {
    if (this._demoClearTimer !== null) {
      window.clearTimeout(this._demoClearTimer);
      this._demoClearTimer = null;
    }
    this._activeDemoKey = key;
    for (const btn of document.querySelectorAll("#twin-demos-grid [data-demo-key]")) {
      const running = Boolean(key && btn.dataset.demoKey === key);
      btn.classList.toggle("is-running", running);
      btn.setAttribute("aria-pressed", running ? "true" : "false");
    }
    if (key && autoClearMs > 0) {
      this._demoClearTimer = window.setTimeout(() => {
        this._demoClearTimer = null;
        if (this._activeDemoKey === key) {
          this._setActiveDemo(null);
        }
      }, autoClearMs);
    }
  }

  _renderTwinDemos() {
    const grid = this.$("twin-demos-grid");
    if (!grid) {
      return;
    }
    const isGuest = this._api.isAuthenticated() && this._api.isGuest();
    const nodes = [
      h(
        "button",
        {
          type: "button",
          class: `gamepad-demo-btn${this._activeDemoKey === "factory-11" ? " is-running" : ""}`,
          "data-demo-key": "factory-11",
          "aria-pressed": this._activeDemoKey === "factory-11" ? "true" : "false",
          onClick: async () => {
            this._setActiveDemo("factory-11", 7500);
            const res = await this._sync.sendCommand({ codigo: 11, origen: "WEB" });
            if (!res?.ok) {
              this._setActiveDemo(null);
            }
          },
        },
        "✦ Demo Fábrica (11)"
      ),
      h(
        "button",
        {
          type: "button",
          class: `gamepad-demo-btn${this._activeDemoKey === "preset-turn90" ? " is-running" : ""}`,
          "data-demo-key": "preset-turn90",
          "aria-pressed": this._activeDemoKey === "preset-turn90" ? "true" : "false",
          onClick: async () => {
            this._setActiveDemo("preset-turn90", 1500);
            const res = await this._sync.sendCommand({ codigo: 4, origen: "WEB", duracionMs: 1500 });
            if (!res?.ok) {
              this._setActiveDemo(null);
            }
          },
        },
        "⏱ Giro Torreta (1.5 s)"
      ),
      h(
        "button",
        {
          type: "button",
          class: `gamepad-demo-btn${this._activeDemoKey === "preset-scoop" ? " is-running" : ""}`,
          "data-demo-key": "preset-scoop",
          "aria-pressed": this._activeDemoKey === "preset-scoop" ? "true" : "false",
          onClick: async () => {
            this._setActiveDemo("preset-scoop", 2000);
            const res = await this._sync.sendCommand({ codigo: 5, origen: "WEB", duracionMs: 2000 });
            if (!res?.ok) {
              this._setActiveDemo(null);
            }
          },
        },
        "⏱ Ciclo Pala (2 s)"
      ),
    ];

    for (const rutina of this._rutinas) {
      const key = `routine-${rutina.id}`;
      const disabled = isGuest || rutina.activo === false;
      nodes.push(
        h(
          "button",
          {
            type: "button",
            class: `gamepad-demo-btn${this._activeDemoKey === key ? " is-running" : ""}`,
            "data-demo-key": key,
            "aria-pressed": this._activeDemoKey === key ? "true" : "false",
            disabled,
            title: isGuest ? "Las rutinas guardadas requieren rol Operador o Admin" : `Ejecutar ${rutina.nombre}`,
            onClick: async () => {
              if (!this._sync.isReal()) {
                this._setActiveDemo(key, Math.max(2000, Math.min(8000, Number(rutina.duracion_total_ms) || 5000)));
                await this._sync.sendCommand({ codigo: 11, origen: "WEB" });
                this._log("info", `[DEMO] Simulación local de rutina «${rutina.nombre}» (0 POST).`);
                return;
              }
              if (!this._sync.isArmed()) {
                this._toast("Árma el enlace REAL para ejecutar rutinas guardadas.", "warn");
                return;
              }
              try {
                this._setActiveDemo(key);
                await this._api.ejecutarRutina(this._selectedVehicleId, rutina.id);
                this._toast(`Rutina «${rutina.nombre}» iniciada en modo REAL.`, "ok");
              } catch (error) {
                this._setActiveDemo(null);
                this._toast(error.message, "warn");
              }
            },
          },
          `▶ ${rutina.nombre}`
        )
      );
    }

    grid.replaceChildren(...nodes);
  }

  async _dispatchGamepadDirection(code) {
    if (this._timedDurationMs !== null) {
      const res = await this._sync.sendCommand({
        codigo: code,
        origen: "WEB",
        duracionMs: this._timedDurationMs,
      });
      if (res?.ok) {
        this._startTimedUi(this._timedDurationMs);
      }
      return;
    }
    await this._sync.sendCommand({ codigo: code, origen: "WEB" });
  }

  async _releaseGamepadDirection() {
    if (this._timedDurationMs !== null) {
      return;
    }
    await this._sync.sendCommand({ codigo: APP_CONFIG.STOP_CODE, origen: "WEB", esEmergencia: true });
  }

  async _triggerGamepadAux(code) {
    if (code === APP_CONFIG.POWER_OFF_CODE) {
      const now = Date.now();
      if (now - this._powerOffArmedAt > APP_CONFIG.POWER_OFF_CONFIRM_MS) {
        this._powerOffArmedAt = now;
        this._toast("Pulsa «Apagar» otra vez en 3 s para confirmar.", "warn");
        return;
      }
      this._powerOffArmedAt = 0;
      this._auxState.set(9, false);
      this._auxState.set(10, false);
    }
    if (APP_CONFIG.TOGGLE_CODES.includes(code) && this._sync.isReal()) {
      this._auxState.set(code, !this._auxState.get(code));
      this._syncAuxUi();
    }
    await this._sync.sendCommand({ codigo: code, origen: "WEB" });
  }

  async _emergencyStopAll() {
    const wasRoutine = Boolean(this._activeDemoKey?.startsWith("routine-"));
    this._joystick?.reset();
    this._clearTimedUi();
    this._setActiveDemo(null);
    await this._sync.sendCommand({ codigo: APP_CONFIG.STOP_CODE, origen: "WEB", esEmergencia: true });
    if (wasRoutine && this._sync.isReal() && this._selectedVehicleId) {
      this._api.cancelarRutina(this._selectedVehicleId).catch(() => {});
    }
  }

  _handleWsEvent(payload) {
    const kind = String(payload.evento || "").toUpperCase();
    if (kind === "ESTADO_INICIAL") {
      this._setHardware(Boolean(payload.hardware_conectado));
      return;
    }
    if (kind === "HARDWARE_CONEXION") {
      this._setHardware(Boolean(payload.conectado));
      return;
    }
    if (kind === "COMANDO_EJECUTADO") {
      const code = Number(payload.codigo_fisico ?? payload.codigo);
      if (code === 9 || code === 10) {
        this._auxState.set(code, !this._auxState.get(code));
        this._syncAuxUi();
      } else if (code === APP_CONFIG.STOP_CODE) {
        this._setActiveDemo(null);
      }
      this._sync.handleWsCommand(payload);
      return;
    }
    if (kind === "RUTINAS_ACTUALIZADAS") {
      this._loadTwinRoutines();
      return;
    }
    if ((kind === "RUTINA_INICIADA" || kind === "RUTINA_PASO") && payload.rutina_id) {
      this._setActiveDemo(`routine-${payload.rutina_id}`);
      return;
    }
    if (["RUTINA_FINALIZADA", "RUTINA_CANCELADA", "RUTINA_INTERRUMPIDA"].includes(kind)) {
      this._setActiveDemo(null);
    }
  }

  // ------------------------------------------------------------------ modo DEMO / REAL y modalidades
  async _switchMode(mode) {
    this._setAlert("");
    await this._modalities.stopAllAndResetToManual();

    if (mode === "REAL") {
      if (!this._api.isAuthenticated() || !this._selectedVehicleId) {
        this._setAlert("Inicia sesión con una unidad asignada o reserva de invitado para activar el modo REAL.");
        this._sync.setMode("DEMO");
        this._renderModeButtons();
        return;
      }
      this._sync.setVehiculo(this._selectedVehicleId);
      this._sync.setMode("REAL");
      this._ws.connect(this._selectedVehicleId, this._api.getToken());
    } else {
      this._ws.disconnect();
      this._sync.setMode("DEMO");
    }
    this._renderModeButtons();
    this._renderVoiceHealth();
  }

  _renderModeButtons() {
    const isReal = this._sync.isReal();
    const armed = this._sync.isArmed();
    this.$("btn-mode-demo").classList.toggle("is-active", !isReal);
    this.$("btn-mode-real").classList.toggle("is-active", isReal);
    const armBtn = this.$("btn-arm-real");
    armBtn.classList.toggle("d-none", !isReal);
    armBtn.dataset.armed = armed ? "true" : "false";
    armBtn.textContent = armed ? "Estado: ARMADO (envío real)" : "Estado: DESARMADO";
    this.$("demo-joints-box").classList.toggle("d-none", isReal);

    const badgeEl = this.$("twin-mode-badge");
    badgeEl.textContent = isReal ? (armed ? "REAL · ARMADO" : "REAL · DESARMADO") : "DEMO LOCAL";
    badgeEl.className = `badge-soft badge-soft--${isReal ? (armed ? "pink" : "warn") : "violet"}`;
  }

  _updateSyncUi(info) {
    if (info.wsRenderMs !== undefined) {
      this.$("tele-latency").textContent = `${info.wsRenderMs} ms`;
    }
    if (info.timedRunning === false) {
      this._clearTimedUi();
    }
    this._renderModeButtons();
    this._renderVoiceHealth();
  }

  _renderModalityTabs(active) {
    for (const btn of document.querySelectorAll("[data-modality]")) {
      const isCur = btn.dataset.modality === active;
      btn.classList.toggle("is-active", isCur);
      btn.setAttribute("aria-selected", isCur ? "true" : "false");
    }
    for (const panel of document.querySelectorAll("[data-modality-panel]")) {
      panel.classList.toggle("d-none", panel.dataset.modalityPanel !== active);
    }
  }

  async _dispatchModalityCommand(code, origen) {
    await this._sync.sendCommand({ codigo: code, origen });
  }

  // ------------------------------------------------------------------ UI CV / Sensores / Voz
  _updateCvUi(info) {
    const badgeEl = this.$("cv-status-badge");
    badgeEl.textContent = info.label || "CV";
    badgeEl.className = `badge-soft badge-soft--${info.state === "ok" ? "ok" : "warn"}`;
    this.$("cv-gesture-label").textContent = info.label || "Sin gesto";
    this.$("cv-progress-bar").style.width = `${Math.round((info.progress || 0) * 100)}%`;
  }

  _updateSensorUi(info) {
    const badgeEl = this.$("sensor-status-badge");
    badgeEl.textContent = info.label || "Sensores";
    badgeEl.className = `badge-soft badge-soft--${info.state === "ok" ? "ok" : info.state === "error" ? "warn" : "plain"}`;
    this.$("sensor-pitch").textContent = `${info.pitch ?? 0}°`;
    this.$("sensor-roll").textContent = `${info.roll ?? 0}°`;
    const name = TwinStudioApp.COMMAND_NAMES[info.code ?? 12] || "Detener";
    this.$("sensor-cmd").textContent = `${info.code ?? 12} · ${name}`;
  }

  async _refreshVoiceHealth() {
    await this._voiceClient.checkHealth();
    this._renderVoiceHealth();
  }

  _renderVoiceHealth(overrideError = null) {
    const badgeEl = this.$("voice-health-badge");
    if (!badgeEl) {
      return;
    }

    let text;
    let detail;
    let tone = "warn";

    if (overrideError) {
      if (overrideError.code === "AI_PROVIDER_NOT_CONFIGURED") {
        text = "Voz IA sin claves en servidor";
        detail = overrideError.message || text;
        tone = "warn";
      } else {
        const prefix = overrideError.status ? `Error Voz IA (HTTP ${overrideError.status})` : "Error Voz IA";
        const full = `${prefix}: ${overrideError.message || "Fallo al consultar el proveedor IA"}`;
        detail = full;
        text = full.length > 72 ? `${full.slice(0, 69)}...` : full;
        tone = "pink";
      }
    } else {
      const info = this._voiceClient.getHealth();
      if (info.estado === "ok" && info.disponible) {
        const listText = info.proveedores
          .map((p) => (p.modelo ? `${p.nombre} (${p.modelo})` : p.nombre))
          .join(" · ");
        text = `Voz IA activa · ${listText || "OK"}`;
        detail = info.detalle || text;
        tone = "ok";
      } else if (info.estado === "error") {
        text = info.detalle || "Error al verificar Voz IA";
        detail = text;
        tone = "pink";
      } else {
        text = this._sync.isReal()
          ? "Voz IA sin claves en servidor (usa texto o DEMO)"
          : "Sin claves IA en servidor · Intérprete local DEMO";
        detail = info.detalle || text;
        tone = "warn";
      }
    }

    badgeEl.textContent = text;
    badgeEl.className = `badge-soft badge-soft--${tone}`;
    badgeEl.setAttribute("title", detail);
    badgeEl.setAttribute("aria-label", detail);
  }

  _updateVoiceRecordBtn(recording) {
    const btn = this.$("btn-voice-record");
    btn.textContent = recording ? "Detener grabación..." : "Grabar voz (≤ 8 s)";
    btn.className = recording ? "btn btn-pink btn-sm" : "btn btn-orchid btn-sm";
  }

  async _interpretVoice({ audioBlob = null, texto = "" }) {
    try {
      const prop = await this._voiceClient.interpret({
        audioBlob,
        texto,
        vehiculoId: this._selectedVehicleId,
        isDemo: !this._sync.isReal(),
      });
      this._renderVoiceHealth();

      const isValid = prop.valido !== false && prop.codigo_fisico !== null && prop.codigo_fisico !== undefined;
      const confirmBtn = this.$("btn-voice-confirm");
      const latencyOrConf =
        prop.latencia_ms !== null && prop.latencia_ms !== undefined
          ? ` · ${prop.latencia_ms} ms`
          : isValid
          ? ` · ${Math.round((prop.confianza || 0) * 100)}%`
          : "";

      if (isValid) {
        this._pendingVoiceProposal = prop;
        if (confirmBtn) {
          confirmBtn.disabled = false;
        }
        this.$("voice-prop-cmd").textContent = `${prop.codigo_fisico} · ${prop.nombre_comando}${
          prop.duracion_ms ? ` (${prop.duracion_ms} ms)` : ""
        }`;
        this.$("voice-prop-provider").textContent = `${prop.proveedor}${latencyOrConf}`;
        this._log("info", `[Voz] Propuesta (${prop.proveedor}): ${prop.codigo_fisico} · ${prop.nombre_comando} (pendiente de confirmar)`);
      } else {
        this._pendingVoiceProposal = null;
        if (confirmBtn) {
          confirmBtn.disabled = true;
        }
        this.$("voice-prop-cmd").textContent = "Orden rechazada (sin ejecución)";
        this.$("voice-prop-provider").textContent = `${prop.proveedor}${latencyOrConf}`;
        this._log("warn", `[Voz] Rechazada (${prop.proveedor}): ${prop.explicacion}`);
      }

      this.$("voice-prop-transcript").textContent = prop.transcripcion ? `«${prop.transcripcion}»` : "";
      this.$("voice-prop-reason").textContent = prop.explicacion || "";
      this.$("voice-proposal").classList.remove("d-none");
    } catch (error) {
      this._renderVoiceHealth(error);
      this._toast(error.message, "warn");
      this._log("error", `[Voz] ${error.message}`);
    }
  }

  // ------------------------------------------------------------------ avisos y log
  _setAlert(msg) {
    const box = this.$("twin-alert");
    box.textContent = msg || "";
    box.classList.toggle("d-none", !msg);
  }

  _toast(message, level = "info") {
    const stack = this.$("twin-toast-stack");
    const node = h("div", { class: `toast-soft toast-soft--${level}`, role: "status", text: message });
    stack.append(node);
    window.setTimeout(() => node.remove(), 4200);
  }

  _log(level, message) {
    const box = this.$("twin-console");
    box.prepend(
      h(
        "div",
        { class: "console-line" },
        h("span", { class: "t", text: `[${formatTime()}]` }),
        h("span", { class: `lv-${level}`, text: String(message) })
      )
    );
    while (box.childElementCount > 45) {
      box.lastElementChild.remove();
    }
  }

  // ------------------------------------------------------------------ eventos DOM
  _bindEvents() {
    this.$("btn-mode-demo").addEventListener("click", () => this._switchMode("DEMO"));
    this.$("btn-mode-real").addEventListener("click", () => this._switchMode("REAL"));
    this.$("btn-arm-real").addEventListener("click", async () => {
      const next = !this._sync.isArmed();
      if (!next) {
        await this._modalities.stopAllAndResetToManual();
      }
      this._sync.setArmed(next);
      this._log(next ? "warn" : "info", next ? "Enlace REAL ARMADO." : "Enlace REAL DESARMADO con DETENER.");
    });

    this.$("twin-vehicle-select").addEventListener("change", (event) => {
      this._selectedVehicleId = Number(event.target.value) || null;
      this._bridge.setSelectedVehicleId(this._selectedVehicleId);
      this._sync.setVehiculo(this._selectedVehicleId);
      this._loadTwinRoutines();
      if (this._sync.isReal() && this._selectedVehicleId) {
        this._ws.connect(this._selectedVehicleId, this._api.getToken());
      }
    });

    this.$("btn-reset-pose").addEventListener("click", () => {
      this._kinematics.reset();
      this._scene.setCameraPreset("isometrica");
      this.$("slider-turret").value = "0";
      this.$("val-turret").textContent = "0°";
      this.$("slider-boom").value = "32";
      this.$("val-boom").textContent = "32°";
      this.$("slider-stick").value = "-68";
      this.$("val-stick").textContent = "-68°";
      this.$("slider-bucket").value = "-24";
      this.$("val-bucket").textContent = "-24°";
    });

    for (const btn of document.querySelectorAll("[data-cam]")) {
      btn.addEventListener("click", () => {
        for (const item of document.querySelectorAll("[data-cam]")) {
          item.classList.toggle("is-active", item === btn);
        }
        this._scene.setCameraPreset(btn.dataset.cam);
      });
    }

    for (const btn of document.querySelectorAll("[data-modality]")) {
      btn.addEventListener("click", () => this._modalities.select(btn.dataset.modality));
    }

    // Gamepad Manual unificado: Gatillos temporizados + Joystick + Cruceta Auxiliar + Paro central
    for (const btn of document.querySelectorAll("#twin-gamepad [data-duration-ms]")) {
      btn.addEventListener("click", () => this._setTimedDuration(Number(btn.dataset.durationMs)));
    }

    this._joystick = new JoystickPad({
      track: this.$("twin-joystick-track"),
      knob: this.$("twin-joystick-knob"),
      onDirection: (code) => this._dispatchGamepadDirection(code),
      onRelease: () => this._releaseGamepadDirection(),
    });

    for (const btn of document.querySelectorAll("#twin-gamepad [data-aux-hold]")) {
      const code = Number(btn.dataset.auxHold);
      btn.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // Opcional
        }
        btn.classList.add("is-active");
        this._dispatchGamepadDirection(code);
      });
      const release = () => {
        btn.classList.remove("is-active");
        this._releaseGamepadDirection();
      };
      btn.addEventListener("pointerup", release);
      btn.addEventListener("pointercancel", release);
      btn.addEventListener("lostpointercapture", release);
      btn.addEventListener("contextmenu", (e) => e.preventDefault());
    }

    for (const btn of document.querySelectorAll("#twin-gamepad [data-aux-toggle]")) {
      btn.addEventListener("click", () => this._triggerGamepadAux(Number(btn.dataset.auxToggle)));
    }
    for (const btn of document.querySelectorAll("#twin-gamepad [data-aux-action]")) {
      btn.addEventListener("click", () => this._triggerGamepadAux(Number(btn.dataset.auxAction)));
    }

    // Sliders DEMO (fuera de la carcasa gamepad)
    const bindSlider = (sliderId, labelId, key) => {
      const slider = this.$(sliderId);
      slider.addEventListener("input", () => {
        const val = Number(slider.value);
        this.$(labelId).textContent = `${val}°`;
        if (!this._sync.isReal()) {
          this._kinematics.setJoints({ [key]: val });
        }
      });
    };
    bindSlider("slider-turret", "val-turret", "torretaDeg");
    bindSlider("slider-boom", "val-boom", "brazoDeg");
    bindSlider("slider-stick", "val-stick", "balancinDeg");
    bindSlider("slider-bucket", "val-bucket", "cucharonDeg");

    // Emergencia (botón en visor 3D + botón central del gamepad)
    this.$("twin-emergency-stop").addEventListener("click", () => this._emergencyStopAll());
    this.$("twin-gamepad-stop").addEventListener("click", () => this._emergencyStopAll());

    // CV
    this.$("btn-cv-start").addEventListener("click", async () => {
      try {
        this.$("btn-cv-start").disabled = true;
        await this._cv.start();
        this.$("btn-cv-stop").disabled = false;
      } catch (error) {
        this.$("btn-cv-start").disabled = false;
        this._toast(error.message, "warn");
      }
    });
    this.$("btn-cv-stop").addEventListener("click", async () => {
      await this._cv.stop();
      this.$("btn-cv-start").disabled = false;
      this.$("btn-cv-stop").disabled = true;
      await this._sync.sendCommand({ codigo: 12, origen: "CV", esEmergencia: true });
    });

    // Sensores + simulador escritorio
    this.$("btn-sensor-start").addEventListener("click", async () => {
      try {
        await this._sensors.requestPermissionsAndStart();
        this.$("btn-sensor-start").disabled = true;
        this.$("btn-sensor-stop").disabled = false;
      } catch (error) {
        this._toast(error.message, "warn");
      }
    });
    this.$("btn-sensor-cal").addEventListener("click", () => this._sensors.calibrateNeutral());
    this.$("btn-sensor-stop").addEventListener("click", async () => {
      this._sensors.stop();
      this.$("btn-sensor-start").disabled = false;
      this.$("btn-sensor-stop").disabled = true;
      await this._sync.sendCommand({ codigo: 12, origen: "SENSOR", esEmergencia: true });
    });

    const syncSim = () => {
      const b = Number(this.$("sim-beta").value);
      const g = Number(this.$("sim-gamma").value);
      this.$("sim-beta-val").textContent = `${b}°`;
      this.$("sim-gamma-val").textContent = `${g}°`;
      this._sensors.simulateTilt(b, g);
    };
    this.$("sim-beta").addEventListener("input", syncSim);
    this.$("sim-gamma").addEventListener("input", syncSim);
    this.$("btn-sim-center").addEventListener("click", () => {
      this.$("sim-beta").value = "0";
      this.$("sim-gamma").value = "0";
      syncSim();
    });
    this.$("btn-sim-shake-up").addEventListener("click", () => this._sensors.simulateShake("up"));
    this.$("btn-sim-shake-down").addEventListener("click", () => this._sensors.simulateShake("down"));

    // Voz IA
    this.$("btn-voice-record").addEventListener("click", async () => {
      if (this._voiceRecorder.isRecording()) {
        this._voiceRecorder.stop();
        this._updateVoiceRecordBtn(false);
        return;
      }
      try {
        await this._voiceRecorder.start();
        this._updateVoiceRecordBtn(true);
      } catch (error) {
        this._toast(error.message, "warn");
      }
    });

    this.$("form-voice-text").addEventListener("submit", async (event) => {
      event.preventDefault();
      const input = this.$("voice-text-input");
      const text = input.value.trim();
      if (!text) {
        return;
      }
      await this._interpretVoice({ texto: text });
    });

    this.$("btn-voice-confirm").addEventListener("click", async () => {
      if (!this._pendingVoiceProposal) {
        return;
      }
      const p = this._pendingVoiceProposal;
      this._pendingVoiceProposal = null;
      this.$("voice-proposal").classList.add("d-none");
      await this._sync.sendCommand({
        codigo: p.codigo_fisico,
        origen: "VOZ",
        duracionMs: p.duracion_ms || null,
        esEmergencia: Number(p.codigo_fisico) === APP_CONFIG.STOP_CODE,
      });
    });

    this.$("btn-voice-discard").addEventListener("click", () => {
      this._pendingVoiceProposal = null;
      this.$("voice-proposal").classList.add("d-none");
    });

    this.$("btn-twin-clear-log").addEventListener("click", () => {
      this.$("twin-console").replaceChildren();
    });

    // Teclado (modalidad manual)
    window.addEventListener("keydown", (event) => {
      const tag = event.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
        return;
      }
      if (event.code === "Space" || event.code === "Escape") {
        event.preventDefault();
        this._activeKey = null;
        this._emergencyStopAll();
        return;
      }
      if (this._modalities.getActive() !== "manual") {
        return;
      }
      const code = TwinStudioApp.KEY_MAP[event.code];
      if (!code || event.repeat) {
        return;
      }
      event.preventDefault();
      this._activeKey = event.code;
      this._dispatchGamepadDirection(code);
    });

    window.addEventListener("keyup", (event) => {
      if (event.code === this._activeKey) {
        this._activeKey = null;
        this._releaseGamepadDirection();
      }
    });

    // Salida segura: emitir 12 DETENER con keepalive
    const safeExit = () => this._sync.safeExitStop();
    window.addEventListener("pagehide", safeExit);
    window.addEventListener("beforeunload", safeExit);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        this._sync.safeExitStop();
      }
    });
  }
}

const studio = new TwinStudioApp();
studio.init();
