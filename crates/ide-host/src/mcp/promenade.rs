//! PromenADE: tools an agent uses to show its work in the IDE (a review plan, notes between the
//! lines of code, a task list). They only show things to the user, and change no file: each
//! resolves its paths here, then the window runs it as its action `promenade.mcp.<tool>`
//! (`src/features/ade-mcp`) and answers with the action's result.

use crate::mcp::tool::{Call, Output, PROJECT_PATH, Param, ParamType, Tool};
use ide_core::event::McpUiRequest;
use ide_core::{IdeError, IdeResult, IpcPath};
use serde_json::{Value, json};

pub(super) fn tools() -> Vec<Tool> {
    vec![show_review_plan(), annotate_code(), clear_annotations(), show_tasks(), update_task()]
}

/// `raw` resolved inside the project, as the window names files.
fn ui_path(call: &Call, raw: &str) -> IdeResult<Value> {
    let path = call.resolve_inside(raw)?;
    if !path.is_file() {
        return Err(IdeError::not_found(format!("File {raw} doesn't exist")));
    }
    serde_json::to_value(IpcPath(path)).map_err(|e| IdeError::invalid(e.to_string()))
}

/// Forwards the call to the window, its `filePath` and `files[].path` resolved.
async fn forward(call: Call) -> IdeResult<Output> {
    call.needs_window()?;
    let mut args = match call.args.clone() {
        Value::Object(map) => map,
        _ => Default::default(),
    };
    args.remove(PROJECT_PATH);
    if let Some(Value::String(raw)) = args.get("filePath").cloned() {
        args.insert("filePath".into(), ui_path(&call, &raw)?);
    }
    if let Some(Value::Array(files)) = args.get_mut("files") {
        for file in files.iter_mut() {
            let Some(raw) = file.get("path").and_then(Value::as_str).map(str::to_owned) else {
                return Err(IdeError::invalid("each entry of `files` needs a `path`"));
            };
            file["path"] = ui_path(&call, &raw)?;
        }
    }
    let request = McpUiRequest::Promenade { tool: call.tool.clone(), args: Value::Object(args) };
    let answer = call.ask_value(request).await?;
    Ok(Output::text(answer.unwrap_or_else(|| "Done".into())))
}

fn show_review_plan() -> Tool {
    Tool::new(
        "show_review_plan",
        "Shows the user a review plan of the changes in the IDE's Review window: each changed file
with a risk level and a one-line summary, the riskiest first, trivial files folded away.
Call it after reading the changes when the user asks you to review them or to prepare a review;
it replaces the previous plan. Then use annotate_code to explain the non-obvious changes
between the lines of code. Paths are relative to the project root.",
        forward,
    )
    .param(Param::optional("summary", ParamType::String, "What the changes do overall, in 1 to 3 sentences"))
    .schema_param(
        "files",
        true,
        json!({
            "type": "array",
            "description": "Every changed file worth listing",
            "items": {
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Path relative to the project root" },
                    "risk": {
                        "type": "string",
                        "enum": ["high", "medium", "low", "trivial"],
                        "description": "high: logic that can break behaviour, security, data; trivial: renames, formatting, generated code"
                    },
                    "summary": { "type": "string", "description": "What changed in this file and why, in one line" },
                    "focus": { "type": "string", "description": "Optional: what the reviewer should check closely" }
                },
                "required": ["path", "risk", "summary"]
            }
        }),
    )
}

fn annotate_code() -> Tool {
    Tool::new(
        "annotate_code",
        "Shows a short note between the lines of a file in the IDE editor, right above the given
lines, as a reviewer's explanation: why a change was made, a risk, or what to check. Keep it
to a few sentences of plain text. Notes stay until clear_annotations removes them; the user
sees them while reading the code. Returns the note's id.",
        forward,
    )
    .param(Param::required("filePath", ParamType::String, "Path relative to the project root"))
    .param(Param::required("line", ParamType::Integer, "1-based first line the note is about"))
    .param(Param::optional("endLine", ParamType::Integer, "1-based last line the note is about"))
    .param(Param::required("text", ParamType::String, "The note, in plain text"))
    .schema_param(
        "kind",
        false,
        json!({
            "type": "string",
            "enum": ["note", "risk", "question"],
            "description": "note (default): an explanation; risk: something that may break; question: something to confirm with the user"
        }),
    )
}

fn clear_annotations() -> Tool {
    Tool::new(
        "clear_annotations",
        "Removes the notes annotate_code showed: those of one file, or all of them.",
        forward,
    )
    .param(Param::optional("filePath", ParamType::String, "Only this file's notes (relative to the project root)"))
}

fn show_tasks() -> Tool {
    Tool::new(
        "show_tasks",
        "Shows the user your plan for the current work as a checklist in the IDE, replacing the
previous one. Call it when you start a task of several steps, then report progress with
update_task as you go.",
        forward,
    )
    .param(Param::optional("title", ParamType::String, "What the work is about, in a few words"))
    .param(Param::required("tasks", ParamType::StringList, "The steps, in order, each a short sentence"))
}

fn update_task() -> Tool {
    Tool::new(
        "update_task",
        "Updates one step of the checklist show_tasks showed: start it, finish it, or mark it blocked.",
        forward,
    )
    .param(Param::required("task", ParamType::Integer, "1-based number of the step in the list"))
    .schema_param(
        "status",
        true,
        json!({ "type": "string", "enum": ["pending", "in_progress", "done", "blocked"], "description": "The step's new status" }),
    )
    .param(Param::optional("note", ParamType::String, "A short note shown with the step, e.g. why it is blocked"))
}
