use anyhow::{bail, Context, Result};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::thread;

/// Maximum buffered unread output per PTY session (256 KiB).
pub const MAX_BUFFER_BYTES: usize = 256 * 1024;
const DEFAULT_COLS: u16 = 80;
const DEFAULT_ROWS: u16 = 24;
const MAX_DIMENSION: u16 = 500;

#[derive(Debug, Clone)]
pub struct PtyCreateRequest {
    pub id: String,
    pub shell: Option<String>,
    pub args: Vec<String>,
    pub cwd: String,
    pub cols: Option<u16>,
    pub rows: Option<u16>,
    pub env: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyCreateResult {
    pub id: String,
    pub shell: String,
    pub pid: Option<u32>,
    pub cols: u16,
    pub rows: u16,
    pub is_pty: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyReadResult {
    pub id: String,
    pub chunk: String,
    pub running: bool,
    pub exit_code: Option<i32>,
}

struct PtyState {
    buffer: Vec<u8>,
    running: bool,
    exit_code: Option<i32>,
}

impl PtyState {
    fn new() -> Self {
        Self {
            buffer: Vec::new(),
            running: true,
            exit_code: None,
        }
    }

    fn append_bytes(&mut self, data: &[u8]) {
        if data.is_empty() {
            return;
        }
        if data.len() >= MAX_BUFFER_BYTES {
            self.buffer.clear();
            let start = data.len() - MAX_BUFFER_BYTES;
            self.buffer.extend_from_slice(&data[start..]);
            return;
        }
        let total = self.buffer.len() + data.len();
        if total > MAX_BUFFER_BYTES {
            let excess = total - MAX_BUFFER_BYTES;
            self.buffer.drain(..excess);
        }
        self.buffer.extend_from_slice(data);
    }

    /// Drains unread bytes into a UTF-8 string. While running, holds back an incomplete
    /// trailing UTF-8 sequence (at most 3 bytes) so multi-byte characters split across
    /// reads are reassembled cleanly on the next poll.
    fn drain_chunk(&mut self) -> String {
        if self.buffer.is_empty() {
            return String::new();
        }
        if !self.running {
            let bytes = std::mem::take(&mut self.buffer);
            return String::from_utf8_lossy(&bytes).into_owned();
        }
        let split_at = find_valid_utf8_prefix_len(&self.buffer);
        if split_at == 0 {
            return String::new();
        }
        let remainder = self.buffer.split_off(split_at);
        let ready = std::mem::replace(&mut self.buffer, remainder);
        String::from_utf8_lossy(&ready).into_owned()
    }
}

/// Returns the byte length of the prefix of `buf` that does not end in a truncated
/// multi-byte UTF-8 character sequence.
fn find_valid_utf8_prefix_len(buf: &[u8]) -> usize {
    let len = buf.len();
    // Inspect at most the last 3 bytes for an incomplete UTF-8 lead byte.
    let inspect_start = len.saturating_sub(3);
    for i in (inspect_start..len).rev() {
        let b = buf[i];
        // Continuation byte (10xxxxxx): keep scanning backwards for the lead byte.
        if (b & 0b1100_0000) == 0b1000_0000 {
            continue;
        }
        let expected_len = if b < 0x80 {
            1
        } else if (b & 0b1110_0000) == 0b1100_0000 {
            2
        } else if (b & 0b1111_0000) == 0b1110_0000 {
            3
        } else if (b & 0b1111_1000) == 0b1111_0000 {
            4
        } else {
            // Invalid lead byte: do not hold it back.
            return len;
        };
        let available = len - i;
        if available < expected_len {
            return i;
        }
        return len;
    }
    len
}

struct PtySession {
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    state: Arc<Mutex<PtyState>>,
}

impl PtySession {
    fn kill_process(&self) {
        let mut killer = self.killer.lock().unwrap_or_else(|e| e.into_inner());
        let _ = killer.kill();
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        state.running = false;
    }
}

impl Drop for PtySession {
    fn drop(&mut self) {
        self.kill_process();
    }
}

pub struct PtyManager {
    sessions: Arc<Mutex<HashMap<String, Arc<PtySession>>>>,
}

impl Default for PtyManager {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for PtyManager {
    fn drop(&mut self) {
        self.kill_all();
    }
}

impl PtyManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn create(&self, req: PtyCreateRequest) -> Result<PtyCreateResult> {
        let id = req.id.trim().to_string();
        if id.is_empty() {
            bail!("pty id cannot be empty");
        }

        let cwd_path = Path::new(&req.cwd);
        if !cwd_path.exists() || !cwd_path.is_dir() {
            bail!("working directory does not exist: {}", req.cwd);
        }

        let cols = req.cols.unwrap_or(DEFAULT_COLS).clamp(1, MAX_DIMENSION);
        let rows = req.rows.unwrap_or(DEFAULT_ROWS).clamp(1, MAX_DIMENSION);
        let shell = resolve_shell(req.shell.as_deref());

        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .context("failed to open native PTY")?;

        let mut cmd = CommandBuilder::new(&shell);
        for arg in &req.args {
            cmd.arg(arg);
        }
        cmd.cwd(cwd_path);
        if !req.env.contains_key("TERM") {
            cmd.env("TERM", "xterm-256color");
        }
        for (k, v) in &req.env {
            cmd.env(k, v);
        }

        let mut child = pair
            .slave
            .spawn_command(cmd)
            .with_context(|| format!("failed to spawn PTY shell: {shell}"))?;
        // Drop slave immediately so master receives EOF once the child exits.
        drop(pair.slave);

        let pid = child.process_id();
        let killer = child.clone_killer();
        let mut reader = pair
            .master
            .try_clone_reader()
            .context("failed to clone PTY reader")?;
        let writer = pair
            .master
            .take_writer()
            .context("failed to take PTY writer")?;

        let state = Arc::new(Mutex::new(PtyState::new()));

        // Dedicated reader thread continuously drains the PTY so the child never blocks on a full pipe.
        let reader_state = Arc::clone(&state);
        let reader_name = format!("pty-reader-{}", truncate_thread_suffix(&id));
        let _ = thread::Builder::new().name(reader_name).spawn(move || {
            let mut buf = [0u8; 4096];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let mut st = reader_state.lock().unwrap_or_else(|e| e.into_inner());
                        st.append_bytes(&buf[..n]);
                    }
                    Err(err) => {
                        if err.kind() == std::io::ErrorKind::Interrupted {
                            continue;
                        }
                        break;
                    }
                }
            }
        });

        // Dedicated waiter thread tracks child termination and records the exit code.
        let waiter_state = Arc::clone(&state);
        let waiter_name = format!("pty-waiter-{}", truncate_thread_suffix(&id));
        let _ = thread::Builder::new().name(waiter_name).spawn(move || {
            let exit_code = match child.wait() {
                Ok(status) => Some(status.exit_code() as i32),
                Err(_) => None,
            };
            let mut st = waiter_state.lock().unwrap_or_else(|e| e.into_inner());
            st.running = false;
            if st.exit_code.is_none() {
                st.exit_code = exit_code;
            }
        });

        let session = Arc::new(PtySession {
            master: Mutex::new(pair.master),
            writer: Mutex::new(writer),
            killer: Mutex::new(killer),
            state,
        });

        // Replace any stale session with the same id cleanly outside the map lock.
        let previous = {
            let mut map = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
            map.insert(id.clone(), session)
        };
        if let Some(old) = previous {
            old.kill_process();
        }

        Ok(PtyCreateResult {
            id,
            shell,
            pid,
            cols,
            rows,
            is_pty: true,
        })
    }

    pub fn write(&self, id: &str, data: &str) -> Result<bool> {
        let session = {
            let map = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
            map.get(id).cloned()
        };
        let Some(session) = session else {
            return Ok(false);
        };

        let mut writer = session.writer.lock().unwrap_or_else(|e| e.into_inner());
        if let Err(err) = writer.write_all(data.as_bytes()).and_then(|()| writer.flush()) {
            tracing::warn!(pty_id = id, error = %err, "failed to write to PTY");
            return Ok(false);
        }
        Ok(true)
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<bool> {
        let session = {
            let map = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
            map.get(id).cloned()
        };
        let Some(session) = session else {
            return Ok(false);
        };

        let size = PtySize {
            rows: rows.clamp(1, MAX_DIMENSION),
            cols: cols.clamp(1, MAX_DIMENSION),
            pixel_width: 0,
            pixel_height: 0,
        };
        let master = session.master.lock().unwrap_or_else(|e| e.into_inner());
        if let Err(err) = master.resize(size) {
            tracing::warn!(pty_id = id, error = %err, "failed to resize PTY");
            return Ok(false);
        }
        Ok(true)
    }

    pub fn read(&self, id: &str) -> PtyReadResult {
        let session = {
            let map = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
            map.get(id).cloned()
        };
        let Some(session) = session else {
            return PtyReadResult {
                id: id.to_string(),
                chunk: String::new(),
                running: false,
                exit_code: None,
            };
        };

        let mut state = session.state.lock().unwrap_or_else(|e| e.into_inner());
        let chunk = state.drain_chunk();
        PtyReadResult {
            id: id.to_string(),
            chunk,
            running: state.running,
            exit_code: state.exit_code,
        }
    }

    pub fn kill(&self, id: &str) -> bool {
        let session = {
            let mut map = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
            map.remove(id)
        };
        match session {
            Some(s) => {
                s.kill_process();
                true
            }
            None => false,
        }
    }

    pub fn kill_all(&self) {
        let sessions: Vec<Arc<PtySession>> = {
            let mut map = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
            map.drain().map(|(_, s)| s).collect()
        };
        for session in sessions {
            session.kill_process();
        }
    }
}

fn truncate_thread_suffix(id: &str) -> &str {
    const MAX_LEN: usize = 16;
    if id.len() <= MAX_LEN {
        return id;
    }
    let mut end = MAX_LEN;
    while end > 0 && !id.is_char_boundary(end) {
        end -= 1;
    }
    &id[..end]
}

fn resolve_shell(requested: Option<&str>) -> String {
    if let Some(shell) = requested {
        let trimmed = shell.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    #[cfg(windows)]
    {
        std::env::var("COMSPEC")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| "cmd.exe".to_string())
    }
    #[cfg(not(windows))]
    {
        std::env::var("SHELL")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| "/bin/sh".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[test]
    fn pty_lifecycle_create_echo_read_resize_kill() {
        let mgr = PtyManager::new();
        let cwd = std::env::temp_dir().to_string_lossy().to_string();

        let created = mgr
            .create(PtyCreateRequest {
                id: "test-pty-1".to_string(),
                shell: None,
                args: Vec::new(),
                cwd,
                cols: Some(100),
                rows: Some(30),
                env: HashMap::new(),
            })
            .expect("create PTY");

        assert_eq!(created.id, "test-pty-1");
        assert!(created.is_pty);
        assert_eq!(created.cols, 100);
        assert_eq!(created.rows, 30);
        assert!(!created.shell.is_empty());

        let resized = mgr.resize("test-pty-1", 120, 40).expect("resize PTY");
        assert!(resized);

        let marker = "AGY_PTY_HELLO_MARKER_9472";
        #[cfg(windows)]
        let cmd = format!("echo {marker}\r\n");
        #[cfg(not(windows))]
        let cmd = format!("echo {marker}\n");

        let wrote = mgr.write("test-pty-1", &cmd).expect("write PTY");
        assert!(wrote);

        let deadline = Instant::now() + Duration::from_secs(10);
        let mut collected = String::new();
        while Instant::now() < deadline {
            let res = mgr.read("test-pty-1");
            collected.push_str(&res.chunk);
            if collected.contains(marker) {
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }

        assert!(
            collected.contains(marker),
            "expected PTY output to contain marker '{marker}', got: {collected:?}"
        );

        assert!(mgr.kill("test-pty-1"));
        assert!(!mgr.kill("test-pty-1"));

        let after_kill = mgr.read("test-pty-1");
        assert!(!after_kill.running);
        assert!(after_kill.chunk.is_empty());
    }

    #[test]
    fn pty_state_truncates_buffer_to_256kb_and_preserves_utf8_boundaries() {
        let mut state = PtyState::new();
        let big = vec![b'a'; MAX_BUFFER_BYTES + 1024];
        state.append_bytes(&big);
        assert_eq!(state.buffer.len(), MAX_BUFFER_BYTES);

        state.append_bytes(b"TAIL");
        assert_eq!(state.buffer.len(), MAX_BUFFER_BYTES);
        assert!(state.buffer.ends_with(b"TAIL"));

        let _ = state.drain_chunk();
        assert!(state.buffer.is_empty());

        // Split a 3-byte UTF-8 character ('中' = [0xE4, 0xB8, 0xAD]) across two reads.
        state.append_bytes(&[b'h', b'i', 0xE4, 0xB8]);
        assert_eq!(state.drain_chunk(), "hi");
        assert_eq!(state.buffer, vec![0xE4, 0xB8]);

        state.append_bytes(&[0xAD, b'!']);
        assert_eq!(state.drain_chunk(), "中!");
        assert!(state.buffer.is_empty());
    }
}
