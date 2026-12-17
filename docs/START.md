# Getting started with OxideFox

*One page to get going. Everything else is in the
[full reference](USAGE.md). [Version française](COMMENCER.fr.md)*

OxideFox is a browser for **Windows 10 and 11** (64-bit): Firefox's engine,
uBlock Origin already installed, and tools for developers and AI agents. It
is a preview: read the [known issues](KNOWN_ISSUES.md) before making it
your everyday browser.

## 1. Install (2 minutes)

1. On the [Releases page](https://github.com/Pineapple-Dev-s/oxidefox/releases),
   download `OxideFox-…-windows-x64-setup.exe`.
2. Run it. No administrator rights needed: OxideFox installs for you only.
3. If Windows shows "Windows protected your PC": *More info* > *Run anyway*.
   The program is not signed yet; [SIGNING.md](SIGNING.md) explains why and
   how to check the file.

Without installing: take the `.zip`, choose *Extract All…*, then run
`OxideFox.exe` from the extracted folder.

## 2. The first start

The welcome page lets you choose the theme, the colour and the search
engine, import your bookmarks from another browser and make OxideFox your
default browser. All of it can be changed later.

Your data stay in `%LOCALAPPDATA%\OxideFox`, apart from your other browsers.
Uninstalling OxideFox does not delete them.

## 3. Five shortcuts to remember

| Shortcut | What it does |
|---|---|
| F1 | the built-in help |
| Alt+K | the command bar: type what you want to do |
| Ctrl+, | OxideFox's settings |
| Alt+Shift+H | the sidebar (vertical tabs, assistant, agents) |
| Ctrl+Shift+P | a private window |

## 4. Already set up for you

- **Ads and trackers blocked** by uBlock Origin, the real extension,
  updated through Mozilla.
- **Strict tracking protection**, HTTPS everywhere, encrypted DNS.
- **No telemetry**: OxideFox sends nothing about how you use it.
  [PRIVACY.md](PRIVACY.md) lists every connection it makes on its own.
- **AI agents** act on a tab only with your consent, never on a bank or a
  payment page. In the sidebar you can limit them to the sites you allow
  and undo what they typed.

## 5. If something goes wrong

- The window opens and closes: extract the whole `.zip` before running it.
- Nothing happens: in OxideFox's folder, run `oxidefox-cli doctor --fix`.
  It says what is wrong and repairs the usual problems.
- A question, a bug: open an
  [issue](https://github.com/Pineapple-Dev-s/oxidefox/issues).

**Going further:** the [French guide](GUIDE.fr.md), the
[reference](USAGE.md), [the API for agents](API.md).
