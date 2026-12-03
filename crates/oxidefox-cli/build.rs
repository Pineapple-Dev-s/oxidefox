//! Windows resources for `OxideFox.exe` and `oxidefox.exe`, without a
//! resource compiler: this script writes a binary `.res` file (the format
//! `rc.exe` produces) holding the OxideFox icon and a VERSIONINFO block, and
//! hands it to the MSVC linker, which accepts `.res` inputs directly.
//!
//! Other targets are untouched. Rust std only.

use std::env;
use std::fs;
use std::path::PathBuf;

const RT_ICON: u16 = 3;
const RT_GROUP_ICON: u16 = 14;
const RT_VERSION: u16 = 16;
const LANG_EN_US: u16 = 0x0409;

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let ico_path = manifest_dir.join("../../engine/branding/oxidefox.ico");
    println!("cargo:rerun-if-changed={}", ico_path.display());
    println!("cargo:rerun-if-changed=build.rs");

    let windows = env::var("CARGO_CFG_TARGET_OS").map_or(false, |os| os == "windows");
    let msvc = env::var("CARGO_CFG_TARGET_ENV").map_or(false, |e| e == "msvc");
    if !(windows && msvc) {
        return;
    }
    let ico = match fs::read(&ico_path) {
        Ok(bytes) => bytes,
        Err(err) => {
            println!(
                "cargo:warning=no icon embedded ({}: {err})",
                ico_path.display()
            );
            return;
        }
    };
    let version = env::var("CARGO_PKG_VERSION").unwrap();
    let res = match build_res(&ico, &version) {
        Ok(res) => res,
        Err(err) => {
            println!("cargo:warning=no icon embedded ({err})");
            return;
        }
    };
    let out = PathBuf::from(env::var("OUT_DIR").unwrap()).join("oxidefox.res");
    fs::write(&out, res).unwrap();
    println!("cargo:rustc-link-arg-bins={}", out.display());
}

fn push_u16(buf: &mut Vec<u8>, v: u16) {
    buf.extend_from_slice(&v.to_le_bytes());
}

fn push_u32(buf: &mut Vec<u8>, v: u32) {
    buf.extend_from_slice(&v.to_le_bytes());
}

fn pad4(buf: &mut Vec<u8>) {
    while buf.len() % 4 != 0 {
        buf.push(0);
    }
}

fn utf16z(s: &str) -> Vec<u8> {
    let mut out = Vec::new();
    for unit in s.encode_utf16().chain(Some(0)) {
        push_u16(&mut out, unit);
    }
    out
}

/// One resource entry with ordinal type and name.
fn resource(buf: &mut Vec<u8>, kind: u16, name: u16, flags: u16, data: &[u8]) {
    push_u32(buf, data.len() as u32); // DataSize
    push_u32(buf, 32); // HeaderSize
    push_u16(buf, 0xFFFF);
    push_u16(buf, kind);
    push_u16(buf, 0xFFFF);
    push_u16(buf, name);
    push_u32(buf, 0); // DataVersion
    push_u16(buf, flags); // MemoryFlags
    push_u16(buf, if kind == 0 { 0 } else { LANG_EN_US });
    push_u32(buf, 0); // Version
    push_u32(buf, 0); // Characteristics
    buf.extend_from_slice(data);
    pad4(buf);
}

fn build_res(ico: &[u8], version: &str) -> Result<Vec<u8>, String> {
    let read_u16 = |at: usize| -> Result<u16, String> {
        ico.get(at..at + 2)
            .map(|b| u16::from_le_bytes([b[0], b[1]]))
            .ok_or_else(|| "truncated .ico".to_string())
    };
    let read_u32 = |at: usize| -> Result<u32, String> {
        ico.get(at..at + 4)
            .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .ok_or_else(|| "truncated .ico".to_string())
    };
    if read_u16(0)? != 0 || read_u16(2)? != 1 {
        return Err("not an .ico file".into());
    }
    let count = read_u16(4)? as usize;

    let mut res = Vec::new();
    resource(&mut res, 0, 0, 0, &[]); // the empty leading entry

    let mut group = Vec::new();
    push_u16(&mut group, 0);
    push_u16(&mut group, 1);
    push_u16(&mut group, count as u16);
    for i in 0..count {
        let entry = 6 + i * 16;
        let size = read_u32(entry + 8)? as usize;
        let offset = read_u32(entry + 12)? as usize;
        let image = ico
            .get(offset..offset + size)
            .ok_or("icon image out of bounds")?;
        let id = (i + 1) as u16;
        resource(&mut res, RT_ICON, id, 0x1010, image);
        group.extend_from_slice(&ico[entry..entry + 4]); // width, height, colours, reserved
        push_u16(&mut group, read_u16(entry + 4)?); // planes
        push_u16(&mut group, read_u16(entry + 6)?); // bit count
        push_u32(&mut group, size as u32);
        push_u16(&mut group, id);
    }
    resource(&mut res, RT_GROUP_ICON, 1, 0x1030, &group);
    resource(&mut res, RT_VERSION, 1, 0x0030, &version_info(version));
    Ok(res)
}

/// A VERSIONINFO node: header, key, value, children (each DWORD-aligned).
fn node(key: &str, value: &[u8], value_len: u16, text: bool, children: &[Vec<u8>]) -> Vec<u8> {
    let mut buf = vec![0, 0];
    push_u16(&mut buf, value_len);
    push_u16(&mut buf, u16::from(text));
    buf.extend_from_slice(&utf16z(key));
    pad4(&mut buf);
    buf.extend_from_slice(value);
    for child in children {
        pad4(&mut buf);
        buf.extend_from_slice(child);
    }
    let len = buf.len() as u16;
    buf[..2].copy_from_slice(&len.to_le_bytes());
    buf
}

fn version_info(version: &str) -> Vec<u8> {
    let numbers: Vec<u16> = version
        .split(|c: char| c == '.' || c == '-')
        .filter_map(|p| p.parse().ok())
        .chain(std::iter::repeat(0))
        .take(4)
        .collect();
    let ms = (u32::from(numbers[0]) << 16) | u32::from(numbers[1]);
    let ls = (u32::from(numbers[2]) << 16) | u32::from(numbers[3]);
    let mut fixed = Vec::new();
    for v in [
        0xFEEF_04BD,
        0x0001_0000,
        ms,
        ls,
        ms,
        ls,
        0x3F,
        0,
        0x0004_0004,
        1,
        0,
        0,
        0,
    ] {
        push_u32(&mut fixed, v);
    }
    let string = |key: &str, value: &str| {
        let data = utf16z(value);
        node(key, &data, (data.len() / 2) as u16, true, &[])
    };
    let strings = vec![
        string("CompanyName", "OxideFox"),
        string("FileDescription", "OxideFox"),
        string("FileVersion", version),
        string("InternalName", "OxideFox"),
        string(
            "LegalCopyright",
            "OxideFox contributors. MPL-2.0. Gecko by Mozilla.",
        ),
        string("OriginalFilename", "OxideFox.exe"),
        string("ProductName", "OxideFox"),
        string("ProductVersion", version),
    ];
    let table = node("040904B0", &[], 0, true, &strings);
    let string_file_info = node("StringFileInfo", &[], 0, true, &[table]);
    let mut translation = Vec::new();
    push_u16(&mut translation, LANG_EN_US);
    push_u16(&mut translation, 0x04B0);
    let var = node("Translation", &translation, 4, false, &[]);
    let var_file_info = node("VarFileInfo", &[], 0, true, &[var]);
    node(
        "VS_VERSION_INFO",
        &fixed,
        fixed.len() as u16,
        false,
        &[string_file_info, var_file_info],
    )
}
