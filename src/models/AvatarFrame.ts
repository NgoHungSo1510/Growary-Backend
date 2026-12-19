import mongoose, { Document, Schema } from 'mongoose';
import type {
    AvatarFrameAnimationType,
    AvatarFrameRarity,
    AvatarFrameSourcePool,
    AvatarFrameVisualMode,
} from '../shared/avatarFrame';

export interface IWeeklyRewardFrame {
    frameId: string;
    name: string;
    rarity: AvatarFrameRarity;
    visualMode?: AvatarFrameVisualMode;
    colors?: string[];
    animationType?: AvatarFrameAnimationType;
    badgeIcon?: string;
}

export const WeeklyRewardFrameSchema = new Schema<IWeeklyRewardFrame>(
    {
        frameId: { type: String, required: true, trim: true },
        name: { type: String, required: true, trim: true },
        rarity: { type: String, enum: ['common', 'rare', 'epic', 'legend'], required: true },
        visualMode: { type: String, enum: ['solid', 'split', 'themed', 'animated'] },
        colors: { type: [String], default: undefined },
        animationType: { type: String, enum: ['none', 'spin', 'pulse', 'shimmer'] },
        badgeIcon: { type: String, trim: true },
    },
    { _id: false }
);

export interface IAvatarFrame extends Document {
    _id: mongoose.Types.ObjectId;
    frameId: string;
    name: string;
    description: string;
    rarity: AvatarFrameRarity;
    sourcePool: AvatarFrameSourcePool;
    visualMode: AvatarFrameVisualMode;
    colors: string[];
    animationType: AvatarFrameAnimationType;
    badgeIcon?: string;
    themeTag?: string;
    exclusiveBoxId?: mongoose.Types.ObjectId | null;
    isActive: boolean;
    order: number;
    createdAt: Date;
    updatedAt: Date;
}

const AvatarFrameSchema = new Schema<IAvatarFrame>(
    {
        frameId: { type: String, required: true, trim: true },
        name: { type: String, required: true, trim: true },
        description: { type: String, default: '', trim: true },
        rarity: {
            type: String,
            enum: ['common', 'rare', 'epic', 'legend'],
            required: true,
        },
        sourcePool: {
            type: String,
            enum: ['chest', 'gacha', 'event', 'season_pass', 'vip'],
            required: true,
        },
        visualMode: {
            type: String,
            enum: ['solid', 'split', 'themed', 'animated'],
            required: true,
        },
        colors: {
            type: [String],
            default: ['#6366F1'],
        },
        animationType: {
            type: String,
            enum: ['none', 'spin', 'pulse', 'shimmer'],
            default: 'none',
        },
        badgeIcon: { type: String, trim: true },
        themeTag: { type: String, trim: true },
        exclusiveBoxId: { type: Schema.Types.ObjectId, ref: 'MysteryBox' },
        isActive: { type: Boolean, default: true },
        order: { type: Number, default: 0 },
    },
    { timestamps: true }
);

AvatarFrameSchema.index({ frameId: 1 }, { unique: true });
AvatarFrameSchema.index({ sourcePool: 1, rarity: 1, isActive: 1 });
AvatarFrameSchema.index({ exclusiveBoxId: 1 }, { unique: true, sparse: true });

export const AvatarFrame = mongoose.model<IAvatarFrame>('AvatarFrame', AvatarFrameSchema);
