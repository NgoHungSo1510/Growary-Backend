import { z } from 'zod';
import { QUIZ_QUESTION_TIME_SEC } from '../constants';

const objectIdRegex = /^[0-9a-fA-F]{24}$/;
const hexColorRegex = /^#[0-9A-Fa-f]{6}$/;
const QUIZ_SUBJECT_VALUES = [
    'english',
    'history',
    'geography',
    'civics',
    'literature',
    'social',
    'general',
] as const;

const optionalNonEmptyString = (schema: z.ZodTypeAny) =>
    z.preprocess((val) => (val === '' || val === null ? undefined : val), schema.optional());

const quizTopicIdsSchema = z
    .array(z.string().trim().regex(objectIdRegex, 'topicIds phải chứa MongoDB ObjectId hợp lệ'))
    .max(20, 'Tối đa 20 chủ đề')
    .optional();

/** Zod validation schema for submitting an answer in a quiz attempt. */
export const submitQuizAnswerSchema = z.object({
    attemptId: z.string({ message: 'attemptId là bắt buộc' }).regex(objectIdRegex, 'attemptId không hợp lệ'),
    questionId: z.string({ message: 'questionId là bắt buộc' }).regex(objectIdRegex, 'questionId không hợp lệ'),
    selectedIndex: z
        .number({ message: 'selectedIndex phải là số' })
        .int('selectedIndex phải là số nguyên')
        .min(-1, 'selectedIndex tối thiểu là -1 (timeout)')
        .max(3, 'selectedIndex tối đa là 3 (A-D)'),
    timeSpent: z
        .number({ message: 'timeSpent phải là số' })
        .min(0, 'timeSpent không được âm')
        .max(QUIZ_QUESTION_TIME_SEC, `timeSpent tối đa là ${QUIZ_QUESTION_TIME_SEC} giây`),
});

/** Zod validation schema for finalizing a quiz attempt. */
export const completeQuizSchema = z.object({
    attemptId: z.string({ message: 'attemptId là bắt buộc' }).regex(objectIdRegex, 'attemptId không hợp lệ'),
});

/** Zod validation schema for querying quiz leaderboard. */
export const quizLeaderboardQuerySchema = z.object({
    eventId: z.string().regex(objectIdRegex, 'eventId phải là MongoDB ObjectId').optional(),
});

const weeklyRewardFrameSchema = z.object({
    frameId: z.string().trim().min(1).max(80),
    name: z.string().trim().min(1).max(100),
    rarity: z.enum(['common', 'rare', 'epic', 'legend']),
    visualMode: z.enum(['solid', 'split', 'themed', 'animated']).optional(),
    colors: z.array(z.string().regex(hexColorRegex, 'Màu khung phải là mã Hex #RRGGBB')).max(6).optional(),
    animationType: z.enum(['none', 'spin', 'pulse', 'shimmer']).optional(),
    badgeIcon: z.string().trim().max(20).optional(),
});

const quizWeeklyRewardTierSchema = z.object({
    box: z.object({
        boxId: z.string().regex(objectIdRegex, 'boxId phải là MongoDB ObjectId').optional(),
        name: z.string().trim().min(1, 'Tên rương là bắt buộc').max(120),
        rarity: z.string().trim().min(1, 'Độ hiếm là bắt buộc').max(30),
        color: z.string().regex(hexColorRegex, 'Màu rương phải là mã Hex #RRGGBB').optional(),
    }),
    coins: z.number().int().min(0).max(100000),
    xp: z.number().int().min(0).max(100000),
    tickets: z.number().int().min(0).max(1000),
    frame: weeklyRewardFrameSchema.nullable().optional(),
});

/** Zod validation schema for Top 1–3 weekly quiz rewards bundle. */
export const quizWeeklyRewardsSchema = z.object({
    top1: quizWeeklyRewardTierSchema,
    top2: quizWeeklyRewardTierSchema,
    top3: quizWeeklyRewardTierSchema,
});

/** Zod validation schema for creating a quiz event (Admin). */
export const createQuizEventSchema = z
    .object({
        title: z.string({ message: 'Tiêu đề là bắt buộc' }).trim().min(3, 'Tiêu đề từ 3-120 ký tự').max(120, 'Tiêu đề tối đa 120 ký tự'),
        description: z.string().max(500, 'Mô tả tối đa 500 ký tự').optional().default(''),
        startTime: z.coerce.date({ message: 'Thời gian bắt đầu không hợp lệ' }),
        endTime: z.coerce.date({ message: 'Thời gian kết thúc không hợp lệ' }),
        rewardPerCorrect: z.number().int('rewardPerCorrect phải là số nguyên').min(1, 'Thưởng tối thiểu 1').max(1000, 'Thưởng tối đa 1000').default(50),
        maxAttemptsPerUser: z.number().int('maxAttemptsPerUser phải là số nguyên').min(1, 'Lượt chơi tối thiểu 1').max(20, 'Lượt chơi tối đa 20').default(3),
        attemptCooldownHours: z.number().min(0, 'Hồi lượt tối thiểu 0h').max(168, 'Hồi lượt tối đa 168h').default(24),
        questionsPerAttempt: z.number().int('questionsPerAttempt phải là số nguyên').min(1, 'Số câu tối thiểu 1').max(20, 'Số câu tối đa 20').default(5),
        colorBg: z.string().regex(hexColorRegex, 'Màu nền phải là mã Hex #RRGGBB').optional().default('#1E293B'),
        colorIcon: z.string().regex(hexColorRegex, 'Màu icon phải là mã Hex #RRGGBB').optional().default('#38BDF8'),
        iconName: z.string().max(50, 'Icon name tối đa 50 ký tự').optional().default('quiz'),
        status: z.enum(['upcoming', 'active', 'paused', 'completed']).optional().default('upcoming'),
        topicIds: quizTopicIdsSchema,
        weeklyRewards: quizWeeklyRewardsSchema.optional(),
    })
    .refine((data) => data.endTime > data.startTime, {
        message: 'Thời gian kết thúc phải sau thời gian bắt đầu',
        path: ['endTime'],
    });

/** Zod validation schema for updating a quiz event (Admin). */
export const updateQuizEventSchema = z
    .object({
        title: z.string().trim().min(3, 'Tiêu đề từ 3-120 ký tự').max(120, 'Tiêu đề tối đa 120 ký tự').optional(),
        description: z.string().max(500, 'Mô tả tối đa 500 ký tự').optional(),
        startTime: z.coerce.date().optional(),
        endTime: z.coerce.date().optional(),
        rewardPerCorrect: z.number().int().min(1).max(1000).optional(),
        maxAttemptsPerUser: z.number().int().min(1).max(20).optional(),
        attemptCooldownHours: z.number().min(0).max(168).optional(),
        questionsPerAttempt: z.number().int().min(1).max(20).optional(),
        colorBg: z.string().regex(hexColorRegex, 'Màu nền phải là mã Hex #RRGGBB').optional(),
        colorIcon: z.string().regex(hexColorRegex, 'Màu icon phải là mã Hex #RRGGBB').optional(),
        iconName: z.string().max(50).optional(),
        status: z.enum(['upcoming', 'active', 'paused', 'completed']).optional(),
        topicIds: quizTopicIdsSchema,
        weeklyRewards: quizWeeklyRewardsSchema.nullable().optional(),
    })
    .refine((data) => (!data.startTime || !data.endTime ? true : data.endTime > data.startTime), {
        message: 'Thời gian kết thúc phải sau thời gian bắt đầu',
        path: ['endTime'],
    });

/** Zod validation schema for updating weekly quiz auto-rotation config (Admin). */
export const updateQuizWeeklyConfigSchema = z.object({
    autoRotateWeekly: z.boolean(),
    defaultAttemptsPerDay: z.number().int().min(1).max(20),
    defaultQuestionsPerAttempt: z.number().int().min(1).max(20),
    defaultRewardPerCorrect: z.number().int().min(1).max(1000),
});

const quizStreakMilestoneSchema = z.object({
    streak: z.number({ message: 'Mốc streak phải là số' }).int('Mốc streak phải là số nguyên').min(2, 'Mốc streak tối thiểu là 2').max(100, 'Mốc streak tối đa là 100'),
    bonusCoins: z.number({ message: 'Xu thưởng mốc streak phải là số' }).int('Xu thưởng mốc streak phải là số nguyên').min(0, 'Xu thưởng mốc streak không được âm').max(10000, 'Xu thưởng mốc streak tối đa 10000'),
});

/** Zod validation schema for updating admin-configurable quiz streak & perfect bonus rewards. */
export const updateQuizStreakConfigSchema = z.object({
    enabled: z.boolean({ message: 'enabled phải là boolean' }),
    milestones: z
        .array(quizStreakMilestoneSchema)
        .max(20, 'Tối đa 20 mốc streak')
        .refine((items) => new Set(items.map((m) => m.streak)).size === items.length, {
            message: 'Các mốc streak không được trùng nhau',
        }),
    perfectTickets: z.number({ message: 'perfectTickets phải là số' }).int('perfectTickets phải là số nguyên').min(0, 'perfectTickets không được âm').max(10, 'perfectTickets tối đa 10'),
    perfectXpBonus: z.number({ message: 'perfectXpBonus phải là số' }).int('perfectXpBonus phải là số nguyên').min(0, 'perfectXpBonus không được âm').max(5000, 'perfectXpBonus tối đa 5000'),
    speedBonusCoins: z.number({ message: 'speedBonusCoins phải là số' }).int('speedBonusCoins phải là số nguyên').min(0, 'speedBonusCoins không được âm').max(500, 'speedBonusCoins tối đa 500'),
});

/** Zod validation schema for manually creating the current week's quiz contest (Admin). */
export const createWeeklyQuizEventSchema = z.object({
    title: z.string().trim().min(3, 'Tiêu đề từ 3-120 ký tự').max(120, 'Tiêu đề tối đa 120 ký tự').optional(),
    description: z.string().max(500, 'Mô tả tối đa 500 ký tự').optional(),
    rewardPerCorrect: z.number().int().min(1).max(1000).optional(),
    maxAttemptsPerUser: z.number().int().min(1).max(20).optional(),
    attemptCooldownHours: z.number().min(0).max(168).optional(),
    questionsPerAttempt: z.number().int().min(1).max(20).optional(),
    topicIds: quizTopicIdsSchema,
    weeklyRewards: quizWeeklyRewardsSchema.optional(),
});

/** Zod validation schema for scheduling a 3-month (12-week) weekly quiz series (Admin). */
export const scheduleThreeMonthQuizSchema = z.object({
    startDate: z.coerce.date({ message: 'startDate không hợp lệ' }).optional(),
    questionsPerAttempt: z.number().int('questionsPerAttempt phải là số nguyên').min(1).max(20).optional(),
    rewardPerCorrect: z.number().int('rewardPerCorrect phải là số nguyên').min(1).max(1000).optional(),
});

/** Zod validation schema for transitioning a quiz event status (Admin). */
export const updateQuizEventStatusSchema = z.object({
    status: z.enum(['upcoming', 'active', 'paused', 'completed']),
});

/** Zod validation schema for creating a quiz topic (Admin). */
export const createQuizTopicSchema = z.object({
    name: z.string({ message: 'Tên chủ đề là bắt buộc' }).trim().min(2, 'Tên chủ đề từ 2-80 ký tự').max(80, 'Tên chủ đề tối đa 80 ký tự'),
    description: z.string().max(300, 'Mô tả tối đa 300 ký tự').optional().default(''),
    colorAccent: z.string().regex(hexColorRegex, 'Màu điểm nhấn phải là mã Hex #RRGGBB').optional().default('#2563EB'),
    iconName: z.string().max(50).optional().default('quiz'),
    isActive: z.boolean().optional().default(true),
    subject: z.enum(QUIZ_SUBJECT_VALUES).optional().default('general'),
    minGrade: z.number({ message: 'minGrade phải là số' }).int('minGrade phải là số nguyên').min(6, 'minGrade tối thiểu là 6').max(12, 'minGrade tối đa là 12').optional().default(8),
});

/** Zod validation schema for updating a quiz topic (Admin). */
export const updateQuizTopicSchema = createQuizTopicSchema.partial();

/** Zod validation schema for listing quiz questions with filters & pagination (Admin). */
export const listQuizQuestionsQuerySchema = z.object({
    topicId: optionalNonEmptyString(z.string().regex(objectIdRegex, 'topicId phải là MongoDB ObjectId hợp lệ')),
    difficulty: optionalNonEmptyString(z.enum(['easy', 'medium', 'hard'])),
    grade: optionalNonEmptyString(z.coerce.number().int().min(6).max(12)),
    search: optionalNonEmptyString(z.string().trim().max(200)),
    page: optionalNonEmptyString(z.coerce.number().int().min(1)).default(1),
    limit: optionalNonEmptyString(z.coerce.number().int().min(1).max(100)).default(25),
});

/** Zod validation schema for creating a quiz question (Admin). */
export const createQuizQuestionSchema = z.object({
    topic: z.string({ message: 'topic là bắt buộc' }).regex(objectIdRegex, 'topic phải là MongoDB ObjectId hợp lệ'),
    question: z.string({ message: 'Câu hỏi là bắt buộc' }).trim().min(5, 'Câu hỏi tối thiểu 5 ký tự').max(300, 'Câu hỏi tối đa 300 ký tự'),
    options: z
        .array(z.string().trim().min(1, 'Đáp án không được để trống').max(200, 'Đáp án tối đa 200 ký tự'))
        .length(4, 'Phải có đúng 4 đáp án')
        .refine((opts) => new Set(opts).size === 4, { message: '4 đáp án không được trùng nhau' }),
    correctIndex: z.number({ message: 'correctIndex phải là số' }).int('correctIndex phải là số nguyên').min(0, 'correctIndex tối thiểu là 0').max(3, 'correctIndex tối đa là 3'),
    difficulty: z.enum(['easy', 'medium', 'hard']).optional().default('medium'),
    grade: z.number({ message: 'grade phải là số' }).int('grade phải là số nguyên').min(6, 'grade tối thiểu là 6').max(12, 'grade tối đa là 12').optional(),
    subject: z.enum(QUIZ_SUBJECT_VALUES).optional(),
    explanation: z.string().trim().min(5, 'Giải thích tối thiểu 5 ký tự').max(500, 'Giải thích tối đa 500 ký tự').optional(),
});

/** Zod validation schema for updating a quiz question (Admin). */
export const updateQuizQuestionSchema = z.object({
    topic: z.string().regex(objectIdRegex, 'topic phải là MongoDB ObjectId hợp lệ').optional(),
    question: z.string().trim().min(5).max(300).optional(),
    options: z
        .array(z.string().trim().min(1).max(200))
        .length(4, 'Phải có đúng 4 đáp án')
        .refine((opts) => new Set(opts).size === 4, { message: '4 đáp án không được trùng nhau' })
        .optional(),
    correctIndex: z.number().int().min(0).max(3).optional(),
    difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
    grade: z.number().int().min(6).max(12).optional(),
    subject: z.enum(QUIZ_SUBJECT_VALUES).optional(),
    explanation: z.string().trim().min(5).max(500).optional(),
});
