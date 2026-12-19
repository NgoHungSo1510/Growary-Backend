import { Router } from 'express';
import { validate, validateQuery } from '../../middleware/validate';
import {
    createQuizEventSchema,
    updateQuizEventSchema,
    updateQuizEventStatusSchema,
    updateQuizWeeklyConfigSchema,
    updateQuizStreakConfigSchema,
    createWeeklyQuizEventSchema,
    scheduleThreeMonthQuizSchema,
    createQuizTopicSchema,
    updateQuizTopicSchema,
    listQuizQuestionsQuerySchema,
    createQuizQuestionSchema,
    updateQuizQuestionSchema,
} from '../../validators/quizValidator';
import * as quizAdminController from '../../controllers/quizAdminController';

const router = Router();

// ==================== QUIZ EVENT MANAGEMENT ====================
router.get('/quiz/weekly-config', quizAdminController.getWeeklyConfig);
router.put('/quiz/weekly-config', validate(updateQuizWeeklyConfigSchema), quizAdminController.updateWeeklyConfig);
router.get('/quiz/streak-config', quizAdminController.getStreakConfig);
router.put('/quiz/streak-config', validate(updateQuizStreakConfigSchema), quizAdminController.updateStreakConfig);
router.post('/quiz/events/create-weekly', validate(createWeeklyQuizEventSchema), quizAdminController.createWeeklyEvent);
router.post('/quiz/events/weekly', validate(createWeeklyQuizEventSchema), quizAdminController.createWeeklyEvent);
router.post('/quiz/events/schedule-3-months', validate(scheduleThreeMonthQuizSchema), quizAdminController.scheduleThreeMonths);
router.post('/quiz/events/:id/distribute-rewards', quizAdminController.distributeWeeklyRewards);
router.get('/quiz/events', quizAdminController.getEvents);
router.post('/quiz/events', validate(createQuizEventSchema), quizAdminController.createEvent);
router.put('/quiz/events/:id', validate(updateQuizEventSchema), quizAdminController.updateEvent);
router.patch('/quiz/events/:id/status', validate(updateQuizEventStatusSchema), quizAdminController.updateEventStatus);
router.delete('/quiz/events/:id', quizAdminController.deleteEvent);

// ==================== QUIZ TOPIC MANAGEMENT ====================
router.get('/quiz/topics', quizAdminController.getTopics);
router.post('/quiz/topics', validate(createQuizTopicSchema), quizAdminController.createTopic);
router.put('/quiz/topics/:id', validate(updateQuizTopicSchema), quizAdminController.updateTopic);

// ==================== QUIZ QUESTION MANAGEMENT ====================
router.get('/quiz/questions', validateQuery(listQuizQuestionsQuerySchema), quizAdminController.getQuestions);
router.post('/quiz/questions', validate(createQuizQuestionSchema), quizAdminController.createQuestion);
router.put('/quiz/questions/:id', validate(updateQuizQuestionSchema), quizAdminController.updateQuestion);
router.delete('/quiz/questions/:id', quizAdminController.deleteQuestion);

// ==================== QUIZ STATS ====================
router.get('/quiz/events/:id/stats', quizAdminController.getEventStats);

export default router;
