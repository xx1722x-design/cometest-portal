// @ts-nocheck
// visualizer.ts — ported verbatim from the standalone db.cometest.com tool.
// WebGL 3D studio visualizer. `three` now resolves via this project's own
// npm dependency instead of the original CDN import map.
// Pure function of dB + an optional FFT snapshot via setLevel(); scene,
// camera, lighting and physics are fully self-contained here. Delete this
// file + its import-map entry + the one import line in app.js for tools
// that don't need a visualizer.
//
// Lessons carried over from the 2D canvas version of this module:
//  - a thrown exception inside the render loop must never stop it, so the
//    whole per-frame update/render is wrapped in try/catch with an
//    unconditional reschedule afterwards;
//  - every physics value is clamped to a finite range every frame so a
//    stray NaN/Infinity can never reach the GPU.

import * as THREE from "three";

const MODES = ["water", "flame", "beads", "tree", "glass", "ferro"];

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (lo, hi) => lo + Math.random() * (hi - lo);
const finite = (v, fallback = 0) => (Number.isFinite(v) ? v : fallback);

// 35-95dB -> 0..1, convex (squared) curve: quiet/moderate stays mostly
// still, only loud bursts drive the full-intensity reaction.
function dbToEnergy(db) {
  const t = clamp((db - 35) / 60, 0, 1);
  return Math.pow(t, 2.0);
}

const FLOOR_Y = 0;
const CEIL_Y = 3.1;
const STAGE_R = 1.35; // horizontal confinement radius for beads/ferro/leaves

function makeGlowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.4, "rgba(255,255,255,0.7)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function disposeDeep(obj) {
  if (!obj) return;
  obj.traverse((child) => {
    if (child.geometry) child.geometry.dispose();
    const mats = Array.isArray(child.material) ? child.material : child.material ? [child.material] : [];
    mats.forEach((m) => {
      for (const key in m) {
        const v = m[key];
        if (v && v.isTexture) v.dispose();
      }
      m.dispose();
    });
  });
}

export function createVisualizer(canvas, opts = {}) {
  const onGlassShatter = opts.onGlassShatter || (() => {});

  let w = 1, h = 1;
  let mode = localStorage.getItem("cometest_db_objmode") || "water";
  let targetDb = 0, displayDb = 0, energy = 0;
  let freq = null;
  let running = false, rafId = null, lastTs = 0, idleT = 0;
  let contextLost = false;
  let errorLogged = false;

  const glowTex = makeGlowTexture();

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 50);

  const key = new THREE.DirectionalLight(0xffffff, 2.0);
  key.position.set(2.2, 3.2, 2.4);
  const fill = new THREE.DirectionalLight(0x8fb4ff, 0.55);
  fill.position.set(-2.5, 1.2, -1.0);
  const rim = new THREE.DirectionalLight(0x9df, 1.1);
  rim.position.set(-1.2, 1.6, -2.6);
  const ambient = new THREE.AmbientLight(0x404a60, 0.65);
  scene.add(key, fill, rim, ambient);

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(2.1, 40),
    new THREE.MeshStandardMaterial({ color: 0x0a0f1c, roughness: 0.75, metalness: 0.15, transparent: true, opacity: 0.55 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = FLOOR_Y;
  scene.add(floor);

  const modeGroup = new THREE.Group();
  scene.add(modeGroup);

  // ---------- orbit camera (lightweight, hand-rolled; no addons needed) ----------
  let theta = 0.5, phi = 1.15, baseRadius = 4.4;
  let dragging = false, lastX = 0, lastY = 0, idleResumeAt = 0;
  const target = new THREE.Vector3(0, 1.05, 0);

  function onPointerDown(e) {
    dragging = true;
    lastX = e.clientX; lastY = e.clientY;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* unsupported, ignore */ }
  }
  function onPointerMove(e) {
    if (!dragging) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    theta -= dx * 0.006;
    phi = clamp(phi - dy * 0.006, 0.35, 1.55);
  }
  function onPointerUp() {
    dragging = false;
    idleResumeAt = idleT + 1.5;
  }
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("pointerleave", () => { if (dragging) onPointerUp(); });

  function updateCamera(dt) {
    if (!dragging && idleT >= idleResumeAt) theta += dt * 0.06;
    const breathe = 1 + Math.sin(idleT * 0.6) * 0.015;
    const shake = energy > 0.7 ? (energy - 0.7) / 0.3 : 0;
    const r = baseRadius * breathe;
    const jx = shake ? rand(-1, 1) * shake * 0.06 : 0;
    const jy = shake ? rand(-1, 1) * shake * 0.04 : 0;
    const x = target.x + r * Math.sin(phi) * Math.sin(theta) + jx;
    const y = target.y + r * Math.cos(phi) + jy;
    const z = target.z + r * Math.sin(phi) * Math.cos(theta);
    camera.position.set(finite(x, 0), finite(y, 1), finite(z, 4));
    camera.lookAt(target);
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    w = Math.max(1, rect.width);
    h = Math.max(1, rect.height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  let resizeObserver = null;
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => resize());
    resizeObserver.observe(canvas);
  }
  window.addEventListener("resize", resize);

  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); contextLost = true; });
  canvas.addEventListener("webglcontextrestored", () => { contextLost = false; });

  // ================= mode builders =================
  // Each builder returns { group, update(dt, rawDb) } — group is added to
  // modeGroup, update() runs every frame while that mode is active.

  function buildWater() {
    const group = new THREE.Group();
    const bottlePts = [
      new THREE.Vector2(0.0, 0.0), new THREE.Vector2(0.55, 0.0), new THREE.Vector2(0.55, 0.95),
      new THREE.Vector2(0.48, 1.05), new THREE.Vector2(0.3, 1.3), new THREE.Vector2(0.27, 1.65),
      new THREE.Vector2(0.3, 1.68), new THREE.Vector2(0.0, 1.68)
    ];
    const bottle = new THREE.Mesh(
      new THREE.LatheGeometry(bottlePts, 32),
      new THREE.MeshPhysicalMaterial({ color: 0xbfe9ff, transparent: true, opacity: 0.22, roughness: 0.06, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08, side: THREE.DoubleSide, depthWrite: false })
    );
    group.add(bottle);

    const liquidH = 0.85;
    const liquidGeo = new THREE.CylinderGeometry(0.46, 0.46, liquidH, 28, 4, true);
    const pos = liquidGeo.attributes.position;
    const maxY = liquidH / 2;
    const topIdx = [];
    for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getY(i) - maxY) < 1e-3) topIdx.push(i);
    const liquid = new THREE.Mesh(liquidGeo, new THREE.MeshStandardMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.88, roughness: 0.2, metalness: 0.05, side: THREE.DoubleSide }));
    liquid.position.y = liquidH / 2;
    group.add(liquid);

    const bubbleGeo = new THREE.SphereGeometry(0.035, 8, 8);
    const bubbleMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.85 });
    const bubbles = Array.from({ length: 10 }, () => {
      const m = new THREE.Mesh(bubbleGeo, bubbleMat);
      m.position.set(rand(-0.25, 0.25), rand(0, liquidH), rand(-0.25, 0.25));
      group.add(m);
      return { mesh: m, speed: rand(0.3, 0.7), phase: rand(0, 10) };
    });

    function update(dt) {
      const amp = lerp(0.01, 0.16, energy);
      const speed = lerp(0.6, 3.6, energy);
      const posArr = liquidGeo.attributes.position;
      for (const i of topIdx) {
        const x = posArr.getX(i), z = posArr.getZ(i);
        const a = Math.atan2(z, x);
        const wave = Math.sin(a * 3 + idleT * speed) * amp + Math.sin(a * 5 - idleT * speed * 1.4) * amp * 0.4;
        posArr.setY(i, finite(maxY + wave, maxY));
      }
      posArr.needsUpdate = true;
      liquidGeo.computeVertexNormals();

      bubbles.forEach((b) => {
        const vis = energy > 0.25;
        b.mesh.visible = vis;
        if (!vis) return;
        let y = b.mesh.position.y + dt * b.speed * lerp(0.3, 2.2, energy);
        if (y > liquidH - 0.05) y = 0.02;
        b.mesh.position.y = finite(y, 0.1);
        b.mesh.position.x = finite(Math.sin(idleT * 1.3 + b.phase) * 0.2, 0);
        b.mesh.position.z = finite(Math.cos(idleT * 1.1 + b.phase) * 0.2, 0);
      });
    }
    return { group, update };
  }

  function buildFlame() {
    const group = new THREE.Group();
    const layers = [0.55, 0.8, 1.05].map((scale, i) => {
      const geo = new THREE.ConeGeometry(0.32 - i * 0.06, 0.9, 20, 1, true);
      const mat = new THREE.MeshBasicMaterial({ color: 0xff8c3c, transparent: true, opacity: 0.55 - i * 0.1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.y = 0.45 * scale;
      mesh.scale.set(1, scale, 1);
      group.add(mesh);
      return mesh;
    });

    const light = new THREE.PointLight(0xffa34d, 2, 4, 2);
    light.position.y = 0.6;
    group.add(light);

    const emberCount = 60;
    const emberGeo = new THREE.BufferGeometry();
    const emberPos = new Float32Array(emberCount * 3);
    for (let i = 0; i < emberCount; i++) { emberPos[i * 3] = 0; emberPos[i * 3 + 1] = -1; emberPos[i * 3 + 2] = 0; }
    emberGeo.setAttribute("position", new THREE.BufferAttribute(emberPos, 3));
    const emberMat = new THREE.PointsMaterial({ size: 0.09, map: glowTex, color: 0xffb066, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true });
    const embers = new THREE.Points(emberGeo, emberMat);
    group.add(embers);
    const emberState = Array.from({ length: emberCount }, () => ({ life: 0, vy: 0, vx: 0, vz: 0 }));

    function update(dt) {
      const flicker = 1 + Math.sin(idleT * 9) * 0.04;
      const heightScale = lerp(0.4, 2.4, energy) * flicker;
      const hot = clamp((energy - 0.6) / 0.4, 0, 1);
      layers.forEach((mesh, i) => {
        mesh.scale.y = finite((0.55 + i * 0.25) * heightScale, 0.5);
        mesh.rotation.y += dt * (0.6 + i * 0.3);
        const col = new THREE.Color().setHSL(lerp(0.07, 0.58, hot * 0.7), 0.9, lerp(0.55, 0.85, hot));
        mesh.material.color.copy(col);
      });
      light.intensity = finite(1.2 + energy * 3.5 + Math.sin(idleT * 12) * 0.3, 1.2);
      light.color.setHSL(lerp(0.07, 0.58, hot * 0.6), 0.9, 0.6);

      const arr = emberGeo.attributes.position.array;
      for (let i = 0; i < emberCount; i++) {
        const s = emberState[i];
        s.life -= dt;
        if (s.life <= 0 && Math.random() < lerp(0.02, 0.5, energy)) {
          s.life = rand(0.6, 1.6);
          arr[i * 3] = rand(-0.1, 0.1);
          arr[i * 3 + 1] = 0.1;
          arr[i * 3 + 2] = rand(-0.1, 0.1);
          s.vx = rand(-0.15, 0.15);
          s.vy = lerp(0.4, 2.6, energy) * rand(0.6, 1);
          s.vz = rand(-0.15, 0.15);
        }
        if (s.life > 0) {
          arr[i * 3] = finite(arr[i * 3] + s.vx * dt, 0);
          arr[i * 3 + 1] = finite(arr[i * 3 + 1] + s.vy * dt, -1);
          arr[i * 3 + 2] = finite(arr[i * 3 + 2] + s.vz * dt, 0);
        } else {
          arr[i * 3 + 1] = -1; // park off-screen until respawned
        }
      }
      emberGeo.attributes.position.needsUpdate = true;
    }
    return { group, update };
  }

  function buildBeads() {
    const group = new THREE.Group();
    const platform = new THREE.Mesh(
      new THREE.CylinderGeometry(STAGE_R, STAGE_R, 0.04, 32),
      new THREE.MeshStandardMaterial({ color: 0x1b2740, roughness: 0.6, metalness: 0.4 })
    );
    platform.position.y = -0.02;
    group.add(platform);

    const geo = new THREE.IcosahedronGeometry(1, 1);
    const beads = Array.from({ length: 20 }, () => {
      const r = rand(0.1, 0.16);
      const metal = Math.random() < 0.6;
      const mat = metal
        ? new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(rand(0, 1), 0.6, 0.6), metalness: 0.85, roughness: 0.25 })
        : new THREE.MeshPhysicalMaterial({ color: new THREE.Color().setHSL(rand(0, 1), 0.7, 0.75), transparent: true, opacity: 0.75, roughness: 0.08, clearcoat: 1 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.scale.setScalar(r);
      const angle = rand(0, Math.PI * 2), rad = rand(0, STAGE_R * 0.7);
      mesh.position.set(Math.cos(angle) * rad, r + rand(0, 1.0), Math.sin(angle) * rad);
      group.add(mesh);
      return { mesh, r, vx: rand(-0.2, 0.2), vy: 0, vz: rand(-0.2, 0.2) };
    });

    function update(dt) {
      const gravity = lerp(2.6, 0.5, energy);
      const kickChance = lerp(0.01, 0.4, energy);
      const kickPower = lerp(0.6, 5.5, energy);

      beads.forEach((b) => {
        b.vy -= gravity * dt;
        if (Math.random() < kickChance * dt * 10) {
          b.vy += rand(kickPower * 0.5, kickPower);
          b.vx += rand(-kickPower * 0.3, kickPower * 0.3);
          b.vz += rand(-kickPower * 0.3, kickPower * 0.3);
        }
        let p = b.mesh.position;
        p.x = finite(p.x + b.vx * dt, 0);
        p.y = finite(p.y + b.vy * dt, b.r);
        p.z = finite(p.z + b.vz * dt, 0);

        if (p.y - b.r < FLOOR_Y) { p.y = FLOOR_Y + b.r; b.vy = Math.abs(b.vy) * 0.5; }
        if (p.y + b.r > CEIL_Y) { p.y = CEIL_Y - b.r; b.vy = -Math.abs(b.vy) * 0.5; }
        const dist = Math.hypot(p.x, p.z);
        const maxDist = STAGE_R - b.r;
        if (dist > maxDist && dist > 0.0001) {
          const k = maxDist / dist;
          p.x *= k; p.z *= k;
          b.vx *= -0.5; b.vz *= -0.5;
        }
        b.vx *= 0.99; b.vz *= 0.99;
      });

      for (let i = 0; i < beads.length; i++) {
        for (let j = i + 1; j < beads.length; j++) {
          const a = beads[i], c = beads[j];
          const dx = c.mesh.position.x - a.mesh.position.x;
          const dy = c.mesh.position.y - a.mesh.position.y;
          const dz = c.mesh.position.z - a.mesh.position.z;
          const dist = Math.hypot(dx, dy, dz) || 0.001;
          const min = a.r + c.r;
          if (dist < min) {
            const push = (min - dist) / 2;
            const nx = dx / dist, ny = dy / dist, nz = dz / dist;
            a.mesh.position.x -= nx * push; a.mesh.position.y -= ny * push; a.mesh.position.z -= nz * push;
            c.mesh.position.x += nx * push; c.mesh.position.y += ny * push; c.mesh.position.z += nz * push;
          }
        }
      }
    }
    return { group, update };
  }

  function buildTree() {
    const group = new THREE.Group();
    const pivot = new THREE.Group();
    group.add(pivot);

    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.1, 1.4, 8),
      new THREE.MeshStandardMaterial({ color: 0x6b4226, roughness: 0.85, flatShading: true })
    );
    trunk.position.y = 0.7;
    pivot.add(trunk);

    const canopyMat = new THREE.MeshStandardMaterial({ color: 0x2f9e44, roughness: 0.75, flatShading: true });
    const canopy = [0.42, 0.32, 0.24].map((s, i) => {
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(s, 0), canopyMat);
      m.position.set(rand(-0.15, 0.15), 1.5 + i * 0.22, rand(-0.15, 0.15));
      pivot.add(m);
      return m;
    });

    const leafGeo = new THREE.IcosahedronGeometry(0.045, 0);
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x4ade80, roughness: 0.7, flatShading: true });
    const leaves = Array.from({ length: 40 }, () => {
      const m = new THREE.Mesh(leafGeo, leafMat);
      m.visible = false;
      group.add(m);
      return { mesh: m, life: 0, vx: 0, vy: 0, vz: 0 };
    });

    function update(dt) {
      const sway = Math.sin(idleT * 0.9) * 0.025;
      const bend = sway + energy * energy * 0.5 * Math.sin(idleT * 2.1);
      pivot.rotation.z = finite(bend, 0);
      pivot.rotation.x = finite(sway * 0.5, 0);

      if (energy > 0.45 && Math.random() < (energy - 0.45) * 1.2) {
        const dead = leaves.find((l) => l.life <= 0);
        if (dead) {
          dead.life = rand(2, 4.5);
          dead.mesh.visible = true;
          dead.mesh.position.set(rand(-0.3, 0.3), 1.6 + rand(-0.2, 0.2), rand(-0.3, 0.3));
          dead.vx = rand(-0.8, 0.8) * lerp(1, 2.5, energy);
          dead.vy = rand(0.1, 0.5);
          dead.vz = rand(-0.8, 0.8) * lerp(1, 2.5, energy);
        }
      }
      leaves.forEach((l) => {
        if (l.life <= 0) return;
        l.life -= dt;
        const p = l.mesh.position;
        p.x = finite(p.x + l.vx * dt, 0);
        p.y = finite(p.y + (l.vy - 0.4) * dt, 0);
        p.z = finite(p.z + l.vz * dt, 0);
        l.mesh.rotation.x += dt * 2;
        l.mesh.rotation.y += dt * 1.4;
        if (p.y < FLOOR_Y || l.life <= 0) { l.life = 0; l.mesh.visible = false; }
      });
    }
    return { group, update };
  }

  function buildGlass() {
    const group = new THREE.Group();
    const glassPts = [
      new THREE.Vector2(0.0, 0.0), new THREE.Vector2(0.26, 0.0), new THREE.Vector2(0.28, 0.04),
      new THREE.Vector2(0.06, 0.08), new THREE.Vector2(0.05, 0.55), new THREE.Vector2(0.13, 0.62),
      new THREE.Vector2(0.5, 0.95), new THREE.Vector2(0.52, 1.1), new THREE.Vector2(0.44, 1.32),
      new THREE.Vector2(0.0, 1.38)
    ];
    const glassMesh = new THREE.Mesh(
      new THREE.LatheGeometry(glassPts, 28),
      new THREE.MeshPhysicalMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.3, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.05, side: THREE.DoubleSide, depthWrite: false })
    );
    group.add(glassMesh);

    const ringGeo = new THREE.TorusGeometry(1, 0.01, 8, 40);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0, side: THREE.DoubleSide });
    const rings = Array.from({ length: 3 }, () => {
      const m = new THREE.Mesh(ringGeo, ringMat.clone());
      m.rotation.x = Math.PI / 2;
      m.position.y = 0.75;
      m.scale.setScalar(0.001);
      group.add(m);
      return { mesh: m, active: 0 };
    });

    const shardGeo = new THREE.TetrahedronGeometry(0.08);
    const shardMat = new THREE.MeshPhysicalMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.75, roughness: 0.1, clearcoat: 1 });
    const shards = Array.from({ length: 24 }, () => {
      const m = new THREE.Mesh(shardGeo, shardMat);
      m.visible = false;
      group.add(m);
      return { mesh: m, vx: 0, vy: 0, vz: 0, life: 0 };
    });

    let aboveSince = null;
    let shattered = false;
    let restoreAt = null;
    let ringTimer = 0;

    function triggerShatter() {
      shattered = true;
      restoreAt = idleT + 3;
      glassMesh.visible = false;
      shards.forEach((s) => {
        s.mesh.visible = true;
        s.mesh.position.set(rand(-0.1, 0.1), rand(0.6, 1.1), rand(-0.1, 0.1));
        s.vx = rand(-2.2, 2.2); s.vy = rand(0.5, 2.2); s.vz = rand(-2.2, 2.2);
        s.life = 1;
      });
      onGlassShatter(true);
    }
    function restore() {
      shattered = false;
      restoreAt = null;
      aboveSince = null;
      glassMesh.visible = true;
      shards.forEach((s) => { s.mesh.visible = false; s.life = 0; });
      onGlassShatter(false);
    }

    function update(dt, rawDb) {
      if (shattered) {
        shards.forEach((s) => {
          if (!s.mesh.visible) return;
          s.vy -= 3.2 * dt;
          const p = s.mesh.position;
          p.x = finite(p.x + s.vx * dt, 0);
          p.y = finite(p.y + s.vy * dt, 0);
          p.z = finite(p.z + s.vz * dt, 0);
          s.mesh.rotation.x += dt * 4; s.mesh.rotation.y += dt * 3;
          if (p.y < FLOOR_Y) { p.y = FLOOR_Y; s.vy = Math.abs(s.vy) * 0.3; s.vx *= 0.8; s.vz *= 0.8; }
        });
        if (restoreAt !== null && idleT >= restoreAt) restore();
        return;
      }

      const tremble = energy > 50 / 95 ? Math.sin(idleT * 45) * (energy) * 0.015 : 0;
      glassMesh.position.x = finite(tremble, 0);
      glassMesh.rotation.y += dt * 0.2;

      ringTimer -= dt;
      if (energy > 0.4 && ringTimer <= 0) {
        ringTimer = lerp(1.2, 0.25, energy);
        const free = rings.find((r) => r.active <= 0);
        if (free) free.active = 1;
      }
      rings.forEach((r) => {
        if (r.active <= 0) { r.mesh.material.opacity = 0; return; }
        r.active -= dt * 0.7;
        const t = 1 - clamp(r.active, 0, 1);
        r.mesh.scale.setScalar(finite(0.3 + t * 1.1, 0.3));
        r.mesh.material.opacity = finite(0.5 * (1 - t), 0);
      });

      if (rawDb >= 80) {
        if (aboveSince === null) aboveSince = idleT;
        if (idleT - aboveSince >= 0.5) { triggerShatter(); return; }
      } else {
        aboveSince = null;
      }
    }
    return { group, update, restore, isShattered: () => shattered };
  }

  function buildFerro() {
    const group = new THREE.Group();
    const geo = new THREE.IcosahedronGeometry(0.62, 3);
    const baseDist = [];
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) baseDist.push(Math.hypot(pos.getX(i), pos.getY(i), pos.getZ(i)));

    const core = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ color: 0x0a0812, metalness: 1, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.1 }));
    core.position.y = 1.0;
    group.add(core);

    const rim = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.68, 2),
      new THREE.MeshBasicMaterial({ color: 0xa78bfa, transparent: true, opacity: 0.35, side: THREE.BackSide, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    rim.position.copy(core.position);
    group.add(rim);

    function update(dt) {
      const n = baseDist.length;
      const spikeAmp = lerp(0.03, 0.42, energy);
      for (let i = 0; i < n; i++) {
        const x0 = pos.getX(i), y0 = pos.getY(i), z0 = pos.getZ(i);
        const d = baseDist[i] || 0.001;
        const nx = x0 / d, ny = y0 / d, nz = z0 / d;
        let spike = 0.08 + 0.04 * Math.sin(idleT * 1.6 + i * 0.3);
        if (freq && freq.length) {
          const bin = Math.floor(((i / n) * freq.length * 0.7) % freq.length);
          spike = (freq[bin] || 0) / 255;
        }
        const r = d + spike * spikeAmp;
        pos.setXYZ(i, finite(nx * r, x0), finite(ny * r, y0), finite(nz * r, z0));
      }
      pos.needsUpdate = true;
      geo.computeVertexNormals();

      const hue = lerp(0.56, 0.86, energy);
      rim.material.color.setHSL(hue, 0.85, 0.65);
      rim.material.opacity = finite(0.25 + energy * 0.35, 0.25);
      core.scale.setScalar(finite(1 + Math.sin(idleT * 0.8) * 0.02, 1));
      rim.scale.copy(core.scale);
      group.rotation.y += dt * lerp(0.1, 1.4, energy);
    }
    return { group, update };
  }

  const builders = { water: buildWater, flame: buildFlame, beads: buildBeads, tree: buildTree, glass: buildGlass, ferro: buildFerro };
  let active = null;

  function switchMode(next) {
    if (active) {
      modeGroup.remove(active.group);
      disposeDeep(active.group);
      active = null;
    }
    try {
      active = builders[next]();
      modeGroup.add(active.group);
    } catch (err) {
      console.error("[visualizer] failed to build mode, falling back to water:", err);
      active = builders.water();
      modeGroup.add(active.group);
    }
  }

  function frame(ts) {
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.05, Math.max(0, (ts - lastTs) / 1000));
    lastTs = ts;
    idleT += dt;
    displayDb = finite(lerp(displayDb, targetDb, 0.12), 0);
    energy = clamp(finite(lerp(energy, dbToEnergy(displayDb), 0.15), 0), 0, 1);

    if (!contextLost) {
      try {
        updateCamera(dt);
        if (active) active.update(dt, displayDb);
        renderer.render(scene, camera);
      } catch (err) {
        if (!errorLogged) {
          console.error("[visualizer] recovered from a render error, rebuilding current mode:", err);
          errorLogged = true;
        }
        try { switchMode(mode); } catch { /* last-resort: skip this frame */ }
      }
    }

    if (running) rafId = requestAnimationFrame(frame);
  }

  function start() {
    if (running) return;
    running = true;
    lastTs = 0;
    rafId = requestAnimationFrame(frame);
  }
  function stop() {
    running = false;
    if (rafId) cancelAnimationFrame(rafId);
  }

  document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); else start(); });

  resize();
  switchMode(mode);
  start();

  return {
    modes: MODES,
    getMode: () => mode,
    setMode(next) {
      if (!MODES.includes(next) || next === mode) return;
      mode = next;
      localStorage.setItem("cometest_db_objmode", mode);
      switchMode(mode);
    },
    setLevel(db, freqSnapshot) {
      targetDb = clamp(finite(db, 0), 0, 120);
      if (freqSnapshot) freq = freqSnapshot;
    },
    reset() {
      targetDb = 0;
    },
    restoreGlass() {
      if (active && typeof active.restore === "function") active.restore();
    },
    destroy() {
      stop();
      window.removeEventListener("resize", resize);
      if (resizeObserver) resizeObserver.disconnect();
      if (active) disposeDeep(active.group);
      disposeDeep(floor);
      glowTex.dispose();
      renderer.dispose();
    }
  };
}
