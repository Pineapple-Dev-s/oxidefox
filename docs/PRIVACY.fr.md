# À quoi OxideFox se connecte

*[English version](PRIVACY.md) — les deux pages disent la même chose ; un test vérifie qu'elles nomment les mêmes serveurs et les mêmes réglages.*

OxideFox n'envoie aucune télémétrie : rien ne part vers ses auteurs, et les
rapports, études, expériences, envois de rapports de plantage, Firefox
Suggest et contenus sponsorisés de Mozilla sont coupés (par politique
d'entreprise et par préférences). Cette page liste chaque connexion que le
navigateur fait encore de lui-même, sans aucune page ouverte, pourquoi elle
existe et comment la couper. Les pages que vous visitez se connectent où
elles veulent, dans ce que permettent le niveau de protection et uBlock
Origin. OxideFox compte sur l'ordinateur combien de fois chacun de ses
outils (m01 à m15) sert, pour que vous le voyiez dans Réglages > Système >
Usage des outils ; ces chiffres ne sont jamais envoyés, et vous ne les
partagez qu'en les copiant vous-même.

Cette liste est honnête, ce n'est pas une promesse : Gecko est un gros
moteur, et une future version peut ajouter une connexion avant qu'OxideFox
ne la remarque. Signalez celle que vous voyez (le moniteur réseau de la
Boîte à outils du navigateur, Ctrl+Alt+Maj+I, les montre). La CI en vérifie une partie à chaque changement : sous Windows,
le navigateur reste une minute au repos sans page ouverte (dix minutes dans
un passage hebdomadaire), Gecko note chaque
nom de serveur qu'il résout, et tout nom absent de cette page fait échouer
la construction (`scripts/network-inventory.mjs`). Les connexions qui
demandent une action (une recherche, une mise à jour, l'assistant) ne sont
pas couvertes par ce contrôle.

| Connexion | Serveur | Quand | Pourquoi | Comment la couper |
|---|---|---|---|---|
| DNS chiffré | `dns.quad9.net` (Quad9, sans ECS : aucune partie de votre adresse IP n'est transmise) | à chaque nouveau nom de site | les requêtes DNS sont chiffrées, les domaines malveillants connus bloqués | `oxidefox-cli config set doh off` (le résolveur du système, ou celui de votre VPN, sert alors), ou un autre résolveur |
| Suggestions de recherche | le moteur de recherche par défaut (DuckDuckGo par défaut) | pendant la saisie dans la barre d'adresse | des suggestions | `config set search_suggestions false` (les préréglages `dev` et `paranoid` le font) |
| Listes Safe Browsing | `safebrowsing.googleapis.com` | environ toutes les 30 minutes | télécharge des empreintes partielles de sites dangereux ; la vérification se fait sur l'ordinateur, et aucun fichier ni aucune adresse n'est envoyé pour un verdict à distance | `config set safe_browsing false` (affaiblit la protection ; on vous le demande d'abord) |
| Installation d'uBlock Origin | `addons.mozilla.org` (mises à jour vérifiées par `versioncheck-bg.addons.mozilla.org`) | mises à jour de l'extension (la version publiée embarque une copie signée par Mozilla, donc un nouveau profil bloque dès la première page ; sans elle, au premier démarrage) | le bloqueur de contenu | `config set adblock false` (affaiblit la protection) |
| Listes d'uBlock Origin | les serveurs des auteurs des listes (GitHub, jsDelivr, EasyList, AdGuard…), et `publicsuffix.org` (la liste des suffixes de domaine dont uBlock se sert pour distinguer les sites) | chaque liste quand le délai qu'elle déclare elle-même est passé (`! Expires:`, ou `Diff-Expires` pour les listes mises à jour par petites différences), 7 jours pour une liste qui n'en déclare pas ; uBlock vérifie peu après le démarrage, puis régulièrement | des listes de filtres à jour | tableau de bord d'uBlock > Listes de filtres > mise à jour automatique |
| Réglages à distance | `firefox.settings.services.mozilla.com`, avec ses fichiers (`firefox-settings-attachments.cdn.mozilla.net`) et le certificat qui les signe (`content-signature-2.cdn.mozilla.net`) | quelques fois par jour | révocation des certificats (CRLite), liste de blocage des modules, certificats intermédiaires | déconseillé : ce sont des mises à jour de sécurité |
| Modules multimédias | `aus5.mozilla.org` (la liste des modules de Mozilla), puis `ciscobinary.openh264.org` (OpenH264 de Cisco) ; avec `drm` activé, Widevine chez Google (`update.googleapis.com`, `edgedl.me.gvt1.com`) | au premier démarrage, puis environ une fois par jour | OpenH264 est le codec vidéo H.264 dont certains appels vidéo ont besoin ; Widevine lit les vidéos protégées (Netflix, Spotify) et n'est jamais demandé tant que `drm` est coupé (par défaut) | `prefs: {"media.gmp-manager.updateEnabled": false}` (certains appels vidéo peuvent alors échouer) ; `config set drm false` |
| Révocation de certificat | le serveur OCSP de l'autorité de certification | seulement pour les certificats que CRLite ne couvre pas | révocation des certificats des sites | `prefs: {"security.OCSP.enabled": 0}` |
| Mises à jour du moteur | aucun | jamais | Gecko est mis à jour avec OxideFox lui-même (`DisableAppUpdate`) | — |
| Recherche de mise à jour d'OxideFox | `api.github.com` (versions de Pineapple-Dev-s/oxidefox) | sur la page de démarrage, au plus une fois par jour | vous dit qu'une version est sortie ; rien n'est téléchargé sans votre demande (`auto_update` est désactivé) ; GitHub voit votre adresse IP et l'agent utilisateur du navigateur, sans cookie | `config set check_updates false` |
| Téléchargement d'une mise à jour | `github.com` / `objects.githubusercontent.com` | seulement quand vous cliquez sur Mettre à jour, ou avec `auto_update` activé | la nouvelle version | ne pas cliquer ; laisser `auto_update` désactivé |
| Traductions | `firefox.settings.services.mozilla.com` | la première fois que vous traduisez une langue | télécharge le modèle de langue qui tourne sur l'appareil ; la page elle-même ne quitte jamais l'ordinateur | `config set translations false` |
| Assistant IA | le fournisseur que vous avez choisi (`ai_endpoint` : OpenRouter, OpenAI, Mistral… ; aucun par défaut) | seulement quand vous appuyez sur *Résumer*, *Expliquer* ou *Demander* dans le panneau latéral, ou lancez `oxidefox ai ask` | votre question et, si vous le demandez, le texte principal de la page (texte caché, menus et formulaires exclus, mots ressemblant à des clés masqués) partent chez ce fournisseur ; avec *Tous les onglets de cette fenêtre*, le texte principal de 12 onglets au plus de la fenêtre (jamais de fenêtre privée, d'onglet endormi, de banque ni de messagerie), après une question à chaque fois qui nomme le fournisseur, le nombre d'onglets et de caractères ; sans fournisseur, *Demander* cherche dans ces onglets sur le PC et n'envoie rien, ce qui les laisse sous sa propre politique ; un modèle local (`http://localhost…`, Ollama) garde tout sur le PC | laisser `ai_endpoint` vide (par défaut) |
| Recherche OxideFox | les sources que vous laissez cochées : `html.duckduckgo.com` (résultats web), `fr.wikipedia.org` ou `en.wikipedia.org`, `developer.mozilla.org` (MDN), `api.stackexchange.com` (Stack Overflow), `api.github.com`, `hn.algolia.com` (Hacker News), `registry.npmjs.org` ; seulement une fois cochées : `crates.io` (crates, et la source docs.rs, qui renvoie vers docs.rs depuis la même réponse), `pypi.org` (PyPI : vos mots cherchés comme nom de paquet), `export.arxiv.org` (arXiv), `nominatim.openstreetmap.org` (lieux OpenStreetMap). Les calculs, conversions d'unités et l'heure d'une ville sont calculés sur l'ordinateur et envoyés nulle part | seulement quand vous cherchez avec `!all` (page de démarrage ou barre d'adresse) ou sur la page de recherche | vos mots, envoyés directement du navigateur à chaque source, sans cookies ni référent ; rien ne passe par OxideFox. Vos onglets, favoris et historique correspondants sont cherchés sur l'ordinateur | décocher des sources sur la page de recherche, ou ne pas utiliser `!all` |
| Surveiller cette page | les pages que vous avez choisi de surveiller (Alt+K → *Watch This Page*) | toutes les 6 heures, seulement pour les pages surveillées (20 au plus) | une simple requête de la page, sans cookies ni référent, comme un visiteur non connecté ; seule une empreinte de son texte est gardée, pour savoir si elle a changé | relancer la commande sur la page, ou ne jamais l'utiliser |
| Vérification du réseau | `dns.quad9.net`, `addons.mozilla.org`, `api.github.com` | seulement quand vous lancez `oxidefox doctor` ou appuyez sur *Vérifier* dans Réglages > Système | une connexion TCP au port 443 de chacun, fermée aussitôt (rien n'est envoyé), pour distinguer « hors ligne » d'un serveur bloqué | ne pas la lancer |
| Firefox Sync | `accounts.firefox.com` et `sync.services.mozilla.com`, ou votre propre serveur de jetons | seulement avec `sync` réglé sur `mozilla` ou une adresse (désactivé par défaut) | favoris, historique, mots de passe et onglets ouverts, chiffrés de bout en bout avec une clé que seuls vos appareils connaissent | `config set sync off` (par défaut) |
| Alertes de fuite de données | `firefox.settings.services.mozilla.com` (avec les autres réglages à distance) | avec les réglages à distance | la liste des fuites de sites connues ; about:logins la compare à vos identifiants enregistrés, sur l'ordinateur | — (rien sur vos identifiants n'est envoyé) |
| Vérification des favoris morts | les sites en favoris (requêtes d'un octet) | seulement quand vous appuyez sur *Check links* dans le panneau Bibliothèque | trouver les favoris qui ne répondent plus | ne pas appuyer |
| Vérification des extensions | `addons.mozilla.org` (les identifiants de vos extensions) | seulement quand vous appuyez sur *Check extensions* dans le panneau Bibliothèque | la date de dernière mise à jour de chaque extension | ne pas appuyer |
| Signaler un problème | `github.com` (un nouveau ticket, prérempli avec les versions d'OxideFox et de Gecko et la famille du système) | seulement quand vous appuyez sur *Signaler un problème* dans l'aide (F1), et rien n'est publié avant que vous l'envoyiez sur GitHub | prévenir le projet d'un bogue | ne pas appuyer |
| Vérification d'interception | `mitmdetection.services.mozilla.com` | seulement quand une page échoue sur une erreur de certificat d'émetteur inconnu, une fois (de nouveau après une mise à jour du moteur) | une requête `HEAD` anonyme (sans cookie) qui distingue une interception de tout le système (un antivirus, un proxy d'entreprise) d'un site cassé ; si elle échoue de la même façon, Firefox note l'émetteur et peut utiliser le magasin de certificats de Windows (`security.certerrors.mitm.auto_enable_enterprise_roots`) | `security.certerrors.mitm.priming.enabled` à `false` dans about:config |
| Position | service de localisation de Windows | seulement quand un site la demande et que vous l'autorisez | la géolocalisation passe par Windows au lieu du service de Google | refuser la demande (les permissions de site de Firefox s'en souviennent) |

Coupé par OxideFox (aucune connexion) : la télémétrie et le ping d'usage,
les études, les expériences Nimbus et les « déploiements » Nimbus
(fonctions et réglages que Mozilla active à distance, que Firefox garde
même avec les études coupées : la politique `DisableRemoteImprovements` et
`nimbus.rollouts.enabled` les arrêtent), l'envoi des rapports de plantage,
Pocket, Firefox Suggest et ses résultats météo et Yelp, les vignettes
sponsorisées (Contile), la recherche de la région, la détection de portail
captif et les tests de connectivité, les notifications push, la prédiction réseau et le préchargement,
les préconnexions aux liens, les comptes Firefox et Sync (sauf si vous
activez `sync`), l'agent de navigateur par défaut (une tâche planifiée qui
rend compte à Mozilla sous Windows), la promotion de Mozilla VPN et l'audit
des liens (`ping=`). (L'attribution publicitaire « respectueuse de la vie
privée » de Firefox n'existe plus dans le Gecko embarqué.)

Les fonctions d'IA de Firefox sont bloquées par la politique `AIControls` :
le chatbot du panneau latéral (qui envoie les pages à un fournisseur tiers),
les résumés IA des aperçus de liens, les groupes d'onglets intelligents, la
génération de texte alternatif dans les PDF, la fenêtre intelligente, la
reconnaissance vocale sur l'appareil et les widgets personnalisés (Google
Lens dans le menu contextuel est coupé par sa propre politique,
`VisualSearchEnabled`). Plusieurs téléchargent des modèles d'apprentissage
automatique et les gardent en mémoire. La traduction des pages reste
disponible (elle tourne sur ce PC ; ses modèles de langue sont téléchargés
chez Mozilla la première fois que vous traduisez vers une langue). Rien de
tout cela n'est verrouillé : les réglages de Firefox (`about:preferences`)
peuvent rallumer une fonction. L'assistant d'OxideFox est à part et éteint
tant que vous ne lui donnez pas de clé.

Le niveau paranoïaque coupe aussi les tests de connectivité et WebRTC.

## Ce que les pages peuvent lire

- **Le presse-papiers :** une page ne peut le lire que juste après un clic
  ou une frappe dans la page, et Firefox montre alors un bouton *Coller* sur
  lequel vous devez appuyer (règle de Gecko ; OxideFox ne l'assouplit pas).
  Copier *vers* le presse-papiers n'est pas restreint.
- **Les notifications :** une page ne peut demander qu'après un clic dans la
  page (une demande sans clic est refusée en silence par Gecko). Les
  messages push en arrière-plan sont coupés, donc un site fermé ne peut pas
  vous notifier. Réglez `notifications` sur `block` pour ne plus avoir la
  question ; Paranoïaque les bloque.
- **Capteurs de mouvement et d'orientation :** coupés en Strict et
  Paranoïaque (l'accéléromètre d'un portable ou d'une tablette peut
  identifier l'appareil). Le niveau de batterie n'est jamais lisible par les
  pages : Gecko réserve cette API au navigateur.
- **Les fenêtres privées** ne gardent ni historique, ni cookies, ni données
  de formulaire après leur fermeture. Elles ne cachent rien au réseau :
  votre fournisseur d'accès, le réseau de votre employeur, le résolveur DNS
  et les sites eux-mêmes voient toujours les visites. Pour cela, utilisez un
  VPN ou Tor Browser (voir le modèle de menace dans
  [SECURITY.md](../SECURITY.md)).

## Ce qu'OxideFox lit lui-même dans vos pages

Le HUD est une extension intégrée qui a accès à toutes les pages
(`<all_urls>`) : il le faut pour endormir les onglets, les chercher et les
piloter pour un agent. Ses scripts peuvent donc lire le texte de toute page
ouverte. Voici ce qu'il en fait, avec une règle qui vaut partout : **rien de
ce qu'il lit ne quitte le PC sans que vous pressiez un bouton qui le dit.**

| Ce qui lit le texte des pages | Où va ce texte |
|---|---|
| La recherche dans vos onglets (OxideFox Search, la barre de commandes) | en mémoire seulement, environ 3 Mo au plus (plus bas) |
| La *mémoire de lecture* (désactivée par défaut) et *À lire plus tard* | le stockage du HUD dans le profil, sur ce PC (plus bas) |
| Un agent que vous avez lancé (un programme qui détient le jeton du démon) | ce programme, sur ce PC ; les mots qui ressemblent à des clés et les champs de mot de passe sont masqués, et un agent ne peut jamais agir sur une page de banque ou de paiement (SECURITY.md) |
| L'assistant : *Résumer*, *Expliquer*, *Demander* | le fournisseur que vous avez choisi, seulement après l'appui. Un fournisseur distant demande d'abord : avec votre clé d'API, une fois par session de 60 minutes en nommant le fournisseur ; sans clé, avant chaque page ; pour plusieurs onglets, à chaque fois avec leur nombre et leur taille. Un modèle sur ce PC (Ollama, LM Studio) n'envoie rien dehors |
| *Résumer cette page* depuis le menu de la page | un modèle sur ce PC seulement ; un fournisseur distant y est refusé |

*Résumer* et *Expliquer* ne lisent que l'onglet devant vous ; *Tous les
onglets de la fenêtre* ne lit jamais les fenêtres privées, les onglets
endormis, les banques ni les messageries. **La clé d'API** est rangée à côté
de `config.json` dans `ai-key.bin` : chiffrée avec DPAPI sous Windows (seul
votre compte Windows sur ce PC peut la lire ; une copie du fichier, une
sauvegarde ou un autre compte ne le peuvent pas), lisible par votre seul
utilisateur sous Linux et macOS. Aucune méthode du démon ne la renvoie, et
`curl` la reçoit sur son entrée standard, jamais sur une ligne de commande.
La limite : un programme lancé sous votre compte peut aussi interroger
DPAPI, comme il peut lire votre profil.

## Voir à quoi une page se connecte

Le panneau **Connexions** du panneau latéral (fermé par défaut) liste, en
direct, les hôtes avec lesquels l'onglet courant échange : requêtes,
octets, si un hôte appartient à un autre site, comment la protection contre
le pistage de Firefox l'appelle, et combien de requêtes un bloqueur a
arrêtées ; les 10 requêtes les plus lourdes et les 20 dernières en échec ou
bloquées (hôte et chemin, jamais la partie `?…`) ; plus les requêtes faites
hors de tout onglet (le navigateur et ses extensions). Il n'enregistre que
tant que le panneau est ouvert, garde la liste en mémoire (une nouvelle
page la recommence) et l'oublie à la fermeture du panneau ; rien n'est
écrit ni envoyé. Les requêtes que Firefox fait pour lui-même et que les
extensions ne voient pas (certaines vérifications de mise à jour et de
sécurité) ne sont pas listées.

Le **bac à sable d'API** (barre de commandes › *API Sandbox*) n'envoie que
les requêtes que vous tapez, à l'adresse que vous tapez, depuis le lanceur
avec `curl` : sans vos cookies, vos sessions connectées ni le cache du
navigateur. Ses *requêtes récentes* (20 au plus) restent dans le stockage
de l'extension HUD dans le profil, avec les valeurs d'en-têtes secrets, les
identifiants dans l'adresse et les valeurs de paramètres qui ressemblent à
des secrets masqués, le corps coupé à 4 000 caractères ; *Effacer* les
supprime. Les réponses ne sont pas gardées.

Les **macros** (barre de commandes › *Macros*) sont gardées dans le stockage
de l'extension HUD dans le profil, par site (20 au plus), et ne sont jamais
envoyées. Elles contiennent les adresses, les éléments cliqués et les
valeurs tapées, sauf dans les champs de mot de passe, de code à usage
unique, de carte et semblables, jamais enregistrés. *Supprimer* retire une
macro ; *Oublier ce site* non.

**Mes coordonnées** (*Remplir ce formulaire pas à pas* › *Retenir comme
mon…*) sont gardées dans le stockage de l'extension HUD dans le profil,
seulement celles que vous avez choisi de retenir, et ne sont écrites dans
une page que quand vous appuyez sur *Remplir*.

**Premier mot de passe sur un nouveau site :** quand un champ de mot de
passe prend le focus, l'arrière-plan cherche ce site dans votre historique
Firefox (`history.search`, `history.getVisits`, sur cet ordinateur) pour
savoir si vous l'avez visité il y a plus d'un jour. Rien n'est stocké ni
envoyé ; les fenêtres privées ne sont jamais vérifiées.

Les **extraits de code** (*Snippets for This Site*, page *Extraits de code*
/ *Snippets*) sont gardés dans le même stockage d'extension ; c'est vous qui
les écrivez, ils ne sont jamais récupérés d'ailleurs, et un site ne peut ni
en ajouter, ni les lire, ni les lister (sa page ne voit que les noms de ses
propres extraits quand vous ouvrez le panneau).

## Banques et messageries dans des conteneurs

La page d'une banque que vous ouvrez vous-même (adresse tapée, favori, page
de démarrage, résultat de recherche) est rouverte dans un conteneur Firefox
nommé *Banque* : ses cookies, son stockage et son cache sont séparés de
tous les autres sites, donc aucun cookie de traqueur ne vous y suit et
aucune autre page ne peut utiliser la session de la banque. Une banque
atteinte au milieu du parcours d'un autre site (l'étape 3-D Secure d'un
paiement par carte, un formulaire envoyé en POST) reste où elle est, pour
que les paiements marchent, et un onglet que vous avez mis vous-même dans
un conteneur n'est jamais déplacé. *Réglages > Banques et messageries à
part* choisit *Désactivé*, *Banques* (par défaut) ou *Banques et
messageries* (Gmail, Outlook, Proton Mail, La Poste, Orange… ; pas par
défaut, car cela vous déconnecte une fois de votre messagerie dans les
onglets normaux). La liste des sites est dans
`browser-ui/src/hud/container-model.mjs` ; rien n'est envoyé.

## Firefox Sync, quand vous l'activez

`sync` est désactivé par défaut (`mozilla` ou l'adresse de votre propre
serveur de synchronisation l'active). Favoris, historique, mots de passe,
onglets ouverts, modules et réglages sont alors chiffrés sur ce PC, avec
une clé dérivée du mot de passe de votre compte Mozilla, avant d'être
envoyés : le serveur (celui de Mozilla ou le vôtre) stocke des données
qu'il ne peut pas lire. Mozilla voit tout de même l'adresse e-mail du
compte, la liste de vos appareils et quand ils se synchronisent.
Réinitialiser un mot de passe oublié efface la copie du serveur, sauf si
vous avez gardé une clé de récupération du compte ; ce qui est sur vos
appareils reste.

## Derrière un VPN

Le DNS chiffré va chez Quad9 même quand un VPN est connecté, en
contournant le résolveur du VPN. C'est en général sans souci (Quad9 voit
les noms, pas qui vous êtes derrière le VPN). Si votre VPN exige son propre
DNS (certains VPN d'entreprise résolvent des noms internes), coupez le DNS
chiffré : OxideFox utilise alors le DNS du système, que le VPN contrôle.
Pas sûr ? *Réglages > Système > Vérification du réseau* (ou
`oxidefox-cli doctor`) dit quand Quad9 est bloqué sur le réseau actuel. Les
noms de développement (`.test`, `.localhost`, `.internal`, `.lan`,
`.home.arpa`, `.local`) passent toujours par le DNS du système.

Un proxy SOCKS (le proxy local d'un client VPN, ou celui de Tor) résout
lui-même les noms : `network.proxy.socks_remote_dns` est activé, donc
aucune requête DNS ne fuit à côté.

## Où vivent vos données

Tout (profil, réglages, sauvegardes, journal des agents et, seulement si
vous cochez *Images dans le journal* dans les Réglages, une petite image de
l'onglet après chaque demande d'un agent (30 au plus, jamais en fenêtre
privée, jamais exportée), le journal d'audit des appels sensibles dans
`audit.log`, vos entrées du coffre à prompts dans `vault.json`, le flux
d'erreurs dans `errors.json` quand `keep_error_log` est activé) reste sur ce
PC : dans `%LOCALAPPDATA%\OxideFox`, dans le dossier `data` d'une copie
portable, ou dans `$OXIDEFOX_HOME`. Rien n'est synchronisé sauf si vous
activez `sync` (désactivé par défaut ; voir le tableau plus haut), ou réglez
`bookmarks_file` sur un fichier d'un dossier que votre client cloud
(OneDrive, Dropbox…) copie : OxideFox se contente de lire et d'écrire ce
fichier ; c'est votre client cloud qui l'envoie ensuite sur ses serveurs.

Quand vous cherchez dans vos onglets (Recherche OxideFox ou la barre de
commandes, trois lettres ou plus), le HUD lit le texte visible des onglets
déjà chargés et le garde en mémoire, jamais sur le disque et jamais envoyé.
Il occupe environ 3 Mo au plus et oublie une page quand elle change ou se
ferme. Les onglets endormis ne sont pas réveillés pour cela.

La **mémoire de lecture** (Réglages › *Mémoire de lecture*, désactivée par
défaut) écrit, elle, sur le disque : activée, le texte d'une page laissée
ouverte 20 secondes (20 000 caractères au plus) est gardé dans le stockage
de l'extension HUD dans le profil, pour que la barre de commandes le
retrouve après la fermeture de l'onglet. Les fenêtres privées, banques et
messageries ne sont jamais gardées. Les pages expirent après 1, 7 ou 30
jours selon votre choix, l'ensemble reste sous 3 millions de caractères, et
choisir *Désactivé* l'efface aussitôt. Rien n'est envoyé.

**Lire plus tard** garde, pour chaque page ajoutée (60 au plus), une copie
hors ligne de son texte principal dans le stockage de l'extension HUD dans
le profil, pour que *Offline* dans la Bibliothèque l'affiche sans réseau ;
retirer l'entrée retire la copie. Les images ne sont pas gardées. Rien
n'est envoyé.

## Pas de serveur OxideFox

OxideFox n'a pas de serveur à lui : pas de compte, pas de service de
synchronisation, pas de point de collecte de télémétrie, rien qui puisse
être « en panne ». Les seules adresses liées à OxideFox qu'il contacte sont
celles de GitHub (recherche de mise à jour et téléchargements, plus haut) ;
si GitHub est injoignable, le navigateur marche pareil et la recherche de
mise à jour dit simplement qu'elle n'a pas pu vérifier. Les rapports de
plantage ne sont jamais envoyés automatiquement ; `about:crashes` liste
ceux que Gecko a gardés sur ce PC.
