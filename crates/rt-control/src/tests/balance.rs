use super::*;
use rt_providers::{Gap, IncompleteReply};

struct Partial(AtomicBool);
impl PeerExecutor for Partial {
    fn invoke(&self, c: Call, cancel: CancellationToken) -> Response<'_> {
        if c.stage == Stage::Rfc && !self.0.swap(true, SeqCst) {
            return Box::pin(async { Err(IncompleteReply(Gap::ReadDenied).into()) });
        }
        MockExecutor.invoke(c, cancel)
    }
}

#[tokio::test]
async fn incomplete_rfc_rotates_without_disabling_peer() -> Result<()> {
    let s = tokio::time::timeout(
        Duration::from_secs(8),
        converge(Partial(AtomicBool::new(false)), &["claude", "codex", "agy"]),
    )
    .await??;
    let invalid = s.events.iter().find(|e| e.reason == "InvalidResponse").unwrap();
    assert_ne!(s.rfc.status.synthesized_by, invalid.object);
    assert_ne!(s.rfc.status.synthesized_by, s.delivery.status.unified_by);
    assert!(s.nodes.iter().all(|n| n.status.state == "Ready"));
    assert!(
        s.work_items
            .iter()
            .all(|w| w.status.attempts.last().is_some_and(crate::independently_reviewed))
    );
    Ok(())
}
#[tokio::test]
async fn same_company_cannot_qualify_for_approval() -> Result<()> {
    for ids in [vec!["claude"], vec!["claude", "claude-skeptic"]] {
        let s = tokio::time::timeout(Duration::from_secs(8), converge(MockExecutor, &ids)).await??;
        assert!(
            s.work_items
                .iter()
                .flat_map(|w| &w.status.attempts)
                .all(|a| !crate::independently_reviewed(a))
        );
    }
    Ok(())
}

#[test]
fn active_leases_affect_sibling_seats() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let p = plane(dir.path(), MockExecutor);
    let mut s = p.snapshot(None)?;
    s.nodes = seats::nodes(
        ["claude", "claude-skeptic", "agy", "codex"].map(String::from).to_vec(),
        &Default::default(),
    )?;
    let load = crate::balance::Load::new(&s, &Default::default(), &[(0, Stage::Rfc)].into());
    assert_eq!(load.at(1), 3);
    assert_eq!(load.synth(&s, false), Some(3));
    assert_eq!(seats::reviewer(&s.nodes, "codex", "openai", &load), Some(2));
    s.nodes[2].status.state = "CoolingDown".into();
    assert_eq!(seats::reviewer(&s.nodes, "codex", "openai", &load), Some(0));
    Ok(())
}

struct BadProposal;
impl PeerExecutor for BadProposal {
    fn invoke(&self, c: Call, cancel: CancellationToken) -> Response<'_> {
        if c.stage == Stage::Proposal && c.peer.runtime == "agy" {
            return Box::pin(async { Ok("{broken".into()) });
        }
        MockExecutor.invoke(c, cancel)
    }
}
#[tokio::test]
async fn invalid_proposal_retries_only_the_author_twice_total() -> Result<()> {
    let s = tokio::time::timeout(
        Duration::from_secs(10),
        converge(BadProposal, &["claude", "codex", "agy"]),
    )
    .await??;
    assert_eq!(node(&s, "agy").status.state, "Degraded");
    let bad = s
        .events
        .iter()
        .filter(|e| e.object == "agy" && matches!(e.reason.as_str(), "InvalidResponse" | "NodeFailover"))
        .map(|e| e.reason.as_str())
        .collect::<Vec<_>>();
    assert_eq!(bad, ["InvalidResponse", "NodeFailover"]);
    assert_eq!(
        s.proposals.iter().find(|p| p.spec.peer == "agy").unwrap().status.phase,
        "Failed"
    );
    Ok(())
}
