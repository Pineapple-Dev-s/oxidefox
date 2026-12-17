# Problèmes connus

*[English version](KNOWN_ISSUES.md)*

Ce qui ne marche pas encore, ou pas aussi bien qu'il le faudrait ; chaque
version imprime cette liste (en anglais) sous ses notes. Signalez un
nouveau problème avec *Aide > Signaler un problème* (cela ouvre un ticket
GitHub prérempli ; rien n'est envoyé tout seul).

- **Mémoire : Brave est plus léger** avec des onglets ouverts (labo mémoire
  de la CI sous Windows, trois passages chacun, *Économe* avec uBlock
  Origin, profil déjà utilisé, mémoire privée 45 s après le démarrage,
  tour 32) : environ 780 contre 430 Mo sur six sites (1,8 ×), 1 820 contre
  1 230 Mo sur vingt (1,5 ×). Le processus d'uBlock Origin et, sur les serveurs de la CI sans
  carte graphique, les tampons du rendu logiciel en sont les plus grosses
  parts ; `blocker = "lite"` ramène six sites à environ 1,3 ×. OxideFox est
  plus léger en navigation (pages quittées : 0,92 ×). Il consomme aussi
  plus de processeur au repos que Brave avec des onglets ouverts (5 à 11 %
  contre 1 à 2 % d'un cœur sur six sites, environ 15 % contre 13 % sur
  vingt ; le processus d'uBlock Origin en est la plus grosse part). Il ne décharge jamais un onglet pour
  y arriver.
- **Windows SmartScreen** avertit au premier démarrage, et avant
  l'installateur : les exécutables et l'installateur ne sont pas encore
  signés (pas de certificat de signature de code). Vérifiez le
  téléchargement avec `SHA256SUMS.txt` (voir le guide).
- **Les archives ne sont vérifiées que par SHA-256**, pas par une
  signature : elles prouvent que le téléchargement est intact, pas qui l'a
  construit.
- **Windows seulement pour l'instant :** Linux et macOS sont en pause (ni
  nouvelles versions, ni vérifications) ; v0.13.0-preview.1 est la dernière
  version qui les contient. Windows ARM64 n'est pas construit.
- **Le moteur** est la version de Gecko sans marque de Mozilla, renommée :
  quelques noms Firefox restent dans les menus et les pages about:.
- **HTTP/3** est activé, mais le réseau de la CI n'a jamais utilisé que
  HTTP/2 ; il n'est pas encore prouvé plus rapide.
- **Pas essayé sur un vrai PC Windows par le projet :** le double-clic sur
  une machine neuve, l'installateur hors CI, l'analyse par Windows Defender, le passage à Tor
  Browser, le stockage des clés par DPAPI, un lecteur d'écran (NVDA,
  Narrateur), `scripts/measure-windows.ps1`. La CI les fait seulement sur des
  serveurs Windows.
- **Le blocage n'est pas indétectable :** certains sites détectent un
  bloqueur et refusent de fonctionner ; OxideFox demande avant d'affaiblir
  quoi que ce soit pour eux.
