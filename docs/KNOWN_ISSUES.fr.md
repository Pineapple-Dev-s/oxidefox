# Problèmes connus

*[English version](KNOWN_ISSUES.md)*

Ce qui ne marche pas encore, ou pas aussi bien qu'il le faudrait ; chaque
version imprime cette liste (en anglais) sous ses notes. Signalez un
nouveau problème avec *Aide > Signaler un problème* (cela ouvre un ticket
GitHub prérempli ; rien n'est envoyé tout seul).

- **Mémoire : Brave est plus léger** avec des onglets ouverts (labo mémoire
  de la CI, trois passages chacun, mesures stabilisées). Linux, *Économe*
  avec uBlock Origin, profil déjà utilisé : 856 contre 660 Mo sur six sites
  (1,30 ×), 1 759 contre 1 380 Mo sur vingt (1,27 ×). Windows, six sites :
  environ 400 contre 215 Mo de mémoire privée (1,9 ×), dont le processus
  d'uBlock Origin est la plus grosse part ; `blocker = "lite"` ramène à
  1,30 ×. OxideFox est plus léger en navigation (pages quittées : 0,78 ×
  sous Linux, 0,86 × sous Windows) et avec vingt onglets au repos sous
  Windows (0,82 ×). Il ne décharge jamais un onglet pour y arriver.
- **Windows SmartScreen** avertit au premier démarrage, et avant
  l'installateur : les exécutables et l'installateur ne sont pas encore
  signés (pas de certificat de signature de code). Vérifiez le
  téléchargement avec `SHA256SUMS.txt` (voir le guide).
- **Les archives ne sont vérifiées que par SHA-256**, pas par une
  signature : elles prouvent que le téléchargement est intact, pas qui l'a
  construit.
- **macOS** n'a que le lanceur (il faut un Firefox installé) ; Windows ARM64
  n'est pas construit.
- **Le moteur** est la version de Gecko sans marque de Mozilla, renommée :
  quelques noms Firefox restent dans les menus et les pages about:.
- **HTTP/3** est activé, mais le réseau de la CI n'a jamais utilisé que
  HTTP/2 ; il n'est pas encore prouvé plus rapide.
- **Pas essayé sur un vrai PC Windows par le projet :** le double-clic sur
  une machine neuve, l'installateur hors CI, l'analyse par Windows Defender, le passage à Tor
  Browser, le stockage des clés par DPAPI. La CI les fait seulement sur des
  serveurs Windows.
- **Le blocage n'est pas indétectable :** certains sites détectent un
  bloqueur et refusent de fonctionner ; OxideFox demande avant d'affaiblir
  quoi que ce soit pour eux.
