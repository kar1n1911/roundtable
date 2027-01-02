//! Wraps every adapter: waits for short rate limits, and stops calls while an account rests.
use super::{QuotaExhausted, Throttled, account_key, detect::SHORT_MS};
use crate::*;
use rt_infra::{
    Result, StateRepo, bail,
    storage::{QuotaAdmission, QuotaOutcome},
};
use rt_protocol::{QuotaLimit, QuotaSource};
use std::{sync::Arc, time::Duration};
use tokio_util::sync::CancellationToken;

/// Shared record of resting accounts. Without one, only short rate limits are handled.
pub trait QuotaLedger: Send + Sync {
    fn admit(&self, key: &str, force: bool, now: i64) -> Result<QuotaAdmission>;
    fn settle(&self, key: &str, probe: Option<&str>, outcome: QuotaOutcome, now: i64) -> Result<()>;
}
impl QuotaLedger for StateRepo {
    fn admit(&self, key: &str, force: bool, now: i64) -> Result<QuotaAdmission> {
        self.admit_quota(key, force, now)
    }
    fn settle(&self, key: &str, probe: Option<&str>, outcome: QuotaOutcome, now: i64) -> Result<()> {
        self.settle_quota(key, probe, outcome, now)
    }
}

const RETRIES: usize = 3;
/// Used when the provider names no delay.
const DELAYS_MS: [i64; RETRIES] = [5_000, 15_000, 30_000];
/// All waits of one call together. Callers have their own time limits.
const TOTAL_MS: i64 = 180_000;
const DIAGNOSTIC_BYTES: usize = 512;

fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

pub(crate) fn guarded(
    id: &str,
    inner: Arc<dyn ProviderAdapter>,
    ledger: Option<Arc<dyn QuotaLedger>>,
) -> Arc<dyn ProviderAdapter> {
    Arc::new(Guard {
        id: id.into(),
        inner,
        ledger,
    })
}

struct Guard {
    id: String,
    inner: Arc<dyn ProviderAdapter>,
    ledger: Option<Arc<dyn QuotaLedger>>,
}

/// Settles on every exit, so a cancelled probe does not block the account until it expires.
struct Permit<'a> {
    ledger: Option<&'a dyn QuotaLedger>,
    key: &'a str,
    probe: Option<String>,
    outcome: QuotaOutcome,
}
impl Drop for Permit<'_> {
    fn drop(&mut self) {
        if let Some(ledger) = self.ledger {
            let outcome = std::mem::replace(&mut self.outcome, QuotaOutcome::Inconclusive);
            // The answer already exists. A full disk must not turn it into a failure.
            let _ = ledger.settle(self.key, self.probe.as_deref(), outcome, now());
        }
    }
}

impl Guard {
    async fn call(&self, request: Request, cancel: &CancellationToken) -> Result<String> {
        // Repeating a prompt would add it twice to a session that the user can read.
        let repeatable = matches!(request.session, SessionMode::Ephemeral);
        let mut waited = 0;
        let mut round = 0;
        loop {
            if let Some(count) = &request.invocations {
                count.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            }
            let error = match self.inner.invoke(request.clone(), cancel.clone()).await {
                Ok(text) => return Ok(text),
                Err(error) => error,
            };
            let Some(limit) = error.downcast_ref::<Throttled>().filter(|_| repeatable) else {
                return Err(error);
            };
            let delay = limit.after_ms.unwrap_or_else(|| DELAYS_MS[round.min(RETRIES - 1)]);
            let delay = delay.clamp(1, SHORT_MS);
            if round == RETRIES || waited + delay > TOTAL_MS {
                let details = QuotaLimit {
                    reset_at_ms: limit.after_ms.map(|ms| now() + ms),
                    source: if limit.after_ms.is_some() { QuotaSource::Message } else { QuotaSource::Unknown },
                    ..Default::default()
                };
                return Err(QuotaExhausted::new(details, &limit.diagnostic).into());
            }
            round += 1;
            waited += delay;
            tokio::select! {
                _ = cancel.cancelled() => bail!("已取消"),
                _ = tokio::time::sleep(Duration::from_millis(delay as u64)) => {}
            }
        }
    }
}

impl ProviderAdapter for Guard {
    fn config(&self) -> Result<config::ProviderConfig> {
        self.inner.config()
    }
    fn metadata(&self) -> ProviderMetadata {
        self.inner.metadata()
    }
    fn resolve_company(&self, model: &str) -> CompanyId {
        self.inner.resolve_company(model)
    }
    fn discover(&self) -> Pending<'_, bool> {
        self.inner.discover()
    }
    fn list_models(&self, port: Option<u16>) -> Pending<'_, Vec<String>> {
        self.inner.list_models(port)
    }
    fn build_invocation(&self, request: &Request) -> Result<Invocation> {
        self.inner.build_invocation(request)
    }
    fn invoke(&self, request: Request, cancel: CancellationToken) -> Pending<'_, String> {
        Box::pin(async move {
            let cfg = self.inner.config()?;
            let model = if request.model.trim().is_empty() {
                cfg.model(&self.id)
            } else {
                request.model.clone()
            };
            let key = account_key(&self.id, &model, request.port);
            let ledger = self.ledger.as_deref();
            // An unreadable record must not stop a provider that may work.
            let admission = ledger.and_then(|ledger| ledger.admit(&key, request.by_hand, now()).ok());
            let probe = match admission {
                Some(QuotaAdmission::Blocked(cooldown)) => return Err(QuotaExhausted::from(cooldown).into()),
                Some(QuotaAdmission::Probe(id)) => Some(id),
                _ => None,
            };
            let mut permit = Permit {
                ledger,
                key: &key,
                probe,
                outcome: QuotaOutcome::Inconclusive,
            };
            match self.call(request, &cancel).await {
                Ok(text) => {
                    permit.outcome = QuotaOutcome::Succeeded;
                    Ok(text)
                }
                Err(error) => {
                    let mut limit = error.downcast::<QuotaExhausted>()?;
                    permit.outcome = QuotaOutcome::Exhausted(limit.limit());
                    limit.key.clone_from(&key);
                    // Redact before cutting, so no part of a key survives at the edge.
                    let text = cfg.redact(limit.diagnostic);
                    let start = text.ceil_char_boundary(text.len().saturating_sub(DIAGNOSTIC_BYTES));
                    limit.diagnostic = text[start..].into();
                    Err(limit.into())
                }
            }
        })
    }
}
