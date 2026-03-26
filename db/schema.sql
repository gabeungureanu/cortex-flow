-- Cortex Flow Schema
-- All tables use cortex_ prefix to coexist with jubileeinspire.com tables

-- Enable UUID extension if not already enabled
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================================
-- CORTEX USERS (admin panel auth — separate from SSO users)
-- ============================================================
CREATE TABLE IF NOT EXISTS cortex_users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(512) NOT NULL,
    display_name VARCHAR(100),
    role VARCHAR(20) DEFAULT 'operator' CHECK (role IN ('operator','admin','superadmin')),
    allowed_platforms JSONB DEFAULT '[]',
    is_active BOOLEAN DEFAULT true,
    last_login_at TIMESTAMPTZ,
    token_hash VARCHAR(128),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- SYSTEMS (registered development sources)
-- ============================================================
CREATE TABLE IF NOT EXISTS cortex_systems (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    slug VARCHAR(50) UNIQUE NOT NULL,
    display_name VARCHAR(100) NOT NULL,
    trust_level VARCHAR(30) NOT NULL CHECK (trust_level IN ('admin','contributor','trusted-contributor','senior-contributor','lead-contributor','audit-required','deploy-target')),
    allowed_actions TEXT[] DEFAULT '{}',
    deployment_role VARCHAR(30) DEFAULT 'none' CHECK (deployment_role IN ('primary','none','uat','production')),
    auth_method VARCHAR(30) CHECK (auth_method IN ('ssh-key','api-token','service-account')),
    api_key_hash VARCHAR(128),
    submission_count INTEGER DEFAULT 0,
    conflict_count INTEGER DEFAULT 0,
    clean_submission_streak INTEGER DEFAULT 0,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- PLATFORMS (governed deployment targets)
-- ============================================================
CREATE TABLE IF NOT EXISTS cortex_platforms (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    slug VARCHAR(50) UNIQUE NOT NULL,
    display_name VARCHAR(100) NOT NULL,
    base_url VARCHAR(255),
    production_dir TEXT,
    uat_dir TEXT,
    service_name VARCHAR(100),
    live_slot CHAR(1) DEFAULT 'A' CHECK (live_slot IN ('A','B')),
    slot_a_release_id UUID,
    slot_b_release_id UUID,
    deploy_blocked BOOLEAN DEFAULT false,
    deploy_blocked_reason TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- SNAPSHOT DAILY SEQUENCE (for CTX-YYYY-MM-DD-NNNNN IDs)
-- ============================================================
CREATE TABLE IF NOT EXISTS cortex_snapshot_daily_seq (
    seq_date DATE PRIMARY KEY,
    last_seq INTEGER DEFAULT 0
);

-- ============================================================
-- SNAPSHOTS (immutable code submissions)
-- ============================================================
CREATE TABLE IF NOT EXISTS cortex_snapshots (
    id VARCHAR(30) PRIMARY KEY,
    platform_id UUID REFERENCES cortex_platforms(id),
    system_id UUID REFERENCES cortex_systems(id),
    submitted_by UUID REFERENCES cortex_users(id),
    submitted_at TIMESTAMPTZ DEFAULT NOW(),
    archive_path TEXT,
    manifest_hash VARCHAR(64),
    manifest JSONB DEFAULT '{}',
    notes TEXT,
    change_summary TEXT,
    attribution VARCHAR(20) DEFAULT 'human' CHECK (attribution IN ('human','ai','mixed')),
    ai_model VARCHAR(100),
    risk_score INTEGER DEFAULT 0 CHECK (risk_score BETWEEN 0 AND 100),
    risk_breakdown JSONB DEFAULT '{}',
    status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected','superseded','incorporated')),
    vector_embedded BOOLEAN DEFAULT false,
    parent_snapshots TEXT[] DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- CANDIDATES (assembled from snapshots)
-- ============================================================
CREATE TABLE IF NOT EXISTS cortex_candidates (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    platform_id UUID REFERENCES cortex_platforms(id),
    display_name VARCHAR(150),
    created_by UUID REFERENCES cortex_users(id),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    status VARCHAR(20) DEFAULT 'assembling' CHECK (status IN ('assembling','reconciled','promoted','abandoned')),
    conflict_report JSONB DEFAULT '{}',
    resolution_log JSONB DEFAULT '[]',
    notes TEXT
);

CREATE TABLE IF NOT EXISTS cortex_candidate_snapshots (
    candidate_id UUID REFERENCES cortex_candidates(id) ON DELETE CASCADE,
    snapshot_id VARCHAR(30) REFERENCES cortex_snapshots(id),
    added_at TIMESTAMPTZ DEFAULT NOW(),
    added_by UUID REFERENCES cortex_users(id),
    PRIMARY KEY (candidate_id, snapshot_id)
);

-- ============================================================
-- RELEASES (named, deployable units)
-- ============================================================
CREATE TABLE IF NOT EXISTS cortex_releases (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    platform_id UUID REFERENCES cortex_platforms(id),
    candidate_id UUID REFERENCES cortex_candidates(id),
    release_name VARCHAR(200) NOT NULL,
    version VARCHAR(30),
    dedication TEXT,
    changelog TEXT,
    migration_plan JSONB DEFAULT '[]',
    vector_plan JSONB DEFAULT '[]',
    cache_plan JSONB DEFAULT '[]',
    status VARCHAR(20) DEFAULT 'draft' CHECK (status IN ('draft','approved','deploying','uat','live','rolled_back','archived')),
    deploy_step INTEGER DEFAULT 0,
    deploy_log JSONB DEFAULT '[]',
    scheduled_at TIMESTAMPTZ,
    deployed_at TIMESTAMPTZ,
    deployed_by UUID REFERENCES cortex_users(id),
    live_since TIMESTAMPTZ,
    confidence_score INTEGER,
    rollback_of UUID REFERENCES cortex_releases(id),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    created_by UUID REFERENCES cortex_users(id),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- FEATURE FLAGS
-- ============================================================
CREATE TABLE IF NOT EXISTS cortex_feature_flags (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    platform_id UUID REFERENCES cortex_platforms(id),
    flag_key VARCHAR(100) NOT NULL,
    display_name VARCHAR(200),
    description TEXT,
    state VARCHAR(20) DEFAULT 'disabled' CHECK (state IN ('disabled','admin-only','all')),
    rollout_pct INTEGER DEFAULT 100 CHECK (rollout_pct BETWEEN 0 AND 100),
    release_id UUID REFERENCES cortex_releases(id),
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(platform_id, flag_key)
);

-- ============================================================
-- NOTIFICATION CHANNELS
-- ============================================================
CREATE TABLE IF NOT EXISTS cortex_notification_channels (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    platform_id UUID REFERENCES cortex_platforms(id),
    channel_name VARCHAR(100),
    channel_type VARCHAR(20) NOT NULL CHECK (channel_type IN ('slack','email','sms')),
    config JSONB NOT NULL DEFAULT '{}',
    severity_filter VARCHAR(20) DEFAULT 'all' CHECK (severity_filter IN ('all','warning-and-above','critical-only')),
    enabled BOOLEAN DEFAULT true,
    notify_on TEXT[] DEFAULT ARRAY['snapshot_received','conflict_detected','uat_deploy_complete','promotion_executed','watchdog_alert','rollback_triggered','feature_flag_changed'],
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- WATCHDOG CONFIGURATIONS
-- ============================================================
CREATE TABLE IF NOT EXISTS cortex_watchdog_configs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    platform_id UUID UNIQUE REFERENCES cortex_platforms(id),
    duration_minutes INTEGER DEFAULT 60,
    check_interval_seconds INTEGER DEFAULT 60,
    error_rate_threshold DECIMAL(5,2) DEFAULT 2.0,
    latency_threshold_ms INTEGER DEFAULT 3000,
    auto_rollback BOOLEAN DEFAULT true,
    active_release_id UUID REFERENCES cortex_releases(id),
    active_until TIMESTAMPTZ,
    last_check_at TIMESTAMPTZ,
    last_check_status VARCHAR(20),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- MINISTRY CALENDAR BLOCKS
-- ============================================================
CREATE TABLE IF NOT EXISTS cortex_calendar_blocks (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    platform_id UUID REFERENCES cortex_platforms(id),
    block_name VARCHAR(100) NOT NULL,
    block_type VARCHAR(30) DEFAULT 'feast_day' CHECK (block_type IN ('feast_day','shabbat','maintenance','custom')),
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL,
    blocks_deploy BOOLEAN DEFAULT true,
    blocks_flag_changes BOOLEAN DEFAULT false,
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- IMPACT METRICS
-- ============================================================
CREATE TABLE IF NOT EXISTS cortex_impact_metrics (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    platform_id UUID REFERENCES cortex_platforms(id),
    release_id UUID REFERENCES cortex_releases(id),
    metric_name VARCHAR(100) NOT NULL,
    metric_value NUMERIC,
    period VARCHAR(20) DEFAULT 'daily' CHECK (period IN ('hourly','daily','weekly','monthly')),
    source VARCHAR(50) DEFAULT 'manual' CHECK (source IN ('manual','api','analytics')),
    recorded_at TIMESTAMPTZ DEFAULT NOW(),
    notes TEXT
);

-- ============================================================
-- AUDIT LOG (append-only, HMAC-chained)
-- ============================================================
CREATE TABLE IF NOT EXISTS cortex_audit_log (
    id BIGSERIAL PRIMARY KEY,
    event_type VARCHAR(80) NOT NULL,
    actor_type VARCHAR(20) DEFAULT 'user' CHECK (actor_type IN ('user','system','cli','api','cron')),
    actor_id VARCHAR(100),
    actor_display VARCHAR(150),
    target_type VARCHAR(50),
    target_id VARCHAR(100),
    platform_id UUID,
    payload JSONB DEFAULT '{}',
    ip_address VARCHAR(50),
    session_id VARCHAR(100),
    occurred_at TIMESTAMPTZ DEFAULT NOW(),
    prev_hash VARCHAR(64),
    row_hash VARCHAR(64)
);

-- ============================================================
-- BACKUPS
-- ============================================================
CREATE TABLE IF NOT EXISTS cortex_backups (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    platform_id UUID REFERENCES cortex_platforms(id),
    backup_type VARCHAR(20) NOT NULL CHECK (backup_type IN ('postgres','qdrant','application')),
    release_id UUID REFERENCES cortex_releases(id),
    file_path TEXT,
    file_size_bytes BIGINT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    archived_at TIMESTAMPTZ,
    archived_to TEXT,
    expires_at TIMESTAMPTZ
);

-- ============================================================
-- INDEXES
-- ============================================================
CREATE INDEX IF NOT EXISTS idx_cortex_snapshots_platform ON cortex_snapshots(platform_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_cortex_snapshots_system ON cortex_snapshots(system_id);
CREATE INDEX IF NOT EXISTS idx_cortex_snapshots_status ON cortex_snapshots(status);
CREATE INDEX IF NOT EXISTS idx_cortex_releases_platform ON cortex_releases(platform_id, status);
CREATE INDEX IF NOT EXISTS idx_cortex_releases_status ON cortex_releases(status);
CREATE INDEX IF NOT EXISTS idx_cortex_audit_platform ON cortex_audit_log(platform_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_cortex_audit_actor ON cortex_audit_log(actor_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_cortex_audit_event ON cortex_audit_log(event_type);
CREATE INDEX IF NOT EXISTS idx_cortex_calendar_range ON cortex_calendar_blocks(starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_cortex_impact_platform_release ON cortex_impact_metrics(platform_id, release_id);
CREATE INDEX IF NOT EXISTS idx_cortex_feature_flags_platform ON cortex_feature_flags(platform_id);

-- ============================================================
-- UPDATED_AT TRIGGER
-- ============================================================
CREATE OR REPLACE FUNCTION cortex_update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_cortex_users_updated_at') THEN
        CREATE TRIGGER trg_cortex_users_updated_at BEFORE UPDATE ON cortex_users FOR EACH ROW EXECUTE FUNCTION cortex_update_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_cortex_systems_updated_at') THEN
        CREATE TRIGGER trg_cortex_systems_updated_at BEFORE UPDATE ON cortex_systems FOR EACH ROW EXECUTE FUNCTION cortex_update_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_cortex_platforms_updated_at') THEN
        CREATE TRIGGER trg_cortex_platforms_updated_at BEFORE UPDATE ON cortex_platforms FOR EACH ROW EXECUTE FUNCTION cortex_update_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_cortex_releases_updated_at') THEN
        CREATE TRIGGER trg_cortex_releases_updated_at BEFORE UPDATE ON cortex_releases FOR EACH ROW EXECUTE FUNCTION cortex_update_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_cortex_feature_flags_updated_at') THEN
        CREATE TRIGGER trg_cortex_feature_flags_updated_at BEFORE UPDATE ON cortex_feature_flags FOR EACH ROW EXECUTE FUNCTION cortex_update_updated_at();
    END IF;
END;
$$;
