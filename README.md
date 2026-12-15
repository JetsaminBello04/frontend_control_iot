# Orchid IoT · Frontend de Control Vehicular y Gemelo Digital 3D

Aplicación web estática **Mobile-First** con estética **Soft Lavender & Orchid Girlie Tech**, construida con **HTML5, CSS3, Bootstrap 5.3.3 y JavaScript ES6+ nativo** (cero frameworks y cero compilación), **Three.js `0.170.0`** para el Gemelo Digital 3D a escala `1:64` y **MediaPipe Tasks Vision `0.10.14`** para control por gestos bimanuales en navegador. Compatible de forma directa con **GitHub Pages** mediante rutas 100 % relativas (`./css/...`, `./js/...`, `./assets/...`).

> Desarrollado por Jetsamin Bello Gonzales · Plataforma de Control IoT · 2026

---

## Principios de Diseño y Seguridad

- **Estética e identidad:** paleta *Soft Lavender & Orchid* (amatista `#9333ea`/`#7e22ce`, ciruela `#2e1065` y gradiente carmesí `#e11d48 → #be123c` reservado para **`12 · DETENER`**), `<header>` minimalista (`Orchid IoT` + indicadores `API`, `RDS`, `WSS`) y pie UTF-8 exacto.
- **Seguridad DOM:** `0` usos de `innerHTML`, `outerHTML` o `insertAdjacentHTML`; toda interfaz dinámica se construye con `document.createElement` / `document.createElementNS`, `textContent` y `replaceChildren()`.
- **Cero scroll en reposo:** el mando 2D (`index.html`) y el Estudio Gemelo 3D (`estudio-gemelo.html`) están calibrados para ajustarse sin scroll vertical ni horizontal (`scrollWidth <= innerWidth` y `scrollHeight <= innerHeight`) en `360×800`, `390×844`, `412×915`, `768×1024` y `1366×768`, sin deshabilitar el scroll en listas largas.
- **Targets táctiles:** todos los controles de ambos gamepads mantienen área mínima `>= 44×44 px`, con `touch-action: none` y `user-select: none` sobre joystick, cruceta y paro.

---

## Mando Unificado Estilo Gamepad (2D y 3D)

Ambos mandos comparten carcasa glassmorphism, iconos **SVG vectoriales personalizados** (`svg.gp-icon`, **0 emojis** y **0 menús `<select>` / `<details>` dentro del mando**) y prioridad absoluta de parada:

- **Izquierda — Joystick analógico único (`JoystickPad`):** desplazamiento continuo en 6 sectores (`1 Avanzar`, `2 Retroceder`, `3 Girar izquierda`, `4 Girar derecha`, `7 Diagonal derecha`, `8 Diagonal izquierda`) con zona muerta central del `25 %` y emisión automática de `12 DETENER` al soltar.
- **Centro — Paro prioritario:** botón prominente **`■ DETENER (12)`** accesible con ambos pulgares (también `Espacio` / `Escape`).
- **Derecha — Cruceta de Auxiliares y Energía:**
  - Arriba / Abajo: `5` Alzar pala / `6` Bajar pala.
  - Izquierda / Derecha: `9` Luces / `10` Sonido (estado `ON/OFF`).
  - Secundarios: `13` Encender / `14` Apagar (doble confirmación en `3 s`).
- **Deck integrado de Rutinas (solo en `index.html`):** tarjetas táctiles `.gamepad-demo-card` con medallón SVG exclusivo para las **rutinas de fábrica y privadas** de la unidad activa (según permisos RBAC). En `estudio-gemelo.html` el gamepad 3D se mantiene depurado sin selector de tiempo ni deck de rutinas.
- **Teclado:** `W`/`A`/`S`/`D` o flechas direccionales para desplazamiento, `Q`/`E` para pala (`5`/`6`) y `Espacio`/`Escape` para `12 DETENER`.

---

## Estudio Gemelo Digital 3D (`estudio-gemelo.html`)

Modelo procedural de excavadora a **escala real `1:64`** (`1 unidad Three.js = 1 metro`) con tren de rodaje separado de la superestructura sobre corona de giro metálica:

- **Dimensiones exactas auditables en `window.__TWIN_METRICS__` (`THREE.Box3`):**
  - Envolvente total (pose neutra): `0.170 × 0.045 × 0.080 m` (`17.0 × 4.5 × 8.0 cm`).
  - Orugas (`oruga_izq` / `oruga_der`): `0.068 × 0.011 × 0.018 m` c/u, separación entre centros `0.034 m`.
  - Cuerpo trasero (`0.072 × 0.042 × 0.028 m`), cabina ROPS/FOPS (`0.032 × 0.020 × 0.028 m`), brazo (`0.074 m`), balancín (`0.044 m`) y cucharón con 5 dientes (`0.026 × 0.022 × 0.020 m`).
  - Despeje mínimo garantizado sobre `y = 0`: `y >= 0.002 m` (`>= 2 mm`), sobre grilla métrica `0.10 m / 0.01 m`.
- **Cinemática realista:**
  - `3` / `4`: rotan **exclusivamente `pivote_torreta`** en el rango `±150°` manteniendo el tren de rodaje y las orugas fijas.
  - `7` / `8`: giro completo sobre su propio eje (chasis + cabina).
  - `5` / `6`: movimiento cíclico continuo de la pala (`palaFase`) manteniendo `y >= 0.002 m` y alineación dinámica de los 4 cilindros hidráulicos.
- **6 cámaras predefinidas:** Isométrica, Frontal, Lateral, Superior, Cabina y Brazo.
- **Sincronización `DEMO ↔ REAL` (`TwinSync`):**
  - **Modo `DEMO`:** `0` peticiones `POST` REST; anima la escena localmente e incluye sliders de ajuste fino (`Articulaciones 3D`) fuera de `#panel-manual`.
  - **Modo `REAL` (`DESARMADO` / `ARMADO`):** envía órdenes REST autenticadas cuando está `ARMADO` (excepto `12 DETENER`, siempre permitido) y anima al confirmar `COMANDO_EJECUTADO` vía WSS midiendo la latencia `WSS → Render` en `ms`.

### 4 Modalidades con Exclusión Mutua (`ModalityManager`)

Al cambiar de modalidad o perder foco/visibilidad se detiene la anterior y se emite `12 DETENER` de seguridad:

1. **Manual:** gamepad unificado + teclado (`WASD`/Flechas/`Q`/`E`/`Espacio`/`Escape`).
2. **Visión CV (bimanual · `MediaPipe Tasks Vision` con `numHands: 2`):**
   - **Mano Izquierda — Desplazamiento (inclinación del vector muñeca `0` → nudillo medio `9`):** vertical centrada (Neutral `12`), adelante/arriba (`1`), atrás/abajo (`2`), inclinada izquierda (`3`), inclinada derecha (`4`), diagonal izquierda (`8`) y diagonal derecha (`7`).
   - **Mano Derecha — Brazo y auxiliares:** `1` dedo (`5` Alzar pala), `2` dedos (`6` Bajar pala), pinza OK pulgar `4` + índice `8` (`9` Luces), gesto Shaka pulgar + meñique (`10` Sonido), pulgar arriba (`13` Encender) y pulgar abajo (`14` Apagar).
   - **Paro prioritario de seguridad:** puño cerrado en una o ambas manos dispara **`12 DETENER`** inmediato (`0 ms`) anulando cualquier otro gesto activo y marcando alerta visual en borde rojo.
3. **Sensores móviles (`DeviceOrientation` / `DeviceMotion`):** control en 3 ejes — Pitch (`β`) adelante/atrás (`1` Avanzar / `2` Retroceder), Roll (`γ`) inclinar a izquierda/derecha (`8` Diagonal izquierda / `7` Diagonal derecha), Yaw (`α`) rotar el teléfono a izquierda/derecha (`3` Girar izquierda / `4` Girar derecha), arbitraje de conflicto extremo (`12 DETENER`), sacudida en `Z` para pala `5`/`6`, e incluye **simulador de 3 ejes para escritorio**.
4. **Voz IA multimodal (`/api/voz/salud` y `/api/voz/interpretar`):** grabación de audio (`<= 8 s`), entrada de texto de respaldo e intérprete local para modo `DEMO` (con frases implícitas, opuestos y autocorrecciones). Nunca ejecuta comandos automáticamente: requiere confirmación explícita del usuario.

---

## Flujos por Rol (RBAC + BOLA)

- **Acceso (`ANONIMO`):** inicio de sesión con correo/contraseña, registro `OPERADOR`, Google Identity Services condicional y exploración rápida en **Exhibición**.
- **Invitado (`INVITADO`):** galería pública de unidades en `EXHIBICION`, reserva exclusiva por `60` / `180` / `300 s`, banner con cuenta regresiva `mm:ss` sincronizada tras `F5` y liberación segura.
- **Operador (`OPERADOR` — `Mis Vehículos`):** alternancia `VENDIDO ↔ EXHIBICION`, catálogo y CRUD de presets temporizados (`100..10000 ms`), constructor visual de secuencias privadas y gestión de pases temporales de soporte para `ADMIN`.
- **Administrador (`ADMIN` — `Admin`):** Dashboard (reservas y pases vigentes), Unidades (con clonación automática de 14 capacidades), Usuarios, Modelos y Capacidades, Catálogo por unidad y Bitácora filtrable. Respeta la protección `403` sobre unidades `VENDIDO` sin pase de soporte vigente.

---

## Estructura del Proyecto

```text
frontend-control-iot/
├── index.html                    # Shell principal (Acceso, Exhibición, Propietario, Admin, Mando 2D, Secuencias, Monitoreo)
├── estudio-gemelo.html           # Estudio Gemelo Digital 3D (1:64) y 4 modalidades
├── manifest.webmanifest          # Manifiesto PWA con rutas relativas
├── iniciar-frontend.bat          # Arranque rápido en 127.0.0.1:5500
├── assets/                       # Favicon e ilustración vehicular SVG
├── css/
│   ├── styles.css                # Paleta Soft Lavender & Orchid y carcasa Gamepad compartida
│   ├── mobile.css                # Reglas responsivas mobile-first y política cero scroll en reposo
│   └── twin-studio.css           # Viewport WebGL 3D, modalidades y guía CV bimanual
└── js/
    ├── config.js                 # URLs de producción (`https://orchid-iot.duckdns.org`) y respaldo `?backend=local`
    ├── api-client.js             # Cliente REST Fetch + renovación JWT ante 401
    ├── ws-client.js              # Cliente WSS en vivo con reconexión y heartbeat
    ├── session-bridge.js         # Puente seguro de sesión entre `index.html` y `estudio-gemelo.html`
    ├── joystick-pad.js           # Joystick táctil reutilizable (Pointer Events + setPointerCapture)
    ├── control-controller.js     # Despacho seguro de comandos (throttle y prioridad `12 DETENER`)
    ├── ui.js                     # Renderizado DOM seguro (`h()`, `createElementNS`, cero `innerHTML`)
    ├── app.js                    # Orquestador de `index.html`
    ├── guest-view.js / owner-view.js / admin-view.js
    ├── modalities/               # `modality-manager.js`, `cv-*`, `sensor-*`, `voice-*`
    └── twin/                     # `twin-scene.js`, `twin-kinematics.js`, `twin-sync.js`, `twin-app.js`
```

---

## Pruebas en Entorno Local y Publicación en GitHub Pages

1. **Entorno local (`js/config.js`):**
   - Por defecto apunta a `PRODUCTION_API_URL` (`https://orchid-iot.duckdns.org`).
   - Para probar contra `backend-vehiculo-iot` corriendo en `http://127.0.0.1:8000`, agrega `?backend=local` a la URL (p. ej. `http://127.0.0.1:5500/index.html?backend=local`).
2. **Servidor estático local:**
   ```bash
   cd frontend-control-iot
   python -m http.server 5500 --bind 127.0.0.1
   ```
   (o ejecuta `iniciar-frontend.bat`).
3. **Verificación sintáctica JS:**
   ```powershell
   Get-ChildItem -Path .\js -Filter *.js -Recurse | ForEach-Object { node --check $_.FullName }
   ```
4. **Publicación en GitHub Pages:**
   - Conserva `.nojekyll` en la raíz y valida que el origen exacto (`https://[USUARIO_GITHUB].github.io`) esté listado en `CORS_ORIGINS` del backend (`https://orchid-iot.duckdns.org`).
   - En GitHub: **Settings → Pages → Deploy from a branch: `main` / `/ (root)`**.
   - Confirma en DevTools que `GET /api/health` responde `200 OK` y que al entrar a **Mando** / **Gemelo 3D (REAL)** el canal `wss://orchid-iot.duckdns.org/ws/vehiculos/{id}` establece `101 Switching Protocols`.
