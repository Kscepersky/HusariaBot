import { z } from 'zod';

/** Pojedyncza operacja punktowa nie moze przekroczyc tej wartosci (ochrona przed literowkami). */
export const MAX_POINTS_PER_OPERATION = 100_000;
export const MAX_LEADERBOARD_PAGE_SIZE = 25;
export const MAX_LEDGER_PAGE_SIZE = 100;
export const MAX_REASON_LENGTH = 300;
export const MAX_SEASON_NAME_LENGTH = 60;

export const POINTS_SOURCES = ['game', 'admin_dashboard', 'admin_command'] as const;
export type PointsSource = (typeof POINTS_SOURCES)[number];
export type AdminPointsSource = Exclude<PointsSource, 'game'>;

export type SeasonStatus = 'active' | 'closed';

export interface PointsSeason {
    id: number;
    guildId: string;
    name: string;
    status: SeasonStatus;
    startedAt: number;
    endedAt: number | null;
    createdBy: string | null;
}

export interface LedgerEntry {
    id: number;
    guildId: string;
    userId: string;
    seasonId: number;
    amount: number;
    source: PointsSource;
    sourceRef: string | null;
    reason: string | null;
    actorId: string | null;
    createdAt: number;
}

export interface UserPoints {
    season: PointsSeason | null;
    seasonPoints: number;
    alltimePoints: number;
    /** null, gdy uzytkownik ma 0 punktow w danym zakresie. */
    seasonRank: number | null;
    alltimeRank: number | null;
}

export type LeaderboardScope =
    | { type: 'season' }
    | { type: 'alltime' }
    | { type: 'archived'; seasonId: number };

export interface LeaderboardEntry {
    place: number;
    userId: string;
    points: number;
}

export interface LeaderboardPage {
    entries: LeaderboardEntry[];
    page: number;
    pageCount: number;
    total: number;
}

export interface LedgerPage {
    entries: LedgerEntry[];
    total: number;
}

export interface AwardResult {
    season: PointsSeason;
    applied: LedgerEntry[];
    /** Uzytkownicy, ktorzy juz dostali punkty za ten sourceRef (idempotencja). */
    skippedUserIds: string[];
}

export interface CloseSeasonResult {
    season: PointsSeason;
    results: LeaderboardEntry[];
}

const idSchema = z.string().trim().min(1).max(64);
const reasonSchema = z.string().trim().max(MAX_REASON_LENGTH).nullable();

export const awardInputSchema = z.object({
    guildId: idSchema,
    source: z.enum(POINTS_SOURCES),
    sourceRef: z.string().trim().min(1).max(128),
    reason: reasonSchema,
    actorId: idSchema.nullable(),
    entries: z
        .array(z.object({
            userId: idSchema,
            amount: z.number().int().min(1).max(MAX_POINTS_PER_OPERATION),
        }))
        .max(1000),
});

export type AwardInput = z.input<typeof awardInputSchema>;

export const adjustInputSchema = z.object({
    guildId: idSchema,
    userId: idSchema,
    amount: z
        .number()
        .int()
        .min(-MAX_POINTS_PER_OPERATION)
        .max(MAX_POINTS_PER_OPERATION)
        .refine((value) => value !== 0, 'Ilość punktów nie może być zerem.'),
    source: z.enum(['admin_dashboard', 'admin_command']),
    actorId: idSchema,
    reason: reasonSchema,
});

export type AdjustInput = z.input<typeof adjustInputSchema>;

export const seasonNameSchema = z.string().trim().min(1).max(MAX_SEASON_NAME_LENGTH);
