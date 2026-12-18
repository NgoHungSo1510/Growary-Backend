import mongoose, { Document, Schema } from 'mongoose';
import type { UserSeasonBadge } from '../shared/user';

export interface IUser extends Document {
    _id: mongoose.Types.ObjectId;
    username: string;
    email: string;
    password: string;
    avatar?: string;
    avatarFrame?: string | null;
    unlockedAvatarFrames: string[];
    seasonBadges: UserSeasonBadge[];
    role: 'admin' | 'user';
    coins: number;
    gachaTickets: number;
    totalCoinsSpent: number;
    xp: number;
    level: number;
    gachaTier: number;
    gachaSpinsInTier?: number;
    gachaTierEnteredAt?: Date;
    currentPoints: number;
    totalPointsEarned: number;
    currentStreak: number;
    longestStreak: number;
    claimedMilestones: mongoose.Types.ObjectId[];
    settings: {
        pushNotifications: boolean;
        timezone: string;
    };
    lastStreakCheckDate?: Date;
    lastPenaltyCheckDate?: Date;
    streakRestoresThisMonth?: number;
    lastStreakRestoreMonth?: string | null;
    streakGracePeriod?: boolean;
    missedStreakDate?: Date | null;
    streakRescueDeadline?: Date | null;
    streakShieldLastUsedDate?: Date | null;
    pendingPenalties: {
        questId?: mongoose.Types.ObjectId;
        questTitle?: string;
        penaltyAmount: number;
        reason: 'missed' | 'late';
        createdAt: Date;
    }[];
    vipTier: number;
    claimedVipTiers: number[];
    monthlySpending: number;
    pendingCashback: number;
    lastCashbackProcessed: string;
    createdAt: Date;
    updatedAt: Date;
}

const UserSchema = new Schema<IUser>(
    {
        username: {
            type: String,
            required: [true, 'Username is required'],
            unique: true,
            trim: true,
            minlength: [3, 'Username must be at least 3 characters'],
        },
        email: {
            type: String,
            required: [true, 'Email is required'],
            unique: true,
            lowercase: true,
            trim: true,
        },
        password: {
            type: String,
            required: [true, 'Password is required'],
            minlength: [6, 'Password must be at least 6 characters'],
        },
        avatar: {
            type: String,
        },
        avatarFrame: {
            type: String,
            default: null,
        },
        unlockedAvatarFrames: {
            type: [String],
            default: [],
        },
        seasonBadges: {
            type: [
                new Schema(
                    {
                        seasonCode: { type: String, required: true },
                        seasonNumber: { type: Number, required: true },
                        quarter: { type: Number, enum: [1, 2, 3, 4], required: true },
                        year: { type: Number, required: true },
                        highestLevel: { type: Number, required: true },
                        rankTitle: { type: String, required: true },
                        rankIcon: { type: String, required: true },
                        isEliteUnlocked: { type: Boolean, default: false },
                        settledAt: { type: Date, required: true },
                    },
                    { _id: false }
                ),
            ],
            default: [],
        },
        role: {
            type: String,
            enum: ['admin', 'user'],
            default: 'user',
        },
        coins: {
            type: Number,
            default: 0,
        },
        gachaTickets: {
            type: Number,
            default: 0,
        },
        totalCoinsSpent: {
            type: Number,
            default: 0,
            min: 0,
        },
        xp: {
            type: Number,
            default: 0,
        },
        level: {
            type: Number,
            default: 1,
        },
        gachaTier: {
            type: Number,
            default: 1,
        },
        gachaSpinsInTier: {
            type: Number,
            default: 0,
            min: 0,
        },
        gachaTierEnteredAt: {
            type: Date,
            default: Date.now,
        },
        currentPoints: {
            type: Number,
            default: 0,
        },
        totalPointsEarned: {
            type: Number,
            default: 0,
        },
        currentStreak: {
            type: Number,
            default: 0,
        },
        longestStreak: {
            type: Number,
            default: 0,
        },
        claimedMilestones: [
            {
                type: Schema.Types.ObjectId,
                ref: 'MilestoneReward',
            },
        ],
        settings: {
            pushNotifications: { type: Boolean, default: true },
            timezone: { type: String, default: 'Asia/Ho_Chi_Minh' },
        },
        lastStreakCheckDate: {
            type: Date,
        },
        lastPenaltyCheckDate: {
            type: Date,
            default: null,
        },
        streakRestoresThisMonth: {
            type: Number,
            default: 0,
        },
        lastStreakRestoreMonth: {
            type: String,
            default: null,
        },
        streakGracePeriod: {
            type: Boolean,
            default: false,
        },
        missedStreakDate: {
            type: Date,
            default: null,
        },
        streakRescueDeadline: {
            type: Date,
            default: null,
        },
        streakShieldLastUsedDate: {
            type: Date,
            default: null,
        },
        pendingPenalties: [
            {
                questId: { type: Schema.Types.ObjectId, ref: 'TaskTemplate' },
                questTitle: { type: String },
                penaltyAmount: { type: Number, required: true },
                reason: { type: String, enum: ['missed', 'late'], required: true },
                createdAt: { type: Date, default: Date.now },
            }
        ],
        vipTier: { type: Number, default: 0, min: 0, max: 11 },
        claimedVipTiers: [{ type: Number }],
        monthlySpending: { type: Number, default: 0, min: 0 },
        pendingCashback: { type: Number, default: 0, min: 0 },
        lastCashbackProcessed: { type: String, default: '' },
    },
    { timestamps: true }
);

// Index for faster queries
UserSchema.index({ unlockedAvatarFrames: 1 });

export const User = mongoose.model<IUser>('User', UserSchema);
