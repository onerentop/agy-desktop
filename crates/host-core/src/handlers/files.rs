use super::{param_str, MethodNotFound};
use crate::{workspace, HostContext};
use anyhow::Result;
use serde_json::{json, Value};

pub(super) fn handle(_ctx: &HostContext, method: &str, params: &Value) -> Result<Value> {
    match method {
        "files.listTree" => {
            let project_path = param_str(params, "projectPath")?;
            let rel_dir = params.get("relDir").and_then(Value::as_str);
            let max_depth = params
                .get("maxDepth")
                .and_then(Value::as_u64)
                .unwrap_or(3) as usize;
            Ok(serde_json::to_value(workspace::list_tree(
                project_path,
                rel_dir,
                max_depth,
            )?)?)
        }

        "files.readText" => {
            let project_path = param_str(params, "projectPath")?;
            let rel_path = param_str(params, "relPath")?;
            let max_bytes = params
                .get("maxBytes")
                .and_then(Value::as_u64)
                .map(|v| v as usize);
            Ok(serde_json::to_value(workspace::read_text(
                project_path,
                rel_path,
                max_bytes,
            )?)?)
        }

        "files.writeText" => {
            let project_path = param_str(params, "projectPath")?;
            let rel_path = param_str(params, "relPath")?;
            let content = param_str(params, "content")?;
            let byte_length = workspace::write_text(project_path, rel_path, content)?;
            Ok(json!({ "ok": true, "byteLength": byte_length }))
        }

        "files.searchNames" => {
            let project_path = param_str(params, "projectPath")?;
            let query = params.get("query").and_then(Value::as_str).unwrap_or("");
            let limit = params
                .get("limit")
                .and_then(Value::as_u64)
                .unwrap_or(40) as usize;
            Ok(serde_json::to_value(workspace::search_names(
                project_path,
                query,
                limit,
            )?)?)
        }

        "files.searchDirs" => {
            let project_path = param_str(params, "projectPath")?;
            let query = params.get("query").and_then(Value::as_str).unwrap_or("");
            let limit = params
                .get("limit")
                .and_then(Value::as_u64)
                .unwrap_or(20) as usize;
            Ok(serde_json::to_value(workspace::search_dirs(
                project_path,
                query,
                limit,
            )?)?)
        }

        other => anyhow::bail!(MethodNotFound(other.to_string())),
    }
}
