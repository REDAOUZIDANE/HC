import * as THREE from "three";
import { FLOOR_HALF, PITCH, WALK_IN, WALK_OUT } from "./layout";

function canvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function finish(tex, { repeat, srgb = true, aniso = 8 } = {}) {
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  if (repeat) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat[0], repeat[1]);
  }
  tex.anisotropy = aniso;
  tex.needsUpdate = true;
  return tex;
}

// Polished industrial concrete: value noise + aggregate speckles + soft stains.
export function concreteTexture(repeat = [30, 12]) {
  const S = 512;
  const c = canvas(S, S);
  const g = c.getContext("2d");
  g.fillStyle = "#8b8f94";
  g.fillRect(0, 0, S, S);
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < 70; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = 30 + rnd() * 120;
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    const dark = rnd() > 0.5;
    grd.addColorStop(0, dark ? "rgba(60,62,66,0.10)" : "rgba(200,203,207,0.10)");
    grd.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grd;
    for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) {
      g.save();
      g.translate(dx, dy);
      g.fillRect(x - r, y - r, 2 * r, 2 * r);
      g.restore();
    }
  }
  const img = g.getImageData(0, 0, S, S);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() - 0.5) * 18;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  for (let i = 0; i < 1800; i++) {
    g.fillStyle = rnd() > 0.5 ? "rgba(40,40,40,0.25)" : "rgba(235,235,235,0.22)";
    const r = rnd() * 1.6;
    g.beginPath();
    g.arc(rnd() * S, rnd() * S, r, 0, Math.PI * 2);
    g.fill();
  }
  // expansion joints
  g.strokeStyle = "rgba(30,30,30,0.35)";
  g.lineWidth = 2;
  g.strokeRect(1, 1, S - 2, S - 2);
  return finish(new THREE.CanvasTexture(c), { repeat });
}

// Brushed metal for the slats of the moving floor.
export function slatTexture() {
  const c = canvas(64, 256);
  const g = c.getContext("2d");
  g.fillStyle = "#6e737a";
  g.fillRect(0, 0, 64, 256);
  for (let i = 0; i < 260; i++) {
    g.fillStyle = `rgba(${Math.random() > 0.5 ? "255,255,255" : "0,0,0"},${Math.random() * 0.08})`;
    g.fillRect(Math.random() * 64, 0, 1, 256);
  }
  g.fillStyle = "rgba(0,0,0,0.35)";
  for (let y = 8; y < 256; y += 16) g.fillRect(8, y, 48, 2); // anti-slip ribs
  return finish(new THREE.CanvasTexture(c));
}

// Floor markings of one line: walkways, pitch boundaries, drift zones, pitch numbers, zones.
export function floorMarkings(geo, zonesByPitch, driftRatio = 0.1, analytic = true) {
  const margin = 3;
  const x0 = geo.xStart - margin;
  const widthM = geo.length + 2 * margin;
  const depthM = 2 * (WALK_OUT + 0.9);
  const scale = Math.min(48, 8192 / widthM);
  const W = Math.round(widthM * scale);
  const H = Math.round(depthM * scale);
  const c = canvas(W, H);
  const g = c.getContext("2d");
  const px = (x) => (x - x0) * scale;
  const pz = (z) => (z + depthM / 2) * scale;
  const xs = geo.xStart;
  const xe = geo.xEnd;

  // walkways (green working areas) with yellow borders
  for (const sgn of [-1, 1]) {
    const za = sgn * WALK_IN;
    const zb = sgn * WALK_OUT;
    const top = Math.min(pz(za), pz(zb));
    const h = Math.abs(pz(zb) - pz(za));
    g.fillStyle = "#f2c230";
    const lw = 0.09 * scale;
    g.fillRect(px(xs), pz(za) - lw / 2, px(xe) - px(xs), lw);
    g.fillRect(px(xs), pz(zb) - lw / 2, px(xe) - px(xs), lw);
  }
  // moving floor border (hazard stripes)
  for (const sgn of [-1, 1]) {
    const z = sgn * (FLOOR_HALF + 0.03);
    const y = pz(z) - 0.06 * scale;
    const h = 0.12 * scale;
    g.save();
    g.beginPath();
    g.rect(px(xs), y, px(xe) - px(xs), h);
    g.clip();
    g.fillStyle = "#f2c230";
    g.fillRect(px(xs), y, px(xe) - px(xs), h);
    g.fillStyle = "#1b1b1b";
    for (let x = px(xs); x < px(xe); x += 0.3 * scale) {
      g.beginPath();
      g.moveTo(x, y + h);
      g.lineTo(x + 0.15 * scale, y);
      g.lineTo(x + 0.3 * scale, y);
      g.lineTo(x + 0.15 * scale, y + h);
      g.fill();
    }
    g.restore();
  }
  // pitch boundaries, drift zones and numbers
  const drift = driftRatio * PITCH;
  for (let p = geo.p0; p <= geo.p1 + 1; p++) {
    const xb = geo.X(p - 0.5);
    for (const sgn of [-1, 1]) {
      const za = pz(sgn * WALK_IN);
      const zb = pz(sgn * WALK_OUT);
      const top = Math.min(za, zb);
      const h = Math.abs(zb - za);
      g.fillStyle = "rgba(255,255,255,0.85)";
      g.fillRect(px(xb) - 0.04 * scale, top, 0.08 * scale, h);
      if (analytic && p > geo.p0 && p <= geo.p1) {
        // drift zone (zone de glissement) right after the boundary
        g.save();
        g.beginPath();
        g.rect(px(xb), top, drift * scale, h);
        g.clip();
        g.fillStyle = "rgba(242, 194, 48, 0.55)";
        g.fillRect(px(xb), top, drift * scale, h);
        g.strokeStyle = "rgba(20,20,20,0.55)";
        g.lineWidth = 0.05 * scale;
        for (let k = -h; k < drift * scale + h; k += 0.22 * scale) {
          g.beginPath();
          g.moveTo(px(xb) + k, top);
          g.lineTo(px(xb) + k + h, top + h);
          g.stroke();
        }
        g.restore();
      }
    }
    if (p <= geo.p1) {
      const xc = geo.X(p);
      g.fillStyle = "rgba(255,255,255,0.92)";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = `700 ${Math.round(0.95 * scale)}px Segoe UI, Arial, sans-serif`;
      const zone = zonesByPitch[p] || "";
      g.fillText(`${zone}${String(p).padStart(2, "0")}`, px(xc), pz((WALK_IN + WALK_OUT) / 2));
      g.fillText(`${zone}${String(p).padStart(2, "0")}`, px(xc), pz(-(WALK_IN + WALK_OUT) / 2));
    }
  }
  // flow arrows on the moving floor edges
  g.fillStyle = "rgba(255,255,255,0.55)";
  for (let x = xs + PITCH / 2; analytic && x < xe; x += PITCH) {
    for (const sgn of [-1, 1]) {
      const z = sgn * (WALK_OUT + 0.45);
      g.beginPath();
      g.moveTo(px(x + 0.6), pz(z));
      g.lineTo(px(x - 0.2), pz(z) - 0.28 * scale);
      g.lineTo(px(x - 0.2), pz(z) + 0.28 * scale);
      g.fill();
    }
  }
  const tex = finish(new THREE.CanvasTexture(c), { aniso: 16 });
  return { texture: tex, width: widthM, depth: depthM, centerX: x0 + widthM / 2 };
}

const STATUS_HEX = { ok: "#0aac23", warn: "#fbb315", over: "#dc3c3d", off: "#8a929c", closed: "#8a929c" };

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

const fmt = (v, d = 1) => (v === null || v === undefined ? "—" : new Intl.NumberFormat("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }).format(v));

// Atlas with one sign per station: code, label, TTM and saturation, status band, criticality tags.
export function signAtlas(signs) {
  const CW = 320;
  const CH = 160;
  const cols = 8;
  const rows = Math.max(1, Math.ceil(signs.length / cols));
  const c = canvas(CW * cols, CH * rows);
  const g = c.getContext("2d");
  const rects = [];
  signs.forEach((s, i) => {
    const cx = (i % cols) * CW;
    const cy = Math.floor(i / cols) * CH;
    const pad = 6;
    roundRect(g, cx + pad, cy + pad, CW - 2 * pad, CH - 2 * pad, 14);
    g.fillStyle = s.active ? "#0e1a2b" : "#2a2f36";
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = "rgba(255,255,255,0.18)";
    g.stroke();
    g.save();
    roundRect(g, cx + pad, cy + pad, CW - 2 * pad, CH - 2 * pad, 14);
    g.clip();
    g.fillStyle = STATUS_HEX[s.status] || STATUS_HEX.off;
    g.fillRect(cx + pad, cy + pad, CW - 2 * pad, 16);
    g.restore();
    g.fillStyle = "#ffffff";
    g.textBaseline = "alphabetic";
    g.textAlign = "left";
    g.font = "800 50px Consolas, 'Cascadia Code', monospace";
    g.fillText(s.short, cx + 20, cy + 74);
    const codeW = g.measureText(s.short).width;
    if (s.k > 1) {
      g.font = "800 30px Segoe UI, Arial";
      g.fillStyle = "#ffd166";
      g.fillText(`×${s.k}`, cx + 30 + codeW, cy + 72);
    }
    const tags = (s.criticite || "").split(/[+,/ ]+/).filter(Boolean);
    g.textAlign = "right";
    let tx = cx + CW - 18;
    g.font = "700 18px Segoe UI, Arial";
    tags.forEach((t) => {
      const w = g.measureText(t).width + 14;
      roundRect(g, tx - w, cy + 34, w, 26, 6);
      g.fillStyle = t === "SACN" ? "#b42324" : "#1b64be";
      g.fill();
      g.fillStyle = "#fff";
      g.fillText(t, tx - 7, cy + 53);
      tx -= w + 6;
    });
    g.textAlign = "left";
    g.fillStyle = "rgba(255,255,255,0.78)";
    g.font = "500 19px Segoe UI, Arial";
    let label = s.label || "";
    while (label.length > 4 && g.measureText(label).width > CW - 40) label = `${label.slice(0, -2)}`;
    if (label !== (s.label || "")) label = `${label.trim()}…`;
    g.fillText(label, cx + 20, cy + 104);
    g.font = "700 24px Segoe UI, Arial";
    g.fillStyle = "#ffffff";
    g.fillText(s.active ? `${fmt(s.ttm / Math.max(1, s.k), 1)} s` : "Hors effectif", cx + 20, cy + 140);
    if (s.active && s.saturation !== null && s.saturation !== undefined) {
      g.textAlign = "right";
      g.fillStyle = STATUS_HEX[s.status] || "#fff";
      g.fillText(`${fmt(s.saturation * 100, 0)} %`, cx + CW - 20, cy + 140);
    }
    rects.push({ u0: cx / c.width, u1: (cx + CW) / c.width, v0: 1 - (cy + CH) / c.height, v1: 1 - cy / c.height });
  });
  const tex = finish(new THREE.CanvasTexture(c), { aniso: 8 });
  return { texture: tex, rects };
}

// Merged two-sided quads (one per sign) sharing the atlas: a single draw call per line.
export function signGeometry(items, rects, w = 1.7, h = 0.85) {
  const pos = [];
  const uv = [];
  const nor = [];
  const idx = [];
  items.forEach((it, i) => {
    const r = rects[i];
    for (const side of [1, -1]) {
      const base = pos.length / 3;
      const dz = side * 0.012;
      // corners: bl, br, tr, tl (as seen from the facing side)
      const xs = side === 1 ? [-w / 2, w / 2, w / 2, -w / 2] : [w / 2, -w / 2, -w / 2, w / 2];
      const ys = [-h / 2, -h / 2, h / 2, h / 2];
      for (let k = 0; k < 4; k++) {
        pos.push(it.x + xs[k], it.y + ys[k], it.z + dz);
        nor.push(0, 0, side);
      }
      uv.push(r.u0, r.v0, r.u1, r.v0, r.u1, r.v1, r.u0, r.v1);
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

// Zone banner texture ("ZONE B — pas 5 à 8").
export function bannerTexture(title, sub, color = "#257de0") {
  const c = canvas(1024, 256);
  const g = c.getContext("2d");
  roundRect(g, 8, 8, 1008, 240, 26);
  g.fillStyle = "#0e1a2b";
  g.fill();
  g.fillStyle = color;
  g.fillRect(8, 8, 30, 240);
  g.fillStyle = "#ffffff";
  g.font = "800 120px Segoe UI, Arial";
  g.textBaseline = "middle";
  g.fillText(title, 70, 112);
  g.font = "500 44px Segoe UI, Arial";
  g.fillStyle = "rgba(255,255,255,0.75)";
  g.fillText(sub, 74, 205);
  return finish(new THREE.CanvasTexture(c));
}

// ---------------------------------------------------------------- realistic line surfaces (photos KE4)
function rng(seed) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

// Plywood skillet panel (moving floor): light wood, faint grain, scuffs, black bolt heads.
export function plywoodTexture() {
  const W = 512;
  const H = 1024; // u along the line (panel length), v across the floor
  const c = canvas(W, H);
  const g = c.getContext("2d");
  const r = rng(11);
  g.fillStyle = "#d6bf9b";
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 140; i++) {
    // grain streaks along the panel
    g.strokeStyle = `rgba(${r() > 0.5 ? "150,112,70" : "236,214,178"},${0.08 + r() * 0.1})`;
    g.lineWidth = 1 + r() * 3;
    const x = r() * W;
    g.beginPath();
    g.moveTo(x, 0);
    for (let y = 0; y <= H; y += 64) g.lineTo(x + Math.sin(y * 0.01 + i) * 6 + (r() - 0.5) * 4, y);
    g.stroke();
  }
  for (let i = 0; i < 90; i++) {
    // dirt and scuff marks
    const x = r() * W;
    const y = r() * H;
    const rad = 6 + r() * 40;
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, `rgba(90,70,50,${0.05 + r() * 0.1})`);
    grd.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grd;
    g.fillRect(x - rad, y - rad, 2 * rad, 2 * rad);
  }
  g.strokeStyle = "rgba(60,50,40,0.18)";
  for (let i = 0; i < 50; i++) {
    g.lineWidth = 0.6 + r();
    const x = r() * W;
    const y = r() * H;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + (r() - 0.5) * 120, y + (r() - 0.5) * 30);
    g.stroke();
  }
  // bolt heads (black dots) on a loose grid + random fixing holes
  for (let y = 40; y < H; y += 120) {
    for (const x of [26, W / 2, W - 26]) {
      g.fillStyle = "#121212";
      g.beginPath();
      g.arc(x + (r() - 0.5) * 6, y + (r() - 0.5) * 6, 7, 0, Math.PI * 2);
      g.fill();
    }
  }
  for (let i = 0; i < 26; i++) {
    g.fillStyle = "rgba(15,15,15,0.85)";
    g.beginPath();
    g.arc(r() * W, r() * H, 4 + r() * 6, 0, Math.PI * 2);
    g.fill();
  }
  // panel edges
  g.fillStyle = "rgba(70,55,40,0.55)";
  g.fillRect(0, 0, 4, H);
  g.fillRect(W - 4, 0, 4, H);
  return finish(new THREE.CanvasTexture(c), { aniso: 8 });
}

// Diamond plate (tôle larmée) for the walkways beside the line.
export function diamondPlateTexture(repeat = [40, 2]) {
  const S = 256;
  const c = canvas(S, S);
  const g = c.getContext("2d");
  g.fillStyle = "#43474c";
  g.fillRect(0, 0, S, S);
  const r = rng(5);
  const img = g.getImageData(0, 0, S, S);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (r() - 0.5) * 14;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  const step = 32;
  for (let y = 0; y < S; y += step) {
    for (let x = 0; x < S; x += step) {
      for (const [dx, dy, ang] of [
        [8, 8, Math.PI / 4],
        [24, 24, -Math.PI / 4],
      ]) {
        g.save();
        g.translate(x + dx, y + dy);
        g.rotate(ang);
        g.fillStyle = "#5d6268";
        g.beginPath();
        g.ellipse(0, 0, 9, 2.6, 0, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = "rgba(255,255,255,0.18)";
        g.beginPath();
        g.ellipse(-1, -1, 7, 1.1, 0, 0, Math.PI * 2);
        g.fill();
        g.restore();
      }
    }
  }
  return finish(new THREE.CanvasTexture(c), { repeat, aniso: 16 });
}

// Station boards as seen on the line: white panel, thick yellow frame, black station code.
// With `analytic`, a bottom band carries the load / saturation of the simulated situation.
export function stationBoardAtlas(signs, analytic = true) {
  const CW = 320;
  const CH = 200;
  const cols = 8;
  const rows = Math.max(1, Math.ceil(signs.length / cols));
  const c = canvas(CW * cols, CH * rows);
  const g = c.getContext("2d");
  const rects = [];
  signs.forEach((s, i) => {
    const cx = (i % cols) * CW;
    const cy = Math.floor(i / cols) * CH;
    g.fillStyle = "#f2c100";
    g.fillRect(cx + 4, cy + 4, CW - 8, CH - 8);
    g.fillStyle = s.active ? "#fbfbf8" : "#e4e4e0";
    g.fillRect(cx + 20, cy + 20, CW - 40, CH - 40);
    g.fillStyle = "#151515";
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    g.font = "800 50px Arial, Helvetica, sans-serif";
    const code = s.code || s.short;
    let size = 50;
    while (g.measureText(code).width > CW - 56 && size > 26) {
      size -= 2;
      g.font = `800 ${size}px Arial, Helvetica, sans-serif`;
    }
    g.fillText(code, cx + CW / 2, cy + 78);
    // small pictogram row (EPI / station marks)
    const icons = ["#1a7fc1", "#1a7fc1", s.k > 1 ? "#2e9a3a" : "#9aa3ad"];
    icons.forEach((col, k) => {
      g.fillStyle = col;
      g.beginPath();
      g.arc(cx + CW / 2 - 44 + k * 44, cy + 102, 12, 0, Math.PI * 2);
      g.fill();
    });
    g.fillStyle = "#fff";
    g.font = "700 13px Arial";
    g.fillText(s.k > 1 ? `×${s.k}` : "", cx + CW / 2 + 44, cy + 107);
    g.fillStyle = "#444";
    g.font = "600 15px Arial, Helvetica, sans-serif";
    let label = s.label || "";
    while (label.length > 4 && g.measureText(label).width > CW - 60) label = label.slice(0, -2);
    if (label !== (s.label || "")) label = `${label.trim()}…`;
    g.fillText(label, cx + CW / 2, cy + 136);
    if (analytic) {
      const col = STATUS_HEX[s.status] || STATUS_HEX.off;
      g.fillStyle = col;
      g.fillRect(cx + 20, cy + CH - 44, CW - 40, 24);
      g.fillStyle = s.status === "warn" ? "#1b1b1b" : "#fff";
      g.font = "700 16px Arial, Helvetica, sans-serif";
      g.fillText(
        s.active ? `${fmt(s.ttm / Math.max(1, s.k), 1)} s · ${s.saturation !== null && s.saturation !== undefined ? `${fmt(s.saturation * 100, 0)} %` : "—"}` : "Hors effectif",
        cx + CW / 2,
        cy + CH - 26,
      );
    }
    rects.push({ u0: cx / c.width, u1: (cx + CW) / c.width, v0: 1 - (cy + CH) / c.height, v1: 1 - cy / c.height });
  });
  return { texture: finish(new THREE.CanvasTexture(c), { aniso: 8 }), rects };
}
