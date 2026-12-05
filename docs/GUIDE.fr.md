# Guide de démarrage d'OxideFox

OxideFox est un navigateur complet pour Windows (et Linux) : le moteur Gecko
de Firefox est inclus, rien d'autre à installer, pas besoin de droits
administrateur. Ce guide va de l'installation aux réglages utiles.

## 1. Installer

1. Téléchargez `OxideFox-…-windows-x64.zip` sur la
   [page des versions](https://github.com/Pineapple-Dev-s/oxidefox/releases).
2. **Extrayez tout** le fichier : clic droit sur le .zip > *Extraire tout…*,
   par exemple dans `Documents\OxideFox`. Lancer depuis l'intérieur du .zip
   ne fonctionne pas : OxideFox le détecte et l'explique.
3. Double-cliquez sur **`OxideFox.exe`**. Au premier lancement, Windows
   SmartScreen peut afficher « Windows a protégé votre ordinateur » (les
   exécutables ne sont pas encore signés) : *Informations
   complémentaires* > *Exécuter quand même*.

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

## 4. Les réglages qui comptent

Ouvrez les Réglages (Ctrl+,). Chaque réglage indique sa valeur par défaut
et un bouton « Rétablir ».

- **Mémoire et performances :** *Économe* (recommandé) retire ce qui consomme
  sans servir ; *Extrême* pour les petites machines. Par défaut, aucun onglet
  n'est jamais déchargé ; si vous activez la mise en veille, ajoutez vos
  sites à garder chargés (messagerie, musique) dans *Sites jamais mis en
  veille*.
- **Vie privée :** protection *Stricte* par défaut (les connexions Google
  restent possibles), *Équilibrée* ou *Paranoïaque* ; Global Privacy Control
  toujours envoyé, mode HTTPS uniquement, DNS chiffré Quad9 (bloque les
  domaines malveillants connus), effacement à la fermeture, uBlock Origin
  avec les listes *Maximum*. Si un site casse, rien n'est débloqué en
  silence : coupez vous-même son bouclier (icône à gauche de l'adresse).
- **Recherche :** tapez `@gh`, `@mdn`, `@so`, `@crates`, `@npm`, `@wb`
  (archives), `@marg` (petit web) ou `@onion` puis votre recherche dans la
  barre d'adresse. Les liens `.onion` s'ouvrent dans le Tor Browser officiel,
  à installer à part (`winget install --id TorProject.TorBrowser`) ;
  `oxidefox-cli tor --status` vérifie qu'il est trouvé.
- **Onglets et outils :** dossier des téléchargements, fermeture par
  double-clic, barre de recherche séparée, Ctrl+Tab par ordre d'usage.
- **Apparence :** taille du texte des pages et de l'interface (utile sur un
  écran 4K ou pour mieux lire), onglets verticaux, barre de favoris.
- **Sauvegardes :** fréquence (tous les 7 jours par défaut) et nombre de
  copies gardées. Chaque sauvegarde porte une empreinte SHA-256 vérifiée
  avant toute restauration.

Les réglages s'exportent et s'importent (boutons en bas de la page) pour
les reporter sur un autre PC.

## 5. Plusieurs profils

*Réglages > Système > Profils OxideFox* : créez « Travail », « Perso »… Chaque profil a
ses favoris, mots de passe, cookies et réglages, et son raccourci
« OxideFox (Travail) » dans le menu Démarrer. Le bouton *Retirer* enlève un
profil (pas le principal ni celui ouvert) : ses raccourcis disparaissent et
ses données sont mises de côté dans `removed-profiles\` jusqu'à ce que vous
supprimiez ce dossier.

## 6. En cas de problème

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

Signalez un problème sur
[GitHub](https://github.com/Pineapple-Dev-s/oxidefox/issues) avec le texte du
bouton *Copier le diagnostic* des Réglages (il ne contient aucune donnée
personnelle).

## 7. Limites connues

- Préversion : exécutables non signés (avertissement SmartScreen), testée
  surtout en intégration continue.
- Pas de synchronisation entre appareils (Firefox Sync est désactivé) :
  utilisez l'export des réglages et les sauvegardes.
- Le moteur se met à jour avec les versions d'OxideFox, pas en continu.
