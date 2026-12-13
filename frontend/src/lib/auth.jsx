import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { ErrorBox, Loading } from "../components/ui";
import Login from "../pages/Login";
import { api, UNAUTHORIZED_EVENT } from "./api";

const AuthCtx = createContext({ user: null, logout: () => {} });

// Shows the sign-in page until the server confirms an open session; any 401 from the API
// (session expired, credentials changed) brings the sign-in page back on the same URL.
export function AuthGate({ children }) {
  const [state, setState] = useState({ status: "checking" });

  const check = useCallback(() => {
    setState({ status: "checking" });
    api
      .me()
      .then((r) => setState(r.user ? { status: "in", user: r.user } : { status: "out" }))
      .catch((error) => setState({ status: "error", error }));
  }, []);

  useEffect(() => {
    check();
    const onUnauthorized = () => setState((s) => (s.status === "in" ? { status: "out", expired: true } : s));
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, [check]);

  const logout = useCallback(() => {
    api
      .logout()
      .catch(() => {})
      .finally(() => setState({ status: "out" }));
  }, []);

  const value = useMemo(() => ({ user: state.user || null, logout }), [state.user, logout]);

  if (state.status === "checking") return <Loading label="Connexion au serveur…" />;
  if (state.status === "error") {
    return (
      <div style={{ padding: 40, maxWidth: 720 }}>
        <ErrorBox error={state.error} />
        <p className="muted">Le serveur EquiLigne ne répond pas. Vérifiez qu'il est démarré puis rechargez la page.</p>
        <button className="btn" onClick={check}>
          Réessayer
        </button>
      </div>
    );
  }
  if (state.status === "out") {
    return <Login expired={state.expired} onLogin={(user) => setState({ status: "in", user })} />;
  }
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth() {
  return useContext(AuthCtx);
}
