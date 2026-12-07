use super::{param_str, MethodNotFound, ParamError};
use crate::pty::PtyCreateRequest;
use crate::HostContext;
use anyhow::Result;
use serde_json::{json, Value};
use std::collections::HashMap;

fn param_u16(params: &Value, key: &str) -> Result<u16> {
    let raw = params
        .get(key)
        .and_then(Value::as_u64)
        .ok_or_else(|| anyhow::Error::new(ParamError(format!("missing integer param '{key}'"))))?;
    if raw == 0 {
        return Err(anyhow::Error::new(ParamError(format!(
            "param '{key}' must be >= 1"
        ))));
    }
    u16::try_from(raw).map_err(|_| {
        anyhow::Error::new(ParamError(format!("param '{key}' out of u16 range: {raw}")))
    })
}

pub(super) fn handle(ctx: &HostContext, method: &str, params: &Value) -> Result<Value> {
    match method {
        "pty.create" => {
            let id = param_str(params, "id")?.to_string();
            let cwd = param_str(params, "cwd")?.to_string();
            let shell = params
                .get("shell")
                .and_then(Value::as_str)
                .map(ToString::to_string);
            let args = params
                .get("args")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_str)
                        .map(ToString::to_string)
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            let cols = params
                .get("cols")
                .and_then(Value::as_u64)
                .and_then(|v| u16::try_from(v).ok());
            let rows = params
                .get("rows")
                .and_then(Value::as_u64)
                .and_then(|v| u16::try_from(v).ok());
            let env = params
                .get("env")
                .and_then(Value::as_object)
                .map(|obj| {
                    obj.iter()
                        .filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string())))
                        .collect::<HashMap<_, _>>()
                })
                .unwrap_or_default();

            let result = ctx.pty.create(PtyCreateRequest {
                id,
                shell,
                args,
                cwd,
                cols,
                rows,
                env,
            })?;
            Ok(serde_json::to_value(result)?)
        }

        "pty.write" => {
            let id = param_str(params, "id")?;
            let data = param_str(params, "data")?;
            let ok = ctx.pty.write(id, data)?;
            Ok(json!({ "ok": ok }))
        }

        "pty.resize" => {
            let id = param_str(params, "id")?;
            let cols = param_u16(params, "cols")?;
            let rows = param_u16(params, "rows")?;
            let ok = ctx.pty.resize(id, cols, rows)?;
            Ok(json!({ "ok": ok }))
        }

        "pty.read" => {
            let id = param_str(params, "id")?;
            let result = ctx.pty.read(id);
            Ok(serde_json::to_value(result)?)
        }

        "pty.kill" => {
            let id = param_str(params, "id")?;
            let ok = ctx.pty.kill(id);
            Ok(json!({ "ok": ok }))
        }

        other => anyhow::bail!(MethodNotFound(other.to_string())),
    }
}
