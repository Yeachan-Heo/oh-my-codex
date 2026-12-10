#![cfg(unix)]

use std::process::Command;

#[test]
fn capture_snapshot_reuses_unchanged_state_files() {
    use std::fs::{self, File};
    use std::os::unix::fs::MetadataExt;

    let dir = std::env::temp_dir().join(format!("omx-runtime-capture-{}", std::process::id()));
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
        r#"{"command":"QueueDispatch","request_id":"pending","target":"worker-1","metadata":{"team_name":"alpha"}}"#,
    );

    // Hold the original inodes open so a replacement cannot reuse their numbers.
    let unchanged = [
        "snapshot.json",
        "dispatch-seen.json",
        "events.json",
        "mailbox.json",
    ]
    .map(|name| {
        let path = dir.join(name);
        (File::open(&path).unwrap(), fs::read(&path).unwrap(), path)
    });
    let response = run(r#"{"command":"CaptureSnapshot"}"#);
    let projected: serde_json::Value =
        serde_json::from_slice(&fs::read(dir.join("dispatch.json")).unwrap()).unwrap();
    assert_eq!(response["event"], "SnapshotCaptured");
    assert_eq!(response["dispatch_records"], projected["records"]);
    let records = response["dispatch_records"].as_array().unwrap();
    assert_eq!(records.len(), 1);
    assert_eq!(records[0]["request_id"], "pending");
    assert_eq!(records[0]["status"], "pending");
    assert_eq!(records[0]["metadata"]["team_name"], "alpha");
    for (original, bytes, path) in unchanged {
        assert_eq!(fs::read(&path).unwrap(), bytes, "{}", path.display());
        assert_eq!(
            fs::metadata(&path).unwrap().ino(),
            original.metadata().unwrap().ino(),
            "replaced {}",
            path.display()
        );
    }

    fs::remove_dir_all(dir).unwrap();
}

#[cfg(target_os = "linux")]
#[test]
fn interrupted_event_write_preserves_previous_history() {
    let dir = std::env::temp_dir().join(format!("omx-runtime-short-write-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let runtime = env!("CARGO_BIN_EXE_omx-runtime");
    let state_arg = format!("--state-dir={}", dir.display());
    let queued = Command::new(runtime)
        .args([
            "exec-scoped",
            r#"{"command":"QueueDispatch","request_id":"previous","target":"worker-1"}"#,
            &state_arg,
        ])
        .output()
        .unwrap();
    assert!(queued.status.success(), "{:?}", queued.stderr);
    let events_path = dir.join("events.json");
    let previous = std::fs::read(&events_path).unwrap();

    let command = serde_json::json!({
        "command": "QueueDispatch",
        "request_id": "interrupted",
        "target": "worker-2",
        "metadata": { "payload": "x".repeat(16 * 1024) }
    })
    .to_string();
    // Cross the file size limit mid-write and let the runtime report EFBIG.
    let failed = Command::new("sh")
        .env("LC_ALL", "C")
        // The limit also applies to coverage output from this subprocess.
        .env("LLVM_PROFILE_FILE", "/dev/null")
        .args([
            "-c",
            "ulimit -f 8 && trap '' XFSZ && exec \"$@\"",
            "short-write",
            runtime,
            "exec-scoped",
            &command,
            &state_arg,
        ])
        .output()
        .unwrap();
    assert_eq!(failed.status.code(), Some(1));
    let stderr = String::from_utf8_lossy(&failed.stderr);
    assert!(
        stderr.contains("persist failed") && stderr.contains("File too large"),
        "{stderr}"
    );
    assert!(
        std::fs::read(&events_path).unwrap() == previous,
        "previous event bytes changed"
    );

    let reloaded = Command::new(runtime)
        .args([
            "exec-scoped",
            r#"{"command":"CaptureSnapshot"}"#,
            &state_arg,
        ])
        .output()
        .unwrap();
    assert!(reloaded.status.success(), "{:?}", reloaded.stderr);
    let snapshot: serde_json::Value = serde_json::from_slice(&reloaded.stdout).unwrap();
    let records = snapshot["dispatch_records"].as_array().unwrap();
    assert_eq!(records.len(), 1);
    assert_eq!(records[0]["request_id"], "previous");
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn replacing_state_preserves_existing_unix_modes() {
    use std::os::unix::fs::PermissionsExt;

    let dir = std::env::temp_dir().join(format!("omx-runtime-unix-modes-{}", std::process::id()));
    let runtime = env!("CARGO_BIN_EXE_omx-runtime");
    let initialized = Command::new(runtime)
        .arg("init")
        .arg(&dir)
        .output()
        .unwrap();
    assert!(initialized.status.success(), "{:?}", initialized.stderr);

    let expected = [
        ("events.json", 0o600),
        ("mailbox.json", 0o600),
        ("dispatch.json", 0o660),
    ];
    for (name, mode) in expected {
        std::fs::set_permissions(dir.join(name), std::fs::Permissions::from_mode(mode)).unwrap();
    }

    let reloaded = Command::new("sh")
        .args([
            "-c",
            "umask 022 && exec \"$@\"",
            "state-modes",
            runtime,
            "exec-scoped",
            r#"{"command":"QueueDispatch","request_id":"preserve-modes","target":"worker-1"}"#,
            &format!("--state-dir={}", dir.display()),
        ])
        .output()
        .unwrap();
    assert!(reloaded.status.success(), "{:?}", reloaded.stderr);
    for (name, mode) in expected {
        let permissions = std::fs::metadata(dir.join(name)).unwrap().permissions();
        assert_eq!(permissions.mode() & 0o777, mode, "{name}");
    }
    std::fs::remove_dir_all(dir).unwrap();
}
