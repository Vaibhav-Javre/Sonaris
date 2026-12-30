/* global THREE */
(() => {
  'use strict';

  // ---------------------------------------------------------------------------
  // Config
  // ---------------------------------------------------------------------------
  const WORLD_SIZE = 280;
  const TERRAIN_SEGS = 140;
  const SPEED_OF_SOUND_MS = 343;
  const WAVE_VISUAL_SPEED = 40;
  const HQ_POS = { x: 0, z: 0 };
  const BASE_LAT = 34.0522;
  const BASE_LON = 74.8010;

  const NODE_DEFS = [
    { id: 'NODE-01', x: -34, z: -26 },
    { id: 'NODE-02', x: 32,  z: -30 },
    { id: 'NODE-03', x: 44,  z: 18 },
    { id: 'NODE-04', x: -42, z: 22 },
    { id: 'NODE-05', x: 4,   z: -56 },
    { id: 'NODE-06', x: -8,  z: 52 }
  ];

  const THREAT_PRESETS = [
    { name: 'North-East Ridge',  x: 68,  z: -62 },
    { name: 'West Forest',       x: -78, z: -18 },
    { name: 'South-East Hill',   x: 62,  z: 64 },
    { name: 'North Valley Pass', x: -12, z: -88 }
  ];

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  let placingMode = false;
  let currentShooterPos = { x: THREAT_PRESETS[0].x, z: THREAT_PRESETS[0].z, name: THREAT_PRESETS[0].name };
  let activeShot = null;
  let activePackets = [];
  let activeTdoaLines = [];
  let activeTargetMarker = null;
  let smokeParticles = [];
  let cameraTransition = null;

  const nodes = [];
  const soldiers = [];
  const labels = [];

  // ---------------------------------------------------------------------------
  // Scene, Camera, Renderer
  // ---------------------------------------------------------------------------
  const container = document.getElementById('canvas-container');
  const labelsLayer = document.getElementById('labels-layer');

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9dc2db);
  scene.fog = new THREE.FogExp2(0x9dc2db, 0.0038);

  const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.5, 650);
  camera.position.set(108, 76, 122);

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  container.appendChild(renderer.domElement);

  const controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.maxPolarAngle = Math.PI * 0.475;
  controls.minDistance = 16;
  controls.maxDistance = 240;
  controls.target.set(0, 3, 0);

  // ---------------------------------------------------------------------------
  // Lighting (Realistic crisp daylight)
  // ---------------------------------------------------------------------------
  const hemiLight = new THREE.HemisphereLight(0xe0f2fe, 0x45503a, 0.78);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff1d0, 1.45);
  sunLight.position.set(95, 130, 68);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 20;
  sunLight.shadow.camera.far = 340;
  const d = 135;
  sunLight.shadow.camera.left = -d;
  sunLight.shadow.camera.right = d;
  sunLight.shadow.camera.top = d;
  sunLight.shadow.camera.bottom = -d;
  sunLight.shadow.bias = -0.0004;
  scene.add(sunLight);

  const muzzleLight = new THREE.PointLight(0xffb347, 0, 40);
  scene.add(muzzleLight);

  // ---------------------------------------------------------------------------
  // Terrain Height & Procedural Surface
  // ---------------------------------------------------------------------------
  function getTerrainHeight(x, z) {
    const dist = Math.hypot(x, z);
    const campFlat = THREE.MathUtils.smoothstep(dist, 24, 52);

    const ridge1 = Math.sin(x * 0.032 + 0.6) * Math.cos(z * 0.028 - 0.4) * 14;
    const ridge2 = Math.sin((x + z) * 0.055) * 6.5;
    const detail = Math.cos(x * 0.11) * Math.sin(z * 0.095) * 2.0;

    const rim = Math.pow(Math.max(0, (dist - 55) / 85), 1.72) * 26;
    const peakNE = Math.exp(-((x - 75) ** 2 + (z + 70) ** 2) / 1400) * 17;
    const peakW  = Math.exp(-((x + 88) ** 2 + (z + 15) ** 2) / 1600) * 15;
    const peakS  = Math.exp(-((x - 55) ** 2 + (z - 75) ** 2) / 1500) * 11;

    return Math.max(0, (ridge1 + ridge2 + detail + rim + peakNE + peakW + peakS) * campFlat);
  }

  // Smooth vertex-colored terrain (more realistic than flat faceted)
  const terrainGeo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, TERRAIN_SEGS, TERRAIN_SEGS);
  terrainGeo.rotateX(-Math.PI / 2);

  const posAttr = terrainGeo.attributes.position;
  const colors = new Float32Array(posAttr.count * 3);
  const cDirt = new THREE.Color(0x8e7f62);
  const cGrass = new THREE.Color(0x4b6336);
  const cDeepGreen = new THREE.Color(0x364b29);
  const cRock = new THREE.Color(0x666862);
  const cPeak = new THREE.Color(0xb8bec2);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const y = getTerrainHeight(x, z);
    posAttr.setY(i, y);

    const dist = Math.hypot(x, z);
    if (dist < 26) {
      tmpColor.copy(cDirt).lerp(cGrass, THREE.MathUtils.smoothstep(dist, 19, 26) * 0.4);
    } else if (y < 7) {
      tmpColor.copy(cGrass).lerp(cDeepGreen, THREE.MathUtils.clamp(y / 7, 0, 1));
    } else if (y < 22) {
      tmpColor.copy(cDeepGreen).lerp(cRock, THREE.MathUtils.clamp((y - 7) / 15, 0, 1));
    } else {
      tmpColor.copy(cRock).lerp(cPeak, THREE.MathUtils.clamp((y - 22) / 14, 0, 0.8));
    }

    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }

  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();

  // ---------------------------------------------------------------------------
  // Realistic Sky Dome Gradient
  // ---------------------------------------------------------------------------
  const skyGeo = new THREE.SphereGeometry(420, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x3a7ca5) },
      bottomColor: { value: new THREE.Color(0xc8dce8) },
      offset: { value: 24 },
      exponent: { value: 0.62 }
    },
    vertexShader: `
      varying vec3 vWorldPosition;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPosition = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 bottomColor;
      uniform float offset;
      uniform float exponent;
      varying vec3 vWorldPosition;
      void main() {
        float h = normalize(vWorldPosition + offset).y;
        gl_FragColor = vec4(mix(bottomColor, topColor, max(pow(max(h, 0.0), exponent), 0.0)), 1.0);
      }
    `
  });
  scene.add(new THREE.Mesh(skyGeo, skyMat));

  // Subtle procedural micro-grain ground texture for realism
  function createNoiseTexture() {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(128, 128);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 225 + Math.floor(Math.random() * 30);
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(22, 22);
    return tex;
  }

  const terrainMesh = new THREE.Mesh(
    terrainGeo,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: createNoiseTexture(),
      roughness: 0.96,
      metalness: 0.02
    })
  );
  terrainMesh.receiveShadow = true;
  scene.add(terrainMesh);

  // Instanced Boulders (1 draw call instead of 45)
  const rockGeo = new THREE.DodecahedronGeometry(1, 0);
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x6b6d67, roughness: 0.92, flatShading: true });
  const rockCount = 60;
  const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
  rockInst.castShadow = true;
  rockInst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < rockCount; i++) {
    const a = (i * 2.39996) % (Math.PI * 2);
    const r = 34 + (i % 8) * 12.5;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const y = getTerrainHeight(x, z);
    const s = 0.75 + (i % 5) * 0.45;
    dummy.position.set(x, y + s * 0.3, z);
    dummy.rotation.set(i, i * 0.7, 0);
    dummy.scale.set(1.2 * s, 0.7 * s, 1.0 * s);
    dummy.updateMatrix();
    rockInst.setMatrixAt(i, dummy.matrix);
  }
  rockInst.instanceMatrix.needsUpdate = true;
  scene.add(rockInst);

  // Camp gravel pad
  const padBase = new THREE.Mesh(
    new THREE.CircleGeometry(24, 48),
    new THREE.MeshStandardMaterial({ color: 0x7d7055, roughness: 0.96 })
  );
  padBase.rotation.x = -Math.PI / 2;
  padBase.position.y = 0.04;
  padBase.receiveShadow = true;
  scene.add(padBase);

  // ---------------------------------------------------------------------------
  // Label Helper
  // ---------------------------------------------------------------------------
  function addWorldLabel(text, vec3, offsetY = 4, type = 'node') {
    const el = document.createElement('div');
    el.className = `world-label ${type}`;
    el.textContent = text;
    labelsLayer.appendChild(el);
    const entry = { el, pos: vec3.clone(), offsetY, type };
    labels.push(entry);
    return entry;
  }

  // ---------------------------------------------------------------------------
  // Army Camp
  // ---------------------------------------------------------------------------
  let radarDish = null;
  let hqBeaconMat = null;
  const hqAntennaTop = new THREE.Vector3(2.8, 12.6, -1.8);

  function buildArmyCamp() {
    const campGroup = new THREE.Group();
    scene.add(campGroup);

    const oliveMat = new THREE.MeshStandardMaterial({ color: 0x4b593c, roughness: 0.88 });
    const darkOliveMat = new THREE.MeshStandardMaterial({ color: 0x34402a, roughness: 0.9 });
    const concreteMat = new THREE.MeshStandardMaterial({ color: 0x868a86, roughness: 0.92 });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.45, metalness: 0.6 });
    const sandbagMat = new THREE.MeshStandardMaterial({ color: 0xb19e78, roughness: 0.95 });

    // Central HQ Building
    const hq = new THREE.Mesh(new THREE.BoxGeometry(10, 4.2, 7.5), concreteMat);
    hq.position.set(0, 2.1, 0);
    hq.castShadow = true;
    hq.receiveShadow = true;
    campGroup.add(hq);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(10.8, 0.5, 8.3), darkOliveMat);
    roof.position.set(0, 4.45, 0);
    roof.castShadow = true;
    campGroup.add(roof);

    // Windows
    const winMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.35
    });
    [-3, 0, 3].forEach((wx) => {
      const wf = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.0, 0.12), winMat);
      wf.position.set(wx, 2.5, 3.76);
      campGroup.add(wf);
      const wb = wf.clone();
      wb.position.z = -3.76;
      campGroup.add(wb);
    });

    // Rotating Radar Dish
    const radarGroup = new THREE.Group();
    radarGroup.position.set(-2.5, 4.8, 0);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.25, 2.4, 8), metalMat);
    mast.position.y = 1.2;
    radarGroup.add(mast);

    radarDish = new THREE.Group();
    radarDish.position.y = 2.6;
    const dish = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 0.28, 0.7, 16, 1, true), metalMat);
    dish.rotation.x = Math.PI / 2.6;
    radarDish.add(dish);
    radarGroup.add(radarDish);
    campGroup.add(radarGroup);

    // Comms Antenna Tower
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.34, 8.2, 6), metalMat);
    tower.position.set(2.8, 8.5, -1.8);
    tower.castShadow = true;
    campGroup.add(tower);

    hqBeaconMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 10), hqBeaconMat);
    beacon.position.copy(hqAntennaTop);
    campGroup.add(beacon);

    addWorldLabel('SONARIS HQ', new THREE.Vector3(0, 4.8, 0), 8.5, 'hq');

    // Military Tents
    function createTent(x, z, rotY) {
      const g = new THREE.Group();
      const shape = new THREE.Shape();
      shape.moveTo(-2.4, 0);
      shape.lineTo(0, 2.5);
      shape.lineTo(2.4, 0);
      shape.closePath();
      const geo = new THREE.ExtrudeGeometry(shape, { depth: 6.0, bevelEnabled: false });
      geo.translate(0, 0, -3.0);
      const mesh = new THREE.Mesh(geo, oliveMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      g.add(mesh);
      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      campGroup.add(g);
    }
    createTent(-12, -5, 0.25);
    createTent(-12, 6, -0.15);
    createTent(12, -6, -0.3);

    // Watchtower
    const wt = new THREE.Group();
    wt.position.set(14, 0, 11);
    const legGeo = new THREE.BoxGeometry(0.28, 7.2, 0.28);
    [[-1.1, -1.1], [1.1, -1.1], [-1.1, 1.1], [1.1, 1.1]].forEach(([lx, lz]) => {
      const leg = new THREE.Mesh(legGeo, darkOliveMat);
      leg.position.set(lx, 3.6, lz);
      leg.castShadow = true;
      wt.add(leg);
    });
    const plat = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.35, 3.1), darkOliveMat);
    plat.position.y = 7.2;
    plat.castShadow = true;
    wt.add(plat);
    const wtRoof = new THREE.Mesh(new THREE.ConeGeometry(2.7, 1.3, 4), oliveMat);
    wtRoof.position.y = 9.8;
    wtRoof.rotation.y = Math.PI / 4;
    wt.add(wtRoof);
    campGroup.add(wt);

    // Armored Truck
    const truck = new THREE.Group();
    truck.position.set(9.2, 0, 2.2);
    truck.rotation.y = -0.45;
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.0, 5.1), darkOliveMat);
    chassis.position.y = 0.9;
    chassis.castShadow = true;
    truck.add(chassis);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.2, 2.0), oliveMat);
    cab.position.set(0, 1.9, 1.0);
    cab.castShadow = true;
    truck.add(cab);
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(2.35, 1.3, 2.6), oliveMat);
    canopy.position.set(0, 1.92, -1.2);
    canopy.castShadow = true;
    truck.add(canopy);
    const wGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.45, 12);
    wGeo.rotateZ(Math.PI / 2);
    const wMat = new THREE.MeshStandardMaterial({ color: 0x1c1e20, roughness: 0.9 });
    [[-1.3, -1.5], [1.3, -1.5], [-1.3, 1.5], [1.3, 1.5]].forEach(([wx, wz]) => {
      const w = new THREE.Mesh(wGeo, wMat);
      w.position.set(wx, 0.55, wz);
      truck.add(w);
    });
    campGroup.add(truck);

    // Sandbag Bunkers
    function addSandbagWall(x, z, rotY) {
      const g = new THREE.Group();
      for (let row = 0; row < 2; row++) {
        for (let col = -2; col <= 2; col++) {
          const bag = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.5, 0.65), sandbagMat);
          bag.position.set(col * 1.05 + (row % 2) * 0.4, 0.25 + row * 0.45, 0);
          bag.castShadow = true;
          g.add(bag);
        }
      }
      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      campGroup.add(g);
    }
    addSandbagWall(0, -14, 0);
    addSandbagWall(-17, 0, Math.PI / 2);
    addSandbagWall(18, -3, Math.PI / 2);
  }

  buildArmyCamp();

  // ---------------------------------------------------------------------------
  // Optimized Instanced Forest (4 draw calls for 240+ trees)
  // ---------------------------------------------------------------------------
  function buildForest() {
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4b3626, roughness: 0.95 });
    const pineMat1 = new THREE.MeshStandardMaterial({ color: 0x254221, roughness: 0.9 });
    const pineMat2 = new THREE.MeshStandardMaterial({ color: 0x33562a, roughness: 0.9 });

    let seed = 4217;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const transforms = [];
    for (let i = 0; i < 240; i++) {
      const angle = rand() * Math.PI * 2;
      const radius = 30 + rand() * 94;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      const y = getTerrainHeight(x, z);
      if (y > 24) continue;

      let tooClose = false;
      for (const n of NODE_DEFS) {
        if (Math.hypot(x - n.x, z - n.z) < 6) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
      transforms.push({ x, y: y - 0.15, z, s: 0.8 + rand() * 0.8, rot: rand() * Math.PI * 2 });
    }

    const count = transforms.length;
    const trunkInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.2, 0.32, 2.5, 6), trunkMat, count);
    const c1Inst = new THREE.InstancedMesh(new THREE.ConeGeometry(2.2, 4.0, 7), pineMat1, count);
    const c2Inst = new THREE.InstancedMesh(new THREE.ConeGeometry(1.6, 3.4, 7), pineMat2, count);
    const c3Inst = new THREE.InstancedMesh(new THREE.ConeGeometry(0.95, 2.4, 7), pineMat1, count);
    [trunkInst, c1Inst, c2Inst, c3Inst].forEach((m) => {
      m.castShadow = true;
      m.receiveShadow = true;
      scene.add(m);
    });

    const dObj = new THREE.Object3D();
    transforms.forEach((t, i) => {
      dObj.rotation.set(0, t.rot, 0);
      dObj.scale.set(t.s, t.s, t.s);

      dObj.position.set(t.x, t.y + 1.25 * t.s, t.z);
      dObj.updateMatrix();
      trunkInst.setMatrixAt(i, dObj.matrix);

      dObj.position.set(t.x, t.y + 3.5 * t.s, t.z);
      dObj.updateMatrix();
      c1Inst.setMatrixAt(i, dObj.matrix);

      dObj.position.set(t.x, t.y + 5.4 * t.s, t.z);
      dObj.updateMatrix();
      c2Inst.setMatrixAt(i, dObj.matrix);

      dObj.position.set(t.x, t.y + 7.0 * t.s, t.z);
      dObj.updateMatrix();
      c3Inst.setMatrixAt(i, dObj.matrix);
    });

    [trunkInst, c1Inst, c2Inst, c3Inst].forEach((m) => { m.instanceMatrix.needsUpdate = true; });
  }

  buildForest();

  // ---------------------------------------------------------------------------
  // Virtual People (Soldiers + Moveable Shooter)
  // ---------------------------------------------------------------------------
  function createPerson(uniformColor, helmetColor) {
    const g = new THREE.Group();
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xd4a373, roughness: 0.7 });
    const bodyMat = new THREE.MeshStandardMaterial({ color: uniformColor, roughness: 0.85 });
    const helmMat = new THREE.MeshStandardMaterial({ color: helmetColor, roughness: 0.65 });

    const legGeo = new THREE.BoxGeometry(0.32, 0.95, 0.32);
    const lLeg = new THREE.Mesh(legGeo, bodyMat);
    lLeg.position.set(-0.2, 0.47, 0);
    const rLeg = new THREE.Mesh(legGeo, bodyMat);
    rLeg.position.set(0.2, 0.47, 0);
    g.add(lLeg, rLeg);

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.82, 1.05, 0.44), bodyMat);
    torso.position.y = 1.45;
    torso.castShadow = true;
    g.add(torso);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 10), skinMat);
    head.position.y = 2.25;
    g.add(head);

    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), helmMat);
    helmet.position.y = 2.29;
    g.add(helmet);

    const gun = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 0.14, 1.45),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.6 })
    );
    gun.position.set(0.42, 1.55, 0.55);
    g.add(gun);

    return g;
  }

  // Friendly Camp Soldiers (guard + patrolling + rapid-response officers)
  [
    { x: 0, z: -12.8, rot: Math.PI },
    { x: -15.6, z: 0, rot: -Math.PI / 2 },
    { x: 5.2, z: 5.2, rot: -0.6 }
  ].forEach((p, idx) => {
    const s = createPerson(0x4b5d3a, 0x354229);
    s.position.set(p.x, 0, p.z);
    s.rotation.y = p.rot;
    scene.add(s);
    soldiers.push({
      group: s,
      mode: 'guard',
      homeX: p.x,
      homeZ: p.z,
      targetX: p.x,
      targetZ: p.z,
      responding: false,
      isResponder: idx < 2
    });
  });

  // Two patrolling soldiers
  for (let i = 0; i < 2; i++) {
    const s = createPerson(0x52643f, 0x334028);
    scene.add(s);
    soldiers.push({
      group: s,
      mode: 'patrol',
      angle: i * Math.PI,
      radius: 17,
      speed: 0.22,
      responding: false,
      isResponder: false
    });
  }

  let responseActive = false;
  let responseTarget = { x: 0, z: 0 };

  function alertOfficers(tx, tz) {
    responseActive = true;
    responseTarget = { x: tx, z: tz };
    const dist = Math.hypot(tx, tz);
    const dirX = dist > 0.01 ? tx / dist : 0;
    const dirZ = dist > 0.01 ? tz / dist : 1;
    // Perpendicular offset so the 2 responding officers spread slightly
    const perpX = -dirZ;
    const perpZ = dirX;
    const deployDist = Math.min(Math.max(dist * 0.55, 22), 54);

    let rIdx = 0;
    soldiers.forEach((s) => {
      s.responding = true;
      if (s.isResponder) {
        const side = rIdx === 0 ? -3.5 : 3.5;
        s.targetX = dirX * deployDist + perpX * side;
        s.targetZ = dirZ * deployDist + perpZ * side;
        rIdx++;
      }
    });
  }

  // Single Moveable Gun Person (Shooter)
  const shooterMesh = createPerson(0x27272a, 0x991b1b);
  scene.add(shooterMesh);
  const shooterLabel = addWorldLabel('SHOOTER', new THREE.Vector3(0, 0, 0), 4.6, 'threat');

  function setShooterPosition(x, z, name = 'Custom Position') {
    const y = getTerrainHeight(x, z);
    currentShooterPos = { x, z, name };
    shooterMesh.position.set(x, y, z);
    shooterMesh.lookAt(HQ_POS.x, y, HQ_POS.z);
    shooterLabel.pos.set(x, y, z);
  }

  setShooterPosition(THREAT_PRESETS[0].x, THREAT_PRESETS[0].z, THREAT_PRESETS[0].name);

  // ---------------------------------------------------------------------------
  // SONARIS Acoustic Sensor Nodes
  // ---------------------------------------------------------------------------
  const nodeListEl = document.getElementById('node-list');

  function buildSensorNodes() {
    const metalMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.7 });
    const boxMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5, metalness: 0.4 });
    const solarMat = new THREE.MeshStandardMaterial({ color: 0x0f2b4d, roughness: 0.2, metalness: 0.8 });

    NODE_DEFS.forEach((def) => {
      const y = getTerrainHeight(def.x, def.z);
      const group = new THREE.Group();
      group.position.set(def.x, y, def.z);

      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 3.2, 6), metalMat);
        leg.position.set(Math.cos(a) * 0.55, 1.4, Math.sin(a) * 0.55);
        leg.rotation.z = Math.cos(a) * 0.28;
        leg.rotation.x = -Math.sin(a) * 0.28;
        leg.castShadow = true;
        group.add(leg);
      }

      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 4.4, 8), metalMat);
      mast.position.y = 2.2;
      group.add(mast);

      const box = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.3, 0.9), boxMat);
      box.position.y = 3.0;
      box.castShadow = true;
      group.add(box);

      const panel = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.08, 1.1), solarMat);
      panel.position.set(0, 4.1, 0.55);
      panel.rotation.x = 0.55;
      group.add(panel);

      const ledMat = new THREE.MeshBasicMaterial({ color: 0x4ade80 });
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 10), ledMat);
      led.position.y = 4.9;
      group.add(led);

      scene.add(group);

      const labelEntry = addWorldLabel(def.id, new THREE.Vector3(def.x, y, def.z), 5.8, 'node');

      const row = document.createElement('div');
      row.className = 'node-row';
      row.innerHTML = `<span class="node-name"><span class="node-dot"></span>${def.id}</span><span class="node-toa">IDLE</span>`;
      nodeListEl.appendChild(row);

      nodes.push({
        id: def.id,
        x: def.x,
        y,
        z: def.z,
        ledMat,
        labelEl: labelEntry.el,
        rowEl: row,
        toaEl: row.querySelector('.node-toa'),
        triggered: false
      });
    });
  }

  buildSensorNodes();

  // ---------------------------------------------------------------------------
  // Gunshot & TDOA Simulation
  // ---------------------------------------------------------------------------
  function clearActiveEffects() {
    if (activeShot && activeShot.waveMesh) {
      scene.remove(activeShot.waveMesh);
      activeShot.waveMesh.geometry.dispose();
      activeShot.waveMesh.material.dispose();
    }
    activeTdoaLines.forEach((l) => scene.remove(l));
    activeTdoaLines = [];
    if (activeTargetMarker) {
      scene.remove(activeTargetMarker);
      activeTargetMarker = null;
    }
    activePackets.forEach((p) => scene.remove(p.mesh));
    activePackets = [];

    nodes.forEach((n) => {
      n.triggered = false;
      n.ledMat.color.setHex(0x4ade80);
      n.labelEl.classList.remove('triggered');
      n.rowEl.classList.remove('triggered');
      n.toaEl.textContent = 'IDLE';
    });
  }

  function spawnSmoke(x, y, z) {
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(0.45 + Math.random() * 0.35, 7, 7),
        new THREE.MeshBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.7 })
      );
      m.position.set(x, y + 1.5, z);
      scene.add(m);
      smokeParticles.push({
        mesh: m,
        vx: (Math.random() - 0.5) * 2,
        vy: 1.4 + Math.random() * 2,
        vz: (Math.random() - 0.5) * 2,
        life: 1.0
      });
    }
  }

  function spawnWirelessPacket(node) {
    const start = new THREE.Vector3(node.x, node.y + 4.9, node.z);
    const end = hqAntennaTop.clone();
    const mid = start.clone().lerp(end, 0.5);
    mid.y += 16 + start.distanceTo(end) * 0.12;
    const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.5, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    scene.add(mesh);
    activePackets.push({ curve, mesh, t: 0, speed: 1.3 });
  }

  function createTdoaRay(node, targetPos) {
    const geo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(node.x, node.y + 4.9, node.z),
      new THREE.Vector3(targetPos.x, targetPos.y + 1.6, targetPos.z)
    ]);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.85 }));
    scene.add(line);
    activeTdoaLines.push(line);
  }

  function createTargetMarker(x, y, z) {
    const g = new THREE.Group();
    g.position.set(x, y + 0.3, z);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(2.4, 3.1, 32),
      new THREE.MeshBasicMaterial({ color: 0xef4444, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    g.add(ring);
    scene.add(g);
    activeTargetMarker = g;
  }

  function fireGunshot() {
    clearActiveEffects();
    const { x, z, name } = currentShooterPos;
    const y = getTerrainHeight(x, z);

    muzzleLight.position.set(x, y + 2.2, z);
    muzzleLight.intensity = 10;
    spawnSmoke(x, y, z);

    const waveMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.8, 2.0, 64),
      new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
    );
    waveMesh.rotation.x = -Math.PI / 2;
    waveMesh.position.set(x, y + 1.2, z);
    scene.add(waveMesh);

    const dx = x - HQ_POS.x;
    const dz = z - HQ_POS.z;
    const distMeters = Math.round(Math.hypot(dx, dz) * 2.4);
    let bearing = Math.round((Math.atan2(dx, -dz) * 180) / Math.PI);
    if (bearing < 0) bearing += 360;
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const cardinal = dirs[Math.round(bearing / 45) % 8];
    const conf = (94.5 + Math.random() * 4.5).toFixed(1);
    const latency = Math.round(145 + Math.random() * 50);

    const estLat = (BASE_LAT + (-dz * 0.00018)).toFixed(4);
    const estLon = (BASE_LON + (dx * 0.00022)).toFixed(4);

    activeShot = { x, y, z, radius: 0, maxRadius: 155, waveMesh, firstToa: null };
    createTargetMarker(x, y, z);

    document.getElementById('status-dot').classList.add('alert');
    const st = document.getElementById('status-text');
    st.textContent = 'GUNFIRE DETECTED';
    st.classList.add('alert');
    hqBeaconMat.color.setHex(0xef4444);

    const alertBox = document.getElementById('alert-box');
    alertBox.classList.add('active');
    document.getElementById('alert-title').textContent = 'GUNSHOT DETECTED — RESPONDING';
    document.getElementById('alert-sub').textContent = `Officers moving toward ${name}`;
    alertOfficers(x, z);
    document.getElementById('val-bearing').textContent = `${String(bearing).padStart(3, '0')}° ${cardinal}`;
    document.getElementById('val-distance').textContent = `${distMeters} m`;
    document.getElementById('val-confidence').textContent = `${conf}%`;
    document.getElementById('val-latency').textContent = `${latency} ms`;
    document.getElementById('val-gps').textContent = `${estLat}° N, ${estLon}° E`;
  }

  // ---------------------------------------------------------------------------
  // UI Controls
  // ---------------------------------------------------------------------------
  const shooterSelect = document.getElementById('shooter-select');
  const placeBtn = document.getElementById('btn-place');
  const hintEl = document.getElementById('hud-hint');

  shooterSelect.addEventListener('change', () => {
    if (shooterSelect.value === 'custom') {
      togglePlacing(true);
      return;
    }
    const p = THREAT_PRESETS[parseInt(shooterSelect.value, 10)];
    if (p) {
      togglePlacing(false);
      setShooterPosition(p.x, p.z, p.name);
      fireGunshot();
    }
  });

  function togglePlacing(forceState) {
    placingMode = typeof forceState === 'boolean' ? forceState : !placingMode;
    placeBtn.classList.toggle('active', placingMode);
    document.body.classList.toggle('placing', placingMode);
    hintEl.textContent = placingMode
      ? 'Click anywhere on the terrain to place the shooter'
      : 'Drag to rotate • Scroll to zoom • Right-drag to pan';
  }

  placeBtn.addEventListener('click', () => togglePlacing());
  document.getElementById('btn-fire').addEventListener('click', fireGunshot);

  // Camera Presets
  const CAM_PRESETS = {
    overview: { pos: new THREE.Vector3(108, 76, 122), target: new THREE.Vector3(0, 3, 0) },
    camp:     { pos: new THREE.Vector3(28, 18, 34),   target: new THREE.Vector3(0, 2, 0) },
    top:      { pos: new THREE.Vector3(0, 195, 16),   target: new THREE.Vector3(0, 0, 0) }
  };

  document.querySelectorAll('[data-cam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-cam]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const preset = CAM_PRESETS[btn.dataset.cam];
      if (preset) cameraTransition = { pos: preset.pos.clone(), target: preset.target.clone() };
    });
  });

  // Click terrain to place shooter when Place Shooter mode is active
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  renderer.domElement.addEventListener('pointerdown', (e) => {
    if (!placingMode || e.button !== 0) return;
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObject(terrainMesh);
    if (hits.length > 0) {
      const pt = hits[0].point;
      setShooterPosition(pt.x, pt.z, 'Custom Position');
      shooterSelect.value = 'custom';
      togglePlacing(false);
      fireGunshot();
    }
  });

  controls.addEventListener('start', () => { cameraTransition = null; });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // ---------------------------------------------------------------------------
  // Labels & Animation Loop
  // ---------------------------------------------------------------------------
  const projVec = new THREE.Vector3();
  function updateLabels() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    for (const item of labels) {
      projVec.copy(item.pos);
      projVec.y += item.offsetY;
      projVec.project(camera);
      if (projVec.z > 1) {
        item.el.style.display = 'none';
      } else {
        item.el.style.display = 'block';
        item.el.style.left = `${(projVec.x * 0.5 + 0.5) * w}px`;
        item.el.style.top = `${(-projVec.y * 0.5 + 0.5) * h}px`;
      }
    }
  }

  const clock = new THREE.Clock();
  function animate() {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);
    const elapsed = clock.elapsedTime;

    if (radarDish) radarDish.rotation.y += dt * 0.9;

    soldiers.forEach((s) => {
      if (s.responding && responseActive) {
        const ty = getTerrainHeight(responseTarget.x, responseTarget.z);
        if (s.isResponder) {
          const dx = s.targetX - s.group.position.x;
          const dz = s.targetZ - s.group.position.z;
          const dist = Math.hypot(dx, dz);
          if (dist > 0.6) {
            const speed = 14.5;
            s.group.position.x += (dx / dist) * speed * dt;
            s.group.position.z += (dz / dist) * speed * dt;
            s.group.position.y = getTerrainHeight(s.group.position.x, s.group.position.z);
          }
        }
        // Aim / face toward the gunshot direction
        s.group.lookAt(responseTarget.x, ty, responseTarget.z);
      } else if (s.mode === 'patrol') {
        s.angle += dt * s.speed;
        const px = Math.cos(s.angle) * s.radius;
        const pz = Math.sin(s.angle) * s.radius;
        s.group.position.set(px, 0, pz);
        s.group.rotation.y = -s.angle;
      }
    });

    if (muzzleLight.intensity > 0) muzzleLight.intensity = Math.max(0, muzzleLight.intensity - dt * 32);

    for (let i = smokeParticles.length - 1; i >= 0; i--) {
      const p = smokeParticles[i];
      p.life -= dt * 0.7;
      if (p.life <= 0) {
        scene.remove(p.mesh);
        p.mesh.geometry.dispose();
        p.mesh.material.dispose();
        smokeParticles.splice(i, 1);
      } else {
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y += p.vy * dt;
        p.mesh.position.z += p.vz * dt;
        p.mesh.scale.addScalar(dt * 0.6);
        p.mesh.material.opacity = p.life * 0.65;
      }
    }

    if (activeShot) {
      activeShot.radius += dt * WAVE_VISUAL_SPEED;
      const s = Math.max(1, activeShot.radius);
      activeShot.waveMesh.scale.set(s * 0.55, 1, s * 0.55);
      activeShot.waveMesh.material.opacity = Math.max(0, 0.85 * (1 - activeShot.radius / activeShot.maxRadius));

      nodes.forEach((n) => {
        if (n.triggered) return;
        const d = Math.hypot(n.x - activeShot.x, n.z - activeShot.z);
        if (activeShot.radius >= d) {
          n.triggered = true;
          const realToaMs = Math.round((d * 2.4 / SPEED_OF_SOUND_MS) * 1000);
          if (activeShot.firstToa === null) activeShot.firstToa = realToaMs;
          const deltaMs = realToaMs - activeShot.firstToa;

          n.ledMat.color.setHex(0xef4444);
          n.labelEl.classList.add('triggered');
          n.rowEl.classList.add('triggered');
          n.toaEl.textContent = `+${deltaMs} ms`;

          spawnWirelessPacket(n);
          createTdoaRay(n, activeShot);
        }
      });

      if (activeShot.radius >= activeShot.maxRadius) activeShot.waveMesh.visible = false;
    }

    for (let i = activePackets.length - 1; i >= 0; i--) {
      const pk = activePackets[i];
      pk.t += dt * pk.speed;
      if (pk.t >= 1) {
        scene.remove(pk.mesh);
        pk.mesh.geometry.dispose();
        pk.mesh.material.dispose();
        activePackets.splice(i, 1);
      } else {
        pk.mesh.position.copy(pk.curve.getPoint(pk.t));
      }
    }

    if (activeTargetMarker) {
      const pulse = 1 + Math.sin(elapsed * 6) * 0.15;
      activeTargetMarker.children[0].scale.set(pulse, pulse, 1);
    }

    if (cameraTransition) {
      camera.position.lerp(cameraTransition.pos, 0.08);
      controls.target.lerp(cameraTransition.target, 0.08);
      if (camera.position.distanceTo(cameraTransition.pos) < 0.5) cameraTransition = null;
    }

    controls.update();
    updateLabels();
    renderer.render(scene, camera);
  }

  animate();
  setTimeout(fireGunshot, 1000);
})();
