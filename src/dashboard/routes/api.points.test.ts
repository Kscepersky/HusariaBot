import { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPermissionStore, type PermissionStore } from '../../permissions/permission-store.js';
import { createPointsStore, setPointsStoreForTests, type PointsStore } from '../../points/store.js';

let permissionStore: PermissionStore;
let pointsStore: PointsStore;

vi.mock('../../permissions/permission-store.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../permissions/permission-store.js')>()),
    getPermissionStore: vi.fn(async () => permissionStore),
}));

vi.mock('../discord-api.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../discord-api.js')>()),
    getGuildMember: vi.fn(async () => ({ roles: [], user: { id: '1' } })),
}));

vi.mock('./leaderboard-profiles.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./leaderboard-profiles.js')>()),
    resolveLeaderboardProfilesWithLimit: vi.fn(async (_guildId: string, userIds: string[]) =>
        userIds.map((id) => [id, { displayName: `user-${id}`, avatarUrl: null }] as const)),
}));

import { pointsRouter } from './api.points.js';

const GUILD = '999999999999999999';
const OWNER = '111111111111111111';
const STAFF = '222222222222222222';
const OUTSIDER = '333333333333333333';
const PLAYER = '444444444444444444';

let server: Server;
let baseUrl: string;
let sessionUserId: string | undefined;

async function api(method: string, path: string, body?: unknown, as: string = STAFF): Promise<{ status: number; body: any }> {
    sessionUserId = as || undefined;
    const response = await fetch(`${baseUrl}/api${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
}

beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use((req: Request, _res: Response, next: NextFunction) => {
        (req as unknown as { session: unknown }).session = {
            user: sessionUserId ? { id: sessionUserId, username: 'tester' } : undefined,
        };
        next();
    });
    app.use('/api', pointsRouter);
    await new Promise<void>((resolve) => {
        server = app.listen(0, () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(async () => {
    process.env.OWNER_ID = OWNER;
    process.env.GUILD_ID = GUILD;
    permissionStore = await createPermissionStore(':memory:');
    await permissionStore.setSections(STAFF, ['event-points'], OWNER);
    pointsStore = await createPointsStore(':memory:');
    setPointsStoreForTests(pointsStore);

    return async () => {
        setPointsStoreForTests(null);
        await pointsStore.close();
    };
});

describe('dostep', () => {
    it('wymaga sekcji event-points', async () => {
        expect((await api('GET', '/points/leaderboard', undefined, OUTSIDER)).status).toBe(403);
        expect((await api('GET', '/points/leaderboard', undefined, '')).status).toBe(401);
        expect((await api('GET', '/points/leaderboard')).status).toBe(200);
    });

    it('sezony moze zmieniac tylko owner', async () => {
        expect((await api('POST', '/points/seasons/start', { name: 'Zima' })).status).toBe(403);
        expect((await api('POST', '/points/seasons/close', { confirm: true })).status).toBe(403);
        expect((await api('POST', '/points/seasons/start', { name: 'Zima' }, OWNER)).status).toBe(201);
    });
});

describe('korekty i ranking', () => {
    it('dodaje punkty, pokazuje ranking z nickami i historie', async () => {
        const added = await api('POST', '/points/adjust', { userId: PLAYER, amount: 12, reason: 'Turniej live' });
        expect(added.status, JSON.stringify(added.body)).toBe(201);
        expect(added.body.points).toMatchObject({ seasonPoints: 12, alltimePoints: 12 });

        const leaderboard = await api('GET', '/points/leaderboard?scope=season&page=1');
        expect(leaderboard.body.entries).toEqual([{ place: 1, userId: PLAYER, points: 12, displayName: `user-${PLAYER}`, avatarUrl: null }]);
        expect(leaderboard.body.season.name).toBe('Sezon 1');

        const ledger = await api('GET', '/points/ledger?page=1');
        expect(ledger.body.total).toBe(1);
        expect(ledger.body.entries[0]).toMatchObject({ amount: 12, source: 'admin_dashboard', actorId: STAFF, reason: 'Turniej live' });

        const user = await api('GET', `/points/user/${PLAYER}`);
        expect(user.body.points).toMatchObject({ seasonPoints: 12, seasonRank: 1 });
    });

    it('odrzuca bledne dane i zejscie ponizej zera', async () => {
        expect((await api('POST', '/points/adjust', { userId: 'abc', amount: 5 })).status).toBe(400);
        expect((await api('POST', '/points/adjust', { userId: PLAYER, amount: 0 })).status).toBe(400);
        const negative = await api('POST', '/points/adjust', { userId: PLAYER, amount: -5 });
        expect(negative.status).toBe(409);
        expect(negative.body.error).toContain('0 pkt');
        expect((await api('GET', '/points/user/nie-snowflake')).status).toBe(400);
        expect((await api('GET', '/points/leaderboard?scope=bzdura')).status).toBe(400);
    });
});

describe('sezony', () => {
    it('zamyka sezon z archiwum i startuje nowy', async () => {
        await api('POST', '/points/adjust', { userId: PLAYER, amount: 7 });

        expect((await api('POST', '/points/seasons/close', {}, OWNER)).status).toBe(400);
        const closed = await api('POST', '/points/seasons/close', { confirm: true }, OWNER);
        expect(closed.status, JSON.stringify(closed.body)).toBe(200);
        expect(closed.body.results).toHaveLength(1);
        expect((await api('POST', '/points/seasons/close', { confirm: true }, OWNER)).status).toBe(409);

        const seasons = await api('GET', '/points/seasons');
        expect(seasons.body.active).toBeNull();
        const archivedId = seasons.body.seasons[0].id;
        const archived = await api('GET', `/points/leaderboard?scope=${archivedId}`);
        expect(archived.body.entries[0]).toMatchObject({ userId: PLAYER, points: 7 });

        const started = await api('POST', '/points/seasons/start', { name: 'Wiosna 2027' }, OWNER);
        expect(started.body.season).toMatchObject({ name: 'Wiosna 2027', status: 'active' });
        expect((await api('POST', '/points/seasons/start', { name: 'Druga' }, OWNER)).status).toBe(409);
    });
});
