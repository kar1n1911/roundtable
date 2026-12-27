pub fn quota_error(message: &str) -> bool {
    static PATTERN: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(r"(?i)\b429\b|usage limit|resource_exhausted|resets? (in|at)\b|quota.exceeded|rate.limit|额度不足").unwrap()
    });
    PATTERN.is_match(message)
}
#[test]
fn detects_limits() {
    for message in ["HTTP 429", "usage limit", "RESOURCE_EXHAUSTED", "resets at 12", "Resets in 1h"] {
        assert!(quota_error(message));
    }
    assert!(!quota_error("task 1429"));
}
