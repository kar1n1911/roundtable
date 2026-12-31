use super::*;
use std::sync::{OnceLock, Weak, atomic::AtomicUsize};

#[tokio::test]
async fn observer_can_read_every_write_including_launch_and_explanation() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let reference = Arc::new(OnceLock::<Weak<ControlPlane>>::new());
    let calls = Arc::new(AtomicUsize::new(0));
    let observer = {
        let reference = reference.clone();
        let calls = calls.clone();
        Arc::new(move |_: &str| {
            let plane = reference.get().unwrap().upgrade().unwrap();
            let active = plane.active_id();
            let run = plane.snapshot(None).unwrap();
            if run.running {
                assert_eq!(active.as_ref(), Some(&run.run_id));
            }
            assert!(plane.edits.try_lock().is_some());
            let file = std::fs::File::options()
                .write(true)
                .open(plane.dir.join(".edits"))
                .unwrap();
            file.try_lock().unwrap();
            calls.fetch_add(1, SeqCst);
        })
    };
    let plane = Arc::new(
        ControlPlane::new(dir.path().into(), Arc::new(MockExecutor)).for_room("main", observer)?,
    );
    reference.set(Arc::downgrade(&plane)).unwrap();
    let run = plane.start(request(&["claude", "codex"]))?;
    assert_eq!(calls.load(SeqCst), 1);
    let completed = plane.wait(&run.run_id).await?;
    assert_eq!(calls.load(SeqCst), completed.events.len());
    let updated = plane
        .explain(&plane.settings, None, "charter", "goal", "为什么？")
        .await?;
    assert_eq!(updated.explanations.len(), 1);
    assert_eq!(calls.load(SeqCst), completed.events.len() + 1);
    Ok(())
}

#[tokio::test]
async fn header_cache_skips_unchanged_files_and_rechecks_orphans() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let plane = plane(dir.path(), MockExecutor);
    let id = plane.start(request(&["claude", "codex"]))?.run_id;
    let mut run = plane.wait(&id).await?;
    let path = plane.dir.join(format!("{id}.json"));
    let first = plane.runs()?;
    assert_eq!(first, plane.runs()?);
    assert_eq!(plane.snapshot(None)?, run);
    assert_eq!(plane.headers.lock().len(), 1);

    // Keep the key unchanged to prove repeated scans do not read this payload.
    let original = std::fs::read(&path)?;
    let modified = path.metadata()?.modified()?;
    std::fs::write(&path, vec![b' '; original.len()])?;
    std::fs::File::options()
        .write(true)
        .open(&path)?
        .set_modified(modified)?;
    assert_eq!(first, plane.runs()?);
    run.charter.spec.title.push_str(" updated");
    std::fs::write(&path, serde_json::to_vec(&run)?)?;
    assert_eq!(plane.runs()?[0].title, run.charter.spec.title);
    run.run_id = uuid::Uuid::new_v4().to_string();
    run.running = true;
    run.charter.status.started_at = "2001".into();
    let orphan = plane.dir.join(format!("{}.json", run.run_id));
    let lease = crate::lease::Lease::acquire(&plane.dir, &run.run_id)?;
    std::fs::write(&orphan, serde_json::to_vec(&run)?)?;
    assert_ne!(plane.runs()?[1].phase, "Failed");
    drop(lease);
    let rows = plane.runs()?;
    assert_eq!(rows[0].run_id, id);
    assert_eq!(rows[1].phase, "Failed");
    assert_eq!(rows, plane.runs()?);
    assert_eq!(plane.snapshot(None)?.run_id, id);
    Ok(())
}
