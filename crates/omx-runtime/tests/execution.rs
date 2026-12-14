#[cfg(unix)]
mod lease_mutex_tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::os::unix::fs::MetadataExt;
    use std::process::{Child, ChildStdout, Stdio};
    use std::sync::mpsc;
    use std::thread;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};
    const MUTEX_LEAF: &str =
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.mutex";

    fn temp_dir() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "omx-lease-mutex-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn spawn_lease(dir: &std::path::Path) -> (Child, BufReader<ChildStdout>) {
        let metadata = std::fs::metadata(dir).unwrap();
        let mut child = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
            .args([
                "lease-mutex",
                dir.to_str().unwrap(),
                &metadata.dev().to_string(),
                &metadata.ino().to_string(),
                MUTEX_LEAF,
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let stdout = BufReader::new(child.stdout.take().unwrap());
        (child, stdout)
    }

    fn read_line(reader: &mut BufReader<ChildStdout>) -> serde_json::Value {
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        serde_json::from_str(&line).unwrap()
    }

    #[test]
    fn lease_mutex_serializes_contenders() {
        let dir = temp_dir();
        let (mut first, mut first_out) = spawn_lease(&dir);
        assert_eq!(read_line(&mut first_out)["ready"], true);
        let (mut second, second_out) = spawn_lease(&dir);
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            let mut reader = second_out;
            let mut line = String::new();
            let result = reader.read_line(&mut line).map(|_| line);
            let _ = tx.send(result);
        });
        assert!(rx.recv_timeout(Duration::from_millis(150)).is_err());
        first
            .stdin
            .as_mut()
            .unwrap()
            .write_all(b"{\"id\":1,\"op\":\"close\"}\n")
            .unwrap();
        assert!(first.wait().unwrap().success());
        let line = rx.recv_timeout(Duration::from_secs(3)).unwrap().unwrap();
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&line).unwrap()["ready"],
            true
        );
        let _ = second.kill();
        let _ = second.wait();
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn lease_mutex_releases_on_process_death() {
        let dir = temp_dir();
        let (mut first, mut first_out) = spawn_lease(&dir);
        assert_eq!(read_line(&mut first_out)["ready"], true);
        first.kill().unwrap();
        first.wait().unwrap();
        let (mut second, mut second_out) = spawn_lease(&dir);
        assert_eq!(read_line(&mut second_out)["ready"], true);
        second.kill().unwrap();
        second.wait().unwrap();
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn lease_mutex_rejects_symlink_and_directory_identity_mismatch() {
        use std::os::unix::fs::symlink;
        let dir = temp_dir();
        let target = dir.join("target");
        std::fs::create_dir(&target).unwrap();
        symlink(&target, dir.join("link")).unwrap();
        let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
            .args([
                "lease-mutex",
                dir.join("link").to_str().unwrap(),
                "0",
                "0",
                MUTEX_LEAF,
            ])
            .output()
            .unwrap();
        assert!(!output.status.success());
        let metadata = std::fs::metadata(&dir).unwrap();
        let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
            .args([
                "lease-mutex",
                target.to_str().unwrap(),
                &metadata.dev().to_string(),
                &metadata.ino().to_string(),
                MUTEX_LEAF,
            ])
            .output()
            .unwrap();
        assert!(!output.status.success());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn lease_mutex_assert_fails_after_directory_path_replacement() {
        let dir = temp_dir();
        let replacement = dir.with_extension("replacement");
        let (mut child, mut output) = spawn_lease(&dir);
        assert_eq!(read_line(&mut output)["ready"], true);
        std::fs::rename(&dir, &replacement).unwrap();
        std::fs::create_dir(&dir).unwrap();
        child
            .stdin
            .as_mut()
            .unwrap()
            .write_all(b"{\"id\":7,\"op\":\"assert\"}\n")
            .unwrap();
        let response = read_line(&mut output);
        assert_eq!(response["ok"], false);
        assert!(response["error"].as_str().unwrap().contains("identity"));
        let _ = child.kill();
        let _ = child.wait();
        let _ = std::fs::remove_dir_all(dir);
        let _ = std::fs::remove_dir_all(replacement);
    }
}
use std::process::Command;

#[test]
fn schema_subcommand_prints_contract_summary() {
    let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .arg("schema")
        .output()
        .expect("ran omx-runtime");

    assert!(output.status.success());
    let stdout = String::from_utf8(output.stdout).expect("utf8 stdout");
    assert!(stdout.contains("runtime-schema=1"));
    assert!(stdout.contains("acquire-authority"));
    assert!(stdout.contains("dispatch-queued"));
    assert!(stdout.contains("transport=tmux"));
    assert!(stdout.contains("queue-transition=notified"));
}

#[test]
fn schema_json_subcommand_prints_valid_json() {
    let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .args(["schema", "--json"])
        .output()
        .expect("ran omx-runtime");

    assert!(output.status.success());
    let stdout = String::from_utf8(output.stdout).expect("utf8 stdout");
    let parsed: serde_json::Value = serde_json::from_str(&stdout).expect("valid JSON");
    assert_eq!(parsed["schema_version"], 1);
    assert!(parsed["capabilities"]
        .as_array()
        .unwrap()
        .contains(&serde_json::json!("team-mailbox-scope-v1")));
    assert!(parsed["commands"].is_array());
    assert!(parsed["events"].is_array());
}

#[test]
fn snapshot_subcommand_prints_runtime_snapshot() {
    let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .arg("snapshot")
        .output()
        .expect("ran omx-runtime");

    assert!(output.status.success());
    let stdout = String::from_utf8(output.stdout).expect("utf8 stdout");
    assert!(stdout.contains("authority="));
    assert!(stdout.contains("readiness=blocked"));
}

#[test]
fn snapshot_json_subcommand_prints_valid_json() {
    let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .args(["snapshot", "--json"])
        .output()
        .expect("ran omx-runtime");

    assert!(output.status.success());
    let stdout = String::from_utf8(output.stdout).expect("utf8 stdout");
    let parsed: serde_json::Value = serde_json::from_str(&stdout).expect("valid JSON");
    assert_eq!(parsed["schema_version"], 1);
    assert!(parsed["authority"].is_object());
    assert!(parsed["backlog"].is_object());
    assert!(parsed["replay"].is_object());
    assert!(parsed["readiness"].is_object());
    assert_eq!(parsed["readiness"]["ready"], false);
}

#[test]
fn mux_contract_subcommand_reports_adapter_status() {
    let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .arg("mux-contract")
        .output()
        .expect("ran omx-runtime");

    assert!(output.status.success());
    let stdout = String::from_utf8(output.stdout).expect("utf8 stdout");
    assert!(stdout.contains("adapter-status=tmux adapter ready"));
    assert!(stdout.contains("resolve-target"));
    assert!(stdout.contains("submit-policy=enter(presses=2, delay_ms=100)"));
    assert!(stdout.contains("confirmation=Confirmed"));
}

#[test]
fn exec_subcommand_processes_json_command() {
    let cmd_json = r#"{"command":"CaptureSnapshot"}"#;
    let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .args(["exec", cmd_json])
        .output()
        .expect("ran omx-runtime");

    assert!(output.status.success());
    let stdout = String::from_utf8(output.stdout).expect("utf8 stdout");
    let parsed: serde_json::Value = serde_json::from_str(&stdout).expect("valid JSON");
    assert_eq!(parsed["event"], "SnapshotCaptured");
    assert_eq!(parsed["dispatch_records"], serde_json::json!([]));
}

#[test]
fn capture_snapshot_returns_event_authoritative_dispatch_records() {
    let dir = std::env::temp_dir().join(format!("omx-capture-records-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let state_arg = format!("--state-dir={}", dir.display());
    let run = |command: &str| {
        let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
            .args(["exec-scoped", command, &state_arg])
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        serde_json::from_slice::<serde_json::Value>(&output.stdout).unwrap()
    };
    run(
        r#"{"command":"QueueDispatch","request_id":"queued","target":"worker-1","metadata":{"team_name":"alpha"}}"#,
    );
    let stale = std::fs::read(dir.join("dispatch.json")).unwrap();
    run(r#"{"command":"MarkNotified","request_id":"queued","channel":"tmux"}"#);
    std::fs::write(dir.join("dispatch.json"), stale).unwrap();
    let response = run(r#"{"command":"CaptureSnapshot"}"#);
    let expected: serde_json::Value =
        serde_json::from_slice(&std::fs::read(dir.join("dispatch.json")).unwrap()).unwrap();
    assert_eq!(response["dispatch_records"], expected["records"]);
    assert_eq!(response["dispatch_records"][0]["status"], "notified");
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn capture_snapshot_repairs_projections_after_partial_publication() {
    let dir = std::env::temp_dir().join(format!("omx-capture-partial-{}", std::process::id()));
    let state_arg = format!("--state-dir={}", dir.display());
    let run = |command: &str| {
        let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
            .args(["exec-scoped", command, &state_arg])
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        serde_json::from_slice::<serde_json::Value>(&output.stdout).unwrap()
    };
    let read = |name: &str| std::fs::read(dir.join(name)).unwrap();
    let read_json = |name: &str| serde_json::from_slice::<serde_json::Value>(&read(name)).unwrap();

    run(
        r#"{"command":"CreateMailboxMessage","team_name":"beta","message_id":"shared-id","from_worker":"leader","to_worker":"worker-1","body":"other team"}"#,
    );
    let projections = ["dispatch.json", "mailbox.json", "backlog.json"];
    let stale = projections.map(read);
    run(
        r#"{"command":"QueueDispatch","request_id":"committed","target":"worker-1","metadata":{"team_name":"alpha"}}"#,
    );
    run(
        r#"{"command":"CreateMailboxMessage","team_name":"alpha","message_id":"shared-id","from_worker":"leader","to_worker":"worker-1","body":"committed message"}"#,
    );
    let committed = read("events.json");
    let ledger = read("dispatch-seen.json");
    // Snapshot, ledger and events publish before the following projections.
    for (name, bytes) in projections.into_iter().zip(stale) {
        std::fs::write(dir.join(name), bytes).unwrap();
    }

    let response = run(r#"{"command":"CaptureSnapshot"}"#);
    let records = response["dispatch_records"].as_array().unwrap();
    assert_eq!(response["event"], "SnapshotCaptured");
    assert_eq!(
        response["dispatch_records"],
        read_json("dispatch.json")["records"]
    );
    assert_eq!(records.len(), 1);
    assert_eq!(records[0]["request_id"], "committed");
    assert_eq!(records[0]["status"], "pending");
    assert_eq!(records[0]["metadata"]["team_name"], "alpha");
    assert_eq!(read_json("backlog.json")["pending"], 1);
    assert_eq!(read("events.json"), committed);
    assert_eq!(read("dispatch-seen.json"), ledger);

    let mailbox = read_json("mailbox.json");
    let records = mailbox["records"].as_array().unwrap();
    assert_eq!(records.len(), 2);
    assert_eq!(records[0]["team_name"], "beta");
    assert_eq!(records[0]["body"], "other team");
    assert_eq!(records[1]["team_name"], "alpha");
    assert_eq!(records[1]["body"], "committed message");

    let ack =
        run(r#"{"command":"MarkMailboxDelivered","team_name":"alpha","message_id":"shared-id"}"#);
    assert_eq!(
        ack,
        serde_json::json!({"event":"MailboxDelivered","team_name":"alpha","message_id":"shared-id"})
    );
    let mailbox = read_json("mailbox.json");
    assert!(mailbox["records"][0]["delivered_at"].is_null());
    assert!(mailbox["records"][1]["delivered_at"].is_string());
    let dispatch = run(r#"{"command":"MarkNotified","request_id":"committed","channel":"tmux"}"#);
    assert_eq!(dispatch["event"], "DispatchNotified");
    assert_eq!(
        read_json("dispatch.json")["records"][0]["status"],
        "notified"
    );

    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn exec_scoped_checks_and_persists_team_scope_in_the_mutating_process() {
    let dir = std::env::temp_dir().join("omx-runtime-test-exec-scoped");
    let _ = std::fs::remove_dir_all(&dir);
    let state_arg = format!("--state-dir={}", dir.display());
    let command = r#"{"command":"CreateMailboxMessage","team_name":"alpha","message_id":"scoped","from_worker":"leader-fixed","to_worker":"worker-1","body":"private"}"#;
    let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .args(["exec-scoped", command, &state_arg, "--compact"])
        .output()
        .expect("ran omx-runtime");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let event: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(event["team_name"], "alpha");
    let mailbox: serde_json::Value =
        serde_json::from_slice(&std::fs::read(dir.join("mailbox.json")).unwrap()).unwrap();
    assert_eq!(mailbox["records"][0]["team_name"], "alpha");
    let events: serde_json::Value =
        serde_json::from_slice(&std::fs::read(dir.join("events.json")).unwrap()).unwrap();
    assert_eq!(events[0]["team_name"], "alpha");
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn exec_acquire_authority_returns_event() {
    let cmd_json = r#"{"command":"AcquireAuthority","owner":"w1","lease_id":"l1","leased_until":"2026-03-19T02:00:00Z"}"#;
    let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .args(["exec", cmd_json])
        .output()
        .expect("ran omx-runtime");

    assert!(output.status.success());
    let stdout = String::from_utf8(output.stdout).expect("utf8 stdout");
    let parsed: serde_json::Value = serde_json::from_str(&stdout).expect("valid JSON");
    assert_eq!(parsed["event"], "AuthorityAcquired");
    assert_eq!(parsed["owner"], "w1");
}

#[test]
fn exec_invalid_json_fails() {
    let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .args(["exec", "not-json"])
        .output()
        .expect("ran omx-runtime");

    assert!(!output.status.success());
    let stderr = String::from_utf8(output.stderr).expect("utf8 stderr");
    assert!(stderr.contains("invalid JSON"));
}

#[test]
fn init_creates_state_directory() {
    let dir = std::env::temp_dir().join("omx-runtime-test-init");
    let _ = std::fs::remove_dir_all(&dir);

    let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .args(["init", dir.to_str().unwrap()])
        .output()
        .expect("ran omx-runtime");

    assert!(output.status.success());
    let stdout = String::from_utf8(output.stdout).expect("utf8 stdout");
    assert!(stdout.contains("initialized state directory"));

    // Verify files were created
    assert!(dir.join("snapshot.json").exists());
    assert!(dir.join("events.json").exists());

    // Verify snapshot.json is valid JSON
    let snapshot_contents = std::fs::read_to_string(dir.join("snapshot.json")).unwrap();
    let parsed: serde_json::Value =
        serde_json::from_str(&snapshot_contents).expect("valid snapshot JSON");
    assert_eq!(parsed["schema_version"], 1);
    assert_eq!(parsed["readiness"]["ready"], false);

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn exec_with_state_dir_persists() {
    let dir = std::env::temp_dir().join("omx-runtime-test-exec-persist");
    let _ = std::fs::remove_dir_all(&dir);

    let cmd_json = r#"{"command":"AcquireAuthority","owner":"w1","lease_id":"l1","leased_until":"2026-03-19T02:00:00Z"}"#;
    let state_arg = format!("--state-dir={}", dir.display());

    let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .args(["exec", cmd_json, &state_arg])
        .output()
        .expect("ran omx-runtime");

    assert!(output.status.success());

    // Verify snapshot was persisted with authority
    let snapshot_contents = std::fs::read_to_string(dir.join("snapshot.json")).unwrap();
    let parsed: serde_json::Value =
        serde_json::from_str(&snapshot_contents).expect("valid snapshot JSON");
    assert_eq!(parsed["authority"]["owner"], "w1");
    assert_eq!(parsed["readiness"]["ready"], true);

    // Verify events were persisted
    let events_contents = std::fs::read_to_string(dir.join("events.json")).unwrap();
    let events: serde_json::Value =
        serde_json::from_str(&events_contents).expect("valid events JSON");
    assert!(events.is_array());
    assert_eq!(events.as_array().unwrap().len(), 1);

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn exec_rejects_missing_seen_ledger_after_persisted_dispatch_history() {
    let dir = std::env::temp_dir().join("omx-runtime-test-exec-missing-seen-ledger");
    let _ = std::fs::remove_dir_all(&dir);
    let state_arg = format!("--state-dir={}", dir.display());
    let queued = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .args([
            "exec",
            r#"{"command":"QueueDispatch","request_id":"request-1","target":"worker"}"#,
            &state_arg,
        ])
        .output()
        .expect("queued dispatch");
    assert!(queued.status.success());
    std::fs::remove_file(dir.join("dispatch-seen.json")).expect("removed seen ledger");

    let reloaded = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .args(["exec", r#"{"command":"CaptureSnapshot"}"#, &state_arg])
        .output()
        .expect("reloaded persisted state");
    assert!(!reloaded.status.success());
    assert!(String::from_utf8_lossy(&reloaded.stderr).contains("missing dispatch seen ledger"));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn exec_ignores_dispatch_compat_without_authoritative_runtime_state() {
    let dir = std::env::temp_dir().join("omx-runtime-test-dispatch-compat-only");
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("dispatch.json"), "[]\n").unwrap();

    let cmd_json = r#"{"command":"CaptureSnapshot"}"#;
    let state_arg = format!("--state-dir={}", dir.display());
    let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .args(["exec", cmd_json, &state_arg])
        .output()
        .expect("ran omx-runtime");

    assert!(
        output.status.success(),
        "dispatch compatibility output must not poison fresh authoritative state: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(dir.join("events.json").exists());
    assert!(dir.join("snapshot.json").exists());

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn snapshot_from_state_dir_reads_persisted_state() {
    let dir = std::env::temp_dir().join("omx-runtime-test-snapshot-statedir");
    let _ = std::fs::remove_dir_all(&dir);

    // First: init and exec to create state
    Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .args(["init", dir.to_str().unwrap()])
        .output()
        .expect("init");

    let cmd_json = r#"{"command":"AcquireAuthority","owner":"w1","lease_id":"l1","leased_until":"2026-03-19T02:00:00Z"}"#;
    let state_arg = format!("--state-dir={}", dir.display());
    Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .args(["exec", cmd_json, &state_arg])
        .output()
        .expect("exec");

    // Then: snapshot --json with state-dir
    let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .args(["snapshot", "--json", &state_arg])
        .output()
        .expect("ran omx-runtime");

    assert!(output.status.success());
    let stdout = String::from_utf8(output.stdout).expect("utf8 stdout");
    let parsed: serde_json::Value = serde_json::from_str(&stdout).expect("valid JSON");
    assert_eq!(parsed["authority"]["owner"], "w1");
    assert_eq!(parsed["readiness"]["ready"], true);

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn exec_compact_immediately_persists_only_nonterminal_dispatch_records() {
    let dir = std::env::temp_dir().join("omx-runtime-test-exec-compact-dispatch");
    let _ = std::fs::remove_dir_all(&dir);
    let state_arg = format!("--state-dir={}", dir.display());
    let run_exec = |json: &str, compact: bool| {
        let mut command = Command::new(env!("CARGO_BIN_EXE_omx-runtime"));
        command.args(["exec", json, &state_arg]);
        if compact {
            command.arg("--compact");
        }
        let output = command.output().expect("ran omx-runtime");
        assert!(
            output.status.success(),
            "exec failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    };

    run_exec(
        r#"{"command":"QueueDispatch","request_id":"pending","target":"worker-pending"}"#,
        false,
    );
    run_exec(
        r#"{"command":"QueueDispatch","request_id":"notified","target":"worker-notified"}"#,
        false,
    );
    run_exec(
        r#"{"command":"MarkNotified","request_id":"notified","channel":"tmux"}"#,
        false,
    );
    run_exec(
        r#"{"command":"QueueDispatch","request_id":"delivered","target":"worker-delivered"}"#,
        false,
    );
    run_exec(
        r#"{"command":"MarkNotified","request_id":"delivered","channel":"tmux"}"#,
        false,
    );
    run_exec(
        r#"{"command":"MarkDelivered","request_id":"delivered"}"#,
        false,
    );
    run_exec(r#"{"command":"CaptureSnapshot"}"#, false);
    run_exec(
        r#"{"command":"QueueDispatch","request_id":"failed","target":"worker-failed"}"#,
        false,
    );
    run_exec(
        r#"{"command":"MarkFailed","request_id":"failed","reason":"target unavailable"}"#,
        true,
    );

    let duplicate = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .args([
            "exec",
            r#"{"command":"QueueDispatch","request_id":"failed","target":"replacement"}"#,
            &state_arg,
        ])
        .output()
        .expect("ran duplicate dispatch exec");
    assert!(!duplicate.status.success());
    assert!(String::from_utf8_lossy(&duplicate.stderr)
        .contains("duplicate dispatch request id: failed"));
    assert!(dir.join("dispatch-seen.json").exists());

    let dispatch: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(dir.join("dispatch.json")).expect("read immediate dispatch view"),
    )
    .expect("valid dispatch JSON");
    let records = dispatch["records"]
        .as_array()
        .expect("dispatch records array");
    assert_eq!(records.len(), 2);
    assert_eq!(records[0]["request_id"], "pending");
    assert_eq!(records[0]["status"], "pending");
    assert_eq!(records[1]["request_id"], "notified");
    assert_eq!(records[1]["status"], "notified");

    run_exec(r#"{"command":"CaptureSnapshot"}"#, false);
    let reloaded_dispatch: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(dir.join("dispatch.json"))
            .expect("read reload-persisted dispatch view"),
    )
    .expect("valid reload-persisted dispatch JSON");
    let reloaded_records = reloaded_dispatch["records"]
        .as_array()
        .expect("reload-persisted dispatch records array");
    assert_eq!(reloaded_records.len(), records.len());
    for (immediate, reloaded) in records.iter().zip(reloaded_records) {
        for field in ["request_id", "target", "status", "metadata", "reason"] {
            assert_eq!(reloaded[field], immediate[field], "semantic field {field}");
        }
    }

    let snapshot: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(dir.join("snapshot.json"))
            .expect("read reload-persisted snapshot"),
    )
    .expect("valid reload-persisted snapshot JSON");
    assert_eq!(snapshot["backlog"]["pending"], 1);
    assert_eq!(snapshot["backlog"]["notified"], 1);
    assert_eq!(snapshot["backlog"]["delivered"], 0);
    assert_eq!(snapshot["backlog"]["failed"], 0);

    let events: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(dir.join("events.json")).expect("read compacted events"),
    )
    .expect("valid events JSON");
    let events = events.as_array().expect("events array");
    assert!(!events
        .iter()
        .any(|event| event["event"] == "SnapshotCaptured"));
    assert!(events
        .iter()
        .all(|event| { event["request_id"] != "delivered" && event["request_id"] != "failed" }));

    let event_request_ids: Vec<&str> = events
        .iter()
        .filter_map(|event| event["request_id"].as_str())
        .collect();
    assert_eq!(event_request_ids, vec!["pending", "notified", "notified"]);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn concurrent_exec_queue_accepts_exactly_one_request_id() {
    let dir = std::env::temp_dir().join("omx-runtime-test-concurrent-dispatch-id");
    let _ = std::fs::remove_dir_all(&dir);
    let state_arg = format!("--state-dir={}", dir.display());
    let barrier = std::sync::Arc::new(std::sync::Barrier::new(3));
    let mut workers = Vec::new();
    for target in ["worker-a", "worker-b"] {
        let barrier = std::sync::Arc::clone(&barrier);
        let state_arg = state_arg.clone();
        workers.push(std::thread::spawn(move || {
            barrier.wait();
            Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
                .args([
                    "exec",
                    &format!(
                        r#"{{"command":"QueueDispatch","request_id":"concurrent","target":"{target}"}}"#
                    ),
                    &state_arg,
                ])
                .output()
                .expect("ran concurrent dispatch exec")
                .status
                .success()
        }));
    }
    barrier.wait();
    assert_eq!(
        workers
            .into_iter()
            .map(|worker| worker.join().unwrap())
            .filter(|accepted| *accepted)
            .count(),
        1
    );
    let dispatch: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(dir.join("dispatch.json")).expect("read dispatch view"),
    )
    .expect("valid dispatch JSON");
    assert_eq!(dispatch["records"].as_array().unwrap().len(), 1);
    assert_eq!(dispatch["records"][0]["request_id"], "concurrent");
    let _ = std::fs::remove_dir_all(&dir);
}

// ---------------------------------------------------------------------------
// fs-rename-no-replace integration tests
//
// These tests exercise the omx-runtime `fs-rename-no-replace` subcommand
// through the compiled binary. On Linux (both gnu and musl) this exercises
// the SYS_renameat2 syscall path with RENAME_NOREPLACE.
// ---------------------------------------------------------------------------

/// Helper: run `fs-rename-no-replace <from> <to>` and return (exit_ok, stdout, stderr).
#[cfg(target_os = "linux")]
fn run_rename_no_replace(from: &str, to: &str) -> (bool, String, String) {
    let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .args(["fs-rename-no-replace", from, to])
        .output()
        .expect("ran omx-runtime fs-rename-no-replace");
    (
        output.status.success(),
        String::from_utf8_lossy(&output.stdout).into_owned(),
        String::from_utf8_lossy(&output.stderr).into_owned(),
    )
}

#[cfg(target_os = "linux")]
mod fs_rename_no_replace_linux {
    use super::*;

    fn temp_dir() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "omx-rename-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn moves_regular_file_and_source_removed() {
        let dir = temp_dir();
        let src = dir.join("source.txt");
        let dst = dir.join("dest.txt");
        std::fs::write(&src, "hello").unwrap();

        let (ok, stdout, _stderr) =
            run_rename_no_replace(src.to_str().unwrap(), dst.to_str().unwrap());
        assert!(ok, "command should succeed: {stdout}");

        if stdout.contains(r#""outcome":"unsupported""#) {
            // Kernel/filesystem does not support RENAME_NOREPLACE; the
            // binary correctly classified it as unsupported. Source must
            // still exist (no move occurred).
            assert!(src.exists(), "source must be preserved when unsupported");
            let _ = std::fs::remove_dir_all(&dir);
            return;
        }

        assert!(stdout.contains(r#""outcome":"moved""#), "stdout: {stdout}");

        // Source must be gone; destination must contain the content.
        assert!(!src.exists(), "source must be removed after move");
        assert!(dst.exists(), "destination must exist after move");
        assert_eq!(std::fs::read_to_string(&dst).unwrap(), "hello");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn moves_directory_and_source_removed() {
        let dir = temp_dir();
        let src = dir.join("source_dir");
        let dst = dir.join("dest_dir");
        std::fs::create_dir(&src).unwrap();
        std::fs::write(src.join("inner.txt"), "inner").unwrap();

        let (ok, stdout, _stderr) =
            run_rename_no_replace(src.to_str().unwrap(), dst.to_str().unwrap());
        assert!(ok, "directory move should succeed: {stdout}");

        if stdout.contains(r#""outcome":"unsupported""#) {
            assert!(
                src.exists(),
                "source dir must be preserved when unsupported"
            );
            let _ = std::fs::remove_dir_all(&dir);
            return;
        }

        assert!(stdout.contains(r#""outcome":"moved""#), "stdout: {stdout}");

        assert!(!src.exists(), "source directory must be removed");
        assert!(dst.exists(), "destination directory must exist");
        assert!(dst.join("inner.txt").exists(), "inner file must survive");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn destination_collision_returns_not_moved_and_source_preserved() {
        let dir = temp_dir();
        let src = dir.join("source.txt");
        let dst = dir.join("dest.txt");
        std::fs::write(&src, "source-content").unwrap();
        std::fs::write(&dst, "dest-content").unwrap();

        let (ok, stdout, _stderr) =
            run_rename_no_replace(src.to_str().unwrap(), dst.to_str().unwrap());
        assert!(ok, "command should succeed: {stdout}");

        if stdout.contains(r#""outcome":"unsupported""#) {
            // On unsupported filesystems both files must be untouched.
            assert_eq!(std::fs::read_to_string(&src).unwrap(), "source-content");
            assert_eq!(std::fs::read_to_string(&dst).unwrap(), "dest-content");
            let _ = std::fs::remove_dir_all(&dir);
            return;
        }

        assert!(
            stdout.contains(r#""outcome":"not-moved""#),
            "stdout: {stdout}"
        );

        // Both files must be untouched.
        assert!(src.exists(), "source must still exist");
        assert!(dst.exists(), "destination must still exist");
        assert_eq!(std::fs::read_to_string(&src).unwrap(), "source-content");
        assert_eq!(std::fs::read_to_string(&dst).unwrap(), "dest-content");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn nonexistent_source_returns_error() {
        let dir = temp_dir();
        let src = dir.join("nope.txt");
        let dst = dir.join("dest.txt");

        let (ok, _stdout, stderr) =
            run_rename_no_replace(src.to_str().unwrap(), dst.to_str().unwrap());
        assert!(!ok, "command should fail for nonexistent source");
        assert!(
            stderr.contains("omx-runtime:") || stderr.contains("error"),
            "stderr should contain error: {stderr}"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn relative_path_rejected_with_error() {
        let (ok, _stdout, stderr) = run_rename_no_replace("relative.txt", "dest.txt");
        assert!(!ok, "relative paths should be rejected");
        assert!(
            stderr.contains("absolute") || stderr.contains("error"),
            "stderr should mention absolute: {stderr}"
        );
    }
}

#[cfg(any(target_os = "linux", target_os = "macos", target_os = "windows"))]
#[test]
fn process_identity_current_process_returns_identity() {
    let pid = std::process::id().to_string();
    let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .args(["process-identity", &pid])
        .output()
        .expect("ran omx-runtime process-identity");

    assert!(
        output.status.success(),
        "process-identity failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    let stdout = String::from_utf8(output.stdout).expect("utf8 stdout");
    let parsed: serde_json::Value = serde_json::from_str(&stdout).expect("valid JSON");

    let platform = parsed["platform"].as_str().expect("platform string");
    let expected_platform = if cfg!(target_os = "macos") {
        "darwin"
    } else if cfg!(target_os = "windows") {
        "win32"
    } else {
        "linux"
    };
    assert_eq!(platform, expected_platform);
    let birth = parsed["birth"].as_str().expect("birth string");
    assert!(!birth.is_empty(), "birth must not be empty");
    if cfg!(target_os = "macos") {
        let (seconds, microseconds) = birth
            .split_once('.')
            .expect("darwin birth must contain seconds.microseconds");
        assert!(
            !seconds.is_empty() && seconds.chars().all(|character| character.is_ascii_digit()),
            "darwin birth seconds must be decimal: {birth}"
        );
        assert!(
            !microseconds.is_empty()
                && microseconds
                    .chars()
                    .all(|character| character.is_ascii_digit()),
            "darwin birth microseconds must be decimal: {birth}"
        );
    } else {
        assert!(
            birth.chars().all(|character| character.is_ascii_digit()),
            "birth must be a decimal string: {birth}"
        );
    }
    if let Some(cmdline) = parsed.get("cmdline") {
        assert!(cmdline.is_string(), "cmdline must be a string when present");
    }
}

#[test]
fn process_identity_zero_pid_fails() {
    let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .args(["process-identity", "0"])
        .output()
        .expect("ran omx-runtime process-identity");

    assert_eq!(output.status.code(), Some(1));
    let stderr = String::from_utf8(output.stderr).expect("utf8 stderr");
    assert!(stderr.contains("process-identity pid must be > 0"));
}

#[test]
fn process_identity_non_numeric_pid_fails() {
    let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .args(["process-identity", "abc"])
        .output()
        .expect("ran omx-runtime process-identity");

    assert_eq!(output.status.code(), Some(1));
    let stderr = String::from_utf8(output.stderr).expect("utf8 stderr");
    assert!(stderr.contains("process-identity pid must be a positive integer"));
}

#[cfg(target_os = "linux")]
#[test]
fn process_identity_nonexistent_pid_reports_gone() {
    let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .args(["process-identity", "999999999"])
        .output()
        .expect("ran omx-runtime process-identity");

    assert_eq!(output.status.code(), Some(0));
    let stdout = String::from_utf8(output.stdout).expect("utf8 stdout");
    let parsed: serde_json::Value = serde_json::from_str(&stdout).expect("valid JSON");
    assert_eq!(parsed["outcome"], "gone");
}

#[test]
fn process_identity_missing_pid_fails() {
    let output = Command::new(env!("CARGO_BIN_EXE_omx-runtime"))
        .arg("process-identity")
        .output()
        .expect("ran omx-runtime process-identity");

    assert_eq!(output.status.code(), Some(1));
    let stderr = String::from_utf8(output.stderr).expect("utf8 stderr");
    assert!(stderr.contains("process-identity requires exactly <pid>"));
}
