import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";
import { ErrorBox, Loading } from "./components/ui";
import { useApp } from "./lib/AppContext";
import Analyses from "./pages/Analyses";
import Balancing from "./pages/Balancing";
import BestSolution from "./pages/BestSolution";
import Dashboard from "./pages/Dashboard";
import ImportPage from "./pages/ImportPage";
import JesEditor from "./pages/JesEditor";
import JesPrint from "./pages/JesPrint";
import JesRegistry from "./pages/JesRegistry";
import Methodology from "./pages/Methodology";
import ScenarioDetail from "./pages/ScenarioDetail";
import Scenarios from "./pages/Scenarios";
import Simulation from "./pages/Simulation";
import StationDetail from "./pages/StationDetail";
import Stations from "./pages/Stations";
import Synoptique from "./pages/Synoptique";

// The 3D page (three.js, postprocessing) is loaded on demand.
const Simulation3D = lazy(() => import("./pages/Simulation3D"));

export default function App() {
  const { meta, metaError } = useApp();
  if (metaError) {
    return (
      <div style={{ padding: 40, maxWidth: 720 }}>
        <ErrorBox error={metaError} />
        <p className="muted">
          Le serveur Flask ne répond pas. Lancez <code>python backend/app.py</code> (port 5000) puis rechargez la page.
        </p>
      </div>
    );
  }
  if (!meta) return <Loading label="Connexion au serveur…" />;
  return (
    <Routes>
      <Route path="jes/impression" element={<JesPrint />} />
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="postes" element={<Stations />} />
        <Route path="postes/:id" element={<StationDetail />} />
        <Route path="synoptique" element={<Synoptique />} />
        <Route path="import" element={<ImportPage />} />
        <Route path="equilibrage" element={<Balancing />} />
        <Route path="meilleure-solution" element={<BestSolution />} />
        <Route path="jes" element={<JesRegistry />} />
        <Route path="jes/:id" element={<JesEditor />} />
        <Route path="scenarios" element={<Scenarios />} />
        <Route path="scenarios/:id" element={<ScenarioDetail />} />
        <Route path="analyses" element={<Analyses />} />
        <Route path="simulation" element={<Simulation />} />
        <Route
          path="simulation-3d"
          element={
            <Suspense fallback={<Loading label="Chargement du moteur 3D…" />}>
              <Simulation3D />
            </Suspense>
          }
        />
        <Route path="methodologie" element={<Methodology />} />
        <Route path="*" element={<Dashboard />} />
      </Route>
    </Routes>
  );
}
