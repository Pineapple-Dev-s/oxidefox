# Visite audio d'OxideFox

Cinq courts chapitres lus à voix haute (voix de synthèse), quatre minutes et
demie en tout (1 min 02, 1 min 08, 58 s, 42 s, 40 s), 1,1 Mo. Les fichiers sont dans [`docs/audio/`](audio/) ; le texte
lu est ci-dessous, mot pour mot.

| Chapitre | Fichier |
| --- | --- |
| 1. Bienvenue | [`visite-1-bienvenue.mp3`](audio/visite-1-bienvenue.mp3) |
| 2. Chercher | [`visite-2-chercher.mp3`](audio/visite-2-chercher.mp3) |
| 3. La barre de commandes | [`visite-3-commandes.mp3`](audio/visite-3-commandes.mp3) |
| 4. L'assistant et la barre latérale | [`visite-4-assistant.mp3`](audio/visite-4-assistant.mp3) |
| 5. Sécurité et vie privée | [`visite-5-securite.mp3`](audio/visite-5-securite.mp3) |

## 1. Bienvenue

Bienvenue dans OxideFox. Ce navigateur est un Firefox allégé et durci : il garde le moteur Gecko, celui de Firefox, pour que les sites fonctionnent comme dans Firefox. uBlock Origin est déjà installé et bloque les publicités et les pisteurs. L'interface se veut discrète, dans le style de Windows 11 : la police Segoe, l'effet Mica, les coins arrondis du système.

Côté mémoire, le réglage par défaut s'appelle « Économe » : il retire ce qui consomme sans servir, comme les processus de réserve et les préchargements. Si votre ordinateur est vraiment juste, choisissez « Ultra-léger » dans les réglages, à la rubrique Mémoire. Il réduit encore le nombre de processus, au prix d'un peu moins d'isolation entre les sites ordinaires ; les sites sensibles restent isolés. Évitez-le si vous utilisez un lecteur d'écran. Dans nos mesures, ce sont surtout les sites eux-mêmes qui occupent la mémoire, quel que soit le navigateur.

Dans cette visite : la recherche, la barre de commandes, l'assistant, puis la sécurité.

## 2. Chercher

Tout commence dans la barre d'adresse. Tapez un calcul, comme deux puissance dix fois trois, ou une conversion, comme dix kilomètres en miles, ou encore « heure à Tokyo » : la réponse s'affiche tout de suite, calculée sur votre ordinateur, sans aucune recherche.

Les bangs vous emmènent directement sur un site. Point d'exclamation g h, suivi d'un mot, cherche sur GitHub. Point d'exclamation w cherche sur Wikipédia. Vous pouvez aussi créer vos propres bangs dans les réglages.

La page de recherche d'OxideFox interroge plusieurs sources à la fois, par exemple DuckDuckGo, Wikipédia, GitHub ou Stack Overflow, puis fusionne les résultats : une seule ligne par page, même quand plusieurs sources l'ont trouvée, et une page sur laquelle les sources sont d'accord monte dans la liste. Les opérateurs affinent tout ça : « site deux-points » pour un seul site, « moins site » pour en exclure un, « type deux-points pdf » pour les documents, « after » pour les pages récentes, « lang » pour la langue.

Pour essayer sans rien installer, ouvrez la page « Essayer la recherche OxideFox » de l'atelier : elle fait tourner le code même du navigateur, sans réseau.

## 3. La barre de commandes

Appuyez sur Alt et K : c'est la barre de commandes. Tapez quelques lettres, puis Entrée.

« Macros » enregistre vos clics et ce que vous tapez sur un site, puis les rejoue. Les mots de passe ne sont jamais enregistrés : ils vous sont demandés au moment de rejouer.

« Remplir ce formulaire pas à pas » vous accompagne champ par champ, avec une proposition tirée des informations que vous avez choisi de retenir. Rien n'est envoyé à votre place.

« Onglets côte à côte » dispose deux à quatre onglets comme le fait Snap dans Windows 11. Relancez la commande, et ils reviennent dans la première fenêtre.

« Extraits de code pour ce site » lance votre propre CSS ou JavaScript, à la demande ou à chaque visite.

Pour les développeurs, le « Bac à sable d'API » envoie des requêtes HTTP en dehors du navigateur, sans cookies. Enfin, « Vérifier le dernier téléchargement » compare son empreinte SHA-256 à celle indiquée sur la page.

## 4. L'assistant et la barre latérale

Alt, Majuscule et H ouvrent la barre latérale. On y trouve la bibliothèque, les connexions de vos serveurs, et l'assistant.

L'assistant fonctionne avec le fournisseur d'intelligence artificielle de votre choix. Votre clé reste chez le lanceur d'OxideFox, jamais dans une page web. Cochez « Tous les onglets » pour poser une question sur les onglets ouverts de la fenêtre : il vous demande d'abord votre accord, ne lit jamais les fenêtres privées, les onglets en veille, les banques ni les messageries, masque ce qui ressemble à un secret, et signale le texte qui tente de lui donner des ordres. Chaque réponse cite ses onglets, avec un bouton pour y revenir. Et sans fournisseur, il vous montre au moins les passages les plus proches de votre question.

## 5. Sécurité et vie privée

Quelques gardes travaillent pour vous en silence. Si une adresse imite un site connu, comme un « paypal » écrit avec un chiffre un, OxideFox vous prévient avant que vous tapiez un mot de passe. Les sites de banque que vous ouvrez vous-même s'ouvrent dans un conteneur à part, avec des cookies séparés de tout le reste.

Le signal « Ne pas vendre mes données », Global Privacy Control, est envoyé aux sites. Le rapport de plantage n'est jamais envoyé : vous pouvez le lire et le joindre vous-même à un ticket.

Tout ce que vous enregistrez, macros, extraits de code, informations de formulaire, reste dans votre profil, sur votre ordinateur.

Merci d'avoir suivi cette visite. Bonne navigation avec OxideFox.
