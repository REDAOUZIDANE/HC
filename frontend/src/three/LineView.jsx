import { useCursor } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { buildEquipment, buildJesBoards, buildOverhead, JES_BOARD_TRIS } from "./equipment";
import { getCarGeometries, getOperatorGeometries } from "./geometry";
import { CARRIER_H, FLOOR_HALF, lineGeometry, OP_Z, PITCH, stationAnchor, WALK_IN, WALK_OUT } from "./layout";
import { bannerTexture, diamondPlateTexture, floorMarkings, plywoodTexture, signGeometry, stationBoardAtlas } from "./textures";

const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
const _m = new THREE.Matrix4();
const _c = new THREE.Color();
const _o = new THREE.Object3D();

const STATUS_RGB = {
  ok: [0.15, 1.6, 0.3],
  warn: [2.2, 1.35, 0.1],
  over: [2.6, 0.18, 0.15],
  off: [0.6, 0.65, 0.7],
  closed: [0.6, 0.65, 0.7],
};

function setInstanceMatrices(mesh, list) {
  list.forEach((m, i) => mesh.setMatrixAt(i, m));
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
}

/* ------------------------------------------------------------------ moving floor (skillets) */
function Conveyor({ sim, geo }) {
  const SL = PITCH / 5; // plywood panels of the moving floor (1,3 m)
  const n = Math.ceil(geo.length / SL) + 3;
  const ref = useRef();
  const group = useRef();
  const tex = useMemo(() => plywoodTexture(), []);
  useLayoutEffect(() => {
    const list = [];
    for (let i = 0; i < n; i++) list.push(new THREE.Matrix4().makeTranslation(geo.xStart - SL + i * SL, 0.012, 0));
    setInstanceMatrices(ref.current, list);
  }, [n, geo]);
  useFrame(() => {
    if (group.current) group.current.position.x = (((sim.cycle + sim.phase) * PITCH) % SL + SL) % SL;
  });
  const cx = (geo.xStart + geo.xEnd) / 2;
  return (
    <group>
      <group ref={group}>
        <instancedMesh ref={ref} args={[null, null, n]} receiveShadow frustumCulled={false}>
          <boxGeometry args={[SL - 0.012, 0.024, FLOOR_HALF * 2 - 0.1]} />
          <meshStandardMaterial map={tex} color="#ffffff" roughness={0.78} metalness={0.02} />
        </instancedMesh>
      </group>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[cx, 0.035, s * (FLOOR_HALF - 0.02)]} castShadow receiveShadow>
          <boxGeometry args={[geo.length + 1.6, 0.06, 0.1]} />
          <meshStandardMaterial color="#9ea4aa" roughness={0.35} metalness={0.8} />
        </mesh>
      ))}
      {/* entry and exit covers hide the slat loop */}
      {[geo.xStart - 0.75, geo.xEnd + 0.75].map((x) => (
        <mesh key={x} position={[x, 0.04, 0]} receiveShadow>
          <boxGeometry args={[1.5, 0.08, FLOOR_HALF * 2 + 0.1]} />
          <meshStandardMaterial color="#5b6168" roughness={0.6} metalness={0.5} />
        </mesh>
      ))}
    </group>
  );
}

/* ------------------------------------------------------------------ vehicles on their carriers */
function Cars({ sim, geo, carColor, groupHex }) {
  const g = useMemo(() => getCarGeometries(), []);
  const n = geo.span + 4;
  const body = useRef();
  const glass = useRef();
  const sill = useRef();
  const head = useRef();
  const tail = useRef();
  const stand = useRef();
  const tag = useRef();
  const openings = useRef();
  const hood = useRef();
  const bay = useRef();
  const sheet = useRef();
  const meshes = [body, glass, sill, head, tail, stand, tag, openings, hood, bay, sheet];
  const hinge = useMemo(() => new THREE.Matrix4(), []);

  useLayoutEffect(() => {
    for (let i = 0; i < n; i++) {
      body.current.setColorAt(i, _c.set("#ffffff"));
      hood.current.setColorAt(i, _c.set("#ffffff"));
      tag.current.setColorAt(i, _c.set("#ffffff"));
      meshes.forEach((r) => r.current.setMatrixAt(i, HIDDEN));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n]);

  useFrame(() => {
    const off = sim.cycle + sim.phase;
    const used = new Uint8Array(n);
    const iMin = Math.max(0, Math.floor(off - geo.span - 2));
    const iMax = Math.floor(off + 1);
    for (let i = iMin; i <= iMax; i++) {
      const q = sim.carCoord(i);
      if (q < geo.p0 - 1.15 || q > geo.p1 + 1.15) continue;
      const slot = i % n;
      used[slot] = 1;
      const car = sim.car(i);
      const x = geo.X(q);
      _m.makeTranslation(x, 0.024, 0);
      stand.current.setMatrixAt(slot, _m);
      _m.makeTranslation(x, CARRIER_H - 0.18, 0);
      body.current.setMatrixAt(slot, _m);
      glass.current.setMatrixAt(slot, _m);
      sill.current.setMatrixAt(slot, _m);
      head.current.setMatrixAt(slot, _m);
      tail.current.setMatrixAt(slot, _m);
      openings.current.setMatrixAt(slot, _m);
      sheet.current.setMatrixAt(slot, _m);
      tag.current.setMatrixAt(slot, _m);
      // about one body in three arrives with its bonnet open (as on the photos)
      if (i % 3 === 1) {
        hinge.makeRotationZ(1.08).setPosition(1.05, 0.9, 0);
        hood.current.setMatrixAt(slot, _m.clone().multiply(hinge));
        bay.current.setMatrixAt(slot, _m);
      } else {
        hood.current.setMatrixAt(slot, HIDDEN);
        bay.current.setMatrixAt(slot, HIDDEN);
      }
      const gh = groupHex[car.group] || "#9aa3ad";
      const paint = carColor === "famille" ? gh : car.paint.hex;
      body.current.setColorAt(slot, _c.set(paint));
      hood.current.setColorAt(slot, _c.set(paint));
      tag.current.setColorAt(slot, _c.set(gh).multiplyScalar(1.6));
    }
    for (let s = 0; s < n; s++) if (!used[s]) meshes.forEach((r) => r.current.setMatrixAt(s, HIDDEN));
    meshes.forEach((r) => (r.current.instanceMatrix.needsUpdate = true));
    body.current.instanceColor.needsUpdate = true;
    hood.current.instanceColor.needsUpdate = true;
    tag.current.instanceColor.needsUpdate = true;
  });

  return (
    <group>
      <instancedMesh ref={body} args={[g.body, null, n]} castShadow receiveShadow frustumCulled={false}>
        <meshPhysicalMaterial color="#ffffff" metalness={0.55} roughness={0.3} clearcoat={1} clearcoatRoughness={0.06} envMapIntensity={1.25} />
      </instancedMesh>
      <instancedMesh ref={glass} args={[g.glass, null, n]} castShadow frustumCulled={false}>
        <meshPhysicalMaterial color="#14181d" metalness={0.1} roughness={0.22} clearcoat={0.6} envMapIntensity={1.1} />
      </instancedMesh>
      <instancedMesh ref={openings} args={[g.openings, null, n]} frustumCulled={false}>
        <meshStandardMaterial color="#121417" roughness={0.95} side={THREE.DoubleSide} />
      </instancedMesh>
      <instancedMesh ref={hood} args={[g.hood, null, n]} castShadow frustumCulled={false}>
        <meshPhysicalMaterial color="#ffffff" metalness={0.55} roughness={0.3} clearcoat={1} clearcoatRoughness={0.06} envMapIntensity={1.25} />
      </instancedMesh>
      <instancedMesh ref={bay} args={[g.bay, null, n]} frustumCulled={false}>
        <meshStandardMaterial color="#25282c" roughness={0.8} metalness={0.3} />
      </instancedMesh>
      <instancedMesh ref={sheet} args={[g.sheet, null, n]} frustumCulled={false}>
        <meshStandardMaterial color="#f7f7f2" roughness={0.9} emissive="#ffffff" emissiveIntensity={0.08} />
      </instancedMesh>
      <instancedMesh ref={sill} args={[g.sill, null, n]} frustumCulled={false}>
        <meshStandardMaterial color="#141619" roughness={0.75} />
      </instancedMesh>
      <instancedMesh ref={head} args={[g.headlights, null, n]} frustumCulled={false}>
        <meshBasicMaterial color={[2.6, 2.6, 2.9]} toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={tail} args={[g.taillights, null, n]} frustumCulled={false}>
        <meshBasicMaterial color={[2.4, 0.06, 0.06]} toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={stand} args={[g.stand, null, n]} castShadow frustumCulled={false}>
        <meshStandardMaterial color="#2d3238" roughness={0.5} metalness={0.5} />
      </instancedMesh>
      <instancedMesh ref={tag} args={[g.tag, null, n]} frustumCulled={false}>
        <meshBasicMaterial color="#ffffff" toneMapped={false} />
      </instancedMesh>
    </group>
  );
}

/* ------------------------------------------------------------------ operators */
const WORK_YAW = { D: Math.PI / 2, G: -Math.PI / 2, A: Math.PI, R: 0, I: Math.PI / 2 };

function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return a + d * t;
}

const SKIN = ["#c99a7a", "#a87656", "#d7ab8c", "#8d5f44", "#b98a68"];
const HAIR = ["#1d1611", "#2b1d14", "#120f0d", "#3a281b"];

function Operators({ sim, geo, selected, onSelect, speedRef, analytic }) {
  const gm = useMemo(() => getOperatorGeometries(), []);
  const slots = useMemo(() => {
    const out = [];
    sim.st.forEach((s, si) => {
      for (let j = 0; j < Math.max(1, s.k); j++) out.push({ si, j });
    });
    return out;
  }, [sim]);
  const N = slots.length;
  const mem = useMemo(() => slots.map(() => ({ x: null, z: 0, yaw: 0, walk: 0 })), [slots]);
  const legs = useRef();
  const arms = useRef();
  const torso = useRef();
  const vest = useRef();
  const head = useRef();
  const helmet = useRef();
  const hands = useRef();
  const ring = useRef();
  const barBg = useRef();
  const barFill = useRef();
  const [hovered, setHovered] = useState(false);
  useCursor(hovered);

  const rig = useMemo(() => {
    const root = new THREE.Object3D();
    const part = (x, y, z) => {
      const o = new THREE.Object3D();
      o.position.set(x, y, z);
      root.add(o);
      return o;
    };
    return {
      root,
      hipL: part(0, 0.86, 0.1),
      hipR: part(0, 0.86, -0.1),
      torso: part(0, 1.2, 0),
      vest: part(0, 1.37, 0),
      shL: part(0, 1.43, 0.25),
      shR: part(0, 1.43, -0.25),
      head: part(0, 1.66, 0),
      helmet: part(0, 1.69, 0),
    };
  }, []);

  useLayoutEffect(() => {
    for (let i = 0; i < N; i++) {
      helmet.current.setColorAt(i, _c.set(HAIR[(i * 7) % HAIR.length]));
      head.current.setColorAt(i, _c.set(SKIN[(i * 3) % SKIN.length]));
      // grey shoulder band of the plant jacket; reinforcement operators (binôme) wear a hi-vis vest
      vest.current.setColorAt(i, _c.set(slots[i].j === 0 ? "#b7bec7" : "#e3ef1d"));
      ring.current.setColorAt(i, _c.setRGB(1, 1, 1));
      barFill.current.setColorAt(i, _c.setRGB(0.2, 1.4, 0.3));
    }
    helmet.current.instanceColor.needsUpdate = true;
    head.current.instanceColor.needsUpdate = true;
    vest.current.instanceColor.needsUpdate = true;
  }, [N, slots]);

  useFrame((state, dtReal) => {
    const cam = state.camera.position;
    const speed = speedRef.current || 1;
    const a = 1 - Math.exp(-Math.min(0.1, dtReal) * 9 * Math.max(1, speed / 3));
    const t = state.clock.elapsedTime;
    const lineZ = sim.__z || 0;
    for (let k = 0; k < N; k++) {
      const { si, j } = slots[k];
      const s = sim.st[si];
      const L = s.side;
      const op = sim.opState(si);
      const pair = L === "A" || L === "R";
      const zWork = (OP_Z[L] ?? 1.5) + (pair && j === 1 ? (L === "A" ? 0.75 : -0.75) : 0);
      const jx = pair ? 0 : -0.95 * j;
      const localX = (p) => (L === "A" ? 2.6 : L === "R" ? -2.6 : 1.15 - 2.3 * p);
      const waitX = geo.X(s.pitch - 0.5) + localX(0) + jx;
      let x;
      let z = zWork;
      let mode;
      let progress = 0;
      let yaw = WORK_YAW[L] ?? Math.PI / 2;
      if (op.mode === "work") {
        x = geo.X(sim.carCoord(op.car)) + localX(op.progress) + jx;
        mode = "work";
        progress = op.progress;
      } else if (op.mode === "done") {
        const fx = geo.X(s.pitch - 0.5 + op.finishPhase) + localX(1) + jx;
        x = Math.max(waitX, fx - 1.3 * op.since);
        mode = x > waitX + 0.05 ? "walk" : "wait";
        if (mode === "walk") {
          yaw = Math.PI;
          if (pair) z = (L === "A" ? 1 : -1) * (FLOOR_HALF - 0.45); // go round the vehicle
        }
      } else {
        x = waitX;
        mode = "wait";
      }
      const m = mem[k];
      if (m.x === null) {
        m.x = x;
        m.z = z;
        m.yaw = yaw;
      }
      const px = m.x;
      m.x += (x - m.x) * a;
      m.z += (z - m.z) * a;
      m.yaw = lerpAngle(m.yaw, yaw, Math.min(1, a * 1.4));
      if (mode === "walk") m.walk += Math.abs(m.x - px) * 5.2;
      else m.walk *= 0.9;

      const y0 = L === "I" ? 0.6 : 0.024;
      rig.root.position.set(m.x, y0, m.z);
      rig.root.rotation.set(0, m.yaw, 0);
      const swing = mode === "walk" ? Math.sin(m.walk) * 0.6 : 0;
      rig.hipL.rotation.set(0, 0, swing);
      rig.hipR.rotation.set(0, 0, -swing);
      let armL;
      let armR;
      if (mode === "work") {
        armL = 1.1 + Math.sin(t * 7.5 + k) * 0.22;
        armR = 1.25 + Math.sin(t * 7.5 + k + 1.9) * 0.22;
        rig.torso.rotation.set(0, 0, -0.14);
        rig.vest.rotation.set(0, 0, -0.14);
      } else {
        armL = mode === "walk" ? -Math.sin(m.walk) * 0.5 : 0.06;
        armR = mode === "walk" ? Math.sin(m.walk) * 0.5 : 0.06;
        rig.torso.rotation.set(0, 0, 0);
        rig.vest.rotation.set(0, 0, 0);
      }
      rig.shL.rotation.set(0, 0, armL);
      rig.shR.rotation.set(0, 0, armR);
      rig.root.updateMatrixWorld(true);
      legs.current.setMatrixAt(2 * k, rig.hipL.matrixWorld);
      legs.current.setMatrixAt(2 * k + 1, rig.hipR.matrixWorld);
      arms.current.setMatrixAt(2 * k, rig.shL.matrixWorld);
      arms.current.setMatrixAt(2 * k + 1, rig.shR.matrixWorld);
      hands.current.setMatrixAt(2 * k, rig.shL.matrixWorld);
      hands.current.setMatrixAt(2 * k + 1, rig.shR.matrixWorld);
      torso.current.setMatrixAt(k, rig.torso.matrixWorld);
      vest.current.setMatrixAt(k, rig.vest.matrixWorld);
      head.current.setMatrixAt(k, rig.head.matrixWorld);
      helmet.current.setMatrixAt(k, rig.helmet.matrixWorld);

      // status ring on the floor
      const sel = selected === si;
      _o.position.set(m.x, 0.035, m.z);
      _o.rotation.set(0, 0, 0);
      const rs = sel ? 1.45 : 1;
      _o.scale.set(rs, 1, rs);
      _o.updateMatrix();
      ring.current.setMatrixAt(k, analytic || sel ? _o.matrix : HIDDEN);
      const rgb = sel ? [2.4, 2.4, 2.4] : STATUS_RGB[s.status] || STATUS_RGB.ok;
      ring.current.setColorAt(k, _c.setRGB(rgb[0], rgb[1], rgb[2]));

      // work progress bar above the head, facing the camera
      const showBar = (analytic && mode === "work") || sel;
      const yawCam = Math.atan2(cam.x - m.x, cam.z - (m.z + lineZ));
      if (showBar) {
        _o.position.set(m.x, y0 + 2.12, m.z);
        _o.rotation.set(0, yawCam, 0);
        _o.scale.set(1, 1, 1);
        _o.updateMatrix();
        barBg.current.setMatrixAt(k, _o.matrix);
        const p = Math.max(0.001, Math.min(1, progress));
        _o.translateX(-0.35 * (1 - p));
        _o.translateZ(0.004);
        _o.scale.set(p, 1, 1);
        _o.updateMatrix();
        barFill.current.setMatrixAt(k, _o.matrix);
        const and = sim.andon(si);
        if (and === "red") barFill.current.setColorAt(k, _c.setRGB(2.6, 0.15, 0.12));
        else if (and === "amber" || op.drift) barFill.current.setColorAt(k, _c.setRGB(2.4, 1.4, 0.1));
        else barFill.current.setColorAt(k, _c.setRGB(0.2, 1.5, 0.35));
      } else {
        barBg.current.setMatrixAt(k, HIDDEN);
        barFill.current.setMatrixAt(k, HIDDEN);
      }
    }
    [legs, arms, hands, torso, vest, head, helmet, ring, barBg, barFill].forEach((r) => (r.current.instanceMatrix.needsUpdate = true));
    ring.current.instanceColor.needsUpdate = true;
    barFill.current.instanceColor.needsUpdate = true;
  });

  const click = (e) => {
    e.stopPropagation();
    const slot = slots[e.instanceId];
    if (slot) onSelect(slot.si);
  };
  const over = (e) => {
    e.stopPropagation();
    setHovered(true);
  };
  const out = () => setHovered(false);

  return (
    <group>
      <instancedMesh ref={legs} args={[gm.leg, null, 2 * N]} castShadow frustumCulled={false}>
        <meshStandardMaterial color="#1a2236" roughness={0.85} />
      </instancedMesh>
      <instancedMesh ref={arms} args={[gm.arm, null, 2 * N]} castShadow frustumCulled={false}>
        <meshStandardMaterial color="#22314f" roughness={0.8} />
      </instancedMesh>
      <instancedMesh ref={hands} args={[gm.hand, null, 2 * N]} frustumCulled={false}>
        <meshStandardMaterial color="#f2f2ee" roughness={0.9} />
      </instancedMesh>
      <instancedMesh ref={torso} args={[gm.torso, null, N]} castShadow frustumCulled={false} onClick={click} onPointerOver={over} onPointerOut={out}>
        <meshStandardMaterial color="#1f2d4a" roughness={0.8} />
      </instancedMesh>
      <instancedMesh ref={vest} args={[gm.vest, null, N]} castShadow frustumCulled={false} onClick={click} onPointerOver={over} onPointerOut={out}>
        <meshStandardMaterial color="#ffffff" roughness={0.75} />
      </instancedMesh>
      <instancedMesh ref={head} args={[gm.head, null, N]} castShadow frustumCulled={false} onClick={click}>
        <meshStandardMaterial color="#ffffff" roughness={0.65} />
      </instancedMesh>
      <instancedMesh ref={helmet} args={[gm.helmet, null, N]} castShadow frustumCulled={false}>
        <meshStandardMaterial color="#ffffff" roughness={0.9} />
      </instancedMesh>
      <instancedMesh ref={ring} args={[gm.ring, null, N]} frustumCulled={false}>
        <meshBasicMaterial color="#ffffff" toneMapped={false} transparent opacity={0.9} depthWrite={false} />
      </instancedMesh>
      <instancedMesh ref={barBg} args={[gm.bar, null, N]} frustumCulled={false}>
        <meshBasicMaterial color="#0b0f14" transparent opacity={0.75} depthWrite={false} side={THREE.DoubleSide} />
      </instancedMesh>
      <instancedMesh ref={barFill} args={[gm.bar, null, N]} frustumCulled={false}>
        <meshBasicMaterial color="#ffffff" toneMapped={false} side={THREE.DoubleSide} />
      </instancedMesh>
    </group>
  );
}

/* ------------------------------------------------------------------ andon stack lights */
function Andons({ sim, anchors }) {
  const lamps = useRef();
  const poles = useRef();
  const n = sim.st.length;
  useLayoutEffect(() => {
    const pl = [];
    for (let i = 0; i < n; i++) {
      const a = anchors[i];
      pl.push(new THREE.Matrix4().makeTranslation(a.x - 1.08, a.y - 0.32, a.z));
      for (let l = 0; l < 3; l++) {
        lamps.current.setMatrixAt(3 * i + l, new THREE.Matrix4().makeTranslation(a.x - 1.08, a.y - 0.55 + l * 0.17, a.z));
        lamps.current.setColorAt(3 * i + l, _c.setRGB(0.05, 0.05, 0.05));
      }
    }
    setInstanceMatrices(poles.current, pl);
    lamps.current.instanceMatrix.needsUpdate = true;
    lamps.current.computeBoundingSphere();
  }, [anchors, n]);
  useFrame((state) => {
    const blink = Math.sin(state.clock.elapsedTime * 11) > 0;
    for (let i = 0; i < n; i++) {
      const st = sim.andon(i);
      lamps.current.setColorAt(3 * i, st === "green" ? _c.setRGB(0.15, 2.2, 0.35) : _c.setRGB(0.02, 0.08, 0.03));
      lamps.current.setColorAt(3 * i + 1, st === "amber" ? _c.setRGB(2.6, 1.5, 0.08) : _c.setRGB(0.09, 0.06, 0.01));
      lamps.current.setColorAt(3 * i + 2, st === "red" && blink ? _c.setRGB(3.2, 0.12, 0.1) : _c.setRGB(0.1, 0.02, 0.02));
    }
    lamps.current.instanceColor.needsUpdate = true;
  });
  return (
    <group>
      <instancedMesh ref={poles} args={[null, null, n]}>
        <cylinderGeometry args={[0.035, 0.035, 0.7, 8]} />
        <meshStandardMaterial color="#3a3f46" metalness={0.6} roughness={0.4} />
      </instancedMesh>
      <instancedMesh ref={lamps} args={[null, null, 3 * n]}>
        <cylinderGeometry args={[0.075, 0.075, 0.15, 14]} />
        <meshBasicMaterial color="#ffffff" toneMapped={false} />
      </instancedMesh>
    </group>
  );
}

/* ------------------------------------------------------------------ signs, structure, banners, floor */
function Signs({ items, onPick, analytic }) {
  const { geometry, texture } = useMemo(() => {
    const atlas = stationBoardAtlas(items, analytic);
    return { geometry: signGeometry(items, atlas.rects, 1.6, 1.0), texture: atlas.texture };
  }, [items, analytic]);
  const [hovered, setHovered] = useState(false);
  useCursor(hovered);
  return (
    <mesh
      geometry={geometry}
      onClick={(e) => {
        e.stopPropagation();
        const idx = Math.floor(e.faceIndex / 4);
        if (items[idx]) onPick(items[idx]);
      }}
      onPointerOver={() => setHovered(true)}
      onPointerOut={() => setHovered(false)}
    >
      <meshStandardMaterial map={texture} side={THREE.FrontSide} roughness={0.6} emissive="#ffffff" emissiveMap={texture} emissiveIntensity={0.35} />
    </mesh>
  );
}

/* ------------------------------------------------------------------ overhead tool arms, hoses, controllers */
function Overhead({ geo, stations }) {
  const oh = useMemo(() => buildOverhead(geo, stations), [geo, stations]);
  return (
    <group>
      {oh.solid && (
        <mesh geometry={oh.solid} castShadow>
          <meshStandardMaterial vertexColors roughness={0.5} metalness={0.25} />
        </mesh>
      )}
      {oh.glow && (
        <mesh geometry={oh.glow}>
          <meshBasicMaterial vertexColors toneMapped={false} />
        </mesh>
      )}
    </group>
  );
}

/* ------------------------------------------------------------------ JES boards (click: station + its JES) */
function JesBoards({ geo, stations, onPick }) {
  const b = useMemo(() => buildJesBoards(geo, stations), [geo, stations]);
  const [hovered, setHovered] = useState(false);
  useCursor(hovered);
  if (!b.geometry) return null;
  return (
    <mesh
      geometry={b.geometry}
      castShadow
      onClick={(e) => {
        e.stopPropagation();
        const idx = Math.floor(e.faceIndex / JES_BOARD_TRIS);
        if (b.items[idx] !== undefined) onPick(b.items[idx]);
      }}
      onPointerOver={() => setHovered(true)}
      onPointerOut={() => setHovered(false)}
    >
      <meshStandardMaterial vertexColors roughness={0.6} metalness={0.1} />
    </mesh>
  );
}

/* ------------------------------------------------------------------ diamond-plate walkways */
function Walkways({ geo }) {
  const width = WALK_OUT - WALK_IN;
  const len = geo.length + 6;
  const tex = useMemo(() => diamondPlateTexture([len / 1.2, width / 1.2]), [len, width]);
  const cx = (geo.xStart + geo.xEnd) / 2;
  return (
    <group>
      {[-1, 1].map((sgn) => (
        <mesh key={sgn} rotation-x={-Math.PI / 2} position={[cx, 0.004, sgn * (WALK_IN + width / 2)]} receiveShadow>
          <planeGeometry args={[len, width]} />
          <meshStandardMaterial map={tex} color="#ffffff" roughness={0.55} metalness={0.55} />
        </mesh>
      ))}
    </group>
  );
}

function Structure({ geo, items, zones, code, analytic }) {
  const posts = useRef();
  const hangers = useRef();
  const beams = useRef();
  const { postM, hangerM, beamM } = useMemo(() => {
    const postM = [];
    const beamM = [];
    for (let p = geo.p0; p <= geo.p1 + 1; p += 2) {
      const x = geo.X(p - 0.5);
      for (const s of [-1, 1]) postM.push(new THREE.Matrix4().makeTranslation(x, 2.7, s * (WALK_OUT + 0.35)));
      beamM.push(new THREE.Matrix4().compose(new THREE.Vector3(x, 5.35, 0), new THREE.Quaternion(), new THREE.Vector3(1, 1, (2 * (WALK_OUT + 0.35)) / 1)));
    }
    const hangerM = [];
    items.forEach((it) => {
      for (const dx of [-0.6, 0.6]) {
        const h = 5.3 - (it.y + 0.43);
        hangerM.push(new THREE.Matrix4().compose(new THREE.Vector3(it.x + dx, it.y + 0.43 + h / 2, it.z), new THREE.Quaternion(), new THREE.Vector3(1, h, 1)));
      }
    });
    return { postM, hangerM, beamM };
  }, [geo, items]);
  useLayoutEffect(() => {
    setInstanceMatrices(posts.current, postM);
    setInstanceMatrices(hangers.current, hangerM);
    setInstanceMatrices(beams.current, beamM);
  }, [postM, hangerM, beamM]);
  const cx = (geo.xStart + geo.xEnd) / 2;
  const rails = [...new Set(items.map((it) => it.z))];
  const banners = useMemo(
    () =>
      zones.map((z, i) => ({
        ...z,
        tex: bannerTexture(`ZONE ${z.zone}`, `${code} · pas ${z.from} à ${z.to}`, ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#6a4ce2"][i % 6]),
      })),
    [zones, code],
  );
  const lineBanner = useMemo(() => bannerTexture(code, "Sens de défilement →", "#0aac23"), [code]);
  return (
    <group>
      <instancedMesh ref={posts} args={[null, null, postM.length]} castShadow>
        <boxGeometry args={[0.2, 5.4, 0.2]} />
        <meshStandardMaterial color="#d3d7dc" metalness={0.45} roughness={0.45} />
      </instancedMesh>
      <instancedMesh ref={beams} args={[null, null, beamM.length]}>
        <boxGeometry args={[0.16, 0.22, 1]} />
        <meshStandardMaterial color="#d3d7dc" metalness={0.45} roughness={0.45} />
      </instancedMesh>
      <instancedMesh ref={hangers} args={[null, null, hangerM.length]}>
        <boxGeometry args={[0.025, 1, 0.025]} />
        <meshStandardMaterial color="#9aa3ad" metalness={0.7} roughness={0.3} />
      </instancedMesh>
      {rails.map((z) => (
        <mesh key={z} position={[cx, 5.3, z]}>
          <boxGeometry args={[geo.length + 2, 0.14, 0.12]} />
          <meshStandardMaterial color="#c3c8ce" metalness={0.5} roughness={0.4} />
        </mesh>
      ))}
      {analytic && banners.map((b) => (
        <group key={b.zone} position={[geo.X(b.from - 0.5) + 2.3, 6.25, 0]}>
          {[0, Math.PI].map((r) => (
            <mesh key={r} rotation-y={r} position={[0, 0, r ? -0.02 : 0.02]}>
              <planeGeometry args={[4.2, 1.05]} />
              <meshBasicMaterial map={b.tex} />
            </mesh>
          ))}
        </group>
      ))}
      <group position={[geo.xStart - 5.5, 5.2, 0]}>
        {[Math.PI / 2 - 0.0001, -Math.PI / 2].map((r) => (
          <mesh key={r} rotation-y={r} castShadow>
            <planeGeometry args={[6, 1.5]} />
            <meshBasicMaterial map={lineBanner} />
          </mesh>
        ))}
        <mesh position={[0, -2.6, 0]}>
          <boxGeometry args={[0.2, 5.2, 0.2]} />
          <meshStandardMaterial color="#d3d7dc" metalness={0.45} roughness={0.45} />
        </mesh>
      </group>
    </group>
  );
}

function FloorMarks({ geo, zonesByPitch, driftRatio, analytic }) {
  const fm = useMemo(() => floorMarkings(geo, zonesByPitch, driftRatio, analytic), [geo, zonesByPitch, driftRatio, analytic]);
  return (
    <mesh rotation-x={-Math.PI / 2} position={[fm.centerX, 0.006, 0]} receiveShadow>
      <planeGeometry args={[fm.width, fm.depth]} />
      <meshStandardMaterial map={fm.texture} transparent roughness={0.55} metalness={0.05} depthWrite={false} polygonOffset polygonOffsetFactor={-2} />
    </mesh>
  );
}

function Equipment({ geo, equipment, extra }) {
  const eq = useMemo(() => buildEquipment(geo, equipment, extra), [geo, equipment, extra]);
  return (
    <group>
      {eq.solid && (
        <mesh geometry={eq.solid} castShadow receiveShadow>
          <meshStandardMaterial vertexColors roughness={0.55} metalness={0.35} />
        </mesh>
      )}
      {eq.glow && (
        <mesh geometry={eq.glow}>
          <meshBasicMaterial vertexColors toneMapped={false} />
        </mesh>
      )}
    </group>
  );
}

/* ------------------------------------------------------------------ one complete line */
function LineView({ sim, data, z = 0, carColor = "paint", showLabels = true, selected, onSelect, speedRef, groupHex }) {
  const analytic = showLabels;
  const geo = useMemo(() => lineGeometry(data), [data]);
  sim.__z = z;

  const { anchors, signItems, zones, zonesByPitch, extra } = useMemo(() => {
    const used = {};
    const anchorOf = (s) => {
      const key = `${s.pitch}:${s.side}`;
      const slot = used[key] || 0;
      used[key] = slot + 1;
      return stationAnchor(s, geo, slot);
    };
    const anchors = data.stations.map(anchorOf);
    const signItems = data.stations.map((s, i) => ({ ...anchors[i], ...s, active: true, simIndex: i }));
    (data.inactive || []).forEach((s) => {
      const a = anchorOf(s);
      signItems.push({ ...a, ...s, k: 0, active: false, saturation: null, simIndex: -1 });
    });
    const zonesByPitch = {};
    [...data.stations, ...(data.inactive || [])].forEach((s) => {
      zonesByPitch[s.pitch] = s.zone || (s.short ? s.short[0] : "");
    });
    const zones = [];
    for (let p = geo.p0; p <= geo.p1; p++) {
      const zc = zonesByPitch[p];
      if (!zc) continue;
      const last = zones[zones.length - 1];
      if (last && last.zone === zc) last.to = p;
      else zones.push({ zone: zc, from: p, to: p });
    }
    const extra = (data.inactive || [])
      .filter((s) => /PQG|MCV|FT/i.test(s.label || ""))
      .map((s) => ({ pitch: s.pitch, side: s.side === "G" ? "G" : "D", type: /PQG/i.test(s.label) ? "pqg" : "controle" }));
    return { anchors, signItems, zones, zonesByPitch, extra };
  }, [data, geo]);

  const pickSign = (it) => {
    if (it.simIndex >= 0) onSelect(it.simIndex);
  };

  return (
    <group position={[0, 0, z]}>
      <Walkways geo={geo} />
      <FloorMarks geo={geo} zonesByPitch={zonesByPitch} driftRatio={(sim.opts.drift || 0) / sim.tdef} analytic={analytic} />
      <Conveyor sim={sim} geo={geo} />
      <Cars sim={sim} geo={geo} carColor={carColor} groupHex={groupHex} />
      <Operators sim={sim} geo={geo} selected={selected} onSelect={onSelect} speedRef={speedRef} analytic={analytic} />
      <Andons sim={sim} anchors={anchors} />
      <Signs items={signItems} onPick={pickSign} analytic={analytic} />
      <Structure geo={geo} items={signItems} zones={zones} code={data.line} analytic={analytic} />
      <Overhead geo={geo} stations={data.stations} />
      <JesBoards geo={geo} stations={data.stations} onPick={(si) => onSelect(si)} />
      <Equipment geo={geo} equipment={data.equipment} extra={extra} />
    </group>
  );
}

export default memo(LineView);
