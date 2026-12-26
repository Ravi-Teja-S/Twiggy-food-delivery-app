ALTER TABLE chat_sessions
  ADD COLUMN IF NOT EXISTS search_city text;
