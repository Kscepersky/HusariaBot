import { awardEventResults } from '../events/award-event-results.js';
import type { PointsStore } from '../points/store.js';
import type { HusariadaRewardsHook } from './engine-types.js';

/** Identyfikator Husariady w rejestrze gier eventowych. */
export const HUSARIADA_GAME_ID = 'husariada';

export interface HusariadaRewardsDeps {
    /** Serwer, na ktorym trwa event (z kanalu Husariady). */
    resolveGuildId: () => Promise<string | null>;
    /** Tylko testy - domyslnie wspolna baza punktow. */
    store?: PointsStore;
}

/**
 * Nagrody punktowe dla Husariady: tylko gracze z dodatnim wynikiem w quizie,
 * wg tabeli ustawionej przy starcie (albo domyslnej z rejestru gier).
 */
export function createHusariadaRewardsHook(deps: HusariadaRewardsDeps): HusariadaRewardsHook {
    return async (event, standings) => {
        const guildId = await deps.resolveGuildId();
        if (!guildId) {
            throw new Error('Nie udało się ustalić serwera dla kanału Husariady — punkty nie zostały przyznane.');
        }
        const scored = standings.filter((entry) => entry.points > 0);
        const outcome = await awardEventResults(
            {
                gameId: HUSARIADA_GAME_ID,
                eventId: event.id,
                guildId,
                standings: scored,
                rewardConfig: event.rewardConfig,
                reason: `Husariada: ${event.quizTitle}`,
            },
            deps.store,
        );
        return outcome.rewards;
    };
}
