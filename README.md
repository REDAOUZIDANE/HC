# EquiLigne — équilibrage des lignes HC1 / HC2

Application web d'analyse des postes EQUINOX, d'équilibrage de ligne respectant l'ordre synoptique des gammes,
de catalogue de situations, de modèles UNI-TC / MULTI-C (Belgarch, 2019) et de simulation (stochastique et 3D).

- Back-end : Flask (Python) + SQLite (`backend/instance/equiligne.db`)
- Front-end : React + Vite, 3D avec three.js / react-three-fiber

## Lancer l'application

Double-cliquez sur `run_app.bat` (ou lancez-le depuis un terminal). Il crée l'environnement Python et construit
l'interface au premier lancement, démarre le serveur et ouvre http://127.0.0.1:5000.

Lancement manuel :

```powershell
cd backend
.\.venv\Scripts\python.exe app.py        # API + interface construite sur http://127.0.0.1:5000
```

Mode développement de l'interface (rechargement à chaud, proxy `/api` vers le port 5000) :

```powershell
cd frontend
npm run dev                               # http://localhost:5173
```

Après une modification du front-end, reconstruisez-le avec `npm run build` pour que Flask serve la nouvelle version.

## Accès et partage

L'application demande un identifiant et un mot de passe (un compte partagé). Le mot de passe n'est stocké que sous
forme de hachage ; la session se ferme après 12 h d'inactivité et 8 essais erronés bloquent l'adresse 15 min.
Pour changer les identifiants :

```powershell
cd backend
.\.venv\Scripts\python.exe set_password.py NOUVEL_IDENTIFIANT   # puis redémarrer le serveur
```

**Partager avec d'autres personnes** : double-cliquez sur `partager.bat`. La fenêtre démarre le serveur, crée un
lien public HTTPS (Cloudflare Tunnel, sans compte), le copie dans le presse-papiers et l'enregistre dans
`LIEN_PARTAGE.txt`. Elle redémarre le serveur ou recrée le lien s'ils s'arrêtent. Fermez-la (ou lancez
`arreter_partage.bat`) pour arrêter le partage.

**Lien permanent (GitHub)** : lancez une seule fois `lien_permanent.bat`. Il vous connecte à votre compte GitHub,
crée le dépôt public `equiligne`, qui ne contient **qu'une page de redirection** (aucune donnée de l'usine), et
l'active sur GitHub Pages. Il active aussi le démarrage automatique du partage à l'ouverture de la session
Windows. L'adresse `https://<compte>.github.io/equiligne/` ne change plus : à chaque nouveau lien Cloudflare,
la fenêtre de partage met à jour la redirection. GitHub n'exécute pas l'application, qui reste sur ce PC. Le
lien fonctionne donc tant que le PC est allumé, avec la session ouverte et une connexion internet.

**Serveur en ligne permanent (Render, sans le PC)** : le fichier `render.yaml` décrit le serveur. Il est construit
avec le `Dockerfile`, toujours allumé, et ses données sont gardées sur un disque persistant.
1. Sur https://render.com : créez un compte avec « GitHub », puis *New → Blueprint* et choisissez ce dépôt.
2. Saisissez `EQUILIGNE_USER` et `EQUILIGNE_PASSWORD` (identifiant et mot de passe de l'application), puis *Apply*.
3. Le serveur est prêt à l'adresse `https://equiligne-hc.onrender.com`. Ouvrez-le et connectez-vous.
4. Sur le PC, dans *Import EQUINOX → Sauvegarde complète*, cliquez *Télécharger la sauvegarde*. Sur le serveur
   Render, cliquez *Restaurer une sauvegarde* et choisissez ce fichier.

La sauvegarde contient la base, les photos des JES, les exports EQUINOX et le layout. Elle ne passe pas par GitHub.
Ensuite, chaque `git push` sur `main` met à jour le serveur ; les données du disque sont conservées.

Sur le réseau local uniquement : `set EQUILIGNE_HOST=0.0.0.0` avant `python app.py`, puis
`http://<adresse IP du PC>:5000` (autoriser Python dans le pare-feu Windows).

## Données

Au premier démarrage, les exports EQUINOX de `backend/data/equinox/HC1` et `HC2` sont importés et le catalogue
de situations (S0–S12) est calculé pour chaque ligne. La page « Import EQUINOX » permet de mettre à jour des
postes (fusion dans le dossier de référence) ou de remplacer tout le jeu de données.

> Les exports EQUINOX, le layout et les photos JES de l'usine ne sont **pas** dans le dépôt Git (données
> confidentielles). Placez les CSV EQUINOX dans `backend/data/equinox/` (ou importez-les depuis la page
> « Import EQUINOX »), puis créez l'accès avec `python set_password.py` : sans fichier `instance/auth.json`,
> personne ne peut se connecter.

## Meilleure solution

Page « Meilleure solution » (menu Équilibrage). Toutes les situations (catalogue S0–S12, situations enregistrées
et 8 variantes robustes R1–R8 calculées à la volée) sont simulées dans les mêmes conditions aléatoires
(dérive D, variabilité CV, séquencement, réplications), puis classées selon vos priorités : débit, productivité
(véh/h par opérateur), stabilité (part du temps en arrêt chaîne) et nombre de transferts. Les filtres « effectif
constant », « cadence nominale » et « hors modèles théoriques » sont actifs par défaut : S8/S9 changent la cadence
et S11/S12 neutralisent les temps LIBRE, ils ne sont donc pas directement applicables sur la ligne.

Depuis la solution retenue : l'enregistrer, l'ouvrir en 3D (« Les deux meilleures en 3D ») ou ouvrir les fiches
JES des postes concernés par les transferts.

## Fiches JES

Menu « Postes de travail → Fiches JES ». Les fiches reprennent le modèle de l'usine (numéro
`KE-P21-HC1-17R-JES n`, hauteurs de travail, alertes, EPI, phases / points clés, illustrations, signatures,
historique des modifications).

- **JES de l'usine** : bouton « Importer des JES Excel (usine) », ou en ligne de commande
  `flask --app app import-jes C:\chemin\vers\HC1` (dossiers parcourus récursivement). Un classeur par poste
  (feuilles `JES1`…`JESn`, `Chronologie`, `EXTRACTION EQUINOX`). Chaque feuille garde son numéro officiel, ses
  phases, points clés, EPI, temps, signatures, historique et référence. Ses illustrations sont reconstruites :
  photo et pictogrammes assemblés, cercles et flèches redevenus annotations modifiables. La fiche est
  rattachée aux opérations dont les codes figurent dans son en-tête (ou dans la `Chronologie`), sur le poste où
  la gamme actuelle les place. Elle remplace les brouillons de ces opérations. Réimporter un classeur met
  ses feuilles à jour sans doublon.
- **Génération automatique** : toutes les autres opérations (et toute la ligne HC2) reçoivent automatiquement
  un brouillon depuis la gamme EQUINOX, au démarrage et après chaque import EQUINOX. Les points clés proposés
  sont en italique : relisez-les avant validation.
- **Photos** : glisser-déposer ou bouton dans chaque case ; les photos sont réduites à 1600 px avant envoi et
  stockées dans `backend/instance/uploads/jes`. Le bouton « Annoter » ajoute cercles OK/NOK, flèches,
  pictogrammes (clic, verrouillage, contrôle visuel, couple, OK/NOK) et numéros de phase.
- **Situation d'équilibrage** : le registre affiche les postes tels qu'ils seraient avec une situation donnée
  (opérations reçues / cédées). « Appliquer » rattache les fiches à leur nouveau poste, les renumérote,
  incrémente la version et les repasse en brouillon.
- **Impression** : format A4 paysage, une fiche par page (bouton « Imprimer » ou « Imprimer / PDF »).

Sans JES usine importée, le poste `1HC1E17R` contient un exemple complet (JES 1 avec ses 5 photos annotées).

## Simulation 3D

La scène reproduit l'atelier (plancher bois mobile, caisses sans portes, potences outils, flexibles spiralés,
panneaux de poste, tableaux JES bleus, charpente, éclairage). Le bouton « Indicateurs » affiche les couleurs
de saturation et les zones de glissement ; « Vue réaliste » les masque. Cliquer un opérateur, un panneau de poste
ou un tableau JES ouvre la fiche du poste et la liste de ses JES. Les URL `?view=ALL&HC1=<id>&HC2=<id>` ouvrent
directement une situation par ligne.

## Tests

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -q
```
