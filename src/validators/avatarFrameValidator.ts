import { z } from 'zod';
import mongoose from 'mongoose';

const hexColorSchema = z
    .string()
    .trim()
    .regex(/^#[0-9A-Fa-f]{6}$/, 'Màu HEX phải đúng định dạng #RRGGBB');

const rarityEnum = z.enum(['common', 'rare', 'epic', 'legend']);
const sourcePoolEnum = z.enum(['chest', 'gacha', 'event', 'season_pass']);
const visualModeEnum = z.enum(['solid', 'split', 'themed', 'animated']);
const animationTypeEnum = z.enum(['none', 'spin', 'pulse', 'shimmer']);

const optionalBoxIdSchema = z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? null : val),
    z
        .string()
        .trim()
        .refine((val) => mongoose.Types.ObjectId.isValid(val), 'exclusiveBoxId không hợp lệ')
        .nullable()
        .optional()
);

/** Validation schema for equipping or clearing the user's active avatar frame. */
export const equipAvatarFrameSchema = z.object({
    frameId: z.string().trim().min(1).max(80).nullable(),
});

/** Validation schema for querying avatar frames in the admin catalog. */
export const listAvatarFramesQuerySchema = z.object({
    sourcePool: sourcePoolEnum.optional(),
    rarity: rarityEnum.optional(),
    search: z.string().trim().max(80).optional(),
});

/** Validation schema for creating a new avatar frame in the admin catalog. */
export const createAvatarFrameSchema = z
    .object({
        frameId: z
            .string()
            .trim()
            .min(3)
            .max(80)
            .regex(/^[a-zA-Z0-9_-]+$/, 'frameId chỉ gồm chữ, số, _ hoặc -'),
        name: z.string().trim().min(2).max(100),
        description: z.string().trim().max(300).optional().default(''),
        rarity: rarityEnum,
        sourcePool: sourcePoolEnum,
        visualMode: visualModeEnum,
        colors: z.array(hexColorSchema).min(1).max(6),
        animationType: animationTypeEnum.optional().default('none'),
        badgeIcon: z.string().trim().max(20).optional(),
        themeTag: z.string().trim().max(40).optional(),
        exclusiveBoxId: optionalBoxIdSchema,
        isActive: z.boolean().optional().default(true),
        order: z.number().int().min(0).max(9999).optional().default(0),
    })
    .superRefine((data, ctx) => {
        if ((data.visualMode === 'split' || data.rarity === 'rare') && data.colors.length < 2) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['colors'],
                message: 'Khung split (Rare) cần ít nhất 2 màu HEX',
            });
        }
        if (data.visualMode === 'themed' && data.colors.length < 3) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['colors'],
                message: 'Khung themed cần ít nhất 3 màu HEX',
            });
        }
    });

/** Validation schema for updating an existing avatar frame in the admin catalog. */
export const updateAvatarFrameSchema = z
    .object({
        name: z.string().trim().min(2).max(100).optional(),
        description: z.string().trim().max(300).optional(),
        rarity: rarityEnum.optional(),
        sourcePool: sourcePoolEnum.optional(),
        visualMode: visualModeEnum.optional(),
        colors: z.array(hexColorSchema).min(1).max(6).optional(),
        animationType: animationTypeEnum.optional(),
        badgeIcon: z.string().trim().max(20).nullable().optional(),
        themeTag: z.string().trim().max(40).nullable().optional(),
        exclusiveBoxId: optionalBoxIdSchema,
        isActive: z.boolean().optional(),
        order: z.number().int().min(0).max(9999).optional(),
    })
    .superRefine((data, ctx) => {
        if ((data.visualMode === 'split' || data.rarity === 'rare') && data.colors && data.colors.length < 2) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['colors'],
                message: 'Khung split (Rare) cần ít nhất 2 màu HEX',
            });
        }
        if (data.visualMode === 'themed' && data.colors && data.colors.length < 3) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['colors'],
                message: 'Khung themed cần ít nhất 3 màu HEX',
            });
        }
    });

const conversionRewardSchema = z.object({
    coins: z.number().int().min(0).max(1000000),
    tickets: z.number().int().min(0).max(10000),
    xp: z.number().int().min(0).max(1000000),
});

/** Validation schema for updating duplicate frame conversion rewards per rarity. */
export const updateDuplicateConfigSchema = z.object({
    common: conversionRewardSchema,
    rare: conversionRewardSchema,
    epic: conversionRewardSchema,
    legend: conversionRewardSchema,
});

/** Validation schema for admin granting or revoking an avatar frame for a user. */
export const adminFrameActionSchema = z
    .object({
        userIdOrEmail: z.string().trim().min(1).max(120).optional(),
        userId: z.string().trim().min(1).max(120).optional(),
        frameId: z.string().trim().min(1).max(80),
        reason: z.string().trim().max(200).optional(),
    })
    .refine((data) => Boolean(data.userIdOrEmail || data.userId), {
        message: 'Cần cung cấp userIdOrEmail hoặc userId',
        path: ['userIdOrEmail'],
    });

/** Validation schema for optional Boss Collection rewardFrameId (empty string normalizes to null). */
export const bossCollectionRewardFrameSchema = z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? null : val),
    z
        .string()
        .trim()
        .min(3, 'rewardFrameId phải có ít nhất 3 ký tự')
        .max(80, 'rewardFrameId tối đa 80 ký tự')
        .regex(/^[a-zA-Z0-9_-]+$/, 'rewardFrameId chỉ gồm chữ, số, _ hoặc -')
        .nullable()
        .optional()
);
