import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPointsStore, setPointsStoreForTests, type PointsStore } from '../points/store.js';
import { punktyCommand } from './punkty.js';
import { rankingPunktowCommand } from './ranking-punktow.js';
import { punktyAdminCommand } from './punkty-admin.js';
import { handlePointsLeaderboardButton } from '../points/leaderboard-buttons.js';

const OWNER_ID = '100000000000000001';
const STRANGER_ID = '100000000000000009';
process.env.OWNER_ID = OWNER_ID;
process.env.PERMISSIONS_DB_PATH = ':memory:';

const GUILD = 'guild-1';
let store: PointsStore;

beforeEach(async () => {
    store = await createPointsStore(':memory:');
    setPointsStoreForTests(store);
});

afterEach(async () => {
    setPointsStoreForTests(null);
    await store.close();
});

interface FakeOptions {
    user?: { id: string } | null;
    integer?: number | null;
    string?: string | null;
    subcommand?: string;
}

function interaction(userId: string, options: FakeOptions = {}) {
    return {
        guildId: GUILD,
        user: { id: userId },
        options: {
            getUser: vi.fn(() => options.user ?? null),
            getInteger: vi.fn(() => options.integer ?? null),
            getString: vi.fn(() => options.string ?? null),
            getSubcommand: vi.fn(() => options.subcommand ?? ''),
        },
        reply: vi.fn().mockResolvedValue(undefined),
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: vi.fn().mockResolvedValue(undefined),
    };
}

function lastEmbed(fake: ReturnType<typeof interaction>) {
    const payload = fake.editReply.mock.calls.at(-1)?.[0];
    return payload.embeds[0].toJSON();
}

describe('/punkty', () => {
    it('shows season and all-time points with ranks', async () => {
        await store.awardPoints({ guildId: GUILD, source: 'game', sourceRef: 'x:1', reason: null, actorId: null, entries: [{ userId: 'u1', amount: 10 }] });
        const fake = interaction('u1');

        await punktyCommand.execute(fake as never);

        const embed = lastEmbed(fake);
        expect(JSON.stringify(embed)).toContain('10 pkt');
        expect(JSON.stringify(embed)).toContain('#1');
        expect(JSON.stringify(embed)).toContain('Sezon 1');
    });

    it('can look up another user', async () => {
        const fake = interaction('u1', { user: { id: 'u2' } });
        await punktyCommand.execute(fake as never);
        expect(lastEmbed(fake).description).toContain('<@u2>');
    });
});

describe('/ranking-punktow', () => {
    it('renders the requested scope with paging buttons', async () => {
        await store.awardPoints({ guildId: GUILD, source: 'game', sourceRef: 'x:1', reason: null, actorId: null, entries: [{ userId: 'u1', amount: 7 }] });
        const fake = interaction('u1', { string: 'alltime' });

        await rankingPunktowCommand.execute(fake as never);

        const payload = fake.editReply.mock.calls[0][0];
        expect(payload.embeds[0].toJSON().description).toContain('<@u1> — **7 pkt**');
        expect(payload.components[0].toJSON().components[0].custom_id).toBe('points_lb:alltime:0');
    });

    it('pages through button clicks', async () => {
        const update = vi.fn().mockResolvedValue(undefined);
        const handled = await handlePointsLeaderboardButton({ customId: 'points_lb:season:2', guildId: GUILD, update } as never);
        expect(handled).toBe(true);
        expect(update).toHaveBeenCalledTimes(1);
        expect(await handlePointsLeaderboardButton({ customId: 'other:1', guildId: GUILD, update } as never)).toBe(false);
    });
});

describe('/punkty-admin', () => {
    it('adds and removes points for a user', async () => {
        const add = interaction(OWNER_ID, { subcommand: 'dodaj', user: { id: 'u1' }, integer: 15, string: 'Turniej' });
        await punktyAdminCommand.execute(add as never);
        expect(lastEmbed(add).title).toContain('Dodano');

        const remove = interaction(OWNER_ID, { subcommand: 'odejmij', user: { id: 'u1' }, integer: 5, string: null });
        await punktyAdminCommand.execute(remove as never);
        expect(lastEmbed(remove).title).toContain('Odjęto');

        expect((await store.getUserPoints(GUILD, 'u1')).seasonPoints).toBe(10);
        const ledger = await store.listLedger(GUILD, { page: 1, pageSize: 5 });
        expect(ledger.entries[0]).toMatchObject({ amount: -5, source: 'admin_command', actorId: OWNER_ID });
    });

    it('explains when removal would go below zero', async () => {
        const remove = interaction(OWNER_ID, { subcommand: 'odejmij', user: { id: 'u1' }, integer: 5 });
        await punktyAdminCommand.execute(remove as never);
        expect(remove.editReply.mock.calls.at(-1)?.[0].content).toContain('0 pkt');
    });

    it('denies users without the event-points section', async () => {
        const add = interaction(STRANGER_ID, { subcommand: 'dodaj', user: { id: 'u1' }, integer: 5 });
        await punktyAdminCommand.execute(add as never);
        expect(add.reply).toHaveBeenCalled();
        expect((await store.getUserPoints(GUILD, 'u1')).seasonPoints).toBe(0);
    });
});
