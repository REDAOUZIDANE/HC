import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { api } from "./api";
import { useLocalState } from "./hooks";

const Ctx = createContext(null);

export function AppProvider({ children }) {
  const [meta, setMeta] = useState(null);
  const [metaError, setMetaError] = useState(null);
  const [line, setLine] = useLocalState("equiligne.line", "HC1");
  const [theme, setTheme] = useLocalState(
    "equiligne.theme",
    typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light",
  );
  const [version, setVersion] = useState(0); // bump to refresh dataset-dependent views

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  useEffect(() => {
    api
      .meta()
      .then((m) => {
        setMeta(m);
        setMetaError(null);
        if (m.lines?.length && !m.lines.find((l) => l.code === line)) setLine(m.lines[0].code);
      })
      .catch(setMetaError);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  const value = useMemo(
    () => ({ meta, metaError, line, setLine, theme, setTheme, version, refresh: () => setVersion((v) => v + 1) }),
    [meta, metaError, line, setLine, theme, setTheme, version],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp() {
  return useContext(Ctx);
}
