import { test } from "node:test";
import assert from "node:assert/strict";
import { CPU_TARGET_POINTS, cpuTarget, median, parseLab, summarize, summaryJson } from "../../scripts/memory-lab.mjs";

const LOG = [
  'browser-e2e: memory-bench saver+ublock [run 1] start-up: HUD connected after 2.1 s, idle {"processes":6,"pssMb":1062,"rssMb":1500}',
  'browser-e2e: memory-bench saver+ublock [run 1] 6 sites {"processes":13,"pssMb":1358,"rssMb":2000}',
  "browser-e2e: memory-bench Brave is Brave/1.80",
  'browser-e2e: memory-bench Brave 6 sites (6 tabs) {"processes":24,"pssMb":771,"rssMb":2500}',
  'browser-e2e: memory-bench extreme+ublock(standard lists) 6 sites {"processes":9,"pssMb":1200,"rssMb":2000}',
  'browser-e2e: memory-bench Brave 6 sites (6 tabs) {"processes":24,"pssMb":800,"rssMb":2500}',
  'browser-e2e: memory-bench Brave 6 sites (6 tabs) {"processes":0,"pssMb":0,"rssMb":0}',
  'browser-e2e: memory-bench saver+ublock [warm-up 1] 6 sites {"processes":13,"pssMb":3000,"rssMb":2000}',
  'browser-e2e: memory-bench Brave [warm-up 1] 6 sites (6 tabs) {"processes":24,"pssMb":3000,"rssMb":2500}',
].join("\n");

test("median of odd, even and empty lists", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 5]), 3);
  assert.equal(median([]), null);
});

test("lab logs split OxideFox and Brave, skip empty figures", () => {
  const lab = parseLab(LOG);
  assert.deepEqual(lab.oxidefox, [1358, 1200]);
  assert.deepEqual(lab.brave, [771, 800]);
  assert.deepEqual(lab.idle, [1062]);
  assert.deepEqual(lab.processes, [13, 9]);
});

test("the summary gives the medians and the ratio", () => {
  const [ox, brave] = summarize(LOG, "lever");
  assert.match(ox, /^lever: OxideFox 1279 MB/);
  assert.match(brave, /OxideFox\/Brave 1\.63$/);
  assert.match(brave, /tabs 6, 6\)/);
  assert.match(summarize("", "none")[1], /n\/a$/);
  assert.equal(summarize(LOG, "lever").length, 2);
  const stopped = summarize(`${LOG}\nbrowser-e2e: memory-bench saver [run 2] uBlock background stopped after 30 s\nbrowser-e2e: memory-bench saver [warm-up 1] uBlock background stopped after 30 s`, "lever");
  assert.match(stopped[2], /not running in 1 measured run/);
  const settled = summarize(`${LOG}\nbrowser-e2e: memory-bench saver+ublock [run 1] 6 sites, settled 45 s later {"processes":13,"pssMb":900}\nbrowser-e2e: memory-bench Brave [run 1] 6 sites, settled 45 s later {"processes":24,"pssMb":800}`, "lever");
  assert.equal(settled[2], "settled: OxideFox 900 MB (900-900, 1 jobs), Brave 800 MB (800-800); OxideFox/Brave 1.13 (under 3 jobs: not enough to claim anything)");
  assert.deepEqual(parseLab(LOG).oxidefox, [1358, 1200]);
});

test("Windows: a process tree's private working set, through an exited parent", async () => {
  const { windowsTreeFromRows, parseLab } = await import("../../scripts/memory-lab.mjs");
  const MB = 1048576;
  const rows = [
    { IDProcess: 0, CreatingProcessID: 0, WorkingSetPrivate: 999 * MB, WorkingSet: 999 * MB },
    // 10: the launcher; 11: the engine; 13 started by 12, which exited.
    { IDProcess: 10, CreatingProcessID: 4, WorkingSetPrivate: 5 * MB, WorkingSet: 9 * MB },
    { IDProcess: 11, CreatingProcessID: 10, WorkingSetPrivate: 200 * MB, WorkingSet: 300 * MB },
    { IDProcess: 13, CreatingProcessID: 12, WorkingSetPrivate: 50 * MB, WorkingSet: 80 * MB },
    { IDProcess: 12, CreatingProcessID: 11, WorkingSetPrivate: 0, WorkingSet: 0 },
    { IDProcess: 20, CreatingProcessID: 4, WorkingSetPrivate: 700 * MB, WorkingSet: 700 * MB },
  ];
  assert.deepEqual(windowsTreeFromRows(rows, 10), { processes: 4, privateMb: 255, workingSetMb: 389, commitMb: 0 });
  rows[2].PrivateBytes = 400 * MB;
  assert.equal(windowsTreeFromRows(rows, 10).commitMb, 400);
  const commands = new Map([
    [10, "C:\\OxideFox\\oxidefox.exe launch"],
    [11, '"C:\\OxideFox\\gecko\\firefox.exe" -profile p'],
    [13, "C:\\OxideFox\\gecko\\firefox.exe -contentproc -isForBrowser -prefsHandle 1 {a} 13 tab"],
  ]);
  assert.deepEqual(windowsTreeFromRows(rows, 10, commands).largest, ["firefox 400/200", "oxidefox 0/5", "tab 0/50", "? 0/0"]);
  const { processKind } = await import("../../scripts/memory-lab.mjs");
  assert.equal(processKind('"C:\\Brave\\brave.exe" --type=renderer --lang=en'), "renderer");
  assert.equal(processKind("firefox.exe -contentproc 5 gpu"), "gpu");
  assert.equal(processKind(""), "?");
  const settledLine = 'browser-e2e: memory-bench saver+ublock [run 1] 6 sites, settled 150 s later {"processes":14,"privateMb":290,"commitMb":874,"largest":["firefox 400/150","tab 90/20"]}';
  assert.equal(parseLab(settledLine).largestOxidefox, "firefox 400/150, tab 90/20");
  const passes = parseLab("browser-e2e: memory-bench saver+ublock [run 1] memory passes once settled: 3 blocker-settled\nbrowser-e2e: memory-bench saver+ublock [warm-up 1] memory passes once settled: 2 startup-late");
  assert.deepEqual([passes.passes, passes.lastPasses], [[3], ["blocker-settled"]]);
  // The lab reads the private working set where there is no PSS.
  const lab = parseLab('browser-e2e: memory-bench saver+ublock [run 1] 6 sites {"processes":12,"privateMb":700,"workingSetMb":1500}\nbrowser-e2e: memory-bench Brave [run 1] 6 sites (7 tabs) {"processes":20,"privateMb":650,"workingSetMb":2000}');
  assert.deepEqual([lab.oxidefox, lab.brave], [[700], [650]]);
});


test("idle CPU once settled, per browser", () => {
  const log = [
    "browser-e2e: memory-bench saver+ublock [run 1] 6 sites, idle CPU 4.5% of one core",
    "browser-e2e: memory-bench saver+ublock [warm-up 1] 6 sites, idle CPU 90.0% of one core",
    "browser-e2e: memory-bench Brave [run 1] 6 sites, idle CPU 2.25% of one core",
    "browser-e2e: memory-bench saver+ublock [run 2] 6 sites, idle CPU 5.5% of one core",
  ].join("\n");
  const lab = parseLab(log);
  assert.deepEqual([lab.cpuOxidefox, lab.cpuBrave], [[4.5, 5.5], [2.25]]);
  assert.ok(summarize(log, "x").some((l) => l === "idle CPU once settled: OxideFox 5%, Brave 2.3% of one core"));
  assert.ok(summarize(log, "x").includes("idle CPU target missed by 1.7 point: OxideFox 5% > Brave + 1 point (3.3%)"));
});

test("the idle CPU target is Brave's median plus one point", () => {
  assert.equal(CPU_TARGET_POINTS, 1);
  assert.equal(cpuTarget([], [1]), null);
  assert.equal(cpuTarget([1], []), null);
  assert.equal(cpuTarget([2.5, 3.5, 2.3], [1, 1.2, 1.4]), "idle CPU target missed by 0.3 point: OxideFox 2.5% > Brave + 1 point (2.2%)");
  assert.equal(cpuTarget([2.1], [1.1]), "idle CPU target met: OxideFox 2.1% <= Brave + 1 point (2.1%)");
  assert.equal(cpuTarget([0], [2.3]), "idle CPU target met: OxideFox 0% <= Brave + 1 point (3.3%)");
  assert.equal(cpuTarget([2.4, 2.6], [1.2, 1.4]), "idle CPU target missed by 0.2 point: OxideFox 2.5% > Brave + 1 point (2.3%)");
});

test("Brave's idle memory is told apart from OxideFox's", () => {
  const log = [
    'browser-e2e: memory-bench saver+ublock [run 1] start-up: HUD connected after 2.1 s, idle {"processes":6,"pssMb":630,"rssMb":900}',
    'browser-e2e: memory-bench Brave [run 1] start-up: idle {"processes":9,"pssMb":310,"rssMb":900}',
    'browser-e2e: memory-bench Brave [run 1] 6 sites (7 tabs) {"processes":24,"pssMb":700,"rssMb":2500}',
  ].join("\n");
  const lab = parseLab(log);
  assert.deepEqual([lab.idle, lab.idleBrave], [[630], [310]]);
  assert.match(summarize(log, "x")[1], /; idle 310 MB\)/);
});

test("the Windows commit once settled is reported apart", () => {
  const log = [
    'browser-e2e: memory-bench saver+ublock [run 1] 6 sites, settled 150 s later {"processes":12,"privateMb":300,"workingSetMb":900,"commitMb":800}',
    'browser-e2e: memory-bench Brave [run 1] 6 sites, settled 150 s later {"processes":20,"privateMb":200,"workingSetMb":900,"commitMb":700}',
  ].join("\n");
  assert.ok(summarize(log, "x").includes("commit once settled (Windows): OxideFox 800 MB, Brave 700 MB"));
});

test("the launcher's Windows working-set trims are counted", () => {
  const log = [
    "oxidefox: memory: 3 background tab process(es) gave their working set back (3 in all, 0 refused)",
    "oxidefox: memory: 2 background tab process(es) gave their working set back (5 in all, 1 refused)",
    "oxidefox: memory: 1 background tab process(es) gave their working set back (1 in all, 0 refused)",
  ].join("\n");
  const lab = parseLab(log);
  assert.deepEqual([lab.workingSetTrims, lab.workingSetRefused], [5, 1]);
  assert.ok(summarize(log, "x").includes("Windows: up to 5 background working sets emptied in a run (1 refused)"));
});

test("Windows: the browser's ports beyond loopback", async () => {
  const { exposedListeners } = await import("../../scripts/memory-lab.mjs");
  const processes = [
    { ProcessId: 10, ParentProcessId: 4, Name: "oxidefox-cli.exe" },
    { ProcessId: 11, ParentProcessId: 10, Name: "firefox.exe" },
    { ProcessId: 13, ParentProcessId: 12, Name: "firefox.exe" },
    { ProcessId: 20, ParentProcessId: 4, Name: "svchost.exe" },
  ];
  const listeners = [
    { LocalAddress: "127.0.0.1", LocalPort: 9477, OwningProcess: 10 },
    { LocalAddress: "::1", LocalPort: 2828, OwningProcess: 11 },
    { LocalAddress: "0.0.0.0", LocalPort: 135, OwningProcess: 20 },
  ];
  assert.deepEqual(exposedListeners(processes, listeners, 10), { listening: 2, exposed: [] });
  listeners.push({ LocalAddress: "0.0.0.0", LocalPort: 5000, OwningProcess: 13 }, { LocalAddress: "::", LocalPort: 5001, OwningProcess: 10 });
  // 13's parent 12 is unknown (exited): 13 is not linked to the tree.
  assert.deepEqual(exposedListeners(processes, listeners, 10), { listening: 3, exposed: ["oxidefox-cli.exe :::5001"] });
  processes.push({ ProcessId: 12, ParentProcessId: 11, Name: "firefox.exe" });
  assert.deepEqual(exposedListeners(processes, listeners, 10).exposed, ["firefox.exe 0.0.0.0:5000", "oxidefox-cli.exe :::5001"]);
});

test("Windows: CPU time of a process tree (idle CPU)", async () => {
  const { windowsTreeCpuSeconds } = await import("../../scripts/memory-lab.mjs");
  const processes = [
    { ProcessId: 10, ParentProcessId: 4, KernelModeTime: 1e7, UserModeTime: 2e7 },
    { ProcessId: 11, ParentProcessId: 10, KernelModeTime: 5e6, UserModeTime: 5e6 },
    { ProcessId: 12, ParentProcessId: 11, UserModeTime: 1e7 },
    { ProcessId: 20, ParentProcessId: 4, KernelModeTime: 9e9, UserModeTime: 9e9 },
  ];
  assert.equal(windowsTreeCpuSeconds(processes, 10), 5);
  assert.equal(windowsTreeCpuSeconds(processes, 99), null, "the browser is gone");
});

test("time to the first window, from Gecko's start-up timestamps", async () => {
  const { firstWindowSeconds } = await import("../../scripts/memory-lab.mjs");
  // The launcher started 1.2 s before Gecko; Gecko painted 2.34 s later.
  assert.deepEqual(firstWindowSeconds({ process: 10_000_000, firstPaint: 10_002_340 }, 9_998_800), { fromProcess: 2.3, fromLauncher: 3.5 });
  assert.equal(firstWindowSeconds({ process: 10_000_000, firstPaint: null }, 0), null, "no paint recorded");
  assert.equal(firstWindowSeconds(null, 0), null);
});

test("where idle CPU goes, from two Gecko process snapshots", async () => {
  const { procCpuBreakdown } = await import("../../scripts/memory-lab.mjs");
  const before = { processes: { "1|main": 1e9, "2|webIsolated=https://a": 0 }, threads: { "1|main|Renderer|7": 1e8, "2|webIsolated=https://a|DOM Worker|9": 0 } };
  const after = {
    processes: { "1|main": 1.5e9, "2|webIsolated=https://a": 2e8, "3|extension": 1e6 },
    threads: { "1|main|Renderer|7": 4e8, "2|webIsolated=https://a|DOM Worker|9": 1e8, "3|extension|DOM Worker|4": 1e8 },
  };
  const b = procCpuBreakdown(before, after, 10);
  // 0.5 s of CPU over 10 s = 5 % of one core; 1 ms over 10 s is dropped.
  assert.deepEqual(b.processes, [["main", 5], ["webIsolated=https://a", 2]]);
  assert.deepEqual(b.threads, [["main/Renderer", 3], ["webIsolated/DOM Worker", 1], ["extension/DOM Worker", 1]]);
  assert.equal(procCpuBreakdown(before, after, 0), null);
});


test("lab rows never measure a pref saver already sets (round 27 measured two)", async () => {
  const { readFileSync } = await import("node:fs");
  const rust = readFileSync(new URL("../../crates/oxidefox-cli/src/personalize/memory.rs", import.meta.url), "utf8");
  const start = rust.indexOf("pub fn memory_prefs(");
  const body = rust.slice(start, rust.indexOf("\n}\n", start));
  const shipped = new Set([...body.matchAll(/"([a-z][\w-]*(?:\.[\w-]+)+)"/g)].map((m) => m[1]));
  assert.ok(shipped.has("image.animation_mode") && shipped.has("browser.sessionhistory.max_total_viewers"), "memory_prefs parsed");
  const lab = readFileSync(new URL("../../.github/workflows/memory-lab.yml", import.meta.url), "utf8") + readFileSync(new URL("../../scripts/lab-rows.json", import.meta.url), "utf8");
  const measured = [...lab.matchAll(/--pref ([\w.-]+)=/g)].map((m) => m[1]);
  const again = measured.filter((name) => shipped.has(name));
  assert.deepEqual(again, [], "these prefs are already in memory_prefs: measure another value only with a comment saying so, or drop the row");
});

test("a lever is a gain only with three jobs a side and ranges that do not overlap", async () => {
  const { claim, range, MIN_JOBS } = await import("../../scripts/memory-lab.mjs");
  assert.equal(MIN_JOBS, 3);
  assert.equal(range([805, 756, 821]), "756-821");
  assert.equal(range([]), "n/a");
  const shipped = [756, 805, 821];
  assert.deepEqual(claim([690, 700, 740], shipped), { verdict: "gain", reason: "16 MB at least (lever 690-740, shipped 756-821)" });
  assert.deepEqual(claim([830, 840, 900], shipped), { verdict: "loss", reason: "9 MB at least (lever 830-900, shipped 756-821)" });
  // Round 25's mistake: two good jobs and one like the shipped row.
  assert.equal(claim([695, 700, 800], shipped).verdict, "no claim");
  assert.equal(claim([756, 700, 740], shipped).verdict, "no claim", "touching ranges overlap");
  assert.equal(claim([830, 821, 900], shipped).verdict, "no claim");
  assert.match(claim([690, 700], shipped).reason, /fewer than 3 jobs \(lever 2, shipped 3\)/);
  assert.equal(claim([690, 700, 710], [756, 805]).verdict, "no claim");
});

test("the JSON summary carries the settled figures, the CPU and the claim rule (A08)", () => {
  const settled = (who, mb, run) => `browser-e2e: memory-bench ${who} [run ${run}] 6 sites, settled 45 s later {"processes":13,"pssMb":${mb}}`;
  const cpu = (who, pct, run) => `browser-e2e: memory-bench ${who} [run ${run}] 6 sites, idle CPU ${pct}% of one core`;
  const log = [
    settled("saver+ublock", 800, 1), settled("saver+ublock", 760, 2), settled("saver+ublock", 820, 3),
    settled("Brave", 430, 1), settled("Brave", 440, 2), settled("Brave", 420, 3),
    cpu("saver+ublock", 2.5, 1), cpu("Brave", 2.0, 1),
  ].join("\n");
  const json = summaryJson(log, "windows-saver-6", "saver, 6 sites");
  assert.deepEqual(json, {
    id: "windows-saver-6",
    name: "saver, 6 sites",
    against: "Brave",
    jobs: 3,
    oxidefox: { median: 800, min: 760, max: 820, cpu: 2.5, commit: null },
    brave: { median: 430, min: 420, max: 440, cpu: 2, commit: null },
    ratio: 1.86,
    claimable: true,
    cpuTargetMet: true,
    blockerStopped: 0,
  });
  const empty = summaryJson("", "x", "x");
  assert.equal(empty.ratio, null);
  assert.equal(empty.claimable, false);
  assert.equal(empty.cpuTargetMet, null);
  assert.equal(empty.oxidefox.min, null);
  // Round-trips through JSON: what the workflow writes is what a reader gets.
  assert.deepEqual(JSON.parse(JSON.stringify(json)), json);
});

test("the command line: the file first or last, with or without --name and --json", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "lab-cli-"));
  const log = join(dir, "lab.log");
  writeFileSync(log, LOG);
  const { fileURLToPath } = await import("node:url");
  // fileURLToPath, not .pathname: "/D:/a/..." is no path on Windows.
  const script = fileURLToPath(new URL("../../scripts/memory-lab.mjs", import.meta.url));
  const run = (...args) => execFileSync(process.execPath, [script, ...args], { encoding: "utf8" });
  assert.match(run(log), /^lever: OxideFox 1279 MB/);
  assert.match(run(log, "--name", "six"), /^six: OxideFox 1279 MB/);
  assert.match(run("--name", "six", log), /^six: OxideFox 1279 MB/);
  const json = JSON.parse(run(log, "--name", "six", "--json", "windows-saver-6"));
  assert.equal(json.id, "windows-saver-6");
  assert.equal(json.name, "six");
  assert.throws(() => run("--json", "x"), /usage/);
});

test("T03: the lab names the browser OxideFox is measured against (Edge, Chrome, Firefox)", async () => {
  const { COMPARED } = await import("../../scripts/memory-lab.mjs");
  assert.deepEqual([...COMPARED], ["Brave", "Edge", "Chrome", "Firefox"]);
  for (const vs of ["Edge", "Chrome", "Firefox"]) {
    const log = [
      `browser-e2e: memory-bench saver+ublock [run 1] 6 sites, settled 45 s later {"processes":13,"privateMb":780}`,
      `browser-e2e: memory-bench ${vs} [run 1] 6 sites, settled 45 s later {"processes":20,"privateMb":1100}`,
      `browser-e2e: memory-bench saver+ublock [run 1] 6 sites, idle CPU 5.0% of one core`,
      `browser-e2e: memory-bench ${vs} [run 1] 6 sites, idle CPU 3.0% of one core`,
      `browser-e2e: memory-bench ${vs} [run 1] 6 sites (6 tabs) {"processes":20,"privateMb":1000}`,
    ].join("\n");
    const lab = parseLab(log);
    assert.equal(lab.against, vs);
    assert.deepEqual(lab.settledOxidefox, [780]);
    assert.deepEqual(lab.settledBrave, [1100]);
    const lines = summarize(log, "row");
    assert.match(lines[1], new RegExp(`^${vs} 1000 MB .*OxideFox/${vs} n/a$`));
    assert.ok(lines.some((l) => l === `settled: OxideFox 780 MB (780-780, 1 jobs), ${vs} 1100 MB (1100-1100); OxideFox/${vs} 0.71 (under 3 jobs: not enough to claim anything)`));
    assert.ok(lines.some((l) => l.startsWith(`idle CPU target missed by 1 point: OxideFox 5% > ${vs} + 1 point`)));
    const json = summaryJson(log, "row-id", "row");
    assert.equal(json.against, vs);
    assert.equal(json.ratio, 0.71);
  }
  assert.equal(parseLab(LOG).against, "Brave");
});

test("the lab's rows live in scripts/lab-rows.json: unique ids, known workloads and browsers, Edge/Chrome/Firefox manual only", async () => {
  const { readFileSync } = await import("node:fs");
  const { COMPARED } = await import("../../scripts/memory-lab.mjs");
  const { rows } = JSON.parse(readFileSync(new URL("../../scripts/lab-rows.json", import.meta.url), "utf8"));
  const ids = rows.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length, "row ids are unique");
  for (const row of rows) {
    assert.match(row.id, /^windows-[a-z0-9-]+$/, row.id);
    assert.ok(["six", "mixed20", "browse", "frozen"].includes(row.workload), row.id);
    assert.ok(COMPARED.includes(row.against), row.id);
    // Issue #2: the usual lab stays within five minutes; more browsers are a manual run.
    if (row.against !== "Brave") assert.equal(row.manual, true, `${row.id}: a row against another browser than Brave is manual`);
    // A manual row against Brave says why it is not in every run.
    else if (row.manual) assert.match(row._why ?? "", /[Mm]anual/, `${row.id}: why manual`);
  }
  for (const vs of ["Edge", "Chrome", "Firefox"]) assert.ok(rows.some((r) => r.against === vs && r.workload === "six"), vs);
  const workflow = readFileSync(new URL("../../.github/workflows/memory-lab.yml", import.meta.url), "utf8");
  assert.equal((workflow.match(/fromJSON\(needs\.rows\.outputs\.rows\)/g) ?? []).length, 2, "warm and measure read the same rows");
  assert.match(workflow, /more_browsers:/);
});

test("T03: stock Firefox lets the lab open its tabs together, or the log says they opened one by one", async () => {
  const { readFileSync } = await import("node:fs");
  const e2e = readFileSync(new URL("../../scripts/browser-e2e.mjs", import.meta.url), "utf8");
  const gecko = e2e.slice(e2e.indexOf('opt("compare-kind"'), e2e.indexOf("if (compareBinary) {"));
  assert.match(gecko, /MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1"/, "stock Firefox refuses chrome context without it");
  assert.match(gecko, /one by one instead/);
  assert.match(gecko, /"toolkit\.startup\.max_resumed_crashes", -1/, "a profile stopped by force must not hold the start on the safe-mode question");
  const lab = readFileSync(new URL("../../.github/workflows/memory-lab.yml", import.meta.url), "utf8");
  assert.match(lab, /opened together\|one by one/);
});

test("T03: the row names its browser even when that browser gave no figure", () => {
  const lab = parseLab("lab: against Firefox\nbrowser-e2e: memory-bench Firefox did not start (firefox.exe)\n");
  assert.equal(lab.against, "Firefox");
  assert.deepEqual(lab.brave, []);
  assert.equal(parseLab("lab: against Netscape\n").against, "Brave", "only a known browser");
});

test("T06: the memory gate fails on the median of three jobs, never on one", async () => {
  const { memoryGate, GATE_RATIOS } = await import("../../scripts/memory-lab.mjs");
  const row = (id, jobs, ox, brave, against = "Brave") => ({ id, against, jobs, oxidefox: { median: ox }, brave: { median: brave }, ratio: ox && brave ? Math.round((ox / brave) * 100) / 100 : null });
  const result = memoryGate([
    row("windows-saver-6", 3, 805, 430), // 1.87: within 2.2
    row("windows-saver-20", 3, 2400, 1290), // 1.86: over 1.8
    row("windows-browse", 2, 1200, 900), // two jobs only: skipped, whatever the ratio
    row("windows-saver-6-edge", 3, 828, 977, "Edge"), // not gated
    row("windows-saver-20-notrim", 3, 9999, 1000), // a lever, not gated
  ]);
  assert.deepEqual(result.passed, ["windows-saver-6: 1.87 <= 2.2"]);
  assert.equal(result.failed.length, 1);
  assert.match(result.failed[0], /^windows-saver-20: OxideFox\/Brave 1\.86 > 1\.8 \(median of 3 jobs/);
  assert.equal(result.skipped.length, 1);
  // Every gated row exists in the lab, and every ceiling clears the medians
  // measured so far (docs/MEMORY-LAB.md).
  const { readFile } = await import("node:fs/promises");
  const rows = JSON.parse(await readFile(new URL("../../scripts/lab-rows.json", import.meta.url), "utf8")).rows;
  for (const id of Object.keys(GATE_RATIOS)) assert.ok(rows.some((r) => r.id === id && r.against === "Brave" && !r.manual), id);
  assert.ok(GATE_RATIOS["windows-saver-6"] > 1.97 && GATE_RATIOS["windows-saver-20"] > 1.53 && GATE_RATIOS["windows-browse"] > 0.92);
  // The workflow runs it on the row summaries.
  const workflow = await readFile(new URL("../../.github/workflows/memory-lab.yml", import.meta.url), "utf8");
  assert.match(workflow, /node scripts\/memory-lab\.mjs --gate \$rows/);
});

test("A05: a lever is tried from the run form, without a commit, and only options pass", async () => {
  const { readFile } = await import("node:fs/promises");
  const { execFileSync } = await import("node:child_process");
  const yml = await readFile(new URL("../../.github/workflows/memory-lab.yml", import.meta.url), "utf8");
  assert.match(yml, /\n {6}lever:\n/);
  assert.match(yml, /\n {6}lever_workload:\n/);
  const script = yml.split("node -e '")[1].split("' >> \"$GITHUB_OUTPUT\"")[0];
  const rows = (env) => {
    try {
      return { out: execFileSync(process.execPath, ["-e", script], { env: { ...process.env, MORE: "", ONLY: "", LEVER_WORKLOAD: "mixed20", ...env }, cwd: new URL("../../", import.meta.url), stdio: ["ignore", "pipe", "pipe"] }).toString() };
    } catch (err) {
      return { error: String(err.stderr) };
    }
  };
  const parse = (r) => JSON.parse(r.out.replace(/^rows=/, ""));
  const shipped = parse(rows({ LEVER: "" }));
  assert.ok(shipped.length >= 5 && !shipped.some((r) => r.id === "windows-try"));
  const tried = parse(rows({ LEVER: " --trim  off ", ONLY: "try" }));
  assert.deepEqual(tried, [{ id: "windows-try", os: "windows", name: "try --trim off (mixed20)", workload: "mixed20", args: "--trim off", admin: "", against: "Brave" }]);
  assert.equal(parse(rows({ LEVER: "--trim off" })).length, shipped.length + 1, "beside the shipped rows");
  for (const bad of ["--trim off; rm -rf ~", "--trim $(id)", "trim", "--trim `id`", "--a b c"]) assert.match(rows({ LEVER: bad }).error ?? "", /not a lever/, bad);
});

test("H11/H12: the CI's memory job reads the cost of five start pages and of the sidebar", async () => {
  const { readFileSync } = await import("node:fs");
  const ci = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
  assert.match(ci, /- name: Cost of the start page and the sidebar\n {8}if: matrix\.check == 'memory'\n/);
  assert.match(ci, /--lab --hud-cost --memory-report 2>&1 \| tee hud-cost\.log \|\| true/, "a figure to read, never a failed CI");
  const e2e = readFileSync(new URL("../../scripts/browser-e2e.mjs", import.meta.url), "utf8");
  assert.match(e2e, /const hudCost = args\.includes\("--hud-cost"\);/);
  assert.match(e2e, /"oxidefox_oxidefox_dev-sidebar-action"/, "Gecko's command for the HUD's sidebar (id oxidefox@oxidefox.dev)");
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.equal(manifest.browser_specific_settings?.gecko?.id, "oxidefox@oxidefox.dev");
});
