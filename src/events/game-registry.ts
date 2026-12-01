import { DEFAULT_REWARD_TABLE, type RewardConfig } from '../points/rewards.js';

/**
 * Rejestr gier eventowych. Kazda gra, ktora przyznaje punkty, musi tu byc wpisana -
 * dashboard bierze stad nazwy i domyslne tabele nagrod.
 */

export interface EventGameDefinition {
    id: string;
    label: string;
    defaultRewardConfig: Readonly<RewardConfig>;
}

const GAMES: readonly EventGameDefinition[] = Object.freeze([
    {
        id: 'husariada',
        label: 'Husariada (quiz)',
        defaultRewardConfig: Object.freeze({ table: [...DEFAULT_REWARD_TABLE], participation: 0 }),
    },
]);

export function listEventGames(): readonly EventGameDefinition[] {
    return GAMES;
}

export function getEventGame(gameId: string): EventGameDefinition | null {
    return GAMES.find((game) => game.id === gameId) ?? null;
}
