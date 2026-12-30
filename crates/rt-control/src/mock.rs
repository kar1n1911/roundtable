use crate::{Call, PeerExecutor, Stage::*, executor::Response};
use tokio_util::sync::CancellationToken;

#[derive(Default)]
pub struct MockExecutor;
impl PeerExecutor for MockExecutor {
    fn invoke(&self, c: Call, _: CancellationToken) -> Response<'_> {
        Box::pin(async move {
            tokio::task::yield_now().await;
            Ok(match c.stage{
 Explain=>"根据阶段记录，选择配对采样以减少波动。",
 Proposal if c.peer.runtime=="claude"=>"```json\n{\"thesis\":\"比较均值\",\"proposedTasks\":[\"采样\"],\"markdown\":\"比较两组均值。\"}\n```",
 Proposal=>"比较配对样本的 p95，固定预热次数。",
 Critique=>r#"{"verdict":"DISPUTE","agreements":["配对采样"],"disputes":["均值还是 p95"],"summary":"均值掩盖尾延迟"}"#,
 Rfc=>r#"{"agreements":["配对采样"],"disputesResolved":[{"topic":"指标","positions":"均值或 p95","resolution":"主指标 p95"}],"sharedContract":"固定预热，比较配对 p95","workItems":[{"name":"wi-1","title":"样本","scope":"采样","deps":[],"contract":"固定预热"},{"name":"wi-2","title":"指标","scope":"统计","deps":[],"contract":"使用 p95"},{"name":"wi-3","title":"判定","scope":"归因","deps":["wi-1"],"contract":"排除预热偏差"}]}"#,
 Work if c.attempt>0=>"两组分别预热 100 次，再配对采样。",
 Work if c.object=="wi-1"=>"预热后配对采样。",
 Work if c.object=="wi-2"=>"按组计算 p95。",
 Work=>"比较对照组。",
 Consult=>"不计入预热样本。",
 Finalize=>"剔除预热样本后再比较。",
 Review if c.object=="wi-1"&&c.attempt==1=>r#"{"verdict":"DISPUTE","critique":"请明确预热次数"}"#,
 Review=>r#"{"verdict":"OK","critique":"符合契约"}"#,
 Delivery=>r###"{"executiveSummary":"固定预热后比较尾延迟。","unifiedMarkdown":"## 实验判定\n两组各预热 100 次并剔除预热数据，再配对采样比较 p95。","lineage":[{"heading":"实验判定","sourceWorkItems":["wi-1","wi-2","wi-3"],"verifiedBy":[],"resolvedDisputes":["指标"]}]}"###,
 }.into())
        })
    }
}
