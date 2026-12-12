-- Private, transient review candidates; never store original ZIP bytes.
-- Unlogged by design: loss on database crash is acceptable; exclude from
-- backups/exports. Access exclusively through owner-authorized API.
CREATE UNLOGGED TABLE private_pptx_imports (
  id uuid PRIMARY KEY,
  revision_id uuid NOT NULL UNIQUE REFERENCES deck_revisions(id) ON DELETE CASCADE,
  owner_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_version integer NOT NULL CHECK (source_version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 12582912),
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '24 hours')
);
CREATE INDEX private_pptx_imports_expiry ON private_pptx_imports(expires_at);
CREATE INDEX private_pptx_imports_owner ON private_pptx_imports(owner_user_id,expires_at);
