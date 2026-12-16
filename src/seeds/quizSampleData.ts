import { QuizTopic, QuizQuestion } from '../models';
import { QUIZ_SEED_TOPICS } from './data/quizQuestions';
import { seedQuizQuestionBank } from './quizSeed';

const MIN_QUIZ_BANK_COUNT = 160;

/**
 * Ensures the quiz question bank (topics and questions) is populated on server boot.
 * Never creates, activates, or modifies QuizEvent documents during server startup.
 *
 * @returns Resolves when question bank check/seeding finishes
 */
export async function ensureQuizSampleSeed(): Promise<void> {
    try {
        const topicCount = await QuizTopic.countDocuments();
        const questionCount = await QuizQuestion.countDocuments();

        if (topicCount < QUIZ_SEED_TOPICS.length || questionCount < MIN_QUIZ_BANK_COUNT) {
            console.log(
                `🌱 [QuizSeed] Initializing quiz question bank (${QUIZ_SEED_TOPICS.length} topics, ${MIN_QUIZ_BANK_COUNT} questions)...`
            );
            await seedQuizQuestionBank();
            console.log('✅ [QuizSeed] Quiz question bank verified successfully');
        }
    } catch (error) {
        // Safe try/catch: không làm crash server nếu có lỗi mạng DB tạm thời
        console.error('⚠️ [QuizSeed] Non-blocking quiz sample seed error:', error);
    }
}
