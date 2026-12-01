import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPointsStore, type PointsStore } from '../points/store.js';
import { createHusariadaRewardsHook } from './points.js';
import { DEFAULT_SETTINGS, type HusariadaEvent, type Standing } from './types.js';

let store: PointsStore;

beforeEach(async () => {
    store = await createPointsStore(':memory:');
});

afterEach(async () => {
    await store.close();
});

function event(rewardConfig: HusariadaEvent['rewardConfig'] = null): HusariadaEvent {
    return {
        id: 'e1', quizId: 'q', quizTitle: 'Quiz', status: 'finished', phase: 'finished', currentIndex: 0, questionCount: 1,
        settings: DEFAULT_SETTINGS, startedBy: 'admin', createdAt: 0, startedAt: 0, finishedAt: 1, questionStartedAt: null,
        questionDeadlineAt: null, questionMessageId: null, pauseRequested: false, rewardConfig, pointsAwardedAt: null,
    };
}

function standing(place: number, userId: string, points: number): Standing {
    return {
        place, userId, points, correctCount: points > 0 ? 1 : 0, answeredCount: 1, correctResponseMs: 0, displayName: userId, avatarUrl: null,
    };
}

describe('createHusariadaRewardsHook', () => {
    it('uses the event reward table and skips players without quiz points', async () => {
        const hook = createHusariadaRewardsHook({ resolveGuildId: async () => 'g', store });
        const rewards = await hook(event({ table: [5, 2], participation: 0 }), [standing(1, 'a', 900), standing(2, 'b', 0)]);

        expect(rewards).toEqual([{ userId: 'a', place: 1, amount: 5 }]);
        expect((await store.getUserPoints('g', 'a')).seasonPoints).toBe(5);
        expect((await store.getUserPoints('g', 'b')).seasonPoints).toBe(0);
    });

    it('falls back to the default table', async () => {
        const hook = createHusariadaRewardsHook({ resolveGuildId: async () => 'g', store });
        const rewards = await hook(event(), [standing(1, 'a', 900)]);
        expect(rewards[0].amount).toBe(10);
    });

    it('fails loudly when the guild cannot be resolved', async () => {
        const hook = createHusariadaRewardsHook({ resolveGuildId: async () => null, store });
        await expect(hook(event(), [standing(1, 'a', 900)])).rejects.toThrow(/serwer/i);
    });
});
