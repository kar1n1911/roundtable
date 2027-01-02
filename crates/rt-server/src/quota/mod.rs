//! Shows resting accounts to the scheduler and the hosts. Cooldowns are never saved with a member.
pub(crate) mod pause;
mod policy;
mod resume;
mod rpc;
mod runs;
pub(crate) mod studies;
mod waker;

pub(crate) use runs::Shelf;
pub(crate) use waker::Waker;

use crate::AppService;
use anyhow::Result;
use rt_infra::storage::Checkpoints;
use rt_protocol::*;
use rt_providers::quota::account_key;

impl AppService {
    /// Members with a working provider, including those whose account rests.
    // Keep saved seats intact so re-enabling a provider restores its assignments.
    pub(crate) fn configured_members(&self, room: &str) -> Result<Vec<MemberRecord>> {
        let configs = rt_providers::config::load(&self.data_dir)?;
        let mut members = self.state.load_members(room)?;
        members.retain(|m| match configs.get(&m.runtime) {
            Some(cfg) => cfg.enabled,
            None => self.providers.get(&m.runtime).is_some(),
        });
        for member in &mut members {
            if member.model.is_empty() {
                member.model =
                    configs.get(&member.runtime).cloned().unwrap_or_default().model(&member.runtime);
            }
        }
        Ok(members)
    }
    pub(crate) fn enabled_members(&self, room: &str) -> Result<Vec<MemberRecord>> {
        self.with_cooldowns(self.configured_members(room)?)
    }

    pub(crate) fn with_cooldowns(&self, mut members: Vec<MemberRecord>) -> Result<Vec<MemberRecord>> {
        let resting = self.state.quota_cooldowns(chrono::Utc::now().timestamp_millis())?;
        if resting.is_empty() {
            return Ok(members);
        }
        let configs = rt_providers::config::load(&self.data_dir)?;
        for member in members.iter_mut().filter(|member| member.health == MemberHealth::Ok) {
            let key = member_key(member, &configs);
            if let Some(account) = resting.iter().find(|account| account.key == key) {
                member.health = MemberHealth::Cooldown;
                member.sleep_until = Some(account.sleep_until_ms);
            }
        }
        Ok(members)
    }
    /// The cooldown of the account behind a member, while it lasts.
    pub(crate) fn cooldown(&self, member: &MemberRecord) -> Result<Option<AccountCooldown>> {
        let resting = self.state.quota_cooldowns(chrono::Utc::now().timestamp_millis())?;
        if resting.is_empty() {
            return Ok(None);
        }
        let key = member_key(member, &rt_providers::config::load(&self.data_dir)?);
        Ok(resting.into_iter().find(|account| account.key == key))
    }

    pub(crate) fn quota_status(&self) -> Result<QuotaStatus> {
        Ok(QuotaStatus {
            accounts: self.state.quota_cooldowns(chrono::Utc::now().timestamp_millis())?,
            auto_resume_quota: self.state.auto_resume_quota()?,
        })
    }

    /// Runs once at daemon startup, before anything can be resumed.
    pub(crate) fn clean_quota_records(&self) -> Result<()> {
        self.state.recover_waits(chrono::Utc::now().timestamp_millis(), |_| false)?;
        let waits = self.state.quota_waits(None)?;
        Checkpoints::open(&self.data_dir)?.sweep(&waits, std::time::SystemTime::now())?;
        Ok(())
    }
}

fn member_key(member: &MemberRecord, configs: &rt_providers::config::Configs) -> String {
    if member.model.is_empty() {
        let model = configs.get(&member.runtime).cloned().unwrap_or_default().model(&member.runtime);
        return account_key(&member.provider, &model, member.port);
    }
    account_key(&member.provider, &member.model, member.port)
}
