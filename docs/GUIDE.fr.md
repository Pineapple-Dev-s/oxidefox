# Guide de démarrage d'OxideFox

> **Windows 10 et 11 seulement pour l'instant.** Linux et macOS sont en
> pause depuis décembre 2026 : la 0.13.0-preview.1 est la dernière version
> pour eux, sans mises à jour ni correctifs du moteur
> ([PLATFORMS.md](PLATFORMS.md)). Ce qui suit les cite encore pour mémoire.

OxideFox est un navigateur complet pour Windows : le moteur Gecko
de Firefox est inclus, rien d'autre à installer, pas besoin de droits
administrateur. Ce guide va de l'installation aux réglages utiles.

Vous préférez écouter ? La [visite audio](VISITE-AUDIO.fr.md) présente
l'essentiel en cinq chapitres (4 min 30).

## 1. Installer

**Le plus simple : l'installateur.** Téléchargez
`OxideFox-…-windows-x64-setup.exe` sur la
[page des versions](https://github.com/Pineapple-Dev-s/oxidefox/releases)
et lancez-le : il installe OxideFox pour vous seul, dans
`%LOCALAPPDATA%\Programs\OxideFox`, sans droits administrateur, avec un
raccourci dans le menu Démarrer. SmartScreen peut avertir la première fois
(voir l'étape 3 ci-dessous). Il se désinstalle depuis *Paramètres >
Applications*.

**Sans installer (archive .zip) :**

1. Téléchargez `OxideFox-…-windows-x64.zip` sur la
   [page des versions](https://github.com/Pineapple-Dev-s/oxidefox/releases).
   *Facultatif, vérifier le fichier :* dans PowerShell,
   `Get-FileHash .\OxideFox-…-windows-x64.zip` doit afficher la même
   empreinte que la ligne de ce fichier dans `SHA256SUMS.txt` (même page).
2. **Extrayez tout** le fichier : clic droit sur le .zip > *Extraire tout…*,
   par exemple dans `Documents\OxideFox`. Lancer depuis l'intérieur du .zip
   ne fonctionne pas : OxideFox le détecte et l'explique.
3. Double-cliquez sur **`OxideFox.exe`**. Au premier lancement, Windows
   SmartScreen peut afficher « Windows a protégé votre ordinateur » (les
   exécutables ne sont pas encore signés) : *Informations
   complémentaires* > *Exécuter quand même*. Vérifier le téléchargement
   avant : voir [SIGNING.md](SIGNING.md).

**Version portable** (clé USB) : créez un fichier vide `portable.txt` à côté
d'`OxideFox.exe` ; profil, réglages, sauvegardes et journaux iront dans un
dossier `data` à côté, et rien dans votre dossier utilisateur.

**Installer pour de bon (facultatif) :** dans un terminal ouvert dans le
dossier extrait, `oxidefox-cli install` copie OxideFox dans
`%LOCALAPPDATA%\Programs\OxideFox` (aucun droit administrateur), crée le
raccourci du menu Démarrer et l'inscrit dans *Paramètres > Applications >
Applications installées*. Le bouton *Désinstaller* de Windows (ou
`oxidefox-cli uninstall`) retire raccourcis, association de navigateur par
défaut et programme, et vous demande s'il faut aussi effacer vos profils.

**Avec un gestionnaire de paquets** (les fichiers sont dans
[`packaging/`](../packaging)) :

```powershell
scoop install https://raw.githubusercontent.com/Pineapple-Dev-s/oxidefox/main/packaging/scoop/oxidefox.json
winget install --manifest packaging\winget     # depuis une copie du dépôt, en attendant winget-pkgs
choco pack packaging\choco\oxidefox.nuspec; choco install oxidefox --source .
```

Sous Linux (en pause, figé à la 0.13), `packaging/aur/PKGBUILD` et
`packaging/flatpak/` construisaient un paquet à partir de l'archive
publiée ; la CI ne les construit plus.

Mettez ensuite à jour par le gestionnaire (`scoop update oxidefox`…) ; vos
profils restent dans `%LOCALAPPDATA%\OxideFox` (`~/.local/share/oxidefox`
sous Linux).

La page d'accueil vous fait choisir le thème, la couleur d'accent, le moteur
de recherche, et propose de faire d'OxideFox le navigateur par défaut et de
l'ajouter au menu Démarrer.

## 2. Récupérer vos données

- **Depuis Chrome, Edge, Brave ou Opera :** menu ≡ > *Favoris* > *Gérer les
  favoris* > *Importation et sauvegarde* > *Importer des données d'un autre
  navigateur*.
- **Depuis Firefox :** fermez Firefox et OxideFox, ouvrez un terminal dans le
  dossier d'OxideFox et lancez :

  ```
  oxidefox-cli import-firefox --list
  oxidefox-cli import-firefox
  ```

  Favoris, historique, mots de passe (avec leur clé), cookies, formulaires,
  autorisations et zoom par site sont copiés ; votre profil OxideFox actuel
  est sauvegardé avant. `--from <dossier>` choisit un autre profil (Firefox
  l'affiche dans `about:profiles`).

## 3. Les gestes de base

| Action | Raccourci |
|---|---|
| Aide intégrée | F1 |
| Réglages OxideFox | Ctrl+, |
| Nouvel onglet, fermer, rouvrir le dernier fermé | Ctrl+T, Ctrl+W, Ctrl+Maj+T |
| Fenêtre privée (teintée de violet) | Ctrl+Maj+P |
| Dupliquer l'onglet · couper son son | Alt+Maj+D · Ctrl+M |
| Chercher parmi les onglets ouverts | `%` puis les mots, dans la barre d'adresse |
| Gestionnaire de tâches (mémoire par onglet) | Maj+Échap |
| Capture d'écran (page entière possible) | Ctrl+Maj+S |
| Mode lecture (avec lecture à voix haute) | F9 |
| Vidéo en petite fenêtre | Ctrl+Maj+] |
| Plein écran | F11 |
| Zoom (mémorisé par site) | Ctrl + / Ctrl − / Ctrl 0 |

Clic droit sur un onglet : groupes d'onglets nommés et colorés, dupliquer,
épingler, couper le son, « fermer les onglets en double ». Survolez un
onglet pour son aperçu ; tapez `%` dans la barre d'adresse pour chercher
parmi les onglets ouverts.

Tous ces raccourcis OxideFox se changent dans *Réglages > Système >
Raccourcis clavier*.

**L'onglet « OxideFox » des DevTools** (F12, puis l'onglet *OxideFox*) :

- *Network to code* (m08) : la liste des requêtes de la page ; cliquez-en
  une pour obtenir ses types TypeScript (`types.ts`), un schéma Zod avec son
  client (`schema.ts`), un faux serveur Rust (`mock.rs`) et la commande qui
  la rejoue (`curl` ou `fetch`), jetons et clés masqués. Le filtre cherche
  dans les adresses.
- *Console error pipe* (m03) : *Attach to page* capte les erreurs, les rejets
  de promesses et les réponses 5xx de l'onglet, groupés par source ; *Copy
  feed for an AI* copie le tout, prêt à coller dans un assistant.
- *Daemon console* : envoie une méthode JSON-RPC au démon local (par
  exemple `health.status`, ou `capability.execute` avec `{"id":"m12"}`) et
  affiche la réponse ; la pastille en haut dit si le démon répond.

## 4. Les réglages qui comptent

Ouvrez les Réglages (Ctrl+,). Chaque réglage indique sa valeur par défaut
et un bouton « Rétablir ».

- **Mémoire et performances :** *Économe* (recommandé) retire ce qui consomme
  sans servir ; *Ultra-léger* pour les petites machines. Par défaut, aucun onglet
  n'est jamais déchargé ; si vous activez la mise en veille, ajoutez vos
  sites à garder chargés (messagerie, musique) dans *Sites jamais mis en
  veille*.
- **Vie privée :** protection *Stricte* par défaut (les connexions Google
  restent possibles), *Équilibrée* ou *Paranoïaque* ; Global Privacy Control
  toujours envoyé, mode HTTPS uniquement, DNS chiffré Quad9 (bloque les
  domaines malveillants connus), effacement à la fermeture, uBlock Origin
  avec les listes *Maximum*. Si un site casse, rien n'est débloqué en
  silence : coupez vous-même son bouclier (icône à gauche de l'adresse).
  Un mot de passe copié depuis le gestionnaire (about:logins) quitte le
  presse-papiers 30 secondes plus tard, sauf si vous avez copié autre chose
  entre-temps (délai : `oxidefox.clipboard.clear_secs` dans about:config,
  `0` pour désactiver).
  Votre banque s'ouvre dans un conteneur « Banque » (onglet souligné de
  vert) : ses cookies ne voient aucun autre site. Cela vaut pour une banque
  que vous ouvrez vous-même (adresse, favori, résultat de recherche), jamais
  au milieu d'un paiement (3-D Secure). *Réglages > Banques et messageries
  à part* : *Non*, *Banques* (par défaut) ou *Banques et messageries*.
- **Recherche :** tapez un raccourci `@` puis votre recherche dans la barre
  d'adresse : `@gh` (GitHub), `@ghi` (tickets GitHub), `@grep` (code),
  `@mdn`, `@so`, `@crates`, `@std`, `@npm`, `@pypi`, `@py`, `@go`,
  `@docker`, `@learn`, `@winget`, `@scoop`, `@choco`, `@caniuse`, `@rfc`,
  `@osv` et `@cve` (failles), `@hf` (Hugging Face), `@arxiv`, `@hn`,
  `@reddit`, `@wb` (archives), `@marg` (petit web), `@mojeek`, `@onion`…
  la liste complète est dans l'aide (F1 > *Recherche partout*). La page de
  démarrage comprend aussi les `!` : `!w Guadeloupe`, `rust traits !gh`. Les liens `.onion` s'ouvrent dans le Tor Browser officiel,
  à installer à part (`winget install --id TorProject.TorBrowser`) ;
  `oxidefox-cli tor --status` vérifie qu'il est trouvé.
- **Onglets et outils :** dossier des téléchargements, fermeture par
  double-clic, barre de recherche séparée, Ctrl+Tab par ordre d'usage.
- **Apparence :** taille du texte des pages et de l'interface (utile sur un
  écran 4K ou pour mieux lire), onglets verticaux, barre de favoris.
- **Sauvegardes :** fréquence (tous les 7 jours par défaut) et nombre de
  copies gardées. Chaque sauvegarde porte une empreinte SHA-256 vérifiée
  avant toute restauration. Pour changer de PC : `oxidefox-cli backup export
  latest` crée un seul fichier compressé (`.tar.gz`, réglages compris) ; sur
  l'autre PC, `oxidefox-cli backup import <fichier>` le vérifie et l'ajoute
  aux sauvegardes, puis `oxidefox-cli backup restore <nom>` (OxideFox fermé).
  Pour tout emporter (extensions, données des sites) : `backup export --full`,
  puis `backup import` du fichier sur l'autre PC ; l'ancien profil y est
  gardé de côté.

Les réglages s'exportent et s'importent (boutons en bas de la page) pour
les reporter sur un autre PC.

Pour tout régler d'un coup : `oxidefox-cli config preset daily` (usage
quotidien), `dev` ou `paranoid` ; vos anciens réglages restent dans
`config.before-preset.json`. `oxidefox-cli config diff` montre ce qui
diffère des réglages par défaut. Baisser une protection n'est jamais
silencieux : la page des réglages le signale et demande confirmation.

**Après une mise à jour**, vos réglages ne changent jamais tout seuls, même
quand une version renforce les défauts. Pour adopter les nouveaux défauts :
`oxidefox-cli config diff` liste ce qui diffère (les protections plus
faibles sont marquées), puis `oxidefox-cli config preset daily` ou le bouton
*Réinitialiser* d'un réglage dans la page des réglages.

**Mémoire avec 20 onglets, sans jamais en décharger :** gardez le niveau
*Économe* (ou *Ultra-léger* si vous n'utilisez pas de lecteur d'écran) ; fermez
les onglets que vous n'utilisez plus plutôt que de les laisser dormir ;
Maj+Échap montre ce qui consomme le plus (souvent une vidéo, une carte ou
un outil web lourd) ; `oxidefox-cli memory --watch` mesure toutes les
2 secondes. Un onglet ne se décharge que si vous activez vous-même la mise
en veille (*Réglages > Mémoire*). Moins d'1 Go pour 20 onglets variés est
un objectif, pas une promesse : cela dépend surtout des sites.

## 5. Plusieurs profils

*Réglages > Système > Profils OxideFox* : créez « Travail », « Perso »… Chaque profil a
ses favoris, mots de passe, cookies et réglages, et son raccourci
« OxideFox (Travail) » dans le menu Démarrer. Le bouton *Retirer* enlève un
profil (pas le principal ni celui ouvert) : ses raccourcis disparaissent et
ses données sont mises de côté dans `removed-profiles\` jusqu'à ce que vous
supprimiez ce dossier.

**Un profil Google au quotidien et un profil dev séparés, pas à pas :**

1. Le profil principal reste celui du quotidien : connectez-vous à Google,
   gardez la protection *Stricte* (`oxidefox-cli config preset daily`).
2. Créez le profil dev : `oxidefox-cli users new Dev --preset dev` (ou
   *Réglages > Système > Profils*). Il a son raccourci « OxideFox (Dev) ».
3. Le préréglage *dev* lui donne un accent turquoise, pour ne jamais les
   confondre (à changer dans *Réglages > Apparence*).
4. Les cookies, connexions, extensions et l'historique de l'un ne sont
   jamais vus par l'autre ; vos comptes de test et serveurs locaux vivent
   dans *Dev*.
5. Pour oublier tous les sites à la fermeture sauf Google : *Effacer à la
   fermeture* = *Cookies et données de sites*, et *Rester connecté à* =
   `google.com, accounts.google.com, youtube.com`
   (`oxidefox-cli config set keep_cookies "google.com, accounts.google.com, youtube.com"`).

**Google demande une vérification** (« Ce navigateur n'est peut-être pas
sécurisé », captcha répété) : c'est presque toujours le niveau
*Paranoïaque* (empreinte uniformisée) ou un VPN / Tor dont l'adresse est
partagée. Gardez *Stricte* dans le profil Google, essayez sans VPN le temps
de la connexion, et ne baissez jamais la protection sans que la page des
réglages vous le demande.

## Windows : komorebi, yasb, certificats de développement

- **komorebi** : la fenêtre Picture-in-Picture et les boîtes de dialogue
  doivent flotter. Dans `komorebi.json` :

  ```json
  "floating_applications": [
    { "kind": "Title", "id": "Picture-in-Picture", "matching_strategy": "Equals" },
    { "kind": "Title", "id": "Incrustation vidéo", "matching_strategy": "Equals" },
    { "kind": "Class", "id": "MozillaDialogClass", "matching_strategy": "Equals" }
  ]
  ```

- **yasb** : la mémoire d'OxideFox dans la barre (`config.yaml`) :

  ```yaml
  oxidefox_memory:
    type: "yasb.custom.CustomWidget"
    options:
      label: "OxideFox {data[mb]} Mo"
      label_alt: "{data[processes]} processus"
      class_name: "oxidefox-memory"
      exec_options:
        run_cmd: "oxidefox-cli memory --json"
        run_interval: 10000
        return_format: "json"
  ```

- **Certificats de développement (mkcert)** : `mkcert -install` ajoute son
  autorité au magasin de Windows ; sous Windows, Gecko lit ce magasin par
  défaut (`security.enterprise_roots.enabled`), donc
  `https://monapp.localhost` est accepté sans réglage. Si ce n'est pas le
  cas : `oxidefox-cli config set prefs '{"security.enterprise_roots.enabled": true}'`. `oxidefox-cli doctor` signale aussi si Docker
  est joignable.
- **Docker et Git d'un coup d'œil** : `oxidefox-cli dev` (ou
  `oxidefox-cli dev C:\Projets\app`) liste les serveurs locaux qui
  répondent (3000, 5173, 8080…), les conteneurs Docker en cours avec leurs
  ports publiés et l'état Git du dossier (branche, commits en avance ou en
  retard, fichiers modifiés). Dans le navigateur, le panneau *Workspaces* de
  la barre latérale montre les conteneurs et lit l'état Git d'un dossier ;
  les ports publiés par Docker rejoignent le radar des serveurs. Alt+K →
  *Docker Containers* donne le résumé. Tout est en lecture seule, et Docker
  ou Git absent donne un message, jamais un blocage (3 secondes au plus).
- **Bibliothèque** (barre latérale, ou Alt+K → *Open Library*) : liste
  « à lire plus tard » (Alt+K → *Read Later* ajoute l'onglet et garde une
  copie hors ligne du texte, ouverte par *Offline* sans réseau), sessions
  nommées (enregistrer la fenêtre, la rouvrir plus tard, ou *Open at
  start* pour la rouvrir à chaque démarrage avec ses onglets épinglés), favoris en double
  et favoris morts (*Check links*, seulement quand vous appuyez), et
  extensions sans mise à jour depuis plus d'un an ou installées hors
  addons.mozilla.org, avec un bouton pour les couper dans ce profil.
- **Retrouver un onglet ou une page** : Alt+K puis `#` suivi de quelques
  mots (`#facture edf`) cherche dans les onglets ouverts, les marque-pages
  et l'historique, sans rien envoyer en ligne ; Entrée bascule sur l'onglet
  ou ouvre la page.

## 6. Agents IA

- Un agent ne lit une page qu'après votre accord (Alt+K > *Agent Tab
  Pilot*), pour une durée et un nombre d'actions limités.
- Il ne voit jamais la valeur des mots de passe ni les clés d'API affichées
  dans la page : elles deviennent `[redacted]`.
- Taper dans un champ secret, envoyer, payer, supprimer, publier, se
  déconnecter, ou agir sur une page qui contient peut-être des instructions
  cachées pour les IA (« injection de prompt ») : l'agent attend toujours
  votre confirmation.
- **Assistant IA** (barre latérale, Alt+Maj+H) : choisissez un fournisseur
  compatible OpenAI (OpenRouter, OpenAI, Mistral, Groq, Gemini, DeepSeek, ou
  Ollama sur ce PC), un modèle, puis collez votre clé API : elle est chiffrée
  sur ce PC (DPAPI de Windows) et n'est jamais rendue à une page ni à une
  extension. Avant le premier envoi, OxideFox demande l'autorisation
  d'utiliser la clé pour 60 minutes (*Révoquer l'autorisation* l'arrête).
  *Résumer la page*, *Expliquer la sélection* ou une question libre ; une page
  qui contient des instructions pour une IA est signalée avant l'envoi, et les
  mots qui ressemblent à une clé sont masqués. En terminal :
  `oxidefox-cli ai key` (clé lue au clavier), `oxidefox-cli ai ask …`.
- **Agents sur de vrais onglets** (Claude Code, Codex…) : un agent peut
  demander `browser.agent.act` (par exemple
  `oxidefox-cli call browser.agent.act '{"agent":"claude","open":"https://…"}'`).
  La page s'ouvre dans un onglet en arrière-plan ; à la première action,
  OxideFox affiche dans la page la demande d'autorisation, puis une
  confirmation pour tout clic qui supprime, paie ou publie, toute saisie dans
  un champ secret et tout ce qui touche une page suspecte d'injection. Seul
  OxideFox peut répondre à ces questions, jamais l'agent. Après trois refus
  de suite, l'agent est bloqué : une notification le signale et la section
  *Agents* du panneau latéral permet de l'autoriser à nouveau. Tout est
  noté dans le journal des agents (le site seulement).
- Pour donner une page à une IA vous-même : Alt+K > *Copy Page as
  Markdown* copie le contenu principal (titres, listes, liens, code,
  tableaux) sans le texte masqué, les menus ni les formulaires, et masque
  les jetons dans les adresses.
- Le journal des agents (*Réglages > Journal des agents IA*, ou
  `oxidefox-cli agent-log`) liste ce qu'ils ont fait, sur ce PC seulement ;
  le texte tapé n'y est jamais écrit, seulement sa longueur.
  `oxidefox-cli agent-log --clear` l'efface.
- **Permissions par site** (*Réglages > Agents IA*, ou
  `oxidefox-cli config set agent_permissions '{"*.banque.fr": "deny", "github.com": "confirm_all", "*.google.com": "read"}'`) :
  `deny` interdit tout accès, `read` permet seulement la lecture,
  `confirm_all` (par défaut) vous demande chaque action sauf la lecture,
  `ask` demande seulement pour les secrets, les actions irréversibles et les
  injections suspectes. Le motif le plus précis l'emporte, puis le plus
  strict. Un agent ne peut pas remplacer ces règles : le lanceur les impose
  à chaque appel. Une banque ou une page de paiement est toujours refusée,
  quelles que soient les règles.
- **Seulement les sites que vous autorisez** : dans la section *Agents* du
  panneau latéral, l'interrupteur « Seulement sur les sites que j'autorise »
  refuse les agents partout ailleurs (`"*": "deny"`). « Autoriser le site de
  cet onglet » ajoute le site de l'onglet ; × le retire.
- **Annuler** : « Annuler ce que les agents ont tapé ici » (même section)
  remet dans les champs de l'onglet le texte d'avant, du plus récent au plus
  ancien. Un champ où vous avez écrit depuis est laissé tel quel. Un clic ne
  peut pas être annulé. L'annulation est notée dans le journal.
- Trois confirmations refusées de suite bloquent l'agent jusqu'à ce que vous
  lui redonniez l'accès.
- Limite : la détection d'injection repose sur des phrases connues (français,
  anglais, espagnol, allemand, italien). En cas de doute, refusez.

## 7. En cas de problème

1. `oxidefox-cli doctor` vérifie le moteur (et son âge), le HUD, les réglages,
   les ports et l'espace disque, et dit quoi faire ; `oxidefox-cli doctor --fix`
   répare ce qu'il peut (fichier de réglages abîmé, port pris, compteur de
   plantages).
2. `oxidefox-cli logs` affiche la fin du journal de démarrage.
3. Maintenez **Maj** en lançant OxideFox : la session démarre en mode sans
   échec OxideFox (sans vos préférences avancées) et Gecko propose en plus
   son mode dépannage (sans extensions). `OXIDEFOX_SAFE_MODE=1` fait de même
   depuis un terminal.
4. Après deux plantages au démarrage, OxideFox démarre seul en mode sans
   échec et le signale dans les Réglages.
5. Restaurer une sauvegarde : *Réglages > Sauvegardes du profil > Restaurer*
   (l'état actuel est sauvegardé d'abord), ou
   `oxidefox-cli backup verify` puis `oxidefox-cli backup restore <nom>`.
6. Fichiers d'OxideFox abîmés (un antivirus en a supprimé un, extraction
   interrompue) : `oxidefox-cli repair` retélécharge la même version, la
   vérifie et la réinstalle par-dessus ; vos profils ne sont pas touchés.

Signalez un problème avec le bouton *Signaler un problème* de l'aide (F1 ;
il ouvre un ticket prérempli avec la version et le système, rien d'autre) ou
sur [GitHub](https://github.com/Pineapple-Dev-s/oxidefox/issues) avec le texte du
bouton *Copier le diagnostic* des Réglages (il ne contient aucune donnée
personnelle).

## 8. Limites connues

- Préversion : exécutables non signés (avertissement SmartScreen), testée
  surtout en intégration continue.
- La synchronisation entre appareils est coupée par défaut. Pour l'activer :
  `oxidefox-cli config set sync mozilla` (Firefox Sync, chiffré de bout en
  bout) ou l'adresse de votre propre serveur ; on vous demande de confirmer.
  Avec Sync, *Envoyer l'onglet à un appareil* (clic droit sur un onglet)
  fonctionne avec vos autres Firefox/OxideFox. Sans Sync : export des
  réglages et sauvegardes.
- Le moteur se met à jour avec les versions d'OxideFox, pas en continu.

### Pourquoi Gecko, et pas Chromium ni Servo ?

- **Chromium** a abandonné le Manifest V2 complet : uBlock Origin n'y
  tourne plus qu'en version « Lite », réduite. Sur Gecko il tourne en
  entier (filtrage dynamique, règles cosmétiques). Gecko est aussi un
  moteur indépendant, avec l'isolation des sites (Fission) et des
  politiques et préférences assez profondes pour modifier le moteur sans
  le recompiler.
- **Servo**, moteur en Rust prometteur, ne charge pas encore de façon
  fiable le web de tous les jours (connexion Google, applications web
  lourdes, visioconférence), n'a pas de système d'extensions pour un
  bloqueur, ni de processus de mises à jour de sécurité pour un navigateur
  quotidien. Le Rust d'OxideFox est dans le lanceur, le démon et les
  outils autour du moteur ; le moteur reste Gecko, réglé (chaque
  préférence vérifiée contre la source de Gecko en CI).
