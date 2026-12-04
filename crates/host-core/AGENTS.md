# Host Core Engineering Guide (`crates/host-core`)

本规范适用于 `crates/host-core`（Rust 2021 + SQLite v15 + 原生桌面自动化 + Git Review）。全局规则见根目录 `AGENTS.md`。

## 独占 SQLite 写者与迁移规范

- `host-core` 是全仓库唯一的 SQLite 写者（`src/db.rs`），基于 `rusqlite`（bundled）+ WAL 模式运行，当前架构版本 `CURRENT_SCHEMA_VERSION = 15`。
- 禁止 Electron 主进程、渲染进程或其他子进程直接写入 SQLite 数据库文件。
- 每次修改表结构、索引或约束时，必须同步完成以下三项：
  1. 递增 `CURRENT_SCHEMA_VERSION`。
  2. 编写对应的 `v(N-1)_to_vN` 增量迁移函数并接入迁移链。
  3. 补充升级迁移及数据库重开幂等性单元测试。

## Stdio 线程隔离（ADR 0051）

- 严禁使用 `tokio::io::stdin()` 或 `tokio::io::stdout()` 处理 JSON-RPC 通道（避免 Windows/跨平台阻塞与生命周期挂起）。
- 所有 NDJSON 读写必须严格走 `host-stdio-reader` 与 `host-stdio-writer` 专用 OS 线程，通过 `tokio::sync::mpsc` 与异步运行时通信。
- `stdout` 是受保护的协议帧通道：严禁向 `stdout` 使用 `println!` / `print!` 输出任何日志或调试信息；所有日志仅允许写入 `stderr` 或经由 `tracing` 输出。

## Git Temp-Index Review（ADR 0043）

- 审阅与回滚逻辑位于 `src/review.rs`，所有临时 Git 索引操作必须通过 `TempIndexGuard` RAII 守卫管理，确保正常返回与 panic/错误路径均能清理临时索引文件，且不污染用户主 `.git/index`。
- 执行文件级或 hunk 级回滚前，必须校验当前磁盘文件的 SHA-256 哈希等于记录的 `post_hash`；若文件已被外部修改导致哈希不一致，必须返回 `{ ok: false, conflict: true }`，严禁静默覆盖用户变更。

## Rust 安全边界与代码风格

- **零裸 panic**：业务代码禁止使用裸 `.unwrap()` / `.expect()`；统一返回结构化 `Result<T, E>` 并在 RPC 边界转换为规范错误码与消息（测试代码除外）。
- **`unsafe` 强制说明**：凡涉及底层 FFI 与系统 API 的 `unsafe` 块（如 Windows DXGI/WGC/UIA：`src/computer_dxgi.rs`、`src/computer_wgc.rs`、`src/computer_uia.rs`；macOS FFI：`src/computer_macos.rs`），必须在块上方编写 `// SAFETY:` 注释，明确列出前置条件与内存/句柄生命周期不变量。
- **跨层同步**：变更 `src/rpc.rs` 中的请求/响应结构体或方法名时，同步更新 `packages/shared/src/rpc.ts` 与相关测试。

## Rust 验证命令

```bash
cargo test --manifest-path Cargo.toml
cargo clippy --manifest-path Cargo.toml --all-targets -- -D warnings
```
