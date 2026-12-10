-- Scope opaque credentials to a session and an explicitly non-host membership role.
ALTER TABLE guest_credentials ADD COLUMN session_id uuid;
ALTER TABLE guest_credentials ADD COLUMN member_role text;
UPDATE guest_credentials c SET session_id=m.session_id,member_role=m.role
  FROM memberships m WHERE m.id=c.membership_id;
ALTER TABLE guest_credentials ALTER COLUMN session_id SET NOT NULL;
ALTER TABLE guest_credentials ALTER COLUMN member_role SET NOT NULL;
ALTER TABLE guest_credentials ADD CONSTRAINT guest_role_not_host
  CHECK (member_role IN ('participant','projector'));
ALTER TABLE guest_credentials ADD CONSTRAINT guest_membership_scope
  FOREIGN KEY (membership_id,session_id,member_role)
  REFERENCES memberships(id,session_id,role);
CREATE INDEX guest_credentials_membership ON guest_credentials(membership_id);
CREATE TABLE join_attempt_windows (
  scope text NOT NULL CHECK (scope IN ('global','source')),
  key_digest bytea NOT NULL CHECK (octet_length(key_digest)=32),
  window_start timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts BETWEEN 1 AND 1201),
  PRIMARY KEY(scope,key_digest,window_start)
);
CREATE INDEX join_attempt_expiry ON join_attempt_windows(window_start);
-- The deployment maintenance job must delete expired buckets, e.g.
-- DELETE FROM join_attempt_windows WHERE window_start < now()-interval '24 hours';
-- Raw codes, tokens and network source addresses are not stored.
