import { APP_CONFIG } from "./config.js";
import { SessionBridge } from "./session-bridge.js";
import { actionButton, badge, buildTable, clear, formatDateTime, h, stateKind } from "./ui.js";

/**
 * Espacio de trabajo del Propietario (`OPERADOR`) — Vista «Mis Vehículos».
 * - Lista las unidades propias, alterna `VENDIDO ↔ EXHIBICION` y brinda accesos rápidos
 *   al Mando 2D, Gemelo 3D y Monitoreo.
 * - Subpestañas por unidad:
 *   1) Comandos & Presets temporizados (CRUD).
 *   2) Rutinas privadas (CRUD + editor visual de pasos con `duracion_ms`, `pausa_ms` y reordenar `↑`/`↓`).
 *   3) Soporte técnico temporal al ADMIN (chips 15/30/60/120 min, bloqueo cuando está en EXHIBICION, revocación).
 */
export class OwnerView {
  constructor({ api, ui, dialog, onOperate, onCatalogChanged, onRoutinesChanged }) {
    this._api = api;
    this._ui = ui;
    this._dialog = dialog;
    this._onOperate = onOperate;
    this._onCatalogChanged = onCatalogChanged;
    this._onRoutinesChanged = onRoutinesChanged;

    this._root = document.getElementById("owner-root");
    this._units = [];
    this._selectedUnitId = null;
    this._tab = "comandos";
    this._catalog = [];
    this._rutinas = [];
    this._selectedRutinaId = null;
    this._pases = [];
    this._supportMinutes = 30;
  }

  async load(preferredUnitId = null) {
    if (!this._root) {
      return;
    }
    clear(this._root);
    this._root.append(h("p", { class: "empty-note", text: "Cargando tus unidades..." }));
    try {
      const res = await this._api.vehiculos();
      this._units = res?.items || [];
      if (preferredUnitId && this._units.some((u) => Number(u.id) === Number(preferredUnitId))) {
        this._selectedUnitId = Number(preferredUnitId);
      } else if (!this._units.some((u) => Number(u.id) === Number(this._selectedUnitId))) {
        this._selectedUnitId = this._units[0]?.id ?? null;
      }
      if (this._selectedUnitId) {
        await this._loadWorkspaceData();
      }
      this._render();
    } catch (error) {
      clear(this._root);
      this._root.append(h("div", { class: "alert-soft alert-soft--warn", text: error.message }));
    }
  }

  _currentUnit() {
    return this._units.find((u) => Number(u.id) === Number(this._selectedUnitId)) || null;
  }

  async _loadWorkspaceData() {
    const id = this._selectedUnitId;
    if (!id) {
      return;
    }
    const [catRes, rutRes, supRes] = await Promise.all([
      this._api.catalogo(id),
      this._api.rutinas(id),
      this._api.soporte(id),
    ]);
    this._catalog = catRes?.items || [];
    this._rutinas = rutRes?.items || [];
    this._pases = supRes?.items || [];
    if (!this._rutinas.some((r) => Number(r.id) === Number(this._selectedRutinaId))) {
      const firstPriv = this._rutinas.find((r) => r.ambito === "PRIVADA");
      this._selectedRutinaId = firstPriv?.id ?? this._rutinas[0]?.id ?? null;
    }
  }

  _render() {
    clear(this._root);
    const header = h(
      "section",
      { class: "orchid-card mb-3" },
      h(
        "div",
        { class: "card-head" },
        h(
          "div",
          {},
          h("h2", { class: "card-title-orchid", text: "Mis Vehículos IoT" }),
          h("p", {
            class: "card-sub-orchid",
            text: "Administra presets temporizados, rutinas privadas, exhibición pública y pases temporales de soporte.",
          })
        ),
        actionButton("Actualizar", () => this.load(this._selectedUnitId), "soft")
      ),
      this._units.length === 0
        ? h("p", {
            class: "empty-note",
            text: "Todavía no tienes unidades asignadas. Solicita a un administrador que asigne tu vehículo.",
          })
        : h(
            "div",
            { class: "owner-units-grid" },
            this._units.map((unit) => this._renderUnitPill(unit))
          )
    );

    this._root.append(header);

    const unit = this._currentUnit();
    if (!unit) {
      return;
    }

    const isExhibicion = unit.estado_comercial === "EXHIBICION";
    const workspace = h(
      "section",
      { class: "orchid-card" },
      h(
        "div",
        { class: "card-head" },
        h(
          "div",
          {},
          h(
            "div",
            { class: "badge-row mb-1" },
            h("h3", { class: "card-title-orchid mb-0", text: `#${unit.id} · ${unit.nombre}` }),
            badge(unit.estado_comercial, stateKind(unit.estado_comercial)),
            badge(unit.hw_en_linea ? "Hardware en línea" : "Hardware offline", unit.hw_en_linea ? "ok" : "plain")
          ),
          h("p", {
            class: "card-sub-orchid mb-0",
            text: `${unit.modelo || "Modelo IoT"} · Serie: ${unit.numero_serie || "N/A"} · Controlador: ${unit.controlador_hw || "ESP32"}`,
          })
        ),
        h(
          "div",
          { class: "btn-cluster" },
          actionButton("Mando 2D", () => this._onOperate?.(unit.id, "mando"), "orchid"),
          h("a", {
            class: "btn btn-soft btn-sm",
            href: SessionBridge.buildGemeloUrl(unit.id),
            text: "Gemelo 3D",
          }),
          actionButton("Monitoreo", () => this._onOperate?.(unit.id, "monitoreo"), "soft"),
          actionButton(
            isExhibicion ? "Volver a VENDIDO" : "Poner en EXHIBICION",
            () => this._toggleExhibicion(unit),
            isExhibicion ? "soft" : "pink"
          )
        )
      ),
      h(
        "div",
        { class: "subtabs-bar", role: "tablist", "aria-label": "Gestión de la unidad" },
        [
          ["comandos", "Comandos y Presets"],
          ["rutinas", "Rutinas Privadas"],
          ["soporte", "Soporte al Admin"],
        ].map(([key, label]) =>
          h("button", {
            type: "button",
            role: "tab",
            class: `btn btn-chip${this._tab === key ? " is-active" : ""}`,
            "aria-selected": this._tab === key ? "true" : "false",
            text: label,
            onClick: () => {
              this._tab = key;
              this._render();
            },
          })
        )
      ),
      this._renderTabBody(unit)
    );

    this._root.append(workspace);
  }

  _renderUnitPill(unit) {
    const selected = Number(unit.id) === Number(this._selectedUnitId);
    return h(
      "button",
      {
        type: "button",
        class: `unit-select-card${selected ? " is-selected" : ""}`,
        onClick: async () => {
          this._selectedUnitId = unit.id;
          await this._loadWorkspaceData();
          this._render();
        },
      },
      h(
        "div",
        { class: "tile-top" },
        h("strong", { text: unit.nombre }),
        badge(unit.estado_comercial, stateKind(unit.estado_comercial))
      ),
      h("span", { class: "tile-sub", text: unit.modelo || unit.clave_modelo || "Unidad IoT" })
    );
  }

  async _toggleExhibicion(unit) {
    const habilitar = unit.estado_comercial !== "EXHIBICION";
    const ok = await this._dialog.confirm({
      title: habilitar ? "Habilitar modo exhibición" : "Retirar de exhibición",
      message: habilitar
        ? "Tu unidad aparecerá en la galería pública y los visitantes podrán reservarla temporalmente con comandos seguros."
        : "La unidad volverá a estado privado VENDIDO y cualquier reserva de invitado activa será cancelada con DETENER.",
      confirmLabel: habilitar ? "Habilitar exhibición" : "Volver a privado",
    });
    if (!ok) {
      return;
    }
    try {
      await this._api.modoExhibicion(unit.id, habilitar, habilitar ? "Exhibición desde panel propietario" : "Retiro a modo privado");
      this._ui.toast(
        habilitar ? "Unidad publicada en exhibición." : "Unidad devuelta a modo privado VENDIDO.",
        "ok"
      );
      await this.load(unit.id);
      this._onCatalogChanged?.(unit.id);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  _renderTabBody(unit) {
    if (this._tab === "rutinas") {
      return this._renderRutinasTab(unit);
    }
    if (this._tab === "soporte") {
      return this._renderSoporteTab(unit);
    }
    return this._renderComandosTab(unit);
  }

  // ------------------------------------------------------------------ tab 1: comandos y presets
  _renderComandosTab(unit) {
    const bases = this._catalog.filter((c) => !c.duracion_ms);
    const presets = this._catalog.filter((c) => Boolean(c.duracion_ms));

    return h(
      "div",
      { class: "tab-panel-stack" },
      h(
        "div",
        { class: "section-toolbar" },
        h("h4", { class: "sub-heading", text: "Presets temporizados propios" }),
        actionButton("+ Nuevo preset", () => this._createPreset(unit, bases), "orchid")
      ),
      buildTable({
        empty: "Aún no creaste presets temporizados para esta unidad.",
        rows: presets,
        columns: [
          { label: "Nombre", key: "nombre" },
          { label: "Código físico", render: (r) => `#${r.codigo_fisico}` },
          { label: "Duración", render: (r) => `${r.duracion_ms} ms` },
          { label: "Invitado", render: (r) => badge(r.permitido_invitado ? "Permitido" : "Privado", r.permitido_invitado ? "ok" : "plain") },
          { label: "Estado", render: (r) => badge(r.activo ? "Activo" : "Inactivo", r.activo ? "ok" : "warn") },
          {
            label: "Acciones",
            render: (r) =>
              h(
                "div",
                { class: "btn-cluster" },
                actionButton("Probar", () => this._runCommand(unit.id, r), "soft"),
                actionButton("Editar", () => this._editPreset(unit, r, bases), "soft"),
                actionButton("Eliminar", () => this._deletePreset(unit, r), "danger-soft")
              ),
          },
        ],
      }),
      h("h4", { class: "sub-heading mt-3", text: "Comandos base de la unidad (solo lectura)" }),
      buildTable({
        empty: "Sin comandos base configurados.",
        rows: bases,
        columns: [
          { label: "Código", render: (r) => `${r.codigo_fisico}` },
          { label: "Nombre", key: "nombre" },
          { label: "Categoría", render: (r) => badge(r.categoria, stateKind(r.categoria)) },
          { label: "Estado", render: (r) => badge(r.activo ? "Activo" : "Inactivo", r.activo ? "ok" : "warn") },
          {
            label: "Probar",
            render: (r) => actionButton("Enviar", () => this._runCommand(unit.id, r), "soft"),
          },
        ],
      })
    );
  }

  async _runCommand(unitId, cmd) {
    try {
      await this._api.ejecutar(unitId, {
        comando_id: cmd.id,
        origen: "WEB",
        duracion_ms: cmd.duracion_ms || undefined,
      });
      this._ui.toast(`Comando «${cmd.nombre}» enviado.`, "ok");
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _createPreset(unit, bases) {
    const allowedBases = bases.filter((b) => b.codigo_fisico !== APP_CONFIG.STOP_CODE && b.activo);
    const values = await this._dialog.open({
      title: "Nuevo preset temporizado",
      note: "Crea un movimiento con duración fija entre 100 ms y 10 000 ms.",
      submitLabel: "Crear preset",
      fields: [
        { name: "nombre", label: "Nombre del preset", required: true, maxlength: 80, placeholder: "Ej. Avance suave 1.5 s" },
        {
          name: "codigo_fisico",
          label: "Acción física base",
          type: "select",
          cast: "int",
          required: true,
          value: allowedBases[0]?.codigo_fisico ?? 1,
          options: allowedBases.map((b) => ({ value: b.codigo_fisico, label: `${b.codigo_fisico} · ${b.nombre}` })),
        },
        { name: "duracion_ms", label: "Duración (ms)", type: "number", required: true, min: 100, max: 10000, value: 1200 },
        { name: "descripcion", label: "Descripción", maxlength: 255, placeholder: "Opcional" },
        { name: "permitido_invitado", label: "Permitir uso en modo exhibición (invitado)", type: "checkbox", value: false },
      ],
    });
    if (!values) {
      return;
    }
    const base = bases.find((b) => Number(b.codigo_fisico) === Number(values.codigo_fisico));
    try {
      await this._api.crearComando(unit.id, {
        nombre: values.nombre,
        codigo_fisico: values.codigo_fisico,
        categoria: base?.categoria || "DESPLAZAMIENTO",
        duracion_ms: values.duracion_ms,
        descripcion: values.descripcion || "",
        permitido_invitado: Boolean(values.permitido_invitado),
      });
      this._ui.toast("Preset temporizado creado.", "ok");
      await this._loadWorkspaceData();
      this._render();
      this._onCatalogChanged?.(unit.id);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _editPreset(unit, preset, bases) {
    const allowedBases = bases.filter((b) => b.codigo_fisico !== APP_CONFIG.STOP_CODE);
    const values = await this._dialog.open({
      title: `Editar preset · ${preset.nombre}`,
      submitLabel: "Guardar cambios",
      fields: [
        { name: "nombre", label: "Nombre", required: true, maxlength: 80, value: preset.nombre },
        {
          name: "codigo_fisico",
          label: "Acción física base",
          type: "select",
          cast: "int",
          required: true,
          value: preset.codigo_fisico,
          options: allowedBases.map((b) => ({ value: b.codigo_fisico, label: `${b.codigo_fisico} · ${b.nombre}` })),
        },
        { name: "duracion_ms", label: "Duración (ms)", type: "number", required: true, min: 100, max: 10000, value: preset.duracion_ms },
        { name: "descripcion", label: "Descripción", maxlength: 255, value: preset.descripcion || "" },
        { name: "permitido_invitado", label: "Permitir en exhibición", type: "checkbox", value: Boolean(preset.permitido_invitado) },
        { name: "activo", label: "Preset activo", type: "checkbox", value: Boolean(preset.activo) },
      ],
    });
    if (!values) {
      return;
    }
    try {
      await this._api.actualizarComando(preset.id, values);
      this._ui.toast("Preset actualizado.", "ok");
      await this._loadWorkspaceData();
      this._render();
      this._onCatalogChanged?.(unit.id);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _deletePreset(unit, preset) {
    const ok = await this._dialog.confirm({
      title: "Eliminar preset",
      message: `¿Seguro que deseas eliminar «${preset.nombre}»?`,
      confirmLabel: "Eliminar",
    });
    if (!ok) {
      return;
    }
    try {
      await this._api.eliminarComando(preset.id);
      this._ui.toast("Preset eliminado.", "info");
      await this._loadWorkspaceData();
      this._render();
      this._onCatalogChanged?.(unit.id);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  // ------------------------------------------------------------------ tab 2: rutinas privadas
  _renderRutinasTab(unit) {
    const selected = this._rutinas.find((r) => Number(r.id) === Number(this._selectedRutinaId)) || null;
    const isPrivate = selected?.ambito === "PRIVADA";

    return h(
      "div",
      { class: "tab-panel-stack" },
      h(
        "div",
        { class: "section-toolbar" },
        h("h4", { class: "sub-heading", text: "Rutinas autónomas de la unidad" }),
        h(
          "div",
          { class: "btn-cluster" },
          actionButton("+ Nueva rutina privada", () => this._createRutina(unit), "orchid"),
          actionButton("Detener rutina activa", () => this._cancelRutina(unit.id), "danger-soft")
        )
      ),
      buildTable({
        empty: "Sin rutinas registradas todavía.",
        rows: this._rutinas,
        columns: [
          { label: "Rutina", key: "nombre" },
          { label: "Ámbito", render: (r) => badge(r.ambito, stateKind(r.ambito)) },
          { label: "Pasos", render: (r) => `${r.pasos?.length || 0}` },
          { label: "Duración", render: (r) => `${((r.duracion_total_ms || 0) / 1000).toFixed(1)} s` },
          {
            label: "Acciones",
            render: (r) =>
              h(
                "div",
                { class: "btn-cluster" },
                actionButton("Pasos", () => {
                  this._selectedRutinaId = r.id;
                  this._render();
                }, Number(r.id) === Number(this._selectedRutinaId) ? "orchid" : "soft"),
                actionButton("Ejecutar", () => this._runRutina(unit.id, r), "soft"),
                r.ambito === "PRIVADA" ? actionButton("Editar", () => this._editRutina(unit, r), "soft") : null,
                r.ambito === "PRIVADA" ? actionButton("Eliminar", () => this._deleteRutina(unit, r), "danger-soft") : null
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
              h(
                "div",
                {},
                h("h4", { class: "sub-heading mb-0", text: `Pasos de «${selected.nombre}»` }),
                h("span", {
                  class: "tile-sub",
                  text: isPrivate
                    ? "Ordena, edita duraciones o agrega nuevos pasos."
                    : "Rutina de fábrica (solo lectura para propietario).",
                })
              ),
              isPrivate ? actionButton("+ Agregar paso", () => this._addPaso(unit, selected), "orchid") : null
            ),
            this._renderPasosTable(unit, selected, isPrivate)
          )
        : null
    );
  }

  _renderPasosTable(unit, rutina, editable) {
    const pasos = [...(rutina.pasos || [])].sort((a, b) => a.orden - b.orden);
    return buildTable({
      empty: "Esta rutina aún no tiene pasos.",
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
              return badge("Fábrica", "plain");
            }
            const idx = pasos.findIndex((item) => item.id === p.id);
            return h(
              "div",
              { class: "btn-cluster" },
              idx > 0 ? actionButton("↑", () => this._movePaso(unit, rutina, pasos, idx, idx - 1), "soft") : null,
              idx < pasos.length - 1 ? actionButton("↓", () => this._movePaso(unit, rutina, pasos, idx, idx + 1), "soft") : null,
              actionButton("Editar", () => this._editPaso(unit, p), "soft"),
              actionButton("Quitar", () => this._deletePaso(unit, p), "danger-soft")
            );
          },
        },
      ],
    });
  }

  async _createRutina(unit) {
    const values = await this._dialog.open({
      title: "Nueva rutina privada",
      submitLabel: "Crear rutina",
      fields: [
        { name: "nombre", label: "Nombre de la rutina", required: true, maxlength: 100, placeholder: "Ej. Recorrido de inspección" },
        { name: "descripcion", label: "Descripción", type: "textarea", maxlength: 255, placeholder: "Opcional" },
      ],
    });
    if (!values) {
      return;
    }
    try {
      const created = await this._api.crearRutina(unit.id, {
        nombre: values.nombre,
        descripcion: values.descripcion || "",
        ambito: "PRIVADA",
        pasos: [],
      });
      this._selectedRutinaId = created?.id ?? null;
      this._ui.toast("Rutina privada creada.", "ok");
      await this._loadWorkspaceData();
      this._render();
      this._onRoutinesChanged?.(unit.id);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _editRutina(unit, rutina) {
    const values = await this._dialog.open({
      title: `Editar rutina · ${rutina.nombre}`,
      submitLabel: "Guardar",
      fields: [
        { name: "nombre", label: "Nombre", required: true, maxlength: 100, value: rutina.nombre },
        { name: "descripcion", label: "Descripción", type: "textarea", maxlength: 255, value: rutina.descripcion || "" },
        { name: "activo", label: "Rutina activa", type: "checkbox", value: Boolean(rutina.activo) },
      ],
    });
    if (!values) {
      return;
    }
    try {
      await this._api.actualizarRutina(rutina.id, values);
      this._ui.toast("Rutina actualizada.", "ok");
      await this._loadWorkspaceData();
      this._render();
      this._onRoutinesChanged?.(unit.id);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _deleteRutina(unit, rutina) {
    const ok = await this._dialog.confirm({
      title: "Eliminar rutina privada",
      message: `¿Eliminar «${rutina.nombre}» y todos sus pasos?`,
      confirmLabel: "Eliminar",
    });
    if (!ok) {
      return;
    }
    try {
      await this._api.eliminarRutina(rutina.id);
      this._ui.toast("Rutina eliminada.", "info");
      await this._loadWorkspaceData();
      this._render();
      this._onRoutinesChanged?.(unit.id);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _addPaso(unit, rutina) {
    const usable = this._catalog.filter((c) => c.activo);
    const nextOrder = (rutina.pasos?.length || 0) + 1;
    const values = await this._dialog.open({
      title: `Agregar paso #${nextOrder}`,
      submitLabel: "Agregar",
      fields: [
        {
          name: "comando_id",
          label: "Comando de la unidad",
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
      await this._loadWorkspaceData();
      this._render();
      this._onRoutinesChanged?.(unit.id);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _editPaso(unit, paso) {
    const usable = this._catalog.filter((c) => c.activo);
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
      await this._loadWorkspaceData();
      this._render();
      this._onRoutinesChanged?.(unit.id);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _deletePaso(unit, paso) {
    try {
      await this._api.eliminarPaso(paso.id);
      this._ui.toast("Paso eliminado.", "info");
      await this._loadWorkspaceData();
      this._render();
      this._onRoutinesChanged?.(unit.id);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _movePaso(unit, rutina, pasos, fromIndex, toIndex) {
    const order = pasos.map((p) => p.id);
    const [moved] = order.splice(fromIndex, 1);
    order.splice(toIndex, 0, moved);
    try {
      await this._api.reordenarPasos(rutina.id, order);
      await this._loadWorkspaceData();
      this._render();
      this._onRoutinesChanged?.(unit.id);
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _runRutina(unitId, rutina) {
    try {
      await this._api.ejecutarRutina(unitId, rutina.id);
      this._ui.toast(`Ejecutando rutina «${rutina.nombre}».`, "ok");
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _cancelRutina(unitId) {
    try {
      await this._api.cancelarRutina(unitId);
      this._ui.toast("Se solicitó cancelar la rutina y emitir DETENER.", "info");
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  // ------------------------------------------------------------------ tab 3: soporte temporal al ADMIN
  _renderSoporteTab(unit) {
    const isExhibicion = unit.estado_comercial === "EXHIBICION";
    const motivoInput = h("input", {
      id: "owner-support-reason",
      type: "text",
      class: "field-input",
      maxlength: 255,
      placeholder: "Ej. Calibración de brazo y diagnóstico de enlace",
      required: true,
    });

    return h(
      "div",
      { class: "tab-panel-stack" },
      isExhibicion
        ? h(
            "div",
            { class: "alert-soft alert-soft--warn" },
            h("span", {
              text: "No puedes otorgar soporte mientras la unidad está en EXHIBICION. Pásala primero a VENDIDO.",
            }),
            actionButton("Pasar a VENDIDO", () => this._toggleExhibicion(unit), "soft")
          )
        : h(
            "div",
            { class: "subpanel-orchid" },
            h("h4", { class: "sub-heading", text: "Autorizar acceso temporal de soporte al Administrador" }),
            h("p", {
              class: "tile-sub mb-2",
              text: "El administrador solo podrá operar tu unidad privada mientras el pase esté activo; puedes revocarlo en cualquier momento.",
            }),
            h(
              "div",
              { class: "chip-group mb-2", role: "group", "aria-label": "Duración del pase de soporte" },
              [15, 30, 60, 120].map((min) =>
                h("button", {
                  type: "button",
                  class: `btn btn-chip${this._supportMinutes === min ? " is-active" : ""}`,
                  text: `${min} min`,
                  onClick: () => {
                    this._supportMinutes = min;
                    this._render();
                  },
                })
              )
            ),
            h(
              "div",
              { class: "support-grant-row" },
              motivoInput,
              actionButton(
                `Otorgar pase (${this._supportMinutes} min)`,
                () => this._grantSupport(unit, motivoInput.value),
                "orchid"
              )
            )
          ),
      h("h4", { class: "sub-heading mt-3", text: "Historial de pases de soporte" }),
      buildTable({
        empty: "Sin pases de soporte registrados para esta unidad.",
        rows: this._pases,
        columns: [
          { label: "ID", render: (p) => `#${p.id}` },
          { label: "Motivo", key: "motivo" },
          { label: "Duración", render: (p) => `${p.duracion_min} min` },
          { label: "Estado", render: (p) => badge(p.estado, stateKind(p.estado)) },
          { label: "Expira", render: (p) => formatDateTime(p.expira_en) },
          {
            label: "Acción",
            render: (p) =>
              p.estado === "ACTIVO"
                ? actionButton("Revocar ahora", () => this._revokeSupport(unit, p.id), "danger-soft")
                : badge("Cerrado", "plain"),
          },
        ],
      })
    );
  }

  async _grantSupport(unit, motivoRaw) {
    const motivo = String(motivoRaw || "").trim();
    if (motivo.length < 3) {
      this._ui.toast("Escribe un motivo de al menos 3 caracteres.", "warn");
      return;
    }
    try {
      await this._api.otorgarSoporte(unit.id, {
        motivo,
        duracion_min: this._supportMinutes,
      });
      this._ui.toast(`Pase de soporte otorgado por ${this._supportMinutes} min.`, "ok");
      await this._loadWorkspaceData();
      this._render();
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }

  async _revokeSupport(unit, paseId) {
    try {
      await this._api.revocarSoporte(paseId);
      this._ui.toast("Pase de soporte revocado inmediatamente.", "info");
      await this._loadWorkspaceData();
      this._render();
    } catch (error) {
      this._ui.toast(error.message, "error");
    }
  }
}
