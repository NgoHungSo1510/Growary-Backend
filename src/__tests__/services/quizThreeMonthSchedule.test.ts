import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { QUIZ_WEEKLY_SCHEDULE_3_MONTHS } from '../../seeds/data/quizWeeklySchedule3Months';
import { getQuizWeekRange, scheduleThreeMonthQuizSeries } from '../../services/quizWeeklyService';
import { scheduleThreeMonthQuizSchema } from '../../validators/quizValidator';
import adminQuizRoutes from '../../routes/admin/quiz';
import { errorHandler } from '../../middleware/errorHandler';
import { AvatarFrame, MysteryBox, QuizEvent, SystemConfig, User } from '../../models';

interface InMemoryQuizEvent {
    _id: mongoose.Types.ObjectId;
    title: string;
    description: string;
    startTime: Date;
    endTime: Date;
    status: 'upcoming' | 'active' | 'paused' | 'completed';
    colorBg: string;
    colorIcon: string;
    iconName: string;
    rewardPerCorrect: number;
    maxAttemptsPerUser: number;
    attemptCooldownHours: number;
    questionsPerAttempt: number;
    isWeekly?: boolean;
    weekStart?: string;
    weekEnd?: string;
    weeklyRewards?: {
        top1: { box: { boxId?: string; name: string; rarity: string }; frame?: { frameId: string } | null };
        top2: { box: { boxId?: string; name: string; rarity: string }; frame?: { frameId: string } | null };
        top3: { box: { boxId?: string; name: string; rarity: string }; frame?: { frameId: string } | null };
    };
    isDistributed?: boolean;
    distributedAt?: Date | null;
}

const eventStore: InMemoryQuizEvent[] = [];

function matchesFilter(ev: InMemoryQuizEvent, filter: Record<string, unknown>): boolean {
    for (const [key, cond] of Object.entries(filter)) {
        const val = (ev as unknown as Record<string, unknown>)[key];
        if (cond && typeof cond === 'object' && !(cond instanceof Date) && !(cond instanceof mongoose.Types.ObjectId)) {
            const ops = cond as Record<string, unknown>;
            if ('$lte' in ops && !((val as Date) <= (ops.$lte as Date))) return false;
            if ('$gt' in ops && !((val as Date) > (ops.$gt as Date))) return false;
            if ('$ne' in ops && val === ops.$ne) return false;
            if ('$in' in ops && !(ops.$in as unknown[]).includes(val)) return false;
        } else if (String(val) !== String(cond)) {
            return false;
        }
    }
    return true;
}

jest.mock('../../models', () => ({
    QuizEvent: {
        find: jest.fn(),
        findOne: jest.fn(),
        findById: jest.fn(),
        findOneAndUpdate: jest.fn(),
        updateMany: jest.fn(),
        create: jest.fn(),
    },
    QuizAttempt: { aggregate: jest.fn(), find: jest.fn() },
    QuizTopic: { find: jest.fn(), findOne: jest.fn() },
    QuizQuestion: { aggregate: jest.fn(), find: jest.fn(), countDocuments: jest.fn() },
    MysteryBox: { find: jest.fn(), findOne: jest.fn() },
    AvatarFrame: { find: jest.fn(), findOne: jest.fn() },
    User: { find: jest.fn(), findById: jest.fn(), countDocuments: jest.fn(), aggregate: jest.fn() },
    UserInventory: { findOneAndUpdate: jest.fn() },
    Notification: { create: jest.fn() },
    SystemConfig: { findOne: jest.fn(), findOneAndUpdate: jest.fn() },
}));

const activeBoxes = [
    { _id: new mongoose.Types.ObjectId(), name: 'Rương Gỗ', rarity: 'common', isActive: true },
    { _id: new mongoose.Types.ObjectId(), name: 'Rương Lam', rarity: 'rare', isActive: true },
    { _id: new mongoose.Types.ObjectId(), name: 'Rương Sử Thi', rarity: 'epic', isActive: true },
    { _id: new mongoose.Types.ObjectId(), name: 'Rương Huyền Thoại', rarity: 'legendary', isActive: true },
];

const eventFrames = [
    { frameId: 'frame_ev_l1', name: 'Vương Miện 1', rarity: 'legend', sourcePool: 'event', visualMode: 'animated', colors: ['#F59E0B'], animationType: 'spin', isActive: true },
    { frameId: 'frame_ev_e1', name: 'Hào Khí 1', rarity: 'epic', sourcePool: 'event', visualMode: 'themed', colors: ['#A855F7'], animationType: 'none', isActive: true },
    { frameId: 'frame_ev_r1', name: 'Song Sắc 1', rarity: 'rare', sourcePool: 'event', visualMode: 'split', colors: ['#3B82F6', '#FACC15'], animationType: 'none', isActive: true },
    { frameId: 'frame_ev_c1', name: 'Mầm Xanh 1', rarity: 'common', sourcePool: 'event', visualMode: 'solid', colors: ['#22C55E'], animationType: 'none', isActive: true },
];

function wireMocks(): void {
    (SystemConfig.findOne as jest.Mock).mockResolvedValue(null);
    (MysteryBox.find as jest.Mock).mockResolvedValue(activeBoxes);
    (User.countDocuments as jest.Mock).mockResolvedValue(10);
    (User.aggregate as jest.Mock).mockResolvedValue([]);
    (AvatarFrame.find as jest.Mock).mockImplementation(async (query: Record<string, unknown>) => {
        const rarities = (query.rarity as { $in?: string[] } | undefined)?.$in;
        const excluded = (query.frameId as { $nin?: string[] } | undefined)?.$nin ?? [];
        return eventFrames.filter(
            (f) => f.sourcePool === 'event' && f.isActive && (!rarities || rarities.includes(f.rarity)) && !excluded.includes(f.frameId)
        );
    });

    (QuizEvent.find as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        eventStore.filter((ev) => matchesFilter(ev, filter))
    );
    (QuizEvent.findOne as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        eventStore.find((ev) => matchesFilter(ev, filter)) ?? null
    );
    (QuizEvent.updateMany as jest.Mock).mockImplementation(
        async (filter: Record<string, unknown>, update: { $set?: Record<string, unknown> }) => {
            let modifiedCount = 0;
            for (const ev of eventStore) {
                if (matchesFilter(ev, filter) && update.$set) {
                    Object.assign(ev, update.$set);
                    modifiedCount++;
                }
            }
            return { modifiedCount };
        }
    );
    (QuizEvent.findOneAndUpdate as jest.Mock).mockImplementation(
        async (filter: Record<string, unknown>, update: { $set?: Record<string, unknown> }) => {
            const target = eventStore.find((ev) => matchesFilter(ev, filter));
            if (!target) return null;
            if (update.$set) Object.assign(target, update.$set);
            return target;
        }
    );
    (QuizEvent.create as jest.Mock).mockImplementation(async (doc: Record<string, unknown>) => {
        const created: InMemoryQuizEvent = {
            _id: new mongoose.Types.ObjectId(),
            title: String(doc.title),
            description: String(doc.description ?? ''),
            startTime: doc.startTime as Date,
            endTime: doc.endTime as Date,
            status: (doc.status as InMemoryQuizEvent['status']) ?? 'upcoming',
            colorBg: String(doc.colorBg ?? '#4F46E5'),
            colorIcon: String(doc.colorIcon ?? '#FDE047'),
            iconName: String(doc.iconName ?? 'emoji-events'),
            rewardPerCorrect: Number(doc.rewardPerCorrect ?? 50),
            maxAttemptsPerUser: Number(doc.maxAttemptsPerUser ?? 3),
            attemptCooldownHours: Number(doc.attemptCooldownHours ?? 24),
            questionsPerAttempt: Number(doc.questionsPerAttempt ?? 5),
            isWeekly: Boolean(doc.isWeekly),
            weekStart: doc.weekStart as string | undefined,
            weekEnd: doc.weekEnd as string | undefined,
            weeklyRewards: doc.weeklyRewards as InMemoryQuizEvent['weeklyRewards'],
            isDistributed: Boolean(doc.isDistributed),
            distributedAt: (doc.distributedAt as Date | null | undefined) ?? null,
        };
        eventStore.push(created);
        return created;
    });
}

describe('V3.3 3-Month Quiz Schedule (12 Weeks × 3 Attempts/Day)', () => {
    const fixedNow = new Date('2026-12-16T10:00:00.000Z');

    beforeEach(() => {
        jest.clearAllMocks();
        eventStore.length = 0;
        wireMocks();
    });

    it('1. QUIZ_WEEKLY_SCHEDULE_3_MONTHS exports 12 unique weekly templates with attemptsPerDay=3 and valid styling', () => {
        expect(QUIZ_WEEKLY_SCHEDULE_3_MONTHS).toHaveLength(12);
        const titles = new Set(QUIZ_WEEKLY_SCHEDULE_3_MONTHS.map((t) => t.title));
        expect(titles.size).toBe(12);
        for (const tpl of QUIZ_WEEKLY_SCHEDULE_3_MONTHS) {
            expect(tpl.attemptsPerDay).toBe(3);
            expect(tpl.questionsPerAttempt).toBeGreaterThanOrEqual(1);
            expect(tpl.questionsPerAttempt).toBeLessThanOrEqual(20);
            expect(tpl.rewardPerCorrect).toBeGreaterThanOrEqual(1);
            expect(tpl.colorBg).toMatch(/^#[0-9A-Fa-f]{6}$/);
            expect(tpl.colorIcon).toMatch(/^#[0-9A-Fa-f]{6}$/);
            expect(tpl.description.trim().length).toBeGreaterThan(10);
        }
    });

    it('2. scheduleThreeMonthQuizSeries creates 12 consecutive VN weeks with 3 attempts/24h, single active window, and independent 2-layer rewards', async () => {
        const result = await scheduleThreeMonthQuizSeries({ startDate: fixedNow }, fixedNow);

        expect(result.createdCount).toBe(12);
        expect(result.skippedCount).toBe(0);
        expect(result.createdWeeks).toHaveLength(12);
        expect(result.skippedWeeks).toHaveLength(0);
        expect(eventStore).toHaveLength(12);

        // Verify consecutive Mon..Sun VN weeks and unique weekStart values
        const weekStarts = eventStore.map((e) => e.weekStart);
        expect(new Set(weekStarts).size).toBe(12);
        for (let i = 0; i < 12; i++) {
            const expectedRange = getQuizWeekRange(new Date(fixedNow.getTime() + i * 7 * 24 * 60 * 60 * 1000));
            expect(eventStore[i].weekStart).toBe(expectedRange.weekStart);
            expect(eventStore[i].weekEnd).toBe(expectedRange.weekEnd);
            expect(eventStore[i].startTime.getTime()).toBe(expectedRange.startTime.getTime());
            expect(eventStore[i].endTime.getTime()).toBe(expectedRange.endTime.getTime());
            expect(eventStore[i].maxAttemptsPerUser).toBe(3);
            expect(eventStore[i].attemptCooldownHours).toBe(24);
            expect(eventStore[i].isWeekly).toBe(true);
            expect(eventStore[i].weeklyRewards?.top1.box.boxId).toBeDefined();
            expect(eventStore[i].weeklyRewards?.top2.box.boxId).toBeDefined();
            expect(eventStore[i].weeklyRewards?.top3.box.boxId).toBeDefined();
        }

        // Only week 0 (containing fixedNow) is active; weeks 1..11 are upcoming
        expect(eventStore[0].status).toBe('active');
        expect(eventStore.slice(1).every((e) => e.status === 'upcoming')).toBe(true);
        // MysteryBox.find called once per week -> 12 independent reward rolls
        expect(MysteryBox.find).toHaveBeenCalledTimes(12);
    });

    it('3. scheduleThreeMonthQuizSeries is idempotent, skips existing/paused weeks without un-pausing, and respects active conflicts', async () => {
        const week0 = getQuizWeekRange(fixedNow);
        const week2 = getQuizWeekRange(new Date(fixedNow.getTime() + 2 * 7 * 24 * 60 * 60 * 1000));

        // Pre-seed week 0 as paused and week 2 as upcoming
        const pausedWeek0 = await QuizEvent.create({
            title: 'Existing Paused Week 0',
            startTime: week0.startTime,
            endTime: week0.endTime,
            status: 'paused',
            isWeekly: true,
            weekStart: week0.weekStart,
            weekEnd: week0.weekEnd,
        });
        await QuizEvent.create({
            title: 'Existing Upcoming Week 2',
            startTime: week2.startTime,
            endTime: week2.endTime,
            status: 'upcoming',
            isWeekly: true,
            weekStart: week2.weekStart,
            weekEnd: week2.weekEnd,
        });

        const firstRun = await scheduleThreeMonthQuizSeries({ startDate: fixedNow }, fixedNow);
        expect(firstRun.createdCount).toBe(10);
        expect(firstRun.skippedCount).toBe(2);
        expect(firstRun.skippedWeeks).toEqual([week0.weekStart, week2.weekStart]);
        expect(pausedWeek0.status).toBe('paused');
        expect(eventStore).toHaveLength(12);

        // Second run skips all 12 cleanly
        const secondRun = await scheduleThreeMonthQuizSeries({ startDate: fixedNow }, fixedNow);
        expect(secondRun.createdCount).toBe(0);
        expect(secondRun.skippedCount).toBe(12);
        expect(pausedWeek0.status).toBe('paused');

        // Active non-weekly conflict prevents setting week 0 to active
        eventStore.length = 0;
        await QuizEvent.create({
            title: 'Special Event Running',
            startTime: new Date(fixedNow.getTime() - 3600_000),
            endTime: new Date(fixedNow.getTime() + 3600_000),
            status: 'active',
            isWeekly: false,
        });
        const conflictRun = await scheduleThreeMonthQuizSeries({ startDate: fixedNow }, fixedNow);
        expect(conflictRun.createdCount).toBe(12);
        expect(conflictRun.events[0].status).toBe('upcoming');
    });

    it('4. POST /api/admin/quiz/events/schedule-3-months validates payload with Zod and executes scheduleThreeMonthQuizSeries', async () => {
        expect(scheduleThreeMonthQuizSchema.safeParse({}).success).toBe(true);
        expect(scheduleThreeMonthQuizSchema.safeParse({ startDate: 'invalid-date' }).success).toBe(false);
        expect(scheduleThreeMonthQuizSchema.safeParse({ questionsPerAttempt: 99 }).success).toBe(false);

        const app = express();
        app.use(express.json());
        app.use('/api/admin', adminQuizRoutes);
        app.use(errorHandler);

        const badRes = await request(app)
            .post('/api/admin/quiz/events/schedule-3-months')
            .send({ questionsPerAttempt: 0 });
        expect(badRes.status).toBe(400);

        const okRes = await request(app)
            .post('/api/admin/quiz/events/schedule-3-months')
            .send({ startDate: fixedNow.toISOString(), questionsPerAttempt: 8, rewardPerCorrect: 75 });
        expect(okRes.status).toBe(201);
        expect(okRes.body.createdCount).toBe(12);
        expect(okRes.body.skippedCount).toBe(0);
        expect(okRes.body.events[0].questionsPerAttempt).toBe(8);
        expect(okRes.body.events[0].rewardPerCorrect).toBe(75);
        expect(okRes.body.events[0].maxAttemptsPerUser).toBe(3);
    });
});
