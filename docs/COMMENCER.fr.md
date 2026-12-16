# Commencer avec OxideFox

*Une seule page pour démarrer. Tout le reste est dans le
[guide](GUIDE.fr.md). [English version](START.md)*

OxideFox est un navigateur pour **Windows 10 et 11** (64 bits) : le moteur
de Firefox, uBlock Origin déjà installé, et des outils pour développeurs et
agents IA. C'est une préversion : lisez les
[limites connues](KNOWN_ISSUES.fr.md) avant d'en faire votre navigateur de
tous les jours.

## 1. Installer (2 minutes)

1. Sur la [page des versions](https://github.com/Pineapple-Dev-s/oxidefox/releases),
   téléchargez `OxideFox-…-windows-x64-setup.exe`.
2. Lancez-le. Pas besoin de droits administrateur : OxideFox s'installe pour
   vous seul.
3. Si Windows affiche « Windows a protégé votre ordinateur » : *Informations
   complémentaires* > *Exécuter quand même*. Le programme n'est pas encore
   signé ; [SIGNING.md](SIGNING.md) explique pourquoi et comment vérifier
   le fichier.

Sans installer : prenez le `.zip`, faites *Extraire tout…*, puis lancez
`OxideFox.exe` depuis le dossier extrait.

## 2. Le premier lancement

La page d'accueil vous fait choisir le thème, la couleur et le moteur de
recherche, importer vos favoris d'un autre navigateur et faire d'OxideFox
votre navigateur par défaut. Tout cela se change plus tard.

Vos données restent dans `%LOCALAPPDATA%\OxideFox`, à part de vos autres
navigateurs. Désinstaller OxideFox ne les efface pas.

## 3. Cinq raccourcis à retenir

| Raccourci | Ce qu'il fait |
|---|---|
| F1 | l'aide intégrée |
| Alt+K | la barre de commandes : tapez ce que vous voulez faire |
| Ctrl+, | les réglages d'OxideFox |
| Alt+Maj+H | le panneau latéral (onglets verticaux, assistant, agents) |
| Ctrl+Maj+P | une fenêtre privée |

## 4. Ce qui est déjà réglé pour vous

- **Publicités et pisteurs bloqués** par uBlock Origin, la vraie extension,
  mise à jour par Mozilla.
- **Protection renforcée contre le pistage**, HTTPS partout, DNS chiffré.
- **Aucune télémétrie** : OxideFox n'envoie rien sur votre usage.
  [PRIVACY.fr.md](PRIVACY.fr.md) liste chaque connexion qu'il fait seul.
- **Les agents IA** n'agissent sur un onglet qu'avec votre accord, jamais
  sur une banque ou une page de paiement. Dans le panneau latéral, vous
  pouvez les limiter aux sites que vous autorisez et annuler ce qu'ils ont
  tapé.

## 5. Si quelque chose ne va pas

- La fenêtre s'ouvre et se ferme : extrayez tout le `.zip` avant de lancer.
- Rien ne se passe : dans le dossier d'OxideFox, lancez
  `oxidefox-cli doctor --fix`. Il dit ce qui ne va pas et répare le plus
  courant.
- Une question, un bug : ouvrez une
  [issue](https://github.com/Pineapple-Dev-s/oxidefox/issues).

**Pour aller plus loin :** le [guide complet](GUIDE.fr.md), la
[référence](USAGE.md), [l'API pour les agents](API.md).
