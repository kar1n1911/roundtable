//! Account cooldowns in `scheduler.db`. Several processes share these records,
//! so each decision reads and writes in one immediate transaction.
use super::{StateRepo, load, save};
use crate::Result;
use rt_protocol::*;
use rusqlite::{Connection, Transaction, TransactionBehavior::Immediate};
use serde::{Deserialize, Serialize, de::DeserializeOwned};

pub(super) const AUTO_RESUME: &str = "rust/quota/auto_resume";
const MINUTE: i64 = 60_000;
/// Longer than any single call, so only a crashed process loses its probe this way.
const PROBE_TTL: i64 = 15 * MINUTE;
const BACKOFF: [i64; 3] = [15 * MINUTE, 30 * MINUTE, 60 * MINUTE];

#[derive(Debug, PartialEq)]
pub enum QuotaAdmission {
    Open,
    /// The only call allowed through after a cooldown. Settle it with this id.
    Probe(String),
    Blocked(AccountCooldown),
}
pub enum QuotaOutcome {
    Succeeded,
    Exhausted(QuotaLimit),
    /// Cancelled, or failed for a reason that says nothing about the quota.
    Inconclusive,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Claim {
    pub id: String,
    pub expires_ms: i64,
}
#[derive(Serialize, Deserialize)]
struct Account {
    #[serde(flatten)]
    cooldown: AccountCooldown,
    #[serde(default)]
    probe: Option<Claim>,
}

fn account_key(key: &str) -> String {
    format!("rust/quota/{key}")
}
pub(super) fn remove(db: &Connection, key: &str) -> Result<()> {
    db.execute("DELETE FROM kv WHERE k=?", [key])?;
    Ok(())
}
/// Skips records of a newer version. One of them must not break every snapshot.
pub(super) fn list<T: DeserializeOwned>(db: &Connection, prefix: &str) -> Result<Vec<T>> {
    let mut query = db.prepare_cached("SELECT v FROM kv WHERE substr(k,1,length(?1))=?1 ORDER BY k")?;
    let rows = query.query_map([prefix], |row| row.get::<_, String>(0))?;
    let mut items = vec![];
    for raw in rows {
        items.extend(serde_json::from_str(&raw?).ok());
    }
    Ok(items)
}

fn merge(previous: Option<&AccountCooldown>, key: &str, mut limit: QuotaLimit, now: i64) -> AccountCooldown {
    limit.reset_at_ms = limit.reset_at_ms.filter(|at| *at > now && !limit.billing);
    let active = previous.filter(|item| item.sleep_until_ms > now);
    let mut strikes = 0;
    let sleep_until_ms = match limit.reset_at_ms {
        Some(at) => at,
        None if limit.billing => now + BACKOFF[0],
        None => {
            // Parallel calls that fail together are one piece of evidence.
            if let Some(item) = active {
                return item.clone();
            }
            strikes = previous.map_or(1, |item| item.strikes + 1).min(BACKOFF.len() as u32);
            now + BACKOFF[strikes as usize - 1]
        }
    };
    match active {
        Some(item) if item.sleep_until_ms >= sleep_until_ms => item.clone(),
        _ => AccountCooldown {
            key: key.into(),
            provider: key.split('/').next().unwrap_or_default().into(),
            limit,
            sleep_until_ms,
            strikes,
        },
    }
}

impl StateRepo {
    pub(super) fn quota_tx<T>(&self, change: impl FnOnce(&Transaction) -> Result<T>) -> Result<T> {
        let mut db = self.0.lock();
        let tx = db.transaction_with_behavior(Immediate)?;
        let result = change(&tx)?;
        tx.commit()?;
        Ok(result)
    }

    pub fn auto_resume_quota(&self) -> Result<bool> {
        Ok(load(&self.0.lock(), AUTO_RESUME)?.unwrap_or(true))
    }
    pub fn set_auto_resume_quota(&self, enabled: bool) -> Result<()> {
        save(&self.0.lock(), AUTO_RESUME, enabled)
    }

    /// Accounts that are still resting. Expired ones are ready for a probe.
    pub fn quota_cooldowns(&self, now: i64) -> Result<Vec<AccountCooldown>> {
        // The setting below the same prefix is a plain boolean, which `list` skips.
        let mut active: Vec<_> = list::<Account>(&self.0.lock(), &account_key(""))?
            .into_iter()
            .map(|account| account.cooldown)
            .collect();
        active.retain(|item| item.sleep_until_ms > now);
        Ok(active)
    }
    /// `force` is for calls the user asked for by hand.
    pub fn admit_quota(&self, key: &str, force: bool, now: i64) -> Result<QuotaAdmission> {
        let name = account_key(key);
        // Almost every call finds no record, which needs no write lock.
        if load::<Account>(&self.0.lock(), &name)?.is_none() {
            return Ok(QuotaAdmission::Open);
        }
        self.quota_tx(|tx| {
            let Some(mut account) = load::<Account>(tx, &name)? else {
                return Ok(QuotaAdmission::Open);
            };
            if !force && account.cooldown.sleep_until_ms > now {
                return Ok(QuotaAdmission::Blocked(account.cooldown));
            }
            if !force && account.probe.as_ref().is_some_and(|probe| probe.expires_ms > now) {
                account.cooldown.limit.reset_at_ms = Some(now + MINUTE);
                account.cooldown.sleep_until_ms = now + MINUTE;
                return Ok(QuotaAdmission::Blocked(account.cooldown));
            }
            let id = uuid::Uuid::new_v4().to_string();
            account.probe = Some(Claim { id: id.clone(), expires_ms: now + PROBE_TTL });
            save(tx, &name, account)?;
            Ok(QuotaAdmission::Probe(id))
        })
    }
    pub fn settle_quota(&self, key: &str, probe: Option<&str>, outcome: QuotaOutcome, now: i64) -> Result<()> {
        // A call admitted before the cooldown proves nothing about it by succeeding late.
        if probe.is_none() && !matches!(outcome, QuotaOutcome::Exhausted(_)) {
            return Ok(());
        }
        let name = account_key(key);
        self.quota_tx(|tx| {
            let previous = load::<Account>(tx, &name)?;
            let owned = probe.is_some()
                && previous
                    .as_ref()
                    .and_then(|item| item.probe.as_ref())
                    .is_some_and(|claim| Some(claim.id.as_str()) == probe);
            match (outcome, previous) {
                (QuotaOutcome::Exhausted(limit), previous) => {
                    let cooldown = merge(previous.as_ref().map(|item| &item.cooldown), key, limit, now);
                    let probe = previous.and_then(|item| item.probe).filter(|_| !owned);
                    save(tx, &name, Account { cooldown, probe })
                }
                (QuotaOutcome::Succeeded, Some(_)) if owned => remove(tx, &name),
                (QuotaOutcome::Inconclusive, Some(account)) if owned => {
                    save(tx, &name, Account { probe: None, ..account })
                }
                _ => Ok(()),
            }
        })
    }
    /// Lets the next call probe the account at once, because the user asked to go on. The backoff
    /// keeps its count.
    pub fn wake_quota(&self, key: &str, now: i64) -> Result<()> {
        let name = account_key(key);
        self.quota_tx(|tx| {
            let Some(mut account) = load::<Account>(tx, &name)? else { return Ok(()) };
            account.cooldown.sleep_until_ms = account.cooldown.sleep_until_ms.min(now);
            save(tx, &name, account)
        })
    }
    /// New credentials can belong to another account.
    pub fn clear_quota(&self, provider: &str) -> Result<()> {
        let prefix = account_key(&format!("{provider}/"));
        self.0
            .lock()
            .execute("DELETE FROM kv WHERE substr(k,1,length(?1))=?1", [prefix])?;
        Ok(())
    }
}
