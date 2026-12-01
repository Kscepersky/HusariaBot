import { describe, expect, it } from 'vitest';
import {
    buildPointsLeaderboardButtons,
    buildPointsLeaderboardCustomId,
    buildPointsLeaderboardEmbed,
    parsePointsLeaderboardCustomId,
} from './leaderboard-ui.js';

describe('points leaderboard custom id', () => {
    it('round-trips scope and page', () => {
        expect(parsePointsLeaderboardCustomId(buildPointsLeaderboardCustomId('alltime', 3))).toEqual({ scope: 'alltime', page: 3 });
        expect(parsePointsLeaderboardCustomId(buildPointsLeaderboardCustomId('season', 1))).toEqual({ scope: 'season', page: 1 });
    });

    it('rejects foreign or malformed ids', () => {
        expect(parsePointsLeaderboardCustomId('economy_leaderboard:xp:1')).toBeNull();
        expect(parsePointsLeaderboardCustomId('points_lb:other:1')).toBeNull();
        expect(parsePointsLeaderboardCustomId('points_lb:season:abc')).toBeNull();
        expect(parsePointsLeaderboardCustomId('points_lb:season:0')).toEqual({ scope: 'season', page: 1 });
    });
});

describe('buildPointsLeaderboardEmbed', () => {
    const page = {
        entries: [
            { place: 1, userId: '1', points: 20 },
            { place: 1, userId: '2', points: 20 },
            { place: 3, userId: '3', points: 5 },
        ],
        page: 1,
        pageCount: 2,
        total: 13,
    };

    it('shows season name, medals with shared places and paging footer', () => {
        const embed = buildPointsLeaderboardEmbed(page, 'season', 'Zima 2026').toJSON();
        expect(embed.title).toContain('Zima 2026');
        expect(embed.description).toContain('🥇 <@1> — **20 pkt**');
        expect(embed.description).toContain('🥇 <@2>');
        expect(embed.description).toContain('🥉 <@3>');
        expect(embed.footer?.text).toContain('1/2');
    });

    it('handles an empty ranking', () => {
        const embed = buildPointsLeaderboardEmbed({ entries: [], page: 1, pageCount: 1, total: 0 }, 'alltime', null).toJSON();
        expect(embed.description).toContain('Nikt jeszcze');
    });

    it('disables buttons at the edges', () => {
        const [prev, next] = buildPointsLeaderboardButtons(page, 'season').toJSON().components as { disabled?: boolean }[];
        expect(prev.disabled).toBe(true);
        expect(next.disabled).toBe(false);
    });
});
