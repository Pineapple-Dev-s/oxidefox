# Problèmes connus

*[English version](KNOWN_ISSUES.md)*

Ce qui ne marche pas encore, ou pas aussi bien qu'il le faudrait ; chaque
version imprime cette liste (en anglais) sous ses notes. Signalez un
nouveau problème avec *Aide > Signaler un problème* (cela ouvre un ticket
GitHub prérempli ; rien n'est envoyé tout seul).

- **Mémoire :** environ 2,4 Go pour 20 onglets lourds et 1,25 Go pour six
  sites courants, environ 930 Mo après la passe mémoire (CI, Linux,
  *Économe* avec uBlock Origin). Chrome sur la même machine en utilise moins
  (1,7 Go et 1,1 Go). L'objectif de 1 Go pour 20 onglets n'est **pas**
  atteint ; OxideFox ne décharge jamais un onglet pour y arriver.
- **Windows SmartScreen** avertit au premier démarrage : les exécutables ne
  sont pas encore signés (pas de certificat de signature de code).
  Vérifiez l'archive avec `SHA256SUMS.txt` (voir le guide).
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
  une machine neuve, l'analyse par Windows Defender, le passage à Tor
  Browser, le stockage des clés par DPAPI. La CI les fait seulement sur des
  serveurs Windows.
- **Le blocage n'est pas indétectable :** certains sites détectent un
  bloqueur et refusent de fonctionner ; OxideFox demande avant d'affaiblir
  quoi que ce soit pour eux.
