# Questions fréquentes

[In English](FAQ.md)

## Pourquoi Gecko, et pas Chromium ?

Chromium a abandonné le Manifest V2 complet : uBlock Origin n'y tourne plus
qu'en version « Lite », réduite. Sur Gecko il tourne en entier (filtrage
dynamique, règles cosmétiques, scriptlets). Gecko est aussi un moteur
indépendant de Chromium, avec l'isolation des sites (Fission) et des
politiques et préférences assez profondes pour le régler sans le
recompiler. La réponse complète, Servo compris, est dans le
[guide](GUIDE.fr.md#pourquoi-gecko-et-pas-chromium-ni-servo-).

## OxideFox est-il un fork de Firefox ?

Non. Le moteur est la version de Gecko signée par Mozilla, sans
modification, vérifiée selon la chaîne de confiance de Mozilla avant d'être
livrée ([ENGINE.md](ENGINE.md)). OxideFox règle son comportement par des
préférences et des politiques d'entreprise (chacune vérifiée contre la
source de Gecko en CI), et ajoute un lanceur en Rust, un démon local et
l'extension du HUD. Les correctifs de sécurité de Firefox arrivent donc dès
qu'un nouveau moteur est livré.

## Pourquoi uBlock Origin, et pas un bloqueur intégré ?

- **Il fait déjà le travail le mieux** : filtrage dynamique, règles
  cosmétiques et scriptlets qui répondent aux scripts anti-bloqueurs,
  entretenus chaque jour avec la communauté des listes de filtres. Un
  bloqueur maison partirait avec des années de retard et demanderait le
  même entretien quotidien.
- **C'est le vrai** : la copie livrée est la version publiée d'uBlock
  Origin, toujours signée par la boutique d'extensions de Mozilla et
  comparée à cette version en CI. OxideFox ne la règle que par sa politique
  gérée (listes, réglages de confidentialité, mises à jour espacées en
  Économe).
- **Son coût est mesuré** : environ 45 Mo pour sa page de fond sous Windows
  (labo mémoire). Coupé, il ne faisait gagner que 9 à 57 Mo avec vingt
  sites (E02b) : ce qu'il bloque prendrait aussi de la mémoire. Avec lui, OxideFox navigue à peu près au niveau de Brave
  ([MEMORY-LAB.md](MEMORY-LAB.md)).
- **On peut le changer** : `adblock = false` le coupe, et les politiques
  d'un administrateur peuvent installer un autre bloqueur.

## Pourquoi les fichiers Windows ne sont-ils pas signés ?

Un certificat de signature de code coûte cher chaque année, et OxideFox est
un projet gratuit. Une demande à la SignPath Foundation, qui signe
gratuitement les projets libres, est en préparation. Tant qu'elle n'est pas
acceptée, aucune version ne prétend être signée, et SmartScreen avertit au
premier lancement. Chaque version a un `SHA256SUMS.txt` et une attestation
de compilation GitHub, que le système de mise à jour d'OxideFox vérifie
lui-même avant d'installer quoi que ce soit ; [SIGNING.md](SIGNING.md)
explique comment vérifier un téléchargement et passer l'avertissement.

## OxideFox envoie-t-il des données sur moi ?

Ni télémétrie, ni compte, rien n'est envoyé à ses auteurs. Les connexions
qu'il établit (mises à jour du moteur et d'uBlock, listes de filtres, le
moteur de recherche et le fournisseur d'IA que vous choisissez) sont
listées dans [PRIVACY.fr.md](PRIVACY.fr.md).

## Pourquoi seulement Windows ?

Les versions Linux et macOS sont en pause, pour que la version Windows
reçoive tous les tests (installateur, mises à jour, labo mémoire). Elles
reviendront quand elles pourront être testées aussi bien ; voir
[PLATFORMS.md](PLATFORMS.md).
