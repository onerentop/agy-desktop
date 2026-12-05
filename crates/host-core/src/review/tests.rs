use super::*;
use crate::db::Database;
use tempfile::TempDir;

fn init_temp_git_repo() -> TempDir {
    let dir = TempDir::new().expect("tempdir");
    let p = dir.path().to_string_lossy().to_string();
    assert!(run_git(&p, &["init"], None).unwrap().status.success());
    assert!(run_git(&p, &["config", "user.name", "Test"], None)
        .unwrap()
        .status
        .success());
    assert!(
        run_git(&p, &["config", "user.email", "test@example.com"], None)
            .unwrap()
            .status
            .success()
    );
    dir
}

#[test]
fn captures_untracked_and_modified_files_and_guards_rollback() {
    let dir = init_temp_git_repo();
    let root = dir.path().to_string_lossy().to_string();
    fs::write(dir.path().join("base.txt"), "hello\n").unwrap();
    assert!(run_git(&root, &["add", "-A"], None).unwrap().status.success());
    assert!(run_git(&root, &["commit", "-m", "init"], None)
        .unwrap()
        .status
        .success());

    let db = Database::open_in_memory().unwrap();
    let proj = db.project_open_or_create(&root, None).unwrap();
    let sess = db
        .session_create(Some(&proj.id), Some("S"), None, None, None, None)
        .unwrap();

    let (is_repo, pre_oid) = capture_tree_snapshot(&root).unwrap();
    assert!(is_repo);
    let turn = db.turn_start(&sess.id, pre_oid.as_deref()).unwrap();

    // Simulate agent editing base.txt AND creating brand-new untracked file new_file.txt
    fs::write(dir.path().join("base.txt"), "hello world\n").unwrap();
    fs::write(dir.path().join("new_file.txt"), "created by agent\n").unwrap();

    let (_post_oid, snaps) =
        capture_post_turn(&db, &sess.id, &turn.id, &root, pre_oid.as_deref()).unwrap();
    assert_eq!(snaps.len(), 2);
    assert!(snaps
        .iter()
        .any(|s| s.rel_path == "new_file.txt" && s.op == "added"));
    assert!(snaps
        .iter()
        .any(|s| s.rel_path == "base.txt" && s.op == "modified"));

    // Manual edit after turn triggers conflict on rollback!
    fs::write(dir.path().join("base.txt"), "manual user edit\n").unwrap();
    let base_snap = snaps.iter().find(|s| s.rel_path == "base.txt").unwrap();
    let conflict_res = rollback_snapshot(&db, &root, &base_snap.id).unwrap();
    assert!(!conflict_res.ok);
    assert_eq!(conflict_res.conflict, Some(true));
    assert_eq!(
        fs::read_to_string(dir.path().join("base.txt")).unwrap(),
        "manual user edit\n"
    );

    // Unmodified new_file.txt rolls back cleanly by deleting it!
    let new_snap = snaps.iter().find(|s| s.rel_path == "new_file.txt").unwrap();
    let ok_res = rollback_snapshot(&db, &root, &new_snap.id).unwrap();
    assert!(ok_res.ok);
    assert!(!dir.path().join("new_file.txt").exists());
}

#[test]
fn unborn_git_repo_and_non_git_folder_work() {
    let unborn = init_temp_git_repo();
    let uroot = unborn.path().to_string_lossy().to_string();
    fs::write(unborn.path().join("a.txt"), "v1\n").unwrap();
    let (is_repo, oid) = capture_tree_snapshot(&uroot).unwrap();
    assert!(is_repo);
    assert!(oid.is_some());

    let plain = TempDir::new().unwrap();
    let proot = plain.path().to_string_lossy().to_string();
    let st = status(&proot).unwrap();
    assert!(!st.is_git_repo);
}

#[test]
fn truncate_utf8_bytes_never_panics_on_multibyte_boundaries() {
    // 3-byte CJK + 4-byte emoji repeated across boundary offsets
    let sample = "中文测试🎉".repeat(100);
    for limit in 0..=32 {
        let mut s = sample.clone();
        let truncated = truncate_utf8_bytes(&mut s, limit);
        assert!(truncated);
        assert!(s.len() <= limit);
        assert!(std::str::from_utf8(s.as_bytes()).is_ok());
    }
    let mut short = "你好".to_string();
    assert!(!truncate_utf8_bytes(&mut short, 64));
    assert_eq!(short, "你好");
}

#[test]
fn working_tree_diff_truncates_large_tracked_file_diff() {
    let dir = init_temp_git_repo();
    let root = dir.path().to_string_lossy().to_string();
    let file_path = dir.path().join("large.txt");
    fs::write(&file_path, "initial\n").unwrap();
    assert!(run_git(&root, &["add", "-A"], None).unwrap().status.success());
    assert!(run_git(&root, &["commit", "-m", "init"], None)
        .unwrap()
        .status
        .success());

    // Write > MAX_DIFF_BYTES_PER_FILE of multi-byte UTF-8 lines to trigger truncation
    let big_content = "中文日志行-0123456789abcdef\n".repeat(8_000);
    assert!(big_content.len() > MAX_DIFF_BYTES_PER_FILE);
    fs::write(&file_path, &big_content).unwrap();

    let entries = working_tree_diff(&root).expect("working_tree_diff");
    let entry = entries
        .iter()
        .find(|e| e.rel_path == "large.txt")
        .expect("large.txt entry");
    let suffix = "\n... [diff truncated]\n";
    assert!(entry.diff.ends_with(suffix));
    assert!(entry.diff.len() <= MAX_DIFF_BYTES_PER_FILE + suffix.len());
}

#[test]
fn git_delivery_branches_history_diff_push_and_ref_validation() {
    // 1. Validate ref/remote/hash injection guards
    for bad_branch in [
        "",
        "-f",
        "--upload-pack=evil",
        "feat..main",
        "feat//x",
        "feat@{1}",
        "bad.lock",
        "has space",
        "bad\nline",
        "a:b",
        ".hidden",
    ] {
        assert!(
            validate_git_ref_name(bad_branch).is_err(),
            "expected invalid branch: {bad_branch}"
        );
    }
    assert!(validate_git_ref_name("feat/git-delivery-1").is_ok());

    assert!(validate_git_remote_name("-u").is_err());
    assert!(validate_git_remote_name("origin").is_ok());
    assert!(validate_commit_hash("--stat").is_err());
    assert!(validate_commit_hash("abc").is_err());
    assert!(validate_commit_hash("deadbeef1234").is_ok());

    assert_eq!(
        sanitize_remote_url("https://alice:ghp_secret123@github.com/org/repo.git"),
        "https://github.com/org/repo.git"
    );
    assert_eq!(
        sanitize_remote_url("git@github.com:org/repo.git"),
        "git@github.com:org/repo.git"
    );

    // 2. Real git repo + local bare remote roundtrip
    let bare = TempDir::new().expect("bare tempdir");
    let bare_path = bare.path().to_string_lossy().to_string();
    assert!(run_git(&bare_path, &["init", "--bare"], None)
        .unwrap()
        .status
        .success());

    let repo = init_temp_git_repo();
    let root = repo.path().to_string_lossy().to_string();

    fs::write(repo.path().join("README.md"), "# Demo\n").unwrap();
    assert!(run_git(&root, &["add", "-A"], None).unwrap().status.success());
    assert!(run_git(&root, &["commit", "-m", "initial commit"], None)
        .unwrap()
        .status
        .success());
    assert!(run_git(&root, &["remote", "add", "origin", &bare_path], None)
        .unwrap()
        .status
        .success());

    // Checkout rejects option injection
    assert!(checkout_or_create_branch(&root, "--force", true).is_err());

    // Create and switch to feature branch
    let created =
        checkout_or_create_branch(&root, "feat/delivery", true).expect("create branch");
    assert!(created.ok);
    assert!(created.created);
    assert_eq!(created.branch, "feat/delivery");

    // Add a second commit
    fs::write(repo.path().join("app.ts"), "export const x = 1;\n").unwrap();
    assert!(run_git(&root, &["add", "-A"], None).unwrap().status.success());
    assert!(run_git(&root, &["commit", "-m", "feat: add app.ts"], None)
        .unwrap()
        .status
        .success());

    // Push to local bare remote (no force push)
    let pushed =
        push_branch(&root, Some("origin"), Some("feat/delivery")).expect("push branch");
    assert!(pushed.ok, "push failed: {:?}", pushed.error);
    assert_eq!(pushed.remote, "origin");
    assert_eq!(pushed.branch, "feat/delivery");

    // List branches shows current branch and upstream tracking
    let branches = list_branches(&root).expect("list branches");
    assert!(branches.is_git_repo);
    assert_eq!(branches.current.as_deref(), Some("feat/delivery"));
    let feat = branches
        .branches
        .iter()
        .find(|b| b.name == "feat/delivery")
        .expect("feat branch");
    assert!(feat.is_current);
    assert_eq!(feat.upstream.as_deref(), Some("origin/feat/delivery"));
    assert_eq!(feat.ahead, 0);

    // Commit log & commit diff
    let log = commit_log(&root, 10).expect("commit log");
    assert_eq!(log.len(), 2);
    assert_eq!(log[0].subject, "feat: add app.ts");
    assert_eq!(log[0].files_changed, 1);

    let diff = commit_diff(&root, &log[0].hash).expect("commit diff");
    assert_eq!(diff.hash, log[0].hash);
    assert!(diff.diff.contains("app.ts"));
    assert!(diff.diff.contains("export const x = 1;"));
    assert!(commit_diff(&root, "--stat").is_err());

    // Switch back to initial branch
    let orig_branch = branches
        .branches
        .iter()
        .find(|b| b.name != "feat/delivery")
        .expect("orig branch")
        .name
        .clone();
    let switched = checkout_or_create_branch(&root, &orig_branch, false).expect("switch back");
    assert!(switched.ok, "switch failed: {:?}", switched.error);
    assert!(!switched.created);
    assert_eq!(switched.branch, orig_branch);
}

#[test]
fn apply_tree_snapshot_restores_working_tree_without_staging_index() {
    let dir = tempfile::tempdir().expect("tempdir");
    let root = dir.path().to_string_lossy().to_string();

    assert!(run_git(&root, &["init"], None).unwrap().status.success());
    assert!(run_git(&root, &["config", "user.name", "Test"], None)
        .unwrap()
        .status
        .success());
    assert!(
        run_git(&root, &["config", "user.email", "t@example.com"], None)
            .unwrap()
            .status
            .success()
    );

    fs::write(dir.path().join("hello.txt"), "v1\n").unwrap();
    assert!(run_git(&root, &["add", "."], None).unwrap().status.success());
    assert!(run_git(&root, &["commit", "-m", "v1"], None)
        .unwrap()
        .status
        .success());

    // Capture a dirty tree snapshot with v2 + extra file
    fs::write(dir.path().join("hello.txt"), "v2-dirty\n").unwrap();
    fs::write(dir.path().join("draft.txt"), "checkpoint-file\n").unwrap();
    let (is_repo, tree_oid) = capture_tree_snapshot(&root).expect("capture snapshot");
    assert!(is_repo);
    let oid = tree_oid.expect("tree oid");

    // Reset back to v1 and add an unrelated file
    fs::write(dir.path().join("hello.txt"), "v3-later\n").unwrap();
    fs::remove_file(dir.path().join("draft.txt")).unwrap();
    fs::write(dir.path().join("later.txt"), "remove-me\n").unwrap();

    apply_tree_snapshot_to_dir(&root, &oid).expect("apply tree snapshot");

    assert_eq!(
        fs::read_to_string(dir.path().join("hello.txt")).unwrap(),
        "v2-dirty\n"
    );
    assert_eq!(
        fs::read_to_string(dir.path().join("draft.txt")).unwrap(),
        "checkpoint-file\n"
    );
    assert!(!dir.path().join("later.txt").exists());

    // Staged index must remain clean (nothing staged against HEAD)
    let staged = run_git(&root, &["diff", "--cached", "--name-only"], None).unwrap();
    assert!(
        String::from_utf8_lossy(&staged.stdout).trim().is_empty(),
        "expected clean staged index, got: {}",
        String::from_utf8_lossy(&staged.stdout)
    );
}
