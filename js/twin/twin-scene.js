import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { DIMENSIONES_1_64 } from "./twin-kinematics.js";

/**
 * Escena 3D procedural del Gemelo Digital a escala real 1:64 (1 unidad = 1 metro).
 * - Jerarquía estricta: `excavadora_raiz` dividida en dos ramas hermanas independientes:
 *   1) `tren_rodaje` (orugas, bastidor en H, corona de giro): inmóvil ante el giro de cabina.
 *   2) `pivote_torreta` (±150° sobre Y): contrapeso, cuerpo, cabina ROPS/FOPS y brazo completo.
 * - Paleta Soft Lavender & Orchid con materiales PBR y mapa de entorno procedural (PMREMGenerator).
 */
export class TwinScene {
  static CAMERA_PRESETS = Object.freeze({
    isometrica: { pos: [0.185, 0.132, 0.215], target: [0.0, 0.036, 0.032] },
    frontal: { pos: [0.0, 0.078, 0.26], target: [0.0, 0.036, 0.025] },
    lateral: { pos: [0.25, 0.078, 0.035], target: [0.0, 0.036, 0.035] },
    superior: { pos: [0.0, 0.29, 0.045], target: [0.0, 0.028, 0.03] },
    cabina: { pos: [-0.105, 0.092, -0.135], target: [-0.005, 0.042, 0.045] },
    brazo: { pos: [0.138, 0.088, 0.155], target: [0.01, 0.046, 0.076] },
  });

  constructor(containerElement) {
    this._container = containerElement;
    this._disposed = false;
    this._treadStripsLeft = [];
    this._treadStripsRight = [];
    this._trackWheelsLeft = [];
    this._trackWheelsRight = [];
    this._hydraulics = [];
    this._soundPulsePhase = 0;
    this._envRT = null;

    this._initRenderer();
    this._initSceneAndLights();
    this._buildMetricFloor();
    this._buildVehicleModel();
    this.setCameraPreset("isometrica");
    this._raizVehiculo.updateMatrixWorld(true);
    this._updateTreads(this._treadStripsLeft, this._trackWheelsLeft, 0);
    this._updateTreads(this._treadStripsRight, this._trackWheelsRight, 0);
    this._updateHydraulics();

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
    this._renderer.toneMappingExposure = 1.06;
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

    // Entorno de estudio procedural con PMREMGenerator (sin dependencias CDN externas)
    const pmrem = new THREE.PMREMGenerator(this._renderer);
    pmrem.compileEquirectangularShader();
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color("#ede9fe");

    const tempGeos = [];
    const tempMats = [];
    const addPanel = (color, intensity, pos, scale, rotX = 0, rotY = 0) => {
      const geo = new THREE.PlaneGeometry(scale[0], scale[1]);
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(color).multiplyScalar(intensity),
        side: THREE.DoubleSide,
      });
      const panel = new THREE.Mesh(geo, mat);
      panel.position.set(...pos);
      panel.rotation.set(rotX, rotY, 0);
      envScene.add(panel);
      tempGeos.push(geo);
      tempMats.push(mat);
    };

    addPanel("#ffffff", 2.8, [0, 3.2, 0], [5.5, 5.5], Math.PI / 2, 0); // Softbox cenital
    addPanel("#fbcfe8", 1.7, [-3.4, 1.4, -1.8], [3.6, 2.8], 0, Math.PI / 3); // Rebote oro rosa
    addPanel("#e9d5ff", 1.9, [3.2, 1.8, 2.2], [4.0, 2.6], 0, -Math.PI * 0.65); // Relleno lavanda
    addPanel("#3b0764", 0.6, [0, -2.5, 0], [7.0, 7.0], -Math.PI / 2, 0); // Suelo contraste

    this._envRT = pmrem.fromScene(envScene, 0.04);
    this._scene.environment = this._envRT.texture;
    this._scene.environmentIntensity = 0.85;
    pmrem.dispose();
    tempGeos.forEach((g) => g.dispose());
    tempMats.forEach((m) => m.dispose());

    const hemi = new THREE.HemisphereLight("#ffffff", "#e9d5ff", 1.1);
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
    key.shadow.bias = -0.0003;
    key.shadow.normalBias = 0.0008;
    this._scene.add(key);

    // Contraluz oro rosa sutil para perfilar metales y bordes biselados
    const rim = new THREE.DirectionalLight("#f472b6", 0.65);
    rim.position.set(-0.26, 0.18, -0.22);
    this._scene.add(rim);
  }

  _buildMetricFloor() {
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

  _createMaterials() {
    return {
      amatista: new THREE.MeshStandardMaterial({ color: "#7e22ce", roughness: 0.32, metalness: 0.25 }),
      orquidea: new THREE.MeshStandardMaterial({ color: "#9333ea", roughness: 0.32, metalness: 0.25 }),
      ciruela: new THREE.MeshStandardMaterial({ color: "#3b0764", roughness: 0.54, metalness: 0.24 }),
      grafito: new THREE.MeshStandardMaterial({ color: "#231438", roughness: 0.65, metalness: 0.18 }),
      oroRosa: new THREE.MeshStandardMaterial({ color: "#f472b6", roughness: 0.26, metalness: 0.72 }),
      oroRosaIntenso: new THREE.MeshStandardMaterial({ color: "#ec4899", roughness: 0.26, metalness: 0.72 }),
      cromo: new THREE.MeshStandardMaterial({ color: "#e2e8f0", roughness: 0.14, metalness: 0.90 }),
      cristal: new THREE.MeshPhysicalMaterial({
        color: "#e9d5ff",
        roughness: 0.08,
        metalness: 0.05,
        transparent: true,
        opacity: 0.34,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        reflectivity: 0.92,
        side: THREE.DoubleSide,
      }),
    };
  }

  _extrudeCenteredX(shape, widthX, bevel = 0.0004, curveSegments = 16) {
    const innerDepth = Math.max(0.0004, widthX - bevel * 2);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: innerDepth,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 2,
      curveSegments,
    });
    // Shape XY -> tras rotateY(-PI/2): shape.x -> +Z, shape.y -> +Y, extrude +Z -> -X
    geo.rotateY(-Math.PI / 2);
    geo.translate(innerDepth * 0.5, 0, 0);
    geo.computeVertexNormals();
    return geo;
  }

  _extrudeVerticalY(shape, heightY, bevel = 0.0008, curveSegments = 18) {
    const innerDepth = Math.max(0.0006, heightY - bevel * 2);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: innerDepth,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 2,
      curveSegments,
    });
    // Shape XY (x=X, y=-Z) -> rotateX(-PI/2): x->X, y->Z, z_extrude->+Y
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, bevel, 0);
    geo.computeVertexNormals();
    return geo;
  }

  _roundedRectShape(x0, z0, x1, z1, rFront = 0.004, rRear = 0.004) {
    const s = new THREE.Shape();
    s.moveTo(x0 + rFront, z0);
    s.lineTo(x1 - rFront, z0);
    s.quadraticCurveTo(x1, z0, x1, z0 + rFront);
    s.lineTo(x1, z1 - rRear);
    s.quadraticCurveTo(x1, z1, x1 - rRear, z1);
    s.lineTo(x0 + rRear, z1);
    s.quadraticCurveTo(x0, z1, x0, z1 - rRear);
    s.lineTo(x0, z0 + rFront);
    s.quadraticCurveTo(x0, z0, x0 + rFront, z0);
    return s;
  }

  _enableShadow(obj) {
    obj.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    return obj;
  }

  _buildVehicleModel() {
    const D = DIMENSIONES_1_64;
    const M = this._createMaterials();
    this._mats = M;

    // Raíz principal con exactamente dos ramas hermanas: `tren_rodaje` y `pivote_torreta`
    this._raizVehiculo = new THREE.Group();
    this._raizVehiculo.name = "excavadora_raiz";
    this._scene.add(this._raizVehiculo);

    this._trenRodaje = this._buildUndercarriage(D, M);
    this._raizVehiculo.add(this._trenRodaje);

    this._pivoteTorreta = new THREE.Group();
    this._pivoteTorreta.name = "pivote_torreta";
    this._pivoteTorreta.position.set(0, D.TORRETA_BASE_Y, 0);
    this._raizVehiculo.add(this._pivoteTorreta);

    this._cuerpoTorreta = this._buildUpperBody(D, M);
    this._pivoteTorreta.add(this._cuerpoTorreta);

    this._cabina = this._buildCab(D, M);
    this._pivoteTorreta.add(this._cabina);

    // Aro acústico animado para comando 10 (excluido de métricas físicas)
    this._aroAcustico = new THREE.Mesh(
      new THREE.TorusGeometry(0.017, 0.0016, 12, 32),
      new THREE.MeshBasicMaterial({ color: "#ec4899", transparent: true, opacity: 0.78 })
    );
    this._aroAcustico.rotation.x = Math.PI / 2;
    this._aroAcustico.position.set(0, D.TORRETA_ALTO + 0.014, -0.016);
    this._aroAcustico.visible = false;
    this._aroAcustico.userData.excludeFromMetrics = true;
    this._pivoteTorreta.add(this._aroAcustico);

    this._buildArmChainAndHydraulics(D, M);
  }

  _buildUndercarriage(D, M) {
    const tren = new THREE.Group();
    tren.name = "tren_rodaje";

    // Medidas exactas de cada oruga: 0.068 (Z) × 0.011 (X) × 0.018 (Y), y_min = 0.002 m
    const zSpan = 0.025; // centros de rueda motriz (-0.025) y tensora (+0.025)
    const rBeltOuter = 0.00745; // +0.00035 bevel = 0.0078 m exterior de banda
    const rBeltInner = 0.0063;
    const beltBevel = 0.00035;

    const beltShape = new THREE.Shape();
    beltShape.absarc(zSpan, 0, rBeltOuter, -Math.PI / 2, Math.PI / 2, false);
    beltShape.absarc(-zSpan, 0, rBeltOuter, Math.PI / 2, (Math.PI * 3) / 2, false);
    beltShape.closePath();

    const beltHole = new THREE.Path();
    beltHole.absarc(zSpan, 0, rBeltInner, -Math.PI / 2, Math.PI / 2, false);
    beltHole.absarc(-zSpan, 0, rBeltInner, Math.PI / 2, (Math.PI * 3) / 2, false);
    beltHole.closePath();
    beltShape.holes.push(beltHole);

    const beltGeo = this._extrudeCenteredX(beltShape, 0.0102, beltBevel, 18);

    // Viga lateral de oruga biselada
    const frameShape = new THREE.Shape();
    frameShape.moveTo(-0.022, -0.0036);
    frameShape.lineTo(0.022, -0.0036);
    frameShape.lineTo(0.025, 0.0008);
    frameShape.lineTo(0.019, 0.0034);
    frameShape.lineTo(-0.019, 0.0034);
    frameShape.lineTo(-0.025, 0.0008);
    frameShape.closePath();
    const sideFrameGeo = this._extrudeCenteredX(frameShape, 0.0086, 0.0004, 8);

    // Geometrías reutilizables de zapatas y rodillos
    const stripGeo = new THREE.BoxGeometry(D.ORUGA_ANCHO, 0.00105, 0.0018);
    const grouserRibGeo = new THREE.BoxGeometry(D.ORUGA_ANCHO * 0.88, 0.00035, 0.00055);
    const wheelRimGeo = new THREE.CylinderGeometry(0.0061, 0.0061, 0.0084, 18);
    wheelRimGeo.rotateZ(Math.PI / 2);
    const hubGeo = new THREE.CylinderGeometry(0.0029, 0.0029, 0.0098, 14);
    hubGeo.rotateZ(Math.PI / 2);
    const toothGeo = new THREE.BoxGeometry(0.0076, 0.0016, 0.0012);
    const rollerBottomGeo = new THREE.CylinderGeometry(0.0023, 0.0023, 0.0088, 12);
    rollerBottomGeo.rotateZ(Math.PI / 2);
    const rollerTopGeo = new THREE.CylinderGeometry(0.0019, 0.0019, 0.0084, 12);
    rollerTopGeo.rotateZ(Math.PI / 2);
    const rollerCapGeo = new THREE.CylinderGeometry(0.0011, 0.0011, 0.0096, 10);
    rollerCapGeo.rotateZ(Math.PI / 2);

    const buildTrack = (name, xCenter, stripsBucket, wheelsBucket) => {
      const group = new THREE.Group();
      group.name = name;
      group.position.set(xCenter, D.DESPEJE_MIN_Y + D.ORUGA_ALTO * 0.5, 0);

      const belt = new THREE.Mesh(beltGeo, M.grafito);
      belt.castShadow = true;
      belt.receiveShadow = true;
      group.add(belt);

      const sideFrame = new THREE.Mesh(sideFrameGeo, M.ciruela);
      sideFrame.castShadow = true;
      sideFrame.receiveShadow = true;
      group.add(sideFrame);

      // Rueda motriz trasera dentada (z = -0.025)
      const sprocket = new THREE.Group();
      sprocket.position.set(0, 0, -zSpan);
      sprocket.userData.radius = 0.0062;
      sprocket.add(new THREE.Mesh(wheelRimGeo, M.ciruela));
      sprocket.add(new THREE.Mesh(hubGeo, M.oroRosa));
      for (let t = 0; t < 10; t += 1) {
        const ang = (t / 10) * Math.PI * 2;
        const tooth = new THREE.Mesh(toothGeo, M.oroRosa);
        tooth.position.set(0, Math.cos(ang) * 0.0062, Math.sin(ang) * 0.0062);
        tooth.rotation.x = -ang;
        sprocket.add(tooth);
      }
      group.add(sprocket);
      wheelsBucket.push(sprocket);

      // Rueda tensora delantera (z = +0.025)
      const idler = new THREE.Group();
      idler.position.set(0, 0, zSpan);
      idler.userData.radius = 0.0062;
      idler.add(new THREE.Mesh(wheelRimGeo, M.ciruela));
      idler.add(new THREE.Mesh(hubGeo, M.oroRosa));
      group.add(idler);
      wheelsBucket.push(idler);

      // 5 rodillos inferiores + 2 rodillos superiores portadores
      for (const zR of [-0.015, -0.0075, 0, 0.0075, 0.015]) {
        const roller = new THREE.Group();
        roller.position.set(0, -0.0046, zR);
        roller.userData.radius = 0.0023;
        roller.add(new THREE.Mesh(rollerBottomGeo, M.grafito));
        roller.add(new THREE.Mesh(rollerCapGeo, M.oroRosa));
        group.add(roller);
        wheelsBucket.push(roller);
      }
      for (const zR of [-0.01, 0.01]) {
        const carrier = new THREE.Group();
        carrier.position.set(0, 0.0046, zR);
        carrier.userData.radius = 0.0019;
        carrier.add(new THREE.Mesh(rollerTopGeo, M.grafito));
        carrier.add(new THREE.Mesh(rollerCapGeo, M.oroRosa));
        group.add(carrier);
        wheelsBucket.push(carrier);
      }

      // 24 zapatas acanaladas recorriendo todo el perfil ovalado cerrado
      const padCount = 24;
      for (let i = 0; i < padCount; i += 1) {
        const padGroup = new THREE.Group();
        const base = new THREE.Mesh(stripGeo, M.ciruela);
        base.castShadow = true;
        const rib = new THREE.Mesh(grouserRibGeo, M.grafito);
        rib.position.y = 0.0005;
        padGroup.add(base, rib);
        group.add(padGroup);
        stripsBucket.push(padGroup);
      }

      return group;
    };

    this._orugaIzq = buildTrack("oruga_izq", -D.SEPARACION_ORUGAS * 0.5, this._treadStripsLeft, this._trackWheelsLeft);
    this._orugaDer = buildTrack("oruga_der", D.SEPARACION_ORUGAS * 0.5, this._treadStripsRight, this._trackWheelsRight);
    tren.add(this._orugaIzq, this._orugaDer);

    // Bastidor central en H
    const bastidorH = new THREE.Group();
    bastidorH.name = "bastidor_h";
    for (const zBeam of [-0.014, 0.014]) {
      const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.0055, 0.0068), M.ciruela);
      crossBeam.position.set(0, 0.012, zBeam);
      bastidorH.add(crossBeam);
    }
    const carbodyShape = this._roundedRectShape(-0.011, -0.016, 0.011, 0.016, 0.003, 0.003);
    const carbody = new THREE.Mesh(this._extrudeVerticalY(carbodyShape, 0.0068, 0.0006, 10), M.ciruela);
    carbody.position.y = 0.0117;
    bastidorH.add(carbody);

    // 4 refuerzos diagonales del bastidor en H
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const gusset = new THREE.Mesh(new THREE.BoxGeometry(0.010, 0.0036, 0.0032), M.grafito);
        gusset.position.set(sx * 0.0115, 0.0135, sz * 0.009);
        gusset.rotation.y = sx * sz * 0.45;
        bastidorH.add(gusset);
      }
    }
    this._enableShadow(bastidorH);
    tren.add(bastidorH);

    // Corona de giro dentada (slew ring) visible entre y = 0.0185 y y = 0.0240
    const corona = new THREE.Group();
    corona.name = "corona_giro";
    const raceLower = new THREE.Mesh(new THREE.CylinderGeometry(0.0156, 0.0162, 0.0018, 28), M.grafito);
    raceLower.position.y = 0.0194;
    corona.add(raceLower);

    const slewGear = new THREE.Mesh(new THREE.CylinderGeometry(0.0144, 0.0144, 0.0026, 28), M.oroRosa);
    slewGear.position.y = 0.0216;
    corona.add(slewGear);

    const slewToothGeo = new THREE.BoxGeometry(0.0015, 0.0024, 0.0014);
    for (let i = 0; i < 24; i += 1) {
      const a = (i / 24) * Math.PI * 2;
      const tooth = new THREE.Mesh(slewToothGeo, M.oroRosaIntenso);
      tooth.position.set(Math.sin(a) * 0.0149, 0.0216, Math.cos(a) * 0.0149);
      tooth.rotation.y = a;
      corona.add(tooth);
    }

    const raceUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.0138, 0.0144, 0.0011, 28), M.ciruela);
    raceUpper.position.y = 0.02345;
    corona.add(raceUpper);

    this._enableShadow(corona);
    tren.add(corona);

    return tren;
  }

  _buildUpperBody(D, M) {
    // Cotas exactas: 0.072 (Z: -0.041..+0.031) × 0.042 (X: -0.021..+0.021) × 0.028 (Y_local: 0.000..0.028)
    const cuerpo = new THREE.Group();
    cuerpo.name = "cuerpo_torreta";

    // Chasis superior + contrapeso redondeado con ExtrudeGeometry biselado
    // Shape(x=X, y=-Z) tras rotateX(-PI/2) -> world Z = -shape.y -> z ∈ [-0.041, +0.031]
    const deckShape = new THREE.Shape();
    deckShape.moveTo(-0.020, -0.030); // X=-0.020, Z=+0.030
    deckShape.lineTo(0.020, -0.030);
    deckShape.lineTo(0.020, 0.028); // Z=-0.028
    deckShape.quadraticCurveTo(0.020, 0.040, 0.009, 0.040); // Curva trasera contrapeso Z=-0.040
    deckShape.lineTo(-0.009, 0.040);
    deckShape.quadraticCurveTo(-0.020, 0.040, -0.020, 0.028);
    deckShape.closePath();

    const deck = new THREE.Mesh(this._extrudeVerticalY(deckShape, 0.0115, 0.001, 20), M.amatista);
    cuerpo.add(deck);

    // Contrapeso trasero elevado con silueta curva en amatista + parachoques ciruela
    const cwShape = new THREE.Shape();
    cwShape.moveTo(-0.0195, 0.021);
    cwShape.lineTo(0.0195, 0.021);
    cwShape.lineTo(0.0195, 0.029);
    cwShape.quadraticCurveTo(0.0195, 0.0398, 0.009, 0.0398);
    cwShape.lineTo(-0.009, 0.0398);
    cwShape.quadraticCurveTo(-0.0195, 0.0398, -0.0195, 0.029);
    cwShape.closePath();
    const cwBody = new THREE.Mesh(this._extrudeVerticalY(cwShape, 0.010, 0.001, 20), M.amatista);
    cwBody.position.y = 0.0095;
    cuerpo.add(cwBody);

    // Franja envolvente oro rosa
    const trimShape = new THREE.Shape();
    trimShape.moveTo(-0.0203, -0.025);
    trimShape.lineTo(0.0203, -0.025);
    trimShape.lineTo(0.0203, 0.028);
    trimShape.quadraticCurveTo(0.0203, 0.0403, 0.009, 0.0403);
    trimShape.lineTo(-0.009, 0.0403);
    trimShape.quadraticCurveTo(-0.0203, 0.0403, -0.0203, 0.028);
    trimShape.closePath();
    const stripe = new THREE.Mesh(this._extrudeVerticalY(trimShape, 0.0026, 0.0005, 18), M.oroRosa);
    stripe.position.y = 0.0082;
    cuerpo.add(stripe);

    // Capó del motor biselado sobre cubierta trasera/derecha
    const hoodShape = this._roundedRectShape(-0.017, 0.004, 0.017, 0.034, 0.003, 0.005);
    const hood = new THREE.Mesh(this._extrudeVerticalY(hoodShape, 0.0072, 0.0009, 12), M.orquidea);
    hood.position.y = 0.0165;
    cuerpo.add(hood);

    // 6 rejillas de ventilación en relieve sobre el capó
    for (let i = 0; i < 6; i += 1) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.0009, 0.0016), M.grafito);
      slat.position.set(0, 0.0239, -0.010 - i * 0.0035);
      cuerpo.add(slat);
    }

    // Módulo hidráulico derecho (al lado de la cabina)
    const sideDeckShape = this._roundedRectShape(0.001, -0.022, 0.0185, 0.004, 0.0025, 0.0025);
    const sideDeck = new THREE.Mesh(this._extrudeVerticalY(sideDeckShape, 0.0065, 0.0008, 10), M.orquidea);
    sideDeck.position.y = 0.011;
    cuerpo.add(sideDeck);

    // Orejas frontales de montaje del brazo en x = BRAZO_PIVOTE_X_LOCAL (0.007)
    const earShape = new THREE.Shape();
    earShape.moveTo(0.009, 0.005);
    earShape.lineTo(0.0255, 0.0085);
    earShape.lineTo(0.0255, 0.0175);
    earShape.lineTo(0.009, 0.019);
    earShape.closePath();
    const earGeo = this._extrudeCenteredX(earShape, 0.0024, 0.0003, 6);
    for (const sx of [-1, 1]) {
      const ear = new THREE.Mesh(earGeo, M.ciruela);
      ear.position.set(D.BRAZO_PIVOTE_X_LOCAL + sx * 0.0062, 0, 0);
      cuerpo.add(ear);
    }

    // Tubo de escape vertical (tope exacto en y_local = 0.0280 -> altura total torreta 0.028 m)
    const exhaustPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.0014, 0.0016, 0.0075, 12), M.grafito);
    exhaustPipe.position.set(0.011, 0.02425, -0.025);
    cuerpo.add(exhaustPipe);

    const exhaustGuard = new THREE.Mesh(new THREE.CylinderGeometry(0.0021, 0.0021, 0.0042, 12, 1, true), M.oroRosa);
    exhaustGuard.position.set(0.011, 0.0235, -0.025);
    cuerpo.add(exhaustGuard);

    // Pasamanos finos oro rosa (lado derecho + borde trasero)
    const railPostGeo = new THREE.CylinderGeometry(0.00055, 0.00055, 0.009, 8);
    const sideRailBar = new THREE.Mesh(new THREE.CylinderGeometry(0.0006, 0.0006, 0.029, 8), M.oroRosa);
    sideRailBar.rotation.x = Math.PI / 2;
    sideRailBar.position.set(0.0195, 0.0215, -0.014);
    cuerpo.add(sideRailBar);
    for (const zPost of [-0.028, -0.014, 0.0]) {
      const post = new THREE.Mesh(railPostGeo, M.oroRosa);
      post.position.set(0.0195, 0.017, zPost);
      cuerpo.add(post);
    }

    // LED de energía (verde menta encendido / gris apagado)
    this._ledEnergiaMat = new THREE.MeshStandardMaterial({
      color: "#10b981",
      emissive: "#10b981",
      emissiveIntensity: 1.4,
      roughness: 0.25,
    });
    const ledBezel = new THREE.Mesh(new THREE.CylinderGeometry(0.0024, 0.0026, 0.0016, 12), M.grafito);
    ledBezel.position.set(-0.012, 0.0242, -0.029);
    cuerpo.add(ledBezel);
    const ledEnergia = new THREE.Mesh(new THREE.SphereGeometry(0.0017, 12, 12), this._ledEnergiaMat);
    ledEnergia.position.set(-0.012, 0.0254, -0.029);
    cuerpo.add(ledEnergia);

    this._enableShadow(cuerpo);
    return cuerpo;
  }

  _buildCab(D, M) {
    // Cotas exactas de cabina: 0.032 (Z) × 0.020 (X) × 0.028 (Y)
    // Local: X ∈ [-0.010, +0.010], Y ∈ [-0.014, +0.014], Z ∈ [-0.016, +0.016]
    const cab = new THREE.Group();
    cab.name = "cabina";
    cab.position.set(-0.0105, 0.020, 0.008);

    const halfX = D.CABINA_ANCHO * 0.5; // 0.010
    const halfY = D.CABINA_ALTO * 0.5; // 0.014
    const halfZ = D.CABINA_LARGO * 0.5; // 0.016

    // Suelo y faldón inferior
    const cabFloor = new THREE.Mesh(new THREE.BoxGeometry(D.CABINA_ANCHO, 0.0022, D.CABINA_LARGO), M.ciruela);
    cabFloor.position.set(0, -halfY + 0.0011, 0);
    cab.add(cabFloor);

    const cabSkirt = new THREE.Mesh(new THREE.BoxGeometry(D.CABINA_ANCHO - 0.0004, 0.0052, D.CABINA_LARGO - 0.0004), M.amatista);
    cabSkirt.position.set(0, -halfY + 0.0046, 0);
    cab.add(cabSkirt);

    // Postes delgados ROPS/FOPS (4 esquinas + 2 refuerzos medios)
    const postH = 0.0165;
    const postY = -halfY + 0.0072 + postH * 0.5;
    const postGeo = new THREE.BoxGeometry(0.0018, postH, 0.0018);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const post = new THREE.Mesh(postGeo, M.ciruela);
        post.position.set(sx * (halfX - 0.0009), postY, sz * (halfZ - 0.0009));
        cab.add(post);
      }
      const midPost = new THREE.Mesh(new THREE.BoxGeometry(0.0014, postH, 0.0014), M.ciruela);
      midPost.position.set(sx * (halfX - 0.0008), postY, -0.001);
      cab.add(midPost);
    }

    // Techo biselado ROPS + moldura oro rosa
    const roofShape = this._roundedRectShape(-halfX + 0.0008, -halfZ + 0.0008, halfX - 0.0008, halfZ - 0.0008, 0.0022, 0.0022);
    const roof = new THREE.Mesh(this._extrudeVerticalY(roofShape, 0.0024, 0.0008, 10), M.ciruela);
    roof.position.y = halfY - 0.0046;
    cab.add(roof);

    const roofRim = new THREE.Mesh(new THREE.BoxGeometry(D.CABINA_ANCHO - 0.0008, 0.001, D.CABINA_LARGO - 0.0008), M.oroRosa);
    roofRim.position.set(0, halfY - 0.0048, 0);
    cab.add(roofRim);

    // Cristales translúcidos tintados lavanda (MeshPhysicalMaterial)
    const glassFront = new THREE.Mesh(new THREE.PlaneGeometry(D.CABINA_ANCHO - 0.0026, 0.0155), M.cristal);
    glassFront.position.set(0, postY, halfZ - 0.0007);
    cab.add(glassFront);

    const glassRear = new THREE.Mesh(new THREE.PlaneGeometry(D.CABINA_ANCHO - 0.0026, 0.0145), M.cristal);
    glassRear.position.set(0, postY, -halfZ + 0.0007);
    cab.add(glassRear);

    for (const sx of [-1, 1]) {
      const glassSide = new THREE.Mesh(new THREE.PlaneGeometry(D.CABINA_LARGO - 0.003, 0.015), M.cristal);
      glassSide.rotation.y = Math.PI / 2;
      glassSide.position.set(sx * (halfX - 0.0007), postY, 0);
      cab.add(glassSide);
    }

    // Interior visible: asiento del operador, tablero y dos mini-joysticks
    const seatBase = new THREE.Mesh(new THREE.BoxGeometry(0.0085, 0.0032, 0.008), M.grafito);
    seatBase.position.set(0, -0.0052, -0.0035);
    const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.009, 0.0025), M.grafito);
    seatBack.position.set(0, 0.0002, -0.0072);
    seatBack.rotation.x = -0.15;
    const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.0052, 0.0032, 0.002), M.oroRosa);
    headrest.position.set(0, 0.0056, -0.008);
    cab.add(seatBase, seatBack, headrest);

    const consoleBox = new THREE.Mesh(new THREE.BoxGeometry(0.011, 0.0046, 0.0042), M.ciruela);
    consoleBox.position.set(0, -0.0048, 0.0095);
    const screenMat = new THREE.MeshBasicMaterial({ color: "#e879f9" });
    const miniScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.0048, 0.0026), screenMat);
    miniScreen.position.set(0, -0.0032, 0.0073);
    miniScreen.rotation.y = Math.PI;
    cab.add(consoleBox, miniScreen);

    const stickGeo = new THREE.CylinderGeometry(0.00045, 0.00045, 0.0045, 8);
    const knobGeo = new THREE.SphereGeometry(0.00085, 8, 8);
    for (const sx of [-1, 1]) {
      const stick = new THREE.Mesh(stickGeo, M.grafito);
      stick.position.set(sx * 0.0048, -0.002, 0.0022);
      stick.rotation.x = 0.18;
      const knob = new THREE.Mesh(knobGeo, M.oroRosa);
      knob.position.set(sx * 0.0048, 0.0003, 0.0026);
      cab.add(stick, knob);
    }

    // Baliza superior (culmina exactamente en y = +halfY = +0.014 -> altura cabina 0.028 m)
    const beaconBase = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0025, 0.0012, 12), M.grafito);
    beaconBase.position.set(-0.0045, halfY - 0.0016, -0.009);
    const beaconDome = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0015, 0.0019, 0.0014, 12),
      new THREE.MeshStandardMaterial({
        color: "#f472b6",
        emissive: "#ec4899",
        emissiveIntensity: 0.75,
        roughness: 0.2,
      })
    );
    beaconDome.position.set(-0.0045, halfY - 0.0007, -0.009);
    cab.add(beaconBase, beaconDome);

    // Faro LED frontal + haz volumétrico (excluido de métricas físicas)
    this._ledFaroMat = new THREE.MeshStandardMaterial({
      color: "#fdf2f8",
      emissive: "#f472b6",
      emissiveIntensity: 0.12,
      roughness: 0.15,
    });
    const faroHousing = new THREE.Mesh(new THREE.BoxGeometry(0.0048, 0.0028, 0.0022), M.ciruela);
    faroHousing.position.set(0.0035, halfY - 0.0036, halfZ - 0.0014);
    const faroLens = new THREE.Mesh(new THREE.CylinderGeometry(0.0013, 0.0013, 0.0012, 14), this._ledFaroMat);
    faroLens.rotation.x = Math.PI / 2;
    faroLens.position.set(0.0035, halfY - 0.0036, halfZ - 0.0006);
    cab.add(faroHousing, faroLens);

    const beamGeo = new THREE.ConeGeometry(0.020, 0.082, 20, 1, true);
    beamGeo.translate(0, -0.041, 0);
    beamGeo.rotateX(-Math.PI / 2);
    this._hazFaro = new THREE.Mesh(
      beamGeo,
      new THREE.MeshBasicMaterial({
        color: "#fbcfe8",
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this._hazFaro.position.set(0.0035, halfY - 0.0036, halfZ + 0.0004);
    this._hazFaro.visible = false;
    this._hazFaro.userData.excludeFromMetrics = true;
    cab.add(this._hazFaro);

    this._enableShadow(cab);
    // Cristales no proyectan sombra sólida opaca
    glassFront.castShadow = false;
    glassRear.castShadow = false;
    return cab;
  }

  _buildArmChainAndHydraulics(D, M) {
    // 1. Brazo principal tipo cuello de cisne (longitud entre pasadores = 0.074 m)
    this._pivoteBrazo = new THREE.Group();
    this._pivoteBrazo.name = "pivote_brazo";
    this._pivoteBrazo.position.set(D.BRAZO_PIVOTE_X_LOCAL, D.BRAZO_PIVOTE_Y_LOCAL, D.BRAZO_PIVOTE_Z_LOCAL);
    this._pivoteTorreta.add(this._pivoteBrazo);

    const boomShape = new THREE.Shape();
    boomShape.moveTo(-0.003, -0.0038);
    boomShape.quadraticCurveTo(0.015, 0.0005, 0.032, 0.0072);
    boomShape.quadraticCurveTo(0.052, 0.0045, D.BRAZO_LARGO + 0.0025, -0.0024);
    boomShape.quadraticCurveTo(D.BRAZO_LARGO + 0.004, 0.000, D.BRAZO_LARGO + 0.0022, 0.0028);
    boomShape.quadraticCurveTo(0.050, 0.0115, 0.032, 0.0142);
    boomShape.quadraticCurveTo(0.014, 0.0082, -0.003, 0.0038);
    boomShape.closePath();

    const boomMesh = new THREE.Mesh(this._extrudeCenteredX(boomShape, 0.0094, 0.00045, 22), M.amatista);
    this._pivoteBrazo.add(boomMesh);

    // Paneles laterales rehundidos en orquídea
    const boomSideShape = new THREE.Shape();
    boomSideShape.moveTo(0.004, 0.000);
    boomSideShape.quadraticCurveTo(0.032, 0.0095, 0.066, 0.0002);
    boomSideShape.lineTo(0.066, 0.0034);
    boomSideShape.quadraticCurveTo(0.032, 0.0124, 0.004, 0.0028);
    boomSideShape.closePath();
    const boomSide = new THREE.Mesh(this._extrudeCenteredX(boomSideShape, 0.0098, 0.0002, 16), M.orquidea);
    this._pivoteBrazo.add(boomSide);

    // Oreja superior del brazo (anclaje cilindro de balancín)
    const boomEar = new THREE.Mesh(new THREE.BoxGeometry(0.0056, 0.0055, 0.007), M.ciruela);
    boomEar.position.set(0, 0.0145, 0.030);
    this._pivoteBrazo.add(boomEar);

    // Soportes laterales de cilindros de brazo
    const boomAnchorBar = new THREE.Mesh(new THREE.CylinderGeometry(0.0018, 0.0018, 0.0142, 12), M.oroRosa);
    boomAnchorBar.rotation.z = Math.PI / 2;
    boomAnchorBar.position.set(0, 0.0038, 0.030);
    this._pivoteBrazo.add(boomAnchorBar);

    // Mangueras hidráulicas discretas sobre el brazo
    const hoseCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.0026, 0.0045, 0.002),
      new THREE.Vector3(-0.0026, 0.0138, 0.025),
      new THREE.Vector3(-0.0026, 0.0112, 0.052),
      new THREE.Vector3(-0.0026, 0.0035, 0.070),
    ]);
    const hoseMesh = new THREE.Mesh(new THREE.TubeGeometry(hoseCurve, 18, 0.00065, 6, false), M.grafito);
    this._pivoteBrazo.add(hoseMesh);

    const pinGeo = new THREE.CylinderGeometry(0.0027, 0.0027, 0.0132, 14);
    pinGeo.rotateZ(Math.PI / 2);
    this._pivoteBrazo.add(new THREE.Mesh(pinGeo, M.oroRosa));

    // 2. Balancín ahusado (`pivote_balancin`, longitud entre pasadores = 0.044 m)
    this._pivoteBalancin = new THREE.Group();
    this._pivoteBalancin.name = "pivote_balancin";
    this._pivoteBalancin.position.set(0, 0, D.BRAZO_LARGO);
    this._pivoteBrazo.add(this._pivoteBalancin);

    this._pivoteBalancin.add(new THREE.Mesh(pinGeo, M.oroRosa));

    const stickShape = new THREE.Shape();
    stickShape.moveTo(-0.0032, -0.0032);
    stickShape.lineTo(D.BALANCIN_LARGO + 0.0018, -0.0024);
    stickShape.lineTo(D.BALANCIN_LARGO + 0.0018, 0.0024);
    stickShape.lineTo(0.004, 0.0042);
    stickShape.lineTo(-0.0015, 0.0064); // Oreja trasera: garantiza alto total exacto 0.080 m
    stickShape.lineTo(-0.0038, 0.0035);
    stickShape.closePath();

    const stickMesh = new THREE.Mesh(this._extrudeCenteredX(stickShape, 0.0078, 0.0003, 10), M.amatista);
    this._pivoteBalancin.add(stickMesh);

    const stickEarSupport = new THREE.Mesh(new THREE.BoxGeometry(0.0046, 0.0038, 0.0055), M.ciruela);
    stickEarSupport.position.set(0, 0.0044, 0.012);
    this._pivoteBalancin.add(stickEarSupport);

    const stickHoseCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.0024, 0.0038, 0.003),
      new THREE.Vector3(0.0024, 0.0042, 0.022),
      new THREE.Vector3(0.0024, 0.0026, 0.040),
    ]);
    this._pivoteBalancin.add(new THREE.Mesh(new THREE.TubeGeometry(stickHoseCurve, 10, 0.00055, 6, false), M.grafito));

    // 3. Cucharón curvo hueco con 5 dientes cónicos cromados (`0.026 × 0.022 × 0.020 m`)
    this._pivoteCucharon = new THREE.Group();
    this._pivoteCucharon.name = "pivote_cucharon";
    this._pivoteCucharon.position.set(0, 0, D.BALANCIN_LARGO);
    this._pivoteBalancin.add(this._pivoteCucharon);

    const pinStickGeo = new THREE.CylinderGeometry(0.0023, 0.0023, 0.0115, 14);
    pinStickGeo.rotateZ(Math.PI / 2);
    this._pivoteCucharon.add(new THREE.Mesh(pinStickGeo, M.oroRosa));

    this._cucharon = new THREE.Group();
    this._cucharon.name = "cucharon";
    this._pivoteCucharon.add(this._cucharon);

    // Casco curvo en C: X ∈ [-0.010, +0.010], Y ∈ [-0.013, +0.007], Z ∈ [-0.003, +0.023]
    const shellShape = new THREE.Shape();
    shellShape.moveTo(0.006, 0.0045);
    shellShape.lineTo(-0.0012, 0.0045);
    shellShape.quadraticCurveTo(-0.0041, -0.004, -0.0014, -0.0104);
    shellShape.quadraticCurveTo(0.003, -0.01275, 0.0175, -0.01275);
    shellShape.lineTo(0.0175, -0.0101);
    shellShape.quadraticCurveTo(0.0045, -0.0101, 0.0012, -0.0085);
    shellShape.quadraticCurveTo(-0.0008, -0.0035, 0.0015, 0.0025);
    shellShape.lineTo(0.006, 0.0025);
    shellShape.closePath();
    const shellGeo = this._extrudeCenteredX(shellShape, 0.0202, 0.00025, 18);
    this._cucharon.add(new THREE.Mesh(shellGeo, M.amatista));

    // Cuchillas laterales biseladas (llevan el ancho total a 0.0220 m exacto)
    const cheekShape = new THREE.Shape();
    cheekShape.moveTo(-0.001, 0.0068);
    cheekShape.lineTo(0.0065, 0.0068);
    cheekShape.lineTo(0.0085, 0.0005);
    cheekShape.lineTo(0.0175, -0.0104);
    cheekShape.lineTo(0.0175, -0.0126);
    cheekShape.lineTo(0.0015, -0.0120);
    cheekShape.quadraticCurveTo(-0.0032, -0.005, -0.001, 0.0068);
    cheekShape.closePath();
    const cheekGeo = this._extrudeCenteredX(cheekShape, 0.0017, 0.0002, 12);
    for (const sx of [-1, 1]) {
      const cheek = new THREE.Mesh(cheekGeo, M.ciruela);
      cheek.position.x = sx * (D.CUCHARON_ANCHO * 0.5 - 0.00085);
      this._cucharon.add(cheek);
    }

    // Barra de corte frontal + 5 dientes cónicos afilados (punta en z = +0.0230 -> largo 0.0260 m)
    const cuttingEdge = new THREE.Mesh(new THREE.BoxGeometry(D.CUCHARON_ANCHO - 0.0012, 0.0023, 0.0026), M.ciruela);
    cuttingEdge.position.set(0, -0.0115, 0.0168);
    this._cucharon.add(cuttingEdge);

    const adapterGeo = new THREE.BoxGeometry(0.0024, 0.0023, 0.0026);
    const toothGeo = new THREE.ConeGeometry(0.00125, 0.0048, 8);
    toothGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 5; i += 1) {
      const xTooth = -0.008 + i * 0.004;
      const adapter = new THREE.Mesh(adapterGeo, M.ciruela);
      adapter.position.set(xTooth, -0.0114, 0.0185);
      const tooth = new THREE.Mesh(toothGeo, M.cromo);
      tooth.position.set(xTooth, -0.0114, 0.0206); // Punta: 0.0206 + 0.0024 = 0.0230 m
      this._cucharon.add(adapter, tooth);
    }

    // Pasador superior de cilindro en cucharón
    const bucketPinTop = new THREE.Mesh(new THREE.CylinderGeometry(0.0014, 0.0014, 0.011, 10), M.oroRosa);
    bucketPinTop.rotation.z = Math.PI / 2;
    bucketPinTop.position.set(0, 0.0046, 0.006);
    this._cucharon.add(bucketPinTop);

    this._enableShadow(this._pivoteBrazo);

    // 4. 4 cilindros hidráulicos telescópicos (hijos de pivote_torreta, alineados con lookAt)
    this._registerHydraulic(
      "cilindro_brazo_izq",
      this._pivoteTorreta,
      new THREE.Vector3(0.0014, 0.007, 0.0265),
      this._pivoteBrazo,
      new THREE.Vector3(-0.006, 0.0038, 0.030),
      M.grafito,
      M.cromo,
      M.oroRosa
    );
    this._registerHydraulic(
      "cilindro_brazo_der",
      this._pivoteTorreta,
      new THREE.Vector3(0.0126, 0.007, 0.0265),
      this._pivoteBrazo,
      new THREE.Vector3(0.006, 0.0038, 0.030),
      M.grafito,
      M.cromo,
      M.oroRosa
    );
    this._registerHydraulic(
      "cilindro_balancin",
      this._pivoteBrazo,
      new THREE.Vector3(0, 0.0155, 0.030),
      this._pivoteBalancin,
      new THREE.Vector3(0, 0.0056, -0.0015),
      M.grafito,
      M.cromo,
      M.oroRosa
    );
    this._registerHydraulic(
      "cilindro_cucharon",
      this._pivoteBalancin,
      new THREE.Vector3(0, 0.0055, 0.012),
      this._cucharon,
      new THREE.Vector3(0, 0.0046, 0.006),
      M.grafito,
      M.cromo,
      M.oroRosa
    );
  }

  _registerHydraulic(name, parentA, localA, parentB, localB, barrelMat, rodMat, collarMat) {
    const anchorA = new THREE.Object3D();
    anchorA.position.copy(localA);
    parentA.add(anchorA);

    const anchorB = new THREE.Object3D();
    anchorB.position.copy(localB);
    parentB.add(anchorB);

    const group = new THREE.Group();
    group.name = name;

    // Geometrías unitarias orientadas a lo largo de +Z (desde z=0 hasta z=1) para usar lookAt(worldPosB)
    const barrelGeo = new THREE.CylinderGeometry(0.0022, 0.0022, 1, 12);
    barrelGeo.rotateX(Math.PI / 2);
    barrelGeo.translate(0, 0, 0.5);
    const barrel = new THREE.Mesh(barrelGeo, barrelMat);
    barrel.castShadow = true;

    const collarGeo = new THREE.CylinderGeometry(0.00255, 0.00255, 0.0018, 12);
    collarGeo.rotateX(Math.PI / 2);
    const collar = new THREE.Mesh(collarGeo, collarMat);

    const rodGeo = new THREE.CylinderGeometry(0.00125, 0.00125, 1, 12);
    rodGeo.rotateX(Math.PI / 2);
    rodGeo.translate(0, 0, 0.5);
    const rod = new THREE.Mesh(rodGeo, rodMat);
    rod.castShadow = true;

    const clevis = new THREE.Mesh(new THREE.SphereGeometry(0.0021, 10, 10), collarMat);
    group.add(barrel, collar, rod, clevis);
    this._pivoteTorreta.add(group);

    this._hydraulics.push({ anchorA, anchorB, group, barrel, collar, rod });
  }

  _updateHydraulics() {
    const worldA = new THREE.Vector3();
    const worldB = new THREE.Vector3();
    const localA = new THREE.Vector3();

    for (const cyl of this._hydraulics) {
      cyl.anchorA.getWorldPosition(worldA);
      cyl.anchorB.getWorldPosition(worldB);

      const len = Math.max(0.004, worldA.distanceTo(worldB));
      localA.copy(worldA);
      this._pivoteTorreta.worldToLocal(localA);

      cyl.group.position.copy(localA);
      cyl.group.lookAt(worldB);

      const barrelLen = len * 0.54;
      cyl.barrel.scale.set(1, 1, barrelLen);
      cyl.collar.position.set(0, 0, barrelLen);

      const rodLen = len * 0.52;
      cyl.rod.scale.set(1, 1, rodLen);
      cyl.rod.position.set(0, 0, len - rodLen);
    }
  }

  _updateTreads(strips, wheels, offsetMeters) {
    const zSpan = 0.025;
    const rPad = 0.00832; // +0.000675 de zapata/nervadura -> cara exterior en 0.008995 m (minY = 0.0020 m)
    const straight = zSpan * 2;
    const arc = Math.PI * rPad;
    const perimeter = straight * 2 + arc * 2;
    const count = strips.length;

    for (let i = 0; i < count; i += 1) {
      const s = (((i / count) * perimeter + offsetMeters) % perimeter + perimeter) % perimeter;
      let z = 0;
      let y = 0;
      let rotX = 0;

      if (s < straight) {
        // Tramo superior hacia adelante (+Z)
        z = -zSpan + s;
        y = rPad;
        rotX = 0;
      } else if (s < straight + arc) {
        // Semicírculo delantero
        const a = (s - straight) / rPad; // 0 (arriba) -> PI (abajo)
        z = zSpan + Math.sin(a) * rPad;
        y = Math.cos(a) * rPad;
        rotX = a;
      } else if (s < straight * 2 + arc) {
        // Tramo inferior hacia atrás (-Z)
        const d = s - (straight + arc);
        z = zSpan - d;
        y = -rPad;
        rotX = Math.PI;
      } else {
        // Semicírculo trasero
        const a = (s - (straight * 2 + arc)) / rPad; // 0 (abajo) -> PI (arriba)
        z = -zSpan - Math.sin(a) * rPad;
        y = -Math.cos(a) * rPad;
        rotX = Math.PI + a;
      }

      strips[i].position.set(0, y, z);
      strips[i].rotation.x = rotX;
    }

    for (const w of wheels) {
      const r = w.userData.radius || 0.005;
      w.rotation.x = offsetMeters / r;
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

    // 1. La raíz se posiciona y rota únicamente en bloque cuando el comando es diagonal (7/8)
    this._raizVehiculo.position.set(state.x, 0, state.z);
    this._raizVehiculo.rotation.y = state.rumboRad;
    this._trenRodaje.rotation.y = 0;

    // 2. Únicamente `pivote_torreta` gira en Y (-150° a +150°)
    this._pivoteTorreta.rotation.y = state.torretaDeg * D2R;

    // En Three.js, rotar alrededor de X negativo levanta el brazo (+Z hacia +Y)
    this._pivoteBrazo.rotation.x = -state.brazoDeg * D2R;
    this._pivoteBalancin.rotation.x = -state.balancinDeg * D2R;
    this._pivoteCucharon.rotation.x = -state.cucharonDeg * D2R;

    this._updateTreads(this._treadStripsLeft, this._trackWheelsLeft, state.desplazamientoOrugaIzq);
    this._updateTreads(this._treadStripsRight, this._trackWheelsRight, state.desplazamientoOrugaDer);

    // Luces, energía y aro acústico
    this._hazFaro.visible = Boolean(state.encendido && state.luces);
    this._ledFaroMat.emissiveIntensity = state.encendido && state.luces ? 1.85 : 0.12;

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

  _measureWorldBox(rootObj) {
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    rootObj.traverse((node) => {
      if (node.userData?.excludeFromMetrics) {
        return;
      }
      if (node.isMesh && node.geometry?.attributes?.position) {
        const pos = node.geometry.attributes.position;
        for (let i = 0; i < pos.count; i += 1) {
          v.fromBufferAttribute(pos, i).applyMatrix4(node.matrixWorld);
          box.expandByPoint(v);
        }
      }
    });
    const size = new THREE.Vector3();
    box.getSize(size);
    return {
      largo: Number(size.z.toFixed(4)),
      ancho: Number(size.x.toFixed(4)),
      alto: Number(size.y.toFixed(4)),
      minY: Number(box.min.y.toFixed(4)),
      maxY: Number(box.max.y.toFixed(4)),
      minZ: Number(box.min.z.toFixed(4)),
      maxZ: Number(box.max.z.toFixed(4)),
    };
  }

  _measureLocalBox(rootObj) {
    const box = new THREE.Box3();
    const meshBox = new THREE.Box3();
    const invRoot = new THREE.Matrix4().copy(rootObj.matrixWorld).invert();
    const relMat = new THREE.Matrix4();
    rootObj.traverse((node) => {
      if (node.userData?.excludeFromMetrics) {
        return;
      }
      if (node.isMesh && node.geometry) {
        node.geometry.computeBoundingBox();
        if (node.geometry.boundingBox) {
          relMat.multiplyMatrices(invRoot, node.matrixWorld);
          meshBox.copy(node.geometry.boundingBox).applyMatrix4(relMat);
          box.union(meshBox);
        }
      }
    });
    const size = new THREE.Vector3();
    box.getSize(size);
    return {
      largo: Number(size.z.toFixed(4)),
      ancho: Number(size.x.toFixed(4)),
      alto: Number(size.y.toFixed(4)),
    };
  }

  /** Autodiagnóstico en vivo con THREE.Box3().setFromObject(...) para auditoría 1:64. */
  getMetrics() {
    this._raizVehiculo.updateMatrixWorld(true);
    const totalBox = new THREE.Box3().setFromObject(this._raizVehiculo);
    const totalSize = new THREE.Vector3();
    totalBox.getSize(totalSize);

    const pBrazo = new THREE.Vector3();
    const pBalancin = new THREE.Vector3();
    const pCucharon = new THREE.Vector3();
    this._pivoteBrazo.getWorldPosition(pBrazo);
    this._pivoteBalancin.getWorldPosition(pBalancin);
    this._pivoteCucharon.getWorldPosition(pCucharon);

    const cIzq = new THREE.Vector3();
    const cDer = new THREE.Vector3();
    this._orugaIzq.getWorldPosition(cIzq);
    this._orugaDer.getWorldPosition(cDer);

    const structuralTotal = this._measureWorldBox(this._raizVehiculo);

    return {
      total: {
        largo: structuralTotal.largo,
        ancho: structuralTotal.ancho,
        alto: structuralTotal.alto,
        minY: structuralTotal.minY,
        maxY: structuralTotal.maxY,
        box3RawMinY: Number(totalBox.min.y.toFixed(4)),
        box3RawSize: {
          largo: Number(totalSize.z.toFixed(4)),
          ancho: Number(totalSize.x.toFixed(4)),
          alto: Number(totalSize.y.toFixed(4)),
        },
      },
      oruga_izq: this._measureWorldBox(this._orugaIzq),
      oruga_der: this._measureWorldBox(this._orugaDer),
      tren_rodaje: this._measureWorldBox(this._trenRodaje),
      cuerpo_torreta: this._measureLocalBox(this._cuerpoTorreta),
      cabina: this._measureLocalBox(this._cabina),
      cucharon: {
        local: this._measureLocalBox(this._cucharon),
        world: this._measureWorldBox(this._cucharon),
      },
      distancias: {
        brazoPinToPin: Number(pBrazo.distanceTo(pBalancin).toFixed(4)),
        balancinPinToPin: Number(pBalancin.distanceTo(pCucharon).toFixed(4)),
        separacionOrugas: Number(cIzq.distanceTo(cDer).toFixed(4)),
      },
      rotaciones: {
        excavadoraRaizRotationY: Number(this._raizVehiculo.rotation.y.toFixed(6)),
        excavadoraRaizDeg: Number(((this._raizVehiculo.rotation.y * 180) / Math.PI).toFixed(2)),
        trenRodajeRotationY: Number(this._trenRodaje.rotation.y.toFixed(6)),
        pivoteTorretaRotationY: Number(this._pivoteTorreta.rotation.y.toFixed(6)),
        pivoteTorretaDeg: Number(((this._pivoteTorreta.rotation.y * 180) / Math.PI).toFixed(2)),
      },
      posicion: {
        x: Number(this._raizVehiculo.position.x.toFixed(4)),
        z: Number(this._raizVehiculo.position.z.toFixed(4)),
      },
      despejeOk: structuralTotal.minY >= 0.00199,
    };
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
    this._envRT?.dispose();
    this._renderer?.dispose();
  }
}
