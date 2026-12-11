use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tokio::sync::{watch, Notify};

#[derive(Debug, Clone)]
pub struct FrameCreditGate {
    ack_frame: Arc<AtomicBool>,
    notify: Arc<Notify>,
}

impl Default for FrameCreditGate {
    fn default() -> Self {
        Self::new(true)
    }
}

impl FrameCreditGate {
    pub fn new(initial_credit: bool) -> Self {
        Self {
            ack_frame: Arc::new(AtomicBool::new(initial_credit)),
            notify: Arc::new(Notify::new()),
        }
    }

    pub fn grant_credit(&self) {
        self.ack_frame.store(true, Ordering::Release);
        self.notify.notify_waiters();
    }

    pub fn try_consume_credit(&self) -> bool {
        self.ack_frame.swap(false, Ordering::AcqRel)
    }

    pub fn has_credit(&self) -> bool {
        self.ack_frame.load(Ordering::Acquire)
    }

    pub async fn wait_for_frame(&self, rx: &mut watch::Receiver<Vec<u8>>) -> Option<Vec<u8>> {
        loop {
            if !self.has_credit() {
                let notified = self.notify.notified();
                tokio::pin!(notified);
                notified.as_mut().enable();
                if !self.has_credit() {
                    notified.await;
                }
                continue;
            }
            let has_unseen = match rx.has_changed() {
                Ok(v) => v,
                Err(_) => return None,
            };
            if !has_unseen && rx.changed().await.is_err() {
                return None;
            }
            if self.try_consume_credit() {
                let latest = rx.borrow_and_update().clone();
                if latest.is_empty() {
                    // Initial empty watch placeholder: restore credit and wait for a real frame
                    self.grant_credit();
                    continue;
                }
                return Some(latest);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn credit_gate_drops_intermediate_frames_when_ui_stalled() {
        let gate = FrameCreditGate::new(true);
        let (tx, mut rx) = watch::channel(Vec::new());

        tx.send(vec![1]).unwrap();
        let f1 = gate.wait_for_frame(&mut rx).await.unwrap();
        assert_eq!(f1, vec![1]);
        assert!(!gate.has_credit());

        tx.send(vec![2]).unwrap();
        tx.send(vec![3]).unwrap();

        assert!(!gate.try_consume_credit());

        gate.grant_credit();
        let f3 = gate.wait_for_frame(&mut rx).await.unwrap();
        assert_eq!(f3, vec![3]);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn credit_gate_does_not_lose_wakeup_under_concurrent_grant() {
        use std::sync::atomic::AtomicUsize;
        use std::time::Duration;

        let gate = FrameCreditGate::new(false);
        let (tx, mut rx) = watch::channel(Vec::new());

        let iterations = 100_000usize;
        let received = Arc::new(AtomicUsize::new(0));
        let ready_to_grant = Arc::new(AtomicBool::new(false));
        let stop = Arc::new(AtomicBool::new(false));
        let ready_for_granter = Arc::clone(&ready_to_grant);
        let stop_for_granter = Arc::clone(&stop);
        let gate_for_granter = gate.clone();

        let granter = std::thread::spawn(move || {
            while !stop_for_granter.load(Ordering::Acquire) {
                if ready_for_granter.swap(false, Ordering::AcqRel) {
                    gate_for_granter.grant_credit();
                } else {
                    std::hint::spin_loop();
                }
            }
        });

        let result = tokio::time::timeout(Duration::from_secs(2), async {
            for i in 0..iterations {
                tx.send(vec![42u8]).unwrap();
                ready_to_grant.store(true, Ordering::Release);
                // Sweep consumer entry delay so `grant_credit()` crosses the exact window
                // between `!self.has_credit()` and `self.notify.notified().await` registration.
                let mut acc = 0usize;
                for j in 0..(i % 64) {
                    acc = acc.wrapping_add(j);
                    std::hint::black_box(acc);
                }
                let frame = gate.wait_for_frame(&mut rx).await;
                assert_eq!(frame, Some(vec![42u8]));
                received.store(i + 1, Ordering::Release);
            }
        })
        .await;

        stop.store(true, Ordering::Release);
        let _ = granter.join();
        assert!(
            result.is_ok(),
            "wait_for_frame deadlocked due to lost notify_waiters wakeup after {} frames",
            received.load(Ordering::Acquire)
        );
    }
}
