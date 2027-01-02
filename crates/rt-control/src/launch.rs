//! Runs an engine in the background while this process holds the room.
use crate::{
    ControlPlane, RoomSettings,
    controllers::{Ended, Engine},
    crd::*,
    lease::Lease,
    revision::Revision,
    store::Active,
    waiting::Terms,
};
use anyhow::{Result, ensure};
use rt_protocol::WorkspacePermission;
use std::sync::Arc;
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;

impl ControlPlane {
    pub(crate) fn launch(
        self: &Arc<Self>,
        mut run: RunSnapshot,
        settings: &RoomSettings,
        permission: WorkspacePermission,
        revision: Option<Revision>,
    ) -> Result<RunSnapshot> {
        ensure!(self.idle(), "已有运行中的任务");
        let lease = Lease::acquire(&self.dir, &run.run_id)?;
        self.end_waiting("已由新的运行替代")?;
        if let Some(change) = &revision {
            self.record(
                &mut run,
                "StageRevised",
                &change.kind,
                &change.id,
                &change.instruction,
            )?;
        } else {
            self.record(&mut run, "Started", "Charter", "goal", "开始独立提案")?;
        }
        let members = run.nodes.iter().map(|n| n.meta.name.clone()).filter(|name| {
            settings.members.iter().any(|m| m.who == *name)
        });
        let terms = Terms {
            auto_mode: settings.auto_mode,
            permission: if settings.auto_mode { WorkspacePermission::Read } else { permission },
            project: settings.project.clone(),
            members: members.collect(),
            revision,
        };
        self.spawn(run.clone(), settings, terms, lease);
        Ok(run)
    }

    pub(crate) fn spawn(
        self: &Arc<Self>,
        run: RunSnapshot,
        settings: &RoomSettings,
        terms: Terms,
        lease: Lease,
    ) {
        let cancel = CancellationToken::new();
        let (tx, done) = watch::channel(None);
        *self.active.lock() = Some(Active {
            id: run.run_id.clone(),
            cancel: cancel.clone(),
            done,
        });
        let ports = settings.members.iter().map(|m| (m.who.clone(), m.port));
        let mut engine = Engine {
            leases: Default::default(),
            terms,
            ports: ports.collect(),
            limits: Default::default(),
            progressed: false,
            run,
            plane: self.clone(),
            cancel,
        };
        tokio::spawn(async move {
            let result = tokio::select! {
                result = engine.drive() => result,
                _ = lease.cancelled() => {
                    engine.cancel.cancel();
                    Err(anyhow::anyhow!("用户取消"))
                }
            };
            let result = match result {
                Ok(Ended::Waiting) => engine.park().map(|()| true),
                other => other.map(|_| false),
            };
            let saved = match result {
                Ok(true) => Ok(()),
                other => {
                    let saved = engine.finish(other.err().map(|e| e.to_string()));
                    engine.plane.forget();
                    saved
                }
            };
            let error = saved.err().map(|e| e.to_string()).unwrap_or_default();
            drop(lease);
            tx.send_replace(Some(error));
        });
    }
}
