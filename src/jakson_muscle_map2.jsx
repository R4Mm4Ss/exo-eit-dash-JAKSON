import React, { useState, useEffect, useRef, useCallback } from "react";
import exoLogo from './assets/logo.png';
import dkiLogo from './assets/DKI.png';
import suLogo from './assets/SU.jpg';
/* ==================================================================
   JAKSON DASHBOARD — Muscle Map (Real-time) · ExoEIT
   ------------------------------------------------------------------
   Rendering: CONTINUOUS heat field on <canvas>.
   - Per-muscle radial sources accumulate into an intensity buffer
     (additive), then every pixel is mapped through a BRAND colormap
     (navy #2530A0 -> ... -> red #D62A24) and upscaled smoothly, so
     the heat has true gradation, not flat blobs.
   - Muscle ridge lines + rim light give the anatomical read.
   - Brand blue+red run through the colormap, legend, and UI accents.

   Plugging in real data: replace the target-randomiser in the
   1.5s interval with values from your EIT stream, writing
   tgt.current[muscleKey] = value (0..1). Everything else follows.

   Want a photoreal body underneath? Drop an anatomical PNG into
   BODY_IMG (front/back) — it's drawn as the base and the heat
   blends over it. Left null = procedural shaded body.
   ================================================================== */

const NAVY = "#2530A0";
const NAVY_HI = "#4E5FE0";
const RED = "#D62A24";
const RED_HI = "#F0625C";

const C = {
  app: "#070B22",
  panel: "#0E1533",
  panelEdge: "#283378",
  card: "#0A1030",
  cardEdge: "#212C63",
  text: "#ECEFFB",
  muted: "#8B95C9",
  faint: "#4C568F",
};

const STATUS = {
  Resting:  { fg: "#8FB6FF", bg: "rgba(90,140,255,0.14)", dot: "#5B8CFF" },
  Normal:   { fg: "#43C48C", bg: "rgba(67,196,140,0.14)", dot: "#2FB57A" },
  Elevated: { fg: "#E5B23E", bg: "rgba(229,178,62,0.15)", dot: "#D99B22" },
  Fatigue:  { fg: "#EE8A46", bg: "rgba(238,138,70,0.16)", dot: "#E5722C" },
  Alert:    { fg: RED_HI,    bg: "rgba(214,42,36,0.20)",  dot: RED },
};

/* ---------- brand colormap: navy(low) -> red(high) ---------- */
const STOPS = [
  [0.0, [24, 33, 96]],
  [0.13, [37, 48, 160]],
  [0.3, [46, 120, 216]],
  [0.45, [35, 181, 201]],
  [0.6, [51, 192, 106]],
  [0.73, [214, 201, 58]],
  [0.86, [238, 138, 44]],
  [1.0, [214, 42, 36]],
];
const LUT = (() => {
  const a = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let s = 0;
    while (s < STOPS.length - 2 && t > STOPS[s + 1][0]) s++;
    const [t0, c0] = STOPS[s];
    const [t1, c1] = STOPS[s + 1];
    const f = (t - t0) / (t1 - t0 || 1);
    a[i * 3] = c0[0] + (c1[0] - c0[0]) * f;
    a[i * 3 + 1] = c0[1] + (c1[1] - c0[1]) * f;
    a[i * 3 + 2] = c0[2] + (c1[2] - c0[2]) * f;
  }
  return a;
})();
function brand(t) {
  const i = Math.max(0, Math.min(255, (t * 255) | 0));
  return `rgb(${LUT[i * 3]},${LUT[i * 3 + 1]},${LUT[i * 3 + 2]})`;
}

/* optional photoreal base images (data URLs / URLs). null = procedural. */
const BODY_IMG = { front: null, back: null };

/* ---------- anatomy: silhouette + muscle paths + heat sources ----------
   world 220 x 360 */
const AREAS = {
  Arm: {
    labels: ["Front", "Back"],
    silF: "M112 44 C138 44 158 58 158 82 C158 108 150 128 150 150 C150 176 146 192 140 206 C148 232 150 260 144 300 C141 326 136 344 128 348 C118 352 106 352 96 348 C88 344 83 326 80 300 C74 260 76 232 84 206 C78 192 74 176 74 150 C74 128 66 108 66 82 C66 58 86 44 112 44 Z",
    silB: "M112 44 C138 44 158 58 158 82 C158 108 150 128 150 150 C150 176 146 192 140 206 C148 232 150 260 144 300 C141 326 136 344 128 348 C118 352 106 352 96 348 C88 344 83 326 80 300 C74 260 76 232 84 206 C78 192 74 176 74 150 C74 128 66 108 66 82 C66 58 86 44 112 44 Z",
    muscles: [
      { key: "Deltoid", view: "both", hot: { x: 110, y: 88, rx: 32, ry: 28 },
        F: "M78 64 C90 50 134 50 144 68 C151 84 148 106 136 118 C118 130 96 128 82 116 C72 104 70 80 78 64 Z",
        B: "M80 62 C92 48 138 48 148 66 C155 82 151 106 138 118 C120 130 96 128 82 114 C72 102 72 78 80 62 Z" },
      { key: "Biceps", view: "front", hot: { x: 108, y: 158, rx: 22, ry: 42 },
        F: "M92 120 C106 112 124 118 128 138 C132 162 128 188 118 202 C108 212 94 210 88 196 C80 174 82 140 92 120 Z", B: null },
      { key: "Triceps", view: "back", hot: { x: 108, y: 160, rx: 24, ry: 44 }, F: null,
        B: "M88 122 C104 112 126 116 132 138 C138 166 134 190 122 204 C110 214 92 212 86 196 C78 172 78 142 88 122 Z" },
      { key: "Forearm", view: "both", hot: { x: 112, y: 276, rx: 24, ry: 64 },
        F: "M88 208 C104 200 130 204 136 226 C142 258 136 306 126 338 C120 354 100 356 94 342 C84 306 80 248 88 208 Z",
        B: "M88 208 C106 200 132 204 138 228 C144 260 136 306 126 338 C120 354 100 356 94 342 C84 306 80 248 88 208 Z" },
    ],
  },
  Shoulder: {
    labels: ["Front", "Back"],
    silF: "M60 66 C82 44 138 44 160 66 C172 82 168 108 156 122 C146 132 142 150 142 172 C140 210 138 250 130 300 C124 330 96 330 90 300 C82 250 80 210 78 172 C78 150 74 132 64 122 C52 108 48 82 60 66 Z",
    silB: "M60 66 C82 44 138 44 160 66 C172 82 168 108 156 122 C146 132 142 150 142 172 C140 210 138 250 130 300 C124 330 96 330 90 300 C82 250 80 210 78 172 C78 150 74 132 64 122 C52 108 48 82 60 66 Z",
    muscles: [
      { key: "Deltoid", view: "both", hot: { x: 110, y: 100, rx: 38, ry: 32 },
        F: "M74 76 C96 58 124 58 146 76 C154 92 150 118 132 128 C114 136 106 136 88 128 C70 118 66 92 74 76 Z",
        B: "M74 76 C96 58 124 58 146 76 C154 92 150 118 132 128 C114 136 106 136 88 128 C70 118 66 92 74 76 Z" },
      { key: "Trapezius", view: "back", hot: { x: 110, y: 74, rx: 28, ry: 20 }, F: null,
        B: "M86 60 C104 48 116 48 134 60 C142 74 132 92 110 96 C88 92 78 74 86 60 Z" },
      { key: "Rotator", view: "back", hot: { x: 110, y: 152, rx: 24, ry: 24 }, F: null,
        B: "M88 132 C104 124 116 124 132 132 C138 150 128 172 110 176 C92 172 82 150 88 132 Z" },
      { key: "Pectoral", view: "front", hot: { x: 110, y: 158, rx: 28, ry: 32 },
        F: "M84 132 C102 124 120 124 136 134 C142 156 130 186 110 192 C90 186 78 156 84 132 Z", B: null },
    ],
  },
  Leg: {
    labels: ["Front", "Back"],
    silF: "M72 40 C96 30 138 32 150 48 C160 64 156 96 148 130 C142 162 140 190 138 208 C144 240 148 300 140 342 C134 360 104 360 96 342 C88 300 90 240 96 208 C86 188 78 160 74 130 C66 98 60 56 72 40 Z",
    silB: "M72 40 C96 30 138 32 150 48 C160 64 156 96 148 130 C142 162 140 190 138 208 C144 240 148 300 140 342 C134 360 104 360 96 342 C88 300 90 240 96 208 C86 188 78 160 74 130 C66 98 60 56 72 40 Z",
    muscles: [
      { key: "Quadriceps", view: "front", hot: { x: 113, y: 120, rx: 32, ry: 66 },
        F: "M82 56 C102 46 140 50 146 74 C152 106 146 150 136 186 C128 206 100 208 90 188 C80 150 76 92 82 56 Z", B: null },
      { key: "Hamstring", view: "back", hot: { x: 116, y: 130, rx: 32, ry: 74 }, F: null,
        B: "M84 60 C104 50 142 54 148 80 C154 118 148 168 136 200 C126 214 96 212 88 194 C80 156 78 96 84 60 Z" },
      { key: "Glute", view: "back", hot: { x: 114, y: 78, rx: 36, ry: 36 }, F: null,
        B: "M78 44 C100 32 142 36 150 58 C156 78 152 100 140 112 C118 124 92 122 80 108 C70 94 68 60 78 44 Z" },
      { key: "Calf", view: "both", hot: { x: 115, y: 278, rx: 24, ry: 62 },
        F: "M92 214 C108 206 132 210 138 236 C144 268 136 312 126 340 C120 356 102 356 96 340 C86 308 82 250 92 214 Z",
        B: "M92 216 C110 208 134 212 140 238 C146 270 136 312 126 340 C120 356 102 356 96 340 C86 308 82 250 92 216 Z" },
    ],
  },
  Back: {
    labels: ["Left", "Right"],
    silF: "M56 46 C76 30 144 30 164 46 C176 58 172 78 160 88 C150 96 148 110 150 130 C152 160 150 200 146 240 C144 270 148 300 138 330 C130 350 90 350 82 330 C72 300 76 270 74 240 C70 200 68 160 70 130 C72 110 70 96 60 88 C48 78 44 58 56 46 Z",
    silB: "M56 46 C76 30 144 30 164 46 C176 58 172 78 160 88 C150 96 148 110 150 130 C152 160 150 200 146 240 C144 270 148 300 138 330 C130 350 90 350 82 330 C72 300 76 270 74 240 C70 200 68 160 70 130 C72 110 70 96 60 88 C48 78 44 58 56 46 Z",
    muscles: [
      { key: "Trapezius", view: "both", hot: { x: 110, y: 70, rx: 32, ry: 20 },
        F: "M78 52 C100 40 120 40 142 52 C150 66 140 84 116 90 C104 92 116 92 104 92 C92 92 92 92 80 90 C60 84 70 66 78 52 Z",
        B: "M78 52 C100 40 120 40 142 52 C150 66 140 84 116 90 C104 92 116 92 104 92 C92 92 92 92 80 90 C60 84 70 66 78 52 Z" },
      { key: "Rhomboid", view: "both", hot: { x: 110, y: 108, rx: 24, ry: 16 },
        F: "M86 94 C100 88 120 88 134 94 C138 108 128 122 110 124 C92 122 82 108 86 94 Z",
        B: "M86 94 C100 88 120 88 134 94 C138 108 128 122 110 124 C92 122 82 108 86 94 Z" },
      { key: "Latissimus", view: "both", hot: { x: 110, y: 158, rx: 38, ry: 38 },
        F: "M72 126 C96 118 124 118 148 126 C152 156 142 186 118 196 C96 202 76 190 68 162 C64 146 68 132 72 126 Z",
        B: "M72 126 C96 118 124 118 148 126 C152 156 142 186 118 196 C96 202 76 190 68 162 C64 146 68 132 72 126 Z" },
      { key: "Erector", view: "both", hot: { x: 110, y: 262, rx: 18, ry: 64 },
        F: "M92 198 C104 194 116 194 128 198 C134 228 130 294 122 326 C118 342 102 342 98 326 C90 294 86 228 92 198 Z",
        B: "M92 198 C104 194 116 194 128 198 C134 228 130 294 122 326 C118 342 102 342 98 326 C90 294 86 228 92 198 Z" },
    ],
  },
};
const AREA_ORDER = ["Arm", "Shoulder", "Leg", "Back"];

function asym(key) {
  let s = 0;
  for (let i = 0; i < key.length; i++) s += key.charCodeAt(i);
  return (((s % 11) - 5) / 5) * 0.05;
}
function statusFor(v, streak) {
  if (streak >= 10 && v > 0.72) return "Fatigue";
  if (v >= 0.9) return "Alert";
  if (v >= 0.68) return "Elevated";
  if (v < 0.24) return "Resting";
  return "Normal";
}

/* offscreen field buffers */
const FW = 110, FH = 180;

export default function JaksonMuscleMap() {
  const [areaKey, setAreaKey] = useState("Arm");
  const [selected, setSelected] = useState("Biceps");
  const [live, setLive] = useState(true);
  const [display, setDisplay] = useState({});

  // live refs (avoid re-render thrash from 60fps loop)
  const cur = useRef({});
  const tgt = useRef({});
  const hist = useRef({});
  const streak = useRef({});
  const areaRef = useRef(areaKey);
  const selRef = useRef(selected);
  const liveRef = useRef(live);
  const built = useRef({ pathsF: {}, pathsB: {}, silF: null, silB: null });
  const matF = useRef(null), matB = useRef(null);
  const frontCv = useRef(null), backCv = useRef(null);
  const iCanvas = useRef(null), oCanvas = useRef(null), oImg = useRef(null);
  const heatCv = useRef(null);
  const fieldBuf = useRef(new Float32Array(FW * FH));

  areaRef.current = areaKey; selRef.current = selected; liveRef.current = live;

  // build Path2D + reseed on area change
  useEffect(() => {
    const a = AREAS[areaKey];
    const pf = {}, pb = {};
    a.muscles.forEach((m) => {
      if (m.F) pf[m.key] = new Path2D(m.F);
      if (m.B) pb[m.key] = new Path2D(m.B);
    });
    built.current = { pathsF: pf, pathsB: pb, silF: new Path2D(a.silF), silB: new Path2D(a.silB) };

    const seed = {};
    a.muscles.forEach((m) => { seed[m.key] = 0.28 + Math.random() * 0.28; streak.current[m.key] = 0; hist.current[m.key] = []; });
    // one clearly warm muscle so the warm end of the scale is visible
    seed[a.muscles[Math.floor(Math.random() * a.muscles.length)].key] = 0.82;
    cur.current = { ...seed };
    tgt.current = { ...seed };
    setSelected(a.muscles[0].key);
    setDisplay({ ...seed });
  }, [areaKey]);

  // offscreen buffers once
  useEffect(() => {
    const mk = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
    iCanvas.current = mk(FW, FH);
    oCanvas.current = mk(FW, FH);
    oImg.current = oCanvas.current.getContext("2d").createImageData(FW, FH);
    heatCv.current = mk(440, 720);
  }, []);

  /* build the continuous heat field for one side, returns oCanvas */
  const buildHeat = useCallback((area, side) => {
    // Each muscle glows within its OWN anatomical path: hot in the belly,
    // cooler at the edges. Value drives color, so cool muscles stay blue.
    const ss = 2;
    const hc = heatCv.current;
    const hx = hc.getContext("2d");
    hx.setTransform(ss, 0, 0, ss, 0, 0);
    hx.clearRect(0, 0, 220, 360);
    hx.fillStyle = brand(0.12);
    hx.fillRect(0, 0, 220, 360);
    const key = side === 0 ? "front" : "back";
    const bias = side === 0 ? -1 : 1;
    const paths = side === 0 ? built.current.pathsF : built.current.pathsB;
    area.muscles.forEach((m) => {
      if (!(m.view === "both" || m.view === key)) return;
      const p = paths[m.key];
      if (!p) return;
      let v = (cur.current[m.key] ?? 0.3) + bias * asym(m.key);
      v = Math.max(0, Math.min(1, v));
      const h = m.hot;
      const r = Math.max(h.rx, h.ry) * 1.3;
      hx.save();
      hx.clip(p);
      const g = hx.createRadialGradient(h.x, h.y - h.ry * 0.12, r * 0.04, h.x, h.y, r);
      g.addColorStop(0, brand(Math.min(1, v)));
      g.addColorStop(0.55, brand(Math.max(0.12, v * 0.72)));
      g.addColorStop(1, brand(Math.max(0.12, v * 0.42)));
      hx.fillStyle = g;
      hx.fillRect(0, 0, 220, 360);
      hx.restore();
    });
    return hc;
  }, []);

  const drawPanel = useCallback((canvas, side) => {
    if (!canvas || !built.current.silF) return;
    const area = AREAS[areaRef.current];
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    if (canvas.width !== (cw * dpr | 0) || canvas.height !== (ch * dpr | 0)) {
      canvas.width = cw * dpr; canvas.height = ch * dpr;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const scale = Math.min(cw / 220, ch / 360) * 0.92;
    const ox = (cw - 220 * scale) / 2, oy = (ch - 360 * scale) / 2;
    const m = new DOMMatrix().translateSelf(ox * dpr, oy * dpr).scaleSelf(scale * dpr);
    (side === 0 ? matF : matB).current = { m, dpr };
    ctx.setTransform(m);

    const sil = side === 0 ? built.current.silF : built.current.silB;
    const paths = side === 0 ? built.current.pathsF : built.current.pathsB;
    const key = side === 0 ? "front" : "back";

    const muscles = area.muscles;
    const heat = buildHeat(area, side);

    ctx.save();
    ctx.clip(sil);

    // cool base + softly-blended muscle heat (gradation crosses the seams)
    ctx.fillStyle = brand(0.12);
    ctx.fillRect(0, 0, 220, 360);
    ctx.imageSmoothingEnabled = true;
    try { ctx.filter = "blur(3px)"; } catch (e) {}
    ctx.drawImage(heat, 0, 0, heat.width, heat.height, 0, 0, 220, 360);
    try { ctx.filter = "none"; } catch (e) {}

    // volume: darken toward the limb edges
    const g = ctx.createRadialGradient(110, 175, 24, 110, 185, 170);
    g.addColorStop(0, "rgba(0,0,10,0)");
    g.addColorStop(1, "rgba(2,4,16,0.5)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 220, 360);

    // embossed muscle-separation grooves (dark shadow + light ridge)
    muscles.forEach((mus) => {
      const p = paths[mus.key];
      if (!p || !(mus.view === "both" || mus.view === key)) return;
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = "rgba(5,9,24,0.6)";
      ctx.stroke(p);
      ctx.lineWidth = 1.1;
      ctx.strokeStyle = "rgba(228,240,255,0.45)";
      ctx.stroke(p);
    });

    // selection ring on the selected muscle's actual shape
    const selMus = muscles.find((x) => x.key === selRef.current);
    const sp = paths[selRef.current];
    if (sp && selMus && (selMus.view === "both" || selMus.view === key)) {
      ctx.setLineDash([5, 3]);
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#FFFFFF";
      ctx.stroke(sp);
      ctx.setLineDash([]);
    }
    ctx.restore();

    // glowing rim light on the body contour
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = "rgba(180,220,255,0.7)";
    ctx.stroke(sil);
  }, [buildHeat]);

  // animation loop
  useEffect(() => {
    let raf;
    const loop = () => {
      const a = AREAS[areaRef.current];
      // ease current toward target
      a.muscles.forEach((mm) => {
        const c0 = cur.current[mm.key] ?? 0.4;
        const t0 = tgt.current[mm.key] ?? 0.4;
        cur.current[mm.key] = c0 + (t0 - c0) * 0.07;
      });
      drawPanel(frontCv.current, 0);
      drawPanel(backCv.current, 1);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [drawPanel]);

  // target random-walk  <-- swap body for EIT stream
  useEffect(() => {
    const id = setInterval(() => {
      if (!liveRef.current) return;
      const a = AREAS[areaRef.current];
      a.muscles.forEach((m) => {
        const t = tgt.current[m.key] ?? 0.45;
        const nv = Math.max(0.1, Math.min(0.94, t + (Math.random() - 0.5) * 0.34 + (0.4 - t) * 0.16));
        tgt.current[m.key] = nv;
      });
    }, 1500);
    return () => clearInterval(id);
  }, []);

  // throttled state sync for summary / dots / sparkline
  useEffect(() => {
    const id = setInterval(() => {
      const a = AREAS[areaRef.current];
      const snap = {};
      a.muscles.forEach((m) => {
        const v = cur.current[m.key] ?? 0.4;
        snap[m.key] = v;
        streak.current[m.key] = v > 0.68 ? (streak.current[m.key] || 0) + 1 : 0;
        const hh = hist.current[m.key] || [];
        hh.push(v);
        if (hh.length > 40) hh.shift();
        hist.current[m.key] = hh;
      });
      setDisplay(snap);
    }, 240);
    return () => clearInterval(id);
  }, []);

  const clickCanvas = (side) => (e) => {
    const canvas = side === 0 ? frontCv.current : backCv.current;
    const mm = (side === 0 ? matF : matB).current;
    if (!canvas || !mm) return;
    const rect = canvas.getBoundingClientRect();
    const px = (e.clientX - rect.left) * mm.dpr;
    const py = (e.clientY - rect.top) * mm.dpr;
    const ctx = canvas.getContext("2d");
    const paths = side === 0 ? built.current.pathsF : built.current.pathsB;
    const key = side === 0 ? "front" : "back";
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (const mus of AREAS[areaRef.current].muscles) {
      const p = paths[mus.key];
      if (!p || !(mus.view === "both" || mus.view === key)) continue;
      const tp = new Path2D();
      tp.addPath(p, mm.m);
      if (ctx.isPointInPath(tp, px, py)) { setSelected(mus.key); return; }
    }
  };

  const area = AREAS[areaKey];
  const selVal = display[selected] ?? 0.3;
  const selStatus = statusFor(selVal, streak.current[selected] || 0);
  const st = STATUS[selStatus];
  const selHist = hist.current[selected] || [];

  let worst = { key: "", v: -1, s: "Normal" };
  area.muscles.forEach((m) => {
    const v = display[m.key] ?? 0;
    if (v > worst.v) worst = { key: m.key, v, s: statusFor(v, streak.current[m.key] || 0) };
  });

  const legendStops = [];
  for (let i = 0; i <= 12; i++) legendStops.push(brand(1 - i / 12));

  return (
    <div className="w-full min-h-screen flex items-center justify-center p-3"
      style={{ background: `radial-gradient(1200px 700px at 50% -10%, #0E1740 0%, ${C.app} 60%)` }}>
      <div className="w-full max-w-4xl flex flex-col">

       {/* top bar: LOGO SLOT + module tag */}
      <div className="flex items-center justify-between mb-3 gap-3 shrink-0">
        <div className="flex items-center gap-3">
          {/* 1. ExoEIT Logo Badge */}
          <div className="rounded-xl flex items-center justify-center relative group overflow-hidden"
            style={{ 
              background: '#ffffff', 
              border: `2.5px solid ${C.panelEdge}`,
              boxShadow: '0 0 15px rgba(56, 189, 248, 0.15)',
              height: '46px',
              width: '110px'
            }}>
            <div className="absolute inset-0 rounded-xl opacity-30 blur-sm pointer-events-none"
              style={{ background: 'linear-gradient(90deg, #3b82f6, #ef4444)', margin: '-2.5px', zIndex: -1 }} />
            <img src={exoLogo} alt="ExoEIT" style={{ height: "100%", width: "auto", objectFit: "contain", transform: "scale(1.25)" }} />
          </div>

          {/* 2. Sampoerna University Badge */}
          <div className="rounded-xl flex items-center justify-center relative overflow-hidden"
            style={{ 
              background: '#ffffff', 
              border: `1.5px solid ${C.panelEdge}`,
              boxShadow: '0 0 10px rgba(56, 189, 248, 0.05)',
              height: '46px',
              width: '130px'
            }}>
            <img src={suLogo} alt="Sampoerna University" style={{ height: "100%", width: "auto", objectFit: "contain", transform: "scale(1)" }} />
          </div>

          {/* 3. DKI Jakarta Badge */}
          <div className="rounded-xl flex items-center justify-center relative overflow-hidden"
            style={{ 
              background: '#ffffff', 
              border: `1.5px solid ${C.panelEdge}`,
              boxShadow: '0 0 10px rgba(56, 189, 248, 0.05)',
              height: '46px',
              width: '60px'
            }}>
            <img src={dkiLogo} alt="DKI Jakarta" style={{ height: "100%", width: "auto", objectFit: "contain", transform: "scale(1.9)" }} />
          </div>
        </div>
        
        <div className="px-4 py-2 rounded-xl text-xs font-bold tracking-widest flex items-center"
          style={{ 
            background: C.panel, 
            border: `1px solid ${C.panelEdge}`, 
            color: C.text,
            boxShadow: '0 0 10px rgba(239, 68, 68, 0.05)',
            height: '46px'
          }}>
          JAKSON · MUSCLE MAP
        </div>
      </div>

        <div className="rounded-2xl overflow-hidden" style={{ background: C.panel, border: `1px solid ${C.panelEdge}` }}>
          {/* brand accent bar (blue -> red) */}
          <div className="shrink-0" style={{ height: 4, background: `linear-gradient(90deg, ${NAVY}, ${NAVY_HI} 40%, #7A3E8C 60%, ${RED})` }} />

          <div className="p-4">
            {/* header */}
            <div className="flex items-start justify-between mb-3 gap-3 shrink-0">
              <div>
                <div className="text-lg font-semibold" style={{ color: C.text }}>
                  Muscle Map <span style={{ color: C.muted }} className="text-sm font-normal">(Real-time)</span>
                </div>
                <div className="flex items-center gap-2 mt-1">
                  <span className="inline-block w-2 h-2 rounded-full"
                    style={{ background: live ? STATUS.Normal.dot : C.faint, boxShadow: live ? `0 0 8px ${STATUS.Normal.dot}` : "none" }} />
                  <span className="text-xs" style={{ color: C.muted }}>EIT stream · {live ? "receiving" : "paused"}</span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={() => setLive((l) => !l)} className="text-xs px-3 py-2 rounded-lg font-medium"
                  style={{ background: C.card, border: `1px solid ${C.cardEdge}`, color: C.text }}>
                  {live ? "Pause" : "Resume"}
                </button>
                <div className="flex flex-col items-end">
                  <span className="text-[10px] mb-1" style={{ color: C.muted }}>Select Body Area</span>
                  <select value={areaKey} onChange={(e) => setAreaKey(e.target.value)}
                    className="text-sm px-3 py-2 rounded-lg outline-none"
                    style={{ background: C.card, border: `1px solid ${C.cardEdge}`, color: C.text }}>
                    {AREA_ORDER.map((k) => <option key={k} value={k}>{k}</option>)}
                  </select>
                </div>
              </div>
            </div>

            {/* canvases + legend */}
            <div className="flex gap-3 p-3 rounded-xl mb-3 shrink-0" style={{ background: C.card, border: `1px solid ${C.cardEdge}`, height: "min(38vh, 290px)" }}>
              <div className="flex gap-3 flex-1 min-h-0">
                {[0, 1].map((side) => (
                  <div key={side} className="relative flex-1 rounded-xl overflow-hidden"
                    style={{ background: "#080D24", border: `1px solid ${C.cardEdge}` }}>
                    <canvas ref={side === 0 ? frontCv : backCv} onClick={clickCanvas(side)}
                      className="absolute inset-0 w-full h-full block cursor-pointer" />
                    <span className="absolute bottom-2 left-0 right-0 text-center text-xs font-medium tracking-wide"
                      style={{ color: C.text, textShadow: "0 1px 3px #000" }}>{area.labels[side]}</span>
                  </div>
                ))}
              </div>

              {/* legend uses the brand colormap */}
              <div className="flex flex-col items-center select-none px-1">
                <div className="text-xs font-medium mb-3 text-center leading-tight" style={{ color: C.text }}>
                  Muscle<br />Conductivity
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex flex-col justify-between h-40 py-0.5">
                    <span className="text-[10px]" style={{ color: RED_HI }}>High</span>
                    <span className="text-[10px]" style={{ color: NAVY_HI }}>Low</span>
                  </div>
                  <div className="w-4 h-40 rounded-full" style={{ background: `linear-gradient(to bottom, ${legendStops.join(",")})` }} />
                </div>
              </div>
            </div>

            {/* muscles + summary */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 shrink-0">
              <div className="md:col-span-2 rounded-xl p-4" style={{ background: C.card, border: `1px solid ${C.cardEdge}` }}>
                <div className="text-xs font-medium mb-3" style={{ color: C.muted }}>Monitored Muscles</div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {area.muscles.map((m) => {
                    const v = display[m.key] ?? 0.3;
                    const active = selected === m.key;
                    return (
                      <button key={m.key} onClick={() => setSelected(m.key)}
                        className="rounded-lg px-3 py-2 text-sm font-medium text-left"
                        style={{
                          background: active ? "linear-gradient(90deg, rgba(37,48,160,0.35), rgba(214,42,36,0.28))" : C.panel,
                          border: `1px solid ${active ? NAVY_HI : C.cardEdge}`,
                          color: active ? "#EAECFF" : C.text,
                        }}>
                        <div className="flex items-center justify-between">
                          <span className="truncate">{m.key}</span>
                          <span className="w-2.5 h-2.5 rounded-full shrink-0 ml-1" style={{ background: brand(v), boxShadow: `0 0 6px ${brand(v)}` }} />
                        </div>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-4 flex items-center gap-2 text-xs px-3 py-2 rounded-lg flex-wrap"
                  style={{ background: C.panel, border: `1px solid ${C.cardEdge}`, color: C.muted }}>
                  <span className="w-2 h-2 rounded-full" style={{ background: STATUS[worst.s].dot }} />
                  Highest load:&nbsp;<span style={{ color: C.text }}>{worst.key}</span>
                  &nbsp;·&nbsp;<span style={{ color: STATUS[worst.s].fg }}>{worst.s}</span>
                  &nbsp;({(worst.v * 100).toFixed(0)}%)
                </div>
              </div>

              <div className="rounded-xl p-4 flex flex-col" style={{ background: C.card, border: `1px solid ${C.cardEdge}` }}>
                <div className="text-xs font-medium mb-3" style={{ color: C.muted }}>Summary</div>
                <div className="flex items-center gap-3 mb-3">
                  <div className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0"
                    style={{ background: brand(selVal), boxShadow: `0 0 14px ${brand(selVal)}` }}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#06101f" strokeWidth="2.2">
                      <path d="M4 7c3 0 4 4 8 4s5-4 8-4M4 17c3 0 4-4 8-4s5 4 8 4" strokeLinecap="round" />
                    </svg>
                  </div>
                  <div className="min-w-0">
                    <div className="text-base font-semibold truncate" style={{ color: C.text }}>{selected}</div>
                    <div className="text-[11px]" style={{ color: C.muted }}>{areaKey} group</div>
                  </div>
                </div>
                <div className="flex items-baseline gap-2 mb-1">
                  <span className="text-3xl font-bold font-mono" style={{ color: C.text }}>{(selVal * 100).toFixed(0)}</span>
                  <span className="text-sm" style={{ color: C.muted }}>% conductivity</span>
                </div>
                <div className="text-[11px] font-mono mb-3" style={{ color: C.faint }}>≈ {(0.4 + selVal * 1.6).toFixed(2)} mS·cm⁻¹</div>
                <svg width="180" height="40" className="w-full">
                  {selHist.length > 1 && (
                    <polyline fill="none" stroke={brand(selVal)} strokeWidth="1.8" strokeLinejoin="round"
                      points={selHist.map((v, i) => `${(i / (selHist.length - 1)) * 180},${40 - v * 36 - 2}`).join(" ")} />
                  )}
                </svg>
                <div className="mt-3 flex items-center justify-between">
                  <span className="text-xs" style={{ color: C.muted }}>Status</span>
                  <span className="text-xs font-semibold px-2.5 py-1 rounded-md flex items-center gap-1.5" style={{ background: st.bg, color: st.fg }}>
                    <span className="w-1.5 h-1.5 rounded-full" style={{ background: st.dot }} />{selStatus}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between mt-2 shrink-0">
          <span className="text-[11px]" style={{ color: C.faint }}>ExoEIT · JAKSON Occupational Safety Ecosystem</span>
          <span className="text-[11px]" style={{ color: C.faint }}>Prototype · simulated EIT field</span>
        </div>
      </div>
    </div>
  );
}
