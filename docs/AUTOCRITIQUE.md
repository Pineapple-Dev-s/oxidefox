# Autocritique d'OxideFox — 0.13.0

**Revue après la 0.11, tenue à jour pour la 0.13 : 500 points, dont 165 faits** (cochés) et **335 encore ouverts**. Vingt-cinq domaines de vingt points couvrent tout le navigateur, du moteur à la documentation. Chaque point coché donne sa preuve en italique : un test, un job de CI ou un fichier source de Gecko. Un point fait seulement « en partie » reste ouvert, avec ce qui manque. Les points ouverts forment la feuille de route. Beaucoup demandent un vrai PC Windows 11, un lecteur d'écran, un certificat de signature ou un serveur, et il serait malhonnête de les cocher.

Les revues précédentes suivent : celle de la 0.9 et les points faits des revues 0.6 et 0.7.

Une revue « sans limite », écrite en décembre 2026 et plus dure, la complète : [AUTOCRITIQUE-SANS-LIMITE.fr.md](AUTOCRITIQUE-SANS-LIMITE.fr.md). Elle contient 318 points ouverts sur la mémoire, le CPU, la sécurité locale, l'extension HUD, le moteur, l'IA, le gras à couper et ma propre méthode.

| Domaine (revue 500) | Faits | Total |
|---|---|---|
| Moteur : préférences et politiques | 15 | 20 |
| Moteur : script AutoConfig | 7 | 20 |
| Mémoire | 5 | 20 |
| Démarrage et performances | 3 | 20 |
| Sécurité réseau et TLS | 9 | 20 |
| Vie privée | 7 | 20 |
| Bloqueur et anti-pistage | 3 | 20 |
| Recherche OxideFox | 16 | 20 |
| Page de démarrage | 3 | 20 |
| Réglages | 6 | 20 |
| HUD et outils m01–m15 | 6 | 20 |
| Agents IA | 4 | 20 |
| Interface Windows 11 (chrome du navigateur) | 2 | 20 |
| Accessibilité | 8 | 20 |
| Langues | 7 | 20 |
| Profils, sauvegardes, import | 2 | 20 |
| Téléchargements, PDF, fichiers | 2 | 20 |
| Ligne de commande | 8 | 20 |
| Démon et API | 4 | 20 |
| Qualité du code Rust | 10 | 20 |
| Qualité du code JavaScript | 8 | 20 |
| Tests et CI | 11 | 20 |
| Chaîne d'approvisionnement et publication | 5 | 20 |
| Documentation | 9 | 20 |
| Honnêteté, mesures et suivi | 5 | 20 |
| **Total** | **165** | **500** |


## Moteur : préférences et politiques

- [x] **P01** Recherche visuelle (Google Lens dans le clic droit) coupée : elle envoie l'image à un service tiers — *préférence `browser.search.visualSearch.featureGate` + politique, audit Gecko en CI*
- [x] **P02** Mise en cache quotidienne des métadonnées d'extensions auprès d'addons.mozilla.org coupée (liste des extensions envoyée) — *`extensions.getAddons.cache.enabled` coupée, test personalize.rs*
- [x] **P03** Gestionnaire de profils de Firefox masqué : il crée des profils hors d'OxideFox, en concurrence avec `oxidefox users` — *`browser.profiles.enabled` coupée, test personalize.rs*
- [x] **P04** Historique « sémantique » (modèle d'IA local téléchargé, mémoire) coupé en mode économe — *déjà coupé hors Nightly dans Gecko 162 (`firefox.js`), rien à ajouter*
- [x] **P05** Politique `VisualSearchEnabled: false` en plus de la préférence (verrouillée) — *politique `VisualSearchEnabled` verrouillée, audit des politiques en CI*
- [x] **P06** Test : la liste des politiques connues vient de la source de Gecko et non d'une liste écrite à la main — *test `policies_file_uses_only_known_policies…` + audit contre `Policies.sys.mjs`*
- [x] **P07** Paranoïaque : WebGPU coupé (surface d'attaque du processus GPU) — *`dom.webgpu.enabled` coupé dans `paranoid_prefs()`, test*
- [x] **P08** Audit des préférences étendu aux politiques : chaque politique de `policies.json` existe dans `Policies.sys.mjs` — *`scripts/gecko-prefs.py`, job CI « Gecko prefs and policies »*
- [ ] **P09** Audit : signaler les préférences qu'OxideFox fixe à la valeur par défaut de Gecko (inutiles)
- [ ] **P10** Audit : vérifier les préférences écrites par le CLI hors de `personalize.rs` (thème, langue)
- [x] **P11** Version du moteur affichée par l'audit (version.txt extrait en CI) — *ligne « gecko-prefs: Gecko <version> » du job CI*
- [x] **P12** Préférence `browser.urlbar.suggest.quickactions` : vérifier qu'elle n'est pas morte au prochain moteur — *préférence auditée à chaque CI contre la source de Gecko*
- [ ] **P13** Liste des préférences « dynamiques » (préfixes) documentée dans le script d'audit
- [x] **P14** Garder `extensions.quarantinedDomains` (protection de Mozilla) explicitement documenté — *SECURITY.md (jamais modifiée ; uBlock, recommandé par Mozilla, en est exempté, le HUD non : lu dans `Extension.sys.mjs` de Gecko)*
- [ ] **P15** `browser.backup.*` (sauvegarde de Firefox) : décider avec les sauvegardes d'OxideFox, éviter deux systèmes
- [x] **P16** `security.certerrors.mitm.priming` : documenter la connexion qu'il fait — *ligne « Interception check » de PRIVACY.md et PRIVACY.fr.md (requête `HEAD` anonyme vers `mitmdetection.services.mozilla.com`, lue dans `NetErrorParent.sys.mjs`)*
- [ ] **P17** Préférences de l'ancien moteur ESR 128/140 : les branches de repli du packager vérifiées par l'audit
- [x] **P18** Politique `DisableRemoteImprovements` vérifiée dans le vrai navigateur (fait en CI) — *vérifiée dans le vrai navigateur par `browser-e2e.mjs` (NimbusRollouts refusé)*
- [x] **P19** Préférences d'IA de Firefox 162 (`browser.ai.control.*`) : choisir et documenter une valeur — *`AIControls` : IA de Firefox bloquée par défaut, traduction gardée ; vérifié dans le vrai navigateur en CI*
- [x] **P20** Politique `GenerativeAI` : décider (assistant d'OxideFox d'un côté, IA de Firefox de l'autre) — *même politique (`AIControls`, qui remplace `GenerativeAI`), documentée dans PRIVACY.md*

## Moteur : script AutoConfig

- [x] **E01** Le script vérifié par `node --check` dans les tests Rust (syntaxe JavaScript valide) — *`node --check` sur le script dans les tests de autoconfig.rs*
- [ ] **E02** Le nombre de passes mémoire en arrière-plan affiché dans Réglages > Mémoire
- [ ] **E03** Délai d'arrière-plan réglable depuis les Réglages (aujourd'hui about:config)
- [x] **E04** Ne pas lancer la passe en arrière-plan pendant une lecture audio ou un appel — *passe sautée tant qu'un onglet joue du son (`oxidefox.memory.skipped_playing`), test autoconfig.rs*
- [ ] **E05** Ne pas lancer de passe pendant un téléchargement actif (ralentissement disque) — *en partie : fait dans le script (`oxidefox.memory.skipped_downloading`), test du texte seulement ; pas encore vérifié avec un vrai téléchargement*
- [ ] **E06** Journal : chaque passe et sa raison dans `launch.log` (aujourd'hui des préférences invisibles)
- [ ] **E07** Mesurer en CI le gain de la passe en arrière-plan sur 20 onglets
- [x] **E08** Le script réécrit seulement s'il a changé (vérifié par un test) — *test « an unchanged script is not written again »*
- [ ] **E09** Erreurs du script visibles dans `oxidefox doctor` (aujourd'hui la console du navigateur)
- [x] **E10** Le bouton Firefox View retiré une seule fois : test dans le vrai navigateur — *`browser-e2e.mjs` vérifie que le bouton n'est plus dans la barre*
- [ ] **E11** Barre de recherche : se souvenir de sa largeur
- [x] **E12** Script : refuser un fichier de réglages trop gros ou mal formé sans bloquer le démarrage — *plus de 1 Mo ignoré, seules les clés connues du bon type retenues ; test `a_bad_settings_file_is_ignored_without_blocking_the_start`*
- [x] **E13** Exceptions HTTPS : ignorer les doublons et les majuscules — *`want_hosts` : minuscules et doublons retirés, test config.rs*
- [ ] **E14** Garde du presse-papiers : aussi pour les identifiants copiés depuis le menu de saisie automatique
- [ ] **E15** Script : un seul minuteur pour toutes les passes (moins de réveils)
- [ ] **E16** Tester le script avec un moteur sans CustomizableUI (repli silencieux)
- [x] **E17** Documenter chaque préférence `oxidefox.*` dans docs/USAGE.md — *tableau des préférences `oxidefox.*` dans docs/USAGE.md*
- [ ] **E18** Passe mémoire au moment où Windows signale une mémoire basse, sans décharger d'onglet
- [ ] **E19** Passe mémoire après la fermeture de nombreux onglets d'un coup
- [ ] **E20** Interrompre une passe si l'utilisateur revient pendant qu'elle tourne

## Mémoire

- [ ] **M01** Atteindre la mémoire de Chrome sur 20 onglets lourds sans décharger d'onglet
- [x] **M02** Mesurer la mémoire sous Windows en CI (aujourd'hui Linux seulement) — *fait : job `windows` du labo mémoire (`.github/workflows/memory-lab.yml`), mémoire privée de tout l'arbre de processus, contre Brave sur la même machine ; labo 48536648786*
- [x] **M03** Mesurer la consommation d'uBlock seul (processus d'extension) et la publier — *fait : rapports mémoire de Gecko (`--memory-report`) dans le labo : processus d'extension 130 Mo sous Linux (page d'uBlock 91 Mo), 160–170 Mo de mémoire privée sous Windows ; publié dans le README (« Measured, not promised »)*
- [x] **M04** Comparer « Économe » et « Ultra-léger » sur la même machine dans le même passage — fait : le banc mémoire de la CI mesure Économe, Ultra-léger et Standard dans le même job, sur la même machine (CI 48412555491)
- [x] **M05** Publier la variance : trois passages, pas une seule mesure — *fait : chaque ligne du labo donne les trois passages et la médiane ; le README publie l'écart sous Windows (396 à 421 Mo sur six passages, et le passage à 290 Mo non reproduit)*
- [ ] **M06** Mode Ultra-léger : mesurer l'effet des animations réduites sur le processeur
- [ ] **M07** Économiseur : ne pas précharger les polices système inutilisées
- [ ] **M08** Cache d'images décodées : réduire l'expiration en mode économe, mesurer
- [ ] **M09** Cache disque : taille réglable dans les Réglages
- [ ] **M10** Onglets en veille (tab_sleep) : afficher la mémoire gagnée
- [ ] **M11** Panneau mémoire : mémoire par site (processus Fission) dans le HUD
- [ ] **M12** Alerte quand un onglet dépasse 1 Go
- [ ] **M13** Bouton « Libérer la mémoire » dans le panneau latéral
- [ ] **M14** Mesurer le coût du HUD lui-même (extension) et le réduire
- [ ] **M15** Charger les outils m01–m15 à la demande (m11/m13 déjà) : les autres aussi
- [ ] **M16** Profil : nettoyer les caches de démarrage obsolètes après une mise à jour du moteur
- [ ] **M17** Historique : expiration plus courte en mode Ultra-léger
- [ ] **M18** Session : limiter la taille de sessionstore.jsonlz4 (formulaires lourds)
- [ ] **M19** Indiquer dans les Réglages la mémoire totale actuelle du navigateur
- [x] **M20** Comparaison honnête avec Brave réparée (aujourd'hui invalide : 10 processus comptés) — *réparée : les processus de rendu de Brave (bac à sable setuid, non lisibles) sont lus par `sudo -n` en CI ; CI 48434517734 : Brave 24 processus, 771 Mo sur 6 sites, 1 574 Mo sur 20*

## Démarrage et performances

- [x] **D01** Temps jusqu'à la première fenêtre mesuré sous Windows en CI — *job CI « memory » sous Windows : `Services.startup.getStartupInfo()` donne le premier affichage de la première fenêtre, compté depuis le démarrage de Gecko et depuis celui du lanceur (`firstWindowSeconds`, scripts/memory-lab.mjs, testé) ; la ligne « first window painted » part dans l'artefact `memory-bench` et donc dans les notes de version ; CI 49299102758 : 1,6 s après le démarrage de Gecko, 2 s après celui du lanceur*
- [ ] **D02** Démarrage à froid et à chaud distingués dans le banc
- [ ] **D03** Lancement : ne pas vérifier l'intégrité complète (SHA-256) à chaque démarrage, seulement les tailles (fait), documenter le coût
- [ ] **D04** Précompiler les feuilles de style de la page de démarrage (moins de travail au premier affichage)
- [ ] **D05** Page de démarrage : afficher l'heure sans attendre les réglages
- [ ] **D06** Page de recherche : afficher les résultats de chaque source dès qu'ils arrivent (fait) et mesurer le temps jusqu'au premier résultat
- [ ] **D07** HUD : retarder le chargement des modules lourds après le premier affichage
- [ ] **D08** Démon : démarrage mesuré (aujourd'hui inconnu)
- [ ] **D09** Profil neuf : temps de compilation des listes d'uBlock affiché pendant l'attente
- [x] **D10** Éviter d'écrire `user.js` quand rien n'a changé (moins d'écritures disque) — *`profile::build` n'écrit que les fichiers changés, test (date de user.js inchangée)*
- [ ] **D11** Moins de fichiers lus au démarrage du lanceur — *en partie : Firefox ne reconstruit plus son registre d'extensions à chaque lancement (à mesurer)*
- [ ] **D12** Benchmarks JavaScript (Speedometer) publiés à côté de Chrome
- [ ] **D13** Mode Paranoïaque : mesurer le coût du JIT coupé sur un site réel
- [ ] **D14** Sortie : temps de fermeture mesuré
- [ ] **D15** Mises à jour : téléchargement en arrière-plan à faible priorité
- [ ] **D16** Démarrage : pas de réseau avant la première fenêtre
- [ ] **D17** Images de la page de démarrage en AVIF en plus du WebP
- [ ] **D18** Polices : Segoe UI Variable chargée seulement sous Windows
- [ ] **D19** Animations CSS des pages limitées à `transform`/`opacity`
- [x] **D20** Mesurer le processeur au repos sous Windows — *temps processeur de tout l'arbre de processus lu par `Win32_Process` (`windowsTreeCpuSeconds`, scripts/memory-lab.mjs, test memory-lab.test.mjs), pour OxideFox et Brave dans le labo ; labo 49294488134, profil utilisé, 45 s après le démarrage : 6 sites 6,2 % contre 0,8 % d'un cœur, 20 sites 25 % contre 13 %, navigation 2,6 % contre 5,2 %. OxideFox consomme plus au repos sur 6 et 20 sites : c'est mesuré, pas encore corrigé*

## Sécurité réseau et TLS

- [ ] **S01** Strict : ECH obligatoire quand le site le propose, sans repli silencieux
- [ ] **S02** DNS chiffré : second fournisseur de secours (si Quad9 est bloqué)
- [ ] **S03** Avertir quand un proxy système intercepte HTTPS (certificat racine ajouté)
- [ ] **S04** Lister les certificats racine ajoutés par l'utilisateur ou un antivirus dans `doctor`
- [ ] **S05** HTTP/3 : documenter et mesurer
- [x] **S06** Avertissement avant d'ouvrir un `.exe`, `.msi`, `.bat`, `.ps1` téléchargé (vérifier sous Windows) — *tour d de la CI sous Windows : un fichier téléchargé sous un nom de programme (jamais lancé) par le code de téléchargement de Gecko porte la marque du Web (`Zone.Identifier`, `ZoneId=3`, zone Internet), ce qui fait avertir SmartScreen et le gestionnaire de pièces jointes de Windows avant qu'il s'ouvre ; une marque absente fait échouer la CI (CI 49300755278)*
- [x] **S07** Bloquer les téléchargements automatiques multiples sans geste de l'utilisateur — *`browser.download.enable_spam_prevention` (lue par nsExternalHelperAppService.cpp), test ; pas encore essayé à la main dans le navigateur*
- [x] **S08** Paranoïaque : WebRTC coupé (fait), WebGPU coupé — *voir P07*
- [ ] **S09** Vérifier la révocation CRLite dans le vrai navigateur (site révoqué de test)
- [ ] **S10** Pages d'erreur TLS : expliquer en français la cause probable (antivirus, horloge)
- [ ] **S11** Horloge du PC décalée : détecter et l'expliquer
- [x] **S12** Strict : `network.lna.block_trackers` vérifié en CI (fait) — *vérifié dans le vrai navigateur par `browser-e2e.mjs`*
- [x] **S13** Pare-feu Windows : le démon n'ouvre aucun port vers l'extérieur (vérifié en CI) — *le lancement par double-clic sous Windows liste les ports TCP en écoute du lanceur, du démon et du moteur (`Get-NetTCPConnection`) et échoue si l'un dépasse la boucle locale (`exposedListeners`, scripts/memory-lab.mjs, test memory-lab.test.mjs) ; CI 49289179364 : « listening ports 1, beyond loopback: none »*
- [ ] **S14** Signature des archives (certificat) pour éviter SmartScreen — *en partie : workflow `sign-windows.yml` prêt (SignPath ou certificat propre), coupé tant qu'il n'y a pas de certificat ; docs/SIGNING.md*
- [ ] **S15** Empreintes SHA-256 des archives vérifiées automatiquement par la mise à jour (déjà) et affichées dans les Réglages
- [x] **S16** Mise à jour : refuser une version plus ancienne (anti-retour arrière) — *la mise à jour ne propose que plus récent (`--previous` seul revient en arrière), test `picks_the_newest_installable_release`*
- [x] **S17** Le démon refuse les requêtes sans en-tête Origin attendu (vérifier tous les points d'entrée) — *vérifié par les tests du démon : une origine autre que le HUD (autre extension, site web, `null`) reçoit 403, en HTTP comme en WebSocket (`the_extension_gate_keeps_other_extensions_out`) ; sans Origin (client hors navigateur), le jeton est exigé, sinon 401*
- [x] **S18** Limiter la taille des messages WebSocket du démon — *16 Mo par message et trames de contrôle ≤ 125 octets non fragmentées, tests ws.rs*
- [ ] **S19** Audit des permissions de l'extension : retirer celles qui ne servent plus
- [x] **S20** Content-Security-Policy des pages internes vérifiée par un test (pas de script en ligne) — *tests/pages.test.mjs (aucun script en ligne, CSP de chaque page)*

## Vie privée

- [ ] **V01** Page « Ce qu'OxideFox envoie » dans les Réglages, à partir de docs/PRIVACY.md
- [ ] **V02** Effacer les données d'un site en un clic depuis la barre d'adresse
- [ ] **V03** Conteneurs : un conteneur « Google » prêt à l'emploi pour isoler la connexion
- [ ] **V04** Recherche OxideFox : aucune requête vers une source décochée (test)
- [x] **V05** Recherche OxideFox : pas de cookies ni de référent (vérifié en CI) — *CI 48431244169, vrai navigateur Linux et Windows : Wikipédia visitée d'abord (16 cookies), puis les 7 requêtes de la recherche relevées par le navigateur : 0 avec cookie, 0 avec référent*
- [ ] **V06** Paramètres de pistage retirés des liens copiés (déjà « Copier le lien propre ») : aussi pour les liens partagés
- [ ] **V07** Bannières de cookies : refuser automatiquement (liste d'uBlock) vérifié sur 5 sites
- [ ] **V08** Empreinte : tester OxideFox sur une page d'empreinte connue et publier le résultat
- [x] **V09** Historique : effacement automatique au-delà de N jours, réglable — *réglage `history_days` (efface l'historique plus vieux), test personalize.rs*
- [x] **V10** Navigation privée : rappeler qu'elle ne cache rien au réseau — *section « What pages can read » de docs/PRIVACY.md*
- [ ] **V11** Géolocalisation : refusée par défaut en Paranoïaque (fait), demandée ailleurs
- [ ] **V12** Notifications : refusées par défaut en Strict ?
- [x] **V13** Presse-papiers : les pages ne lisent pas le presse-papiers sans geste — *règle de Gecko vérifiée dans `Clipboard.cpp` (geste + bouton Coller), documentée*
- [x] **V14** Capteurs, batterie : API désactivées (vérifier) — *capteurs coupés en Strict (test) ; batterie réservée au navigateur par Gecko (`Navigator.webidl`)*
- [ ] **V15** Polices locales limitées (Strict) vérifié sur une page de test
- [ ] **V16** Référent : vérifier en CI qu'un lien inter-sites n'envoie que l'origine
- [ ] **V17** Télémétrie : vérifier en CI qu'aucune connexion vers incoming.telemetry.mozilla.org n'a lieu
- [ ] **V18** Liste des connexions au démarrage enregistrée en CI et comparée à PRIVACY.md
- [x] **V19** Rollouts de Mozilla bloqués (fait, vérifié en CI) — *vérifié dans le vrai navigateur en CI*
- [x] **V20** Sync de Firefox : expliquer ce qui est chiffré — *section « Firefox Sync, when you turn it on » de docs/PRIVACY.md*

## Bloqueur et anti-pistage

- [ ] **B01** Bouclier par site : afficher le nombre de requêtes bloquées
- [ ] **B02** Liste française d'uBlock activée selon la langue (fait) : aussi les autres langues livrées
- [x] **B03** Mises à jour des listes : fréquence documentée — *PRIVACY.md et PRIVACY.fr.md : le délai que chaque liste déclare (`! Expires:`, `Diff-Expires`), 7 jours sinon (lu dans `assets.js` d'uBlock)*
- [ ] **B04** Bloqueur : désactiver pour un site depuis le HUD en un clic
- [ ] **B05** Anti-pistage strict : liste des exceptions de Mozilla vide (fait), vérifié en CI
- [ ] **B06** Mesurer en CI 5 serveurs publicitaires (fait) : élargir à 20
- [x] **B07** Bloqueur sans uBlock (si l'utilisateur le retire) : avertir — *Réglages › Bloqueur de publicités : avertissement si uBlock Origin manque ou est désactivé (`blockerMissingWarning`, testé dans settings.test.mjs) ; rien si le bloqueur est coupé exprès*
- [ ] **B08** Bannières de cookies : mesurer
- [ ] **B09** Pistage par rebond : protection active vérifiée
- [ ] **B10** Paramètres de requête retirés : liste vérifiée sur 10 liens réels
- [ ] **B11** Filtres personnels exportables avec les réglages
- [x] **B12** uBlock : version affichée dans les Réglages — *ligne « À propos » des Réglages (`aboutLine`), test settings*
- [ ] **B13** uBlock mis à jour même si le moteur ne l'est pas
- [ ] **B14** Page bloquée : explication en français
- [ ] **B15** Bloquer les mineurs de cryptomonnaie (liste) vérifié
- [ ] **B16** Empreinte : scripts de fingerprinting bloqués vérifiés
- [ ] **B17** Widgets sociaux remplacés par un bouton (SmartBlock) vérifié
- [ ] **B18** Rapport mensuel local « bloqué ce mois-ci » sans envoi
- [ ] **B19** Exceptions du bloqueur listées dans les Réglages
- [ ] **B20** Mode développeur : bloqueur coupé sur localhost

## Recherche OxideFox

- [x] **R01** Un raccourci `!gh`, `!w`… tapé dans la page de recherche ouvre directement ce moteur — *`bangUrl`, test search*
- [x] **R02** Navigation au clavier dans les résultats (j/k ou flèches, Entrée) — *`stepFocus`, test search*
- [x] **R03** Retour arrière : la recherche précédente revient (historique de la page) — *chaque nouvelle requête est une étape (`historyStep`, pushState) ; Précédent relance la recherche et le filtre de l'étape (popstate) ; testé (search.test.mjs)*
- [x] **R04** Opérateur `site:` appliqué à toutes les sources — *`parseOperators`/`applyOperators`, test search*
- [x] **R05** Cliquer sur une source en échec la relance — *une source en échec se relance d'un clic*
- [x] **R06** Touches 1 à 6 pour changer de filtre — *`filterForKey`, test search*
- [x] **R07** Filtre gardé dans l'adresse (`&f=code`), partageable — *`filterFromParam` (`&f=`), test search*
- [x] **R08** Copier les résultats en Markdown (liens) pour un ticket ou une note — *bouton « Copier les 10 premiers en Markdown » de la Recherche OxideFox, `resultsMarkdown` ; test « copy as Markdown »*
- [x] **R09** Opérateur `-mot` (exclure un mot) appliqué aux résultats fusionnés — *`applyOperators`, test search*
- [x] **R10** Opérateur `"phrase exacte"` respecté par le filtrage — *`parseOperators`/`applyOperators`, test « an exact phrase keeps the results that have those words in that order »*
- [x] **R11** Source MDN dans la langue de l'interface — *MDN avec `locale=fr` en français*
- [x] **R12** Source docs.rs pour les crates Rust — *source docs.rs (liens docs.rs des crates trouvées, sans autre hôte), test search*
- [x] **R13** Source crates.io — *source crates.io (cochable, lentille Développeur), test search*
- [x] **R14** Source PyPI — *source PyPI (recherche par nom de paquet, 404 = aucun résultat), test search + appel réel à pypi.org*
- [x] **R15** Source Wikipédia : extraits sans balises — *`plainText`, test search*
- [ ] **R16** Résultats d'images (sans pistage) : étudier une source sans clé
- [ ] **R17** Actualités : étudier une source sans clé ni pistage
- [ ] **R18** Recherche dans les favoris et l'historique : scores affichés
- [ ] **R19** Délai par source réglable
- [x] **R20** Page de recherche : thème clair vérifié en capture (fait localement) — *capture locale du thème clair*

## Page de démarrage

- [ ] **H01** Couleurs codées en dur restantes (`color-mix`) remplacées par les jetons Windows 11
- [ ] **H02** Raccourcis : glisser-déposer au clavier (déjà) annoncé au lecteur d'écran
- [ ] **H03** Fond : photo du jour hors ligne (pas de requête)
- [ ] **H04** Météo locale sans pistage : étudier
- [ ] **H05** Recherche : suggestion des `!bangs` pendant la saisie
- [x] **H06** Raccourci `!all` mis en avant dans l'astuce du jour — *astuce du jour sur `!all` (français et anglais), test start*
- [ ] **H07** Lien vers la Recherche OxideFox à côté du champ
- [ ] **H08** Liste des onglets récemment fermés : aussi ceux d'autres fenêtres
- [ ] **H09** Notes rapides sur la page de démarrage (stockage local)
- [ ] **H10** Horloge : format 12/24 h selon la langue (déjà) réglable
- [ ] **H11** Densité compacte pour petits écrans
- [ ] **H12** Disposition exportable (fait) : aussi importable depuis un fichier glissé
- [x] **H13** Raccourcis : icônes des sites sans requête au site (lettre) — *`tiles()` ne garde qu'une icône déjà détenue par Firefox (image `data:`), jamais une adresse ; sinon la lettre ; testé (start.test.mjs)*
- [ ] **H14** Page de démarrage : temps d'affichage mesuré en CI
- [ ] **H15** Mode « focus » sans raccourcis
- [ ] **H16** Lien « Ce qui est nouveau » discret après une mise à jour
- [ ] **H17** Message d'espace disque faible (fait) : aussi mémoire basse
- [ ] **H18** Le bouton de personnalisation : libellé accessible vérifié
- [x] **H19** Astuces : rotation sans répétition — *une astuce différente chaque jour jusqu'à la fin du cycle, test start*
- [ ] **H20** Version claire et sombre capturées en CI

## Réglages

- [ ] **G01** Recherche dans les réglages : tolérer les fautes de frappe
- [ ] **G02** Chaque réglage : lien vers sa ligne dans l'aide
- [ ] **G03** Réglages modifiés : badge « modifié » et bouton « par défaut » par ligne
- [x] **G04** Ultra-léger : libellé clair (fait) — *libellé « Ultra-léger » dans les Réglages*
- [x] **G05** Barre de recherche séparée : s'applique sans redémarrage (fait par le script moteur) — *vérifié dans le vrai navigateur en CI (barre posée puis retirée)*
- [x] **G06** Afficher la version du moteur et d'uBlock dans Système — *`aboutLine` : version de Gecko et d'uBlock, test settings*
- [ ] **G07** Réglages exportés : chiffrés en option
- [ ] **G08** Réglages : historique des changements (journal d'audit) consultable
- [ ] **G09** Réglages : annuler le dernier changement
- [ ] **G10** Réglages : mode « débutant » qui masque les options avancées
- [ ] **G11** Protection : expliquer chaque niveau avec un tableau comparatif
- [x] **G12** Réglages : raccourci clavier pour ouvrir (Alt+,) — *Ctrl+, comme Edge et VS Code (Alt+, sur macOS) ; test « Settings open with Ctrl+, »*
- [x] **G13** Réglages : chaque section a une ancre partageable — *chaque section des Réglages a son ancre (`#id` dans l'adresse, ouverte directement)*
- [x] **G14** Réglages hors ligne : message clair quand le lanceur ne répond pas (fait) — *message hors ligne des Réglages*
- [ ] **G15** Réglages : avertir avant un redémarrage si des téléchargements sont en cours
- [ ] **G16** Réglages : valider les couleurs d'accent (contraste) avant d'appliquer
- [ ] **G17** Thème : suivre le thème de Windows automatiquement
- [ ] **G18** Mica : libellé et effet vérifiés sur Windows 11
- [ ] **G19** Réglages : capture en CI en français et en anglais
- [ ] **G20** Réglages : tableau des raccourcis imprimable

## HUD et outils m01–m15

- [x] **U01** Couleurs du panneau HUD alignées sur Windows 11 (fait) — *jetons Windows 11 du panneau HUD*
- [x] **U02** Échappements inutiles dans les textes de l'aide nettoyés — *lint ESLint `no-useless-escape` propre*
- [x] **U03** Expression régulière de m01 simplifiée (échappement inutile) — *lint ESLint propre*
- [x] **U04** m10 : caractères invisibles détectés sans classe de caractères trompeuse — *lint ESLint `no-misleading-character-class` propre*
- [x] **U05** m12 : espaces ASCII sans caractères de contrôle dans l'expression — *lint ESLint `no-control-regex` propre*
- [x] **U06** Variables inutilisées retirées (local-search, start-model) — *lint ESLint `no-unused-vars` propre*
- [ ] **U07** Barre de commandes : recherche floue sur les noms français et anglais
- [ ] **U08** Barre de commandes : derniers outils utilisés en tête
- [ ] **U09** m01 : copier un élément en composant Svelte
- [ ] **U10** m03 : comparaison de mise en page entre deux largeurs
- [ ] **U11** m05 : export des mesures en CSV
- [ ] **U12** m07 : contraste APCA en plus de WCAG 2
- [ ] **U13** m09 : synchronisation des invites par fichier
- [ ] **U14** m11 : actions personnalisées (script utilisateur)
- [ ] **U15** m13 : capture d'écran annotée
- [ ] **U16** m14 : réseau, filtre par domaine tiers
- [ ] **U17** m15 : onglets verticaux, groupes colorés
- [ ] **U18** Chaque outil : test dans le vrai navigateur
- [ ] **U19** Aide : chaque outil a une capture
- [ ] **U20** HUD : thème clair capturé en CI

## Agents IA

- [x] **A01** Journal des actions de l'agent exportable — *`oxidefox agent-log --json`*
- [ ] **A02** Agent : limite d'actions réglable par site
- [ ] **A03** Agent : mode lecture seule
- [ ] **A04** Agent : refuser les pages de paiement par défaut (déjà confirmation) documenté
- [ ] **A05** Agent : détection d'injection d'invite testée sur 10 pages piégées
- [ ] **A06** Assistant : choix du modèle local (Ollama) vérifié
- [ ] **A07** Assistant : historique des conversations local, effaçable
- [ ] **A08** Assistant : résumé de la page sans envoyer les formulaires
- [ ] **A09** Assistant : coût estimé avant l'envoi
- [ ] **A10** Agent : bouton « tout arrêter » visible pendant l'action
- [ ] **A11** Agent : capture de l'état avant/après chaque clic
- [ ] **A12** Agent : quotas journaliers
- [ ] **A13** Agent : liste blanche de sites
- [ ] **A14** Agent : refus après trois tentatives (fait) réglable
- [ ] **A15** Agent : notifications Windows natives
- [x] **A16** Agent : vérifié sous Windows dans le vrai navigateur (fait en CI) — *job CI « Real browser · windows-x64 »*
- [ ] **A17** Assistant : clé chiffrée DPAPI vérifiée sur un vrai Windows
- [ ] **A18** Assistant : appel réel à un fournisseur vérifié
- [x] **A19** Agent : protocole documenté pour Claude Code et Codex — *docs/API.md, section « Agents on real tabs » (Claude Code, Codex)*
- [x] **A20** Agent : exemple Python et Node à jour — *examples/python, examples/node, examples/mcp (tests/examples.test.mjs)*

## Interface Windows 11 (chrome du navigateur)

- [ ] **W01** Couleurs codées en dur restantes de la page d'accueil (`#fafafa !important`) remplacées — *écarté : ce sont les échantillons des thèmes de la page d'accueil, leurs couleurs sont fixes par nature*
- [x] **W02** Couleur orange codée en dur du panneau latéral (`#ff8a4c`) remplacée par un jeton — *couleur remplacée par `var(--ox-red)`, test de contraste*
- [ ] **W03** Mica réel vérifié sur Windows 11
- [ ] **W04** Coins arrondis de la fenêtre sous Windows 11 vérifiés
- [ ] **W05** Barre de titre : boutons Windows natifs (vérifier l'alignement)
- [ ] **W06** Mode contraste élevé : capture et vérification
- [ ] **W07** Mise à l'échelle 125 %, 150 %, 200 % vérifiée
- [ ] **W08** Menus contextuels : style Windows 11 (coins, ombre)
- [ ] **W09** Infobulles : style Windows 11
- [ ] **W10** Barre d'adresse : soulignement d'accent vérifié au clavier
- [ ] **W11** Onglets verticaux : survol et réduction vérifiés
- [ ] **W12** Thème clair du cadre capturé en CI
- [ ] **W13** Icônes de la barre d'outils : épaisseur Fluent
- [x] **W14** Animations du cadre limitées en mode Ultra-léger (fait) — *animations réduites en Ultra-léger*
- [ ] **W15** Panneau des téléchargements : style Windows 11
- [ ] **W16** Page about:preferences : jetons appliqués
- [ ] **W17** Couleur d'accent de Windows suivie automatiquement
- [ ] **W18** Mode compact vérifié
- [ ] **W19** Écran tactile : cibles de 40 px en densité tactile
- [ ] **W20** Capture du cadre dans le README régénérée par la CI

## Accessibilité

- [x] **X01** Page de recherche : navigation clavier dans les résultats (voir R02) — *`stepFocus` (j/k, flèches), test search*
- [x] **X02** Page de recherche : annonce du nombre de résultats (fait : rôle status) — *zone `role="status"` du résumé*
- [ ] **X03** NVDA : vérification réelle de la page de recherche
- [ ] **X04** NVDA : vérification réelle des réglages
- [x] **X05** Contraste des textes discrets vérifié (4,5:1) en clair et en sombre — *tests/contrast.test.mjs (4,5:1, clair et sombre)*
- [ ] **X06** Taille du texte 200 % sans perte de contenu
- [ ] **X07** Ordre de tabulation logique sur chaque page (test)
- [ ] **X08** Raccourcis clavier : aucun conflit avec les lecteurs d'écran
- [ ] **X09** Focus visible partout (fait), aussi dans le HUD
- [x] **X10** Animations réduites respectées par toutes les pages (test) — *règle globale de tokens.css + tests/pages.test.mjs*
- [x] **X11** Libellés des boutons icônes vérifiés par l'audit CI (fait) — *audit des boutons icônes dans tests/pages.test.mjs*
- [x] **X12** Filtres de la recherche : rôle tab avec flèches gauche/droite — *`role="tablist"`, flèches gauche/droite, Début/Fin*
- [ ] **X13** Panneau latéral : titres hiérarchiques corrects
- [x] **X14** Images décoratives avec alt vide (audit) — *audit `alt` dans tests/pages.test.mjs*
- [x] **X15** Langue de chaque page déclarée (fait) — *audit `lang` dans tests/pages.test.mjs*
- [ ] **X16** Formulaires : erreurs annoncées
- [ ] **X17** Zoom 400 % sur la page de démarrage
- [ ] **X18** Daltonisme : états non signalés que par la couleur (sources de la recherche)
- [ ] **X19** Lecteur d'écran : l'agent annonce ses actions
- [ ] **X20** Guide d'accessibilité dans la documentation

## Langues

- [ ] **L01** Allemand, espagnol, italien : interface du HUD traduite (aujourd'hui français et anglais)
- [ ] **L02** Page de recherche : traduite dans les 8 langues des modules
- [x] **L03** Dates et nombres au format de la langue partout (vérifier la recherche : « 1,985 » en français) — *nombres au format français (espace fine), test search avec fr-CA*
- [ ] **L04** Aide : versions françaises des captures
- [ ] **L05** Messages du CLI en français selon la langue du système
- [ ] **L06** Messages d'erreur du lanceur en français
- [ ] **L07** Test : aucune chaîne anglaise dans l'interface française — *en partie : chaque texte fixe du panneau latéral a sa traduction (test), pas encore toute l'interface*
- [ ] **L08** Traductions relues par un locuteur natif
- [x] **L09** Pluriels corrects (1 résultat / 2 résultats) — *pluriels de la recherche et du panneau latéral (« 1 onglet », « 1 favori »), tests*
- [x] **L10** Noms des sources traduits quand il le faut (Wikipédia) — *« Wikipédia » en français (`sourceLabel`), test*
- [ ] **L11** Clavier AZERTY : raccourcis accessibles (Alt+K, /)
- [ ] **L12** Documentation française complète (GUIDE.fr.md) à jour avec la 0.11
- [ ] **L13** Notes de version en français à jour
- [x] **L14** Langue de l'assistant IA suit l'interface — *le panneau latéral passe la langue de l'interface à l'assistant*
- [ ] **L15** Correcteur orthographique français installé par défaut
- [x] **L16** Page de démarrage : salutation selon l'heure locale (fait) — *salutation selon l'heure*
- [ ] **L17** Traduction de pages : français par défaut
- [ ] **L18** Langue du moteur et du HUD alignées automatiquement
- [x] **L19** Codes de langue régionaux (fr-CA, fr-BE) — *fr-CA, fr-BE, fr-CH traités comme le français, tests*
- [x] **L20** Chaînes de la page de recherche testées dans les deux langues (fait) — *tests/search.test.mjs (deux langues)*

## Profils, sauvegardes, import

- [ ] **F01** Sauvegardes chiffrées (mot de passe)
- [ ] **F02** Sauvegarde vers OneDrive automatique (dossier)
- [ ] **F03** Import depuis Brave et Opera
- [ ] **F04** Import des mots de passe Chrome vérifié sur Windows
- [ ] **F05** Profils : couleur par profil dans la barre des tâches
- [ ] **F06** Profils : supprimer un profil depuis les Réglages
- [ ] **F07** Sauvegarde avant chaque mise à jour du moteur
- [ ] **F08** Restauration testée dans le vrai navigateur en CI
- [x] **F09** Sauvegardes : rotation configurable (nombre gardé) — *réglage `backup_keep` (5 par défaut)*
- [ ] **F10** Export complet : taille estimée avant
- [ ] **F11** Import : rapport de ce qui a été importé
- [ ] **F12** Profil invité : vérifié vide à la fermeture
- [ ] **F13** Profils : raccourci bureau par profil vérifié sous Windows
- [ ] **F14** Sauvegardes : vérifier l'intégrité automatiquement chaque semaine
- [ ] **F15** Restaurer seulement les mots de passe
- [x] **F16** Gestionnaire de profils de Firefox masqué pour éviter la confusion (voir P03) — *voir P03*
- [ ] **F17** Profils : verrou si un profil est déjà ouvert, message clair
- [ ] **F18** Migration depuis Firefox : extensions proposées
- [ ] **F19** Synchronisation par fichier : conflits expliqués
- [ ] **F20** Sauvegardes : documentation avec captures

## Téléchargements, PDF, fichiers

- [ ] **T01** Téléchargements : dossier par type (option)
- [ ] **T02** PDF : signature vérifiée
- [ ] **T03** PDF : formulaires remplis gardés
- [ ] **T04** Fichiers dangereux : explication en français
- [ ] **T05** Téléchargements : reprise après coupure vérifiée
- [ ] **T06** Téléchargements récents sur la page de démarrage (fait) : ouvrir le dossier au clavier
- [ ] **T07** Limite de téléchargements simultanés (fait) documentée
- [ ] **T08** PDF : mode sombre
- [ ] **T09** PDF : recherche dans plusieurs PDF ouverts
- [ ] **T10** Téléchargements : somme SHA-256 affichée pour les exécutables
- [ ] **T11** Glisser un fichier dans OxideFox : ouvert en lecture seule
- [ ] **T12** Fichiers locaux : liens file:// limités (fait) documenté
- [ ] **T13** Téléchargements : notification Windows à la fin
- [ ] **T14** Images : enregistrer en PNG/JPEG au choix
- [ ] **T15** Capture d'écran : dossier choisi
- [ ] **T16** Téléchargements : historique effaçable par type
- [ ] **T17** PDF : impression vérifiée
- [ ] **T18** Téléchargements : temps restant fiable
- [x] **T19** Fichiers : association `.html` et `.pdf` vérifiée sous Windows — *job CI « desktop » sous Windows : `default-browser` propose `.html`/`.htm` et les liens http/https à `OxideFoxHTML`, `.pdf` à `OxideFoxPDF` dont la commande d'ouverture lance OxideFox (22 vérifications sur 22, CI 49294488158). Windows laisse le choix final à l'utilisateur dans Paramètres › Applications par défaut*
- [x] **T20** Téléchargements : mode « toujours demander où enregistrer » — *réglage `downloads_ask` (Réglages et `config set`), test personalize.rs*

## Ligne de commande

- [x] **C01** `oxidefox search "mots"` ouvre la Recherche OxideFox (aujourd'hui des onglets) — *`oxidefox search … !all` ouvre la page OxideFox Search (`--tabs` garde les onglets), tests Rust et JS*
- [ ] **C02** Complétion PowerShell vérifiée
- [x] **C03** `oxidefox doctor --json` pour les scripts — *`oxidefox doctor --json`*
- [ ] **C04** `oxidefox memory` : comparaison avec la mesure précédente
- [x] **C05** Codes de sortie documentés pour chaque commande (fait) testés — *USAGE.md › exit status (0 / 1 / 2) ; testé pour les 32 commandes (option inconnue → 2), commande inconnue, clé inconnue, sans commande (cli_help.rs) ; `capabilities` acceptait une option inconnue : corrigé*
- [x] **C06** `oxidefox config set` : suggestion si la clé est mal orthographiée — *« did you mean 'memory'? », tests config.rs et tests/cli_help.rs*
- [x] **C07** `oxidefox logs --follow` — *affiche la fin puis ce qui s'ajoute, deux fois par seconde, jusqu'à Ctrl+C ; relit depuis le début après une rotation (`follow_step`, testé)*
- [ ] **C08** `oxidefox prefs-audit` : lancer l'audit des préférences localement
- [ ] **C09** Aide en français
- [ ] **C10** `oxidefox update --channel`
- [x] **C11** Couleurs dans le terminal désactivables (NO_COLOR) — *`NO_COLOR` respecté (term.rs)*
- [ ] **C12** `oxidefox open <url> --profile`
- [ ] **C13** `oxidefox tabs` : lister les onglets ouverts
- [ ] **C14** `oxidefox bookmarks export`
- [x] **C15** `oxidefox backup list --json` — *`oxidefox backup list --json`*
- [ ] **C16** Messages d'erreur avec la commande à taper ensuite
- [x] **C17** `oxidefox version --json` — *`oxidefox version --json`*
- [ ] **C18** Complétion bash vérifiée en CI
- [ ] **C19** `oxidefox config diff` : sortie colorée
- [ ] **C20** Pages de manuel (man) générées

## Démon et API

- [x] **N01** Limite de débit par client — *1000 requêtes par seconde et par connexion, ralenties et jamais refusées (`Pacer`), test, docs/API.md*
- [x] **N02** Taille maximale des requêtes HTTP documentée — *section « Limits and guards » de docs/API.md (16 Mio, 64 en-têtes de 8 Kio), test `oversized_http_request_heads_are_refused`*
- [ ] **N03** OpenRPC : exemples pour chaque méthode
- [ ] **N04** Événements WebSocket : reprise après coupure
- [ ] **N05** Jeton du démon : rotation
- [ ] **N06** API : versionnement des méthodes
- [ ] **N07** Démon : arrêt propre vérifié
- [ ] **N08** Démon : journal des requêtes refusées
- [ ] **N09** Client Python publié
- [ ] **N10** Client Node publié
- [ ] **N11** Démon : métriques mémoire exposées
- [ ] **N12** Démon : test de charge
- [x] **N13** API : erreurs avec codes stables documentés — *section « Error codes » de docs/API.md*
- [ ] **N14** Démon : écoute IPv6 loopback
- [ ] **N15** API : méthode pour la Recherche OxideFox (agents)
- [ ] **N16** Démon : redémarrage automatique s'il plante
- [ ] **N17** API : pagination des listes longues
- [ ] **N18** Démon : temps de réponse mesuré en CI
- [ ] **N19** API : schéma JSON validé en CI
- [x] **N20** Démon : fuzzing du parseur JSON — *test `fuzz_the_parser_never_panics_on_garbage` (oxidefox-protocol)*

## Qualité du code Rust

- [x] **Q01** Import inutilisé retiré de package-browser.py — *pyflakes propre en CI*
- [ ] **Q02** `unwrap()` hors tests remplacés par des erreurs explicites (audit)
- [ ] **Q03** Clippy pedantic : passer une première fois
- [ ] **Q04** Fonctions de plus de 150 lignes découpées (personalize.rs)
- [x] **Q05** Modules documentés (`//!`) partout — *chaque fichier Rust commence par `//!`*
- [ ] **Q06** Tests de propriétés sur le parseur JSON
- [x] **Q07** MSRV vérifiée en CI (1.70) — *job CI « Oldest supported Rust » : construction et tests avec Rust 1.70 ; il a trouvé un `trim_matches` sur tableau de caractères (1.74), corrigé ; vert depuis (job 148780936026)*
- [ ] **Q08** Compilation sans avertissement sur macOS vérifiée
- [ ] **Q09** Temps de compilation mesuré
- [ ] **Q10** Code mort détecté (cargo-udeps impossible hors ligne : manuel)
- [ ] **Q11** Erreurs : types dédiés plutôt que String
- [ ] **Q12** Journalisation : niveaux cohérents
- [x] **Q13** Chemins Windows longs (\\?\) gérés — *Rust transforme lui-même un chemin absolu long en chemin `\\?\` ; le test `backup::tests::long_paths_are_copied_and_measured` copie et mesure un profil à plus de 300 caractères de profondeur, et tourne dans le job CI Windows (tests Rust)*
- [ ] **Q14** Encodage des chemins non UTF-8 géré
- [x] **Q15** Tests sous Windows : tous ceux de Linux passent (fait en CI) — *job CI « Windows (Rust tests…) »*
- [x] **Q16** Couverture Rust publiée (informative) : objectif fixé — fait : plancher Rust 80/80/80 bloquant en CI (`scripts/coverage-gate.mjs`, vert dans la CI 48415909400)
- [x] **Q17** `unsafe` : aucun, vérifié par un test — *`forbid(unsafe_code)` (protocole, démon), `deny` ailleurs, `allow` fonction par fonction pour Win32 : le compilateur vérifie*
- [x] **Q18** Dépendances : zéro (fait), vérifié en CI — *aucune dépendance externe dans Cargo.lock, construction `--offline` en CI*
- [x] **Q19** Formatage vérifié (fait) — *`cargo fmt --check` dans verify.sh*
- [x] **Q20** Doc-tests exécutés — *exemples exécutés dans la doc de `Json::parse`, `Json::obj` et `Json::get` (oxidefox-protocol) : 3 doc-tests, lancés par `cargo test --workspace` (verify.sh et CI)*

## Qualité du code JavaScript

- [x] **J01** Lint ESLint recommandé passé sur tout browser-ui et les scripts — *job CI « Lint (ESLint…) »*
- [x] **J02** Expression régulière de test avec espaces comptés — *lint ESLint propre*
- [x] **J03** Variable inutilisée retirée de check-slot-boundaries.mjs — *lint ESLint propre*
- [ ] **J04** Types JSDoc vérifiés par TypeScript (checkJs) sur les modèles
- [ ] **J05** Fonctions de plus de 100 lignes découpées (start.mjs, settings.mjs)
- [ ] **J06** Modules sans effet de bord au chargement
- [x] **J07** Gestion d'erreurs : jamais de `catch {}` muet sur une action utilisateur — *erreurs des sources affichées (bouton Réessayer)*
- [ ] **J08** Code dupliqué entre start.mjs et search.mjs (réglages gérés) factorisé
- [ ] **J09** Tests des pages avec un DOM simulé
- [ ] **J10** Taille du HUD mesurée et limitée en CI
- [x] **J11** Pas de `innerHTML` (fait, vérifié par lint-js) — *`scripts/lint-js.mjs`*
- [ ] **J12** Messages entre HUD et pages typés (protocol.mjs) testés
- [x] **J13** Couverture JS publiée : objectif fixé — fait : plancher JS 90/81/82 bloquant en CI (`scripts/coverage-gate.mjs`, vert dans la CI 48415909400)
- [ ] **J14** Chaînes de l'interface hors du code (fait pour la plupart)
- [x] **J15** Pas de dépendance npm (fait), vérifié — *aucun package.json dans le dépôt*
- [ ] **J16** Modules chargés à la demande quand possible
- [ ] **J17** Noms de fichiers cohérents (-model.mjs)
- [ ] **J18** Formatage automatique vérifié (Prettier ou équivalent)
- [x] **J19** Imports inutilisés détectés en CI — *ESLint `no-unused-vars` en CI*
- [ ] **J20** Scripts de CI (browser-e2e.mjs) découpés en modules

## Tests et CI

- [x] **K01** Permissions minimales du workflow CI (lecture seule par défaut) — *`permissions: contents: read` par défaut*
- [x] **K02** Actions GitHub épinglées par empreinte de commit (chaîne d'approvisionnement) — *actions épinglées par SHA dans les 4 workflows*
- [x] **K03** Dependabot pour les actions GitHub — *.github/dependabot.yml*
- [x] **K04** `persist-credentials: false` sur les extractions qui ne poussent rien — *`persist-credentials: false` partout*
- [x] **K05** Versions des actions unifiées (checkout v5, setup-node v5) — *checkout v5, setup-node v5*
- [x] **K06** Audit des préférences Gecko en CI (fait) — *job CI « Gecko prefs and policies »*
- [x] **K07** Lint ESLint en CI sans dépendance installée dans le dépôt — *ESLint installé à la volée en CI, rien dans le dépôt*
- [ ] **K08** Tests du navigateur réel sous macOS
- [ ] **K09** Tests du navigateur réel sous Windows ARM64
- [ ] **K10** CI : durée totale réduite (cache du moteur)
- [x] **K11** CI : rapport de résultats lisible en un coup d'œil (résumé) — *étape « Summary » du job Verify (tolère une recherche vide)*
- [ ] **K12** Tests de régression visuelle (comparaison de captures)
- [ ] **K13** Tests de mise à jour réelle d'une version à la suivante
- [ ] **K14** Tests d'installation par winget/scoop/choco
- [x] **K15** Lint Python (pyflakes) en CI — *pyflakes dans le job Lint*
- [x] **K16** ShellCheck en CI — *ShellCheck dans le job Lint*
- [x] **K17** Vérification des liens de la documentation en CI — *tests/docs.test.mjs (liens relatifs et ancres)*
- [ ] **K18** Tests instables détectés (relance automatique comptée)
- [ ] **K19** CI hebdomadaire contre le moteur bêta
- [ ] **K20** Matrice CI : Ubuntu LTS et la dernière

## Chaîne d'approvisionnement et publication

- [ ] **Z01** Archives signées (certificat de code) — *en partie : workflow prêt et coupé, docs/SIGNING.md (SignPath Foundation, Certum)*
- [ ] **Z02** Attestation de provenance (SLSA) des archives
- [ ] **Z03** SBOM publié avec chaque version
- [x] **Z04** Empreintes publiées (fait) aussi dans les notes de version — *`checksumsSection` (release-notes.mjs) copie le SHA-256 des archives, du HUD et du SBOM depuis `SHA256SUMS.txt` ; testé (packaging.test.mjs) ; visible à la prochaine version publiée*
- [ ] **Z05** Construction reproductible du lanceur
- [ ] **Z06** Moteur : vérifier la signature de Mozilla de l'archive téléchargée
- [x] **Z07** uBlock : vérifier sa signature (fait par Gecko) documenté — *Gecko vérifie la signature mais, signatures non obligatoires, chargerait une extension non signée : le script du moteur désactive toute extension (sauf le HUD) sous `SIGNEDSTATE_SIGNED` ; SECURITY.md ; CI 48427712923 en vrai navigateur, Linux et Windows : uBlock `signedState` 2, 1 extension vérifiée, aucune désactivée*
- [ ] **Z08** Paquets winget/scoop/choco soumis aux dépôts officiels — *en partie : marche à suivre pour le mainteneur, packaging/SUBMIT.md (aucune soumission faite)*
- [x] **Z09** Notes de version générées depuis le CHANGELOG — *`scripts/release-notes.mjs` en CI de publication ; preuve : la section « Full changelog » des notes publiées de v0.11.0-preview.1*
- [ ] **Z10** Version bêta séparée
- [ ] **Z11** Retour à la version précédente (fait) testé en CI
- [ ] **Z12** Taille des archives réduite (moteur allégé : mesurer)
- [ ] **Z13** Archives ARM64 Windows
- [ ] **Z14** Installateur MSI — *en partie : un installateur .exe (Inno Setup) est publié depuis la 0.13 ; pas de .msi (déploiement par GPO)*
- [ ] **Z15** Mises à jour delta
- [ ] **Z16** Clé de publication documentée
- [x] **Z17** Politique de sécurité : délai de correction annoncé — *SECURITY.md : réponse sous 3 jours ouvrés, correctif sous 30 jours*
- [ ] **Z18** Avis de sécurité GitHub activés
- [x] **Z19** Dépendances du moteur listées (Gecko, uBlock) avec versions — *`oxidefox version` donne Gecko, le HUD et uBlock Origin (lu dans `extensions.json` du profil, testé) ; THIRD-PARTY.md renvoie aussi au SBOM CycloneDX et aux `ENGINE-*.txt` de chaque version*
- [ ] **Z20** Notes de version : section « vérifié / non vérifié »

## Documentation

- [x] **O01** Vérification automatique des liens relatifs de la documentation — *tests/docs.test.mjs*
- [x] **O02** Liens cassés corrigés — *tests/docs.test.mjs passe (aucun lien relatif cassé)*
- [ ] **O03** ARCHITECTURE.md : schéma des processus à jour
- [x] **O04** USAGE.md : préférences `oxidefox.*` documentées — *docs/USAGE.md*
- [ ] **O05** README : mesures à jour avec la dernière CI
- [ ] **O06** GUIDE.fr.md : Recherche OxideFox décrite
- [ ] **O07** SECURITY.md : modèle de menace à jour avec la 0.11 — *en partie : lignes « téléchargements » et « capteurs » ajoutées au modèle de menace*
- [x] **O08** PRIVACY.md : connexions de la Recherche OxideFox (fait) — *docs/PRIVACY.md*
- [x] **O09** CONTRIBUTING : comment lancer l'audit des préférences — *section « A Gecko preference or enterprise policy » de CONTRIBUTING.md*
- [x] **O10** FAQ : « Pourquoi Gecko et pas Chromium ? » — *README et GUIDE.fr : « Why Gecko, and not Chromium or Servo? »*
- [x] **O11** FAQ : « Pourquoi pas Servo ? » — *même section*
- [x] **O12** Documentation des `!bangs` complète (36) — *les 36 bangs dans docs/USAGE.md, test docs « every start-page bang »*
- [ ] **O13** Captures de la documentation régénérées
- [ ] **O14** Glossaire (HUD, slot, Fission…)
- [ ] **O15** Docs : temps de lecture et sommaire
- [x] **O16** Docs : page « Dépannage Windows » — *section « Troubleshooting (Windows) » de docs/USAGE.md*
- [ ] **O17** Docs : page « Mesures » avec méthode
- [ ] **O18** Docs : exemples d'API testés
- [ ] **O19** Docs : version anglaise du guide
- [ ] **O20** Docs : orthographe française vérifiée

## Honnêteté, mesures et suivi

- [ ] **Y01** Autocritique : chaque point coché renvoie à sa preuve (test, CI)
- [x] **Y02** Autocritique : points cochés à tort recherchés automatiquement (audit des préférences : fait) — *audit des préférences et des politiques en CI*
- [ ] **Y03** Mesures mémoire : intervalle de confiance publié
- [ ] **Y04** Comparaison avec Chrome : mêmes sites, même machine (fait), répétée
- [x] **Y05** Liste « non vérifié » dans chaque rapport (fait) — *chaque rapport liste ce qui n'est pas vérifié*
- [ ] **Y06** README : aucune promesse non mesurée
- [ ] **Y07** Suivi des régressions mémoire entre versions
- [ ] **Y08** Tableau de bord CI public
- [ ] **Y09** Revue externe du code de sécurité
- [x] **Y10** Retours des utilisateurs : modèle d'issue « régression » — *formulaire .github/ISSUE_TEMPLATE/regression.yml*
- [x] **Y11** Feuille de route publique — *docs/ROADMAP.md*
- [ ] **Y12** Points ouverts classés par priorité
- [ ] **Y13** Chaque version : durée de vérification annoncée
- [x] **Y14** Bugs connus listés dans les notes — *docs/KNOWN_ISSUES.md repris par scripts/release-notes.mjs*
- [ ] **Y15** Audit d'accessibilité externe
- [ ] **Y16** Statistiques de plantage locales (sans envoi)
- [ ] **Y17** Temps de réponse aux issues
- [ ] **Y18** Mesures publiées avec la commande pour les reproduire
- [ ] **Y19** Honnêteté : « Mica réel non vérifié » rappelé
- [ ] **Y20** Autocritique : nouvelle revue à chaque version majeure

# Revue 0.9 et précédentes

Revue critique de tout le navigateur, point par point. **Revue 0.9 : 527 points, dont 446 faits** (cochés) et **81 encore ouverts**. S'y ajoutent les **282 points faits des revues précédentes** (0.6 et 0.7), listés à la fin : en tout **809 points, dont 728 faits**.

Un point n'est coché que s'il est réellement en place dans le code et vérifié (tests, CI ou essai dans le vrai moteur). Quand un point a été étudié et écarté après mesure, la raison est donnée dans le CHANGELOG. Les points ouverts forment la feuille de route : beaucoup demandent une vraie machine Windows, un certificat de signature, un serveur, ou des semaines de travail sur le moteur Gecko, et il serait malhonnête de les présenter comme faits.

**Depuis la 0.11 (section *Unreleased* du [CHANGELOG](../CHANGELOG.md)) :** audit de toutes les préférences moteur contre la source de Gecko (26 mortes, dont trois points cochés à tort ici et maintenant réellement faits), rollouts de Mozilla bloqués, réseau local protégé, passe mémoire en arrière-plan. Voir la section *Moteur Gecko audité*.

**Depuis la 0.10 (section `0.11.0-preview.1` du [CHANGELOG](../CHANGELOG.md)) :** Recherche OxideFox (`!all` : sept sources fusionnées sans doublons, vérifiée dans le vrai navigateur en CI), 13 nouveaux bangs, look Windows 11 natif sur le cadre, les pages et le HUD, Gecko allégé (sans processus de rapport de plantage), protocoles Windows dangereux neutralisés, niveau Ultra-léger. Voir la section *Refonte 0.11*.

**Depuis la 0.9 (section `0.10.0-preview.1` du [CHANGELOG](../CHANGELOG.md)) :** presse-papiers protégé, `backup export`/`import` et profil entier, interface et modules de langue en français au nom d'OxideFox, pages d'erreur vérifiées dans le vrai moteur, zéro avertissement clippy bloquant, raccourcis `.lnk` lus par Windows, comparaison mémoire avec Chrome, nouveau logo et README avec captures.

**Fait pendant cette revue (0.9) :** voir la section `0.9.0-preview.1` du [CHANGELOG](../CHANGELOG.md) — agents supervisés sur de vrais onglets, assistant IA, élagage mémoire automatique, réglages batterie, liste d'intégrité du moteur, journal d'audit, diagnostic réseau, proxy système, `keep_cookies`, raccourcis clavier, focus visible partout, mesures CI (mémoire sur 20 onglets, CPU au repos, ouverture d'un onglet) et bien d'autres.

| Domaine | Faits | Total |
|---|---|---|
| Protection : extensions et fichiers | 10 | 10 |
| Protection : réseau et DNS | 18 | 18 |
| Protection : télémétrie restante | 12 | 12 |
| Bloqueur | 10 | 10 |
| Mémoire (aucun onglet déchargé) | 15 | 15 |
| Agents IA (m10) | 13 | 13 |
| Recherche | 9 | 9 |
| Tor et réseau anonyme | 6 | 6 |
| Outils développeur | 6 | 6 |
| Documentation et honnêteté | 5 | 5 |
| Protection : autres fuites | 15 | 15 |
| Ne jamais affaiblir en silence | 6 | 6 |
| Profils dev et quotidien | 6 | 6 |
| Ligne de commande | 5 | 5 |
| Démon | 5 | 5 |
| Interface et Windows | 6 | 6 |
| Tests et qualité | 8 | 8 |
| Aide et textes à jour | 7 | 7 |
| Outils du HUD (m01–m15) | 10 | 10 |
| Mises à jour et versions | 3 | 3 |
| Site web | 3 | 3 |
| DevTools et confort du développeur | 9 | 9 |
| Vision : agent IA et outils intégrés | 8 | 10 |
| Accessibilité des nouveautés | 3 | 3 |
| Qualité du code des nouveautés | 5 | 5 |
| Politiques du moteur | 7 | 7 |
| Installation par gestionnaire de paquets | 5 | 5 |
| Recherche (suite) | 4 | 4 |
| Mémoire (suite) | 3 | 3 |
| Sécurité documentée | 6 | 6 |
| Paranoïaque (suite) | 3 | 3 |
| HUD, accueil et diagnostic | 14 | 14 |
| Fiabilité des nouveautés | 10 | 10 |
| Documentation (suite) | 5 | 5 |
| Réglages (suite) | 4 | 4 |
| Agents (suite) | 3 | 3 |
| Recherche (fin) | 2 | 2 |
| Mises à jour (fin) | 2 | 2 |
| Refonte 0.11 : moteur, design, recherche, sécurité | 12 | 16 |
| Moteur Gecko audité (après la 0.11) | 8 | 10 |
| (Revue 0.6) Démarrage et installation Windows | 7 | 11 |
| (Revue 0.6) Mises à jour | 3 | 6 |
| (Revue 0.6) Mémoire et performances | 14 | 20 |
| (Revue 0.6) Page de démarrage | 5 | 9 |
| (Revue 0.6) Réglages | 6 | 7 |
| (Revue 0.6) Onglets et fenêtres | 5 | 5 |
| (Revue 0.6) Vie privée et sécurité | 13 | 14 |
| (Revue 0.6) HUD et outils développeur | 8 | 10 |
| (Revue 0.6) Démon et API | 9 | 9 |
| (Revue 0.6) CLI | 0 | 1 |
| (Revue 0.6) Interface du navigateur (chrome) | 8 | 10 |
| (Revue 0.6) Langues et accessibilité | 3 | 6 |
| (Revue 0.6) Profils | 3 | 4 |
| (Revue 0.6) Sauvegardes | 1 | 3 |
| (Revue 0.6) Qualité du code | 5 | 12 |
| (Revue 0.6) Tests et CI | 7 | 14 |
| (Revue 0.6) Documentation | 3 | 4 |
| (Revue 0.6) Site web | 8 | 10 |
| (Revue 0.6) Téléchargements | 2 | 5 |
| (Revue 0.6) Favoris et historique | 5 | 7 |
| (Revue 0.6) Lecture, PDF et médias | 1 | 1 |
| (Revue 0.6) Extensions | 5 | 5 |
| (Revue 0.6) Synchronisation | 4 | 4 |
| (Revue 0.6) Réseau et compatibilité web | 4 | 8 |
| (Revue 0.6) Entreprise et politiques | 2 | 2 |
| (Revue 0.6) Linux et macOS | 3 | 10 |
| (Revue 0.6) Image de marque | 7 | 10 |
| (Revue 0.6) Robustesse | 1 | 3 |
| (Revue 0.6) Agents IA | 6 | 7 |
| (Revue 0.6) Communication et suivi | 4 | 5 |
| (Revue 0.6) Vérifications de cette version | 2 | 3 |
| (Revue 0.6) Détails d'ergonomie | 1 | 3 |
| **Total revue 0.9** | **446** | **527** |


## Protection : extensions et fichiers

- [x] Ne plus activer en silence les extensions déposées hors du profil par un autre programme (`extensions.enabledScopes` 5)
- [x] N'accepter l'installation d'extensions que depuis addons.mozilla.org (politique `install_sources`)
- [x] Bloquer les chemins réseau `\\serveur` dans les pages (fuite des identifiants Windows NTLM) : `network.file.disable_unc_paths`
- [x] Supprimer à la fermeture les fichiers temporaires ouverts depuis le panneau des téléchargements
- [x] Ne pas ajouter les téléchargements aux « Documents récents » de Windows
- [x] Désactiver le JavaScript embarqué dans les PDF en Strict (`pdfjs.enableScripting`)
- [x] Bloquer les images et médias HTTP dans les pages HTTPS en Strict (contenu mixte passif)
- [x] Refuser les demandes d'identifiants HTTP venant des sous-ressources d'autres sites (hameçonnage par invite)
- [x] Empêcher les pages de déplacer ou redimensionner la fenêtre
- [x] Avertir avant d'ouvrir un programme téléchargé, même quand OxideFox a le focus (déjà) : test

## Protection : réseau et DNS

- [x] Ne pas envoyer en DNS les mots seuls tapés dans la barre d'adresse (`browser.urlbar.dnsResolveSingleWordsAfterSearch`)
- [x] Exclure du DNS chiffré les domaines de développement et du réseau local (`.test`, `.internal`, `.lan`, `.home.arpa`, `.localhost`, `.local`)
- [x] Mode HTTPS uniquement : aucune requête HTTP de secours envoyée en arrière-plan
- [x] HTTPS d'abord (HTTPS-First) quand le mode HTTPS uniquement est désactivé
- [x] Vérification de révocation des certificats par CRLite, sans requête OCSP qui révèle les sites visités
- [x] Protection contre le pistage par rebond (bounce tracking)
- [x] Cookies partitionnés à la demande des sites (CHIPS)
- [x] Bloquer les pisteurs des e-mails (pixels de suivi dans les webmails)
- [x] Global Privacy Control aussi en navigation privée
- [x] Paranoïaque : aucun référent envoyé d'un site à l'autre
- [x] Paranoïaque : refuser la renégociation TLS non sûre
- [x] Paranoïaque : WebRTC désactivé (aucune fuite d'adresse IP possible)
- [x] Paranoïaque : plus de détection de portail captif ni de test de connectivité (aucune requête vers Mozilla)
- [x] Paranoïaque : remplissage des mots de passe seulement au clic
- [x] Paranoïaque : compilateur JavaScript optimisant (JIT) désactivé, comme le niveau « Le plus sûr » de Tor Browser
- [x] Strict : le débogueur distant demande confirmation quand le lanceur ne s'en sert pas
- [x] Fournisseur Quad9 sur l'adresse sans ECS (aucune partie de votre adresse IP transmise aux sites)
- [x] Documenter le DNS chiffré derrière un VPN (le résolveur du VPN est contourné, retour au DNS système possible)

## Protection : télémétrie restante

- [x] Désactiver l'agent « navigateur par défaut » de Windows (tâche planifiée qui envoie des données à Mozilla)
- [x] Désactiver les expériences à distance (Nimbus, remote settings)
- [x] Désactiver la nouvelle télémétrie d'usage (`datareporting.usage.uploadEnabled`)
- [x] Désactiver la télémétrie de confirmation du DNS chiffré
- [x] Désactiver la télémétrie des pages d'erreur de certificat et du panneau de protection
- [x] Désactiver le rapporteur de compatibilité des sites
- [x] Désactiver la catégorisation des recherches envoyée à Mozilla
- [x] Désactiver l'envoi des sauvegardes de rapports de plantage en attente
- [x] Désactiver la collecte de Firefox Suggest
- [x] Désactiver les « interactions » de l'historique (temps passé par page, collecte locale inutile)
- [x] Politiques `DisableTelemetry`, `DisableFirefoxStudies`, `DisableFeedbackCommands` : test qu'elles sont présentes
- [x] Documenter chaque connexion sortante du navigateur (docs/PRIVACY.md)

## Bloqueur

- [x] uBlock Origin : cacher l'adresse IP locale à WebRTC (`webrtcIPAddressHidden`)
- [x] uBlock Origin : bloquer le réseau au démarrage jusqu'à ce que les listes soient chargées (aucune pub au premier affichage)
- [x] uBlock Origin : pas de synchronisation cloud des réglages
- [x] uBlock Origin : réglages de confidentialité aussi avec les listes standard
- [x] Test : chaque liste du mode Maximum existe dans le catalogue uBlock (copie figée d'assets.json)
- [x] Test : les listes régionales de chaque langue proposée existent dans le catalogue uBlock
- [x] Liste régionale aussi pour le suédois, le tchèque, le grec et le hongrois
- [x] Réglages : afficher les listes uBlock actives en mode Maximum
- [x] Aide : « Un site est cassé » pas à pas (bouclier, uBlock, niveau de protection), sans jamais autoriser les pubs
- [x] Aide : expliquer pourquoi aucun bloqueur n'est indétectable à 100 %

## Mémoire (aucun onglet déchargé)

- [x] Restaurer les onglets à la demande au démarrage (seul l'onglet visible se charge)
- [x] Onglets épinglés aussi restaurés à la demande
- [x] Historique de session plafonné par onglet (moins de pages gardées en mémoire)
- [x] Session sauvegardée sans les pages « suivantes » ni les longues listes de retour
- [x] Cache mémoire des médias plafonné en mode économe
- [x] Cache mémoire des pages plafonné quand le cache disque est actif
- [x] Extrême : moteur d'accessibilité coupé (gros consommateur de mémoire quand un outil Windows l'active), documenté
- [x] Extrême : animations de l'interface désactivées
- [x] Historique plafonné (base `places` plus légère) en mode économe
- [x] `oxidefox memory --watch` : mesure toutes les 2 secondes
- [x] `oxidefox memory` : nombre de processus de contenu et le plus gros
- [x] Banc mémoire : scénario « 20 onglets mixtes dev et quotidien » documenté
- [x] Notification des 60 onglets : ne plus dire que les onglets se mettent en veille seuls
- [x] Aide : comment réduire la mémoire sans décharger d'onglets
- [x] Réglage mémoire : le texte d'aide de « Mettre les onglets en veille » rappelle que « Jamais » est le défaut

## Agents IA (m10)

- [x] Ignorer les caractères invisibles (espaces de largeur nulle, trait d'union conditionnel) qui cachent une injection
- [x] Détecter les injections en espagnol, allemand et italien
- [x] Détecter plus de formules anglaises (« override your instructions », « reveal your system prompt », « print your instructions »…)
- [x] Champ mot de passe reconnu à son état `protected`, pas seulement à son nom
- [x] Texte qui ressemble à une clé secrète (sk-…, ghp_…, AKIA…, jeton JWT) : confirmation avant de le taper où que ce soit
- [x] Masquer dans l'arbre envoyé à l'agent les clés secrètes visibles dans la page
- [x] Clic sur « Se déconnecter », « Supprimer le compte », « Révoquer » : confirmation (vocabulaire élargi)
- [x] Texte de l'invite de confirmation en français
- [x] Journal des actions des agents conservé sur le disque (`browser.agent.log`)
- [x] Journal des actions consultable dans les Réglages
- [x] Journal des actions : taille bornée et rotation
- [x] Documenter les limites de la détection d'injection
- [x] Parité Rust/JS des nouveaux cas (caractères invisibles, clés)

## Recherche

- [x] Raccourcis `@caniuse`, `@rfc`, `@osv` (failles des paquets), `@cve`
- [x] Raccourcis `@learn` (Microsoft Learn), `@winget`, `@scoop`, `@choco`
- [x] Raccourcis `@reddit`, `@hf` (Hugging Face), `@codeberg`, `@gitlab`
- [x] Raccourcis `@man` (pages de manuel), `@ghi` (issues GitHub)
- [x] Test : chaque alias est unique et commence par `@`
- [x] Test : chaque adresse de raccourci est en HTTPS et contient `{searchTerms}`
- [x] Aide : liste complète des raccourcis `@`
- [x] Page de démarrage : bangs `!caniuse`, `!osv`, `!learn`, `!winget`
- [x] Feuille des raccourcis (?) générée depuis la liste des bangs, jamais désynchronisée

## Tor et réseau anonyme

- [x] `oxidefox tor --install` : installe le Tor Browser officiel avec winget (Windows)
- [x] Réglages : état de Tor Browser (trouvé ou non) et bouton d'installation
- [x] Notification si Tor Browser manque : texte en anglais et en français (déjà) : test
- [x] Test du gestionnaire `.onion` : un onglet sans historique se ferme
- [x] `doctor` : signaler si Tor Browser est installé
- [x] Documenter Tor dans le guide (déjà) : vérifier SECURITY.md

## Outils développeur

- [x] Journal réseau conservé d'une navigation à l'autre (DevTools)
- [x] Console conservée d'une navigation à l'autre (DevTools)
- [x] Conteneurs Docker en cours et leurs ports, via le démon (`browser.dev.docker`)
- [x] Radar des serveurs : les ports publiés par Docker y apparaissent
- [x] Certificats de développement (mkcert) reconnus via le magasin Windows, documenté
- [x] Aide : ouvrir les outils (F12, Ctrl+Maj+K, Ctrl+Maj+E…) listés en français

## Documentation et honnêteté

- [x] README : section « Vision » (navigateur personnel de dev, limites honnêtes)
- [x] SECURITY.md : modèle de menace mis à jour (agents, injections, Tor, bloqueur)
- [x] docs/PRIVACY.md : chaque connexion sortante, pourquoi, et comment la couper
- [x] Guide : comment adopter les nouveaux défauts après une mise à jour
- [x] Autocritique régénérée à chaque release

## Protection : autres fuites

- [x] Détection de la région sans requête à Mozilla (`browser.region.update.enabled`)
- [x] Géolocalisation par Windows plutôt que par le service de Google
- [x] Désactiver la mesure d'attribution publicitaire « respectueuse de la vie privée » de Mozilla (PPA)
- [x] Plus de tuiles sponsorisées récupérées à distance (Contile)
- [x] Firefox Suggest coupé à tous les niveaux de mémoire, pas seulement en Économe
- [x] Suggestions météo et Yelp de la barre d'adresse coupées (requêtes envoyées à Mozilla)
- [x] Proxy SOCKS : DNS résolu par le proxy (aucune fuite DNS derrière un VPN ou un proxy)
- [x] Téléchargements écrits dans un dossier temporaire jusqu'à la fin (pas de programme à moitié téléchargé dans Téléchargements)
- [x] PDF joints ouverts dans le lecteur intégré plutôt qu'un lecteur externe
- [x] Strict : pas d'enregistrement des cartes bancaires dans le navigateur
- [x] Pas de partage de données Safe Browsing avec Google au-delà des listes
- [x] Pas de relance automatique d'OxideFox par Windows après un redémarrage du système
- [x] Plus de promotions Mozilla (VPN, Focus, épinglage, « Plus de Mozilla »)
- [x] Bouton et page Firefox View retirés (moins de mémoire, moins d'encombrement)
- [x] Test : aucun réglage du niveau choisi n'est contredit plus loin dans `user.js`

## Ne jamais affaiblir en silence

- [x] Réglages : confirmation avant de baisser la protection (niveau, bloqueur, HTTPS uniquement, sites dangereux, DNS chiffré)
- [x] Réglages : badge « moins protégé que recommandé » sur les réglages affaiblis
- [x] `oxidefox config set` : avertissement quand une valeur baisse la protection
- [x] `oxidefox doctor` : liste des protections affaiblies par rapport aux défauts
- [x] `oxidefox config diff` : les réglages qui diffèrent des défauts
- [x] Historique des réglages : les baisses de protection marquées

## Profils dev et quotidien

- [x] `oxidefox config preset dev` : réglages pour le développement (outils, journal réseau conservé, mémoire économe)
- [x] `oxidefox config preset daily` : réglages du quotidien avec compte Google (Strict, bloqueur Maximum)
- [x] `oxidefox config preset paranoid` : niveau Paranoïaque, effacement à la fermeture, pas de suggestions
- [x] `oxidefox users new <nom> --preset <dev|daily|paranoid>`
- [x] Guide : un profil Google quotidien et un profil dev séparés, pas à pas
- [x] Test : chaque préréglage ne contient que des clés documentées et des valeurs valides

## Ligne de commande

- [x] `oxidefox search <mots> [@alias]` : ouvre la recherche dans OxideFox depuis le terminal
- [x] `oxidefox tor --status --json`
- [x] `oxidefox help tor` et complétion de `tor`, `search` (test)
- [x] `oxidefox memory --watch` s'arrête proprement avec Ctrl+C
- [x] Messages d'usage de `tor` homogènes avec les autres commandes

## Démon

- [x] `browser.tor.open` : au plus un lancement par seconde (pas de rafale de fenêtres)
- [x] `browser.tor.open` : test du refus des adresses non web
- [x] `browser.agent.log` / `browser.agent.log.get` documentés dans l'API
- [x] `browser.dev.docker` documenté dans l'API, avec un délai maximal
- [x] `browser.presets.get` : les préréglages, pour les Réglages

## Interface et Windows

- [x] Fond Mica de Windows 11 pour la fenêtre (option)
- [x] Guide komorebi : règles pour la fenêtre Picture-in-Picture et les boîtes de dialogue
- [x] Aide : section « Recherche partout » (raccourcis `@`, bangs, archives, .onion)
- [x] Aide : section « Agents IA » (ce qui demande confirmation, journal)
- [x] Aide : section « Protection » (niveaux, bloqueur, site cassé)
- [x] Bienvenue : le niveau Strict présélectionné et recommandé

## Tests et qualité

- [x] Test : les textes d'aide de chaque nouvelle option existent en français et en anglais
- [x] Test : les étiquettes de chaque valeur de `privacy` et `blocker` existent dans les deux langues
- [x] Test : les notes « Quoi de neuf » couvrent la version mineure en cours
- [x] Test : le CHANGELOG a une section pour la version en cours
- [x] Test : le README documente chaque clé de configuration
- [x] Test : chaque méthode `browser.*` du lanceur est documentée dans docs/API.md
- [x] Test : chaque commande du CLI est dans le README
- [x] Test : `SEARCH_SHORTCUTS` et les bangs ne pointent que vers des adresses HTTPS

## Aide et textes à jour

- [x] Aide « Onglets » : la mise en veille est désactivée par défaut (le texte disait 30 minutes)
- [x] Aide « Vie privée » : les trois niveaux, Global Privacy Control, le bloqueur Maximum et Quad9
- [x] Aide « Limites connues » : bloqueur détectable, détection d'injection imparfaite, mémoire non garantie
- [x] Aide « Pour les développeurs » : Docker, Tor, raccourcis `@`, supervision des agents
- [x] Réglages : aide de « DNS chiffré » qui explique Quad9 et le VPN
- [x] Réglages : aide de « Mettre les onglets en veille » à jour
- [x] README : la notification des onglets et la veille décrites telles qu'elles sont

## Outils du HUD (m01–m15)

- [x] m01 : masquer aussi les jetons dans les URL capturées (`token=`, `key=`, `sig=`), test
- [x] m03 : masquer les jetons et clés dans les messages d'erreur envoyés aux agents
- [x] m08 : masquer les jetons dans les adresses des requêtes rejouées (`curl`, `fetch`)
- [x] m11 : commande « Ouvrir dans Tor Browser » dans la barre de commandes
- [x] m11 : commande « Rechercher avec… » vers les raccourcis `@`
- [x] m12 : signaler les champs mot de passe sans `autocomplete` adapté
- [x] m13 : radar des conteneurs Docker (ports publiés)
- [x] m14 : générer des clés de test qui ne ressemblent pas à de vraies clés (pas de faux positifs de secret)
- [x] m10 : exemples d'invite de confirmation dans la spécification
- [x] m10 : `confirm` ignoré pour un index hors limites (test)

## Mises à jour et versions

- [x] Test : les mises à jour automatiques sont désactivées par défaut (prévenir d'abord)
- [x] `oxidefox update --check` affiche le lien des notes de version
- [x] Notes de version : section « adopter les nouveaux défauts » (déjà) : modèle pour les suivantes

## Site web

- [x] Site : page des nouveautés de la 0.8 (protection, agents, recherche, Tor)
- [x] Site : liens de téléchargement vers la dernière version
- [x] Site : section « Ce qu'OxideFox ne promet pas »

## DevTools et confort du développeur

- [x] Horodatage des messages de la console
- [x] Messages des pages visibles dans la console du navigateur
- [x] Boutons Règles, Mesure et Capture d'écran affichés dans la boîte à outils
- [x] Pas de notification de rechargement en vue adaptative
- [x] Code source affiché avec retour à la ligne et coloration
- [x] Adresses copiées depuis la barre d'adresse lisibles (accents décodés)
- [x] Recherche dans la page : toutes les occurrences surlignées
- [x] Pas de recherche du presse-papiers au clic du milieu sur Linux
- [x] DevTools en français quand l'interface est en français (pack de langue) : vérifier

## Vision : agent IA et outils intégrés

- [x] Agent IA intégré : panneau avec un fournisseur en ligne au choix (API compatible OpenAI)
- [x] Clé API stockée chiffrée sur le PC, utilisée seulement après autorisation
- [x] Agent : lire et résumer la page, agir via m10 avec les confirmations
- [x] Permissions d'agent par site (lecture seule, actions, interdit)
- [x] Git : état du dépôt d'un projet (`browser.dev.git`, branche, fichiers modifiés)
- [ ] Terminal intégré relié au démon, avec confirmation de chaque commande
- [x] Recherche fédérée : une requête ouverte sur plusieurs moteurs à la fois (`!all`)
- [x] Recherche fédérée : moteurs choisis dans les Réglages
- [ ] Moteur Gecko compilé par OxideFox avec ses propres correctifs (au lieu de l'édition non marquée de Mozilla) — *en partie : compilation depuis les sources de Mozilla (marque OxideFox intégrée, sans updater ni crash reporter), workflow Engine build Linux x64, docs/ENGINE.md ; compilé en 60 à 77 min sur un runner GitHub, démarre et affiche une page (test automatique) ; pas encore dans les releases*
- [x] Bac à sable Windows des processus de contenu vérifié au niveau maximal

## Accessibilité des nouveautés

- [x] Confirmation de baisse de protection annoncée aux lecteurs d'écran (boîte de dialogue modale)
- [x] Badge « moins protégé » lisible en texte, pas seulement en couleur
- [x] Aide : nouvelles sections avec des titres navigables

## Qualité du code des nouveautés

- [x] `tor.rs` : aucun `unwrap` hors tests, chaque fonction publique documentée
- [x] m10 : un seul jeu de vocabulaires partagé entre Rust et JS, vérifié par un test de parité
- [x] Préréglages : une seule source (Rust) servie aux Réglages par le démon
- [x] Sauvegardes : les réglages d'uBlock Origin inclus (stockage de l'extension)
- [x] Sauvegarde automatique avant d'appliquer un préréglage

## Politiques du moteur

- [x] Politique `UserMessaging` : plus de « Quoi de neuf » de Firefox ni de Firefox Labs
- [x] Politique `SkipTermsOfUse` : pas de fenêtre de conditions d'utilisation de Mozilla
- [x] Politique `DisableFirefoxAccounts` (en plus du réglage)
- [x] Échange de clés TLS post-quantique (ML-KEM), aussi en HTTP/3
- [x] ECH (Client Hello chiffré) aussi en HTTP/3
- [x] Test : `policies.json` ne contient que des politiques connues de Firefox
- [x] Test : `oxidefox-hardened.js` ne définit jamais deux fois le même réglage

## Installation par gestionnaire de paquets

- [x] Manifeste Scoop (`packaging/scoop/oxidefox.json`) avec mise à jour automatique depuis les releases
- [x] Manifeste winget (`packaging/winget/`)
- [x] Paquet Chocolatey (`packaging/choco/`)
- [x] Guide : installer avec Scoop, winget ou Chocolatey
- [x] Widget yasb : mémoire d'OxideFox via `oxidefox-cli memory --json` (exemple documenté)

## Recherche (suite)

- [x] Raccourcis `@std` (Rust std), `@py` (docs Python), `@dockerdocs`
- [x] Page de démarrage : les raccourcis `@gh …` marchent aussi dans sa case de recherche
- [x] Réglages : la recherche trouve « Tor », « uBlock », « pub », « VPN »
- [x] Recherche locale combinée : historique, favoris et onglets ouverts dans la barre de commandes

## Mémoire (suite)

- [x] Extrême : l'aide dit que l'isolation des sites est réduite (sécurité contre mémoire)
- [x] Mesurer en CI le coût mémoire des listes Maximum par rapport aux listes standard
- [x] `oxidefox memory --json` : détail par processus

## Sécurité documentée

- [x] SECURITY.md : débogueur distant (RDP) local sans invite, quand il est utilisé et pourquoi
- [x] SECURITY.md : signatures d'extensions désactivées (HUD non signé) et la parade `install_sources`
- [x] ARCHITECTURE.md : stockage géré d'uBlock et préréglages
- [x] ARCHITECTURE.md : passage à Tor Browser
- [x] API.md : champs de supervision de m10 (`injection`, `confirm_*`)
- [x] CONTRIBUTING : ajouter un raccourci de recherche ou une liste uBlock

## Paranoïaque (suite)

- [x] Paranoïaque : notifications des sites bloquées
- [x] Paranoïaque : géolocalisation refusée par défaut
- [x] Strict : protection anti-empreinte renforcée compatible avec Google (cibles supplémentaires)

## HUD, accueil et diagnostic

- [x] m11 : commande « Conteneurs Docker »
- [x] m13 : état Git du projet dans le radar
- [x] HUD : niveau de protection affiché dans le panneau
- [x] Page de démarrage : bandeau si la protection est affaiblie
- [x] Bienvenue : choix du bloqueur
- [x] Bienvenue : conseil profils séparés (Google / dev)
- [x] Réglages : effacer le journal des agents
- [x] `oxidefox agent-log [--clear]`
- [x] `oxidefox dev` : serveurs locaux et conteneurs en cours
- [x] `doctor` : Docker joignable ou non
- [x] `doctor` : bloqueur en mode Maximum ou non
- [x] Test de bout en bout : le `user.js` par défaut contient GPC et les réglages Strict
- [x] Release : notes de version reprises du CHANGELOG
- [x] CI : la release ne se construit que si la CI du commit est verte

## Fiabilité des nouveautés

- [x] Tor Browser trouvé même dans un dossier utilisateur avec accents (test)
- [x] Bureau déplacé par OneDrive ou renommé : lire son vrai chemin dans le registre Windows
- [x] Langue du système lue par l'API Windows : test en CI Windows
- [x] Listes uBlock reçues par l'extension : vérification dans le vrai navigateur en CI
- [x] `navigator.globalPrivacyControl` vrai dans le vrai navigateur (CI)
- [x] Préréglage appliqué : une seule écriture de `config.json` (atomique), une ligne d'historique par clé
- [x] Journal des agents : écriture atomique, jamais corrompu par une coupure
- [x] `browser.dev.docker` : Docker absent ou arrêté renvoie une liste vide et un message, jamais une erreur bloquante
- [x] `browser.dev.docker` : délai maximal de 3 secondes
- [x] Recherche fédérée : au plus 6 onglets ouverts d'un coup

## Documentation (suite)

- [x] Guide : section « Agents IA » (confirmations, journal, limites)
- [x] Guide : conseils mémoire pour 20 onglets sans décharger
- [x] README : FAQ « Pourquoi Tor n'est pas intégré ? »
- [x] README : comparaison honnête avec Brave, LibreWolf et Mullvad Browser (sans promesse)
- [x] Guide : que faire si Google demande une vérification (niveau Paranoïaque, VPN)

## Réglages (suite)

- [x] Réglages : carte « Protection » en haut (niveau, bloqueur, DNS, HTTPS) avec l'état réel
- [x] Réglages : section Tor Browser
- [x] Réglages : le préréglage du profil courant appliqué en un clic
- [x] Réglages : couleur d'accent différente proposée pour un profil dev

## Agents (suite)

- [x] m10 : la liste `confirm` ne peut pas dépasser le nombre d'actions (le reste est ignoré)
- [x] m10 : nœuds suspects listés avec leur rôle dans l'invite de confirmation
- [x] m10 : action refusée après trois confirmations refusées de suite (l'agent doit redemander l'accès)

## Recherche (fin)

- [x] Test : aucun alias ne recouvre un mot-clé intégré de Firefox (`@bing`, `@wikipedia`, `@google`…)
- [x] Aide de la barre de commandes : `?` liste les raccourcis `@`

## Mises à jour (fin)

- [x] Avant de télécharger une mise à jour, afficher ses nouveautés (notes de la release)
- [x] Mise à jour disponible : la notification dit si elle corrige une faille de sécurité du moteur

## Refonte 0.11 : moteur, design, recherche, sécurité

- [x] Recherche multi-sources (!all) : 7 sources sans clé, fusion par rang réciproque, doublons retirés (vérifié en CI Linux et Windows, 7/7 sources)
- [x] !all depuis la barre d'adresse redirigé vers la page de recherche OxideFox (vérifié en CI)
- [x] Une source qui répète une page ne la fait pas monter seule (test)
- [x] 13 nouveaux bangs, miroirs dans la CLI (BANG_URLS)
- [x] Page de recherche accessible (audit a11y CI sans problème)
- [x] Palette Windows 11 (Mica, Segoe UI Variable, coins 4/8 px) sur le cadre, les pages et le HUD
- [x] Onglet actif discret, barre d'adresse soulignée, plus de dégradés ni de lueurs
- [x] Gecko démarré sans processus de rapport de plantage (MOZ_CRASHREPORTER_DISABLE)
- [x] Archive allégée : fenêtre de plantage, lanceur privé, manifestes de mise à jour et télémétrie de recherche retirés
- [x] Protocoles Windows dangereux (ms-msdt:, search-ms:, search:, ms-officecmd:) neutralisés depuis une page
- [x] Révocation des certificats imposée par CRLite ; choix des réglages laissés par défaut documentés (SECURITY.md)
- [x] Niveau mémoire « Extrême » renommé « Ultra-léger »
- [ ] Vérifier le look Windows 11 et la vraie transparence Mica sur une vraie machine Windows 11 (seules des captures CI Linux/Windows Server existent)
- [ ] Atteindre la mémoire de Chrome à 20 onglets lourds (≈ 2 000 Mo contre ≈ 1 650 Mo en CI) sans décharger d'onglet
- [ ] Recherche : sources supplémentaires (actualités, images) sans clé d'API ni pistage
- [ ] Page de recherche vérifiée avec un vrai lecteur d'écran (NVDA)

## Moteur Gecko audité (après la 0.11)

- [x] Chaque préférence moteur vérifiée contre la source de Gecko (scripts/gecko-prefs.py, job CI bloquant) : 26 préférences mortes trouvées, corrigées ou retirées
- [x] Barre de recherche séparée réellement affichée (le point « Barre de recherche séparée optionnelle » était coché à tort : la préférence n'existait plus) ; vérifié dans le vrai navigateur en CI
- [x] Ultra-léger : animations réellement réduites (« animations de l'interface désactivées » était coché à tort : préférence retirée par Mozilla)
- [x] Console du navigateur : messages des pages de nouveau visibles (préférence renommée par Mozilla)
- [x] Fermer le dernier onglet garde la fenêtre (préférence mal orthographiée)
- [x] « Rollouts » de Mozilla (changements à distance) bloqués par politique et préférence ; vérifié en CI
- [x] Strict : les scripts de pistage n'atteignent plus le réseau local ; Paranoïaque : pages HTTP sans réseau local, XSLT coupé
- [x] Passe mémoire quand OxideFox passe en arrière-plan (fenêtre simulée en CI, Linux et Windows)
- [ ] Mesurer la passe en arrière-plan sur un vrai PC Windows (en CI la perte de focus est simulée)
- [ ] 20 onglets lourds : 1 846 Mo après le nettoyage automatique contre 1 658 Mo pour Chrome (une mesure CI) : encore au-dessus

## (Revue 0.6) Démarrage et installation Windows

- [x] Afficher un écran de démarrage pendant les premières secondes (le premier lancement prépare le profil)
- [ ] Signer les exécutables (Authenticode) pour éviter SmartScreen — *en partie : sign-windows.yml prêt et coupé, docs/SIGNING.md*
- [x] Proposer un .msi ou un .exe d'installation en plus du .zip — *fait : `OxideFox-…-windows-x64-setup.exe` (Inno Setup, par utilisateur, `packaging/windows/oxidefox.iss`), construit, installé, démarré à sec et désinstallé par le job `installer` de la CI et de la publication*
- [x] Détecter un antivirus qui bloque Gecko et le dire
- [x] Afficher une notification si le démarrage prend plus de 20 secondes
- [x] Vérifier au démarrage l'intégrité de `gecko/` (sommes SHA-256 de l'archive)
- [ ] Prendre en charge Windows ARM64
- [x] Prendre en charge Windows 10 LTSC sans PowerShell
- [x] Ne pas dépendre de PowerShell pour les raccourcis (API COM IShellLink)
- [ ] Tester un vrai double-clic sur une machine Windows propre avant chaque release
- [x] Proposer d'épingler OxideFox à la barre des tâches au premier lancement

## (Revue 0.6) Mises à jour

- [ ] Vérifier une signature (pas seulement SHA-256) des archives
- [x] Proposer de revenir à la version précédente depuis les Réglages
- [ ] Mettre à jour le moteur Gecko séparément du lanceur (deltas)
- [ ] Tester la mise à jour de bout en bout sur Windows en CI
- [x] Limiter la bande passante du téléchargement en arrière-plan
- [x] Gérer un proxy d'entreprise pour les mises à jour

## (Revue 0.6) Mémoire et performances

- [x] Mesurer la mémoire après un deuxième lancement (listes uBlock déjà compilées)
- [x] Laisser Firefox rendre la mémoire après la mise en veille (heap-minimize) et le mesurer
- [ ] Comparer en CI avec Chrome et Brave sur les mêmes sites
- [x] Mesurer le temps de démarrage à froid et à chaud en CI
- [x] Mesurer le temps d'ouverture d'un nouvel onglet
- [ ] Alléger la page de démarrage (moins de JS au premier affichage)
- [x] Différer le chargement des modules m11/m13 de la page d'arrière-plan
- [x] Compresser les sauvegardes de profil
- [x] Profil mémoire du démon sous charge (1000 requêtes)
- [ ] Réutiliser les buffers de lecture du démon
- [x] Mesurer la consommation CPU au repos en CI
- [x] Réduire les réveils de timers en arrière-plan (économie de batterie)
- [x] Mode économie de batterie (30 Hz pour les onglets en arrière-plan)
- [x] Mettre en pause les vidéos des onglets en arrière-plan en mode extrême
- [x] Prérégler uBlock sur des listes légères en mode extrême
- [x] Optimiser les images de la page de démarrage (fonds) en WebP/AVIF
- [ ] Optimiser `Json` (nombres en f64, objets en BTreeMap) pour les grosses réponses
- [ ] Streaming des grosses réponses du démon
- [ ] Éviter les copies de chaînes dans le dispatch du démon
- [x] Réduire la taille de l'archive (compression plus forte du moteur)

## (Revue 0.6) Page de démarrage

- [ ] Météo locale optionnelle (sans traçage)
- [ ] Raccourcis de sites avec icônes nettes (favicons haute résolution)
- [x] Import des favoris d'un autre navigateur depuis la page de démarrage
- [x] Suggestions de recherche dans la barre de la page de démarrage
- [x] Dossiers de sites épinglés
- [x] Liste de lecture « à lire plus tard »
- [ ] Accessibilité clavier complète de la page de démarrage
- [ ] Navigation au lecteur d'écran testée (NVDA)
- [x] Synchroniser la disposition entre profils (export/import)

## (Revue 0.6) Réglages

- [x] Réglages par site (zoom, autorisations) accessibles
- [x] Gestion des mots de passe intégrée dans les Réglages OxideFox
- [x] Raccourcis clavier personnalisables
- [x] Explication de chaque niveau de mémoire avec les gains mesurés
- [ ] Messages d'erreur traduits dans toutes les langues proposées
- [x] Sauvegarder les réglages dans le cloud de l'utilisateur (fichier)
- [x] Verrouiller des réglages pour un profil « Famille »

## (Revue 0.6) Onglets et fenêtres

- [x] Épingler un onglet au démarrage
- [x] Déplacer un onglet vers un autre profil
- [x] Sessions nommées enregistrables
- [x] Glisser un onglet hors de la fenêtre pour une nouvelle fenêtre (Gecko natif, à vérifier)
- [x] Barre latérale OxideFox redimensionnable

## (Revue 0.6) Vie privée et sécurité

- [x] Tableau de bord des pisteurs bloqués
- [x] Effacement des cookies par site à la fermeture
- [x] DNS chiffré activé par défaut (actuellement désactivé)
- [x] Vérifier les mots de passe compromis (hors ligne)
- [x] Verrouillage du profil par mot de passe principal
- [x] Audit de sécurité du démon (origines, hôtes)
- [x] Journal d'audit des appels RPC sensibles
- [x] Politique CSP stricte sur toutes les pages internes (déjà) : test
- [x] Mises à jour de sécurité Gecko suivies automatiquement
- [x] Mode HTTPS uniquement (déjà) : exceptions gérables
- [x] Vider le presse-papiers des mots de passe après 30 s
- [x] Bac à sable : vérifier que les processus de contenu sont isolés sous Windows
- [x] Signature des sauvegardes pour détecter leur altération
- [ ] Chiffrer les sauvegardes de profil (option)

## (Revue 0.6) HUD et outils développeur

- [x] Aide intégrée pour chaque outil du HUD
- [ ] Le HUD ne doit jamais casser la mise en page d'un site
- [x] Thème du HUD aligné sur le thème du navigateur
- [x] Copier une capture d'élément en Tailwind
- [x] Envoyer une capture directement à un agent IA local
- [x] Panneau DevTools OxideFox documenté
- [x] Coffre de compétences : édition dans le HUD
- [x] Onion skin : glisser pour comparer
- [x] Onion skin : mémoriser la référence par projet
- [ ] Tous les outils accessibles au clavier

## (Revue 0.6) Démon et API

- [x] Persister le coffre du démon sur disque
- [x] Persister le journal d'erreurs entre redémarrages (option)
- [x] Documentation OpenRPC générée automatiquement
- [x] Notifications serveur → client (événements poussés)
- [x] Authentification par jeton pour les clients non navigateur
- [x] Arrêt propre du démon (drain des connexions)
- [x] Redémarrage automatique du démon s'il plante
- [x] Test de charge du démon en CI
- [x] Messages d'erreur RPC homogènes

## (Revue 0.6) CLI

- [ ] Messages du CLI en français sur un système français

## (Revue 0.6) Interface du navigateur (chrome)

- [x] Thème OxideFox complet (onglets, barre d'adresse) cohérent
- [x] Icônes de la barre d'outils personnalisées
- [ ] Menu « OxideFox » avec les outils
- [ ] Masquer les mentions Firefox restantes dans les menus
- [x] Page de plantage (about:tabcrashed) aux couleurs d'OxideFox
- [x] Page d'erreur réseau traduite et claire
- [x] Barre d'adresse : actions rapides (/ commandes)
- [x] Mode compact réel
- [x] Curseur et focus visibles partout
- [x] Tooltips traduits

## (Revue 0.6) Langues et accessibilité

- [ ] Compléter la traduction allemande, espagnole, italienne… des pages OxideFox
- [x] Format de date et nombres localisés
- [x] Tests automatiques d'accessibilité (axe) en CI
- [ ] Navigation clavier testée sur toutes les pages
- [x] Rôles ARIA vérifiés
- [ ] Sous-titres pour les vidéos d'aide

## (Revue 0.6) Profils

- [x] Avatar et couleur par profil visibles dans la barre de titre
- [ ] Protéger un profil par mot de passe
- [x] Exporter un profil complet
- [x] Importer depuis Chrome/Edge (favoris, mots de passe)

## (Revue 0.6) Sauvegardes

- [x] Restaurer seulement les favoris
- [ ] Sauvegarde avant chaque mise à jour (déjà) : test Windows
- [ ] Sauvegarde chiffrée

## (Revue 0.6) Qualité du code

- [ ] Découper `content.mjs` (plus de 450 lignes) en modules par action
- [ ] Découper `launch.rs` (plus de 1000 lignes)
- [ ] Découper `server.rs`
- [ ] Types JSDoc complets vérifiés (tsc --checkJs sans dépendance installée)
- [x] Supprimer le code mort
- [ ] Uniformiser la gestion des erreurs Rust (types d'erreurs)
- [x] Couverture de code mesurée
- [x] Clippy en CI avec zéro avertissement
- [x] Lint JS minimal sans dépendance (règles maison)
- [x] Vérifier l'orthographe de la documentation
- [ ] Centraliser les chaînes traduites
- [ ] Réduire la duplication entre Rust et JS (parité générée)

## (Revue 0.6) Tests et CI

- [x] Test Windows de la création des raccourcis
- [x] Test Windows de l'association navigateur par défaut
- [ ] Test Windows de la mise à jour automatique
- [x] Test multi-profils sous Windows
- [ ] Captures d'écran Windows comparées à une référence
- [ ] Tests de régression visuelle des pages internes
- [x] Test de récupération après plantage
- [ ] Test de la veille des onglets dans le vrai navigateur
- [ ] Test du niveau extrême sur des sites à connexion
- [x] Durée de la CI réduite (cache)
- [x] Publication automatique des mesures de mémoire dans les notes de version
- [ ] Matrice Windows 10 et Windows 11
- [x] Test sur machine sans GPU
- [ ] Test avec antivirus Windows Defender actif

## (Revue 0.6) Documentation

- [x] Guide de migration depuis Chrome/Firefox
- [x] Captures d'écran à jour dans le README
- [ ] Vidéo de démonstration
- [x] Guide de contribution en français

## (Revue 0.6) Site web

- [x] Page de téléchargement qui détecte le système
- [x] Bouton de téléchargement direct de la dernière version
- [x] Mesures de mémoire publiées sur le site
- [x] Comparatif honnête avec les autres navigateurs
- [x] Page d'aide en français
- [x] Page « Nouveautés » par version
- [ ] Optimisation du site (taille, images)
- [ ] Accessibilité du site
- [x] Mode sombre du site
- [x] Statut des builds visible

## (Revue 0.6) Téléchargements

- [x] Panneau des téléchargements aux couleurs d'OxideFox
- [ ] Reprise des téléchargements interrompus visible
- [ ] Trier automatiquement les téléchargements par type
- [x] Limiter les téléchargements simultanés
- [ ] Glisser un téléchargement vers le bureau

## (Revue 0.6) Favoris et historique

- [ ] Import automatique des favoris au premier lancement (proposé)
- [x] Barre de favoris avec dossiers stylés
- [ ] Recherche plein texte dans l'historique
- [x] Favoris : détection des liens morts
- [x] Favoris : doublons détectés
- [x] Historique : limite de durée de conservation réglable
- [x] Favoris intelligents (les plus visités)

## (Revue 0.6) Lecture, PDF et médias

- [x] Traduction des pages (déjà) : langue par défaut réglable

## (Revue 0.6) Extensions

- [x] Avertir des extensions non maintenues
- [x] Désactiver les extensions par profil
- [x] Mettre à jour uBlock Origin automatiquement (AMO)
- [x] Embarquer uBlock dans l'archive pour un premier lancement hors ligne
- [x] Réglage de l'agressivité du bloqueur

## (Revue 0.6) Synchronisation

- [x] Synchronisation des favoris via un fichier (OneDrive, Dropbox)
- [x] Synchronisation chiffrée de bout en bout (serveur auto-hébergeable)
- [x] Envoyer un onglet vers un autre appareil
- [x] Export/import complet du profil entre PC

## (Revue 0.6) Réseau et compatibilité web

- [ ] Tester les 100 sites les plus visités en France en CI (rendu sans erreur)
- [x] User-agent compatible (sites qui refusent Gecko)
- [x] Prise en charge des proxys système
- [ ] HTTP/3 activé et mesuré
- [ ] Préconnexion désactivée en mode économe (fait) : mesurer l'impact sur la vitesse
- [x] Diagnostic réseau dans les Réglages
- [x] Avertir des certificats expirés clairement
- [ ] Compatibilité WebAuthn / clés de sécurité sous Windows

## (Revue 0.6) Entreprise et politiques

- [x] Modèle ADMX pour les politiques Windows
- [x] Journal d'audit pour l'entreprise

## (Revue 0.6) Linux et macOS

- [ ] Paquet .deb et .rpm
- [ ] Flatpak
- [ ] AppImage
- [x] Entrée de menu .desktop créée au premier lancement (à vérifier)
- [ ] Navigateur autonome macOS (moteur inclus) au lieu du lanceur
- [ ] Signature et notarisation macOS
- [x] Icône macOS (.icns)
- [ ] Prise en charge Wayland vérifiée
- [ ] Thème GTK respecté
- [x] Intégration MPRIS sous Linux

## (Revue 0.6) Image de marque

- [ ] Remplacer toutes les icônes Firefox restantes (fenêtres, fichiers)
- [x] Logo OxideFox vectoriel décliné en toutes tailles
- [x] Écran « À propos » sans marque Mozilla mais avec crédit
- [ ] Nom OxideFox dans le Gestionnaire des tâches Windows
- [x] Identifiant d'application Windows (AppUserModelID) distinct de Firefox
- [x] Icône de barre des tâches non regroupée avec Firefox
- [x] Associations de fichiers (.html, .pdf) avec l'icône OxideFox
- [ ] Son de notification propre
- [x] Fond d'écran OxideFox téléchargeable
- [x] Charte graphique documentée

## (Revue 0.6) Robustesse

- [x] Rapport de plantage local (sans envoi) consultable
- [ ] Détecter les DLL injectées connues pour faire planter Gecko
- [ ] Tests de chaos (tuer le démon, le moteur) en CI

## (Revue 0.6) Agents IA

- [x] Permissions explicites avant qu'un agent lise une page
- [x] Journal de ce que les agents ont lu
- [x] Mode « agent » qui ouvre un onglet dédié
- [x] Capture de page en Markdown pour les agents
- [x] Limiter le débit des agents
- [x] Documentation des prompts générés
- [ ] Évaluer la qualité des prompts m01 sur des sites réels

## (Revue 0.6) Communication et suivi

- [x] Formulaire de retour intégré (sans données personnelles)
- [x] Publier les mesures de mémoire à chaque version
- [x] Répondre aux problèmes signalés dans les notes de version
- [ ] Sondage d'usage optionnel et anonyme désactivé par défaut
- [x] Page de statut des services (aucun serveur requis, le dire)

## (Revue 0.6) Vérifications de cette version

- [ ] Relire les messages d'erreur en français
- [x] Vérifier que l'ancien dossier n'interfère pas (doublon de profils)
- [x] Vérifier les sommes SHA256SUMS d'une archive téléchargée sur Windows

## (Revue 0.6) Détails d'ergonomie

- [ ] Glisser une image vers la barre d'adresse pour la rechercher
- [ ] Ouvrir les liens externes dans OxideFox quand il est par défaut (vérifier sous Windows)
- [x] Retour haptique / sonore désactivé par défaut

# Revues précédentes : les 282 points faits


## Démarrage et installation Windows (revue 0.6–0.7)

- [x] Le CLI `oxidefox.exe` écrasait `OxideFox.exe` (noms identiques pour Windows) : renommer en `oxidefox-cli.exe`
- [x] Refuser à l'empaquetage deux noms qui ne diffèrent que par la casse
- [x] Vérifier à l'empaquetage que `OxideFox.exe` est un programme graphique (sous-système PE 2)
- [x] La CI doit lancer `OxideFox.exe` exactement comme un double-clic (sans sous-commande, dossier de données par défaut)
- [x] La release doit aussi tester le double-clic avant publication
- [x] Un double-clic sur le CLI doit démarrer le navigateur au lieu d'afficher l'aide et se fermer
- [x] Garder la fenêtre ouverte quand le CLI échoue après un double-clic
- [x] Détecter le lancement depuis l'intérieur du .zip et l'expliquer clairement
- [x] Traduire en français les erreurs de démarrage les plus courantes dans la boîte de dialogue
- [x] L'aide du CLI doit afficher le vrai nom du programme
- [x] Expliquer le bug et la marche à suivre dans les notes de version
- [x] Installer optionnellement dans `%LOCALAPPDATA%\Programs\OxideFox` (installeur sans droits administrateur)
- [x] Inscrire OxideFox dans « Applications installées » pour une désinstallation propre
- [x] Fournir un désinstalleur qui retire raccourcis, association et données (au choix)
- [x] Ajouter les métadonnées de version (VERSIONINFO) aux .exe : éditeur, description, version
- [x] Intégrer l'icône OxideFox dans `oxidefox-cli.exe` aussi
- [x] Détecter un chemin d'installation trop long (MAX_PATH) et prévenir
- [x] Détecter un dossier de données non inscriptible (`doctor`)
- [x] Détecter OneDrive « fichiers à la demande » sur le dossier du profil
- [x] Gérer un nom d'utilisateur Windows avec accents ou espaces dans tous les chemins
- [x] Ne pas relancer deux fois le moteur sur un double-clic répété (nouvelle fenêtre à la place)
- [x] Proposer « Réparer OxideFox » quand le moteur est incomplet
- [x] Choisir automatiquement des ports libres si 9477/9478 sont pris au premier lancement
- [x] Journaliser la version d'OxideFox, le système, l'architecture et le chemin du programme dans launch.log
- [x] Garder launch.log lisible dans le Bloc-notes (CRLF)
- [x] Proposer « Ouvrir le journal » aussi quand le démarrage réussit mais que le HUD ne se connecte pas
- [x] Fournir une version portable (profil à côté de l'exécutable) via un fichier `portable.txt`
- [x] Gérer le premier lancement hors ligne sans délai (pas d'attente réseau)
- [x] Ne pas créer de raccourci bureau sans le demander

## Mises à jour (revue 0.6–0.7)

- [x] Montrer la progression du téléchargement en pourcentage
- [x] Reprendre un téléchargement interrompu
- [x] Afficher la taille de la mise à jour avant de la télécharger
- [x] Ne pas proposer les pré-versions à qui veut le canal stable
- [x] Canal de mises à jour au choix : stable, préversion
- [x] Vérifier les mises à jour en arrière-plan une fois par jour au plus
- [x] Nettoyer les anciennes sauvegardes de mise à jour `.old-update`
- [x] Gérer un disque plein pendant la mise à jour
- [x] Prévenir si une mise à jour attend que tous les profils soient fermés
- [x] Notes de version lisibles dans le navigateur avant l'installation
- [x] Migrer les anciennes installations qui ont `oxidefox` (Linux) vers `oxidefox-cli`
- [x] Mise à jour automatique silencieuse optionnelle
- [x] Journal des mises à jour consultable dans les Réglages
- [x] Annuler une mise à jour en cours de téléchargement

## Mémoire et performances (revue 0.6–0.7)

- [x] Réglage « Utilisation de la mémoire » (standard, économe, extrême)
- [x] Onglets en veille après inactivité
- [x] Charger le HUD seulement quand il sert
- [x] Banc de mesure mémoire en CI sur de vrais sites
- [x] Mettre en veille les onglets en arrière-plan quand la mémoire système baisse, sans attendre le délai
- [x] Liste d'exceptions pour la veille des onglets (sites jamais mis en veille)
- [x] Indiquer visuellement les onglets en veille
- [x] Ne pas interroger le démon toutes les 15 s quand rien n'est ouvert
- [x] Réduire les journaux écrits sur disque
- [x] Limiter le cache disque à une taille raisonnable (ex. 256 Mo)
- [x] Désactiver la télémétrie restante côté Gecko (déjà en grande partie)
- [x] Désactiver les tâches de fond inutiles (rapports de plantage envoyés, études)
- [x] Fermer les connexions WebSocket inactives du démon
- [x] Limiter le nombre de connexions simultanées au démon
- [x] Bloquer les scripts de minage et de pistage lourds (uBlock déjà)
- [x] Option pour désactiver les animations de l'interface
- [x] Ne pas charger les polices inutiles dans les pages internes
- [x] Mesurer la mémoire par onglet dans une page « Gestionnaire de tâches » OxideFox
- [x] Afficher la mémoire utilisée dans les Réglages
- [x] Réduire la taille du binaire (LTO, opt-level s, strip)

## Page de démarrage (revue 0.6–0.7)

- [x] Horloge et date au format local
- [x] Barre de recherche : historique local des recherches (désactivable)
- [x] Fonds animés désactivables pour économiser la batterie
- [x] Choix de la disposition (grille, liste) des sites épinglés
- [x] Mode sombre/clair automatique selon l'heure
- [x] Citation ou astuce du jour sur OxideFox
- [x] Raccourci vers les téléchargements récents
- [x] Taille des tuiles réglable
- [x] Masquer complètement tout sauf la recherche (mode minimal)
- [x] Afficher l'état du démon de façon discrète
- [x] Page « Nouveautés » ouverte une fois après une mise à jour

## Réglages (revue 0.6–0.7)

- [x] Rechercher aussi dans les descriptions des réglages
- [x] Bouton « Annuler les modifications » avant d'enregistrer
- [x] Indiquer quels réglages demandent un redémarrage
- [x] Appliquer sans redémarrer ce qui le permet (thème, accent)
- [x] Choix du dossier de téléchargement
- [x] Gestion des moteurs de recherche personnalisés multiples
- [x] Exporter les réglages avec un nom de fichier daté
- [x] Réinitialiser un seul réglage
- [x] Afficher la valeur par défaut de chaque réglage
- [x] Mode avancé caché par défaut
- [x] Prévisualisation du thème avant d'enregistrer
- [x] Validation en direct des URL saisies
- [x] Historique des modifications de réglages

## Onglets et fenêtres (revue 0.6–0.7)

- [x] Groupes d'onglets nommés et colorés
- [x] Onglets verticaux repliables
- [x] Aperçu au survol des onglets
- [x] Recherche dans les onglets ouverts
- [x] Fermer les onglets en double (clic droit sur un onglet)
- [x] Rouvrir le dernier onglet fermé visible dans l'interface
- [x] Couper le son d'un onglet en un clic
- [x] Écran partagé (deux onglets côte à côte)
- [x] Restauration fiable après plantage avec choix des onglets
- [x] Limite d'onglets ouverts avec avertissement
- [x] Raccourci pour dupliquer un onglet
- [x] Indicateur d'onglet en veille
- [x] Ne jamais mettre en veille un onglet avec un formulaire rempli
- [x] Fenêtre de navigation privée avec thème distinct
- [x] Raccourci clavier vers le gestionnaire de tâches

## Vie privée et sécurité (revue 0.6–0.7)

- [x] Bloquer les pisteurs tiers par défaut (déjà) et le montrer
- [x] Isolation stricte des cookies (Total Cookie Protection) affichée
- [x] Avertir des sites HTTP non chiffrés
- [x] Désactiver WebRTC qui révèle l'IP locale (option)
- [x] Résistance au pistage par empreinte en mode strict (déjà) avec explication
- [x] Gestion des autorisations caméra/micro centralisée
- [x] Réglage « Notifications des sites » : demander ou bloquer les demandes
- [x] Bloquer les fenêtres surgissantes (déjà Gecko)
- [x] Générateur de mots de passe visible
- [x] Le démon refuse les JSON trop imbriqués (plantage évité)
- [x] Limiter la taille des lignes et des en-têtes reçus par le démon
- [x] Limiter le débit de requêtes du démon par connexion
- [x] Ne jamais exposer le démon hors de la boucle locale (déjà) : test de non-régression
- [x] Revue des permissions de l'extension (<all_urls> justifié)
- [x] Avertir quand le moteur Gecko a plus de 4 semaines
- [x] Protection contre les sites dangereux (Safe Browsing local) : réglage explicite, activé par défaut

## HUD et outils développeur (revue 0.6–0.7)

- [x] Raccourcis du HUD affichés dans une feuille d'aide (touche ? sur la page de démarrage)
- [x] Désactiver le HUD par site
- [x] Exporter un rapport anti-slop en Markdown
- [x] Historique des captures consultable et effaçable
- [x] Mode « présentation » qui masque le HUD
- [x] Pipe d'erreurs : filtrer par niveau
- [x] Pipe d'erreurs : regrouper par source
- [x] Coffre de compétences : export/import
- [x] Barre de commandes : commandes récentes en premier
- [x] Barre de commandes : recherche floue tolérante aux accents
- [x] Radar de ports : noms des frameworks détectés
- [x] Remplissage de formulaires : jeux de données français
- [x] Audit de performance (m07) exportable
- [x] Réseau → code (m08) : générer fetch et curl
- [x] Mode Zen : minuteur Pomodoro

## Démon et API (revue 0.6–0.7)

- [x] Journal d'erreurs partagé avec les agents (traps.push/recent)
- [x] Coffre partagé dans le démon (vault.*)
- [x] Versionner l'API JSON-RPC (champ version)
- [x] Client Python minimal d'exemple
- [x] Client Node minimal d'exemple
- [x] Limite de taille des messages WebSocket
- [x] Ping/pong WebSocket pour détecter les connexions mortes
- [x] Statistiques par méthode dans health.status
- [x] Fuzzing du parseur JSON
- [x] Fuzzing du parseur HTTP/WebSocket
- [x] Codes d'erreur documentés pour chaque méthode

## CLI (revue 0.6–0.7)

- [x] `oxidefox-cli` dans le paquet, aide avec le bon nom
- [x] Complétion de commandes pour PowerShell
- [x] Complétion pour bash/zsh
- [x] `oxidefox-cli doctor --fix` qui répare ce qu'il peut
- [x] `oxidefox-cli logs` pour afficher le journal
- [x] `oxidefox-cli version` : versions du lanceur, du moteur, du HUD et dossiers
- [x] Sortie JSON pour toutes les commandes (`--json`)
- [x] Couleurs dans le terminal (désactivables)
- [x] `oxidefox-cli open <url>` pour ouvrir une page dans l'instance en cours
- [x] `oxidefox-cli profile list` avec tailles
- [x] `oxidefox-cli cache clear`
- [x] `oxidefox-cli memory` : mémoire du navigateur en cours
- [x] Codes de sortie documentés dans l'aide
- [x] Aide par commande (`oxidefox-cli help config`)

## Interface du navigateur (chrome) (revue 0.6–0.7)

- [x] Page « À propos d'OxideFox » avec versions
- [x] Barre d'adresse : suggestions d'onglets ouverts
- [x] Animations réduites si le système le demande
- [x] Contraste élevé respecté
- [x] Police d'interface système

## Langues et accessibilité (revue 0.6–0.7)

- [x] Détecter la langue du système pour les pages OxideFox
- [x] Taille de texte de l'interface réglable
- [x] Mode daltonien pour les couleurs d'état
- [x] Lecture vocale des pages (Gecko natif, à exposer)

## Profils (revue 0.6–0.7)

- [x] Plusieurs profils avec raccourcis
- [x] Changer de profil depuis la page de démarrage
- [x] Dupliquer un profil
- [x] Importer un profil Firefox existant
- [x] Profil invité éphémère
- [x] Supprimer un profil depuis les Réglages

## Sauvegardes (revue 0.6–0.7)

- [x] Choisir la fréquence des sauvegardes
- [x] Choisir le dossier des sauvegardes (disque externe)
- [x] Vérifier l'intégrité d'une sauvegarde
- [x] Exporter les favoris en HTML automatiquement
- [x] Avertir quand la sauvegarde échoue
- [x] Taille totale des sauvegardes affichée
- [x] Nombre de sauvegardes conservées réglable

## Qualité du code (revue 0.6–0.7)

- [x] Tests de propriétés pour le parseur JSON
- [x] Vérifier les liens morts dans la documentation
- [x] Nommer les constantes magiques (ports, délais)

## Tests et CI (revue 0.6–0.7)

- [x] Test du double-clic réel en CI
- [x] Test de démarrage hors ligne
- [x] Test avec un nom d'utilisateur accentué
- [x] Test avec un chemin contenant des espaces
- [x] Test de démarrage avec ports occupés
- [x] Badge CI dans le README

## Documentation (revue 0.6–0.7)

- [x] Guide de démarrage illustré en français
- [x] FAQ : « une fenêtre noire s'ouvre et se ferme »
- [x] FAQ : SmartScreen
- [x] FAQ : où sont mes données
- [x] Documentation des niveaux de mémoire avec chiffres
- [x] Documentation de l'API pour les agents IA
- [x] Exemples d'agents utilisant le démon
- [x] Changelog complet par version
- [x] Politique de sécurité (SECURITY.md)
- [x] Feuille de route publique
- [x] Licence des composants tiers listée

## Téléchargements (revue 0.6–0.7)

- [x] Analyse antivirus Windows après téléchargement (Gecko : à vérifier activé)
- [x] Avertir des fichiers exécutables téléchargés
- [x] Ouvrir le dossier du téléchargement en un clic
- [x] Historique des téléchargements effaçable par période
- [x] Notification système à la fin d'un téléchargement

## Favoris et historique (revue 0.6–0.7)

- [x] Effacer l'historique d'un site en un clic
- [x] Export HTML des favoris depuis les Réglages
- [x] Historique : vue chronologique par jour

## Lecture, PDF et médias (revue 0.6–0.7)

- [x] Mode lecture amélioré (police, largeur)
- [x] Lecteur PDF : annotations et signature (Gecko natif) mises en avant
- [x] Picture-in-Picture (déjà) : raccourci clavier documenté
- [x] Contrôles média globaux (touches multimédia)
- [x] Bloquer la lecture automatique (déjà) : exceptions par site
- [x] Capture d'écran de page entière intégrée
- [x] Lecture à voix haute du mode lecture
- [x] Zoom par site mémorisé
- [x] Mode « focus » qui masque les distractions d'une page

## Extensions (revue 0.6–0.7)

- [x] Catalogue d'extensions recommandées (uBlock, Bitwarden…)
- [x] Mesurer la mémoire de chaque extension
- [x] Installer une extension .xpi par glisser-déposer (Gecko natif) : documenté
- [x] Liste de filtres français (uBlock) activée pour un système français
- [x] Exceptions du bloqueur par site depuis la page

## Synchronisation (revue 0.6–0.7)

- [x] Firefox Sync : compatibilité explicite ou désactivation claire

## Réseau et compatibilité web (revue 0.6–0.7)

- [x] Mode hors ligne explicite
- [x] Gestion des certificats d'entreprise (racines Windows)

## Entreprise et politiques (revue 0.6–0.7)

- [x] Déploiement silencieux (`/S`)
- [x] Verrouillage de réglages par l'administrateur
- [x] Page d'accueil imposée par politique
- [x] Liste blanche/noire de sites par politique
- [x] Désactiver les outils développeur par politique
- [x] Proxy imposé par politique
- [x] Certificats imposés par politique
- [x] Documentation entreprise

## Robustesse (revue 0.6–0.7)

- [x] Écrire config.json de façon atomique (fichier temporaire + renommage)
- [x] Récupérer un config.json corrompu (déjà mis de côté) : notification visible
- [x] Gérer la perte de courant pendant une sauvegarde
- [x] Détecter un profil verrouillé par un processus fantôme et le libérer
- [x] Délai maximal pour chaque étape du démarrage avec message clair
- [x] Redémarrer Gecko automatiquement après un plantage du processus principal
- [x] Mode sans échec accessible par raccourci (Maj au démarrage)
- [x] Surveiller l'espace disque du profil
- [x] Nettoyer les fichiers temporaires au démarrage
- [x] Ne jamais bloquer le démarrage sur le réseau
- [x] Tolérer l'absence du démon (le navigateur fonctionne sans)
- [x] Gérer l'horloge système fausse (certificats)

## Agents IA (revue 0.6–0.7)

- [x] Exemple d'intégration avec un agent de code local
- [x] Serveur MCP (Model Context Protocol) qui expose le démon
- [x] Exporter le coffre de compétences au format SKILL.md multiple

## Communication et suivi (revue 0.6–0.7)

- [x] Indiquer clairement les limites connues
- [x] Numérotation de version cohérente partout (0.6.x)
- [x] Changelog visible depuis le navigateur
- [x] Badge « préversion » dans l'interface tant que non stable
- [x] Remerciements aux projets utilisés (Gecko, uBlock)

## Vérifications de cette version (revue 0.6–0.7)

- [x] Corriger le lancement Windows avant toute autre tâche
- [x] Publier une version corrigée (0.6.1)
- [x] Vérifier les captures d'écran Windows de la CI après le correctif
- [x] Vérifier le journal du double-clic Windows en CI
- [x] Vérifier que les raccourcis existants pointent vers OxideFox.exe
- [x] Vérifier que le menu Démarrer n'a pas de raccourci cassé
- [x] Vérifier la taille de l'archive 0.6.1

## Détails d'ergonomie (revue 0.6–0.7)

- [x] Raccourci Ctrl+Maj+T restauré visible dans le menu
- [x] Clic du milieu sur un lien : nouvel onglet en arrière-plan (Gecko) documenté
- [x] Fermer un onglet par double-clic (option)
- [x] Défilement automatique au clic du milieu sous Windows (Gecko : activer)
- [x] Barre de recherche séparée optionnelle
- [x] Copier l'URL nettoyée des paramètres de pistage
- [x] Afficher les URL complètes (https://) en option
- [x] Clic droit « Rechercher avec » plusieurs moteurs
- [x] Confirmation avant de quitter avec des téléchargements en cours
- [x] Taille de fenêtre mémorisée par profil
- [x] Plein écran sans barres (F11) documenté
- [x] Indicateur de chargement plus visible
- [x] Couleur d'accent appliquée aux cases à cocher des pages internes
- [x] Texte des boutons cohérent (verbe d'action)
- [x] Messages de confirmation non bloquants (toasts)
- [x] Raccourci pour ouvrir les Réglages OxideFox (Ctrl+,)
- [x] Page d'aide accessible par F1

## Trouvé pendant cette revue (revue 0.6–0.7)

- [x] Une erreur d'acceptation de connexion (plus de descripteurs, connexion réinitialisée) arrêtait tout le démon : elle est maintenant ignorée
- [x] Une connexion muette ne bloque plus un thread indéfiniment (10 s pour envoyer sa requête)
- [x] Une ligne sans fin de ligne ne fait plus grossir la mémoire du démon sans limite
- [x] Le bouton « Rétablir » n'est pas proposé pour les ports (propres à chaque profil)
- [x] `doctor` signale un lancement depuis le dossier temporaire d'un .zip
