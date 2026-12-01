import { z } from 'zod';

/**
 * Nagrody punktowe za miejsca w evencie. Czysta logika - bez bazy, wspolna dla wszystkich gier.
 */

export const MAX_REWARD_PLACES = 10;
export const MAX_REWARD_POINTS = 1000;
export const DEFAULT_REWARD_TABLE: readonly number[] = Object.freeze([10, 6, 3]);

const rewardAmountSchema = z.number().int().min(0).max(MAX_REWARD_POINTS);

/** Tabela nagrod: indeks 0 = 1. miejsce. */
export const rewardTableSchema = z.array(rewardAmountSchema).min(1).max(MAX_REWARD_PLACES);

export const rewardConfigSchema = z.object({
    table: rewardTableSchema,
    participation: rewardAmountSchema.default(0),
});

export interface RewardConfig {
    /** Indeks 0 = 1. miejsce. */
    table: readonly number[];
    /** Punkty dla graczy spoza tabeli (domyslnie 0). */
    participation?: number;
}

export interface PlacedPlayer {
    userId: string;
    /** Miejsce od 1; remisy maja to samo miejsce. */
    place: number;
}

export interface PlacementReward {
    userId: string;
    place: number;
    amount: number;
}

function rewardForPlace(place: number, table: readonly number[], participation: number): number {
    const fromTable = place >= 1 ? table[place - 1] : undefined;
    return fromTable ?? participation;
}

/** Wylicza nagrody dla graczy; pomija graczy z nagroda 0. Nie modyfikuje wejscia. */
export function computePlacementRewards(
    standings: readonly PlacedPlayer[],
    config: Readonly<RewardConfig>,
): PlacementReward[] {
    const participation = config.participation ?? 0;
    return standings
        .map((player) => ({
            userId: player.userId,
            place: player.place,
            amount: rewardForPlace(player.place, config.table, participation),
        }))
        .filter((reward) => reward.amount > 0);
}
