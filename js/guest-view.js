import { APP_CONFIG } from "./config.js";
import { badge, clear, h } from "./ui.js";

/**
 * Vista pública de Exhibición y gestor de reservas temporales de invitado.
 * - Muestra el catálogo comercial de modelos (ilustración SVG local + capacidades)
 *   y las unidades actualmente en estado EXHIBICION.
 * - Gestiona el temporizador de cuenta regresiva sincronizado con `/api/invitados/reservas/actual`.
 */
export class GuestView {
  constructor({ api, ui, onReserved, onExpired }) {
    this._api = api;
    this._ui = ui;
    this._onReserved = onReserved;
    this._onExpired = onExpired;

    this._root = document.getElementById("exhibicion-root");
    this._durationSec = APP_CONFIG.GUEST_DURATIONS[1];
    this._visitorName = "";
    this._expiresAtMs = null;
    this._tickTimer = null;
    this._syncTimer = null;
    this._countdownTimer = null;
    this._units = [];
    this._models = [];
  }

  static _pickIllustration(item) {
    const raw = String(item?.url_ilustracion || "").trim();
    if (raw.startsWith("./assets/") && raw.endsWith(".svg")) {
      return raw;
    }
    const key = String(item?.clave_modelo || item?.modelo || "").toUpperCase();
    if (key.includes("ROVER") || key.includes("LAVANDA")) {
      return "./assets/modelo-lavanda-rover.svg";
    }
    return "./assets/modelo-orquidea-grua.svg";
  }

  static formatClock(totalSeconds) {
    const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const min = String(Math.floor(safe / 60)).padStart(2, "0");
    const sec = String(safe % 60).padStart(2, "0");
    return `${min}:${sec}`;
  }

  async load() {
    if (!this._root) {
      return;
    }
    clear(this._root);
    this._root.append(h("p", { class: "empty-note", text: "Cargando galería de exhibición..." }));
    try {
      const [modelsRes, unitsRes] = await Promise.all([
        this._api.publicModelos(),
        this._api.publicExhibicion(),
      ]);
      this._models = modelsRes?.items || [];
      this._units = unitsRes?.items || [];
      this._render();
      this._startOccupancyTicker();
    } catch (error) {
      clear(this._root);
      this._root.append(
        h(
          "div",
          { class: "alert-soft alert-soft--warn" },
          `No se pudo cargar la galería de exhibición (${error.message}). Verifica que la API esté en línea.`
        )
      );
    }
  }

  _stopOccupancyTicker() {
    window.clearInterval(this._countdownTimer);
    this._countdownTimer = null;
  }

  _startOccupancyTicker() {
    this._stopOccupancyTicker();
    const hasBusy = this._units.some((item) => !item.disponible_ahora && item.ocupado_hasta);
    if (!hasBusy) {
      return;
    }
    this._countdownTimer = window.setInterval(() => {
      const nodes = this._root.querySelectorAll("[data-busy-until]");
      let anyLeft = false;
      for (const node of nodes) {
        const until = Date.parse(node.dataset.busyUntil);
        const left = Number.isNaN(until) ? 0 : Math.max(0, Math.ceil((until - Date.now()) / 1000));
        node.textContent = left > 0 ? `Ocupada · se libera en ${GuestView.formatClock(left)}` : "Disponible al actualizar";
        if (left > 0) {
          anyLeft = true;
        }
      }
      if (!anyLeft) {
        this._stopOccupancyTicker();
      }
    }, 1000);
  }

  _render() {
    clear(this._root);
    const isGuestActive = this._api.isGuest();
    const activeReserve = this._api.getReserva();

    // Controles del visitante (nombre opcional + duración de prueba)
    const visitorInput = h("input", {
      id: "guest-visitor-input",
      type: "text",
      class: "field-input",
      maxlength: 80,
      placeholder: "Tu nombre o alias (opcional)",
      value: this._visitorName,
      onInput: (event) => {
        this._visitorName = event.target.value;
      },
    });

    const durationGroup = h(
      "div",
      { class: "chip-group", role: "group", "aria-label": "Duración de reserva de invitado" },
      APP_CONFIG.GUEST_DURATIONS.map((sec) =>
        h("button", {
          type: "button",
          class: `btn btn-chip${this._durationSec === sec ? " is-active" : ""}`,
          text: `${Math.round(sec / 60)} min`,
          onClick: () => {
            this._durationSec = sec;
            this._render();
          },
        })
      )
    );

    const toolbar = h(
      "section",
      { class: "orchid-card mb-3" },
      h(
        "div",
        { class: "card-head" },
        h(
          "div",
          {},
          h("h2", { class: "card-title-orchid", text: "Galería de Exhibición IoT" }),
          h("p", {
            class: "card-sub-orchid",
            text: "Reserva temporalmente una unidad en exhibición para probar su mando interactivo y su gemelo 3D.",
          })
        ),
        h("button", {
          type: "button",
          class: "btn btn-soft btn-sm",
          text: "Actualizar galería",
          onClick: () => this.load(),
        })
      ),
      h(
        "div",
        { class: "guest-toolbar-grid" },
        h(
          "div",
          { class: "field" },
          h("label", { class: "field-label", for: "guest-visitor-input", text: "Identificador de visitante" }),
          visitorInput
        ),
        h(
          "div",
          { class: "field" },
          h("span", { class: "field-label", text: "Duración del turno de prueba" }),
          durationGroup
        )
      )
    );

    // Unidades en exhibición
    const unitsSection = h(
      "section",
      { class: "orchid-card mb-3" },
      h(
        "div",
        { class: "card-head" },
        h(
          "div",
          {},
          h("h3", { class: "card-title-orchid", text: "Unidades listas para probar" }),
          h("p", {
            class: "card-sub-orchid",
            text: "Solo una persona a la vez controla cada unidad en exhibición; al terminar se emite DETENER automáticamente.",
          })
        ),
        badge(`${this._units.length} en exhibición`, "violet")
      ),
      this._units.length === 0
        ? h("p", { class: "empty-note", text: "En este momento no hay unidades públicas en exhibición." })
        : h(
            "div",
            { class: "gallery-grid" },
            this._units.map((unit) => this._renderUnitCard(unit, isGuestActive, activeReserve))
          )
    );

    // Catálogo comercial de modelos
    const modelsSection = h(
      "section",
      { class: "orchid-card" },
      h(
        "div",
        { class: "card-head" },
        h(
          "div",
          {},
          h("h3", { class: "card-title-orchid", text: "Catálogo comercial de modelos" }),
          h("p", {
            class: "card-sub-orchid",
            text: "Especificaciones de hardware físico y capacidades habilitadas para demostración.",
          })
        ),
        badge(`${this._models.length} modelos`, "pink")
      ),
      this._models.length === 0
        ? h("p", { class: "empty-note", text: "Aún no hay modelos comerciales activos." })
        : h(
            "div",
            { class: "gallery-grid" },
            this._models.map((model) => this._renderModelCard(model))
          )
    );

    this._root.append(toolbar, unitsSection, modelsSection);
  }

  _renderUnitCard(unit, isGuestActive, activeReserve) {
    const isMyUnit = isGuestActive && Number(activeReserve?.vehiculo_id) === Number(unit.id);
    const available = Boolean(unit.disponible_ahora);

    let statusNode;
    if (isMyUnit) {
      statusNode = badge("Tu reserva activa", "ok");
    } else if (available) {
      statusNode = badge("Disponible ahora", "ok");
    } else {
      const left = Number(unit.segundos_ocupacion || 0);
      statusNode = h("span", {
        class: "badge-soft badge-soft--warn",
        dataset: unit.ocupado_hasta ? { busyUntil: unit.ocupado_hasta } : {},
        text: left > 0 ? `Ocupada · ${GuestView.formatClock(left)}` : "Ocupada temporalmente",
      });
    }

    const actionBtn = isMyUnit
      ? h("button", {
          type: "button",
          class: "btn btn-orchid w-100",
          text: "Ir al mando en vivo",
          onClick: () => this._onReserved?.(activeReserve, unit.nombre, true),
        })
      : h("button", {
          type: "button",
          class: "btn btn-orchid w-100",
          disabled: !available || (isGuestActive && !isMyUnit),
          text: available
            ? `Probar ${Math.round(this._durationSec / 60)} min`
            : "Unidad en uso",
          onClick: () => this._handleReserve(unit),
        });

    return h(
      "article",
      { class: "showcase-card" },
      h(
        "div",
        { class: "showcase-media" },
        h("img", {
          src: GuestView._pickIllustration(unit),
          alt: `Ilustración de ${unit.nombre}`,
          loading: "lazy",
        })
      ),
      h(
        "div",
        { class: "showcase-body" },
        h(
          "div",
          { class: "tile-top" },
          h("strong", { text: unit.nombre }),
          badge(unit.hw_en_linea ? "Hardware OK" : "Modo simulado", unit.hw_en_linea ? "ok" : "plain")
        ),
        h("div", { class: "tile-sub", text: unit.modelo || unit.clave_modelo || "Unidad IoT" }),
        unit.descripcion ? h("p", { class: "showcase-desc", text: unit.descripcion }) : null,
        h("div", { class: "showcase-status" }, statusNode),
        actionBtn
      )
    );
  }

  _renderModelCard(model) {
    const caps = Array.isArray(model.capacidades) ? model.capacidades : [];
    const guestCaps = caps.filter((c) => c.habilitado_invitado_base && c.activo !== false);
    return h(
      "article",
      { class: "showcase-card" },
      h(
        "div",
        { class: "showcase-media" },
        h("img", {
          src: GuestView._pickIllustration(model),
          alt: `Ilustración del modelo ${model.nombre_comercial}`,
          loading: "lazy",
        })
      ),
      h(
        "div",
        { class: "showcase-body" },
        h(
          "div",
          { class: "tile-top" },
          h("strong", { text: model.nombre_comercial }),
          badge(model.clave_modelo, "violet")
        ),
        model.descripcion ? h("p", { class: "showcase-desc", text: model.descripcion }) : null,
        h(
          "div",
          { class: "badge-row" },
          badge(`${caps.length} capacidades`, "plain"),
          badge(`${guestCaps.length} en prueba invitado`, "pink")
        )
      )
    );
  }

  async _handleReserve(unit) {
    try {
      const data = await this._api.reservar({
        vehiculoId: unit.id,
        duracionSeg: this._durationSec,
        visitante: this._visitorName.trim(),
      });
      this._ui.toast(`Reserva confirmada en ${unit.nombre}.`, "ok");
      this.startCountdown(data.reserva, unit.nombre);
      this._onReserved?.(data.reserva, unit.nombre, false);
    } catch (error) {
      const message =
        error.status === 409
          ? "Otra persona acaba de reservar esta unidad. Actualizamos la galería."
          : error.message;
      this._ui.toast(message, "warn");
      await this.load();
    }
  }

  // ------------------------------------------------------------------ temporizador de invitado
  startCountdown(reserva, unitName = "") {
    this.stopCountdown();
    if (!reserva) {
      return;
    }
    const parsed = Date.parse(reserva.expira_en);
    const fallbackMs = Date.now() + Number(reserva.segundos_restantes || reserva.duracion_seg || 60) * 1000;
    this._expiresAtMs = Number.isNaN(parsed) ? fallbackMs : parsed;
    this._ui.setGuestBanner(true, unitName || reserva.vehiculo_nombre || `Unidad #${reserva.vehiculo_id}`);

    const tick = () => {
      const left = Math.max(0, Math.ceil((this._expiresAtMs - Date.now()) / 1000));
      const level = left <= 15 ? "danger" : left <= 45 ? "warn" : "ok";
      this._ui.setGuestTimer(GuestView.formatClock(left), level);
      if (left <= 0) {
        this.stopCountdown();
        this._onExpired?.("El tiempo de tu reserva temporal finalizó. Se emitió DETENER por seguridad.");
      }
    };
    tick();
    this._tickTimer = window.setInterval(tick, 1000);
    this._syncTimer = window.setInterval(() => this.syncActiveReservation(), 20000);
  }

  async syncActiveReservation() {
    if (!this._api.isGuest()) {
      this.stopCountdown();
      return;
    }
    try {
      const data = await this._api.reservaActual();
      const reserva = data?.reserva ?? (data && data.id ? data : null);
      const activa =
        typeof data?.activa === "boolean"
          ? data.activa
          : Boolean(
              reserva &&
                String(reserva.estado || "").toUpperCase() === "ACTIVA" &&
                Number(reserva.segundos_restantes || 0) > 0
            );
      if (!activa || !reserva) {
        this.stopCountdown();
        this._onExpired?.("Tu reserva temporal ya no está activa.");
        return;
      }
      this._api.updateReserva(reserva);
      const parsed = Date.parse(reserva.expira_en);
      if (!Number.isNaN(parsed)) {
        this._expiresAtMs = parsed;
      }
      this._ui.setGuestBanner(true, reserva.vehiculo_nombre || `Unidad #${reserva.vehiculo_id}`);
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        this.stopCountdown();
        this._onExpired?.("La sesión de invitado expiró o fue cancelada.");
      }
    }
  }

  stopCountdown() {
    window.clearInterval(this._tickTimer);
    window.clearInterval(this._syncTimer);
    this._tickTimer = null;
    this._syncTimer = null;
    this._expiresAtMs = null;
    this._ui.setGuestBanner(false);
  }

  async finishReservation() {
    this.stopCountdown();
    try {
      await this._api.cerrarReserva();
      this._ui.toast("Reserva cerrada y paro DETENER enviado.", "info");
    } catch {
      this._api.clearSession();
    }
  }
}
