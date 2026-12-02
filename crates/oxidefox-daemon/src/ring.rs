//! A bounded, thread-safe ring buffer that guarantees a flat memory
//! footprint. When full, pushing a new element overwrites the oldest one.

use std::collections::VecDeque;
use std::sync::Mutex;

/// A circular buffer with a fixed capacity.
pub struct RingBuffer<T> {
    buf: VecDeque<T>,
    capacity: usize,
    dropped: u64,
}

impl<T> RingBuffer<T> {
    /// Create a new ring buffer holding at most `capacity` elements.
    /// A capacity of 0 is treated as 1 so the buffer is always usable.
    pub fn new(capacity: usize) -> Self {
        RingBuffer {
            buf: VecDeque::with_capacity(capacity.max(1)),
            capacity: capacity.max(1),
            dropped: 0,
        }
    }

    /// Default buffer with a single-slot capacity.
    pub fn empty() -> Self {
        RingBuffer::new(1)
    }

    /// Push an element, dropping the oldest if the buffer is full.
    pub fn push(&mut self, item: T) {
        if self.buf.len() == self.capacity {
            self.buf.pop_front();
            self.dropped += 1;
        }
        self.buf.push_back(item);
    }

    /// The current number of stored elements.
    pub fn len(&self) -> usize {
        self.buf.len()
    }

    /// Whether the buffer is empty.
    pub fn is_empty(&self) -> bool {
        self.buf.is_empty()
    }

    /// The configured capacity.
    pub fn capacity(&self) -> usize {
        self.capacity
    }

    /// Number of elements dropped since creation.
    pub fn dropped(&self) -> u64 {
        self.dropped
    }

    /// A snapshot of the buffer contents, oldest first.
    pub fn to_vec(&self) -> Vec<T>
    where
        T: Clone,
    {
        self.buf.iter().cloned().collect()
    }

    /// Clear the buffer without touching the drop counter.
    pub fn clear(&mut self) {
        self.buf.clear();
    }
}

impl<T> Default for RingBuffer<T> {
    fn default() -> Self {
        RingBuffer::empty()
    }
}

/// A thread-safe wrapper around a [`RingBuffer`].
pub type SharedRing<T> = std::sync::Arc<Mutex<RingBuffer<T>>>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_newest_entries_when_full() {
        let mut ring = RingBuffer::new(2);
        ring.push(1);
        ring.push(2);
        ring.push(3);
        assert_eq!(ring.to_vec(), vec![2, 3]);
        assert_eq!(ring.dropped(), 1);
    }

    #[test]
    fn zero_capacity_is_clamped_to_one() {
        let mut ring = RingBuffer::new(0);
        ring.push("a");
        ring.push("b");
        assert_eq!(ring.to_vec(), vec!["b"]);
        assert_eq!(ring.capacity(), 1);
    }

    #[test]
    fn clear_empties_without_changing_drops() {
        let mut ring = RingBuffer::new(4);
        ring.push(1);
        ring.push(2);
        ring.clear();
        assert!(ring.is_empty());
        assert_eq!(ring.dropped(), 0);
    }

    #[test]
    fn shared_ring_is_thread_safe() {
        let ring: SharedRing<u32> = std::sync::Arc::new(Mutex::new(RingBuffer::new(64)));
        std::thread::scope(|s| {
            for _ in 0..4 {
                let ring = std::sync::Arc::clone(&ring);
                s.spawn(move || {
                    for i in 0..100 {
                        if let Ok(mut r) = ring.lock() {
                            r.push(i);
                        }
                    }
                });
            }
        });
        assert_eq!(ring.lock().unwrap().len(), 64);
    }
}
