#!/usr/bin/env node
/**
 * memory-lab.mjs — the summary of one Memory lab job: OxideFox's runs and
 * Brave's runs on the same runner, their medians and the ratio between
 * them (what .github/workflows/memory-lab.yml compares from lever to lever).
 *
 *   node scripts/memory-lab.mjs lab.log [--name "lever name"] [--json ROW_ID]
 *   node scripts/memory-lab.mjs --gate row.json...   (T06, exit 1 on a regression)
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * The median of a list of numbers, or null when it is empty.
 * @param {number[]} values
 * @returns {number | null}
 */
export function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * The figures of a lab log: OxideFox's (start-up idle, loaded) and Brave's,
 * in MB of PSS on Linux, of private working set on Windows (runs labelled
 * "warm-up" left out).
 * @param {string} text
 * blockerStopped counts the measured runs whose uBlock background page was
 * not running (their figure is not comparable: nothing was blocked).
 * diagnosis is the last measured run's explanation, when one was printed;
 * settledOxidefox and settledBrave are the --settle figures; braveTabs the
 * tabs Brave had open in each measured run (more than the sites plus one:
 * a previous session came back); cpuOxidefox and cpuBrave the idle CPU
 * once settled (% of one core); idleBrave Brave's memory before any site;
 * commitSettled* the Windows commit once settled; workingSetTrims and
 * workingSetRefused the most background working sets one run emptied (or
 * failed to) on Windows.
 * @returns {{ oxidefox: number[], idle: number[], brave: number[], processes: number[], blockerStopped: number, diagnosis: string, settledOxidefox: number[], settledBrave: number[], braveTabs: number[], cpuOxidefox: number[], cpuBrave: number[], idleBrave: number[], commitSettledOxidefox: number[], commitSettledBrave: number[], workingSetTrims: number, workingSetRefused: number, largestOxidefox: string, largestBrave: string, passes: number[], lastPasses: string[], against: string }}
 */
export function parseLab(text) {
  // The browser OxideFox is measured against (T03: Brave, or Edge, Chrome
  // or Firefox in a manual run); its figures land in the *Brave fields.
  const other = (name) => COMPARED.includes(name);
  // PSS on Linux; the private working set on Windows (no PSS there).
  const mb = (usage) => usage?.pssMb ?? usage?.privateMb;
  // Windows also tells the commit: kept apart, it is not what is compared.
  const commit = (usage, list) => Number.isFinite(usage?.commitMb) && list.push(usage.commitMb);
  const out = { oxidefox: [], idle: [], brave: [], processes: [], blockerStopped: 0, diagnosis: "", settledOxidefox: [], settledBrave: [], braveTabs: [], cpuOxidefox: [], cpuBrave: [], idleBrave: [], commitSettledOxidefox: [], commitSettledBrave: [], workingSetTrims: 0, workingSetRefused: 0, largestOxidefox: "", largestBrave: "", passes: [], lastPasses: [], against: "Brave" };
  const saw = (name) => {
    if (other(name)) out.against = name;
    return other(name);
  };
  for (const line of text.split(/\r?\n/)) {
    // The row's browser, written by the workflow: named even when that
    // browser gave no figure (it did not start, or its tabs failed).
    const row = /^lab: against (\S+)\s*$/.exec(line);
    if (row) {
      saw(row[1]);
      continue;
    }
    if (/uBlock background diagnosis/.test(line)) {
      if (!/\[[^\]]*warm-up/.test(line)) out.diagnosis = line.replace(/^.*?uBlock background diagnosis /, "");
      continue;
    }
    const blocker = /memory-bench .*? uBlock background (\S+)/.exec(line);
    if (blocker) {
      if (blocker[1] !== "running" && !/\[[^\]]*warm-up/.test(line)) out.blockerStopped += 1;
      continue;
    }
    const passes = /memory-bench .*memory passes once settled: (-?\d+) ?(\S*)/.exec(line);
    if (passes) {
      if (/\[[^\]]*warm-up/.test(line)) continue;
      out.passes.push(Number(passes[1]));
      if (passes[2]) out.lastPasses.push(passes[2]);
      continue;
    }
    const trims = /gave their working set back \((\d+) in all, (\d+) refused\)/.exec(line);
    if (trims) {
      out.workingSetTrims = Math.max(out.workingSetTrims, Number(trims[1]));
      out.workingSetRefused = Math.max(out.workingSetRefused, Number(trims[2]));
      continue;
    }
    // A run labelled "warm-up" only prepares a profile: not counted.
    if (/memory-bench [^[]*\[[^\]]*warm-up[^\]]*\]/.test(line)) continue;
    const cpu = /memory-bench (.+?)(?: \[[^\]]*\])? \d+ sites, idle CPU ([\d.]+)% of one core/.exec(line);
    if (cpu) {
      (saw(cpu[1]) ? out.cpuBrave : out.cpuOxidefox).push(Number(cpu[2]));
      continue;
    }
    const settled = /memory-bench (.+?)(?: \[[^\]]*\])? \d+ sites, settled \d+ s later (\{.*\})\s*$/.exec(line);
    if (settled) {
      const usage = JSON.parse(settled[2]);
      const isOther = saw(settled[1]);
      if (mb(usage)) (isOther ? out.settledBrave : out.settledOxidefox).push(mb(usage));
      commit(usage, isOther ? out.commitSettledBrave : out.commitSettledOxidefox);
      const key = isOther ? "largestBrave" : "largestOxidefox";
      if (!out[key] && Array.isArray(usage.largest)) out[key] = usage.largest.join(", ");
      continue;
    }
    const loaded = /memory-bench (.+?)(?: \[[^\]]*\])? \d+ sites (?:\((\d+) tabs\) )?(\{.*\})\s*$/.exec(line);
    if (loaded) {
      const usage = JSON.parse(loaded[3]);
      if (!mb(usage)) continue;
      if (saw(loaded[1])) {
        out.brave.push(mb(usage));
        if (loaded[2]) out.braveTabs.push(Number(loaded[2]));
      }
      else {
        out.oxidefox.push(mb(usage));
        out.processes.push(usage.processes);
      }
      continue;
    }
    const idle = /memory-bench (.+?)(?: \[[^\]]*\])? start-up: (?:.* )?idle (\{.*\})\s*$/.exec(line);
    if (idle) {
      const usage = JSON.parse(idle[2]);
      if (mb(usage)) (saw(idle[1]) ? out.idleBrave : out.idle).push(mb(usage));
    }
  }
  return out;
}

/** The browsers the lab may measure OxideFox against (`--compare-name`). */
export const COMPARED = Object.freeze(["Brave", "Edge", "Chrome", "Firefox"]);

/** Fewest measured jobs before a lab figure may back a claim. */
export const MIN_JOBS = 3;

/**
 * "min-max" of a list of numbers, or "n/a".
 * @param {number[]} values
 * @returns {string}
 */
export function range(values) {
  return values.length ? `${Math.min(...values)}-${Math.max(...values)}` : "n/a";
}

/** Idle CPU target (docs/MEMORY-LAB.md): at most Brave's plus this many points of one core. */
export const CPU_TARGET_POINTS = 1;

/**
 * Whether OxideFox's median idle CPU meets the target against Brave's.
 * @param {number[]} oxidefox shares of one core, in %
 * @param {number[]} brave
 * @returns {string | null}
 */
export function cpuTarget(oxidefox, brave, against = "Brave") {
  if (!oxidefox.length || !brave.length) return null;
  const tenth = (v) => Math.round(v * 10) / 10;
  // In tenths of a point: median() rounds an even count to a whole number.
  const mid = (values) => median(values.map((v) => Math.round(v * 10))) / 10;
  const ox = mid(oxidefox);
  const limit = tenth(mid(brave) + CPU_TARGET_POINTS);
  return ox <= limit
    ? `idle CPU target met: OxideFox ${ox}% <= ${against} + ${CPU_TARGET_POINTS} point (${limit}%)`
    : `idle CPU target missed by ${tenth(ox - limit)} point: OxideFox ${ox}% > ${against} + ${CPU_TARGET_POINTS} point (${limit}%)`;
}

/**
 * The lab's rule for claiming a gain (docs/MEMORY-LAB.md): a lever saves
 * memory only when each side has at least {@link MIN_JOBS} measured jobs
 * and the lever's highest figure is below the shipped row's lowest (the two
 * ranges do not overlap). Anything else is "no claim".
 * @param {number[]} lever the lever's settled figures (MB), one per job
 * @param {number[]} shipped the shipped row's, measured in the same run
 * @returns {{ verdict: "gain" | "loss" | "no claim", reason: string }}
 */
export function claim(lever, shipped) {
  if (lever.length < MIN_JOBS || shipped.length < MIN_JOBS) {
    return { verdict: "no claim", reason: `fewer than ${MIN_JOBS} jobs (lever ${lever.length}, shipped ${shipped.length})` };
  }
  const [lo, hi] = [Math.min(...lever), Math.max(...lever)];
  const [slo, shi] = [Math.min(...shipped), Math.max(...shipped)];
  if (hi < slo) return { verdict: "gain", reason: `${slo - hi} MB at least (lever ${lo}-${hi}, shipped ${slo}-${shi})` };
  if (lo > shi) return { verdict: "loss", reason: `${lo - shi} MB at least (lever ${lo}-${hi}, shipped ${slo}-${shi})` };
  return { verdict: "no claim", reason: `ranges overlap (lever ${lo}-${hi}, shipped ${slo}-${shi})` };
}

/**
 * The summary lines of a lab log.
 * @param {string} text
 * @param {string} name
 * @returns {string[]}
 */
export function summarize(text, name) {
  const lab = parseLab(text);
  const vs = lab.against;
  const ox = median(lab.oxidefox);
  const brave = median(lab.brave);
  const ratio = ox && brave ? (ox / brave).toFixed(2) : "n/a";
  return [
    `${name}: OxideFox ${ox ?? "n/a"} MB (runs ${lab.oxidefox.join(", ") || "none"}; ${median(lab.processes) ?? "?"} processes; idle ${median(lab.idle) ?? "n/a"} MB)`,
    `${vs} ${brave ?? "n/a"} MB (runs ${lab.brave.join(", ") || "none"}${lab.braveTabs.length ? `; tabs ${lab.braveTabs.join(", ")}` : ""}${lab.idleBrave.length ? `; idle ${median(lab.idleBrave)} MB` : ""}); OxideFox/${vs} ${ratio}`,
    ...(lab.settledOxidefox.length || lab.settledBrave.length ? [`settled: OxideFox ${median(lab.settledOxidefox) ?? "n/a"} MB (${range(lab.settledOxidefox)}, ${lab.settledOxidefox.length} jobs), ${vs} ${median(lab.settledBrave) ?? "n/a"} MB (${range(lab.settledBrave)}); OxideFox/${vs} ${median(lab.settledOxidefox) && median(lab.settledBrave) ? (median(lab.settledOxidefox) / median(lab.settledBrave)).toFixed(2) : "n/a"}${lab.settledOxidefox.length < MIN_JOBS ? ` (under ${MIN_JOBS} jobs: not enough to claim anything)` : ""}`] : []),
    ...(lab.workingSetTrims || lab.workingSetRefused ? [`Windows: up to ${lab.workingSetTrims} background working sets emptied in a run (${lab.workingSetRefused} refused)`] : []),
    ...(lab.commitSettledOxidefox.length || lab.commitSettledBrave.length ? [`commit once settled (Windows): OxideFox ${median(lab.commitSettledOxidefox) ?? "n/a"} MB, ${vs} ${median(lab.commitSettledBrave) ?? "n/a"} MB`] : []),
    ...(lab.passes.length ? [`memory passes once settled: ${lab.passes.join(", ")} (last: ${lab.lastPasses.join(", ") || "none"})`] : []),
    ...(lab.largestOxidefox || lab.largestBrave ? [`largest processes, commit/private MB (Windows, settled): OxideFox ${lab.largestOxidefox || "n/a"}; ${vs} ${lab.largestBrave || "n/a"}`] : []),
    ...(lab.cpuOxidefox.length || lab.cpuBrave.length ? [`idle CPU once settled: OxideFox ${lab.cpuOxidefox.length ? `${median(lab.cpuOxidefox.map((v) => Math.round(v * 10))) / 10}%` : "n/a"}, ${vs} ${lab.cpuBrave.length ? `${median(lab.cpuBrave.map((v) => Math.round(v * 10))) / 10}%` : "n/a"} of one core`] : []),
    ...(cpuTarget(lab.cpuOxidefox, lab.cpuBrave, vs) ? [cpuTarget(lab.cpuOxidefox, lab.cpuBrave, vs)] : []),
    ...(lab.blockerStopped ? [`WARNING: uBlock's background page was not running in ${lab.blockerStopped} measured run(s): not comparable`] : []),
    ...(lab.diagnosis ? [`diagnosis: ${lab.diagnosis.slice(0, 900)}`] : []),
  ];
}

/**
 * The machine-readable summary of a lab log (A08): what the annotation
 * says, as numbers, so nobody parses text. Figures are MB (settled private
 * working set on Windows) and % of one core; null when not measured.
 * @param {string} text
 * @param {string} id the row id
 * @param {string} name the row name
 * @returns {{ id: string, name: string, against: string, jobs: number, oxidefox: { median: number | null, min: number | null, max: number | null, cpu: number | null, commit: number | null }, brave: { median: number | null, min: number | null, max: number | null, cpu: number | null, commit: number | null }, ratio: number | null, claimable: boolean, cpuTargetMet: boolean | null, blockerStopped: number }}
 */
export function summaryJson(text, id, name) {
  const lab = parseLab(text);
  const tenthMedian = (values) => (values.length ? median(values.map((v) => Math.round(v * 10))) / 10 : null);
  const side = (settled, cpu, commit) => ({
    median: median(settled),
    min: settled.length ? Math.min(...settled) : null,
    max: settled.length ? Math.max(...settled) : null,
    cpu: tenthMedian(cpu),
    commit: median(commit),
  });
  const oxidefox = side(lab.settledOxidefox, lab.cpuOxidefox, lab.commitSettledOxidefox);
  const brave = side(lab.settledBrave, lab.cpuBrave, lab.commitSettledBrave);
  const target = cpuTarget(lab.cpuOxidefox, lab.cpuBrave, lab.against);
  return {
    id,
    name,
    against: lab.against,
    jobs: lab.settledOxidefox.length,
    oxidefox,
    brave,
    ratio: oxidefox.median && brave.median ? Math.round((oxidefox.median / brave.median) * 100) / 100 : null,
    claimable: lab.settledOxidefox.length >= MIN_JOBS && lab.settledBrave.length >= MIN_JOBS,
    cpuTargetMet: target === null ? null : target.startsWith("idle CPU target met"),
    blockerStopped: lab.blockerStopped,
  };
}

/**
 * T06: the memory gate's ceilings, OxideFox/Brave, on the median of a
 * shipped row's three jobs (never one job: they land 100 MB apart). Set
 * above every median measured so far (docs/MEMORY-LAB.md: six sites 1.62 to
 * 1.97 x, twenty 1.48 to 1.53 x, browsing 0.87 to 0.92 x), so only a real
 * regression trips them.
 */
export const GATE_RATIOS = Object.freeze({
  "windows-saver-6": 2.2,
  "windows-saver-6-r2": 2.2,
  "windows-saver-6-r3": 2.2,
  "windows-saver-20": 1.8,
  "windows-browse": 1.1,
});

/**
 * The memory gate over the lab's row summaries ({@link summaryJson}): a
 * gated row fails when its median ratio passes its ceiling. A row with
 * fewer than {@link MIN_JOBS} measured jobs is skipped, not failed: a
 * runner that lost a job says nothing about the browser.
 * @param {Array<ReturnType<typeof summaryJson>>} rows
 * @param {Record<string, number>} [ceilings]
 * @returns {{ failed: string[], passed: string[], skipped: string[] }}
 */
export function memoryGate(rows, ceilings = GATE_RATIOS) {
  const out = { failed: [], passed: [], skipped: [] };
  for (const row of rows) {
    const ceiling = ceilings[row?.id];
    if (ceiling === undefined || row.against !== "Brave") continue;
    if (row.jobs < MIN_JOBS || row.ratio === null || (row.brave?.median ?? null) === null) {
      out.skipped.push(`${row.id}: ${row.jobs} job(s) measured, under ${MIN_JOBS}`);
    } else if (row.ratio > ceiling) {
      out.failed.push(`${row.id}: OxideFox/Brave ${row.ratio} > ${ceiling} (median of ${row.jobs} jobs, ${row.oxidefox.median} / ${row.brave.median} MB)`);
    } else {
      out.passed.push(`${row.id}: ${row.ratio} <= ${ceiling}`);
    }
  }
  return out;
}

/**
 * What a browser process is, from its command line: Chromium's `--type=`,
 * Gecko's child type (the last argument after `-contentproc`), otherwise
 * the program's name (the browser itself, the launcher).
 * @param {string} command
 * @returns {string}
 */
export function processKind(command) {
  const text = String(command ?? "").trim();
  if (!text) return "?";
  const chromium = /--type=([\w-]+)/.exec(text);
  if (chromium) return chromium[1];
  if (/\s-contentproc(\s|$)/.test(text)) return text.split(/\s+/).pop() ?? "child";
  const exe = /^"([^"]+)"|^(\S+)/.exec(text);
  const path = exe?.[1] ?? exe?.[2] ?? text;
  return path.split(/[\\/]/).pop().replace(/\.exe$/i, "").toLowerCase();
}

/**
 * The sum over `rootPid` and every process it started (followed through
 * parents that have exited) of rows read from Windows' performance counters
 * (`Win32_PerfFormattedData_PerfProc_Process`, bytes): the private working
 * set (Task Manager's "Memory"), the working set and the commit (private
 * bytes, which a trimmed working set does not lower).
 * @param {{ IDProcess: number, CreatingProcessID: number, WorkingSetPrivate: number, WorkingSet: number, PrivateBytes?: number }[]} rows
 * @param {number} rootPid
 * @param {Map<number, string>} [commands] command line of each process id
 * @returns {{ processes: number, privateMb: number, workingSetMb: number, commitMb: number, largest?: string[] }}
 */
export function windowsTreeFromRows(rows, rootPid, commands = new Map()) {
  const parent = new Map();
  const byPid = new Map();
  for (const row of rows) {
    if (!row || !(row.IDProcess > 0)) continue;
    parent.set(row.IDProcess, row.CreatingProcessID);
    byPid.set(row.IDProcess, row);
  }
  const below = (pid) => {
    for (let at = pid, hops = 0; at > 0 && hops < 64; at = parent.get(at) ?? 0, hops += 1) if (at === rootPid) return true;
    return false;
  };
  let processes = 0;
  let privateBytes = 0;
  let workingSet = 0;
  let commit = 0;
  const each = [];
  for (const [pid, row] of byPid) {
    if (!below(pid)) continue;
    processes += 1;
    privateBytes += Number(row.WorkingSetPrivate) || 0;
    workingSet += Number(row.WorkingSet) || 0;
    commit += Number(row.PrivateBytes) || 0;
    each.push({ kind: processKind(commands.get(pid) ?? ""), commit: Number(row.PrivateBytes) || 0, private: Number(row.WorkingSetPrivate) || 0 });
  }
  // Where the commit sits: the six largest processes, "kind commit/private".
  const largest = each
    .sort((a, b) => b.commit - a.commit)
    .slice(0, 6)
    .map((p) => `${p.kind} ${Math.round(p.commit / 1048576)}/${Math.round(p.private / 1048576)}`);
  return { processes, privateMb: Math.round(privateBytes / 1048576), workingSetMb: Math.round(workingSet / 1048576), commitMb: Math.round(commit / 1048576), ...(commands.size ? { largest } : {}) };
}

/**
 * The TCP ports that `rootPid` or any process below it listens on beyond
 * the loopback interface (a process whose parent has exited is no longer
 * linked to the tree, as in Task Manager's tree view): every entry is
 * a port reachable from another machine (Windows Firewall aside). Rows come
 * from `Win32_Process` (ProcessId, ParentProcessId, Name) and
 * `Get-NetTCPConnection -State Listen` (LocalAddress, LocalPort,
 * OwningProcess).
 * @param {{ ProcessId: number, ParentProcessId: number, Name?: string }[]} processes
 * @param {{ LocalAddress: string, LocalPort: number, OwningProcess: number }[]} listeners
 * @param {number} rootPid
 * @returns {{ listening: number, exposed: string[] }} how many of the tree's ports listen, and the exposed ones ("name address:port")
 */
export function exposedListeners(processes, listeners, rootPid) {
  const parent = new Map();
  const names = new Map();
  for (const p of processes) {
    if (!p || !(p.ProcessId > 0)) continue;
    parent.set(p.ProcessId, p.ParentProcessId);
    names.set(p.ProcessId, String(p.Name ?? "?"));
  }
  const below = (pid) => {
    for (let at = pid, hops = 0; at > 0 && hops < 64; at = parent.get(at) ?? 0, hops += 1) if (at === rootPid) return true;
    return false;
  };
  const loopback = (address) => /^127\./.test(address) || address === "::1" || address === "::ffff:127.0.0.1";
  let listening = 0;
  const exposed = [];
  for (const l of listeners) {
    if (!l || !below(l.OwningProcess)) continue;
    listening += 1;
    if (!loopback(String(l.LocalAddress))) exposed.push(`${names.get(l.OwningProcess) ?? "?"} ${l.LocalAddress}:${l.LocalPort}`);
  }
  return { listening, exposed };
}

/**
 * The CPU time, in seconds, that `rootPid` and every process below it have
 * used so far, from `Win32_Process` rows (KernelModeTime + UserModeTime, in
 * 100 ns units); null when `rootPid` is not among them. A process whose
 * parent has exited is no longer linked to the tree.
 * @param {{ ProcessId: number, ParentProcessId: number, KernelModeTime?: number, UserModeTime?: number }[]} processes
 * @param {number} rootPid
 * @returns {number | null}
 */
export function windowsTreeCpuSeconds(processes, rootPid) {
  const parent = new Map();
  const ticks = new Map();
  for (const p of processes) {
    if (!p || !(p.ProcessId > 0)) continue;
    parent.set(p.ProcessId, p.ParentProcessId);
    ticks.set(p.ProcessId, (Number(p.KernelModeTime) || 0) + (Number(p.UserModeTime) || 0));
  }
  if (!parent.has(rootPid)) return null;
  const below = (pid) => {
    for (let at = pid, hops = 0; at > 0 && hops < 64; at = parent.get(at) ?? 0, hops += 1) if (at === rootPid) return true;
    return false;
  };
  let total = 0;
  for (const [pid, t] of ticks) if (below(pid)) total += t;
  return total / 1e7;
}

/**
 * Seconds from Gecko's process start, and from the launcher's start, to the
 * first paint of the first window (`Services.startup.getStartupInfo()`,
 * milliseconds since the epoch); null when Gecko did not record a paint.
 * @param {{ process: number | null, firstPaint: number | null } | null} info
 * @param {number} launchedAt
 * @returns {{ fromProcess: number, fromLauncher: number } | null}
 */
export function firstWindowSeconds(info, launchedAt) {
  const paint = Number(info?.firstPaint);
  const started = Number(info?.process);
  if (!Number.isFinite(paint) || !Number.isFinite(started) || paint <= 0 || started <= 0 || paint < started) return null;
  const round = (ms) => Math.round(ms / 100) / 10;
  return { fromProcess: round(paint - started), fromLauncher: round(Math.max(paint - launchedAt, paint - started)) };
}

/**
 * Where idle CPU goes, from two Gecko snapshots (`ChromeUtils.requestProcInfo`
 * CPU times in ns, keyed "pid|kind" and "pid|kind|thread|tid") `seconds`
 * apart: the share of one core used by each process and by each thread
 * name (summed over a process kind's threads of that name), largest first,
 * at most `top` of each, nothing under 0.05 %.
 * @param {{ processes: Record<string, number>, threads: Record<string, number> }} before
 * @param {{ processes: Record<string, number>, threads: Record<string, number> }} after
 * @param {number} seconds
 * @param {number} [top]
 * @returns {{ processes: [string, number][], threads: [string, number][] } | null}
 */
export function procCpuBreakdown(before, after, seconds, top = 8) {
  if (!(seconds > 0) || !after?.processes) return null;
  const shares = (now, then, name) => {
    const sum = new Map();
    for (const [key, ns] of Object.entries(now ?? {})) {
      const delta = Number(ns) - (Number(then?.[key]) || 0);
      if (!(delta > 0)) continue;
      const label = name(key.split("|"));
      sum.set(label, (sum.get(label) ?? 0) + (delta / 1e9 / seconds) * 100);
    }
    return [...sum].filter(([, pct]) => pct >= 0.05).sort((a, b) => b[1] - a[1]).slice(0, top);
  };
  // A web process's kind is its type and site; threads are grouped by the
  // process type only ("webIsolated/DOM Worker"), sites apart.
  const short = (kind) => kind.split("=")[0];
  return {
    processes: shares(after.processes, before?.processes, (k) => k[1]),
    threads: shares(after.threads, before?.threads, (k) => `${short(k[1])}/${k[2]}`),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  // --compare lever.log shipped.log: the rule's verdict on a lever.
  if (args[0] === "--compare") {
    const lever = parseLab(readFileSync(args[1], "utf8")).settledOxidefox;
    const shipped = parseLab(readFileSync(args[2], "utf8")).settledOxidefox;
    const { verdict, reason } = claim(lever, shipped);
    console.log(`${verdict}: ${reason}`);
    process.exit(0);
  }
  // --gate row.json...: the memory gate (T06); exit 1 on a regression.
  if (args[0] === "--gate") {
    const rows = args.slice(1).map((f) => JSON.parse(readFileSync(f, "utf8")));
    const { failed, passed, skipped } = memoryGate(rows);
    for (const line of passed) console.log(`gate passed: ${line}`);
    for (const line of skipped) console.log(`gate skipped: ${line}`);
    for (const line of failed) console.log(`::error title=memory gate::${line}`);
    process.exit(failed.length ? 1 : 0);
  }
  const nameAt = args.indexOf("--name");
  const name = nameAt >= 0 ? args[nameAt + 1] : "lever";
  const jsonAt = args.indexOf("--json");
  const id = jsonAt >= 0 ? args[jsonAt + 1] : null;
  // An option's value is not the file (an absent option is at -1: its
  // "value" would be the first argument).
  const values = new Set([nameAt, jsonAt].filter((at) => at >= 0).map((at) => at + 1));
  const file = args.find((a, i) => !a.startsWith("--") && !values.has(i));
  if (!file || (jsonAt >= 0 && !id)) {
    console.error("usage: node scripts/memory-lab.mjs lab.log [--name NAME] [--json ROW_ID]");
    process.exit(2);
  }
  // --json ROW_ID: one JSON object instead of the text lines (A08).
  if (id) console.log(JSON.stringify(summaryJson(readFileSync(file, "utf8"), id, name)));
  else console.log(summarize(readFileSync(file, "utf8"), name).join("\n"));
}
