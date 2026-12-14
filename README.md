# Frontend de Control IoT · Temática Morado Neón (GitHub Pages)

Aplicación web **Mobile-First** estática modular desarrollada con **HTML5, CSS3, Bootstrap 5.3.3 y JavaScript ES6+ nativo** (sin Frameworks ni paso de compilación), con estética **Morado Neón (Cyber-Dark)** original y compatibilidad directa con **GitHub Pages** mediante rutas relativas (`./css/...`, `./js/...`, `./assets/...`).

> Desarrollado por Jetsamin Bello Gonzales · Plataforma de Control IoT · 2026

---

## Flujos por Rol (RBAC + BOLA)

- **Pantalla de Acceso (`Acceso`):** inicio de sesión, registro de cuenta `OPERADOR` y acceso rápido a **Exhibición (Invitado)**.
- **Invitado (`INVITADO`):** catálogo público de unidades en `EXHIBICION`, selector de duración (`60` / `180` / `300 s`), reserva exclusiva (manejo de `409 Conflict`), banner fijo superior con cuenta regresiva `mm:ss` sincronizada tras `F5`, filtrado automático de comandos no permitidos (manteniendo `DETENER` siempre activo) y cierre seguro liberando la unidad.
- **Operador Propietario (`OPERADOR` — `Mis Vehículos`):** tarjetas de unidades propias, alternancia `VENDIDO ↔ EXHIBICION`, comandos base de solo lectura, CRUD de presets temporizados (`100..10000 ms`), editor visual táctil de secuencias `PRIVADA` (agregar, reordenar `↑/↓`, eliminar pasos) y gestión de pases temporales de soporte técnico al `ADMIN` con revocación en vivo.
- **Administrador (`ADMIN` — `Administración`):** 5 pestañas (**Dashboard** con reservas de invitado y pases de soporte vigentes, **Unidades** con clonación automática de 11 comandos, **Usuarios**, **Catálogo** con toggle de `activo` y `permitido_invitado` protegiendo `DETENER`, y **Bitácora** filtrable). Respeta el bloqueo `403` sobre unidades `VENDIDO` sin pase de soporte activo.
- **Responsividad Móvil (`css/mobile.css`):** prevención de auto-zoom (`16px` en campos `< 768px`), tablas convertidas en tarjetas apiladas, barra de navegación deslizable y modo pantalla completa en **Mando**.

---

## Pruebas en Entorno Local

1. Inicia el backend local (`backend-vehiculo-iot`) en `http://127.0.0.1:8000` (o usa `iniciar-backend.bat`).
2. Verifica que `js/config.js` mantenga detección automática (`127.0.0.1` / `localhost` → `http://127.0.0.1:8000` y `ws://127.0.0.1:8000`).
3. Inicia el servidor estático (o usa `iniciar-frontend.bat`):
   ```bash
   cd frontend-control-iot
   python -m http.server 5500 --bind 127.0.0.1
   ```
4. Abre `http://127.0.0.1:5500/` en el navegador.

---

## Publicación en GitHub Pages

1. **Configurar la URL de producción en `js/config.js`:**
   - Edita únicamente la primera constante `PRODUCTION_API_URL` con tu dominio HTTPS en DuckDNS (sin barra diagonal al final):
     ```js
     const PRODUCTION_API_URL = "https://[TU_DOMINIO].duckdns.org";
     ```
   - Cuando el sitio se abra fuera de `localhost`/`127.0.0.1` (por ejemplo en `*.github.io`), `js/config.js` usará automáticamente `PRODUCTION_API_URL` y convertirá `https://` a `wss://` para evitar errores de *Mixed Content*.
2. **Habilitar origen CORS en el backend EC2:**
   - En el `.env` de `backend-vehiculo-iot`, configura el origen exacto de GitHub Pages (sin barra final ni nombre del repositorio):
     ```env
     CORS_ORIGINS=https://[USUARIO_GITHUB].github.io
     ```
3. **Publicar en GitHub:**
   - Sube el contenido de `frontend-control-iot/` a su repositorio en GitHub (conservando el archivo `.nojekyll` en la raíz y rutas 100 % relativas `./css/...`, `./js/...`, `./assets/...`).
   - En el repositorio de GitHub ve a **Settings → Pages → Build and deployment → Deploy from a branch: `main` / `/ (root)`** y guarda los cambios.
4. **Verificar conexión HTTPS y WSS en producción:**
   - Abre `https://[USUARIO_GITHUB].github.io/[NOMBRE_REPO]/` con las DevTools (`F12` → pestañas **Network** y **Console**).
   - Confirma que `GET https://[TU_DOMINIO].duckdns.org/api/health` responde `200 OK` sin errores de CORS ni *Mixed Content*.
   - Al entrar a **Mando**, confirma en **Network → WS** que `wss://[TU_DOMINIO].duckdns.org/ws/vehiculos/1` conecta con estado `101 Switching Protocols`.
