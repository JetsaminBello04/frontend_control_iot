import { APP_CONFIG } from "./config.js";

/**
 * Renderizado DOM seguro: todo dato remoto entra mediante nodos de texto / textContent.
 * Está prohibido construir HTML a partir de cadenas.
 */

export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) {
      continue;
    }
    if (key === "class") {
      node.className = String(value);
    } else if (key === "text") {
      node.textContent = String(value);
    } else if (key === "dataset") {
      Object.assign(node.dataset, value);
    } else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (value === true) {
      node.setAttribute(key, "");
    } else {
      node.setAttribute(key, String(value));
    }
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) {
      continue;
    }
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function clear(node) {
  node.replaceChildren();
}

export function badge(text, kind = "plain") {
  return h("span", { class: `badge-soft badge-soft--${kind}`, text });
}

export function formatTime(iso) {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) {
    return String(iso);
  }
  return date.toLocaleTimeString("es-MX", { hour12: false });
}

export function formatDateTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return String(iso ?? "—");
  }
  return date.toLocaleString("es-MX", { hour12: false });
}

export function stateKind(estado) {
  const value = String(estado || "").toUpperCase();
  if (["EXHIBICION", "ACTIVA", "ACTIVO", "EXITO", "ACEPTADO"].includes(value)) {
    return "ok";
  }
  if (["VENDIDO", "PRIVADA", "OPERADOR"].includes(value)) {
    return "violet";
  }
  if (["DISPONIBLE", "FABRICA", "ADMIN", "INVITADO"].includes(value)) {
    return "pink";
  }
  if (["DENEGADO", "REVOCADO", "CANCELADA", "EXPIRADA", "INACTIVO", "ERROR"].includes(value)) {
    return "warn";
  }
  return "plain";
}

/** Tabla responsiva: en móvil cada fila se convierte en tarjeta mediante `data-label`. */
export function buildTable({ columns, rows, empty = "Sin registros." }) {
  const wrap = h("div", { class: "table-wrap" });
  if (!rows || rows.length === 0) {
    wrap.append(h("p", { class: "empty-note", text: empty }));
    return wrap;
  }
  const head = h(
    "thead",
    {},
    h(
      "tr",
      {},
      columns.map((col) => h("th", { scope: "col", text: col.label }))
    )
  );
  const body = h(
    "tbody",
    {},
    rows.map((row) =>
      h(
        "tr",
        {},
        columns.map((col) => {
          const cell = h("td", { "data-label": col.label });
          const value = col.render ? col.render(row) : row[col.key];
          cell.append(value instanceof Node ? value : document.createTextNode(String(value ?? "—")));
          return cell;
        })
      )
    )
  );
  wrap.append(h("table", { class: "table-orchid" }, head, body));
  return wrap;
}

export function actionButton(label, onClick, kind = "soft") {
  return h("button", {
    type: "button",
    class: `btn btn-${kind} btn-sm`,
    text: label,
    onClick,
  });
}

/** Diálogo modal nativo (<dialog>) para formularios y confirmaciones. */
export class FormDialog {
  constructor(dialogElement) {
    this._dialog = dialogElement;
    this._form = dialogElement.querySelector("form");
    this._title = dialogElement.querySelector("[data-dialog-title]");
    this._note = dialogElement.querySelector("[data-dialog-note]");
    this._fields = dialogElement.querySelector("[data-dialog-fields]");
    this._submit = dialogElement.querySelector("[data-dialog-submit]");
    this._cancel = dialogElement.querySelector("[data-dialog-cancel]");
    this._resolver = null;
    this._config = null;

    this._form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!this._form.checkValidity()) {
        this._form.reportValidity();
        return;
      }
      this._finish(this._collect());
    });
    this._cancel.addEventListener("click", () => this._finish(null));
    this._dialog.addEventListener("close", () => this._finish(null));
    this._dialog.addEventListener("cancel", () => this._finish(null));
  }

  _finish(result) {
    const resolver = this._resolver;
    this._resolver = null;
    if (this._dialog.open) {
      this._dialog.close();
    }
    if (resolver) {
      resolver(result);
    }
  }

  _buildField(field) {
    const id = `dlg-${field.name}`;
    if (field.type === "checkbox") {
      return h(
        "label",
        { class: "field-check", for: id },
        h("input", { id, name: field.name, type: "checkbox", checked: Boolean(field.value) }),
        h("span", { text: field.label })
      );
    }
    let control;
    if (field.type === "select") {
      control = h(
        "select",
        { id, name: field.name, class: "field-input", required: Boolean(field.required) },
        (field.options || []).map((opt) =>
          h("option", {
            value: opt.value,
            text: opt.label,
            selected: String(opt.value) === String(field.value ?? ""),
          })
        )
      );
    } else if (field.type === "textarea") {
      control = h("textarea", {
        id,
        name: field.name,
        class: "field-input",
        rows: 3,
        maxlength: field.maxlength,
        required: Boolean(field.required),
        placeholder: field.placeholder,
        text: field.value ?? "",
      });
    } else {
      control = h("input", {
        id,
        name: field.name,
        class: "field-input",
        type: field.type || "text",
        value: field.value ?? "",
        min: field.min,
        max: field.max,
        minlength: field.minlength,
        maxlength: field.maxlength,
        required: Boolean(field.required),
        placeholder: field.placeholder,
        autocomplete: field.autocomplete || "off",
      });
    }
    return h(
      "div",
      { class: "field" },
      h("label", { class: "field-label", for: id, text: field.label }),
      control
    );
  }

  _collect() {
    const values = {};
    for (const field of this._config.fields) {
      const control = this._form.elements[field.name];
      if (!control) {
        continue;
      }
      if (field.type === "checkbox") {
        values[field.name] = control.checked;
      } else if (field.type === "number") {
        values[field.name] = control.value === "" ? null : Number(control.value);
      } else if (field.cast === "int") {
        values[field.name] = Number(control.value);
      } else if (field.cast === "intOrNull") {
        values[field.name] = control.value === "" ? null : Number(control.value);
      } else {
        values[field.name] = control.value.trim();
      }
    }
    return values;
  }

  open({ title, note = "", fields = [], submitLabel = "Guardar" }) {
    this._config = { title, fields };
    this._title.textContent = title;
    this._note.textContent = note;
    this._note.classList.toggle("d-none", !note);
    this._submit.textContent = submitLabel;
    this._fields.replaceChildren(...fields.map((field) => this._buildField(field)));
    return new Promise((resolve) => {
      this._resolver = resolve;
      this._dialog.showModal();
    });
  }

  async confirm({ title, message, confirmLabel = "Confirmar" }) {
    const result = await this.open({ title, note: message, fields: [], submitLabel: confirmLabel });
    return result !== null;
  }
}

/** Renderizador de la cáscara de la aplicación (header, navegación, mando, monitoreo). */
export class UIRenderer {
  constructor() {
    const $ = (id) => document.getElementById(id);
    this.$ = $;
    this._viewSections = Array.from(document.querySelectorAll("[data-view-section]"));
    this._navButtons = Array.from(document.querySelectorAll("[data-view][data-roles]"));
    this._unitViews = new Set(["mando", "secuencias", "monitoreo"]);
    this._pillLabels = { api: "API", rds: "RDS", wss: "WSS" };
  }

  // ---------------------------------------------------------------- telemetría de enlace
  setLink(kind, state, text) {
    const pill = this.$(`link-${kind}`);
    const label = this._pillLabels[kind];
    if (!pill) {
      return;
    }
    pill.dataset.state = state;
    this.$(`link-${kind}-text`).textContent = text;
    const detail = `${label}: ${text}`;
    pill.setAttribute("title", detail);
    pill.setAttribute("aria-label", detail);
  }

  setHardware(connected) {
    const pill = this.$("hw-pill");
    let state = "warn";
    let text = "Sin verificar";
    if (connected === true) {
      state = "ok";
      text = "En línea";
    } else if (connected === false) {
      text = "Desconectado";
    }
    pill.dataset.state = state;
    this.$("hw-text").textContent = text;
    const detail = `Hardware físico: ${text}`;
    pill.setAttribute("title", detail);
    pill.setAttribute("aria-label", detail);
  }

  // ---------------------------------------------------------------- sesión y navegación
  renderSession(usuario) {
    const chip = this.$("session-chip");
    const loggedIn = Boolean(usuario);
    const rol = String(usuario?.rol || "ANONIMO").toUpperCase();
    const labels = { ADMIN: "Admin", OPERADOR: "Operador", INVITADO: "Invitado" };
    const text = loggedIn ? `${labels[rol] || rol} · ${usuario.nombre}` : "Sin sesión";
    chip.dataset.state = loggedIn ? "ok" : "warn";
    this.$("session-text").textContent = text;
    chip.setAttribute("title", `Estado de sesión: ${text}`);
    chip.setAttribute("aria-label", `Estado de sesión: ${text}`);
    this.$("btn-login-nav").classList.toggle("d-none", loggedIn);
    this.$("btn-logout").classList.toggle("d-none", !loggedIn);
    this.renderNav(rol);
  }

  renderNav(rol) {
    const normalized = String(rol || "ANONIMO").toUpperCase();
    for (const button of this._navButtons) {
      const roles = button.dataset.roles.split(",").map((item) => item.trim().toUpperCase());
      button.classList.toggle("d-none", !roles.includes(normalized));
    }
  }

  isViewAllowed(view, rol) {
    const button = this._navButtons.find((item) => item.dataset.view === view);
    if (!button) {
      return false;
    }
    return button.dataset.roles
      .split(",")
      .map((item) => item.trim().toUpperCase())
      .includes(String(rol || "ANONIMO").toUpperCase());
  }

  switchView(view) {
    for (const section of this._viewSections) {
      section.classList.toggle("d-none", section.dataset.viewSection !== view);
    }
    for (const button of this._navButtons) {
      const active = button.dataset.view === view;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    }
    this.$("active-unit-bar").classList.toggle("d-none", !this._unitViews.has(view));
    window.scrollTo({ top: 0 });
  }

  setGemeloLink(href) {
    this.$("nav-gemelo").setAttribute("href", href);
  }

  setGuestBanner(visible, unitName = "") {
    this.$("guest-banner").classList.toggle("d-none", !visible);
    if (visible) {
      this.$("guest-banner-unit").textContent = unitName || "Unidad en exhibición";
    }
  }

  setGuestTimer(text, level = "ok") {
    const timer = this.$("guest-timer");
    timer.textContent = text;
    timer.dataset.level = level;
  }

  // ---------------------------------------------------------------- avisos
  toast(message, level = "info") {
    const stack = this.$("toast-stack");
    const node = h("div", { class: `toast-soft toast-soft--${level}`, role: "status", text: message });
    stack.append(node);
    window.setTimeout(() => node.remove(), 4200);
  }

  log(level, message) {
    const list = this.$("console-log");
    list.prepend(
      h(
        "div",
        { class: "console-line" },
        h("span", { class: "t", text: `[${formatTime()}]` }),
        h("span", { class: `lv-${level}`, text: String(message) })
      )
    );
    while (list.childElementCount > APP_CONFIG.MAX_CONSOLE_EVENTS) {
      list.lastElementChild.remove();
    }
  }

  clearLog() {
    clear(this.$("console-log"));
  }

  setMandoAlert(message) {
    const box = this.$("mando-alert");
    box.textContent = message || "";
    box.classList.toggle("d-none", !message);
  }

  setRoutineBanner(text) {
    const box = this.$("routine-banner");
    box.classList.toggle("d-none", !text);
    this.$("routine-banner-text").textContent = text || "";
  }

  // ---------------------------------------------------------------- unidad activa
  renderVehicleSelect(items, selectedId) {
    const select = this.$("vehicle-select");
    if (!items.length) {
      select.replaceChildren(h("option", { value: "", text: "Sin unidades disponibles" }));
      return;
    }
    select.replaceChildren(
      ...items.map((unit) =>
        h("option", {
          value: unit.id,
          text: `#${unit.id} · ${unit.nombre} (${unit.estado_comercial})`,
          selected: Number(unit.id) === Number(selectedId),
        })
      )
    );
  }

  renderVehicleMeta(unit) {
    this.$("vehicle-meta").textContent = unit
      ? `${unit.modelo || "Modelo IoT"} · ${unit.estado_comercial}`
      : "Selecciona una unidad";
  }

  setHero(name, sub, moving = false) {
    this.$("hero-text").textContent = name;
    this.$("hero-sub").textContent = sub;
    this.$("hero-chip").dataset.moving = moving ? "true" : "false";
  }

  // ---------------------------------------------------------------- gamepad unificado
  _findBase(catalog, code) {
    return catalog.find((item) => item.codigo_fisico === code && !item.duracion_ms) || null;
  }

  static isUsable(item) {
    return Boolean(item) && item.activo && item.capacidad_activa !== false && item.base_activa !== false;
  }

  renderGamepadCatalog(catalog, auxState) {
    const hasCatalog = Array.isArray(catalog) && catalog.length > 0;
    const isCodeUsable = (code) => (!hasCatalog ? true : UIRenderer.isUsable(this._findBase(catalog, code)));

    for (const btn of document.querySelectorAll("#mando-gamepad [data-aux-hold]")) {
      const code = Number(btn.dataset.auxHold);
      const usable = isCodeUsable(code);
      btn.disabled = !usable;
      btn.title = usable ? "" : "Comando no disponible para tu perfil o desactivado";
    }

    for (const btn of document.querySelectorAll("#mando-gamepad [data-aux-toggle]")) {
      const code = Number(btn.dataset.auxToggle);
      const usable = isCodeUsable(code);
      const on = Boolean(auxState?.get(code));
      btn.disabled = !usable;
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      btn.title = usable ? "" : "Auxiliar no disponible para tu perfil o desactivado";
    }

    for (const btn of document.querySelectorAll("#mando-gamepad [data-aux-action]")) {
      const code = Number(btn.dataset.auxAction);
      const usable = isCodeUsable(code);
      btn.disabled = !usable;
      btn.title = usable ? "" : "Acción no disponible para tu perfil o desactivado";
    }
  }

  setActiveDirection(code) {
    for (const btn of document.querySelectorAll("#mando-gamepad [data-aux-hold]")) {
      btn.classList.toggle("is-active", code !== null && Number(btn.dataset.auxHold) === code);
    }
    const track = this.$("joystick-track");
    if (track) {
      const isJoyCode = [1, 2, 3, 4, 7, 8].includes(code);
      track.classList.toggle("is-dragging", isJoyCode || Boolean(track.dataset.pointerDragging === "1"));
    }
  }

  _demoSvgIcon(kind) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "gp-icon gp-icon--demo");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2.1");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");

    const el = (tag, attrs) => {
      const node = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) {
        node.setAttribute(k, v);
      }
      return node;
    };

    if (kind === "routine") {
      svg.append(
        el("circle", { cx: "6", cy: "6", r: "2.8" }),
        el("circle", { cx: "18", cy: "18", r: "2.8" }),
        el("path", { d: "M8.2 7.8l7.6 8.4M18 6h-5M15 3l3 3-3 3" })
      );
    } else if (kind === "preset") {
      svg.append(
        el("circle", { cx: "12", cy: "13", r: "8" }),
        el("path", { d: "M12 9v4l2.5 2.5M9 3h6" })
      );
    } else {
      svg.append(el("polygon", { points: "7 4 20 12 7 20 7 4" }));
    }
    return svg;
  }

  _buildDemoCard({ key, kind, name, meta, active, disabled, title, onClick }) {
    const iconTone = kind === "routine" ? " gamepad-demo-card__icon--routine" : kind === "preset" ? " gamepad-demo-card__icon--preset" : "";
    return h(
      "button",
      {
        type: "button",
        class: `gamepad-demo-card${active ? " is-running" : ""}`,
        "data-demo-key": key,
        "aria-pressed": active ? "true" : "false",
        disabled: Boolean(disabled),
        title,
        onClick,
      },
      h("span", { class: `gamepad-demo-card__icon${iconTone}` }, this._demoSvgIcon(kind)),
      h(
        "span",
        { class: "gamepad-demo-card__body" },
        h("span", { class: "gamepad-demo-card__name", text: name }),
        h("span", { class: "gamepad-demo-card__meta", text: meta })
      ),
      h("span", { class: "gamepad-demo-card__dot", "aria-hidden": "true" })
    );
  }

  renderGamepadDemos({ catalog = [], rutinas = [], canRunRoutines = false, activeKey = null, onRunFactory, onRunRoutine, onRunPreset }) {
    const grid = this.$("mando-demos-grid");
    if (!grid) {
      return;
    }
    const nodes = [];
    const hasCatalog = Array.isArray(catalog) && catalog.length > 0;
    const factoryItem = this._findBase(catalog, 11);
    const factoryUsable = !hasCatalog || UIRenderer.isUsable(factoryItem);

    nodes.push(
      this._buildDemoCard({
        key: "factory-11",
        kind: "factory",
        name: "Demo Fábrica",
        meta: "Código 11 · Demostración rápida",
        active: activeKey === "factory-11",
        disabled: !factoryUsable,
        title: factoryUsable ? "Demo rápida de fábrica (código 11)" : "No disponible en el catálogo actual",
        onClick: () => onRunFactory?.(),
      })
    );

    for (const rutina of rutinas) {
      const key = `routine-${rutina.id}`;
      const allowed = canRunRoutines && rutina.activo !== false;
      const stepsCount = rutina.pasos?.length || 0;
      const totalSecs = rutina.duracion_total_ms ? `${(Number(rutina.duracion_total_ms) / 1000).toFixed(1)} s` : "";
      nodes.push(
        this._buildDemoCard({
          key,
          kind: "routine",
          name: rutina.nombre,
          meta: totalSecs ? `${stepsCount} pasos · ${totalSecs}` : `${stepsCount} pasos`,
          active: activeKey === key,
          disabled: !allowed,
          title: allowed ? `Ejecutar rutina (${stepsCount} pasos)` : "No disponible para tu rol",
          onClick: () => onRunRoutine?.(rutina),
        })
      );
    }

    const presets = (catalog || []).filter((item) => item.duracion_ms);
    for (const item of presets) {
      const key = `preset-${item.id}`;
      const usable = UIRenderer.isUsable(item);
      const secs = (Number(item.duracion_ms) / 1000).toFixed(item.duracion_ms % 1000 === 0 ? 0 : 1);
      nodes.push(
        this._buildDemoCard({
          key,
          kind: "preset",
          name: item.nombre,
          meta: `Pulso ${secs} s · Código ${item.codigo_fisico}`,
          active: activeKey === key,
          disabled: !usable,
          title: usable ? `${item.nombre} (${item.duracion_ms} ms)` : "Preset desactivado",
          onClick: () => onRunPreset?.(item),
        })
      );
    }

    grid.replaceChildren(...nodes);
    const countBadge = this.$("mando-demos-count");
    if (countBadge) {
      countBadge.textContent = `${nodes.length} ${nodes.length === 1 ? "disponible" : "disponibles"}`;
    }
  }

  setActiveDemoKey(activeKey) {
    for (const btn of document.querySelectorAll("#mando-demos-grid [data-demo-key]")) {
      const running = Boolean(activeKey && btn.dataset.demoKey === activeKey);
      btn.classList.toggle("is-running", running);
      btn.setAttribute("aria-pressed", running ? "true" : "false");
    }
  }

  // ---------------------------------------------------------------- telemetría
  setPipeline(stage, name, meta) {
    this.$(`pipe-${stage}-name`).textContent = name;
    this.$(`pipe-${stage}-meta`).textContent = meta;
  }

  renderHistory(items) {
    const host = this.$("history-table");
    host.replaceChildren(
      buildTable({
        empty: "No hay órdenes registradas todavía.",
        rows: items,
        columns: [
          { label: "ID", render: (row) => `#${row.id}` },
          {
            label: "Comando",
            render: (row) => `${row.nombre_comando || "Código"} (${row.codigo_fisico})`,
          },
          { label: "Origen", render: (row) => badge(row.origen, row.origen === "CV" ? "pink" : "violet") },
          { label: "Duración", render: (row) => (row.duracion_ms ? `${row.duracion_ms} ms` : "Continuo") },
          { label: "Estado", render: (row) => badge(row.estado, stateKind(row.estado)) },
          { label: "Hora", render: (row) => formatTime(row.creado_en) },
        ],
      })
    );
  }

  renderDiagnostics(apiDiag, wsDiag) {
    this.$("diag-rest").textContent = apiDiag.restUrl;
    this.$("diag-ws").textContent = wsDiag.wsUrl;
    this.$("diag-latency").textContent = apiDiag.lastLatencyMs === null ? "-- ms" : `${apiDiag.lastLatencyMs} ms`;
    this.$("diag-http").textContent = apiDiag.lastStatus;
    this.$("diag-reconnects").textContent = String(wsDiag.reconnects);
    this.$("diag-last-ws").textContent = wsDiag.lastEventSummary;
  }

  // ---------------------------------------------------------------- rutinas
  renderRutinas(items, { canRun, onRun }) {
    const host = this.$("seq-list");
    if (!items.length) {
      host.replaceChildren(h("p", { class: "empty-note", text: "No hay rutinas disponibles para esta unidad." }));
      return;
    }
    host.replaceChildren(
      ...items.map((rutina) =>
        h(
          "article",
          { class: "tile" },
          h(
            "div",
            { class: "tile-top" },
            h(
              "div",
              {},
              h("strong", { text: rutina.nombre }),
              h("div", {
                class: "tile-sub",
                text: `${rutina.pasos.length} pasos · ${(rutina.duracion_total_ms / 1000).toFixed(1)} s`,
              })
            ),
            badge(rutina.ambito, stateKind(rutina.ambito))
          ),
          h("p", {
            class: "tile-sub",
            text:
              rutina.pasos.map((p) => `${p.orden}. ${p.nombre_comando || p.codigo_fisico}`).join(" → ") ||
              "Sin pasos configurados",
          }),
          canRun && rutina.activo
            ? h("button", {
                type: "button",
                class: "btn btn-orchid btn-sm",
                text: "Ejecutar rutina",
                onClick: () => onRun(rutina),
              })
            : null
        )
      )
    );
  }

  renderTimeline({ title, status, steps = [], current = null }) {
    this.$("seq-timeline-title").textContent = title;
    this.$("seq-timeline-status").textContent = status;
    const list = this.$("seq-timeline");
    if (!steps.length) {
      list.replaceChildren(h("li", { class: "empty-note", text: "Selecciona y ejecuta una rutina para verla en vivo." }));
      return;
    }
    list.replaceChildren(
      ...steps.map((step) =>
        h(
          "li",
          { class: `timeline-step${current !== null && Number(step.orden) === Number(current) ? " is-current" : ""}` },
          h("span", { text: `Paso ${step.orden}: ${step.nombre_comando || step.codigo_fisico}` }),
          badge(`${step.duracion_ms} ms`, "plain")
        )
      )
    );
  }

  // ---------------------------------------------------------------- acceso
  setAuthMode(mode) {
    const login = mode === "login";
    this.$("form-login").classList.toggle("d-none", !login);
    this.$("form-register").classList.toggle("d-none", login);
    this.$("tab-login").setAttribute("aria-selected", login ? "true" : "false");
    this.$("tab-register").setAttribute("aria-selected", login ? "false" : "true");
  }

  setAuthError(formKey, message) {
    const box = this.$(`${formKey}-error`);
    box.textContent = message || "";
    box.classList.toggle("d-none", !message);
  }

  setGoogleVisible(visible) {
    this.$("google-wrap").classList.toggle("d-none", !visible);
  }
}
