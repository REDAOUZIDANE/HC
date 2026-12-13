import { Environment, Lightformer, MeshReflectorMaterial } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { concreteTexture } from "./textures";

const tmp = new THREE.Object3D();

function useInstances(ref, transforms) {
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    transforms.forEach((t, i) => {
      tmp.position.set(t.p[0], t.p[1], t.p[2]);
      tmp.rotation.set(t.r ? t.r[0] : 0, t.r ? t.r[1] : 0, t.r ? t.r[2] : 0);
      tmp.scale.set(t.s ? t.s[0] : 1, t.s ? t.s[1] : 1, t.s ? t.s[2] : 1);
      tmp.updateMatrix();
      mesh.setMatrixAt(i, tmp.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [ref, transforms]);
}

// Assembly hall modelled on the KE4 photos: light polished floor, black columns with red guards,
// white lattice roof trusses, skylight strips and rows of hanging fluorescent tubes.
// Reflections come from a baked environment built with light formers (no external HDR file).
export default function Factory({ length = 180, depth = 70, quality = "high", lineZ = [0] }) {
  const L = Math.max(140, length + 60);
  const Dp = Math.max(40, depth);
  const floorTex = useMemo(() => concreteTexture([L / 9, Dp / 9]), [L, Dp]);
  const colRef = useRef();
  const guardRef = useRef();
  const chordRef = useRef();
  const webRef = useRef();
  const tubeRef = useRef();
  const tubeBodyRef = useRef();
  const purlinRef = useRef();
  const ceiling = useRef();
  const lowCeiling = useRef();
  const zKey = lineZ.join(",");
  useFrame(({ camera }) => {
    if (ceiling.current) ceiling.current.visible = camera.position.y < 12.5;
    if (lowCeiling.current) lowCeiling.current.visible = camera.position.y < 8.6;
  });

  const { cols, guards, chords, webs, tubes, tubeLamps, purlins } = useMemo(() => {
    const zs = zKey.split(",").map(Number);
    const cols = [];
    const guards = [];
    const chords = [];
    const webs = [];
    const tubes = [];
    const tubeLamps = [];
    const purlins = [];
    const zc = Dp / 2 - 1.5;
    for (let x = -L / 2 + 6; x <= L / 2 - 6; x += 13) {
      for (const z of [-zc, zc]) {
        cols.push({ p: [x, 6.5, z] });
        guards.push({ p: [x, 0.95, z] });
      }
      // lattice truss across the hall: top / bottom chords + diagonals
      chords.push({ p: [x, 13.9, 0], s: [1, 1, Dp] });
      chords.push({ p: [x, 12.2, 0], s: [1, 1, Dp] });
      for (let z = -Dp / 2 + 1.5; z < Dp / 2 - 1.5; z += 3) {
        webs.push({ p: [x, 13.05, z + 0.75], r: [0.72, 0, 0], s: [1, 2.35, 1] });
        webs.push({ p: [x, 13.05, z + 2.25], r: [-0.72, 0, 0], s: [1, 2.35, 1] });
      }
    }
    // central columns between the lines when two lines are shown (aisle)
    if (zs.length > 1) {
      for (let x = -L / 2 + 6; x <= L / 2 - 6; x += 13) {
        cols.push({ p: [x, 6.5, 0] });
        guards.push({ p: [x, 0.95, 0] });
      }
    }
    for (let z = -Dp / 2 + 3; z <= Dp / 2 - 3; z += 4.5) purlins.push({ p: [0, 14.05, z], s: [L, 1, 1] });
    // fluorescent tubes hanging in rows along the lines (as on the photos) and over the aisles
    const rows = [];
    zs.forEach((lz) => rows.push(lz - 3.3, lz + 3.3));
    for (let z = -Dp / 2 + 6; z <= Dp / 2 - 6; z += 7) if (!rows.some((r) => Math.abs(r - z) < 4)) rows.push(z);
    rows.forEach((z) => {
      for (let x = -L / 2 + 8; x <= L / 2 - 8; x += 3.4) {
        tubes.push({ p: [x, 7.45, z] });
        tubeLamps.push({ p: [x, 7.37, z], r: [0, 0, Math.PI / 2] });
      }
    });
    return { cols, guards, chords, webs, tubes, tubeLamps, purlins };
  }, [L, Dp, zKey]);

  useInstances(colRef, cols);
  useInstances(guardRef, guards);
  useInstances(chordRef, chords);
  useInstances(webRef, webs);
  useInstances(tubeBodyRef, tubes);
  useInstances(tubeRef, tubeLamps);
  useInstances(purlinRef, purlins);

  const skylights = useMemo(() => {
    const out = [];
    for (let z = -Dp / 2 + 9; z <= Dp / 2 - 9; z += 13) out.push(z);
    return out;
  }, [Dp]);

  // background and fog must be direct children of the scene (attach targets the parent object)
  return (
    <>
      <color attach="background" args={["#b3bcc6"]} />
      <fog attach="fog" args={["#c2c9d1", 80, 330]} />
      <group>
      <Environment resolution={256} frames={1}>
        <color attach="background" args={["#8f98a2"]} />
        {[-24, -12, 0, 12, 24].map((z) => (
          <Lightformer key={z} form="rect" intensity={2.6} position={[0, 9, z]} rotation-x={Math.PI / 2} scale={[90, 2.2, 1]} />
        ))}
        <Lightformer form="rect" intensity={1.4} color="#dfe9ff" position={[0, 5, -40]} scale={[120, 8, 1]} />
        <Lightformer form="rect" intensity={1.1} color="#fff1dc" position={[0, 5, 40]} rotation-y={Math.PI} scale={[120, 8, 1]} />
        <Lightformer form="ring" intensity={1.2} position={[-60, 6, 0]} rotation-y={Math.PI / 2} scale={10} />
      </Environment>

      {/* floor: light polished concrete */}
      <mesh rotation-x={-Math.PI / 2} receiveShadow>
        <planeGeometry args={[L, Dp]} />
        {quality === "high" ? (
          <MeshReflectorMaterial
            map={floorTex}
            blur={[400, 140]}
            resolution={1024}
            mixBlur={1}
            mixStrength={0.9}
            mixContrast={1}
            roughness={0.78}
            depthScale={1}
            minDepthThreshold={0.4}
            maxDepthThreshold={1.3}
            metalness={0.1}
            mirror={0}
            color="#e3dfd6"
          />
        ) : (
          <meshStandardMaterial map={floorTex} roughness={0.7} metalness={0.05} color="#e6e2d9" />
        )}
      </mesh>

      {/* walls: light cladding, blue lower band, clerestory windows */}
      {[
        { p: [0, 7.5, -Dp / 2], r: [0, 0, 0], w: L },
        { p: [0, 7.5, Dp / 2], r: [0, Math.PI, 0], w: L },
        { p: [-L / 2, 7.5, 0], r: [0, Math.PI / 2, 0], w: Dp },
        { p: [L / 2, 7.5, 0], r: [0, -Math.PI / 2, 0], w: Dp },
      ].map((wall, i) => (
        <group key={i} position={wall.p} rotation={wall.r}>
          <mesh receiveShadow>
            <planeGeometry args={[wall.w, 15]} />
            <meshStandardMaterial color="#d4d9df" roughness={0.9} metalness={0.1} />
          </mesh>
          <mesh position={[0, 5.2, 0.05]}>
            <planeGeometry args={[wall.w * 0.94, 1.8]} />
            <meshBasicMaterial color={[1.7, 1.85, 2.05]} toneMapped={false} />
          </mesh>
          <mesh position={[0, -5.0, 0.06]}>
            <planeGeometry args={[wall.w, 5]} />
            <meshStandardMaterial color="#2f69b3" roughness={0.75} />
          </mesh>
        </group>
      ))}

      {/* black steel columns with red protection guards */}
      <instancedMesh ref={colRef} args={[null, null, cols.length]} castShadow receiveShadow>
        <boxGeometry args={[0.42, 13, 0.42]} />
        <meshStandardMaterial color="#1e2125" roughness={0.6} metalness={0.5} />
      </instancedMesh>
      <instancedMesh ref={guardRef} args={[null, null, guards.length]} castShadow>
        <boxGeometry args={[0.62, 1.9, 0.62]} />
        <meshStandardMaterial color="#c8202a" roughness={0.55} metalness={0.05} />
      </instancedMesh>

      {/* roof (seen from below only), white lattice trusses, purlins, skylights.
          Hidden when the camera rises above it so that aerial views look into the hall. */}
      <group ref={ceiling}>
        <mesh position={[0, 15, 0]} rotation-x={Math.PI / 2}>
          <planeGeometry args={[L, Dp]} />
          <meshStandardMaterial color="#c5ccd4" roughness={1} />
        </mesh>
        {skylights.map((z) => (
          <mesh key={z} position={[0, 14.95, z]} rotation-x={Math.PI / 2}>
            <planeGeometry args={[L * 0.96, 2.6]} />
            <meshBasicMaterial color={[2.1, 2.2, 2.35]} toneMapped={false} side={THREE.DoubleSide} />
          </mesh>
        ))}
        <instancedMesh ref={chordRef} args={[null, null, chords.length]}>
          <boxGeometry args={[0.28, 0.28, 1]} />
          <meshStandardMaterial color="#e6e9ec" roughness={0.55} metalness={0.35} />
        </instancedMesh>
        <instancedMesh ref={webRef} args={[null, null, webs.length]}>
          <boxGeometry args={[0.14, 1, 0.14]} />
          <meshStandardMaterial color="#e6e9ec" roughness={0.55} metalness={0.35} />
        </instancedMesh>
        <instancedMesh ref={purlinRef} args={[null, null, purlins.length]}>
          <boxGeometry args={[1, 0.22, 0.18]} />
          <meshStandardMaterial color="#d2d7dc" roughness={0.6} metalness={0.3} />
        </instancedMesh>
      </group>
      <group ref={lowCeiling}>
        <instancedMesh ref={tubeBodyRef} args={[null, null, tubes.length]}>
          <boxGeometry args={[3.0, 0.09, 0.22]} />
          <meshStandardMaterial color="#e9ecef" roughness={0.5} metalness={0.4} />
        </instancedMesh>
        <instancedMesh ref={tubeRef} args={[null, null, tubeLamps.length]}>
          <cylinderGeometry args={[0.045, 0.045, 2.8, 8]} />
          <meshBasicMaterial color={[3.0, 3.0, 2.9]} toneMapped={false} />
        </instancedMesh>
      </group>
      </group>
    </>
  );
}
