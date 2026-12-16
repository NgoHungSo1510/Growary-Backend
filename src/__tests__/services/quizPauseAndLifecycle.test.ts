import mongoose from 'mongoose';
import { ensureQuizSampleSeed } from '../../seeds/quizSampleData';
import {
    syncQuizEventStatuses,
    getActiveQuizEvent,
    setQuizEventStatus,
} from '../../services/quizEventLifecycleService';
import { getUserQuizStatus } from '../../services/quizService';
import { getOfflineQuizPackForUser, settleOfflineQuizAttempt } from '../../services/quizOfflineService';
import {
    QuizEvent,
    QuizTopic,
    QuizQuestion,
    QuizAttempt,
    User,
} from '../../models';
import type { QuizEventStatus } from '../../shared/quiz';

interface InMemoryEvent {
    _id: mongoose.Types.ObjectId;
    title: string;
    description: string;
    startTime: Date;
    endTime: Date;
    status: QuizEventStatus;
    colorBg: string;
    colorIcon: string;
    iconName: string;
    rewardPerCorrect: number;
    maxAttemptsPerUser: number;
    attemptCooldownHours: number;
    questionsPerAttempt: number;
    pausedAt?: Date | null;
    pausedBy?: mongoose.Types.ObjectId | null;
}

const eventStore: InMemoryEvent[] = [];
const capturedAttemptDocs: Record<string, unknown>[] = [];

function matchesFilter(ev: InMemoryEvent, filter: Record<string, unknown>): boolean {
    for (const [key, cond] of Object.entries(filter)) {
        const val = ev[key as keyof InMemoryEvent];
        if (cond && typeof cond === 'object' && !(cond instanceof Date) && !(cond instanceof mongoose.Types.ObjectId)) {
            const ops = cond as Record<string, unknown>;
            if ('$lte' in ops && !((val as Date) <= (ops.$lte as Date))) return false;
            if ('$gt' in ops && !((val as Date) > (ops.$gt as Date))) return false;
            if ('$gte' in ops && !((val as Date) >= (ops.$gte as Date))) return false;
            if ('$ne' in ops && String(val) === String(ops.$ne)) return false;
        } else if (String(val) !== String(cond)) {
            return false;
        }
    }
    return true;
}

function applySetUpdate(ev: InMemoryEvent, update: Record<string, unknown>): void {
    const setObj = (update.$set as Record<string, unknown> | undefined) ?? update;
    for (const [key, val] of Object.entries(setObj)) {
        if (key.startsWith('$')) continue;
        (ev as unknown as Record<string, unknown>)[key] = val;
    }
}

jest.mock('../../models', () => {
    const actualQuizAttemptMod = jest.requireActual('../../models/QuizAttempt') as {
        QuizAttempt: typeof import('../../models/QuizAttempt').QuizAttempt;
    };

    return {
        QuizEvent: {
            countDocuments: jest.fn(),
            findOne: jest.fn(),
            findById: jest.fn(),
            findOneAndUpdate: jest.fn(),
            findByIdAndUpdate: jest.fn(),
            updateMany: jest.fn(),
            create: jest.fn(),
        },
        QuizTopic: {
            countDocuments: jest.fn(),
            find: jest.fn(),
            findOne: jest.fn(),
            findOneAndUpdate: jest.fn(),
        },
        QuizQuestion: {
            countDocuments: jest.fn(),
            find: jest.fn(),
            findOne: jest.fn(),
            findOneAndUpdate: jest.fn(),
            bulkWrite: jest.fn(),
            aggregate: jest.fn(),
        },
        QuizAttempt: {
            countDocuments: jest.fn(),
            findOne: jest.fn(),
            findOneAndUpdate: jest.fn(),
            create: jest.fn(async (doc: Record<string, unknown>) => {
                capturedAttemptDocs.push(doc);
                const instance = new actualQuizAttemptMod.QuizAttempt(doc);
                const validationErr = instance.validateSync();
                if (validationErr) {
                    throw validationErr;
                }
                return instance;
            }),
        },
        User: {
            findById: jest.fn(),
            find: jest.fn(),
        },
    };
});

jest.mock('../../services/levelService', () => ({
    processLevelUp: jest.fn().mockResolvedValue({ levelUps: [], coins: 0, gachaTickets: 0, items: [] }),
}));

jest.mock('../../services/seasonPassHooks', () => ({
    onQuizCompleted: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../services/rewardNotificationService', () => ({
    notifyRewardReceived: jest.fn().mockResolvedValue(undefined),
}));

function wireStatefulEventMocks(): void {
    (QuizEvent.countDocuments as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) => {
        return eventStore.filter((ev) => matchesFilter(ev, filter)).length;
    });

    (QuizEvent.findOne as jest.Mock).mockImplementation(
        async (
            filter: Record<string, unknown> = {},
            _proj?: unknown,
            options?: { sort?: { startTime?: number } }
        ) => {
            const matched = eventStore.filter((ev) => matchesFilter(ev, filter));
            if (options?.sort?.startTime) {
                matched.sort((a, b) => (b.startTime.getTime() - a.startTime.getTime()) * (options.sort?.startTime === -1 ? 1 : -1));
            }
            return matched[0] ?? null;
        }
    );

    (QuizEvent.findById as jest.Mock).mockImplementation(async (id: string) => {
        return eventStore.find((ev) => ev._id.toString() === id.toString()) ?? null;
    });

    (QuizEvent.updateMany as jest.Mock).mockImplementation(
        async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
            let modifiedCount = 0;
            for (const ev of eventStore) {
                if (matchesFilter(ev, filter)) {
                    applySetUpdate(ev, update);
                    modifiedCount++;
                }
            }
            return { modifiedCount };
        }
    );

    (QuizEvent.findOneAndUpdate as jest.Mock).mockImplementation(
        async (
            filter: Record<string, unknown>,
            update: Record<string, unknown>,
            options?: { sort?: { startTime?: number } }
        ) => {
            const matched = eventStore.filter((ev) => matchesFilter(ev, filter));
            if (options?.sort?.startTime) {
                matched.sort((a, b) => (b.startTime.getTime() - a.startTime.getTime()) * (options.sort?.startTime === -1 ? 1 : -1));
            }
            const target = matched[0];
            if (!target) return null;
            applySetUpdate(target, update);
            return target;
        }
    );

    (QuizEvent.findByIdAndUpdate as jest.Mock).mockImplementation(
        async (id: string, update: Record<string, unknown>) => {
            const target = eventStore.find((ev) => ev._id.toString() === id.toString());
            if (!target) return null;
            applySetUpdate(target, update);
            return target;
        }
    );
}

function makeEvent(overrides: Partial<InMemoryEvent> = {}): InMemoryEvent {
    const now = new Date('2026-12-16T10:00:00.000Z');
    return {
        _id: new mongoose.Types.ObjectId(),
        title: 'Weekly Quiz',
        description: 'Test event',
        startTime: new Date(now.getTime() - 3600_000),
        endTime: new Date(now.getTime() + 86400_000),
        status: 'upcoming',
        colorBg: '#2563EB',
        colorIcon: '#FFFFFF',
        iconName: 'psychology',
        rewardPerCorrect: 50,
        maxAttemptsPerUser: 5,
        attemptCooldownHours: 4,
        questionsPerAttempt: 5,
        pausedAt: null,
        pausedBy: null,
        ...overrides,
    };
}

describe('Quiz Pause, Lifecycle, Seed Guard & Offline Settlement', () => {
    const now = new Date('2026-12-16T10:00:00.000Z');
    const adminId = new mongoose.Types.ObjectId().toString();
    const userId = new mongoose.Types.ObjectId().toString();

    beforeEach(() => {
        jest.clearAllMocks();
        eventStore.length = 0;
        capturedAttemptDocs.length = 0;
        wireStatefulEventMocks();
    });

    it('1. ensureQuizSampleSeed() does NOT create or re-activate any QuizEvent when activeEventCount === 0 (e.g., all events paused or completed)', async () => {
        const pausedEvent = makeEvent({ status: 'paused', pausedAt: new Date(now.getTime() - 60_000) });
        eventStore.push(pausedEvent);
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

        // Case A: question bank already populated -> nothing seeded, no QuizEvent touched
        (QuizTopic.countDocuments as jest.Mock).mockResolvedValue(20);
        (QuizQuestion.countDocuments as jest.Mock).mockResolvedValue(640);

        await ensureQuizSampleSeed();

        expect(errorSpy).not.toHaveBeenCalled();
        expect(QuizTopic.countDocuments).toHaveBeenCalledTimes(1);
        expect(QuizQuestion.countDocuments).toHaveBeenCalledTimes(1);
        expect(QuizEvent.countDocuments).not.toHaveBeenCalled();
        expect(QuizEvent.findOneAndUpdate).not.toHaveBeenCalled();
        expect(QuizEvent.create).not.toHaveBeenCalled();
        expect(pausedEvent.status).toBe('paused');

        // Case B: question bank empty -> seeds topics/questions via $setOnInsert, STILL never touches QuizEvent
        (QuizTopic.countDocuments as jest.Mock).mockResolvedValue(0);
        (QuizQuestion.countDocuments as jest.Mock).mockResolvedValue(0);
        (QuizTopic.findOne as jest.Mock).mockResolvedValue(null);
        (QuizTopic.findOneAndUpdate as jest.Mock).mockImplementation(async (filter: { name: string }) => ({
            _id: new mongoose.Types.ObjectId(),
            name: filter.name,
        }));
        (QuizQuestion.bulkWrite as jest.Mock).mockResolvedValue({ upsertedCount: 40 });

        await ensureQuizSampleSeed();

        expect(errorSpy).not.toHaveBeenCalled();
        expect(QuizTopic.findOneAndUpdate).toHaveBeenCalled();
        expect(QuizQuestion.bulkWrite).toHaveBeenCalled();
        expect(QuizEvent.findOneAndUpdate).not.toHaveBeenCalled();
        expect(QuizEvent.create).not.toHaveBeenCalled();
        expect(pausedEvent.status).toBe('paused');
        errorSpy.mockRestore();
    });

    it('2. getActiveQuizEvent() never flips a paused event back to active even when startTime <= now < endTime', async () => {
        const pausedEvent = makeEvent({
            status: 'paused',
            startTime: new Date(now.getTime() - 3600_000),
            endTime: new Date(now.getTime() + 3600_000),
            pausedAt: new Date(now.getTime() - 1800_000),
        });
        eventStore.push(pausedEvent);

        await syncQuizEventStatuses(now);
        const active = await getActiveQuizEvent(now);

        expect(active).toBeNull();
        expect(pausedEvent.status).toBe('paused');
    });

    it('3. setQuizEventStatus() transitions active <-> paused <-> completed and rejects activating a second event while another is active (409)', async () => {
        const eventA = makeEvent({ title: 'Event A', status: 'active' });
        const eventB = makeEvent({ title: 'Event B', status: 'upcoming' });
        const expiredActive = makeEvent({
            title: 'Expired Active',
            status: 'active',
            startTime: new Date(now.getTime() - 7200_000),
            endTime: new Date(now.getTime() - 1000),
        });
        eventStore.push(eventA, eventB, expiredActive);

        // Activating Event B while Event A is still active must reject with 409
        await expect(
            setQuizEventStatus(eventB._id.toString(), 'active', adminId, now)
        ).rejects.toMatchObject({ statusCode: 409 });
        expect(eventB.status).toBe('upcoming');

        // Pause Event A -> records pausedAt & pausedBy
        const pausedA = await setQuizEventStatus(eventA._id.toString(), 'paused', adminId, now);
        expect(pausedA.status).toBe('paused');
        expect(pausedA.pausedAt).toEqual(now);
        expect(pausedA.pausedBy?.toString()).toBe(adminId);

        // Now Event B can be activated (expiredActive is synced to completed first)
        const activeB = await setQuizEventStatus(eventB._id.toString(), 'active', adminId, now);
        expect(activeB.status).toBe('active');
        expect(expiredActive.status).toBe('completed');

        // Complete Event B
        const completedB = await setQuizEventStatus(eventB._id.toString(), 'completed', adminId, now);
        expect(completedB.status).toBe('completed');

        // Resume Event A -> becomes active and clears pause metadata
        const resumedA = await setQuizEventStatus(eventA._id.toString(), 'active', adminId, now);
        expect(resumedA.status).toBe('active');
        expect(resumedA.pausedAt).toBeNull();
        expect(resumedA.pausedBy).toBeNull();

        // Resuming an already-expired paused event must reject with 400 QUIZ_EVENT_EXPIRED
        const expiredPaused = makeEvent({
            title: 'Expired Paused',
            status: 'paused',
            startTime: new Date(now.getTime() - 7200_000),
            endTime: new Date(now.getTime() - 1000),
            pausedAt: new Date(now.getTime() - 3600_000),
        });
        eventStore.push(expiredPaused);

        await expect(
            setQuizEventStatus(expiredPaused._id.toString(), 'active', adminId, now)
        ).rejects.toMatchObject({
            statusCode: 400,
            code: 'QUIZ_EVENT_EXPIRED',
        });
        expect(expiredPaused.status).toBe('paused');
    });

    it('4. getUserQuizStatus() returns hasActiveEvent=false when the only event is paused', async () => {
        const pausedEvent = makeEvent({
            status: 'paused',
            startTime: new Date(now.getTime() - 3600_000),
            endTime: new Date(now.getTime() + 3600_000),
        });
        eventStore.push(pausedEvent);

        const status = await getUserQuizStatus(userId, now);

        expect(status.hasActiveEvent).toBe(false);
        expect(status.event).toBeNull();
        expect(status.attemptsLeft).toBe(0);
    });

    it('5. settleOfflineQuizAttempt() creates a schema-valid QuizAttempt document with user, quizEvent, topic, attemptNumber, totalCorrect, maxStreak', async () => {
        const eventId = new mongoose.Types.ObjectId();
        const topicId = new mongoose.Types.ObjectId();
        const q1Id = new mongoose.Types.ObjectId();
        const q2Id = new mongoose.Types.ObjectId();

        eventStore.push(
            makeEvent({
                _id: eventId,
                status: 'active',
                rewardPerCorrect: 50,
                questionsPerAttempt: 2,
            })
        );

        (User.findById as jest.Mock).mockResolvedValue({
            _id: new mongoose.Types.ObjectId(userId),
            coins: 100,
            xp: 0,
            level: 1,
            currentPoints: 0,
            totalPointsEarned: 0,
            gachaTickets: 0,
            save: jest.fn().mockResolvedValue(true),
        });

        (QuizQuestion.find as jest.Mock).mockResolvedValue([
            { _id: q1Id, correctIndex: 1 },
            { _id: q2Id, correctIndex: 2 },
        ]);
        (QuizAttempt.countDocuments as jest.Mock).mockResolvedValue(2);

        const startedAt = new Date(now.getTime() - 20_000).toISOString();
        const completedAt = now.toISOString();

        const res = await settleOfflineQuizAttempt(
            userId,
            {
                eventId: eventId.toString(),
                topicId: topicId.toString(),
                startedAt,
                completedAt,
                answers: [
                    { questionId: q1Id.toString(), selectedIndex: 1, timeSpent: 5 },
                    { questionId: q2Id.toString(), selectedIndex: 2, timeSpent: 6 },
                ],
            },
            now
        );

        expect(res.totalCorrect).toBe(2);
        expect(res.streakMax).toBe(2);
        expect(QuizAttempt.create).toHaveBeenCalledTimes(1);

        const createdPayload = capturedAttemptDocs[0];
        expect(String(createdPayload.user)).toBe(userId);
        expect(String(createdPayload.quizEvent)).toBe(eventId.toString());
        expect(String(createdPayload.topic)).toBe(topicId.toString());
        expect(createdPayload.attemptNumber).toBe(3);
        expect(createdPayload.totalCorrect).toBe(2);
        expect(createdPayload.maxStreak).toBe(2);
        expect(createdPayload.status).toBe('completed');
    });

    it('6. getOfflineQuizPackForUser() uses $sample for random questions and returns empty when event is paused', async () => {
        const pausedEvent = makeEvent({ status: 'paused' });
        eventStore.push(pausedEvent);

        const pausedPack = await getOfflineQuizPackForUser(userId, now);
        expect(pausedPack.hasActiveEvent).toBe(false);
        expect(pausedPack.bundles).toEqual([]);

        pausedEvent.status = 'active';
        const topicId = new mongoose.Types.ObjectId();
        const qId = new mongoose.Types.ObjectId();
        (QuizTopic.find as jest.Mock).mockReturnValue({
            limit: jest.fn().mockResolvedValue([
                {
                    _id: topicId,
                    name: 'Khoa học',
                    description: 'Desc',
                    colorAccent: '#2563EB',
                    iconName: 'science',
                    isActive: true,
                },
            ]),
        });
        (QuizQuestion.aggregate as jest.Mock).mockResolvedValue([
            {
                _id: qId,
                question: 'Sample Q?',
                options: ['A', 'B', 'C', 'D'],
                correctIndex: 1,
            },
        ]);

        const activePack = await getOfflineQuizPackForUser(userId, now);
        expect(activePack.hasActiveEvent).toBe(true);
        expect(QuizQuestion.aggregate).toHaveBeenCalledWith([
            { $match: { topic: topicId } },
            { $sample: { size: pausedEvent.questionsPerAttempt } },
        ]);
        expect(activePack.bundles).toHaveLength(1);
        expect(activePack.bundles[0].questions[0]._id).toBe(qId.toString());
    });
});
