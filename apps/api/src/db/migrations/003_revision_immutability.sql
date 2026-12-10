-- Freeze approved revisions, including all slide/asset metadata. Application
-- roles must not own tables or have DDL privileges in deployed environments.
CREATE FUNCTION pf_revision_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.approved_at IS NOT NULL THEN RAISE EXCEPTION 'approve after creating slides' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF OLD.approved_at IS NOT NULL THEN RAISE EXCEPTION 'approved revision is immutable' USING ERRCODE='23514'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF NEW.id<>OLD.id OR NEW.deck_id<>OLD.deck_id OR NEW.room_id<>OLD.room_id THEN
    RAISE EXCEPTION 'revision identity is immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.approved_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM slides WHERE revision_id=OLD.id) THEN
    RAISE EXCEPTION 'cannot approve empty revision' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pf_revision_guard BEFORE INSERT OR UPDATE OR DELETE ON deck_revisions
FOR EACH ROW EXECUTE FUNCTION pf_revision_guard();

CREATE FUNCTION pf_slide_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rid uuid; approved timestamptz;
BEGIN
  IF TG_OP='UPDATE' AND (NEW.id<>OLD.id OR NEW.revision_id<>OLD.revision_id) THEN
    RAISE EXCEPTION 'slide identity is immutable' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN rid:=OLD.revision_id; ELSE rid:=NEW.revision_id; END IF;
  SELECT approved_at INTO approved FROM deck_revisions WHERE id=rid FOR UPDATE;
  IF approved IS NOT NULL THEN RAISE EXCEPTION 'approved slide is immutable' USING ERRCODE='23514'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER pf_slide_guard BEFORE INSERT OR UPDATE OR DELETE ON slides
FOR EACH ROW EXECUTE FUNCTION pf_slide_guard();

CREATE FUNCTION pf_asset_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE sid uuid; approved timestamptz;
BEGIN
  IF TG_OP='UPDATE' AND (NEW.id<>OLD.id OR NEW.slide_id<>OLD.slide_id) THEN
    RAISE EXCEPTION 'asset identity is immutable' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN sid:=OLD.slide_id; ELSE sid:=NEW.slide_id; END IF;
  SELECT r.approved_at INTO approved FROM deck_revisions r JOIN slides s ON s.revision_id=r.id WHERE s.id=sid FOR UPDATE OF r;
  IF approved IS NOT NULL THEN RAISE EXCEPTION 'approved asset metadata is immutable' USING ERRCODE='23514'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER pf_asset_guard BEFORE INSERT OR UPDATE OR DELETE ON assets
FOR EACH ROW EXECUTE FUNCTION pf_asset_guard();

CREATE FUNCTION pf_session_revision_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.deck_revision_id<>OLD.deck_revision_id OR NEW.room_id<>OLD.room_id OR NEW.id<>OLD.id THEN
      RAISE EXCEPTION 'session revision is immutable' USING ERRCODE='23514';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM deck_revisions WHERE id=NEW.deck_revision_id AND room_id=NEW.room_id AND approved_at IS NOT NULL) THEN
      RAISE EXCEPTION 'session requires approved revision' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pf_session_revision_guard BEFORE INSERT OR UPDATE ON sessions
FOR EACH ROW EXECUTE FUNCTION pf_session_revision_guard();
