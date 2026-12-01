import { mkdir } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import sqlite3 from 'sqlite3';
import { open, type Database } from 'sqlite';
import {
    SCHEMA_SQL,
    rowToLedgerEntry,
    rowToSeason,
    type LedgerRow,
    type RankedRow,
    type SeasonRow,
} from './store-rows.js';
import {
    MAX_LEADERBOARD_PAGE_SIZE,
    MAX_LEDGER_PAGE_SIZE,
    adjustInputSchema,
    awardInputSchema,
    seasonNameSchema,
    type AdjustInput,
    type AwardInput,
    type AwardResult,
    type CloseSeasonResult,
    type LeaderboardEntry,
    type LeaderboardPage,
    type LeaderboardScope,
    type LedgerEntry,
    type LedgerPage,
    type PointsSeason,
    type PointsSource,
    type UserPoints,
} from './types.js';

/**
 * Baza punktow eventowych (data/points.sqlite) wspoldzielona przez bota (nagrody z gier, komendy)
 * i dashboard (korekty, sezony). WAL + busy_timeout, bo pisza do niej dwa procesy.
 */

const BUSY_TIMEOUT_MS = 5_000;

export class PointsBalanceError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'PointsBalanceError';
    }
}

export class PointsSeasonError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'PointsSeasonError';
    }
}

export interface PointsStoreOptions {
    now?: () => number;
}

export interface LedgerFilters {
    userId?: string;
    page: number;
    pageSize: number;
}

export interface PointsStore {
    awardPoints(input: AwardInput): Promise<AwardResult>;
    /** Reczna korekta (+/-). Rzuca PointsBalanceError, gdy saldo sezonu spadloby ponizej zera. */
    adjustPoints(input: AdjustInput): Promise<LedgerEntry>;
    getUserPoints(guildId: string, userId: string): Promise<UserPoints>;
    getLeaderboardPage(guildId: string, scope: LeaderboardScope, page: number, pageSize: number): Promise<LeaderboardPage>;
    listLedger(guildId: string, filters: LedgerFilters): Promise<LedgerPage>;
    getActiveSeason(guildId: string): Promise<PointsSeason | null>;
    getSeason(guildId: string, seasonId: number): Promise<PointsSeason | null>;
    listSeasons(guildId: string): Promise<PointsSeason[]>;
    startSeason(guildId: string, name: string, actorId: string): Promise<PointsSeason>;
    closeSeason(guildId: string, actorId: string): Promise<CloseSeasonResult>;
    close(): Promise<void>;
}

function clampPage(page: number): number {
    return Number.isInteger(page) && page > 0 ? page : 1;
}

function clampPageSize(pageSize: number, max: number): number {
    if (!Number.isInteger(pageSize) || pageSize < 1) return max;
    return Math.min(pageSize, max);
}

function toEntry(row: RankedRow): LeaderboardEntry {
    return { place: row.place, userId: row.user_id, points: row.points };
}

export async function createPointsStore(filePath: string, options: PointsStoreOptions = {}): Promise<PointsStore> {
    const now = options.now ?? Date.now;
    if (filePath !== ':memory:') {
        await mkdir(dirname(filePath), { recursive: true });
    }

    const db: Database = await open({ filename: filePath, driver: sqlite3.Database });
    await db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`);
    await db.exec('PRAGMA journal_mode = WAL;');
    await db.exec('PRAGMA foreign_keys = ON;');
    await db.exec(SCHEMA_SQL);

    let writeQueue: Promise<unknown> = Promise.resolve();
    function enqueueWrite<T>(operation: () => Promise<T>): Promise<T> {
        const next = writeQueue.catch(() => undefined).then(operation);
        writeQueue = next;
        return next;
    }

    async function inTransaction<T>(operation: () => Promise<T>): Promise<T> {
        await db.exec('BEGIN IMMEDIATE');
        try {
            const result = await operation();
            await db.exec('COMMIT');
            return result;
        } catch (error) {
            await db.exec('ROLLBACK').catch(() => undefined);
            throw error;
        }
    }

    function writeTransaction<T>(operation: () => Promise<T>): Promise<T> {
        return enqueueWrite(() => inTransaction(operation));
    }

    async function getActiveSeason(guildId: string): Promise<PointsSeason | null> {
        const row = await db.get<SeasonRow>(
            "SELECT * FROM points_seasons WHERE guild_id = ? AND status = 'active'",
            guildId,
        );
        return row ? rowToSeason(row) : null;
    }

    async function getSeason(guildId: string, seasonId: number): Promise<PointsSeason | null> {
        const row = await db.get<SeasonRow>('SELECT * FROM points_seasons WHERE guild_id = ? AND id = ?', guildId, seasonId);
        return row ? rowToSeason(row) : null;
    }

    async function insertSeason(guildId: string, name: string, actorId: string | null): Promise<PointsSeason> {
        const result = await db.run(
            "INSERT INTO points_seasons (guild_id, name, status, started_at, created_by) VALUES (?, ?, 'active', ?, ?)",
            guildId,
            name,
            now(),
            actorId,
        );
        const season = await getSeason(guildId, Number(result.lastID));
        if (!season) throw new Error('Nie udało się utworzyć sezonu.');
        return season;
    }

    /** Wywolywane w transakcji: zwraca aktywny sezon albo tworzy kolejny "Sezon N". */
    async function ensureActiveSeason(guildId: string): Promise<PointsSeason> {
        const active = await getActiveSeason(guildId);
        if (active) return active;
        const counted = await db.get<{ count: number }>('SELECT COUNT(*) AS count FROM points_seasons WHERE guild_id = ?', guildId);
        return insertSeason(guildId, `Sezon ${(counted?.count ?? 0) + 1}`, null);
    }

    interface LedgerInsert {
        guildId: string;
        userId: string;
        seasonId: number;
        amount: number;
        source: PointsSource;
        sourceRef: string | null;
        reason: string | null;
        actorId: string | null;
        idempotencyKey: string;
    }

    /** Dopisuje wpis i aktualizuje salda. Zwraca null, gdy klucz idempotencji juz istnial. */
    async function applyLedgerEntry(entry: LedgerInsert): Promise<LedgerEntry | null> {
        const inserted = await db.run(
            `INSERT OR IGNORE INTO points_ledger
                (guild_id, user_id, season_id, amount, source, source_ref, reason, actor_id, idempotency_key, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            entry.guildId, entry.userId, entry.seasonId, entry.amount, entry.source,
            entry.sourceRef, entry.reason, entry.actorId, entry.idempotencyKey, now(),
        );
        if (!inserted.changes) return null;

        // Najpierw wiersz z zerem, potem UPDATE - CHECK (points >= 0) w SQLite sprawdza
        // wstawiany wiersz jeszcze przed upsertem, wiec ujemna kwota w VALUES by go zlamala.
        await db.run(
            'INSERT OR IGNORE INTO points_balances (guild_id, season_id, user_id, points) VALUES (?, ?, ?, 0)',
            entry.guildId, entry.seasonId, entry.userId,
        );
        await db.run(
            'UPDATE points_balances SET points = points + ? WHERE guild_id = ? AND season_id = ? AND user_id = ?',
            entry.amount, entry.guildId, entry.seasonId, entry.userId,
        );
        await db.run(
            'INSERT OR IGNORE INTO points_alltime (guild_id, user_id, points) VALUES (?, ?, 0)',
            entry.guildId, entry.userId,
        );
        await db.run(
            'UPDATE points_alltime SET points = points + ? WHERE guild_id = ? AND user_id = ?',
            entry.amount, entry.guildId, entry.userId,
        );

        const row = await db.get<LedgerRow>('SELECT * FROM points_ledger WHERE id = ?', inserted.lastID);
        return row ? rowToLedgerEntry(row) : null;
    }

    async function getSeasonBalance(guildId: string, seasonId: number, userId: string): Promise<number> {
        const row = await db.get<{ points: number }>(
            'SELECT points FROM points_balances WHERE guild_id = ? AND season_id = ? AND user_id = ?',
            guildId, seasonId, userId,
        );
        return row?.points ?? 0;
    }

    async function getAlltimeBalance(guildId: string, userId: string): Promise<number> {
        const row = await db.get<{ points: number }>(
            'SELECT points FROM points_alltime WHERE guild_id = ? AND user_id = ?',
            guildId, userId,
        );
        return row?.points ?? 0;
    }

    /** Miejsce w rankingu z remisami (1, 1, 3); null przy zerowym saldzie. */
    async function rankOf(table: 'points_balances' | 'points_alltime', where: string, params: unknown[], points: number): Promise<number | null> {
        if (points <= 0) return null;
        const row = await db.get<{ better: number }>(
            `SELECT COUNT(*) AS better FROM ${table} WHERE ${where} AND points > ?`,
            ...params, points,
        );
        return (row?.better ?? 0) + 1;
    }

    async function rankedPage(
        source: { from: string; where: string; params: unknown[]; placeSql: string },
        page: number,
        pageSize: number,
    ): Promise<LeaderboardPage> {
        const size = clampPageSize(pageSize, MAX_LEADERBOARD_PAGE_SIZE);
        const counted = await db.get<{ total: number }>(
            `SELECT COUNT(*) AS total FROM ${source.from} WHERE ${source.where}`,
            ...source.params,
        );
        const total = counted?.total ?? 0;
        const pageCount = Math.max(1, Math.ceil(total / size));
        const current = Math.min(clampPage(page), pageCount);
        const rows = await db.all<RankedRow[]>(
            `SELECT ${source.placeSql} AS place, user_id, points FROM ${source.from}
             WHERE ${source.where}
             ORDER BY points DESC, user_id ASC
             LIMIT ? OFFSET ?`,
            ...source.params, size, (current - 1) * size,
        );
        return { entries: rows.map(toEntry), page: current, pageCount, total };
    }

    const RANK_SQL = 'RANK() OVER (ORDER BY points DESC)';

    return {
        async awardPoints(input) {
            const parsed = awardInputSchema.parse(input);
            return writeTransaction(async () => {
                const season = await ensureActiveSeason(parsed.guildId);
                const applied: LedgerEntry[] = [];
                const skippedUserIds: string[] = [];
                for (const entry of parsed.entries) {
                    const result = await applyLedgerEntry({
                        guildId: parsed.guildId,
                        userId: entry.userId,
                        seasonId: season.id,
                        amount: entry.amount,
                        source: parsed.source,
                        sourceRef: parsed.sourceRef,
                        reason: parsed.reason,
                        actorId: parsed.actorId,
                        idempotencyKey: `${parsed.sourceRef}:${entry.userId}`,
                    });
                    if (result) applied.push(result);
                    else skippedUserIds.push(entry.userId);
                }
                return { season, applied, skippedUserIds };
            });
        },

        async adjustPoints(input) {
            const parsed = adjustInputSchema.parse(input);
            return writeTransaction(async () => {
                const season = await ensureActiveSeason(parsed.guildId);
                const balance = await getSeasonBalance(parsed.guildId, season.id, parsed.userId);
                if (balance + parsed.amount < 0) {
                    throw new PointsBalanceError(
                        `Użytkownik ma tylko ${balance} pkt w tym sezonie — nie można odjąć ${Math.abs(parsed.amount)}.`,
                    );
                }
                const entry = await applyLedgerEntry({
                    guildId: parsed.guildId,
                    userId: parsed.userId,
                    seasonId: season.id,
                    amount: parsed.amount,
                    source: parsed.source,
                    sourceRef: null,
                    reason: parsed.reason,
                    actorId: parsed.actorId,
                    idempotencyKey: `${parsed.source}:${randomUUID()}`,
                });
                if (!entry) throw new Error('Nie udało się zapisać korekty punktów.');
                return entry;
            });
        },

        async getUserPoints(guildId, userId) {
            const season = await getActiveSeason(guildId);
            const seasonPoints = season ? await getSeasonBalance(guildId, season.id, userId) : 0;
            const alltimePoints = await getAlltimeBalance(guildId, userId);
            const seasonRank = season
                ? await rankOf('points_balances', 'guild_id = ? AND season_id = ?', [guildId, season.id], seasonPoints)
                : null;
            const alltimeRank = await rankOf('points_alltime', 'guild_id = ?', [guildId], alltimePoints);
            return { season, seasonPoints, alltimePoints, seasonRank, alltimeRank };
        },

        async getLeaderboardPage(guildId, scope, page, pageSize) {
            if (scope.type === 'alltime') {
                return rankedPage({ from: 'points_alltime', where: 'guild_id = ? AND points > 0', params: [guildId], placeSql: RANK_SQL }, page, pageSize);
            }
            if (scope.type === 'archived') {
                const season = await getSeason(guildId, scope.seasonId);
                if (!season) return { entries: [], page: 1, pageCount: 1, total: 0 };
                return rankedPage({ from: 'points_season_results', where: 'season_id = ?', params: [season.id], placeSql: 'place' }, page, pageSize);
            }
            const season = await getActiveSeason(guildId);
            if (!season) return { entries: [], page: 1, pageCount: 1, total: 0 };
            return rankedPage(
                { from: 'points_balances', where: 'guild_id = ? AND season_id = ? AND points > 0', params: [guildId, season.id], placeSql: RANK_SQL },
                page,
                pageSize,
            );
        },

        async listLedger(guildId, filters) {
            const size = clampPageSize(filters.pageSize, MAX_LEDGER_PAGE_SIZE);
            const page = clampPage(filters.page);
            const where = filters.userId ? 'guild_id = ? AND user_id = ?' : 'guild_id = ?';
            const params = filters.userId ? [guildId, filters.userId] : [guildId];
            const counted = await db.get<{ total: number }>(`SELECT COUNT(*) AS total FROM points_ledger WHERE ${where}`, ...params);
            const rows = await db.all<LedgerRow[]>(
                `SELECT * FROM points_ledger WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
                ...params, size, (page - 1) * size,
            );
            return { entries: rows.map(rowToLedgerEntry), total: counted?.total ?? 0 };
        },

        getActiveSeason,
        getSeason,

        async listSeasons(guildId) {
            const rows = await db.all<SeasonRow[]>(
                'SELECT * FROM points_seasons WHERE guild_id = ? ORDER BY started_at DESC, id DESC',
                guildId,
            );
            return rows.map(rowToSeason);
        },

        async startSeason(guildId, name, actorId) {
            const parsedName = seasonNameSchema.parse(name);
            return writeTransaction(async () => {
                if (await getActiveSeason(guildId)) {
                    throw new PointsSeasonError('Trwa już aktywny sezon — najpierw go zamknij.');
                }
                return insertSeason(guildId, parsedName, actorId);
            });
        },

        closeSeason(guildId, actorId) {
            return writeTransaction(async () => {
                const active = await getActiveSeason(guildId);
                if (!active) {
                    throw new PointsSeasonError('Brak aktywnego sezonu do zamknięcia.');
                }
                await db.run(
                    `INSERT INTO points_season_results (season_id, place, user_id, points)
                     SELECT season_id, ${RANK_SQL}, user_id, points FROM points_balances
                     WHERE guild_id = ? AND season_id = ? AND points > 0`,
                    guildId, active.id,
                );
                await db.run(
                    "UPDATE points_seasons SET status = 'closed', ended_at = ?, created_by = COALESCE(created_by, ?) WHERE id = ?",
                    now(), actorId, active.id,
                );
                const season = await getSeason(guildId, active.id);
                const rows = await db.all<RankedRow[]>(
                    'SELECT place, user_id, points FROM points_season_results WHERE season_id = ? ORDER BY place ASC, user_id ASC',
                    active.id,
                );
                if (!season) throw new Error('Sezon zniknął w trakcie zamykania.');
                return { season, results: rows.map(toEntry) };
            });
        },

        async close() {
            await writeQueue.catch(() => undefined);
            await db.close();
        },
    };
}

function resolvePointsDbPath(): string {
    const configured = process.env.POINTS_DB_PATH?.trim();
    if (!configured) {
        return join(process.cwd(), 'data', 'points.sqlite');
    }
    if (configured === ':memory:') {
        return configured;
    }
    return isAbsolute(configured) ? configured : join(process.cwd(), configured);
}

let sharedStore: Promise<PointsStore> | null = null;

/** Wspolna instancja bazy punktow dla procesu (bot albo dashboard). */
export function getPointsStore(): Promise<PointsStore> {
    if (!sharedStore) {
        sharedStore = createPointsStore(resolvePointsDbPath()).catch((error: unknown) => {
            sharedStore = null;
            throw error;
        });
    }
    return sharedStore;
}

/** Tylko dla testow: podmienia wspolna instancje (np. na baze :memory:). */
export function setPointsStoreForTests(store: PointsStore | null): void {
    sharedStore = store ? Promise.resolve(store) : null;
}
