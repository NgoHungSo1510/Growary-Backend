import mongoose, { Document, Schema } from 'mongoose';
import type { QuizRewardQueueSource, QuizRewardQueueStatus } from '../shared/weeklyRewardPool';
import { IQuizWeeklyRewards, QuizWeeklyRewardsSchema } from './QuizEvent';

/** Rolled or explicit contest parameters stored on a pending confirmation slot. */
export interface IQuizContestProfile {
    questionsPerAttempt: number;
    rewardPerCorrect: number;
    topicIds: mongoose.Types.ObjectId[];
    topicNames: string[];
}

/** Optional contest creation overrides captured during empty-queue fast-create. */
export interface IPendingQuizEventOptions {
    title?: string;
    description?: string;
    maxAttemptsPerUser?: number;
    attemptCooldownHours?: number;
    questionsPerAttempt?: number;
    rewardPerCorrect?: number;
    topicIds?: mongoose.Types.ObjectId[];
}

/** Mongoose document for a slot in the Admin Quiz weekly reward FIFO queue. */
export interface IQuizRewardQueue extends Document {
    _id: mongoose.Types.ObjectId;
    status: QuizRewardQueueStatus;
    source: QuizRewardQueueSource;
    weeklyRewards: IQuizWeeklyRewards;
    pendingProfile?: IQuizContestProfile | null;
    pendingEventOptions?: IPendingQuizEventOptions | null;
    quizEventId?: mongoose.Types.ObjectId | null;
    quizEventTitle?: string | null;
    consumedAt?: Date | null;
    createdAt: Date;
    updatedAt: Date;
}

const QuizContestProfileSchema = new Schema<IQuizContestProfile>(
    {
        questionsPerAttempt: { type: Number, required: true, min: 1, max: 20 },
        rewardPerCorrect: { type: Number, required: true, min: 1, max: 1000 },
        topicIds: [{ type: Schema.Types.ObjectId, ref: 'QuizTopic' }],
        topicNames: { type: [String], default: [] },
    },
    { _id: false }
);

const PendingQuizEventOptionsSchema = new Schema<IPendingQuizEventOptions>(
    {
        title: { type: String, trim: true },
        description: { type: String },
        maxAttemptsPerUser: { type: Number, min: 1, max: 20 },
        attemptCooldownHours: { type: Number, min: 0, max: 168 },
        questionsPerAttempt: { type: Number, min: 1, max: 20 },
        rewardPerCorrect: { type: Number, min: 1, max: 1000 },
        topicIds: [{ type: Schema.Types.ObjectId, ref: 'QuizTopic' }],
    },
    { _id: false }
);

const QuizRewardQueueSchema = new Schema<IQuizRewardQueue>(
    {
        status: {
            type: String,
            enum: ['queued', 'pending_confirm', 'consumed'],
            default: 'queued',
            required: true,
        },
        source: {
            type: String,
            enum: ['auto_weekly', 'manual_fast_create', 'manual_queue'],
            required: true,
        },
        weeklyRewards: { type: QuizWeeklyRewardsSchema, required: true },
        pendingProfile: { type: QuizContestProfileSchema, default: null },
        pendingEventOptions: { type: PendingQuizEventOptionsSchema, default: null },
        quizEventId: { type: Schema.Types.ObjectId, ref: 'QuizEvent', default: null },
        quizEventTitle: { type: String, trim: true, default: null },
        consumedAt: { type: Date, default: null },
    },
    { timestamps: true }
);

QuizRewardQueueSchema.index({ status: 1, createdAt: 1 });

export const QuizRewardQueue = mongoose.model<IQuizRewardQueue>(
    'QuizRewardQueue',
    QuizRewardQueueSchema
);
