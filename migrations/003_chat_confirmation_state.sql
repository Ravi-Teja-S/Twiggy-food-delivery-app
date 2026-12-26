ALTER TABLE chat_sessions
  ADD COLUMN IF NOT EXISTS pending_high_value_amount integer
  CHECK (pending_high_value_amount IS NULL OR pending_high_value_amount > 2_000);
