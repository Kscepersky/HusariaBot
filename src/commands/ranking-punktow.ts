import { ChatInputCommandInteraction, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { buildPointsLeaderboardMessage } from '../points/leaderboard-buttons.js';
import type { PointsLeaderboardScope } from '../points/leaderboard-ui.js';
import { createLogger } from '../utils/logger.js';

const logger = createLogger('commands:ranking-punktow');

export const rankingPunktowCommand = {
    data: new SlashCommandBuilder()
        .setName('ranking-punktow')
        .setDescription('🏆 Ranking punktów eventowych')
        .setDMPermission(false)
        .addStringOption((option) => option
            .setName('zakres')
            .setDescription('Bieżący sezon albo wszech czasów')
            .setRequired(false)
            .addChoices(
                { name: 'Bieżący sezon', value: 'season' },
                { name: 'Wszech czasów', value: 'alltime' },
            )),

    async execute(interaction: ChatInputCommandInteraction): Promise<void> {
        if (!interaction.guildId) {
            await interaction.reply({ content: '❌ Ta komenda działa tylko na serwerze.', flags: MessageFlags.Ephemeral });
            return;
        }
        const scope: PointsLeaderboardScope = interaction.options.getString('zakres') === 'alltime' ? 'alltime' : 'season';
        await interaction.deferReply();

        try {
            const message = await buildPointsLeaderboardMessage(interaction.guildId, scope, 1);
            await interaction.editReply({ content: '', embeds: message.embeds, components: message.components });
        } catch (error) {
            logger.error('POINTS_RANKING_FAILED', 'Nie udalo sie wykonac /ranking-punktow.', { scope }, error);
            await interaction.editReply({ content: '❌ Nie udało się załadować rankingu.', embeds: [], components: [] });
        }
    },
};
