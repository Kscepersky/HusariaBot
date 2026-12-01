import {
    ChatInputCommandInteraction,
    EmbedBuilder,
    MessageFlags,
    SlashCommandBuilder,
    type SlashCommandSubcommandBuilder,
} from 'discord.js';
import { getPointsStore, PointsBalanceError } from '../points/store.js';
import { MAX_POINTS_PER_OPERATION, MAX_REASON_LENGTH } from '../points/types.js';
import { HusariaColors } from '../utils/husaria-theme.js';
import { createLogger } from '../utils/logger.js';
import { ensureSectionAccess } from '../utils/role-access.js';

const logger = createLogger('commands:punkty-admin');

type AdminAction = 'dodaj' | 'odejmij';

function addTargetOptions(subcommand: SlashCommandSubcommandBuilder, verb: string): SlashCommandSubcommandBuilder {
    return subcommand
        .addUserOption((option) => option.setName('uzytkownik').setDescription(`Komu ${verb} punkty`).setRequired(true))
        .addIntegerOption((option) => option
            .setName('ilosc')
            .setDescription('Liczba punktów')
            .setMinValue(1)
            .setMaxValue(MAX_POINTS_PER_OPERATION)
            .setRequired(true))
        .addStringOption((option) => option
            .setName('powod')
            .setDescription('Powód (np. wygrana w evencie na żywo)')
            .setMaxLength(MAX_REASON_LENGTH)
            .setRequired(false));
}

export const punktyAdminCommand = {
    data: new SlashCommandBuilder()
        .setName('punkty-admin')
        .setDescription('🛠️ Ręczna korekta punktów eventowych')
        .setDefaultMemberPermissions(null)
        .setDMPermission(false)
        .addSubcommand((subcommand) => addTargetOptions(subcommand.setName('dodaj').setDescription('➕ Dodaj punkty eventowe'), 'dodać'))
        .addSubcommand((subcommand) => addTargetOptions(subcommand.setName('odejmij').setDescription('➖ Odejmij punkty eventowe'), 'odjąć')),

    async execute(interaction: ChatInputCommandInteraction): Promise<void> {
        if (!(await ensureSectionAccess(interaction, 'event-points'))) {
            return;
        }
        if (!interaction.guildId) {
            await interaction.reply({ content: '❌ Ta komenda działa tylko na serwerze.', flags: MessageFlags.Ephemeral });
            return;
        }

        const action = interaction.options.getSubcommand() as AdminAction;
        const target = interaction.options.getUser('uzytkownik', true);
        const amount = interaction.options.getInteger('ilosc', true);
        const reason = interaction.options.getString('powod')?.trim() || null;
        const signed = action === 'odejmij' ? -amount : amount;
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        try {
            const store = await getPointsStore();
            await store.adjustPoints({
                guildId: interaction.guildId,
                userId: target.id,
                amount: signed,
                source: 'admin_command',
                actorId: interaction.user.id,
                reason,
            });
            const points = await store.getUserPoints(interaction.guildId, target.id);
            logger.info('POINTS_ADMIN_ADJUSTED', 'Reczna korekta punktow eventowych.', {
                actorUserId: interaction.user.id, targetUserId: target.id, amount: signed,
            });

            const embed = new EmbedBuilder()
                .setColor(signed > 0 ? HusariaColors.GREEN : HusariaColors.RED)
                .setTitle(signed > 0 ? '✅ Dodano punkty eventowe' : '✅ Odjęto punkty eventowe')
                .setDescription(`${signed > 0 ? 'Dodano' : 'Odjęto'} **${amount} pkt** użytkownikowi <@${target.id}>.`)
                .addFields(
                    { name: 'Stan w sezonie', value: `${points.seasonPoints} pkt`, inline: true },
                    { name: 'Wszech czasów', value: `${points.alltimePoints} pkt`, inline: true },
                    { name: 'Powód', value: reason ?? 'Brak powodu', inline: false },
                )
                .setTimestamp();
            await interaction.editReply({ content: '', embeds: [embed] });
        } catch (error) {
            if (error instanceof PointsBalanceError) {
                await interaction.editReply({ content: `❌ ${error.message}`, embeds: [] });
                return;
            }
            logger.error('POINTS_ADMIN_FAILED', 'Nie udalo sie wykonac /punkty-admin.', { targetUserId: target.id, action }, error);
            await interaction.editReply({ content: '❌ Wystąpił błąd podczas zmiany punktów.', embeds: [] });
        }
    },
};
