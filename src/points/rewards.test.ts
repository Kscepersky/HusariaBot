import { describe, expect, it } from 'vitest';
import {
    DEFAULT_REWARD_TABLE,
    MAX_REWARD_PLACES,
    MAX_REWARD_POINTS,
    computePlacementRewards,
    rewardTableSchema,
} from './rewards.js';

describe('computePlacementRewards', () => {
    it('awards points by place according to the table', () => {
        const rewards = computePlacementRewards(
            [
                { userId: 'a', place: 1 },
                { userId: 'b', place: 2 },
                { userId: 'c', place: 3 },
                { userId: 'd', place: 4 },
            ],
            { table: [10, 6, 3] },
        );

        expect(rewards).toEqual([
            { userId: 'a', place: 1, amount: 10 },
            { userId: 'b', place: 2, amount: 6 },
            { userId: 'c', place: 3, amount: 3 },
        ]);
    });

    it('gives tied players the same reward for their shared place', () => {
        const rewards = computePlacementRewards(
            [
                { userId: 'a', place: 1 },
                { userId: 'b', place: 1 },
                { userId: 'c', place: 3 },
            ],
            { table: [10, 6, 3] },
        );

        expect(rewards.map((reward) => reward.amount)).toEqual([10, 10, 3]);
    });

    it('awards participation points to players outside the table', () => {
        const rewards = computePlacementRewards(
            [
                { userId: 'a', place: 1 },
                { userId: 'b', place: 2 },
            ],
            { table: [10], participation: 1 },
        );

        expect(rewards).toEqual([
            { userId: 'a', place: 1, amount: 10 },
            { userId: 'b', place: 2, amount: 1 },
        ]);
    });

    it('skips zero rewards and does not mutate input', () => {
        const standings = Object.freeze([Object.freeze({ userId: 'a', place: 1 })]);
        expect(computePlacementRewards(standings, { table: [0] })).toEqual([]);
        expect(standings).toEqual([{ userId: 'a', place: 1 }]);
    });

    it('returns nothing for empty standings', () => {
        expect(computePlacementRewards([], { table: DEFAULT_REWARD_TABLE })).toEqual([]);
    });
});

describe('rewardTableSchema', () => {
    it('accepts the default table', () => {
        expect(rewardTableSchema.parse(DEFAULT_REWARD_TABLE)).toEqual([10, 6, 3]);
    });

    it('rejects empty, too long, negative or fractional tables', () => {
        expect(rewardTableSchema.safeParse([]).success).toBe(false);
        expect(rewardTableSchema.safeParse(Array(MAX_REWARD_PLACES + 1).fill(1)).success).toBe(false);
        expect(rewardTableSchema.safeParse([-1]).success).toBe(false);
        expect(rewardTableSchema.safeParse([1.5]).success).toBe(false);
        expect(rewardTableSchema.safeParse([MAX_REWARD_POINTS + 1]).success).toBe(false);
    });
});
