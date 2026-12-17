//! Background tabs give their memory back on Windows (`memory: saver` or
//! `extreme`).
//!
//! Gecko already tells Windows which content processes only hold background
//! tabs: it moves them to `IDLE_PRIORITY_CLASS` (and EcoQoS), and back to
//! normal when one of their tabs shows again. It never shrinks their
//! *working set* though, the memory Task Manager shows; Chromium-based
//! browsers do, which is a large part of why they look lighter there (the
//! memory lab measured Brave going from 430 to 223 MB, untouched, while
//! OxideFox stayed put).
//!
//! So the launcher, which waits on the engine anyway, looks at the engine's
//! processes every [`POLL_SECS`] seconds and empties the working set of the
//! ones Gecko has kept at idle priority for [`IDLE_SECS`] seconds — never
//! the main process, never a process with a visible tab, never one playing
//! sound (Gecko keeps those at normal priority). Each is trimmed once per
//! background period, again only after [`RETRIM_SECS`] seconds if it stays
//! in the background. Windows keeps the pages in its standby list: given
//! back to other programs when they need memory, read back without the disk
//! when the tab returns soon.
//!
//! The extension process (uBlock Origin's filter engine, 160–170 MB on a
//! Windows runner) stays at normal priority, though it only works when a
//! page loads; Chromium trims its idle extension processes too. Gecko does
//! not tell Windows when it rests, but the engine script knows: it writes
//! the extension process's id to [`QUIET_FILE`] in the profile once it has
//! used under 3 % of one core for a minute, and the launcher then treats
//! it like a background tab. Hot pages (the filters every request reads)
//! come back from the standby list at the next page load; the leftovers of
//! list compiles stay out.
//!
//! The decision ([`Policy`]) is plain code, tested everywhere; only the
//! process list and the trim itself are Windows calls.

use std::collections::HashMap;
use std::time::{Duration, Instant};

/// How often the engine's processes are looked at.
pub const POLL_SECS: u64 = 15;
/// How long a process must have stayed in the background before it is
/// trimmed: switching tabs back and forth trims nothing.
pub const IDLE_SECS: u64 = 30;
/// A process still in the background is trimmed again after this long
/// (its timers may have brought pages back).
pub const RETRIM_SECS: u64 = 300;

/// In [`TrimMode::Quiet`], a process is trimmed only if it used at most
/// this share of one core (per mille) since the previous look: a busy
/// background tab would read its pages straight back, paying page faults
/// for nothing.
pub const QUIET_PER_MILLE: u64 = 20;

/// How the trimmer chooses (the memory lab compares them; the launcher
/// reads `OXIDEFOX_TRIM`, a lab switch, and otherwise uses the default).
///
/// Always stays the default: Quiet halved idle CPU at twenty sites in the
/// lab of 32e1dc3 (9.1 % against 18.1 %), but as the default in f03bf99 the
/// extension process then used 16-21 % of one core in all three runs (39.1 %
/// in all). Two runs that disagree: lab levers until they agree.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum TrimMode {
    /// Every process kept in the background for [`IDLE_SECS`].
    #[default]
    Always,
    /// Only those that also stayed under [`QUIET_PER_MILLE`] of one core.
    Quiet,
    /// Never.
    Off,
}

impl TrimMode {
    /// `OXIDEFOX_TRIM`'s value: `off`, `quiet`, anything else the default
    /// ([`TrimMode::Always`]).
    pub fn from_env(value: Option<&str>) -> Self {
        match value.map(str::trim) {
            Some("off") => Self::Off,
            Some("quiet") => Self::Quiet,
            _ => Self::Always,
        }
    }
}

/// File in the profile where the engine script lists the engine processes
/// that rest without Gecko lowering their priority (the extension process).
pub const QUIET_FILE: &str = "oxidefox-quiet.json";

/// The process ids listed in a [`QUIET_FILE`] (`{"quiet":[1234]}`); anything
/// else is ignored. Only descendants of the engine are ever trimmed, so a
/// stray id cannot reach another program.
pub fn quiet_pids(text: &str) -> Vec<u32> {
    let Ok(doc) = oxidefox_protocol::json::Json::parse(text) else {
        return Vec::new();
    };
    match doc.get("quiet") {
        Some(oxidefox_protocol::json::Json::Array(items)) => items
            .iter()
            .filter_map(|v| match v {
                oxidefox_protocol::json::Json::Number(n)
                    if *n >= 1.0 && *n <= u32::MAX as f64 && n.fract() == 0.0 =>
                {
                    Some(*n as u32)
                }
                _ => None,
            })
            .collect(),
        _ => Vec::new(),
    }
}

/// What the launcher knows of one engine process at one look.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Seen {
    /// Process id.
    pub pid: u32,
    /// Gecko keeps it at idle priority: background tabs only.
    pub background: bool,
    /// The CPU time it has used since it started, in milliseconds, when
    /// it could be read.
    pub cpu_ms: Option<u64>,
}

/// Which processes to trim, from one look to the next.
#[derive(Debug, Default)]
pub struct Policy {
    /// How to choose.
    pub mode: TrimMode,
    /// Each process's CPU time at the previous look, and when.
    last_cpu: HashMap<u32, (Instant, u64)>,
    /// When each process was first seen in the background (this period).
    background_since: HashMap<u32, Instant>,
    /// When each process was last trimmed (this background period).
    trimmed_at: HashMap<u32, Instant>,
}

impl Policy {
    /// The processes to trim now, given what was seen at `now`. A process
    /// that came back to the foreground, or exited, is forgotten.
    pub fn due(&mut self, now: Instant, seen: &[Seen]) -> Vec<u32> {
        let idle = Duration::from_secs(IDLE_SECS);
        let retrim = Duration::from_secs(RETRIM_SECS);
        self.background_since
            .retain(|pid, _| seen.iter().any(|s| s.pid == *pid && s.background));
        self.trimmed_at
            .retain(|pid, _| seen.iter().any(|s| s.pid == *pid && s.background));
        // How busy each process was since the previous look (per mille of
        // one core), when both looks read its CPU time.
        let mut busy = HashMap::new();
        for s in seen {
            if let Some(cpu) = s.cpu_ms {
                if let Some((then, before)) = self.last_cpu.get(&s.pid) {
                    let ms = now.duration_since(*then).as_millis() as u64;
                    if let Some(per_mille) = (cpu.saturating_sub(*before) * 1000).checked_div(ms) {
                        busy.insert(s.pid, per_mille);
                    }
                }
            }
        }
        self.last_cpu = seen
            .iter()
            .filter_map(|s| s.cpu_ms.map(|cpu| (s.pid, (now, cpu))))
            .collect();
        if self.mode == TrimMode::Off {
            return Vec::new();
        }
        let mut due = Vec::new();
        for s in seen.iter().filter(|s| s.background) {
            let since = *self.background_since.entry(s.pid).or_insert(now);
            if now.duration_since(since) < idle {
                continue;
            }
            // Quiet: not while it works (nor before its load is known);
            // it is trimmed at a later look, once it rests.
            if self.mode == TrimMode::Quiet
                && !matches!(busy.get(&s.pid), Some(b) if *b <= QUIET_PER_MILLE)
            {
                continue;
            }
            let ready = match self.trimmed_at.get(&s.pid) {
                None => true,
                Some(at) => now.duration_since(*at) >= retrim,
            };
            if ready {
                self.trimmed_at.insert(s.pid, now);
                due.push(s.pid);
            }
        }
        due.sort_unstable();
        due
    }
}

/// The processes below `root` (not `root` itself) in a `(pid, parent)`
/// list, children of children included.
pub fn descendants(root: u32, parents: &[(u32, u32)]) -> Vec<u32> {
    let mut family = vec![root];
    loop {
        let before = family.len();
        for (pid, parent) in parents {
            if *pid != root && family.contains(parent) && !family.contains(pid) {
                family.push(*pid);
            }
        }
        if family.len() == before {
            break;
        }
    }
    family.remove(0);
    family.sort_unstable();
    family
}

/// What the trimmer did, read by the launcher when the engine exits.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Stats {
    /// Working sets emptied.
    pub trims: u64,
    /// Processes that could not be opened or trimmed.
    pub failures: u64,
}

/// Watch the engine started as `engine_pid` until `stop` is set (Windows;
/// elsewhere nothing to do, as the other systems have no such priority
/// signal and count memory differently).
#[cfg(windows)]
pub fn watch(
    engine_pid: u32,
    mode: TrimMode,
    profile_dir: std::path::PathBuf,
    stop: std::sync::Arc<std::sync::atomic::AtomicBool>,
    stats: std::sync::Arc<std::sync::Mutex<Stats>>,
) -> Option<std::thread::JoinHandle<()>> {
    use std::sync::atomic::Ordering;
    std::thread::Builder::new()
        .name("oxidefox-working-set".into())
        .spawn(move || {
            let mut policy = Policy {
                mode,
                ..Policy::default()
            };
            let tick = Duration::from_millis(500);
            let mut waited = Duration::ZERO;
            while !stop.load(Ordering::Relaxed) {
                std::thread::sleep(tick);
                waited += tick;
                if waited < Duration::from_secs(POLL_SECS) {
                    continue;
                }
                waited = Duration::ZERO;
                let parents = win::process_parents();
                let quiet = std::fs::read_to_string(profile_dir.join(QUIET_FILE))
                    .map(|text| quiet_pids(&text))
                    .unwrap_or_default();
                let seen: Vec<Seen> = descendants(engine_pid, &parents)
                    .into_iter()
                    .filter_map(|pid| {
                        win::is_background(pid).map(|background| Seen {
                            pid,
                            background: background || quiet.contains(&pid),
                            cpu_ms: win::cpu_ms(pid),
                        })
                    })
                    .collect();
                let due = policy.due(Instant::now(), &seen);
                if due.is_empty() {
                    continue;
                }
                let done = due.iter().filter(|pid| win::empty_working_set(**pid)).count() as u64;
                if let Ok(mut s) = stats.lock() {
                    s.trims += done;
                    s.failures += due.len() as u64 - done;
                    // One line per look that trimmed something (stderr: the
                    // launch log's console, read by the memory lab).
                    eprintln!(
                        "oxidefox: memory: {done} background tab or resting extension process(es) gave their working set back ({} in all, {} refused)",
                        s.trims, s.failures
                    );
                }
            }
        })
        .ok()
}

#[cfg(windows)]
#[allow(unsafe_code)] // Win32 FFI, documented at each `unsafe` block
mod win {
    use std::ffi::c_void;

    type Handle = *mut c_void;
    const TH32CS_SNAPPROCESS: u32 = 0x2;
    const INVALID_HANDLE_VALUE: isize = -1;
    const PROCESS_SET_QUOTA: u32 = 0x0100;
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    const IDLE_PRIORITY_CLASS: u32 = 0x40;

    #[repr(C)]
    #[allow(non_snake_case, dead_code)]
    struct ProcessEntry32W {
        dwSize: u32,
        cntUsage: u32,
        th32ProcessID: u32,
        th32DefaultHeapID: usize,
        th32ModuleID: u32,
        cntThreads: u32,
        th32ParentProcessID: u32,
        pcPriClassBase: i32,
        dwFlags: u32,
        szExeFile: [u16; 260],
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateToolhelp32Snapshot(flags: u32, pid: u32) -> Handle;
        fn Process32FirstW(snapshot: Handle, entry: *mut ProcessEntry32W) -> i32;
        fn Process32NextW(snapshot: Handle, entry: *mut ProcessEntry32W) -> i32;
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> Handle;
        fn GetPriorityClass(process: Handle) -> u32;
        fn SetProcessWorkingSetSize(process: Handle, min: usize, max: usize) -> i32;
        fn GetProcessTimes(
            process: Handle,
            creation: *mut FileTime,
            exit: *mut FileTime,
            kernel: *mut FileTime,
            user: *mut FileTime,
        ) -> i32;
        fn CloseHandle(handle: Handle) -> i32;
    }

    #[repr(C)]
    #[derive(Default)]
    struct FileTime {
        low: u32,
        high: u32,
    }

    impl FileTime {
        /// In milliseconds (a FILETIME counts 100 ns).
        fn ms(&self) -> u64 {
            ((u64::from(self.high) << 32) | u64::from(self.low)) / 10_000
        }
    }

    /// The CPU time (kernel and user) `pid` has used, in milliseconds.
    pub fn cpu_ms(pid: u32) -> Option<u64> {
        // SAFETY: the handle is checked and closed; the four FILETIMEs are
        // valid, writable and correctly laid out for the call.
        unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if process.is_null() {
                return None;
            }
            let (mut c, mut e, mut k, mut u) = (
                FileTime::default(),
                FileTime::default(),
                FileTime::default(),
                FileTime::default(),
            );
            let ok = GetProcessTimes(process, &mut c, &mut e, &mut k, &mut u) != 0;
            CloseHandle(process);
            ok.then(|| k.ms() + u.ms())
        }
    }

    /// Every process's `(pid, parent pid)`.
    pub fn process_parents() -> Vec<(u32, u32)> {
        let mut out = Vec::new();
        // SAFETY: the snapshot handle is checked and closed; the entry is a
        // zeroed, correctly sized PROCESSENTRY32W as the API requires.
        unsafe {
            let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snapshot.is_null() || snapshot as isize == INVALID_HANDLE_VALUE {
                return out;
            }
            let mut entry: ProcessEntry32W = std::mem::zeroed();
            entry.dwSize = std::mem::size_of::<ProcessEntry32W>() as u32;
            let mut more = Process32FirstW(snapshot, &mut entry) != 0;
            while more {
                out.push((entry.th32ProcessID, entry.th32ParentProcessID));
                more = Process32NextW(snapshot, &mut entry) != 0;
            }
            CloseHandle(snapshot);
        }
        out
    }

    /// Whether Gecko keeps `pid` at idle priority; `None` if it cannot be read.
    pub fn is_background(pid: u32) -> Option<bool> {
        // SAFETY: the handle is checked and closed.
        unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if process.is_null() {
                return None;
            }
            let class = GetPriorityClass(process);
            CloseHandle(process);
            (class != 0).then_some(class == IDLE_PRIORITY_CLASS)
        }
    }

    /// Empty `pid`'s working set (both sizes -1, as documented for
    /// `SetProcessWorkingSetSize`): its pages go to Windows' standby list.
    pub fn empty_working_set(pid: u32) -> bool {
        // SAFETY: the handle is checked and closed.
        unsafe {
            let process = OpenProcess(
                PROCESS_SET_QUOTA | PROCESS_QUERY_LIMITED_INFORMATION,
                0,
                pid,
            );
            if process.is_null() {
                return false;
            }
            let ok = SetProcessWorkingSetSize(process, usize::MAX, usize::MAX) != 0;
            CloseHandle(process);
            ok
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_quiet_file_lists_process_ids_and_nothing_else() {
        assert_eq!(quiet_pids(r#"{"quiet":[1234, 99]}"#), vec![1234, 99]);
        assert_eq!(quiet_pids(r#"{"quiet":[]}"#), Vec::<u32>::new());
        assert_eq!(
            quiet_pids(r#"{"quiet":[0, -1, 1.5, "12", 4294967296, 7]}"#),
            vec![7]
        );
        assert!(quiet_pids("").is_empty());
        assert!(quiet_pids("{not json").is_empty());
        assert!(quiet_pids(r#"{"other":[1]}"#).is_empty());
        assert!(quiet_pids(r#"[1,2]"#).is_empty());
    }

    fn at(start: Instant, secs: u64) -> Instant {
        start + Duration::from_secs(secs)
    }

    #[test]
    fn a_process_is_trimmed_once_after_staying_in_the_background() {
        let t0 = Instant::now();
        let mut p = Policy {
            mode: TrimMode::Always,
            ..Policy::default()
        };
        let bg = |pid| Seen {
            pid,
            background: true,
            cpu_ms: None,
        };
        let fg = |pid| Seen {
            pid,
            background: false,
            cpu_ms: None,
        };
        assert!(
            p.due(t0, &[bg(7), fg(8)]).is_empty(),
            "not before IDLE_SECS"
        );
        assert!(p.due(at(t0, 15), &[bg(7), fg(8)]).is_empty());
        assert_eq!(p.due(at(t0, IDLE_SECS), &[bg(7), fg(8)]), vec![7]);
        // Once per background period…
        assert!(p.due(at(t0, IDLE_SECS + 15), &[bg(7)]).is_empty());
        // …again only after RETRIM_SECS.
        assert_eq!(p.due(at(t0, IDLE_SECS + RETRIM_SECS), &[bg(7)]), vec![7]);
    }

    #[test]
    fn coming_back_to_the_foreground_starts_over() {
        let t0 = Instant::now();
        let mut p = Policy {
            mode: TrimMode::Always,
            ..Policy::default()
        };
        let bg = |pid| Seen {
            pid,
            background: true,
            cpu_ms: None,
        };
        let fg = |pid| Seen {
            pid,
            background: false,
            cpu_ms: None,
        };
        assert_eq!(p.due(at(t0, 0), &[bg(5)]), Vec::<u32>::new());
        assert_eq!(p.due(at(t0, 40), &[bg(5)]), vec![5]);
        // The tab shows again: forgotten. Back in the background: a new
        // period, trimmed IDLE_SECS later, not RETRIM_SECS.
        assert!(p.due(at(t0, 50), &[fg(5)]).is_empty());
        assert!(p.due(at(t0, 60), &[bg(5)]).is_empty());
        assert_eq!(p.due(at(t0, 60 + IDLE_SECS), &[bg(5)]), vec![5]);
        // An exited process is forgotten too.
        assert!(p.due(at(t0, 200), &[]).is_empty());
        assert!(p.background_since.is_empty() && p.trimmed_at.is_empty());
    }

    #[test]
    fn a_quick_tab_switch_trims_nothing() {
        let t0 = Instant::now();
        let mut p = Policy {
            mode: TrimMode::Always,
            ..Policy::default()
        };
        let bg = |pid| Seen {
            pid,
            background: true,
            cpu_ms: None,
        };
        let fg = |pid| Seen {
            pid,
            background: false,
            cpu_ms: None,
        };
        for step in 0..10u64 {
            let seen = if step % 2 == 0 { [bg(3)] } else { [fg(3)] };
            assert!(p.due(at(t0, step * 15), &seen).is_empty());
        }
    }

    #[test]
    fn quiet_mode_waits_for_a_background_process_to_rest() {
        let t0 = Instant::now();
        let mut p = Policy {
            mode: TrimMode::Quiet,
            ..Policy::default()
        };
        let bg = |pid, cpu_ms| Seen {
            pid,
            background: true,
            cpu_ms: Some(cpu_ms),
        };
        // 7 rests (0.1 % of a core), 8 works (10 %): only 7 is trimmed.
        assert!(p.due(t0, &[bg(7, 1000), bg(8, 1000)]).is_empty());
        assert!(p.due(at(t0, 15), &[bg(7, 1015), bg(8, 2500)]).is_empty());
        assert_eq!(
            p.due(at(t0, IDLE_SECS), &[bg(7, 1030), bg(8, 4000)]),
            vec![7]
        );
        // 8 calms down: trimmed at the next look.
        assert_eq!(
            p.due(at(t0, IDLE_SECS + 15), &[bg(7, 1031), bg(8, 4100)]),
            vec![8]
        );
        // Exactly at the threshold counts as resting; unknown load waits.
        let mut p = Policy {
            mode: TrimMode::Quiet,
            ..Policy::default()
        };
        let edge = QUIET_PER_MILLE * 15; // ms over 15 s
        p.due(t0, &[bg(1, 0), bg(2, 0)]);
        p.due(at(t0, 15), &[bg(1, edge), bg(2, 0)]);
        let unknown = Seen {
            pid: 2,
            background: true,
            cpu_ms: None,
        };
        assert_eq!(p.due(at(t0, 30), &[bg(1, 2 * edge), unknown]), vec![1]);
    }

    #[test]
    fn off_mode_trims_nothing_and_the_switch_reads_three_words() {
        let t0 = Instant::now();
        let mut p = Policy {
            mode: TrimMode::Off,
            ..Policy::default()
        };
        let bg = Seen {
            pid: 4,
            background: true,
            cpu_ms: Some(0),
        };
        for step in 0..40u64 {
            assert!(p.due(at(t0, step * 15), &[bg]).is_empty());
        }
        assert_eq!(TrimMode::from_env(Some("off")), TrimMode::Off);
        assert_eq!(TrimMode::from_env(Some(" quiet ")), TrimMode::Quiet);
        assert_eq!(TrimMode::from_env(Some("always")), TrimMode::Always);
        assert_eq!(TrimMode::from_env(Some("")), TrimMode::Always);
        assert_eq!(TrimMode::from_env(None), TrimMode::Always);
        assert_eq!(TrimMode::default(), TrimMode::Always);
    }

    #[test]
    fn only_the_engines_descendants_never_the_engine() {
        // 100 the engine; 101, 102 its children; 103 a grandchild; 200
        // another program; 1 its parent.
        let parents = [(100, 1), (101, 100), (102, 100), (103, 102), (200, 1)];
        assert_eq!(descendants(100, &parents), vec![101, 102, 103]);
        assert!(descendants(999, &parents).is_empty());
    }
}
