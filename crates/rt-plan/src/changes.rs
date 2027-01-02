//! Finds what a member changed in its copy. New files that the project ignores are build products.
use crate::{
    failure::{Failure, Kind},
    sandbox::{Snapshot, compare, digest_file, relative},
    schema::safe_path,
};
use rt_infra::{Result, ensure, git::GitRepo};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

/// `git` is the clean delivery worktree. Its rules count, not a `.gitignore` the member may have
/// written. Any change outside `allowed` is an error.
pub async fn changed(
    git: &GitRepo,
    root: &Path,
    before: &Snapshot,
    allowed: &[String],
) -> Result<Vec<String>> {
    ensure!(!root.is_symlink(), "禁止替换隔离目录");
    let known: HashSet<&str> = before.keys().chain(allowed).flat_map(|path| with_parents(path)).collect();
    let mut after = Snapshot::new();
    let mut level = vec![root.to_owned()];
    while !level.is_empty() {
        let mut entries = vec![];
        for dir in level.drain(..) {
            for entry in dir.read_dir()? {
                let entry = entry?;
                let path = entry.path();
                // A link to a folder is no folder here.
                entries.push((relative(root, &path)?, path, entry.file_type()?.is_dir()));
            }
        }
        let query = |(name, _, is_dir): &(String, PathBuf, bool)| {
            if *is_dir { format!("{name}/") } else { name.clone() }
        };
        let fresh: Vec<_> =
            entries.iter().filter(|(name, ..)| !known.contains(name.as_str())).map(query).collect();
        // A failing git says nothing about the member.
        let ignored = git.ignored(&fresh).await.map_err(|e| Failure(Kind::Environment, e.to_string()))?;
        // Ignored first: links such as those in `node_modules/.bin` are refused anywhere else.
        entries.retain(|entry| !ignored.contains(&query(entry)));
        let mut files = vec![];
        for (name, path, is_dir) in entries {
            safe_path(root, &name)?;
            if is_dir { level.push(path) } else { files.push((name, path)) }
        }
        let digests = tokio::task::spawn_blocking(move || {
            files.into_iter().map(|(name, path)| Ok((name, digest_file(&path)?))).collect::<Result<Vec<_>>>()
        });
        after.extend(digests.await??);
    }
    compare(before, &after, allowed)
}

fn with_parents(path: &str) -> impl Iterator<Item = &str> {
    path.match_indices('/').map(|(end, _)| &path[..end]).chain([path])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sandbox::Sandbox;
    use std::fs;

    struct Setup {
        _dir: tempfile::TempDir,
        git: GitRepo,
        copy: Sandbox,
    }
    async fn setup() -> Result<Setup> {
        let dir = tempfile::tempdir()?;
        let root = dir.path().join("repo");
        fs::create_dir_all(root.join("src"))?;
        fs::write(root.join("src/main.cs"), "main")?;
        fs::write(root.join(".gitignore"), "obj/\nnode_modules\ntarget/\ndist/*\n!dist/keep\n")?;
        let git = GitRepo::new(&root);
        git.command(&["init", "-b", "main"]).await?;
        git.command(&["add", "-A"]).await?;
        let copy = Sandbox::export(&root, &["src/main.cs".into(), ".gitignore".into()])?;
        Ok(Setup { _dir: dir, git, copy })
    }
    async fn result(s: &Setup) -> Result<Vec<String>> {
        changed(&s.git, &s.copy.root, &s.copy.before, &["src/new/a.cs".into(), "obj/wanted".into()]).await
    }
    fn write(s: &Setup, path: &str) -> Result<()> {
        let path = s.copy.root.join(path);
        fs::create_dir_all(path.parent().unwrap())?;
        Ok(fs::write(path, "x")?)
    }

    #[tokio::test]
    async fn build_products_are_skipped_with_their_links() -> Result<()> {
        let s = setup().await?;
        assert!(result(&s).await?.is_empty());
        for path in ["src/obj/a.dll", "target/debug/app", "dist/app.js", "node_modules/tool/index.js"] {
            write(&s, path)?;
        }
        #[cfg(unix)]
        {
            fs::create_dir(s.copy.root.join("node_modules/.bin"))?;
            std::os::unix::fs::symlink("../tool/index.js", s.copy.root.join("node_modules/.bin/tool"))?;
            fs::hard_link(s.copy.root.join("target/debug/app"), s.copy.root.join("target/app"))?;
        }
        assert!(result(&s).await?.is_empty());
        // A file the task may write counts, even where the project ignores its neighbours.
        write(&s, "obj/wanted")?;
        write(&s, "obj/other")?;
        write(&s, "src/new/a.cs")?;
        assert_eq!(result(&s).await?, ["obj/wanted", "src/new/a.cs"]);
        Ok(())
    }

    #[tokio::test]
    async fn everything_else_is_refused() -> Result<()> {
        for path in ["src/main.cs", "other.cs", "src/new/b.cs", "dist/keep", ".gitignore", ".env"] {
            let s = setup().await?;
            write(&s, path)?;
            assert!(result(&s).await.is_err(), "{path}");
        }
        let s = setup().await?;
        fs::remove_file(s.copy.root.join("src/main.cs"))?;
        assert!(result(&s).await.unwrap_err().to_string().contains("越界修改 src/main.cs"));
        // Own rules do not hide anything.
        let s = setup().await?;
        fs::write(s.copy.root.join("src/.gitignore"), "*")?;
        write(&s, "src/hidden")?;
        assert!(result(&s).await.is_err());
        #[cfg(unix)]
        {
            let s = setup().await?;
            std::os::unix::fs::symlink("main.cs", s.copy.root.join("src/link"))?;
            assert!(result(&s).await.is_err());
        }
        Ok(())
    }

    #[tokio::test]
    async fn exit_codes_of_git_are_told_apart() -> Result<()> {
        let s = setup().await?;
        let ask = |paths: &[&str]| paths.iter().map(|path| path.to_string()).collect::<Vec<_>>();
        assert!(s.git.ignored(&[]).await?.is_empty());
        assert!(s.git.ignored(&ask(&["src/a", ":(top)x", "dist/", "dist/keep"])).await?.is_empty());
        let found = s.git.ignored(&ask(&["obj/", "src/a", "dist/a"])).await?;
        assert_eq!(found, HashSet::from(["obj/".into(), "dist/a".into()]));
        assert!(s.git.ignored(&ask(&["../outside"])).await.is_err());
        let plain = tempfile::tempdir()?;
        let error = changed(&GitRepo::new(plain.path()), &s.copy.root, &Snapshot::new(), &[]).await;
        assert_eq!(Kind::of(&error.unwrap_err()), Kind::Environment);
        Ok(())
    }
}
