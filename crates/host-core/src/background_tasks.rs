use crate::db::now_ms;
use anyhow::{bail, Context, Result};
use serde::Serialize;
use std::collections::HashMap;
use std::io::Read;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use uuid::Uuid;

const MAX_OUTPUT_BYTES: usize = 64 * 1024;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundTaskSummary {
    pub id: String,
    pub session_id: String,
    pub cwd: String,
    pub command: String,
    pub status: String,
    pub pid: Option<u32>,
    pub exit_code: Option<i32>,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    pub elapsed_ms: i64,
    pub output_bytes: usize,
    pub output_truncated: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundTaskOutput {
    pub id: String,
    pub status: String,
    pub exit_code: Option<i32>,
    pub elapsed_ms: i64,
    pub output: String,
    pub truncated: bool,
}

struct TaskInner {
    id: String,
    session_id: String,
    cwd: String,
    command: String,
    status: String,
    pid: Option<u32>,
    exit_code: Option<i32>,
    started_at: i64,
    ended_at: Option<i64>,
    output: String,
    output_truncated: bool,
    child: Option<Arc<Mutex<Child>>>,
}

impl TaskInner {
    fn elapsed_ms(&self) -> i64 {
        let end = self.ended_at.unwrap_or_else(now_ms);
        (end - self.started_at).max(0)
    }

    fn summary(&self) -> BackgroundTaskSummary {
        BackgroundTaskSummary {
            id: self.id.clone(),
            session_id: self.session_id.clone(),
            cwd: self.cwd.clone(),
            command: self.command.clone(),
            status: self.status.clone(),
            pid: self.pid,
            exit_code: self.exit_code,
            started_at: self.started_at,
            ended_at: self.ended_at,
            elapsed_ms: self.elapsed_ms(),
            output_bytes: self.output.len(),
            output_truncated: self.output_truncated,
        }
    }

    fn append_output(&mut self, chunk: &str) {
        if chunk.is_empty() {
            return;
        }
        self.output.push_str(chunk);
        if self.output.len() > MAX_OUTPUT_BYTES {
            let excess = self.output.len() - MAX_OUTPUT_BYTES;
            let mut cut = excess;
            while cut < self.output.len() && !self.output.is_char_boundary(cut) {
                cut += 1;
            }
            self.output.drain(..cut);
            self.output_truncated = true;
        }
    }
}

pub struct BackgroundTaskManager {
    tasks: Arc<Mutex<HashMap<String, Arc<Mutex<TaskInner>>>>>,
}

impl Default for BackgroundTaskManager {
    fn default() -> Self {
        Self::new()
    }
}

impl BackgroundTaskManager {
    pub fn new() -> Self {
        Self {
            tasks: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn start(
        &self,
        session_id: &str,
        cwd: &str,
        command: &str,
    ) -> Result<BackgroundTaskSummary> {
        let trimmed_cmd = command.trim();
        if trimmed_cmd.is_empty() {
            bail!("command cannot be empty");
        }
        let cwd_path = Path::new(cwd);
        if !cwd_path.exists() || !cwd_path.is_dir() {
            bail!("working directory does not exist: {cwd}");
        }

        let mut cmd = build_shell_command(trimmed_cmd, cwd_path);
        cmd.stdout(Stdio::piped()).stderr(Stdio::piped());

        let mut child = cmd
            .spawn()
            .with_context(|| format!("failed to spawn background command: {trimmed_cmd}"))?;
        let pid = Some(child.id());
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        let child_arc = Arc::new(Mutex::new(child));

        let id = Uuid::new_v4().to_string();
        let started_at = now_ms();
        let inner = Arc::new(Mutex::new(TaskInner {
            id: id.clone(),
            session_id: session_id.to_string(),
            cwd: cwd.to_string(),
            command: trimmed_cmd.to_string(),
            status: "running".to_string(),
            pid,
            exit_code: None,
            started_at,
            ended_at: None,
            output: String::new(),
            output_truncated: false,
            child: Some(child_arc.clone()),
        }));

        self.tasks.lock().unwrap_or_else(|e| e.into_inner()).insert(id.clone(), inner.clone());

        if let Some(out) = stdout {
            spawn_pipe_reader(out, inner.clone());
        }
        if let Some(err) = stderr {
            spawn_pipe_reader(err, inner.clone());
        }

        // Monitor thread polls exit without blocking stop() on the child mutex
        let monitor_inner = inner.clone();
        thread::spawn(move || loop {
            let poll_res = {
                let mut guard = child_arc.lock().unwrap_or_else(|e| e.into_inner());
                guard.try_wait()
            };
            match poll_res {
                Ok(Some(status)) => {
                    let mut st = monitor_inner.lock().unwrap_or_else(|e| e.into_inner());
                    if st.status == "running" {
                        st.status = if status.success() {
                            "completed".to_string()
                        } else {
                            "failed".to_string()
                        };
                        st.ended_at = Some(now_ms());
                    }
                    st.exit_code = status.code();
                    st.child = None;
                    break;
                }
                Ok(None) => {
                    let still_running = monitor_inner.lock().unwrap_or_else(|e| e.into_inner()).status == "running";
                    if !still_running {
                        let _ = child_arc.lock().unwrap_or_else(|e| e.into_inner()).wait();
                        let mut st = monitor_inner.lock().unwrap_or_else(|e| e.into_inner());
                        st.child = None;
                        break;
                    }
                    thread::sleep(std::time::Duration::from_millis(60));
                }
                Err(_) => {
                    let mut st = monitor_inner.lock().unwrap_or_else(|e| e.into_inner());
                    if st.status == "running" {
                        st.status = "failed".to_string();
                        st.ended_at = Some(now_ms());
                    }
                    st.child = None;
                    break;
                }
            }
        });

        let summary = inner.lock().unwrap_or_else(|e| e.into_inner()).summary();
        Ok(summary)
    }

    pub fn list(&self, session_id: Option<&str>) -> Vec<BackgroundTaskSummary> {
        let map = self.tasks.lock().unwrap_or_else(|e| e.into_inner());
        let mut out: Vec<BackgroundTaskSummary> = map
            .values()
            .filter_map(|arc| {
                let guard = arc.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(sid) = session_id {
                    if guard.session_id != sid {
                        return None;
                    }
                }
                Some(guard.summary())
            })
            .collect();
        out.sort_by_key(|b| std::cmp::Reverse(b.started_at));
        out
    }

    pub fn get_output(&self, id: &str) -> Result<BackgroundTaskOutput> {
        let arc = self
            .tasks
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .cloned()
            .context("background task not found")?;
        let guard = arc.lock().unwrap_or_else(|e| e.into_inner());
        Ok(BackgroundTaskOutput {
            id: guard.id.clone(),
            status: guard.status.clone(),
            exit_code: guard.exit_code,
            elapsed_ms: guard.elapsed_ms(),
            output: guard.output.clone(),
            truncated: guard.output_truncated,
        })
    }

    pub fn stop(&self, id: &str) -> Result<BackgroundTaskSummary> {
        let arc = self
            .tasks
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .cloned()
            .context("background task not found")?;
        terminate_task(&arc);
        let summary = arc.lock().unwrap_or_else(|e| e.into_inner()).summary();
        Ok(summary)
    }

    pub fn remove(&self, id: &str) -> Result<()> {
        let removed = self.tasks.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
        if let Some(arc) = removed {
            terminate_task(&arc);
        }
        Ok(())
    }

    pub fn stop_all(&self) {
        let arcs: Vec<Arc<Mutex<TaskInner>>> =
            self.tasks.lock().unwrap_or_else(|e| e.into_inner()).values().cloned().collect();
        for arc in arcs {
            terminate_task(&arc);
        }
    }
}

fn spawn_pipe_reader<R: Read + Send + 'static>(mut reader: R, target: Arc<Mutex<TaskInner>>) {
    thread::spawn(move || {
        let mut buf = [0u8; 4096];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    let text = String::from_utf8_lossy(&buf[..n]);
                    target.lock().unwrap_or_else(|e| e.into_inner()).append_output(&text);
                }
                Err(_) => break,
            }
        }
    });
}

fn build_shell_command(command: &str, cwd: &Path) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = Command::new("cmd");
        cmd.arg("/C").arg(command).current_dir(cwd);
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd
    }
    #[cfg(not(windows))]
    {
        let mut cmd = Command::new("sh");
        cmd.arg("-c").arg(command).current_dir(cwd);
        cmd
    }
}

fn terminate_task(arc: &Arc<Mutex<TaskInner>>) {
    let (pid, child_opt, was_running) = {
        let mut guard = arc.lock().unwrap_or_else(|e| e.into_inner());
        let was_running = guard.status == "running";
        if was_running {
            guard.status = "stopped".to_string();
            guard.ended_at = Some(now_ms());
        }
        (guard.pid, guard.child.clone(), was_running)
    };

    if !was_running {
        return;
    }

    if let Some(p) = pid {
        kill_process_tree(p);
    }
    if let Some(child_arc) = child_opt {
        if let Ok(mut child) = child_arc.lock() {
            let _ = child.kill();
        }
    }
}

fn kill_process_tree(pid: u32) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = Command::new("taskkill");
        cmd.args(["/F", "/T", "/PID", &pid.to_string()]);
        cmd.creation_flags(CREATE_NO_WINDOW);
        let _ = cmd.stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("kill")
            .args(["-TERM", &pid.to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        let _ = Command::new("kill")
            .args(["-KILL", &pid.to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn background_task_runs_captures_output_and_stops_process_tree() {
        let dir = TempDir::new().expect("tempdir");
        let cwd = dir.path().to_string_lossy().to_string();
        let mgr = BackgroundTaskManager::new();

        // 1. Short-lived command completes and captures stdout
        let short = mgr
            .start("s1", &cwd, "echo hello-bg-task")
            .expect("start short");
        for _ in 0..60 {
            let list = mgr.list(Some("s1"));
            if list.iter().any(|t| t.id == short.id && t.status == "completed") {
                break;
            }
            thread::sleep(std::time::Duration::from_millis(50));
        }
        let out = mgr.get_output(&short.id).expect("get output");
        assert_eq!(out.status, "completed");
        assert!(out.output.contains("hello-bg-task"));

        // 2. Long-running command can be cleanly stopped
        #[cfg(windows)]
        let sleep_cmd = "ping -n 30 127.0.0.1 > nul";
        #[cfg(not(windows))]
        let sleep_cmd = "sleep 30";

        let long = mgr.start("s1", &cwd, sleep_cmd).expect("start long");
        assert_eq!(long.status, "running");
        let stopped = mgr.stop(&long.id).expect("stop long");
        assert_eq!(stopped.status, "stopped");

        mgr.remove(&short.id).expect("remove short");
        mgr.remove(&long.id).expect("remove long");
        assert!(mgr.list(Some("s1")).is_empty());
    }

    #[test]
    fn recovers_from_poisoned_mutex_without_panicking() {
        let mgr = Arc::new(BackgroundTaskManager::new());
        let mgr_clone = Arc::clone(&mgr);
        let _ = thread::spawn(move || {
            let _guard = mgr_clone.tasks.lock().unwrap();
            panic!("intentional poison");
        })
        .join();
        assert!(mgr.tasks.is_poisoned());

        assert!(mgr.list(None).is_empty());
        assert!(mgr.remove("missing-id").is_ok());
        mgr.stop_all();
    }
}
