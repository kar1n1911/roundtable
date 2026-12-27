use rt_protocol::*;
#[derive(Default)]
pub struct TurnTracker {
    seq: i64,
    calls: usize,
}
impl TurnTracker {
    pub fn reserve(&mut self, event: &BoardEvent) -> bool {
        if event.who != DEFAULT_USER_NAME || event.seq < self.seq {
            return false;
        }
        if event.seq > self.seq {
            self.seq = event.seq;
            self.calls = 0;
        }
        if self.calls >= 4 {
            return false;
        }
        self.calls += 1;
        true
    }
}
