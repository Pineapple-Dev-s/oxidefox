# Autocritique sans limite — décembre 2026

Cette revue est demandée sans limite et sans complaisance. Elle porte sur tout ce qu'OxideFox fait mal, consomme pour rien, expose ou promet trop, et sur ma propre méthode de travail. Elle complète la revue 500 de `AUTOCRITIQUE.md` sans la remplacer : les points déjà faits là-bas ne sont pas recomptés ici. Tout point ouvert sera coché uniquement avec une preuve (test, job de CI, mesure du labo, fichier source de Gecko).

Priorités :
- **[P0]** urgent : sécurité, perte de données, mensonge par omission, ou gain mesurable important ;
- **[P1]** important ;
- **[P2]** utile ;
- **[P3]** idée à évaluer, peut-être à rejeter.

Les chiffres cités viennent du labo mémoire Windows (tours 20 à 28, `docs/MEMORY-LAB.md`) et de l'inventaire du moteur imprimé par la CI (décembre 2026).

**323 points : 56 faits (cochés), 267 encore ouverts. Urgents (P0) : 43, dont 33 faits.**

| Domaine | P0 | P1 | P2 | P3 | Total |
|---|---|---|---|---|---|
| Ma méthode : autocritique | 3 | 5 | 5 | 1 | 14 |
| RAM : processus principal | 3 | 8 | 8 | 2 | 21 |
| RAM : processus de contenu et sites | 2 | 8 | 6 | 2 | 18 |
| RAM : uBlock Origin et le processus d'extension | 2 | 7 | 4 | 1 | 14 |
| RAM et CPU : notre propre HUD | 2 | 5 | 7 | 1 | 15 |
| CPU au repos, énergie et batterie | 2 | 6 | 5 | 1 | 14 |
| Démarrage, disque et installateur | 1 | 6 | 5 | 1 | 13 |
| Moteur Gecko en profondeur | 1 | 6 | 5 | 2 | 14 |
| Sécurité : surface d'attaque locale | 3 | 6 | 4 | 0 | 13 |
| Sécurité : extension HUD | 3 | 4 | 3 | 0 | 10 |
| Sécurité : moteur, bac à sable, mises à jour | 2 | 5 | 5 | 1 | 13 |
| Chaîne d'approvisionnement, signature et publication | 2 | 6 | 5 | 1 | 14 |
| Vie privée et connexions sortantes | 1 | 3 | 4 | 1 | 9 |
| Robustesse : launcher, profils, plantages | 3 | 7 | 6 | 1 | 17 |
| Robustesse : mises à jour | 1 | 3 | 2 | 0 | 6 |
| IA et agents | 3 | 6 | 5 | 1 | 15 |
| Fonctionnalités inutiles ou trop chères (le gras à couper) | 1 | 5 | 4 | 1 | 11 |
| Fonctionnalités manquantes qui comptent vraiment | 0 | 5 | 4 | 1 | 10 |
| Interface Windows 11 et expérience | 1 | 4 | 5 | 1 | 11 |
| Accessibilité | 2 | 3 | 3 | 0 | 8 |
| Langues | 0 | 2 | 3 | 1 | 6 |
| Réglages et configuration | 0 | 3 | 3 | 0 | 6 |
| Code Rust | 1 | 4 | 5 | 1 | 11 |
| Code JavaScript | 0 | 3 | 3 | 1 | 7 |
| Tests, CI et labo mémoire | 2 | 6 | 5 | 1 | 14 |
| Mesures et honnêteté | 2 | 3 | 2 | 0 | 7 |
| Documentation | 0 | 3 | 3 | 0 | 6 |
| Projet, gouvernance et communauté | 0 | 2 | 3 | 1 | 6 |
| **Total** | **43** | **134** | **122** | **24** | **323** |

## Ce qui est grave, en une page

1. **N'importe quel programme local peut piloter le navigateur.** Le jeton du démon (`daemon_token`) est coupé par défaut. Sur 127.0.0.1, tout processus de la machine (y compris un autre compte Windows) peut ouvrir des onglets, lire des pages et lancer des actions d'agent sans s'authentifier.
2. **Le HUD a des permissions énormes.** Il est en Manifest V2, avec `<all_urls>`, `webRequestBlocking`, `management`, `cookies`, `history`, `browsingData` et `downloads`. Sa CSP autorise `ws://` et `http://` vers `127.0.0.1:*` et `localhost:*` sur tous les ports. Une faille dans le HUD vaut une faille dans tout le navigateur.
3. **Le HUD s'injecte dans chaque page.** Il a un script de page enregistré pour tous les sites, et un écouteur `webRequest` bloquant sur chaque navigation principale (`focusGuard`) ; celui du panneau Connexions ne vit, lui, que panneau ouvert. Son coût mémoire et CPU par processus de contenu n'a **jamais été mesuré** au labo, alors que c'est notre propre code.
4. **Face à Brave sur Windows, l'écart reste de 1,6 à 1,9 × avec six sites** (694–800 Mo contre ~420 Mo) et de 1,4 à 1,6 × avec vingt sites. Huit tours de labo ont surtout prouvé que les réglages simples sont épuisés.
5. **Le processus principal pèse ~300 Mo privés contre ~100 Mo chez Brave.** Dedans : WebRender logiciel ~92 Mo, le worker RemoteSettings jusqu'à 71 Mo, heap-unclassified 50–57 Mo et le realm JSM système ~25 Mo.
6. **Le processus d'extension pèse 130 à 175 Mo**, dont la page de fond d'uBlock (42–80 Mo) et la page de fond persistante du HUD (non mesurée séparément).
7. **Le moteur pèse 379 Mo sur disque.** On n'en retire que l'updater, le crash reporter, pingsender et un add-on système.
8. **Rien n'est signé.** SmartScreen avertit chaque utilisateur, sans SignPath ni certificat.
9. **Aucun test sur un vrai PC Windows 11** : ni Mica, ni toasts, ni DPAPI, ni NVDA, ni setup.exe à la main, ni un lancement à froid sur disque dur.
10. **Quinze outils m01–m15** au nom marketing (« anti-slop x-ray », « vibe tweaker », « shader radar »…) gonflent le HUD, la surface d'attaque, la doc et les tests, sans aucune mesure d'usage.
11. **Les « agents IA » ne sont pas un vrai MCP.** Ils n'ont aucun modèle local et aucune garantie d'isolation. Leur promesse est plus grande que leur réalité.
12. **Il reste environ 45 `unwrap()`/`expect(` dans le code Rust de production** (les ~1 000 autres sont dans les tests), sans audit un par un. Les 17 blocs `unsafe` (FFI Win32, `unsafe_code` interdit ailleurs) sont commentés, mais aucun outil (Miri, fuzzing) ne les vérifie.
13. **Le labo mesure un état bruité** : un même réglage donne 695 ou 800 Mo selon la machine. Une seule mesure par ligne ne prouve rien sous 100 Mo, et j'ai quand même annoncé « 80 à 100 Mo » trop tôt.

## Ma méthode : autocritique

- [x] **A01** [P0] Ne plus annoncer un gain sur moins de trois mesures dans des jobs différents. J'ai écrit « 80 à 100 Mo de moins » après deux mesures favorables, puis il a fallu nuancer. **Fait : la règle est écrite (docs/MEMORY-LAB.md › *The rule for claiming a gain*) et appliquée par le code : `claim()` dans `scripts/memory-lab.mjs` ne dit « gain » qu'avec trois jobs de chaque côté et des fourchettes disjointes. Le résumé du labo publie ce verdict pour chaque ligne de levier. Testé, y compris le cas du tour 25 (deux bons jobs, un comme l'existant : pas de gain).**
- [x] **A02** [P0] Vérifier qu'un réglage n'est pas déjà livré avant de le tester. Au tour 27, deux lignes ont mesuré ce qu'Économe fixe déjà (`max_total_viewers=2`, croissance du tas à 110 %), et l'une a même desserré le réglage. Il faut un test automatique qui refuse une ligne du labo dont la préférence est déjà dans `memory_prefs`. **Fait : `browser-ui/tests/memory-lab.test.mjs` refuse toute ligne du labo qui mesure une préférence déjà dans `memory_prefs` (commit 4cbd310).**
- [x] **A03** [P0] Le labo doit répéter chaque ligne sur au moins 3 jobs et publier la médiane, le minimum et le maximum, pas un seul job. **Fait : chaque ligne tourne sur trois jobs (`run: [1, 2, 3]`, un runner chacun) et le résumé publie médiane, minimum, maximum et nombre de jobs, avec un avertissement sous trois.**
- [ ] **A04** [P1] Arrêter de « tester des préférences au hasard ». Les postes lourds sont connus (WebRender logiciel, RemoteSettings, uBlock, HUD) : il faut les attaquer à la source.
- [ ] **A05** [P1] Ne plus empiler les commits de labo sur la branche de la PR. Il faut un mode de répartition propre et des commits regroupés par sujet.
- [x] **A06** [P1] La PR #1 fait plus de 50 000 caractères : illisible. Il faut la découper en PR thématiques ou en résumé + liens. **Fait** : la description de la PR #1 passe de 55 000 à environ 5 400 caractères. Elle donne un résumé, un tableau « où lire quoi », les mesures avec leur source, le dernier travail et ce qui attend le mainteneur. L'historique complet reste dans le CHANGELOG. Il n'y a pas de découpe en PR thématiques : cette session travaille sur une seule branche.
- [ ] **A07** [P1] Le CHANGELOG `Unreleased` grossit sans release. Il faut publier plus souvent (v0.14.0-preview.1 Windows-only).
- [ ] **A08** [P1] Je me fie aux annotations de CI parce que les logs sont bloqués. Il faut ajouter un résumé structuré (JSON en artefact plus une annotation compacte) pour ne plus parser du texte. *En cours : un premier défaut corrigé. Les titres d'annotation du labo prenaient le nom de la ligne, et une virgule coupe un titre : les lignes « saver, … » ne s'affichaient qu'en une seule. Elles prennent maintenant l'identifiant de la ligne (vu sur 92086a9 : les 7 lignes et le verdict apparaissent). Autre leçon : l'API des annotations pagine à 30, il faut `per_page=100`. Le résumé JSON existe : `memory-lab.mjs --json` (testé), un artefact `lab-summary.json` et une annotation compacte « lab json ». Reste à le voir sur un vrai passage du labo.*
- [ ] **A09** [P2] Beaucoup de nombres sont recopiés à la main dans la doc (README, ARCHITECTURE, release-notes). Il faut une source unique générée par la CI.
- [ ] **A10** [P2] Les tests de docs épinglent des chiffres (docs-fr). Ils empêchent la doc de mentir, mais ils freinent la mise à jour : il faut les générer.
- [ ] **A11** [P2] Je n'ai jamais lancé OxideFox moi-même sous Windows. Tout passe par des runners sans GPU, sans son, sans écran réel ni antivirus tiers.
- [ ] **A12** [P2] Le fichier AUTOCRITIQUE fait 1 800 lignes et la feuille de route est dispersée (ROADMAP, IDEAS, KNOWN_ISSUES, AUTOCRITIQUE). Il faut un seul tableau de suivi (issues GitHub étiquetées).
- [ ] **A13** [P2] Les historiques de commits portent encore la mention d'agent tant que la réécriture n'est pas confirmée. C'est à trancher avec le propriétaire, pas à repousser.
- [ ] **A14** [P3] Prévoir une revue externe (un humain qui n'a pas écrit le code) avant toute version « 1.0 ».

## RAM : processus principal

- [ ] **R01** [P0] WebRender logiciel (`gfx/webrender/swgl`) ≈ 92 Mo sur les runners sans GPU. Il faut mesurer sur une vraie machine avec GPU, et ne pas présenter ce poste comme représentatif s'il disparaît avec le matériel. Sinon, trouver pourquoi swgl garde 92 Mo (taille des tampons liée à la résolution du bureau virtuel).
- [x] **R02** [P0] Le worker `RemoteSettings.worker.mjs` pèse 62 à 71 Mo dans le processus principal. Il faut identifier quelles collections il synchronise (CRLite, listes de blocage d'extensions, règles de suivi d'URL, intermédiaires…). Couper ou espacer celles qui ne servent pas, et le laisser se terminer après la synchro (délai d'inactivité du worker). **Fait (compris) : pas de levier sans modifier le moteur.** Le labo de 9caf80c donne la liste complète : plus de 50 collections (`last_check`), dont les expériences Nimbus, `ai-window-prompts`, les traductions, `newtab-*`, `cfr`, `search-telemetry-v2`, à côté des protections (OneCRL, révocations, intermédiaires, listes de suivi, blocage d'extensions). Dans le code de Gecko (`_client()` de `services/settings/remote-settings.sys.mjs`), une collection du seau `main` se synchronise dès qu'une copie locale existe ou que le moteur en livre un instantané. Désactiver la fonction qui s'en sert n'arrête donc pas la synchro, et aucune préférence ne coupe une collection. Le délai d'inactivité du worker a échoué deux fois (tours 16 et 29). Les 62 à 88 Mo sont le coût de la première synchro d'un profil neuf, que le labo paie à chaque passage. Seule piste restante, reportée en R02b : retirer de l'omni.ja les instantanés des collections inutiles.
- [ ] **R03** [P0] `heap-unclassified` vaut 50 à 80 Mo dans le principal. Il faut faire un DMD (Dark Matter Detector) sur une build Nightly ou source pour savoir ce que c'est.
- [ ] **R02b** [P2] Retirer de l'omni.ja du moteur les instantanés Remote Settings inutiles (expériences, `ai-window-prompts`, `newtab-*`, `cfr`…), puis mesurer si le worker maigrit au premier lancement. Il faut vérifier que la signature des collections restantes et les mises à jour du moteur le supportent.
- [ ] **R04** [P1] Le realm JSM système partagé fait 18 à 28 Mo. Il faut lister les modules chargés au démarrage (`Cu.loadedJSModules`, `Cu.loadedESModules`) et repérer ceux qu'OxideFox charge pour rien : Pocket, Nimbus, la Messaging System, la Normandy, les promos, le Shopping.
- [ ] **R05** [P1] `js-zones/strings` fait 22 à 23 Mo dans le principal. Il faut voir qui retient autant de chaînes (sessionstore ? listes ? l10n ?).
- [ ] **R06** [P1] `webrender-textures/texture-cache/atlas` fait 33 Mo et `render-targets` 24–40 Mo. Il faut tester `gfx.webrender.*` (taille d'atlas, purge à l'inactivité) et mesurer.
- [ ] **R07** [P1] `script-preloader/heap` fait ~18 Mo. Il faut vérifier que le cache de scripts de démarrage n'est pas reconstruit inutilement après chaque mise à jour du launcher.
- [ ] **R08** [P1] Le sessionstore : mesurer la taille de `sessionstore.jsonlz4` et le coût mémoire de `SessionStore` avec 20 onglets. Envisager `browser.sessionstore.collect_session_storage=false` en Économe.
- [ ] **R09** [P1] La télémétrie est coupée par politique, mais `Glean` (FOG) s'initialise-t-il quand même ? Il faut mesurer sa mémoire et ses threads, et le couper complètement si c'est possible.
- [ ] **R10** [P1] Places (historique) : vérifier la taille du cache SQLite (`places.database.cache_to_memory_percentage`) et le plafonner en Économe.
- [ ] **R11** [P1] `storage.sqlite` et les connexions SQLite ouvertes : compter les fichiers ouverts au repos et fermer ceux qui ne servent pas.
- [ ] **R12** [P2] Le thread `QuotaManager IO` prend 0,8–0,9 % de CPU au repos à six sites. Il faut trouver quelle origine écrit (uBlock ? le HUD ? un site ?).
- [ ] **R13** [P2] Le moteur d'accessibilité est coupé seulement en Ultra-léger. Il faut vérifier qu'il ne démarre pas en Économe sans lecteur d'écran (un outil Windows peut l'activer, comme les outils tactiles ou les gestionnaires de mots de passe).
- [ ] **R14** [P2] Le thread `Gamepad` existe même sans manette (0,9 % vu une fois). Couper l'API n'apporte rien de mesurable (tour 26) : il faudrait plutôt que le service ne démarre qu'au premier appel de l'API.
- [ ] **R15** [P2] Les polices : TwemojiMozilla.ttf (1,5 Mo) est chargée en mémoire dès qu'un emoji s'affiche. Il faut vérifier que la police emoji de Windows (Segoe UI Emoji) est préférée sur Windows 11.
- [ ] **R16** [P2] Mesurer le coût du thème et du `userChrome.css` d'OxideFox (gros sélecteurs, dégradés, filtres flous de style Zen) : invalidations de style et textures.
- [ ] **R17** [P2] Les dégradés et flous du style Arc/Zen coûtent du GPU et, en logiciel, du CPU. Il faut les mesurer, et les couper en Économe s'ils coûtent.
- [ ] **R18** [P2] Le chrome du navigateur (barre latérale verticale, panneaux) : compter les éléments DOM du chrome à 20 onglets et comparer avec Firefox nu.
- [ ] **R19** [P3] Tester le mode « processus principal sans GPU process » contre « GPU process séparé » sous Windows (`layers.gpu-process.enabled`) : mémoire totale et stabilité.
- [ ] **R20** [P3] Étudier le processus « socket » (`network.process.enabled`) : un processus de moins s'il est coupé, contre une isolation réseau en moins. À mesurer, puis décider en connaissance de cause.

## RAM : processus de contenu et sites

- [x] **C01** [P0] Mesurer le coût de notre script de page HUD dans chaque processus de contenu : une ligne du labo avec le script de page HUD désactivé, à 6 et 20 sites. C'est potentiellement 2 à 5 Mo × 19 processus. **Fait (tour 29) : le rapport mémoire somme désormais ce que chaque extension tient dans les pages ; le script de page du HUD pèse 0,4 Mo pour six pages et 1,4 Mo pour vingt. Il reste chargé partout : le gain serait invisible.**
- [x] **C02** [P0] Comprendre l'état bimodal à six sites : le plus gros onglet fait 160 ou 206 Mo, le principal 347 ou 410 Mo, à réglages identiques. Il faut identifier le site (rapport par fenêtre dans l'annotation) et la cause (A/B test du site, publicité, vidéo). **Fait (compris) : l'écart du principal vient du worker Remote Settings, présent ou non au moment de la mesure.** Sur trois labos (9caf80c, 6613cf1, 48071ce, 9 jobs), le principal fait 280 à 394 Mo, et 518 Mo une fois. Ce jour-là, `RemoteSettings.worker.mjs` pèse 119 Mo dans son rapport ; une autre fois 62 Mo, ailleurs il n'est pas dans les douze plus gros postes. Le reste de l'écart vient de `heap-unclassified` (35 à 52 Mo, voir R03). Le travail du worker est la première synchro (R02) : selon que la mesure tombe pendant ou après, le principal prend 60 à 120 Mo. Côté onglets, bbc.com reste le plus gros (61 à 67 Mo résidents uniques dans tous ces jobs), sans écart notable à 48071ce. Les 129 contre 171 Mo privés de c6bce84 venaient de cette page, qui change d'un chargement à l'autre (publicités, contenu du jour). Conséquence pour le labo : un écart de moins de ~120 Mo entre deux jobs à six sites ne dit rien d'un réglage (règle A01 : trois jobs par côté, plages disjointes).
- [ ] **C03** [P1] `js-non-window/runtime/shared-immutable-strings-cache` atteint ~96 Mo à vingt sites. C'est le source JS gardé pour `Function.prototype.toString`. Il faut voir si Gecko propose un mode de source paresseux ou de rejet pour les scripts tiers bloqués trop tard.
- [ ] **C04** [P1] `script-data` fait ~100 Mo à vingt sites. Il faut comparer avec un profil sans uBlock pour savoir combien les scripts tiers non bloqués coûtent encore.
- [ ] **C05** [P1] `heap-unclassified` des processus de contenu fait 44 Mo à six sites et 166 Mo à vingt. DMD aussi.
- [ ] **C06** [P1] À vingt sites, les processus `webCOOP+COEP` (npmjs, cloudflare) sont séparés. Il faut voir s'ils restent après fermeture de l'onglet.
- [ ] **C07** [P1] Le processus `webServiceWorker=https://youtube.com` vit 13 Mo pour un service worker. Il faut limiter la durée de vie des service workers inactifs (`dom.serviceWorkers.idle_timeout`).
- [ ] **C08** [P1] Mesurer la décharge automatique d'onglets sous pression mémoire réelle (Windows avec 4 Go et 8 Go), pas seulement l'émulation.
- [ ] **C09** [P1] Ajouter au labo une ligne « 20 sites + 10 min » pour voir si la mémoire redescend, ou monte (fuites des sites).
- [ ] **C10** [P1] Ajouter une ligne « une heure de navigation scriptée » (fuites du HUD, de l'agent ou d'uBlock sur la durée).
- [ ] **C11** [P2] Le cache d'images décodées est plafonné en Économe : tester un plafond plus bas sur 3 jobs avant de le changer.
- [ ] **C12** [P2] Mesurer le bfcache réel en navigation (2 pages) contre 0 page, sur 3 jobs.
- [ ] **C13** [P2] Les polices web : mesurer le cache `gfx/font-cache` à vingt sites.
- [ ] **C14** [P2] La vidéo : mesurer le processus RDD et les décodeurs matériels sur un vrai PC (YouTube 1080p) contre Brave.
- [ ] **C15** [P2] Tester l'isolation par site « haute valeur seulement » (déjà en Ultra-léger) sur la sécurité réelle : quelles origines sont considérées sensibles, et est-ce documenté honnêtement ?
- [ ] **C16** [P2] Mesurer le coût mémoire des onglets épinglés et des conteneurs (un processus par conteneur et par site ?).
- [ ] **C17** [P3] Explorer `dom.ipc.processCount.webIsolated` au-delà de 1 (partage) contre l'isolation stricte : mémoire contre sécurité, mesuré sur 3 jobs.
- [ ] **C18** [P3] Étudier le « tab unloading » proactif par score (taille × ancienneté) au lieu du LRU simple.

## RAM : uBlock Origin et le processus d'extension

- [x] **U01** [P0] La page de fond d'uBlock pèse 42 à 80 Mo selon les jobs. Il faut comprendre ce qui varie (sélection compilée chargée ou non, listes en cours de mise à jour au moment de la mesure). **Fait (compris) : après toutes les mesures d'un run (le labo ferme ensuite le navigateur), un GC et un CC complets sont lancés et la mémoire d'uBlock est relue. Labo de c6bce84 : avant le GC, la page de fond pèse 41, 64 ou 122 Mo selon le job (dont 47,5 Mo de chaînes, `js-zones/strings`, dans le plus lourd) ; après, le processus d'uBlock retombe à 40,7 à 41,8 Mo dans 4 relevés sur 5 (56 Mo dans le cinquième). L'écart est donc du déchet de compilation des listes, que le GC n'a pas encore ramassé au moment de la mesure, pas de la mémoire gardée. Piste à mesurer au labo (règle A01) : une passe mémoire tardive dans le processus d'uBlock, après sa compilation, en plus de celle du démarrage.** *Ajout (labos 9caf80c à 48071ce) : après GC, le processus d'uBlock fait souvent ~190 Mo (13 valeurs sur 20 au-dessus de 80 Mo), contre 41 Mo à c6bce84. C'est de la mémoire vivante. Le code d'uBlock 1.77.4 (`src/js/start.js`) l'explique, en accord avec le profil d'E02 : au lancement, si une liste choisie a au moins deux fois sa période de mise à jour, uBlock lance une mise à jour « d'urgence » 2 s après (37 s sinon). Il télécharge une liste par seconde, les recompile, puis écrit son cache (`selfieDelayInSeconds` : 53 s). Un profil neuf a toujours les vieilles listes du paquet, donc chaque passage du labo fait tout ce travail. Les 41 Mo valent une fois ce travail fini ; un utilisateur ne paie les ~190 Mo que le temps d'une mise à jour. Reste à lire l'état d'uBlock au moment de la mesure (U01b).*
- [ ] **U01b** [P1] Lire au moment de la mesure si uBlock met à jour ses listes (date de ses ressources, `assetsUpdate`), et voir si livrer des listes récentes avec chaque version évite une mise à jour, puis une compilation, au premier lancement.
- [x] **U01c** [P1] **Bug trouvé par la ligne E02b du labo** : « bloqueur coupé » (`adblock: false`) ne coupait rien sur un profil existant. La politique retirait seulement l'entrée d'uBlock, et la copie déjà installée (livrée avec le moteur, installée au premier démarrage) continuait de tourner : 37,5 Mo de page de fond et 6,9 % d'un cœur au repos dans la ligne « uBlock coupé ». **Fait (74cda9a)** : coupé, les deux bloqueurs passent en `installation_mode: blocked`, ce qui les retire du profil. Rallumé, uBlock se réinstalle depuis addons.mozilla.org. Vu dans le labo : plus de page de fond d'uBlock dans la ligne « uBlock coupé », et un processus d'extension de 29 Mo (le HUD seul) au lieu de 134.
- [x] **U02** [P0] Le processus d'extension pèse 130–175 Mo au total. Il faut séparer la part d'uBlock de la part du HUD (rapport par add-on dans about:memory) et l'afficher dans l'annotation du labo. **Fait (tour 29) : l'annotation du labo donne `addons (explicit MB)` ; le HUD tient ~2 Mo dans le processus d'extension, uBlock 45 à 83 Mo (272 Mo dans un job).**
- [x] **U03** [P1] La CPU d'uBlock à 20 sites a atteint 14,6 % d'un cœur dans un job. Il faut identifier le travail (cosmétique ? procédural ? MutationObserver ?) avec le profiler. **Fait (tour 30, `docs/MEMORY-LAB.md`) : au repos, le processus d'uBlock prend 0,1 à 0,6 % d'un cœur (CPU par processus et par fil, trois jobs) ; le reste va au processus principal et aux onglets lourds (YouTube). Couper le badge de l'icône et les totaux sauvegardés toutes les 23 s (`showIconBadge`, `requestStatsDisabled`) n'a rien gagné : 1 819–1 948 Mo contre 1 740–1 936, CPU 11,5 % contre 8,7 %. Pas livré. Conclusion : ni alléger ni forker uBlock ne changerait ces chiffres ; un fork perdrait en plus la signature et les mises à jour de Mozilla (K05, K06). Limite : la CPU de ses scripts dans les pages se mélange à celle des pages.**
- [ ] **U04** [P1] Retester uBlock Origin Lite (MV3, sans page de fond persistante) avec les listes équivalentes, sur 3 jobs, en mémoire **et** en efficacité de blocage (sonde publicitaire). Ne jamais le présenter comme défaut sans preuve d'efficacité.
- [ ] **U05** [P1] Les listes Maximum allégées : mesurer le taux de blocage réel sur 50 sites contre les listes complètes (on a retiré 7 listes AdGuard sur la base de la mémoire seulement).
- [ ] **U06** [P1] Les mises à jour des listes d'uBlock : vérifier la fréquence (assetsUpdatePeriod) et le coût CPU et réseau. Les espacer en Économe.
- [ ] **U07** [P1] `suspendUntilListsAreLoaded` : mesurer le temps de première page au démarrage à froid, puisque les pages attendent uBlock.
- [ ] **U08** [P2] Le filtrage cosmétique générique coûte du CPU sur chaque page. Il faut tester `ignoreGenericCosmeticFilters` en Économe et mesurer l'efficacité.
- [ ] **U09** [P2] Le snapshot (« selfie ») d'uBlock : vérifier qu'il est écrit une fois et relu à chaque démarrage. Sinon, c'est une compilation à chaque lancement.
- [ ] **U10** [P2] Le moteur de trimming d'AutoConfig sonde uBlock toutes les 30 s (`BLOCKER_POLL_SECS`). Il faut passer à un événement plutôt qu'à un sondage.
- [ ] **U11** [P2] Les listes régionales : vérifier qu'une seule est ajoutée, selon la langue, et pas plusieurs.
- [ ] **U12** [P3] Évaluer un bloqueur natif (règles DNR compilées côté moteur, comme Brave en Rust) : énorme chantier, mais c'est la vraie source de l'écart avec Brave.

## RAM et CPU : notre propre HUD

- [x] **H01** [P0] La page de fond du HUD est persistante (MV2) : 2 369 lignes, une vingtaine d'appels de minuteurs et jusqu'à six `setInterval` (batterie, santé et rappels toutes les 10 min toujours armés ; connexions, sommeil des onglets et nettoyage de l'historique selon l'usage et les réglages). Il faut la passer en page d'événements (non persistante) ou regrouper tous les minuteurs en un seul réveil adaptatif. **Fait (sans page d'événements, que les écouteurs `webRequest` bloquants interdisent en MV2) : plus aucun minuteur armé pour rien. Batterie seulement si le mode batterie est activé ; santé seulement quand une fenêtre OxideFox a le focus ; rappels et veilles seulement s'il en existe. Connexions, sommeil des onglets et historique l'étaient déjà. Réglages par défaut, OxideFox en arrière-plan : la page de fond ne se réveille plus. Testé (armement unique, arrêt, appel réel).**
- [ ] **H02** [P2] Le panneau Connexions n'écoute `<all_urls>` que tant qu'il est ouvert (vérifié dans `watchConnections` : arrêt automatique après inactivité). Il manque un test qui empêche une régression.
- [x] **H03** [P0] `onBeforeRequest` bloquant sur chaque navigation principale (`focusGuard`) : une attente synchrone vers le processus d'extension à chaque clic. Il faut mesurer la latence ajoutée et ne l'enregistrer que si le mode concentration est actif. **Fait : `focusGuard` n'est enregistré que pendant une session de concentration, et seulement pour les sites distrayants ; l'écouteur des conteneurs ne se réveille que pour les banques et les messageries. Un test (`hud.test.mjs`) échoue si un écouteur bloquant vise toutes les adresses.**
- [ ] **H04** [P2] La compatibilité d'agent utilisateur n'est bloquante que sur les hôtes listés (vérifié : `uaCompatPatterns`, rien si la liste est vide). Il manque un test anti-régression.
- [ ] **H05** [P1] Le script de page HUD est enregistré pour tous les sites. Il faut le charger à la demande (barre de commande, outils m01–m15) plutôt que partout, ou au moins garder un chargeur minimal et charger le reste à l'usage.
- [x] **H06** [P1] `TAB_TEXT_PROBE` lit `document.body.innerText` jusqu'à 2 000 000 caractères. C'est coûteux sur les grosses pages : il faut plafonner bien plus bas, et seulement à la demande. **Fait** : le constat était à moitié faux. `TAB_TEXT_PROBE` coupe déjà à 30 000 caractères et ne tourne qu'à la demande (« demander à mes onglets »). Les 2 000 000 caractères venaient de la vérification d'un téléchargement, qui renvoyait au fond tout le texte de la page. Son script de page (`HASH_LINES_PROBE`) ne renvoie plus que les lignes qui portent une SHA-256 : au plus 500, et 2 000 caractères de part et d'autre du hachage pour une ligne longue. Un hachage au-delà de l'ancienne coupe est maintenant trouvé (test sur une page de 3,6 millions de caractères). Mutation : 26 sur 26 tués.
- [ ] **H07** [P1] La recherche locale (`local-search.mjs`) : mesurer l'index en mémoire (historique, notes, signets) et son coût de reconstruction.
- [x] **H08** [P1] Les captures d'écran de l'agent (`agent-shots-model`) : vérifier qu'elles ne restent pas en mémoire (data URL) après usage. **Fait** : les images du journal des agents (option, jamais en navigation privée) ne restent pas en mémoire. Le fond les lit et les écrit dans `storage.local` à chaque prise : au plus 30 JPEG de 90 Ko, 480 px de large. Le seul cache en mémoire était celui de l'annotateur : des PNG pleine page, jusqu'à 3, remis une seule fois. Une capture dont la page ne la demande jamais (onglet fermé avant) part maintenant au bout d'une minute (test ajouté).
- [x] **H09** [P1] Le panneau Connexions garde un historique des requêtes. Il faut un tampon borné, vidé à la fermeture du panneau. **Fait (déjà là, vérifié)** : `connections-model.mjs` borne chaque onglet à 300 hôtes, aux 10 requêtes les plus lourdes et aux 20 dernières en échec, avec des chemins coupés à 120 caractères. Le fond n'écoute `webRequest` que tant que le panneau le demande. 10 s sans demande (panneau fermé), il retire ses écouteurs et vide tout (`stopConnections`).
- [ ] **H10** [P2] `vault-store.mjs`, les notes et les macros : tout est-il chargé au démarrage, ou à la demande ?
- [ ] **H11** [P2] La page de démarrage (`start.html`) est une extension : mesurer son coût par nouvel onglet (fond animé, fond d'écran, flux).
- [ ] **H12** [P2] La barre latérale du HUD : mesurer sa mémoire ouverte contre fermée.
- [ ] **H13** [P2] Le HUD se connecte au démon par WebSocket : vérifier la reconnexion exponentielle (pas de boucle serrée si le démon est absent).
- [ ] **H14** [P2] La DevTools page (`devtools_page`) se charge à chaque ouverture des DevTools : la garder légère.
- [ ] **H15** [P3] Réécrire le HUD en MV3 à terme (Firefox garde MV2, mais MV3 impose une page d'événements et des permissions plus fines).

## CPU au repos, énergie et batterie

- [x] **E01** [P0] Au repos, OxideFox prend 1,4 à 5,4 % d'un cœur à six sites contre ~1,3 % pour Brave, et 9 à 17 % à vingt sites contre 2,7 à 10 %. Il faut une ventilation par thread sur 3 jobs et une cible chiffrée (≤ Brave + 1 point). **Fait : la cible est fixée (`CPU_TARGET_POINTS` = 1 dans `scripts/memory-lab.mjs`) et le résumé du labo dit pour chaque ligne si elle est tenue ou ratée, et de combien. Chaque run donne sa ventilation par processus et par thread (étape « Idle CPU by process and thread »). Labo de c6bce84 : à six sites, cible tenue dans 2 jobs sur 3 (2 % contre 2,4 % permis, 2,6 % contre 3,4 %), ratée de 0,1 point dans le troisième ; à vingt sites, ratée de 3,1 points (12,6 % contre 8,5 % pour Brave). À vingt sites, le temps va au `MainThread` du principal (3 à 3,9 %), au `MainThread` de l'onglet YouTube (2 à 4,6 %), au `URL Classifier` (Safe Browsing, 1,5 %), au thread `Gamepad` (0,5 à 0,7 %, mais le couper n'a rien gagné au tour 26) et au `DOMCacheThread`. Atteindre la cible reste le travail d'E02 et des points CPU suivants.**
- [x] **E02** [P0] Le `MainThread` du principal prend 0,6–2 % au repos. Il faut profiler (Gecko Profiler en CI sur Windows) ce qui tourne : minuteurs d'AutoConfig, sessionstore, HUD, `working_set`. **Fait : chaque passage du labo profile maintenant 12 s le thread principal de chaque processus, une fois stabilisé et après la mesure CPU pour ne pas la fausser (`Services.profiler`, sans symboles : étiquettes de Gecko et fonctions JS). `scripts/gecko-profile.mjs` (testé) écarte les attentes et range le CPU par cadre et par fonction JS (étape « Main thread profile »). Labo de 48071ce : le principal ne travaille que 2 à 27 échantillons sur environ 1 200. Ni les minuteurs d'AutoConfig, ni le HUD, ni `working_set` n'apparaissent. Le sessionstore est marginal (`canSave`, `#getWindowDimension`, `TabStateCache.update`, `SessionCookies.observe`). Le reste se répartit en GC/CC, code natif sans étiquette, messages IPC et requêtes des pages qui passent par le `webRequest` d'uBlock (`serializeRequestData`), plus la mise à jour de son badge (`updateButton`). À vingt sites s'y ajoute `BrowserThumbnails` : à chaque page chargée, Gecko demande les « top sites » de la page Nouvel onglet avant de vérifier que la capture est coupée (aucune préférence ne l'évite). Côté uBlock, son processus écrit dans la fenêtre mesurée le cache de ses listes compilées (`s14e-serializer`, `cachestorage.js`, `IDBObjectStore.put`), un travail ponctuel après une compilation. Suites : E02b et E02c.**
- [x] **E02b** [P1] Mesurer ce que coûte le `webRequest` d'uBlock au principal au repos (une ligne du labo sans uBlock face à la même avec, profils comparés), et le badge (`showIconBadge`) : la différence avec Brave, dont le bloqueur est natif, vient en partie de là. **Fait (compris, 74cda9a)** : la ligne « 20 sites, uBlock coupé » donne au processus principal 3,6 à 6,1 % d'un cœur au repos, contre 1,7 à 8,5 % avec uBlock. Les plages se recouvrent : au repos, il n'y a pas de requêtes, donc le `webRequest` d'uBlock ne coûte rien au principal. Son coût est la mémoire : au moins 57 Mo de moins sans lui à vingt sites (1694–1745 contre 1802–1887 Mo, 3 jobs de chaque côté), dont environ 105 Mo de processus d'extension (29 contre 134 Mo). Le CPU du principal au repos vient d'ailleurs (GC/CC, minuteurs des sites).
- [x] **E02c** [P2] `BrowserThumbnails` interroge les « top sites » de Places à chaque page chargée, même capture coupée. Voir si l'AutoConfig peut le désinscrire proprement (`BrowserThumbnails.uninit`) sans casser `topSites.get` de la page de démarrage. *En cours : le script moteur le retire de `browser-window-idle-tasks` avant la première fenêtre, en Économie et Extrême (`oxidefox.thumbnails_helper_off`). `topSites.get` passe par `NewTabUtils`, pas par ce module. Les vérifications moteur en CI échouent s'il démarre encore. **Fait : vu en CI sur le vrai moteur (3bf9b8b, vérifications moteur vertes).***
- [ ] **E03** [P1] Le `working_set.rs` sonde toutes les 15 s (`POLL_SECS`). Il faut passer à des notifications Windows (job objects, `CreateMemoryResourceNotification`) plutôt qu'au sondage.
- [ ] **E04** [P1] Les réveils du launcher Rust : compter les réveils par minute au repos (ETW), avec une cible proche de zéro.
- [ ] **E05** [P1] Le minuteur de sauvegarde du sessionstore (`browser.sessionstore.interval`, déjà allongé) : mesurer les écritures disque par heure.
- [ ] **E06** [P1] Le mode batterie du HUD : vérifier qu'il réduit vraiment la fréquence d'images et suspend les vidéos de fond, puis le mesurer sur un portable réel.
- [ ] **E07** [P1] Les onglets en arrière-plan : le budget de minuteurs à un tiers n'a rien donné (tour 28). Il faut chercher les vrais coupables à vingt sites (YouTube 2–3 %, Wikipédia 1,3 %).
- [ ] **E08** [P2] `layout.frame_rate=-1` (auto) : vérifier qu'un écran 144 Hz ne fait pas tourner les animations à 144 i/s en Économe.
- [ ] **E09** [P2] Mesurer la consommation électrique réelle (Windows Energy Estimation Engine, `powercfg /srumutil`) contre Edge et Brave.
- [ ] **E10** [P2] Vérifier l'« efficiency mode » de Windows 11 (EcoQoS) pour les processus de contenu en arrière-plan : Gecko le fait-il ? Sinon, le launcher pourrait le demander.
- [ ] **E11** [P2] Les écritures disque au repos : compter les octets par heure (cache, places, sessionstore, uBlock, HUD storage) avec une cible.
- [ ] **E12** [P3] Couper le réseau des onglets en sommeil (pas de requêtes de fond des sites endormis).

## Démarrage, disque et installateur

- [ ] **D01** [P0] Le démarrage à froid réel sur disque dur et PC modeste n'a jamais été mesuré. La CI (SSD rapide) donne 1,6 s après Gecko et 2 s après le launcher. Il faut le mesurer sur un vrai PC.
- [ ] **D02** [P1] L'installateur fait 107,5 Mo. Il faut voir ce que pèsent `dxcompiler.dll` (24 Mo, WebGPU), `onnxruntime.dll` + `mozinference.dll` (15 Mo, IA locale de Firefox) et les DLL du Windows App SDK (~6 Mo), et décider honnêtement de chacun.
- [ ] **D03** [P1] `uninstall/helper.exe` (1,5 Mo) : le garder seulement si « définir par défaut » en dépend. Le vérifier sur un vrai Windows.
- [ ] **D04** [P1] `browser/components/shell/assets/kit.gif` (0,8 Mo, animation d'accueil de Firefox) : inutile si l'accueil d'OxideFox le remplace. C'est un petit gain, mais propre.
- [ ] **D05** [P1] Les add-ons système gardés dans `browser/features` : il faut les lister dans l'annotation (la ligne `trim:` n'apparaît pas quand le moteur vient du cache) et décider de chacun.
- [ ] **D06** [P1] `omni.ja` (50 Mo) et `browser/omni.ja` (56 Mo) : lister ce qui ne sert pas (Pocket, newtab d'Activity Stream, about:welcome, Shopping, promos). Retirer du contenu des omni.ja est risqué, donc uniquement avec un test e2e complet.
- [ ] **D07** [P1] Les langues : on embarque des langpacks. Il faut vérifier qu'on n'embarque pas toutes les langues quand une seule sert, et proposer les autres à la demande.
- [ ] **D08** [P2] Le cache de démarrage (`startupCache`) : vérifier qu'il n'est pas invalidé à chaque mise à jour du launcher seul.
- [ ] **D09** [P2] La première exécution compile les listes d'uBlock (~minutes de CPU sur un PC lent). Il faut livrer un selfie précompilé dans l'installateur, s'il est portable.
- [ ] **D10** [P2] Le profil neuf : mesurer sa taille après une semaine (cache, places, storage) et la plafonner.
- [ ] **D11** [P2] L'installateur Inno en LZMA2 max : mesurer le temps de décompression sur un PC lent (le gain de 0,5 Mo vaut-il plus de secondes d'installation ?).
- [ ] **D12** [P2] Les mises à jour delta : mesurer leur taille réelle pour un changement de launcher seul ou de moteur.
- [ ] **D13** [P3] Proposer une version « portable » (zip) vraiment portable, avec le profil à côté et sans écrire dans le registre.

## Moteur Gecko en profondeur

- [x] **G01** [P0] Les releases utilisent le Gecko non marqué de Mozilla, pas un moteur recompilé. Il faut le dire partout, ce qui est déjà fait, et ne jamais laisser croire à un moteur « optimisé ». **Fait : README (« Gecko (Mozilla's unbranded build) »), ENGINE.md et les notes de version le disent ; aucune page n'annonce un moteur recompilé ou « optimisé » (vérifié par `grep` au tour 29).**
- [ ] **G02** [P1] Relancer la compilation du moteur depuis les sources pour Windows (mise en pause) avec des options de taille et de mémoire : sans tests, sans crashreporter, sans updater, sans maintenance service, `--disable-webspeech` si inutile, `--disable-parental-controls`, sans les modules ML. Il faut la mesurer contre la build Mozilla.
- [ ] **G03** [P1] La build source Windows prend 2–3 h sur les runners, donc impossible dans la limite de 2 minutes par job. Il faut une stratégie : cache sccache, build hebdomadaire, artefact réutilisé.
- [ ] **G04** [P1] Une build source permettrait la PGO et la LTO de Mozilla. Sans elles, elle serait plus lente que la build officielle. À ne pas livrer sans comparer la vitesse (Speedometer).
- [ ] **G05** [P1] La build source permettrait aussi de retirer pour de bon : la télémétrie (`MOZ_TELEMETRY_REPORTING` absent), Normandy, Pocket, les promos, Nimbus. Il faut lister ce que chaque option enlève vraiment.
- [ ] **G06** [P1] Le suivi des versions de Gecko : la veille (engine-watch) existe. Il faut un test qui échoue si le moteur livré a plus de N jours de retard sur une version de sécurité de Firefox.
- [ ] **G07** [P1] Les versions point (162.0.1) sont sorties avant le dossier des langpacks : un repli est en place. Il faut tester aussi le cas d'une version de sécurité urgente (« chemspill » de Mozilla) sans langpack disponible.
- [ ] **G08** [P2] Les préférences mortes : l'audit compare avec la source de Gecko. Il faut aussi signaler les préférences fixées à leur valeur par défaut (P09 de la revue 500).
- [ ] **G09** [P2] Le script AutoConfig (`oxidefox.cfg`) s'exécute dans le principal avec les privilèges système. Il faut le garder minimal, l'auditer ligne par ligne et le signer ou le hacher dans l'installateur pour détecter une modification.
- [ ] **G10** [P2] `userChrome.css` est activé (`toolkit.legacyUserProfileCustomizations.stylesheets`) : c'est une fonction de Firefox qui coûte un peu au démarrage. Il faut voir si nos styles peuvent passer par un thème ou une feuille intégrée plutôt que par un fichier profil.
- [ ] **G11** [P2] Les politiques (`policies.json`) sont lisibles et modifiables par l'utilisateur dans le dossier d'installation (%LOCALAPPDATA%). Un logiciel malveillant local peut ajouter une extension forcée. Il faut documenter le risque et vérifier les ACL.
- [ ] **G12** [P2] Évaluer un Gecko ESR (moins de mises à jour, moins de risque de casse) contre la Release (corrections plus rapides). Décider et documenter.
- [ ] **G13** [P3] Une build ARM64 Windows (Snapdragon X), Windows-only ne voulant pas dire x64-only.
- [ ] **G14** [P3] Évaluer Servo, Ladybird et Blink. Non : rester sur Gecko, mais écrire pourquoi.

## Sécurité : surface d'attaque locale

- [x] **S01** [P0] Activer le jeton du démon par défaut (`daemon_token=true`), avec un fichier jeton protégé par les ACL de l'utilisateur. Aujourd'hui, tout processus local qui peut joindre 127.0.0.1 pilote le navigateur. **Fait : `daemon_token` est activé par défaut (commit 29bad5f). La CI vérifie qu'une page web ne joint pas le démon et qu'un client ligne sans jeton reçoit -32001.**
- [x] **S02** [P0] Le démon accepte des connexions TCP ligne par ligne sans origine. Il faut exiger le jeton pour tout client non-extension, même quand `daemon_token` est coupé, ou passer à un tube nommé Windows avec ACL (pas de port réseau du tout). **Fait : jeton activé par défaut (un client ligne envoie `auth` d'abord) ; et quand l'utilisateur le coupe, le démon du navigateur ne répond plus qu'aux méthodes de lecture pour tout client autre que le HUD (-32001 pour le reste), testé par une vraie connexion TCP. Le tube nommé Windows reste une piste (pas de port du tout), plus nécessaire pour fermer ce trou.**
- [x] **S03** [P0] Lister toutes les méthodes du démon et leur niveau de risque : ouvrir une URL, lire une page, exécuter un script de page, cliquer (agent), télécharger, lire le coffre de prompts. Chaque méthode dangereuse doit demander une confirmation dans le navigateur. *En cours : un programme qui détient le jeton (script, agent) ne peut plus affaiblir une protection, réinitialiser les réglages, supprimer un profil ni toucher à la clé IA (-32017) ; seul le HUD le peut. L'inventaire est fait : `METHOD_RISK` classe les 46 méthodes du launcher (lecture, changement, action, supervisé, HUD, utilisateur), docs/API.md › *Who may call what* donne la même table et un test vérifie que le code, la table et la doc concordent. Au passage, un programme extérieur ne peut plus effacer le journal des agents, revenir à la version précédente ni restaurer une sauvegarde (-32017). La confirmation est faite : une méthode « action » (redémarrage, requête HTTP, Tor, profil, dossier, page du moteur, assistant, mise à jour) appelée par un programme extérieur attend que l'utilisateur l'autorise dans une petite fenêtre d'OxideFox (`pages/confirm.html`, via le pont des agents, `kind: "confirm"`). La fenêtre nomme la méthode et au plus un site ou un nom, jamais un chemin, une requête, des en-têtes ou une conversation. Un refus donne -32018, l'absence de réponse en 60 s donne -32015, et trois refus de suite bloquent `outside-program` jusqu'au déblocage depuis le panneau latéral. Chaque décision va dans le journal des agents. La réponse n'est acceptée que de la page elle-même avec un nonce à usage unique. Les appels du HUD et ceux du launcher lui-même (mise à jour auto) ne sont pas concernés (nouveau drapeau `FROM_OUTSIDE` du démon). 3 tests Rust, 10 tests JS, mutation 29/29. **Fait : vu passer en vrai navigateur en CI (6613cf1, tour E sous Windows) : l'appel extérieur `browser.folder.open` ouvre la fenêtre, « Refuser » est cliqué dans la page, le programme reçoit -32018.** Ce test a d'abord échoué, et il a trouvé un vrai défaut : le panneau traitait les demandes d'agents une par une, donc un agent qui attendait l'utilisateur sur sa page bloquait la fenêtre de confirmation. Il fait maintenant tourner jusqu'à quatre agents côte à côte (les demandes d'un même agent restent à la suite). Une fenêtre laissée sans réponse donne bien -32015. Le test échoue désormais si l'appel passe sans fenêtre ou si le refus ne refuse pas.*
- [ ] **S04** [P1] La protection contre le DNS rebinding : vérifier `Host` et `Origin` sur le WebSocket et sur HTTP `/rpc`. Il faut un test e2e avec une page web qui tente `fetch("http://127.0.0.1:9477/rpc")` et `new WebSocket(...)`. *En cours : les contrôles `Host` et `Origin` existent côté démon (tests unitaires, dont `Host: rebind.example`). Le test e2e est écrit dans les vérifications du vrai moteur : depuis https://example.com, la page tente un POST simple sur `/rpc` et un WebSocket qui poussent chacun une trace marquée ; la trace ne doit jamais arriver, et une trace témoin envoyée avec le jeton doit arriver. Reste à le voir passer en CI Windows.*
- [ ] **S05** [P1] Le port RDP (débogage distant) est ouvert quand le moteur n'est pas embarqué (Firefox système). C'est un accès total au navigateur pour tout processus local. Il faut le documenter en rouge, ou le refuser par défaut.
- [ ] **S06** [P1] Le port du démon est fixe (9477 par défaut) : n'importe quel logiciel sait où frapper. Il faut un port aléatoire, écrit dans un fichier protégé.
- [ ] **S07** [P1] Sur Windows multi-utilisateur, deux sessions sur la même machine partagent 127.0.0.1. Il faut un test qui vérifie qu'un autre compte ne peut pas parler au démon (jeton plus ACL).
- [x] **S08** [P1] `daemon-token.txt` : vérifier son ACL (lecture par le seul utilisateur) sous Windows, pas seulement les droits Unix. *En cours : sous Windows, le jeton du démon et la clé d'IA reposaient sur le dossier par utilisateur. Une copie portable (`portable.txt`) peut vivre dans un dossier que tous les comptes lisent. Les deux fichiers reçoivent maintenant une ACL protégée : propriétaire et SYSTEM seulement, rien d'hérité (`SetFileSecurityW`, SDDL `D:P(A;;FA;;;OW)(A;;FA;;;SY)`). Un test Windows lit l'ACL avec `icacls`.* **Fait (fdf80ad)** : vu en CI, `OWNER RIGHTS:(F)` et `NT AUTHORITY\SYSTEM:(F)`, rien d'hérité, ni Users ni Everyone.
- [ ] **S09** [P1] `browser_host.rs` (le canal de l'hôte) : faire un audit de chaque commande reçue et de la validation des chemins, sans traversée de dossier.
- [ ] **S10** [P2] Limiter le débit et la taille des requêtes du démon (anti-DoS local, mémoire bornée).
- [ ] **S11** [P2] Faire tourner un fuzzer sur le parseur JSON maison (`oxidefox-protocol`) et sur le parseur WebSocket (`ws.rs`), avec cargo-fuzz en CI sur un budget court.
- [ ] **S12** [P2] Le démon tourne dans le processus du launcher : un crash du démon fait tomber le launcher ? Il faut vérifier l'isolement par thread et `catch_unwind`.
- [ ] **S13** [P2] Journaux : vérifier qu'aucun jeton ni contenu de page n'est écrit dans les logs du launcher.

## Sécurité : extension HUD

- [x] **X01** [P0] Réduire les permissions : `management`, `browsingData`, `cookies` et `webRequestBlocking` sont-elles toutes nécessaires ? Il faut passer ce qui est possible en `optional_permissions`, demandées à l'usage. **Fait : `activeTab`, redondant avec `<all_urls>`, est retiré. `SECURITY.md` justifie maintenant chaque écouteur `webRequest`. `management` (qui peut lister et couper les autres extensions, uBlock compris) est passée en `optional_permissions` : Firefox la demande au premier clic sur la vérification des extensions, et un test vérifie que chaque appel la précède. `cookies` reste (Firefox l'exige pour les conteneurs) ; `browsingData` reste aussi, car « Oublier ce site » part de la barre de commandes et d'un raccourci, où la demande de Firefox ne peut pas s'afficher. `history` reste : l'effacement automatique (`history_days`) et l'avertissement « première visite » sur un champ de mot de passe le lisent tout seuls, la recherche locale et « Oublier ce site » partent de la barre de commandes, et aucun de ces cas n'est un clic où Firefox peut demander. `topSites` reste : il ne lit rien que `history` ne permette déjà, et Firefox n'affiche pas d'avertissement de plus. Chaque permission a sa justification dans `SECURITY.md`.**
- [ ] **X02** [P0] La CSP autorise `ws://` et `http://` vers `127.0.0.1:*` et `localhost:*`, tous ports. Il faut la restreindre au seul port du démon (impossible statiquement : passer par le launcher qui réécrit le manifeste, ou par un seul port fixe connu). *Bloqué pour l'instant : la commande « Scan ports » du HUD sonde elle-même les ports locaux depuis l'extension, ce qui exige `127.0.0.1:*`. Il faut d'abord déplacer ce scan dans le launcher.* *Fait en partie : `localhost:*` est retiré de la CSP (l'extension ne contacte jamais ce nom ; le démon est en `ws://127.0.0.1`, les sondes visent `127.0.0.1`, l'IA passe par le launcher), et un test interdit `localhost`, `[::1]` et tout joker d'hôte. `127.0.0.1:*` reste : le port du démon change selon le profil (`free_port_pair`) et le manifeste est partagé par tous les profils (fichier proxy vers le dossier source), et le scan de ports lit les en-têtes et le corps pour reconnaître le serveur, ce qu'une simple connexion TCP depuis Rust ne donne pas.*
- [x] **X03** [P0] `web_accessible_resources: ["src/*"]` expose tout le code du HUD à toutes les pages : empreinte numérique (une page détecte OxideFox) et surface d'attaque. Il faut le restreindre au strict nécessaire. **Fait : `web_accessible_resources` liste les 25 modules du script de page un par un ; un test vérifie que la liste égale le graphe d'imports de `content.mjs` et n'expose ni la page de fond, ni le client du démon, ni le code IA.**
- [x] **X04** [P1] `tabs.executeScript` avec du code construit (`wrapScript(snippet)`) : vérifier qu'aucune donnée de page ou d'agent n'est concaténée sans échappement dans le code exécuté. **Fait** : audit des 15 endroits où le HUD fait tourner du code dans une page. Ce sont des constantes de module, deux textes fixes, deux gabarits qui ne contiennent que des constantes numériques, et trois constructeurs (`wrapScript`, `notePrompt`, `navigatorOverrideCode`) qui passent chaque valeur par `JSON.stringify`. Le seul code exécuté tel quel est l'extrait de l'utilisateur, et aucun site ne peut en ajouter. `page-code.test.mjs` exécute les trois constructeurs avec des textes hostiles (guillemets, gabarit, U+2028, fermeture de fonction) : ils restent des données. Il échoue aussi si un nouvel appel construit du code à partir d'autre chose (vérifié en injectant `tab.url` et `tab.title`).
- [x] **X05** [P1] Les messages entre le script de page et le fond : valider l'expéditeur (`sender.id`, `sender.url`) et le schéma de chaque message. **Fait** : le fond n'accepte que les types de `MSG` (`isHudMessage`). Chaque cas valide ses champs (méthode en texte, nombres entiers, appareil connu). Ce qui lit l'utilisateur (texte de la page, onglets, connexions, captures, méthodes réservées) exige une page d'OxideFox (`fromExtensionPage`, par `sender.url`). Aucun script de contenu ne relaie de `postMessage` d'une page web, donc une page ne parle jamais au fond. Ajouté : un expéditeur qui porte l'identifiant d'une autre extension est ignoré (test).
- [ ] **X06** [P1] Le HUD peut lire le texte de toute page (sondes). Il faut le documenter dans PRIVACY et ne jamais l'envoyer hors de la machine sans action explicite.
- [ ] **X07** [P1] Les connexions sortantes du HUD (GitHub, DuckDuckGo, Wikipédia, MDN, StackExchange, HN, npm, crates, PyPI, arXiv, Nominatim) : chacune doit être déclenchée seulement par une recherche de l'utilisateur. Il faut le vérifier par un test réseau (aucune requête au démarrage).
- [ ] **X08** [P2] Le gestionnaire d'éléments m01 (« element stealer ») copie du HTML de page : risque de XSS si ce contenu est réinjecté dans les pages du HUD. Il faut vérifier l'échappement.
- [ ] **X09** [P2] Les pages du HUD (settings, start, search) : vérifier l'absence d'`innerHTML` avec des données externes, et l'imposer par une règle ESLint.
- [ ] **X10** [P2] La signature de l'add-on HUD : il est installé par la politique et non signé par AMO ? Vérifier comment il passe la vérification de signature (préférence de dérogation ? build non marquée ?) et documenter le risque.

## Sécurité : moteur, bac à sable, mises à jour

- [ ] **K01** [P0] Le délai entre une version de sécurité de Firefox et la release OxideFox correspondante n'est pas mesuré. Il faut une cible (≤ 48 h), une alerte automatique et une release automatisée quand seul le moteur change. *En cours : cible de 48 h écrite dans SECURITY.md ; la veille quotidienne du moteur donne maintenant l'attente en heures face à cette cible dans son ticket et son avertissement (testé). Release automatique faite : `engine-release.yml` se lance après une CI verte sur main. Si, depuis la dernière release, seuls `packaging/engine-floor.txt` et `CHANGELOG.md` ont changé (la PR de la veille du moteur), il crée le tag suivant (`nextTag`, testé) et lance `release.yml` (qui accepte maintenant `workflow_dispatch`, car un tag poussé par un workflow ne déclenche rien). Il se coupe avec la variable `ENGINE_AUTO_RELEASE = off`. Pas encore vu en vrai : il ne tourne que sur main.*
- [x] **K02** [P0] Les mises à jour automatiques d'OxideFox : vérifier la signature ou le hachage de chaque paquet téléchargé (attestation GitHub, sha256 publié) avant installation, et refuser un retour en arrière (downgrade). **Fait : le sha256 de `SHA256SUMS.txt` et l'attestation de provenance GitHub étaient déjà vérifiés ; une release récente sans `SHA256SUMS.txt` est maintenant refusée (`unverified_verdict`, testé). La mise à jour automatique ne prend qu'une version plus récente (`pick` avec `Greater`) ; revenir en arrière n'existe que par la commande explicite de retour arrière.**
- [x] **K03** [P1] Le niveau du bac à sable du contenu sous Windows (`security.sandbox.content.level`) : vérifier en CI qu'il reste au niveau de Firefox (pas abaissé par un réglage d'OxideFox). *En cours : un test Rust interdit tout réglage `security.sandbox.*` dans le code d'OxideFox. Les vérifications moteur sous Windows lisent le niveau (défaut et valeur utilisateur) et échouent sous 8 ou si une valeur utilisateur existe.* **Fait (74cda9a)** : vérifications moteur vertes sous Windows.
- [ ] **K04** [P1] La protection ACG/CIG (Arbitrary Code Guard) et les DLL tierces injectées : vérifier que nos DLL ne cassent pas les mitigations Windows de Gecko.
- [x] **K05** [P1] La politique d'extensions : uBlock est installé par politique depuis le paquet. Il faut vérifier son hachage à chaque démarrage, ou au moins à la mise à jour. **Fait (déjà là, vérifié)** : le moteur non marqué accepte les extensions non signées. Le script moteur relit donc à chaque démarrage le `signedState` de chaque extension, sauf le HUD, et coupe celles dont la signature Mozilla manque ou est cassée (`oxidefox.extensions.unsigned_disabled`). Les vérifications moteur exigent un uBlock signé, au moins une extension vérifiée et aucune coupée. Le paquetage compare aussi uBlock à sa release GitHub (L08).
- [x] **K06** [P1] Les mises à jour d'uBlock passent par AMO (signées) ou par notre paquet ? Il faut éviter de figer une vieille version vulnérable. *En cours : la réponse est AMO. La copie livrée ne sert qu'au premier démarrage, et OxideFox ne touche à aucun réglage de mise à jour des extensions (l'hôte `versioncheck-bg` de l'inventaire V01, c'est cette vérification). Les vérifications moteur échouent maintenant si les mises à jour automatiques d'uBlock sont coupées (`applyBackgroundUpdates`, `extensions.update.*`).* **Fait (fdf80ad)** : vérifications moteur vertes.
- [x] **K07** [P1] HTTPS-First et HTTPS-Only : vérifier le comportement par défaut et les exceptions (https_exceptions), avec un test e2e. *En cours : les vérifications moteur testent déjà l'exception (`https-only-load-insecure` = 1 pour l'hôte listé, 0 pour un autre). Elles lisent maintenant aussi HTTPS-Only (vrai), HTTPS-First (vrai) et l'absence de sonde HTTP en clair. Le test de comportement réel (un site HTTP mis à niveau) demande un hôte non local, car Firefox ne met pas à niveau 127.0.0.1.* **Fait (74cda9a)** : vérifications moteur vertes ; le test de comportement réel reste à faire avec un hôte public.
- [ ] **K08** [P2] CRLite et OCSP : vérifier `security.pki.crlite_mode` en vrai (révocation testée sur un certificat révoqué connu).
- [ ] **K09** [P2] La Safe Browsing : est-elle active ? Si elle est coupée pour la vie privée, la protection anti-phishing repose sur uBlock seul (liste curben-phishing). Il faut documenter le compromis clairement.
- [ ] **K10** [P2] La télémétrie de plantage est coupée (crash reporter retiré) : aucun retour sur les plantages réels. Il faut proposer un rapport local lisible, envoyé seulement par l'utilisateur.
- [ ] **K11** [P2] DNS over HTTPS est coupé par politique. Il faut proposer un choix (DoH avec un résolveur respectueux) plutôt qu'un « non » silencieux, et documenter pourquoi.
- [ ] **K12** [P2] Les certificats d'entreprise (`security.enterprise_roots.enabled`) : vérifier le comportement sous Windows avec un proxy d'antivirus qui intercepte (erreurs MITM).
- [ ] **K13** [P3] WebRTC : la fuite d'IP est masquée par uBlock. Il faut vérifier sans uBlock (bloqueur coupé) et documenter.

## Chaîne d'approvisionnement, signature et publication

- [ ] **L01** [P0] Signer le setup.exe et les binaires (SignPath gratuit pour l'open source, Certum sinon). Le workflow est prêt, mais coupé faute de certificat.
- [x] **L02** [P0] Mettre la section « Code signing policy » sur la page d'accueil, exigée par SignPath. **Fait : section « Code signing policy » du README (statut non signé dit clairement, fichiers concernés, rôles, approbation manuelle avec 2FA, provenance, vie privée), liée depuis le sommaire.**
- [x] **L03** [P1] Les actions GitHub sont épinglées par SHA : bien. Il faut ajouter Dependabot ou Renovate pour suivre leurs mises à jour de sécurité. **Fait (déjà là)** : `.github/dependabot.yml` suit les actions chaque semaine (groupées). Il ne sert qu'une fois sur `main` : Dependabot lit la branche par défaut, donc après la fusion de la PR #1. Rust et JS n'ont aucune dépendance tierce.
- [x] **L04** [P1] `cargo audit` et `cargo deny` en CI (avis RustSec, licences, sources). Vérifier qu'ils tournent réellement et échouent. *En cours : `cargo audit --deny warnings` tourne en CI, mais le workspace n'a aucune crate tierce, donc il n'a rien à voir. `cargo deny` n'apporterait rien de plus. À la place, `verify.sh` échoue si `Cargo.lock` gagne une source de registre ou git : une dépendance doit être une décision.* **Fait (74cda9a)** : Verify vert.
- [x] **L05** [P1] Les dépendances npm des outils de CI (eslint…) : verrouillées, auditées, jamais livrées dans le navigateur. *En cours : `scripts/lint-tools/` verrouille ESLint (`package-lock.json`, `npm ci --ignore-scripts` puis `npm audit`) et pyflakes, ShellCheck et codespell (`requirements.txt` avec hachages, `--require-hashes`). Dependabot les suit. Rien n'est livré dans le navigateur.* **Fait (74cda9a)** : job Lint vert avec `npm ci`, `npm audit` et `--require-hashes`.
- [ ] **L06** [P1] La build reproductible Windows : elle est comparée sur deux runners. Il faut publier la recette pour qu'un tiers la refasse.
- [x] **L07** [P1] Le moteur téléchargé chez Mozilla : vérifier sa signature GPG ou son hachage (SHA512SUMS signé) avant de l'empaqueter. *En cours : le moteur vient de Taskcluster, pas d'archive.mozilla.org. Le paquetage vérifie le SHA-256 de l'archive contre le `chain-of-trust.json` de la tâche Mozilla, lui-même signé Ed25519 par une clé de worker (clés de scriptworker). Il s'arrête en cas d'écart.* **Fait (74cda9a)** : vu en CI, « sha256 eaf415316acd6eff… in chain-of-trust.json signed by the generic-worker key », consigné dans `oxidefox-engine.json`.
- [x] **L08** [P1] uBlock téléchargé : vérifier le hachage contre la release GitHub signée. *En cours : le paquetage compare chaque fichier de l'add-on d'AMO (hors `META-INF/`) avec le `firefox.signed.xpi` de la release GitHub de la même version. Il s'arrête si un fichier diffère.* **Fait (74cda9a)** : vu en CI, « same 667 files as uBlock0_1.77.4.firefox.signed.xpi on its GitHub release ».
- [ ] **L09** [P2] Publier un SBOM (CycloneDX ou SPDX) avec chaque release.
- [ ] **L10** [P2] Les attestations de provenance (SLSA) : elles existent (attest). Il faut documenter comment l'utilisateur les vérifie (`gh attestation verify`).
- [ ] **L11** [P2] La protection de la branche `main` : revue obligatoire, signatures de commits, pas de force-push.
- [ ] **L12** [P2] Le signalement privé des vulnérabilités sur GitHub est refusé (403) par l'API. Il faut que le propriétaire l'active à la main.
- [ ] **L13** [P2] Fournir les manifestes winget et Scoop, prêts mais non soumis (décision du propriétaire), avec le guide.
- [ ] **L14** [P3] Microsoft Store (MSIX) : il signerait gratuitement via le Store. À évaluer comme alternative à la signature payante.

## Vie privée et connexions sortantes

- [ ] **V01** [P0] Faire un inventaire automatique de toutes les connexions au démarrage et au repos pendant 10 min, en CI Windows (proxy de capture). Liste attendue, et échec en cas de connexion inconnue. **Partiel : le lancement par double-clic en CI Windows laisse le navigateur 1 min au repos, Gecko note chaque nom résolu (`MOZ_LOG=nsHostResolver:5`), et tout nom absent de `docs/PRIVACY.md` fait échouer le job (`scripts/network-inventory.mjs`, testé). Premier passage : la règle a trouvé de vraies fuites. Environ 35 sites (grep.app, sourcegraph, docs.rs…) étaient contactés au premier démarrage, parce que chaque moteur `@` ajouté par politique avait une `IconURL` vers le favicon du site : retiré. Le service de connectivité de Gecko (example.org, cloudflare-dns.com, ipv4only.arpa, firefox-portal-detection.com) n'était coupé qu'en *paranoid* alors que PRIVACY le disait coupé : coupé partout. Google était interrogé pour Widevine même sans DRM (`allow-chromium-update`) : coupé quand `drm` est coupé. OpenH264 (Cisco, appels vidéo), `versioncheck-bg.addons.mozilla.org` et `publicsuffix.org` (uBlock) sont maintenant documentés. 10 min : `OXIDEFOX_INVENTORY_SECONDS` (60 à 600), passé à 600 par une exécution CI hebdomadaire et par une entrée de lancement manuel (`gh workflow run ci.yml -f inventory_seconds=600`). Fait le 15/12 (run 49603516930) : après 600 s au repos, 15 noms, tous documentés, les mêmes qu'après 60 s à un miroir près : la liste anti-malware d'uBlock est venue de `malware-filter.gitlab.io` au lieu de `curbengh.github.io`. Pour les connexions par IP directe, qui échappent au journal DNS : pendant le repos, le test relève toutes les 5 s les connexions TCP des processus du navigateur (`Get-NetTCPConnection`) et les rapproche des adresses que le résolveur de Gecko a données (`CompleteLookup: <nom> has <adresse>`, fonctions testées dans `scripts/network-inventory.mjs`). Premier passage en CI (d59838e) : 8 relevés, 12 connexions, toutes expliquées par un nom documenté (Remote Settings, uBlock, Quad9, OpenH264, publicsuffix, versioncheck). Une connexion qu'aucun nom n'explique fait maintenant échouer le job. Reste : l'UDP (QUIC) et les connexions plus courtes que 5 s ne sont pas vues, et un hôte documenté pour une autre raison passe encore.**
- [ ] **V02** [P1] RemoteSettings se connecte à `firefox.settings.services.mozilla.com`. Il faut dire quelles collections sont utiles (CRLite, blocklist d'extensions, protections) et lesquelles couper.
- [ ] **V03** [P1] Les connexions de Gecko au premier démarrage (`detectportal`, `push.services.mozilla.com`, `location.services`, `normandy`, `incoming.telemetry`, `shavar`) : vérifier chacune.
- [x] **V04** [P1] La vérification de mise à jour d'OxideFox (api.github.com) envoie l'IP et la version. Il faut le documenter (déjà fait en partie) et permettre de la couper, ce qui existe avec `check_updates`. **Fait : PRIVACY (en et fr) dit ce que GitHub voit (adresse IP, agent utilisateur du navigateur, aucun cookie), quand (page de démarrage, au plus une fois par jour) et comment couper (`config set check_updates false`) ; la requête part maintenant avec `credentials: "omit"` et sans référent (`pages/start.mjs`).**
- [ ] **V05** [P2] Les favicons et les aperçus de sites dans la page de démarrage : aucun service tiers (pas de Google favicons).
- [ ] **V06** [P2] La traduction locale de Firefox télécharge ses modèles chez Mozilla. Il faut le documenter.
- [ ] **V07** [P2] La résistance à l'empreinte (paranoïaque) : la mesurer sur creepjs ou coveryourtracks en CI et publier le résultat honnête.
- [ ] **V08** [P2] Le HUD est détectable par les pages (ressources web accessibles, voir X03). OxideFox est donc plus « unique » qu'un Firefox nu.
- [ ] **V09** [P3] Mode « zéro connexion » vérifiable : aucune requête hors navigation de l'utilisateur, prouvé par la CI.

## Robustesse : launcher, profils, plantages

- [x] **B01** [P0] Les ~45 `unwrap()`/`expect(` du code de production (hors tests) : faire un audit un par un. Ceux du chemin de lancement doivent devenir des erreurs gérées, car un launcher qui panique, c'est un navigateur qui ne démarre pas. Il faut aussi une règle clippy (`unwrap_used`) hors tests. **Fait : audit fait. Le launcher n'a plus aucun `unwrap()` hors tests, et clippy l'interdit (`deny(clippy::unwrap_used)` dans `oxidefox-cli`). Le seul `expect` restant du lancement porte sur le `policies.json` intégré, testé. Dans le démon, les deux `partial_cmp().expect("finite")` de m07 pouvaient paniquer sur un horodatage infini (`1e999` est lu comme l'infini) : remplacés par `total_cmp`. Les autres `expect` portent sur des échantillons intégrés ou des valeurs construites juste avant.**
- [x] **B02** [P0] Le launcher survit-il à un `config.json` illisible, à un profil verrouillé (parent.lock), à un disque plein ou à un dossier en lecture seule ? Il faut des tests pour chacun sous Windows. **Fait : un `config.json` illisible donne un avertissement et les valeurs par défaut (test existant) ; un `parent.lock` réellement tenu sous Windows (ouvert sans partage, comme Gecko) veut dire « déjà ouvert », un verrou abandonné est effacé (nouveau test, Windows seulement) ; un dossier où Windows refuse d'écrire (icacls en CI Windows) donne une erreur claire, jamais un plantage ; disque plein et lecture seule sont expliqués en français dans la fenêtre d'erreur (testé) ; l'écriture ratée du jeton du démon n'empêche plus le navigateur de s'ouvrir. Le disque plein reste simulé par son message, pas par un vrai disque plein.**
- [x] **B03** [P0] La coupure de courant pendant l'écriture de `user.js`, `config.json` ou `policies.json` : écriture atomique (fichier temporaire puis `rename`) partout. Il faut vérifier chaque `fs::write`. **Fait : `atomic::write` (fichier temporaire, `sync_all`, puis `rename`) sert pour `config.json`, les fichiers du profil (`user.js`…), `policies.json`, le script du moteur, `ready.txt` et la probation des mises à jour, les sommes et la demande de sauvegarde. Les autres écritures (raccourcis, journaux, modèles ADMX) se régénèrent.**
- [ ] **B04** [P1] Les 17 blocs `unsafe` (FFI Win32 dans `main.rs` et `launch.rs`, `unsafe_code` interdit ailleurs) : vérifier que chaque commentaire `SAFETY` dit vrai, en particulier les tailles de tampons et la durée de vie des handles, et les couvrir par un test Windows.
- [ ] **B05** [P1] Deux lancements simultanés (double-clic rapide) : un seul Gecko, le second transmet l'URL. Il faut le tester sous Windows avec 10 lancements en parallèle.
- [ ] **B06** [P1] Le chemin du profil avec des caractères non ASCII (prénom accentué, chinois) et OneDrive (dossier Documents redirigé) : il faut des tests.
- [ ] **B07** [P1] Un antivirus qui verrouille un fichier du profil pendant le lancement : réessais bornés plutôt qu'un échec.
- [ ] **B08** [P1] Un plantage de Gecko : le launcher le détecte et propose une restauration de session claire, sans boucle de relance.
- [ ] **B09** [P1] La restauration de session après plantage : la tester (tuer Gecko pendant 20 onglets, relancer, vérifier les onglets).
- [ ] **B10** [P1] Les sauvegardes (`backup.rs`) : tester la restauration complète d'une sauvegarde sur une autre machine.
- [ ] **B11** [P2] L'import Firefox : le tester avec un vrai gros profil (10 ans d'historique, 5 000 signets, mots de passe chiffrés avec mot de passe principal).
- [ ] **B12** [P2] La migration de version de profil : un profil créé par une ancienne version d'OxideFox doit s'ouvrir avec la nouvelle (test de non-régression sur des profils archivés).
- [ ] **B13** [P2] Le retour vers un moteur plus ancien : Gecko refuse un profil plus récent (downgrade protection). Il faut un message clair.
- [ ] **B14** [P2] L'horloge système fausse : les certificats échouent. Il faut un message d'OxideFox qui l'explique.
- [ ] **B15** [P2] Le mode hors ligne au démarrage : pas d'attente de réseau, pas de blocage par uBlock en attente de listes.
- [ ] **B16** [P2] Les noms de fichiers longs (MAX_PATH) sont testés pour le profil. Il faut aussi tester les téléchargements et l'installateur.
- [ ] **B17** [P3] Un mode « sans échec » (sans HUD, sans uBlock, sans userChrome) lançable d'un raccourci, pour diagnostiquer.

## Robustesse : mises à jour

- [x] **M01** [P0] Une mise à jour interrompue (coupure, antivirus) ne doit jamais laisser un navigateur qui ne démarre plus. Il faut un retour automatique à l'ancienne version, testé en CI en tuant le processus au milieu. **Fait : le vrai défaut était pire. Après une coupure, `probation.txt` n'existait pas encore, et le lancement suivant effaçait les copies `.old-update` : l'ancienne version était perdue, le dossier à moitié remplacé. Désormais chaque étape est notée dans `applying.txt` avant d'avoir lieu, les lanceurs sont installés en dernier, et `recover_interrupted` remet l'ancienne version au démarrage suivant, avant tout nettoyage. Testé à chaque étape possible (`an_install_cut_short_at_any_step…`) et avec un vrai processus tué par `abort` au milieu de l'installation (`a_killed_install_is_undone_at_the_next_start`, dans les tests Rust de la CI Windows).**
- [ ] **M02** [P1] La mise à jour quand plusieurs profils sont ouverts : l'attente est documentée. Il faut la tester.
- [ ] **M03** [P1] La mise à jour delta corrompue : contrôler le hachage, puis se replier sur le paquet complet.
- [ ] **M04** [P1] Le canal de mise à jour en préversion contre stable : pour l'instant tout est « preview ». Il faut définir un canal stable.
- [ ] **M05** [P2] Les notes de version affichées après mise à jour : courtes, localisées, désactivables.
- [ ] **M06** [P2] Une mise à jour silencieuse en arrière-plan sans droits administrateur (déjà par utilisateur) : vérifier qu'elle ne réveille pas le PC en batterie.

## IA et agents

- [x] **I01** [P0] Dire la vérité partout. L'assistant d'OxideFox envoie le texte des pages au fournisseur choisi (OpenAI, Mistral, Gemini…) ou à un serveur local (Ollama, LM Studio). Il n'y a ni modèle intégré ni vrai serveur MCP. Il faut le vérifier dans le README, le site et les textes du HUD. **Fait : README, site (le workbench), docs et textes du HUD relus. « Assistant IA intégré » (nouveautés FR/EN) dit maintenant qu'il envoie la demande au fournisseur choisi ou à un serveur local, et qu'aucun modèle n'est intégré. L'aide du pilote d'onglet dit « par défaut chaque action demande votre accord ». Le serveur MCP est présenté partout comme un script d'exemple (`examples/mcp`). Un test refuse désormais « modèle / assistant / serveur MCP intégré » dans tous ces fichiers.**
- [x] **I02** [P0] L'injection de prompt : `looksInjected` est une heuristique, pas une protection. Toute action de l'agent (clic, saisie, navigation) déclenchée par le contenu d'une page doit être confirmée par l'utilisateur, et l'interface doit le rappeler. **Fait : sans règle `*` de l'utilisateur, le launcher passe `confirm_all` à m10 pour tous les sites (`DEFAULT_AGENT_MODE`, testé) : chaque clic, saisie ou focus d'un agent attend le clic de l'utilisateur ; la lecture seule passe. `{"*": "ask"}` rend l'ancien comportement.**
- [x] **I03** [P0] Le masquage des secrets (`maskSecrets`) avant envoi : il faut une suite de tests avec de vrais formats (clés AWS, jetons GitHub, IBAN, numéros de carte, JWT, mots de passe dans les URL) et mesurer les faux négatifs. **Fait : `ai.test.mjs` passe 24 formats réels (OpenAI, Anthropic, GitHub, GitLab, Slack, Stripe, Google, AWS, Hugging Face, npm, SendGrid, JWT, Bearer, mots de passe étiquetés en anglais et en français, mot de passe dans une URL, Visa, Mastercard, Amex, IBAN FR et DE, clé privée PEM) : zéro faux négatif exigé, et huit lignes de texte ordinaire (téléphones, ISBN, hachage de commit, codes postaux) : zéro faux positif exigé. Cartes et IBAN sont vérifiés par Luhn et mod 97.**
- [ ] **I04** [P1] Les clés d'API des fournisseurs : où sont-elles stockées ? `storage.local` du HUD est en clair sur le disque. Il faut DPAPI via le launcher, ou au moins le documenter.
- [ ] **I05** [P1] Le texte envoyé est plafonné à 60 000 caractères par page et 12 onglets × 30 000. Il faut en afficher le coût estimé (jetons) avant l'envoi, avec un aperçu de ce qui part.
- [ ] **I06** [P1] Le mode « local d'abord » : si Ollama est présent, le proposer par défaut, sans rien envoyer dehors.
- [ ] **I07** [P1] Le pilote d'onglets de l'agent (m10) : liste blanche des sites où il peut agir, refus sur les banques et les pages de paiement par défaut.
- [ ] **I08** [P1] Garder un journal des actions de l'agent, lisible par l'utilisateur, avec annulation quand c'est possible.
- [ ] **I09** [P1] L'IA de Firefox (AIControls bloquée par défaut, non verrouillée) et notre assistant : deux systèmes d'IA dans un navigateur « léger ». Il faut choisir un seul point d'entrée clair.
- [ ] **I10** [P2] `onnxruntime.dll` + `mozinference.dll` (15 Mo) servent l'IA de Firefox, que nous bloquons. Il faut décider : les retirer (et casser le texte alternatif des PDF et les groupes intelligents s'ils sont réactivés) ou les garder. Mesurer d'abord s'ils sont chargés en mémoire quand l'IA est bloquée.
- [ ] **I11** [P2] La traduction locale de Firefox (gardée) : vérifier qu'elle ne dépend pas d'onnxruntime avant tout retrait.
- [ ] **I12** [P2] Le « coffre de prompts » et l'extraction de compétences (m02, m09) : utilité réelle non prouvée. Les garder optionnels, chargés à la demande.
- [ ] **I13** [P2] Le RAG local (`rankPassages`) : évaluer sa qualité sur un jeu de questions fixe plutôt que « ça marche ».
- [ ] **I14** [P2] L'agent ne doit jamais voir les champs de mot de passe ni les formulaires de carte bancaire, ni en texte ni en capture d'écran.
- [ ] **I15** [P3] Un vrai serveur MCP local (stdio ou tube nommé, avec jeton) exposant le navigateur aux agents de l'utilisateur, avec permissions par outil. Ce ne serait plus une imitation.

## Fonctionnalités inutiles ou trop chères (le gras à couper)

- [x] **F01** [P0] Mesurer l'usage réel de m01–m15 sans télémétrie : un compteur local, affiché à l'utilisateur, qu'il peut partager volontairement. Sans données, chaque outil doit justifier sa place. **Fait : chaque commande d'un outil (m01–m15) est comptée sur le PC (`usage-model.mjs`, mutants tous tués), avec premier et dernier jour. Réglages > Système > « Usage des outils » montre les trois plus utilisés et le nombre d'outils jamais servis ; « Copier » met tous les chiffres dans le presse-papiers pour un ticket. Rien n'est envoyé (PRIVACY le dit). Les chiffres restent à recueillir auprès des utilisateurs qui voudront les partager.**
- [ ] **F02** [P1] m04 « onion skin split », m05 « visual vibe tweaker », m07 « WebGL shader radar », m12 « anti-slop x-ray » : ce sont des outils de niche pour développeurs dans un navigateur grand public. Il faut les déplacer dans un « pack développeur » optionnel, désactivé par défaut.
- [ ] **F03** [P1] Les raccourcis clavier du HUD (Alt+X, Alt+T, Alt+Shift+C/S/Z/D, Alt+K) entrent en conflit avec des sites et des logiciels (Alt+T, Alt+K). Il faut un audit des conflits et des raccourcis désactivés par défaut sauf la barre de commande.
- [ ] **F04** [P1] Deux barres latérales (celle de Firefox, verticale, et celle du HUD) et deux palettes de commande (barre d'adresse et Alt+K) : il faut fusionner.
- [ ] **F05** [P1] Deux systèmes de sommeil d'onglets (Gecko `unloadOnLowMemory` et le HUD `sleepTabs`) : il faut n'en garder qu'un, ou les coordonner, et mesurer.
- [ ] **F06** [P1] Deux systèmes de sauvegarde (OxideFox `backup.rs` et `browser.backup.*` de Firefox) : il faut choisir (P15 de la revue 500).
- [ ] **F07** [P2] La recherche « OxideFox Search » interroge 10+ services : pour la plupart des gens, un moteur suffit. Il faut la garder, mais l'expliquer et la limiter à la demande.
- [ ] **F08** [P2] Les « macros », « snippets », « annotate », « json-diff », « device », « power », « offline » : 30 modules de modèle dans le HUD. Il faut un tableau « qui l'utilise, combien de lignes, combien de Ko chargés ».
- [ ] **F09** [P2] Le mode Zen (m15) contre le style vertical par défaut : deux interfaces à maintenir.
- [ ] **F10** [P2] La page « Quoi de neuf » et la page d'accueil interactive : les afficher une fois, puis plus jamais.
- [ ] **F11** [P3] Supprimer franchement ce qui n'a ni test e2e ni utilisateur connu après deux versions.

## Fonctionnalités manquantes qui comptent vraiment

- [ ] **N01** [P1] Synchronisation : Firefox Sync est coupé (`identity.fxaccounts.enabled` faux). Il faut proposer au moins un export et import chiffré simple entre deux PC, ou réactiver Sync en option claire.
- [ ] **N02** [P1] Gestionnaire de mots de passe : celui de Firefox est gardé ? Il faut documenter l'import depuis Chrome, Edge et Bitwarden, et le chiffrement (mot de passe principal, Windows Hello).
- [ ] **N03** [P1] Windows Hello pour déverrouiller les mots de passe (Firefox le gère via `security.osreauthenticator`) : le vérifier.
- [ ] **N04** [P1] Import depuis Chrome, Edge et Brave (signets, historique, mots de passe, cookies) testé sur un vrai profil Windows.
- [ ] **N05** [P1] « Définir par défaut » sous Windows 11 : le parcours complet, testé sur un vrai PC (Paramètres, associations).
- [ ] **N06** [P2] Profils (perso, travail) faciles, avec une icône par profil dans la barre des tâches (`taskbar.grouping.useprofile`).
- [ ] **N07** [P2] Le lecteur PDF : signature, formulaires, impression. C'est celui de Firefox, mais le dire.
- [ ] **N08** [P2] Une capture d'écran de page entière (Firefox l'a) accessible depuis le HUD, sans doublon.
- [ ] **N09** [P2] Le mode lecture et la synthèse vocale (Windows SAPI) en français : les vérifier.
- [ ] **N10** [P3] Groupes d'onglets de Firefox (natifs) plutôt que des « espaces » maison : moins de code.

## Interface Windows 11 et expérience

- [ ] **W01** [P0] Mica, la barre de titre, les toasts, les listes de raccourcis (jump lists), le mode sombre système et la mise à l'échelle 150 et 200 % n'ont jamais été vus sur un vrai Windows 11. Il faut des captures sur un vrai PC dans la doc.
- [ ] **W02** [P1] Le premier lancement : combien d'écrans avant de naviguer ? La cible est zéro (accueil non bloquant).
- [ ] **W03** [P1] L'avertissement SmartScreen : la page d'aide existe. Il faut une capture et un texte au plus court sur la page de téléchargement.
- [ ] **W04** [P1] Les onglets verticaux (style Zen) : tester avec 100 onglets (performance du défilement, mémoire du chrome).
- [ ] **W05** [P1] Le thème clair et le contraste élevé de Windows : nos dégradés restent-ils lisibles ? Il faut des captures en CI avec `forced-colors`.
- [ ] **W06** [P2] Le multi-écran avec des DPI différents : déplacer la fenêtre entre deux écrans.
- [ ] **W07** [P2] Le pavé tactile (gestes de retour) et l'écran tactile (tablette Surface) : à vérifier.
- [ ] **W08** [P2] Le menu contextuel : ce que nous ajoutons doit être utile, sans encombrer celui de Firefox.
- [ ] **W09** [P2] L'icône et le nom dans « Applications installées », la désinstallation propre (aucun fichier restant hors profil, option pour supprimer le profil).
- [ ] **W10** [P2] Les notifications des sites : demande de permission bloquée par défaut. Il faut la tester.
- [ ] **W11** [P3] Un widget Windows ou une recherche Windows (indexation de l'historique) : à évaluer, probablement non.

## Accessibilité

- [ ] **Y01** [P0] NVDA et Narrateur n'ont jamais été testés sur le chrome d'OxideFox (onglets verticaux, HUD, réglages). Il faut un test manuel sur un vrai PC et la liste des problèmes.
- [x] **Y02** [P0] Ultra-léger coupe le moteur d'accessibilité. Il faut détecter un lecteur d'écran actif et refuser ou avertir clairement, ce qui est écrit mais doit être prouvé. **Fait (le code ; l'essai avec NVDA reste Y01) : Ultra-léger ne coupe plus le moteur d'accessibilité quand Windows signale un lecteur d'écran (`SPI_GETSCREENREADER`, `personalize::screen_reader_active`), le journal du launcher le dit, et un test vérifie que la préférence disparaît alors.**
- [ ] **Y03** [P1] La navigation complète au clavier dans le HUD, les réglages et la page de démarrage, avec un ordre de tabulation logique et un focus visible.
- [ ] **Y04** [P1] Les animations et dégradés : `prefers-reduced-motion` respecté partout dans le HUD (le chrome le fait).
- [ ] **Y05** [P1] Le contraste des couleurs douces (style Arc et Zen) : audit WCAG AA automatisé sur toutes les pages du HUD, dans les deux thèmes.
- [ ] **Y06** [P2] La taille de texte à 200 % sans casse dans le HUD.
- [ ] **Y07** [P2] Les noms accessibles de toutes les icônes et de tous les boutons, imposés par un test.
- [ ] **Y08** [P2] Les sous-titres et descriptions de la visite audio (`VISITE-AUDIO.fr.md`) : en transcription texte.

## Langues

- [ ] **Q01** [P1] Le français du moteur est revenu (repli des langpacks) : il faut un test qui échoue si une langue promise manque, ce qui est fait pour le français. Il faut le faire pour toutes les langues listées.
- [ ] **Q02** [P1] Les textes du HUD en français : relecture humaine, avec une terminologie cohérente (Économe, Ultra-léger, bloqueur, onglet en sommeil).
- [ ] **Q03** [P2] La droite-à-gauche (arabe, hébreu) : le HUD et les onglets verticaux en miroir.
- [ ] **Q04** [P2] Les dates, les nombres et les tailles (Mo contre MB) localisés partout.
- [ ] **Q05** [P2] La correction orthographique française (dictionnaire) incluse ou proposée.
- [ ] **Q06** [P3] Le créole guadeloupéen : au moins la page d'accueil ? À évaluer avec des locuteurs.

## Réglages et configuration

- [ ] **O01** [P1] Le nombre de réglages : compter les clés de `config.json`. Chaque réglage est du code, des tests et de la doc. Il faut supprimer ceux que personne ne change.
- [ ] **O02** [P1] Les réglages « au redémarrage » contre « tout de suite » : en appliquer davantage à chaud (préférences Gecko modifiables à l'exécution).
- [ ] **O03** [P1] `prefs = {…}` permet d'écraser n'importe quelle préférence, y compris celles de sécurité. Il faut avertir quand une préférence de la liste « ne jamais affaiblir » est écrasée.
- [ ] **O04** [P2] Les profils de réglages (préréglages) : vérifier qu'ils restent cohérents avec `memory_prefs` à chaque changement.
- [ ] **O05** [P2] Exporter et importer les réglages, sans les secrets.
- [ ] **O06** [P2] La validation du `config.json` : un schéma JSON publié pour l'autocomplétion dans les éditeurs.

## Code Rust

- [x] **RS01** [P0] Pas de clippy dans mon environnement : la CI le fait-elle ? Il faut `cargo clippy -- -D warnings` sur Windows en CI. **Fait : la CI Windows lance `cargo clippy --workspace --all-targets -- -D warnings` (le code `cfg(windows)` n'était jamais vérifié) ; premier passage vert (run 49514971715).**
- [ ] **RS02** [P1] `commands.rs` (3 074 lignes), `personalize.rs` (2 692), `config.rs` (2 673), `browser_host.rs` (2 265) et `update.rs` (2 170) : des fichiers trop gros. Il faut les découper par responsabilité.
- [ ] **RS03** [P1] Le JSON maison (`oxidefox-protocol`) : un parseur fait main est un risque (profondeur, nombres, Unicode). Il faut un fuzzing et des tests de conformité (JSONTestSuite).
- [ ] **RS04** [P1] Le WebSocket maison (`ws.rs`) : tests de conformité (Autobahn), limites de taille de trame, masquage.
- [ ] **RS05** [P1] La MSRV 1.70 est ancienne et prive de `is_none_or`, `div_ceil`… Il faut la monter si aucun utilisateur ne compile avec 1.70 (on livre des binaires).
- [ ] **RS06** [P2] Un thread par connexion dans le démon : il faut borner le nombre de connexions.
- [ ] **RS07** [P2] La couverture de tests Rust : la mesurer (cargo-llvm-cov) et publier le chiffre honnête.
- [ ] **RS08** [P2] Les tests mutants existent : publier le score de mutation par module.
- [ ] **RS09** [P2] Les chaînes construites pour `user.js` : l'échappement est testé. Il faut ajouter un test d'aller-retour (fuzzing de valeurs).
- [ ] **RS10** [P2] `--cfg windows` en vérification sur Linux, ce n'est pas une vraie compilation Windows. La CI Windows compile, mais localement je ne le vois pas.
- [ ] **RS11** [P3] Supprimer le code Linux et macOS mort pendant la pause, ou au moins le garder compilé pour qu'il ne pourrisse pas.

## Code JavaScript

- [ ] **JS01** [P1] `background.mjs` fait 2 369 lignes. Il faut le découper par fonction (sommeil, connexions, recherche, agent).
- [ ] **JS02** [P1] Pas de TypeScript ni de `// @ts-check` partout : ajouter au moins `checkJs` avec JSDoc.
- [ ] **JS03** [P1] Les chaînes de scripts injectés dans des gabarits de texte (sondes) : fragiles, et sans backslash par contrainte. Il faut des fichiers séparés, chargés avec `file:` plutôt que `code:`.
- [ ] **JS04** [P2] Les `.catch(() => null)` partout masquent les erreurs. Il faut journaliser au moins en mode débogage.
- [ ] **JS05** [P2] La taille totale du HUD chargée au démarrage : la mesurer et la budgéter (Ko de JS analysé).
- [ ] **JS06** [P2] Le « userChrome » et les scripts du chrome injectés par AutoConfig : les tester contre chaque nouvelle version de Gecko (sélecteurs qui changent).
- [ ] **JS07** [P3] Supprimer la compatibilité avec Gecko 115 (`strict_min_version`) si seul le moteur embarqué est pris en charge.

## Tests, CI et labo mémoire

- [x] **T01** [P0] Le labo à une mesure par ligne ne suffit pas (A03). Il faut 3 jobs par ligne, la médiane et l'écart, et une règle écrite : pas de gain annoncé si les intervalles se chevauchent. **Fait : trois jobs par ligne, médiane et fourchette dans le résumé, et la règle écrite et codée (fourchettes qui se chevauchent : aucun gain annoncé). Voir A01 et A03.**
- [ ] **T02** [P0] Mesurer sur un vrai PC Windows 11 avec GPU, au moins une fois par version, en suivant un protocole écrit que le propriétaire peut lancer (un script PowerShell qui produit le même rapport que le labo). *En cours : le protocole et le script existent (`scripts/measure-windows.ps1`, docs/MEASURE-WINDOWS.md). Mêmes sites que le labo (un test y veille), profils neufs et temporaires, même mesure (working set privé), CPU au repos, Brave, Edge et Chrome à côté, rapport Markdown. La CI vérifie qu'il se lit sous PowerShell 5.1 et 7. Reste la mesure elle-même, sur le PC du propriétaire.*
- [ ] **T03** [P1] Comparer aussi avec Edge et Chrome sous Windows dans le labo, pas seulement Brave, avec les mêmes sites et le même moment de mesure.
- [ ] **T04** [P1] Les sites réels changent chaque jour : c'est le bruit principal. Il faut ajouter un jeu de pages figées (archivées localement, servies par la CI) pour mesurer le navigateur et non l'humeur des sites.
- [ ] **T05** [P1] Ajouter Speedometer 3 et JetStream au labo : on optimise la mémoire, mais on ne mesure jamais la vitesse. Il faut vérifier que les réglages d'Économe ne la dégradent pas (taille du nursery, croissance du tas).
- [ ] **T06** [P1] Le test de régression mémoire en CI (memory gate) : seuil sur la médiane de 3 runs, pas sur un run.
- [ ] **T07** [P1] Les jobs dépassent encore parfois 2 min sur les runners lents (122–123 s). Il faut identifier l'étape et la découper.
- [ ] **T08** [P1] L'efficacité du bloqueur : une sonde publicitaire existe. Il faut ajouter un score sur 30 sites (requêtes bloquées contre listes complètes), pour ne pas optimiser la mémoire au prix du blocage.
- [ ] **T09** [P2] Les tests e2e Windows tournent sans session utilisateur réelle : ni Mica ni toasts. Il faut des tests de fumée sur une VM Windows avec bureau (self-hosted ? au moins documenté).
- [ ] **T10** [P2] Les tests de l'installateur : installation, mise à jour par-dessus, désinstallation, réinstallation, sans droits administrateur, avec un antivirus actif.
- [ ] **T11** [P2] Les tests des captures d'écran (tour) : les comparer à une référence (régression visuelle), pas seulement les produire.
- [ ] **T12** [P2] Les flaky tests : les tracer (réessai automatique compté et publié), pour qu'aucun échec intermittent ne soit ignoré en silence.
- [ ] **T13** [P2] Le temps de la CI complète (somme des jobs) : le publier. L'écologie du projet compte aussi.
- [ ] **T14** [P3] Un test de longue durée (8 h) hebdomadaire : fuites et dérive CPU.

## Mesures et honnêteté

- [x] **Z01** [P0] Dans le README et sur le site, chaque chiffre doit renvoyer à sa mesure : date, machine (runner sans GPU), version, nombre de jobs. Aucun chiffre seul. **Fait : le tableau mémoire du README donne date, machine, version et nombre de jobs. Les anciens chiffres Linux disent maintenant leur tour, leur version, leur machine et « un seul job : des indications, pas des preuves ». Le README n'a pas de chiffre de démarrage ni de disque. Le site (workbench) montrait des chiffres de l'époque 0.9 sans date et une nouveauté « assistant IA intégré » : il reprend le tableau du tour 29 avec sa source complète, un test vérifie qu'il cite les mêmes chiffres que le README, et le test I01 lit aussi les scripts du site et du panneau latéral. Au passage, « m09 cherche en moins de 2 ms » était faux pour un gros coffre (médiane 3,4 ms, p95 73 ms à 3 349 entrées, à cause de la distance d'édition calculée en entier). Corrigé (distance bornée, noms mis en cache) et mesuré par un test : environ 1 ms à 1 000 entrées. Le README dit maintenant cela.**
- [x] **Z02** [P0] Ne jamais écrire « plus léger que Brave » sans préciser « en navigation, sur les runners Windows, 0,87–1,01 × ». Avec des onglets ouverts, OxideFox est 1,4 à 1,9 × plus lourd. **Fait : la section « Measured, not promised » du README ouvre sur le tableau Windows du tour 29 (date, version, runners sans GPU, nombre de jobs) et dit : Brave est plus léger avec des onglets ouverts (1,5 à 2 ×), OxideFox seulement en navigation de lien en lien (0,89 ×).**
- [ ] **Z03** [P1] « Plus léger que Firefox, Chrome et Edge » vient d'un vieux banc Linux. Il faut le refaire sous Windows, ou retirer la phrase.
- [ ] **Z04** [P1] Les chiffres d'Économe dans les réglages (« ≈ −3 % au chargement, −20 % avec 20 onglets ; Ultra-léger −13 % ») viennent de Linux. Il faut les remesurer sous Windows et mettre le texte à jour.
- [x] **Z05** [P1] Publier les échecs du labo (tours sans gain) aussi visiblement que les réussites. C'est fait dans MEMORY-LAB : il faut un lien depuis le README. **Fait : le README renvoie au tableau « Every lever at a glance » de MEMORY-LAB, qui range chaque levier essayé avec son résultat, la plupart sans gain.**
- [ ] **Z06** [P2] Un tableau « promesses contre réalité » : chaque promesse du site, avec son état (prouvé, partiel, non vérifié).
- [ ] **Z07** [P2] Le nom « Agent Mode » et les mots « IA » : ne pas surpromettre (I01).

## Documentation

- [ ] **DOC01** [P1] La documentation est énorme (ARCHITECTURE, USAGE, MEMORY-LAB, AUTOCRITIQUE, KNOWN_ISSUES, PRIVACY…). Il faut une page « commencer » d'une seule page pour l'utilisateur normal.
- [x] **DOC02** [P1] MEMORY-LAB est un journal de 28 tours en paragraphes denses. Il faut un tableau récapitulatif en tête (levier, gain, livré ou non). **Fait : MEMORY-LAB commence par un tableau de 19 leviers (tour, résultat, livré ou non), avant les tours détaillés.**
- [ ] **DOC03** [P1] La doc Linux et macOS en pause : la marquer clairement en tête de chaque page concernée.
- [ ] **DOC04** [P2] Une FAQ « pourquoi pas Chromium », « pourquoi uBlock et pas un bloqueur natif », « pourquoi pas signé ».
- [ ] **DOC05** [P2] Le guide de contribution : comment lancer le labo, comment ajouter une ligne, comment lire les annotations.
- [ ] **DOC06** [P2] Des captures d'écran réelles de Windows 11 dans le README, pas seulement des captures de CI.

## Projet, gouvernance et communauté

- [ ] **PR01** [P1] La PR #1 contient des mois de travail sur une seule branche : la fusion devient risquée. Il faut fusionner tôt, puis travailler par petites PR.
- [ ] **PR02** [P1] Une politique de version (SemVer, préversions) et un calendrier qui suit celui de Firefox (toutes les 4 semaines).
- [ ] **PR03** [P2] Un code de conduite et un modèle d'issue (bug, perf, sécurité) qui demande la version, Windows, le GPU et les extensions.
- [ ] **PR04** [P2] Les licences : vérifier MPL 2.0 pour ce qui vient de Mozilla, GPLv3 pour uBlock (redistribution dans l'installateur : texte de licence et lien vers la source à inclure).
- [ ] **PR05** [P2] La marque : « OxideFox » et le renard. Vérifier qu'il n'y a pas de confusion avec Firefox (règles de marque de Mozilla : ne pas utiliser « Firefox » dans le nom du produit, pas le logo).
- [ ] **PR06** [P3] Un site de téléchargement simple, avec somme de contrôle, signature et notes de version en français et en anglais.

