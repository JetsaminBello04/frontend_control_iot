import { APP_CONFIG } from "./config.js";
import { SessionBridge } from "./session-bridge.js";
import { actionButton, badge, buildTable, clear, formatDateTime, h, stateKind } from "./ui.js";

/**
 * Panel completo de Administración (`ADMIN`) con 8 pestañas:
 * 1. Dashboard (KPIs, reservas activas con cancelación, pases de soporte y eventos recientes)
 * 2. Modelos y Capacidades físicas (protección de código 12 Detener)
 * 3. Unidades y Propietarios (filtro comercial, clonación de capacidades, historial y Operar / Gemelo 3D)
 * 4. Usuarios (`ADMIN`/`OPERADOR`, desactivar, cuenta sistema INVITADO protegida)
 * 5. Comandos de unidad (CRUD comandos base y presets, código 12 protegido)
 * 6. Rutinas (`FABRICA` editable, `PRIVADA` solo lectura)
 * 7. Pasos de rutina (`↑`/`↓` reordenamiento atómico, `duracion_ms`, `pausa_ms`)
 * 8. Auditoría (filtros por rol, resultado, recurso, acción + paginación de 25 en 25)
 */
export class AdminView {
  static TABS = [
    ["dashboard", "Dashboard"],
    ["modelos", "Modelos"],
    ["unidades", "Unidades"],
    ["usuarios", "Usuarios"],
    ["comandos", "Comandos"],
    ["rutinas", "Rutinas"],
    ["pasos", "Pasos"],
    ["auditoria", "Auditoría"],
  ];

  constructor({ api, ui, dialog, onOperate, onCatalogChanged, onRoutinesChanged }) {
    this._api = api;
    this._ui = ui;
    this._dialog = dialog;
    this._onOperate = onOperate;
    this._onCatalogChanged = onCatalogChanged;
    this._onRoutinesChanged = onRoutinesChanged;

    this._root = document.getElementById("admin-root");
    this._tab = "dashboard";
    this._selectedUnitId = null;
    this._selectedModelId = null;
    this._selectedRutinaId = null;
    this._unitFilter = "";

    this._dashboard = null;
    this._modelos = [];
    this._unidades = [];
    this._usuarios = [];
    this._comandos = [];
    this._rutinas = [];
    this._audit = { total: 0, limit: 25, offset: 0, items: [] };
    this._auditFilters = { rol_actor: "", resultado: "", recurso_tipo: "", accion: "" };
  }

  async load(tab = null, preferredUnitId = null) {
    if (!this._root) {
      return;
    }
    if (tab) {
      this._tab = tab;
    }
    if (preferredUnitId) {
      this._selectedUnitId = Number(preferredUnitId);
    }
    clear(this._root);
    this._root.append(h("p", { class: "empty-note", text: "Cargando panel administrativo..." }));
    try {
      await this._ensureBaseLists();
      await this._loadTabData();
      this._render();
    } catch (error) {
      clear(this._root);
      this._root.append(h("div", { class: "alert-soft alert-soft--warn", text: error.message }));
    }
  }

  async _ensureBaseLists() {
    const [modelsRes, unitsRes, usersRes] = await Promise.all([
      this._api.modelos(),
      this._api.vehiculos(),
      this._api.usuarios(),
    ]);
    this._modelos = modelsRes?.items || [];
    this._unidades = unitsRes?.items || [];
    this._usuarios = usersRes?.items || [];

    if (!this._modelos.some((m) => Number(m.id) === Number(this._selectedModelId))) {
      this._selectedModelId = this._modelos[0]?.id ?? null;
    }
    if (!this._unidades.some((u) => Number(u.id) === Number(this._selectedUnitId))) {
      this._selectedUnitId = this._unidades[0]?.id ?? null;
    }
  }

  async _loadTabData() {
    if (this._tab === "dashboard") {
      this._dashboard = await this._api.dashboard();
    } else if (["comandos", "rutinas", "pasos"].includes(this._tab) && this._selectedUnitId) {
      const [catRes, rutRes] = await Promise.all([
        this._api.catalogo(this._selectedUnitId),
        this._api.rutinas(this._selectedUnitId),
      ]);
      this._comandos = catRes?.items || [];
      this._rutinas = rutRes?.items || [];
      if (!this._rutinas.some((r) => Number(r.id) === Number(this._selectedRutinaId))) {
        const fabrica = this._rutinas.find((r) => r.ambito === "FABRICA");
        this._selectedRutinaId = fabrica?.id ?? this._rutinas[0]?.id ?? null;
      }
    } else if (this._tab === "auditoria") {
      this._audit = await this._api.auditoria({
        ...this._auditFilters,
        limit: this._audit.limit,
        offset: this._audit.offset,
      });
    }
  }

  _render() {
    clear(this._root);

    const unitSelector = h(
      "select",
      {
        id: "admin-unit-select",
        class: "field-input field-input--compact",
        "aria-label": "Unidad activa de administración",
        onChange: async (event) => {
          this._selectedUnitId = Number(event.target.value) || null;
          this._selectedRutinaId = null;
          await this._loadTabData();
          this._render();
        },
      },
      this._unidades.length
        ? this._unidades.map((u) =>
            h("option", {
              value: u.id,
              text: `#${u.id} · ${u.nombre} (${u.estado_comercial})`,
              selected: Number(u.id) === Number(this._selectedUnitId),
            })
          )
        : [h("option", { value: "", text: "Sin unidades" })]
    );

    const shell = h(
      "section",
      { class: "orchid-card" },
      h(
        "div",
        { class: "card-head" },
        h(
          "div",
          {},
          h("h2", { class: "card-title-orchid", text: "Centro de Administración IoT" }),
          h("p", {
            class: "card-sub-orchid mb-0",
            text: "Gobernanza integral de modelos, inventario, usuarios, comandos, rutinas de fábrica y auditoría.",
          })
        ),
        h(
          "div",
          { class: "admin-head-controls" },
          unitSelector,
          actionButton("Recargar", () => this.load(this._tab, this._selectedUnitId), "soft")
        )
      ),
      h(
        "div",
        { class: "subtabs-bar", role: "tablist", "aria-label": "Pestañas de administración" },
        AdminView.TABS.map(([key, label]) =>
          h("button", {
            type: "button",
            role: "tab",
            class: `btn btn-chip${this._tab === key ? " is-active" : ""}`,
            "aria-selected": this._tab === key ? "true" : "false",
            text: label,
            onClick: async () => {
              this._tab = key;
              await this._loadTabData();
              this._render();
            },
          })
        )
      ),
      this._renderTabContent()
    );

    this._root.append(shell);
  }

  _renderTabContent() {
    switch (this._tab) {
      case "modelos":
        return this._renderModelosTab();
      case "unidades":
        return this._renderUnidadesTab();
      case "usuarios":
        return this._renderUsuariosTab();
      case "comandos":
        return this._renderComandosTab();
      case "rutinas":
        return this._renderRutinasTab();
      case "pasos":
        return this._renderPasosTab();
      case "auditoria":
        return this._renderAuditoriaTab();
      default:
        return this._renderDashboardTab();
    }
  }

  // ------------------------------------------------------------------ 1. DASHBOARD
  _renderDashboardTab() {
    const d = this._dashboard || {};
    const mods = d.modelos || {};
    const veh = d.vehiculos_por_estado || {};
    const usr = d.usuarios_por_rol || {};
    const hwIds = d.hardware_conectado_ids || [];

    const kpiCard = (label, value, sub) =>
      h(
        "div",
        { class: "kpi-card" },
        h("span", { class: "kpi-label", text: label }),
        h("strong", { class: "kpi-value", text: String(value) }),
        h("span", { class: "kpi-sub", text: sub })
      );

    const totalVeh = Object.values(veh).reduce((acc, n) => acc + Number(n || 0), 0);
    const totalUsr = Object.values(usr).reduce((acc, n) => acc + Number(n || 0), 0);

    return h(
      "div",
      { class: "tab-panel-stack" },
      h(
        "div",
        { class: "kpi-grid" },
        kpiCard("Modelos", mods.total ?? this._modelos.length, `${mods.activos ?? 0} activos`),
        kpiCard(
          "Unidades",
          totalVeh,
          `Exh: ${veh.EXHIBICION || 0} · Vend: ${veh.VENDIDO || 0} · Disp: ${veh.DISPONIBLE || 0}`
        ),
        kpiCard("Usuarios", totalUsr, `Admin: ${usr.ADMIN || 0} · Oper: ${usr.OPERADOR || 0}`),
        kpiCard("Hardware conectado", hwIds.length, hwIds.length ? `IDs: ${hwIds.join(", ")}` : "Ninguno en línea"),
        kpiCard("Órdenes registradas", d.comandos_registrados ?? 0, "Historial acumulado en RDS")
      ),
      h("h4", { class: "sub-heading mt-3", text: "Reservas de invitado activas" }),
      buildTable({
        empty: "Sin reservas de invitado en curso.",
        rows: d.reservas_invitado_activas || [],
        columns: [
          { label: "Reserva", render: (r) => `#${r.id}` },
          { label: "Unidad", render: (r) => r.vehiculo_nombre || `#${r.vehiculo_id}` },
          { label: "Visitante", key: "identificador_visitante" },
          { label: "Restante", render: (r) => `${r.segundos_restantes ?? 0} s` },
          { label: "Expira", render: (r) => formatDateTime(r.expira_en) },
          {
            label: "Acción",
            render: (r) =>
              actionButton("Cancelar", async () => {
                try {
                  await this._api.cancelarReserva(r.id);
                  this._ui.toast("Reserva de invitado cancelada con DETENER.", "info");
                  await this.load("dashboard");
                } catch (error) {
                  this._ui.toast(error.message, "error");
                }
              }, "danger-soft"),
          },
        ],
      }),
      h("h4", { class: "sub-heading mt-3", text: "Pases de soporte vigentes" }),
      buildTable({
        empty: "Sin pases de soporte técnico activos.",
        rows: d.pases_soporte_activos || [],
        columns: [
          { label: "Pase", render: (p) => `#${p.id}` },
          { label: "Unidad", render: (p) => p.vehiculo_nombre || `#${p.vehiculo_id}` },
          { label: "Propietario", render: (p) => p.propietario_nombre || `#${p.propietario_id}` },
          { label: "Motivo", key: "motivo" },
          { label: "Expira", render: (p) => formatDateTime(p.expira_en) },
        ],
      }),
      h("h4", { class: "sub-heading mt-3", text: "Últimos 10 eventos de auditoría" }),
      buildTable({
        empty: "Sin eventos registrados.",
        rows: d.ultimos_eventos || [],
        columns: [
          { label: "Hora", render: (e) => formatDateTime(e.creado_en) },
          { label: "Rol", render: (e) => badge(e.rol_actor, stateKind(e.rol_actor)) },
          { label: "Acción", key: "accion" },
          { label: "Recurso", render: (e) => `${e.recurso_tipo}${e.recurso_id ? ` #${e.recurso_id}` : ""}` },
          { label: "Resultado", render: (e) => badge(e.resultado, stateKind(e.resultado)) },
        ],
      })
    );
  }

  // ------------------------------------------------------------------ 2. MODELOS Y CAPACIDADES
  _renderModelosTab() {
    const selected = this._modelos.find((m) => Number(m.id) === Number(this._selectedModelId)) || null;
    const caps = selected?.capacidades || [];

    return h(
      "div",
      { class: "tab-panel-stack" },
      h(
        "div",
        { class: "section-toolbar" },
        h("h4", { class: "sub-heading", text: "Modelos comerciales" }),
        actionButton("+ Nuevo modelo", () => this._createModelo(), "orchid")
      ),
      buildTable({
        empty: "No hay modelos comerciales registrados.",
        rows: this._modelos,
        columns: [
          { label: "Clave", render: (m) => badge(m.clave_modelo, "violet") },
          { label: "Nombre comercial", key: "nombre_comercial" },
          { label: "Capacidades", render: (m) => `${(m.capacidades || []).length}` },
          { label: "Estado", render: (m) => badge(m.activo ? "Activo" : "Inactivo", m.activo ? "ok" : "warn") },
          {
            label: "Acciones",
            render: (m) =>
              h(
                "div",
                { class: "btn-cluster" },
                actionButton("Capacidades", () => {
                  this._selectedModelId = m.id;
                  this._render();
                }, Number(m.id) === Number(this._selectedModelId) ? "orchid" : "soft"),
                actionButton("Editar", () => this._editModelo(m), "soft"),
                actionButton("Eliminar", () => this._deleteModelo(m), "danger-soft")
              ),
          },
        ],
      }),
      selected
        ? h(
            "div",
            { class: "subpanel-orchid mt-3" },
            h(
              "div",
              { class: "section-toolbar" },
              h("h4", { class: "sub-heading mb-0", text: `Capacidades físicas de «${selected.nombre_comercial}»` }),
              actionButton("+ Nueva capacidad", () => this._createCapacidad(selected), "orchid")
            ),
            buildTable({
              empty: "Sin capacidades configuradas.",
              rows: caps,
              columns: [
                { label: "Código", render: (c) => `${c.codigo_fisico}` },
                { label: "Nombre", key: "nombre_base" },
                { label: "Categoría", render: (c) => badge(c.categoria, stateKind(c.categoria)) },
                { label: "Invitado", render: (c) => badge(c.habilitado_invitado_base ? "Sí" : "No", c.habilitado_invitado_base ? "ok" : "plain") },
                { label: "Estado", render: (c) => badge(c.activo ? "Activa" : "Inactiva", c.activo ? "ok" : "warn") },
                {
                  label: "Acciones",
                  render: (c) => {
                    const isStop = Number(c.codigo_fisico) === APP_CONFIG.STOP_CODE;
                    return h(
                      "div",
                      { class: "btn-cluster" },
                      actionButton("Editar", () => this._editCapacidad(c), "soft"),
                      isStop
                        ? badge("Protegido", "pink")
                        : actionButton("Eliminar", () => this._deleteCapacidad(c), "danger-soft")
                    );
                  },
                },
              ],
            })
          )
        : null
    );
  }

  async _createModelo() {
    const values = await this._dialog.open({
      title: "Nuevo modelo comercial",
      submitLabel: "Crear modelo",
      fields: [
        { name: "clave_modelo", label: "Clave única", required: true, maxlength: 40, placeholder: "Ej. ORQ-ROVER-10" },
        { name: "nombre_comercial", label: "Nombre comercial", required: true, maxlength: 120 },
        { name: "descripcion", label: "Descripción", type: "textarea", maxlength: 255 },
        {
          name: "url_ilustracion",
          label: "Ilustración SVG",
          type: "select",
          value: "./assets/modelo-orquidea-grua.svg",
          options: [
            { value: "./assets/modelo-orquidea-grua.svg", label: "Orquídea Grúa (SVG)" },
            { value: "./assets/modelo-lavanda-rover.svg", label: "Lavanda Rover (SVG)" },
          ],
        },
        { name: "activo", label: "Modelo activo", type: "checkbox", value: true },
      ],
    });
    if (!values) {
      return;
    }
    try {
      const created = await this._api.crearModelo(values);
      this._selectedModelId = created?.id ?? this._selectedModelId;
      this._ui.toast("Modelo comercial creado.", "ok");
      await this.load("modelos");
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _editModelo(model) {
    const values = await this._dialog.open({
      title: `Editar modelo · ${model.clave_modelo}`,
      submitLabel: "Guardar",
      fields: [
        { name: "clave_modelo", label: "Clave", required: true, maxlength: 40, value: model.clave_modelo },
        { name: "nombre_comercial", label: "Nombre comercial", required: true, maxlength: 120, value: model.nombre_comercial },
        { name: "descripcion", label: "Descripción", type: "textarea", maxlength: 255, value: model.descripcion || "" },
        {
          name: "url_ilustracion",
          label: "Ilustración SVG",
          type: "select",
          value: model.url_ilustracion || "./assets/modelo-orquidea-grua.svg",
          options: [
            { value: "./assets/modelo-orquidea-grua.svg", label: "Orquídea Grúa (SVG)" },
            { value: "./assets/modelo-lavanda-rover.svg", label: "Lavanda Rover (SVG)" },
          ],
        },
        { name: "activo", label: "Modelo activo", type: "checkbox", value: Boolean(model.activo) },
      ],
    });
    if (!values) {
      return;
    }
    try {
      await this._api.actualizarModelo(model.id, values);
      this._ui.toast("Modelo actualizado.", "ok");
      await this.load("modelos");
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _deleteModelo(model) {
    const ok = await this._dialog.confirm({
      title: "Eliminar o desactivar modelo",
      message: `¿Confirmas eliminar «${model.nombre_comercial}»? Si tiene unidades asociadas se desactivará de forma segura.`,
      confirmLabel: "Continuar",
    });
    if (!ok) {
      return;
    }
    try {
      await this._api.eliminarModelo(model.id);
      this._ui.toast("Modelo procesado.", "info");
      await this.load("modelos");
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _createCapacidad(model) {
    const values = await this._dialog.open({
      title: `Nueva capacidad · ${model.clave_modelo}`,
      submitLabel: "Crear",
      fields: [
        { name: "codigo_fisico", label: "Código físico (1–99)", type: "number", required: true, min: 1, max: 99, value: 15 },
        { name: "nombre_base", label: "Nombre base", required: true, maxlength: 80 },
        { name: "descripcion", label: "Descripción", maxlength: 255 },
        {
          name: "categoria",
          label: "Categoría",
          type: "select",
          value: "AUXILIAR",
          options: [
            { value: "DESPLAZAMIENTO", label: "DESPLAZAMIENTO" },
            { value: "MECANISMO", label: "MECANISMO" },
            { value: "AUXILIAR", label: "AUXILIAR" },
            { value: "EMERGENCIA", label: "EMERGENCIA" },
          ],
        },
        { name: "admite_pulso", label: "Admite pulso temporizado", type: "checkbox", value: true },
        { name: "habilitado_invitado_base", label: "Permitir a invitados por defecto", type: "checkbox", value: false },
        { name: "activo", label: "Activa", type: "checkbox", value: true },
      ],
    });
    if (!values) {
      return;
    }
    try {
      await this._api.crearCapacidad(model.id, values);
      this._ui.toast("Capacidad agregada al modelo.", "ok");
      await this.load("modelos");
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _editCapacidad(cap) {
    const isStop = Number(cap.codigo_fisico) === APP_CONFIG.STOP_CODE;
    const values = await this._dialog.open({
      title: `Editar capacidad #${cap.codigo_fisico}`,
      note: isStop ? "El código 12 (Detener) es obligatorio y no puede desactivarse." : "",
      submitLabel: "Guardar",
      fields: [
        { name: "codigo_fisico", label: "Código físico", type: "number", required: true, min: 1, max: 99, value: cap.codigo_fisico },
        { name: "nombre_base", label: "Nombre", required: true, maxlength: 80, value: cap.nombre_base },
        { name: "descripcion", label: "Descripción", maxlength: 255, value: cap.descripcion || "" },
        {
          name: "categoria",
          label: "Categoría",
          type: "select",
          value: cap.categoria,
          options: [
            { value: "DESPLAZAMIENTO", label: "DESPLAZAMIENTO" },
            { value: "MECANISMO", label: "MECANISMO" },
            { value: "AUXILIAR", label: "AUXILIAR" },
            { value: "EMERGENCIA", label: "EMERGENCIA" },
          ],
        },
        { name: "admite_pulso", label: "Admite pulso", type: "checkbox", value: Boolean(cap.admite_pulso) },
        { name: "habilitado_invitado_base", label: "Habilitado a invitados", type: "checkbox", value: Boolean(cap.habilitado_invitado_base) },
        { name: "activo", label: "Activa", type: "checkbox", value: isStop ? true : Boolean(cap.activo) },
      ],
    });
    if (!values) {
      return;
    }
    try {
      await this._api.actualizarCapacidad(cap.id, values);
      this._ui.toast("Capacidad actualizada.", "ok");
      await this.load("modelos");
      this._onCatalogChanged?.(this._selectedUnitId);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _deleteCapacidad(cap) {
    const ok = await this._dialog.confirm({
      title: "Eliminar capacidad",
      message: `¿Eliminar la capacidad «${cap.nombre_base}» (#${cap.codigo_fisico})?`,
      confirmLabel: "Eliminar",
    });
    if (!ok) {
      return;
    }
    try {
      await this._api.eliminarCapacidad(cap.id);
      this._ui.toast("Capacidad eliminada.", "info");
      await this.load("modelos");
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  // ------------------------------------------------------------------ 3. UNIDADES Y PROPIETARIOS
  _renderUnidadesTab() {
    const filtered = this._unitFilter
      ? this._unidades.filter((u) => u.estado_comercial === this._unitFilter)
      : this._unidades;

    return h(
      "div",
      { class: "tab-panel-stack" },
      h(
        "div",
        { class: "section-toolbar" },
        h(
          "div",
          { class: "chip-group", role: "group", "aria-label": "Filtrar unidades por estado comercial" },
          [
            ["", "Todas"],
            ["DISPONIBLE", "Disponible"],
            ["EXHIBICION", "Exhibición"],
            ["VENDIDO", "Vendido"],
            ["INACTIVO", "Inactivo"],
          ].map(([value, label]) =>
            h("button", {
              type: "button",
              class: `btn btn-chip${this._unitFilter === value ? " is-active" : ""}`,
              text: label,
              onClick: () => {
                this._unitFilter = value;
                this._render();
              },
            })
          )
        ),
        actionButton("+ Nueva unidad", () => this._createUnidad(), "orchid")
      ),
      buildTable({
        empty: "Sin unidades que coincidan con el filtro.",
        rows: filtered,
        columns: [
          { label: "ID", render: (u) => `#${u.id}` },
          { label: "Unidad", render: (u) => `${u.nombre} (${u.modelo || "IoT"})` },
          { label: "Estado", render: (u) => badge(u.estado_comercial, stateKind(u.estado_comercial)) },
          { label: "Propietario", render: (u) => u.propietario_nombre || "Sin asignar" },
          {
            label: "Enlaces",
            render: (u) =>
              h(
                "div",
                { class: "badge-row" },
                badge(u.hw_en_linea ? "HW ON" : "HW OFF", u.hw_en_linea ? "ok" : "plain"),
                u.soporte_activo ? badge("Soporte activo", "pink") : null
              ),
          },
          {
            label: "Acciones",
            render: (u) => {
              const blocked = u.estado_comercial === "VENDIDO" && !u.soporte_activo;
              return h(
                "div",
                { class: "btn-cluster" },
                h("button", {
                  type: "button",
                  class: "btn btn-orchid btn-sm",
                  disabled: blocked,
                  title: blocked ? "Unidad vendida: requiere pase de soporte activo del propietario" : "Abrir mando en vivo",
                  text: blocked ? "Sin soporte" : "Operar",
                  onClick: () => this._onOperate?.(u.id, "mando"),
                }),
                h("a", {
                  class: "btn btn-soft btn-sm",
                  href: SessionBridge.buildGemeloUrl(u.id),
                  text: "3D",
                }),
                actionButton("Propietario", () => this._assignOwner(u), "soft"),
                actionButton("Historial", () => this._showOwnerHistory(u), "soft"),
                actionButton("Editar", () => this._editUnidad(u), "soft"),
                actionButton("Baja", () => this._deleteUnidad(u), "danger-soft")
              );
            },
          },
        ],
      })
    );
  }

  async _createUnidad() {
    const operadores = this._usuarios.filter((u) => u.rol === "OPERADOR" && u.activo);
    const values = await this._dialog.open({
      title: "Registrar nueva unidad IoT",
      note: "Al crear la unidad se clonan automáticamente las capacidades físicas del modelo seleccionado.",
      submitLabel: "Crear unidad",
      fields: [
        { name: "nombre", label: "Nombre de la unidad", required: true, maxlength: 120, placeholder: "Ej. Orquídea Alpha 02" },
        {
          name: "modelo_id",
          label: "Modelo comercial",
          type: "select",
          cast: "int",
          required: true,
          value: this._modelos[0]?.id ?? 1,
          options: this._modelos.map((m) => ({ value: m.id, label: `${m.clave_modelo} · ${m.nombre_comercial}` })),
        },
        { name: "numero_serie", label: "Número de serie", maxlength: 64, placeholder: "ORQ-2026-002" },
        { name: "controlador_hw", label: "Controlador HW", maxlength: 60, value: "ESP32-WROOM" },
        {
          name: "estado_comercial",
          label: "Estado comercial",
          type: "select",
          value: "DISPONIBLE",
          options: [
            { value: "DISPONIBLE", label: "DISPONIBLE" },
            { value: "EXHIBICION", label: "EXHIBICION" },
            { value: "VENDIDO", label: "VENDIDO" },
            { value: "INACTIVO", label: "INACTIVO" },
          ],
        },
        {
          name: "propietario_id",
          label: "Propietario inicial (opcional)",
          type: "select",
          cast: "intOrNull",
          value: "",
          options: [{ value: "", label: "Sin propietario" }, ...operadores.map((o) => ({ value: o.id, label: `${o.nombre} (${o.email})` }))],
        },
        { name: "descripcion", label: "Descripción", type: "textarea", maxlength: 255 },
      ],
    });
    if (!values) {
      return;
    }
    try {
      const created = await this._api.crearVehiculo(values);
      this._selectedUnitId = created?.id ?? this._selectedUnitId;
      this._ui.toast("Unidad creada y catálogo clonado.", "ok");
      await this.load("unidades");
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _editUnidad(u) {
    const values = await this._dialog.open({
      title: `Editar unidad #${u.id}`,
      submitLabel: "Guardar",
      fields: [
        { name: "nombre", label: "Nombre", required: true, maxlength: 120, value: u.nombre },
        { name: "numero_serie", label: "Número de serie", maxlength: 64, value: u.numero_serie || "" },
        { name: "controlador_hw", label: "Controlador HW", maxlength: 60, value: u.controlador_hw || "ESP32" },
        {
          name: "estado_comercial",
          label: "Estado comercial",
          type: "select",
          value: u.estado_comercial,
          options: [
            { value: "DISPONIBLE", label: "DISPONIBLE" },
            { value: "EXHIBICION", label: "EXHIBICION" },
            { value: "VENDIDO", label: "VENDIDO" },
            { value: "INACTIVO", label: "INACTIVO" },
          ],
        },
        { name: "descripcion", label: "Descripción", type: "textarea", maxlength: 255, value: u.descripcion || "" },
        { name: "activo", label: "Unidad activa", type: "checkbox", value: Boolean(u.activo) },
      ],
    });
    if (!values) {
      return;
    }
    try {
      await this._api.actualizarVehiculo(u.id, values);
      this._ui.toast("Unidad actualizada.", "ok");
      await this.load("unidades");
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _assignOwner(u) {
    const operadores = this._usuarios.filter((user) => user.rol === "OPERADOR" && user.activo);
    const values = await this._dialog.open({
      title: `Asignar propietario · ${u.nombre}`,
      note: "Al asignar un operador, los pases de soporte previos se revocan automáticamente y se registra trazabilidad.",
      submitLabel: "Guardar asignación",
      fields: [
        {
          name: "propietario_id",
          label: "Propietario",
          type: "select",
          cast: "intOrNull",
          value: u.propietario_id ?? "",
          options: [
            { value: "", label: "Sin propietario (inventario)" },
            ...operadores.map((o) => ({ value: o.id, label: `${o.nombre} (${o.email})` })),
          ],
        },
        {
          name: "nuevo_estado_comercial",
          label: "Estado comercial resultante",
          type: "select",
          value: u.propietario_id ? u.estado_comercial : "VENDIDO",
          options: [
            { value: "VENDIDO", label: "VENDIDO" },
            { value: "EXHIBICION", label: "EXHIBICION" },
            { value: "DISPONIBLE", label: "DISPONIBLE" },
          ],
        },
        { name: "motivo", label: "Motivo", required: true, maxlength: 255, value: "Asignación administrativa" },
      ],
    });
    if (!values) {
      return;
    }
    try {
      await this._api.asignarPropietario(u.id, values);
      this._ui.toast("Propietario actualizado.", "ok");
      await this.load("unidades");
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _showOwnerHistory(u) {
    try {
      const res = await this._api.historialPropietarios(u.id);
      const rows = res?.items || [];
      const summary = rows.length
        ? rows
            .map(
              (r) =>
                `${formatDateTime(r.asignado_en)} · ${r.propietario_anterior_nombre || "Inventario"} → ${r.propietario_nuevo_nombre || "Inventario"} (${r.motivo})`
            )
            .join("\n")
        : "Sin movimientos de propiedad registrados.";
      await this._dialog.open({
        title: `Trazabilidad de propietarios · ${u.nombre}`,
        note: summary,
        fields: [],
        submitLabel: "Cerrar",
      });
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _deleteUnidad(u) {
    const ok = await this._dialog.confirm({
      title: "Dar de baja unidad",
      message: `¿Confirmas dar de baja o eliminar «${u.nombre}»? Si tiene historial se desactivará de forma lógica.`,
      confirmLabel: "Confirmar",
    });
    if (!ok) {
      return;
    }
    try {
      await this._api.eliminarVehiculo(u.id);
      this._ui.toast("Unidad actualizada.", "info");
      await this.load("unidades");
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  // ------------------------------------------------------------------ 4. USUARIOS
  _renderUsuariosTab() {
    return h(
      "div",
      { class: "tab-panel-stack" },
      h(
        "div",
        { class: "section-toolbar" },
        h("h4", { class: "sub-heading", text: "Cuentas de usuario y roles" }),
        actionButton("+ Nuevo usuario", () => this._createUsuario(), "orchid")
      ),
      buildTable({
        empty: "Sin usuarios registrados.",
        rows: this._usuarios,
        columns: [
          { label: "ID", render: (u) => `#${u.id}` },
          { label: "Nombre", key: "nombre" },
          { label: "Correo", key: "email" },
          { label: "Rol", render: (u) => badge(u.rol, stateKind(u.rol)) },
          { label: "Estado", render: (u) => badge(u.activo ? "Activo" : "Inactivo", u.activo ? "ok" : "warn") },
          {
            label: "Acciones",
            render: (u) => {
              if (u.rol === "INVITADO") {
                return badge("Cuenta de sistema protegida", "pink");
              }
              return h(
                "div",
                { class: "btn-cluster" },
                actionButton("Editar", () => this._editUsuario(u), "soft"),
                u.activo ? actionButton("Desactivar", () => this._deactivateUsuario(u), "danger-soft") : null
              );
            },
          },
        ],
      })
    );
  }

  async _createUsuario() {
    const values = await this._dialog.open({
      title: "Crear cuenta de usuario",
      submitLabel: "Crear cuenta",
      fields: [
        { name: "nombre", label: "Nombre completo", required: true, maxlength: 120 },
        { name: "email", label: "Correo electrónico", type: "email", required: true, maxlength: 150 },
        { name: "password", label: "Contraseña inicial (mín. 8)", type: "password", required: true, minlength: 8, maxlength: 72 },
        {
          name: "rol",
          label: "Rol",
          type: "select",
          value: "OPERADOR",
          options: [
            { value: "OPERADOR", label: "OPERADOR (Propietario)" },
            { value: "ADMIN", label: "ADMIN (Administrador)" },
          ],
        },
        { name: "activo", label: "Cuenta activa", type: "checkbox", value: true },
      ],
    });
    if (!values) {
      return;
    }
    try {
      await this._api.crearUsuario(values);
      this._ui.toast("Cuenta creada correctamente.", "ok");
      await this.load("usuarios");
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _editUsuario(u) {
    const values = await this._dialog.open({
      title: `Editar usuario · ${u.email}`,
      note: "Dejar contraseña vacía mantiene la actual. Cambiar rol o contraseña invalida tokens previos.",
      submitLabel: "Guardar",
      fields: [
        { name: "nombre", label: "Nombre", required: true, maxlength: 120, value: u.nombre },
        {
          name: "rol",
          label: "Rol",
          type: "select",
          value: u.rol,
          options: [
            { value: "OPERADOR", label: "OPERADOR" },
            { value: "ADMIN", label: "ADMIN" },
          ],
        },
        { name: "password", label: "Nueva contraseña (opcional)", type: "password", minlength: 8, maxlength: 72 },
        { name: "activo", label: "Activo", type: "checkbox", value: Boolean(u.activo) },
      ],
    });
    if (!values) {
      return;
    }
    const payload = { nombre: values.nombre, rol: values.rol, activo: values.activo };
    if (values.password) {
      payload.password = values.password;
    }
    try {
      await this._api.actualizarUsuario(u.id, payload);
      this._ui.toast("Usuario actualizado.", "ok");
      await this.load("usuarios");
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _deactivateUsuario(u) {
    const ok = await this._dialog.confirm({
      title: "Desactivar cuenta",
      message: `¿Desactivar la cuenta «${u.email}» e invalidar sus sesiones activas?`,
      confirmLabel: "Desactivar",
    });
    if (!ok) {
      return;
    }
    try {
      await this._api.desactivarUsuario(u.id);
      this._ui.toast("Cuenta desactivada.", "info");
      await this.load("usuarios");
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  // ------------------------------------------------------------------ 5. COMANDOS DE UNIDAD
  _renderComandosTab() {
    return h(
      "div",
      { class: "tab-panel-stack" },
      h(
        "div",
        { class: "section-toolbar" },
        h("h4", { class: "sub-heading", text: `Catálogo de comandos · Unidad #${this._selectedUnitId || "—"}` }),
        actionButton("+ Nuevo comando / preset", () => this._createComando(), "orchid")
      ),
      buildTable({
        empty: "Selecciona una unidad con comandos.",
        rows: this._comandos,
        columns: [
          { label: "Lógico / Físico", render: (c) => `${c.codigo_logico} → ${c.codigo_fisico}` },
          { label: "Nombre", key: "nombre" },
          { label: "Categoría", render: (c) => badge(c.categoria, stateKind(c.categoria)) },
          { label: "Tipo", render: (c) => (c.duracion_ms ? `${c.duracion_ms} ms` : "Continuo") },
          { label: "Invitado", render: (c) => badge(c.permitido_invitado ? "Sí" : "No", c.permitido_invitado ? "ok" : "plain") },
          { label: "Estado", render: (c) => badge(c.activo ? "Activo" : "Inactivo", c.activo ? "ok" : "warn") },
          {
            label: "Acciones",
            render: (c) => {
              const isStop = c.protegido || Number(c.codigo_fisico) === APP_CONFIG.STOP_CODE;
              return h(
                "div",
                { class: "btn-cluster" },
                actionButton("Editar", () => this._editComando(c), "soft"),
                isStop ? badge("Protegido", "pink") : actionButton("Eliminar", () => this._deleteComando(c), "danger-soft")
              );
            },
          },
        ],
      })
    );
  }

  async _createComando() {
    if (!this._selectedUnitId) {
      return;
    }
    const values = await this._dialog.open({
      title: `Nuevo comando · Unidad #${this._selectedUnitId}`,
      note: "Deja duración vacía para comando base continuo o indica 100–10000 ms para preset temporizado.",
      submitLabel: "Crear",
      fields: [
        { name: "nombre", label: "Nombre", required: true, maxlength: 80 },
        { name: "codigo_fisico", label: "Código físico (1–99)", type: "number", required: true, min: 1, max: 99, value: 1 },
        {
          name: "categoria",
          label: "Categoría",
          type: "select",
          value: "DESPLAZAMIENTO",
          options: [
            { value: "DESPLAZAMIENTO", label: "DESPLAZAMIENTO" },
            { value: "MECANISMO", label: "MECANISMO" },
            { value: "AUXILIAR", label: "AUXILIAR" },
          ],
        },
        { name: "duracion_ms", label: "Duración (ms, opcional)", type: "number", min: 100, max: 10000 },
        { name: "descripcion", label: "Descripción", maxlength: 255 },
        { name: "permitido_invitado", label: "Permitir a invitados", type: "checkbox", value: false },
      ],
    });
    if (!values) {
      return;
    }
    try {
      await this._api.crearComando(this._selectedUnitId, values);
      this._ui.toast("Comando agregado al catálogo.", "ok");
      await this.load("comandos");
      this._onCatalogChanged?.(this._selectedUnitId);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _editComando(cmd) {
    const isStop = cmd.protegido || Number(cmd.codigo_fisico) === APP_CONFIG.STOP_CODE;
    const values = await this._dialog.open({
      title: `Editar comando · ${cmd.nombre}`,
      note: isStop ? "DETENER (12) está protegido y siempre permanece activo." : "",
      submitLabel: "Guardar",
      fields: [
        { name: "nombre", label: "Nombre", required: true, maxlength: 80, value: cmd.nombre },
        { name: "duracion_ms", label: "Duración (ms, 0 = continuo)", type: "number", min: 0, max: 10000, value: cmd.duracion_ms || 0 },
        { name: "descripcion", label: "Descripción", maxlength: 255, value: cmd.descripcion || "" },
        { name: "permitido_invitado", label: "Permitir a invitados", type: "checkbox", value: Boolean(cmd.permitido_invitado) },
        { name: "activo", label: "Activo", type: "checkbox", value: isStop ? true : Boolean(cmd.activo) },
      ],
    });
    if (!values) {
      return;
    }
    try {
      await this._api.actualizarComando(cmd.id, values);
      this._ui.toast("Comando actualizado.", "ok");
      await this.load("comandos");
      this._onCatalogChanged?.(this._selectedUnitId);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _deleteComando(cmd) {
    const ok = await this._dialog.confirm({
      title: "Eliminar comando",
      message: `¿Eliminar «${cmd.nombre}» de la unidad?`,
      confirmLabel: "Eliminar",
    });
    if (!ok) {
      return;
    }
    try {
      await this._api.eliminarComando(cmd.id);
      this._ui.toast("Comando eliminado.", "info");
      await this.load("comandos");
      this._onCatalogChanged?.(this._selectedUnitId);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  // ------------------------------------------------------------------ 6. RUTINAS
  _renderRutinasTab() {
    return h(
      "div",
      { class: "tab-panel-stack" },
      h(
        "div",
        { class: "section-toolbar" },
        h("h4", { class: "sub-heading", text: `Rutinas de la unidad #${this._selectedUnitId || "—"}` }),
        actionButton("+ Nueva rutina de fábrica", () => this._createRutina(), "orchid")
      ),
      buildTable({
        empty: "Sin rutinas registradas para esta unidad.",
        rows: this._rutinas,
        columns: [
          { label: "Nombre", key: "nombre" },
          { label: "Ámbito", render: (r) => badge(r.ambito, stateKind(r.ambito)) },
          { label: "Pasos", render: (r) => `${r.pasos?.length || 0}` },
          { label: "Duración", render: (r) => `${((r.duracion_total_ms || 0) / 1000).toFixed(1)} s` },
          { label: "Estado", render: (r) => badge(r.activo ? "Activa" : "Inactiva", r.activo ? "ok" : "warn") },
          {
            label: "Acciones",
            render: (r) =>
              h(
                "div",
                { class: "btn-cluster" },
                actionButton("Editar pasos", () => {
                  this._selectedRutinaId = r.id;
                  this._tab = "pasos";
                  this._render();
                }, "soft"),
                r.ambito === "FABRICA"
                  ? actionButton("Editar", () => this._editRutina(r), "soft")
                  : badge("Privada (solo lectura)", "plain"),
                r.ambito === "FABRICA"
                  ? actionButton("Eliminar", () => this._deleteRutina(r), "danger-soft")
                  : null
              ),
          },
        ],
      })
    );
  }

  async _createRutina() {
    if (!this._selectedUnitId) {
      return;
    }
    const values = await this._dialog.open({
      title: "Nueva rutina de fábrica",
      submitLabel: "Crear rutina",
      fields: [
        { name: "nombre", label: "Nombre", required: true, maxlength: 100 },
        { name: "descripcion", label: "Descripción", type: "textarea", maxlength: 255 },
      ],
    });
    if (!values) {
      return;
    }
    try {
      const created = await this._api.crearRutina(this._selectedUnitId, {
        ...values,
        ambito: "FABRICA",
        pasos: [],
      });
      this._selectedRutinaId = created?.id ?? this._selectedRutinaId;
      this._ui.toast("Rutina de fábrica creada.", "ok");
      await this.load("rutinas");
      this._onRoutinesChanged?.(this._selectedUnitId);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _editRutina(rutina) {
    const values = await this._dialog.open({
      title: `Editar rutina · ${rutina.nombre}`,
      submitLabel: "Guardar",
      fields: [
        { name: "nombre", label: "Nombre", required: true, maxlength: 100, value: rutina.nombre },
        { name: "descripcion", label: "Descripción", type: "textarea", maxlength: 255, value: rutina.descripcion || "" },
        { name: "activo", label: "Activa", type: "checkbox", value: Boolean(rutina.activo) },
      ],
    });
    if (!values) {
      return;
    }
    try {
      await this._api.actualizarRutina(rutina.id, values);
      this._ui.toast("Rutina actualizada.", "ok");
      await this.load("rutinas");
      this._onRoutinesChanged?.(this._selectedUnitId);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _deleteRutina(rutina) {
    const ok = await this._dialog.confirm({
      title: "Eliminar rutina de fábrica",
      message: `¿Eliminar «${rutina.nombre}»?`,
      confirmLabel: "Eliminar",
    });
    if (!ok) {
      return;
    }
    try {
      await this._api.eliminarRutina(rutina.id);
      this._ui.toast("Rutina eliminada.", "info");
      await this.load("rutinas");
      this._onRoutinesChanged?.(this._selectedUnitId);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  // ------------------------------------------------------------------ 7. PASOS DE RUTINA
  _renderPasosTab() {
    const selected = this._rutinas.find((r) => Number(r.id) === Number(this._selectedRutinaId)) || null;
    const editable = selected?.ambito === "FABRICA";
    const pasos = [...(selected?.pasos || [])].sort((a, b) => a.orden - b.orden);

    const rutinaSelect = h(
      "select",
      {
        class: "field-input field-input--compact",
        "aria-label": "Seleccionar rutina",
        onChange: (event) => {
          this._selectedRutinaId = Number(event.target.value) || null;
          this._render();
        },
      },
      this._rutinas.length
        ? this._rutinas.map((r) =>
            h("option", {
              value: r.id,
              text: `${r.nombre} (${r.ambito})`,
              selected: Number(r.id) === Number(this._selectedRutinaId),
            })
          )
        : [h("option", { value: "", text: "Sin rutinas disponibles" })]
    );

    return h(
      "div",
      { class: "tab-panel-stack" },
      h(
        "div",
        { class: "section-toolbar" },
        rutinaSelect,
        editable ? actionButton("+ Agregar paso", () => this._addPaso(selected), "orchid") : badge("Solo lectura", "plain")
      ),
      buildTable({
        empty: "Sin pasos configurados para la rutina seleccionada.",
        rows: pasos,
        columns: [
          { label: "Orden", render: (p) => `#${p.orden}` },
          { label: "Comando", render: (p) => `${p.nombre_comando || "Cmd"} (${p.codigo_fisico ?? p.comando_id})` },
          { label: "Duración", render: (p) => `${p.duracion_ms} ms` },
          { label: "Pausa", render: (p) => `${p.pausa_ms} ms` },
          {
            label: "Acciones",
            render: (p) => {
              if (!editable) {
                return badge("Privada", "plain");
              }
              const idx = pasos.findIndex((item) => item.id === p.id);
              return h(
                "div",
                { class: "btn-cluster" },
                idx > 0 ? actionButton("↑", () => this._movePaso(selected, pasos, idx, idx - 1), "soft") : null,
                idx < pasos.length - 1 ? actionButton("↓", () => this._movePaso(selected, pasos, idx, idx + 1), "soft") : null,
                actionButton("Editar", () => this._editPaso(p), "soft"),
                actionButton("Eliminar", () => this._deletePaso(p), "danger-soft")
              );
            },
          },
        ],
      })
    );
  }

  async _addPaso(rutina) {
    const usable = this._comandos.filter((c) => c.activo);
    const nextOrder = (rutina.pasos?.length || 0) + 1;
    const values = await this._dialog.open({
      title: `Nuevo paso #${nextOrder} · ${rutina.nombre}`,
      submitLabel: "Agregar",
      fields: [
        {
          name: "comando_id",
          label: "Comando",
          type: "select",
          cast: "int",
          required: true,
          value: usable[0]?.id,
          options: usable.map((c) => ({ value: c.id, label: `${c.codigo_fisico} · ${c.nombre}` })),
        },
        { name: "duracion_ms", label: "Duración (ms)", type: "number", required: true, min: 100, max: 10000, value: 1000 },
        { name: "pausa_ms", label: "Pausa posterior (ms)", type: "number", required: true, min: 0, max: 10000, value: 300 },
      ],
    });
    if (!values) {
      return;
    }
    try {
      await this._api.agregarPaso(rutina.id, { ...values, orden: nextOrder });
      this._ui.toast("Paso agregado.", "ok");
      await this.load("pasos");
      this._onRoutinesChanged?.(this._selectedUnitId);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _editPaso(paso) {
    const usable = this._comandos.filter((c) => c.activo);
    const values = await this._dialog.open({
      title: `Editar paso #${paso.orden}`,
      submitLabel: "Guardar",
      fields: [
        {
          name: "comando_id",
          label: "Comando",
          type: "select",
          cast: "int",
          required: true,
          value: paso.comando_id,
          options: usable.map((c) => ({ value: c.id, label: `${c.codigo_fisico} · ${c.nombre}` })),
        },
        { name: "duracion_ms", label: "Duración (ms)", type: "number", required: true, min: 100, max: 10000, value: paso.duracion_ms },
        { name: "pausa_ms", label: "Pausa posterior (ms)", type: "number", required: true, min: 0, max: 10000, value: paso.pausa_ms },
      ],
    });
    if (!values) {
      return;
    }
    try {
      await this._api.actualizarPaso(paso.id, { ...values, orden: paso.orden });
      this._ui.toast("Paso actualizado.", "ok");
      await this.load("pasos");
      this._onRoutinesChanged?.(this._selectedUnitId);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _deletePaso(paso) {
    try {
      await this._api.eliminarPaso(paso.id);
      this._ui.toast("Paso eliminado.", "info");
      await this.load("pasos");
      this._onRoutinesChanged?.(this._selectedUnitId);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _movePaso(rutina, pasos, fromIndex, toIndex) {
    const order = pasos.map((p) => p.id);
    const [moved] = order.splice(fromIndex, 1);
    order.splice(toIndex, 0, moved);
    try {
      await this._api.reordenarPasos(rutina.id, order);
      await this.load("pasos");
      this._onRoutinesChanged?.(this._selectedUnitId);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  // ------------------------------------------------------------------ 8. AUDITORÍA PAGINADA
  _renderAuditoriaTab() {
    const { total, limit, offset, items } = this._audit;
    const roleSelect = h(
      "select",
      {
        class: "field-input field-input--compact",
        "aria-label": "Filtrar por rol",
        onChange: (e) => {
          this._auditFilters.rol_actor = e.target.value;
        },
      },
      ["", "ADMIN", "OPERADOR", "INVITADO", "SISTEMA"].map((val) =>
        h("option", { value: val, text: val || "Todos los roles", selected: this._auditFilters.rol_actor === val })
      )
    );
    const resSelect = h(
      "select",
      {
        class: "field-input field-input--compact",
        "aria-label": "Filtrar por resultado",
        onChange: (e) => {
          this._auditFilters.resultado = e.target.value;
        },
      },
      ["", "EXITO", "DENEGADO", "ERROR"].map((val) =>
        h("option", { value: val, text: val || "Todos los resultados", selected: this._auditFilters.resultado === val })
      )
    );
    const recInput = h("input", {
      type: "text",
      class: "field-input field-input--compact",
      placeholder: "Recurso (ej. COMANDO)",
      value: this._auditFilters.recurso_tipo,
      onInput: (e) => {
        this._auditFilters.recurso_tipo = e.target.value.trim().toUpperCase();
      },
    });
    const actInput = h("input", {
      type: "text",
      class: "field-input field-input--compact",
      placeholder: "Acción (ej. LOGIN)",
      value: this._auditFilters.accion,
      onInput: (e) => {
        this._auditFilters.accion = e.target.value.trim().toUpperCase();
      },
    });

    const pageInfo = total
      ? `Mostrando ${offset + 1}–${Math.min(offset + limit, total)} de ${total}`
      : "0 eventos";

    return h(
      "div",
      { class: "tab-panel-stack" },
      h(
        "div",
        { class: "audit-filter-grid" },
        roleSelect,
        resSelect,
        recInput,
        actInput,
        actionButton("Filtrar", async () => {
          this._audit.offset = 0;
          await this.load("auditoria");
        }, "orchid")
      ),
      buildTable({
        empty: "Sin registros de auditoría para estos filtros.",
        rows: items || [],
        columns: [
          { label: "ID", render: (e) => `#${e.id}` },
          { label: "Fecha", render: (e) => formatDateTime(e.creado_en) },
          { label: "Rol", render: (e) => badge(e.rol_actor, stateKind(e.rol_actor)) },
          { label: "Acción", key: "accion" },
          { label: "Recurso", render: (e) => `${e.recurso_tipo}${e.recurso_id ? ` #${e.recurso_id}` : ""}` },
          { label: "Resultado", render: (e) => badge(e.resultado, stateKind(e.resultado)) },
        ],
      }),
      h(
        "div",
        { class: "section-toolbar mt-2" },
        h("span", { class: "tile-sub", text: pageInfo }),
        h(
          "div",
          { class: "btn-cluster" },
          h("button", {
            type: "button",
            class: "btn btn-soft btn-sm",
            disabled: offset <= 0,
            text: "Anterior",
            onClick: async () => {
              this._audit.offset = Math.max(0, offset - limit);
              await this.load("auditoria");
            },
          }),
          h("button", {
            type: "button",
            class: "btn btn-soft btn-sm",
            disabled: offset + limit >= total,
            text: "Siguiente",
            onClick: async () => {
              this._audit.offset = offset + limit;
              await this.load("auditoria");
            },
          })
        )
      )
    );
  }
}
