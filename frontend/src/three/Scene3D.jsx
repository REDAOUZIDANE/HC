import { CameraControls, PerformanceMonitor } from "@react-three/drei";
import { Canvas, useFrame } from "@react-three/fiber";
import { Bloom, EffectComposer, N8AO, SMAA, ToneMapping, Vignette } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import { memo, useEffect, useRef } from "react";
import Factory from "./Factory";
import { lineGeometry, OP_Z } from "./layout";
import LineView from "./LineView";

// Advances every line simulation before the scene is drawn (negative priority = runs first).
function SimDriver({ lines, playingRef, speedRef }) {
  useFrame((_, dt) => {
    if (!playingRef.current) return;
    const step = Math.min(dt, 0.1) * (speedRef.current || 1);
    lines.forEach((l) => l.sim.advance(step));
  }, -1);
  return null;
}

function CameraRig({ lines, camCmd, follow, selected }) {
  const ref = useRef();
  const extent = lines.reduce((m, l) => Math.max(m, lineGeometry(l.data).length), 60);
  const both = lines.length > 1;

  const preset = (name, smooth = true) => {
    const c = ref.current;
    if (!c) return;
    if (name === "overview") c.setLookAt(-extent * (both ? 0.42 : 0.36), both ? 62 : 38, both ? 92 : 56, 0, 0, 0, smooth);
    else if (name === "low") c.setLookAt(-extent * 0.55, 3.2, both ? 18 : 9, 0, 1.4, 0, smooth);
    else if (name === "top") c.setLookAt(0, extent * 0.85, 0.01, 0, 0, 0, smooth);
    else if (name === "side") c.setLookAt(0, 14, both ? 70 : 42, 0, 1.5, 0, smooth);
  };

  useEffect(() => {
    preset("overview", false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines.length, extent]);

  useEffect(() => {
    if (camCmd?.name) preset(camCmd.name, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camCmd]);

  // focus on the selected station
  useEffect(() => {
    if (!selected || !ref.current) return;
    const l = lines.find((x) => x.data.line === selected.line);
    if (!l) return;
    const st = l.sim.st[selected.index];
    if (!st) return;
    const geo = lineGeometry(l.data);
    const x = geo.X(st.pitch);
    const z = l.z + (OP_Z[st.side] ?? 0);
    const side = (OP_Z[st.side] ?? 1) >= 0 ? 1 : -1;
    ref.current.setLookAt(x - 4.5, 4.2, z + side * 8.5, x, 1.1, z, true);
  }, [selected, lines]);

  useFrame(() => {
    if (!follow || !ref.current) return;
    const l = lines.find((x) => x.data.line === follow) || lines[0];
    if (!l) return;
    const geo = lineGeometry(l.data);
    const off = l.sim.cycle + l.sim.phase;
    const i = Math.max(0, Math.floor(off - geo.span / 2));
    const x = geo.X(l.sim.carCoord(i));
    ref.current.setLookAt(x - 7.5, 3.6, l.z + 7.5, x + 0.5, 1.1, l.z, true);
  });

  return <CameraControls ref={ref} makeDefault minDistance={2.5} maxDistance={420} maxPolarAngle={Math.PI * 0.495} dollyToCursor smoothTime={0.35} />;
}

function Lights({ length, depth, shadows }) {
  const half = Math.max(70, length / 2 + 25);
  return (
    <>
      <ambientLight intensity={0.42} />
      <hemisphereLight args={["#f3f6fa", "#8a8173", 0.95]} />
      <directionalLight
        castShadow={shadows}
        position={[-30, 80, 26]}
        intensity={1.75}
        color="#fffaf2"
        shadow-mapSize={[4096, 4096]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.04}
        shadow-camera-left={-half}
        shadow-camera-right={half}
        shadow-camera-top={depth / 2 + 25}
        shadow-camera-bottom={-depth / 2 - 25}
        shadow-camera-near={1}
        shadow-camera-far={260}
      />
      <directionalLight position={[50, 30, -40]} intensity={0.55} color="#dbe7ff" />
    </>
  );
}

function Scene3D({ lines, quality, carColor, showLabels, selected, onSelect, playingRef, speedRef, camCmd, follow, groupHex, onDecline }) {
  const high = quality === "high";
  const shadows = quality !== "low";
  const length = lines.reduce((m, l) => Math.max(m, lineGeometry(l.data).length), 60);
  const depth = lines.length > 1 ? 84 : 46;
  return (
    <Canvas
      shadows={shadows}
      dpr={high ? [1, 1.5] : [1, 1.25]}
      gl={{ antialias: !high, powerPreference: "high-performance", stencil: false }}
      camera={{ position: [-60, 45, 70], fov: 40, near: 0.3, far: 900 }}
      onPointerMissed={() => onSelect && onSelect(null, null)}
    >
      <PerformanceMonitor onDecline={onDecline} flipflops={2} />
      <SimDriver lines={lines} playingRef={playingRef} speedRef={speedRef} />
      <Lights length={length} depth={depth} shadows={shadows} />
      <Factory length={length} depth={depth} quality={quality} lineZ={lines.map((l) => l.z)} />
      {lines.map((l) => (
        <LineView
          key={l.data.line}
          sim={l.sim}
          data={l.data}
          z={l.z}
          carColor={carColor}
          showLabels={showLabels}
          selected={selected && selected.line === l.data.line ? selected.index : null}
          onSelect={l.onSelect}
          speedRef={speedRef}
          groupHex={groupHex}
        />
      ))}
      <CameraRig lines={lines} camCmd={camCmd} follow={follow} selected={selected} />
      {high && (
        <EffectComposer multisampling={0} enableNormalPass={false}>
          <N8AO halfRes aoRadius={1.2} distanceFalloff={0.7} intensity={1.8} quality="medium" />
          <Bloom mipmapBlur luminanceThreshold={1} luminanceSmoothing={0.25} intensity={0.85} radius={0.72} />
          <SMAA />
          <Vignette offset={0.25} darkness={0.4} />
          <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
        </EffectComposer>
      )}
    </Canvas>
  );
}

export default memo(Scene3D);
