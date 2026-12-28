// La maison d'un groupe, en 3D : trois pièces, leurs meubles, et le Konverto de chacun.
import * as THREE from './vendor/three.module.min.js';
import { ready, loadLook, buildKonverto, clips, placeParticles, disposeTree, canvasTex, mesh, mat } from './konverto3d.js';

const HALF = 4.5; // la pièce fait 9 × 9
const LIME = 0xc6f542;
const INK = 0x1b1e27;
const WOOD = 0xb98a5a;
const CREAM = 0xf1ece2;
const ORANGE = 0xff7a3d;
const glow = (c, k = 1.4) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: k, roughness: 0.5 });
const cyl = (r1, r2, h, n = 28) => new THREE.CylinderGeometry(r1, r2, h, n);
const ball = (r, n = 24) => new THREE.SphereGeometry(r, n, Math.round(n * 0.7));
// Un bloc aux bords doux
function soft(w, h, d, r = 0.12) {
  const b = Math.min(r, w / 2 - 0.01, h / 2 - 0.01, d / 2 - 0.01);
  const [x, y] = [w / 2 - b, h / 2 - b];
  const s = new THREE.Shape();
  s.moveTo(-x, -y); s.lineTo(x, -y); s.lineTo(x, y); s.lineTo(-x, y); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: d - 2 * b, bevelSize: b, bevelThickness: b, bevelSegments: 3, steps: 1 });
  g.translate(0, 0, -(d - 2 * b) / 2);
  return g;
}
const put = (g, geo, m, pos, rot) => { const x = mesh(geo, m, pos, rot); x.castShadow = x.receiveShadow = true; g.add(x); return x; };
const box = (g, w, h, d, m, pos, r, rot) => put(g, soft(w, h, d, r), m, pos, rot);
// Le signe de Konvert : une flèche de lecture entre deux flèches qui tournent
const sign = (bg, fg) => canvasTex(256, 256, (c, w) => {
  c.fillStyle = bg; c.fillRect(0, 0, w, w);
  c.strokeStyle = c.fillStyle = fg; c.lineWidth = 18; c.lineCap = 'round';
  for (const a of [0.35, Math.PI + 0.35]) {
    c.beginPath(); c.arc(128, 128, 74, a, a + 2.2); c.stroke();
    const e = a + 2.32; const [x, y] = [128 + 74 * Math.cos(e), 128 + 74 * Math.sin(e)];
    c.save(); c.translate(x, y); c.rotate(e + Math.PI / 2); c.beginPath(); c.moveTo(24, 0); c.lineTo(-14, -26); c.lineTo(-14, 26); c.fill(); c.restore();
  }
  c.beginPath(); c.moveTo(166, 128); c.lineTo(108, 92); c.lineTo(108, 164); c.fill();
});

/* ---------- Les meubles ---------- */
// Chacun est dessiné face à +z, posé au sol (ou contre un mur). userData.tick(t) l'anime.
const MAKE = {
  rug(g) {
    put(g, cyl(2.3, 2.3, 0.05, 64), mat(0x2a2f3d), [0, 0.03, 0]).castShadow = false;
    put(g, new THREE.TorusGeometry(1.85, 0.07, 10, 72), mat(LIME), [0, 0.05, 0], [Math.PI / 2, 0, 0]).castShadow = false;
    put(g, new THREE.TorusGeometry(1.2, 0.04, 10, 60), mat(CREAM), [0, 0.05, 0], [Math.PI / 2, 0, 0]).castShadow = false;
  },
  plant(g) {
    put(g, cyl(0.42, 0.3, 0.6), mat(ORANGE), [0, 0.3, 0]);
    put(g, cyl(0.37, 0.37, 0.05), mat(0x4a3426), [0, 0.59, 0]);
    const leaf = new THREE.SphereGeometry(0.5, 16, 10); leaf.scale(0.3, 1, 0.1); leaf.translate(0, 0.5, 0);
    for (let i = 0; i < 9; i++) { const l = put(g, leaf, mat(i % 2 ? 0x3f9d5a : 0x5cbf72), [0, 0.55, 0]); l.rotation.set(0.3 + (i % 3) * 0.28, i * 2.4, 0, 'YXZ'); l.scale.setScalar(0.95 + (i % 3) * 0.18); }
  },
  pouf(g) {
    const s = ball(0.7, 32); s.scale(1, 0.62, 1); put(g, s, mat(LIME, { roughness: 0.8, clearcoat: 0 }), [0, 0.42, 0]);
    put(g, cyl(0.08, 0.08, 0.05), mat(INK), [0, 0.85, 0]);
  },
  lamp(g) {
    put(g, cyl(0.42, 0.46, 0.1), mat(INK), [0, 0.05, 0]);
    put(g, cyl(0.045, 0.045, 2.7), mat(INK), [0, 1.4, 0]);
    const s = put(g, new THREE.CylinderGeometry(0.34, 0.58, 0.62, 32, 1, true), new THREE.MeshStandardMaterial({ color: 0xfff1cf, emissive: 0xffd58a, emissiveIntensity: 0.9, side: THREE.DoubleSide }), [0, 2.85, 0]); s.castShadow = false;
    const l = new THREE.PointLight(0xffcf8a, 9, 7, 1.8); l.position.set(0, 2.6, 0); g.add(l);
  },
  sofa(g) {
    const m = mat(0x5a63d8, { roughness: 0.85, clearcoat: 0 });
    box(g, 3, 0.5, 1.2, m, [0, 0.45, 0], 0.16);
    box(g, 3, 1.05, 0.4, m, [0, 0.95, -0.52], 0.18);
    for (const x of [-1.45, 1.45]) box(g, 0.38, 0.85, 1.25, m, [x, 0.62, 0], 0.17);
    for (const x of [-0.63, 0.63]) box(g, 1.2, 0.26, 1, mat(0x717af0, { roughness: 0.85, clearcoat: 0 }), [x, 0.78, 0.08], 0.12);
    box(g, 0.6, 0.6, 0.22, mat(LIME, { roughness: 0.8 }), [-0.95, 1.15, -0.15], 0.1, [-0.3, 0.2, 0.15]);
    for (const x of [-1.3, 1.3]) for (const z of [-0.45, 0.45]) put(g, cyl(0.06, 0.05, 0.22), mat(INK), [x, 0.11, z]);
  },
  table(g) {
    put(g, cyl(0.95, 0.95, 0.12, 48), mat(WOOD), [0, 0.62, 0]);
    for (let i = 0; i < 3; i++) { const a = (i * Math.PI * 2) / 3; put(g, cyl(0.06, 0.05, 0.62), mat(INK), [Math.sin(a) * 0.6, 0.3, Math.cos(a) * 0.6], [Math.cos(a) * -0.15, 0, Math.sin(a) * 0.15]); }
    put(g, cyl(0.17, 0.13, 0.26), mat(CREAM), [0.35, 0.81, 0.2]);
    put(g, cyl(0.17, 0.13, 0.26), mat(ORANGE), [-0.3, 0.81, 0.3]);
    box(g, 0.6, 0.08, 0.42, mat(0x717af0), [-0.1, 0.72, -0.32], 0.03, [0, 0.4, 0]);
  },
  tv(g) {
    box(g, 2.9, 0.6, 0.75, mat(WOOD), [0, 0.42, 0], 0.08);
    for (const x of [-0.72, 0.72]) box(g, 1.3, 0.42, 0.06, mat(0x9a7148), [x, 0.42, 0.37], 0.03);
    box(g, 2.5, 1.5, 0.12, mat(INK), [0, 1.62, 0], 0.05);
    const tex = sign('#10131b', '#c6f542'); tex.repeat.set(1.72, 1); tex.offset.set(-0.36, 0); tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    const s = put(g, new THREE.PlaneGeometry(2.3, 1.32), new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.9 }), [0, 1.62, 0.07]);
    g.userData.tick = (t) => { s.material.emissiveIntensity = 0.85 + 0.12 * Math.sin(t * 3); };
  },
  frame(g) {
    box(g, 1.5, 1.5, 0.12, mat(CREAM), [0, 0, 0.06], 0.04);
    put(g, new THREE.PlaneGeometry(1.22, 1.22), new THREE.MeshStandardMaterial({ map: sign('#c6f542', '#12151d') }), [0, 0, 0.13]);
  },
  bed(g) {
    box(g, 2.3, 0.4, 3.3, mat(WOOD), [0, 0.35, 0], 0.1);
    box(g, 2.3, 1.3, 0.22, mat(WOOD), [0, 0.75, -1.62], 0.1);
    box(g, 2.1, 0.36, 3.1, mat(CREAM, { roughness: 0.9, clearcoat: 0 }), [0, 0.66, 0.02], 0.14);
    box(g, 2.22, 0.3, 2.1, mat(0x7a5cff, { roughness: 0.9, clearcoat: 0 }), [0, 0.76, 0.56], 0.14);
    box(g, 2.24, 0.12, 0.36, mat(LIME, { roughness: 0.9 }), [0, 0.88, -0.38], 0.05);
    for (const x of [-0.52, 0.52]) box(g, 0.9, 0.28, 0.55, mat(0xffffff, { roughness: 0.9 }), [x, 0.96, -1.12], 0.13, [-0.15, 0, 0]);
  },
  lights(g) {
    const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(-2, 0.3, 0.1), new THREE.Vector3(0, -0.7, 0.18), new THREE.Vector3(2, 0.3, 0.1));
    g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 30, 0.02, 6), mat(INK)));
    const bulbs = Array.from({ length: 9 }, (_, i) => { const p = curve.getPoint((i + 0.5) / 9); const b = mesh(ball(0.1, 14), glow([LIME, 0xffb347, 0xff6fa5, 0x6fc3ff][i % 4]), [p.x, p.y - 0.1, p.z]); g.add(b); return b; });
    g.userData.tick = (t) => bulbs.forEach((b, i) => { b.material.emissiveIntensity = 0.7 + 0.9 * Math.max(0, Math.sin(t * 2 + i * 1.7)); });
  },
  shelf(g) {
    const m = mat(WOOD);
    for (const x of [-0.95, 0.95]) box(g, 0.1, 2.9, 0.55, m, [x, 1.45, 0], 0.03);
    for (const y of [0.1, 0.98, 1.86, 2.8]) box(g, 1.95, 0.1, 0.55, m, [0, y, 0], 0.03);
    const C = [LIME, ORANGE, 0x717af0, CREAM, 0xff6fa5, 0x5cbf72];
    for (let r = 0; r < 3; r++) for (let i = 0, x = -0.8; x < 0.35 + r * 0.2; i++) { const w = 0.1 + ((i * 7 + r * 3) % 4) * 0.025; const h = 0.45 + ((i * 5 + r) % 4) * 0.07; box(g, w, h, 0.36, mat(C[(i + r * 2) % 6]), [x + w / 2, 0.15 + r * 0.88 + h / 2, 0], 0.02); x += w + 0.02; }
    put(g, ball(0.17, 18), mat(LIME), [0.68, 1.2, 0]);
  },
  desk(g) {
    box(g, 2.5, 0.12, 1.1, mat(WOOD), [0, 1.05, 0], 0.05);
    for (const x of [-1.12, 1.12]) box(g, 0.1, 1, 0.95, mat(INK), [x, 0.5, 0], 0.03);
    box(g, 1.3, 0.8, 0.08, mat(INK), [0, 1.72, -0.28], 0.04);
    const s = put(g, new THREE.PlaneGeometry(1.16, 0.66), new THREE.MeshStandardMaterial({ color: 0x0c0e13, emissive: LIME, emissiveIntensity: 0.55 }), [0, 1.72, -0.235]); s.castShadow = false;
    put(g, cyl(0.05, 0.05, 0.3), mat(INK), [0, 1.22, -0.3]);
    put(g, cyl(0.26, 0.28, 0.04), mat(INK), [0, 1.13, -0.3]);
    box(g, 0.95, 0.06, 0.32, mat(CREAM), [-0.05, 1.14, 0.22], 0.025);
    put(g, cyl(0.12, 0.1, 0.22), mat(ORANGE), [0.92, 1.22, 0.1]);
  },
  clock(g) {
    put(g, cyl(0.72, 0.72, 0.1, 48), mat(INK), [0, 0, 0.05], [Math.PI / 2, 0, 0]);
    put(g, new THREE.TorusGeometry(0.72, 0.05, 12, 60), glow(LIME, 1.6), [0, 0, 0.09]);
    const hand = (len, w, c) => { const p = new THREE.Group(); p.position.z = 0.13; p.add(mesh(new THREE.BoxGeometry(w, len, 0.03), glow(c, 0.8), [0, len / 2, 0])); g.add(p); return p; };
    const [h, m] = [hand(0.34, 0.07, CREAM), hand(0.52, 0.045, LIME)];
    g.userData.tick = () => { const d = new Date(); m.rotation.z = -((d.getMinutes() + d.getSeconds() / 60) / 60) * Math.PI * 2; h.rotation.z = -(((d.getHours() % 12) + d.getMinutes() / 60) / 12) * Math.PI * 2; };
  },
  aquarium(g) {
    box(g, 1.7, 0.8, 0.8, mat(INK), [0, 0.4, 0], 0.06);
    box(g, 1.6, 0.18, 0.7, mat(0xe8cf9a, { roughness: 1, clearcoat: 0 }), [0, 0.92, 0], 0.03);
    const w = put(g, new THREE.BoxGeometry(1.62, 1.05, 0.72), new THREE.MeshStandardMaterial({ color: 0x4fb4ff, emissive: 0x1f6fc0, emissiveIntensity: 0.5, transparent: true, opacity: 0.38, depthWrite: false }), [0, 1.36, 0]); w.castShadow = false;
    box(g, 1.7, 0.1, 0.8, mat(INK), [0, 1.93, 0], 0.04);
    const fish = [ORANGE, LIME, 0xff6fa5].map((c, i) => { const f = new THREE.Group(); const b = ball(0.12, 14); b.scale(1.5, 1, 0.6); f.add(mesh(b, glow(c, 0.35)), mesh(new THREE.ConeGeometry(0.1, 0.16, 4), glow(c, 0.35), [-0.22, 0, 0], [0, 0, -Math.PI / 2])); f.position.y = 1.18 + i * 0.24; g.add(f); return f; });
    g.userData.tick = (t) => fish.forEach((f, i) => { const a = t * (0.5 + i * 0.17) + i * 2; f.position.x = Math.sin(a) * 0.52; f.position.z = Math.cos(a * 2) * 0.12; f.rotation.y = Math.cos(a) > 0 ? 0 : Math.PI; });
  },
  tree(g) {
    put(g, cyl(0.22, 0.34, 1.7), mat(0x7a5236, { roughness: 1, clearcoat: 0 }), [0, 0.85, 0]);
    for (const [x, y, z, r, c] of [[0, 2.7, 0, 1.15, 0x4fae62], [0.75, 2.2, 0.2, 0.75, 0x5cbf72], [-0.7, 2.25, 0.3, 0.8, 0x3f9d5a], [0.1, 3.4, -0.1, 0.75, 0x5cbf72]]) put(g, ball(r, 20), mat(c, { roughness: 0.95, clearcoat: 0 }), [x, y, z]);
    for (let i = 0; i < 6; i++) put(g, ball(0.12, 12), mat(ORANGE), [Math.sin(i * 1.4) * 0.95, 2.1 + (i % 3) * 0.5, 0.75 + (i % 2) * 0.25]);
  },
  fire(g) {
    for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2; put(g, ball(0.2, 10), mat(0x8d93a3, { roughness: 1, clearcoat: 0 }), [Math.sin(a) * 0.72, 0.12, Math.cos(a) * 0.72]); }
    for (let i = 0; i < 3; i++) put(g, cyl(0.09, 0.09, 1), mat(0x7a5236), [0, 0.2, 0], [Math.PI / 2 - 0.2, 0, (i * Math.PI) / 3]);
    const f = [[0.34, 0.95, 0xff6a2b], [0.24, 0.72, 0xffa531], [0.13, 0.46, 0xfff0a8]].map(([r, h, c]) => { const k = new THREE.ConeGeometry(r, h, 14); k.translate(0, h / 2, 0); const m = mesh(k, glow(c, 1.3), [0, 0.2, 0]); g.add(m); return m; });
    const l = new THREE.PointLight(0xff9a4a, 16, 9, 1.7); l.position.y = 1; g.add(l);
    g.userData.tick = (t) => { f.forEach((m, i) => { m.scale.set(1 + 0.08 * Math.sin(t * 9 + i), 1 + 0.16 * Math.sin(t * 11 + i * 2), 1 + 0.08 * Math.cos(t * 8 + i)); m.rotation.y = t * (1 + i); }); l.intensity = 15 + 3 * Math.sin(t * 13) + 2 * Math.sin(t * 7); };
  },
  bench(g) {
    for (const z of [-0.25, 0, 0.25]) box(g, 2.3, 0.09, 0.2, mat(WOOD), [0, 0.58, z], 0.03);
    for (const y of [0.9, 1.15]) box(g, 2.3, 0.18, 0.08, mat(WOOD), [0, y, -0.4], 0.03, [-0.12, 0, 0]);
    for (const x of [-0.9, 0.9]) { box(g, 0.1, 0.56, 0.66, mat(INK), [x, 0.28, 0], 0.03); box(g, 0.1, 0.75, 0.08, mat(INK), [x, 0.92, -0.45], 0.03, [-0.12, 0, 0]); }
  },
  hammock(g) {
    for (const x of [-1.7, 1.7]) put(g, cyl(0.09, 0.11, 1.9), mat(WOOD), [x, 0.95, 0], [0, 0, x > 0 ? -0.12 : 0.12]);
    const n = 20; const p = new THREE.PlaneGeometry(3.1, 1.1, n, 6); const a = p.attributes.position;
    for (let i = 0; i < a.count; i++) { const [x, y] = [a.getX(i), a.getY(i)]; const k = 1 - (x / 1.55) ** 2; a.setXYZ(i, x, 1.62 - 0.95 * k + 0.35 * k * (y / 0.55) ** 2, y * (0.25 + 0.75 * k)); }
    p.computeVertexNormals();
    const cloth = canvasTex(128, 32, (c) => { ['#ff7a3d', '#f1ece2', '#c6f542', '#f1ece2'].forEach((k, i) => { c.fillStyle = k; c.fillRect(0, i * 8, 128, 8); }); });
    const m = put(g, p, new THREE.MeshStandardMaterial({ map: cloth, side: THREE.DoubleSide, roughness: 0.9 }), [0, 0.1, 0]);
    g.userData.tick = (t) => { m.rotation.x = 0.05 * Math.sin(t * 1.3); };
  },
  arcade(g) {
    box(g, 1.25, 1.1, 1, mat(INK), [0, 0.55, 0], 0.07);
    box(g, 1.25, 1.55, 0.6, mat(INK), [0, 1.8, -0.2], 0.07);
    box(g, 1.27, 0.16, 0.55, mat(0x7a5cff), [0, 1.16, 0.32], 0.05, [0.2, 0, 0]);
    put(g, cyl(0.03, 0.03, 0.24), mat(CREAM), [-0.3, 1.34, 0.34]); put(g, ball(0.09, 14), mat(ORANGE), [-0.3, 1.47, 0.34]);
    for (const x of [0.12, 0.34]) put(g, cyl(0.07, 0.07, 0.07), glow(LIME, 0.7), [x, 1.28, 0.38]);
    const c = document.createElement('canvas'); c.width = 64; c.height = 56; const x = c.getContext('2d'); const tex = new THREE.CanvasTexture(c); tex.magFilter = THREE.NearestFilter; tex.colorSpace = THREE.SRGBColorSpace;
    put(g, new THREE.PlaneGeometry(0.98, 0.84), new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 1 }), [0, 1.86, 0.11]).castShadow = false;
    box(g, 1.27, 0.34, 0.66, glow(LIME, 0.75), [0, 2.55, -0.15], 0.06);
    let last = -1;
    g.userData.tick = (t) => { const k = Math.floor(t * 8); if (k === last) return; last = k; x.fillStyle = '#10131b'; x.fillRect(0, 0, 64, 56); x.fillStyle = '#c6f542'; const y = 28 + Math.round(16 * Math.sin(k / 6)); x.fillRect(4, y - 7, 3, 14); x.fillRect(57, 28 + Math.round(16 * Math.sin(k / 6 + 1)) - 7, 3, 14); x.fillStyle = '#ff7a3d'; x.fillRect(8 + Math.abs(((k * 2) % 92) - 46), 28 + Math.round(16 * Math.sin(k / 5)), 4, 4); tex.needsUpdate = true; };
  },
  pool(g) {
    put(g, new THREE.TorusGeometry(1.35, 0.27, 16, 48), mat(0xff6fa5), [0, 0.28, 0], [Math.PI / 2, 0, 0]);
    put(g, new THREE.TorusGeometry(1.35, 0.22, 16, 48), mat(CREAM), [0, 0.56, 0], [Math.PI / 2, 0, 0]);
    const w = put(g, cyl(1.3, 1.3, 0.08, 48), new THREE.MeshStandardMaterial({ color: 0x5cc4ff, emissive: 0x1f7fd0, emissiveIntensity: 0.45, roughness: 0.15 }), [0, 0.46, 0]);
    const d = new THREE.Group(); d.add(mesh(new THREE.TorusGeometry(0.26, 0.1, 12, 24), mat(0xf7c948), [0, 0, 0], [Math.PI / 2, 0, 0]), mesh(ball(0.15, 14), mat(0xf7c948), [0.24, 0.28, 0]), mesh(new THREE.ConeGeometry(0.06, 0.14, 10), mat(ORANGE), [0.42, 0.27, 0], [0, 0, -Math.PI / 2])); g.add(d);
    g.userData.tick = (t) => { d.position.set(Math.sin(t * 0.4) * 0.6, 0.56 + 0.03 * Math.sin(t * 2), Math.cos(t * 0.4) * 0.6); d.rotation.y = t * 0.4 + 1.5; w.position.y = 0.46 + 0.01 * Math.sin(t * 1.7); };
  },
  jukebox(g) {
    box(g, 1.4, 1.6, 0.8, mat(0x7a3b2e), [0, 0.8, 0], 0.1);
    put(g, cyl(0.7, 0.7, 0.8, 40), mat(0x7a3b2e), [0, 1.6, 0], [Math.PI / 2, 0, 0]);
    const rings = [[0.6, LIME], [0.48, ORANGE], [0.36, 0xff6fa5]].map(([r, c]) => { const m = mesh(new THREE.TorusGeometry(r, 0.045, 10, 40, Math.PI), glow(c), [0, 1.6, 0.41]); g.add(m); return m; });
    for (const s of [-1, 1]) g.add(mesh(new THREE.CapsuleGeometry(0.045, 1, 4, 10), glow(LIME), [s * 0.6, 1.05, 0.41]));
    box(g, 0.95, 0.6, 0.06, mat(INK), [0, 0.55, 0.4], 0.03);
    for (let i = 0; i < 5; i++) box(g, 0.8, 0.035, 0.04, mat(0xd8b46a), [0, 0.35 + i * 0.1, 0.44], 0.012);
    box(g, 0.85, 0.3, 0.05, glow(0xfff1cf, 0.6), [0, 1.2, 0.41], 0.02);
    g.userData.tick = (t) => rings.forEach((m, i) => { m.material.emissiveIntensity = 0.7 + 0.8 * Math.max(0, Math.sin(t * 4 - i)); });
  },
  fountain(g) {
    const stone = mat(0xb9bfcc, { roughness: 0.9, clearcoat: 0.1 }); const water = new THREE.MeshStandardMaterial({ color: 0x7ad0ff, emissive: 0x2a8ad8, emissiveIntensity: 0.5, roughness: 0.15 });
    put(g, cyl(1.2, 1.3, 0.45, 40), stone, [0, 0.22, 0]); put(g, cyl(1.05, 1.05, 0.06, 40), water, [0, 0.45, 0]);
    put(g, cyl(0.16, 0.24, 1.1), stone, [0, 0.95, 0]); put(g, cyl(0.62, 0.2, 0.26, 32), stone, [0, 1.5, 0]); put(g, cyl(0.54, 0.54, 0.05, 32), water, [0, 1.63, 0]);
    const drops = Array.from({ length: 26 }, (_, i) => { const m = mesh(ball(0.05, 8), water); m.userData.k = i / 26; g.add(m); return m; });
    g.userData.tick = (t) => drops.forEach((m, i) => { const k = (t * 0.7 + m.userData.k * 3) % 1; const a = i * 2.4; const r = 0.05 + k * 0.85; m.position.set(Math.sin(a) * r, 1.65 + 2.2 * k - 3.4 * k * k, Math.cos(a) * r); });
  },
  disco(g) {
    put(g, cyl(0.02, 0.02, 1.2), mat(INK), [0, 5.1, 0]);
    const b = put(g, new THREE.IcosahedronGeometry(0.62, 3), new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: 0.12, flatShading: true, emissive: 0x5a6070, emissiveIntensity: 0.6 }), [0, 4.2, 0]);
    const l = [LIME, 0xff6fa5, 0x6fc3ff].map((c) => { const p = new THREE.PointLight(c, 12, 8, 1.6); g.add(p); return p; });
    g.userData.tick = (t) => { b.rotation.y = t * 0.8; l.forEach((p, i) => { const a = t * 0.9 + (i * Math.PI * 2) / 3; p.position.set(Math.sin(a) * 2.6, 2.4, Math.cos(a) * 2.6); }); };
  },
  statue(g) {
    box(g, 1.5, 0.7, 1.5, mat(0x2a2f3d), [0, 0.35, 0], 0.08);
    put(g, new THREE.PlaneGeometry(0.5, 0.5), new THREE.MeshStandardMaterial({ map: sign('#2a2f3d', '#c6f542') }), [0, 0.37, 0.76]).castShadow = false;
    const k = buildKonverto({ body: 'gold', accent: 'gold' });
    k.root.scale.setScalar(0.72);
    k.root.position.y = 0.7;
    const gold = new THREE.MeshStandardMaterial({ color: 0xf2c04a, metalness: 0.65, roughness: 0.28, emissive: 0x7a4d00, emissiveIntensity: 0.35 });
    k.root.traverse((o) => { if (o.isMesh) { o.castShadow = true; if (!k.eyes.includes(o)) o.material = gold; } });
    g.add(k.root);
  },
};
// Place prise au sol, pour que les Konvertos ne marchent pas sur les meubles
const ROOM_FOR = { rug: 0, disco: 0, plant: 0.45, pouf: 0.6, lamp: 0.4, sofa: 1.3, table: 0.85, tv: 1.2, bed: 1.7, shelf: 0.9, desk: 1.1, aquarium: 0.8, tree: 0.7, fire: 0.8, bench: 1, hammock: 1.4, arcade: 0.7, pool: 1.5, jukebox: 0.7, fountain: 1.2, statue: 0.8 };
const WALLED = ['frame', 'lights', 'clock'];
function build(id) {
  const g = new THREE.Group();
  MAKE[id](g);
  g.userData.id = id;
  return g;
}

/* ---------- La pièce ---------- */
export const WALLS = [0x424a5e, 0x5a4a78, 0xe9e2d2, 0xa9cf3b, 0xd8693a, 0x3f7f93];
function shell(room, color) {
  const g = new THREE.Group();
  const flat = (geo, m, pos, rot) => { const x = mesh(geo, m, pos, rot); x.receiveShadow = true; g.add(x); return x; };
  if (room === 2) {
    flat(soft(9.4, 0.5, 9.4, 0.2), mat(0x4e9a55, { roughness: 1, clearcoat: 0 }), [0, -0.25, 0]);
    for (let i = 0; i < 26; i++) { const [a, b] = [((i * 37) % 86) / 10 - 4.3, ((i * 53) % 86) / 10 - 4.3]; flat(new THREE.ConeGeometry(0.05, 0.2, 5), mat(0x6fc46f, { roughness: 1 }), [a, 0.08, b]); }
    const wood = mat(CREAM, { roughness: 0.9 });
    for (let i = 0; i < 12; i++) { const p = -4.2 + i * 0.764; for (const s of [0, 1]) { const x = flat(soft(0.42, 1.15, 0.1, 0.05), wood, s ? [-4.45, 0.55, p] : [p, 0.55, -4.45], s ? [0, Math.PI / 2, 0] : undefined); x.castShadow = true; } }
    for (const s of [0, 1]) flat(soft(9, 0.12, 0.08, 0.03), wood, s ? [-4.52, 0.75, 0] : [0, 0.75, -4.52], s ? [0, Math.PI / 2, 0] : undefined);
    return g;
  }
  const planks = canvasTex(512, 512, (c, w) => { for (let i = 0; i < 8; i++) { c.fillStyle = ['#c49a6c', '#bd9264', '#caa074', '#b88c5e'][i % 4]; c.fillRect(0, i * 64, w, 64); c.fillStyle = 'rgba(60,35,15,.35)'; c.fillRect(0, i * 64, w, 2); c.fillRect((i * 173) % 512, i * 64, 2, 64); } });
  flat(soft(9.4, 0.4, 9.4, 0.12), mat(0x8d6a45, { roughness: 0.9 }), [0, -0.21, 0]);
  flat(new THREE.PlaneGeometry(9, 9), new THREE.MeshStandardMaterial({ map: planks, roughness: 0.75 }), [0, 0, 0], [-Math.PI / 2, 0, 0]);
  const m = mat(color, { roughness: 0.95, clearcoat: 0 });
  flat(soft(9.4, 5.2, 0.25, 0.08), m, [0, 2.5, -4.62]);
  flat(soft(0.25, 5.2, 9.4, 0.08), m, [-4.62, 2.5, 0]);
  const trim = mat(CREAM);
  flat(soft(9, 0.26, 0.1, 0.03), trim, [0, 0.13, -4.45]);
  flat(soft(0.1, 0.26, 9, 0.03), trim, [-4.45, 0.13, 0]);
  // Une fenêtre sur la nuit
  const sky = canvasTex(256, 256, (c) => { const s = c.createLinearGradient(0, 0, 0, 256); s.addColorStop(0, '#0f1631'); s.addColorStop(1, '#39508f'); c.fillStyle = s; c.fillRect(0, 0, 256, 256); c.fillStyle = '#fff'; for (let i = 0; i < 40; i++) c.fillRect((i * 71) % 256, (i * 47) % 190, 2 + (i % 2), 2 + (i % 2)); c.fillStyle = '#fff3c4'; c.beginPath(); c.arc(186, 66, 24, 0, 7); c.fill(); });
  const z = room ? -2.2 : 2.4;
  flat(soft(0.16, 2.1, 1.9, 0.06), trim, [-4.46, 2.9, z]);
  flat(new THREE.PlaneGeometry(1.6, 1.8), new THREE.MeshBasicMaterial({ map: sky }), [-4.36, 2.9, z], [0, Math.PI / 2, 0]);
  flat(soft(0.08, 1.8, 0.07, 0.02), trim, [-4.34, 2.9, z]);
  flat(soft(0.08, 0.07, 1.6, 0.02), trim, [-4.34, 2.9, z]);
  return g;
}
function daylight(scene, room) {
  scene.add(new THREE.HemisphereLight(room === 2 ? 0xcfe0ff : 0xffffff, 0x4a4238, room === 2 ? 1.25 : 1.5));
  const s = new THREE.DirectionalLight(0xfff4e2, 2.1);
  s.position.set(5, 10, 6.5);
  s.castShadow = true;
  s.shadow.mapSize.set(1024, 1024);
  Object.assign(s.shadow.camera, { left: -7.5, right: 7.5, top: 7.5, bottom: -7.5, near: 1, far: 26 });
  s.shadow.bias = -0.0006;
  s.shadow.normalBias = 0.03;
  scene.add(s);
}
function painter(canvas, shadows = true) {
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.shadowMap.enabled = shadows;
  r.shadowMap.type = THREE.PCFSoftShadowMap;
  return r;
}
// [pièce, x, z, quart] pour un meuble ; [pièce, le long du mur, hauteur, 0 au fond ou 1 à gauche] au mur
function place(g, p) {
  if (WALLED.includes(g.userData.id)) {
    g.position.set(p[3] ? -4.44 : p[1], p[2], p[3] ? -p[1] : -4.44);
    g.rotation.y = p[3] ? Math.PI / 2 : 0;
  } else {
    g.position.set(p[1], 0, p[2]);
    g.rotation.y = (p[3] * Math.PI) / 4;
  }
}

// moved(id, position) : un meuble a été posé ailleurs ; picked(id) : touché en mode décoration ; met(uid) : un Konverto touché
export function createHome(canvas, { moved = () => {}, picked = () => {}, met = () => {}, labels = () => {} } = {}) {
  const renderer = painter(canvas);
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  const camera = new THREE.PerspectiveCamera(26, 1, 1, 80);
  const ray = new THREE.Raycaster();
  let scene = null;
  let state = null; // { room, wall, items: { id: position }, people: [{ uid, look, away }] }
  let things = new Map();
  let folk = [];
  let edit = false;
  let chosen = '';
  let ring = null;
  let angle = 0;
  let turn = 0;
  let alive = true;
  let raf = 0;
  let job = 0;

  // La distance et la hauteur qui montrent toute la pièce, coins compris, quelle que soit la fenêtre
  const fit = { w: 0, h: 0, room: -1, far: 24, y: 1.35 };
  function look(a) {
    camera.position.set(Math.sin(a) * fit.far * 0.86, fit.y - 1.35 + fit.far * 0.52, Math.cos(a) * fit.far * 0.86);
    camera.lookAt(0, fit.y, 0);
    camera.updateProjectionMatrix();
  }
  function frameRoom(w, h) {
    Object.assign(fit, { w, h, room: state?.room, far: 24, y: 1.35 });
    const top = state?.room === 2 ? 4.2 : 5.1;
    const corners = [[4.7, -0.4, 4.7], [-4.7, -0.4, 4.7], [4.7, -0.4, -4.7], [-4.7, top, 4.7], [4.7, top, -4.7], [-4.7, top, -4.7]].map((c) => new THREE.Vector3(...c));
    for (let i = 0; i < 14; i++) {
      look(Math.PI / 4);
      camera.updateMatrixWorld();
      const p = corners.map((c) => c.clone().project(camera));
      const [lo, hi] = [Math.min(...p.map((c) => c.y)), Math.max(...p.map((c) => c.y))];
      const wide = Math.max(...p.map((c) => Math.abs(c.x)));
      fit.y += ((lo + hi) / 2) * fit.far * 0.23;
      fit.far = Math.max(12, Math.min(70, fit.far * Math.max(wide / 0.93, (hi - lo) / 2 / (w > 600 ? 0.8 : 0.9))));
    }
  }
  function aim() {
    const w = canvas.clientWidth || 300;
    const h = canvas.clientHeight || 300;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    if (fit.w !== w || fit.h !== h || fit.room !== state?.room) frameRoom(w, h);
    look(Math.PI / 4 + angle);
  }
  const ro = new ResizeObserver(aim);
  ro.observe(canvas);

  // Des places libres, devant d'abord, loin des meubles et les uns des autres
  function spots(n) {
    const inTheWay = [...things.values()].filter((g) => ROOM_FOR[g.userData.id]);
    // Vu de la caméra : de côté, puis en profondeur. Deux Konvertos l'un derrière l'autre se cachent, il faut plus de place.
    const far = (ax, az, bx, bz) => Math.hypot((ax - bx - az + bz) / 1.41, (ax - bx + az - bz) / 3.1);
    const hidden = (x, z) => inTheWay.some((g) => { const [dx, dz] = [g.position.x - x, g.position.z - z]; const front = (dx + dz) / 1.41; return front > 0 && front < 2.6 && Math.abs(dx - dz) / 1.41 < ROOM_FOR[g.userData.id] * 0.9; });
    for (let gap = 1.6; gap > 0.5; gap -= 0.1) {
      const out = [];
      const grid = [];
      for (let x = -3.7; x <= 3.75; x += 0.31) for (let z = -3.4; z <= 3.75; z += 0.31) grid.push([x, z, Math.hypot(x - 0.6, z - 0.9)]);
      for (const [x, z] of grid.sort((a, b) => a[2] - b[2])) {
        if (out.length === n) break;
        if (out.every((o) => far(o[0], o[1], x, z) > gap) && (gap < 0.9 || !hidden(x, z)) && inTheWay.every((g) => Math.hypot(g.position.x - x, g.position.z - z) > ROOM_FOR[g.userData.id] + Math.min(0.55, gap * 0.4))) out.push([x, z]);
      }
      if (out.length === n) return out;
    }
    return Array.from({ length: n }, (_, i) => [Math.sin(i * 2.4) * (0.6 + i * 0.16), Math.cos(i * 2.4) * (0.6 + i * 0.16)]);
  }
  function settle() { const l = spots(folk.length); folk.forEach((f, i) => { [f.x, f.z] = l[i]; }); }
  const say = (f, name, once) => {
    const a = f.mixer.clipAction(clips()[name]);
    if (f.action === a && !once) return;
    a.reset().setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    a.clampWhenFinished = !!once;
    f.action?.fadeOut(0.2);
    a.fadeIn(f.action ? 0.2 : 0).play();
    f.action = a;
  };
  async function set(next) {
    const mine = ++job;
    await ready;
    await Promise.all(next.people.map((p) => loadLook(p.look).catch(() => {})));
    if (!alive || mine !== job) return;
    const was = state;
    state = next;
    if (scene) disposeTree(scene);
    scene = new THREE.Scene();
    daylight(scene, state.room);
    scene.add(shell(state.room, WALLS[state.wall] ?? WALLS[0]));
    things = new Map();
    for (const [id, p] of Object.entries(state.items)) if (MAKE[id] && p[0] === state.room) { const g = build(id); place(g, p); scene.add(g); things.set(id, g); }
    ring = mesh(new THREE.TorusGeometry(1, 0.05, 8, 48), glow(LIME, 1.5), [0, 0.06, 0], [Math.PI / 2, 0, 0]);
    ring.visible = false;
    scene.add(ring);
    folk = state.people.map((p, i) => {
      const k = buildKonverto(p.look);
      k.root.scale.setScalar(0.62);
      k.root.traverse((o) => { if (o.isMesh) o.castShadow = true; });
      k.worn.forEach(placeParticles);
      scene.add(k.root);
      const f = { uid: p.uid, away: p.away, k, mixer: new THREE.AnimationMixer(k.rig), action: null, face: Math.PI / 4 + Math.sin(i * 3.1) * 0.45, x: 0, z: 0 };
      f.mixer.addEventListener('finished', () => say(f, f.away ? 'Sleep' : 'Idle'));
      say(f, p.away ? 'Sleep' : 'Idle');
      f.mixer.setTime(i * 0.7);
      return f;
    });
    settle();
    folk.forEach((f) => f.k.root.position.set(f.x, 0, f.z));
    if (was?.room !== state.room) angle = 0;
    choose(things.has(chosen) ? chosen : '');
    aim();
  }
  function choose(id) {
    chosen = id;
    if (ring) ring.visible = false;
    mark();
  }
  function mark() {
    const g = things.get(chosen);
    if (!ring) return;
    ring.visible = !!g && edit;
    if (!g) return;
    const wall = WALLED.includes(chosen);
    ring.position.copy(g.position);
    ring.rotation.set(wall ? 0 : Math.PI / 2, wall ? g.rotation.y : 0, 0);
    if (wall) ring.position.add(new THREE.Vector3(g.rotation.y ? 0.12 : 0, 0, g.rotation.y ? 0 : 0.12)); else ring.position.y = 0.09;
    ring.scale.setScalar(wall ? 1.05 : Math.max(0.7, (ROOM_FOR[chosen] || 1.6) + 0.15));
  }
  const point = (e) => { const r = canvas.getBoundingClientRect(); ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), camera); };
  const hit = (list) => { const h = ray.intersectObjects(list, true)[0]; if (!h) return null; let o = h.object; while (o && !list.includes(o)) o = o.parent; return o; };
  const plane = new THREE.Plane();
  const spot = new THREE.Vector3();
  let down = null;
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', (e) => {
    if (!scene) return;
    canvas.setPointerCapture(e.pointerId);
    point(e);
    down = { x: e.clientX, y: e.clientY, far: 0, angle };
    if (!edit) return;
    const g = hit([...things.values()].filter((o) => o.userData.id !== 'rug')) || hit([...things.values()]);
    if (!g) return;
    choose(g.userData.id);
    picked(chosen);
    down.g = g;
    if (!WALLED.includes(chosen)) { plane.set(new THREE.Vector3(0, 1, 0), 0); if (ray.ray.intersectPlane(plane, spot)) down.from = [g.position.x - spot.x, g.position.z - spot.z]; }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!down) return;
    down.far = Math.max(down.far, Math.hypot(e.clientX - down.x, e.clientY - down.y));
    if (down.far < 5) return;
    if (!down.g) { angle = Math.max(-0.62, Math.min(0.62, down.angle - (e.clientX - down.x) * 0.006)); aim(); return; }
    point(e);
    const p = state.items[chosen];
    if (WALLED.includes(chosen)) {
      // Le mur touché : au fond, ou à gauche
      let best = null;
      for (const side of [0, 1]) {
        plane.set(side ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1), 4.44);
        if (!ray.ray.intersectPlane(plane, spot)) continue;
        const u = side ? -spot.z : spot.x;
        const out = Math.max(0, Math.abs(u) - HALF);
        if (!best || out < best[0]) best = [out, u, spot.y, side];
      }
      if (best) state.items[chosen] = [p[0], step(best[1], 3.6), Math.max(1.4, Math.min(4.3, Math.round(best[2] * 4) / 4)), best[3]];
    } else {
      plane.set(new THREE.Vector3(0, 1, 0), 0);
      if (ray.ray.intersectPlane(plane, spot)) state.items[chosen] = [p[0], step(spot.x + (down.from?.[0] || 0), 3.9), step(spot.z + (down.from?.[1] || 0), 3.9), p[3]];
    }
    place(down.g, state.items[chosen]);
    mark();
  });
  const step = (v, max) => Math.max(-max, Math.min(max, Math.round(v * 4) / 4));
  const up = (e) => {
    const d = down;
    down = null;
    if (!d) return;
    if (d.g) { if (d.far >= 5) { settle(); moved(d.g.userData.id, state.items[d.g.userData.id]); } return; }
    if (d.far >= 5) return;
    if (edit) { choose(''); picked(''); return; }
    point(e);
    const o = hit(folk.map((f) => f.k.root));
    const f = folk.find((x) => x.k.root === o);
    if (!f) return;
    say(f, f.away ? 'WakeUp' : ['Joy', 'Dance', 'Wave', 'Celebrate'][turn++ % 4], true);
    met(f.uid);
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', () => { down = null; });

  const clock = new THREE.Clock();
  const head = new THREE.Vector3();
  let odd = false;
  function frame() {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    if (!scene || document.hidden) return;
    odd = !odd;
    if (odd && folk.length > 8) return; // beaucoup de monde : une image sur deux
    const dt = Math.min(0.08, clock.getDelta());
    const t = clock.elapsedTime;
    for (const g of things.values()) g.userData.tick?.(t);
    for (const f of folk) {
      f.mixer.update(dt);
      const p = f.k.root.position;
      p.x += (f.x - p.x) * 0.08;
      p.z += (f.z - p.z) * 0.08;
      f.k.root.rotation.y = f.face + 0.12 * Math.sin(t * 0.5 + f.x * 3);
    }
    renderer.render(scene, camera);
    labels(folk.map((f) => { head.copy(f.k.root.position).setY(1.62).project(camera); return { uid: f.uid, x: (head.x + 1) / 2, y: (1 - head.y) / 2 }; }));
  }
  frame();
  return {
    set,
    edit(on) { edit = on; choose(''); },
    choose,
    get chosen() { return chosen; },
    // Tourne le meuble choisi d'un quart
    spin() { const p = state?.items[chosen]; if (!p) return; if (WALLED.includes(chosen)) p[3] = p[3] ? 0 : 1; else p[3] = (p[3] + 1) % 8; place(things.get(chosen), p); mark(); moved(chosen, p); },
    wave() { folk.filter((f) => !f.away).forEach((f, i) => setTimeout(() => alive && say(f, 'Celebrate', true), i * 90)); },
    dispose() { alive = false; cancelAnimationFrame(raf); ro.disconnect(); if (scene) disposeTree(scene); renderer.dispose(); renderer.forceContextLoss(); },
  };
}

/* ---------- La vignette d'un meuble ---------- */
const kept = new Map();
let small = null;
export async function thing(id) {
  if (kept.has(id)) return kept.get(id);
  await ready;
  small ||= painter(Object.assign(document.createElement('canvas'), { width: 176, height: 176 }), false);
  small.setSize(176, 176, false);
  const scene = new THREE.Scene();
  daylight(scene, 0);
  const g = build(id);
  scene.add(g);
  g.userData.tick?.(1);
  g.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(g).getBoundingSphere(new THREE.Sphere());
  const c = new THREE.PerspectiveCamera(26, 1, 0.1, 80);
  const dir = WALLED.includes(id) ? new THREE.Vector3(0.25, 0.1, 1) : id === 'rug' ? new THREE.Vector3(0.6, 1.2, 1) : new THREE.Vector3(0.75, 0.55, 1);
  c.position.copy(b.center).add(dir.setLength(b.radius * 4.1));
  c.lookAt(b.center);
  small.render(scene, c);
  const url = small.domElement.toDataURL('image/png');
  disposeTree(scene);
  kept.set(id, url);
  return url;
}
window.KHome3D = { createHome, thing, WALLS };
