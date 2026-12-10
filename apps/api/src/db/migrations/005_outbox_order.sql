-- Efficient per-session ordering of pending invalidation events.
CREATE INDEX outbox_pending_session_sequence ON outbox(session_id,sequence)
  WHERE published_at IS NULL;
-- One event kind per committed sequence. Fail migration if historical data
-- violates the invariant rather than silently rewriting production history.
ALTER TABLE outbox ADD CONSTRAINT outbox_one_event_per_sequence UNIQUE(session_id,sequence);
