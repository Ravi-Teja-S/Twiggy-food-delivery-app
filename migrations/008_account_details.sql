ALTER TABLE users ADD COLUMN IF NOT EXISTS account_details jsonb NOT NULL DEFAULT '{}';
