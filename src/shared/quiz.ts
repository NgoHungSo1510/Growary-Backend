// Shared Quiz Types - Growary Monorepo
import type { WeeklyRewardFrameDTO } from './avatarFrame';
import type { WeeklyWinnerSummaryDTO } from './weeklyRewardPool';

export type QuizDifficulty = 'easy' | 'medium' | 'hard';
export type QuizEventStatus = 'upcoming' | 'active' | 'paused' | 'completed';
export type QuizAttemptEndReason = 'finished' | 'expired';
export type QuizSubject =
    | 'english'
    | 'history'
    | 'geography'
    | 'civics'
    | 'literature'
    | 'social'
    | 'general';

export interface QuizWeeklyRewardBoxDTO {
    boxId?: string;
    name: string;
    rarity: string;
    color?: string;
}

export interface QuizWeeklyRewardTierDTO {
    box: QuizWeeklyRewardBoxDTO;
    coins: number;
    xp: number;
    tickets: number;
    frame?: WeeklyRewardFrameDTO | null;
}

export interface QuizWeeklyRewardsDTO {
    top1: QuizWeeklyRewardTierDTO;
    top2: QuizWeeklyRewardTierDTO;
    top3: QuizWeeklyRewardTierDTO;
}

/** Single streak milestone coin bonus entry for quiz gameplay. */
export interface QuizStreakMilestoneDTO {
    streak: number;
    bonusCoins: number;
}

/** Admin-configurable quiz streak milestones and perfect/speed bonus rewards. */
export interface QuizStreakRewardConfigDTO {
    enabled: boolean;
    milestones: QuizStreakMilestoneDTO[];
    perfectTickets: number;
    perfectXpBonus: number;
    speedBonusCoins: number;
}

export interface QuizWeeklyAutoConfigDTO {
    autoRotateWeekly: boolean;
    defaultAttemptsPerDay: number;
    defaultQuestionsPerAttempt: number;
    defaultRewardPerCorrect: number;
}

export interface QuizScheduleThreeMonthsResponseDTO {
    createdCount: number;
    skippedCount: number;
    createdWeeks: string[];
    skippedWeeks: string[];
    events: QuizEventDTO[];
}

export interface QuizTopicDTO {
    _id: string;
    name: string;
    description: string;
    colorAccent: string;
    iconName: string;
    isActive: boolean;
    subject?: QuizSubject;
    minGrade?: number;
}

export interface QuizTopicAdminDTO extends QuizTopicDTO {
    questionCount: number;
}

export interface QuizEventDTO {
    _id: string;
    title: string;
    description: string;
    startTime: string;
    endTime: string;
    status: QuizEventStatus;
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
    weeklyRewards?: QuizWeeklyRewardsDTO | null;
    isDistributed?: boolean;
    distributedAt?: string | null;
    pausedAt?: string | null;
    topicIds?: string[];
    topicNames?: string[];
    distributedWinners?: WeeklyWinnerSummaryDTO[];
}

export interface QuizQuestionPublic {
    _id: string;
    question: string;
    options: string[];
    difficulty: QuizDifficulty;
    grade?: number;
    subject?: QuizSubject;
}

export interface QuizQuestionAdminDTO extends QuizQuestionPublic {
    topic: string | Pick<QuizTopicDTO, '_id' | 'name' | 'colorAccent'>;
    correctIndex: number;
    explanation?: string;
}

export type QuizQuestionDTO = QuizQuestionAdminDTO;

export interface QuizSessionDTO {
    attemptId: string;
    topic: QuizTopicDTO;
    questions: QuizQuestionPublic[];
    currentIndex: number;
    streakCount: number;
    questionTimeSec: number;
    resumed: boolean;
    expiresAt: string;
}

export interface QuizStatusResponse {
    hasActiveEvent: boolean;
    event: QuizEventDTO | null;
    attemptsLeft: number;
    nextRechargeAt: string | null;
    inProgressAttempt: QuizSessionDTO | null;
    streakRewardConfig?: QuizStreakRewardConfigDTO;
}

export interface QuizAnswerPayload {
    attemptId: string;
    questionId: string;
    selectedIndex: number;
    timeSpent: number;
}

export interface QuizAnswerResult {
    isCorrect: boolean;
    correctIndex: number;
    isTimeout: boolean;
    streakCount: number;
    speedBonusCoins: number;
    streakBonusCoins: number;
    alreadyAnswered: boolean;
    explanation?: string;
}

export interface QuizCompleteResult {
    totalCorrect: number;
    totalQuestions: number;
    baseCoins: number;
    speedBonusCoins: number;
    streakBonusCoins: number;
    coinsEarned: number;
    xpEarned: number;
    maxStreak: number;
    speedAnswerCount: number;
    score: number;
    perfectBonus: { tickets: number; message: string } | null;
    levelUps: number[];
    endReason: QuizAttemptEndReason;
    alreadyCompleted: boolean;
}

export interface QuizLeaderboardEntry {
    userId: string;
    username: string;
    avatarUrl?: string;
    avatarFrame?: string | null;
    totalScore: number;
    attemptsCount: number;
    bestStreak: number;
    rank: number;
}

export interface QuizLeaderboardResponse {
    eventId: string;
    entries: QuizLeaderboardEntry[];
    currentUser: QuizLeaderboardEntry | null;
}

export interface QuizHistoryItem {
    _id: string;
    topic: Pick<QuizTopicDTO, 'name' | 'colorAccent' | 'iconName'> | null;
    eventTitle: string;
    totalCorrect: number;
    totalQuestions: number;
    coinsEarned: number;
    score: number;
    completedAt: string;
}

export interface OfflineQuizQuestionItem {
    _id: string;
    content: string;
    imageUrl?: string | null;
    options: [string, string, string, string];
    answerHash: string;
}

export interface OfflineQuizTopicBundle {
    topic: QuizTopicDTO;
    questions: OfflineQuizQuestionItem[];
}

export interface OfflineQuizPackResponse {
    hasActiveEvent: boolean;
    event: QuizEventDTO | null;
    questionTimeSec: number;
    bundles: OfflineQuizTopicBundle[];
    generatedAt: string;
    streakRewardConfig?: QuizStreakRewardConfigDTO;
}

export interface OfflineQuizAttemptSyncPayload {
    eventId: string;
    topicId: string;
    startedAt: string;
    completedAt: string;
    answers: {
        questionId: string;
        selectedIndex: number;
        timeSpent: number;
    }[];
}

