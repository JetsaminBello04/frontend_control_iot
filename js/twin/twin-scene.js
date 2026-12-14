import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { DIMENSIONES_1_64 } from "./twin-kinematics.js";

/**
 * Escena 3D procedural del Gemelo Digital a escala real 1:64 (1 unidad = 1 metro).
 * - Carrocería amatista (#7e22ce) y ciruela oscuro (#3b0764) + acentos oro rosa (#f472b6)
 *   sobre piso lavanda nacarado con cuadrícula métrica (0.10 m mayor / 0.01 m menor).
 * - 4 cilindros hidráulicos dinámicos, cucharón con 5 dientes, faro LED con haz, aro acústico
 *   y LED de energía.
 * - Cámara calibrada a escala real: near = 0.002, far = 12, OrbitControls 0.08–0.85 m.
 */
export class TwinScene {
  static CAMERA_PRESETS = Object.freeze({
    isometrica: { pos: [0.19, 0.135, 0.21], target: [0.0, 0.036, 0.025] },
    frontal: { pos: [0.0, 0.078, 0.26], target: [0.0, 0.036, 0.015] },
    lateral: { pos: [0.25, 0.078, 0.025], target: [0.0, 0.036, 0.025] },
    superior: { pos: [0.0, 0.29, 0.04], target: [0.0, 0.028, 0.02] },
    cabina: { pos: [-0.11, 0.095, -0.14], target: [0.01, 0.042, 0.06] },
    brazo: { pos: [0.135, 0.088, 0.145], target: [0.01, 0.044, 0.068] },
  });

  constructor(containerElement) {
    this._container = containerElement;
    this._disposed = false;
    this._treadStripsLeft = [];
    this._treadStripsRight = [];
    this._hydraulics = [];
    this._soundPulsePhase = 0;

    this._initRenderer();
    this._initSceneAndLights();
    this._buildMetricFloor();
    this._buildVehicleModel();
    this.setCameraPreset("isometrica");

    this._resizeObserver = new ResizeObserver(() => this.resize());
    this._resizeObserver.observe(this._container);
  }

  _initRenderer() {
    const width = Math.max(260, this._container.clientWidth || 640);
    const height = Math.max(260, this._container.clientHeight || 420);

    this._renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this._renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this._renderer.setSize(width, height, false);
    this._renderer.shadowMap.enabled = true;
    this._renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this._renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this._renderer.toneMappingExposure = 1.08;
    this._renderer.domElement.className = "twin-canvas";
    this._container.replaceChildren(this._renderer.domElement);

    this._camera = new THREE.PerspectiveCamera(42, width / height, 0.002, 12);
    this._controls = new OrbitControls(this._camera, this._renderer.domElement);
    this._controls.enableDamping = true;
    this._controls.dampingFactor = 0.08;
    this._controls.minDistance = 0.08;
    this._controls.maxDistance = 0.85;
    this._controls.maxPolarAngle = Math.PI * 0.485;
  }

  _initSceneAndLights() {
    this._scene = new THREE.Scene();
    this._scene.background = new THREE.Color("#f5edff");
    this._scene.fog = new THREE.Fog("#f5edff", 0.9, 3.2);

    const hemi = new THREE.HemisphereLight("#ffffff", "#e9d5ff", 1.15);
    this._scene.add(hemi);

    const key = new THREE.DirectionalLight("#fff8ff", 1.75);
    key.position.set(0.28, 0.44, 0.30);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -0.25;
    key.shadow.camera.right = 0.25;
    key.shadow.camera.top = 0.25;
    key.shadow.camera.bottom = -0.25;
    key.shadow.camera.near = 0.05;
    key.shadow.camera.far = 1.4;
    key.shadow.bias = -0.0004;
    this._scene.add(key);

    const rim = new THREE.DirectionalLight("#f472b6", 0.55);
    rim.position.set(-0.26, 0.18, -0.22);
    this._scene.add(rim);
  }

  _buildMetricFloor() {
    // Piso nacarado lavanda claro
    const floorGeo = new THREE.PlaneGeometry(2.4, 2.4);
    const floorMat = new THREE.MeshStandardMaterial({
      color: "#faf5ff",
      roughness: 0.88,
      metalness: 0.02,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0;
    floor.receiveShadow = true;
    this._scene.add(floor);

    // Cuadrícula métrica: 0.10 m mayor (10 cm) y 0.01 m menor (1 cm) sobre área de 1.0 m × 1.0 m
    const half = 0.5;
    const minorStep = 0.01;
    const majorVerts = [];
    const minorVerts = [];

    for (let i = -50; i <= 50; i += 1) {
      const coord = Number((i * minorStep).toFixed(3));
      const target = i % 10 === 0 ? majorVerts : minorVerts;
      target.push(-half, 0.0004, coord, half, 0.0004, coord);
      target.push(coord, 0.0004, -half, coord, 0.0004, half);
    }

    const minorGeo = new THREE.BufferGeometry();
    minorGeo.setAttribute("position", new THREE.Float32BufferAttribute(minorVerts, 3));
    const minorMat = new THREE.LineBasicMaterial({ color: "#e9d5ff", transparent: true, opacity: 0.72 });
    this._scene.add(new THREE.LineSegments(minorGeo, minorMat));

    const majorGeo = new THREE.BufferGeometry();
    majorGeo.setAttribute("position", new THREE.Float32BufferAttribute(majorVerts, 3));
    const majorMat = new THREE.LineBasicMaterial({ color: "#a855f7", transparent: true, opacity: 0.62 });
    this._scene.add(new THREE.LineSegments(majorGeo, majorMat));
  }

  _buildVehicleModel() {
    const D = DIMENSIONES_1_64;

    // Materiales de alto contraste sobre piso lavanda claro
    const matAmatista = new THREE.MeshStandardMaterial({ color: "#7e22ce", roughness: 0.34, metalness: 0.25 });
    const matCiruela = new THREE.MeshStandardMaterial({ color: "#3b0764", roughness: 0.42, metalness: 0.28 });
    const matOroRosa = new THREE.MeshStandardMaterial({ color: "#f472b6", roughness: 0.26, metalness: 0.58 });
    const matOruga = new THREE.MeshStandardMaterial({ color: "#2b1e3e", roughness: 0.72, metalness: 0.18 });
    const matPistones = new THREE.MeshStandardMaterial({ color: "#f5d0fe", roughness: 0.18, metalness: 0.82 });
    const matCristal = new THREE.MeshStandardMaterial({
      color: "#fdf2f8",
      roughness: 0.12,
      metalness: 0.15,
      transparent: true,
      opacity: 0.76,
    });

    this._raizVehiculo = new THREE.Group();
    this._raizVehiculo.name = "raiz_vehiculo_orquidea";
    this._scene.add(this._raizVehiculo);

    // 1. Orugas izquierda y derecha (0.068 × 0.011 × 0.018 m, centros en x = ±0.017 m -> ancho 0.045 m)
    const buildTrack = (name, xCenter, stripsBucket) => {
      const group = new THREE.Group();
      group.name = name;
      group.position.set(xCenter, D.DESPEJE_MIN_Y + D.ORUGA_ALTO * 0.5, 0);

      const core = new THREE.Mesh(
        new THREE.BoxGeometry(D.ORUGA_ANCHO, D.ORUGA_ALTO, D.ORUGA_LARGO),
        matOruga
      );
      core.castShadow = true;
      core.receiveShadow = true;
      group.add(core);

      // Ruedas guía oro rosa en extremos
      const wheelGeo = new THREE.CylinderGeometry(0.0075, 0.0075, D.ORUGA_ANCHO + 0.001, 16);
      wheelGeo.rotateZ(Math.PI / 2);
      for (const zOff of [-D.ORUGA_LARGO * 0.4, 0, D.ORUGA_LARGO * 0.4]) {
        const wheel = new THREE.Mesh(wheelGeo, matOroRosa);
        wheel.position.set(0, 0, zOff);
        group.add(wheel);
      }

      // Zapatas móviles para animar el avance de cada oruga
      const stripGeo = new THREE.BoxGeometry(D.ORUGA_ANCHO + 0.0008, 0.0016, 0.004);
      for (let i = 0; i < 9; i += 1) {
        const strip = new THREE.Mesh(stripGeo, matCiruela);
        strip.userData.index = i;
        group.add(strip);
        stripsBucket.push(strip);
      }
      this._raizVehiculo.add(group);
      return group;
    };

    this._orugaIzq = buildTrack("oruga_izq", -D.SEPARACION_ORUGAS * 0.5, this._treadStripsLeft);
    this._orugaDer = buildTrack("oruga_der", D.SEPARACION_ORUGAS * 0.5, this._treadStripsRight);

    // Chasis inferior + corona de giro
    const chasis = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.009, 0.044), matCiruela);
    chasis.position.set(0, D.DESPEJE_MIN_Y + 0.013, 0);
    chasis.castShadow = true;
    this._raizVehiculo.add(chasis);

    const corona = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.017, 0.004, 24), matOroRosa);
    corona.position.set(0, D.TORRETA_BASE_Y - 0.002, 0);
    corona.castShadow = true;
    this._raizVehiculo.add(corona);

    // 2. Pivote de torreta (±150°) — cuerpo 0.072 × 0.042 × 0.028 m
    this._pivoteTorreta = new THREE.Group();
    this._pivoteTorreta.name = "pivote_torreta";
    this._pivoteTorreta.position.set(0, D.TORRETA_BASE_Y, 0);
    this._raizVehiculo.add(this._pivoteTorreta);

    const cuerpo = new THREE.Mesh(
      new THREE.BoxGeometry(D.TORRETA_ANCHO, D.TORRETA_ALTO, D.TORRETA_LARGO),
      matAmatista
    );
    cuerpo.position.set(0, D.TORRETA_ALTO * 0.5, -0.008);
    cuerpo.castShadow = true;
    cuerpo.receiveShadow = true;
    this._pivoteTorreta.add(cuerpo);

    // Contrapeso ciruela + franja oro rosa trasera
    const contrapeso = new THREE.Mesh(new THREE.BoxGeometry(D.TORRETA_ANCHO + 0.001, 0.012, 0.016), matCiruela);
    contrapeso.position.set(0, 0.012, -0.039);
    contrapeso.castShadow = true;
    this._pivoteTorreta.add(contrapeso);

    const franja = new THREE.Mesh(new THREE.BoxGeometry(D.TORRETA_ANCHO + 0.0015, 0.004, D.TORRETA_LARGO - 0.006), matOroRosa);
    franja.position.set(0, 0.016, -0.008);
    this._pivoteTorreta.add(franja);

    // 3. Cabina (0.032 × 0.020 × 0.028 m)
    this._cabina = new THREE.Group();
    this._cabina.name = "cabina";
    this._cabina.position.set(-0.010, D.TORRETA_ALTO * 0.5 + 0.012, 0.008);
    this._pivoteTorreta.add(this._cabina);

    const cabFrame = new THREE.Mesh(
      new THREE.BoxGeometry(D.CABINA_ANCHO, D.CABINA_ALTO, D.CABINA_LARGO),
      matCiruela
    );
    cabFrame.castShadow = true;
    this._cabina.add(cabFrame);

    const cabGlass = new THREE.Mesh(
      new THREE.BoxGeometry(D.CABINA_ANCHO + 0.001, D.CABINA_ALTO * 0.58, D.CABINA_LARGO * 0.72),
      matCristal
    );
    cabGlass.position.set(0, 0.002, 0.003);
    this._cabina.add(cabGlass);

    const cabRoof = new THREE.Mesh(new THREE.BoxGeometry(D.CABINA_ANCHO + 0.002, 0.003, D.CABINA_LARGO + 0.002), matOroRosa);
    cabRoof.position.set(0, D.CABINA_ALTO * 0.5 + 0.0015, 0);
    this._cabina.add(cabRoof);

    // Faro LED con haz volumétrico suave
    this._ledFaroMat = new THREE.MeshStandardMaterial({
      color: "#fdf2f8",
      emissive: "#f472b6",
      emissiveIntensity: 0.1,
    });
    const faro = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0032, 0.0025, 14), this._ledFaroMat);
    faro.rotation.x = Math.PI / 2;
    faro.position.set(0, 0.008, D.CABINA_LARGO * 0.5 + 0.001);
    this._cabina.add(faro);

    const beamGeo = new THREE.ConeGeometry(0.022, 0.085, 20, 1, true);
    beamGeo.translate(0, -0.0425, 0);
    beamGeo.rotateX(-Math.PI / 2);
    this._hazFaro = new THREE.Mesh(
      beamGeo,
      new THREE.MeshBasicMaterial({
        color: "#fbcfe8",
        transparent: true,
        opacity: 0.24,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this._hazFaro.position.set(0, 0.008, D.CABINA_LARGO * 0.5 + 0.002);
    this._hazFaro.visible = false;
    this._cabina.add(this._hazFaro);

    // LED de energía (verde menta encendido / apagado)
    this._ledEnergiaMat = new THREE.MeshStandardMaterial({
      color: "#10b981",
      emissive: "#10b981",
      emissiveIntensity: 1.3,
    });
    const ledEnergia = new THREE.Mesh(new THREE.SphereGeometry(0.0028, 12, 12), this._ledEnergiaMat);
    ledEnergia.position.set(0.015, D.TORRETA_ALTO + 0.003, -0.032);
    this._pivoteTorreta.add(ledEnergia);

    // Aro acústico animado para comando 10 (Sonido)
    this._aroAcustico = new THREE.Mesh(
      new THREE.TorusGeometry(0.018, 0.0018, 12, 32),
      new THREE.MeshBasicMaterial({ color: "#ec4899", transparent: true, opacity: 0.8 })
    );
    this._aroAcustico.rotation.x = Math.PI / 2;
    this._aroAcustico.position.set(0, D.TORRETA_ALTO + 0.016, -0.018);
    this._aroAcustico.visible = false;
    this._pivoteTorreta.add(this._aroAcustico);

    // 4. Brazo principal (`pivote_brazo`, longitud entre pasadores 0.074 m)
    this._pivoteBrazo = new THREE.Group();
    this._pivoteBrazo.name = "pivote_brazo";
    this._pivoteBrazo.position.set(D.BRAZO_PIVOTE_X_LOCAL, D.BRAZO_PIVOTE_Y_LOCAL, D.BRAZO_PIVOTE_Z_LOCAL);
    this._pivoteTorreta.add(this._pivoteBrazo);

    const boomSegA = new THREE.Mesh(new THREE.BoxGeometry(0.010, 0.011, D.BRAZO_LARGO * 0.56), matAmatista);
    boomSegA.position.set(0, 0.004, D.BRAZO_LARGO * 0.27);
    boomSegA.rotation.x = -0.14;
    boomSegA.castShadow = true;
    this._pivoteBrazo.add(boomSegA);

    const boomSegB = new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.009, D.BRAZO_LARGO * 0.52), matCiruela);
    boomSegB.position.set(0, 0.003, D.BRAZO_LARGO * 0.75);
    boomSegB.rotation.x = 0.14;
    boomSegB.castShadow = true;
    this._pivoteBrazo.add(boomSegB);

    const pinGeo = new THREE.CylinderGeometry(0.0032, 0.0032, 0.014, 14);
    pinGeo.rotateZ(Math.PI / 2);
    this._pivoteBrazo.add(new THREE.Mesh(pinGeo, matOroRosa));

    // 5. Brazo secundario / balancín (`pivote_balancin`, distancia entre pasadores 0.044 m)
    this._pivoteBalancin = new THREE.Group();
    this._pivoteBalancin.name = "pivote_balancin";
    this._pivoteBalancin.position.set(0, 0, D.BRAZO_LARGO);
    this._pivoteBrazo.add(this._pivoteBalancin);

    this._pivoteBalancin.add(new THREE.Mesh(pinGeo, matOroRosa));

    const stickMesh = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.0085, D.BALANCIN_LARGO), matAmatista);
    stickMesh.position.set(0, 0, D.BALANCIN_LARGO * 0.5);
    stickMesh.castShadow = true;
    this._pivoteBalancin.add(stickMesh);

    const stickEar = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.010, 0.008), matOroRosa);
    stickEar.position.set(0, 0.008, 0.004);
    this._pivoteBalancin.add(stickEar);

    // 6. Cucharón / pala con 5 dientes (`pivote_cucharon`: 0.026 × 0.022 × 0.020 m)
    this._pivoteCucharon = new THREE.Group();
    this._pivoteCucharon.name = "pivote_cucharon";
    this._pivoteCucharon.position.set(0, 0, D.BALANCIN_LARGO);
    this._pivoteBalancin.add(this._pivoteCucharon);

    this._pivoteCucharon.add(new THREE.Mesh(pinGeo, matOroRosa));

    const cucharonFondo = new THREE.Mesh(
      new THREE.BoxGeometry(D.CUCHARON_ANCHO, 0.0035, D.CUCHARON_LARGO * 0.78),
      matCiruela
    );
    cucharonFondo.position.set(0, -0.009, D.CUCHARON_LARGO * 0.42);
    cucharonFondo.castShadow = true;
    this._pivoteCucharon.add(cucharonFondo);

    const cucharonEspalda = new THREE.Mesh(
      new THREE.BoxGeometry(D.CUCHARON_ANCHO, D.CUCHARON_ALTO * 0.72, 0.0035),
      matAmatista
    );
    cucharonEspalda.position.set(0, -0.002, 0.003);
    cucharonEspalda.castShadow = true;
    this._pivoteCucharon.add(cucharonEspalda);

    for (const side of [-1, 1]) {
      const pared = new THREE.Mesh(
        new THREE.BoxGeometry(0.0026, D.CUCHARON_ALTO * 0.74, D.CUCHARON_LARGO * 0.78),
        matAmatista
      );
      pared.position.set(side * (D.CUCHARON_ANCHO * 0.5 - 0.0013), -0.002, D.CUCHARON_LARGO * 0.42);
      pared.castShadow = true;
      this._pivoteCucharon.add(pared);
    }

    // 5 dientes metálicos oro rosa en el borde del cucharón
    const dienteGeo = new THREE.ConeGeometry(0.0017, 0.0062, 6);
    dienteGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 5; i += 1) {
      const xTooth = -0.0084 + i * 0.0042;
      const tooth = new THREE.Mesh(dienteGeo, matOroRosa);
      tooth.position.set(xTooth, -0.009, D.CUCHARON_LARGO * 0.88);
      tooth.castShadow = true;
      this._pivoteCucharon.add(tooth);
    }

    // 7. 4 cilindros hidráulicos dinámicos (2 de brazo, 1 de balancín, 1 de cucharón)
    this._registerHydraulic("cilindro_brazo_izq", this._pivoteTorreta, new THREE.Vector3(0.001, 0.007, 0.025), this._pivoteBrazo, new THREE.Vector3(-0.006, 0.004, 0.032), matOruga, matPistones);
    this._registerHydraulic("cilindro_brazo_der", this._pivoteTorreta, new THREE.Vector3(0.015, 0.007, 0.025), this._pivoteBrazo, new THREE.Vector3(0.006, 0.004, 0.032), matOruga, matPistones);
    this._registerHydraulic("cilindro_balancin", this._pivoteBrazo, new THREE.Vector3(0, 0.011, 0.032), this._pivoteBalancin, new THREE.Vector3(0, 0.011, 0.004), matOruga, matPistones);
    this._registerHydraulic("cilindro_cucharon", this._pivoteBalancin, new THREE.Vector3(0, 0.008, 0.014), this._pivoteCucharon, new THREE.Vector3(0, 0.006, 0.007), matOruga, matPistones);
  }

  _registerHydraulic(name, parentA, localA, parentB, localB, barrelMat, rodMat) {
    const anchorA = new THREE.Object3D();
    anchorA.position.copy(localA);
    parentA.add(anchorA);

    const anchorB = new THREE.Object3D();
    anchorB.position.copy(localB);
    parentB.add(anchorB);

    const group = new THREE.Group();
    group.name = name;
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0024, 0.0024, 1, 10), barrelMat);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.0014, 0.0014, 1, 10), rodMat);
    group.add(barrel, rod);
    this._scene.add(group);

    this._hydraulics.push({ anchorA, anchorB, group, barrel, rod });
  }

  _updateHydraulics() {
    const posA = new THREE.Vector3();
    const posB = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    for (const cyl of this._hydraulics) {
      cyl.anchorA.getWorldPosition(posA);
      cyl.anchorB.getWorldPosition(posB);
      dir.subVectors(posB, posA);
      const len = Math.max(0.004, dir.length());

      cyl.group.position.copy(posA);
      cyl.group.quaternion.setFromUnitVectors(up, dir.clone().normalize());

      const barrelLen = len * 0.58;
      cyl.barrel.scale.set(1, barrelLen, 1);
      cyl.barrel.position.set(0, barrelLen * 0.5, 0);

      cyl.rod.scale.set(1, len, 1);
      cyl.rod.position.set(0, len * 0.5, 0);
    }
  }

  _updateTreads(strips, offsetMeters) {
    const span = DIMENSIONES_1_64.ORUGA_LARGO * 0.88;
    const halfY = DIMENSIONES_1_64.ORUGA_ALTO * 0.5 + 0.0005;
    const count = strips.length;
    for (let i = 0; i < count; i += 1) {
      const t = (((i / count) + offsetMeters / span) % 1 + 1) % 1;
      const z = -span * 0.5 + t * span;
      strips[i].position.set(0, halfY, z);
    }
  }

  setCameraPreset(name) {
    const preset = TwinScene.CAMERA_PRESETS[name] || TwinScene.CAMERA_PRESETS.isometrica;
    this._camera.position.set(...preset.pos);
    this._controls.target.set(...preset.target);
    this._controls.update();
  }

  applyKinematics(state, dt = 0.016) {
    const D2R = Math.PI / 180;
    this._raizVehiculo.position.set(state.x, 0, state.z);
    this._raizVehiculo.rotation.y = state.rumboRad;

    this._pivoteTorreta.rotation.y = state.torretaDeg * D2R;
    // En Three.js, rotar alrededor de X negativo levanta el brazo (+Z hacia +Y)
    this._pivoteBrazo.rotation.x = -state.brazoDeg * D2R;
    this._pivoteBalancin.rotation.x = -state.balancinDeg * D2R;
    this._pivoteCucharon.rotation.x = -state.cucharonDeg * D2R;

    this._updateTreads(this._treadStripsLeft, state.desplazamientoOrugaIzq);
    this._updateTreads(this._treadStripsRight, state.desplazamientoOrugaDer);

    // Luces, energía y aro acústico
    this._hazFaro.visible = Boolean(state.encendido && state.luces);
    this._ledFaroMat.emissiveIntensity = state.encendido && state.luces ? 1.8 : 0.1;

    this._ledEnergiaMat.color.set(state.encendido ? "#10b981" : "#64748b");
    this._ledEnergiaMat.emissive.set(state.encendido ? "#10b981" : "#000000");
    this._ledEnergiaMat.emissiveIntensity = state.encendido ? 1.4 : 0;

    if (state.encendido && state.sonido) {
      this._soundPulsePhase += dt * 4.2;
      const wave = 1 + Math.sin(this._soundPulsePhase) * 0.38;
      this._aroAcustico.visible = true;
      this._aroAcustico.scale.set(wave, wave, 1);
    } else {
      this._aroAcustico.visible = false;
    }

    this._raizVehiculo.updateMatrixWorld(true);
    this._updateHydraulics();
  }

  render() {
    if (this._disposed) {
      return;
    }
    this._controls.update();
    this._renderer.render(this._scene, this._camera);
  }

  resize() {
    if (this._disposed || !this._container) {
      return;
    }
    const width = Math.max(260, this._container.clientWidth);
    const height = Math.max(260, this._container.clientHeight);
    this._camera.aspect = width / height;
    this._camera.updateProjectionMatrix();
    this._renderer.setSize(width, height, false);
  }

  dispose() {
    this._disposed = true;
    this._resizeObserver?.disconnect();
    this._controls?.dispose();
    this._renderer?.dispose();
  }
}
