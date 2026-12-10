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

/// What the launcher knows of one engine process at one look.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Seen {
    /// Process id.
    pub pid: u32,
    /// Gecko keeps it at idle priority: background tabs only.
    pub background: bool,
}

/// Which processes to trim, from one look to the next.
#[derive(Debug, Default)]
pub struct Policy {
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
        let mut due = Vec::new();
        for s in seen.iter().filter(|s| s.background) {
            let since = *self.background_since.entry(s.pid).or_insert(now);
            if now.duration_since(since) < idle {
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
    stop: std::sync::Arc<std::sync::atomic::AtomicBool>,
    stats: std::sync::Arc<std::sync::Mutex<Stats>>,
) -> Option<std::thread::JoinHandle<()>> {
    use std::sync::atomic::Ordering;
    std::thread::Builder::new()
        .name("oxidefox-working-set".into())
        .spawn(move || {
            let mut policy = Policy::default();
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
                let seen: Vec<Seen> = descendants(engine_pid, &parents)
                    .into_iter()
                    .filter_map(|pid| {
                        win::is_background(pid).map(|background| Seen { pid, background })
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
                        "oxidefox: memory: {done} background tab process(es) gave their working set back ({} in all, {} refused)",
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
        fn CloseHandle(handle: Handle) -> i32;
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

    fn at(start: Instant, secs: u64) -> Instant {
        start + Duration::from_secs(secs)
    }

    #[test]
    fn a_process_is_trimmed_once_after_staying_in_the_background() {
        let t0 = Instant::now();
        let mut p = Policy::default();
        let bg = |pid| Seen {
            pid,
            background: true,
        };
        let fg = |pid| Seen {
            pid,
            background: false,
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
        let mut p = Policy::default();
        let bg = |pid| Seen {
            pid,
            background: true,
        };
        let fg = |pid| Seen {
            pid,
            background: false,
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
        let mut p = Policy::default();
        let bg = |pid| Seen {
            pid,
            background: true,
        };
        let fg = |pid| Seen {
            pid,
            background: false,
        };
        for step in 0..10u64 {
            let seen = if step % 2 == 0 { [bg(3)] } else { [fg(3)] };
            assert!(p.due(at(t0, step * 15), &seen).is_empty());
        }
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
