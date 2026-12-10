-- Feature 001 foundation. Application authorization is still required on every request.
CREATE TABLE users (
  id uuid PRIMARY KEY,
  oidc_issuer text NOT NULL,
  oidc_subject text NOT NULL,
  teacher_entitled boolean NOT NULL DEFAULT false,
  UNIQUE (oidc_issuer, oidc_subject)
);
CREATE TABLE rooms (
  id uuid PRIMARY KEY,
  owner_user_id uuid NOT NULL REFERENCES users(id),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE decks (
  id uuid PRIMARY KEY,
  room_id uuid NOT NULL REFERENCES rooms(id),
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
  UNIQUE (id, room_id)
);
CREATE TABLE deck_revisions (
  id uuid PRIMARY KEY,
  deck_id uuid NOT NULL,
  room_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  approved_at timestamptz,
  FOREIGN KEY (deck_id,room_id) REFERENCES decks(id,room_id),
  UNIQUE (deck_id,revision),
  UNIQUE (id,room_id)
);
CREATE TABLE slides (
  id uuid PRIMARY KEY,
  revision_id uuid NOT NULL REFERENCES deck_revisions(id),
  ordinal integer NOT NULL CHECK (ordinal > 0),
  title text NOT NULL,
  body text NOT NULL,
  speaker_notes text NOT NULL DEFAULT '',
  UNIQUE (revision_id,ordinal),
  UNIQUE (id,revision_id)
);
CREATE TABLE assets (
  id uuid PRIMARY KEY,
  slide_id uuid NOT NULL REFERENCES slides(id),
  object_key text NOT NULL UNIQUE CHECK (length(object_key) > 0),
  media_type text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('image','pdf_page','attachment','thumbnail'))
);
CREATE TABLE sessions (
  id uuid PRIMARY KEY,
  room_id uuid NOT NULL REFERENCES rooms(id),
  deck_revision_id uuid NOT NULL,
  current_slide_id uuid NOT NULL,
  sequence bigint NOT NULL DEFAULT 0 CHECK (sequence BETWEEN 0 AND 9007199254740991),
  state text NOT NULL DEFAULT 'live' CHECK (state IN ('live','ended')),
  join_code_digest bytea NOT NULL UNIQUE CHECK (octet_length(join_code_digest)=32),
  join_expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  CHECK (join_expires_at > created_at),
  CHECK ((state='ended') = (ended_at IS NOT NULL)),
  FOREIGN KEY (deck_revision_id,room_id) REFERENCES deck_revisions(id,room_id),
  FOREIGN KEY (current_slide_id,deck_revision_id) REFERENCES slides(id,revision_id),
  UNIQUE (id,room_id),
  UNIQUE (id,deck_revision_id)
);
CREATE TABLE releases (
  session_id uuid NOT NULL,
  deck_revision_id uuid NOT NULL,
  slide_id uuid NOT NULL,
  released_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id,slide_id),
  FOREIGN KEY (session_id,deck_revision_id) REFERENCES sessions(id,deck_revision_id),
  FOREIGN KEY (slide_id,deck_revision_id) REFERENCES slides(id,revision_id)
);
-- Deferred constraint allows the initial session and its first release in one transaction.
ALTER TABLE sessions ADD CONSTRAINT sessions_current_is_released
  FOREIGN KEY (id,current_slide_id) REFERENCES releases(session_id,slide_id)
  DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE memberships (
  id uuid PRIMARY KEY,
  session_id uuid NOT NULL,
  room_id uuid NOT NULL,
  user_id uuid REFERENCES users(id),
  role text NOT NULL CHECK (role IN ('host','participant','projector')),
  display_name text NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 120),
  revoked_at timestamptz,
  CHECK (role <> 'host' OR user_id IS NOT NULL),
  FOREIGN KEY (session_id,room_id) REFERENCES sessions(id,room_id),
  UNIQUE (id,session_id),
  UNIQUE (id,session_id,role)
);
CREATE UNIQUE INDEX one_active_host_per_session ON memberships(session_id)
  WHERE role='host' AND revoked_at IS NULL;
CREATE UNIQUE INDEX one_active_user_membership ON memberships(session_id,user_id)
  WHERE user_id IS NOT NULL AND revoked_at IS NULL;
CREATE TABLE guest_credentials (
  id uuid PRIMARY KEY,
  membership_id uuid NOT NULL REFERENCES memberships(id),
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash)=32),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (expires_at > created_at)
);
CREATE TABLE command_receipts (
  session_id uuid NOT NULL REFERENCES sessions(id),
  command_id uuid NOT NULL,
  actor_membership_id uuid NOT NULL,
  actor_role text NOT NULL DEFAULT 'host' CHECK (actor_role='host'),
  payload_hash bytea NOT NULL CHECK (octet_length(payload_hash)=32),
  response_sequence bigint NOT NULL CHECK (response_sequence BETWEEN 0 AND 9007199254740991),
  response_slide_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id,command_id),
  FOREIGN KEY (actor_membership_id,session_id,actor_role) REFERENCES memberships(id,session_id,role),
  FOREIGN KEY (session_id,response_slide_id) REFERENCES releases(session_id,slide_id)
);
CREATE TABLE notes (
  session_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  member_role text NOT NULL DEFAULT 'participant' CHECK (member_role='participant'),
  slide_id uuid NOT NULL,
  body text NOT NULL CHECK (length(body) <= 50000),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id,membership_id,slide_id),
  FOREIGN KEY (membership_id,session_id,member_role) REFERENCES memberships(id,session_id,role),
  FOREIGN KEY (session_id,slide_id) REFERENCES releases(session_id,slide_id)
);
CREATE TABLE outbox (
  session_id uuid NOT NULL REFERENCES sessions(id),
  sequence bigint NOT NULL CHECK (sequence BETWEEN 0 AND 9007199254740991),
  event_type text NOT NULL CHECK (event_type IN ('session.changed','session.ended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  PRIMARY KEY (session_id,sequence,event_type)
);
CREATE INDEX pending_outbox ON outbox(created_at) WHERE published_at IS NULL;
CREATE INDEX sessions_room ON sessions(room_id);
CREATE INDEX memberships_session ON memberships(session_id);
CREATE INDEX assets_slide ON assets(slide_id);
-- The session service must verify teacher entitlement, ownership, approved revision,
-- immutable revision content, join expiry, credentials, and active session on every operation.
-- No public database/asset access or SQL authorization bypass is provided by this migration.
