//! Build provenance: GitHub's attestation of where a release was built.

#[allow(unused_imports)]
use super::*;

/// The first release whose archives carry a Sigstore build provenance
/// (`actions/attest-build-provenance` in `release.yml`). From it on, an
/// archive GitHub holds no provenance for is refused.
pub const FIRST_ATTESTED: &str = "v0.12.0-preview.1";

/// GitHub's attestation list for one archive digest in OxideFox's own
/// repository, build provenance only.
pub fn attestation_url(sha256_hex: &str) -> String {
    let repo = RELEASES_API
        .split("/releases")
        .next()
        .unwrap_or(RELEASES_API);
    format!("{repo}/attestations/sha256:{sha256_hex}?predicate_type=provenance")
}

/// What GitHub says about an archive's build provenance.
#[derive(Debug, PartialEq, Eq)]
pub enum Provenance {
    /// `n` provenance attestations for exactly this digest, in this repository.
    Found(usize),
    /// None (GitHub answered 404, or an empty list).
    Missing,
    /// GitHub could not be asked (offline, rate limit): the reason.
    Unknown(String),
}

/// Whether an archive without `SHA256SUMS.txt` may be installed: only a
/// release older than [`FIRST_ATTESTED`] (a rollback to one published
/// before checksums and provenance were). Any newer one without them is
/// not OxideFox's release workflow's output: refused, nothing installed.
pub fn unverified_verdict(tag: &str) -> Result<(), String> {
    if compare_versions(tag, FIRST_ATTESTED) == std::cmp::Ordering::Less {
        Ok(())
    } else {
        Err(format!(
            "{tag} has no SHA256SUMS.txt, so it cannot be verified; nothing was installed"
        ))
    }
}

/// Read the answer of [`attestation_url`] (a `curl -f` failure for 404).
pub fn provenance_of(answer: Result<String, String>) -> Provenance {
    match answer {
        Ok(body) => match Json::parse(&body) {
            Ok(json) => match json.get("attestations") {
                Some(Json::Array(list)) if !list.is_empty() => Provenance::Found(list.len()),
                Some(Json::Array(_)) => Provenance::Missing,
                _ => Provenance::Unknown("unexpected answer from GitHub".into()),
            },
            Err(err) => Provenance::Unknown(err),
        },
        Err(err) if err.contains("error: 404") => Provenance::Missing,
        Err(err) => Provenance::Unknown(err),
    }
}

/// What the update does with a release's provenance: `Ok(log line)` to go
/// on, `Err(reason)` to refuse. A missing provenance is refused from
/// [`FIRST_ATTESTED`] on (older releases never had one); GitHub out of reach
/// is a warning, since the SHA-256 already matched.
pub fn provenance_verdict(tag: &str, provenance: &Provenance) -> Result<String, String> {
    match provenance {
        Provenance::Found(_) => Ok(
            "build provenance found on GitHub for this exact archive (Sigstore, release.yml)"
                .into(),
        ),
        Provenance::Missing if compare_versions(tag, FIRST_ATTESTED) != std::cmp::Ordering::Less => Err(format!(
            "GitHub holds no build provenance for this {tag} archive, though every release since {FIRST_ATTESTED} has one; nothing was installed"
        )),
        Provenance::Missing => Ok(format!(
            "{tag} predates build provenance ({FIRST_ATTESTED}); only the SHA-256 is checked"
        )),
        Provenance::Unknown(why) => Ok(format!(
            "warning: could not ask GitHub for the build provenance ({why}); the SHA-256 matched"
        )),
    }
}
