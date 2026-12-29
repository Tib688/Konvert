// Konverto en 3D : le petit fantôme robot, animé (respire, cligne des yeux, sautille) et habillable.
import * as THREE from './vendor/three.module.min.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { clone as cloneRig } from './vendor/SkeletonUtils.js';

const TAU = Math.PI * 2;
const DARK = 0x16171c;

/* ---------- Couleurs ---------- */
export const BODY_COLORS = {
  white: 0xf4f5f7, cream: 0xf6ecd9, mint: 0xcff3e1, sky: 0xcfe6ff, lavender: 0xe2d8ff,
  pink: 0xffd9e6, peach: 0xffdcc4, night: 0x34384a, gold: 0xf2c75c,
};
export const ACCENT_COLORS = {
  orange: 0xff7a3d, blue: 0x3d8bff, green: 0x2fc26b, pink: 0xff5fa2, violet: 0x8f5cff, gold: 0xf5b80f,
};

/* ---------- Petits outils ---------- */
const mat = (color, o = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.35, ...o });
const metal = (color, o = {}) => new THREE.MeshStandardMaterial({ color, metalness: 0.85, roughness: 0.25, envMap: studio(), ...o });
const mesh = (geo, m, pos, rot, scale) => {
  const x = new THREE.Mesh(geo, m);
  if (pos) x.position.set(...pos);
  if (rot) x.rotation.set(...rot);
  if (scale) typeof scale === 'number' ? x.scale.setScalar(scale) : x.scale.set(...scale);
  return x;
};
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
// Un petit studio photo (ciel clair, deux lampes, sol sombre) qui se reflète dans les métaux
let studioTex = null;
function studio() {
  if (studioTex) return studioTex;
  studioTex = canvasTex(512, 256, (g, w, h) => {
    const sky = g.createLinearGradient(0, 0, 0, h);
    [[0, '#dfe6f5'], [0.45, '#8f98ad'], [0.55, '#4a4f60'], [1, '#1d1f28']].forEach(([p, c]) => sky.addColorStop(p, c));
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffffff';
    g.fillRect(60, 40, 70, 80);
    g.fillRect(330, 30, 110, 60);
  });
  studioTex.mapping = THREE.EquirectangularReflectionMapping;
  return studioTex;
}
const stripes = (a, b, n = 8, diag = false) => canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = a;
  g.fillRect(0, 0, w, h);
  g.fillStyle = b;
  for (let i = 0; i < n; i++) {
    if (diag) {
      g.beginPath();
      const x = (i / n) * w * 2 - w;
      g.moveTo(x, 0); g.lineTo(x + w / n, 0); g.lineTo(x + w / n + w, h); g.lineTo(x + w, h); g.fill();
    } else g.fillRect(0, (i / n) * h, w, h / n / 2);
  }
});

/* ---------- Le corps : modèle et animations faits dans Blender ---------- */
// Rayon du corps selon la hauteur (mesuré sur le modèle), pour poser les habits dessus
const PROFILE = [[0.8, 0], [0.782, 0.1], [0.76, 0.2], [0.743, 0.3], [0.726, 0.4], [0.716, 0.55], [0.712, 0.7], [0.716, 0.8], [0.728, 0.9], [0.744, 1.0], [0.756, 1.1], [0.76, 1.2], [0.757, 1.3], [0.75, 1.35], [0.734, 1.42], [0.715, 1.5], [0.664, 1.6], [0.594, 1.7], [0.505, 1.8], [0.43, 1.85], [0.343, 1.9], [0.001, 1.95]];
export function radiusAt(y) {
  for (let i = 1; i < PROFILE.length; i++) {
    const [r0, y0] = PROFILE[i - 1];
    const [r1, y1] = PROFILE[i];
    if (y >= Math.min(y0, y1) && y <= Math.max(y0, y1) && y1 !== y0) return r0 + ((y - y0) / (y1 - y0)) * (r1 - r0);
  }
  return 0.5;
}
// Point de la surface (angle 0 = de face)
const onBody = (y, ang = 0, out = 0) => {
  const r = radiusAt(y) + out;
  return new THREE.Vector3(Math.sin(ang) * r, y, Math.cos(ang) * r);
};
/* ---------- Les habits ----------
   Chaque habit va dans une case : tête, visage, cou, dos, oreilles ou effet. */
const HIDES_ANTENNA = ['party', 'wizard', 'santa', 'witch', 'nightcap', 'tophat', 'propeller', 'strawhat'];
function bentCone(color, { r = 0.5, h = 1, bend = 0.5, tex = null } = {}) {
  // Un bonnet qui retombe : un cône lisse dont la pointe se courbe sur le côté
  const g = new THREE.Group();
  const geo = new THREE.CylinderGeometry(0.014, r, h, 48, 32, true);
  geo.translate(0, h / 2, 0);
  const pos = geo.attributes.position;
  const bendAt = (t) => [bend * h * 0.55 * t * t * t, -bend * h * 0.22 * t * t * t * t];
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getY(i) / h;
    const [dx, dy] = bendAt(t);
    pos.setX(i, pos.getX(i) + dx);
    pos.setY(i, pos.getY(i) + dy);
  }
  geo.computeVertexNormals();
  g.add(new THREE.Mesh(geo, mat(color, { side: THREE.DoubleSide, ...(tex ? { map: tex } : {}) })));
  const [tx, ty] = bendAt(1);
  const tip = new THREE.Object3D();
  tip.position.set(tx, h + ty, 0);
  g.add(tip);
  g.userData.tip = tip;
  g.userData.tipY = 0;
  return g;
}
function wingShape() {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.bezierCurveTo(0.3, 0.35, 0.75, 0.55, 1.05, 0.5);
  s.bezierCurveTo(0.95, 0.35, 0.9, 0.28, 0.98, 0.2);
  s.bezierCurveTo(0.8, 0.15, 0.78, 0.05, 0.86, -0.04);
  s.bezierCurveTo(0.65, -0.06, 0.6, -0.16, 0.66, -0.26);
  s.bezierCurveTo(0.4, -0.22, 0.2, -0.15, 0, 0);
  return s;
}
// Une flamme : ronde en bas, pointue et un peu penchée en haut
function flameShape(h) {
  const pts = [];
  for (let i = 0; i <= 20; i++) { const y = i / 20; pts.push(new THREE.Vector2(0.13 * Math.sin(Math.PI * Math.pow(y, 0.55)) * (1 - y * 0.25) + 0.0005, y * h)); }
  const geo = new THREE.LatheGeometry(pts, 14);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i) / h; p.setX(i, p.getX(i) + 0.07 * Math.sin(y * 4.4) * y); p.setZ(i, p.getZ(i) * 0.7 + 0.05 * y); }
  geo.computeVertexNormals();
  return geo;
}
function heartShape() {
  const s = new THREE.Shape();
  s.moveTo(0, -0.1);
  s.bezierCurveTo(-0.02, -0.08, -0.13, -0.02, -0.13, 0.05);
  s.bezierCurveTo(-0.13, 0.11, -0.06, 0.13, 0, 0.07);
  s.bezierCurveTo(0.06, 0.13, 0.13, 0.11, 0.13, 0.05);
  s.bezierCurveTo(0.13, -0.02, 0.02, -0.08, 0, -0.1);
  return s;
}
const EYE_Y = 1.17;
const EYE_X = 0.23;
function faceAnchor(obj, y, x = 0, out = 0.02) {
  // Place un objet sur le visage en suivant la courbe du corps
  const ang = Math.asin(x / radiusAt(y));
  const p = onBody(y, ang, out);
  obj.position.copy(p);
  obj.rotation.y = ang;
  return obj;
}

const BUILDERS = {
  party() {
    const g = new THREE.Group();
    const t = stripes('#ff5fa2', '#ffd23f', 10, true);
    g.add(mesh(new THREE.ConeGeometry(0.3, 0.72, 40, 1, true), mat(0xffffff, { map: t, side: THREE.DoubleSide }), [0, 0.36, 0]));
    g.add(mesh(new THREE.SphereGeometry(0.09, 20, 16), mat(0x3dd6ff), [0, 0.74, 0]));
    g.add(mesh(new THREE.TorusGeometry(0.3, 0.04, 10, 40), mat(0x3dd6ff), [0, 0.02, 0], [Math.PI / 2, 0, 0]));
    g.position.set(0.12, 1.88, 0);
    g.rotation.z = -0.22;
    return g;
  },
  wizard() {
    const g = new THREE.Group();
    const stars = canvasTex(512, 256, (c, w, h) => {
      c.fillStyle = '#2c2a6b';
      c.fillRect(0, 0, w, h);
      c.fillStyle = '#ffd86b';
      for (let i = 0; i < 26; i++) {
        const x = (i * 97) % w, y = (i * 53) % h, r = 6 + (i % 3) * 3;
        c.beginPath();
        for (let k = 0; k < 10; k++) { const a = (k / 10) * TAU - Math.PI / 2, rr = k % 2 ? r * 0.45 : r; c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
        c.fill();
      }
    });
    g.add(mesh(new THREE.CylinderGeometry(0.88, 0.88, 0.035, 64), mat(0x2c2a6b), [0, 0, 0]));
    const cone = bentCone(0xffffff, { r: 0.5, h: 1.15, bend: 0.7, tex: stars });
    g.add(cone);
    g.add(mesh(new THREE.TorusGeometry(0.5, 0.05, 10, 48), mat(0xffd86b, { metalness: 0.5 }), [0, 0.04, 0], [Math.PI / 2, 0, 0]));
    g.position.y = 1.79;
    return g;
  },
  santa() {
    const g = new THREE.Group();
    const cone = bentCone(0xd8282f, { r: 0.52, h: 0.95, bend: 1.4 });
    g.add(cone);
    cone.userData.tip.add(mesh(new THREE.SphereGeometry(0.11, 20, 16), mat(0xffffff, { roughness: 1, clearcoat: 0 }), [0, cone.userData.tipY, 0]));
    g.add(mesh(new THREE.TorusGeometry(0.54, 0.1, 16, 48), mat(0xffffff, { roughness: 1, clearcoat: 0 }), [0, 0.02, 0], [Math.PI / 2, 0, 0]));
    g.position.y = 1.76;
    return g;
  },
  witch() {
    const g = new THREE.Group();
    const black = 0x2a2238;
    g.add(mesh(new THREE.CylinderGeometry(0.98, 0.98, 0.03, 64), mat(black), [0, 0, 0]));
    g.add(bentCone(black, { r: 0.5, h: 1.2, bend: 0.9 }));
    g.add(mesh(new THREE.CylinderGeometry(0.47, 0.5, 0.12, 48, 1, true), mat(0x8f5cff), [0, 0.07, 0]));
    g.position.y = 1.79;
    return g;
  },
  nightcap() {
    const g = new THREE.Group();
    const cone = bentCone(0xffffff, { r: 0.52, h: 1.0, bend: 1.6, tex: stripes('#3d6fd8', '#cfe0ff', 10) });
    g.add(cone);
    cone.userData.tip.add(mesh(new THREE.SphereGeometry(0.11, 20, 16), mat(0xffd23f, { roughness: 1, clearcoat: 0 }), [0, cone.userData.tipY, 0]));
    g.add(mesh(new THREE.TorusGeometry(0.54, 0.07, 14, 48), mat(0xcfe0ff, { roughness: 1, clearcoat: 0 }), [0, 0.02, 0], [Math.PI / 2, 0, 0]));
    g.position.y = 1.76;
    g.rotation.z = 0.1;
    return g;
  },
  headband() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.TorusGeometry(0.66, 0.065, 16, 64), mat(0xffffff, { map: stripes('#e5484d', '#ffffff', 2), roughness: 0.8, clearcoat: 0 }), [0, 0, 0], [Math.PI / 2, 0, 0]));
    g.position.y = 1.6;
    g.rotation.x = 0.12;
    return g;
  },
  flowers() {
    const g = new THREE.Group();
    const cols = [0xff6b9a, 0xffd23f, 0xffffff, 0xb08cff, 0xff8c42];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU;
      const f = new THREE.Group();
      for (let k = 0; k < 5; k++) {
        const b = (k / 5) * TAU;
        f.add(mesh(new THREE.SphereGeometry(0.045, 10, 8), mat(cols[i % cols.length]), [Math.cos(b) * 0.05, Math.sin(b) * 0.05, 0], null, [1, 1, 0.5]));
      }
      f.add(mesh(new THREE.SphereGeometry(0.03, 10, 8), mat(0xffc21a), [0, 0, 0.02]));
      f.position.set(Math.sin(a) * 0.52, 0, Math.cos(a) * 0.52);
      f.lookAt(Math.sin(a) * 2, 0.6, Math.cos(a) * 2);
      g.add(f);
      g.add(mesh(new THREE.SphereGeometry(0.05, 8, 6), mat(0x3fae5a), [Math.sin(a + 0.26) * 0.53, -0.02, Math.cos(a + 0.26) * 0.53], null, [1, 0.4, 1.6]));
    }
    g.position.y = 1.78;
    return g;
  },
  headbow() {
    const g = new THREE.Group();
    const pink = mat(0xff5fa2);
    g.add(mesh(new THREE.ConeGeometry(0.14, 0.26, 24), pink, [-0.13, 0, 0], [0, 0, -Math.PI / 2], [1, 1, 0.55]));
    g.add(mesh(new THREE.ConeGeometry(0.14, 0.26, 24), pink, [0.13, 0, 0], [0, 0, Math.PI / 2], [1, 1, 0.55]));
    g.add(mesh(new THREE.SphereGeometry(0.07, 16, 12), mat(0xe0428a), [0, 0, 0]));
    faceAnchor(g, 1.7, 0.33, 0.04);
    g.rotation.z = -0.5;
    return g;
  },
  glasses() {
    const g = new THREE.Group();
    const frame = mat(0x1d1e24, { metalness: 0.4 });
    for (const s of [-1, 1]) {
      const lens = faceAnchor(new THREE.Group(), EYE_Y, s * EYE_X, 0.075);
      lens.add(mesh(new THREE.TorusGeometry(0.185, 0.02, 10, 48), frame));
      lens.add(mesh(new THREE.CircleGeometry(0.175, 40), new THREE.MeshPhysicalMaterial({ color: 0xbfe3ff, transparent: true, opacity: 0.18, roughness: 0, clearcoat: 1 })));
      g.add(lens);
    }
    g.add(mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.1, 8), frame, [0, EYE_Y + 0.03, radiusAt(EYE_Y) + 0.07], [0, 0, Math.PI / 2]));
    return g;
  },
  sunglasses() {
    const g = new THREE.Group();
    const frame = mat(0x101114, { metalness: 0.6 });
    const lensMat = new THREE.MeshPhysicalMaterial({ color: 0x111827, roughness: 0.05, metalness: 0.4, clearcoat: 1 });
    for (const s of [-1, 1]) {
      const lens = faceAnchor(new THREE.Group(), EYE_Y, s * EYE_X, 0.08);
      lens.add(mesh(new THREE.CircleGeometry(0.14, 6), lensMat, [0, 0, 0], [0, 0, Math.PI / 6], [1.35, 1.15, 1]));
      lens.add(mesh(new THREE.TorusGeometry(0.14, 0.018, 8, 6), frame, [0, 0, 0], [0, 0, Math.PI / 6], [1.35, 1.15, 1]));
      g.add(lens);
    }
    g.add(mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.16, 8), frame, [0, EYE_Y + 0.06, radiusAt(EYE_Y) + 0.08], [0, 0, Math.PI / 2]));
    return g;
  },
  hearts() {
    const g = new THREE.Group();
    const m = new THREE.MeshPhysicalMaterial({ color: 0xff3d7f, roughness: 0.15, clearcoat: 1, transparent: true, opacity: 0.92 });
    const geo = new THREE.ExtrudeGeometry(heartShape(), { depth: 0.02, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 3 });
    for (const s of [-1, 1]) {
      const h = faceAnchor(new THREE.Group(), EYE_Y, s * EYE_X, 0.07);
      h.add(mesh(geo, m, [0, 0, 0], null, 1.75));
      g.add(h);
    }
    g.add(mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.16, 8), m, [0, EYE_Y + 0.07, radiusAt(EYE_Y) + 0.07], [0, 0, Math.PI / 2]));
    return g;
  },
  bowtie(acc) {
    const g = new THREE.Group();
    const m = mat(acc);
    g.add(mesh(new THREE.ConeGeometry(0.1, 0.17, 20), m, [-0.09, 0, 0], [0, 0, -Math.PI / 2], [1, 1, 0.5]));
    g.add(mesh(new THREE.ConeGeometry(0.1, 0.17, 20), m, [0.09, 0, 0], [0, 0, Math.PI / 2], [1, 1, 0.5]));
    g.add(mesh(new THREE.SphereGeometry(0.05, 16, 12), m, [0, 0, 0.01], null, [1, 1, 0.7]));
    faceAnchor(g, 0.8, 0, 0.04);
    return g;
  },
  goldwings() {
    const g = new THREE.Group();
    const geo = new THREE.ExtrudeGeometry(wingShape(), { depth: 0.04, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 3, curveSegments: 24 });
    const m = metal(0xf5c542, { roughness: 0.3 });
    for (const s of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.set(s * 0.25, 1.0, -0.62);
      const w = mesh(geo, m, [0, 0, 0], [0, 0, 0], [s * 1.2, 1.2, 1.2]);
      pivot.add(w);
      pivot.userData.flap = s;
      g.add(pivot);
    }
    return g;
  },
  dj(acc) {
    const g = new THREE.Group();
    const band = mat(0x1d1e24);
    g.add(mesh(new THREE.TorusGeometry(0.86, 0.05, 12, 64, Math.PI), band, [0, 1.2, 0], null, [1, 0.96, 1]));
    for (const s of [-1, 1]) {
      const cup = new THREE.Group();
      cup.add(mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.16, 36), band, [0, 0, 0], [0, 0, Math.PI / 2]));
      cup.add(mesh(new THREE.TorusGeometry(0.2, 0.03, 10, 40), new THREE.MeshStandardMaterial({ color: acc, emissive: acc, emissiveIntensity: 0.9 }), [s * 0.085, 0, 0], [0, Math.PI / 2, 0]));
      cup.position.set(s * (radiusAt(1.2) + 0.06), 1.2, 0);
      g.add(cup);
    }
    g.userData.hideEars = true;
    return g;
  },
  halo() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.TorusGeometry(0.34, 0.04, 16, 64), new THREE.MeshStandardMaterial({ color: 0xffe08a, emissive: 0xffc93d, emissiveIntensity: 1.2, metalness: 0.4, roughness: 0.3 }), [0, 0, 0], [Math.PI / 2, 0, 0]));
    g.position.y = 2.5;
    g.userData.spin = 0.6;
    return g;
  },
  // Habits des défis de la semaine
  tophat(acc) {
    const g = new THREE.Group();
    const black = mat(0x15161b, { roughness: 0.35, clearcoat: 0.8 });
    g.add(mesh(new THREE.CylinderGeometry(0.72, 0.72, 0.035, 64), black, [0, 0, 0]));
    g.add(mesh(new THREE.CylinderGeometry(0.42, 0.44, 0.62, 48), black, [0, 0.32, 0]));
    g.add(mesh(new THREE.CylinderGeometry(0.445, 0.445, 0.11, 48, 1, true), mat(acc, { side: THREE.DoubleSide }), [0, 0.1, 0]));
    g.position.set(0, 1.83, 0);
    g.rotation.z = -0.1;
    return g;
  },
  propeller() {
    const g = new THREE.Group();
    const t = stripes('#ff5f6d', '#3dd6ff', 6);
    t.wrapS = THREE.RepeatWrapping;
    t.repeat.set(2, 1);
    g.add(mesh(new THREE.SphereGeometry(0.6, 48, 20, 0, TAU, 0, Math.PI / 2), mat(0xffffff, { map: t }), [0, 0, 0], null, [1, 0.55, 1]));
    g.add(mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.2, 10), metal(0xc9ccd6), [0, 0.42, 0]));
    const rotor = new THREE.Group();
    rotor.position.y = 0.53;
    rotor.add(mesh(new THREE.SphereGeometry(0.05, 16, 12), mat(0xffd23f)));
    for (const s of [-1, 1]) rotor.add(mesh(new THREE.BoxGeometry(0.42, 0.015, 0.09), mat(s > 0 ? 0xffd23f : 0x2fc26b), [s * 0.22, 0, 0], [s * 0.35, 0, 0]));
    rotor.userData.spin = 9;
    g.add(rotor);
    g.position.y = 1.69;
    return g;
  },
  monocle() {
    const g = new THREE.Group();
    const gold = metal(0xf5c542);
    const lens = faceAnchor(new THREE.Group(), EYE_Y, EYE_X, 0.075);
    lens.add(mesh(new THREE.TorusGeometry(0.18, 0.022, 12, 48), gold));
    lens.add(mesh(new THREE.CircleGeometry(0.17, 40), new THREE.MeshPhysicalMaterial({ color: 0xdff1ff, transparent: true, opacity: 0.2, roughness: 0, clearcoat: 1 })));
    g.add(lens);
    // La chaîne qui pend
    const pts = [];
    for (let i = 0; i <= 20; i++) {
      const t = i / 20;
      pts.push(new THREE.Vector3(0.13 + t * 0.1, -0.13 - t * 0.42 + Math.sin(t * Math.PI) * -0.05, -0.02 * t));
    }
    lens.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.008, 6), gold));
    return g;
  },
  bandana(acc) {
    const g = new THREE.Group();
    const dots = canvasTex(256, 256, (c, w, h) => {
      c.fillStyle = '#' + new THREE.Color(acc).getHexString();
      c.fillRect(0, 0, w, h);
      c.fillStyle = 'rgba(255,255,255,0.9)';
      for (let y = 12; y < h; y += 32) for (let x = (y / 32) % 2 ? 28 : 12; x < w; x += 32) { c.beginPath(); c.arc(x, y, 5, 0, TAU); c.fill(); }
    });
    dots.wrapS = dots.wrapT = THREE.RepeatWrapping;
    const ringTex = dots.clone();
    ringTex.repeat.set(10, 1);
    ringTex.needsUpdate = true;
    dots.repeat.set(3, 3);
    const m = mat(0xffffff, { map: dots, roughness: 0.85, clearcoat: 0, side: THREE.DoubleSide });
    g.add(mesh(new THREE.TorusGeometry(radiusAt(0.74) + 0.02, 0.05, 12, 64), mat(0xffffff, { map: ringTex, roughness: 0.85, clearcoat: 0 }), [0, 0.74, 0], [Math.PI / 2, 0, 0]));
    const tri = new THREE.Shape();
    tri.moveTo(-0.3, 0);
    tri.lineTo(0.3, 0);
    tri.lineTo(0, -0.34);
    tri.closePath();
    const front = faceAnchor(new THREE.Group(), 0.74, 0, 0.06);
    front.add(mesh(new THREE.ShapeGeometry(tri), m, [0, 0, 0], [-0.12, 0, 0], [0.85, 0.85, 1]));
    g.add(front);
    return g;
  },
  // Habits des événements de l'année
  fireworks() {
    const g = new THREE.Group();
    const cols = ['#c6f542', '#ffd23f', '#5cc8ff', '#ff5f6d', '#ffffff'];
    [[-1.02, 2.02, -0.15, 0.4], [0.98, 2.2, -0.25, 0.46], [-0.62, 2.72, -0.35, 0.34], [1.12, 1.32, 0.1, 0.27], [-1.14, 1.12, 0.15, 0.25]].forEach(([x, y, z, r], i) => {
      const b = new THREE.Group();
      const m = new THREE.MeshBasicMaterial({ color: cols[i], transparent: true, toneMapped: false });
      for (let k = 0; k < 14; k++) {
        const a = (k / 14) * TAU;
        const [near, far] = k % 2 ? [0.3, 0.72] : [0.38, 1];
        const mid = ((near + far) / 2) * r;
        b.add(mesh(new THREE.CapsuleGeometry(0.014, (far - near) * r, 3, 8), m, [Math.cos(a) * mid, Math.sin(a) * mid, 0], [0, 0, a - Math.PI / 2]));
        b.add(mesh(new THREE.SphereGeometry(0.026, 10, 8), m, [Math.cos(a) * far * r, Math.sin(a) * far * r, 0]));
      }
      b.position.set(x, y, z);
      b.userData.burst = i * 0.23;
      g.add(b);
    });
    return g;
  },
  loveballs() {
    const geo = new THREE.ExtrudeGeometry(heartShape(), { depth: 0.05, bevelEnabled: true, bevelSize: 0.025, bevelThickness: 0.03, bevelSegments: 5, curveSegments: 16 });
    geo.center();
    const m = [mat(0xe5383b, { roughness: 0.25 }), mat(0xff6b6b, { roughness: 0.25 }), mat(0xffffff, { roughness: 0.3 })];
    return flock(9, 1.1, (i) => mesh(geo, m[i % 3], [0, 0, 0], null, 0.75 + (i % 3) * 0.2));
  },
  bats() {
    const s = new THREE.Shape();
    s.moveTo(0, 0.05);
    s.quadraticCurveTo(0.1, 0.16, 0.3, 0.13);
    s.quadraticCurveTo(0.24, 0.05, 0.25, -0.04);
    s.quadraticCurveTo(0.17, 0.02, 0.13, -0.07);
    s.quadraticCurveTo(0.07, 0, 0, -0.06);
    const geo = new THREE.ExtrudeGeometry(s, { depth: 0.012, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.006, bevelSegments: 2 });
    const m = mat(0x5b3f9e, { roughness: 0.5, side: THREE.DoubleSide });
    const eye = new THREE.MeshBasicMaterial({ color: 0xffd23f });
    return flock(7, 1.1, (i) => {
      const b = new THREE.Group();
      for (const side of [-1, 1]) { const w = mesh(geo, m, [0, 0, 0], null, [side, 1, 1]); w.userData.beat = side; b.add(w); }
      b.add(mesh(new THREE.SphereGeometry(0.055, 16, 12), m, [0, 0, 0.01], null, [0.9, 1.25, 0.9]));
      for (const side of [-1, 1]) { b.add(mesh(new THREE.ConeGeometry(0.02, 0.06, 8), m, [side * 0.028, 0.08, 0.01])); b.add(mesh(new THREE.SphereGeometry(0.011, 8, 6), eye, [side * 0.02, 0.022, 0.057])); }
      b.scale.setScalar(0.95 + (i % 3) * 0.2);
      return b;
    });
  },
  bunny() {
    const g = new THREE.Group();
    const fur = mat(0xf4f1ec, { roughness: 0.9, clearcoat: 0 });
    const inside = mat(0xe8b9a6, { roughness: 0.9, clearcoat: 0 });
    for (const s of [-1, 1]) {
      const ear = new THREE.Group();
      ear.add(mesh(new THREE.SphereGeometry(0.16, 28, 24), fur, [0, 0.42, 0], null, [0.85, 2.9, 0.5]));
      ear.add(mesh(new THREE.SphereGeometry(0.11, 24, 20), inside, [0, 0.4, 0.05], null, [0.75, 3, 0.4]));
      ear.position.set(s * 0.27, 0.05, 0);
      ear.rotation.set(-0.08, 0, s > 0 ? -0.38 : 0.12);
      g.add(ear);
    }
    g.add(mesh(new THREE.TorusGeometry(0.5, 0.045, 14, 56), mat(0x2a2d36), [0, 0, 0], [Math.PI / 2, 0, 0]));
    g.position.y = 1.77;
    return g;
  },
  strawhat(acc) {
    const g = new THREE.Group();
    const weave = canvasTex(256, 256, (c, w, h) => {
      c.fillStyle = '#e6c477';
      c.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 16) for (let x = 0; x < w; x += 16) {
        c.fillStyle = ((x + y) / 16) % 2 ? '#d9b260' : '#f0d391';
        c.fillRect(x + 1, y + 1, 14, 14);
      }
    });
    weave.wrapS = weave.wrapT = THREE.RepeatWrapping;
    weave.repeat.set(6, 2);
    const straw = mat(0xffffff, { map: weave, roughness: 0.95, clearcoat: 0, side: THREE.DoubleSide });
    // Le bord descend un peu, puis la calotte s'arrondit
    const line = [[1.02, -0.09], [0.98, -0.06], [0.78, -0.01], [0.56, 0.02], [0.52, 0.05], [0.5, 0.2], [0.46, 0.34], [0.36, 0.42], [0.18, 0.45], [0.001, 0.455]];
    g.add(mesh(new THREE.LatheGeometry(line.map(([x, y]) => new THREE.Vector2(x, y)), 72), straw));
    g.add(mesh(new THREE.CylinderGeometry(0.507, 0.53, 0.11, 56, 1, true), mat(acc, { roughness: 0.7, clearcoat: 0, side: THREE.DoubleSide }), [0, 0.105, 0]));
    g.position.y = 1.8;
    g.rotation.set(-0.06, 0, -0.07);
    return g;
  },
  lights() {
    const g = new THREE.Group();
    const wire = mat(0x1f4d33, { roughness: 0.7, clearcoat: 0 });
    const cols = [0xff4d4d, 0xffd23f, 0x4dd97a, 0x4db8ff];
    const at = (a) => onBody(0.76 + 0.055 * Math.sin(a * 6), a, 0.045);
    g.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({ length: 72 }, (_, i) => at((i / 72) * TAU)), true), 180, 0.014, 8, true), wire));
    for (let i = 0; i < 18; i++) {
      const p = at((i / 18) * TAU);
      const c = cols[i % 4];
      const b = mesh(new THREE.SphereGeometry(0.043, 16, 12), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.9, roughness: 0.3 }), [p.x, p.y - 0.065, p.z], null, [1, 1.35, 1]);
      b.userData.glow = i;
      g.add(b, mesh(new THREE.CylinderGeometry(0.02, 0.024, 0.035, 10), wire, [p.x, p.y - 0.012, p.z]));
    }
    return g;
  },
  snow() { return particles(['#ffffff', '#dff3ff', '#bfe3ff'], 40, 1.0, 0.07); },
  embers() { return particles(['#ff6a00', '#ffa31a', '#ff3b1f', '#ffd24a'], 46, 1.0, 0.13); },
  firecrown() {
    const g = new THREE.Group();
    for (const [n, r, h, color, glow, turn] of [[11, 0.5, 0.46, 0xff5a1f, 0xff3d00, 0], [11, 0.44, 0.3, 0xffb52e, 0xff9500, 0.5]]) {
      const geo = flameShape(h);
      const m = new THREE.MeshStandardMaterial({ color, emissive: glow, emissiveIntensity: 0.55, roughness: 0.45 });
      for (let i = 0; i < n; i++) {
        const a = ((i + turn) / n) * TAU;
        const k = i % 2 ? 0.72 : 1;
        g.add(mesh(geo, m, [Math.sin(a) * r, 0, Math.cos(a) * r], [0, a, 0], [k, k, k]));
      }
    }
    g.add(mesh(new THREE.TorusGeometry(0.5, 0.05, 14, 56), metal(0x2a2d36, { roughness: 0.4 }), [0, 0, 0], [Math.PI / 2, 0, 0]));
    g.position.y = 1.8;
    return g;
  },
  firewings() {
    const g = new THREE.Group();
    const geo = new THREE.ExtrudeGeometry(wingShape(), { depth: 0.04, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 3, curveSegments: 24 });
    const p = geo.attributes.position;
    const tint = [];
    const [red, amber, pale] = [new THREE.Color(0xe8290b), new THREE.Color(0xff8a14), new THREE.Color(0xffe06b)];
    for (let i = 0; i < p.count; i++) {
      const x = Math.min(1, Math.max(0, p.getX(i) / 1.05));
      const c = x < 0.5 ? red.clone().lerp(amber, x * 2) : amber.clone().lerp(pale, x * 2 - 1);
      tint.push(c.r, c.g, c.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(tint, 3));
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, emissive: 0xff4a00, emissiveIntensity: 0.28, roughness: 0.5 });
    for (const s of [-1, 1]) for (const [size, tilt, z] of [[1.3, 0.12, 0], [0.85, -0.42, 0.05]]) {
      const pivot = new THREE.Group();
      pivot.position.set(s * 0.25, 1.0, -0.62 - z);
      pivot.add(mesh(geo, m, [0, 0, 0], [0, 0, s * tilt], [s * size, size, size]));
      pivot.userData.flap = s;
      g.add(pivot);
    }
    return g;
  },
  sparkles() { return particles(['#ffffff', '#fff3b0', '#ffd6f0'], 26, 0.9, 0.06); },
  aura() { return particles(['#ff5f6d', '#ffc371', '#fff07a', '#5ce1a6', '#5cc8ff', '#a17cff'], 60, 1.05, 0.08); },
};
function particles(colors, n, radius, size) {
  const g = new THREE.Group();
  const tex = canvasTex(64, 64, (c) => {
    const r = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.35, 'rgba(255,255,255,0.7)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = r;
    c.fillRect(0, 0, 64, 64);
  });
  for (let i = 0; i < n; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: colors[i % colors.length], transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    s.scale.setScalar(size * (0.7 + Math.random() * 0.8));
    s.userData.orbit = { a: Math.random() * TAU, y: 0.15 + Math.random() * 1.9, r: radius + Math.random() * 0.25, v: 0.35 + Math.random() * 0.5, p: Math.random() * TAU };
    g.add(s);
  }
  g.userData.particles = true;
  return g;
}

// Des objets qui tournent autour de Konverto, tournés vers nous
function flock(n, radius, make) {
  const g = new THREE.Group();
  for (let i = 0; i < n; i++) {
    const o = make(i);
    o.userData.orbit = { a: (i / n) * TAU + 0.35, y: 0.45 + ((i * 0.618) % 1) * 1.75, r: radius + (i % 3) * 0.09, v: 0.22 + (i % 4) * 0.03, p: i * 1.3 };
    g.add(o);
  }
  g.userData.particles = true;
  return g;
}

/* ---------- Le personnage ---------- */
let model = null; // { scene, clips, slots }
export const ready = new GLTFLoader().loadAsync(new URL('./konverto.glb', import.meta.url).href).then((g) => {
  g.scene.updateMatrixWorld(true);
  const slots = {};
  for (const [slot, name] of Object.entries({ head: 'SlotHead', face: 'SlotFace', neck: 'SlotNeck', back: 'SlotBack', ears: 'SlotEars', fx: 'SlotFx', outfit: 'SlotNeck' })) {
    slots[slot] = { name, at: g.scene.getObjectByName(name).getWorldPosition(new THREE.Vector3()) };
  }
  model = { scene: g.scene, clips: Object.fromEntries(g.animations.map((a) => [a.name, a])), slots };
});

/* ---------- Habits et skins faits dans Blender : chargés seulement quand on les porte ---------- */
const files = new Map(); // « outfit:cap » ou « skin:lava » → objet chargé
const waiting = new Map();
const items = () => window.KWardrobe?.ITEMS || {};
const url = (path) => new URL(`./konverto/${path}`, import.meta.url).href;
let skinSheet = null;
async function loadOutfit(id) {
  const { scene } = await new GLTFLoader().loadAsync(url(`outfits/${id}.glb`));
  scene.traverse((o) => { if (o.isMesh && o.material.metalness > 0.3) o.material.envMap = studio(); });
  return scene;
}
async function loadSkin(id) {
  const extra = window.KExtra?.isId(id) ? await window.KExtra.open(id) : null;
  if (!extra) skinSheet ||= fetch(url('skins.json')).then((x) => x.json());
  const def = extra ? extra.def : (await skinSheet)[id];
  const tex = async (name, color) => {
    if (!def.body[name]) return null;
    const t = await new THREE.TextureLoader().loadAsync(extra ? extra.tex(name) : url(`skins/${id}/${name}.webp`));
    t.flipY = false;
    t.anisotropy = 4;
    if (color) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const [base, emissive, mr] = await Promise.all([tex('base', true), tex('emissive', true), tex('mr', false)]);
  return { def, base, emissive, mr };
}
// Ce qu'il faut charger pour un look ; un fichier abîmé ou absent n'empêche pas d'afficher le reste
const needs = (look) => [
  ...Object.keys(model.slots).filter((s) => items()[look[s]]?.file && items()[look[s]].slot === s).map((s) => `outfit:${look[s]}`),
  ...(window.KWardrobe?.SKINS[look.skin] || window.KExtra?.isId(look.skin) ? [`skin:${look.skin}`] : []),
].filter((k) => !files.has(k));
const loadLook = (look) => Promise.all(needs(look).map((key) => {
  if (!waiting.has(key)) {
    const [kind, id] = key.split(':');
    waiting.set(key, (kind === 'skin' ? loadSkin(id) : loadOutfit(id)).then((x) => files.set(key, x)).catch((e) => console.warn(key, e)).finally(() => waiting.delete(key)));
  }
  return waiting.get(key);
}));
// Accroche un habit de Blender : rigide sur sa case, souple sur les os du personnage
function attach(scene, slot, parts) {
  const out = [];
  scene.traverse((o) => {
    if (!o.isMesh) return;
    if (o.isSkinnedMesh) {
      const m = new THREE.SkinnedMesh(o.geometry, o.material);
      m.bind(new THREE.Skeleton(o.skeleton.bones.map((b) => parts[b.name]), o.skeleton.boneInverses), o.bindMatrix);
      m.frustumCulled = false;
      parts.Rig.add(m);
      out.push(m);
    } else {
      const m = new THREE.Mesh(o.geometry, o.material);
      m.frustumCulled = false;
      parts[model.slots[slot].name].add(m);
      out.push(m);
    }
  });
  return out;
}

function buildKonverto(look) {
  const root = new THREE.Group(); // tourne sur lui-même
  const rig = cloneRig(model.scene);
  root.add(rig);
  const acc = ACCENT_COLORS[look.accent] ?? ACCENT_COLORS.orange;
  const night = look.body === 'night';
  const bodyColor = BODY_COLORS[look.body] ?? BODY_COLORS.white;
  const mats = {
    MatBody: look.body === 'gold' ? metal(bodyColor, { roughness: 0.28 }) : mat(bodyColor, { roughness: 0.38, clearcoat: 0.7, sheen: 0.3, sheenColor: 0xffffff }),
    MatMetal: mat(0x3a3d46, { metalness: 0.35, roughness: 0.35 }),
    MatAccent: mat(acc, { roughness: 0.3 }),
    // Yeux, bouche et logo : clairs quand le corps est sombre
    MatDark: new THREE.MeshPhysicalMaterial({ color: night ? 0xf4f5f7 : DARK, roughness: 0.15, clearcoat: 1 }),
  };
  const skin = files.get(`skin:${look.skin}`);
  if (skin) {
    const { body, MatDark, MatAccent, MatMetal } = skin.def;
    mats.MatBody = new THREE.MeshPhysicalMaterial({
      map: skin.base, roughnessMap: skin.mr, metalnessMap: skin.mr,
      roughness: skin.mr ? 1 : body.roughness, metalness: skin.mr ? 1 : body.metalness || 0,
      emissiveMap: skin.emissive, emissive: skin.emissive ? 0xffffff : 0, emissiveIntensity: body.emissiveStrength,
      clearcoat: 0.4, clearcoatRoughness: 0.3, envMap: skin.mr || body.metalness ? studio() : null,
    });
    mats.MatAccent.color.set(MatAccent.color);
    mats.MatMetal.color.set(MatMetal.color);
    mats.MatDark.color.set(MatDark.color);
    mats.MatDark.emissive.set(MatDark.emissive);
    mats.MatDark.emissiveIntensity = MatDark.emissiveStrength;
  }
  const parts = {};
  rig.traverse((o) => {
    if (o.name) parts[o.name] = o;
    if (!o.isMesh) return;
    o.material = mats[o.material.name] || o.material;
    o.frustumCulled = false; // les animations sortent des limites calculées au repos
  });

  // Habits : dessinés autour du corps au repos, puis accrochés à l'os de leur case
  const worn = [];
  for (const [slot, { name, at }] of Object.entries(model.slots)) {
    const id = look[slot];
    const info = items()[id];
    if (info?.file && info.slot === slot) {
      const scene = files.get(`outfit:${id}`);
      if (!scene) continue;
      attach(scene, slot, parts);
      if (info.noAntenna) parts.Antenna.visible = parts.AntennaBall.visible = false;
      if (info.noEars) parts.EarL.visible = parts.EarR.visible = false;
      if (info.noLogo) parts.Logo.visible = false;
      continue;
    }
    if (!id || !BUILDERS[id]) continue;
    const o = BUILDERS[id](acc);
    const holder = new THREE.Group();
    holder.position.copy(at).negate();
    holder.add(o);
    parts[name].add(holder);
    worn.push(o);
    if (o.userData.hideEars) parts.EarL.visible = parts.EarR.visible = false;
    if (slot === 'head' && HIDES_ANTENNA.includes(id)) parts.Antenna.visible = parts.AntennaBall.visible = false;
  }
  return { root, rig, eyes: [parts.EyeL, parts.EyeR], hips: parts.B_Root, worn };
}
const placeParticles = (o) => o.traverse((x) => {
  if (x.userData.particles) x.children.forEach((s) => { const q = s.userData.orbit; s.position.set(Math.sin(q.a) * q.r, q.y, Math.cos(q.a) * q.r); });
});

/* ---------- La scène ---------- */
function makeRenderer(canvas, alpha = true) {
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha, preserveDrawingBuffer: true });
  r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 1.05;
  return r;
}
function lights(scene) {
  scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3f55, 1.1));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(2.5, 4, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x9fc4ff, 1.6);
  rim.position.set(-3, 2.5, -3);
  scene.add(rim);
  const fill = new THREE.DirectionalLight(0xffe3d0, 0.6);
  fill.position.set(-3, 1, 3);
  scene.add(fill);
}
function shadowDisc() {
  const tex = canvasTex(128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(0,0,0,0.55)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  });
  return mesh(new THREE.PlaneGeometry(2.2, 2.2), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }), [0, 0.001, 0], [-Math.PI / 2, 0, 0]);
}
function disposeTree(o) {
  o.traverse((x) => {
    x.geometry?.dispose();
    x.skeleton?.dispose();
    const ms = Array.isArray(x.material) ? x.material : x.material ? [x.material] : [];
    ms.forEach((m) => { for (const t of [m.map, m.emissiveMap, m.roughnessMap]) t?.dispose(); m.dispose(); });
  });
}

/* ---------- Émotes ---------- */
// clip : une animation du modèle ; pose : des gestes ajoutés à sa pose de repos. at : le moment le plus parlant, pour l'image fixe.
const E = new THREE.Euler();
const Q = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()];
// Tourne un os autour des axes du personnage (x vers sa gauche, y vers le haut, z vers nous)
function turn(k, name, x, y, z) {
  const b = k.bones[name];
  if (!b) return;
  const inRig = k.rig.getWorldQuaternion(Q[0]).invert().multiply(b.parent.getWorldQuaternion(Q[1]));
  const back = Q[2].copy(inRig).invert();
  b.quaternion.premultiply(back.multiply(Q[1].setFromEuler(E.set(x, y, z))).multiply(inRig));
}
// Tout le corps : autour de son ventre, avec un saut
function whole(k, { x = 0, y = 0, z = 0, up = 0, side = 0 }) {
  k.rig.rotation.set(x, y, z);
  const mid = new THREE.Vector3(0, 1.15, 0);
  k.rig.position.copy(mid).sub(mid.clone().applyEuler(k.rig.rotation)).add(new THREE.Vector3(side, up, 0));
}
const ease = (t) => t * t * (3 - 2 * t);
const arms = (k, l, r, fl = 0, fr = 0) => { turn(k, 'B_ArmL', fl, 0, l); turn(k, 'B_ArmR', fr, 0, -r); };
const EMOTES = {
  wave: { clip: 'Wave', len: 1.8, at: 0.8 },
  joy: { clip: 'Joy', len: 1.5, at: 0.6 },
  sad: { clip: 'Sad', len: 1.8, at: 0.9 },
  dance: { clip: 'Dance', len: 4, at: 1 },
  nap: { clip: 'Sleep', len: 4, at: 1 },
  party: { clip: 'Celebrate', len: 2.5, at: 1 },
  spin: { len: 2.2, at: 0.8, pose(k, t, w) { whole(k, { y: ease(Math.min(1, t / 2)) * TAU * 3, up: 0.12 * w * Math.abs(Math.sin(t * 6)) }); arms(k, 1.1 * w, 1.1 * w); } },
  rock: { len: 3.2, at: 1.05, happy: true, pose(k, t, w) { const b = Math.sin(t * 11); turn(k, 'B_Head', w * (0.15 + 0.38 * b), 0, 0); turn(k, 'B_Spine', w * 0.12 * b, 0, 0); arms(k, 1.9 * w, 1.9 * w, w * 0.3 * b, w * 0.3 * b); whole(k, { up: w * 0.05 * Math.abs(b) }); } },
  robot: { len: 4, at: 1.3, pose(k, t, w) {
    // Des gestes nets : on arrive vite, puis on s'arrête
    const P = [[1.5, 0, 0.3, 0.1], [1.5, 1.5, 0, 0], [0, 1.5, -0.3, -0.1], [0.7, 2.2, -0.3, 0.12], [2.2, 0.7, 0.3, -0.12], [1.5, 1.5, 0, 0]];
    const s = t * 1.8;
    const [a, b] = [P[Math.floor(s) % 6], P[(Math.floor(s) + 1) % 6]];
    const m = ease(Math.max(0, Math.min(1, ((s % 1) - 0.65) / 0.35)));
    const v = a.map((x, i) => (x + (b[i] - x) * m) * w);
    arms(k, v[0], v[1]); turn(k, 'B_Head', 0, v[2] * 1.5, v[3]); whole(k, { y: v[2] });
  } },
  flip: { len: 1.7, at: 0.47, happy: true, pose(k, t) {
    const j = Math.max(0, Math.min(1, (t - 0.35) / 0.85));
    const low = Math.sin(Math.PI * Math.min(1, t / 0.35)) * 0.08 + (t > 1.2 ? Math.sin(Math.PI * Math.min(1, (t - 1.2) / 0.3)) * 0.06 : 0);
    whole(k, { x: -TAU * ease(j), up: 0.75 * 4 * j * (1 - j) - low }); arms(k, 1.6 * Math.sin(Math.PI * j), 1.6 * Math.sin(Math.PI * j));
  } },
  disco: { len: 4, at: 0.35, happy: true, pose(k, t, w) { const b = Math.sin(t * TAU * 0.8); const [l, r] = [Math.max(0, b), Math.max(0, -b)]; arms(k, w * (0.4 + 2 * l), w * (0.4 + 2 * r)); turn(k, 'B_Head', 0, w * 0.35 * b, w * 0.16 * b); whole(k, { z: -w * 0.13 * b, side: w * 0.1 * b, up: w * 0.05 * Math.abs(Math.sin(t * TAU * 1.6)) }); } },
  moonwalk: { len: 3.6, at: 1.3, pose(k, t, w) { const s = Math.sin((t / 3.6) * TAU); whole(k, { y: -1.35 * w, side: 0.55 * s * w, up: w * 0.03 * Math.abs(Math.sin(t * 9)) }); turn(k, 'B_Spine', w * 0.16, 0, 0); turn(k, 'B_Head', w * (0.12 + 0.1 * Math.sin(t * 9)), 0, 0); turn(k, 'B_ArmL', w * 0.6 * Math.sin(t * 9), 0, w * 0.2); turn(k, 'B_ArmR', -w * 0.6 * Math.sin(t * 9), 0, -w * 0.2); } },
};
// Ajoute le geste à l'instant t, et rend de quoi remettre les os comme avant
function pose(k, e, t) {
  if (!k.bones) { k.bones = {}; k.rig.traverse((o) => { if (o.isBone || /^B_/.test(o.name)) k.bones[o.name] = o; }); }
  const was = Object.values(k.bones).map((b) => [b, b.quaternion.clone()]);
  const w = ease(Math.max(0, Math.min(1, t / 0.25, (e.len - t) / 0.3)));
  k.root.updateMatrixWorld(true);
  e.pose(k, t, w);
  const eyes = e.happy ? k.eyes.map((x) => [x, x.morphTargetInfluences[1]]) : [];
  eyes.forEach(([x]) => { x.morphTargetInfluences[1] = w; });
  return () => { was.forEach(([b, q]) => b.quaternion.copy(q)); eyes.forEach(([x, v]) => { x.morphTargetInfluences[1] = v; }); k.rig.position.set(0, 0, 0); k.rig.rotation.set(0, 0, 0); };
}

/* ---------- Konverto vivant, sur une page ---------- */
export function createKonverto(canvas, { look = {}, interactive = true, zoom = 1 } = {}) {
  const renderer = makeRenderer(canvas);
  const scene = new THREE.Scene();
  lights(scene);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
  const shadow = shadowDisc();
  scene.add(shadow);
  let k = buildKonverto(look);
  scene.add(k.root);

  // Les animations : une à la fois, avec un fondu de l'une à l'autre
  let mixer = null, action = null, clip = '', sleepAt = 0, pending = null, early = null;
  const LOOPS = ['Idle', 'Talk', 'Sleep'];
  const play = (name, fade = 0.25) => {
    const next = mixer.clipAction(model.clips[name]);
    const loop = LOOPS.includes(name);
    next.reset().setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    next.clampWhenFinished = !loop;
    if (action && action !== next) { action.fadeOut(fade); next.fadeIn(fade); }
    next.play();
    action = next;
    clip = name;
  };
  const stayAwake = () => { sleepAt = performance.now() + 45000; };
  const start = () => {
    mixer = new THREE.AnimationMixer(k.rig);
    action = null;
    mixer.addEventListener('finished', (e) => {
      if (e.action !== action) return;
      if (clip === 'FallAsleep') return play('Sleep', 0.1);
      play(performance.now() < st.talkUntil ? 'Talk' : 'Idle');
      if (pending) { const p = pending; pending = null; api.react(p); }
    });
    play('Idle');
  };

  const st = {
    rotY: 0.35, velY: 0, dragging: false, lastX: 0, idleAt: performance.now(), talkUntil: 0, spin: 0,
    blinkAt: performance.now() + 1500, blink: 0, lookAt: new THREE.Vector2(), lookTarget: new THREE.Vector2(), lookChange: 0, pointer: null,
  };

  function resize() {
    const w = canvas.clientWidth || 300, h = canvas.clientHeight || 300;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Zone étroite : la caméra recule pour que Konverto et ses bras restent entiers
    const fitW = (2.9 / (2 * Math.tan((15 * Math.PI) / 180) * camera.aspect));
    camera.position.set(0, 1.3, Math.max(7, fitW) / zoom);
    camera.lookAt(0, 1.2, 0);
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  // Glisser pour le faire tourner, cliquer pour le chatouiller
  let downAt = 0, moved = 0;
  const onDown = (e) => {
    st.dragging = true; st.lastX = e.clientX; downAt = performance.now(); moved = 0;
    canvas.setPointerCapture(e.pointerId);
  };
  const onMove = (e) => {
    const r = canvas.getBoundingClientRect();
    st.pointer = { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -(((e.clientY - r.top) / r.height) * 2 - 1) };
    if (!st.dragging) return;
    const dx = e.clientX - st.lastX;
    moved += Math.abs(dx);
    st.lastX = e.clientX;
    st.rotY += dx * 0.012;
    st.velY = dx * 0.012;
    st.idleAt = performance.now();
  };
  const onUp = (e) => {
    st.dragging = false;
    if (moved < 6 && performance.now() - downAt < 400) api.react('tickle');
  };
  const onLeave = () => { st.pointer = null; };
  if (interactive) {
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointerleave', onLeave);
  }

  let emote = null; // { e, from, undo }
  const clock = new THREE.Clock();
  let raf = 0, alive = true;
  function frame() {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, clock.getDelta());
    const t = clock.elapsedTime;
    const now = performance.now();
    const happy = clip === 'Joy' || clip === 'Celebrate';

    // Rotation : inertie, puis il se remet doucement de face
    if (!st.dragging) {
      st.rotY += st.velY;
      st.velY *= 0.92;
      if (now - st.idleAt > 3500 && Math.abs(st.velY) < 0.002) {
        const target = Math.round(st.rotY / TAU) * TAU + 0.18 * Math.sin(t * 0.4);
        st.rotY += (target - st.rotY) * 0.03;
      }
    }
    if (st.spin > 0) { const s = Math.min(st.spin, dt * 9); st.rotY += s; st.spin -= s; }
    k.root.rotation.y = st.rotY;

    // L'animation du moment. Le regard et le clignement s'ajoutent après : on rend d'abord aux yeux leur pose d'origine.
    k.eyes.forEach((e) => { if (e.userData.pose) { e.position.copy(e.userData.pose.p); e.morphTargetInfluences[0] = e.userData.pose.blink; } });
    emote?.undo?.();
    if (emote && now - emote.from > emote.e.len * 1000) emote = null;
    if (clip === 'Talk' && now > st.talkUntil) play('Idle');
    if (interactive && clip === 'Idle' && now > sleepAt) play('FallAsleep', 0.4);
    mixer.update(dt);
    if (emote) emote.undo = pose(k, emote.e, (now - emote.from) / 1000);
    const hop = Math.max(0, k.hips.position.y + (emote ? k.rig.position.y : 0));
    shadow.position.x = emote ? k.rig.position.x : 0;
    shadow.scale.setScalar(1 - Math.min(0.45, hop * 0.6));
    shadow.material.opacity = 1 - Math.min(0.6, hop * 0.8);

    // Clignement des yeux
    if (now > st.blinkAt) {
      st.blink = 1;
      st.blinkAt = now + 1800 + Math.random() * 3200;
      if (Math.random() < 0.18) st.blinkAt = now + 220; // double clignement
    }
    st.blink = Math.max(0, st.blink - dt * 7);

    // Le regard : suit la souris, ou regarde autour de lui
    if (st.pointer) st.lookTarget.set(st.pointer.x * 0.05, (st.pointer.y - 0.1) * 0.04);
    else if (now > st.lookChange) {
      st.lookChange = now + 2000 + Math.random() * 3500;
      st.lookTarget.set((Math.random() - 0.5) * 0.07, (Math.random() - 0.5) * 0.04);
    }
    if (['FallAsleep', 'Sleep'].includes(clip)) st.lookTarget.set(0, 0);
    st.lookAt.lerp(st.lookTarget, 0.1);
    k.eyes.forEach((e) => {
      const m = e.morphTargetInfluences; // Blink, Happy, Sad
      e.userData.pose = { p: e.position.clone(), blink: m[0] };
      e.position.x += st.lookAt.x;
      e.position.y += st.lookAt.y;
      m[0] = Math.max(m[0], Math.sin(st.blink * Math.PI) * (1 - Math.min(1, m[1])));
    });

    // Habits animés
    k.worn.forEach((w) => w.traverse((o) => {
      if (o.userData.burst !== undefined) { const q = (t * 0.45 + o.userData.burst) % 1; o.scale.setScalar(0.25 + 0.85 * (1 - (1 - q) ** 3)); o.children[0].material.opacity = Math.min(1, (1 - q) * 2.2); }
      if (o.userData.beat) o.rotation.y = o.userData.beat * 0.55 * Math.sin(t * 11 + o.parent.userData.orbit.p);
      if (o.userData.glow !== undefined) o.material.emissiveIntensity = 0.35 + 0.95 * (Math.floor(t * 1.6 + o.userData.glow) % 2);
      if (o.userData.spin) o.rotation.y += o.userData.spin * dt;
      if (o.userData.flap) o.rotation.y = o.userData.flap * (0.35 + 0.25 * Math.sin(t * (happy ? 12 : 3)));
      if (o.userData.particles) o.children.forEach((s) => {
        const q = s.userData.orbit;
        q.a += q.v * dt;
        s.position.set(Math.sin(q.a) * q.r, q.y + 0.1 * Math.sin(t * 2 + q.p), Math.cos(q.a) * q.r);
        if (s.isSprite) s.material.opacity = 0.55 + 0.45 * Math.sin(t * 3 + q.p);
      });
    }));
    renderer.render(scene, camera);
  }

  const api = {
    async setLook(newLook, { celebrate = true } = {}) {
      look = newLook;
      if (needs(look).length) await loadLook(look);
      if (!alive || look !== newLook) return; // fermé ou rechangé pendant le chargement
      mixer.stopAllAction();
      scene.remove(k.root);
      disposeTree(k.root);
      k = buildKonverto(look);
      scene.add(k.root);
      start();
      stayAwake();
      if (celebrate) api.react('joy');
    },
    // joy, celebrate, wave, tickle, sad ou talk
    react(kind) {
      stayAwake();
      if (needs(look).length && kind !== 'talk') early = kind; // à refaire une fois habillé
      if (kind === 'talk') st.talkUntil = performance.now() + 1400;
      if (['FallAsleep', 'Sleep'].includes(clip)) { pending = kind === 'talk' ? null : kind; play('WakeUp', 0.3); return; }
      if (clip === 'WakeUp') { if (kind !== 'talk') pending = kind; return; }
      if (kind === 'talk') { if (clip === 'Idle') play('Talk', 0.15); return; }
      if (kind === 'tickle') {
        const dance = Math.random() < 0.3;
        if (!dance && Math.random() < 0.3) st.spin = TAU;
        play(dance ? 'Dance' : 'Joy', 0.12);
      } else play({ joy: 'Joy', celebrate: 'Celebrate', wave: 'Wave', sad: 'Sad' }[kind] || 'Joy', 0.15);
    },
    // Une émote, une fois. Rend sa durée en secondes.
    emote(id) {
      const e = EMOTES[id];
      if (!e) return 0;
      stayAwake();
      st.rotY = 0;
      st.velY = 0;
      emote?.undo?.();
      emote = null;
      if (e.clip) play(e.clip, 0.12); else { play('Idle', 0.12); emote = { e, from: performance.now() }; }
      return e.len;
    },
    turn(delta) { st.velY += delta; st.idleAt = performance.now(); if (clip === 'Sleep') api.react('talk'); },
    // Image nette, de face, au repos
    snapshot: (size = 1024) => renderLook(look, size),
    dispose() {
      alive = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      disposeTree(scene);
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
  start();
  stayAwake();
  frame();
  if (needs(look).length) api.setLook(look, { celebrate: false }).then(() => { if (alive && early) api.react(early); });
  return api;
}

/* ---------- Vignettes des habits pour la garde-robe ---------- */
let thumbRenderer = null;
const thumbCache = new Map();
// slot « skin » : le personnage entier dans ce skin
export async function itemThumb(id, slot, accent = 'orange') {
  const key = `${slot}:${id}:${accent}`;
  if (thumbCache.has(key)) return thumbCache.get(key);
  const look = { [slot]: id, accent };
  await loadLook(look);
  if (!thumbRenderer) {
    const c = document.createElement('canvas');
    thumbRenderer = makeRenderer(c);
    thumbRenderer.setPixelRatio(1);
    thumbRenderer.setSize(160, 160, false);
  }
  const scene = new THREE.Scene();
  lights(scene);
  let item;
  if (slot === 'skin') item = buildKonverto(look).root;
  else if (BUILDERS[id]) item = BUILDERS[id](ACCENT_COLORS[accent] ?? ACCENT_COLORS.orange);
  else {
    // Seul l'habit : on le monte sur un personnage dont on cache le reste
    item = new THREE.Group();
    const parts = {};
    const rig = cloneRig(model.scene);
    rig.traverse((o) => { if (o.name) parts[o.name] = o; if (o.isMesh) o.visible = false; });
    item.add(rig);
    attach(files.get(`outfit:${id}`), slot, parts);
  }
  scene.add(item);
  placeParticles(item);
  item.updateMatrixWorld(true);
  // Cadrage sur l'habit lui-même, pour qu'il ne soit jamais coupé
  const box = new THREE.Box3();
  item.traverseVisible((o) => { if (o.isMesh || o.isSprite) box.expandByObject(o, true); });
  const ball = box.getBoundingSphere(new THREE.Sphere());
  const cam = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
  const dir = slot === 'back' ? new THREE.Vector3(-0.55, 0.3, -0.8) : new THREE.Vector3(0.35, 0.2, 1);
  cam.position.copy(ball.center).add(dir.setLength(Math.max(0.6, ball.radius * (slot === 'fx' ? (items()[id]?.event ? 3.4 : 2.6) : 3.5))));
  cam.lookAt(ball.center);
  thumbRenderer.render(scene, cam);
  const url = thumbRenderer.domElement.toDataURL('image/png');
  disposeTree(scene);
  thumbCache.set(key, url);
  return url;
}

/* ---------- Image d'un Konverto (profil, partage) sans page ouverte ---------- */
// emote : Konverto pris au milieu de son geste
export async function renderLook(look, size = 512, emote = '') {
  await loadLook(look);
  const c = document.createElement('canvas');
  c.style.width = c.style.height = `${size}px`;
  c.width = c.height = size;
  const r = makeRenderer(c);
  r.setPixelRatio(1);
  r.setSize(size, size, false);
  const scene = new THREE.Scene();
  lights(scene);
  const k = buildKonverto(look);
  k.root.rotation.y = emote ? 0 : 0.25;
  scene.add(k.root);
  const e = EMOTES[emote];
  if (e) {
    const m = new THREE.AnimationMixer(k.rig);
    m.clipAction(model.clips[e.clip || 'Idle']).play();
    m.setTime(e.clip ? e.at : 0);
    if (e.pose) pose(k, e, e.at);
  }
  const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
  cam.position.set(0, 1.35, e ? 6.8 : 7.6);
  cam.lookAt(0, 1.3, 0);
  k.worn.forEach(placeParticles);
  r.render(scene, cam);
  const url = c.toDataURL('image/png');
  disposeTree(scene);
  r.dispose();
  r.forceContextLoss();
  return url;
}

// Pour la maison des groupes
export const clips = () => model.clips;
export { loadLook, buildKonverto, placeParticles, disposeTree, canvasTex, mesh, mat };
/* ---------- Réactions : le visage de chacun ---------- */
// Son Konverto, avec sa couleur et ses habits, pris en pleine expression. face, head : l'accessoire de la réaction.
const MOODS = {
  love: { clip: 'Joy', at: 0.85, face: 'hearts' },
  haha: { clip: 'Joy', at: 0.56 },
  wow: { clip: 'Talk', at: 0.33, eyes: 1.32 },
  cool: { clip: 'Wave', at: 0.7, face: 'sunglasses' },
  party: { clip: 'Celebrate', at: 1.42, head: 'party' },
  sad: { clip: 'Sad', at: 0.62 },
};
let moodStage = null;
let moodTurn = Promise.resolve();
export function renderMood(look, id, size = 144) {
  // Une image à la fois, toujours sur le même dessin : une discussion en montre des dizaines
  const run = async () => {
    const m = MOODS[id];
    const l = { ...look, fx: '', back: '', ...(m.face && { face: m.face }) };
    // La fête : un chapeau pointu, ou des paillettes autour de sa casquette
    if (m.head) { if (l.head && l.head !== m.head) l.fx = 'sparkles'; else l.head = m.head; }
    await loadLook(l);
    if (!moodStage) { moodStage = makeRenderer(document.createElement('canvas')); moodStage.setPixelRatio(1); }
    moodStage.setSize(size, size, false);
    const scene = new THREE.Scene();
    lights(scene);
    const k = buildKonverto(l);
    scene.add(k.root);
    placeParticles(k.root);
    const mix = new THREE.AnimationMixer(k.rig);
    mix.clipAction(model.clips[m.clip]).play();
    mix.setTime(m.at);
    if (m.eyes) k.eyes.forEach((e) => e.scale.multiplyScalar(m.eyes));
    k.root.updateMatrixWorld(true);
    // Cadré sur la tête et ce qu'elle porte : un grand chapeau n'est jamais coupé
    const at = k.rig.getObjectByName('B_Head').getWorldPosition(new THREE.Vector3());
    const all = new THREE.Box3();
    k.root.traverseVisible((o) => { if (o.isMesh && !o.parent.userData.particles) all.expandByObject(o, true); });
    const low = at.y - 0.12;
    const mid = (all.max.y + low) / 2;
    const tall = Math.max(1.05, all.max.y - low) * 1.14;
    const cam = new THREE.PerspectiveCamera(24, 1, 0.1, 50);
    cam.position.set(at.x, mid, tall / 2 / Math.tan((12 * Math.PI) / 180) + 0.4);
    cam.lookAt(at.x, mid, 0);
    moodStage.render(scene, cam);
    const url = moodStage.domElement.toDataURL('image/png');
    disposeTree(scene);
    return url;
  };
  const p = moodTurn.then(run);
  moodTurn = p.catch(() => {});
  return p;
}

window.Konverto3D = { ready, createKonverto, itemThumb, renderLook, renderMood, loadLook, BODY_COLORS, ACCENT_COLORS };
window.dispatchEvent(new Event('konverto3d-ready'));
