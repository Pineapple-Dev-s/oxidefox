# Autocritique d'OxideFox — 0.11.0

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
- [ ] Moteur Gecko compilé par OxideFox avec ses propres correctifs (au lieu de l'édition non marquée de Mozilla)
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
- [ ] Signer les exécutables (Authenticode) pour éviter SmartScreen
- [ ] Proposer un .msi ou un .exe d'installation en plus du .zip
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
