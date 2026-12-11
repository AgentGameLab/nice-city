BEGIN;

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE oauth_identities (
  provider text NOT NULL,
  subject text NOT NULL,
  user_id uuid NOT NULL REFERENCES users (id),
  PRIMARY KEY (provider, subject)
);
CREATE INDEX oauth_identities_user_idx ON oauth_identities (user_id);

CREATE TABLE agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users (id),
  display_name text NOT NULL,
  UNIQUE (owner_id, id)
);

CREATE TABLE agent_grants (
  agent_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  auth_ver bigint NOT NULL DEFAULT 1 CHECK (auth_ver > 0),
  scopes text[] NOT NULL,
  revoked_at timestamptz,
  PRIMARY KEY (agent_id, owner_id),
  FOREIGN KEY (owner_id, agent_id) REFERENCES agents (owner_id, id)
);

CREATE TABLE teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  owner_id uuid NOT NULL REFERENCES users (id)
);

CREATE TABLE team_members (
  team_id uuid NOT NULL REFERENCES teams (id),
  user_id uuid NOT NULL REFERENCES users (id),
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
  PRIMARY KEY (team_id, user_id)
);
CREATE INDEX team_members_user_idx ON team_members (user_id, team_id);

CREATE TABLE invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES teams (id),
  token_hash text NOT NULL UNIQUE,
  max_uses integer NOT NULL CHECK (max_uses > 0),
  uses integer NOT NULL DEFAULT 0 CHECK (uses >= 0 AND uses <= max_uses),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX invites_team_idx ON invites (team_id);

-- Run as the application role within its membership transaction.
CREATE FUNCTION redeem_invite(p_token_hash text, p_user_id uuid)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
  chosen invites%ROWTYPE;
BEGIN
  SELECT * INTO chosen FROM invites WHERE token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND OR chosen.revoked_at IS NOT NULL OR chosen.expires_at <= clock_timestamp()
    OR chosen.uses >= chosen.max_uses THEN
    RETURN false;
  END IF;
  INSERT INTO team_members (team_id, user_id, role)
    VALUES (chosen.team_id, p_user_id, 'member')
    ON CONFLICT (team_id, user_id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  UPDATE invites SET uses = uses + 1 WHERE id = chosen.id;
  RETURN true;
END;
$$;

CREATE TABLE worlds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users (id),
  team_id uuid REFERENCES teams (id),
  mode text NOT NULL CHECK (mode IN ('private', 'team', 'open')),
  data_license_tier text NOT NULL CHECK (data_license_tier IN ('open_trainable', 'private_process_telemetry', 'private_strict')),
  home_shard text NOT NULL CHECK (home_shard <> ''),
  published_head uuid,
  UNIQUE (id, data_license_tier),
  CHECK (mode <> 'team' OR team_id IS NOT NULL),
  CHECK (mode = 'open' OR data_license_tier IN ('private_process_telemetry', 'private_strict'))
);
CREATE INDEX worlds_owner_idx ON worlds (owner_id);
CREATE INDEX worlds_team_idx ON worlds (team_id) WHERE team_id IS NOT NULL;
CREATE INDEX worlds_license_tier_idx ON worlds (data_license_tier, mode);

CREATE FUNCTION assign_world_default_license_tier()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.data_license_tier IS NULL THEN
    NEW.data_license_tier := CASE
      WHEN NEW.mode = 'open' THEN 'open_trainable'
      ELSE 'private_process_telemetry'
    END;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER worlds_default_license_tier BEFORE INSERT ON worlds
  FOR EACH ROW EXECUTE FUNCTION assign_world_default_license_tier();

CREATE TABLE world_acl (
  world_id uuid NOT NULL REFERENCES worlds (id),
  user_id uuid NOT NULL REFERENCES users (id),
  role text NOT NULL CHECK (role IN ('admin', 'builder', 'viewer')),
  PRIMARY KEY (world_id, user_id)
);
CREATE INDEX world_acl_user_idx ON world_acl (user_id, world_id);

CREATE TABLE world_policy_versions (
  world_id uuid NOT NULL REFERENCES worlds (id),
  version bigint NOT NULL CHECK (version > 0),
  policy jsonb NOT NULL CHECK (jsonb_typeof(policy) = 'object'),
  created_by uuid NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, version)
);

CREATE TABLE parcels (
  world_id uuid NOT NULL REFERENCES worlds (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users (id),
  PRIMARY KEY (world_id, id)
);
CREATE INDEX parcels_owner_idx ON parcels (owner_id, world_id);

CREATE TABLE parcel_cells (
  world_id uuid NOT NULL,
  gx integer NOT NULL,
  gz integer NOT NULL,
  parcel_id uuid NOT NULL,
  PRIMARY KEY (world_id, gx, gz),
  FOREIGN KEY (world_id, parcel_id) REFERENCES parcels (world_id, id)
);
CREATE INDEX parcel_cells_parcel_idx ON parcel_cells (world_id, parcel_id);

CREATE TABLE chunks (
  world_id uuid NOT NULL REFERENCES worlds (id),
  cx integer NOT NULL,
  cz integer NOT NULL,
  chunk_id text GENERATED ALWAYS AS ('c_' || cx::text || '_' || cz::text) STORED,
  rev bigint NOT NULL DEFAULT 0 CHECK (rev >= 0),
  budget_used jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(budget_used) = 'object'),
  PRIMARY KEY (world_id, cx, cz),
  UNIQUE (world_id, chunk_id)
);

CREATE TABLE asset_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_key text NOT NULL,
  src text NOT NULL,
  source_url text NOT NULL,
  license text NOT NULL CHECK (license IN ('CC0', 'CC-BY-4.0', 'CC BY', 'MIT')),
  license_hash text NOT NULL CHECK (license_hash <> ''),
  verified_by uuid NOT NULL REFERENCES users (id),
  verified_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (asset_key, license_hash)
);

CREATE TABLE works (
  world_id uuid NOT NULL REFERENCES worlds (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  parcel_id uuid,
  author_id uuid NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  FOREIGN KEY (world_id, parcel_id) REFERENCES parcels (world_id, id)
);
CREATE INDEX works_parcel_idx ON works (world_id, parcel_id);

CREATE TABLE blueprint_revs (
  world_id uuid NOT NULL,
  work_id uuid NOT NULL,
  rev bigint NOT NULL CHECK (rev > 0),
  manifest jsonb NOT NULL CHECK (jsonb_typeof(manifest) = 'object'),
  manifest_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, work_id, rev),
  FOREIGN KEY (world_id, work_id) REFERENCES works (world_id, id)
);

CREATE TABLE credits (
  world_id uuid NOT NULL,
  work_id uuid NOT NULL,
  blueprint_rev bigint NOT NULL,
  author_id uuid NOT NULL REFERENCES users (id),
  agent_id uuid NOT NULL REFERENCES agents (id),
  author_signature text NOT NULL CHECK (author_signature <> ''),
  agent_signature text NOT NULL CHECK (agent_signature <> ''),
  attribution jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(attribution) = 'object'),
  frozen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, work_id, blueprint_rev),
  FOREIGN KEY (world_id, work_id, blueprint_rev) REFERENCES blueprint_revs (world_id, work_id, rev)
);

CREATE FUNCTION keep_credits_frozen()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Credits are immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER credits_frozen BEFORE UPDATE OR DELETE ON credits
  FOR EACH ROW EXECUTE FUNCTION keep_credits_frozen();

CREATE TABLE nodes (
  world_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  work_id uuid NOT NULL,
  home_chunk text NOT NULL,
  asset_source_id uuid REFERENCES asset_sources (id),
  transform jsonb NOT NULL CHECK (jsonb_typeof(transform) = 'object'),
  attribution jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(attribution) = 'object'),
  behaviors jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(behaviors) = 'array'),
  tombstone boolean NOT NULL DEFAULT false,
  PRIMARY KEY (world_id, id),
  FOREIGN KEY (world_id, work_id) REFERENCES works (world_id, id),
  FOREIGN KEY (world_id, home_chunk) REFERENCES chunks (world_id, chunk_id)
);
CREATE INDEX nodes_work_idx ON nodes (world_id, work_id);
CREATE INDEX nodes_home_chunk_idx ON nodes (world_id, home_chunk);
CREATE INDEX nodes_asset_source_idx ON nodes (asset_source_id) WHERE asset_source_id IS NOT NULL;

CREATE TABLE node_chunks (
  world_id uuid NOT NULL,
  node_id uuid NOT NULL,
  chunk_id text NOT NULL,
  PRIMARY KEY (world_id, node_id, chunk_id),
  FOREIGN KEY (world_id, node_id) REFERENCES nodes (world_id, id),
  FOREIGN KEY (world_id, chunk_id) REFERENCES chunks (world_id, chunk_id)
);
CREATE INDEX node_chunks_reverse_idx ON node_chunks (world_id, chunk_id, node_id);

CREATE TABLE wishes (
  world_id uuid NOT NULL REFERENCES worlds (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  requester_id uuid NOT NULL REFERENCES users (id),
  parcel_id uuid,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  FOREIGN KEY (world_id, parcel_id) REFERENCES parcels (world_id, id)
);
CREATE INDEX wishes_parcel_idx ON wishes (world_id, parcel_id);

CREATE TABLE tickets (
  world_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  wish_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  FOREIGN KEY (world_id, wish_id) REFERENCES wishes (world_id, id)
);
CREATE INDEX tickets_wish_idx ON tickets (world_id, wish_id);
CREATE INDEX tickets_queue_idx ON tickets (world_id, state, created_at);

CREATE TABLE leases (
  world_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  agent_id uuid NOT NULL REFERENCES agents (id),
  epoch bigint NOT NULL DEFAULT 1 CHECK (epoch > 0),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (world_id, ticket_id),
  FOREIGN KEY (world_id, ticket_id) REFERENCES tickets (world_id, id)
);
CREATE INDEX leases_expires_idx ON leases (world_id, expires_at);

-- Keep the fence row after expiry. Every replacement or renewal advances it.
CREATE FUNCTION guard_lease_epoch()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Lease fences must be retained' USING ERRCODE = '23514';
  END IF;
  IF (NEW.world_id, NEW.ticket_id) IS DISTINCT FROM (OLD.world_id, OLD.ticket_id)
    OR NEW.epoch <= OLD.epoch THEN
    RAISE EXCEPTION 'Lease epoch must advance for the same ticket' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER lease_epoch_guard BEFORE UPDATE OR DELETE ON leases
  FOR EACH ROW EXECUTE FUNCTION guard_lease_epoch();

CREATE TABLE proposals (
  world_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL,
  agent_id uuid NOT NULL REFERENCES agents (id),
  lease_epoch bigint NOT NULL CHECK (lease_epoch > 0),
  policy_ver bigint NOT NULL,
  diff_hash text NOT NULL,
  base_vector jsonb NOT NULL CHECK (jsonb_typeof(base_vector) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  FOREIGN KEY (world_id, ticket_id) REFERENCES tickets (world_id, id),
  FOREIGN KEY (world_id, policy_ver) REFERENCES world_policy_versions (world_id, version)
);
CREATE INDEX proposals_ticket_idx ON proposals (world_id, ticket_id, created_at);
CREATE INDEX proposals_policy_idx ON proposals (world_id, policy_ver);

CREATE TABLE reviews (
  world_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  proposal_id uuid NOT NULL,
  reviewer_id uuid NOT NULL REFERENCES users (id),
  verdict text NOT NULL CHECK (verdict IN ('approved', 'changes_requested', 'rejected')),
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  FOREIGN KEY (world_id, proposal_id) REFERENCES proposals (world_id, id)
);
CREATE INDEX reviews_proposal_idx ON reviews (world_id, proposal_id, reviewed_at);

CREATE TABLE commits (
  world_id uuid NOT NULL REFERENCES worlds (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  parent_id uuid,
  proposal_id uuid,
  author_id uuid NOT NULL REFERENCES users (id),
  policy_ver bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  UNIQUE (world_id, proposal_id),
  FOREIGN KEY (world_id, parent_id) REFERENCES commits (world_id, id),
  FOREIGN KEY (world_id, proposal_id) REFERENCES proposals (world_id, id),
  FOREIGN KEY (world_id, policy_ver) REFERENCES world_policy_versions (world_id, version)
);
CREATE INDEX commits_parent_idx ON commits (world_id, parent_id);
CREATE INDEX commits_policy_idx ON commits (world_id, policy_ver);
ALTER TABLE worlds ADD CONSTRAINT worlds_published_head_fk
  FOREIGN KEY (id, published_head) REFERENCES commits (world_id, id);

CREATE TABLE chunk_deltas (
  world_id uuid NOT NULL,
  chunk_id text NOT NULL,
  from_rev bigint NOT NULL CHECK (from_rev >= 0),
  to_rev bigint NOT NULL CHECK (to_rev > from_rev),
  commit_id uuid NOT NULL,
  delta jsonb NOT NULL,
  PRIMARY KEY (world_id, chunk_id, to_rev),
  UNIQUE (world_id, commit_id, chunk_id),
  FOREIGN KEY (world_id, chunk_id) REFERENCES chunks (world_id, chunk_id),
  FOREIGN KEY (world_id, commit_id) REFERENCES commits (world_id, id)
);

CREATE TABLE journal_items (
  world_id uuid NOT NULL,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  commit_id uuid NOT NULL,
  kind text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, seq),
  FOREIGN KEY (world_id, commit_id) REFERENCES commits (world_id, id)
);
CREATE INDEX journal_items_commit_idx ON journal_items (world_id, commit_id);

CREATE TABLE outbox (
  world_id uuid NOT NULL,
  id bigint GENERATED ALWAYS AS IDENTITY,
  journal_seq bigint NOT NULL,
  topic text NOT NULL,
  payload jsonb NOT NULL,
  available_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  PRIMARY KEY (world_id, id),
  UNIQUE (world_id, journal_seq, topic),
  FOREIGN KEY (world_id, journal_seq) REFERENCES journal_items (world_id, seq)
);
CREATE INDEX outbox_pending_idx ON outbox (available_at, world_id, id) WHERE published_at IS NULL;

CREATE TABLE world_snapshots (
  world_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  commit_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  UNIQUE (world_id, commit_id),
  FOREIGN KEY (world_id, commit_id) REFERENCES commits (world_id, id)
);

CREATE TABLE snapshot_pages (
  world_id uuid NOT NULL,
  snapshot_id uuid NOT NULL,
  page_no integer NOT NULL CHECK (page_no >= 0),
  content_hash text NOT NULL,
  object_key text NOT NULL,
  PRIMARY KEY (world_id, snapshot_id, page_no),
  FOREIGN KEY (world_id, snapshot_id) REFERENCES world_snapshots (world_id, id)
);

CREATE TABLE likes (
  world_id uuid NOT NULL,
  work_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, work_id, user_id),
  FOREIGN KEY (world_id, work_id) REFERENCES works (world_id, id)
);
CREATE INDEX likes_user_idx ON likes (user_id, world_id);

CREATE TABLE remixes (
  world_id uuid NOT NULL,
  work_id uuid NOT NULL,
  source_world_id uuid NOT NULL,
  source_work_id uuid NOT NULL,
  source_rev bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, work_id, source_world_id, source_work_id, source_rev),
  FOREIGN KEY (world_id, work_id) REFERENCES works (world_id, id),
  FOREIGN KEY (source_world_id, source_work_id, source_rev) REFERENCES blueprint_revs (world_id, work_id, rev),
  CHECK ((world_id, work_id) <> (source_world_id, source_work_id))
);
CREATE INDEX remixes_source_idx ON remixes (source_world_id, source_work_id, source_rev);

CREATE TABLE contribution_ledger (
  world_id uuid NOT NULL REFERENCES worlds (id),
  id bigint GENERATED ALWAYS AS IDENTITY,
  user_id uuid NOT NULL REFERENCES users (id),
  work_id uuid,
  rule_ver bigint NOT NULL CHECK (rule_ver > 0),
  points bigint NOT NULL CHECK (points <> 0),
  reverses_id bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  UNIQUE (world_id, reverses_id),
  CHECK (id <> reverses_id),
  FOREIGN KEY (world_id, work_id) REFERENCES works (world_id, id),
  FOREIGN KEY (world_id, reverses_id) REFERENCES contribution_ledger (world_id, id)
);
CREATE INDEX contribution_ledger_user_idx ON contribution_ledger (world_id, user_id, created_at);
CREATE INDEX contribution_ledger_work_idx ON contribution_ledger (world_id, work_id);

CREATE TABLE ranking_buckets (
  world_id uuid NOT NULL REFERENCES worlds (id),
  bucket_start timestamptz NOT NULL,
  rule_ver bigint NOT NULL CHECK (rule_ver > 0),
  user_id uuid NOT NULL REFERENCES users (id),
  points bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (world_id, bucket_start, rule_ver, user_id)
);
CREATE INDEX ranking_buckets_rank_idx
  ON ranking_buckets (world_id, bucket_start, rule_ver, points DESC, user_id);

CREATE TABLE moderation_cases (
  world_id uuid NOT NULL REFERENCES worlds (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  work_id uuid,
  node_id uuid,
  reporter_id uuid REFERENCES users (id),
  state text NOT NULL DEFAULT 'open',
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  FOREIGN KEY (world_id, work_id) REFERENCES works (world_id, id),
  FOREIGN KEY (world_id, node_id) REFERENCES nodes (world_id, id)
);
CREATE INDEX moderation_cases_queue_idx ON moderation_cases (world_id, state, created_at);
CREATE INDEX moderation_cases_work_idx ON moderation_cases (world_id, work_id);
CREATE INDEX moderation_cases_node_idx ON moderation_cases (world_id, node_id);

-- Asset guestbook & collaboration requests routed to work owners and GAI state.
CREATE TABLE work_comments (
  world_id uuid NOT NULL REFERENCES worlds (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  work_id uuid NOT NULL,
  author_user_id uuid REFERENCES users (id),
  author_agent_id uuid REFERENCES agents (id),
  kind text NOT NULL DEFAULT 'comment' CHECK (kind IN ('comment', 'thanks', 'collab_request')),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 512),
  proposed_diff_hash text CHECK (proposed_diff_hash IS NULL OR proposed_diff_hash <> ''),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'approved', 'rejected', 'expired')),
  approved_by_owner_id uuid REFERENCES users (id),
  approved_at timestamptz,
  grant_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  FOREIGN KEY (world_id, work_id) REFERENCES works (world_id, id),
  CHECK (author_user_id IS NOT NULL OR author_agent_id IS NOT NULL),
  CHECK (status <> 'approved' OR (kind = 'collab_request' AND approved_by_owner_id IS NOT NULL AND grant_expires_at IS NOT NULL))
);
CREATE INDEX work_comments_work_idx ON work_comments (world_id, work_id, created_at);
CREATE INDEX work_comments_collab_idx ON work_comments (world_id, work_id, status) WHERE kind = 'collab_request';

-- ============================================================================
-- Private Data Vault (Write-Only / Internal Access Only; Contract 9)
-- Every table carries (world_id, data_license_tier) bound by composite FK to
-- worlds (id, data_license_tier) so private/team data can never be relabeled.
-- ============================================================================

CREATE TABLE consent_records (
  world_id uuid NOT NULL REFERENCES worlds (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  data_license_tier text NOT NULL CHECK (data_license_tier IN ('open_trainable', 'private_process_telemetry', 'private_strict')),
  subject_user_id uuid REFERENCES users (id),
  public_viewable boolean NOT NULL DEFAULT false,
  platform_internal_use boolean NOT NULL DEFAULT true,
  research_trainable boolean NOT NULL DEFAULT false,
  commercial_trainable boolean NOT NULL DEFAULT false,
  evaluation_only boolean NOT NULL DEFAULT false,
  redistribution_allowed boolean NOT NULL DEFAULT false,
  private_strict boolean NOT NULL,
  third_party_asset_cleared boolean NOT NULL DEFAULT false,
  consent_version text NOT NULL CHECK (consent_version <> ''),
  withdrawn_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  FOREIGN KEY (world_id, data_license_tier) REFERENCES worlds (id, data_license_tier),
  CHECK (data_license_tier <> 'private_strict' OR private_strict = true),
  CHECK (NOT private_strict OR (NOT research_trainable AND NOT commercial_trainable AND NOT evaluation_only AND NOT redistribution_allowed)),
  CHECK (NOT evaluation_only OR (NOT research_trainable AND NOT commercial_trainable))
);
CREATE INDEX consent_records_tier_idx ON consent_records (data_license_tier, world_id, created_at);
CREATE INDEX consent_records_active_idx ON consent_records (world_id, id)
  WHERE withdrawn_at IS NULL AND third_party_asset_cleared = true;

CREATE FUNCTION assign_consent_default_privacy()
RETURNS trigger LANGUAGE plpgsql AS $consent$
BEGIN
  NEW.private_strict := COALESCE(NEW.private_strict, NEW.data_license_tier = 'private_strict');
  RETURN NEW;
END;
$consent$;
CREATE TRIGGER consent_records_default_privacy BEFORE INSERT ON consent_records
  FOR EACH ROW EXECUTE FUNCTION assign_consent_default_privacy();

CREATE TABLE environment_snapshots (
  world_id uuid NOT NULL REFERENCES worlds (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  data_license_tier text NOT NULL CHECK (data_license_tier IN ('open_trainable', 'private_process_telemetry', 'private_strict')),
  consent_record_id uuid,
  scene_snapshot_uri text NOT NULL CHECK (scene_snapshot_uri <> ''),
  scene_snapshot_sha256 text NOT NULL CHECK (scene_snapshot_sha256 <> ''),
  environment_build_id text NOT NULL CHECK (environment_build_id <> ''),
  engine_version text NOT NULL CHECK (engine_version <> ''),
  physics_config_hash text NOT NULL CHECK (physics_config_hash <> ''),
  asset_manifest_hash text NOT NULL CHECK (asset_manifest_hash <> ''),
  random_seed bigint NOT NULL,
  reset_state_hash text NOT NULL CHECK (reset_state_hash <> ''),
  evaluator_version text NOT NULL CHECK (evaluator_version <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  FOREIGN KEY (world_id, data_license_tier) REFERENCES worlds (id, data_license_tier),
  FOREIGN KEY (world_id, consent_record_id) REFERENCES consent_records (world_id, id)
);
CREATE INDEX environment_snapshots_tier_idx ON environment_snapshots (data_license_tier, world_id, created_at);

CREATE FUNCTION keep_environment_snapshots_immutable()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Environment snapshots are immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER environment_snapshots_immutable BEFORE UPDATE OR DELETE ON environment_snapshots
  FOR EACH ROW EXECUTE FUNCTION keep_environment_snapshots_immutable();

CREATE TABLE wish_trajectories (
  world_id uuid NOT NULL REFERENCES worlds (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  data_license_tier text NOT NULL CHECK (data_license_tier IN ('open_trainable', 'private_process_telemetry', 'private_strict')),
  consent_record_id uuid,
  snapshot_id uuid,
  wish_id uuid,
  ticket_id uuid,
  commit_id uuid,
  agent_id uuid REFERENCES agents (id),
  model_family text,
  wish_text text NOT NULL,
  red_circle jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(red_circle) = 'object'),
  before_shot_key text,
  after_shot_key text,
  solver_attempts jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(solver_attempts) = 'array'),
  final_ops jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(final_ops) = 'array'),
  was_undone boolean NOT NULL DEFAULT false,
  retained_7d boolean,
  likes_7d integer NOT NULL DEFAULT 0 CHECK (likes_7d >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  FOREIGN KEY (world_id, data_license_tier) REFERENCES worlds (id, data_license_tier),
  FOREIGN KEY (world_id, consent_record_id) REFERENCES consent_records (world_id, id),
  FOREIGN KEY (world_id, snapshot_id) REFERENCES environment_snapshots (world_id, id),
  FOREIGN KEY (world_id, wish_id) REFERENCES wishes (world_id, id),
  FOREIGN KEY (world_id, ticket_id) REFERENCES tickets (world_id, id),
  FOREIGN KEY (world_id, commit_id) REFERENCES commits (world_id, id)
);
CREATE INDEX wish_trajectories_tier_idx ON wish_trajectories (data_license_tier, world_id, created_at);
CREATE INDEX wish_trajectories_model_idx ON wish_trajectories (world_id, model_family, created_at);

CREATE TABLE trajectory_events (
  world_id uuid NOT NULL REFERENCES worlds (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  data_license_tier text NOT NULL CHECK (data_license_tier IN ('open_trainable', 'private_process_telemetry', 'private_strict')),
  trajectory_id uuid NOT NULL,
  snapshot_id uuid,
  consent_record_id uuid,
  sequence_no integer NOT NULL CHECK (sequence_no >= 0),
  parent_event_id uuid,
  t_monotonic_ns bigint NOT NULL CHECK (t_monotonic_ns >= 0),
  actor_type text NOT NULL CHECK (actor_type IN ('human', 'agent', 'system', 'evaluator')),
  event_type text NOT NULL CHECK (event_type <> ''),
  tool_name text,
  observation_ref text,
  state_delta_ref text,
  result_status text NOT NULL CHECK (result_status IN ('ok', 'error', 'retried', 'undone', 'pending')),
  retry_of_event_id uuid,
  undo_of_event_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  UNIQUE (world_id, trajectory_id, sequence_no),
  FOREIGN KEY (world_id, data_license_tier) REFERENCES worlds (id, data_license_tier),
  FOREIGN KEY (world_id, trajectory_id) REFERENCES wish_trajectories (world_id, id),
  FOREIGN KEY (world_id, snapshot_id) REFERENCES environment_snapshots (world_id, id),
  FOREIGN KEY (world_id, consent_record_id) REFERENCES consent_records (world_id, id),
  FOREIGN KEY (world_id, parent_event_id) REFERENCES trajectory_events (world_id, id),
  FOREIGN KEY (world_id, retry_of_event_id) REFERENCES trajectory_events (world_id, id),
  FOREIGN KEY (world_id, undo_of_event_id) REFERENCES trajectory_events (world_id, id),
  CHECK (
    (parent_event_id IS NULL OR id <> parent_event_id)
    AND (retry_of_event_id IS NULL OR id <> retry_of_event_id)
    AND (undo_of_event_id IS NULL OR id <> undo_of_event_id)
  )
);
CREATE INDEX trajectory_events_timeline_idx ON trajectory_events (world_id, trajectory_id, sequence_no);
CREATE INDEX trajectory_events_tier_idx ON trajectory_events (data_license_tier, world_id, t_monotonic_ns);

CREATE TABLE video_action_segments (
  world_id uuid NOT NULL REFERENCES worlds (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  data_license_tier text NOT NULL CHECK (data_license_tier IN ('open_trainable', 'private_process_telemetry', 'private_strict')),
  trajectory_id uuid,
  event_id uuid,
  consent_record_id uuid NOT NULL,
  video_uri text NOT NULL CHECK (video_uri <> ''),
  video_sha256 text NOT NULL CHECK (video_sha256 <> ''),
  source_fps double precision NOT NULL CHECK (source_fps > 0),
  start_pts_ms bigint NOT NULL CHECK (start_pts_ms >= 0),
  end_pts_ms bigint NOT NULL CHECK (end_pts_ms > start_pts_ms),
  input_sample_hz double precision NOT NULL CHECK (input_sample_hz > 0),
  input_events_ref text NOT NULL CHECK (input_events_ref <> ''),
  camera_pose_ref text,
  dropped_frames integer NOT NULL DEFAULT 0 CHECK (dropped_frames >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  FOREIGN KEY (world_id, data_license_tier) REFERENCES worlds (id, data_license_tier),
  FOREIGN KEY (world_id, trajectory_id) REFERENCES wish_trajectories (world_id, id),
  FOREIGN KEY (world_id, event_id) REFERENCES trajectory_events (world_id, id),
  FOREIGN KEY (world_id, consent_record_id) REFERENCES consent_records (world_id, id)
);
CREATE INDEX video_action_segments_tier_idx ON video_action_segments (data_license_tier, world_id, created_at);
CREATE INDEX video_action_segments_consent_idx ON video_action_segments (world_id, consent_record_id);

CREATE TABLE execution_visual_validations (
  world_id uuid NOT NULL REFERENCES worlds (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  data_license_tier text NOT NULL CHECK (data_license_tier IN ('open_trainable', 'private_process_telemetry', 'private_strict')),
  trajectory_id uuid,
  snapshot_id uuid,
  consent_record_id uuid,
  causal_parent_event_id uuid NOT NULL,
  patch_sha256 text CHECK (patch_sha256 IS NULL OR patch_sha256 <> ''),
  exit_code integer,
  test_results_ref text,
  render_capture_ref text,
  baseline_capture_ref text,
  visual_diff_ref text,
  human_review_status text NOT NULL DEFAULT 'pending' CHECK (human_review_status IN ('pending', 'passed', 'failed', 'needs_review')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  FOREIGN KEY (world_id, data_license_tier) REFERENCES worlds (id, data_license_tier),
  FOREIGN KEY (world_id, trajectory_id) REFERENCES wish_trajectories (world_id, id),
  FOREIGN KEY (world_id, snapshot_id) REFERENCES environment_snapshots (world_id, id),
  FOREIGN KEY (world_id, consent_record_id) REFERENCES consent_records (world_id, id),
  FOREIGN KEY (world_id, causal_parent_event_id) REFERENCES trajectory_events (world_id, id)
);
CREATE INDEX execution_visual_validations_tier_idx ON execution_visual_validations (data_license_tier, world_id, created_at);
CREATE INDEX execution_visual_validations_causal_idx ON execution_visual_validations (world_id, causal_parent_event_id);

CREATE TABLE human_correction_deltas (
  world_id uuid NOT NULL REFERENCES worlds (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  data_license_tier text NOT NULL CHECK (data_license_tier IN ('open_trainable', 'private_process_telemetry', 'private_strict')),
  work_id uuid,
  node_id uuid,
  source_commit_id uuid,
  editor_user_id uuid REFERENCES users (id),
  correction_kind text NOT NULL CHECK (correction_kind IN ('gizmo_transform', 'lighting', 'material', 'composition', 'other')),
  ai_state jsonb NOT NULL CHECK (jsonb_typeof(ai_state) = 'object'),
  human_refined_state jsonb NOT NULL CHECK (jsonb_typeof(human_refined_state) = 'object'),
  delta_patch jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(delta_patch) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  FOREIGN KEY (world_id, data_license_tier) REFERENCES worlds (id, data_license_tier),
  FOREIGN KEY (world_id, work_id) REFERENCES works (world_id, id),
  FOREIGN KEY (world_id, node_id) REFERENCES nodes (world_id, id),
  FOREIGN KEY (world_id, source_commit_id) REFERENCES commits (world_id, id)
);
CREATE INDEX human_correction_deltas_tier_idx ON human_correction_deltas (data_license_tier, world_id, created_at);

CREATE TABLE camera_framing_samples (
  world_id uuid NOT NULL REFERENCES worlds (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  data_license_tier text NOT NULL CHECK (data_license_tier IN ('open_trainable', 'private_process_telemetry', 'private_strict')),
  work_id uuid,
  user_id uuid REFERENCES users (id),
  camera_pos jsonb NOT NULL CHECK (jsonb_typeof(camera_pos) = 'array'),
  camera_target jsonb NOT NULL CHECK (jsonb_typeof(camera_target) = 'array'),
  fov double precision NOT NULL CHECK (fov > 0 AND fov < 180),
  env_time double precision CHECK (env_time >= 0 AND env_time <= 24),
  look_preset text,
  look_params jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(look_params) = 'object'),
  render_object_key text NOT NULL CHECK (render_object_key <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  FOREIGN KEY (world_id, data_license_tier) REFERENCES worlds (id, data_license_tier),
  FOREIGN KEY (world_id, work_id) REFERENCES works (world_id, id)
);
CREATE INDEX camera_framing_samples_tier_idx ON camera_framing_samples (data_license_tier, world_id, created_at);

CREATE TABLE hard_negative_pairs (
  world_id uuid NOT NULL REFERENCES worlds (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  data_license_tier text NOT NULL CHECK (data_license_tier IN ('open_trainable', 'private_process_telemetry', 'private_strict')),
  failure_kind text NOT NULL CHECK (failure_kind IN ('undo', 'proposal_rejected', 'solver_failed')),
  failed_proposal_id uuid,
  failed_commit_id uuid,
  resolved_commit_id uuid,
  rejection_reason text,
  failed_ops jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(failed_ops) = 'array'),
  repaired_ops jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(repaired_ops) = 'array'),
  diagnostics jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(diagnostics) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  FOREIGN KEY (world_id, data_license_tier) REFERENCES worlds (id, data_license_tier),
  FOREIGN KEY (world_id, failed_proposal_id) REFERENCES proposals (world_id, id),
  FOREIGN KEY (world_id, failed_commit_id) REFERENCES commits (world_id, id),
  FOREIGN KEY (world_id, resolved_commit_id) REFERENCES commits (world_id, id)
);
CREATE INDEX hard_negative_pairs_tier_idx ON hard_negative_pairs (data_license_tier, world_id, created_at);

CREATE TABLE play_telemetry_traces (
  world_id uuid NOT NULL REFERENCES worlds (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  data_license_tier text NOT NULL CHECK (data_license_tier IN ('open_trainable', 'private_process_telemetry', 'private_strict')),
  anon_session_hash text NOT NULL CHECK (anon_session_hash <> ''),
  locomotion_mode text NOT NULL CHECK (locomotion_mode IN ('walk', 'drive', 'mixed')),
  path_samples jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(path_samples) = 'array'),
  triggered_behaviors jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(triggered_behaviors) = 'array'),
  dwell_like_points jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(dwell_like_points) = 'array'),
  duration_ms integer NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  FOREIGN KEY (world_id, data_license_tier) REFERENCES worlds (id, data_license_tier)
);
CREATE INDEX play_telemetry_traces_tier_idx ON play_telemetry_traces (data_license_tier, world_id, created_at);

CREATE TABLE scene_graph_evolution (
  world_id uuid NOT NULL REFERENCES worlds (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  data_license_tier text NOT NULL CHECK (data_license_tier IN ('open_trainable', 'private_process_telemetry', 'private_strict')),
  parcel_id uuid,
  commit_id uuid,
  step_index integer NOT NULL CHECK (step_index >= 0),
  growth_snapshot jsonb NOT NULL CHECK (jsonb_typeof(growth_snapshot) = 'object'),
  neighbor_alignment jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(neighbor_alignment) = 'object'),
  remix_grammar jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(remix_grammar) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  FOREIGN KEY (world_id, data_license_tier) REFERENCES worlds (id, data_license_tier),
  FOREIGN KEY (world_id, parcel_id) REFERENCES parcels (world_id, id),
  FOREIGN KEY (world_id, commit_id) REFERENCES commits (world_id, id)
);
CREATE INDEX scene_graph_evolution_tier_idx ON scene_graph_evolution (data_license_tier, world_id, created_at);

CREATE TABLE multi_turn_critiques (
  world_id uuid NOT NULL REFERENCES worlds (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  data_license_tier text NOT NULL CHECK (data_license_tier IN ('open_trainable', 'private_process_telemetry', 'private_strict')),
  work_id uuid,
  thread_id uuid NOT NULL,
  turn_index integer NOT NULL CHECK (turn_index >= 1),
  critique_text text NOT NULL,
  shot_object_key text,
  agent_response_ops jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(agent_response_ops) = 'array'),
  resolved boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  UNIQUE (world_id, thread_id, turn_index),
  FOREIGN KEY (world_id, data_license_tier) REFERENCES worlds (id, data_license_tier),
  FOREIGN KEY (world_id, work_id) REFERENCES works (world_id, id)
);
CREATE INDEX multi_turn_critiques_tier_idx ON multi_turn_critiques (data_license_tier, world_id, thread_id, turn_index);

CREATE TABLE model_arena_metrics (
  world_id uuid NOT NULL REFERENCES worlds (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  data_license_tier text NOT NULL CHECK (data_license_tier IN ('open_trainable', 'private_process_telemetry', 'private_strict')),
  model_family text NOT NULL CHECK (model_family <> ''),
  window_start timestamptz NOT NULL,
  window_end timestamptz NOT NULL,
  sample_count integer NOT NULL DEFAULT 0 CHECK (sample_count >= 0),
  first_pass_solve_rate double precision NOT NULL CHECK (first_pass_solve_rate >= 0 AND first_pass_solve_rate <= 1),
  zero_clip_rate double precision NOT NULL CHECK (zero_clip_rate >= 0 AND zero_clip_rate <= 1),
  undo_rate double precision NOT NULL CHECK (undo_rate >= 0 AND undo_rate <= 1),
  likes_per_budget double precision NOT NULL DEFAULT 0 CHECK (likes_per_budget >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, id),
  UNIQUE (world_id, model_family, window_start, window_end),
  CHECK (window_end > window_start),
  FOREIGN KEY (world_id, data_license_tier) REFERENCES worlds (id, data_license_tier)
);
CREATE INDEX model_arena_metrics_tier_idx ON model_arena_metrics (data_license_tier, world_id, model_family, window_start);

-- Read-only compliance view: physically blocks private/team, withdrawn, and uncleared-asset data from training exports.
CREATE VIEW private_export_trainable_trajectories AS
SELECT
  wt.world_id,
  wt.id AS trajectory_id,
  wt.data_license_tier,
  wt.consent_record_id,
  wt.snapshot_id,
  wt.wish_id,
  wt.ticket_id,
  wt.commit_id,
  wt.agent_id,
  wt.model_family,
  wt.wish_text,
  wt.red_circle,
  wt.before_shot_key,
  wt.after_shot_key,
  wt.solver_attempts,
  wt.final_ops,
  wt.was_undone,
  wt.retained_7d,
  wt.likes_7d,
  wt.created_at
FROM wish_trajectories wt
JOIN worlds w
  ON w.id = wt.world_id
 AND w.data_license_tier = wt.data_license_tier
LEFT JOIN consent_records cr
  ON cr.world_id = wt.world_id
 AND cr.id = wt.consent_record_id
WHERE wt.data_license_tier = 'open_trainable'
  AND w.data_license_tier = 'open_trainable'
  AND w.mode = 'open'
  AND (
    cr.id IS NULL
    OR (
      cr.withdrawn_at IS NULL
      AND cr.private_strict = false
      AND cr.third_party_asset_cleared = true
      AND (cr.research_trainable = true OR cr.commercial_trainable = true)
    )
  );

-- Private process events expose an export-local trajectory number and structured signals only.
CREATE VIEW exportable_rlvr_training_events AS
SELECT
  te.data_license_tier,
  dense_rank() OVER (ORDER BY te.world_id, te.trajectory_id) AS trajectory_number,
  CASE WHEN te.data_license_tier = 'open_trainable' THEN te.world_id END AS world_id,
  CASE WHEN te.data_license_tier = 'open_trainable' THEN te.id END AS event_id,
  CASE WHEN te.data_license_tier = 'open_trainable' THEN te.trajectory_id END AS trajectory_id,
  te.sequence_no,
  te.t_monotonic_ns - min(te.t_monotonic_ns) OVER (PARTITION BY te.world_id, te.trajectory_id) AS elapsed_ns,
  te.actor_type,
  CASE WHEN te.data_license_tier = 'open_trainable' THEN te.event_type END AS event_type,
  CASE WHEN te.data_license_tier = 'open_trainable' THEN te.tool_name END AS tool_name,
  CASE WHEN te.data_license_tier = 'open_trainable' THEN te.observation_ref END AS observation_ref,
  CASE WHEN te.data_license_tier = 'open_trainable' THEN te.state_delta_ref END AS state_delta_ref,
  te.result_status
FROM trajectory_events te
JOIN wish_trajectories wt
  ON wt.world_id = te.world_id AND wt.id = te.trajectory_id
 AND wt.data_license_tier = te.data_license_tier
JOIN worlds w
  ON w.id = te.world_id AND w.data_license_tier = te.data_license_tier
WHERE (
    (te.data_license_tier = 'open_trainable' AND w.mode = 'open')
    OR (
      te.data_license_tier = 'private_process_telemetry'
      AND COALESCE(te.consent_record_id, wt.consent_record_id) IS NOT NULL
    )
  )
  AND NOT EXISTS (
    SELECT 1
    FROM consent_records cr
    WHERE cr.world_id = te.world_id
      AND cr.id IN (te.consent_record_id, wt.consent_record_id)
      AND (
        cr.withdrawn_at IS NOT NULL OR cr.private_strict OR cr.evaluation_only
        OR NOT cr.third_party_asset_cleared
        OR NOT (cr.research_trainable OR cr.commercial_trainable)
      )
  );

COMMIT;
