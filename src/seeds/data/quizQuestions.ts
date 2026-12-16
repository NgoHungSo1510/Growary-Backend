import { QuizDifficulty, QuizSubject } from '@shared';
import { NATURE_HISTORY_TOPICS } from './quizTopicsNatureHistory';
import { SCIENCE_FUN_TOPICS } from './quizTopicsScienceFun';
import { LIFESTYLE_TOPICS } from './quizTopicsLifestyle';
import { MODERN_TOPICS } from './quizTopicsModern';
import { ENGLISH_JUNIOR_TOPICS } from './quizTopicsEnglishJunior';
import { ENGLISH_SENIOR_TOPICS } from './quizTopicsEnglishSenior';

export interface QuizSeedQuestion {
  question: string;
  options: [string, string, string, string];
  correctIndex: 0 | 1 | 2 | 3;
  difficulty: QuizDifficulty;
  grade?: number;
  subject?: QuizSubject;
  explanation?: string;
}

export interface QuizSeedTopic {
  name: string;
  description: string;
  colorAccent: string;
  iconName: string;
  subject?: QuizSubject;
  minGrade?: number;
  questions: QuizSeedQuestion[];
}

export type GradedQuestionTuple = readonly [
  question: string,
  options: readonly [string, string, string, string],
  correctIndex: 0 | 1 | 2 | 3,
  difficulty: QuizDifficulty,
  grade: number,
  explanation: string,
];

/**
 * Converts compact graded question tuples into typed QuizSeedQuestion objects.
 *
 * @param subject Subject category shared across the topic's questions
 * @param tuples Compact tuples of [question, options, correctIndex, difficulty, grade, explanation]
 * @returns Array of typed QuizSeedQuestion items
 */
export function mapGradedQuestions(
  subject: QuizSubject,
  tuples: readonly GradedQuestionTuple[]
): QuizSeedQuestion[] {
  return tuples.map(([question, options, correctIndex, difficulty, grade, explanation]) => ({
    question,
    options: [options[0], options[1], options[2], options[3]],
    correctIndex,
    difficulty,
    grade,
    subject,
    explanation,
  }));
}

/**
 * Ngân hàng 320 câu hỏi tuyển chọn (curated questions bank)
 * Gồm 12 chủ đề phong phú (8 nền tảng + 4 Tiếng Anh Lớp 8-12), cân bằng độ khó và tỉ lệ đáp án.
 */
export const QUIZ_SEED_TOPICS: QuizSeedTopic[] = [
  ...NATURE_HISTORY_TOPICS,
  ...SCIENCE_FUN_TOPICS,
  ...LIFESTYLE_TOPICS,
  ...MODERN_TOPICS,
  ...ENGLISH_JUNIOR_TOPICS,
  ...ENGLISH_SENIOR_TOPICS,
];
