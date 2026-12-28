use serde_json::{Value, json};
use std::io::Write;
use std::process::{Command, Stdio};

#[test]
fn status_and_mcp_share_the_desktop_executable() {
    let dir = tempfile::tempdir().unwrap();
    let desktop = |mode: &str| {
        let mut command = Command::new(env!("CARGO_BIN_EXE_roundtable-desktop"));
        command.arg(mode).arg("--data-dir").arg(dir.path());
        command
    };
    let summary = desktop("status").output().unwrap();
    assert!(summary.status.success());
    assert!(
        String::from_utf8(summary.stdout)
            .unwrap()
            .contains("待批准")
    );
    assert!(dir.path().join("scheduler.db").exists());

    let mut child = desktop("mcp")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let request = json!({"jsonrpc":"2.0","id":1,"method":"tools/list"});
    writeln!(child.stdin.take().unwrap(), "{request}").unwrap();
    let reply = child.wait_with_output().unwrap();
    assert!(reply.status.success());
    let message: Value = serde_json::from_slice(&reply.stdout).unwrap();
    assert_eq!(message["result"]["tools"].as_array().unwrap().len(), 11);
}
