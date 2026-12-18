//! PromenADE: tools an agent uses to show its work in the IDE (a review plan, notes between the
//! lines of code, a task list). They only show things to the user, and change no file: each
//! resolves its paths here, then the window runs it as its action `promenade.mcp.<tool>`
//! (`src/features/ade-mcp`) and answers with the action's result.

use crate::mcp::tool::{Call, Output, PROJECT_PATH, Param, ParamType, Tool};
use ide_core::event::McpUiRequest;
use ide_core::{IdeError, IdeResult, IpcPath};
use serde_json::{Value, json};
use std::path::PathBuf;

pub(super) fn tools() -> Vec<Tool> {
    vec![show_review_plan(), annotate_code(), annotate_code_batch(), clear_annotations(), show_tasks(), update_task()]
}

/// `raw` resolved inside the project, as the window names files. A file a note goes between the
/// lines of must be there: it joins `must_exist`, checked off the async runtime. A review plan's
/// files need not be: a merge request that deletes a file lists it, and a risk can be about it.
fn ui_path(call: &Call, raw: &str, must_exist: Option<(&mut Vec<(String, PathBuf)>, String)>) -> IdeResult<Value> {
    let path = call.resolve_inside(raw)?;
    if let Some((list, label)) = must_exist {
        list.push((label, path.clone()));
    }
    serde_json::to_value(IpcPath(path)).map_err(|e| IdeError::invalid(e.to_string()))
}

/// The first of `paths` that is not a file, as an error; a batch can name hundreds of them.
async fn check_files(paths: Vec<(String, PathBuf)>) -> IdeResult<()> {
    if paths.is_empty() {
        return Ok(());
    }
    crate::ops::blocking(move || {
        for (label, path) in paths {
            if !path.is_file() {
                return Err(IdeError::not_found(label));
            }
        }
        Ok(())
    })
    .await
}

/// Forwards the call to the window, its `filePath`, `files[].path`, `notes[].filePath`, `done[]`
/// and the `filePath` of `risks[]` resolved.
async fn forward(call: Call) -> IdeResult<Output> {
    call.needs_window()?;
    let mut args = match call.args.clone() {
        Value::Object(map) => map,
        _ => Default::default(),
    };
    args.remove(PROJECT_PATH);
    let mut must_exist = Vec::new();
    if let Some(Value::String(raw)) = args.get("filePath").cloned() {
        let label = format!("File {raw} doesn't exist");
        args.insert("filePath".into(), ui_path(&call, &raw, Some((&mut must_exist, label)))?);
    }
    if let Some(Value::Array(files)) = args.get_mut("files") {
        for file in files.iter_mut() {
            let Some(raw) = file.get("path").and_then(Value::as_str).map(str::to_owned) else {
                return Err(IdeError::invalid("each entry of `files` needs a `path`"));
            };
            file["path"] = ui_path(&call, &raw, None)?;
        }
    }
    if let Some(Value::Array(notes)) = args.get_mut("notes") {
        for (i, note) in notes.iter_mut().enumerate() {
            let Some(raw) = note.get("filePath").and_then(Value::as_str).map(str::to_owned) else {
                return Err(IdeError::invalid(format!("notes[{i}] needs a `filePath`")));
            };
            let label = format!("notes[{i}]: File {raw} doesn't exist");
            note["filePath"] = ui_path(&call, &raw, Some((&mut must_exist, label)))
                .map_err(|e| IdeError::invalid(format!("notes[{i}]: {e}")))?;
        }
    }
    if let Some(Value::Array(done)) = args.get_mut("done") {
        for (i, entry) in done.iter_mut().enumerate() {
            let Some(raw) = entry.as_str().map(str::to_owned) else {
                return Err(IdeError::invalid(format!("done[{i}] must be a file path")));
            };
            *entry = ui_path(&call, &raw, None).map_err(|e| IdeError::invalid(format!("done[{i}]: {e}")))?;
        }
    }
    if let Some(Value::Array(items)) = args.get_mut("risks") {
        for item in items.iter_mut() {
            if let Some(raw) = item.get("filePath").and_then(Value::as_str).map(str::to_owned) {
                item["filePath"] = ui_path(&call, &raw, None)?;
            }
        }
    }
    check_files(must_exist).await?;
    let request = McpUiRequest::Promenade { tool: call.tool.clone(), args: Value::Object(args) };
    let answer = call.ask_value(request).await?;
    Ok(Output::text(answer.unwrap_or_else(|| "Done".into())))
}

/// A risk of the merge request, optionally tied to a place in the code.
fn point_schema(what: &str) -> Value {
    json!({
        "type": "array",
        "description": what,
        "items": {
            "type": "object",
            "properties": {
                "text": { "type": "string", "description": "One to three sentences, plain text" },
                "filePath": { "type": "string", "description": "Optional: the file it is about, relative to the project root" },
                "line": { "type": "integer", "description": "Optional: 1-based line in that file" }
            },
            "required": ["text"]
        }
    })
}

/// How risky one block of changes is, for the icon at the block.
fn level_schema() -> Value {
    json!({
        "type": "string",
        "enum": ["low", "medium", "high"],
        "description": "How risky this block is: high when it can break behaviour, security or data; low for safe, mechanical changes"
    })
}

fn show_review_plan() -> Tool {
    Tool::new(
        "show_review_plan",
        "Shows the user your review of the changes in the IDE, as a merge request page: a summary,
an overview of what the merge request does (Markdown, with Mermaid diagrams when a flow, a
sequence or a data model makes it clearer), the risks, and the files in the order you recommend
reviewing them, each with a risk level, a one-line summary and a mark out of 10. Tests come last,
apart (`test: true`). Call it early, once you know the changes, with the files in review order: it
replaces the previous plan, and its answer lists every block of changes to explain with
annotate_code_batch, file by file. Call it again with `update: true` at the end: only the fields
you send change (files merged by path). Paths are relative to the project root.",
        forward,
    )
    .param(Param::optional("summary", ParamType::String, "What the merge request does, in 1 to 3 sentences"))
    .param(Param::optional(
        "overview",
        ParamType::String,
        "The merge request page's body in Markdown: what changes and why, how the pieces fit, with ```mermaid diagrams where they help",
    ))
    .schema_param("risks", false, point_schema("What can break: behaviour, security, data, performance"))
    .schema_param(
        "files",
        false,
        json!({
            "type": "array",
            "description": "Every changed file, in the order to review them: what the rest depends on first, tests last. Required unless `update` is true",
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
                    "focus": { "type": "string", "description": "Optional: what the reviewer should check closely" },
                    "score": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 10,
                        "description": "Optional: your mark for the quality of this file's changes, 1 (poor) to 10 (excellent)"
                    },
                    "test": { "type": "boolean", "description": "True for test files: they are listed apart, after the code" }
                },
                "required": ["path", "risk", "summary"]
            }
        }),
    )
    .param(Param::optional(
        "update",
        ParamType::Boolean,
        "True to update the plan shown instead of replacing it: the fields given change, the files merge by path",
    ))
}

fn annotate_code() -> Tool {
    Tool::new(
        "annotate_code",
        "Explains one block of changes of a file in the IDE editor, as a note the reviewer opens
from the gutter: what the block does and why, in Markdown, with how risky it is. Every block of
changes gets one, without exception (show_review_plan's answer lists them); risks of the whole
merge request belong in show_review_plan. Notes stay until clear_annotations removes them.
Returns the note's id and the file's blocks still unexplained.",
        forward,
    )
    .param(Param::required("filePath", ParamType::String, "Path relative to the project root"))
    .param(Param::required("line", ParamType::Integer, "1-based first line of the block"))
    .param(Param::optional("endLine", ParamType::Integer, "1-based last line of the block"))
    .param(Param::required("text", ParamType::String, "The explanation, in Markdown"))
    .schema_param("level", false, level_schema())
}

fn annotate_code_batch() -> Tool {
    Tool::new(
        "annotate_code_batch",
        "annotate_code for many blocks at once: the notes of a whole file, or of several small
files, in one call. Prefer it to annotate_code as soon as there is more than one block to
explain; send each file's notes as soon as you have read it, before moving on to the next file.
Note only the blocks worth explaining; a file you finish without any note goes in `done`.
Returns how many notes were added and the next file to review.",
        forward,
    )
    .schema_param(
        "notes",
        false,
        json!({
            "type": "array",
            "description": "The notes, each explaining one block of changes; their files are done",
            "items": {
                "type": "object",
                "properties": {
                    "filePath": { "type": "string", "description": "Path relative to the project root" },
                    "line": { "type": "integer", "description": "1-based first line of the block" },
                    "endLine": { "type": "integer", "description": "1-based last line of the block" },
                    "text": { "type": "string", "description": "The explanation, in Markdown" },
                    "level": level_schema()
                },
                "required": ["filePath", "line", "text"]
            }
        }),
    )
    .schema_param(
        "done",
        false,
        json!({
            "type": "array",
            "description": "Files you have finished that need no note (or no more notes), relative to the project root",
            "items": { "type": "string" }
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
