use super::migrations::{add_column_if_missing, table_has_column, CURRENT_SCHEMA_VERSION};
use super::transcripts::build_like_snippet;
use super::*;
use rusqlite::params;
use serde_json::{json, Value};
use uuid::Uuid;

#[test]
fn migrations_and_crud_work() {
    let db = Database::open_in_memory().expect("open db");
    db.config_set("theme", &json!("dark")).expect("config set");
    let cfg = db.config_get_all().expect("config get");
    assert_eq!(cfg.get("theme"), Some(&json!("dark")));

    let proj = db
        .project_open_or_create("/tmp/demo-repo", Some("Demo"))
        .expect("create project");
    assert_eq!(proj.name, "Demo");

    let sess = db
        .session_create(Some(&proj.id), Some("Fix Bug"), Some("agent"), Some("ask"), None, None)
        .expect("create session");
    assert_eq!(sess.title, "Fix Bug");

    let turn = db.turn_start(&sess.id, Some("abc123")).expect("turn start");
    let block = db
        .transcript_append_block(&sess.id, Some(&turn.id), "user", "text", &json!({ "text": "hi" }))
        .expect("append block");
    assert_eq!(block.seq, 1);

    let plan = db
        .plan_create_pending(&sess.id, &turn.id, "Refactor", "## Steps", None, None)
        .expect("create plan");
    assert_eq!(plan.status, "pending");

    let interrupted = db
        .plan_interrupt_stale_on_startup()
        .expect("interrupt stale");
    assert_eq!(interrupted, 1);

    let plans = db.plan_list(&sess.id).expect("plan list");
    assert_eq!(plans[0].status, "interrupted");

    let forked = db.session_fork(&sess.id, None).expect("fork session");
    assert_ne!(forked.id, sess.id);
    assert_eq!(forked.project_id, sess.project_id);
    assert!(forked.acp_session_id.is_none());
    assert!(forked.title.contains("Fix Bug"));
    let forked_blocks = db.transcript_list(&forked.id).expect("forked blocks");
    assert_eq!(forked_blocks.len(), 1);
    assert_eq!(forked_blocks[0].payload["text"], "hi");
}

#[test]
fn v1_to_v2_migration_preserves_data_and_backfills_project_roots() {
    let dir = tempfile::TempDir::new().expect("tempdir");
    let db_path = dir.path().join("legacy.sqlite");
    {
        // Simulate an existing v1 database with one project & session
        let conn = Connection::open(&db_path).expect("raw open");
        conn.execute_batch(
            "
            CREATE TABLE projects (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                root_path TEXT NOT NULL UNIQUE,
                pinned INTEGER NOT NULL DEFAULT 0,
                archived INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE sessions (
                id TEXT PRIMARY KEY,
                project_id TEXT NULL REFERENCES projects(id) ON DELETE SET NULL,
                title TEXT NOT NULL,
                acp_session_id TEXT NULL,
                mode TEXT NOT NULL DEFAULT 'agent',
                permission_mode TEXT NOT NULL DEFAULT 'ask',
                model_id TEXT NULL,
                thought_level TEXT NULL,
                pinned INTEGER NOT NULL DEFAULT 0,
                archived INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            INSERT INTO projects(id, name, root_path, pinned, archived, sort_order, created_at, updated_at)
            VALUES ('p1', 'LegacyRepo', '/tmp/legacy-repo', 1, 0, 0, 1000, 1000);
            INSERT INTO sessions(id, project_id, title, acp_session_id, mode, permission_mode, model_id, thought_level, pinned, archived, created_at, updated_at)
            VALUES ('s1', 'p1', 'Old Task', NULL, 'agent', 'ask', NULL, NULL, 0, 0, 1000, 1000);
            PRAGMA user_version = 1;
            ",
        )
        .expect("seed v1");
    }

    // Open with Database::open to trigger v1 -> v2 migration
    let db = Database::open(&db_path).expect("migrate v2");
    let projects = db.project_list(true).expect("list projects");
    assert_eq!(projects.len(), 1);
    assert_eq!(projects[0].name, "LegacyRepo");
    assert!(projects[0].instructions_enabled);
    assert_eq!(projects[0].roots.len(), 1);
    assert!(projects[0].roots[0].is_primary);
    assert_eq!(projects[0].roots[0].path, "/tmp/legacy-repo");

    let sessions = db.session_list(None, true).expect("sessions survived");
    assert_eq!(sessions.len(), 1);
    assert_eq!(sessions[0].title, "Old Task");
}

#[test]
fn batch2_multiroot_mcp_subagents_and_memories_crud() {
    let db = Database::open_in_memory().expect("open db");
    let proj = db
        .project_open_or_create("/tmp/root-a", Some("MultiRepo"))
        .expect("project");
    assert_eq!(proj.roots.len(), 1);

    let proj = db.project_add_root(&proj.id, "/tmp/root-b").expect("add root");
    assert_eq!(proj.roots.len(), 2);
    let second_id = proj
        .roots
        .iter()
        .find(|r| !r.is_primary)
        .expect("secondary")
        .id
        .clone();
    let proj = db
        .project_set_primary_root(&proj.id, &second_id)
        .expect("set primary");
    assert_eq!(proj.root_path, "/tmp/root-b");

    let first_id = proj
        .roots
        .iter()
        .find(|r| !r.is_primary)
        .expect("old primary")
        .id
        .clone();
    let proj = db
        .project_remove_root(&proj.id, &first_id)
        .expect("remove secondary");
    assert_eq!(proj.roots.len(), 1);
    assert!(db.project_remove_root(&proj.id, &second_id).is_err());

    // MCP servers CRUD & scope filtering
    let empty_map = serde_json::Map::new();
    let g_mcp = db
        .mcp_create(
            "GlobalFS",
            "global",
            None,
            "stdio",
            Some("npx"),
            &["-y".to_string(), "mcp-fs".to_string()],
            &empty_map,
            None,
            &empty_map,
            true,
        )
        .expect("global mcp");
    let p_mcp = db
        .mcp_create(
            "ProjHTTP",
            "project",
            Some(&proj.id),
            "http",
            None,
            &[],
            &empty_map,
            Some("http://localhost:8080/mcp"),
            &empty_map,
            true,
        )
        .expect("project mcp");
    assert_eq!(db.mcp_list(Some(&proj.id)).expect("list").len(), 2);
    let toggled = db
        .mcp_update(&p_mcp.id, None, None, None, None, None, None, None, None, None, Some(false))
        .expect("toggle");
    assert!(!toggled.enabled);
    db.mcp_delete(&g_mcp.id).expect("delete");
    assert_eq!(db.mcp_list(None).expect("list").len(), 1);

    // Subagents CRUD & unique slug
    let sub = db
        .subagent_create(
            "Code Reviewer",
            "Code Reviewer",
            "Reviews diffs",
            "Be thorough",
            None,
            Some("ask"),
            true,
        )
        .expect("create subagent");
    assert_eq!(sub.slug, "code-reviewer");
    assert!(db
        .subagent_create("code-reviewer", "Dup", "", "", None, None, true)
        .is_err());
    let sub = db
        .subagent_update(&sub.id, None, None, None, None, None, None, Some(false))
        .expect("toggle subagent");
    assert!(!sub.enabled);
    db.subagent_delete(&sub.id).expect("delete subagent");

    // Project memories CRUD
    let mem = db
        .memory_create(&proj.id, "Build Rule", "Always run cargo clippy", true)
        .expect("create memory");
    assert_eq!(db.memory_list(&proj.id).expect("list memories").len(), 1);
    let mem = db
        .memory_update(&mem.id, Some("Build Rules"), None, Some(false))
        .expect("update memory");
    assert_eq!(mem.title, "Build Rules");
    assert!(!mem.enabled);
    db.memory_delete(&mem.id).expect("delete memory");
    assert!(db.memory_list(&proj.id).expect("empty memories").is_empty());
}

#[test]
fn project_root_primary_switch_and_remove_rollback_on_conflict() {
    let db = Database::open_in_memory().expect("open db");
    let _proj_a = db
        .project_open_or_create("/tmp/shared-primary", Some("ProjectA"))
        .expect("proj A");
    let proj_b = db
        .project_open_or_create("/tmp/proj-b-primary", Some("ProjectB"))
        .expect("proj B");
    let proj_b = db
        .project_add_root(&proj_b.id, "/tmp/shared-primary")
        .expect("add shared secondary to B");

    let b_primary_id = proj_b
        .roots
        .iter()
        .find(|r| r.is_primary)
        .expect("B primary")
        .id
        .clone();
    let b_conflict_id = proj_b
        .roots
        .iter()
        .find(|r| !r.is_primary)
        .expect("B conflict root")
        .id
        .clone();

    // Attempting to promote /tmp/shared-primary as B's primary collides with ProjectA's UNIQUE root_path
    assert!(db
        .project_set_primary_root(&proj_b.id, &b_conflict_id)
        .is_err());

    // Original primary state must remain intact (no partial commit of is_primary)
    let after_switch = db
        .project_get(&proj_b.id)
        .expect("get B")
        .expect("B exists");
    assert_eq!(after_switch.root_path, "/tmp/proj-b-primary");
    assert_eq!(after_switch.roots.len(), 2);
    let primaries: Vec<&str> = after_switch
        .roots
        .iter()
        .filter(|r| r.is_primary)
        .map(|r| r.id.as_str())
        .collect();
    assert_eq!(primaries, vec![b_primary_id.as_str()]);

    // Attempting to remove B's primary would promote /tmp/shared-primary -> collides -> must roll back
    assert!(db.project_remove_root(&proj_b.id, &b_primary_id).is_err());
    let after_remove = db
        .project_get(&proj_b.id)
        .expect("get B")
        .expect("B exists");
    assert_eq!(after_remove.root_path, "/tmp/proj-b-primary");
    assert_eq!(after_remove.roots.len(), 2);
    assert!(after_remove
        .roots
        .iter()
        .any(|r| r.id == b_primary_id && r.is_primary));
}

#[test]
fn v2_to_v3_migration_and_scheduled_tasks_crud() {
    let dir = tempfile::TempDir::new().expect("tempdir");
    let db_path = dir.path().join("v2.sqlite");
    {
        let conn = Connection::open(&db_path).expect("raw open");
        conn.execute_batch(
            "
            CREATE TABLE projects (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                root_path TEXT NOT NULL UNIQUE,
                pinned INTEGER NOT NULL DEFAULT 0,
                archived INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0,
                instructions_enabled INTEGER NOT NULL DEFAULT 1,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE project_roots (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                path TEXT NOT NULL,
                is_primary INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL,
                UNIQUE(project_id, path)
            );
            CREATE TABLE sessions (
                id TEXT PRIMARY KEY,
                project_id TEXT NULL REFERENCES projects(id) ON DELETE SET NULL,
                title TEXT NOT NULL,
                acp_session_id TEXT NULL,
                mode TEXT NOT NULL DEFAULT 'agent',
                permission_mode TEXT NOT NULL DEFAULT 'ask',
                model_id TEXT NULL,
                thought_level TEXT NULL,
                pinned INTEGER NOT NULL DEFAULT 0,
                archived INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            INSERT INTO projects VALUES ('p1', 'RepoV2', '/tmp/v2', 0, 0, 0, 1, 100, 100);
            INSERT INTO project_roots VALUES ('r1', 'p1', '/tmp/v2', 1, 0, 100);
            INSERT INTO sessions VALUES ('s1', 'p1', 'Existing', NULL, 'agent', 'ask', NULL, NULL, 0, 0, 100, 100);
            PRAGMA user_version = 2;
            ",
        )
        .expect("seed v2");
    }

    // Open triggers v2 -> v3
    let db = Database::open(&db_path).expect("migrate v3");
    let existing = db.session_get("s1").expect("get s1").expect("s1 exists");
    assert!(!existing.is_scheduled);
    assert!(existing.worktree_path.is_none());

    // Create scheduled task & run
    let task = db
        .schedule_create(
            "Nightly Audit",
            Some("p1"),
            "Check build health",
            "daily",
            None,
            Some("09:30"),
            &[1, 3, 5],
            None,
            "agent",
            "auto",
            None,
            None,
            "new",
            true,
            Some(9_999_999_999_000),
        )
        .expect("create task");
    assert_eq!(task.name, "Nightly Audit");
    assert_eq!(task.weekdays, vec![1, 3, 5]);
    assert_eq!(db.schedule_list().expect("list").len(), 1);

    let sched_sess = db
        .session_create_extended(
            Some("p1"),
            Some("Nightly Audit"),
            Some("agent"),
            Some("auto"),
            None,
            None,
            true,
            Some(&task.id),
            None,
            None,
            None,
            None,
            None,
        )
        .expect("sched session");
    assert!(sched_sess.is_scheduled);
    assert_eq!(sched_sess.scheduled_task_id.as_deref(), Some(task.id.as_str()));

    let run = db
        .schedule_create_run(&task.id, Some(&sched_sess.id), "manual", "running", None, None)
        .expect("create run");
    assert_eq!(run.status, "running");

    // Startup stale run interruption marks running -> failed (INTERRUPTED_ON_RESTART)
    let interrupted = db
        .schedule_interrupt_stale_runs_on_startup()
        .expect("interrupt");
    assert_eq!(interrupted, 1);
    let runs = db.schedule_list_runs(&task.id, 10).expect("list runs");
    assert_eq!(runs[0].status, "failed");
    assert_eq!(runs[0].error_code.as_deref(), Some("INTERRUPTED_ON_RESTART"));

    // Re-opening is idempotent
    drop(db);
    let db2 = Database::open(&db_path).expect("reopen v3");
    assert_eq!(db2.schedule_list().expect("list v3").len(), 1);
    db2.schedule_delete(&task.id).expect("delete task");
    assert!(db2.schedule_list().expect("empty").is_empty());
}

#[test]
fn v3_to_v4_migration_profiles_orchestrator_checkpoints_and_stats() {
    let dir = tempfile::TempDir::new().expect("tempdir");
    let db_path = dir.path().join("v3.sqlite");
    {
        let conn = Connection::open(&db_path).expect("raw open");
        conn.execute_batch(
            "
            CREATE TABLE app_config (
                key TEXT PRIMARY KEY,
                value_json TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE projects (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                root_path TEXT NOT NULL UNIQUE,
                pinned INTEGER NOT NULL DEFAULT 0,
                archived INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0,
                instructions_enabled INTEGER NOT NULL DEFAULT 1,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE project_roots (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                path TEXT NOT NULL,
                is_primary INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL,
                UNIQUE(project_id, path)
            );
            CREATE TABLE sessions (
                id TEXT PRIMARY KEY,
                project_id TEXT NULL REFERENCES projects(id) ON DELETE SET NULL,
                title TEXT NOT NULL,
                acp_session_id TEXT NULL,
                mode TEXT NOT NULL DEFAULT 'agent',
                permission_mode TEXT NOT NULL DEFAULT 'ask',
                model_id TEXT NULL,
                thought_level TEXT NULL,
                pinned INTEGER NOT NULL DEFAULT 0,
                archived INTEGER NOT NULL DEFAULT 0,
                is_scheduled INTEGER NOT NULL DEFAULT 0,
                scheduled_task_id TEXT NULL,
                worktree_path TEXT NULL,
                worktree_branch TEXT NULL,
                worktree_base_branch TEXT NULL,
                worktree_status TEXT NULL,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE turns (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                seq INTEGER NOT NULL,
                status TEXT NOT NULL DEFAULT 'running',
                pre_tree_oid TEXT NULL,
                post_tree_oid TEXT NULL,
                input_tokens INTEGER NOT NULL DEFAULT 0,
                output_tokens INTEGER NOT NULL DEFAULT 0,
                thinking_tokens INTEGER NOT NULL DEFAULT 0,
                started_at INTEGER NOT NULL,
                ended_at INTEGER NULL
            );
            CREATE TABLE transcript_blocks (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                turn_id TEXT NULL REFERENCES turns(id) ON DELETE CASCADE,
                role TEXT NOT NULL,
                kind TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                seq INTEGER NOT NULL,
                created_at INTEGER NOT NULL
            );
            INSERT INTO app_config VALUES ('authMethod', '\"gemini-api-key\"', 100);
            INSERT INTO projects VALUES ('p1', 'MainRepo', '/tmp/main', 0, 0, 0, 1, 100, 100);
            INSERT INTO project_roots VALUES ('r1', 'p1', '/tmp/main', 1, 0, 100);
            INSERT INTO sessions VALUES ('s1', 'p1', 'Parent', NULL, 'agent', 'ask', 'gemini-pro', NULL, 0, 0, 0, NULL, NULL, NULL, NULL, NULL, 100, 100);
            PRAGMA user_version = 3;
            ",
        )
        .expect("seed v3");
    }

    // Open triggers v3 -> v4
    let db = Database::open(&db_path).expect("migrate v4");

    // 1. Default auth profile backfilled inheriting app_config.authMethod
    let active = db.profile_get_active().expect("active profile");
    assert_eq!(active.slug, "default");
    assert_eq!(active.auth_method, "gemini-api-key");
    assert!(active.is_active);
    assert!(db.profile_delete(&active.id).is_err());

    // Create second profile (Vertex AI), activate it, then delete old or keep
    let vertex = db
        .profile_create(
            "Vertex Prod",
            "agent-platform",
            Some("my-gcp-proj"),
            Some("us-central1"),
            Some("/etc/creds.json"),
        )
        .expect("create vertex profile");
    assert_eq!(vertex.slug, "vertex-prod");
    let switched = db.profile_activate(&vertex.id).expect("activate vertex");
    assert!(switched.is_active);
    assert!(db.profile_delete(&vertex.id).is_err()); // cannot delete active
    db.profile_activate("default").expect("switch back");
    db.profile_delete(&vertex.id).expect("delete inactive");

    // 2. Orchestrator workers spawn, status update, summarize to parent
    let w1 = db
        .orchestrator_spawn_worker("s1", "Backend Auditor", "Audit Rust SQLite", None, Some("auto"), Some("gemini-flash"), None, None)
        .expect("spawn w1");
    assert_eq!(w1.parent_session_id.as_deref(), Some("s1"));
    assert_eq!(w1.project_id.as_deref(), Some("p1"));
    assert_eq!(w1.worker_status.as_deref(), Some("idle"));

    let w1 = db
        .orchestrator_update_worker_status(&w1.id, "completed", Some("All migrations look clean."))
        .expect("complete w1");
    assert_eq!(w1.worker_status.as_deref(), Some("completed"));
    assert_eq!(db.orchestrator_list_workers("s1").expect("list workers").len(), 1);

    let sum = db
        .orchestrator_summarize_to_parent("s1", None)
        .expect("summarize");
    assert_eq!(sum["workerCount"], 1);
    assert!(sum["summaryMarkdown"]
        .as_str()
        .unwrap_or("")
        .contains("All migrations look clean."));

    // Cross-backend worker clears incompatible parent model when model_id is omitted
    let w_cross = db
        .orchestrator_spawn_worker(
            "s1",
            "Codex Reviewer",
            "Cross-check diff",
            None,
            Some("auto"),
            None,
            None,
            Some("codex"),
        )
        .expect("spawn cross-backend worker");
    assert_eq!(w_cross.backend_id.as_deref(), Some("codex"));
    assert_eq!(w_cross.model_id, None);
    assert_eq!(w_cross.thought_level, None);

    // 3. Context checkpoints CRUD
    let cp = db
        .context_create_checkpoint("s1", "Summary of prior 10 turns", 20, 12000, 1500)
        .expect("create checkpoint");
    assert_eq!(cp.compacted_block_count, 20);
    let cps = db.context_list_checkpoints("s1").expect("list checkpoints");
    assert_eq!(cps.len(), 1);
    assert_eq!(cps[0].estimated_tokens_after, 1500);

    // 4. Token usage stats aggregation
    let t1 = db.turn_start("s1", None).expect("start turn");
    db.turn_finish(&t1.id, "completed", None, 10000, 2000, 1000, 50000, None, None)
        .expect("finish turn");
    let stats = db.stats_token_usage(30, None).expect("token stats");
    assert_eq!(stats.total_turns, 1);
    assert_eq!(stats.total_input_tokens, 10000);
    assert_eq!(stats.total_output_tokens, 2000);
    assert_eq!(stats.total_thinking_tokens, 1000);
    assert_eq!(stats.total_cached_read_tokens, 50000);
    assert!(stats.estimated_cost_usd > 0.0);
    assert_eq!(stats.by_model.len(), 1);
    assert_eq!(stats.by_model[0].model_id, "gemini-pro");
    assert_eq!(stats.by_model[0].cached_read_tokens, 50000);
    assert_eq!(stats.by_project.len(), 1);
    assert_eq!(stats.by_project[0].project_name, "MainRepo");
    assert_eq!(stats.by_project[0].cached_read_tokens, 50000);
}

#[test]
fn v4_to_v5_migration_fts5_branch_truncate_import_dedupe_and_notifications() {
    let dir = tempfile::TempDir::new().expect("tempdir");
    let db_path = dir.path().join("v4.sqlite");
    {
        // Open fresh DB first to initialize v4-equivalent schema, then downgrade version to 4
        // by building an authentic v4 database manually
        let conn = Connection::open(&db_path).expect("raw open");
        conn.execute_batch(
            "
            CREATE TABLE app_config (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at INTEGER NOT NULL);
            CREATE TABLE projects (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, root_path TEXT NOT NULL UNIQUE,
                pinned INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0, instructions_enabled INTEGER NOT NULL DEFAULT 1,
                created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
            );
            CREATE TABLE project_roots (
                id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                path TEXT NOT NULL, is_primary INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL, UNIQUE(project_id, path)
            );
            CREATE TABLE sessions (
                id TEXT PRIMARY KEY, project_id TEXT NULL REFERENCES projects(id) ON DELETE SET NULL,
                title TEXT NOT NULL, acp_session_id TEXT NULL, mode TEXT NOT NULL DEFAULT 'agent',
                permission_mode TEXT NOT NULL DEFAULT 'ask', model_id TEXT NULL, thought_level TEXT NULL,
                pinned INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
                is_scheduled INTEGER NOT NULL DEFAULT 0, scheduled_task_id TEXT NULL,
                worktree_path TEXT NULL, worktree_branch TEXT NULL, worktree_base_branch TEXT NULL, worktree_status TEXT NULL,
                parent_session_id TEXT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                worker_role TEXT NULL, worker_status TEXT NULL, worker_task TEXT NULL, worker_summary TEXT NULL,
                created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
            );
            CREATE TABLE turns (
                id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                seq INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'running',
                pre_tree_oid TEXT NULL, post_tree_oid TEXT NULL,
                input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, thinking_tokens INTEGER NOT NULL DEFAULT 0,
                started_at INTEGER NOT NULL, ended_at INTEGER NULL
            );
            CREATE TABLE transcript_blocks (
                id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                turn_id TEXT NULL REFERENCES turns(id) ON DELETE CASCADE,
                role TEXT NOT NULL, kind TEXT NOT NULL, payload_json TEXT NOT NULL,
                seq INTEGER NOT NULL, created_at INTEGER NOT NULL
            );
            INSERT INTO projects VALUES ('p1', 'AlphaProj', '/tmp/alpha', 0, 0, 0, 1, 100, 100);
            INSERT INTO project_roots VALUES ('r1', 'p1', '/tmp/alpha', 1, 0, 100);
            INSERT INTO sessions VALUES ('s1', 'p1', 'Alpha Chat', 'acp-old', 'agent', 'ask', NULL, NULL, 0, 0, 0, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 100, 100);
            INSERT INTO turns VALUES ('t1', 's1', 1, 'completed', NULL, NULL, 10, 20, 0, 100, 150);
            INSERT INTO transcript_blocks VALUES ('b1', 's1', 't1', 'user', 'text', '{\"text\":\"How to optimize Rust SQLite FTS5 全文搜索性能？\"}', 1, 101);
            INSERT INTO transcript_blocks VALUES ('b2', 's1', 't1', 'assistant', 'text', '{\"text\":\"Use unicode61 tokenizer and parameterized LIKE fallback for CJK.\"}', 2, 102);
            PRAGMA user_version = 4;
            ",
        )
        .expect("seed v4");
    }

    // Open triggers v4 -> v5 migration & FTS5 backfill
    let db = Database::open(&db_path).expect("migrate v5");

    // 1. FTS5 search works for both English words and Chinese substrings on backfilled data
    let en_hits = db.search_transcripts("unicode61", None, 10).expect("en search");
    assert_eq!(en_hits.len(), 1);
    assert_eq!(en_hits[0].block_id, "b2");
    assert_eq!(en_hits[0].project_name.as_deref(), Some("AlphaProj"));
    assert!(en_hits[0].snippet.contains("unicode61"));

    let zh_hits = db.search_transcripts("全文搜索", None, 10).expect("zh search");
    assert_eq!(zh_hits.len(), 1);
    assert_eq!(zh_hits[0].block_id, "b1");
    assert!(zh_hits[0].snippet.contains("«全文搜索»"));

    // 2. Append turn 2, then branchAndTruncate from turn 2's user block
    let t2 = db.turn_start("s1", None).expect("t2");
    let b3 = db
        .transcript_append_block("s1", Some(&t2.id), "user", "text", &json!({ "text": "Second question draft" }))
        .expect("b3");
    db.transcript_append_block("s1", Some(&t2.id), "assistant", "text", &json!({ "text": "Second answer original" }))
        .expect("b4");
    db.turn_finish(&t2.id, "completed", None, 5, 5, 0, 0, None, None).expect("finish t2");

    let (updated, branch) = db
        .session_branch_and_truncate("s1", Some(&b3.id), None, Some("Alpha Chat (Before edit)"))
        .expect("branch and truncate");
    assert!(updated.acp_session_id.is_none());
    assert_eq!(branch.title, "Alpha Chat (Before edit)");
    assert_eq!(db.transcript_list("s1").expect("curr blocks").len(), 2);
    assert_eq!(db.turn_list("s1").expect("curr turns").len(), 1);
    assert_eq!(db.transcript_list(&branch.id).expect("branch blocks").len(), 4);
    assert_eq!(db.turn_list(&branch.id).expect("branch turns").len(), 2);

    // 3. Import create + deduplication
    let imported_blocks = vec![
        ImportedBlockInput {
            role: "user".to_string(),
            kind: "text".to_string(),
            payload: json!({ "text": "Hello from Claude Code import" }),
            created_at: Some(500),
        },
        ImportedBlockInput {
            role: "assistant".to_string(),
            kind: "text".to_string(),
            payload: json!({ "text": "Imported reply" }),
            created_at: Some(501),
        },
    ];
    let (imp1, skipped1) = db
        .session_import_create(Some("p1"), "Claude Import", "claude-code", "ext-123", Some(500), &imported_blocks)
        .expect("import 1");
    assert!(!skipped1);
    assert_eq!(imp1.import_source.as_deref(), Some("claude-code"));
    assert_eq!(imp1.import_external_id.as_deref(), Some("ext-123"));

    let (imp2, skipped2) = db
        .session_import_create(Some("p1"), "Claude Import", "claude-code", "ext-123", Some(500), &imported_blocks)
        .expect("import 2 dedupe");
    assert!(skipped2);
    assert_eq!(imp1.id, imp2.id);

    // Imported blocks are searchable via FTS5 immediately
    let imp_hits = db.search_transcripts("Claude Code import", None, 10).expect("imp search");
    assert_eq!(imp_hits.len(), 1);
    assert_eq!(imp_hits[0].session_id, imp1.id);

    // 4. Notifications CRUD
    let n1 = db
        .notification_create("turn_completed", "Task Done", "Finished build", Some("s1"))
        .expect("n1");
    let n2 = db
        .notification_create("permission_request", "Approval Needed", "Run command", Some("s1"))
        .expect("n2");
    assert!(!n1.read);
    assert_eq!(db.notification_list(true, 20).expect("unread").len(), 2);
    let n1_read = db.notification_mark_read(&n1.id).expect("mark read");
    assert!(n1_read.read);
    assert_eq!(db.notification_list(true, 20).expect("unread 1").len(), 1);
    let marked = db.notification_mark_all_read().expect("mark all");
    assert_eq!(marked, 1);
    assert!(db.notification_list(true, 20).expect("unread 0").is_empty());
    assert_eq!(db.notification_list(false, 20).expect("all 2").len(), 2);
    assert_eq!(n2.kind, "permission_request");
    let cleared = db.notification_clear().expect("clear");
    assert_eq!(cleared, 2);
    assert!(db.notification_list(false, 20).expect("empty").is_empty());
}

#[test]
fn v5_to_v6_migration_modes_plans_todos_and_artifacts() {
    let dir = tempfile::TempDir::new().expect("tempdir");
    let db_path = dir.path().join("v5.sqlite");
    let db = Database::open(&db_path).expect("open v6");

    let sess = db
        .session_create(None, Some("Mode Test"), Some("goal"), Some("auto"), None, None)
        .expect("session");
    assert!(!sess.fast_mode);
    assert_eq!(sess.title_source, "auto");

    // 1. Custom modes CRUD
    let mode = db
        .modes_create(
            "deep-audit",
            "Deep Audit",
            "Thorough security audit",
            "Audit all boundaries",
            4,
            10_000,
            Some("ask"),
        )
        .expect("create mode");
    assert_eq!(mode.slug, "deep-audit");
    assert_eq!(db.modes_list().expect("list").len(), 1);
    let updated_sess = db
        .session_update(
            &sess.id,
            Some("User Named"),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            Some(true),
            Some("user"),
            Some(Some(&mode.id)),
            None,
        )
        .expect("update session");
    assert!(updated_sess.fast_mode);
    assert_eq!(updated_sess.title_source, "user");
    assert_eq!(updated_sess.custom_mode_id.as_deref(), Some(mode.id.as_str()));

    // 2. Mode runs state machine & budget exhaustion
    let run = db
        .mode_run_start(&sess.id, &mode.id, "Check auth", Some(2), Some(5_000))
        .expect("start run");
    assert_eq!(run.state, "running");
    let paused = db.mode_run_pause(&run.id, Some("user_pause")).expect("pause");
    assert_eq!(paused.state, "paused");
    let resumed = db.mode_run_resume(&run.id).expect("resume");
    assert_eq!(resumed.state, "running");
    let r1 = db.mode_run_record_round(&run.id, 1_500, Some("analyze")).expect("r1");
    assert_eq!(r1.rounds_completed, 1);
    assert_eq!(r1.state, "running");
    let r2 = db.mode_run_record_round(&run.id, 1_500, Some("verify")).expect("r2");
    assert_eq!(r2.rounds_completed, 2);
    assert_eq!(r2.state, "budget_exhausted");
    assert!(db.mode_run_resume(&run.id).is_err());

    let expanded = db
        .mode_run_update_budget(&run.id, Some(5), Some(20_000))
        .expect("expand budget");
    assert_eq!(expanded.state, "paused");
    let finished = db
        .mode_run_finish(
            &run.id,
            &json!({ "summary": "All checks passed", "verified": true }),
        )
        .expect("finish");
    assert_eq!(finished.state, "completed");
    assert_eq!(
        finished.completion_report.as_ref().and_then(|v| v.get("verified")).and_then(Value::as_bool),
        Some(true)
    );

    // 3. Versioned Plan Artifacts + SHA-256 + execution_state
    let t1 = db.turn_start(&sess.id, None).expect("t1");
    let p1 = db
        .plan_create_pending(&sess.id, &t1.id, "Plan A", "# Step 1\nDo A", Some(dir.path()), None)
        .expect("p1");
    assert_eq!(p1.version, 1);
    assert!(p1.artifact_sha256.as_deref().unwrap_or("").len() == 64);
    assert!(dir.path().join(p1.artifact_rel_path.as_deref().unwrap()).exists());
    let p2 = db
        .plan_create_pending(&sess.id, &t1.id, "Plan B", "# Step 2\nDo B", Some(dir.path()), None)
        .expect("p2");
    assert_eq!(p2.version, 2);
    let approved = db.plan_resolve(&p2.id, "approved", Some("auto")).expect("approve");
    assert_eq!(approved.execution_state.as_deref(), Some("queued"));
    let running = db
        .plan_update_execution_state(&p2.id, Some("running"))
        .expect("exec running");
    assert_eq!(running.execution_state.as_deref(), Some("running"));

    // 4. Session Todos normalization (max 1 in_progress, 500 char cap, 50 item cap)
    let long_text = "x".repeat(600);
    let todos = db
        .todo_replace(
            &sess.id,
            &[
                TodoInput { id: None, content: "First active".into(), status: Some("in_progress".into()), priority: Some("high".into()) },
                TodoInput { id: None, content: "Second downgraded".into(), status: Some("in_progress".into()), priority: None },
                TodoInput { id: None, content: long_text, status: Some("done".into()), priority: Some("low".into()) },
            ],
        )
        .expect("replace todos");
    assert_eq!(todos.len(), 3);
    assert_eq!(todos[0].status, "in_progress");
    assert_eq!(todos[1].status, "pending");
    assert_eq!(todos[2].status, "completed");
    assert_eq!(todos[2].content.chars().count(), 500);
    let toggled = db.todo_toggle(&sess.id, &todos[1].id).expect("toggle");
    assert_eq!(toggled[1].status, "completed");

    // 5. Artifacts upsert & list
    db.artifact_upsert(&sess.id, "src\\app.ts", "modified", Some(&t1.id))
        .expect("art1");
    db.artifact_upsert(&sess.id, "src/app.ts", "modified", Some(&t1.id))
        .expect("art1 dedupe");
    let arts = db.artifact_list(Some(&sess.id), 20).expect("list arts");
    assert_eq!(arts.len(), 1);
    assert_eq!(arts[0].path, "src/app.ts");

    // 6. Batch 7: project_delete and plugin_reviews persistence (v7)
    let proj = db
        .project_open_or_create("/tmp/b7-delete-me", Some("DeleteMe"))
        .expect("create proj");
    db.project_delete(&proj.id).expect("delete proj");
    assert!(db.project_get(&proj.id).expect("get deleted").is_none());

    let rev = db
        .plugin_review_upsert("agy-pomodoro-timer", 5, "Great focus timer!")
        .expect("upsert review");
    assert_eq!(rev.rating, 5);
    assert_eq!(rev.notes, "Great focus timer!");
    let revs = db.plugin_review_list().expect("list reviews");
    assert_eq!(revs.len(), 1);
    assert_eq!(revs[0].plugin_id, "agy-pomodoro-timer");
}

#[test]
fn v7_to_v8_migration_and_audit_log_redaction() {
    let dir = tempfile::TempDir::new().expect("tempdir");
    let db_path = dir.path().join("v7.sqlite");
    {
        let conn = Connection::open(&db_path).expect("raw v7");
        conn.execute_batch(
            "
            CREATE TABLE plugin_reviews (
                plugin_id TEXT PRIMARY KEY,
                rating INTEGER NOT NULL DEFAULT 0,
                notes TEXT NOT NULL DEFAULT '',
                updated_at INTEGER NOT NULL
            );
            INSERT INTO plugin_reviews VALUES ('p-demo', 4, 'nice', 100);
            PRAGMA user_version = 7;
            ",
        )
        .expect("seed v7");
    }

    let db = Database::open(&db_path).expect("migrate v8");
    assert_eq!(db.plugin_review_list().expect("reviews").len(), 1);

    let recorded = db
        .audit_record(
            "auth",
            "api_key.save",
            "user",
            None,
            "Saved key AIzaSyA1234567890abcdef123456 via http://u:pass123@127.0.0.1:7897 Bearer eyJhbGciOiJIUzI1NiJ9.aaa.bbb",
            &json!({ "apiKey": "sk-secret1234567890abcdef", "provider": "gemini" }),
            "info",
        )
        .expect("record audit");
    assert!(!recorded.summary.contains("AIzaSyA1234567890abcdef123456"));
    assert!(!recorded.summary.contains("pass123"));
    assert!(!recorded.summary.contains("eyJhbGci"));
    assert_eq!(recorded.detail["apiKey"], "[REDACTED]");
    assert_eq!(recorded.detail["provider"], "gemini");

    db.audit_record("network", "proxy.update", "user", None, "Updated proxy", &json!({}), "warn")
        .expect("record second");

    assert_eq!(db.audit_list(None, None, 50).expect("all").len(), 2);
    assert_eq!(db.audit_list(Some("auth"), None, 50).expect("by cat").len(), 1);
    assert_eq!(db.audit_list(None, Some("proxy"), 50).expect("by query").len(), 1);

    assert_eq!(db.audit_clear().expect("clear"), 2);
    assert!(db.audit_list(None, None, 50).expect("empty").is_empty());
    db.checkpoint_wal().expect("checkpoint wal");
}

#[test]
fn v8_to_v9_migration_remote_hosts_and_remote_project_binding() {
    let dir = tempfile::TempDir::new().expect("tempdir");
    let db_path = dir.path().join("v8.sqlite");
    {
        let db = Database::open(&db_path).expect("seed");
        let _ = db.project_open_or_create("/tmp/local-v8", Some("LocalV8")).expect("proj");
    }
    // Re-open to verify idempotency and exercise remote_hosts + project_bind_remote
    let db = Database::open(&db_path).expect("reopen v9");
    let host = db
        .remote_host_create(
            "Dev Server",
            "10.0.0.42",
            2222,
            "ubuntu",
            "key",
            Some("/home/me/.ssh/id_ed25519"),
            Some("/srv/work"),
        )
        .expect("create remote host");
    assert_eq!(host.port, 2222);
    assert_eq!(host.auth_kind, "key");

    let probed = db
        .remote_host_update_probe(&host.id, true, Some("Linux 6.8 x86_64"), Some("1.9.0"))
        .expect("probe update");
    assert_eq!(probed.last_probe_ok, Some(true));
    assert_eq!(probed.last_probe_agy_version.as_deref(), Some("1.9.0"));

    let remote_proj = db
        .project_bind_remote(&host.id, "/srv/work/api", Some("Remote API"))
        .expect("bind remote project");
    assert_eq!(remote_proj.remote_host_id.as_deref(), Some(host.id.as_str()));
    assert_eq!(remote_proj.remote_path.as_deref(), Some("/srv/work/api"));
    assert!(remote_proj.root_path.starts_with("ssh://ubuntu@10.0.0.42:2222/srv/work/api"));

    db.remote_host_delete(&host.id).expect("delete remote host");
    assert!(db.remote_host_list().expect("list").is_empty());
    let after_del = db.project_get(&remote_proj.id).expect("get").expect("still exists");
    assert!(after_del.remote_host_id.is_none());
}

#[test]
fn stats_quota_summary_buckets_5h_24h_7d_and_model_groups() {
    let dir = tempfile::TempDir::new().expect("tempdir");
    let db_path = dir.path().join("quota-summary.sqlite");
    let db = Database::open(&db_path).expect("open db");

    let s_gem = db
        .session_create(None, Some("Gemini"), Some("agent"), Some("ask"), Some("gemini-4-neon"), None)
        .expect("gemini session");
    let s_claude = db
        .session_create(None, Some("Claude"), Some("agent"), Some("ask"), Some("claude-sonnet-4-6"), None)
        .expect("claude session");
    let s_gpt = db
        .session_create(None, Some("GPT"), Some("agent"), Some("ask"), Some("gpt-5.4"), None)
        .expect("gpt session");

    let now = now_ms();
    let t1 = db.turn_start(&s_gem.id, None).expect("t1");
    db.turn_finish(&t1.id, "completed", None, 1_000, 500, 200, 0, None, None).expect("f1");
    // t1: 1 hour ago -> inside 5h, 24h, 7d
    db.conn
        .execute(
            "UPDATE turns SET started_at = ?1 WHERE id = ?2",
            params![now - 3_600_000, t1.id],
        )
        .expect("backdate t1");

    let t2 = db.turn_start(&s_claude.id, None).expect("t2");
    db.turn_finish(&t2.id, "completed", None, 2_000, 1_000, 0, 0, None, None).expect("f2");
    // t2: 10 hours ago -> outside 5h, inside 24h & 7d
    db.conn
        .execute(
            "UPDATE turns SET started_at = ?1 WHERE id = ?2",
            params![now - 10 * 3_600_000, t2.id],
        )
        .expect("backdate t2");

    let t3 = db.turn_start(&s_gpt.id, None).expect("t3");
    db.turn_finish(&t3.id, "completed", None, 4_000, 1_000, 0, 0, None, None).expect("f3");
    // t3: 3 days ago -> outside 5h & 24h, inside 7d
    db.conn
        .execute(
            "UPDATE turns SET started_at = ?1 WHERE id = ?2",
            params![now - 3 * 24 * 3_600_000, t3.id],
        )
        .expect("backdate t3");

    let t4 = db.turn_start(&s_gem.id, None).expect("t4");
    db.turn_finish(&t4.id, "completed", None, 9_999, 1, 0, 0, None, None).expect("f4");
    // t4: 10 days ago -> outside 7d completely
    db.conn
        .execute(
            "UPDATE turns SET started_at = ?1 WHERE id = ?2",
            params![now - 10 * 24 * 3_600_000, t4.id],
        )
        .expect("backdate t4");

    let summary = db.stats_quota_summary(None).expect("quota summary");
    assert_eq!(summary.window_5h.turns, 1);
    assert_eq!(summary.window_5h.total_tokens, 1_700);
    assert_eq!(summary.window_24h.turns, 2);
    assert_eq!(summary.window_24h.total_tokens, 4_700);
    assert_eq!(summary.window_7d.turns, 3);
    assert_eq!(summary.window_7d.total_tokens, 9_700);
    assert_eq!(summary.by_model_group.len(), 3);
    // Sorted by tokens_5h desc, then tokens_7d desc: Gemini (1700 in 5h) -> GPT (5000 in 7d) -> Claude (3000 in 7d)
    assert_eq!(summary.by_model_group[0].group, "gemini");
    assert_eq!(summary.by_model_group[0].tokens_5h, 1_700);
    assert_eq!(summary.by_model_group[1].group, "gpt");
    assert_eq!(summary.by_model_group[1].tokens_7d, 5_000);
    assert_eq!(summary.by_model_group[2].group, "claude");
    assert_eq!(summary.by_model_group[2].tokens_24h, 3_000);

    // Verify camelCase JSON contract matches TypeScript QuotaSummaryStats
    let val = serde_json::to_value(&summary).expect("serialize");
    assert!(val.get("window5h").is_some());
    assert!(val.get("window24h").is_some());
    assert!(val.get("window7d").is_some());
    assert!(val.get("byModelGroup").is_some());
    assert_eq!(val["byModelGroup"][0]["tokens5h"], 1_700);
    assert_eq!(val["byModelGroup"][1]["tokens7d"], 5_000);
}

#[test]
fn transcript_list_page_paginates_tail_to_head() {
    let dir = std::env::temp_dir().join(format!("agy_page_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&dir).expect("mkdir");
    let db = Database::open(&dir.join("test.sqlite")).expect("open db");
    let session = db
        .session_create(None, Some("Long Chat"), None, None, None, None)
        .expect("create session");

    for i in 1..=10 {
        db.transcript_append_block(
            &session.id,
            None,
            if i % 2 == 1 { "user" } else { "assistant" },
            "text",
            &json!({ "text": format!("msg-{i}") }),
        )
        .expect("append block");
    }

    // First page: trailing 4 blocks (seq 7..=10)
    let p1 = db
        .transcript_list_page(&session.id, 4, None)
        .expect("page 1");
    assert_eq!(p1.total_count, 10);
    assert!(p1.has_more);
    assert_eq!(p1.oldest_seq, Some(7));
    let seqs1: Vec<i64> = p1.blocks.iter().map(|b| b.seq).collect();
    assert_eq!(seqs1, vec![7, 8, 9, 10]);

    // Second page: before seq 7 -> seq 3..=6
    let p2 = db
        .transcript_list_page(&session.id, 4, p1.oldest_seq)
        .expect("page 2");
    assert_eq!(p2.total_count, 10);
    assert!(p2.has_more);
    assert_eq!(p2.oldest_seq, Some(3));
    let seqs2: Vec<i64> = p2.blocks.iter().map(|b| b.seq).collect();
    assert_eq!(seqs2, vec![3, 4, 5, 6]);

    // Third page: before seq 3 -> seq 1..=2, has_more = false
    let p3 = db
        .transcript_list_page(&session.id, 4, p2.oldest_seq)
        .expect("page 3");
    assert_eq!(p3.total_count, 10);
    assert!(!p3.has_more);
    assert_eq!(p3.oldest_seq, Some(1));
    let seqs3: Vec<i64> = p3.blocks.iter().map(|b| b.seq).collect();
    assert_eq!(seqs3, vec![1, 2]);

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn transcript_list_page_aligns_to_complete_turn_boundary() {
    let dir = std::env::temp_dir().join(format!("agy_page_turn_align_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&dir).expect("mkdir");
    let db = Database::open(&dir.join("test.sqlite")).expect("open db");
    let session = db
        .session_create(None, Some("Long Turn Chat"), None, None, None, None)
        .expect("create session");

    let t1 = db.turn_start(&session.id, None).expect("turn 1");
    db.transcript_append_block(&session.id, Some(&t1.id), "user", "text", &json!({ "text": "Q1" }))
        .expect("t1 user");
    db.transcript_append_block(
        &session.id,
        Some(&t1.id),
        "assistant",
        "tool_call",
        &json!({ "toolCallId": "c1", "title": "Read a.ts", "kind": "read", "status": "completed" }),
    )
    .expect("t1 tool");
    db.transcript_append_block(
        &session.id,
        Some(&t1.id),
        "assistant",
        "text",
        &json!({ "text": "A1" }),
    )
    .expect("t1 ans");

    let t2 = db.turn_start(&session.id, None).expect("turn 2");
    db.transcript_append_block(&session.id, Some(&t2.id), "user", "text", &json!({ "text": "Q2" }))
        .expect("t2 user");
    for idx in 0..5 {
        db.transcript_append_block(
            &session.id,
            Some(&t2.id),
            "assistant",
            "tool_call",
            &json!({ "toolCallId": format!("c2-{idx}"), "title": format!("Step {idx}"), "kind": "execute", "status": "completed" }),
        )
        .expect("t2 tool");
    }

    // Requesting only 4 trailing blocks would slice turn 2 mid-way (seq 6..=9), dropping Q2 (seq 4).
    // Alignment must pull the complete turn 2 (seq 4..=9) including its user prompt.
    let p1 = db
        .transcript_list_page(&session.id, 4, None)
        .expect("page 1");
    assert_eq!(p1.total_count, 9);
    assert!(p1.has_more);
    assert_eq!(p1.oldest_seq, Some(4));
    let seqs1: Vec<i64> = p1.blocks.iter().map(|b| b.seq).collect();
    assert_eq!(seqs1, vec![4, 5, 6, 7, 8, 9]);
    assert_eq!(p1.blocks[0].role, "user");

    // Next page before seq 4 returns complete turn 1 (seq 1..=3) with zero gaps or duplicates.
    let p2 = db
        .transcript_list_page(&session.id, 4, p1.oldest_seq)
        .expect("page 2");
    assert!(!p2.has_more);
    assert_eq!(p2.oldest_seq, Some(1));
    let seqs2: Vec<i64> = p2.blocks.iter().map(|b| b.seq).collect();
    assert_eq!(seqs2, vec![1, 2, 3]);

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn sqlite_performance_pragmas_are_applied() {
    let db = Database::open_in_memory().expect("open in-memory db");
    let sync_mode: i64 = db
        .conn
        .query_row("PRAGMA synchronous", [], |r| r.get(0))
        .expect("synchronous");
    let temp_store: i64 = db
        .conn
        .query_row("PRAGMA temp_store", [], |r| r.get(0))
        .expect("temp_store");
    let cache_size: i64 = db
        .conn
        .query_row("PRAGMA cache_size", [], |r| r.get(0))
        .expect("cache_size");
    let fk: i64 = db
        .conn
        .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
        .expect("foreign_keys");
    assert_eq!(sync_mode, 1); // NORMAL
    assert_eq!(temp_store, 2); // MEMORY
    assert_eq!(cache_size, -16000);
    assert_eq!(fk, 1);
}

#[test]
fn plan_create_pending_rejects_path_traversal_and_missing_session() {
    let dir = std::env::temp_dir().join(format!("agy_plan_sec_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&dir).expect("mkdir");
    let db = Database::open(&dir.join("test.sqlite")).expect("open db");

    for bad_sid in ["../escape", "..\\escape", "a/b", "a\\b", "..", "", "sess.1"] {
        let err = db.plan_create_pending(
            bad_sid,
            "turn-1",
            "Bad Plan",
            "# Evil",
            Some(&dir),
            None,
        );
        assert!(err.is_err(), "expected session_id '{bad_sid}' to be rejected");
    }

    // Safe charset but non-existent session must also fail before touching filesystem
    let missing = db.plan_create_pending(
        "nonexistent-session_1",
        "turn-1",
        "Ghost Plan",
        "# Ghost",
        Some(&dir),
        None,
    );
    assert!(missing.is_err());
    assert!(!dir.join("plans").exists());

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn build_like_snippet_handles_cjk_and_case_folding_length_mismatch_without_panic() {
    // Turkish capital I with dot ('\u{0130}') expands into 2 chars when lowercased,
    // forcing the fallback byte-search branch alongside multi-byte CJK characters.
    let content = "前缀\u{0130}中文测试内容包含目标关键字和后续文本";
    let snippet = build_like_snippet(content, "目标关键字");
    assert!(snippet.contains("目标关键字"));
}

#[test]
fn v9_to_v10_migration_creates_indexes_and_checks_columns_without_swallowing_errors() {
    let dir = tempfile::TempDir::new().expect("tempdir");
    let db_path = dir.path().join("v9_to_v10.sqlite");

    // Fresh DB reaches v10 with both new indexes present
    {
        let mut db = Database::open(&db_path).expect("open fresh db");
        let ver: i32 = db
            .conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .expect("user_version");
        assert_eq!(ver, CURRENT_SCHEMA_VERSION);

        for idx in ["idx_turns_started", "idx_blocks_turn"] {
            let exists: bool = db
                .conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?1)",
                    params![idx],
                    |r| r.get(0),
                )
                .expect("check index");
            assert!(exists, "expected index '{idx}' to exist");
        }

        // Verify table_has_column reports existing vs missing columns accurately
        let tx = db.conn.transaction().expect("tx");
        assert!(table_has_column(&tx, "projects", "remote_host_id").expect("has col"));
        assert!(!table_has_column(&tx, "projects", "nonexistent_col_xyz").expect("missing col"));
        // Verify add_column_if_missing propagates real SQL errors instead of swallowing them
        let bad = add_column_if_missing(
            &tx,
            "projects",
            "bad_col_xyz",
            "ALTER TABLE projects ADD COLUMN INVALID SYNTAX (((",
        );
        assert!(bad.is_err());
        tx.rollback().expect("rollback");

        // Simulate a v9 DB missing the two new indexes
        db.conn
            .execute_batch(
                "
                DROP INDEX IF EXISTS idx_turns_started;
                DROP INDEX IF EXISTS idx_blocks_turn;
                PRAGMA user_version = 9;
                ",
            )
            .expect("downgrade to v9");
    }

    // Re-opening upgrades v9 -> latest and recreates both indexes cleanly
    let db = Database::open(&db_path).expect("migrate v9 -> latest");
    let ver: i32 = db
        .conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .expect("user_version");
    assert_eq!(ver, CURRENT_SCHEMA_VERSION);
    for idx in ["idx_turns_started", "idx_blocks_turn"] {
        let exists: bool = db
            .conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?1)",
                params![idx],
                |r| r.get(0),
            )
            .expect("check index");
        assert!(exists, "expected index '{idx}' after v9 -> v10 migration");
    }
}

#[test]
fn v10_to_v11_migration_and_permission_rules_crud() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("v10-upgrade.sqlite");

    {
        let db = Database::open(&db_path).expect("init");
        db.conn
            .execute_batch(
                "
                DROP TABLE IF EXISTS permission_rules;
                PRAGMA user_version = 10;
                ",
            )
            .expect("downgrade to v10");
    }

    let db = Database::open(&db_path).expect("migrate v10 -> v11");
    let ver: i32 = db
        .conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .expect("user_version");
    assert_eq!(ver, CURRENT_SCHEMA_VERSION);

    // Project scope without project_id must fail
    assert!(db
        .permission_rule_upsert(PermissionRuleUpsertInput {
            id: None,
            scope: "project",
            project_id: None,
            effect: "deny",
            tool_kind: "read",
            pattern: "**/.env*",
            description: None,
            enabled: Some(true),
            priority: Some(10),
        })
        .is_err());

    let r_global = db
        .permission_rule_upsert(PermissionRuleUpsertInput {
            id: None,
            scope: "global",
            project_id: Some("ignored-for-global"),
            effect: "deny",
            tool_kind: "read",
            pattern: "**/.env*",
            description: Some("Block dotenv"),
            enabled: Some(true),
            priority: Some(20),
        })
        .expect("upsert global");
    assert_eq!(r_global.scope, "global");
    assert!(r_global.project_id.is_none());
    assert!(r_global.enabled);

    let r_proj = db
        .permission_rule_upsert(PermissionRuleUpsertInput {
            id: None,
            scope: "project",
            project_id: Some("proj-a"),
            effect: "allow",
            tool_kind: "execute",
            pattern: "pnpm test*",
            description: Some("Allow tests"),
            enabled: Some(true),
            priority: Some(10),
        })
        .expect("upsert project");
    assert_eq!(r_proj.project_id.as_deref(), Some("proj-a"));

    // Listing for proj-a returns global + proj-a ordered deny -> ask -> allow
    let list_a = db.permission_rule_list(Some("proj-a")).expect("list a");
    assert_eq!(list_a.len(), 2);
    assert_eq!(list_a[0].id, r_global.id);
    assert_eq!(list_a[1].id, r_proj.id);

    // Listing for proj-b returns only global
    let list_b = db.permission_rule_list(Some("proj-b")).expect("list b");
    assert_eq!(list_b.len(), 1);
    assert_eq!(list_b[0].id, r_global.id);

    // Toggle off hides from active list
    let toggled = db
        .permission_rule_toggle(&r_global.id, false)
        .expect("toggle");
    assert!(!toggled.enabled);
    let active_a = db
        .permission_rule_list_active(Some("proj-a"))
        .expect("active a");
    assert_eq!(active_a.len(), 1);
    assert_eq!(active_a[0].id, r_proj.id);

    // Update existing rule by id
    let updated = db
        .permission_rule_upsert(PermissionRuleUpsertInput {
            id: Some(&r_proj.id),
            scope: "project",
            project_id: Some("proj-a"),
            effect: "ask",
            tool_kind: "execute",
            pattern: "git push*",
            description: Some("Confirm push"),
            enabled: Some(true),
            priority: Some(5),
        })
        .expect("update");
    assert_eq!(updated.id, r_proj.id);
    assert_eq!(updated.effect, "ask");
    assert_eq!(updated.pattern, "git push*");

    // Delete
    assert!(db.permission_rule_delete(&r_proj.id).expect("delete"));
    assert!(!db.permission_rule_delete(&r_proj.id).expect("delete again"));
}

#[test]
fn v11_to_v12_migration_and_cached_read_tokens_stats() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("v11-upgrade.sqlite");

    {
        let db = Database::open(&db_path).expect("init");
        // Simulate a v11 database whose `turns` table predates `cached_read_tokens`
        db.conn
            .execute_batch(
                "
                DROP TABLE IF EXISTS turns;
                CREATE TABLE turns (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                    seq INTEGER NOT NULL,
                    status TEXT NOT NULL DEFAULT 'running',
                    pre_tree_oid TEXT NULL,
                    post_tree_oid TEXT NULL,
                    input_tokens INTEGER NOT NULL DEFAULT 0,
                    output_tokens INTEGER NOT NULL DEFAULT 0,
                    thinking_tokens INTEGER NOT NULL DEFAULT 0,
                    started_at INTEGER NOT NULL,
                    ended_at INTEGER NULL
                );
                PRAGMA user_version = 11;
                ",
            )
            .expect("downgrade to v11");
    }

    let db = Database::open(&db_path).expect("migrate v11 -> v12");
    let ver: i32 = db
        .conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .expect("user_version");
    assert_eq!(ver, CURRENT_SCHEMA_VERSION);

    let sess = db
        .session_create(
            None,
            Some("Neon Cache Test"),
            Some("agent"),
            Some("ask"),
            Some("gemini-4-neon"),
            None,
        )
        .expect("create session");
    db.conn
        .execute(
            "UPDATE sessions SET acp_session_id = ?1 WHERE id = ?2",
            params!["conv-neon-123", sess.id],
        )
        .expect("bind acp_session_id");
    let t1 = db.turn_start(&sess.id, None).expect("start turn");
    let finished = db
        .turn_finish(&t1.id, "completed", None, 10_000, 1_000, 500, 250_000, None, None)
        .expect("finish turn");
    assert_eq!(finished.cached_read_tokens, 250_000);

    let stats = db.stats_token_usage(30, None).expect("stats");
    assert_eq!(stats.total_cached_read_tokens, 250_000);
    assert_eq!(stats.earliest_cached_turn_at, Some(finished.started_at));
    assert_eq!(
        stats
            .acp_session_model_map
            .get("conv-neon-123")
            .map(String::as_str),
        Some("gemini-4-neon")
    );
    assert_eq!(stats.by_model.len(), 1);
    assert_eq!(stats.by_model[0].model_id, "gemini-4-neon");
    assert_eq!(stats.by_model[0].cached_read_tokens, 250_000);
    assert_eq!(stats.by_day.len(), 1);
    assert_eq!(stats.by_day[0].cached_read_tokens, 250_000);

    // Timezone offset shifts day key cleanly (02:00 UTC -> previous calendar day in UTC-8)
    let yesterday_utc_02 = (now_ms() / 86_400_000 - 1) * 86_400_000 + 2 * 3_600_000;
    db.conn
        .execute(
            "UPDATE turns SET started_at = ?1 WHERE id = ?2",
            params![yesterday_utc_02, t1.id],
        )
        .expect("set started_at to 02:00 UTC");
    let stats_utc = db.stats_token_usage(30, Some(0)).expect("utc stats");
    let stats_pst = db.stats_token_usage(30, Some(-480)).expect("pst stats");
    assert_ne!(stats_utc.by_day[0].day, stats_pst.by_day[0].day);

    // Forked sessions preserve cached_read_tokens
    let forked = db
        .session_fork(&sess.id, Some("Forked"))
        .expect("fork session");
    let forked_turns = db.turn_list(&forked.id).expect("forked turns");
    assert_eq!(forked_turns.len(), 1);
    assert_eq!(forked_turns[0].cached_read_tokens, 250_000);
}

#[test]
fn stats_token_usage_aggregates_per_bot_clear_metrics() {
    let db = Database::open_in_memory().expect("db");
    let sess = db
        .session_create(None, Some("BotClear"), Some("agent"), Some("auto"), Some("claude-sonnet-5-5"), None)
        .expect("create session");
    db.conn
        .execute("UPDATE sessions SET bot_id = ?1 WHERE id = ?2", params!["dev-fixer", sess.id])
        .expect("bind bot_id");

    let t1 = db.turn_start(&sess.id, None).expect("t1");
    db.turn_finish(&t1.id, "completed", None, 4_000, 800, 200, 2_000, Some(300), Some(1_200))
        .expect("finish t1");
    let t2 = db.turn_start(&sess.id, None).expect("t2");
    db.turn_finish(&t2.id, "error", None, 2_000, 100, 0, 0, Some(500), Some(600))
        .expect("finish t2");

    let stats = db.stats_token_usage(30, None).expect("stats");
    assert_eq!(stats.by_bot.len(), 1);
    let bot_row = &stats.by_bot[0];
    assert_eq!(bot_row.bot_id.as_deref(), Some("dev-fixer"));
    assert_eq!(bot_row.turns, 2);
    assert_eq!(bot_row.completed_turns, 1);
    assert_eq!(bot_row.failed_turns, 1);
    assert_eq!(bot_row.cancelled_turns, 0);
    assert_eq!(bot_row.avg_ttft_ms, Some(400));
    assert!(bot_row.avg_duration_ms.is_some());
}

#[test]
fn v13_session_fork_at_turn_preserves_source_and_truncates_fork() {
    let db = Database::open_in_memory().expect("db");
    let sess = db
        .session_create(None, Some("Origin"), Some("agent"), Some("auto"), None, None)
        .expect("create session");
    let issue = json!({
        "provider": "github",
        "id": "42",
        "number": 42,
        "title": "Fix login timeout",
        "url": "https://github.com/org/repo/issues/42"
    });
    let updated = db
        .session_set_issue_ref(&sess.id, Some(&issue))
        .expect("set issue ref");
    assert_eq!(
        updated.issue_ref.as_ref().and_then(|v| v.get("number")).and_then(Value::as_i64),
        Some(42)
    );

    let t1 = db.turn_start(&sess.id, Some("aaaaaaa")).expect("t1");
    db.transcript_append_block(&sess.id, Some(&t1.id), "user", "text", &json!({ "text": "Step 1" }))
        .expect("b1");
    db.transcript_append_block(&sess.id, Some(&t1.id), "assistant", "text", &json!({ "text": "Done 1" }))
        .expect("b2");
    db.turn_finish(&t1.id, "completed", Some("bbbbbbb"), 100, 50, 0, 200, None, None)
        .expect("finish t1");

    let t2 = db.turn_start(&sess.id, Some("bbbbbbb")).expect("t2");
    db.transcript_append_block(&sess.id, Some(&t2.id), "user", "text", &json!({ "text": "Step 2" }))
        .expect("b3");
    db.transcript_append_block(&sess.id, Some(&t2.id), "assistant", "text", &json!({ "text": "Done 2" }))
        .expect("b4");
    db.turn_finish(&t2.id, "completed", Some("ccccccc"), 120, 60, 0, 300, None, None)
        .expect("finish t2");

    let forked = db
        .session_fork_at_turn(
            &sess.id,
            &t1.id,
            Some("Experiment B"),
            Some("D:/wt/exp-b"),
            Some("agy/wt-exp-b"),
            Some("main"),
        )
        .expect("fork at turn 1");

    assert_eq!(forked.title, "Experiment B");
    assert_eq!(forked.acp_session_id, None);
    assert_eq!(forked.forked_from_session_id.as_deref(), Some(sess.id.as_str()));
    assert_eq!(forked.forked_from_turn_id.as_deref(), Some(t1.id.as_str()));
    assert_eq!(forked.worktree_path.as_deref(), Some("D:/wt/exp-b"));
    assert_eq!(forked.worktree_status.as_deref(), Some("active"));
    assert_eq!(
        forked.issue_ref.as_ref().and_then(|v| v.get("number")).and_then(Value::as_i64),
        Some(42)
    );

    let forked_turns = db.turn_list(&forked.id).expect("forked turns");
    assert_eq!(forked_turns.len(), 1);
    assert_eq!(forked_turns[0].post_tree_oid.as_deref(), Some("bbbbbbb"));
    let forked_blocks = db.transcript_list(&forked.id).expect("forked blocks");
    assert_eq!(forked_blocks.len(), 2);

    // Source session remains completely untouched
    assert_eq!(db.turn_list(&sess.id).expect("orig turns").len(), 2);
    assert_eq!(db.transcript_list(&sess.id).expect("orig blocks").len(), 4);
}

#[test]
fn v14_migration_backend_id_and_issue_triggers_crud_and_dedupe() {
    let db = Database::open_in_memory().expect("db");
    let version: i32 = db
        .conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .expect("user_version");
    assert_eq!(version, CURRENT_SCHEMA_VERSION);

    // 1. sessions.backend_id create/read/update & camelCase serialization
    let sess = db
        .session_create_extended(
            None,
            Some("Backend Session"),
            Some("agent"),
            Some("auto"),
            Some("claude-sonnet-4"),
            None,
            false,
            None,
            None,
            None,
            None,
            None,
            Some("claude-code"),
        )
        .expect("create session with backend_id");
    assert_eq!(sess.backend_id.as_deref(), Some("claude-code"));
    let sess_json = serde_json::to_value(&sess).expect("serialize session");
    assert_eq!(
        sess_json.get("backendId").and_then(Value::as_str),
        Some("claude-code")
    );

    let updated_sess = db
        .session_update(
            &sess.id,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            Some(Some("codex-cli")),
        )
        .expect("update backend_id");
    assert_eq!(updated_sess.backend_id.as_deref(), Some("codex-cli"));

    // 2. issue_triggers CRUD & mark_polled
    let trig = db
        .issue_trigger_create(CreateIssueTriggerInput {
            project_id: "proj-1".to_string(),
            name: "Auto Fix Bugs".to_string(),
            provider: "github".to_string(),
            enabled: Some(true),
            label_filter: Some(vec!["bug".to_string(), "auto-fix".to_string()]),
            assignee_filter: Some("alice".to_string()),
            state_filter: Some("open".to_string()),
            poll_interval_seconds: Some(180),
            max_concurrent_runs: Some(3),
            backend_id: Some("agy-acp".to_string()),
            model_id: Some("gemini-2.5-pro".to_string()),
            auto_run_checks: Some(true),
            auto_create_draft_pr: Some(true),
            prompt_template: Some("Fix issue {{issue_key}}".to_string()),
        })
        .expect("create trigger");
    assert_eq!(trig.name, "Auto Fix Bugs");
    assert_eq!(trig.label_filter, vec!["bug", "auto-fix"]);
    assert_eq!(trig.poll_interval_seconds, 180);
    assert_eq!(trig.max_concurrent_runs, 3);
    assert!(trig.auto_create_draft_pr);
    assert_eq!(trig.last_polled_at, None);

    let listed = db.issue_trigger_list(Some("proj-1")).expect("list triggers");
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].id, trig.id);

    db.issue_trigger_mark_polled(&trig.id, 1_700_000_000_000)
        .expect("mark polled");
    let after_poll = db
        .issue_trigger_get(&trig.id)
        .expect("get trigger")
        .expect("trigger exists");
    assert_eq!(after_poll.last_polled_at, Some(1_700_000_000_000));

    let patched = db
        .issue_trigger_update(
            &trig.id,
            UpdateIssueTriggerInput {
                enabled: Some(false),
                assignee_filter: Some(None),
                max_concurrent_runs: Some(4),
                ..Default::default()
            },
        )
        .expect("update trigger")
        .expect("updated trigger");
    assert!(!patched.enabled);
    assert_eq!(patched.assignee_filter, None);
    assert_eq!(patched.max_concurrent_runs, 4);

    // 3. issue_trigger_runs CRUD, UNIQUE(trigger_id, provider, issue_key) dedupe, find_run_by_session
    let run = db
        .issue_trigger_create_run(CreateIssueTriggerRunInput {
            trigger_id: trig.id.clone(),
            project_id: "proj-1".to_string(),
            provider: "github".to_string(),
            issue_key: "org/repo#101".to_string(),
            issue_title: "Crash on startup".to_string(),
            issue_url: "https://github.com/org/repo/issues/101".to_string(),
            session_id: Some(sess.id.clone()),
            worktree_path: Some("D:/wt/issue-101".to_string()),
            branch_name: Some("fix/issue-101".to_string()),
            status: Some("running".to_string()),
            ..Default::default()
        })
        .expect("create run");
    assert_eq!(run.status, "running");
    assert_eq!(run.session_id.as_deref(), Some(sess.id.as_str()));

    // Duplicate (trigger_id, provider, issue_key) must be rejected with ISSUE_TRIGGER_RUN_DUPLICATE prefix
    let dup = db.issue_trigger_create_run(CreateIssueTriggerRunInput {
        trigger_id: trig.id.clone(),
        project_id: "proj-1".to_string(),
        provider: "github".to_string(),
        issue_key: "org/repo#101".to_string(),
        issue_title: "Duplicate".to_string(),
        issue_url: "https://github.com/org/repo/issues/101".to_string(),
        ..Default::default()
    });
    let dup_err = dup.expect_err("duplicate issue run must fail UNIQUE constraint");
    assert!(
        dup_err.to_string().starts_with("ISSUE_TRIGGER_RUN_DUPLICATE: "),
        "unexpected duplicate error: {dup_err}"
    );

    let found_by_sess = db
        .issue_trigger_find_run_by_session(&sess.id)
        .expect("find by session")
        .expect("run found");
    assert_eq!(found_by_sess.id, run.id);

    // count_running & find_run_by_issue
    assert_eq!(db.issue_trigger_count_running(&trig.id).expect("count running"), 1);
    let found_by_issue = db
        .issue_trigger_find_run_by_issue(&trig.id, "github", "org/repo#101")
        .expect("find by issue")
        .expect("issue run exists");
    assert_eq!(found_by_issue.id, run.id);
    assert!(db
        .issue_trigger_find_run_by_issue(&trig.id, "github", "org/repo#999")
        .expect("missing issue")
        .is_none());

    // interrupt_stale_running marks running runs as failed and retry_run resets failed -> running
    assert_eq!(
        db.issue_trigger_interrupt_stale_running()
            .expect("interrupt stale"),
        1
    );
    assert_eq!(db.issue_trigger_count_running(&trig.id).expect("count after interrupt"), 0);
    let interrupted = db
        .issue_trigger_get_run(&run.id)
        .expect("get interrupted")
        .expect("exists");
    assert_eq!(interrupted.status, "failed");
    assert_eq!(
        interrupted.last_error.as_deref(),
        Some("Interrupted by application restart")
    );

    let retried = db
        .issue_trigger_retry_run(&run.id)
        .expect("retry failed run")
        .expect("retried run");
    assert_eq!(retried.status, "running");
    assert_eq!(retried.last_error, None);
    assert_eq!(retried.session_id, None);
    assert_eq!(retried.worktree_path, None);
    assert_eq!(retried.branch_name, None);
    assert!(
        db.issue_trigger_retry_run(&run.id).is_err(),
        "retrying a running run must fail"
    );
    assert!(db
        .issue_trigger_retry_run("non-existent-run")
        .expect("retry missing")
        .is_none());

    let updated_run = db
        .issue_trigger_update_run(
            &run.id,
            UpdateIssueTriggerRunInput {
                status: Some("pr_opened".to_string()),
                pr_url: Some(Some("https://github.com/org/repo/pull/202".to_string())),
                pr_number: Some(Some(202)),
                checks_status: Some(Some("passed".to_string())),
                ..Default::default()
            },
        )
        .expect("update run")
        .expect("updated run");
    assert_eq!(updated_run.status, "pr_opened");
    assert_eq!(updated_run.pr_number, Some(202));
    assert_eq!(updated_run.checks_status.as_deref(), Some("passed"));

    let runs = db
        .issue_trigger_list_runs(Some(&trig.id), Some("proj-1"), 20)
        .expect("list runs");
    assert_eq!(runs.len(), 1);
    assert_eq!(runs[0].id, run.id);

    assert!(db.issue_trigger_delete(&trig.id).expect("delete trigger"));
    assert!(db.issue_trigger_get(&trig.id).expect("get after delete").is_none());
    assert!(db
        .issue_trigger_list_runs(Some(&trig.id), None, 20)
        .expect("runs after delete")
        .is_empty());

    // 4. project_delete cascades issue_triggers and issue_trigger_runs
    let proj = db
        .project_open_or_create("D:/cascade-proj", Some("Cascade Proj"))
        .expect("create project");
    let cascade_trig = db
        .issue_trigger_create(CreateIssueTriggerInput {
            project_id: proj.id.clone(),
            name: "Cascade Trigger".to_string(),
            provider: "github".to_string(),
            ..Default::default()
        })
        .expect("create cascade trigger");
    let _cascade_run = db
        .issue_trigger_create_run(CreateIssueTriggerRunInput {
            trigger_id: cascade_trig.id.clone(),
            project_id: proj.id.clone(),
            provider: "github".to_string(),
            issue_key: "org/repo#777".to_string(),
            issue_title: "Cleanup test".to_string(),
            issue_url: "https://github.com/org/repo/issues/777".to_string(),
            ..Default::default()
        })
        .expect("create cascade run");
    db.project_delete(&proj.id).expect("delete project");
    assert!(db
        .issue_trigger_list(Some(&proj.id))
        .expect("list after project delete")
        .is_empty());
    assert!(db
        .issue_trigger_list_runs(Some(&cascade_trig.id), None, 20)
        .expect("runs after project delete")
        .is_empty());
}

#[test]
fn v13_to_v14_file_migration_and_reopen_idempotency() {
    let dir = std::env::temp_dir().join(format!("agy-db-v13-v14-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    let db_path = dir.join("test.sqlite");

    // 1. Create a real v13 SQLite database on disk (without backend_id or issue_triggers tables)
    {
        let conn = Connection::open(&db_path).expect("open raw v13");
        conn.execute_batch(
            "
            CREATE TABLE sessions (
                id TEXT PRIMARY KEY,
                project_id TEXT NULL,
                title TEXT NOT NULL,
                mode TEXT NOT NULL DEFAULT 'agent',
                permission_mode TEXT NOT NULL DEFAULT 'auto',
                model_id TEXT NULL,
                cwd TEXT NULL,
                pinned INTEGER NOT NULL DEFAULT 0,
                archived INTEGER NOT NULL DEFAULT 0,
                worktree_path TEXT NULL,
                branch_name TEXT NULL,
                acp_session_id TEXT NULL,
                issue_ref_json TEXT NULL,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            INSERT INTO sessions(id, title, created_at, updated_at)
            VALUES ('sess-v13', 'Legacy v13 Session', 1000, 1000);
            PRAGMA user_version = 13;
            ",
        )
        .expect("seed v13 schema");
    }

    // 2. Open with Database::open -> migrates v13 -> v14 cleanly
    {
        let db = Database::open(&db_path).expect("migrate v13 -> v14");
        let ver: i32 = db
            .conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .expect("user_version");
        assert_eq!(ver, CURRENT_SCHEMA_VERSION);

        // sessions.backend_id column added while preserving legacy row
        let backend_id: Option<String> = db
            .conn
            .query_row(
                "SELECT backend_id FROM sessions WHERE id = 'sess-v13'",
                [],
                |r| r.get(0),
            )
            .expect("select backend_id");
        assert_eq!(backend_id, None);

        // Verify idx_issue_trigger_runs_trigger_updated exists
        let idx_count: i64 = db
            .conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'idx_issue_trigger_runs_trigger_updated'",
                [],
                |r| r.get(0),
            )
            .expect("check index");
        assert_eq!(idx_count, 1);

        // Drop the new index to simulate an older v14 DB, then verify reopen backfills it
        db.conn
            .execute("DROP INDEX idx_issue_trigger_runs_trigger_updated", [])
            .expect("drop index");
    }

    // 3. Reopen the v14 file DB -> idempotent migration + index backfill
    {
        let db = Database::open(&db_path).expect("reopen v14 idempotently");
        let ver: i32 = db
            .conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .expect("user_version on reopen");
        assert_eq!(ver, CURRENT_SCHEMA_VERSION);
        let idx_count: i64 = db
            .conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'idx_issue_trigger_runs_trigger_updated'",
                [],
                |r| r.get(0),
            )
            .expect("check backfilled index");
        assert_eq!(idx_count, 1);
    }

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn v14_to_v15_turn_telemetry_migration_and_persistence() {
    let dir = tempfile::TempDir::new().expect("tempdir");
    let db_path = dir.path().join("v14_telemetry.sqlite");

    // 1. Seed an authentic v14 schema (all tables initialized, turns without ttft_ms/active_decode_ms)
    {
        let db = Database::open(&db_path).expect("init base db");
        db.conn
            .execute_batch(
                "
                ALTER TABLE turns DROP COLUMN ttft_ms;
                ALTER TABLE turns DROP COLUMN active_decode_ms;
                INSERT INTO sessions(id, title, created_at, updated_at)
                VALUES ('s-v14', 'V14 Telemetry', 1000, 1000);
                INSERT INTO turns(id, session_id, seq, status, input_tokens, output_tokens, thinking_tokens, cached_read_tokens, started_at, ended_at)
                VALUES ('t-v14', 's-v14', 1, 'completed', 500, 120, 30, 200, 1000, 2000);
                PRAGMA user_version = 14;
                ",
            )
            .expect("downgrade turns to v14");
    }

    // 2. Open with Database::open -> migrates v14 -> v15 cleanly and idempotently
    {
        let db = Database::open(&db_path).expect("migrate v14 -> v15");
        let ver: i32 = db
            .conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .expect("user_version");
        assert_eq!(ver, CURRENT_SCHEMA_VERSION);

        let legacy = db
            .turn_get("t-v14")
            .expect("get legacy turn")
            .expect("legacy turn present");
        assert_eq!(legacy.ttft_ms, None);
        assert_eq!(legacy.active_decode_ms, None);
    }

    // 3. Reopen idempotently + persist ttft_ms and active_decode_ms + preserve on fork
    {
        let db = Database::open(&db_path).expect("reopen v15");
        let t2 = db.turn_start("s-v14", None).expect("start t2");
        let finished = db
            .turn_finish(
                &t2.id,
                "completed",
                None,
                1200,
                480,
                120,
                900,
                Some(412),
                Some(3200),
            )
            .expect("finish t2");
        assert_eq!(finished.ttft_ms, Some(412));
        assert_eq!(finished.active_decode_ms, Some(3200));

        let turns = db.turn_list("s-v14").expect("turn list");
        assert_eq!(turns.len(), 2);
        assert_eq!(turns[1].ttft_ms, Some(412));
        assert_eq!(turns[1].active_decode_ms, Some(3200));

        let forked = db
            .session_fork("s-v14", Some("Forked v15"))
            .expect("fork v15");
        let forked_turns = db.turn_list(&forked.id).expect("forked turns");
        assert_eq!(forked_turns.len(), 2);
        assert_eq!(forked_turns[1].ttft_ms, Some(412));
        assert_eq!(forked_turns[1].active_decode_ms, Some(3200));

        let forked_at = db
            .session_fork_at_turn("s-v14", &t2.id, Some("Forked at t2"), None, None, None)
            .expect("fork at turn v15");
        let forked_at_turns = db.turn_list(&forked_at.id).expect("forked at turns");
        assert_eq!(forked_at_turns.len(), 2);
        assert_eq!(forked_at_turns[1].ttft_ms, Some(412));
        assert_eq!(forked_at_turns[1].active_decode_ms, Some(3200));
    }

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn migration_v15_to_v16_long_term_memory_settings_idempotent() {
    let dir = std::env::temp_dir().join(format!("agy-v16-test-{}", Uuid::new_v4()));
    let _ = std::fs::create_dir_all(&dir);
    let db_path = dir.join("state.db");

    // 1. Seed a v15 database and verify migration upgrades to v16 cleanly
    {
        let db = Database::open(&db_path).expect("open fresh db");
        let ver: i32 = db
            .conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .expect("user_version");
        assert_eq!(ver, CURRENT_SCHEMA_VERSION);
        assert!(ver >= 16);

        let proj = db
            .project_open_or_create("/tmp/ltm-proj", Some("LTM Proj"))
            .expect("create project");
        assert!(!proj.long_term_memory_enabled);
        assert_eq!(proj.long_term_memory_bank_id, None);
        assert!(!proj.share_bot_memory);

        let updated_proj = db
            .project_update_memory_settings(
                &proj.id,
                Some(true),
                Some(Some("team-core-bank")),
                Some(true),
            )
            .expect("update project memory settings");
        assert!(updated_proj.long_term_memory_enabled);
        assert_eq!(
            updated_proj.long_term_memory_bank_id.as_deref(),
            Some("team-core-bank")
        );
        assert!(updated_proj.share_bot_memory);

        let sess = db
            .session_create(None, Some("My Bot"), None, None, None, None)
            .expect("create bot session");
        assert_eq!(sess.bot_id, None);
        assert!(!sess.memory_paused);

        let updated_sess = db
            .session_update_memory_settings(&sess.id, Some(Some("default-assistant")), Some(true))
            .expect("update session memory settings");
        assert_eq!(updated_sess.bot_id.as_deref(), Some("default-assistant"));
        assert!(updated_sess.memory_paused);

        let forked = db
            .session_fork(&sess.id, Some("Forked Bot"))
            .expect("fork bot session");
        assert_eq!(forked.bot_id.as_deref(), Some("default-assistant"));
        assert!(forked.memory_paused);

        // Simulate downgrade user_version to 15 to verify idempotent re-migration
        db.conn
            .execute_batch("PRAGMA user_version = 15;")
            .expect("set version 15");
    }

    // 2. Reopen and verify idempotent migration preserves all v16 columns
    {
        let db = Database::open(&db_path).expect("reopen v15 -> v16");
        let ver: i32 = db
            .conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .expect("user_version");
        assert_eq!(ver, CURRENT_SCHEMA_VERSION);
        let projects = db.project_list(true).expect("list projects");
        assert_eq!(projects.len(), 1);
        assert!(projects[0].long_term_memory_enabled);
        assert_eq!(
            projects[0].long_term_memory_bank_id.as_deref(),
            Some("team-core-bank")
        );
        assert!(projects[0].share_bot_memory);
    }

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn migration_v16_to_v17_bot_routines_and_group_chat_idempotent() {
    let dir = std::env::temp_dir().join(format!(
        "agy-host-core-v17-test-{}",
        uuid::Uuid::new_v4()
    ));
    let _ = std::fs::create_dir_all(&dir);
    let db_path = dir.join("state.db");

    {
        let db = Database::open(&db_path).expect("open fresh db");
        let sess = db
            .session_create(None, Some("Bot Group"), None, None, None, None)
            .expect("create group session");
        assert!(sess.participant_bot_ids.is_empty());

        let updated = db
            .session_update_participant_bots(
                &sess.id,
                &[
                    "tech-architect".to_string(),
                    "review-coach".to_string(),
                    "tech-architect".to_string(),
                ],
            )
            .expect("update participants");
        assert_eq!(
            updated.participant_bot_ids,
            vec!["tech-architect".to_string(), "review-coach".to_string()]
        );

        let forked = db
            .session_fork(&sess.id, Some("Forked Group"))
            .expect("fork group");
        assert_eq!(forked.participant_bot_ids, updated.participant_bot_ids);

        let task = db
            .schedule_create(
                "Morning Brief",
                None,
                "Summarize priorities",
                "daily",
                None,
                Some("09:00"),
                &[],
                None,
                "agent",
                "auto",
                None,
                None,
                "new",
                true,
                None,
            )
            .expect("create scheduled task");
        assert_eq!(task.bot_id, None);
        let bound = db
            .schedule_set_bot_id(&task.id, Some("default-assistant"))
            .expect("bind bot id");
        assert_eq!(bound.bot_id.as_deref(), Some("default-assistant"));

        db.conn
            .execute_batch("PRAGMA user_version = 16;")
            .expect("downgrade version to 16");
    }

    {
        let db = Database::open(&db_path).expect("reopen v16 -> v17");
        let ver: i32 = db
            .conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .expect("user_version");
        assert_eq!(ver, CURRENT_SCHEMA_VERSION);
        let tasks = db.schedule_list().expect("list tasks");
        assert_eq!(tasks.len(), 1);
        assert_eq!(tasks[0].bot_id.as_deref(), Some("default-assistant"));
    }

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn migration_v17_to_v18_bitemporal_project_memories_idempotent() {
    let dir = std::env::temp_dir().join(format!(
        "agy-host-core-v18-test-{}",
        uuid::Uuid::new_v4()
    ));
    let _ = std::fs::create_dir_all(&dir);
    let db_path = dir.join("state.db");

    {
        let db = Database::open(&db_path).expect("open fresh db");
        let proj = db
            .project_open_or_create(&dir.to_string_lossy(), Some("BiTemporal Repo"))
            .expect("create project");
        let v1 = db
            .memory_create_ext(
                &proj.id,
                "State Store Rule",
                "Use Redux Toolkit for global UI state",
                true,
                Some("architecture"),
            )
            .expect("create v1 memory");
        assert_eq!(v1.category, "architecture");
        assert!(v1.valid_from > 0);
        assert_eq!(v1.invalidated_at, None);
        assert_eq!(v1.superseded_by_id, None);

        let (superseded, created) = db
            .memory_supersede(
                &v1.id,
                "State Store Rule",
                "Use Zustand v5 atomic selectors for global UI state",
                Some("architecture"),
                true,
            )
            .expect("supersede v1 memory");
        assert!(!superseded.enabled);
        assert!(superseded.invalidated_at.is_some());
        assert_eq!(superseded.superseded_by_id.as_deref(), Some(created.id.as_str()));
        assert!(created.enabled);
        assert_eq!(created.invalidated_at, None);

        let active_only = db
            .memory_list_filtered(&proj.id, false)
            .expect("list active memories");
        assert_eq!(active_only.len(), 1);
        assert_eq!(active_only[0].id, created.id);

        let full_timeline = db
            .memory_list_filtered(&proj.id, true)
            .expect("list full timeline");
        assert_eq!(full_timeline.len(), 2);

        db.conn
            .execute_batch("PRAGMA user_version = 17;")
            .expect("downgrade version to 17");
    }

    {
        let db = Database::open(&db_path).expect("reopen v17 -> v18");
        let ver: i32 = db
            .conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .expect("user_version");
        assert_eq!(ver, CURRENT_SCHEMA_VERSION);
        let projects = db.project_list(true).expect("list projects");
        let timeline = db
            .memory_list_filtered(&projects[0].id, true)
            .expect("list timeline after reopen");
        assert_eq!(timeline.len(), 2);
    }

    let _ = std::fs::remove_dir_all(&dir);
}
