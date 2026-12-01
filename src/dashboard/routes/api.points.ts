import { Router, type Request, type Response } from 'express';
import { z, ZodError } from 'zod';
import { requireOwner, requireSectionAccess } from '../middleware/require-section-access.js';
import { zodErrorToMessage } from '../validation/request-schemas.js';
import { buildActorContext } from './actor-context.js';
import { resolveLeaderboardProfilesWithLimit } from './leaderboard-profiles.js';
import { isSnowflake } from '../../permissions/permission-store.js';
import { getPointsStore, PointsBalanceError, PointsSeasonError } from '../../points/store.js';
import {
    MAX_LEADERBOARD_PAGE_SIZE,
    MAX_POINTS_PER_OPERATION,
    MAX_REASON_LENGTH,
    seasonNameSchema,
    type LeaderboardScope,
} from '../../points/types.js';
import { createLogger } from '../../utils/logger.js';

/**
 * API punktow eventowych: ranking, historia, reczne korekty (sekcja event-points)
 * oraz zarzadzanie sezonami (tylko owner - zamkniecie sezonu jest nieodwracalne).
 */

const pointsLogger = createLogger('dashboard:points');
const LEDGER_PAGE_SIZE = 25;

export const pointsRouter = Router();

class PointsRequestError extends Error {
    constructor(readonly status: number, message: string) {
        super(message);
        this.name = 'PointsRequestError';
    }
}

const snowflakeSchema = z.string().refine(isSnowflake, 'Nieprawidłowe ID użytkownika.');

const adjustSchema = z.strictObject({
    userId: snowflakeSchema,
    amount: z.number().int().min(-MAX_POINTS_PER_OPERATION).max(MAX_POINTS_PER_OPERATION)
        .refine((value) => value !== 0, 'Ilość punktów nie może być zerem.'),
    reason: z.string().trim().max(MAX_REASON_LENGTH).nullable().optional(),
});

const startSeasonSchema = z.strictObject({ name: seasonNameSchema });
const closeSeasonSchema = z.strictObject({ confirm: z.literal(true, 'Potwierdź zamknięcie sezonu.') });

function validate<T>(schema: z.ZodType<T>, body: unknown): T {
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
        throw new PointsRequestError(400, zodErrorToMessage(parsed.error));
    }
    return parsed.data;
}

function requireGuildId(): string {
    const guildId = process.env.GUILD_ID;
    if (!guildId) {
        throw new PointsRequestError(500, 'Brakuje GUILD_ID w konfiguracji dashboardu.');
    }
    return guildId;
}

function parsePage(value: unknown): number {
    const page = Number.parseInt(String(value ?? '1'), 10);
    return Number.isInteger(page) && page > 0 ? page : 1;
}

function parseScope(value: unknown): LeaderboardScope {
    const raw = String(value ?? 'season');
    if (raw === 'season' || raw === 'alltime') return { type: raw };
    if (/^\d{1,10}$/.test(raw)) return { type: 'archived', seasonId: Number.parseInt(raw, 10) };
    throw new PointsRequestError(400, 'Nieprawidłowy zakres rankingu. Dozwolone: season, alltime albo ID sezonu.');
}

function respondError(req: Request, res: Response, error: unknown, code: string, message: string): void {
    if (error instanceof PointsRequestError) {
        res.status(error.status).json({ error: error.message });
        return;
    }
    if (error instanceof PointsBalanceError || error instanceof PointsSeasonError) {
        res.status(409).json({ error: error.message });
        return;
    }
    if (error instanceof ZodError) {
        res.status(400).json({ error: zodErrorToMessage(error) });
        return;
    }
    pointsLogger.error(code, message, buildActorContext(req.session.user), error);
    res.status(500).json({ error: 'Nie udało się wykonać operacji na punktach.' });
}

async function profilesFor(guildId: string, userIds: readonly (string | null)[]) {
    const unique = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
    if (unique.length === 0) return new Map<string, { displayName: string; avatarUrl: string | null }>();
    try {
        return new Map(await resolveLeaderboardProfilesWithLimit(guildId, unique));
    } catch (error) {
        // Nicki sa tylko ozdoba - ranking ma sie pokazac nawet bez Discorda.
        pointsLogger.warn('POINTS_PROFILES_FAILED', 'Nie udalo sie pobrac profili do rankingu punktow.', {}, error);
        return new Map<string, { displayName: string; avatarUrl: string | null }>();
    }
}

pointsRouter.use('/points', requireSectionAccess('event-points'));

// GET /api/points/leaderboard?scope=season|alltime|<seasonId>&page=
pointsRouter.get('/points/leaderboard', async (req, res) => {
    try {
        const guildId = requireGuildId();
        const scope = parseScope(req.query.scope);
        const store = await getPointsStore();
        const [page, season] = await Promise.all([
            store.getLeaderboardPage(guildId, scope, parsePage(req.query.page), MAX_LEADERBOARD_PAGE_SIZE),
            scope.type === 'archived' ? store.getSeason(guildId, scope.seasonId) : store.getActiveSeason(guildId),
        ]);
        const profiles = await profilesFor(guildId, page.entries.map((entry) => entry.userId));
        res.json({
            ...page,
            season,
            entries: page.entries.map((entry) => ({
                ...entry,
                displayName: profiles.get(entry.userId)?.displayName ?? null,
                avatarUrl: profiles.get(entry.userId)?.avatarUrl ?? null,
            })),
        });
    } catch (error) {
        respondError(req, res, error, 'POINTS_LEADERBOARD_FAILED', 'Nie udalo sie pobrac rankingu punktow.');
    }
});

// GET /api/points/user/:id — punkty i miejsca jednego uzytkownika
pointsRouter.get('/points/user/:id', async (req, res) => {
    try {
        const guildId = requireGuildId();
        const userId = String(req.params.id ?? '');
        if (!isSnowflake(userId)) {
            throw new PointsRequestError(400, 'Nieprawidłowe ID użytkownika.');
        }
        const store = await getPointsStore();
        const [points, profiles] = await Promise.all([store.getUserPoints(guildId, userId), profilesFor(guildId, [userId])]);
        res.json({ userId, profile: profiles.get(userId) ?? null, points });
    } catch (error) {
        respondError(req, res, error, 'POINTS_USER_FAILED', 'Nie udalo sie pobrac punktow uzytkownika.');
    }
});

// GET /api/points/ledger?page=&userId= — historia operacji
pointsRouter.get('/points/ledger', async (req, res) => {
    try {
        const guildId = requireGuildId();
        const userId = req.query.userId ? String(req.query.userId) : undefined;
        if (userId !== undefined && !isSnowflake(userId)) {
            throw new PointsRequestError(400, 'Nieprawidłowe ID użytkownika.');
        }
        const store = await getPointsStore();
        const ledger = await store.listLedger(guildId, { userId, page: parsePage(req.query.page), pageSize: LEDGER_PAGE_SIZE });
        const profiles = await profilesFor(guildId, ledger.entries.flatMap((entry) => [entry.userId, entry.actorId]));
        res.json({
            total: ledger.total,
            pageSize: LEDGER_PAGE_SIZE,
            entries: ledger.entries.map((entry) => ({
                ...entry,
                displayName: profiles.get(entry.userId)?.displayName ?? null,
                actorName: entry.actorId ? profiles.get(entry.actorId)?.displayName ?? null : null,
            })),
        });
    } catch (error) {
        respondError(req, res, error, 'POINTS_LEDGER_FAILED', 'Nie udalo sie pobrac historii punktow.');
    }
});

// POST /api/points/adjust — reczne dodanie/odjecie punktow
pointsRouter.post('/points/adjust', async (req, res) => {
    try {
        const guildId = requireGuildId();
        const input = validate(adjustSchema, req.body);
        const actorId = req.session.user?.id ?? '';
        const store = await getPointsStore();
        const entry = await store.adjustPoints({
            guildId,
            userId: input.userId,
            amount: input.amount,
            source: 'admin_dashboard',
            actorId,
            reason: input.reason?.trim() || null,
        });
        const points = await store.getUserPoints(guildId, input.userId);
        pointsLogger.info('POINTS_ADJUSTED', 'Reczna korekta punktow eventowych z dashboardu.', {
            ...buildActorContext(req.session.user), targetUserId: input.userId, amount: input.amount,
        });
        res.status(201).json({ entry, points });
    } catch (error) {
        respondError(req, res, error, 'POINTS_ADJUST_FAILED', 'Nie udalo sie zmienic punktow.');
    }
});

// GET /api/points/seasons — aktywny sezon i lista wszystkich
pointsRouter.get('/points/seasons', async (req, res) => {
    try {
        const guildId = requireGuildId();
        const store = await getPointsStore();
        const [active, seasons] = await Promise.all([store.getActiveSeason(guildId), store.listSeasons(guildId)]);
        res.json({ active, seasons });
    } catch (error) {
        respondError(req, res, error, 'POINTS_SEASONS_FAILED', 'Nie udalo sie pobrac sezonow.');
    }
});

// POST /api/points/seasons/start — nowy sezon (tylko owner)
pointsRouter.post('/points/seasons/start', requireOwner(), async (req, res) => {
    try {
        const guildId = requireGuildId();
        const input = validate(startSeasonSchema, req.body);
        const season = await (await getPointsStore()).startSeason(guildId, input.name, req.session.user?.id ?? '');
        pointsLogger.info('POINTS_SEASON_STARTED', 'Rozpoczeto sezon punktow eventowych.', {
            ...buildActorContext(req.session.user), seasonId: season.id, seasonName: season.name,
        });
        res.status(201).json({ season });
    } catch (error) {
        respondError(req, res, error, 'POINTS_SEASON_START_FAILED', 'Nie udalo sie rozpoczac sezonu.');
    }
});

// POST /api/points/seasons/close — zamkniecie sezonu z archiwum wynikow (tylko owner)
pointsRouter.post('/points/seasons/close', requireOwner(), async (req, res) => {
    try {
        const guildId = requireGuildId();
        validate(closeSeasonSchema, req.body);
        const result = await (await getPointsStore()).closeSeason(guildId, req.session.user?.id ?? '');
        pointsLogger.info('POINTS_SEASON_CLOSED', 'Zamknieto sezon punktow eventowych.', {
            ...buildActorContext(req.session.user), seasonId: result.season.id, participants: result.results.length,
        });
        res.json(result);
    } catch (error) {
        respondError(req, res, error, 'POINTS_SEASON_CLOSE_FAILED', 'Nie udalo sie zamknac sezonu.');
    }
});
