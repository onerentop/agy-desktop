mod computer;
mod computer_execute;
mod files;
mod git;
mod permissions;
mod projects;
mod pty;
mod sessions;
mod system;
mod tasks;

use crate::rpc::{
    RpcRequest, RpcResponse, ERR_INTERNAL, ERR_INVALID_PARAMS, ERR_INVALID_REQUEST,
    ERR_METHOD_NOT_FOUND,
};
use crate::HostContext;
use anyhow::Result;
use serde_json::Value;

#[derive(Debug)]
pub(crate) struct ParamError(pub(crate) String);

impl std::fmt::Display for ParamError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl std::error::Error for ParamError {}

#[derive(Debug)]
pub(crate) struct MethodNotFound(pub(crate) String);

impl std::fmt::Display for MethodNotFound {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Method not found: {}", self.0)
    }
}

impl std::error::Error for MethodNotFound {}

pub(crate) fn param_str<'a>(params: &'a Value, key: &str) -> Result<&'a str> {
    params
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| anyhow::Error::new(ParamError(format!("missing string param '{key}'"))))
}

fn dispatch_inner(ctx: &HostContext, method: &str, params: &Value) -> Result<Value> {
    let prefix = method.split('.').next().unwrap_or("");
    match prefix {
        "project" | "memory" => projects::handle(ctx, method, params),
        "session" | "turn" | "transcript" | "context" | "search" | "todo" | "artifacts" => {
            sessions::handle(ctx, method, params)
        }
        "permission" | "plan" | "audit" => permissions::handle(ctx, method, params),
        "review" | "worktree" => git::handle(ctx, method, params),
        "files" => files::handle(ctx, method, params),
        "schedule" | "orchestrator" | "modes" | "modeRun" | "bg" | "issueTrigger" => {
            tasks::handle(ctx, method, params)
        }
        "computer" => computer::handle(ctx, method, params),
        "pty" => pty::handle(ctx, method, params),
        "host" | "config" | "mcp" | "skills" | "subagent" | "plugin" | "profile" | "stats"
        | "notification" | "network" | "vault" | "db" | "remoteHost" => {
            system::handle(ctx, method, params)
        }
        _ => anyhow::bail!(MethodNotFound(method.to_string())),
    }
}

pub(crate) fn dispatch_with_method_code(ctx: &HostContext, req: RpcRequest) -> RpcResponse {
    let id = req.id.clone().unwrap_or(Value::Null);
    if req.jsonrpc != "2.0" {
        return RpcResponse::err(id, ERR_INVALID_REQUEST, "jsonrpc must be '2.0'", None);
    }

    match dispatch_inner(ctx, &req.method, &req.params) {
        Ok(result) => RpcResponse::ok(id, result),
        Err(err) => {
            if let Some(m) = err.downcast_ref::<MethodNotFound>() {
                RpcResponse::err(id, ERR_METHOD_NOT_FOUND, m.to_string(), None)
            } else if let Some(p) = err.downcast_ref::<ParamError>() {
                RpcResponse::err(id, ERR_INVALID_PARAMS, p.0.clone(), None)
            } else {
                RpcResponse::err(id, ERR_INTERNAL, format!("{err:#}"), None)
            }
        }
    }
}
