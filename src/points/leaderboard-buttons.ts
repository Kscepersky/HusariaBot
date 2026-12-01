import type { ButtonInteraction, InteractionUpdateOptions } from 'discord.js';
import { createLogger } from '../utils/logger.js';
import { getPointsStore } from './store.js';
import {
    POINTS_LEADERBOARD_PAGE_SIZE,
    buildPointsLeaderboardButtons,
    buildPointsLeaderboardEmbed,
    parsePointsLeaderboardCustomId,
    type PointsLeaderboardScope,
} from './leaderboard-ui.js';

const logger = createLogger('points:leaderboard');

/** Wspolne dla komendy i przyciskow: embed + przyciski dla danej strony rankingu. */
export async function buildPointsLeaderboardMessage(
    guildId: string,
    scope: PointsLeaderboardScope,
    page: number,
): Promise<Pick<InteractionUpdateOptions, 'content' | 'embeds' | 'components'>> {
    const store = await getPointsStore();
    const [data, season] = await Promise.all([
        store.getLeaderboardPage(guildId, { type: scope }, page, POINTS_LEADERBOARD_PAGE_SIZE),
        store.getActiveSeason(guildId),
    ]);
    return {
        content: '',
        embeds: [buildPointsLeaderboardEmbed(data, scope, season?.name ?? null)],
        components: [buildPointsLeaderboardButtons(data, scope)],
    };
}

export async function handlePointsLeaderboardButton(interaction: ButtonInteraction): Promise<boolean> {
    const parsed = parsePointsLeaderboardCustomId(interaction.customId);
    if (!parsed) {
        return false;
    }
    if (!interaction.guildId) {
        await interaction.update({ content: '❌ Ranking działa tylko na serwerze.', embeds: [], components: [] });
        return true;
    }

    try {
        await interaction.update(await buildPointsLeaderboardMessage(interaction.guildId, parsed.scope, parsed.page));
    } catch (error) {
        logger.error('POINTS_LEADERBOARD_PAGE_FAILED', 'Nie udalo sie zmienic strony rankingu punktow.', { scope: parsed.scope }, error);
        await interaction.update({ content: '❌ Nie udało się załadować rankingu.', embeds: [], components: [] });
    }
    return true;
}
