import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPointsStore, PointsBalanceError, PointsSeasonError, type PointsStore } from './store.js';

const GUILD = 'guild-1';
const ADMIN = 'admin-1';

let store: PointsStore;
let now = 1_000;

beforeEach(async () => {
    now = 1_000;
    store = await createPointsStore(':memory:', { now: () => now });
});

afterEach(async () => {
    await store.close();
});

async function award(entries: { userId: string; amount: number }[], sourceRef = 'test:1') {
    return store.awardPoints({ guildId: GUILD, source: 'game', sourceRef, reason: 'Wygrana', actorId: null, entries });
}

describe('awardPoints', () => {
    it('creates the first season automatically and credits season and all-time totals', async () => {
        const result = await award([{ userId: 'u1', amount: 10 }]);

        expect(result.season.name).toBe('Sezon 1');
        expect(result.applied).toHaveLength(1);
        const points = await store.getUserPoints(GUILD, 'u1');
        expect(points).toMatchObject({ seasonPoints: 10, alltimePoints: 10, seasonRank: 1, alltimeRank: 1 });
    });

    it('is idempotent per source reference and user', async () => {
        await award([{ userId: 'u1', amount: 10 }, { userId: 'u2', amount: 6 }], 'husariada:e1');
        const repeated = await award([{ userId: 'u1', amount: 10 }, { userId: 'u3', amount: 3 }], 'husariada:e1');

        expect(repeated.applied.map((entry) => entry.userId)).toEqual(['u3']);
        expect(repeated.skippedUserIds).toEqual(['u1']);
        expect((await store.getUserPoints(GUILD, 'u1')).seasonPoints).toBe(10);
    });

    it('rejects invalid amounts without writing anything', async () => {
        await expect(award([{ userId: 'u1', amount: 5 }, { userId: 'u2', amount: -1 }])).rejects.toThrow();
        expect((await store.getUserPoints(GUILD, 'u1')).seasonPoints).toBe(0);
    });

    it('keeps guilds separate', async () => {
        await award([{ userId: 'u1', amount: 10 }]);
        expect((await store.getUserPoints('other-guild', 'u1')).alltimePoints).toBe(0);
    });
});

describe('adjustPoints', () => {
    it('adds and removes points with a ledger entry', async () => {
        await store.adjustPoints({ guildId: GUILD, userId: 'u1', amount: 20, source: 'admin_dashboard', actorId: ADMIN, reason: 'Event live' });
        await store.adjustPoints({ guildId: GUILD, userId: 'u1', amount: -5, source: 'admin_command', actorId: ADMIN, reason: null });

        expect((await store.getUserPoints(GUILD, 'u1')).seasonPoints).toBe(15);
        const ledger = await store.listLedger(GUILD, { page: 1, pageSize: 10 });
        expect(ledger.total).toBe(2);
        expect(ledger.entries[0]).toMatchObject({ amount: -5, source: 'admin_command', actorId: ADMIN });
    });

    it('refuses to drop the season balance below zero', async () => {
        await store.adjustPoints({ guildId: GUILD, userId: 'u1', amount: 3, source: 'admin_dashboard', actorId: ADMIN, reason: null });

        await expect(
            store.adjustPoints({ guildId: GUILD, userId: 'u1', amount: -4, source: 'admin_dashboard', actorId: ADMIN, reason: null }),
        ).rejects.toBeInstanceOf(PointsBalanceError);
        expect((await store.getUserPoints(GUILD, 'u1')).seasonPoints).toBe(3);
        expect((await store.listLedger(GUILD, { page: 1, pageSize: 10 })).total).toBe(1);
    });

    it('rejects a zero adjustment', async () => {
        await expect(
            store.adjustPoints({ guildId: GUILD, userId: 'u1', amount: 0, source: 'admin_dashboard', actorId: ADMIN, reason: null }),
        ).rejects.toThrow();
    });
});

describe('leaderboard', () => {
    it('ranks with shared places for ties and skips zero balances', async () => {
        await award([
            { userId: 'a', amount: 10 },
            { userId: 'b', amount: 10 },
            { userId: 'c', amount: 3 },
        ]);
        await store.adjustPoints({ guildId: GUILD, userId: 'd', amount: 1, source: 'admin_dashboard', actorId: ADMIN, reason: null });
        await store.adjustPoints({ guildId: GUILD, userId: 'd', amount: -1, source: 'admin_dashboard', actorId: ADMIN, reason: null });

        const page = await store.getLeaderboardPage(GUILD, { type: 'season' }, 1, 10);
        expect(page.total).toBe(3);
        expect(page.entries).toEqual([
            { place: 1, userId: 'a', points: 10 },
            { place: 1, userId: 'b', points: 10 },
            { place: 3, userId: 'c', points: 3 },
        ]);
        expect((await store.getUserPoints(GUILD, 'c')).seasonRank).toBe(3);
        expect((await store.getUserPoints(GUILD, 'd')).seasonRank).toBeNull();
    });

    it('paginates', async () => {
        await award([
            { userId: 'a', amount: 3 },
            { userId: 'b', amount: 2 },
            { userId: 'c', amount: 1 },
        ]);
        const page = await store.getLeaderboardPage(GUILD, { type: 'alltime' }, 2, 2);
        expect(page).toMatchObject({ page: 2, pageCount: 2, total: 3 });
        expect(page.entries).toEqual([{ place: 3, userId: 'c', points: 1 }]);
    });
});

describe('seasons', () => {
    it('closes a season with a snapshot, keeps all-time and starts fresh', async () => {
        await award([{ userId: 'a', amount: 10 }, { userId: 'b', amount: 6 }]);
        now = 2_000;

        const closed = await store.closeSeason(GUILD, ADMIN);
        expect(closed.season).toMatchObject({ name: 'Sezon 1', status: 'closed', endedAt: 2_000 });
        expect(closed.results.map((result) => result.userId)).toEqual(['a', 'b']);
        expect(await store.getActiveSeason(GUILD)).toBeNull();

        const archived = await store.getLeaderboardPage(GUILD, { type: 'archived', seasonId: closed.season.id }, 1, 10);
        expect(archived.entries[0]).toEqual({ place: 1, userId: 'a', points: 10 });

        const next = await store.startSeason(GUILD, 'Zima 2026', ADMIN);
        expect(next.status).toBe('active');
        await award([{ userId: 'b', amount: 3 }], 'test:2');

        expect(await store.getUserPoints(GUILD, 'a')).toMatchObject({ seasonPoints: 0, alltimePoints: 10, seasonRank: null });
        expect(await store.getUserPoints(GUILD, 'b')).toMatchObject({ seasonPoints: 3, alltimePoints: 9, alltimeRank: 2 });
        expect((await store.listSeasons(GUILD)).map((season) => season.name)).toEqual(['Zima 2026', 'Sezon 1']);
    });

    it('allows only one active season', async () => {
        await store.startSeason(GUILD, 'A', ADMIN);
        await expect(store.startSeason(GUILD, 'B', ADMIN)).rejects.toBeInstanceOf(PointsSeasonError);
    });

    it('refuses to close when there is no active season', async () => {
        await expect(store.closeSeason(GUILD, ADMIN)).rejects.toBeInstanceOf(PointsSeasonError);
    });

    it('names auto-created seasons by count', async () => {
        await award([{ userId: 'a', amount: 1 }]);
        await store.closeSeason(GUILD, ADMIN);
        const result = await award([{ userId: 'a', amount: 1 }], 'test:2');
        expect(result.season.name).toBe('Sezon 2');
    });
});
