//! The saved state of each task: its attempts, and what an interrupted one goes back to.
use crate::plans::Plan;
use anyhow::{Context, Result};
use serde_json::{Value, json};

pub(crate) fn fingerprint(message: &str) -> String {
    message
        .split_whitespace()
        .filter(|s| !s.contains("/rt-"))
        .collect::<String>()
        .replace(|c: char| c.is_ascii_digit(), "")
}
pub(crate) fn no_progress(row: &Value) -> bool {
    // Interruptions say nothing about the quality of a draft.
    let rows = row["attempts"].as_array().map_or(&[][..], Vec::as_slice);
    let rows: Vec<_> = rows.iter().filter(|row| row["state"] == "failed").collect();
    rows.len() >= 3
        && rows[rows.len() - 3..].windows(2).all(|pair| {
            pair[0]["fingerprint"] == pair[1]["fingerprint"]
                || (pair[0]["digest"] != "" && pair[0]["digest"] == pair[1]["digest"])
        })
}
pub(crate) fn push(row: &mut Value, record: Value) -> Result<()> {
    row["attempts"].as_array_mut().context("无效尝试历史")?.push(record);
    Ok(())
}
/// The attempt starts over and costs no repair.
pub(crate) fn interrupt(row: &mut Value) {
    row["state"] = json!("interrupted");
    row["attempt"] = json!(row["attempt"].as_u64().unwrap_or(1).saturating_sub(1));
}

/// Nothing works on a task any more, but its row still says so after a crash. Repeating this
/// changes nothing.
pub(crate) fn settle(row: &mut Value) {
    if row["state"] != "working" {
        return;
    }
    let last = row["attempts"].as_array().and_then(|attempts| attempts.last());
    if last.is_some_and(|last| last["state"] == "failed" && last["attempt"] == row["attempt"]) {
        // The draft was judged, so the next one is a repair.
        row["state"] = json!("pending");
    } else {
        interrupt(row);
    }
}

impl Plan {
    pub(crate) fn settle(&mut self) {
        self.tasks.iter_mut().for_each(settle);
    }
    pub(crate) fn progress(&mut self, row: &Value) {
        if let Some(t) = self.tasks.iter_mut().find(|t| t["id"] == row["id"]) {
            *t = row.clone()
        } else {
            self.tasks.push(row.clone())
        }
    }
    pub(crate) fn block(&mut self, row: &mut Value) {
        row["state"] = json!("blocked");
        row["awaitingDecision"] = json!(true);
        self.progress(row);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interrupted_rows_settle_once() {
        let failed = json!([{"attempt":1,"state":"failed"}]);
        for (state, attempt, attempts, expected) in [
            ("working", 1, failed.clone(), ("pending", 1)),
            ("working", 2, failed.clone(), ("interrupted", 1)),
            ("working", 1, json!([]), ("interrupted", 0)),
            ("working", 1, json!([{"attempt":1,"state":"interrupted"}]), ("interrupted", 0)),
            ("blocked", 2, failed.clone(), ("blocked", 2)),
            ("integrated", 1, json!([]), ("integrated", 1)),
        ] {
            let mut row = json!({"id":"a","state":state,"attempt":attempt,"attempts":attempts});
            for _ in 0..2 {
                settle(&mut row);
                assert_eq!((row["state"].as_str().unwrap(), row["attempt"].as_u64().unwrap()), expected);
            }
        }
        // Rows of older versions may lack the history.
        let mut row = json!({"id":"a","state":"working"});
        settle(&mut row);
        assert_eq!((&row["state"], &row["attempt"]), (&json!("interrupted"), &json!(0)));
    }
}
