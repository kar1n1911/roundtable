use crate::{
    quota::{QuotaExhausted, Throttled},
    *,
};
use rt_infra::{Result, StateRepo, bail};
use rt_protocol::QuotaLimit;
use std::{
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering::SeqCst},
    },
    time::Duration,
};
use tokio_util::sync::CancellationToken;

enum Reply {
    Text,
    Broken,
    Throttled(i64),
    Exhausted(Option<i64>),
    Hang,
}
/// Answers with the given replies in turn and repeats the last one.
struct Scripted(Vec<Reply>, AtomicUsize);
impl ProviderAdapter for Scripted {
    fn metadata(&self) -> ProviderMetadata {
        ProviderRegistry::with_builtins().get("codex").unwrap().metadata()
    }
    fn discover(&self) -> Pending<'_, bool> {
        Box::pin(async { Ok(true) })
    }
    fn list_models(&self, _: Option<u16>) -> Pending<'_, Vec<String>> {
        Box::pin(async { Ok(vec![]) })
    }
    fn build_invocation(&self, _: &Request) -> Result<Invocation> {
        bail!("模拟成员无需子进程")
    }
    fn invoke(&self, _: Request, _: CancellationToken) -> Pending<'_, String> {
        Box::pin(async move {
            let turn = self.1.fetch_add(1, SeqCst).min(self.0.len() - 1);
            match &self.0[turn] {
                Reply::Text => Ok("好".into()),
                Reply::Broken => bail!("网络中断"),
                Reply::Throttled(ms) => Err(Throttled {
                    after_ms: Some(*ms),
                    diagnostic: "限流原文".into(),
                }
                .into()),
                Reply::Exhausted(after) => {
                    let limit = QuotaLimit {
                        reset_at_ms: after.map(|ms| chrono::Utc::now().timestamp_millis() + ms),
                        ..Default::default()
                    };
                    Err(QuotaExhausted::new(limit, &"长".repeat(1000)).into())
                }
                Reply::Hang => std::future::pending().await,
            }
        })
    }
}

struct Fixture {
    codex: Arc<dyn ProviderAdapter>,
    script: Arc<Scripted>,
    state: Arc<StateRepo>,
    _dir: tempfile::TempDir,
}
fn fixture(replies: Vec<Reply>) -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    let state = Arc::new(StateRepo::open(dir.path()).unwrap());
    let script = Arc::new(Scripted(replies, AtomicUsize::new(0)));
    let mut registry = ProviderRegistry::default().with_ledger(state.clone());
    registry.register(script.clone());
    Fixture {
        codex: registry.get("codex").unwrap(),
        script,
        state,
        _dir: dir,
    }
}
impl Fixture {
    async fn ask(&self) -> Result<String> {
        self.codex.invoke(Request::default(), Default::default()).await
    }
    fn calls(&self) -> usize {
        self.script.1.load(SeqCst)
    }
    fn resting(&self) -> usize {
        let now = chrono::Utc::now().timestamp_millis();
        self.state.quota_cooldowns(now).unwrap().len()
    }
}

#[tokio::test]
async fn short_limits_are_waited_out_inside_the_call() -> Result<()> {
    let f = fixture(vec![Reply::Throttled(1), Reply::Throttled(1), Reply::Throttled(1), Reply::Text]);
    assert_eq!(f.ask().await?, "好");
    assert_eq!((f.calls(), f.resting()), (4, 0));

    let f = fixture(vec![Reply::Throttled(20)]);
    assert!(f.ask().await.unwrap_err().is::<QuotaExhausted>());
    assert_eq!(f.calls(), 4);

    // Three long waits would outlast the callers.
    let f = fixture(vec![Reply::Throttled(120_000)]);
    let cancel = CancellationToken::new();
    let call = f.codex.invoke(Request::default(), cancel.clone());
    let stop = async {
        tokio::time::sleep(Duration::from_millis(20)).await;
        cancel.cancel();
    };
    let (result, ()) = tokio::time::timeout(Duration::from_secs(5), async { tokio::join!(call, stop) }).await?;
    assert_eq!(result.unwrap_err().to_string(), "已取消");
    assert_eq!((f.calls(), f.resting()), (1, 0));

    // A readable session must not receive the same prompt again.
    let f = fixture(vec![Reply::Throttled(1)]);
    let request = Request {
        session: SessionMode::Persistent {
            session_id: "s".into(),
            resume: true,
        },
        ..Default::default()
    };
    assert!(f.codex.invoke(request, Default::default()).await.unwrap_err().is::<Throttled>());
    assert_eq!(f.calls(), 1);
    Ok(())
}

#[tokio::test]
async fn resting_accounts_are_not_called() -> Result<()> {
    let f = fixture(vec![Reply::Exhausted(Some(3_600_000)), Reply::Text]);
    let first = f.ask().await.unwrap_err().downcast::<QuotaExhausted>()?;
    assert_eq!(first.key, "codex/*");
    assert!(first.diagnostic.len() <= 512 && !first.diagnostic.is_empty());
    let second = f.ask().await.unwrap_err().downcast::<QuotaExhausted>()?;
    assert_eq!(second.reset_at_ms, first.reset_at_ms);
    assert_eq!((f.calls(), f.resting()), (1, 1));

    // The connection test of the settings page is a call by hand.
    let request = Request {
        by_hand: true,
        ..Default::default()
    };
    assert_eq!(f.codex.invoke(request, Default::default()).await?, "好");
    assert_eq!((f.calls(), f.resting()), (2, 0));
    Ok(())
}

#[tokio::test]
async fn one_probe_follows_a_cooldown() -> Result<()> {
    let f = fixture(vec![Reply::Exhausted(Some(30)), Reply::Hang, Reply::Broken, Reply::Text]);
    f.ask().await.unwrap_err();
    tokio::time::sleep(Duration::from_millis(50)).await;
    {
        let hanging = tokio::time::timeout(Duration::from_millis(50), f.ask());
        let others = async {
            tokio::time::sleep(Duration::from_millis(20)).await;
            f.ask().await
        };
        let (hanging, other) = tokio::join!(hanging, others);
        assert!(hanging.is_err());
        assert!(other.unwrap_err().is::<QuotaExhausted>());
        assert_eq!(f.calls(), 2);
    }
    // The dropped probe gave its turn back, and a network error keeps the account half open.
    assert_eq!(f.ask().await.unwrap_err().to_string(), "网络中断");
    assert_eq!(f.ask().await?, "好");
    assert_eq!(f.ask().await?, "好");
    assert_eq!(f.calls(), 5);
    Ok(())
}
