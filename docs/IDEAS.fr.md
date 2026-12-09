# Les 100 idées — suivi

La liste des 100 idées proposées pour OxideFox, et où en est chacune.
Un point n'est coché que s'il est fait **et vérifié** (tests, `verify.sh`, CI).

| Marque | Sens |
|---|---|
| ✅ | fait dans cette série, avec des tests |
| ◐ | en partie fait : ce qui manque est écrit à côté |
| ▣ | existait déjà dans OxideFox avant cette série (pas refait) |
| ○ | à faire |
| ⚠️ | demande un vrai Windows ou un service extérieur : ne peut être prouvé ici que partiellement |

## Recherche

| # | Idée | État |
|---|---|---|
| 1 | Réponses instantanées hors ligne (calculs, unités, heure) | ✅ `instant-model.mjs` |
| 2 | Recherche dans le texte des onglets ouverts | ✅ onglets chargés seulement (un onglet en veille n'est pas réveillé) |
| 3 | Mémoire de lecture avec durée de vie | ○ |
| 4 | Bangs personnalisés | ✅ Réglages → *Vos bangs* ; les bangs intégrés ne peuvent pas être remplacés |
| 5 | Sources crates.io, PyPI, docs.rs, arXiv, OSM | ◐ crates.io, arXiv, OpenStreetMap ; PyPI et docs.rs restent à faire |
| 6 | Réponse en tête (« En bref ») | ✅ |
| 7 | Opérateurs after:, lang:, type:, -site: | ✅ `after:`, `lang:`, `type:`, `-site:` (avec `site:` et `-mot`) |
| 8 | Favoris tolérants aux fautes | ✅ |
| 9 | Lentilles (Quotidien, Développeur, Savoir, Lieux) | ✅ |
| 10 | Banc de pertinence en CI | ✅ nDCG@10 fusionné 0,84 contre 0,72 pour la meilleure source seule |

## Mémoire

| # | Idée | État |
|---|---|---|
| 11 | Veille intelligente des onglets | ✅ les moins récemment utilisés d'abord ; jamais épinglés, sonores, en partage ou avec un texte non envoyé (la veille par délai ▣ existait) |
| 12 | Mémoire par onglet dans le HUD + bouton libérer | ◐ *Free Memory Now* ; la mémoire d'un onglet n'est pas lisible par une extension (seul `about:processes` la montre) |
| 13 | Budget mémoire | ✅ `awake_tabs` : un budget en onglets chargés (5, 10, 20), pas en Mo, pour la même raison |
| 14 | Mémoire mesurée à chaque commit en CI | ✅ `scripts/memory-gate.mjs` échoue au-delà du budget |
| 15 | Compactage des bases au repos | ○ |
| 16 | Démarrage à froid | ○ (mesuré ▣, pas optimisé dans cette série) |
| 17 | Images et polices paresseuses en Ultra-léger | ○ |
| 18 | Mode batterie | ○ |
| 19 | Cache disque selon l'espace libre | ○ |
| 20 | Banc contre Chrome, Edge, Firefox | ◐ ▣ Chrome et Brave déjà mesurés en CI ; Edge et Firefox non |

## Sécurité

| # | Idée | État |
|---|---|---|
| 21 | Anti-hameçonnage par domaines sosies | ✅ `guard-model.mjs` : `paypa1.com`, `ameli-remboursement.fr`… ; un avertissement par site |
| 22 | Avertissement mot de passe sur http ou site inconnu | ◐ ▣ http : HTTPS-Only et l’avertissement natif de Gecko dans le champ ; site sosie : avertissement à l’ouverture (21) ; pas d’alerte « site jamais visité » |
| 23 | Conteneurs automatiques banque et courriel | ○ (conteneurs ▣) |
| 24 | `oxidefox doctor --security` | ✅ note sur 100, coût et commande de réparation |
| 25 | Audit des extensions | ✅ ▣ abandon et origine existaient ; les permissions à risque sont ajoutées |
| 26 | Sigstore vérifié par `update` | ◐ provenance Sigstore publiée (`gh attestation verify`) ; `update` vérifie les SHA-256, pas encore l'attestation |
| 27 | SBOM et scan de vulnérabilités | ✅ CycloneDX dans chaque release, `cargo audit` en CI |
| 28 | Builds reproductibles | ◐ prouvé sous Linux en CI (deux dossiers, mêmes octets) ; Windows et macOS non comparés |
| 29 | Fuzzing du démon | ✅ 200 000 cas par cible en CI ; a trouvé `1e999` imprimé `inf` (corrigé) |
| 30 | Profil invité | ▣ |

## Vie privée

| # | Idée | État |
|---|---|---|
| 31 | Rapport des traqueurs | ○ |
| 32 | Copie de lien nettoyée | ✅ natif Gecko (`privacy.query_stripping`), rien à écrire |
| 33 | Oublier ce site | ✅ |
| 34 | Cookies effacés à la fermeture, avec liste blanche | ▣ `clear_on_exit` + `keep_cookies` |
| 35 | Page d'empreinte | ○ |
| 36 | Choix du DoH | ▣ |
| 37 | Refus des bandeaux cookies, testé | ○ (listes uBlock « annoyances » ▣, pas de test) |
| 38 | Profils Travail et Perso | ▣ `--user` |
| 39 | Export de toutes les données | ◐ ▣ sauvegardes ; pas d'export unique |
| 40 | Liste en direct de ses propres connexions | ○ |

## Apparence Windows 11

| # | Idée | État |
|---|---|---|
| 41 | Mica | ⚠️ ▣ jetons de style ; non vérifié sur un vrai Windows |
| 42 | Couleur d'accent | ▣ |
| 43 | Groupe d'onglets Snap | ○ |
| 44 | Palette Ctrl+K | ▣ barre de commandes Alt+K |
| 45 | Thème en direct et contraste élevé | ○ |
| 46 | Onglets verticaux avec aperçu | ◐ ▣ onglets verticaux ; pas d'aperçu |
| 47 | Notifications natives de téléchargement | ○ |
| 48 | Jump list | ⚠️ ◐ celle de Firefox (récents, nouvel onglet, fenêtre privée) reste active ; pas d’entrées propres à OxideFox, non vérifié sur Windows |
| 49 | Page d'accueil modulaire | ○ |
| 50 | Mode lecture avec synthèse vocale | ○ |

## Agents IA

| # | Idée | État |
|---|---|---|
| 51 | Remplissage de formulaire pas à pas | ○ |
| 52 | Résumé par Ollama | ◐ ▣ fournisseur Ollama ; pas de commande « résumer » dédiée |
| 53 | Interroger ses onglets | ○ |
| 54 | Serveur MCP avec permission par site | ○ |
| 55 | Enregistreur de macros | ○ |
| 56 | Génération Playwright | ○ |
| 57 | Journal d'agent illustré | ◐ ▣ journal ; sans images |
| 58 | Jamais de paiement ou d'envoi sans confirmation | ▣ confirmation obligatoire |
| 59 | Traduction locale | ▣ Firefox Translations |
| 60 | Tableau vers CSV | ✅ protégé contre les formules |

## Développeurs

| # | Idée | État |
|---|---|---|
| 61 | Inspecteur réseau | ◐ ▣ m08 (réseau → code) |
| 62 | Bac à sable d'API | ○ |
| 63 | Serveurs locaux | ▣ |
| 64 | Capture annotée | ◐ capture pleine page ; pas d'annotation |
| 65 | Audit d'accessibilité | ◐ ▣ en CI sur les pages d'OxideFox ; pas de commande pour une page web |
| 66 | Core Web Vitals | ✅ *Page Speed* |
| 67 | Visionneuse et diff JSON | ○ |
| 68 | Extraits de code par site | ○ |
| 69 | Lien GitHub vers l'éditeur | ○ |
| 70 | Choix d'appareil | ◐ ▣ m06 (mur responsive) |

## Productivité

| # | Idée | État |
|---|---|---|
| 71 | Sessions nommées | ▣ |
| 72 | Lire plus tard, hors ligne | ◐ ▣ liste de lecture ; pas de copie hors ligne |
| 73 | Téléchargements reprenables avec vérification du hash | ○ |
| 74 | Synchronisation chiffrée OneDrive | ⚠️ ○ |
| 75 | Rouvrir demain | ✅ |
| 76 | Surveiller une page | ✅ sans cookies, toutes les 6 h |
| 77 | Mode concentration | ✅ Zen bloque les sites distrayants pendant le minuteur |
| 78 | Raccourcis configurables | ▣ Réglages → *Raccourcis clavier* ouvre l’éditeur de Firefox |
| 79 | Recherche dans les PDF | ○ |
| 80 | Notes par adresse | ○ |

## Fiabilité

| # | Idée | État |
|---|---|---|
| 81 | Top 100 des sites en CI | ○ |
| 82 | Test auto connexion Google et uBlock | ◐ ▣ uBlock vérifié en CI ; connexion Google non |
| 83 | Mises à jour delta | ○ |
| 84 | Retour arrière si plantage au démarrage | ◐ ▣ retour arrière d'une installation ratée et `update --previous` ; pas sur plantage |
| 85 | Rapport de plantage lisible | ○ |
| 86 | Seuil de couverture | ◐ ▣ couverture mesurée, informative |
| 87 | Tests de mutation | ○ |
| 88 | winget, Scoop, MSI | ⚠️ ▣ manifestes winget et Scoop |
| 89 | Flatpak et AUR | ○ |
| 90 | PR automatique de montée du moteur | ◐ ▣ veille hebdomadaire du moteur |

## Docs et communauté

| # | Idée | État |
|---|---|---|
| 91 | Site de démo interactif | ○ |
| 92 | Visite audio | ○ |
| 93 | Import Chrome et Edge | ▣ |
| 94 | Toute la doc en français et en anglais | ◐ ▣ `GUIDE.fr.md`, interface bilingue |
| 95 | Tutoriel du premier lancement | ▣ page de bienvenue |
| 96 | Page de comparaison | ○ |
| 97 | Fonds d'écran et icônes | ○ |
| 98 | Notes avant/après | ○ |
| 99 | Tri des tickets | ◐ ▣ modèles de tickets |
| 100 | Finir les 371 points ouverts de l'autocritique | ○ |
