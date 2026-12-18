//! PromenADE's MCP tools (src/mcp/promenade.rs): they resolve their paths, then ask the window,
//! whose answer is what the agent reads.

mod common;

use ide_core::{CancellationToken, IdeEvent, IpcPath, event::McpUiRequest};
use ide_host::mcp::Registry;
use ide_host::{Host, HostConfig};
use ide_mcp::ToolRegistry;
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

struct Harness {
    host: Arc<Host>,
    root: PathBuf,
    _tmp: tempfile::TempDir,
    events: Arc<Mutex<Vec<IdeEvent>>>,
}

impl Harness {
    fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(tmp.path()).unwrap().join("project");
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::write(root.join("src/a.txt"), "one\ntwo\nthree\n").unwrap();
        std::fs::write(root.join("src/b.txt"), "b\n").unwrap();
        let events = Arc::new(Mutex::new(Vec::new()));
        let sink = events.clone();
        let host = Host::new(HostConfig {
            sink_for: Box::new(move |_window| {
                let events = sink.clone();
                Arc::new(move |e| events.lock().unwrap().push(e))
            }),
            local_data_dir: tmp.path().join("local"),
            ..common::host_config(tmp.path())
        });
        let host = Arc::new(host.with_local_desktop());
        host.open_project("main", &root).unwrap();
        host.mcp_requests.set_ready("main", true);
        Self { host, root, _tmp: tmp, events }
    }

    /// Calls `name` while a window answers each PromenADE request with `answer`; returns the
    /// tool's result and the requests the window got.
    async fn call(&self, name: &str, args: Value, answer: Option<&str>) -> (Result<String, String>, Vec<McpUiRequest>) {
        let (host, root, name) = (self.host.clone(), self.root.clone(), name.to_owned());
        let call = tokio::task::spawn_blocking(move || {
            Registry::new(host).call(&root, &name, &args.to_string(), CancellationToken::new())
        });
        let (host, events, answer) = (self.host.clone(), self.events.clone(), answer.map(str::to_owned));
        let window = tokio::spawn(async move {
            let mut handled = Vec::new();
            loop {
                let pending = events.lock().unwrap().iter().find_map(|e| match e {
                    IdeEvent::McpRequest { id, request: request @ McpUiRequest::Promenade { .. } }
                        if !handled.iter().any(|(h, _)| h == id) =>
                    {
                        Some((*id, request.clone()))
                    }
                    _ => None,
                });
                if let Some((id, request)) = pending {
                    let _ = host.mcp_requests.answer_with("main", id, true, None, answer.clone());
                    handled.push((id, request));
                }
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
                if handled.len() > 4 {
                    break;
                }
            }
        });
        let result = call.await.unwrap().map_err(|e| match e {
            ide_mcp::ToolCallError::Failed(e) | ide_mcp::ToolCallError::UnknownTool(e) => e,
        });
        tokio::time::sleep(std::time::Duration::from_millis(30)).await;
        window.abort();
        let requests = self
            .events
            .lock()
            .unwrap()
            .iter()
            .filter_map(|e| match e {
                IdeEvent::McpRequest { request: r @ McpUiRequest::Promenade { .. }, .. } => Some(r.clone()),
                _ => None,
            })
            .collect();
        (result, requests)
    }

    fn ui_path(&self, rel: &str) -> Value {
        serde_json::to_value(IpcPath(self.root.join(rel))).unwrap()
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn annotate_code_asks_the_window_with_the_file_resolved() {
    let h = Harness::new();
    let (result, requests) = h
        .call(
            "annotate_code",
            json!({"filePath":"src/a.txt","line":2,"text":"Why this changed"}),
            Some("Note n1 shown above line 2."),
        )
        .await;
    assert_eq!(result.unwrap(), "Note n1 shown above line 2.");
    let [McpUiRequest::Promenade { tool, args }] = requests.as_slice() else { panic!("{requests:?}") };
    assert_eq!(tool, "annotate_code");
    assert_eq!(args, &json!({"filePath": h.ui_path("src/a.txt"), "line": 2, "text": "Why this changed"}));
}

#[tokio::test(flavor = "multi_thread")]
async fn annotate_code_batch_resolves_the_file_of_every_note() {
    let h = Harness::new();
    let notes = json!([
        {"filePath":"src/a.txt","line":1,"text":"first"},
        {"filePath":"src/b.txt","line":2,"endLine":3,"text":"second","level":"high"}
    ]);
    let (result, requests) = h.call("annotate_code_batch", json!({"notes": notes}), Some("2 notes added.")).await;
    assert_eq!(result.unwrap(), "2 notes added.");
    let [McpUiRequest::Promenade { tool, args }] = requests.as_slice() else { panic!("{requests:?}") };
    assert_eq!(tool, "annotate_code_batch");
    assert_eq!(args["notes"][0]["filePath"], h.ui_path("src/a.txt"));
    assert_eq!(args["notes"][1]["filePath"], h.ui_path("src/b.txt"));
    assert_eq!(args["notes"][1]["level"], "high");

    let bad =
        json!({"notes":[{"filePath":"src/a.txt","line":1,"text":"x"},{"filePath":"src/nope.txt","line":1,"text":"y"}]});
    let (result, after) = h.call("annotate_code_batch", bad, None).await;
    let error = result.unwrap_err();
    assert!(error.contains("notes[1]") && error.contains("src/nope.txt doesn't exist"), "{error}");
    // The requests are those of the whole test: the bad call asked the window nothing more.
    assert_eq!(after.len(), requests.len());
}

#[tokio::test(flavor = "multi_thread")]
async fn annotate_code_batch_resolves_the_files_done_without_notes() {
    let h = Harness::new();
    let (result, requests) =
        h.call("annotate_code_batch", json!({"done": ["src/a.txt", "src/b.txt"]}), Some("Done.")).await;
    assert_eq!(result.unwrap(), "Done.");
    let [McpUiRequest::Promenade { tool, args }] = requests.as_slice() else { panic!("{requests:?}") };
    assert_eq!(tool, "annotate_code_batch");
    assert_eq!(args["done"], json!([h.ui_path("src/a.txt"), h.ui_path("src/b.txt")]));
    let tools = Registry::new(h.host.clone()).tools(&h.root).unwrap();
    let batch = tools.iter().find(|t| t.name == "annotate_code_batch").unwrap();
    assert!(!batch.input_schema["required"].as_array().unwrap().iter().any(|r| r == "notes"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_missing_file_fails_without_asking_the_window() {
    let h = Harness::new();
    let (result, requests) =
        h.call("annotate_code", json!({"filePath":"src/nope.txt","line":1,"text":"x"}), None).await;
    assert!(result.unwrap_err().contains("src/nope.txt doesn't exist"));
    assert!(requests.is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn show_review_plan_resolves_every_file() {
    let h = Harness::new();
    let files = json!([
        {"path":"src/a.txt","risk":"high","summary":"core change"},
        {"path":"src/b.txt","risk":"trivial","summary":"typo"}
    ]);
    let (result, requests) = h.call("show_review_plan", json!({"summary":"All good","files":files}), None).await;
    assert_eq!(result.unwrap(), "Done");
    let [McpUiRequest::Promenade { tool, args }] = requests.as_slice() else { panic!("{requests:?}") };
    assert_eq!(tool, "show_review_plan");
    assert_eq!(args["files"][0]["path"], h.ui_path("src/a.txt"));
    assert_eq!(args["files"][1]["path"], h.ui_path("src/b.txt"));
    assert_eq!(args["files"][1]["risk"], "trivial");

    let (result, _) = h.call("show_review_plan", json!({"files":[{"risk":"low","summary":"no path"}]}), None).await;
    assert!(result.unwrap_err().contains("needs a `path`"));
}

#[tokio::test(flavor = "multi_thread")]
async fn show_review_plan_resolves_the_places_of_risks() {
    let h = Harness::new();
    let plan = json!({
        "files": [{"path":"src/a.txt","risk":"high","summary":"core change","score":7}],
        "risks": [{"text":"Shared state","filePath":"src/a.txt","line":2}, {"text":"No place"}]
    });
    let (_, requests) = h.call("show_review_plan", plan, None).await;
    let [McpUiRequest::Promenade { args, .. }] = requests.as_slice() else { panic!("{requests:?}") };
    assert_eq!(args["risks"][0]["filePath"], h.ui_path("src/a.txt"));
    assert_eq!(args["risks"][0]["line"], 2);
    assert!(args["risks"][1].get("filePath").is_none());
    assert_eq!(args["files"][0]["score"], 7);
}

#[tokio::test(flavor = "multi_thread")]
async fn show_review_plan_updates_without_files() {
    let h = Harness::new();
    let (result, requests) =
        h.call("show_review_plan", json!({"update":true,"summary":"Retries webhooks"}), Some("Plan updated.")).await;
    assert_eq!(result.unwrap(), "Plan updated.");
    let [McpUiRequest::Promenade { args, .. }] = requests.as_slice() else { panic!("{requests:?}") };
    assert_eq!(args, &json!({"update": true, "summary": "Retries webhooks"}));
}

#[tokio::test(flavor = "multi_thread")]
async fn show_review_plan_takes_a_file_the_merge_request_deletes() {
    let h = Harness::new();
    let plan = json!({
        "files": [{"path":"src/gone.txt","risk":"medium","summary":"removed"}],
        "risks": [{"text":"Still imported elsewhere?","filePath":"src/gone.txt"}]
    });
    let (result, requests) = h.call("show_review_plan", plan, None).await;
    assert_eq!(result.unwrap(), "Done");
    let [McpUiRequest::Promenade { args, .. }] = requests.as_slice() else { panic!("{requests:?}") };
    assert_eq!(args["files"][0]["path"], h.ui_path("src/gone.txt"));
    assert_eq!(args["risks"][0]["filePath"], h.ui_path("src/gone.txt"));
}

#[tokio::test(flavor = "multi_thread")]
async fn task_tools_pass_their_arguments_through() {
    let h = Harness::new();
    let (result, requests) = h.call("show_tasks", json!({"title":"Fix","tasks":["read","change"]}), Some("ok")).await;
    assert_eq!(result.unwrap(), "ok");
    let [McpUiRequest::Promenade { tool, args }] = requests.as_slice() else { panic!("{requests:?}") };
    assert_eq!((tool.as_str(), args), ("show_tasks", &json!({"title":"Fix","tasks":["read","change"]})));
}

#[tokio::test(flavor = "multi_thread")]
async fn the_tools_are_listed_with_their_schemas() {
    let h = Harness::new();
    let tools = Registry::new(h.host.clone()).tools(&h.root).unwrap();
    for name in
        ["show_review_plan", "annotate_code", "annotate_code_batch", "clear_annotations", "show_tasks", "update_task"]
    {
        let tool = tools.iter().find(|t| t.name == name).unwrap_or_else(|| panic!("{name} missing"));
        assert!(tool.read_only, "{name} changes no file");
    }
    let plan = tools.iter().find(|t| t.name == "show_review_plan").unwrap();
    assert_eq!(plan.input_schema["properties"]["files"]["items"]["required"], json!(["path", "risk", "summary"]));
    assert_eq!(plan.input_schema["properties"]["risks"]["items"]["required"], json!(["text"]));
    assert!(plan.input_schema["properties"]["overview"].is_object());
    assert!(plan.input_schema["properties"]["questions"].is_null(), "the plan has no questions");
    assert_eq!(plan.input_schema["properties"]["files"]["items"]["properties"]["score"]["maximum"], 10);
    assert_eq!(plan.input_schema["properties"]["update"]["type"], "boolean");
    assert!(!plan.input_schema["required"].as_array().unwrap().contains(&json!("files")));
    let level = json!(["low", "medium", "high"]);
    let annotate = tools.iter().find(|t| t.name == "annotate_code").unwrap();
    assert_eq!(annotate.input_schema["properties"]["level"]["enum"], level);
    let batch = tools.iter().find(|t| t.name == "annotate_code_batch").unwrap();
    assert_eq!(batch.input_schema["properties"]["notes"]["items"]["properties"]["level"]["enum"], level);
}
