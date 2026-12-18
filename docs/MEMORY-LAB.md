# Memory lab: the rounds

What each round of `.github/workflows/memory-lab.yml` measured, moved
here from the workflow's comments when the lab was made to run in a few
minutes (December 2026). Figures are MB, OxideFox / Brave on the same
runner; until round 15 the settled figure was taken 150 s after the first
one, then 150 s after the browser started (both browsers), and since
round 17 45 s after the start (`SETTLE_AT`), every tab opened at once, so
that each job of the lab stays under two minutes. Round 17's figures are
not comparable with earlier rounds: at 45 s the 2-minute memory pass has
not run yet, nor has the Windows trimmer emptied uBlock Origin's process.

## Every lever at a glance

Windows rounds 12 to 30 (private working set), plus the Linux rounds that
tried uBlock Origin Lite and the Remote Settings worker. "Shipped" means in *saver* today; "no" means the round
found no gain, and the lever is not to be tried again without a new idea.
Each line is detailed in its round below.

| Lever | Round | Result | Shipped |
|---|---|---|---|
| Empty background tabs' working sets (the trimmer) | 12, 15 | twenty sites 0.82 x at 150 s; nothing at 45 s | yes |
| Empty the resting uBlock process too | 15 | 7 MB private at 150 s | yes |
| The trimmer leaves busy background processes alone (over 2 % of one core) | 31, 32 | round 31: idle CPU at twenty sites 9.1 % vs 18.1 % (trimmer off 8.0 %); round 32, as the default: 39.1 % vs 14.6 %, the extension process at 16-21 % | no (the two runs disagree; levers kept) |
| Background heap-minimize | 13 | nothing | no |
| Two style threads | 14 | nothing | no |
| Background timers throttled after 3 s | 21 | idle CPU 3.6 % vs 3.4 % | no |
| No idle process for about: pages | 21 | within the noise, one process less | yes |
| uBlock's default lists instead of maximum | 21 | about 120 MB less, blocks less | no (default stays maximum) |
| Maximum lists without the AdGuard lists that repeat EasyList | 22 | about 125 MB less | yes |
| Reduced motion alone | 23 | nothing | no |
| Animated images played once | 23, 24 | about 80 MB less, idle CPU 1.8 % vs 5.4 % | yes |
| Animations decoded a few frames at a time | 24 | nothing | no |
| Unseen decoded images dropped after 10 s | 25 | nothing | no |
| 8 MB memory cache | 25 | nothing | no |
| Gamepad API off | 26 | nothing (idle CPU 10.4 % vs 10.1 %) | no |
| Background-tab timers at a third of their budget | 27, 28 | idle CPU gain did not come back | no |
| Remote Settings worker exits after 5 s idle | 16, 29 | worker still alive; nothing | no, never again |
| uBlock Origin Lite | 9, 13, 14 | about 1.3 x instead of 1.9 x, blocks less | opt-in (`blocker = "lite"`) |
| uBlock off (self-review E02b, December 2026) | — | 9 to 57 MB less at twenty sites, same idle CPU | opt-in (`adblock off`) |
| uBlock quiet (no badge, no saved totals) | 30 | nothing | no |

## The rule for claiming a gain

Written after round 25, where "80 to 100 MB less" was announced from two
good jobs and had to be taken back:

1. Every row runs in **three jobs** at least (`run: [1, 2, 3]`, each on its
   own runner); the summary gives each row's median, minimum and maximum
   and says when a row has fewer than three.
2. A lever is a **gain** only when its highest settled figure is below the
   lowest of the shipped row of the same workload, measured in the same run
   (the ranges do not overlap). Overlapping ranges are **no claim**, never
   "a small gain". `node scripts/memory-lab.mjs --compare lever.log
   shipped.log` applies it, and the summary job prints that verdict for
   every lever row (`lab verdict` annotations).
3. Nothing reaches the README, the CHANGELOG or a release note without that
   verdict; one job of six sites can differ from the next by 100 MB.

## Trying a lever without a commit

A lever under test no longer goes into a commit on the pull request's
branch. The run form takes it: `lever` holds browser-e2e options (such as
`--trim off`) and `lever_workload` the workload. The lever is measured as
one more row, `windows-try`, against Brave and next to the shipped rows,
and gets the verdict of the rule above. With `only=try`, that row runs
alone. A lever that holds goes into `scripts/lab-rows.json` in a commit of
its own, with its reason (`_why`). Only options pass: no shell characters.

    gh workflow run memory-lab.yml --ref <branch> -f lever="--trim off" -f lever_workload=mixed20

## The memory gate

A lever's gain needs the rule above; a regression is caught by the gate
(T06): in every lab run, each shipped row against Brave fails the run
when the **median of its three jobs** passes a ceiling, OxideFox/Brave:
2.2 × for six sites (medians so far 1.62 to 1.97 ×), 1.8 × for twenty
(1.48 to 1.53 ×), 1.1 × for browsing (0.87 to 0.92 ×). One job never
decides: they land 100 MB apart on the same commit. A row with fewer than
three measured jobs is skipped and says so. The ceilings are
`GATE_RATIOS` in `scripts/memory-lab.mjs`; lowering them follows a lasting
gain, never a single good run.

## Frozen pages: the browser, not the day's news

Real sites change from one day to the next, with new articles, adverts
and A/B tests, and that is the main noise in a figure. The `frozen`
workload measures the same six sites from one copy instead.
[`freeze-pages.yml`](../.github/workflows/freeze-pages.yml) makes the copy
once with wget: each page, with what it needs to display, links made
local. It is kept as the release asset `lab-pages-<snapshot>`, a
pre-release that the update checks never offer. `scripts/frozen-pages.json`
pins the snapshot and its SHA-256, and the lab refuses any other bytes. In
a lab job, `scripts/frozen-pages.mjs` serves the copy on 127.0.0.1 and
both browsers have every other address cut off (a proxy that answers
nothing). The scripts a page runs still run, but what they would fetch
fails the same way every time. A new copy gets a new snapshot name, and
figures from two snapshots are not compared. The `windows-saver-frozen`
row is manual (`only=frozen`) until its spread over three runs is known.

First run (snapshot 2026-12, three pairs): OxideFox 586, 589 and 586 MB,
Brave 270, 286 and 269 MB. That spread is much tighter than with live
sites, so the copy does its job. The ratio is not comparable with the
live one, though (2.17, or 2.35 once settled). All six sites were served
from 127.0.0.1, which made them one site for both browsers: Fission used
four shared processes instead of six. Each site now has its own loopback
address (127.0.0.1 to 127.0.0.6, `siteOrigin`), as on the web. The idle
CPU of a frozen row (OxideFox 7.5 %, mostly the garbage collector and
Remote Settings failing to sync without the network) is an artefact of the
cut network, not a figure to read.

Second run, one address per site: OxideFox 608, 596 and 606 MB with 13
processes (the web's process model again), Brave 277, 279 and 280 MB.
The ratio is 2.17 (2.31 settled), against 1.85 with the live sites. With
the network cut, Brave loses more than OxideFox: neither browser fetches
any third-party content, so the copy measures each browser's own weight,
not its ad blocking.

## Speed: saver must not cost it

Memory levels change the garbage collector, caches and frame rate, so the
[Speed lab](../.github/workflows/speed-lab.yml) checks speed too. It runs
Speedometer 3.1 in the packaged browser at `saver` (the default) and at
`standard` (Gecko's own settings). Both run on one Windows runner, taking
turns: one warm-up each, then three runs each, uBlock Origin on as shipped.
`scripts/speed-lab.mjs` compares the medians and fails when saver is more
than 5 % slower, which is above Speedometer's usual spread on a shared
runner. It runs by hand, or when `memory.rs` or the lab itself changes.

A third column, `saver-gc`, is saver with Gecko's own garbage collector
values (`GECKO_GC` in `scripts/speed-lab.mjs`, taken from Gecko's
`all.js`). The summary line gives its ratio as well, so a gap can be split
between the collector (nursery, heap growth) and everything else. A test
fails if saver changes a collector pref that `GECKO_GC` does not set back.

First results (December 2026, Windows runners with software rendering,
5 iterations):

| Run | saver | standard | saver-gc | Ratio |
|---|---|---|---|---|
| 1 | 14.2 | 15.7 | (not yet) | 0.904, gate failed |
| 2 | 10.0 | 9.6 | 9.8 | 1.039 |
| 3 | 8.7 | 9.3 | 8.7 | 0.943, gate failed |
| 4 | 11.6 | 12.5 | 12.3 | 0.928, gate failed |
| 5 | 12.2 | 12.3 | 12.8 | 0.992 |
| 6 | 12.2 | 12.9 | 13.0 | 0.946, gate failed |
| 7 | 12.0 | 13.1 | 12.4 | 0.916, gate failed |
| 8 | 9.9 | 9.4 | 9.8 | 1.047 |
| 9 | 12.2 | 12.5 | 12.4 | 0.976 |
| 10 | 12.5 | 12.4 | 12.5 | 1.008 |
| 11 | 14.5 | 15.7 | 15.7 | 0.924, gate failed |

The runners differ by up to 60 % between runs, and the gap between the
levels changes sign. After eleven runs the median ratio is 0.946: saver
may cost about 5 %, right at the gate, and no single run settles it.
`saver-gc` (median ratio 1.004 over its last eight runs) scores at or
above saver in seven of those eight, by 0.5 points at the median: the
collector settings are the likely share of whatever saver costs, the
caches and frame rate cost nothing measurable.

Run 10 also tried, through the run form's `lever`, a 32 MB nursery on top
of saver (`saver-lever`): 12.1, ratio 0.976, no faster than saver itself,
and the same 739 MB at six sites in the memory lab (row `windows-try`). The
nursery is not the cost; if there is one it is the heap growth settings.

Run 11 tried those (`gc_balanced_heap_limits=false`,
`gc_heap_growth_factor=50`, Gecko's values, the 8 MB nursery kept): 15.1,
ratio 0.962, half way between saver (0.924) and Gecko's collector (1.000)
on that runner; and 839 MB at six sites (821-843) against saver's 767 MB
(748-774), about 60 MB more, ranges apart. The trade is now measured: the
slow heap growth buys about 60 MB at six sites for a few per cent of
Speedometer. That is what saver is for, so it stays; `standard` is the
level for speed. Nothing in saver changes on these figures. The gate stays at 5 %, and its failures are read against this
spread.

## Watching memory over time

C09: a manual run (Actions › Memory lab › Run workflow) with `settle_at`
set to `660` takes every row's settled figure 11 minutes after each
browser started, for both browsers. Read against the usual 45-second
figures, it tells whether memory comes back down or the sites keep
growing. The usual lab stays within five minutes (issue #2), so this is
never run by default.

Every row with `--memory-report` (its first job) also prints the system
modules loaded once settled, naming those OxideFox may not need (R04),
and the session's size, in memory and on disk (R08): the `modules`
annotations.

## The idle CPU target

OxideFox at rest, pages loaded and settled, should use **at most Brave's
idle CPU plus one point of one core** (median of the row's jobs on each
side; `CPU_TARGET_POINTS` in `scripts/memory-lab.mjs`). The summary prints
"idle CPU target met" or "missed by N point" for every row, and the
"Idle CPU by process and thread" step gives each run's breakdown (Gecko's
own CPU counters, `ChromeUtils.requestProcInfo`) to find where it goes.
December 2026, three jobs per row: six sites met it in two jobs (2 % and
2.6 % against 2.4 and 3.4 % allowed) and missed it by 0.1 point in the
third; twenty sites missed it by 3.1 points (12.6 % against Brave's
8.5 %), the time going to the main process's and YouTube's main threads,
Safe Browsing's URL classifier and the gamepad thread.

## Linux (PSS of the whole process group)

*Paused since December 2026 ([PLATFORMS.md](PLATFORMS.md)): these rounds
are kept for the record; the lab runs on Windows only.*

Round 1 (December 2026): extreme, uBlock's standard lists, small caches, one process per site, fewer GC threads and site isolation off were all within the noise (1.56 x Brave); only the JS heap settings gained (1.49 x).

Round 2: those settings again (1.51 x, now shipped in saver); a smaller nursery, one WebRender thread and no Ion gave nothing more.

Round 3 (Brave drawn at 1366 x 768 like OxideFox; it was 800 x 600): smaller WebRender tiles or surfaces nothing.

Round 4: a first memory pass after 30 s 1.30 x (1.21 x in round 3; after 20 s, during the loads, 1.47 x; after 60 s, past the measure, 1.47 x), extreme with it 1.18 x: 30 s is now the default. On warm profiles uBlock's background page did not start: the bench rewrote the extension UUIDs at every start (fixed).

Round 5: every figure is also taken again 45 s later, for both browsers.

Round 5 (45 s later): fresh profiles grew back (saver 1,014 MB, then 1,291 MB; Brave 838 then 752 MB) while uBlock fetched and compiled the lists it does not ship.

Round 6, with a second start-up pass at 120 s, figures again 150 s later: fresh saver 1.21 x then 1.31 x, extreme 1.26 then 1.28, uBlock's default lists 1.16 then 1.26; warm saver 1.03 x and extreme 0.98 x once settled.

Round 7, twenty sites, settled: warm saver 0.78 x (1,753 vs 2,246 MB), warm extreme 0.71 x; fresh saver 1.39 x, fresh extreme 1.14 x; no spare privileged process (6 sites) within the noise. Those warm figures were wrong: Brave's kept profile reopened the previous run's tabs (14 tabs on its second launch). With that fixed (reference set, same commit): used profile, six sites, saver 1.14 x then 1.26 x settled (864 / 756, 855 / 679 MB); twenty sites 1.28 x then 1.26 x; new profile 1.29 / 1.36 and 1.45 / 1.42.

Round 8: the language detector's worker (17 MB in the main process, kept all session) released by every memory pass; on a used profile, three more levers.

Round 8 (used profile, six sites, settled): shipped 856 / 660 MB (1.30 x); uBlock's default lists 825 (1.25 x); extreme 803 (1.19 x); extensions in the main process 840 (1.28 x, and less safe: not shipped); the detector's worker left the report but the total did not move. uBlock Origin's own process: 130 MB.

Round 9: uBlock Origin Lite instead (its filters run inside Gecko, declarativeNetRequest; no page kept running), and no blocker at all, to know what the blocker costs.

Round 9 (same, settled): uBlock Origin Lite 797 / 679 MB (1.17 x; idle 502 MB instead of 627), new profile 1.20 x, twenty sites 1.30 x, with extreme 745 / 656 (1.14 x); no blocker 824 (1.24 x: ads fill the pages). Lite blocks less: not the default.

Round 10 (used profile, six sites, settled): within the noise (±40 MB between identical runs), so not shipped: background dirty pages freed 894 MB, background heap-minimize 893, no larger foreground page cache 856, both 892 (shipped 896); twenty sites with both 1.28 x.

Round 11 (used profile, settled): browsing (two links followed in each of six tabs) 923 vs Brave 1,184 MB, 0.78 x: Brave keeps the pages left behind; Gecko's back-forward cache limited to 2 pages or none changed nothing (964, 958). Idle CPU once settled about 1 % of one core for both. Windows (private working set): 1.65 to 1.97 x, and Brave halves untouched (430 -> 223 MB) as Chromium empties background renderers' working sets.

Round 12: the launcher now does that on Windows for the content processes Gecko keeps at idle priority; Linux browsing, new profile.

Round 12 (settled): browsing, new profile 1,030 vs 1,143 MB (0.90 x); saver, six sites, used profile 896 / 679 (1.32 x). Windows with the trimmer: six sites used 290 / 215 (1.35 x, was 1.95), twenty 879 / 970 (0.91 x), browsing 454 / 553 (0.82 x); commit unchanged (874 / 493).

Round 13: blocker = "lite" as shipped (uBlock Origin Lite set up by OxideFox's own policies, not an administrator's).

Round 13 (settled): blocker lite, used profile 801 / 666 MB (1.20 x), new profile 856 / 712 (1.20 x; saver 960 / 710, 1.35 x). The blocker-settled pass never fired (2 passes).

Round 14 (settled): lite, twenty sites, used profile 1,722 / 1,373 MB (1.25 x).

Round 15: Linux browsing again (the Windows change below does nothing here).

Round 16 (December 2026, used profile, six sites, settled): the Remote Settings worker (79 MB in the main process in the memory report) allowed to exit after 2 s idle instead of 30 s: 936 MB vs 937 shipped (Brave 773 / 703), within the noise, not shipped. The lab now takes 7 min (four rows, pairs in parallel).

## Windows 11 (private working set of the whole process tree)

Round 13 (settled, private working set): saver used 398 / 208 (1.91 x; round 12 gave 290 / 215); background heap-minimize 411 / 221 (nothing); lite used 294 / 227 (1.30 x), lite new 361 / 240 (1.50 x); saver new 460 / 267. Commit: the main process 300-410 MB against Brave's browser process 100 MB.

Round 14 (settled): blocker watch on 414 / 216 and 421 / 212, off 396 / 226 and 408 / 212: noise, not the watch; round 12's 290 was a lucky run (typical ~405, was 434 before the trimmer). Two style threads 417 (nothing). uBlock's process keeps 160-172 MB private at normal priority.

Round 15: the engine script names the resting extension process to the launcher, which empties its working set too. Twenty sites 733 / 889 (0.82 x, was 879 / 970), uBlock's process 7 MB private; browsing 455 / 528 (0.86 x); six sites 414 and 413 (not quiet for a minute within 150 s, still 160 MB private).

Round 17 (December 2026, every job under two minutes; settled = 45 s after the start, all tabs opened together): six sites 832 / 422 (1.97 x), twenty sites 1,908 / 1,232 (1.55 x; round 15 read 0.82 x at 150 s, once the trimmer had emptied the resting tabs and uBlock's process), browsing 806 / 992 (0.81 x). Up to 18 background working sets emptied per run, but only the start-up memory pass had run. Earlier rounds' ratios stand for a browser left alone for a few minutes; round 17's are for the first 45 seconds.

Round 18 (same 45 s settle; both browsers now follow the browsing chains side by side, each in its own tab, and Brave's tabs are opened one DevTools request after the other: sent together, Brave kept only 12 to 18 of its 21 tabs, a run that was discarded): six sites 798 / 422 (1.89 x), twenty sites 1,849 / 1,202 (1.54 x), browsing 862 / 908 (0.95 x). Every pair job under two minutes.

Round 19: the used profiles travel to the pair jobs without either browser's HTTP and compiled-script caches (about 270 MB to download per job, up to 46 s on a slow runner); cookies, site storage and uBlock Origin's compiled lists still travel. Both browsers lose the same kinds of cache.

Round 20 (December 2026, Linux paused: Windows only from now on; idle CPU now read on Windows too, from every process's CPU time): six sites 813 / 426 MB settled (1.91 x), twenty sites 1,930 / 1,307 (1.48 x), browsing 841 / 916 (0.92 x). Idle CPU once settled, OxideFox vs Brave: 6.2 % vs 0.8 % of one core (six sites), 25 % vs 13 % (twenty), 2.6 % vs 5.2 % (browsing). Where the six-site gap sits (memory report, run 1): uBlock Origin's extension process (its background page 238 MB and 126 MB of strings in that run, about 160 MB in the others: Brave's blocker is built into its browser process), and in the main process about 100 MB of software WebRender buffers (`gfx/webrender/swgl`): the CI runners have no GPU, so this part is a runner artefact that a PC with a graphics card does not pay. Both are noted, not changed: a lighter blocker is uBlock Origin Lite (round 13: 1.30 x on Windows), which blocks less and stays a setting.

Round 21 (one lever each, six sites; idle CPU also from Gecko's own process and thread times): background timers throttled after 3 s and up to a minute 824 / 428 MB (1.93 x; idle CPU 3.6 % vs 3.4 % shipped: nothing); reduced motion with animated images played once 797 / 423 (1.88 x; idle CPU 1.1 %, but the 5-second window was noisy); uBlock Origin's default lists instead of the maximum set 745 / 417 (1.79 x, about 120 MB less than shipped 868 / 436); no idle process kept for Firefox's own about: pages 835 / 423 (13 processes instead of 14; within the noise, but nothing is lost: now in saver). Where OxideFox's idle CPU goes once settled: the main process (main thread about 1.5 %, the storage thread QuotaManager IO 1.4 to 2.1 %, a task thread 0.7 %); the web pages' processes stay near 0.1 % each. The French language packs were missing from the engine since Gecko 162.0.1 (fixed). The idle window is now 15 s instead of 5 s.

Round 22 (idle CPU over 15 s): shipped 869 / 456 MB (1.91 x, idle CPU 3.9 % vs 2.7 %); the maximum lists without AdGuard's general, cookie, social, widget, mobile-banner and other-annoyance lists, which mostly repeat EasyList's, 744 / 417 (1.78 x: about 125 MB less, as much as uBlock's default lists, while keeping the cookie, annoyance, phishing and URL-tracking protection): now the maximum set. Reduced motion with animated images played once 722 / 414 (1.74 x) and an idle CPU of 0.5 % against Brave's 0.8 %: what moves on screen is what OxideFox's idle CPU was spent on.

Round 23 (shipped now has the lighter maximum lists): shipped 795 / 421 MB (1.89 x; idle CPU 4.2 % vs 1.3 %); reduced motion alone 801 / 434 (1.85 x, idle CPU 3.3 %: not this half); animated images played once alone 693 / 418 (1.66 x, idle CPU 1.7 % vs 1.1 %): Gecko keeps every decoded frame of an animation under 20 MB and draws them for ever, in software on these GPU-less runners. Twenty sites: uBlock Origin's background page used 14 % of a core in one run (0.6 % in round 22): it filters every request the twenty pages keep making.

Round 24: shipped 777 / 419 MB (1.85 x; idle CPU 5.4 % vs 1.1 %); animated images played once 697 / 413 (1.69 x; idle CPU 1.8 % vs 1.3 %), confirmed: now in saver (the content process of the page with the animations and the main process each about 40 MB lighter); every animation kept looping but decoded a few frames at a time above 1 MB 788 / 434 (1.82 x; idle CPU 1.9 %): not the memory, not shipped.

Round 25 (two lab runs, animated images played once now shipped, the prefs each row ran with now printed and checked): six sites shipped 798 then 694 / 420, 417 MB (1.90 x, then 1.66 x); with unseen decoded images dropped after 10 s 826, 793 (and 1,892, 1,898 with twenty sites against 1,848, 1,864 shipped); with an 8 MB memory cache 735, 805: neither shipped. Every one of these rows ran with animated images played once, yet six-site jobs land either near 695 MB or near 800 MB (the main process about 60 MB and the largest tab about 55 MB apart), so one job per row cannot show a gain under about 100 MB: the "once" gain is real in half of the six runs, about even in the others. Idle CPU with twenty sites: Gecko's gamepad thread used 0.9 % of a core polling for controllers with none attached.

Round 26: the gamepad API off 746 MB with six sites, 1,867 with twenty (against 1,847 shipped; idle CPU 10.4 % against 10.1 %): no gain, not shipped. The shipped six sites in two jobs of the same run: 750 and 794 MB (1.63 x and 1.92 x Brave), the same two-level spread as round 25 (the largest tab 160 or 206 MB, whatever the row). Browsing 811 / 908 MB (0.89 x).

Round 27, read with the prefs now printed: two of its rows changed nothing or the wrong way, since saver already keeps 2 pages for back/forward and already lets JavaScript heaps grow only 10 % when quiet (the "20 %" row loosened it: 828 MB against 743). Background-tab timers given a third of their CPU budget, twenty sites: 1,769 MB against 1,785 and idle CPU 7.9 % against 10.4 %, one job each: measured again in round 28. Browsing 1,113 / 942 MB in one job (a 442 MB tab), 839 / 933 in the other: the browsing chains vary as much as the six sites.

Round 28: background-tab timers given a third of their CPU budget, twenty sites in two jobs: 1,844 and 1,989 MB, idle CPU 15.7 % and 14.3 % against 1,825 MB and 13.1 % shipped; six sites 734 MB and 1.4 % against 792 MB and 1.7 %: round 27's CPU gain did not come back, not shipped. Where rounds 21 to 28 leave OxideFox against Brave on Windows (saver, uBlock Origin, used profile): six sites 694 to 800 MB against about 420 (1.63 x to 1.92 x, from 1.91 x to 1.99 x before), twenty sites 1,785 to 1,864 MB against 1,185 to 1,277 (1.40 x to 1.56 x), browsing even to lighter (0.87 x to 1.01 x). What is left of the gap is the engine's own: the main process (about 300 MB private against Brave's 100, a third of it software WebRender on GPU-less runners) and uBlock Origin's extension process (130 to 175 MB).

Round 29 (the memory report now sums what each extension holds in its own process, in the main process and inside the pages; the shipped six sites run in three jobs of the same run): six sites shipped 795, 805 and 821 MB settled against 416 to 430 (1.85 x to 1.97 x; median 805 MB, 1.88 x). The OxideFox extension (the HUD) holds about 2 MB in the extension process and 0.4 MB in the six pages together (1.4 MB with twenty): loading it on every page costs nothing measurable, so it stays. uBlock Origin holds 45 to 83 MB in its background page, and 272 MB in one run: the extension process's spread comes from it. The Remote Settings worker (66 to 70 MB in the main process when it is alive, absent from the report in the other runs) allowed to exit after 5 s idle: 796 MB, same as shipped and the worker still alive at the report (as on Linux in round 16): not shipped, and not to be tried again. A lab test now refuses a row that measures a pref saver already ships. A second run of the same rows: six sites 756, 772 and 819 MB against 419 to 468 (median 772 MB, 1.62 x to 1.95 x), twenty sites 1,864 / 1,216 (1.53 x), browsing 804 / 900 (0.89 x); the HUD again 1.8 to 2 MB in its process and 0.4 MB in the pages, uBlock Origin 41 to 98 MB.

Round 30 (U03, three jobs a row, twenty sites): uBlock Origin made quiet through its managed policy (no toolbar-icon badge, which it recomputes on every blocked request, and no request totals saved every 23 s; `showIconBadge` false, `requestStatsDisabled`) settled at 1,819 to 1,948 MB against 1,740 to 1,936 shipped, idle CPU 11.5 % against 8.7 %: no gain, not shipped. What the round showed instead: uBlock's own process holds about 45 MB of JavaScript (the `extension` process 136 to 144 MB in all) and uses 0.1 to 0.6 % of a core at rest; the main process (2.3 to 6.6 %) and the YouTube tab spend the rest. In the six-site jobs that missed the idle CPU target (7.5 and 9 % against 1.8 %), the main process's Safe Browsing threads (`URL Classifier`, `Classifier Update`) were updating their lists during the measured minute. Trimming or forking uBlock would not move these figures, so it stays as Mozilla signs and updates it.

Round 31 (32e1dc3, three jobs a row, twenty sites): the settled window (45 to 60 s) is when the trimmer empties the tabs that have spent 30 s in the background, and some of them are still working: they read their pages straight back. Idle CPU once settled, shipped trimmer 18.1 % of one core against Brave's 12.3 % (missed by 4.8 points; 15.4 % against 6.9 % in the run of a61e3dd); trimmer off 8.0 % against 11.1 % (met), settled 1,871 MB (1,833-1,893) against 1,973 (1,912-2,204), a verdict of 19 MB at least, i.e. noise by C02; resting processes only (under 2 % of one core between two looks, `GetProcessTimes`) 9.1 % against 8.6 % (met), 1,914 MB (1,790-1,957), no claim. Brave's own idle CPU varied from 8.6 to 12.3 % between rows of the same run.

Round 32 (f03bf99, the same "resting processes only" trimmer made the default, the old one as a lever row): the opposite. Shipped twenty sites 39.1 % of one core against Brave's 15.4 %, the extension process (uBlock and the HUD) at 16.4, 21.6 and 19.7 % in the three runs, settled memory scattered (1,275-2,065 MB); the old trimmer 14.6 % against 12.7 %, the extension process under 1 %, 1,822 MB (1,818-1,942). Six sites: the extension process at 17.4 % in one run of three, under 0.2 % in the others. The two runs disagree, so nothing is shipped: the default goes back to emptying every background process, and both other modes stay as lever rows (`--trim off`, `--trim quiet`) until several runs agree. What keeps uBlock's process busy in those runs (a list update 37 s after the start, U06, would fit the timing) is not known yet.

Round 33 (T03: the lab's manual rows against the runner's own Edge, Chrome and Firefox, each as it ships, no blocker added, its used profile warmed like Brave's; runs 49950511072 on c76e651, and 49953827713 and 49954818151 for Firefox after three fixes to its path: Marionette's chrome access, a kept profile stopped by force asking the safe-mode question, `--version` timing out). Settled medians, three jobs a row. Six sites: OxideFox 754 MB against Chrome 894 (0.84 x), 828 against Edge 977 (0.85 x), 762 and 739 against Firefox 161.0.1's 1,156 and 1,113 (0.66 x both runs). Twenty sites: 1,982 against Chrome 1,406 (1.41 x), 1,540 against Edge 1,735 (0.89 x), 1,926 and 2,003 against Firefox's 2,265 and 2,268 (0.85 x and 0.88 x). Ranges, six sites: OxideFox 616-841 against Edge 913-1,046 and 737-776 against Firefox 1,106-1,243 (claimed: no overlap); 741-761 against Chrome 419-911 (one Chrome job low: not claimed). In every twenty-site row one OxideFox job of three settled near 1,000 MB (904 to 1,064, the others 1,540 to 2,136), which widens its range: against Edge (1,583-1,745) and Chrome (1,402-1,409) the ranges overlap, so neither is claimed, Chrome's lead in the median included. A fourth Firefox run (49957851724 on a6d5b03, after a second start was added for the one start in six that never opened Marionette, and updates kept off during the measure; all six jobs ran): six sites 758 MB (727-965) against 1,111 (1,024-1,127), 0.68 x; twenty sites 1,846 (904-1,907) against 2,098 (2,080-2,115), 0.88 x. Against stock Firefox the twenty-site ranges do not overlap in two runs of three (1,050-2,051 against 2,265; 904-1,907 against 2,080-2,115; the other 1,001-2,136 against 2,109-2,289). Idle CPU once settled, six sites: OxideFox 1.3 to 6.4 % of one core, Chrome 11.2, Edge 4.9, Firefox 12.5 to 13.3; twenty sites: OxideFox 19 to 39 %, Chrome 17.6, Edge 27.3, Firefox 5.9 to 15.4 (the twenty-site idle CPU is noisy for every browser). Brave in the same run: six sites 779 / 421 MB (1.85 x), twenty 1,936 / 1,285 (1.51 x), browsing 779 / 897 (0.87 x). The old Linux single runs (Chrome 1,146 / 1,662 MB, Edge 1,207 / 1,759, Firefox 1,413 / 2,853) are replaced by these in the README and COMPARISON.md.
