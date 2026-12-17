//! # oxidefox-protocol
//!
//! The wire contract shared by every OxideFox component. It provides a
//! dependency-free JSON implementation ([`json`]) and the strongly-typed
//! message structs ([`types`]) that flow across the IPC bus.
//!
//! Everything here compiles against the Rust standard library alone, so the
//! workspace builds offline in well under a second.

// Parses untrusted input (JSON from pages and agents): no unsafe code at all.
#![forbid(unsafe_code)]

pub mod json;
pub mod types;

pub use json::Json;
pub use types::{
    AuditIssue, CapabilityInfo, ConsoleTrap, CssRuleSlice, DomNodeCapture, HealthReport,
    NetworkRecord, RpcRequest, RpcResponse, SkillBlueprint,
};
