use super::*;
pub fn build(request: &Request, call: &mut Invocation) {
    let permission = if request.permission == WorkspacePermission::Read { "plan" } else { "acceptEdits" };
    call.args = ["-p", "--strict-mcp-config", "--permission-mode", permission, "--output-format", "text"]
        .map(String::from)
        .to_vec();
    if request.permission == WorkspacePermission::Read {
        call.args.extend(["--tools".into(), "Read,Glob,Grep".into()]);
    }
    match &request.session {
        SessionMode::Ephemeral => call.args.push("--no-session-persistence".into()),
        SessionMode::Persistent { session_id, resume } => {
            call.args.extend([if *resume { "--resume" } else { "--session-id" }.into(), session_id.clone()])
        }
    }
    if request.blind {
        call.stdin.push_str("\n只在 <roundtable-final> 和 </roundtable-final> 内输出完整终稿。");
    }
    options(request, &mut call.args, false);
}
