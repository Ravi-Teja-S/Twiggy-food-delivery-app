CREATE TABLE IF NOT EXISTS user_shopping_state (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  constraints jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(constraints) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
