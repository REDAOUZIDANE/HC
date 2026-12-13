import {
  Activity,
  BookOpen,
  Boxes,
  ClipboardList,
  FileImage,
  GitBranch,
  Layers,
  LayoutDashboard,
  LogOut,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  SlidersHorizontal,
  Sun,
  TrendingUp,
  Trophy,
  Upload,
  UserRound,
} from "lucide-react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useApp } from "../lib/AppContext";
import { useAuth } from "../lib/auth";
import { useLocalState } from "../lib/hooks";
import { Segmented } from "./ui";

const NAV = [
  { section: "Pilotage" },
  { to: "/", label: "Tableau de bord", icon: LayoutDashboard, end: true },
  { section: "Données EQUINOX" },
  { to: "/postes", label: "Analyse des postes", icon: ClipboardList },
  { to: "/synoptique", label: "Synoptique des gammes", icon: GitBranch },
  { to: "/import", label: "Import EQUINOX", icon: Upload },
  { section: "Équilibrage" },
  { to: "/meilleure-solution", label: "Meilleure solution", icon: Trophy },
  { to: "/equilibrage", label: "Optimiseur", icon: SlidersHorizontal },
  { to: "/scenarios", label: "Situations possibles", icon: Layers },
  { to: "/analyses", label: "Analyses & modèles", icon: TrendingUp },
  { section: "Simulation" },
  { to: "/simulation", label: "Simulation stochastique", icon: Activity },
  { to: "/simulation-3d", label: "Simulation 3D", icon: Boxes },
  { section: "Postes de travail" },
  { to: "/jes", label: "Fiches JES", icon: FileImage },
  { section: "Référentiel" },
  { to: "/methodologie", label: "Méthodologie", icon: BookOpen },
];

export default function Layout() {
  const { meta, line, setLine, theme, setTheme } = useApp();
  const { user, logout } = useAuth();
  const [collapsed, setCollapsed] = useLocalState("equiligne.nav", false);
  const location = useLocation();
  const flush = location.pathname.startsWith("/simulation-3d");
  const ds = meta?.dataset;
  const lines = meta?.lines || [];

  return (
    <div className={`shell ${collapsed ? "collapsed" : ""}`}>
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <svg width="22" height="22" viewBox="0 0 64 64" aria-hidden="true">
              <rect x="10" y="36" width="8" height="18" rx="2" fill="#338ced" />
              <rect x="22" y="26" width="8" height="28" rx="2" fill="#338ced" />
              <rect x="34" y="22" width="8" height="32" rx="2" fill="#338ced" />
              <rect x="46" y="30" width="8" height="24" rx="2" fill="#338ced" />
              <path d="M7 16h50" stroke="#e76624" strokeWidth="4" strokeLinecap="round" />
            </svg>
          </div>
          <div className="brand-text">
            <div className="brand-name">EquiLigne</div>
            <div className="brand-sub">Équilibrage HC · {ds?.plant || "KE4"}</div>
          </div>
        </div>
        <nav>
          {NAV.map((item, i) =>
            item.section ? (
              <div className="nav-section" key={`s${i}`}>
                {item.section}
              </div>
            ) : (
              <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`} title={item.label}>
                <item.icon size={17} />
                <span className="nav-label">{item.label}</span>
              </NavLink>
            ),
          )}
        </nav>
        <div className="sidebar-foot nav-label">
          Flask · React · SQLite · Three.js
          <br />
          Modèles UNI-TC / MULTI-C (Belgarch, 2019)
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <button className="btn ghost icon" onClick={() => setCollapsed(!collapsed)} title={collapsed ? "Déplier le menu" : "Replier le menu"}>
            {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </button>
          {lines.length > 0 && (
            <Segmented value={line} onChange={setLine} options={lines.map((l) => ({ value: l.code, label: l.code }))} />
          )}
          {ds && (
            <div className="dataset-chip">
              <span>
                Usine <b>{ds.plant}</b>
              </span>
              <span>·</span>
              <span>
                Hypothèse <b>{ds.hypothese}</b>
              </span>
              <span>·</span>
              <span>
                Programme <b>{ds.programme}</b>
              </span>
              <span>·</span>
              <span>
                Tdef <b>{lines.find((l) => l.code === line)?.tdef ?? "—"} s</b>
              </span>
            </div>
          )}
          <div className="spacer" />
          <button className="btn ghost icon" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} title="Basculer le thème">
            {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          {user && (
            <>
              <span className="user-chip" title="Utilisateur connecté">
                <UserRound size={16} />
                <b className="user-name">{user}</b>
              </span>
              <button className="btn ghost icon" onClick={logout} title="Se déconnecter" aria-label="Se déconnecter">
                <LogOut size={18} />
              </button>
            </>
          )}
        </header>
        <main className={`content ${flush ? "flush" : ""}`}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
