//! PromenADE has an identifier of its own: it used OpenIDEA's (`ai.l0ng.openidea`), so both apps
//! installed side by side shared their settings, data, single-instance lock and scheduler. On the
//! first start under the new identifier, the user's settings, history and the page's storage are
//! copied from the old directories; caches, indexes and installed tools are left behind (they are
//! rebuilt or installed again when needed), and the old directories are not touched: OpenIDEA may
//! still use them.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

pub const OPENIDEA_IDENTIFIER: &str = "ai.l0ng.openidea";

/// Entries rebuilt or installed again on demand, by their path inside a data directory.
const LEFT_BEHIND: &[&str] = &[
    "tools",
    "jdks",
    "index",
    "cache",
    "lsp",
    "language-server-runtimes",
    "notebook-runtime",
    "server",
    "logs",
    "agents/tools",
    "web-server",
];

/// Cache folders of the webview (WebView2, WebKitGTK), wherever they are.
const CACHE_NAMES: &[&str] = &["Cache", "Code Cache", "GPUCache", "GrShaderCache", "ShaderCache", "CacheStorage"];

/// A file larger than this is left behind: settings and history are small, a large file is a
/// cache or a download.
const MAX_FILE: u64 = 64 * 1024 * 1024;

/// Copies OpenIDEA's directories for `identifier` the first time it starts. Call before anything
/// creates its directories.
pub fn adopt_openidea_data(identifier: &str) {
    if identifier == OPENIDEA_IDENTIFIER {
        return;
    }
    let mut done: Vec<PathBuf> = Vec::new();
    let roots = [
        crate::data_dirs::config_dir(OPENIDEA_IDENTIFIER).ok().zip(crate::data_dirs::config_dir(identifier).ok()),
        crate::data_dirs::data_dir(OPENIDEA_IDENTIFIER).ok().zip(crate::data_dirs::data_dir(identifier).ok()),
        crate::data_dirs::local_data_dir(OPENIDEA_IDENTIFIER)
            .ok()
            .zip(crate::data_dirs::local_data_dir(identifier).ok()),
    ];
    // On Linux the data and local data directories are one; on Windows the configuration and data.
    for (old, new) in roots.into_iter().flatten() {
        if done.contains(&new) {
            continue;
        }
        done.push(new.clone());
        if let Err(error) = adopt(&old, &new) {
            eprintln!("PromenADE: cannot copy {} to {}: {error}", old.display(), new.display());
        }
    }
}

/// Copies `old` to `new` when `new` does not exist yet, through `new.partial`: a copy cut short
/// is made again at the next start.
fn adopt(old: &Path, new: &Path) -> io::Result<()> {
    if new.exists() || !old.is_dir() {
        return Ok(());
    }
    let partial = new.with_extension("partial");
    if partial.exists() {
        fs::remove_dir_all(&partial)?;
    }
    fs::create_dir_all(&partial)?;
    copy_dir(old, &partial, Path::new(""))?;
    fs::rename(&partial, new)
}

fn left_behind(rel: &Path) -> bool {
    let rel_text = rel.to_string_lossy().replace('\\', "/");
    LEFT_BEHIND.contains(&rel_text.as_str())
        || rel.file_name().and_then(|n| n.to_str()).is_some_and(|n| CACHE_NAMES.contains(&n) || n.ends_with(".lock"))
}

fn copy_dir(from: &Path, to: &Path, rel: &Path) -> io::Result<()> {
    for entry in fs::read_dir(from)?.flatten() {
        let rel = rel.join(entry.file_name());
        if left_behind(&rel) {
            continue;
        }
        // Links and sockets (the single-instance lock) are not followed.
        let Ok(kind) = entry.file_type() else { continue };
        let target = to.join(entry.file_name());
        if kind.is_dir() {
            fs::create_dir_all(&target)?;
            copy_dir(&entry.path(), &target, &rel)?;
        } else if kind.is_file() && entry.metadata().is_ok_and(|m| m.len() <= MAX_FILE) {
            // A file in use (a database the other app holds) is skipped, not the whole copy.
            let _ = fs::copy(entry.path(), &target);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("promenade-identity-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn copies_the_settings_and_leaves_the_caches_behind() {
        let root = scratch("copy");
        let old = root.join("old");
        for (path, text) in [
            ("settings.toml", "theme = 'dark'"),
            ("history/a.json", "{}"),
            ("tools/jdtls/x.jar", "jar"),
            ("index/i", "i"),
            ("EBWebView/Default/Local Storage/leveldb/000003.log", "storage"),
            ("EBWebView/Default/Cache/data_0", "cache"),
            ("agents/tools/claude/claude", "bin"),
            ("agents/config.json", "{}"),
            ("instance.lock", ""),
        ] {
            let file = old.join(path);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, text).unwrap();
        }
        let new = root.join("new");
        adopt(&old, &new).unwrap();
        assert_eq!(fs::read_to_string(new.join("settings.toml")).unwrap(), "theme = 'dark'");
        assert!(new.join("history/a.json").is_file());
        assert!(new.join("agents/config.json").is_file());
        assert!(new.join("EBWebView/Default/Local Storage/leveldb/000003.log").is_file());
        for gone in ["tools", "index", "EBWebView/Default/Cache", "agents/tools", "instance.lock"] {
            assert!(!new.join(gone).exists(), "{gone}");
        }
        assert!(!root.join("new.partial").exists());
        assert!(old.join("tools/jdtls/x.jar").is_file(), "the old directory is left as it was");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn copies_once_and_redoes_a_copy_cut_short() {
        let root = scratch("once");
        let old = root.join("old");
        fs::create_dir_all(&old).unwrap();
        fs::write(old.join("settings.toml"), "a").unwrap();
        fs::create_dir_all(root.join("new.partial/half")).unwrap();
        let new = root.join("new");
        adopt(&old, &new).unwrap();
        assert!(!new.join("half").exists());
        fs::write(new.join("settings.toml"), "changed in PromenADE").unwrap();
        adopt(&old, &new).unwrap();
        assert_eq!(fs::read_to_string(new.join("settings.toml")).unwrap(), "changed in PromenADE");
        let _ = fs::remove_dir_all(&root);
    }
}
