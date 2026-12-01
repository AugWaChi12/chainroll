-- Track pre-staged R2 uploads (uploaded immediately on camera shutter before on-chain tx confirms).
-- Confirmed shots are promoted to public.shots and deleted from this table.
-- Unconfirmed / abandoned uploads are purged nightly at 00:00 Asia/Bangkok.
CREATE TABLE IF NOT EXISTS public.staged_uploads (
  photo_hash TEXT PRIMARY KEY,
  roll_id INTEGER NOT NULL,
  r2_private_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_staged_uploads_roll_id ON public.staged_uploads (roll_id);
CREATE INDEX IF NOT EXISTS idx_staged_uploads_created_at ON public.staged_uploads (created_at);
