import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPointsStore, type PointsStore } from '../points/store.js';
import { awardEventResults } from './award-event-results.js';
import { getEventGame, listEventGames } from './game-registry.js';

let store: PointsStore;

beforeEach(async () => {
    store = await createPointsStore(':memory:');
});

afterEach(async () => {
    await store.close();
});

const standings = [
    { userId: 'a', place: 1 },
    { userId: 'b', place: 2 },
    { userId: 'c', place: 3 },
    { userId: 'd', place: 4 },
];

describe('awardEventResults', () => {
    it('awards placement points and reports what was granted', async () => {
        const result = await awardEventResults(
            { gameId: 'husariada', eventId: 'e1', guildId: 'g', standings, rewardConfig: { table: [10, 6, 3] } },
            store,
        );

        expect(result.rewards).toEqual([
            { userId: 'a', place: 1, amount: 10 },
            { userId: 'b', place: 2, amount: 6 },
            { userId: 'c', place: 3, amount: 3 },
        ]);
        expect(result.seasonName).toBe('Sezon 1');
        expect((await store.getUserPoints('g', 'a')).seasonPoints).toBe(10);
        const ledger = await store.listLedger('g', { page: 1, pageSize: 10 });
        expect(ledger.entries[0]).toMatchObject({ source: 'game', sourceRef: 'husariada:e1' });
    });

    it('does not award twice for the same event', async () => {
        const input = { gameId: 'husariada', eventId: 'e1', guildId: 'g', standings, rewardConfig: { table: [10] } };
        await awardEventResults(input, store);
        const again = await awardEventResults(input, store);

        expect(again.newlyAwarded).toBe(0);
        expect((await store.getUserPoints('g', 'a')).seasonPoints).toBe(10);
    });

    it('falls back to the game default table', async () => {
        const result = await awardEventResults({ gameId: 'husariada', eventId: 'e2', guildId: 'g', standings }, store);
        expect(result.rewards.map((reward) => reward.amount)).toEqual(getEventGame('husariada')?.defaultRewardConfig.table.slice(0, 3));
    });

    it('rejects unknown games', async () => {
        await expect(awardEventResults({ gameId: 'nope', eventId: 'e', guildId: 'g', standings }, store)).rejects.toThrow(/nieznana gra/i);
    });
});

describe('game registry', () => {
    it('lists husariada as a registered game', () => {
        expect(listEventGames().map((game) => game.id)).toContain('husariada');
    });
});
