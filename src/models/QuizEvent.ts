import mongoose, { Document, Schema } from 'mongoose';
import type { QuizEventStatus } from '../shared/quiz';
import { IWeeklyRewardFrame, WeeklyRewardFrameSchema } from './AvatarFrame';

export interface IQuizWeeklyRewardTier {
  box: {
    boxId?: mongoose.Types.ObjectId;
    name: string;
    rarity: string;
    color?: string;
  };
  coins: number;
  xp: number;
  tickets: number;
  frame?: IWeeklyRewardFrame | null;
}

export interface IQuizWeeklyRewards {
  top1: IQuizWeeklyRewardTier;
  top2: IQuizWeeklyRewardTier;
  top3: IQuizWeeklyRewardTier;
}

export interface IQuizEvent extends Document {
  title: string;
  description: string;
  startTime: Date;
  endTime: Date;
  status: QuizEventStatus;
  colorBg: string;               // gradient start — admin chọn
  colorIcon: string;             // icon color trên gradient
  iconName: string;              // MaterialIcons name
  rewardPerCorrect: number;      // xu/câu đúng, default 50
  maxAttemptsPerUser: number;    // lượt/event, default 3
  attemptCooldownHours: number;  // giờ hồi, default 6
  questionsPerAttempt: number;   // câu/lượt, default 5
  isWeekly?: boolean;
  weekStart?: string;
  weekEnd?: string;
  weeklyRewards?: IQuizWeeklyRewards;
  isDistributed?: boolean;
  distributedAt?: Date | null;
  pausedAt?: Date | null;
  pausedBy?: mongoose.Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const QuizWeeklyRewardTierSchema = new Schema<IQuizWeeklyRewardTier>(
  {
    box: {
      boxId: { type: Schema.Types.ObjectId, ref: 'MysteryBox' },
      name:  { type: String, required: true },
      rarity:{ type: String, required: true },
      color: { type: String },
    },
    coins:   { type: Number, required: true, min: 0 },
    xp:      { type: Number, required: true, min: 0 },
    tickets: { type: Number, required: true, min: 0 },
    frame:   { type: WeeklyRewardFrameSchema, default: null },
  },
  { _id: false }
);

const QuizWeeklyRewardsSchema = new Schema<IQuizWeeklyRewards>(
  {
    top1: { type: QuizWeeklyRewardTierSchema, required: true },
    top2: { type: QuizWeeklyRewardTierSchema, required: true },
    top3: { type: QuizWeeklyRewardTierSchema, required: true },
  },
  { _id: false }
);

const QuizEventSchema = new Schema<IQuizEvent>(
  {
    title:                { type: String, required: true, trim: true },
    description:          { type: String, default: '' },
    startTime:            { type: Date, required: true },
    endTime:              { type: Date, required: true },
    status:               { type: String, enum: ['upcoming', 'active', 'paused', 'completed'], default: 'upcoming' },
    colorBg:              { type: String, default: '#2563EB' },
    colorIcon:            { type: String, default: '#FFFFFF' },
    iconName:             { type: String, default: 'quiz' },
    rewardPerCorrect:     { type: Number, default: 50 },
    maxAttemptsPerUser:   { type: Number, default: 3 },
    attemptCooldownHours: { type: Number, default: 6 },
    questionsPerAttempt:  { type: Number, default: 5 },
    isWeekly:             { type: Boolean, default: false },
    weekStart:            { type: String, trim: true },
    weekEnd:              { type: String, trim: true },
    weeklyRewards:        { type: QuizWeeklyRewardsSchema },
    isDistributed:        { type: Boolean, default: false },
    distributedAt:        { type: Date, default: null },
    pausedAt:             { type: Date, default: null },
    pausedBy:             { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

QuizEventSchema.index({ status: 1 });
QuizEventSchema.index({ startTime: 1, endTime: 1 });
QuizEventSchema.index(
  { isWeekly: 1, weekStart: 1 },
  { unique: true, partialFilterExpression: { isWeekly: true, weekStart: { $type: 'string' } } }
);
QuizEventSchema.index({ isWeekly: 1, isDistributed: 1, endTime: 1 });
QuizEventSchema.index({ status: 1, startTime: 1, endTime: 1 });

export const QuizEvent = mongoose.model<IQuizEvent>('QuizEvent', QuizEventSchema);
