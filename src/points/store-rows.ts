import type { LedgerEntry, PointsSeason, PointsSource, SeasonStatus } from './types.js';

/**
 * Schemat bazy punktow eventowych. Ledger jest jedynym zrodlem prawdy (wpisy tylko dopisywane),
 * a tabele sald sa aktualizowane w tej samej transakcji, zeby rankingi byly tanie.
 */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS points_seasons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    name TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'closed')),
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    created_by TEXT,
    closed_by TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_points_seasons_one_active
    ON points_seasons (guild_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS points_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    season_id INTEGER NOT NULL REFERENCES points_seasons(id),
    amount INTEGER NOT NULL CHECK (amount <> 0),
    source TEXT NOT NULL CHECK (source IN ('game', 'admin_dashboard', 'admin_command')),
    source_ref TEXT,
    reason TEXT,
    actor_id TEXT,
    idempotency_key TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_points_ledger_guild ON points_ledger (guild_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_points_ledger_user ON points_ledger (guild_id, user_id, id DESC);

CREATE TABLE IF NOT EXISTS points_balances (
    guild_id TEXT NOT NULL,
    season_id INTEGER NOT NULL REFERENCES points_seasons(id),
    user_id TEXT NOT NULL,
    points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0),
    PRIMARY KEY (guild_id, season_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_points_balances_rank ON points_balances (guild_id, season_id, points DESC);

CREATE TABLE IF NOT EXISTS points_alltime (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0),
    PRIMARY KEY (guild_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_points_alltime_rank ON points_alltime (guild_id, points DESC);

CREATE TABLE IF NOT EXISTS points_season_results (
    season_id INTEGER NOT NULL REFERENCES points_seasons(id),
    place INTEGER NOT NULL,
    user_id TEXT NOT NULL,
    points INTEGER NOT NULL,
    PRIMARY KEY (season_id, user_id)
);
`;

export interface SeasonRow {
    id: number;
    guild_id: string;
    name: string;
    status: string;
    started_at: number;
    ended_at: number | null;
    created_by: string | null;
}

export interface LedgerRow {
    id: number;
    guild_id: string;
    user_id: string;
    season_id: number;
    amount: number;
    source: string;
    source_ref: string | null;
    reason: string | null;
    actor_id: string | null;
    created_at: number;
}

export interface RankedRow {
    place: number;
    user_id: string;
    points: number;
}

export function rowToSeason(row: SeasonRow): PointsSeason {
    return {
        id: row.id,
        guildId: row.guild_id,
        name: row.name,
        status: row.status as SeasonStatus,
        startedAt: row.started_at,
        endedAt: row.ended_at,
        createdBy: row.created_by,
    };
}

export function rowToLedgerEntry(row: LedgerRow): LedgerEntry {
    return {
        id: row.id,
        guildId: row.guild_id,
        userId: row.user_id,
        seasonId: row.season_id,
        amount: row.amount,
        source: row.source as PointsSource,
        sourceRef: row.source_ref,
        reason: row.reason,
        actorId: row.actor_id,
        createdAt: row.created_at,
    };
}
