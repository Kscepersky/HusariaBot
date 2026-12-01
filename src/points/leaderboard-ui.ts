import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { HusariaColors } from '../utils/husaria-theme.js';
import type { LeaderboardPage } from './types.js';

/** Czyste buildery rankingu punktow eventowych (embed + paginacja przyciskami). */

export const POINTS_LEADERBOARD_PAGE_SIZE = 10;
const CUSTOM_ID_PREFIX = 'points_lb';
const MEDALS = ['🥇', '🥈', '🥉'] as const;

export type PointsLeaderboardScope = 'season' | 'alltime';

export interface ParsedPointsLeaderboardId {
    scope: PointsLeaderboardScope;
    page: number;
}

export function buildPointsLeaderboardCustomId(scope: PointsLeaderboardScope, page: number): string {
    return `${CUSTOM_ID_PREFIX}:${scope}:${page}`;
}

export function parsePointsLeaderboardCustomId(customId: string): ParsedPointsLeaderboardId | null {
    const match = /^points_lb:(season|alltime):(\d{1,6})$/.exec(customId);
    if (!match) return null;
    return { scope: match[1] as PointsLeaderboardScope, page: Math.max(1, Number.parseInt(match[2], 10)) };
}

function placeLabel(place: number): string {
    return place <= MEDALS.length ? MEDALS[place - 1] : `**${place}.**`;
}

export function buildPointsLeaderboardEmbed(
    data: LeaderboardPage,
    scope: PointsLeaderboardScope,
    seasonName: string | null,
): EmbedBuilder {
    const title = scope === 'season'
        ? `🎖️ Ranking punktów eventowych — ${seasonName ?? 'brak aktywnego sezonu'}`
        : '🎖️ Ranking punktów eventowych — wszech czasów';
    const embed = new EmbedBuilder()
        .setColor(HusariaColors.GOLD)
        .setTitle(title)
        .setFooter({ text: `Strona ${data.page}/${data.pageCount} | Osób: ${data.total}` })
        .setTimestamp();

    if (data.entries.length === 0) {
        return embed.setDescription('Nikt jeszcze nie zdobył punktów eventowych. Weź udział w evencie!');
    }
    const lines = data.entries.map((entry) => `${placeLabel(entry.place)} <@${entry.userId}> — **${entry.points} pkt**`);
    return embed.setDescription(lines.join('\n'));
}

export function buildPointsLeaderboardButtons(data: LeaderboardPage, scope: PointsLeaderboardScope): ActionRowBuilder<ButtonBuilder> {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId(buildPointsLeaderboardCustomId(scope, data.page - 1))
            .setLabel('⬅️ Poprzednia')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(data.page <= 1),
        new ButtonBuilder()
            .setCustomId(buildPointsLeaderboardCustomId(scope, data.page + 1))
            .setLabel('Następna ➡️')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(data.page >= data.pageCount),
    );
}
