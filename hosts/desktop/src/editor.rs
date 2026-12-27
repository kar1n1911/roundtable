//! Opens a project or one of its files in an editor installed on this machine.

use serde::Deserialize;
use std::env;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// Closed list, so the page can never name an arbitrary program.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExternalEditor {
    Cursor,
    VsCode,
    Orca,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenFileRequest {
    pub editor: ExternalEditor,
    pub project_path: PathBuf,
    pub file_path: Option<PathBuf>,
}

impl ExternalEditor {
    fn command_name(self) -> &'static str {
        match self {
            Self::Cursor => "cursor",
            Self::VsCode => "code",
            Self::Orca => "orca",
        }
    }

    /// Apps started from Finder get a minimal PATH, so the bundled launchers are tried as well.
    fn bundled_directory(self) -> &'static str {
        match self {
            Self::Cursor => "/Applications/Cursor.app/Contents/Resources/app/bin",
            Self::VsCode => "/Applications/Visual Studio Code.app/Contents/Resources/app/bin",
            Self::Orca => "/Applications/Orca.app/Contents/Resources/bin",
        }
    }

    fn arguments(self, project: &Path, file: Option<&Path>) -> Vec<String> {
        let text = |path: &Path| path.to_string_lossy().into_owned();
        match (self, file) {
            (Self::Orca, Some(file)) => {
                vec!["file".into(), "open".into(), text(file), "--focus".into()]
            }
            (Self::Orca, None) => vec!["open".into()],
            (_, Some(file)) => vec![text(project), "--goto".into(), text(file)],
            (_, None) => vec![text(project)],
        }
    }
}

fn find_program(editor: ExternalEditor) -> Option<PathBuf> {
    let name = editor.command_name();
    let file_names = if cfg!(windows) {
        vec![format!("{name}.exe"), format!("{name}.cmd")]
    } else {
        vec![name.to_owned()]
    };
    let search_path = env::var_os("PATH").unwrap_or_default();
    let known_directories = [
        "/opt/homebrew/bin",
        "/usr/local/bin",
        editor.bundled_directory(),
    ];
    env::split_paths(&search_path)
        .chain(known_directories.map(PathBuf::from))
        .flat_map(|directory| file_names.iter().map(move |file| directory.join(file)))
        .find(|candidate| candidate.is_file())
}

/// Resolves the file inside the project. A file that exists only on the delivered branch is
/// not in the working tree yet; the project itself is opened then.
fn resolve_file(project: &Path, relative: &Path) -> Result<Option<PathBuf>, String> {
    let Ok(file) = project.join(relative).canonicalize() else {
        return Ok(None);
    };
    if !file.starts_with(project) {
        return Err("文件不在项目目录中".to_owned());
    }
    Ok(Some(file))
}

pub fn open(request: &OpenFileRequest) -> Result<(), String> {
    let project = request
        .project_path
        .canonicalize()
        .map_err(|_| "项目目录不存在".to_owned())?;
    let file = match &request.file_path {
        Some(relative) => resolve_file(&project, relative)?,
        None => None,
    };
    let name = request.editor.command_name();
    let program =
        find_program(request.editor).ok_or_else(|| format!("没有找到 {name} 命令，请先安装"))?;
    let mut child = Command::new(program)
        .args(request.editor.arguments(&project, file.as_deref()))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("未能启动 {name}：{error}"))?;
    // Collects the launcher's exit status, so it does not linger as a zombie process.
    std::thread::spawn(move || child.wait());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn refuses_files_outside_the_project() {
        let root = tempfile::tempdir().expect("temporary directory");
        let project = root.path().canonicalize().expect("path").join("project");
        fs::create_dir(&project).expect("project");
        fs::write(project.join("inside.txt"), "").expect("file");
        fs::write(project.with_file_name("outside.txt"), "").expect("file");

        let inside = resolve_file(&project, Path::new("inside.txt"));
        assert_eq!(inside, Ok(Some(project.join("inside.txt"))));
        assert_eq!(resolve_file(&project, Path::new("missing.txt")), Ok(None));
        assert!(resolve_file(&project, Path::new("../outside.txt")).is_err());
    }

    #[test]
    fn builds_arguments_for_each_editor() {
        let (project, file) = (Path::new("/work"), Path::new("/work/src/main.rs"));
        assert_eq!(
            ExternalEditor::VsCode.arguments(project, Some(file)),
            ["/work", "--goto", "/work/src/main.rs"]
        );
        assert_eq!(
            ExternalEditor::Orca.arguments(project, Some(file)),
            ["file", "open", "/work/src/main.rs", "--focus"]
        );
    }
}
