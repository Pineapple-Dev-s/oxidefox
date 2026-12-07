# Passer à OxideFox · Moving to OxideFox

*Français d'abord, English below.*

## Depuis Chrome, Edge, Brave ou Opera

1. **Vos données.** Réglages OxideFox > *Pages du moteur* > **Importer**
   (ou menu ≡ > *Favoris* > *Gérer les favoris* > *Importation et
   sauvegarde* > *Importer des données d'un autre navigateur*). Favoris,
   historique, mots de passe et moyens de paiement enregistrés sont copiés ;
   fermez l'autre navigateur avant.
2. **Votre compte Google.** Connectez-vous normalement : la protection
   *Stricte* (par défaut) garde la connexion Google, YouTube et Gmail.
   Pour ne pas être déconnecté à la fermeture, mettez `google.com,
   accounts.google.com` dans *Rester connecté à* (`keep_cookies`).
3. **Les extensions.** Les extensions Chrome ne s'installent pas telles
   quelles : la plupart existent sur addons.mozilla.org (Bitwarden,
   1Password, Dark Reader, React/Vue DevTools…). Inutile d'ajouter un
   bloqueur de publicités : uBlock Origin est déjà là, réglé au maximum.
4. **Les gestes qui changent.**

   | Dans Chrome | Dans OxideFox |
   |---|---|
   | Groupes d'onglets | onglets verticaux (barre latérale) et conteneurs (Travail, Perso…) ; profils séparés pour tout isoler |
   | Ctrl+Maj+A (chercher un onglet) | `%` puis des mots dans la barre d'adresse, ou Alt+K puis `#mots` (onglets, favoris, historique) |
   | Économiseur de mémoire | niveaux *Économe* et *Ultra-léger* : la mémoire est réduite **sans jamais décharger d'onglet** |
   | Liste de lecture | barre latérale > Bibliothèque > *À lire plus tard* (Alt+K → *Read Later*) |
   | Chrome Sync | rien n'est synchronisé par défaut ; `sync` = `mozilla` (chiffré de bout en bout) ou votre propre serveur |
   | Profils Chrome | Réglages > Système > Profils, ou `oxidefox users new Travail` ; chacun a ses réglages, favoris, mots de passe, sa couleur et son raccourci, et ses fenêtres sont regroupées à part dans la barre des tâches |
   | DevTools (F12) | F12 aussi, avec le panneau OxideFox (Network to Code, erreurs console) |

5. **Par défaut.** Réglages > *Navigateur par défaut* ; Windows ouvre
   ensuite sa page *Applications par défaut* pour confirmer.

## Depuis Firefox

Fermez les deux navigateurs, puis dans le dossier d'OxideFox :

```
oxidefox-cli import-firefox --list
oxidefox-cli import-firefox
```

Favoris, historique, mots de passe (avec leur clé), cookies, formulaires,
autorisations et zoom par site sont copiés ; le profil OxideFox est
sauvegardé avant. Les extensions Firefox s'installent telles quelles depuis
addons.mozilla.org. Les réglages `about:config` que vous aviez changés vont
dans `prefs` (`oxidefox config set prefs '{"nom": valeur}'`), car OxideFox
réécrit son `user.js` à chaque démarrage.

**Ce qui est différent de Firefox :** télémétrie, études, Pocket, Firefox
Suggest et tuiles sponsorisées sont coupés ; DNS chiffré (Quad9) et HTTPS
seul sont actifs ; le compte Firefox est coupé tant que `sync` est sur
`off`. La liste complète est dans [PRIVACY.md](PRIVACY.md).

## Revenir en arrière

Rien n'est verrouillé : vos favoris s'exportent depuis la bibliothèque
(Ctrl+Maj+O > *Importation et sauvegarde* > *Exporter au format HTML*), et
`oxidefox backup` crée une copie complète du profil.

---

## From Chrome, Edge, Brave or Opera

1. **Your data.** OxideFox Settings > *Engine pages* > **Import** (or menu ≡
   > *Bookmarks* > *Manage bookmarks* > *Import and Backup* > *Import Data
   from Another Browser*). Bookmarks, history, passwords and saved payment
   methods are copied; close the other browser first.
2. **Your Google account.** Sign in as usual: the default *Strict*
   protection keeps Google, YouTube and Gmail sign-in working. To stay
   signed in across clear-on-exit, put `google.com, accounts.google.com` in
   *Stay signed in to* (`keep_cookies`).
3. **Extensions.** Chrome extensions do not install as they are; most exist
   on addons.mozilla.org. You need no ad blocker: uBlock Origin ships set to
   Maximum.
4. **What changes.** Tab groups → vertical tabs and containers, separate
   profiles for full isolation; tab search → `%` in the address bar or
   Alt+K `#words`; Memory Saver → *Saver* and *Extreme* levels that trim
   memory **without ever unloading a tab**; reading list → sidebar >
   Library; Chrome Sync → nothing synced by default, `sync` = `mozilla`
   (end-to-end encrypted) or your own server.
5. **Default browser.** Settings > *Default browser*; Windows then opens its
   *Default apps* page to confirm.

## From Firefox

Close both browsers, then run `oxidefox-cli import-firefox --list` and
`oxidefox-cli import-firefox` in the OxideFox folder. Bookmarks, history,
passwords (with their key), cookies, form history, permissions and site
zoom are copied; the OxideFox profile is backed up first. Your changed
`about:config` prefs go in `prefs`, since OxideFox rewrites `user.js` at
every start. What differs from Firefox is listed in [PRIVACY.md](PRIVACY.md).

## Going back

Nothing is locked in: export bookmarks as HTML from the Library window
(Ctrl+Shift+O), and `oxidefox backup` makes a full copy of the profile.
