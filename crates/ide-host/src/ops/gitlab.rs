//! GitLab (PromenADE): the REST API through the `glab` CLI, which holds the user's login for
//! gitlab.com and self-hosted instances (`glab auth login --hostname …`), the way
//! [`super::github`] goes through `gh`. No token passes through the IDE.

use super::blocking;
use crate::Host;
use ide_command::command;
use ide_core::cli_process::{CliTool, Decoding, Input};
use ide_core::{IdeError, IdeResult};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tokio::sync::Semaphore;

const GLAB: CliTool = CliTool::new("glab", Decoding::Utf8Lossy);
/// For binary bodies (an image uploaded to a comment): stdout base64-encoded.
const GLAB_BINARY: CliTool = CliTool::new("glab", Decoding::Base64);
const TIMEOUT: Duration = Duration::from_secs(60);
const METHODS: &[&str] = &["GET", "POST", "PUT", "DELETE"];
/// `glab` runs at once: a big project's GitLab window asks for many things (emoji, labels, pages
/// of merge requests); more processes than this only wait on the server and fill the blocking
/// pool every other IDE command needs.
const GLAB_AT_ONCE: usize = 6;
static GLAB_SLOTS: Semaphore = Semaphore::const_new(GLAB_AT_ONCE);
/// How long a failed lookup of `glab` holds: it is looked for again after, once installed.
const NOT_FOUND_FOR: Duration = Duration::from_secs(30);

/// A GitLab REST call through `glab api` (`projects/group%2Frepo/merge_requests`, …).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GlabApiRequest {
    /// `GET`, `POST`, `PUT`, `DELETE`.
    pub method: String,
    /// The path under `/api/v4/`.
    pub endpoint: String,
    /// JSON request body, sent on stdin.
    pub body: Option<String>,
    /// Follow the pages; the result is one array of all of them.
    pub paginate: bool,
    /// The instance (`gitlab.example.com`); none: glab's default host.
    #[serde(default)]
    pub host: Option<String>,
    /// The body is binary (an uploaded image): it is returned base64-encoded.
    #[serde(default)]
    pub binary: bool,
}

/// `glab api` arguments for `req`.
pub fn api_args(req: &GlabApiRequest) -> IdeResult<Vec<String>> {
    let method = req.method.to_ascii_uppercase();
    if !METHODS.contains(&method.as_str()) {
        return Err(IdeError::invalid(format!("unsupported HTTP method {}", req.method)));
    }
    let endpoint = req.endpoint.trim();
    if endpoint.is_empty() || endpoint.starts_with('-') || endpoint.contains("://") {
        return Err(IdeError::invalid(format!("not a GitLab API endpoint: {endpoint}")));
    }
    let mut args: Vec<String> = vec!["api".into(), "--method".into(), method, endpoint.into()];
    if let Some(host) = req.host.as_deref().map(str::trim).filter(|h| !h.is_empty()) {
        if !is_host(host) {
            return Err(IdeError::invalid(format!("not a GitLab host: {host}")));
        }
        args.push("--hostname".into());
        args.push(host.into());
    }
    if req.body.is_some() {
        args.push("--header".into());
        args.push("Content-Type: application/json".into());
        args.push("--input".into());
        args.push("-".into());
    }
    if req.paginate {
        args.push("--paginate".into());
    }
    Ok(args)
}

/// `host` or `host:port`, as glab's `--hostname` takes it.
fn is_host(host: &str) -> bool {
    let (name, port) = host.split_once(':').unwrap_or((host, "1"));
    !name.is_empty()
        && !name.starts_with(['-', '.'])
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.')
        && !port.is_empty()
        && port.bytes().all(|b| b.is_ascii_digit())
}

/// `glab --paginate` prints the pages' arrays one after the other (`[…][…]`): one array.
pub fn join_pages(out: &str) -> String {
    let text = out.trim();
    if !text.starts_with('[') {
        return text.to_owned();
    }
    let mut items: Vec<serde_json::Value> = Vec::new();
    let stream = serde_json::Deserializer::from_str(text).into_iter::<serde_json::Value>();
    for page in stream {
        match page {
            Ok(serde_json::Value::Array(page)) => items.extend(page),
            _ => return text.to_owned(),
        }
    }
    serde_json::Value::Array(items).to_string()
}

/// The last lookup of `glab` on the PATH, and when it was made.
static GLAB_EXE: Mutex<Option<(Option<PathBuf>, Instant)>> = Mutex::new(None);

/// `glab`'s path, looked up on the PATH once: every API call used to search it again. A found
/// path is kept while it is there; a miss is retried after [`NOT_FOUND_FOR`].
fn glab_executable() -> Option<PathBuf> {
    let mut cached = GLAB_EXE.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((found, at)) = cached.as_ref() {
        match found {
            Some(path) if path.is_file() => return Some(path.clone()),
            None if at.elapsed() < NOT_FOUND_FOR => return None,
            _ => {}
        }
    }
    let found = ide_core::tool_path::find_command("glab", &ide_core::tool_path::search_path(), Path::new(""));
    *cached = Some((found.clone(), Instant::now()));
    found
}

fn glab(root: &Path, args: &[String]) -> IdeResult<Command> {
    let exe = glab_executable()
        .ok_or_else(|| IdeError::unavailable("glab executable not found; install the GitLab CLI (glab)"))?;
    let mut cmd = Command::new(exe);
    cmd.current_dir(root)
        .args(args)
        .env("NO_PROMPT", "1")
        .env("GLAB_CHECK_UPDATE", "false")
        .env("GLAB_NO_UPDATE_NOTIFIER", "1")
        .env("PAGER", "cat")
        .env("NO_COLOR", "1")
        .env("GIT_TERMINAL_PROMPT", "0");
    Ok(cmd)
}

/// Runs `req` in `root`; returns the response body (JSON text).
pub fn api(root: &Path, req: &GlabApiRequest) -> IdeResult<String> {
    let args = api_args(req)?;
    let tool = if req.binary { GLAB_BINARY } else { GLAB };
    let out = tool.run_with_input(glab(root, &args)?, req.body.as_deref().map(Input::Threaded), TIMEOUT, None)?;
    if !out.success {
        // A binary run's stderr is base64 too.
        let stderr = if req.binary { String::new() } else { out.stderr.trim().to_owned() };
        let stdout = if req.binary { "" } else { out.stdout.trim() };
        let message = [stderr.as_str(), stdout].into_iter().find(|s| !s.is_empty()).unwrap_or("glab failed");
        return Err(IdeError::unavailable(message.to_owned()));
    }
    Ok(if req.paginate { join_pages(&out.stdout) } else { out.stdout })
}

/// Whether glab is installed (the GitLab window explains how to set it up otherwise).
#[command(trust = trusted)]
pub async fn glab_available(host: &Host, window: &str) -> IdeResult<bool> {
    let _ = (host, window);
    blocking(|| Ok(glab_executable().is_some())).await
}

/// A GitLab REST call through `glab api`, in the project's repository; returns the body.
#[command(trust = trusted)]
pub async fn glab_api(host: &Host, window: &str, repo: Option<PathBuf>, request: GlabApiRequest) -> IdeResult<String> {
    let project = host.project(window)?;
    let root =
        match repo {
            Some(at) => project.repos().at_root(&at).map(|r| r.root().to_path_buf()).ok_or_else(|| {
                IdeError::unavailable(format!("{} is not a git repository of the project", at.display()))
            })?,
            None => project.repos().primary().map_or_else(|| project.root.clone(), |r| r.root().to_path_buf()),
        };
    // Waits for a slot here, on the async side, rather than holding a blocking thread.
    let _slot = GLAB_SLOTS.acquire().await.map_err(|e| IdeError::unavailable(e.to_string()))?;
    blocking(move || api(&root, &request)).await
}

ide_command::domain!(
    gitlab:
    glab_api,
    glab_available,
);

#[cfg(test)]
mod tests {
    use super::*;

    fn req(method: &str, endpoint: &str) -> GlabApiRequest {
        GlabApiRequest {
            method: method.into(),
            endpoint: endpoint.into(),
            body: None,
            paginate: false,
            host: None,
            binary: false,
        }
    }

    #[test]
    fn builds_glab_api_arguments() {
        assert_eq!(
            api_args(&req("get", "projects/a%2Fb/merge_requests")).unwrap(),
            ["api", "--method", "GET", "projects/a%2Fb/merge_requests"]
        );
        let post = GlabApiRequest {
            body: Some("{}".into()),
            paginate: true,
            host: Some("gitlab.example.com:8443".into()),
            ..req("POST", "projects/1/issues/2/notes")
        };
        assert_eq!(
            api_args(&post).unwrap(),
            [
                "api",
                "--method",
                "POST",
                "projects/1/issues/2/notes",
                "--hostname",
                "gitlab.example.com:8443",
                "--header",
                "Content-Type: application/json",
                "--input",
                "-",
                "--paginate"
            ]
        );
    }

    #[test]
    fn refuses_what_is_not_an_api_call() {
        assert!(api_args(&req("PATCH", "projects")).is_err());
        assert!(api_args(&req("GET", "--help")).is_err());
        assert!(api_args(&req("GET", "https://evil.example/api")).is_err());
        assert!(api_args(&GlabApiRequest { host: Some("-x".into()), ..req("GET", "projects") }).is_err());
        assert!(api_args(&GlabApiRequest { host: Some("a b".into()), ..req("GET", "projects") }).is_err());
    }

    #[test]
    fn joins_the_pages_into_one_array() {
        assert_eq!(join_pages("[1,2]\n[3]"), "[1,2,3]");
        assert_eq!(join_pages("[]"), "[]");
        assert_eq!(join_pages("{\"id\":1}"), "{\"id\":1}");
    }
}
