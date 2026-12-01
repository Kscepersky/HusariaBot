import { computePlacementRewards, rewardConfigSchema, type PlacedPlayer, type PlacementReward, type RewardConfig } from '../points/rewards.js';
import { getPointsStore, type PointsStore } from '../points/store.js';
import { getEventGame } from './game-registry.js';

/**
 * Wspolna sciezka "event zakonczony -> nagrody punktowe" dla wszystkich gier.
 * Idempotentna: ponowne wywolanie dla tego samego eventu nic nie dopisze.
 */

export interface AwardEventResultsInput {
    gameId: string;
    eventId: string;
    guildId: string;
    standings: readonly PlacedPlayer[];
    /** Gdy brak - domyslna tabela gry z rejestru. */
    rewardConfig?: RewardConfig | null;
    reason?: string | null;
}

export interface AwardEventResultsOutcome {
    rewards: PlacementReward[];
    seasonName: string | null;
    /** Ile wpisow faktycznie dopisano (0 przy ponownym wywolaniu). */
    newlyAwarded: number;
}

export function eventSourceRef(gameId: string, eventId: string): string {
    return `${gameId}:${eventId}`;
}

export async function awardEventResults(
    input: AwardEventResultsInput,
    store?: PointsStore,
): Promise<AwardEventResultsOutcome> {
    const game = getEventGame(input.gameId);
    if (!game) {
        throw new Error(`Nieznana gra eventowa: ${input.gameId}`);
    }
    const config = rewardConfigSchema.parse(input.rewardConfig ?? game.defaultRewardConfig);
    const rewards = computePlacementRewards(input.standings, config);
    if (rewards.length === 0) {
        return { rewards, seasonName: null, newlyAwarded: 0 };
    }

    const pointsStore = store ?? await getPointsStore();
    const result = await pointsStore.awardPoints({
        guildId: input.guildId,
        source: 'game',
        sourceRef: eventSourceRef(input.gameId, input.eventId),
        reason: input.reason ?? `${game.label}: nagroda za miejsce`,
        actorId: null,
        entries: rewards.map((reward) => ({ userId: reward.userId, amount: reward.amount })),
    });
    return { rewards, seasonName: result.season.name, newlyAwarded: result.applied.length };
}
