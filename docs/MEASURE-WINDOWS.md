# Measuring OxideFox on your Windows PC

The Memory lab ([MEMORY-LAB.md](MEMORY-LAB.md)) runs on GitHub's Windows
machines, which have no graphics card: about 90 MB of OxideFox's main
process there is software rendering that a real PC does not pay. This page
gives the same measurement for a real PC, so each release can be checked
on one at least once.

## Run it

1. Close OxideFox and every browser you want to compare (Brave, Edge,
   Chrome). For Edge, turn off *Settings › System and performance ›
   Startup boost*, or it keeps running in the background.
2. Download the repository (or just `scripts/measure-windows.ps1`).
3. In a PowerShell window, from the repository folder:

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\measure-windows.ps1
   ```

   Options: `-Workload twenty` (the lab's twenty mixed tabs instead of six
   sites), `-Runs 3` (runs per browser, 1 to 10), `-SettleSeconds 90`,
   `-Browsers OxideFox,Brave`, `-OxideFoxPath D:\OxideFox\OxideFox.exe`
   (a portable copy), `-Out report.md`.

It takes about two minutes per browser and run (six sites, three runs, four
browsers: about 25 minutes). Leave the PC alone meanwhile: other programs
working would be counted in the idle CPU, not in the memory.

## What it does

For each run, browsers take turns (a change on the PC then falls on all of
them alike). Each one starts with a **fresh, temporary profile** (OxideFox
through `OXIDEFOX_HOME`, the others with `--user-data-dir`) on the lab's
sites, one tab each, waits 90 seconds, then:

- adds up the **private working set** of every process started from the
  browser's folder (the figure the lab compares on Windows), and the commit;
- counts those processes;
- measures their CPU over 30 seconds of idle (% of one core).

The browser is then closed and its temporary profile deleted. Your own
profiles, bookmarks and settings are never opened. Nothing is installed and
nothing is sent: the report is a Markdown file in the current folder.

## Share it

Paste the report into an issue titled *Measurement on a real PC*: it names
the Windows build, the processor, the memory and the graphics card, which
explain most of the differences between two PCs. The README's figures stay
the lab's until several PCs agree.
