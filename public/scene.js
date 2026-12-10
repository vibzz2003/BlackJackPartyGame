import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { faceTexture, backTexture, setAnisotropy } from './cards.js';
import { sfx } from './audio.js';

const FELT_Y = 0.36;
const CARD_Y = FELT_Y + 0.03;
const FELTS = { green: 0x0f6b3a, blue: 0x14407a, red: 0x7a1522, black: 0x1f2128 };
const DENOMS = [
  { v: 500, c: '#7a3fb0' }, { v: 100, c: '#202226' }, { v: 25, c: '#1f8a3f' }, { v: 5, c: '#c62828' }, { v: 1, c: '#1f63c8' },
];
const SEATS = 6;
const easeOut = (t) => 1 - (1 - t) ** 3;
const clamp01 = (t) => Math.min(1, Math.max(0, t));

export function createScene(canvas, { mobile }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !mobile, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = !mobile;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  setAnisotropy(Math.min(renderer.capabilities.getMaxAnisotropy(), mobile ? 2 : 8));

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0d14);
  scene.fog = new THREE.FogExp2(0x0b0d14, 0.017);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 120);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = 0.08; controls.enablePan = false;
  controls.minPolarAngle = 0.25; controls.maxPolarAngle = 1.3;
  controls.rotateSpeed = 0.6;

  // ---- lights ----
  scene.add(new THREE.HemisphereLight(0xfff0d8, 0x1b1c2e, 0.85));
  const sun = new THREE.DirectionalLight(0xffffff, 1.0);
  sun.position.set(-3, 14, 7);
  if (!mobile) {
    sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -11, right: 11, top: 11, bottom: -11, near: 1, far: 40 });
    sun.shadow.bias = -0.0005;
  }
  scene.add(sun);
  const lamp = new THREE.SpotLight(0xffd9a0, 1.4, 40, 0.75, 0.6, 1);
  lamp.position.set(0, 14, 1); lamp.target.position.set(0, 0, 1); scene.add(lamp, lamp.target);

  // ---- floor + neon ring ----
  const floor = new THREE.Mesh(new THREE.CircleGeometry(45, 48), new THREE.MeshLambertMaterial({ color: 0x15161f }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = !mobile; scene.add(floor);
  const neon = new THREE.Mesh(new THREE.TorusGeometry(12.5, 0.07, 8, 96), new THREE.MeshBasicMaterial({ color: 0xf2c14e }));
  neon.rotation.x = Math.PI / 2; neon.position.y = 0.05; scene.add(neon);

  // ---- table ----
  const W = 7.5, Z_TOP = -4, Z_FRONT = 7.2;
  function outline(w, zt, zf) {
    const s = new THREE.Shape();
    s.moveTo(-w, -zt); s.lineTo(w, -zt); s.lineTo(w, 0);
    s.absellipse(0, 0, w, zf, 0, -Math.PI, true);
    s.closePath();
    return s;
  }
  function slab(w, zt, zf, depth, color, y, rough = 0.8) {
    const g = new THREE.ExtrudeGeometry(outline(w, zt, zf), { depth, bevelEnabled: false, curveSegments: 48 });
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.05 }));
    m.position.y = y; m.castShadow = !mobile; m.receiveShadow = !mobile; scene.add(m);
    return m;
  }
  slab(W + 0.9, Z_TOP - 0.9, Z_FRONT + 0.9, 0.26, 0x4a2a14, 0, 0.45);
  slab(W + 0.45, Z_TOP - 0.45, Z_FRONT + 0.45, 0.32, 0x15161a, 0, 0.7);
  const felt = slab(W, Z_TOP, Z_FRONT, 0.36, FELTS.green, 0, 0.95);
  // legs
  for (const [x, z] of [[-6.2, -3], [6.2, -3], [-4.2, 5], [4.2, 5]]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.45, 3, 12), new THREE.MeshStandardMaterial({ color: 0x2a1a0e, roughness: 0.6 }));
    leg.position.set(x, -1.5, z); scene.add(leg);
  }

  // felt markings
  const decalCv = document.createElement('canvas'); decalCv.width = 1024; decalCv.height = 760;
  const decalTex = new THREE.CanvasTexture(decalCv); decalTex.colorSpace = THREE.SRGBColorSpace; decalTex.anisotropy = 4;
  const decal = new THREE.Mesh(new THREE.PlaneGeometry(2 * W, Z_FRONT - Z_TOP), new THREE.MeshBasicMaterial({ map: decalTex, transparent: true, depthWrite: false }));
  decal.rotation.x = -Math.PI / 2; decal.position.set(0, FELT_Y + 0.004, (Z_FRONT + Z_TOP) / 2); scene.add(decal);
  let decalKey = '';
  function drawDecal(s) {
    const key = `${s.bjPays}${s.hitSoft17}${s.doubleDown}`;
    if (key === decalKey) return; decalKey = key;
    const g = decalCv.getContext('2d'); g.clearRect(0, 0, 1024, 760);
    const px = (x) => ((x + W) / (2 * W)) * 1024, pz = (z) => ((z - Z_TOP) / (Z_FRONT - Z_TOP)) * 760;
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = 'rgba(242,193,78,.8)'; g.strokeStyle = 'rgba(242,193,78,.55)'; g.lineWidth = 3;
    g.font = 'bold 44px Georgia, serif'; g.fillText(`BLACKJACK PAYS ${s.bjPays}`, px(0), pz(0.15));
    g.font = '26px Georgia, serif'; g.fillStyle = 'rgba(255,255,255,.55)';
    g.fillText(`Dealer ${s.hitSoft17 ? 'hits' : 'stands on'} soft 17 · Insurance pays 2:1 · ${s.doubleDown ? 'Double & split allowed' : 'Split allowed, no doubling'}`, px(0), pz(0.6));
    g.beginPath(); g.ellipse(px(0), pz(0), ((W - 0.5) / (2 * W)) * 1024, ((Z_FRONT - 0.5) / (Z_FRONT - Z_TOP)) * 760, 0, 0, Math.PI); g.stroke();
    g.beginPath(); g.moveTo(px(-W + 0.5), pz(Z_TOP + 0.5)); g.lineTo(px(W - 0.5), pz(Z_TOP + 0.5)); g.stroke();
    decalTex.needsUpdate = true;
  }

  // shoe
  const shoe = new THREE.Group();
  shoe.add(new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.7, 1.6), new THREE.MeshStandardMaterial({ color: 0x1a1a22, roughness: 0.4, metalness: 0.4 })));
  const shoeTop = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.05, 1.3), new THREE.MeshBasicMaterial({ color: 0xf2c14e }));
  shoeTop.position.y = 0.36; shoe.add(shoeTop);
  shoe.position.set(5.6, FELT_Y + 0.35, -2.6); shoe.rotation.y = -0.25; shoe.castShadow = true; scene.add(shoe);
  const SHOE_POS = new THREE.Vector3(5.5, FELT_Y + 1.0, -2.6);
  const DISCARD = new THREE.Vector3(-6.2, FELT_Y + 0.4, -2.8);

  // ---- layout ----
  let compact = false;
  const layout = { seats: [], dealerZ: -2.4, cardScale: 1 };
  function computeLayout() {
    const wide = !compact;
    const R = wide ? 5.3 : 3.3, Rchip = wide ? 7.0 : 4.9, Rlabel = wide ? 7.9 : 5.6, cz = wide ? -2.2 : -1.5, span = wide ? 56 : 44;
    layout.cardScale = wide ? 1.8 : 1.15;
    layout.dealerZ = -1.9;
    layout.seats = [];
    for (let i = 0; i < SEATS; i++) {
      const th = THREE.MathUtils.degToRad(-span + (2 * span * i) / (SEATS - 1));
      const at = (r) => new THREE.Vector3(r * Math.sin(th), 0, cz + r * Math.cos(th));
      const hand = at(R);
      if (!wide) { // phones: hands sit behind their chips, neighbouring seats in two staggered rows so they don't pile up
        hand.x = at(Rchip).x; hand.z = at(Rchip).z - (i % 2 ? 3.7 : 2.0);
      }
      layout.seats.push({ hand, chip: at(Rchip), label: at(Rlabel), th });
    }
  }

  // seat rings
  const rings = [];
  const ringGeo = new THREE.RingGeometry(0.44, 0.52, 40);
  function buildRings() {
    for (const r of rings) scene.remove(r);
    rings.length = 0;
    for (let i = 0; i < SEATS; i++) {
      const r = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xf2c14e, transparent: true, opacity: 0.25, side: THREE.DoubleSide, depthWrite: false }));
      r.rotation.x = -Math.PI / 2; r.position.copy(layout.seats[i].chip); r.position.y = FELT_Y + 0.012;
      r.userData.mode = 'idle'; scene.add(r); rings.push(r);
    }
  }

  // ---- generic tween ----
  const anims = new Set();
  const now = () => performance.now() / 1000;
  function tween(obj, o) {
    obj.userData.anim = {
      t0: now() + (o.delay || 0), dur: o.dur ?? 0.45, arc: o.arc || 0,
      from: obj.position.clone(), to: o.to ? o.to.clone() : obj.position.clone(),
      rf: { x: obj.rotation.x, y: obj.rotation.y, z: obj.rotation.z }, rt: o.rot || null,
      onStart: o.onStart, onDone: o.onDone, started: false, hide: !!o.hide,
    };
    if (o.hide) obj.visible = false;
    anims.add(obj);
  }
  function stepAnims() {
    const t = now();
    for (const obj of anims) {
      const a = obj.userData.anim;
      if (t < a.t0) continue;
      if (!a.started) { a.started = true; obj.visible = true; a.onStart?.(); }
      const k = clamp01((t - a.t0) / a.dur), e = easeOut(k);
      obj.position.lerpVectors(a.from, a.to, e);
      obj.position.y += Math.sin(Math.PI * e) * a.arc;
      if (a.rt) {
        obj.rotation.x = a.rf.x + (a.rt.x - a.rf.x) * e;
        obj.rotation.y = a.rf.y + (a.rt.y - a.rf.y) * e;
        obj.rotation.z = a.rf.z + (a.rt.z - a.rf.z) * e;
      }
      if (k >= 1) { anims.delete(obj); obj.userData.anim = null; a.onDone?.(); }
    }
  }

  // ---- cards ----
  const cardGeo = new THREE.BoxGeometry(0.7, 0.012, 1.0);
  const sideMat = new THREE.MeshLambertMaterial({ color: 0xe9e4d3 });
  let backStyle = 'classic';
  let backMat = new THREE.MeshLambertMaterial({ map: backTexture(backStyle) });
  const cards = new Map();
  let spawnClock = 0;
  const hi = !mobile;
  const faceMat = (c) => new THREE.MeshLambertMaterial({ map: faceTexture(c, hi, backStyle) });

  // position of card i (of n) in hand h (of nh) for a seat, or in the dealer's row
  function cardTarget(ownerKey, seatIdx, h, nh, i, n) {
    const sc = layout.cardScale;
    if (ownerKey === 'D') return { pos: new THREE.Vector3((i - (n - 1) / 2) * 0.62 * sc, CARD_Y + i * 0.014, layout.dealerZ) };
    const base = layout.seats[seatIdx].hand;
    const hx = (h - (nh - 1) / 2) * (nh > 1 ? 0.95 : 0) * sc;
    const fan = (i - (n - 1) / 2) * 0.2 * sc;
    return { pos: new THREE.Vector3(base.x + hx + fan, CARD_Y + i * 0.014, base.z - 0.3 * sc + i * 0.22 * sc) };
  }

  function makeCard(key, card) {
    const mats = [sideMat, sideMat, card ? faceMat(card) : backMat, backMat, sideMat, sideMat];
    const m = new THREE.Mesh(cardGeo, mats);
    m.castShadow = !mobile; m.scale.setScalar(layout.cardScale);
    m.userData = { key, id: card ? card.r + card.s : null, jitter: (Math.random() - 0.5) * 0.12 };
    m.position.copy(SHOE_POS); m.rotation.set(0, 0, card ? 0 : Math.PI);
    scene.add(m); cards.set(key, m);
    return m;
  }
  function dropCard(key) {
    const m = cards.get(key); if (!m) return;
    cards.delete(key);
    tween(m, { to: DISCARD, dur: 0.5, arc: 0.4, onDone: () => { scene.remove(m); m.material[2] !== backMat && m.material[2].dispose(); } });
  }

  function syncCards(state) {
    if (state.settings.deckStyle !== backStyle) {
      backStyle = state.settings.deckStyle; backMat = new THREE.MeshLambertMaterial({ map: backTexture(backStyle) });
      for (const k of [...cards.keys()]) { scene.remove(cards.get(k)); cards.delete(k); }
    }
    const owners = [
      ...state.seats.flatMap((s) => s.hands.map((hd, h) => ({ key: `${s.id}.${h}`, seat: s.seat, h, nh: s.hands.length, list: hd.cards }))),
      { key: 'D', seat: -1, h: 0, nh: 1, list: state.dealer.cards },
    ];
    const wanted = new Set();
    const clock = now();
    if (spawnClock < clock) spawnClock = clock;
    const maxLen = Math.max(0, ...owners.map((o) => o.list.length));
    for (let i = 0; i < maxLen; i++) {
      for (const o of owners) {
        if (i >= o.list.length) continue;
        const key = `${o.key}:${i}`; wanted.add(key);
        const card = o.list[i];
        const id = card ? card.r + card.s : null;
        const tg = cardTarget(o.key, o.seat, o.h, o.nh, i, o.list.length);
        let m = cards.get(key);
        if (m && m.userData.id !== id && !(m.userData.id === null && id)) { dropCard(key); m.userData.key = ''; m = null; }
        if (!m) {
          m = makeCard(key, card);
          tween(m, { to: tg.pos, rot: { x: 0, y: m.userData.jitter, z: card ? 0 : Math.PI }, dur: 0.5, arc: 1.1, delay: spawnClock - clock, hide: true, onStart: () => sfx.deal() });
          spawnClock += 0.32;
        } else {
          if (m.userData.id === null && id) { // reveal hole card
            m.userData.id = id; m.material[2] = faceMat(card);
            tween(m, { to: tg.pos, rot: { x: 0, y: m.userData.jitter, z: 0 }, dur: 0.6, arc: 0.9, onStart: () => sfx.flip() });
          } else if (m.position.distanceToSquared(tg.pos) > 1e-4 && !m.userData.anim) {
            tween(m, { to: tg.pos, rot: { x: 0, y: m.userData.jitter, z: card ? 0 : Math.PI }, dur: 0.3 });
          } else if (m.userData.anim) { m.userData.anim.to.copy(tg.pos); }
        }
        m.scale.setScalar(layout.cardScale);
      }
    }
    for (const key of [...cards.keys()]) if (!wanted.has(key)) dropCard(key);
    for (const ch of [...scene.children]) if (ch.geometry === cardGeo && cards.get(ch.userData.key) !== ch && !ch.userData.anim) scene.remove(ch);
  }

  // ---- chips ----
  const chipGeo = new THREE.CylinderGeometry(0.27, 0.27, 0.08, 28);
  const chipMats = new Map();
  function chipMat(d) {
    if (chipMats.has(d.v)) return chipMats.get(d.v);
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const g = cv.getContext('2d'); g.fillStyle = d.c; g.fillRect(0, 0, 128, 128);
    g.strokeStyle = '#fff'; g.lineWidth = 10; g.setLineDash([16, 14]); g.beginPath(); g.arc(64, 64, 52, 0, 7); g.stroke();
    g.setLineDash([]); g.lineWidth = 3; g.beginPath(); g.arc(64, 64, 34, 0, 7); g.stroke();
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
    const side = new THREE.MeshStandardMaterial({ color: d.c, roughness: 0.5 });
    const top = new THREE.MeshStandardMaterial({ map: t, roughness: 0.5 });
    const mats = [side, top, top]; chipMats.set(d.v, mats); return mats;
  }
  function buildStack(amount, dropIn) {
    const grp = new THREE.Group();
    let rest = amount, total = 0; const cols = [];
    for (const d of DENOMS) { const n = Math.floor(rest / d.v); rest -= n * d.v; if (n) cols.push({ d, n: Math.min(n, 10) }); total += n; }
    cols.slice(0, 3).forEach((col, ci) => {
      for (let k = 0; k < col.n; k++) {
        const c = new THREE.Mesh(chipGeo, chipMat(col.d)); c.castShadow = !mobile;
        const to = new THREE.Vector3((ci - (Math.min(cols.length, 3) - 1) / 2) * 0.62, 0.05 + k * 0.085, 0);
        c.position.copy(to);
        if (dropIn) { c.position.y += 2.5; grp.add(c); c.userData = {}; tween(c, { to, dur: 0.35, delay: (ci * 4 + k) * 0.05, hide: true, onStart: k === 0 ? () => sfx.chip() : undefined }); c.position.y = to.y + 2.5; } else grp.add(c);
      }
    });
    return grp;
  }
  const stacks = new Map(); // seatIdx -> {key, bet, pay}
  function syncChips(state) {
    const used = new Set();
    for (const s of state.seats) {
      used.add(s.seat);
      const won = s.outcome === 'win' || s.outcome === 'blackjack';
      const key = `${s.bet}|${won ? s.roundNet : 0}`;
      const cur = stacks.get(s.seat);
      if (cur && cur.key === key) continue;
      if (cur) { scene.remove(cur.bet); if (cur.pay) scene.remove(cur.pay); stacks.delete(s.seat); }
      if (!s.bet) continue;
      const base = layout.seats[s.seat].chip;
      const bet = buildStack(s.bet, true); bet.position.set(base.x - (won ? 0.5 : 0), FELT_Y, base.z); scene.add(bet);
      let pay = null;
      if (won) { pay = buildStack(s.roundNet, true); pay.position.set(base.x + 0.55, FELT_Y, base.z + 0.1); scene.add(pay); }
      stacks.set(s.seat, { key, bet, pay });
    }
    for (const [seat, v] of [...stacks]) if (!used.has(seat)) { scene.remove(v.bet); if (v.pay) scene.remove(v.pay); stacks.delete(seat); }
  }
  function relayoutChips() { for (const v of stacks.values()) { scene.remove(v.bet); if (v.pay) scene.remove(v.pay); } stacks.clear(); }

  // ---- confetti ----
  const bursts = [];
  function burst(pos, colors = [0xf2c14e, 0x3ddc84, 0xffffff, 0xff5c6c]) {
    const n = mobile ? 40 : 90;
    const geo = new THREE.BufferGeometry();
    const p = new Float32Array(n * 3), c = new Float32Array(n * 3), v = [];
    for (let i = 0; i < n; i++) {
      p.set([pos.x, pos.y + 0.5, pos.z], i * 3);
      const col = new THREE.Color(colors[i % colors.length]); c.set([col.r, col.g, col.b], i * 3);
      v.push(new THREE.Vector3((Math.random() - 0.5) * 5, 3 + Math.random() * 5, (Math.random() - 0.5) * 5));
    }
    geo.setAttribute('position', new THREE.BufferAttribute(p, 3)); geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.16, vertexColors: true, transparent: true }));
    scene.add(pts); bursts.push({ pts, v, t: 0 });
  }
  function stepBursts(dt) {
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i]; b.t += dt;
      const a = b.pts.geometry.attributes.position;
      for (let k = 0; k < b.v.length; k++) { b.v[k].y -= 9 * dt; a.setXYZ(k, a.getX(k) + b.v[k].x * dt, Math.max(0.2, a.getY(k) + b.v[k].y * dt), a.getZ(k) + b.v[k].z * dt); }
      a.needsUpdate = true; b.pts.material.opacity = Math.max(0, 1 - b.t / 2);
      if (b.t > 2) { scene.remove(b.pts); b.pts.geometry.dispose(); b.pts.material.dispose(); bursts.splice(i, 1); }
    }
  }

  // ---- state sync ----
  const hostView = false; // everyone sits at the player side; the dealer is automated
  let lastState = null;
  const seenResults = new Set();
  function sync(state, youId) {
    state._you = youId;
    lastState = state;
    felt.material.color.setHex(FELTS[state.settings.table] || FELTS.green);
    drawDecal(state.settings);
    syncCards(state);
    syncChips(state);
    const bySeat = new Map(state.seats.map((s) => [s.seat, s]));
    rings.forEach((r, i) => {
      const s = bySeat.get(i);
      let mode = 'idle';
      if (s) {
        mode = 'seat';
        if (state.turn === s.id) mode = 'turn';
        else if (state.phase === 'results' && s.outcome) mode = s.outcome === 'win' || s.outcome === 'blackjack' ? 'win' : s.outcome === 'push' ? 'push' : 'lose';
      }
      r.userData.mode = mode;
      if (s && state.phase === 'results' && (s.outcome === 'win' || s.outcome === 'blackjack')) {
        const k = `${state.round}:${s.id}`;
        if (!seenResults.has(k)) { seenResults.add(k); burst(layout.seats[i].chip); }
      }
    });
  }

  // ---- camera ----
  function resetCamera() {
    const aspect = camera.aspect || 1.6;
    const vf = THREE.MathUtils.degToRad(camera.fov);
    const hf = 2 * Math.atan(Math.tan(vf / 2) * aspect);
    const halfW = compact ? 4.6 : 8.6, halfD = compact ? 5.4 : 5.8;
    const polar = compact ? 0.82 : 0.95;
    const dW = halfW / Math.tan(hf / 2), dH = (halfD * Math.sin(polar) + 1.5) / Math.tan(vf / 2);
    const dist = Math.max(dW, dH, 9) * (compact ? 1.08 : 1.22);
    const az = hostView ? Math.PI : 0;
    const tz = compact ? 2.3 : 0.9;
    controls.target.set(0, 0, hostView ? tz - 1.6 : tz);
    camera.position.set(
      controls.target.x + dist * Math.sin(polar) * Math.sin(az),
      controls.target.y + dist * Math.cos(polar),
      controls.target.z + dist * Math.sin(polar) * Math.cos(az),
    );
    controls.minDistance = dist * 0.55; controls.maxDistance = dist * 1.5;
    controls.update();
  }

  function resize() {
    const w = canvas.clientWidth || window.innerWidth, h = canvas.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    const c = w / h < 0.95;
    if (c !== compact || !layout.seats.length) {
      compact = c; computeLayout(); buildRings(); relayoutChips();
      for (const k of [...cards.keys()]) { scene.remove(cards.get(k)); cards.delete(k); }
      anims.clear();
      if (lastState) sync(lastState, lastState._you);
    }
    resetCamera();
  }
  window.addEventListener('resize', resize);
  computeLayout(); buildRings(); resize();

  // ---- frame loop ----
  const tmp = new THREE.Vector3();
  const frameCbs = [];
  let last = now();
  function frame() {
    const t = now(), dt = Math.min(0.05, t - last); last = t;
    stepAnims(); stepBursts(dt);
    for (const r of rings) {
      const m = r.userData.mode, mat = r.material;
      if (m === 'turn') { mat.color.setHex(0xffe08a); mat.opacity = 0.7 + 0.3 * Math.sin(t * 6); r.scale.setScalar(1.1 + 0.08 * Math.sin(t * 6)); }
      else { r.scale.setScalar(1); mat.opacity = m === 'idle' ? 0.12 : m === 'seat' ? 0.45 : 0.9; mat.color.setHex(m === 'win' ? 0x3ddc84 : m === 'lose' ? 0xff5c6c : m === 'push' ? 0xffffff : 0xf2c14e); }
    }
    neon.material.color.setHSL(0.12, 0.8, 0.5 + 0.1 * Math.sin(t * 1.5));
    controls.update();
    renderer.render(scene, camera);
    for (const cb of frameCbs) cb();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  function toScreen(v) {
    tmp.copy(v).project(camera);
    return { x: (tmp.x * 0.5 + 0.5) * canvas.clientWidth, y: (-tmp.y * 0.5 + 0.5) * canvas.clientHeight, front: tmp.z < 1 };
  }
  return {
    sync, resetCamera, toScreen, burst,
    onFrame: (cb) => frameCbs.push(cb),
    seatLabel: (i) => layout.seats[i].label.clone().setY(FELT_Y),
    seatHand: (i) => layout.seats[i].hand.clone().setY(FELT_Y + 0.4),
    dealerLabel: () => new THREE.Vector3(0, FELT_Y, -4.6),
    dealerHandAnchor: () => new THREE.Vector3(0, FELT_Y + 0.2, layout.dealerZ - 0.55 * layout.cardScale),
    handAnchor: (i, h, nh) => { const b = layout.seats[i].hand; const sc = layout.cardScale; return new THREE.Vector3(b.x + (h - (nh - 1) / 2) * (nh > 1 ? 0.95 : 0) * sc, FELT_Y + 0.2, b.z - 0.3 * sc - 0.55 * sc); },
    isCompact: () => compact,
    debug: () => ({ aspect: camera.aspect, pos: camera.position.toArray().map((n) => +n.toFixed(1)), dist: camera.position.distanceTo(controls.target), w: canvas.clientWidth, h: canvas.clientHeight, compact, cards: cards.size, anims: anims.size, children: scene.children.filter((c) => c.geometry === cardGeo).length }),
  };
}
