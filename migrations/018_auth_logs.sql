-- ============================================================
-- Migración 018: registro de intentos de inicio de sesión
-- Ejecutar en Supabase SQL Editor
-- ============================================================

CREATE TABLE IF NOT EXISTS auth_logs (
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL DEFAULT '',
  user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  success BOOLEAN NOT NULL,
  outcome TEXT NOT NULL,
  detail TEXT,
  error TEXT,
  ip TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS auth_logs_created_at_idx
  ON auth_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS auth_logs_email_idx
  ON auth_logs (email);

ALTER TABLE auth_logs ADD COLUMN IF NOT EXISTS error TEXT;
