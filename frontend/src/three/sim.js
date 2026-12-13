// Real-time simulation of a synchronous mixed-model line, used by the 3D view.
// Same cycle model as the Flask engine (engine/simulation.py):
//   - vehicle i enters the first pitch at cycle i and is in pitch p during cycle i + p − p0;
//   - each vehicle gets a family (volume mix or smoothed sequence) and options (DXD, DCX);
//   - every station draws a compatible vehicle type (VT) and a lognormal work time;
//   - an operator who is late follows the vehicle into the next pitch (drift zone D);
//     beyond Tdef + D the conveyor stops for δ = max_s(f_s − Tdef − D).
// Here the cycle is also resolved in continuous time so that the scene can be animated.

export function mulberry32(seed) {
  let a = seed >>> 0 || 1;
  return function rand() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(rng, items, weights) {
  let tot = 0;
  for (const w of weights) tot += w;
  let r = rng() * tot;
  for (let i = 0; i < items.length; i++) {
    r -= weights[i];
    if (r <= 0) return items[i];
  }
  return items[items.length - 1];
}

function gauss(rng) {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function compatible(vt, fam, attrs) {
  if (!vt.fams.includes(fam)) return false;
  for (const [a, val] of Object.entries(vt.req || {})) if (attrs[a] !== undefined && attrs[a] !== val) return false;
  for (const [a, vals] of Object.entries(vt.excl || {})) if (vals.includes(attrs[a])) return false;
  return true;
}

// Body colours of the produced vehicles (weights ~ market mix).
export const PAINTS = [
  { name: "Vert lime", hex: "#b4c42a", w: 26 },
  { name: "Blanc", hex: "#e8eaed", w: 22 },
  { name: "Gris platine", hex: "#7d848d", w: 13 },
  { name: "Noir", hex: "#141518", w: 12 },
  { name: "Argent", hex: "#b4b9c0", w: 10 },
  { name: "Rouge", hex: "#9e141b", w: 7 },
  { name: "Bleu", hex: "#1d4a8a", w: 6 },
  { name: "Orange", hex: "#cf5d1c", w: 4 },
];

export class LineSim {
  constructor(data, opts = {}) {
    this.data = data;
    this.code = data.line;
    this.tdef = data.tdef;
    this.eta = data.eta || 1;
    this.p0 = data.pitch_min;
    this.pMax = data.pitch_max;
    this.span = this.pMax - this.p0 + 1;
    this.fams = Object.keys(data.families || {});
    this.famW = this.fams.map((f) => data.families[f]);
    this.groupOf = {};
    (data.groups || []).forEach((g) => g.families.forEach((f) => (this.groupOf[f] = g.code)));
    this.setOptions(opts);
  }

  setOptions(opts) {
    this.opts = { drift: 0.1 * this.tdef, cv: 0.05, seed: 42, sequencing: "aleatoire", usePeak: false, ...opts };
    const cv = this.opts.cv;
    this.sigma = cv > 0 ? Math.sqrt(Math.log(1 + cv * cv)) : 0;
    this.reset();
  }

  reset() {
    this.rng = mulberry32(this.opts.seed);
    this.paintRng = mulberry32(this.opts.seed * 7919 + 13);
    this.cars = [];
    this.famCount = this.fams.map(() => 0);
    this.time = 0;
    this.cycle = 0;
    this.tau = 0;
    this.delta = 0;
    this.culprit = -1;
    this.stops = 0;
    this.stopTime = 0;
    this.recent = [];
    this.st = this.data.stations.map((s, i) => ({
      ...s,
      index: i,
      lam: 0,
      start: 0,
      w: 0,
      f: 0,
      car: -1,
      prevCar: -1,
      prevW: 0,
      worked: 0,
      busy: 0,
      drifts: 0,
      stopsCaused: 0,
      stopTimeCaused: 0,
      maxLam: 0,
    }));
    this.cache = this.st.map(() => new Map());
    this.time0 = 0;
    this.cycle0 = 0;
    this.startCycle();
    this.warmUp();
  }

  // Fill the line (one vehicle per pitch) before showing it, then restart the counters so that
  // every indicator describes the steady state.
  warmUp() {
    let guard = 0;
    while (this.cycle < this.span + 1 && guard++ < 100000) this.advance(this.tdef);
    // finish the current cycle exactly, so that the counters start on a cycle boundary
    if (this.tau > 0) this.advance(this.tdef + this.delta - this.tau);
    this.time0 = this.time;
    this.cycle0 = this.cycle;
    this.stops = 0;
    this.stopTime = 0;
    this.recent = [];
    for (const s of this.st) {
      s.worked = 0;
      s.busy = 0;
      s.drifts = 0;
      s.stopsCaused = 0;
      s.stopTimeCaused = 0;
      s.maxLam = 0;
    }
  }

  car(i) {
    while (this.cars.length <= i) this.cars.push(this.makeCar(this.cars.length));
    return this.cars[i];
  }

  makeCar(i) {
    let fam;
    if (!this.fams.length) fam = null;
    else if (this.opts.sequencing === "lisse") {
      const tot = this.famW.reduce((a, b) => a + b, 0) || 1;
      let best = 0;
      let bestV = -Infinity;
      this.fams.forEach((_, f) => {
        const v = ((i + 1) * this.famW[f]) / tot - this.famCount[f];
        if (v > bestV) {
          bestV = v;
          best = f;
        }
      });
      this.famCount[best] += 1;
      fam = this.fams[best];
    } else fam = pick(this.rng, this.fams, this.famW);
    const attrs = {};
    const mix = (this.data.mix || {})[fam] || {};
    for (const [a, dist] of Object.entries(mix)) {
      const vals = Object.keys(dist);
      attrs[a] = pick(this.rng, vals, vals.map((v) => dist[v]));
    }
    const paint = pick(this.paintRng, PAINTS, PAINTS.map((p) => p.w));
    return { id: i, fam, attrs, group: this.groupOf[fam] || null, paint };
  }

  draw(si, car) {
    const st = this.st[si];
    const key = `${car.fam}|${car.attrs.DXD || ""}|${car.attrs.DCX || ""}`;
    let cand = this.cache[si].get(key);
    if (!cand) {
      let pool = st.vts.filter((v) => compatible(v, car.fam, car.attrs));
      if (!pool.length) pool = st.vts.filter((v) => v.fams.includes(car.fam));
      cand = { pool, w: pool.map((v) => v.w) };
      this.cache[si].set(key, cand);
    }
    if (!cand.pool.length) return 0;
    const v = cand.pool.length > 1 ? pick(this.rng, cand.pool, cand.w) : cand.pool[0];
    const base = this.opts.usePeak ? v.peak : v.load;
    const mult = this.sigma > 0 ? Math.exp(gauss(this.rng) * this.sigma - (this.sigma * this.sigma) / 2) : 1;
    return (base * mult) / Math.max(1, st.k);
  }

  startCycle() {
    const c = this.cycle;
    const { tdef } = this;
    const D = this.opts.drift;
    let worst = 0;
    let culprit = -1;
    for (let si = 0; si < this.st.length; si++) {
      const s = this.st[si];
      const i = c - (s.pitch - this.p0);
      if (i >= 0) {
        s.car = i;
        s.w = this.draw(si, this.car(i));
      } else {
        s.car = -1;
        s.w = 0;
      }
      s.start = s.lam;
      s.f = s.lam + s.w;
      if (s.w > 0) {
        s.worked += 1;
        s.busy += s.w;
        if (s.f > tdef + 1e-9) s.drifts += 1;
      }
      const over = s.f - tdef - D;
      if (over > worst) {
        worst = over;
        culprit = si;
      }
    }
    this.delta = Math.max(0, worst);
    this.culprit = this.delta > 0 ? culprit : -1;
    this.tau = 0;
  }

  endCycle() {
    const { tdef } = this;
    if (this.delta > 0 && this.culprit >= 0) {
      this.stops += 1;
      this.stopTime += this.delta;
      const cs = this.st[this.culprit];
      cs.stopsCaused += 1;
      cs.stopTimeCaused += this.delta;
    }
    for (const s of this.st) {
      s.prevCar = s.car;
      s.prevW = s.w;
      s.lam = Math.max(0, s.f - tdef - this.delta);
      if (s.lam > s.maxLam) s.maxLam = s.lam;
    }
    this.recent.push(tdef + this.delta);
    if (this.recent.length > 30) this.recent.shift();
    this.cycle += 1;
    this.startCycle();
  }

  advance(dt) {
    let guard = 0;
    while (dt > 1e-9 && guard++ < 20000) {
      const len = this.tdef + this.delta;
      const rem = len - this.tau;
      if (dt < rem) {
        this.tau += dt;
        this.time += dt;
        return;
      }
      this.time += rem;
      dt -= rem;
      this.tau = len;
      this.endCycle();
    }
  }

  // ------------------------------------------------------------------ views for the renderer
  get phase() {
    return Math.min(this.tau, this.tdef) / this.tdef;
  }

  get stopped() {
    return this.tau > this.tdef + 1e-9;
  }

  // continuous pitch coordinate of vehicle i (p − 0.5 … p + 0.5 while in pitch p)
  carCoord(i) {
    return this.p0 - 0.5 + (this.cycle + this.phase - i);
  }

  // what the operator(s) of station si are doing right now
  opState(si) {
    const s = this.st[si];
    const tau = this.tau;
    const tdef = this.tdef;
    if (s.start > 0 && tau < s.start && s.prevCar >= 0) {
      const progress = s.prevW > 0 ? 1 - (s.start - tau) / s.prevW : 1;
      return { mode: "work", car: s.prevCar, progress: Math.max(0, Math.min(1, progress)), drift: true };
    }
    if (s.w > 0 && tau >= s.start && tau < s.f) {
      return { mode: "work", car: s.car, progress: (tau - s.start) / s.w, drift: tau > tdef };
    }
    if (s.w > 0 && tau >= s.f) return { mode: "done", car: s.car, since: tau - s.f, finishPhase: Math.min(s.f, tdef) / tdef };
    return { mode: "idle" };
  }

  andon(si) {
    if (this.stopped && this.culprit === si) return "red";
    const s = this.st[si];
    if ((s.start > 0 && this.tau < s.start) || (s.w > 0 && this.tau > this.tdef && this.tau < s.f)) return "amber";
    return "green";
  }

  stats() {
    // the line is full after the warm-up: every completed cycle releases one vehicle
    const cycles = this.cycle - this.cycle0;
    const elapsed = this.time - this.time0;
    const avgCycle = this.recent.length ? this.recent.reduce((a, b) => a + b, 0) / this.recent.length : this.tdef;
    return {
      time: elapsed,
      cycle: cycles,
      carsOut: cycles,
      stops: this.stops,
      stopTime: this.stopTime,
      stopShare: elapsed > 0 ? this.stopTime / elapsed : 0,
      jphNominal: (3600 * this.eta) / this.tdef,
      jphRolling: (3600 * this.eta) / avgCycle,
      // completed cycles / time at the end of the last completed cycle
      jphAverage: cycles > 0 ? (3600 * this.eta * cycles) / Math.max(1e-6, elapsed - this.tau) : (3600 * this.eta) / this.tdef,
      stopped: this.stopped,
      culprit: this.culprit >= 0 && this.stopped ? this.st[this.culprit].short : null,
      drifting: this.st.filter((_, i) => this.andon(i) === "amber").length,
    };
  }

  stationStats(si) {
    const s = this.st[si];
    const state = this.opState(si);
    return {
      ...s,
      state,
      andon: this.andon(si),
      utilization: s.worked ? s.busy / s.worked / this.tdef : 0,
      driftRate: s.worked ? s.drifts / s.worked : 0,
      currentCar: state.car !== undefined && state.car >= 0 ? this.cars[state.car] : null,
    };
  }
}
