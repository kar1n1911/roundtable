//! Waiting convergence runs. The run file stays the public record; the checkpoint adds the terms.
use super::pause::{Pause, Streak};
use crate::{AppService, service::Inner};
use anyhow::{Context, Result, ensure};
use rt_control::{Hold, Parking, RoomBusy, Terms};
use rt_infra::storage::CheckpointId;
use rt_plan::checkpoint::Seat;
use rt_protocol::*;
use rt_providers::quota::account_key;
use serde::{Deserialize, Serialize};
use std::sync::Weak;

const RUN_FILE: &str = "run.json";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PausedRun {
    terms: Terms,
    waits: u32,
    first_wait_ms: i64,
}

/// Held by the control plane of a room, which the service itself owns.
pub(crate) struct Shelf {
    pub app: Weak<Inner>,
    pub room: String,
}
impl Shelf {
    fn app(&self) -> Result<AppService> {
        self.app.upgrade().map(AppService).context("服务已停止")
    }
}
impl Parking for Shelf {
    fn park(&self, run_id: &str, terms: &Terms, hold: &Hold) -> Result<String> {
        let app = self.app()?;
        let id = run_checkpoint(&self.room, run_id);
        // A resumed run keeps its checkpoint, which knows how often it waited already.
        let old: Option<PausedRun> = app.load_checkpoint(&id, RUN_FILE).ok();
        let (mut waits, mut first_wait_ms) = old.map_or((0, 0), |old| (old.waits, old.first_wait_ms));
        let seat = Seat {
            who: hold.who.clone(),
            provider: hold.runtime.clone(),
            runtime: hold.runtime.clone(),
            model: hold.model.clone(),
        };
        let pause = Pause {
            task_id: None,
            seats: vec![seat],
            stage: hold.stage.clone(),
            error: hold.error.clone(),
            kept: hold.kept.clone(),
        };
        let streak = Streak {
            waits: &mut waits,
            first_wait_ms: &mut first_wait_ms,
            progressed: hold.progressed,
        };
        let wait = app.wait_for((&self.room, WaitKind::Converge, run_id), &pause, streak)?;
        app.save_checkpoint(&id, RUN_FILE, &PausedRun { terms: terms.clone(), waits, first_wait_ms })?;
        app.state.save_wait(&wait)?;
        Ok(wait.id)
    }
    fn forget(&self) -> Result<()> {
        let app = self.app()?;
        app.remove_waits(&self.room, WaitKind::Converge)?;
        app.drop_checkpoints(&self.room, WaitKind::Converge, None);
        Ok(())
    }
}
fn run_checkpoint(room: &str, run_id: &str) -> CheckpointId {
    CheckpointId { kind: WaitKind::Converge, room: room.into(), target: run_id.into() }
}

impl AppService {
    pub(super) fn resume_run(&self, wait: &QuotaWait, manual: bool, now: i64) -> Result<()> {
        let id = CheckpointId::from(wait);
        let mut saved: PausedRun = self.load_checkpoint(&id, RUN_FILE)?;
        let settings = self.control_settings(&wait.room)?;
        let plane = self.control_plane(&wait.room)?;
        if manual {
            saved.waits = 0;
            self.save_checkpoint(&id, RUN_FILE, &saved)?;
            self.state.wake_quota(&wait.quota_key, now)?;
        }
        if let Err(error) = plane.resume(&settings, &wait.target, saved.terms) {
            return Err(if error.is::<RoomBusy>() { super::resume::Busy.into() } else { error });
        }
        // Does nothing if the run already waits again under a new id.
        self.state.remove_wait(&wait.room, &wait.id)?;
        Ok(())
    }

    /// Returns the new seat and its account. Runs without members can name a provider instead.
    pub(super) fn replace_in_run(&self, wait: &QuotaWait, who: &str) -> Result<(String, String)> {
        let id = CheckpointId::from(wait);
        let mut saved: PausedRun = self.load_checkpoint(&id, RUN_FILE)?;
        let settings = self.control_settings(&wait.room)?;
        let plane = self.control_plane(&wait.room)?;
        let seat = plane.named_seat(&settings, who)?;
        let port = settings.members.iter().find(|m| m.who == seat.meta.name).and_then(|m| m.port);
        let key = account_key(&seat.spec.runtime, &seat.spec.model, port);
        let resting = self.state.quota_cooldowns(chrono::Utc::now().timestamp_millis())?;
        ensure!(resting.iter().all(|account| account.key != key), "该成员的额度也不足");
        plane.replace_seat(&settings, &wait.target, (&wait.who, seat.clone()), &mut saved.terms)?;
        self.save_checkpoint(&id, RUN_FILE, &saved)?;
        Ok((seat.meta.name, key))
    }
}
