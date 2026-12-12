-- F002-02: additive authoring foundation. Never rewrite migrations 001-005.
-- NULL draft_version denotes historical F001 revisions; new authoring services
-- must explicitly create managed drafts with version 1 and a revision title.
-- Legacy ordinals/contents remain untouched. Owner/entitlement and expected
-- version checks on each HTTP mutation remain the responsibility of F002-03.
ALTER TABLE deck_revisions
  ADD COLUMN draft_version integer,
  ADD COLUMN revision_title text,
  ADD COLUMN source_revision_id uuid,
  ADD CONSTRAINT pf_authoring_shape CHECK (
    (draft_version IS NULL AND revision_title IS NULL AND source_revision_id IS NULL)
    OR (draft_version IS NOT NULL AND draft_version BETWEEN 1 AND 2147483647
        AND revision_title IS NOT NULL AND char_length(revision_title) BETWEEN 1 AND 200
        AND revision_title ~ '[^[:space:]]')
  ),
  ADD CONSTRAINT pf_revision_deck_scope UNIQUE (id,deck_id,room_id),
  ADD CONSTRAINT pf_revision_source_scope FOREIGN KEY (source_revision_id,deck_id,room_id)
    REFERENCES deck_revisions(id,deck_id,room_id);

ALTER TABLE slides ADD COLUMN template text NOT NULL DEFAULT 'content',
  ADD CONSTRAINT pf_slide_template CHECK (template IN ('title','content','quiz'));

-- These replace the existing trigger functions without changing their names,
-- permissions or attachment points. Keep the original F001 guards.
CREATE OR REPLACE FUNCTION pf_revision_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE n integer; first_ordinal integer; last_ordinal integer;
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.approved_at IS NOT NULL THEN RAISE EXCEPTION 'approve after creating slides' USING ERRCODE='23514'; END IF;
    IF NEW.draft_version IS NOT NULL AND NEW.draft_version<>1 THEN
      RAISE EXCEPTION 'new draft starts at version one' USING ERRCODE='23514';
    END IF;
    IF NEW.source_revision_id IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM deck_revisions s
        WHERE s.id=NEW.source_revision_id AND s.deck_id=NEW.deck_id AND s.room_id=NEW.room_id
          AND s.approved_at IS NOT NULL AND s.revision<NEW.revision) THEN
        RAISE EXCEPTION 'clone requires older approved revision in same deck and room' USING ERRCODE='23514';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.approved_at IS NOT NULL THEN RAISE EXCEPTION 'approved revision is immutable' USING ERRCODE='23514'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF NEW.id<>OLD.id OR NEW.deck_id<>OLD.deck_id OR NEW.room_id<>OLD.room_id
    OR NEW.revision<>OLD.revision OR NEW.source_revision_id IS DISTINCT FROM OLD.source_revision_id THEN
    RAISE EXCEPTION 'revision identity is immutable' USING ERRCODE='23514';
  END IF;
  IF OLD.draft_version IS NULL THEN
    IF NEW.draft_version IS NOT NULL OR NEW.revision_title IS NOT NULL THEN
      RAISE EXCEPTION 'legacy revision cannot be converted in place' USING ERRCODE='23514';
    END IF;
  ELSE
    IF NEW.draft_version IS NULL OR NEW.draft_version::bigint NOT IN (OLD.draft_version::bigint, OLD.draft_version::bigint+1) THEN
      RAISE EXCEPTION 'invalid draft version transition' USING ERRCODE='23514';
    END IF;
    IF NEW.revision_title IS DISTINCT FROM OLD.revision_title AND NEW.draft_version=OLD.draft_version THEN
      RAISE EXCEPTION 'title edit requires version advance' USING ERRCODE='23514';
    END IF;
    IF NEW.approved_at IS NOT NULL AND NEW.draft_version<>OLD.draft_version THEN
      RAISE EXCEPTION 'approve the saved version, not an unsaved edit' USING ERRCODE='23514';
    END IF;
  END IF;
  IF NEW.approved_at IS NOT NULL THEN
    SELECT count(*)::integer,min(ordinal),max(ordinal) INTO n,first_ordinal,last_ordinal
      FROM slides WHERE revision_id=OLD.id;
    IF n=0 THEN RAISE EXCEPTION 'cannot approve empty revision' USING ERRCODE='23514'; END IF;
    IF NEW.draft_version IS NOT NULL AND (n>60 OR first_ordinal<>1 OR last_ordinal<>n) THEN
      RAISE EXCEPTION 'managed revision must have contiguous ordinals 1..n' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION pf_slide_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rid uuid; approved timestamptz; managed_version integer;
BEGIN
  IF TG_OP='UPDATE' AND (NEW.id<>OLD.id OR NEW.revision_id<>OLD.revision_id) THEN
    RAISE EXCEPTION 'slide identity is immutable' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN rid:=OLD.revision_id; ELSE rid:=NEW.revision_id; END IF;
  SELECT approved_at,draft_version INTO approved,managed_version FROM deck_revisions WHERE id=rid FOR UPDATE;
  IF approved IS NOT NULL THEN RAISE EXCEPTION 'approved slide is immutable' USING ERRCODE='23514'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF managed_version IS NOT NULL AND (
    NEW.ordinal NOT BETWEEN 1 AND 60 OR char_length(NEW.title) NOT BETWEEN 1 AND 200
    OR NEW.title !~ '[^[:space:]]' OR char_length(NEW.body)>8000 OR char_length(NEW.speaker_notes)>8000
  ) THEN RAISE EXCEPTION 'managed slide exceeds content bounds' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;

-- Existing pf_asset_guard and pf_session_revision_guard remain unchanged.
-- A managed title is pinned with its revision, not mutable catalog metadata.
-- All service writes must lock parent revision FIRST, compare expected version,
-- and change all slide rows plus exactly one version advance in one transaction.
-- These DB guards are not a replacement for application authorization or CAS.
