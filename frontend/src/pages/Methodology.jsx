import { Card, PageHeader } from "../components/ui";
import { useApp } from "../lib/AppContext";

const SECTIONS = [
  ["donnees", "1. Données EQUINOX"],
  ["diversite", "2. Diversité et véhicules types"],
  ["synoptique", "3. Ordre synoptique"],
  ["modele", "4. Modèle d'équilibrage"],
  ["objectifs", "5. Objectifs et situations"],
  ["these", "6. Modèles UNI-TC / MULTI-C"],
  ["simulation", "7. Simulation"],
  ["indicateurs", "8. Indicateurs"],
  ["glossaire", "9. Glossaire"],
];

export default function Methodology() {
  const { meta } = useApp();
  return (
    <div>
      <PageHeader
        title="Méthodologie"
        sub="Comment l'application transforme les exports EQUINOX en un modèle de ligne, calcule les situations d'équilibrage dans le respect de l'ordre synoptique des gammes et les simule."
      />
      <div className="row mb-12" style={{ gap: 6 }}>
        {SECTIONS.map(([id, label]) => (
          <a key={id} className="btn sm" href={`#${id}`}>
            {label}
          </a>
        ))}
      </div>
      <Card>
        <div className="doc">
          <h2 id="donnees">1. Données EQUINOX</h2>
          <p>
            Chaque fichier « Analyse de poste » décrit un poste : en-tête (Tdef, TTM, effectif, volumes, disponibilités, % OC, stabilité, cotation Cr,
            poids ergonomique), véhicules types (VT) avec leur charge, leur volume et leur part, puis la gamme : liste ordonnée des opérations avec rang,
            code, type, temps, condition de diversité, classe S/R et appartenance aux VT. Le code poste se lit <code>1HC1A01R</code> : ligne HC1, zone A,
            pas 01, côté R (arrière). Les côtés D (droite), A (avant), I (intérieur), G (gauche) et R (arrière) forment des voies de travail
            indépendantes le long du convoyeur.
          </p>
          <p>
            Les temps affichés par EQUINOX sont arrondis à la seconde. Pour retrouver exactement les charges VT publiées, chaque poste est calibré :
            recherche des temps les plus proches des temps arrondis (écart ≤ 0,75 s par opération, moindres carrés de norme minimale) qui reproduisent les
            charges VT. Les écarts résiduels sont affichés dans les fiches postes.
          </p>
          <div className="formula">TTM_poste = Σ_v charge_v × %v        charge_v = Σ_op temps_op × [op concerne le VT v]</div>

          <h2 id="diversite">2. Diversité et véhicules types</h2>
          <p>
            Les conditions de diversité (ex. <code>1PP2* + 1I4V*DXD05</code>) sont analysées en forme normale disjonctive : familles de véhicules (1PP2,
            1I4V, 1I4T) et attributs LCDV exclusifs (motorisation DXD : thermique, électrique, hybride ; direction DCX : à gauche, à droite). Les
            colonnes VT de la gamme permettent d'inférer, par propagation, la famille et les options de chaque VT. Les volumes de chaque famille et le
            mix des options sont déduits des volumes des opérations. Les familles sont regroupées en groupes produit séparés dans les gammes EQUINOX
            (1PP2 d'un côté, F2U-F2X = 1I4T · 1I4V de l'autre).
          </p>

          <h2 id="synoptique">3. Ordre synoptique des gammes</h2>
          <p>Toutes les situations calculées respectent les règles suivantes :</p>
          <ul>
            <li>
              <b>Unités d'affectation</b> : une opération et les opérations complémentaires (OC : déplacements, prises) qui la précèdent dans la gamme
              forment un bloc indivisible, par voie et par groupe produit.
            </li>
            <li>
              <b>Ordre</b> : sur une voie (côté) et pour un groupe produit, les unités conservent l'ordre de la gamme. Si l'unité j précède l'unité j+1,
              le poste de j est en amont ou égal au poste de j+1 : <code>pos(j) ≤ pos(j+1)</code>.
            </li>
            <li>
              <b>Voisinage</b> : une unité ne change pas de côté et reste dans une fenêtre de ±w pas autour de son poste d'origine (w = 2 par défaut),
              éventuellement dans la même zone.
            </li>
            <li>
              <b>Verrous</b> : les opérations S et SR restent à leur poste ; l'utilisateur peut verrouiller d'autres opérations. Les opérations des
              postes hors effectif (PQG, MCV, FT) ne sont pas déplacées.
            </li>
          </ul>

          <h2 id="modele">4. Modèle d'équilibrage</h2>
          <p>
            Avec ces règles, l'affectation d'une voie et d'un groupe est un découpage ordonné de la séquence des unités entre les postes de la voie.
            Chaque sous-problème est résolu exactement par programmation dynamique :
          </p>
          <div className="formula">
            {`F(j, s) = min_{s' ≤ s, s' ∈ fenêtre(j)}  F(j−1, s') + coût(j → s)
coût = w_sur · max(0, charge_s − cible)  +  w_dépl · [s ≠ origine(j)]  +  w_pic · dépassement des VT  +  w_carré · charge_s²`}
          </div>
          <p>
            Le TTM d'un poste mélange les groupes produit (moyenne pondérée par les volumes). Les groupes partagent donc la capacité du poste : ils
            sont optimisés alternativement (descente par blocs) jusqu'à stabilisation. La charge de chaque VT est suivie pour contrôler les pics
            (tolérance Tdef × (1 + t)).
          </p>

          <h2 id="objectifs">5. Objectifs et catalogue de situations</h2>
          <table className="table" style={{ maxWidth: 1000 }}>
            <thead>
              <tr>
                <th>Objectif</th>
                <th>Description</th>
              </tr>
            </thead>
            <tbody>
              {meta.objectives.map((o) => (
                <tr key={o.code}>
                  <td className="nowrap">
                    <b>{o.label}</b>
                  </td>
                  <td>{o.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            Le catalogue « Situations possibles » applique systématiquement ces objectifs avec plusieurs cibles (100 %, 95 %), cadences (Tdef ± 5 %) et
            sensibilités (fenêtre élargie, verrous levés, temps LIBRE neutralisés) aux deux lignes.
          </p>

          <h2 id="these">6. Modèles de la thèse (Belgarch, HEC Montréal, 2019)</h2>
          <h3>UNI-TC — une chaîne, plusieurs employés par station</h3>
          <div className="formula">
            {`min TC   s.c.   Σ_i k_i ≤ NE ,   nombre de stations ≥ NSmin ,   T_i / k_i ≤ TC  pour chaque station i
T_i = somme des temps des tâches consécutives affectées à la station i`}
          </div>
          <p>
            Résolution exacte : dichotomie sur TC ; pour un TC donné, un programme dynamique calcule le nombre minimal d'employés nécessaires pour
            découper la séquence. Appliqué à chaque côté de la ligne, il fournit la courbe TC(l).
          </p>
          <h3>MULTI-C — plusieurs chaînes</h3>
          <div className="formula">
            {`min Σ_c TC_c(l_c) · l_c · NU_c · TH / 3600   s.c.   Σ_c l_c ≤ NE ,  l_c ≥ NECmin_c ,  TC_c · NU_c / 3600 ≤ délai_c
mode commun : TC = max_c TC_c (cadence synchronisée)`}
          </div>

          <h2 id="simulation">7. Simulation</h2>
          <p>
            La simulation stochastique déroule la ligne cycle par cycle : chaque véhicule reçoit une famille (séquence aléatoire selon les volumes ou
            lissée) et des options tirées du mix ; à chaque poste, un VT compatible est tiré et son temps varie selon une loi lognormale (CV). Un
            opérateur en retard suit le véhicule dans la zone de glissement D ; au-delà de Tdef + D, la chaîne s'arrête. La simulation 3D utilise le
            même modèle en temps réel pour HC1 et HC2.
          </p>
          <div className="formula">
            {`fin_s = retard_s + travail_s / k_s        arrêt δ = max_s (fin_s − Tdef − D)⁺        retard_s' = (fin_s − Tdef − δ)⁺
cadence réelle = 3600 · η · véhicules / temps        η = Tdef / takt nominal`}
          </div>

          <h2 id="indicateurs">8. Indicateurs</h2>
          <table className="table" style={{ maxWidth: 1000 }}>
            <thead>
              <tr>
                <th>Indicateur</th>
                <th>Formule</th>
              </tr>
            </thead>
            <tbody>
              {meta.kpis.map((k) => (
                <tr key={k.key}>
                  <td>{k.label}</td>
                  <td className="mono">{k.formula}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h2 id="glossaire">9. Glossaire EQUINOX</h2>
          <table className="table" style={{ maxWidth: 1000 }}>
            <tbody>
              {meta.fields.map((f) => (
                <tr key={f.key}>
                  <td className="nowrap">
                    <b>{f.label}</b>
                  </td>
                  <td>{f.desc}</td>
                </tr>
              ))}
              {Object.entries(meta.kinds).map(([k, v]) => (
                <tr key={`k${k}`}>
                  <td>
                    <span className="kind">{k}</span>
                  </td>
                  <td>Type d'opération : {v}</td>
                </tr>
              ))}
              {Object.entries(meta.subkinds).map(([k, v]) => (
                <tr key={`sk${k}`}>
                  <td>
                    <span className="kind">{k}</span>
                  </td>
                  <td>{v}</td>
                </tr>
              ))}
              {Object.entries(meta.sr).map(([k, v]) => (
                <tr key={`sr${k}`}>
                  <td>
                    <span className={`sr ${k}`}>{k}</span>
                  </td>
                  <td>Classe S/R : {v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
