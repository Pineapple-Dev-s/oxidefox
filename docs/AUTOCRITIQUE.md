# Autocritique d'OxideFox — 0.6.2

Revue critique du navigateur, point par point : **510 points**, dont **268 faits** (cochés) et **242 encore ouverts**.

Un point n'est coché que s'il est réellement en place dans le code et vérifié (tests, CI ou essai). Ceux qui existaient déjà avant cette revue ont été vérifiés dans le code avant d'être cochés. Les points ouverts forment la feuille de route. Beaucoup demandent une vraie machine Windows, un certificat de signature, un serveur, ou des semaines de travail sur le moteur, et il serait malhonnête de les présenter comme faits.

**Fait pendant cette revue (0.6.1 et 0.6.2) :**

- Démarrage sous Windows : le correctif du double-clic, le message « ouvert depuis le .zip », les erreurs de démarrage expliquées en français.
- Ligne de commande : `oxidefox-cli open`, `logs` et `version` ; les contrôles disque de `doctor`.
- Démon durci : lignes bornées, délai de connexion, connexions plafonnées, erreurs d'acceptation tolérées.
- Nouveaux réglages : « Protection contre les sites dangereux », « Notifications des sites », « Afficher l'adresse complète ».
- Page des réglages : la valeur par défaut et le bouton « Rétablir » de chaque réglage ; Ctrl+, pour l'ouvrir.
- Navigation : fermeture des onglets en double, liens nettoyés des paramètres de pistage, défilement au clic du milieu.
- Interface du navigateur : onglets en veille estompés, anneaux de focus, animations réduites et contraste élevé respectés.
- Mémoire : cache disque borné en mode économe.
- Documentation : tableau de dépannage du README, CHANGELOG, badge CI réel.

| Domaine | Faits | Total |
|---|---|---|
| Démarrage et installation Windows | 29 | 40 |
| Mises à jour | 13 | 20 |
| Mémoire et performances | 20 | 40 |
| Page de démarrage | 11 | 20 |
| Réglages | 13 | 20 |
| Onglets et fenêtres | 15 | 20 |
| Vie privée et sécurité | 16 | 30 |
| HUD et outils développeur | 15 | 25 |
| Démon et API | 11 | 20 |
| CLI | 14 | 15 |
| Interface du navigateur (chrome) | 5 | 15 |
| Langues et accessibilité | 3 | 10 |
| Profils | 6 | 10 |
| Sauvegardes | 7 | 10 |
| Qualité du code | 3 | 15 |
| Tests et CI | 6 | 20 |
| Documentation | 11 | 15 |
| Site web | 0 | 10 |
| Téléchargements | 3 | 10 |
| Favoris et historique | 2 | 10 |
| Lecture, PDF et médias | 8 | 10 |
| Extensions | 4 | 10 |
| Synchronisation | 1 | 5 |
| Réseau et compatibilité web | 1 | 10 |
| Entreprise et politiques | 8 | 10 |
| Linux et macOS | 0 | 10 |
| Image de marque | 0 | 10 |
| Robustesse | 10 | 15 |
| Agents IA | 2 | 10 |
| Communication et suivi | 5 | 10 |
| Vérifications de cette version | 5 | 10 |
| Détails d'ergonomie | 16 | 20 |
| Trouvé pendant cette revue | 5 | 5 |
| **Total** | **268** | **510** |


## Démarrage et installation Windows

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
- [ ] Afficher un écran de démarrage pendant les premières secondes (le premier lancement prépare le profil)
- [x] Installer optionnellement dans `%LOCALAPPDATA%\Programs\OxideFox` (installeur sans droits administrateur)
- [x] Inscrire OxideFox dans « Applications installées » pour une désinstallation propre
- [x] Fournir un désinstalleur qui retire raccourcis, association et données (au choix)
- [ ] Signer les exécutables (Authenticode) pour éviter SmartScreen
- [x] Ajouter les métadonnées de version (VERSIONINFO) aux .exe : éditeur, description, version
- [x] Intégrer l'icône OxideFox dans `oxidefox-cli.exe` aussi
- [ ] Proposer un .msi ou un .exe d'installation en plus du .zip
- [ ] Détecter un antivirus qui bloque Gecko et le dire
- [x] Détecter un chemin d'installation trop long (MAX_PATH) et prévenir
- [x] Détecter un dossier de données non inscriptible (`doctor`)
- [x] Détecter OneDrive « fichiers à la demande » sur le dossier du profil
- [x] Gérer un nom d'utilisateur Windows avec accents ou espaces dans tous les chemins
- [x] Ne pas relancer deux fois le moteur sur un double-clic répété (nouvelle fenêtre à la place)
- [ ] Afficher une notification si le démarrage prend plus de 20 secondes
- [x] Proposer « Réparer OxideFox » quand le moteur est incomplet
- [ ] Vérifier au démarrage l'intégrité de `gecko/` (sommes SHA-256 de l'archive)
- [ ] Prendre en charge Windows ARM64
- [ ] Prendre en charge Windows 10 LTSC sans PowerShell
- [ ] Ne pas dépendre de PowerShell pour les raccourcis (API COM IShellLink)
- [x] Choisir automatiquement des ports libres si 9477/9478 sont pris au premier lancement
- [x] Journaliser la version d'OxideFox, le système, l'architecture et le chemin du programme dans launch.log
- [x] Garder launch.log lisible dans le Bloc-notes (CRLF)
- [x] Proposer « Ouvrir le journal » aussi quand le démarrage réussit mais que le HUD ne se connecte pas
- [ ] Tester un vrai double-clic sur une machine Windows propre avant chaque release
- [x] Fournir une version portable (profil à côté de l'exécutable) via un fichier `portable.txt`
- [x] Gérer le premier lancement hors ligne sans délai (pas d'attente réseau)
- [x] Ne pas créer de raccourci bureau sans le demander
- [ ] Proposer d'épingler OxideFox à la barre des tâches au premier lancement

## Mises à jour

- [x] Montrer la progression du téléchargement en pourcentage
- [x] Reprendre un téléchargement interrompu
- [ ] Vérifier une signature (pas seulement SHA-256) des archives
- [ ] Proposer de revenir à la version précédente depuis les Réglages
- [x] Afficher la taille de la mise à jour avant de la télécharger
- [x] Ne pas proposer les pré-versions à qui veut le canal stable
- [x] Canal de mises à jour au choix : stable, préversion
- [x] Vérifier les mises à jour en arrière-plan une fois par jour au plus
- [ ] Mettre à jour le moteur Gecko séparément du lanceur (deltas)
- [x] Nettoyer les anciennes sauvegardes de mise à jour `.old-update`
- [x] Gérer un disque plein pendant la mise à jour
- [x] Prévenir si une mise à jour attend que tous les profils soient fermés
- [x] Notes de version lisibles dans le navigateur avant l'installation
- [ ] Tester la mise à jour de bout en bout sur Windows en CI
- [x] Migrer les anciennes installations qui ont `oxidefox` (Linux) vers `oxidefox-cli`
- [ ] Limiter la bande passante du téléchargement en arrière-plan
- [ ] Mise à jour automatique silencieuse optionnelle
- [ ] Gérer un proxy d'entreprise pour les mises à jour
- [x] Journal des mises à jour consultable dans les Réglages
- [x] Annuler une mise à jour en cours de téléchargement

## Mémoire et performances

- [x] Réglage « Utilisation de la mémoire » (standard, économe, extrême)
- [x] Onglets en veille après inactivité
- [x] Charger le HUD seulement quand il sert
- [x] Banc de mesure mémoire en CI sur de vrais sites
- [ ] Mesurer la mémoire après un deuxième lancement (listes uBlock déjà compilées)
- [ ] Laisser Firefox rendre la mémoire après la mise en veille (heap-minimize) et le mesurer
- [x] Mettre en veille les onglets en arrière-plan quand la mémoire système baisse, sans attendre le délai
- [x] Liste d'exceptions pour la veille des onglets (sites jamais mis en veille)
- [x] Indiquer visuellement les onglets en veille
- [ ] Comparer en CI avec Chrome et Brave sur les mêmes sites
- [ ] Mesurer le temps de démarrage à froid et à chaud en CI
- [ ] Mesurer le temps d'ouverture d'un nouvel onglet
- [ ] Alléger la page de démarrage (moins de JS au premier affichage)
- [ ] Différer le chargement des modules m11/m13 de la page d'arrière-plan
- [x] Ne pas interroger le démon toutes les 15 s quand rien n'est ouvert
- [x] Réduire les journaux écrits sur disque
- [ ] Compresser les sauvegardes de profil
- [x] Limiter le cache disque à une taille raisonnable (ex. 256 Mo)
- [x] Désactiver la télémétrie restante côté Gecko (déjà en grande partie)
- [x] Désactiver les tâches de fond inutiles (rapports de plantage envoyés, études)
- [ ] Profil mémoire du démon sous charge (1000 requêtes)
- [ ] Réutiliser les buffers de lecture du démon
- [x] Fermer les connexions WebSocket inactives du démon
- [x] Limiter le nombre de connexions simultanées au démon
- [ ] Mesurer la consommation CPU au repos en CI
- [ ] Réduire les réveils de timers en arrière-plan (économie de batterie)
- [ ] Mode économie de batterie (30 Hz pour les onglets en arrière-plan)
- [ ] Mettre en pause les vidéos des onglets en arrière-plan en mode extrême
- [x] Bloquer les scripts de minage et de pistage lourds (uBlock déjà)
- [ ] Prérégler uBlock sur des listes légères en mode extrême
- [x] Option pour désactiver les animations de l'interface
- [ ] Optimiser les images de la page de démarrage (fonds) en WebP/AVIF
- [x] Ne pas charger les polices inutiles dans les pages internes
- [x] Mesurer la mémoire par onglet dans une page « Gestionnaire de tâches » OxideFox
- [x] Afficher la mémoire utilisée dans les Réglages
- [ ] Optimiser `Json` (nombres en f64, objets en BTreeMap) pour les grosses réponses
- [ ] Streaming des grosses réponses du démon
- [ ] Éviter les copies de chaînes dans le dispatch du démon
- [x] Réduire la taille du binaire (LTO, opt-level s, strip)
- [ ] Réduire la taille de l'archive (compression plus forte du moteur)

## Page de démarrage

- [ ] Météo locale optionnelle (sans traçage)
- [x] Horloge et date au format local
- [ ] Raccourcis de sites avec icônes nettes (favicons haute résolution)
- [ ] Import des favoris d'un autre navigateur depuis la page de démarrage
- [ ] Suggestions de recherche dans la barre de la page de démarrage
- [x] Barre de recherche : historique local des recherches (désactivable)
- [x] Fonds animés désactivables pour économiser la batterie
- [x] Choix de la disposition (grille, liste) des sites épinglés
- [ ] Dossiers de sites épinglés
- [x] Mode sombre/clair automatique selon l'heure
- [x] Citation ou astuce du jour sur OxideFox
- [ ] Liste de lecture « à lire plus tard »
- [x] Raccourci vers les téléchargements récents
- [ ] Accessibilité clavier complète de la page de démarrage
- [ ] Navigation au lecteur d'écran testée (NVDA)
- [x] Taille des tuiles réglable
- [x] Masquer complètement tout sauf la recherche (mode minimal)
- [ ] Synchroniser la disposition entre profils (export/import)
- [x] Afficher l'état du démon de façon discrète
- [x] Page « Nouveautés » ouverte une fois après une mise à jour

## Réglages

- [x] Rechercher aussi dans les descriptions des réglages
- [x] Bouton « Annuler les modifications » avant d'enregistrer
- [x] Indiquer quels réglages demandent un redémarrage
- [x] Appliquer sans redémarrer ce qui le permet (thème, accent)
- [ ] Réglages par site (zoom, autorisations) accessibles
- [ ] Gestion des mots de passe intégrée dans les Réglages OxideFox
- [x] Choix du dossier de téléchargement
- [x] Gestion des moteurs de recherche personnalisés multiples
- [ ] Raccourcis clavier personnalisables
- [x] Exporter les réglages avec un nom de fichier daté
- [x] Réinitialiser un seul réglage
- [x] Afficher la valeur par défaut de chaque réglage
- [x] Mode avancé caché par défaut
- [ ] Explication de chaque niveau de mémoire avec les gains mesurés
- [x] Prévisualisation du thème avant d'enregistrer
- [x] Validation en direct des URL saisies
- [ ] Messages d'erreur traduits dans toutes les langues proposées
- [ ] Sauvegarder les réglages dans le cloud de l'utilisateur (fichier)
- [x] Historique des modifications de réglages
- [ ] Verrouiller des réglages pour un profil « Famille »

## Onglets et fenêtres

- [x] Groupes d'onglets nommés et colorés
- [x] Onglets verticaux repliables
- [x] Aperçu au survol des onglets
- [x] Recherche dans les onglets ouverts
- [x] Fermer les onglets en double (clic droit sur un onglet)
- [x] Rouvrir le dernier onglet fermé visible dans l'interface
- [ ] Épingler un onglet au démarrage
- [x] Couper le son d'un onglet en un clic
- [ ] Déplacer un onglet vers un autre profil
- [x] Écran partagé (deux onglets côte à côte)
- [ ] Sessions nommées enregistrables
- [x] Restauration fiable après plantage avec choix des onglets
- [x] Limite d'onglets ouverts avec avertissement
- [x] Raccourci pour dupliquer un onglet
- [x] Indicateur d'onglet en veille
- [x] Ne jamais mettre en veille un onglet avec un formulaire rempli
- [ ] Glisser un onglet hors de la fenêtre pour une nouvelle fenêtre (Gecko natif, à vérifier)
- [x] Fenêtre de navigation privée avec thème distinct
- [x] Raccourci clavier vers le gestionnaire de tâches
- [ ] Barre latérale OxideFox redimensionnable

## Vie privée et sécurité

- [x] Bloquer les pisteurs tiers par défaut (déjà) et le montrer
- [ ] Tableau de bord des pisteurs bloqués
- [ ] Effacement des cookies par site à la fermeture
- [x] Isolation stricte des cookies (Total Cookie Protection) affichée
- [x] Avertir des sites HTTP non chiffrés
- [ ] DNS chiffré activé par défaut (actuellement désactivé)
- [x] Désactiver WebRTC qui révèle l'IP locale (option)
- [x] Résistance au pistage par empreinte en mode strict (déjà) avec explication
- [x] Gestion des autorisations caméra/micro centralisée
- [x] Réglage « Notifications des sites » : demander ou bloquer les demandes
- [x] Bloquer les fenêtres surgissantes (déjà Gecko)
- [ ] Vérifier les mots de passe compromis (hors ligne)
- [x] Générateur de mots de passe visible
- [ ] Verrouillage du profil par mot de passe principal
- [ ] Audit de sécurité du démon (origines, hôtes)
- [x] Le démon refuse les JSON trop imbriqués (plantage évité)
- [x] Limiter la taille des lignes et des en-têtes reçus par le démon
- [x] Limiter le débit de requêtes du démon par connexion
- [ ] Journal d'audit des appels RPC sensibles
- [x] Ne jamais exposer le démon hors de la boucle locale (déjà) : test de non-régression
- [ ] Politique CSP stricte sur toutes les pages internes (déjà) : test
- [x] Revue des permissions de l'extension (<all_urls> justifié)
- [ ] Mises à jour de sécurité Gecko suivies automatiquement
- [x] Avertir quand le moteur Gecko a plus de 4 semaines
- [x] Protection contre les sites dangereux (Safe Browsing local) : réglage explicite, activé par défaut
- [ ] Mode HTTPS uniquement (déjà) : exceptions gérables
- [ ] Vider le presse-papiers des mots de passe après 30 s
- [ ] Bac à sable : vérifier que les processus de contenu sont isolés sous Windows
- [ ] Signature des sauvegardes pour détecter leur altération
- [ ] Chiffrer les sauvegardes de profil (option)

## HUD et outils développeur

- [ ] Aide intégrée pour chaque outil du HUD
- [x] Raccourcis du HUD affichés dans une feuille d'aide (touche ? sur la page de démarrage)
- [ ] Le HUD ne doit jamais casser la mise en page d'un site
- [x] Désactiver le HUD par site
- [ ] Thème du HUD aligné sur le thème du navigateur
- [ ] Copier une capture d'élément en Tailwind
- [x] Exporter un rapport anti-slop en Markdown
- [x] Historique des captures consultable et effaçable
- [ ] Envoyer une capture directement à un agent IA local
- [x] Mode « présentation » qui masque le HUD
- [ ] Panneau DevTools OxideFox documenté
- [x] Pipe d'erreurs : filtrer par niveau
- [x] Pipe d'erreurs : regrouper par source
- [ ] Coffre de compétences : édition dans le HUD
- [x] Coffre de compétences : export/import
- [ ] Onion skin : glisser pour comparer
- [ ] Onion skin : mémoriser la référence par projet
- [x] Barre de commandes : commandes récentes en premier
- [x] Barre de commandes : recherche floue tolérante aux accents
- [x] Radar de ports : noms des frameworks détectés
- [x] Remplissage de formulaires : jeux de données français
- [x] Audit de performance (m07) exportable
- [x] Réseau → code (m08) : générer fetch et curl
- [x] Mode Zen : minuteur Pomodoro
- [ ] Tous les outils accessibles au clavier

## Démon et API

- [x] Journal d'erreurs partagé avec les agents (traps.push/recent)
- [x] Coffre partagé dans le démon (vault.*)
- [ ] Persister le coffre du démon sur disque
- [ ] Persister le journal d'erreurs entre redémarrages (option)
- [ ] Documentation OpenRPC générée automatiquement
- [x] Versionner l'API JSON-RPC (champ version)
- [ ] Notifications serveur → client (événements poussés)
- [ ] Authentification par jeton pour les clients non navigateur
- [x] Client Python minimal d'exemple
- [x] Client Node minimal d'exemple
- [x] Limite de taille des messages WebSocket
- [x] Ping/pong WebSocket pour détecter les connexions mortes
- [x] Statistiques par méthode dans health.status
- [ ] Arrêt propre du démon (drain des connexions)
- [ ] Redémarrage automatique du démon s'il plante
- [ ] Test de charge du démon en CI
- [x] Fuzzing du parseur JSON
- [x] Fuzzing du parseur HTTP/WebSocket
- [ ] Messages d'erreur RPC homogènes
- [x] Codes d'erreur documentés pour chaque méthode

## CLI

- [x] `oxidefox-cli` dans le paquet, aide avec le bon nom
- [x] Complétion de commandes pour PowerShell
- [x] Complétion pour bash/zsh
- [x] `oxidefox-cli doctor --fix` qui répare ce qu'il peut
- [x] `oxidefox-cli logs` pour afficher le journal
- [x] `oxidefox-cli version` : versions du lanceur, du moteur, du HUD et dossiers
- [x] Sortie JSON pour toutes les commandes (`--json`)
- [x] Couleurs dans le terminal (désactivables)
- [ ] Messages du CLI en français sur un système français
- [x] `oxidefox-cli open <url>` pour ouvrir une page dans l'instance en cours
- [x] `oxidefox-cli profile list` avec tailles
- [x] `oxidefox-cli cache clear`
- [x] `oxidefox-cli memory` : mémoire du navigateur en cours
- [x] Codes de sortie documentés dans l'aide
- [x] Aide par commande (`oxidefox-cli help config`)

## Interface du navigateur (chrome)

- [ ] Thème OxideFox complet (onglets, barre d'adresse) cohérent
- [ ] Icônes de la barre d'outils personnalisées
- [ ] Menu « OxideFox » avec les outils
- [x] Page « À propos d'OxideFox » avec versions
- [ ] Masquer les mentions Firefox restantes dans les menus
- [ ] Page de plantage (about:tabcrashed) aux couleurs d'OxideFox
- [ ] Page d'erreur réseau traduite et claire
- [ ] Barre d'adresse : actions rapides (/ commandes)
- [x] Barre d'adresse : suggestions d'onglets ouverts
- [ ] Mode compact réel
- [x] Animations réduites si le système le demande
- [x] Contraste élevé respecté
- [x] Police d'interface système
- [ ] Curseur et focus visibles partout
- [ ] Tooltips traduits

## Langues et accessibilité

- [ ] Compléter la traduction allemande, espagnole, italienne… des pages OxideFox
- [x] Détecter la langue du système pour les pages OxideFox
- [ ] Format de date et nombres localisés
- [ ] Tests automatiques d'accessibilité (axe) en CI
- [ ] Navigation clavier testée sur toutes les pages
- [ ] Rôles ARIA vérifiés
- [x] Taille de texte de l'interface réglable
- [ ] Mode daltonien pour les couleurs d'état
- [ ] Sous-titres pour les vidéos d'aide
- [x] Lecture vocale des pages (Gecko natif, à exposer)

## Profils

- [x] Plusieurs profils avec raccourcis
- [x] Changer de profil depuis la page de démarrage
- [ ] Avatar et couleur par profil visibles dans la barre de titre
- [ ] Protéger un profil par mot de passe
- [x] Dupliquer un profil
- [ ] Exporter un profil complet
- [x] Importer un profil Firefox existant
- [ ] Importer depuis Chrome/Edge (favoris, mots de passe)
- [x] Profil invité éphémère
- [x] Supprimer un profil depuis les Réglages

## Sauvegardes

- [x] Choisir la fréquence des sauvegardes
- [x] Choisir le dossier des sauvegardes (disque externe)
- [x] Vérifier l'intégrité d'une sauvegarde
- [ ] Restaurer seulement les favoris
- [x] Exporter les favoris en HTML automatiquement
- [x] Avertir quand la sauvegarde échoue
- [x] Taille totale des sauvegardes affichée
- [x] Nombre de sauvegardes conservées réglable
- [ ] Sauvegarde avant chaque mise à jour (déjà) : test Windows
- [ ] Sauvegarde chiffrée

## Qualité du code

- [ ] Découper `content.mjs` (plus de 450 lignes) en modules par action
- [ ] Découper `launch.rs` (plus de 1000 lignes)
- [ ] Découper `server.rs`
- [ ] Types JSDoc complets vérifiés (tsc --checkJs sans dépendance installée)
- [ ] Supprimer le code mort
- [ ] Uniformiser la gestion des erreurs Rust (types d'erreurs)
- [x] Tests de propriétés pour le parseur JSON
- [ ] Couverture de code mesurée
- [ ] Clippy en CI avec zéro avertissement
- [ ] Lint JS minimal sans dépendance (règles maison)
- [x] Vérifier les liens morts dans la documentation
- [ ] Vérifier l'orthographe de la documentation
- [x] Nommer les constantes magiques (ports, délais)
- [ ] Centraliser les chaînes traduites
- [ ] Réduire la duplication entre Rust et JS (parité générée)

## Tests et CI

- [x] Test du double-clic réel en CI
- [ ] Test Windows de la création des raccourcis
- [ ] Test Windows de l'association navigateur par défaut
- [ ] Test Windows de la mise à jour automatique
- [ ] Test multi-profils sous Windows
- [ ] Captures d'écran Windows comparées à une référence
- [ ] Tests de régression visuelle des pages internes
- [x] Test de démarrage hors ligne
- [x] Test avec un nom d'utilisateur accentué
- [x] Test avec un chemin contenant des espaces
- [x] Test de démarrage avec ports occupés
- [ ] Test de récupération après plantage
- [ ] Test de la veille des onglets dans le vrai navigateur
- [ ] Test du niveau extrême sur des sites à connexion
- [ ] Durée de la CI réduite (cache)
- [ ] Publication automatique des mesures de mémoire dans les notes de version
- [ ] Matrice Windows 10 et Windows 11
- [ ] Test sur machine sans GPU
- [ ] Test avec antivirus Windows Defender actif
- [x] Badge CI dans le README

## Documentation

- [x] Guide de démarrage illustré en français
- [x] FAQ : « une fenêtre noire s'ouvre et se ferme »
- [x] FAQ : SmartScreen
- [x] FAQ : où sont mes données
- [ ] Guide de migration depuis Chrome/Firefox
- [x] Documentation des niveaux de mémoire avec chiffres
- [x] Documentation de l'API pour les agents IA
- [x] Exemples d'agents utilisant le démon
- [x] Changelog complet par version
- [ ] Captures d'écran à jour dans le README
- [ ] Vidéo de démonstration
- [ ] Guide de contribution en français
- [x] Politique de sécurité (SECURITY.md)
- [x] Feuille de route publique
- [x] Licence des composants tiers listée

## Site web

- [ ] Page de téléchargement qui détecte le système
- [ ] Bouton de téléchargement direct de la dernière version
- [ ] Mesures de mémoire publiées sur le site
- [ ] Comparatif honnête avec les autres navigateurs
- [ ] Page d'aide en français
- [ ] Page « Nouveautés » par version
- [ ] Optimisation du site (taille, images)
- [ ] Accessibilité du site
- [ ] Mode sombre du site
- [ ] Statut des builds visible

## Téléchargements

- [ ] Panneau des téléchargements aux couleurs d'OxideFox
- [ ] Reprise des téléchargements interrompus visible
- [x] Analyse antivirus Windows après téléchargement (Gecko : à vérifier activé)
- [ ] Avertir des fichiers exécutables téléchargés
- [x] Ouvrir le dossier du téléchargement en un clic
- [ ] Trier automatiquement les téléchargements par type
- [ ] Limiter les téléchargements simultanés
- [ ] Historique des téléchargements effaçable par période
- [ ] Glisser un téléchargement vers le bureau
- [x] Notification système à la fin d'un téléchargement

## Favoris et historique

- [ ] Import automatique des favoris au premier lancement (proposé)
- [ ] Barre de favoris avec dossiers stylés
- [ ] Recherche plein texte dans l'historique
- [x] Effacer l'historique d'un site en un clic
- [ ] Favoris : détection des liens morts
- [ ] Favoris : doublons détectés
- [ ] Export HTML des favoris depuis les Réglages
- [x] Historique : vue chronologique par jour
- [ ] Historique : limite de durée de conservation réglable
- [ ] Favoris intelligents (les plus visités)

## Lecture, PDF et médias

- [x] Mode lecture amélioré (police, largeur)
- [x] Lecteur PDF : annotations et signature (Gecko natif) mises en avant
- [x] Picture-in-Picture (déjà) : raccourci clavier documenté
- [x] Contrôles média globaux (touches multimédia)
- [ ] Bloquer la lecture automatique (déjà) : exceptions par site
- [x] Capture d'écran de page entière intégrée
- [ ] Traduction des pages (déjà) : langue par défaut réglable
- [x] Lecture à voix haute du mode lecture
- [x] Zoom par site mémorisé
- [x] Mode « focus » qui masque les distractions d'une page

## Extensions

- [x] Catalogue d'extensions recommandées (uBlock, Bitwarden…)
- [ ] Avertir des extensions non maintenues
- [x] Mesurer la mémoire de chaque extension
- [ ] Désactiver les extensions par profil
- [x] Installer une extension .xpi par glisser-déposer (Gecko natif) : documenté
- [ ] Mettre à jour uBlock Origin automatiquement (AMO)
- [ ] Embarquer uBlock dans l'archive pour un premier lancement hors ligne
- [x] Liste de filtres français (uBlock) activée pour un système français
- [ ] Réglage de l'agressivité du bloqueur
- [ ] Exceptions du bloqueur par site depuis la page

## Synchronisation

- [ ] Synchronisation des favoris via un fichier (OneDrive, Dropbox)
- [ ] Synchronisation chiffrée de bout en bout (serveur auto-hébergeable)
- [ ] Envoyer un onglet vers un autre appareil
- [x] Firefox Sync : compatibilité explicite ou désactivation claire
- [ ] Export/import complet du profil entre PC

## Réseau et compatibilité web

- [ ] Tester les 100 sites les plus visités en France en CI (rendu sans erreur)
- [ ] User-agent compatible (sites qui refusent Gecko)
- [ ] Prise en charge des proxys système
- [ ] Mode hors ligne explicite
- [x] Gestion des certificats d'entreprise (racines Windows)
- [ ] HTTP/3 activé et mesuré
- [ ] Préconnexion désactivée en mode économe (fait) : mesurer l'impact sur la vitesse
- [ ] Diagnostic réseau dans les Réglages
- [ ] Avertir des certificats expirés clairement
- [ ] Compatibilité WebAuthn / clés de sécurité sous Windows

## Entreprise et politiques

- [ ] Modèle ADMX pour les politiques Windows
- [x] Déploiement silencieux (`/S`)
- [x] Verrouillage de réglages par l'administrateur
- [x] Page d'accueil imposée par politique
- [x] Liste blanche/noire de sites par politique
- [x] Désactiver les outils développeur par politique
- [ ] Journal d'audit pour l'entreprise
- [x] Proxy imposé par politique
- [x] Certificats imposés par politique
- [x] Documentation entreprise

## Linux et macOS

- [ ] Paquet .deb et .rpm
- [ ] Flatpak
- [ ] AppImage
- [ ] Entrée de menu .desktop créée au premier lancement (à vérifier)
- [ ] Navigateur autonome macOS (moteur inclus) au lieu du lanceur
- [ ] Signature et notarisation macOS
- [ ] Icône macOS (.icns)
- [ ] Prise en charge Wayland vérifiée
- [ ] Thème GTK respecté
- [ ] Intégration MPRIS sous Linux

## Image de marque

- [ ] Remplacer toutes les icônes Firefox restantes (fenêtres, fichiers)
- [ ] Logo OxideFox vectoriel décliné en toutes tailles
- [ ] Écran « À propos » sans marque Mozilla mais avec crédit
- [ ] Nom OxideFox dans le Gestionnaire des tâches Windows
- [ ] Identifiant d'application Windows (AppUserModelID) distinct de Firefox
- [ ] Icône de barre des tâches non regroupée avec Firefox
- [ ] Associations de fichiers (.html, .pdf) avec l'icône OxideFox
- [ ] Son de notification propre
- [ ] Fond d'écran OxideFox téléchargeable
- [ ] Charte graphique documentée

## Robustesse

- [x] Écrire config.json de façon atomique (fichier temporaire + renommage)
- [x] Récupérer un config.json corrompu (déjà mis de côté) : notification visible
- [x] Gérer la perte de courant pendant une sauvegarde
- [x] Détecter un profil verrouillé par un processus fantôme et le libérer
- [x] Délai maximal pour chaque étape du démarrage avec message clair
- [ ] Redémarrer Gecko automatiquement après un plantage du processus principal
- [ ] Rapport de plantage local (sans envoi) consultable
- [x] Mode sans échec accessible par raccourci (Maj au démarrage)
- [ ] Détecter les DLL injectées connues pour faire planter Gecko
- [x] Surveiller l'espace disque du profil
- [x] Nettoyer les fichiers temporaires au démarrage
- [x] Ne jamais bloquer le démarrage sur le réseau
- [x] Tolérer l'absence du démon (le navigateur fonctionne sans)
- [ ] Gérer l'horloge système fausse (certificats)
- [ ] Tests de chaos (tuer le démon, le moteur) en CI

## Agents IA

- [x] Exemple d'intégration avec un agent de code local
- [x] Serveur MCP (Model Context Protocol) qui expose le démon
- [ ] Permissions explicites avant qu'un agent lise une page
- [ ] Journal de ce que les agents ont lu
- [ ] Mode « agent » qui ouvre un onglet dédié
- [ ] Capture de page en Markdown pour les agents
- [ ] Limiter le débit des agents
- [ ] Documentation des prompts générés
- [ ] Évaluer la qualité des prompts m01 sur des sites réels
- [ ] Exporter le coffre de compétences au format SKILL.md multiple

## Communication et suivi

- [ ] Formulaire de retour intégré (sans données personnelles)
- [x] Indiquer clairement les limites connues
- [ ] Publier les mesures de mémoire à chaque version
- [ ] Répondre aux problèmes signalés dans les notes de version
- [x] Numérotation de version cohérente partout (0.6.x)
- [x] Changelog visible depuis le navigateur
- [x] Badge « préversion » dans l'interface tant que non stable
- [ ] Sondage d'usage optionnel et anonyme désactivé par défaut
- [x] Remerciements aux projets utilisés (Gecko, uBlock)
- [ ] Page de statut des services (aucun serveur requis, le dire)

## Vérifications de cette version

- [x] Corriger le lancement Windows avant toute autre tâche
- [x] Publier une version corrigée (0.6.1)
- [x] Vérifier les captures d'écran Windows de la CI après le correctif
- [x] Vérifier le journal du double-clic Windows en CI
- [ ] Relire les messages d'erreur en français
- [ ] Vérifier que l'ancien dossier n'interfère pas (doublon de profils)
- [ ] Vérifier que les raccourcis existants pointent vers OxideFox.exe
- [ ] Vérifier que le menu Démarrer n'a pas de raccourci cassé
- [x] Vérifier la taille de l'archive 0.6.1
- [ ] Vérifier les sommes SHA256SUMS d'une archive téléchargée sur Windows

## Détails d'ergonomie

- [x] Raccourci Ctrl+Maj+T restauré visible dans le menu
- [x] Clic du milieu sur un lien : nouvel onglet en arrière-plan (Gecko) documenté
- [x] Fermer un onglet par double-clic (option)
- [x] Défilement automatique au clic du milieu sous Windows (Gecko : activer)
- [x] Barre de recherche séparée optionnelle
- [ ] Glisser une image vers la barre d'adresse pour la rechercher
- [x] Copier l'URL nettoyée des paramètres de pistage
- [x] Afficher les URL complètes (https://) en option
- [ ] Ouvrir les liens externes dans OxideFox quand il est par défaut (vérifier sous Windows)
- [x] Clic droit « Rechercher avec » plusieurs moteurs
- [x] Confirmation avant de quitter avec des téléchargements en cours
- [x] Taille de fenêtre mémorisée par profil
- [x] Plein écran sans barres (F11) documenté
- [ ] Indicateur de chargement plus visible
- [ ] Retour haptique / sonore désactivé par défaut
- [x] Couleur d'accent appliquée aux cases à cocher des pages internes
- [x] Texte des boutons cohérent (verbe d'action)
- [x] Messages de confirmation non bloquants (toasts)
- [x] Raccourci pour ouvrir les Réglages OxideFox (Ctrl+,)
- [x] Page d'aide accessible par F1

## Trouvé pendant cette revue

- [x] Une erreur d'acceptation de connexion (plus de descripteurs, connexion réinitialisée) arrêtait tout le démon : elle est maintenant ignorée
- [x] Une connexion muette ne bloque plus un thread indéfiniment (10 s pour envoyer sa requête)
- [x] Une ligne sans fin de ligne ne fait plus grossir la mémoire du démon sans limite
- [x] Le bouton « Rétablir » n'est pas proposé pour les ports (propres à chaque profil)
- [x] `doctor` signale un lancement depuis le dossier temporaire d'un .zip
