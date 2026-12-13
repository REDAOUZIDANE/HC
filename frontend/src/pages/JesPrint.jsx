import { Printer } from "lucide-react";
import { useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import JesSheet from "../components/jes/JesSheet";
import { Empty, ErrorBox, Loading } from "../components/ui";
import { api } from "../lib/api";
import { useFetch } from "../lib/hooks";

// Print view: one A4 landscape page per JES (station bundle or explicit ids).
export default function JesPrint() {
  const [params] = useSearchParams();
  const q = params.get("ids") ? `ids=${params.get("ids")}` : `station=${encodeURIComponent(params.get("station") || "")}`;
  const { data, error } = useFetch(() => api.jesPrint(q), [q]);

  useEffect(() => {
    document.body.classList.add("print-mode");
    return () => document.body.classList.remove("print-mode");
  }, []);

  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading label="Préparation de l'impression…" />;
  if (!data.length) return <Empty>Aucune JES pour ce poste : générez-les depuis le registre JES.</Empty>;
  return (
    <div className="jes-print">
      <div className="jes-print-bar no-print">
        <span>
          {data.length} fiche{data.length > 1 ? "s" : ""} JES — format A4 paysage
        </span>
        <button className="btn primary" onClick={() => window.print()}>
          <Printer size={15} /> Imprimer / PDF
        </button>
      </div>
      {data.map((j) => (
        <div className="jes-page" key={j.id}>
          <JesSheet jes={j} />
        </div>
      ))}
    </div>
  );
}
