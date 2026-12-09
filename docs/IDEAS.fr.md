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
| 3 | Mémoire de lecture avec durée de vie | ✅ Réglages › *Mémoire de lecture* (Non par défaut / 1 / 7 / 30 jours) : texte des pages restées ouvertes 20 s, retrouvé par `#mots` dans la barre de commandes ; jamais fenêtres privées, banques, messageries ; « Non » efface tout. Testé (faux navigateur, mutation 100 %) ; pas encore vu dans le vrai Firefox |
| 4 | Bangs personnalisés | ✅ Réglages → *Vos bangs* ; les bangs intégrés ne peuvent pas être remplacés |
| 5 | Sources crates.io, PyPI, docs.rs, arXiv, OSM | ✅ les cinq sont cochables (lentilles Développeur, Savoir, Lieux). PyPI n'a pas d'API de recherche : la requête est cherchée comme nom de paquet (vérifié sur le vrai pypi.org). docs.rs réutilise la réponse de crates.io |
| 6 | Réponse en tête (« En bref ») | ✅ |
| 7 | Opérateurs after:, lang:, type:, -site: | ✅ `after:`, `lang:`, `type:`, `-site:` (avec `site:` et `-mot`) |
| 8 | Favoris tolérants aux fautes | ✅ |
| 9 | Lentilles (Quotidien, Développeur, Savoir, Lieux) | ✅ |
| 10 | Banc de pertinence en CI | ✅ nDCG@10 fusionné 0,84 contre 0,72 pour la meilleure source seule |

## Mémoire

| # | Idée | État |
|---|---|---|
| 11 | Veille intelligente des onglets | ✅ les moins récemment utilisés d'abord ; jamais épinglés, sonores, en partage ou avec un texte non envoyé (la veille par délai ▣ existait) |
| 12 | Mémoire par onglet dans le HUD + bouton libérer | ✅ ⚠️ Une extension ne peut pas lire la mémoire d'un onglet, alors c'est le script moteur (AutoConfig, privilégié) qui le fait : au survol d'un onglet, l'aperçu de Gecko gagne une ligne « Mémoire : 182 Mo · processus partagé avec 2 autres onglets » (`ChromeUtils.requestProcInfo()` + `gBrowser.getTabPids`, lu seulement à l'ouverture de l'aperçu, au plus toutes les 2 s ; un onglet endormi « ne prend pas de mémoire »). Libérer : *Free Memory Now* (existait) et *Décharger l'onglet* de Firefox dans le menu de l'onglet. ⚠️ **Le test en vrai navigateur échoue encore** (CI 48419770302, Linux et Windows : la ligne est posée dans l'aperçu mais reste vide). Le script moteur note maintenant pourquoi (`oxidefox.tab_memory.last`) et le test rapporte l'état du panneau, les processus de l'onglet et la mémoire que Gecko donne pour eux, pour corriger au prochain passage. ⚠️ C'est la mémoire des **processus** de l'onglet : partagée quand plusieurs onglets du même site vivent dans le même processus, ce que la ligne dit ; pas dans le HUD lui-même |
| 13 | Budget mémoire | ✅ `awake_tabs` : un budget en onglets chargés (5, 10, 20), pas en Mo, pour la même raison |
| 14 | Mémoire mesurée à chaque commit en CI | ✅ `scripts/memory-gate.mjs` échoue au-delà du budget |
| 15 | Compactage des bases au repos | ▣ Gecko le fait : `PlacesDBUtilsIdleMaintenance` lance chaque semaine, sur `idle-daily`, intégrité, *incremental vacuum* et `optimize` de places.sqlite (source vérifiée, branche release). Rien d'ajouté |
| 16 | Démarrage à froid | ◐ Mesuré au quart de seconde en CI et maintenant **budgété** (`memory-gate.mjs` échoue au-delà de 10 s ; mesuré : HUD prêt en 2,0 s à chaque lancement). Constat : le 1er lancement d'un profil coûte surtout de la mémoire (1 198 Mo au repos contre 479 Mo au 2e), uBlock compilant ses listes une fois. Pas d'accélération mesurée dans cette série |
| 17 | Images et polices paresseuses en Ultra-léger | ◐ En Ultra-léger : images animées jouées une fois puis figées (`image.animation_mode` = `once`, valeur lue par `nsPresContext.cpp`) et images décodées plafonnées à 256 Mo (existait). Pas de chargement paresseux forcé : Gecko n'a pas de pref pour ça, et un script arrive trop tard. Polices non touchées : bloquer les polices web casserait les icônes de nombreux sites |
| 18 | Mode batterie | ✅ ⚠️ Réglages › *Mode batterie* (Non par défaut) : sur batterie ou avec l'économiseur de Windows, onglets d'arrière-plan inutilisés depuis 15 min endormis (jamais avec du texte non envoyé), pages surveillées en attente du secteur. État lu par le lanceur (`browser.power.get` : `GetSystemPowerStatus` sous Windows, `/sys/class/power_supply` sous Linux). Testé avec de faux états ; jamais vu sur un vrai portable débranché |
| 19 | Cache disque selon l'espace libre | ✅ 256 Mo, 128 Mo sous 10 Go libres, 32 Mo sous 2 Go (`profile.rs`, testé) ; une valeur posée par l'utilisateur n'est jamais remplacée |
| 20 | Banc contre Chrome, Edge, Firefox | ◐ ▣ Chrome et Brave déjà mesurés en CI. Nouveau : Microsoft Edge (installé sur les machines CI Ubuntu) et Firefox stock (la version officielle de Mozilla, profil neuf, ses réglages à lui, seules ses pages de premier lancement coupées) sur les mêmes 6 et 20 sites, mesurés de la même façon ; le résumé de la CI met chaque navigateur à côté d'OxideFox (Économe + uBlock) sur autant de sites, pour information. ⚠️ Pas encore passé en CI. Mesure sous Linux seulement |

## Sécurité

| # | Idée | État |
|---|---|---|
| 21 | Anti-hameçonnage par domaines sosies | ✅ `guard-model.mjs` : `paypa1.com`, `ameli-remboursement.fr`… ; un avertissement par site |
| 22 | Avertissement mot de passe sur http ou site inconnu | ✅ ▣ ⚠️ http : HTTPS-Only et l’avertissement natif de Gecko dans le champ ; site sosie : avertissement à l’ouverture (21) ; nouveau : au premier champ mot de passe d'un site dont aucune page n'a été visitée avant hier (historique Firefox, lu sur l'ordinateur), le HUD affiche « Première visite sur … : vérifiez l'adresse » ; une fois par site et par session, jamais en navigation privée, sur une adresse locale ou IP, ni avec un historique vide (historique coupé : impossible de savoir). Testé (modèle à 100 % en mutation, historique simulé) ; ⚠️ pas encore vu dans un vrai Firefox. |
| 23 | Conteneurs automatiques banque et courriel | ✅ `container-model.mjs` : une banque ouverte par vous passe dans le conteneur « Banque » (jamais au milieu d'un paiement 3-D Secure ni d'un POST) ; messageries en option (Réglages) |
| 24 | `oxidefox doctor --security` | ✅ note sur 100, coût et commande de réparation |
| 25 | Audit des extensions | ✅ ▣ abandon et origine existaient ; les permissions à risque sont ajoutées |
| 26 | Sigstore vérifié par `update` | ✅ provenance publiée ; `update` demande à GitHub l'attestation de ce SHA-256 exact et refuse une archive sans attestation (à partir de 0.12.0-preview.1). La signature Sigstore n'est pas vérifiée dans l'appli (pas de pile X.509) : `gh attestation verify` le fait |
| 27 | SBOM et scan de vulnérabilités | ✅ CycloneDX dans chaque release, `cargo audit` en CI |
| 28 | Builds reproductibles | ◐ prouvé sous Linux en CI (deux dossiers, mêmes octets). Nouveau : le même contrôle sur une machine Windows de la CI (job à part), avec `/Brepro` pour l'éditeur de liens MSVC (pas d'heure de construction dans les `.exe`), aussi donné à la version publiée ; en cas d'écart, le script montre où les octets diffèrent. ⚠️ Pas encore passé en CI. macOS non comparé |
| 29 | Fuzzing du démon | ✅ 200 000 cas par cible en CI ; a trouvé `1e999` imprimé `inf` (corrigé) |
| 30 | Profil invité | ▣ |

## Vie privée

| # | Idée | État |
|---|---|---|
| 31 | Rapport des traqueurs | ◐ ▣ `about:protections` de Gecko (traqueurs bloqués par semaine ; `browser.contentblocking.database.enabled` reste à true). uBlock compte les siens. Pas de rapport propre à OxideFox |
| 32 | Copie de lien nettoyée | ✅ natif Gecko (`privacy.query_stripping`), rien à écrire |
| 33 | Oublier ce site | ✅ |
| 34 | Cookies effacés à la fermeture, avec liste blanche | ▣ `clear_on_exit` + `keep_cookies` |
| 35 | Page d'empreinte | ✅ commande *What This Page Can Read About You* : mesurée dans la page (système, langues, fuseau, écran ; canvas brouillé ou non, carte graphique masquée ou non, GPC). Le vrai moteur la lance en CI et note sa réponse |
| 36 | Choix du DoH | ▣ |
| 37 | Refus des bandeaux cookies, testé | ◐ ▣ Listes uBlock « cookies » et « annoyances » (existaient). Nouveau : le contrôle hebdomadaire des sites compte les bandeaux cookies à l'écran sans et avec uBlock (12 gestionnaires de consentement connus + boîte fixe qui parle de cookies). Information seulement : les machines CI ne sont pas dans l'UE, où s'affichent la plupart des bandeaux. Chiffres : au prochain passage CI |
| 38 | Profils Travail et Perso | ▣ `--user` |
| 39 | Export de toutes les données | ✅ ▣ ⚠️ Navigateur : `oxidefox backup export --full` (existait : tout le profil, extensions et données de sites comprises, en un `.tar.gz`). Nouveau : Réglages › *Mes données OxideFox* : tout ce que garde l'interface d'OxideFox (épingles et dossiers, apparence de l'accueil, bloc-notes, notes de page, extraits, macros, bangs, mémoire de lecture, pages surveillées, rappels, coffre de prompts, réglages du HUD) dans un seul fichier JSON lisible, réimportable sur un autre PC après un résumé de ce qui sera remplacé. Coordonnées et historique du bac à sable API seulement si on coche (jetons possibles dans les en-têtes). Modèle à 100 % en mutation ; ⚠️ pas essayé dans le vrai Firefox |
| 40 | Liste en direct de ses propres connexions | ✅ ⚠️ Panneau *Connexions* de la barre latérale (fermé par défaut) : hôtes contactés par l'onglet (requêtes, octets, autre site, classe de traqueur selon Firefox, requêtes bloquées) et requêtes hors onglet (navigateur, extensions), rafraîchi toutes les 2 s. Écoute `webRequest` seulement panneau ouvert, arrêt seul après 10 s sans demande, rien d'écrit ni envoyé. Testé (faux navigateur, mutation 100 %) ; pas encore vu dans le vrai Firefox ; les requêtes internes de Firefox invisibles aux extensions n'y sont pas |

## Apparence Windows 11

| # | Idée | État |
|---|---|---|
| 41 | Mica | ⚠️ ▣ jetons de style ; non vérifié sur un vrai Windows |
| 42 | Couleur d'accent | ▣ |
| 43 | Groupe d'onglets Snap | ✅ ⚠️ barre de commandes › *Onglets côte à côte* : 2 à 4 onglets sélectionnés (Ctrl+clic), sinon l'onglet actif et le suivant, chacun dans sa fenêtre, disposés comme les dispositions Snap de Windows 11 (deux moitiés ; une moitié et deux quarts ; quatre quarts) sur la zone de la fenêtre ; relancée depuis l'un d'eux, ils reviennent dans la première fenêtre, qui retrouve sa taille. Modèle à 100 % en mutation, regroupement testé ; ⚠️ ce n'est pas un « groupe Snap » de la barre des tâches Windows (pas d'API pour une extension), et pas essayé sur un vrai Windows. |
| 44 | Palette Ctrl+K | ▣ barre de commandes Alt+K |
| 45 | Thème en direct et contraste élevé | ✅ ⚠️ thème clair/sombre suivi en direct (▣ `prefers-color-scheme`, thème selon l'heure) ; contrastes élevés de Windows : la sélection (onglet, lentille, choix, barre de commandes) est maintenant tracée en couleur système, sinon elle disparaissait (test statique ; pas vu sur un vrai Windows) |
| 46 | Onglets verticaux avec aperçu | ✅ ▣ ⚠️ onglets verticaux (existait). Aperçu au survol : c'est le panneau de Gecko (`tab-hover-preview.mjs`, qui gère le mode vertical), titre, adresse et vignette dessinée seulement au survol ; OxideFox l'écrit maintenant dans le profil (`browser.tabs.hoverPreview.enabled`, celui des groupes, et la vignette sauf en Ultra-léger) au lieu de dépendre du réglage par défaut de Mozilla. Le test en vrai navigateur échoue si l'aperçu est coupé. ⚠️ Le survol lui-même n'est pas simulé en CI |
| 47 | Notifications natives de téléchargement | ▣ ⚠️ notification système quand un téléchargement finit en arrière-plan (clic : le fichier dans son dossier), alerte pour un programme ; message désormais en français aussi. Toast Windows non vu ici |
| 48 | Jump list | ⚠️ ◐ celle de Firefox (récents, nouvel onglet, fenêtre privée) reste active ; pas d’entrées propres à OxideFox, non vérifié sur Windows |
| 49 | Page d'accueil modulaire | ✅ ▣ sections affichées ou masquées (horloge, sites, outils, récents, bloc-notes) depuis ⚙ ; nouveau : *Ordre des sections* (↑ ↓, accessible au clavier, le focus suit la section déplacée) pour les sites, onglets récents (téléchargements dessous), bloc-notes et outils ; gardé dans l'export de disposition. La salutation et la recherche restent en haut |
| 50 | Mode lecture avec synthèse vocale | ▣ Narrate de Gecko dans le mode lecture (`narrate.enabled`, pref vérifiée en CI par gecko-prefs.py). En Ultra-léger le bouton du mode lecture n'apparaît plus tout seul (`reader.parse-on-load.enabled` coupé) |

## Agents IA

| # | Idée | État |
|---|---|---|
| 51 | Remplissage de formulaire pas à pas | ✅ barre de commandes › *Remplir ce formulaire pas à pas* : le formulaire du champ actif (sinon le plus grand), champ par champ, encadré, avec une valeur proposée (ce qu'il contient, ou mes coordonnées : nom, e-mail, téléphone, société, adresse, code postal, ville, pays, date de naissance, reconnues par `autocomplete`, le nom ou l'étiquette en français ou en anglais) ; *Remplir* / *Passer* / *Arrêter* ; *Retenir comme…* garde la valeur sur ce PC. Jamais mots de passe, codes à usage unique, cartes ni fichiers ; jamais envoyé à votre place. Sans IA : une page web ne peut pas utiliser la clé (par conception). Modèle à 100 % en mutation (CI) ; essayé dans le vrai Firefox sous Linux et Windows (CI 48409052090 : Ctrl+K, « form step », valeur tapée, champ rempli, la page n'est pas envoyée). |
| 52 | Résumé par Ollama | ✅ ▣ ⚠️ fournisseur Ollama (existait) ; nouveau : barre de commandes › *Résumer cette page* : seulement avec une IA sur cet ordinateur (Ollama, LM Studio ; le lanceur et l'adresse doivent tous deux dire « local »), résumé affiché dans la page avec *Copier*, mots ressemblant à des clés masqués, tentative d'ordres à l'IA signalée ; un fournisseur distant est refusé avant même de lire la page (la barre latérale demande l'accord). Testé avec un démon simulé ; ⚠️ pas encore essayé avec un vrai Ollama. |
| 53 | Interroger ses onglets | ✅ ⚠️ Assistant de la barre latérale › *Tous les onglets de la fenêtre* : la question porte sur 12 onglets au plus (jamais fenêtres privées, onglets endormis, banques ni messageries), texte lu par un petit script (aucun HUD chargé dans les onglets), budget partagé ; la réponse cite [1], [2] avec des boutons vers les onglets ; envoi seulement après une question nommant le fournisseur, le nombre d'onglets et la taille. Sans fournisseur : les passages des onglets qui contiennent les mots de la question, calculés sur le PC. Modèle à 100 % en mutation (CI) ; essayé dans le vrai Firefox sous Linux et Windows sans fournisseur (CI 48409052090 : la phrase d'un autre onglet retrouvée et citée [1]) ; ⚠️ pas essayé avec un vrai fournisseur d'IA. |
| 54 | Serveur MCP avec permission par site | ✅ ⚠️ le serveur MCP (`examples/mcp`) pilote de vrais onglets (`oxidefox_browse` → `browser.agent.act`) avec votre accord par page et vos règles par site `agent_permissions` (deny, read, confirm_all, ask) appliquées par le lanceur ; `oxidefox_site_permission` dit à l'agent ce qu'il peut faire ; chaque client a son nom (`mcp-claude-desktop`) ; aucun outil ne change les réglages. Testé avec un faux démon, pas avec un vrai client MCP |
| 55 | Enregistreur de macros | ✅ barre de commandes › *Macros* : *Enregistrer*, puis clics, valeurs tapées, choix, cases et Entrée deviennent des étapes, même après un changement de page sur le même site ; *Rejouer* (chaque élément attendu 5 s, arrêt à la première étape impossible, nommée) ; 20 macros par site, dans ce navigateur seulement. Mots de passe, codes à usage unique et cartes jamais enregistrés (demandés au moment de rejouer) ; seuls les vrais clics et touches comptent ; la macro s'arrête si l'onglet change de site. Modèle testé à 100 % en mutation (CI) ; enregistrement puis lecture prouvés dans le vrai Firefox, sous Linux et sous Windows (CI 48362573755 : formulaire rempli, envoyé, même page d'arrivée). |
| 56 | Génération Playwright | ✅ ⚠️ *Copier en test Playwright* sur une macro : fichier `@playwright/test` avec `getByTestId`, `getByRole` + nom, `getByLabel`, `getByPlaceholder`, sinon le sélecteur CSS ; secrets lus dans `OXIDEFOX_SECRET_1`… Testé sur le code généré ; ⚠️ pas exécuté avec Playwright dans la CI. |
| 57 | Journal d'agent illustré | ✅ ▣ ⚠️ journal (existait). Nouveau, à cocher (désactivé par défaut) : Réglages › Journal des agents IA › *Images dans le journal*. Après chaque demande d'un agent qui a agi, une petite image JPEG de son onglet (480 px de large, `tabs.captureTab`, donc aussi pour un onglet en arrière-plan), 30 au plus, gardée dans le navigateur sur ce PC ; jamais en navigation privée, jamais exportée, seul le site est noté ; *Vider* l'efface avec le journal. Prise après la réponse, donc l'agent n'attend pas. Modèle à 100 % en mutation ; ⚠️ pas essayé avec un vrai agent dans le vrai Firefox |
| 58 | Jamais de paiement ou d'envoi sans confirmation | ▣ confirmation obligatoire |
| 59 | Traduction locale | ▣ Firefox Translations |
| 60 | Tableau vers CSV | ✅ protégé contre les formules |

## Développeurs

| # | Idée | État |
|---|---|---|
| 61 | Inspecteur réseau | ✅ ▣ m08 (réseau → code) et Connexions (hôtes en direct) existaient. Nouveau dans Connexions : les 10 requêtes les plus lourdes de l'onglet et les 20 dernières en échec (HTTP ≥ 400, erreur réseau ou bloquée), avec type, statut et taille ; hôte et chemin seulement, jamais la requête (`?…`, qui peut contenir un jeton) ; toujours seulement tant que le panneau est ouvert, rien n'est gardé. Le moniteur réseau des DevTools (F12) reste l'inspecteur complet. Modèle à 100 % en mutation |
| 62 | Bac à sable d'API | ✅ ⚠️ barre de commandes › *Bac à sable d'API* (`pages/api.html`) : méthode, adresse, en-têtes, corps, redirections ; statut, temps, taille, en-têtes, corps (JSON indenté) ; copier en `curl`/`fetch` ; 20 dernières requêtes, secrets masqués. Envoyées par le lanceur via `curl` (`browser.http.send`, nouveau) hors du navigateur : sans cookies ni session, http/https seulement, réservé aux pages d'OxideFox. Testé : vrai curl contre un serveur local (Rust) ; la page dans le vrai Firefox, sous Linux et sous Windows (CI 48362573755 : requête réelle vers `/health` du démon, `200 OK`, ajoutée à l'historique) |
| 63 | Serveurs locaux | ▣ |
| 64 | Capture annotée | ✅ ⚠️ capture pleine page (existait). Nouveau : barre de commandes › *Annoter une capture* : la partie visible de la page s'ouvre dans `pages/annotate.html` avec flèche, cadre, crayon, texte et masque (touches A R P T M, Ctrl+Z / Ctrl+Y), enregistrée en PNG ou copiée. Les masques sont des cases opaques, jamais un flou (qu'on peut parfois inverser). La capture n'est remise qu'une fois, à la page d'OxideFox seulement (jamais à une page web), et la clé quitte l'adresse ensuite. Rien n'est envoyé. Modèle à 100 % en mutation ; sonde e2e ajoutée ; Prouvé dans le vrai Firefox sous Linux et Windows (CI 48415909400 : la commande capture un vrai onglet, la page la reçoit une fois, 1315 × 818, 5 outils, rien dans l'adresse) ; ⚠️ le dessin, l'enregistrement et la copie ne sont pas sondés |
| 65 | Audit d'accessibilité | ✅ commande *Accessibility Check* sur n'importe quelle page, avec le même script que la CI (`a11y-model.mjs`). Ce sont des règles de base, pas axe complet |
| 66 | Core Web Vitals | ✅ *Page Speed* |
| 67 | Visionneuse et diff JSON | ✅ ▣ visionneuse JSON de Gecko (`devtools.jsonview.enabled`, vraie par défaut dans all.js) ; nouveau : barre de commandes › *Comparer du JSON* (`pages/json-diff.html`) : deux documents collés ou ouverts, différences par chemin (`$.users[2].name`) ajoutées, supprimées ou modifiées avec avant/après, listes d'objets appariées par `id`, ligne et colonne d'une erreur, rapport à copier ; tout dans la page, rien n'est envoyé. Modèle à 100 % en mutation ; essayé dans le vrai Firefox sous Linux et Windows (CI 48412555491 : « 1 difference … $.users[id=1].name "Ada" → "Ada King" », listes réordonnées appariées par `id`) |
| 68 | Extraits de code par site | ✅ barre de commandes › *Extraits de code pour ce site* + page *Extraits de code* : CSS ou JavaScript à vous, par site (hôte et sous-domaines, `localhost:3000`, ou `*`), lancé depuis le panneau ou à chaque visite ; gardé dans le stockage local de l'extension, aucun site ne peut en ajouter ni lire le code ; le JavaScript tourne comme un script de contenu (le DOM, pas les variables de la page). Modèle à 100 % en mutation ; essayé dans le vrai Firefox sous Linux et Windows (CI 48412555491 : un extrait CSS enregistré depuis la page s'applique tout seul à la visite d'un site local). |
| 69 | Lien GitHub vers l'éditeur | ✅ ⚠️ *Open in Editor* : github.dev ou le Web IDE de GitLab (existait). Nouveau : *Ouvrir le clone local dans VS Code* : le lanceur cherche le clone dont `.git/config` pointe vers ce dépôt GitHub, GitLab ou Codeberg (`src`, `code`, `Projects`, `source/repos`, `Documents/GitHub`, `ghq`…, puis deux niveaux de profondeur, 4 000 dossiers au plus, sans suivre de lien), et VS Code l'ouvre au fichier et à la ligne de la page (`vscode://file/…`). Le chemin n'est jamais donné à une page web. Testé (Rust : vrais dossiers temporaires ; JS : lanceur simulé) ; ⚠️ pas encore essayé dans le vrai Firefox avec VS Code installé |
| 70 | Choix d'appareil | ✅ ▣ ⚠️ m06 (mur responsive, existait). Nouveau : commande *Voir comme un téléphone ou une tablette* : on choisit iPhone SE ou 15, Pixel 8, Galaxy S24, iPad mini, Air ou Pro ; la page s'ouvre dans sa propre fenêtre à la taille de l'écran de l'appareil (mesurée puis ajustée), et les requêtes de **cette fenêtre seulement** portent l'identité de l'appareil (Safari iOS pour Apple, comme le mode responsive de Firefox ; Firefox Android sinon). Fermer la fenêtre retire la règle. **Prouvé en vrai navigateur sous Linux et Windows** (CI 48419770302) : la fenêtre Pixel 8 s'ouvre ajustée à 412×915, le serveur reçoit « Android 14; Mobile » de cette fenêtre et l'identité du PC de l'onglet d'origine. ⚠️ La densité d'écran, le tactile et l'identité lue par les scripts restent ceux du PC (le dire est dans le panneau) |

## Productivité

| # | Idée | État |
|---|---|---|
| 71 | Sessions nommées | ▣ |
| 72 | Lire plus tard, hors ligne | ✅ ▣ ⚠️ liste de lecture (existait). Nouveau : une page ajoutée (Alt+K › *Read Later* ou *Add this tab*) garde une copie de son texte principal. *Offline* dans la Bibliothèque l'ouvre dans `pages/reader.html` sans réseau : titres, listes, citations, code, tableaux, liens gardés, images nommées (non gardées). Le texte est transformé en nœuds DOM, jamais lu comme du HTML, et les liens `javascript:`/`data:` sont désactivés. 60 copies et 4 millions de caractères au plus ; retirer l'entrée retire la copie. Modèle à 100 % en mutation ; ⚠️ pas essayé dans le vrai Firefox |
| 73 | Téléchargements reprenables avec vérification du hash | ✅ ⚠️ Un téléchargement coupé par le réseau reprend seul (5 s, 20 s, 60 s ; jamais un annulé ni un disque plein). Commande *Verify the Last Download* : le lanceur calcule la SHA-256 (`browser.download.hash`) et la cherche sur la page d'origine ou la sélection (identique / autre pour ce fichier : « ne l'ouvrez pas » / absente : copiée). Testé avec un faux navigateur, mutation 100 % ; pas encore vu dans le vrai Firefox ; un fichier SHA256SUMS séparé n'est pas lu |
| 74 | Synchronisation chiffrée OneDrive | ⚠️ ○ |
| 75 | Rouvrir demain | ✅ |
| 76 | Surveiller une page | ✅ sans cookies, toutes les 6 h |
| 77 | Mode concentration | ✅ Zen bloque les sites distrayants pendant le minuteur |
| 78 | Raccourcis configurables | ▣ Réglages → *Raccourcis clavier* ouvre l’éditeur de Firefox |
| 79 | Recherche dans les PDF | ◐ ▣ Ctrl+F dans un PDF (pdf.js de Gecko) ; pas de recherche dans plusieurs PDF à la fois |
| 80 | Notes par adresse | ✅ *Note on This Page* : une note par adresse (sans requête ni ancre), icône dans la barre d'adresse sur la page, survol = la note, clic = la modifier ; restée sur l'ordinateur |

## Fiabilité

| # | Idée | État |
|---|---|---|
| 81 | Top 100 des sites en CI | ◐ 62 sites populaires (monde et France) chargés chaque semaine avec et sans uBlock (`sites.yml`, `scripts/sites.mjs`). Premier passage CI (4f29007) : 58 OK sur 62, les 3 mêmes échecs avec et sans uBlock (PayPal : erreur de navigation Marionette ; Tripadvisor et SNCF Connect : page blanche), **0 site cassé par uBlock seul**, 11 min. 62, pas 100 |
| 82 | Test auto connexion Google et uBlock | ◐ ▣ uBlock vérifié en CI ; les pages de connexion Google et Microsoft doivent s'afficher avec uBlock (`sites.yml`) ; se connecter vraiment n'est pas testé (il faudrait un compte) |
| 83 | Mises à jour delta | ✅ ⚠️ chaque release Windows/Linux publie les fichiers changés depuis la précédente (`…-from-<tag>.tar.gz`, `scripts/delta-release.mjs`) et le SHA-256 de chaque fichier (`…-files.txt`), dans `SHA256SUMS.txt` et la provenance ; la copie de la version précédente ne télécharge que ça, reconstruit le reste depuis son dossier, vérifie chaque fichier, et sinon retélécharge tout. Niveau fichier (pas binaire : un moteur changé = libxul entière). Testé avec des dossiers de test (Node → Rust de bout en bout) ; premier delta réel à la release qui suit 0.11 |
| 84 | Retour arrière si plantage au démarrage | ✅ ▣ ⚠️ Retour arrière d'une installation ratée et `update --previous` (existaient). Nouveau : après une mise à jour, l'ancienne version (`*.old-update`) reste tant que la nouvelle n'a pas démarré une fois sans planter. Si la nouvelle plante au démarrage deux fois, puis encore en mode sans échec, le lanceur remet l'ancienne, saute cette version pour les mises à jour automatiques, l'inscrit dans l'historique et relance l'ancienne. Testé sur de vrais dossiers (échange, échec sans copie, nettoyage) ; ⚠️ le chemin complet (vrai plantage de Gecko après une vraie mise à jour) n'a pas été provoqué |
| 85 | Rapport de plantage lisible | ✅ `oxidefox-cli logs --report` : versions, compteur de plantages au démarrage, fin de launch.log caviardée (dossier personnel, nom du compte, e-mails, adresses de pages, secrets) ; rien n'est envoyé ; le formulaire de bug le demande. Le crash reporter de Firefox reste coupé (un processus de moins) |
| 86 | Seuil de couverture | ✅ ▣ planchers bloquants en CI (`scripts/coverage-gate.mjs`) : JS 90 / 81 / 82 et Rust 80 / 80 / 80 (lignes, branches, fonctions), environ 2 points sous les mesures pour absorber le bruit ; le job *Code coverage* échoue en dessous. Premier passage vert : CI 48415909400 |
| 87 | Tests de mutation | ✅ `scripts/mutate.mjs` sans dépendance ; CI exige 100 % de mutants tués sur guard-model, container-model, notes-model (a révélé 2 branches non testées et 1 branche morte, corrigées). Autres modules : à étendre |
| 88 | winget, Scoop, MSI | ⚠️ ▣ manifestes winget et Scoop |
| 89 | Flatpak et AUR | ◐ `packaging/aur/PKGBUILD` (`oxidefox-bin`, archive publiée dans `/opt/oxidefox`) et `packaging/flatpak/` (runtime Freedesktop 24.08), avec fichier `.desktop` et AppStream communs ; nouveau job CI : makepkg dans un conteneur Arch + installation avec dépendances, flatpak-builder, démarrage des deux, `desktop-file-validate` et `appstreamcli validate`. La mise à jour intégrée cède la main au gestionnaire (Scoop, winget, Chocolatey, `/opt/oxidefox`, Flatpak). Résultat : au prochain passage CI. Pas encore publié sur l'AUR ni Flathub |
| 90 | PR automatique de montée du moteur | ✅ ▣ ⚠️ veille quotidienne du moteur (existait : ticket). Nouveau : plancher `packaging/engine-floor.txt` (162.0), la plus vieille Gecko qu'une version peut embarquer ; `package-browser.py` refuse un moteur téléchargé plus ancien (miroir ou cache périmé). Quand Mozilla publie un Firefox plus récent, la veille ouvre une PR *Engine: Gecko <version>* (plancher relevé + ligne du CHANGELOG, `scripts/engine-bump.mjs`) et lance la CI dessus (`workflow_dispatch`, car une PR ouverte avec le jeton du workflow ne la lance pas seule), donc les tests en vrai navigateur passent sur le nouveau moteur avant une version. ⚠️ Pas encore déclenché pour de vrai ; il faut autoriser « GitHub Actions to create pull requests » dans les réglages du dépôt, sinon la branche est poussée et un avertissement le dit |

## Docs et communauté

| # | Idée | État |
|---|---|---|
| 91 | Site de démo interactif | ✅ ⚠️ `browser-ui/workbench/try.html` (*Essayer la recherche OxideFox*, lié depuis l'atelier) : le vrai code du navigateur tourne dans n'importe quel navigateur, sans réseau — réponses instantanées, bangs, opérateurs, fusion d'un échantillon fixe de résultats (une ligne par page, paramètres de pistage retirés), garde anti-imitation ; anglais et français. Liens vérifiés par `build-site.mjs`, modèle testé ; ⚠️ GitHub Pages n'est pas activé sur le dépôt (le déploiement existe sur `main`, il faut l'activer dans les réglages) : en attendant, `node scripts/build-site.mjs` puis un serveur statique sur `_site`. |
| 92 | Visite audio | ✅ [`docs/VISITE-AUDIO.fr.md`](VISITE-AUDIO.fr.md) : cinq chapitres en français (bienvenue, recherche, barre de commandes, assistant, sécurité), 4 min 30 en tout, MP3 dans `docs/audio/` (voix de synthèse choisie par l'utilisateur), texte lu donné mot pour mot ; chaque affirmation relue contre le code (raccourcis Alt+K et Alt+Maj+H du manifeste, libellés français des réglages). Pas de version anglaise. |
| 93 | Import Chrome et Edge | ▣ |
| 94 | Toute la doc en français et en anglais | ◐ ▣ `GUIDE.fr.md` (pendant d'`USAGE.md`), `CONTRIBUER.fr.md`, `MIGRATION.md` bilingue, interface bilingue (existaient). Nouveau : `PRIVACY.fr.md`, la page vie privée complète en français, avec un test qui la garde alignée sur l'anglaise (mêmes serveurs, réglages, lignes du tableau et sections), et `KNOWN_ISSUES.fr.md` (mêmes points, chiffres mémoire remis à jour avec la CI 48415909400 dans les deux langues). Restent en anglais seul : `SECURITY.md`, `API.md`, `ARCHITECTURE.md`, `ENTERPRISE.md`, `COMPARISON.md` |
| 95 | Tutoriel du premier lancement | ▣ page de bienvenue |
| 96 | Page de comparaison | ✅ `docs/COMPARISON.md`, liée depuis le README : honnête, y compris là où Chrome consomme moins de mémoire dans nos mesures CI ; les cases non vérifiées sont marquées « – » |
| 97 | Fonds d'écran et icônes | ◐ Trois fonds OxideFox (Oxyde, Éclosion, Dunes) générés pour l'occasion : page d'accueil (Personnaliser) et bureau, `browser-ui/wallpapers/` en 1920×1080 (82 à 167 Ko) ; vignettes de 3 à 5 Ko dans le panneau ; thème clair forcé sur Dunes. Pas de 4K (images sources 1672×941). Icônes : pas de nouveau jeu |
| 98 | Notes avant/après | ✅ Chaque note de version ajoute un tableau **avant / après** : mémoire (PSS, Linux, sites réels) et démarrage de la version précédente (lus dans ses propres notes) contre ceux du commit publié, pour chaque configuration mesurée des deux côtés, régressions comprises. Essayé sur les vrais chiffres (v0.11 → 4f29007 : saver 6 sites −7 %, extreme +6 %). Paraîtra à la prochaine version |
| 99 | Tri des tickets | ✅ ▣ ⚠️ modèles de tickets (existaient) ; nouveau : `.github/workflows/triage.yml` + `scripts/triage.mjs` : à l'ouverture, un type (bug, amélioration, question) si le modèle n'en a pas mis, des étiquettes de domaine (recherche, mémoire, sécurité, HUD, Windows, Linux, sites) trouvées comme mots, en anglais ou en français ; un bug sans version reçoit un seul commentaire demandant `oxidefox doctor`. Le texte du ticket n'est jamais passé à un shell (testé avec un titre piégé). Ne ferme, n'assigne ni ne modifie rien ; ⚠️ pas encore déclenché par un vrai ticket : GitHub lance les workflows `issues` depuis la branche par défaut, donc actif seulement après fusion dans `main`. |
| 100 | Finir les 371 points ouverts de l'autocritique | ◐ 135 / 500 cochés (R12, R13, R14, puis Q16, J13 et M04 prouvés en CI) |
