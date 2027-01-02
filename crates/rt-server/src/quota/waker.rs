//! Resumes due work while this process holds the daemon lease. Wall-clock times survive sleep.
use super::policy;
use crate::AppService;
use anyhow::Result;
use rt_protocol::*;
use std::time::Duration;
use tokio::{task::JoinHandle, time::MissedTickBehavior};

const INTERVAL: Duration = Duration::from_secs(15);

/// Stops with its owner. Work that already resumed goes on under its own lease.
pub(crate) struct Waker(JoinHandle<()>);
impl Waker {
    pub fn start(app: AppService) -> Self {
        Self(tokio::spawn(async move {
            let mut clock = tokio::time::interval(INTERVAL);
            clock.set_missed_tick_behavior(MissedTickBehavior::Delay);
            loop {
                clock.tick().await;
                if let Err(error) = app.wake_due(chrono::Utc::now().timestamp_millis()).await {
                    eprintln!("检查等待额度的工作失败: {error:#}");
                }
            }
        }))
    }
}
impl Drop for Waker {
    fn drop(&mut self) {
        self.0.abort();
    }
}

impl AppService {
    /// Returns how many pieces of work went on.
    pub(crate) async fn wake_due(&self, now: i64) -> Result<usize> {
        self.state.recover_waits(now, |room| self.room_busy(room))?;
        if !self.state.auto_resume_quota()? {
            return Ok(0);
        }
        let mut started = 0;
        for wait in self.state.quota_waits(None)? {
            let due = wait.state == WaitState::Waiting && wait.resume_at_ms.is_some_and(|at| at <= now);
            if !due || self.wait_busy(&wait)? || self.postpone(&wait, now)? {
                continue;
            }
            match self.resume_wait(&wait.room, &wait.id, false, now).await {
                Ok(resumed) => started += usize::from(resumed),
                Err(error) => eprintln!("继续等待额度的工作失败: {error:#}"),
            }
        }
        Ok(started)
    }
    /// Another room may have learned a later reset time in the meantime.
    fn postpone(&self, wait: &QuotaWait, now: i64) -> Result<bool> {
        let accounts = self.state.quota_cooldowns(now)?;
        let Some(account) = accounts.into_iter().find(|account| account.key == wait.quota_key) else {
            return Ok(false);
        };
        let until = Some(account.sleep_until_ms);
        let next = policy::schedule(&account.limit, until, wait.waits, true, now, super::pause::jitter());
        self.reschedule(wait, next)?;
        Ok(true)
    }
    pub(super) fn reschedule(&self, wait: &QuotaWait, next: policy::Schedule) -> Result<()> {
        self.state.update_wait(&wait.room, &wait.id, |item| {
            if item.state == WaitState::Waiting {
                item.state = next.state;
                item.resume_at_ms = next.resume_at_ms;
                item.reason = next.reason.into();
            }
        })?;
        self.notify(&wait.room);
        Ok(())
    }
}
