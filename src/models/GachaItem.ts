import mongoose, { Document, Schema } from 'mongoose';
import type { GachaItemType, GachaRarity } from '../shared/gacha';

export interface IGachaItem extends Document {
    _id: mongoose.Types.ObjectId;
    name: string;
    description?: string;
    type: GachaItemType;
    value?: number; // the amount of coins/xp if applicable
    quantity: number; // quantity for warehouse rewards (default 1)
    rewardId?: mongoose.Types.ObjectId; // ref to Reward if type === 'item'
    mysteryBoxId?: mongoose.Types.ObjectId; // ref to MysteryBox if type === 'mystery_box'
    specialItemId?: mongoose.Types.ObjectId; // ref to SpecialItem if type === 'special_item'
    rewardForm: 'full' | 'fragment';
    rarity: GachaRarity;
    probability: number; // percentage weighting
    tier: number; // Tier the item belongs to (default 1)
    imageUrl?: string;
    isTierKey?: boolean;
    rewardFrameId?: string | null;
    isActive: boolean;
    createdBy: mongoose.Types.ObjectId;
    createdAt: Date;
    updatedAt: Date;
}

const GachaItemSchema = new Schema<IGachaItem>(
    {
        name: {
            type: String,
            required: [true, 'Gacha item name is required'],
            trim: true,
        },
        description: {
            type: String,
            trim: true,
        },
        type: {
            type: String,
            enum: ['coins', 'xp', 'tickets', 'item', 'mystery_box', 'special_item'],
            required: true,
        },
        value: {
            type: Number,
            min: 0,
        },
        quantity: {
            type: Number,
            default: 1,
            min: 1,
        },
        rewardId: {
            type: Schema.Types.ObjectId,
            ref: 'Reward',
        },
        mysteryBoxId: {
            type: Schema.Types.ObjectId,
            ref: 'MysteryBox',
        },
        specialItemId: {
            type: Schema.Types.ObjectId,
            ref: 'SpecialItem',
        },
        rewardForm: {
            type: String,
            enum: ['full', 'fragment'],
            default: 'full',
        },
        rarity: {
            type: String,
            enum: ['normal', 'rare', 'epic', 'legend'],
            required: true,
        },
        probability: {
            type: Number,
            required: true,
            min: 0,
            max: 100,
        },
        tier: {
            type: Number,
            default: 1,
            min: 1,
        },
        imageUrl: {
            type: String,
            trim: true,
        },
        isTierKey: {
            type: Boolean,
            default: false,
        },
        rewardFrameId: {
            type: String,
            trim: true,
            default: null,
        },
        isActive: {
            type: Boolean,
            default: true,
        },
        createdBy: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
    },
    { timestamps: true }
);

// Compound indexes to quickly pull active gacha items for a specific tier
GachaItemSchema.index({ isActive: 1, tier: 1 });
GachaItemSchema.index({ tier: 1, isActive: 1 });
GachaItemSchema.index({ tier: 1, isActive: 1, isTierKey: 1 });

export const GachaItem = mongoose.model<IGachaItem>('GachaItem', GachaItemSchema);
