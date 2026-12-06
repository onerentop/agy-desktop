use super::*;
use std::fs;
use tempfile::TempDir;

fn git_ok(cwd: &Path, args: &[&str]) {
    let (ok, out, err) = run_git(cwd, args).expect("spawn git");
    assert!(ok, "git {args:?} failed:\nstdout: {out}\nstderr: {err}");
}

fn init_repo_with_commit(dir: &Path) {
    git_ok(dir, &["init", "-b", "main"]);
    git_ok(dir, &["config", "user.email", "test@agy.local"]);
    git_ok(dir, &["config", "user.name", "AGY Test"]);
    fs::write(dir.join("README.md"), "line1\n").expect("write");
    git_ok(dir, &["add", "."]);
    git_ok(dir, &["commit", "-m", "initial commit"]);
}

#[test]
fn full_worktree_lifecycle_probe_create_status_sync_merge_conflict_cleanup() {
    let root = TempDir::new().expect("tempdir");
    let repo_dir = root.path().join("demo-repo");
    fs::create_dir_all(&repo_dir).expect("mkdir");
    let repo_str = repo_dir.to_string_lossy().to_string();

    // 1. Non-git folder
    let p_nongit = probe(&repo_str).expect("probe non-git");
    assert!(!p_nongit.is_git_repo);
    assert!(!p_nongit.can_create);

    // 2. Unborn git repo (no commits)
    git_ok(&repo_dir, &["init", "-b", "main"]);
    git_ok(&repo_dir, &["config", "user.email", "test@agy.local"]);
    git_ok(&repo_dir, &["config", "user.name", "AGY Test"]);
    let p_unborn = probe(&repo_str).expect("probe unborn");
    assert!(p_unborn.is_git_repo);
    assert!(!p_unborn.has_commits);
    assert!(!p_unborn.can_create);

    // 3. Commit & dirty probe
    fs::write(repo_dir.join("README.md"), "base\n").expect("write");
    git_ok(&repo_dir, &["add", "."]);
    git_ok(&repo_dir, &["commit", "-m", "init"]);
    fs::write(repo_dir.join("untracked.txt"), "temp\n").expect("write");
    let p_dirty = probe(&repo_str).expect("probe dirty");
    assert!(p_dirty.can_create);
    assert!(p_dirty.is_dirty);
    assert_eq!(p_dirty.current_branch.as_deref(), Some("main"));
    fs::remove_file(repo_dir.join("untracked.txt")).expect("clean");

    // 4. Create isolated worktree
    let created = create(&repo_str, None).expect("create worktree");
    assert_eq!(created.base_branch, "main");
    assert!(created.branch.starts_with("agy/wt-"));
    assert!(Path::new(&created.worktree_path).exists());

    let wt_list = list(&repo_str).expect("list worktrees");
    assert_eq!(wt_list.len(), 2);

    // 5. Make commit inside worktree & another commit on main -> ahead=1, behind=1
    let wt_dir = PathBuf::from(&created.worktree_path);
    fs::write(wt_dir.join("feature.txt"), "hello from worktree\n").expect("write wt");
    git_ok(&wt_dir, &["add", "."]);
    git_ok(&wt_dir, &["commit", "-m", "add feature"]);

    fs::write(repo_dir.join("main_only.txt"), "hello from main\n").expect("write main");
    git_ok(&repo_dir, &["add", "."]);
    git_ok(&repo_dir, &["commit", "-m", "main progress"]);

    let st = status(&repo_str, &created.worktree_path, "main").expect("status");
    assert!(st.exists);
    assert_eq!(st.ahead, 1);
    assert_eq!(st.behind, 1);
    assert_eq!(st.dirty_count, 0);
    assert!(st.conflict_files.is_empty());

    // 6. Sync from main into worktree
    let synced = sync(&repo_str, &created.worktree_path, "main").expect("sync");
    assert!(synced.ok);
    assert!(!synced.conflicted);
    let st_after_sync = status(&repo_str, &created.worktree_path, "main").expect("status2");
    assert_eq!(st_after_sync.behind, 0);
    assert!(st_after_sync.ahead >= 2);

    // 7. Preview merge & execute clean merge into main
    let preview = merge(&repo_str, &created.worktree_path, &created.branch, "main", true)
        .expect("merge preview");
    assert!(preview.ok);
    assert!(preview.preview_only);
    assert!(!preview.commits.is_empty());
    assert!(preview
        .changed_files
        .iter()
        .any(|f| f.path == "feature.txt"));

    let merged = merge(&repo_str, &created.worktree_path, &created.branch, "main", false)
        .expect("merge execute");
    assert!(merged.ok);
    assert!(!merged.conflicted);
    assert!(repo_dir.join("feature.txt").exists());

    // 8. Cleanup first worktree
    let cleaned = cleanup(&repo_str, &created.worktree_path, &created.branch, false)
        .expect("cleanup");
    assert!(cleaned.ok);
    assert!(cleaned.removed_worktree);
    assert!(cleaned.removed_branch);
    assert!(!Path::new(&created.worktree_path).exists());

    // 9. Conflict detection on a second worktree
    let repo2_dir = root.path().join("conflict-repo");
    fs::create_dir_all(&repo2_dir).expect("mkdir2");
    init_repo_with_commit(&repo2_dir);
    let repo2_str = repo2_dir.to_string_lossy().to_string();

    let c2 = create(&repo2_str, None).expect("create wt2");
    let wt2 = PathBuf::from(&c2.worktree_path);
    fs::write(wt2.join("README.md"), "worktree edit\n").expect("edit wt2");
    git_ok(&wt2, &["add", "."]);
    git_ok(&wt2, &["commit", "-m", "wt edit"]);

    fs::write(repo2_dir.join("README.md"), "main conflicting edit\n").expect("edit main2");
    git_ok(&repo2_dir, &["add", "."]);
    git_ok(&repo2_dir, &["commit", "-m", "main edit"]);

    let conflict_sync = sync(&repo2_str, &c2.worktree_path, "main").expect("conflict sync");
    assert!(!conflict_sync.ok);
    assert!(conflict_sync.conflicted);
    assert!(conflict_sync.conflict_files.contains(&"README.md".to_string()));

    let st_conf = status(&repo2_str, &c2.worktree_path, "main").expect("status conflict");
    assert!(st_conf.conflict_files.contains(&"README.md".to_string()));

    // Force cleanup works even on conflicted worktree
    let cleaned2 =
        cleanup(&repo2_str, &c2.worktree_path, &c2.branch, true).expect("force cleanup");
    assert!(cleaned2.ok);
    assert!(!Path::new(&c2.worktree_path).exists());
}

#[test]
fn concurrent_merges_serialize_without_index_lock_and_reject_dirty_main() {
    let root = TempDir::new().expect("tempdir");
    let repo_dir = root.path().join("concurrent-repo");
    fs::create_dir_all(&repo_dir).expect("mkdir");
    init_repo_with_commit(&repo_dir);
    let repo_str = repo_dir.to_string_lossy().to_string();

    let wt_a = create(&repo_str, None).expect("create wt_a");
    let wt_b = create(&repo_str, None).expect("create wt_b");

    let dir_a = PathBuf::from(&wt_a.worktree_path);
    fs::write(dir_a.join("worker_a.txt"), "output from worker A\n").expect("write a");
    git_ok(&dir_a, &["add", "."]);
    git_ok(&dir_a, &["commit", "-m", "worker A commit"]);

    let dir_b = PathBuf::from(&wt_b.worktree_path);
    fs::write(dir_b.join("worker_b.txt"), "output from worker B\n").expect("write b");
    git_ok(&dir_b, &["add", "."]);
    git_ok(&dir_b, &["commit", "-m", "worker B commit"]);

    // 1. Dirty main workspace must block non-preview merge while allowing preview
    fs::write(repo_dir.join("dirty.txt"), "uncommitted change\n").expect("dirty write");
    let preview_dirty = merge(&repo_str, &wt_a.worktree_path, &wt_a.branch, "main", true)
        .expect("preview dirty");
    assert!(preview_dirty.ok);
    assert!(preview_dirty.main_dirty);

    let blocked_dirty = merge(&repo_str, &wt_a.worktree_path, &wt_a.branch, "main", false)
        .expect("blocked dirty");
    assert!(!blocked_dirty.ok);
    assert!(blocked_dirty.main_dirty);
    assert!(blocked_dirty.message.contains("uncommitted changes"));
    fs::remove_file(repo_dir.join("dirty.txt")).expect("clean dirty");

    // 2. Concurrent merges into the same clean repo serialize via per-repo mutex
    let repo_a = repo_str.clone();
    let path_a = wt_a.worktree_path.clone();
    let branch_a = wt_a.branch.clone();
    let h_a = std::thread::spawn(move || merge(&repo_a, &path_a, &branch_a, "main", false));

    let repo_b = repo_str.clone();
    let path_b = wt_b.worktree_path.clone();
    let branch_b = wt_b.branch.clone();
    let h_b = std::thread::spawn(move || merge(&repo_b, &path_b, &branch_b, "main", false));

    let res_a = h_a.join().expect("thread a").expect("merge a");
    let res_b = h_b.join().expect("thread b").expect("merge b");

    assert!(res_a.ok, "merge A failed: {}", res_a.message);
    assert!(res_b.ok, "merge B failed: {}", res_b.message);
    assert!(repo_dir.join("worker_a.txt").exists());
    assert!(repo_dir.join("worker_b.txt").exists());

    // Cleanup both worktrees cleanly
    assert!(cleanup(&repo_str, &wt_a.worktree_path, &wt_a.branch, false)
        .expect("cleanup a")
        .ok);
    assert!(cleanup(&repo_str, &wt_b.worktree_path, &wt_b.branch, false)
        .expect("cleanup b")
        .ok);
}

#[test]
fn create_with_custom_branch_respects_slug_and_disambiguates_collisions() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let repo_dir = tmp.path().join("repo-custom-branch");
    fs::create_dir_all(&repo_dir).expect("mkdir");
    assert!(run_git(&repo_dir, &["init", "-b", "main"]).unwrap().0);
    assert!(run_git(&repo_dir, &["config", "user.name", "Test"]).unwrap().0);
    assert!(run_git(&repo_dir, &["config", "user.email", "t@example.com"]).unwrap().0);
    fs::write(repo_dir.join("README.md"), "hi\n").unwrap();
    assert!(run_git(&repo_dir, &["add", "."]).unwrap().0);
    assert!(run_git(&repo_dir, &["commit", "-m", "init"]).unwrap().0);

    let repo_str = repo_dir.to_string_lossy().to_string();
    let wt1 = create_with_branch(&repo_str, Some("main"), Some("issue/42-fix-login"))
        .expect("create first custom branch");
    assert_eq!(wt1.branch, "issue/42-fix-login");

    // Second creation with same branch name must disambiguate cleanly
    let wt2 = create_with_branch(&repo_str, Some("main"), Some("issue/42-fix-login"))
        .expect("create second colliding branch");
    assert!(wt2.branch.starts_with("issue/42-fix-login-"));
    assert_ne!(wt2.branch, wt1.branch);

    assert!(cleanup(&repo_str, &wt1.worktree_path, &wt1.branch, false).unwrap().ok);
    assert!(cleanup(&repo_str, &wt2.worktree_path, &wt2.branch, false).unwrap().ok);
}

#[test]
fn worktree_clone_ignored_deps_and_safe_cleanup_preserves_source() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let repo_dir = tmp.path().join("repo-deps");
    fs::create_dir_all(&repo_dir).expect("mkdir");
    git_ok(&repo_dir, &["init", "-b", "main"]);
    git_ok(&repo_dir, &["config", "user.name", "Test"]);
    git_ok(&repo_dir, &["config", "user.email", "t@example.com"]);
    fs::write(repo_dir.join(".gitignore"), "node_modules/\n").expect("gitignore");
    fs::write(repo_dir.join("README.md"), "hello\n").expect("readme");
    git_ok(&repo_dir, &["add", "."]);
    git_ok(&repo_dir, &["commit", "-m", "init"]);

    let src_pkg = repo_dir.join("node_modules").join("demo-pkg");
    fs::create_dir_all(&src_pkg).expect("mkdir dep");
    fs::write(src_pkg.join("index.js"), "module.exports = 42;\n").expect("write dep");

    let repo_str = repo_dir.to_string_lossy().to_string();
    let wt = create_with_branch_and_deps(&repo_str, Some("main"), None, true)
        .expect("create worktree with deps");
    let wt_dep_file = PathBuf::from(&wt.worktree_path)
        .join("node_modules")
        .join("demo-pkg")
        .join("index.js");
    assert!(
        wt_dep_file.exists(),
        "worktree should expose cloned/linked node_modules"
    );

    let cleaned = cleanup(&repo_str, &wt.worktree_path, &wt.branch, false).expect("cleanup");
    assert!(cleaned.ok);
    assert!(!Path::new(&wt.worktree_path).exists());
    // Critical safety check: source repo's node_modules must remain intact!
    assert!(
        src_pkg.join("index.js").exists(),
        "source node_modules must never be deleted on worktree cleanup"
    );
}

#[test]
fn cleanup_rejects_main_repo_and_external_dir_even_with_force() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let repo_dir = tmp.path().join("safe-repo");
    fs::create_dir_all(&repo_dir).expect("mkdir repo");
    init_repo_with_commit(&repo_dir);
    let sentinel_main = repo_dir.join("important.txt");
    fs::write(&sentinel_main, "do not delete main\n").expect("write main sentinel");

    let external_dir = tmp.path().join("unrelated-external-dir");
    fs::create_dir_all(&external_dir).expect("mkdir external");
    let sentinel_ext = external_dir.join("keep.txt");
    fs::write(&sentinel_ext, "do not delete external\n").expect("write external sentinel");

    let repo_str = repo_dir.to_string_lossy().to_string();
    let ext_str = external_dir.to_string_lossy().to_string();

    // 1. Passing main repo path with force=true must fail and preserve all files
    let err_main = cleanup(&repo_str, &repo_str, "", true);
    assert!(err_main.is_err(), "cleanup must reject main repository path");
    assert!(repo_dir.exists(), "main repo directory must remain intact");
    assert_eq!(
        fs::read_to_string(&sentinel_main).expect("read main sentinel"),
        "do not delete main\n"
    );

    // 2. Passing arbitrary external directory with force=true must fail and preserve all files
    let err_ext = cleanup(&repo_str, &ext_str, "", true);
    assert!(err_ext.is_err(), "cleanup must reject external directory");
    assert!(
        external_dir.exists(),
        "external directory must remain intact"
    );
    assert_eq!(
        fs::read_to_string(&sentinel_ext).expect("read external sentinel"),
        "do not delete external\n"
    );

    // 3. Passing the .agy-worktrees/<slug> container root itself must also be rejected
    let container_root = tmp.path().join(".agy-worktrees").join("safe-repo");
    fs::create_dir_all(&container_root).expect("mkdir container");
    let err_root = cleanup(&repo_str, &container_root.to_string_lossy(), "", true);
    assert!(
        err_root.is_err(),
        "cleanup must reject worktrees container root itself"
    );
    assert!(container_root.exists());
}

#[test]
fn git_ref_arg_validation_rejects_option_injection_and_malformed_refs() {
    assert!(validate_git_ref_arg("main").is_ok());
    assert!(validate_git_ref_arg("feature/wt-123").is_ok());

    for bad in [
        "",
        "-evil",
        "--delete",
        "--force",
        "main..other",
        "bad ref",
        "bad\tref",
        "bad\nref",
        "bad\0ref",
    ] {
        assert!(
            validate_git_ref_arg(bad).is_err(),
            "expected validate_git_ref_arg({bad:?}) to fail"
        );
    }

    let tmp = tempfile::tempdir().expect("tempdir");
    let repo_dir = tmp.path().join("ref-guard-repo");
    fs::create_dir_all(&repo_dir).expect("mkdir repo");
    init_repo_with_commit(&repo_dir);
    let repo_str = repo_dir.to_string_lossy().to_string();

    let created = create(&repo_str, Some("main")).expect("create valid wt");

    assert!(create_with_branch_and_deps(&repo_str, Some("-evil"), None, false).is_err());
    assert!(create_with_branch_and_deps(&repo_str, Some("--delete"), None, false).is_err());
    assert!(status(&repo_str, &created.worktree_path, "-evil").is_err());
    assert!(sync(&repo_str, &created.worktree_path, "--delete").is_err());
    assert!(merge(&repo_str, &created.worktree_path, "-evil", "main", true).is_err());
    assert!(merge(&repo_str, &created.worktree_path, &created.branch, "--delete", true).is_err());
    assert!(cleanup(&repo_str, &created.worktree_path, "--delete", false).is_err());
    assert!(cleanup(&repo_str, &created.worktree_path, "-evil", false).is_err());

    // Valid cleanup still succeeds
    assert!(cleanup(&repo_str, &created.worktree_path, &created.branch, false)
        .expect("valid cleanup")
        .ok);
}
