# Contribuer à OxideFox

*Version française de [CONTRIBUTING.md](../CONTRIBUTING.md). En cas de
différence, la version anglaise fait foi.*

OxideFox est fait pour être construit **par des humains et des agents en
parallèle**, sans que deux contributeurs se marchent dessus.

## Le modèle des emplacements (« slots »)

OxideFox a **15 emplacements de fonctionnalités** (`m01`–`m15`). Chacun
possède ses propres fichiers, côté Rust, côté interface et dans
`docs/specs/` :

```
crates/oxidefox-daemon/src/capabilities/m01_element_stealer.rs   ← Rust
browser-ui/src/capabilities/m01-element-stealer/index.mjs          ← interface
docs/specs/m01.md                                                  ← spécification
```

La règle :

> **Ne modifiez que les fichiers de votre emplacement.** Pas le module Rust,
> le module d'interface ou la spécification d'un autre. Les fichiers communs
> (`slot-registry.mjs`, `CapabilityRegistry`, `lib.rs`) demandent d'abord une
> proposition.

La CI le vérifie avec `scripts/check-slot-boundaries.mjs`.

## Premiers pas (5 minutes)

1. Choisissez un emplacement libre dans le tableau du [README](../README.md),
   ou ouvrez une [proposition](../.github/ISSUE_TEMPLATE/capability_proposal.yml).
2. Réservez-le dans le ticket correspondant (`[m01]` … `[m15]`).
3. Travaillez seulement dans ses **fichiers autorisés**.
4. Lancez `bash scripts/verify.sh` : tout doit être vert. Le script inclut
   `node scripts/lint-js.mjs` (JSDoc sur chaque export, pas d'`eval`, pas
   d'`innerHTML` dans l'interface, pas de `console.log`, pas d'espaces en fin
   de ligne).
5. Ouvrez une PR qui cite votre ticket (`Closes #<numéro>`).

## Règles du dépôt

- **Aucune dépendance externe** : Rust n'utilise que `std`, l'interface se
  teste avec `node --test`, sans `npm install`.
- **Rust minimal** : le `rust-version` de `Cargo.toml` (1.82, vérifié en
  CI). OxideFox livre des binaires : on le monte quand une fonction récente
  de la bibliothèque standard en vaut la peine, jamais au-delà du Rust de
  Debian stable.
- `execute_sample` reste **déterministe et hors ligne**.
- Le contrat JSON-RPC ne change pas de forme (on ajoute, on ne casse pas).
- `cargo fmt`, documentation et commentaires du code **en anglais**, JSDoc
  sur chaque export.

## Environnement

```bash
cargo test --workspace --offline          # Rust, sans réseau
node --test browser-ui/tests/*.test.mjs   # interface, sans réseau
bash scripts/verify.sh                    # tout, comme la CI
```

Sous Windows, ces commandes marchent dans Git Bash ; `scripts/verify.sh`
n'exige ni `npm` ni accès à crates.io.

## Le labo mémoire

`.github/workflows/memory-lab.yml` compare OxideFox à Brave sur la même
machine Windows. Il se lance à chaque PR qui touche aux réglages de
mémoire, aux scripts du labo ou au nettoyeur Windows, et à la main
(Actions › Memory lab › Run workflow). Il tient en cinq minutes (issue #2).
Les résultats de chaque tour sont dans `docs/MEMORY-LAB.md`.

**Ajouter une ligne** (un levier = une ligne) : copier une ligne de
`scripts/lab-rows.json` (les jobs `warm` et `measure` lisent cette liste),
avec un nouvel `id`. `against` nomme le navigateur mesuré à côté
d'OxideFox : `Brave` par défaut, ou `Edge`, `Chrome`, `Firefox` (déjà sur
la machine Windows de GitHub). `"manual": true` réserve la ligne aux
lancements à la main avec *more browsers* coché ; *only* ne lance que les
lignes dont l'id contient un mot (`firefox`), pour remesurer un seul
navigateur. `workload` vaut `six`, `mixed20` ou `browse`. `args` contient les
options de `scripts/browser-e2e.mjs` qui forment le levier ; `admin`
contient des stratégies d'administrateur en JSON. Une ligne qui a l'un des
deux est un **levier** ; sans aucun des deux, c'est une **référence** (ce
qui est livré). Retirer la ligne une fois son verdict écrit dans
`docs/MEMORY-LAB.md`.

**Lire le résultat** dans les annotations du job de synthèse :
- `lab <id>` : médianes, minimum et maximum sur trois jobs, face à Brave,
  et le CPU au repos.
- `lab verdict <id>` : **gain** seulement si le plus haut chiffre du levier
  reste sous le plus bas de la référence. Sinon, **pas de conclusion**.
- `lab json` et l'artefact `lab-summary.json` : les mêmes chiffres, en
  nombres.
- `report`, `idle CPU`, `profile`, `modules` : rapports mémoire de Gecko,
  CPU par processus, modules système chargés et taille de la session.

Aucun chiffre n'entre dans le README ou une note de version sans verdict
**gain**. En local : `node scripts/memory-lab.mjs lab.log`.

## Ajouts courants

- **Un raccourci de recherche** (`@alias`) : `SEARCH_SHORTCUTS` dans
  `crates/oxidefox-cli/src/personalize/search.rs` et le même alias dans `KEYWORDS`
  de `browser-ui/src/hud/start-model.mjs`. Les tests vérifient que les deux
  listes concordent.
- **Une liste uBlock Origin** pour le bloqueur Maximum : `MAX_BLOCKER_LISTS`
  dans `personalize/blocker.rs` ; l'identifiant doit exister dans `assets.json` de
  uBlock (copie figée `UBLOCK_CATALOG` dans les tests).
- **Un réglage** : le champ dans `Config` avec sa valeur par défaut, une
  `KeyDoc`, les libellés fr/en dans `browser-ui/src/hud/settings-model.mjs` et
  une ligne dans le tableau des réglages de [USAGE.md](USAGE.md#personalise-it). S'il peut abaisser une
  protection, ajoutez-le à `config::weakened()` (et à `weakenedKeys` côté
  interface) : OxideFox demandera alors confirmation.
- **Une connexion réseau** : une ligne dans [PRIVACY.md](PRIVACY.md). Aucune
  connexion silencieuse.
- **Une méthode `browser.*`** : la route dans `browser_host.rs` et une ligne
  dans [API.md](API.md) (un test le vérifie).

## Commits et PR

- Des commits courts qui disent *quoi* et *pourquoi*.
- Une modification logique par PR.
- Jamais de fusion si `scripts/verify.sh` n'est pas vert.
- Notes de version : les premières puces sont celles que l'avis de mise à
  jour affiche ; un correctif de sécurité se signale par « Correctif de
  sécurité : », un identifiant MFSA ou CVE.

## Versions et calendrier

Les étiquettes suivent SemVer, `vMAJEUR.MINEUR.CORRECTIF-preview.N` :

- `MINEUR` monte pour une version de fonctions : nouveautés, défauts
  changés (avec la puce « Rétablir » des notes), une clé de `config.json`
  renommée ou retirée (annoncée une version mineure avant, comme l'API).
- `CORRECTIF`, ou `N` tant que c'est une préversion, monte pour les
  correctifs seuls et les versions « moteur seul » (un nouveau Gecko et
  rien d'autre : `engine-release.yml` l'étiquette tout seul).
- `MAJEUR` passe à 1 à la fin de la préversion : quand les binaires Windows
  sont signés et qu'une version a été vérifiée sur un vrai PC Windows 11.

Le moteur suit le calendrier de Mozilla (une version de Firefox toutes les
quatre semaines, des correctifs de sécurité entre deux) : la veille
quotidienne ouvre la PR le jour de la sortie, et la version « moteur seul »
part dès que ses tests sur le vrai navigateur sont verts, visée sous trois
jours pour un correctif de sécurité. Les versions de fonctions n'ont pas de
date : elles partent quand le changelog le vaut et que la CI est verte.

## Code de conduite

En participant, vous acceptez le [Code de conduite](../CODE_OF_CONDUCT.md).
