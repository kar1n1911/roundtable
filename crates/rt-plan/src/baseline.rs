// Only waive named failures when the runner's failure count accounts for every one.
// A truncated report or an unfamiliar test harness must fail closed.
fn failures(log: &str) -> Option<Vec<String>> {
    let mut names = vec![];
    let mut count = 0;
    for line in log.lines().map(str::trim) {
        let name = if let Some(test) = line.strip_prefix("test ") {
            test.strip_suffix(" ... FAILED")
        } else if let Some(test) = line.strip_prefix("not ok ") {
            test.split_once(" - ").map(|(_, name)| name)
        } else if let Some(test) = line.strip_prefix("✖ ") {
            test.rsplit_once(" (").map(|(name, _)| name)
        } else {
            line.strip_prefix("FAIL: ")
                .or_else(|| line.strip_prefix("ERROR: "))
        };
        if let Some(name) = name.filter(|s| !s.is_empty()) {
            names.push(name.to_owned());
        }
        if let Some(n) = line
            .strip_prefix("# fail ")
            .or_else(|| line.strip_prefix("ℹ fail "))
        {
            count += n.parse::<usize>().ok()?;
        } else if line.starts_with("test result: FAILED.") {
            let failed = line.split(';').find(|s| s.trim().ends_with(" failed"))?;
            count += failed.split_whitespace().next()?.parse::<usize>().ok()?;
        } else if let Some(summary) = line.strip_prefix("FAILED (") {
            for field in summary.strip_suffix(')')?.split(',') {
                let (key, value) = field.trim().split_once('=')?;
                if matches!(key, "failures" | "errors") {
                    count += value.parse::<usize>().ok()?;
                }
            }
        }
    }
    names.sort();
    names.dedup();
    (count > 0 && names.len() == count).then_some(names)
}

pub(crate) fn no_new_failures(before: &str, after: &str) -> bool {
    match (failures(before), failures(after)) {
        (Some(old), Some(new)) => new.iter().all(|id| old.contains(id)),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_known_baseline_failures_may_remain() {
        let old = "not ok 1 - a\nnot ok 2 - b\n# fail 2";
        assert!(no_new_failures(old, "not ok 1 - b\n# fail 1"));
        assert!(!no_new_failures(old, "not ok 1 - c\n# fail 1"));
        assert!(!no_new_failures(old, "not ok 1 - b\n# fail 2"));
        assert!(!no_new_failures(old, "unknown"));
    }
}
