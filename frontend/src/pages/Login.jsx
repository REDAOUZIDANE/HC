import { AlertTriangle, Eye, EyeOff, Lock, LogIn } from "lucide-react";
import { useRef, useState } from "react";
import { api } from "../lib/api";

const LAST_USER = "equiligne.lastUser";

function readLastUser() {
  try {
    return localStorage.getItem(LAST_USER) || "";
  } catch {
    return "";
  }
}

export default function Login({ onLogin, expired = false }) {
  const [username, setUsername] = useState(readLastUser);
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const pwRef = useRef(null);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.login(username.trim(), password);
      try {
        localStorage.setItem(LAST_USER, r.user);
      } catch {
        /* storage unavailable: nothing to remember */
      }
      onLogin(r.user);
    } catch (err) {
      setError(err.status === 401 || err.status === 429 ? err.message : `Connexion impossible : ${err.message}`);
      setPassword("");
      setBusy(false);
      pwRef.current?.focus();
    }
  };

  return (
    <div className="login-page">
      <div className="login-glow" aria-hidden="true" />
      <main className="login-card">
        <div className="login-brand">
          <div className="brand-mark">
            <svg width="26" height="26" viewBox="0 0 64 64" aria-hidden="true">
              <rect x="10" y="36" width="8" height="18" rx="2" fill="#338ced" />
              <rect x="22" y="26" width="8" height="28" rx="2" fill="#338ced" />
              <rect x="34" y="22" width="8" height="32" rx="2" fill="#338ced" />
              <rect x="46" y="30" width="8" height="24" rx="2" fill="#338ced" />
              <path d="M7 16h50" stroke="#e76624" strokeWidth="4" strokeLinecap="round" />
            </svg>
          </div>
          <div>
            <div className="login-name">EquiLigne</div>
            <div className="login-sub">Équilibrage des lignes HC1 · HC2</div>
          </div>
        </div>

        <h1 className="login-title">Connexion</h1>
        <p className="login-lead">Accès réservé. Saisissez l'identifiant et le mot de passe qui vous ont été communiqués.</p>

        {expired && !error && (
          <div className="login-note" role="status">
            Votre session a expiré : reconnectez-vous pour continuer.
          </div>
        )}

        <form onSubmit={submit} noValidate>
          <label className="field">
            <span className="field-label">Identifiant</span>
            <input
              className="input login-input"
              name="username"
              autoComplete="username"
              autoCapitalize="characters"
              spellCheck={false}
              autoFocus={!username}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="ex. RU00000"
              required
            />
          </label>
          <label className="field">
            <span className="field-label">Mot de passe</span>
            <span className="login-pw">
              <input
                ref={pwRef}
                className="input login-input"
                name="password"
                type={show ? "text" : "password"}
                autoComplete="current-password"
                autoFocus={!!username}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <button
                type="button"
                className="login-eye"
                onClick={() => setShow(!show)}
                aria-label={show ? "Masquer le mot de passe" : "Afficher le mot de passe"}
                title={show ? "Masquer le mot de passe" : "Afficher le mot de passe"}
              >
                {show ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </span>
          </label>

          {error && (
            <div className="login-error" role="alert">
              <AlertTriangle size={16} /> <span>{error}</span>
            </div>
          )}

          <button className="btn primary login-submit" type="submit" disabled={busy || !username.trim() || !password}>
            <LogIn size={17} /> {busy ? "Connexion…" : "Se connecter"}
          </button>
        </form>

        <div className="login-foot">
          <Lock size={13} />
          {window.location.protocol === "https:" ? "Connexion chiffrée (HTTPS) · " : ""}
          session fermée après 12 h d'inactivité
        </div>
      </main>
    </div>
  );
}
