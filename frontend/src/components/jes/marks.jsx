// Vector marks shared by the JES sheet and the photo annotator: key-point legend icons and
// photo annotations (circles, arrows, pictograms, numbers).  Coordinates of annotations are
// normalised: x, y in [0, 1] of the photo width / height, sizes relative to the photo width.

export const KEY_TYPES = [
  { value: "securite", label: "Sécurité / Ergonomie" },
  { value: "qualite", label: "Qualité" },
  { value: "metier", label: "Métier" },
  { value: "couts", label: "Coûts" },
  { value: "environnement", label: "Environnement" },
];

export function KeyIcon({ type, size = 16, title }) {
  const s = size;
  let shape = null;
  if (type === "securite") {
    shape = (
      <>
        <rect x={1} y={1} width={14} height={14} rx={2} fill="#1aa33a" />
        <path d="M6.5 3.5h3v3h3v3h-3v3h-3v-3h-3v-3h3z" fill="#fff" />
      </>
    );
  } else if (type === "qualite") {
    shape = <path d="M8 0.8 15.2 8 8 15.2 0.8 8Z" fill="#d7262c" stroke="#7a1015" strokeWidth={0.6} />;
  } else if (type === "metier") {
    shape = (
      <>
        <path d="M8 1 15 14.5H1Z" fill="#f2b705" stroke="#6b5000" strokeWidth={0.6} />
        <text x={8} y={12.6} textAnchor="middle" fontSize={7.5} fontWeight={800} fill="#2a2000">
          M
        </text>
      </>
    );
  } else if (type === "couts") {
    shape = (
      <>
        <circle cx={8} cy={8} r={7.2} fill="#18b6d6" />
        <text x={8} y={11.2} textAnchor="middle" fontSize={9} fontWeight={800} fill="#fff">
          €
        </text>
      </>
    );
  } else {
    shape = (
      <>
        <circle cx={8} cy={8} r={7.2} fill="#e9f7e8" stroke="#2e9a3a" strokeWidth={1} />
        <path d="M4.6 9.6 8 3.8l3.4 5.8M5.4 11.6h5.2" fill="none" stroke="#2e9a3a" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
      </>
    );
  }
  return (
    <svg width={s} height={s} viewBox="0 0 16 16" role="img" aria-label={title || type} style={{ flex: "none", display: "inline-block", verticalAlign: "middle" }}>
      <title>{title || KEY_TYPES.find((k) => k.value === type)?.label}</title>
      {shape}
    </svg>
  );
}

export const TOOLS = [
  { value: "select", label: "Sélection / déplacement" },
  { value: "circle-ok", label: "Cercle vert (zone OK)" },
  { value: "circle-nok", label: "Cercle rouge (NOK)" },
  { value: "arrow-ok", label: "Flèche verte" },
  { value: "arrow-nok", label: "Flèche rouge" },
  { value: "icon-clic", label: "Picto : clic / encliquetage" },
  { value: "icon-lock", label: "Picto : verrouillage" },
  { value: "icon-eye", label: "Picto : contrôle visuel" },
  { value: "icon-torque", label: "Picto : serrage au couple" },
  { value: "icon-ok", label: "Picto : OK" },
  { value: "icon-nok", label: "Picto : NOK" },
  { value: "number", label: "Numéro de phase" },
];

const GREEN = "#22c51f";
const RED = "#e5242b";

function Glyph({ kind, cx, cy, r }) {
  const k = r / 10; // glyph drawn in a 20×20 box centred on (cx, cy)
  const T = (x, y) => `${cx + (x - 10) * k},${cy + (y - 10) * k}`;
  if (kind === "lock") {
    return (
      <g>
        <path d={`M${T(6.2, 9)} L${T(6.2, 6.4)} A${3.8 * k},${3.8 * k} 0 0 1 ${T(13.8, 6.4)} L${T(13.8, 9)}`} fill="none" stroke="#3a3a3a" strokeWidth={1.6 * k} />
        <rect x={cx - 5.4 * k} y={cy - 1.2 * k} width={10.8 * k} height={8.4 * k} rx={1.2 * k} fill="#f2c200" stroke="#3a3a3a" strokeWidth={0.9 * k} />
        <circle cx={cx} cy={cy + 2.6 * k} r={1.2 * k} fill="#3a3a3a" />
      </g>
    );
  }
  if (kind === "eye") {
    return (
      <g>
        <path d={`M${T(3, 10)} Q${T(10, 3)} ${T(17, 10)} Q${T(10, 17)} ${T(3, 10)} Z`} fill="#fff" stroke="#3a3a3a" strokeWidth={1.1 * k} />
        <circle cx={cx} cy={cy} r={3 * k} fill="#3d86c6" />
        <circle cx={cx} cy={cy} r={1.4 * k} fill="#111" />
      </g>
    );
  }
  if (kind === "clic") {
    return (
      <g fill="none" stroke="#2b2b2b" strokeLinecap="round">
        <rect x={cx - 6.5 * k} y={cy - 3 * k} width={7 * k} height={6 * k} rx={1 * k} fill="#2e7d32" stroke="none" />
        <path d={`M${T(13, 7)} Q${T(15, 10)} ${T(13, 13)}`} strokeWidth={1.3 * k} />
        <path d={`M${T(15.5, 5)} Q${T(18.5, 10)} ${T(15.5, 15)}`} strokeWidth={1.3 * k} />
      </g>
    );
  }
  if (kind === "torque") {
    return (
      <text x={cx} y={cy + 3.6 * k} textAnchor="middle" fontSize={10.5 * k} fontWeight={800} fill="#2b2b2b" fontFamily="Arial, sans-serif">
        Nm
      </text>
    );
  }
  if (kind === "ok") {
    return <path d={`M${T(5, 10.5)} L${T(8.6, 14)} L${T(15, 6.5)}`} fill="none" stroke={GREEN} strokeWidth={2.6 * k} strokeLinecap="round" strokeLinejoin="round" />;
  }
  if (kind === "nok") {
    return <path d={`M${T(6, 6)} L${T(14, 14)} M${T(14, 6)} L${T(6, 14)}`} fill="none" stroke={RED} strokeWidth={2.6 * k} strokeLinecap="round" />;
  }
  return null;
}

// One annotation in photo coordinates (W × H natural size).
export function Annotation({ a, W, H, selected, onPointerDown }) {
  const sw = Math.max(1.5, W * 0.011);
  const color = a.type.endsWith("nok") ? RED : GREEN;
  const common = { onPointerDown, style: onPointerDown ? { cursor: "move" } : undefined };
  const halo = selected ? { filter: "drop-shadow(0 0 3px #1e88ff) drop-shadow(0 0 3px #1e88ff)" } : undefined;
  if (a.type.startsWith("circle")) {
    return (
      <g {...common} style={{ ...common.style, ...halo }}>
        <ellipse cx={a.x * W} cy={a.y * H} rx={a.r * W} ry={(a.ry ?? a.r) * W} fill="none" stroke={color} strokeWidth={sw * 1.1} />
        <ellipse cx={a.x * W} cy={a.y * H} rx={a.r * W} ry={(a.ry ?? a.r) * W} fill="transparent" stroke="transparent" strokeWidth={sw * 4} />
      </g>
    );
  }
  if (a.type.startsWith("arrow")) {
    const x1 = a.x * W;
    const y1 = a.y * H;
    const x2 = a.x2 * W;
    const y2 = a.y2 * H;
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const L = sw * 4.2;
    const p1 = `${x2 - L * Math.cos(ang - 0.42)},${y2 - L * Math.sin(ang - 0.42)}`;
    const p2 = `${x2 - L * Math.cos(ang + 0.42)},${y2 - L * Math.sin(ang + 0.42)}`;
    return (
      <g {...common} style={{ ...common.style, ...halo }}>
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={sw} strokeLinecap="round" />
        <polygon points={`${x2},${y2} ${p1} ${p2}`} fill={color} />
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={sw * 5} />
      </g>
    );
  }
  const r = ((a.s || 0.14) * W) / 2;
  const cx = a.x * W;
  const cy = a.y * H;
  if (a.type === "number") {
    return (
      <g {...common} style={{ ...common.style, ...halo }}>
        <circle cx={cx} cy={cy} r={r} fill="#1d1d1d" stroke="#fff" strokeWidth={r * 0.14} />
        <text x={cx} y={cy + r * 0.38} textAnchor="middle" fontSize={r * 1.1} fontWeight={800} fill="#fff" fontFamily="Arial, sans-serif">
          {a.n ?? 1}
        </text>
      </g>
    );
  }
  const kind = a.type.replace("icon-", "");
  const ring = kind === "ok" ? GREEN : kind === "nok" ? RED : "#3a3a3a";
  return (
    <g {...common} style={{ ...common.style, ...halo }}>
      <circle cx={cx} cy={cy} r={r} fill="#fff" stroke={ring} strokeWidth={r * 0.12} />
      <Glyph kind={kind} cx={cx} cy={cy} r={r * 0.78} />
    </g>
  );
}

// Photo + annotations scaled together to fit the box (uniform scale, centred).
export function AnnotatedPhoto({ src, width, height, annotations = [], className = "", onLoadSize, children }) {
  const W = width || 1000;
  const H = height || 750;
  return (
    <svg className={className} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="img">
      <image
        href={src}
        x={0}
        y={0}
        width={W}
        height={H}
        preserveAspectRatio="xMidYMid meet"
        onLoad={(e) => {
          if (onLoadSize && (!width || !height)) {
            const img = new Image();
            img.onload = () => onLoadSize(img.naturalWidth, img.naturalHeight);
            img.src = e.target.href?.baseVal || src;
          }
        }}
      />
      {annotations.map((a, i) => (
        <Annotation key={i} a={a} W={W} H={H} />
      ))}
      {children}
    </svg>
  );
}
