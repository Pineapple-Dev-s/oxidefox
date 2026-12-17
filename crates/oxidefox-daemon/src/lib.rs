//! # oxidefox-daemon
//!
//! A zero-dependency, multi-threaded IPC daemon written against the Rust
//! standard library. It hosts a fixed set of **15 capability slots**
//! (`m01`–`m15`), each implemented behind the [`CapabilityHandler`] trait and
//! registered in the [`CapabilityRegistry`].
//!
//! The daemon exposes a small line-oriented JSON-RPC surface over TCP so the
//! `browser-ui` layer can invoke `ping`, `describe`, and `execute_sample` for
//! any slot. A bounded [`RingBuffer`] keeps the memory footprint flat no
//! matter how many events are produced.

// Serves the network (loopback): no unsafe code at all.
#![forbid(unsafe_code)]

pub mod capabilities;
pub mod color;
pub mod params;
pub mod ring;
pub mod server;
pub mod ws;

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use crate::ring::RingBuffer;
use oxidefox_protocol::Json;

/// The canonical slot IDs, ordered so the CLI, registry, and UI agree.
pub const SLOT_IDS: [&str; 15] = [
    "m01", "m02", "m03", "m04", "m05", "m06", "m07", "m08", "m09", "m10", "m11", "m12", "m13",
    "m14", "m15",
];

/// A capability slot. Implementations must be cheap to clone and safe to call
/// from any thread; the registry stores `Arc<dyn CapabilityHandler>`.
pub trait CapabilityHandler: Send + Sync {
    /// The stable slot ID, e.g. `m01`.
    fn id(&self) -> &'static str;

    /// Human-readable name of the capability.
    fn name(&self) -> &'static str;

    /// One-line summary shown in `oxidefox capabilities`.
    fn summary(&self) -> &'static str;

    /// Keyboard shortcut that triggers the capability from the UI.
    fn keyboard_shortcut(&self) -> &'static str;

    /// Files this slot owns. Used by the slot-boundary checker.
    fn target_files(&self) -> &[&'static str];

    /// Handle a `ping` action. Returns a health payload.
    fn ping(&self) -> Json;

    /// Handle a `describe` action. Returns a full [`Json`] description.
    fn describe(&self) -> Json;

    /// Handle an `execute_sample` action with optional parameters.
    fn execute_sample(&self, params: &Json) -> Json;
}

/// The central capability registry. Locks are held only for the duration of a
/// lookup, never across a handler call.
pub struct CapabilityRegistry {
    handlers: HashMap<String, Arc<dyn CapabilityHandler>>,
}

impl CapabilityRegistry {
    /// Create an empty registry.
    pub fn new() -> Self {
        CapabilityRegistry {
            handlers: HashMap::new(),
        }
    }

    /// Register a handler, keyed by its slot ID.
    pub fn register(&mut self, handler: Arc<dyn CapabilityHandler>) {
        self.handlers.insert(handler.id().to_string(), handler);
    }

    /// Build the registry pre-wired with all 15 canonical slots.
    pub fn with_builtin_slots() -> Self {
        let mut registry = CapabilityRegistry::new();
        for handler in capabilities::all() {
            registry.register(handler);
        }
        registry
    }

    /// Look up a handler by slot ID.
    pub fn get(&self, id: &str) -> Option<Arc<dyn CapabilityHandler>> {
        self.handlers.get(id).cloned()
    }

    /// Number of registered slots.
    pub fn len(&self) -> usize {
        self.handlers.len()
    }

    /// Whether the registry is empty.
    pub fn is_empty(&self) -> bool {
        self.handlers.is_empty()
    }

    /// List all slot IDs in canonical order.
    pub fn slot_ids(&self) -> Vec<String> {
        SLOT_IDS
            .iter()
            .copied()
            .filter(|id| self.handlers.contains_key(*id))
            .map(|id| id.to_string())
            .collect()
    }

    /// Describe every registered slot, in canonical order.
    pub fn describe_all(&self) -> Vec<Json> {
        SLOT_IDS
            .iter()
            .copied()
            .filter_map(|id| self.handlers.get(id))
            .map(|h| h.describe())
            .collect()
    }
}

impl Default for CapabilityRegistry {
    fn default() -> Self {
        Self::new()
    }
}

/// A bounded event buffer shared with the UI layer. Capacity is enforced so a
/// burst of console traps or network records can never grow memory unbounded.
pub type SharedRing<T> = Arc<Mutex<RingBuffer<T>>>;

/// How many console traps the daemon keeps for agents (`traps.recent`).
pub const TRAP_CAPACITY: usize = 256;

/// Shared daemon state: the bounded trap log (m03) and the persistent prompt
/// vault (m09). Cloning is cheap; every clone shares the same storage.
#[derive(Clone)]
pub struct DaemonState {
    /// Console traps, oldest first; each carries a `seq` number.
    pub events: SharedRing<Json>,
    /// The m09 vault: built-in entries plus everything saved through
    /// `vault.upsert` (m02 skills included) since the daemon started.
    pub vault: capabilities::m09_skills_prompt_vault::SharedVault,
    seq: Arc<AtomicU64>,
}

impl Default for DaemonState {
    fn default() -> Self {
        DaemonState::with_capacity(TRAP_CAPACITY)
    }
}

impl DaemonState {
    /// State with a trap log of `capacity` entries and the built-in vault.
    pub fn with_capacity(capacity: usize) -> Self {
        use capabilities::m09_skills_prompt_vault::{builtin_entries, SharedVault, Vault};
        DaemonState {
            events: Arc::new(Mutex::new(RingBuffer::new(capacity))),
            vault: SharedVault::new(Vault::new(builtin_entries())),
            seq: Arc::new(AtomicU64::new(0)),
        }
    }

    /// Store a trap with the next sequence number (an object gets a `seq`
    /// field) and return that number.
    pub fn push_trap(&self, mut trap: Json) -> u64 {
        let seq = self.seq.fetch_add(1, Ordering::SeqCst) + 1;
        if let Json::Object(map) = &mut trap {
            map.insert("seq".into(), Json::Number(seq as f64));
        }
        self.push_event(trap);
        seq
    }

    /// Traps stored after sequence number `after`, at most `limit`, oldest
    /// first; with the latest sequence number and how many were evicted.
    pub fn traps_after(&self, after: u64, limit: usize) -> (Vec<Json>, u64, u64) {
        let (all, dropped) = self
            .events
            .lock()
            .map(|r| (r.to_vec(), r.dropped()))
            .unwrap_or_default();
        let newer: Vec<Json> = all
            .into_iter()
            .filter(|t| {
                t.get("seq")
                    .and_then(Json::as_number)
                    .is_some_and(|s| s as u64 > after)
            })
            .collect();
        let skip = newer.len().saturating_sub(limit);
        (
            newer.into_iter().skip(skip).collect(),
            self.seq.load(Ordering::SeqCst),
            dropped,
        )
    }

    /// Push an event, dropping the oldest entry if the buffer is full.
    pub fn push_event(&self, event: Json) {
        if let Ok(mut ring) = self.events.lock() {
            ring.push(event);
        }
    }

    /// A snapshot of the most recent events, oldest first.
    pub fn recent_events(&self) -> Vec<Json> {
        self.events.lock().map(|r| r.to_vec()).unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builtin_registry_has_all_15_slots() {
        let registry = CapabilityRegistry::with_builtin_slots();
        assert_eq!(registry.len(), 15);
        assert_eq!(registry.slot_ids().len(), 15);
    }

    #[test]
    fn lookups_work_by_slot_id() {
        let registry = CapabilityRegistry::with_builtin_slots();
        let handler = registry.get("m01").expect("m01 registered");
        assert_eq!(handler.id(), "m01");
        assert!(registry.get("m99").is_none());
    }

    #[test]
    fn describe_all_returns_canonical_order() {
        let registry = CapabilityRegistry::with_builtin_slots();
        let ids: Vec<String> = registry
            .describe_all()
            .iter()
            .map(|d| d["id"].as_string().unwrap().clone())
            .collect();
        assert_eq!(
            ids,
            SLOT_IDS.iter().map(|s| s.to_string()).collect::<Vec<_>>()
        );
    }

    #[test]
    fn ring_buffer_is_bounded() {
        let state = DaemonState::with_capacity(3);
        for i in 0..10 {
            state.push_event(Json::Number(i as f64));
        }
        let events = state.recent_events();
        assert_eq!(events.len(), 3);
        assert_eq!(events[0], Json::Number(7.0));
    }
}
