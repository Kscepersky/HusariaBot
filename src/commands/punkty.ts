import { ChatInputCommandInteraction, EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { getPointsStore } from '../points/store.js';
import { HusariaColors } from '../utils/husaria-theme.js';
import { createLogger } from '../utils/logger.js';

const logger = createLogger('commands:punkty');

function rankLabel(rank: number | null): string {
    return rank === null ? '—' : `#${rank}`;
}

export const punktyCommand = {
    data: new SlashCommandBuilder()
        .setName('punkty')
        .setDescription('🎖️ Pokaż punkty eventowe (twoje albo innego użytkownika)')
        .setDMPermission(false)
        .addUserOption((option) => option
            .setName('uzytkownik')
            .setDescription('Czyje punkty pokazać (domyślnie twoje)')
            .setRequired(false)),

    async execute(interaction: ChatInputCommandInteraction): Promise<void> {
        if (!interaction.guildId) {
            await interaction.reply({ content: '❌ Ta komenda działa tylko na serwerze.', flags: MessageFlags.Ephemeral });
            return;
        }
        const target = interaction.options.getUser('uzytkownik') ?? interaction.user;
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        try {
            const store = await getPointsStore();
            const points = await store.getUserPoints(interaction.guildId, target.id);
            const seasonName = points.season?.name ?? 'brak aktywnego sezonu';
            const embed = new EmbedBuilder()
                .setColor(HusariaColors.GOLD)
                .setTitle('🎖️ Punkty eventowe')
                .setDescription(`Punkty zdobyte w eventach przez <@${target.id}>.`)
                .addFields(
                    { name: `Sezon: ${seasonName}`, value: `**${points.seasonPoints} pkt** · miejsce ${rankLabel(points.seasonRank)}`, inline: true },
                    { name: 'Wszech czasów', value: `**${points.alltimePoints} pkt** · miejsce ${rankLabel(points.alltimeRank)}`, inline: true },
                )
                .setTimestamp();
            await interaction.editReply({ content: '', embeds: [embed] });
        } catch (error) {
            logger.error('POINTS_COMMAND_FAILED', 'Nie udalo sie wykonac /punkty.', { targetUserId: target.id }, error);
            await interaction.editReply({ content: '❌ Wystąpił błąd podczas pobierania punktów.', embeds: [] });
        }
    },
};
