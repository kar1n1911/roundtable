use super::*;
use crate::Result;
use rt_protocol::*;
use std::{
    sync::{Arc, Barrier},
    time::{Duration, SystemTime},
};

const MINUTE: i64 = 60_000;
const KEY: &str = "codex/*";

fn limit(reset_at_ms: Option<i64>) -> QuotaOutcome {
    QuotaOutcome::Exhausted(QuotaLimit {
        reset_at_ms,
        ..Default::default()
    })
}
fn probe(repo: &StateRepo, now: i64) -> String {
    match repo.admit_quota(KEY, false, now).unwrap() {
        QuotaAdmission::Probe(id) => id,
        other => panic!("{other:?}"),
    }
}
fn sleep(repo: &StateRepo) -> i64 {
    repo.quota_cooldowns(0).unwrap()[0].sleep_until_ms
}
fn blocked(repo: &StateRepo, now: i64) -> bool {
    matches!(
        repo.admit_quota(KEY, false, now).unwrap(),
        QuotaAdmission::Blocked(_)
    )
}

#[test]
fn cooldown_opens_for_one_probe() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let repo = StateRepo::open(dir.path())?;
    let other = StateRepo::open(dir.path())?;
    assert_eq!(repo.admit_quota(KEY, false, 0)?, QuotaAdmission::Open);
    repo.settle_quota(KEY, None, limit(Some(1000)), 0)?;
    // Calls that started earlier report other times. The latest wins.
    repo.settle_quota(KEY, None, limit(Some(5000)), 1)?;
    repo.settle_quota(KEY, None, limit(Some(3000)), 2)?;
    repo.settle_quota(KEY, None, QuotaOutcome::Succeeded, 3)?;
    assert_eq!(sleep(&other), 5000);
    assert!(blocked(&other, 4999));
    assert_eq!(other.admit_quota("claude/*", false, 0)?, QuotaAdmission::Open);

    let first = probe(&other, 5000);
    assert!(blocked(&repo, 5001));
    other.settle_quota(KEY, Some(&first), QuotaOutcome::Inconclusive, 5002)?;
    let second = probe(&repo, 5003);
    // The owner of the second probe crashed. Its late answer no longer counts.
    let expired = 5003 + 15 * MINUTE;
    assert!(blocked(&other, expired - 1));
    let third = probe(&other, expired);
    repo.settle_quota(KEY, Some(&second), QuotaOutcome::Succeeded, expired)?;
    assert!(blocked(&repo, expired));
    other.settle_quota(KEY, Some(&third), QuotaOutcome::Succeeded, expired)?;
    assert_eq!(repo.admit_quota(KEY, false, expired)?, QuotaAdmission::Open);
    Ok(())
}

#[test]
fn only_one_of_many_processes_probes() -> Result<()> {
    let dir = tempfile::tempdir()?;
    StateRepo::open(dir.path())?.settle_quota(KEY, None, limit(Some(10)), 0)?;
    let barrier = Arc::new(Barrier::new(8));
    let threads: Vec<_> = (0..8)
        .map(|_| {
            let repo = StateRepo::open(dir.path()).unwrap();
            let barrier = barrier.clone();
            std::thread::spawn(move || {
                barrier.wait();
                matches!(
                    repo.admit_quota(KEY, false, 20).unwrap(),
                    QuotaAdmission::Probe(_)
                )
            })
        })
        .collect();
    let probes = threads.into_iter().map(|t| t.join().unwrap());
    assert_eq!(probes.filter(|claimed| *claimed).count(), 1);
    Ok(())
}

#[test]
fn unknown_reset_backs_off_and_billing_has_no_reset() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let repo = StateRepo::open(dir.path())?;
    repo.settle_quota(KEY, None, limit(None), 0)?;
    repo.settle_quota(KEY, None, limit(None), 1)?;
    assert_eq!(sleep(&repo), 15 * MINUTE);
    let mut now = 15 * MINUTE;
    for minutes in [30, 60, 60] {
        let id = probe(&repo, now);
        repo.settle_quota(KEY, Some(&id), limit(None), now)?;
        now += minutes * MINUTE;
        assert_eq!(sleep(&repo), now);
    }
    // The user may try at any time.
    assert!(matches!(
        repo.admit_quota(KEY, true, now - 1)?,
        QuotaAdmission::Probe(_)
    ));
    repo.wake_quota(KEY, now - 5)?;
    assert!(repo.quota_cooldowns(now - 5)?.is_empty());
    repo.settle_quota(KEY, None, limit(None), now)?;
    assert_eq!(sleep(&repo), now + 60 * MINUTE);
    repo.clear_quota("code")?;
    assert_eq!(repo.quota_cooldowns(0)?.len(), 1);
    repo.clear_quota("codex")?;
    assert!(repo.quota_cooldowns(0)?.is_empty());

    let billing = QuotaLimit {
        billing: true,
        reset_at_ms: Some(99),
        ..Default::default()
    };
    repo.settle_quota(KEY, None, QuotaOutcome::Exhausted(billing), 0)?;
    let item = &repo.quota_cooldowns(0)?[0];
    assert!(item.limit.billing && item.limit.reset_at_ms.is_none());
    assert_eq!(item.provider, "codex");
    Ok(())
}

fn wait(room: &str, kind: WaitKind, target: &str) -> QuotaWait {
    serde_json::from_value(serde_json::json!({
        "id":format!("{room}-{target}"),"room":room,"kind":kind,"target":target,
        "quotaKey":KEY,"resumeAtMs":100
    }))
    .unwrap()
}

#[test]
fn waits_are_claimed_once() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let repo = StateRepo::open(dir.path())?;
    let other = StateRepo::open(dir.path())?;
    repo.save_wait(&wait("main", WaitKind::Plan, "3"))?;
    repo.save_wait(&wait("main", WaitKind::Study, "r"))?;
    repo.save_wait(&wait("main2", WaitKind::Plan, "1"))?;
    assert!(repo.save_wait(&wait("../x", WaitKind::Plan, "1")).is_err());
    assert_eq!(repo.quota_waits(Some("main"))?.len(), 2);
    assert_eq!(repo.quota_waits(None)?.len(), 3);
    // Waits alone do not make a room appear.
    assert!(repo.rooms()?.is_empty());

    let claim = |repo: &StateRepo, manual, now| repo.claim_wait("main", "main-3", manual, now, 50);
    assert!(claim(&repo, false, 99)?.is_none());
    assert_eq!(claim(&repo, false, 100)?.unwrap().state, WaitState::Resuming);
    assert!(claim(&other, true, 120)?.is_none());
    assert_eq!(other.recover_waits(120, |_| false)?, 0);
    assert_eq!(other.recover_waits(150, |room| room == "main")?, 0);
    assert_eq!(other.recover_waits(150, |_| false)?, 1);

    assert!(repo.auto_resume_quota()?);
    other.set_auto_resume_quota(false)?;
    assert!(!repo.auto_resume_quota()?);
    assert!(claim(&repo, false, 200)?.is_none());
    repo.set_auto_resume_quota(true)?;
    assert!(repo.update_wait("main", "main-3", |w| w.state = WaitState::NeedsUser)?);
    assert!(claim(&repo, false, 200)?.is_none());
    assert!(claim(&repo, true, 200)?.is_some());
    assert!(!repo.remove_wait("main", "old")?);
    assert!(repo.remove_wait("main", "main-3")?);
    assert!(claim(&repo, true, 900)?.is_none());
    // The setting is not mistaken for an account.
    assert!(repo.quota_cooldowns(0)?.is_empty());
    Ok(())
}

#[test]
fn checkpoints_are_private_bounded_and_swept() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let store = Checkpoints::open(dir.path())?.with_limit(10);
    let kept = wait("main", WaitKind::Plan, "3");
    let id = CheckpointId::from(&kept);
    let orphan = CheckpointId {
        target: "2".into(),
        ..id.clone()
    };
    assert_eq!(store.load(&id, "task/files/a.rs")?, None);
    store.save(&id, "task/files/a.rs", b"12345678")?;
    store.save(&id, "task/files/a.rs", b"1234567890")?;
    assert!(store.save(&id, "state.json", b"x").is_err());
    store.save(&orphan, "state.json", b"x")?;
    assert_eq!(store.load(&id, "task/files/a.rs")?.unwrap(), b"1234567890");
    for bad in ["../x", "/x", "a//b", "a/./b", "a\\b", "C:x", ""] {
        assert!(store.save(&id, bad, b"").is_err(), "{bad}");
    }
    let outside = CheckpointId {
        target: "..".into(),
        ..id.clone()
    };
    assert!(store.save(&outside, "x", b"").is_err());
    assert!(store.remove(&outside).is_err());
    let root = dir.path().join("checkpoints");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = |path: &str| root.join(path).metadata().unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(""), 0o700);
        assert_eq!(mode("plan/main/3/task/files"), 0o700);
        assert_eq!(mode("plan/main/3/task/files/a.rs"), 0o600);
        std::os::unix::fs::symlink(dir.path(), root.join("plan/main/9"))?;
        let link = CheckpointId {
            target: "9".into(),
            ..id.clone()
        };
        assert!(store.save(&link, "x", b"").is_err());
    }
    let waits = [kept];
    let day = Duration::from_secs(24 * 3600);
    assert_eq!(store.sweep(&waits, SystemTime::now() + day * 6)?, 0);
    assert_eq!(store.sweep(&waits, SystemTime::now() + day * 8)?, 1);
    assert!(store.load(&id, "task/files/a.rs")?.is_some());
    assert_eq!(store.load(&orphan, "state.json")?, None);
    store.save(&id, "b/x", b"")?;
    store.remove_part(&id, "task")?;
    assert_eq!(store.load(&id, "task/files/a.rs")?, None);
    assert!(store.load(&id, "b/x")?.is_some());
    store.save(&orphan, "x", b"")?;
    store.clear(WaitKind::Plan, "main", Some("3"))?;
    assert!(store.load(&id, "b/x")?.is_some() && store.load(&orphan, "x")?.is_none());
    store.remove(&id)?;
    assert_eq!(store.load(&id, "b/x")?, None);
    Ok(())
}

#[test]
fn plan_and_wait_change_together() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let repo = StateRepo::open(dir.path())?;
    let lease = repo.plan_lease("main")?;
    let plan = wait("main", WaitKind::Plan, "3");
    repo.save_wait(&wait("main", WaitKind::Draft, "4"))?;
    assert!(repo.commit_plan("main", Some(lease.revision + 1), &1, Some(&plan), &[]).is_err());
    assert_eq!(repo.quota_waits(Some("main"))?.len(), 1);
    repo.commit_plan("main", Some(lease.revision), &2, Some(&plan), &[WaitKind::Draft])?;
    assert_eq!(repo.quota_waits(Some("main"))?, [plan]);
    assert_eq!(repo.load_plan_state::<u32>("main")?, Some(2));
    Ok(())
}
