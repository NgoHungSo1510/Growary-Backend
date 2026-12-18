import mongoose from 'mongoose';
import { QUIZ_SEED_TOPICS } from '../../seeds/data/quizQuestions';
import { createQuizQuestionSchema } from '../../validators/quizValidator';

const EXPECTED_ENGLISH_SPECS = [
  {
    name: 'Tiếng Anh 8–9: Từ Vựng & Giao Tiếp Đời Sống',
    minGrade: 8,
    allowedGrades: [8, 9],
    easy: 14,
    medium: 14,
    hard: 12,
  },
  {
    name: 'Tiếng Anh 8–10: Ngữ Pháp, Thì & Câu Điều Kiện',
    minGrade: 8,
    allowedGrades: [8, 9, 10],
    easy: 14,
    medium: 14,
    hard: 12,
  },
  {
    name: 'Tiếng Anh 10–12: Phrasal Verbs, Idioms & Collocations',
    minGrade: 10,
    allowedGrades: [10, 11, 12],
    easy: 12,
    medium: 15,
    hard: 13,
  },
  {
    name: 'Tiếng Anh 10–12: Đọc Hiểu Ngắn & Sửa Lỗi Sai',
    minGrade: 10,
    allowedGrades: [10, 11, 12],
    easy: 12,
    medium: 15,
    hard: 13,
  },
] as const;

const EXPECTED_SOCIAL_SPECS = [
  {
    name: 'Lịch Sử Việt Nam (Lớp 8–12)',
    subject: 'history',
    minGrade: 8,
    allowedGrades: [8, 9, 10, 11, 12],
  },
  {
    name: 'Lịch Sử Thế Giới Cận – Hiện Đại (Lớp 8–12)',
    subject: 'history',
    minGrade: 8,
    allowedGrades: [8, 9, 10, 11, 12],
  },
  {
    name: 'Địa Lý Tự Nhiên & Vùng Miền Việt Nam (Lớp 8–12)',
    subject: 'geography',
    minGrade: 8,
    allowedGrades: [8, 9, 10, 11, 12],
  },
  {
    name: 'Địa Lý Thế Giới & Kinh Tế – Xã Hội (Lớp 8–12)',
    subject: 'geography',
    minGrade: 8,
    allowedGrades: [8, 9, 10, 11, 12],
  },
  {
    name: 'GDCD & Pháp Luật Học Đường (Lớp 8–12)',
    subject: 'civics',
    minGrade: 8,
    allowedGrades: [8, 9, 10, 11, 12],
  },
  {
    name: 'Ngữ Văn: Tác Phẩm, Tác Giả & Nghệ Thuật (Lớp 8–12)',
    subject: 'literature',
    minGrade: 8,
    allowedGrades: [8, 9, 10, 11, 12],
  },
  {
    name: 'Tiếng Việt: Chính Tả, Thành Ngữ & Biện Pháp Tu Từ (Lớp 8–10)',
    subject: 'literature',
    minGrade: 8,
    allowedGrades: [8, 9, 10],
  },
  {
    name: 'Văn Hóa, Xã Hội & Công Dân Số (Lớp 8–12)',
    subject: 'social',
    minGrade: 8,
    allowedGrades: [8, 9, 10, 11, 12],
  },
] as const;

describe('Quiz Seed Questions Data Verification', () => {
  it('contains exactly 20 curated topics', () => {
    expect(QUIZ_SEED_TOPICS).toBeDefined();
    expect(Array.isArray(QUIZ_SEED_TOPICS)).toBe(true);
    expect(QUIZ_SEED_TOPICS.length).toBe(20);
  });

  it('contains at least 640 questions in total', () => {
    const totalQuestions = QUIZ_SEED_TOPICS.reduce(
      (sum: number, topic) => sum + topic.questions.length,
      0
    );
    expect(totalQuestions).toBeGreaterThanOrEqual(640);
  });

  it('ensures each topic has at least 20 questions and balanced difficulty', () => {
    for (const topic of QUIZ_SEED_TOPICS) {
      expect(topic.name).toBeTruthy();
      expect(topic.description).toBeTruthy();
      expect(topic.colorAccent).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(topic.iconName).toBeTruthy();
      expect(topic.questions.length).toBeGreaterThanOrEqual(20);

      const easyCount = topic.questions.filter((q) => q.difficulty === 'easy').length;
      const mediumCount = topic.questions.filter((q) => q.difficulty === 'medium').length;
      const hardCount = topic.questions.filter((q) => q.difficulty === 'hard').length;

      expect(easyCount).toBeGreaterThanOrEqual(5);
      expect(mediumCount).toBeGreaterThanOrEqual(5);
      expect(hardCount).toBeGreaterThanOrEqual(4);
    }
  });

  it('validates all 4 Grade 8-12 English topics, difficulty counts, grades, explanations, and answer balance', () => {
    const englishTopics = QUIZ_SEED_TOPICS.filter((t) => t.subject === 'english');
    expect(englishTopics.length).toBe(4);

    for (const spec of EXPECTED_ENGLISH_SPECS) {
      const topic = englishTopics.find((t) => t.name === spec.name);
      expect(topic).toBeDefined();
      if (!topic) continue;

      expect(topic.minGrade).toBe(spec.minGrade);
      expect(topic.questions.length).toBe(40);
      expect(topic.questions.filter((q) => q.difficulty === 'easy').length).toBe(spec.easy);
      expect(topic.questions.filter((q) => q.difficulty === 'medium').length).toBe(spec.medium);
      expect(topic.questions.filter((q) => q.difficulty === 'hard').length).toBe(spec.hard);

      const topicDist: Record<0 | 1 | 2 | 3, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
      for (const q of topic.questions) {
        expect(q.subject).toBe('english');
        expect(q.grade).toBeDefined();
        expect(spec.allowedGrades as readonly number[]).toContain(q.grade);
        expect(typeof q.explanation).toBe('string');
        const trimmedExp = (q.explanation ?? '').trim();
        expect(trimmedExp.length).toBeGreaterThanOrEqual(10);
        expect(trimmedExp.length).toBeLessThanOrEqual(500);
        topicDist[q.correctIndex]++;
      }

      const minTopicShare = Math.floor(topic.questions.length * 0.15); // >= 6/40
      expect(topicDist[0]).toBeGreaterThanOrEqual(minTopicShare);
      expect(topicDist[1]).toBeGreaterThanOrEqual(minTopicShare);
      expect(topicDist[2]).toBeGreaterThanOrEqual(minTopicShare);
      expect(topicDist[3]).toBeGreaterThanOrEqual(minTopicShare);
    }
  });

  it('validates all 8 Grade 8-12 Social Science topics, difficulty counts, grades, explanations, and answer balance', () => {
    for (const spec of EXPECTED_SOCIAL_SPECS) {
      const topic = QUIZ_SEED_TOPICS.find((t) => t.name === spec.name);
      expect(topic).toBeDefined();
      if (!topic) continue;

      expect(topic.subject).toBe(spec.subject);
      expect(topic.minGrade).toBe(spec.minGrade);
      expect(topic.questions.length).toBe(40);
      expect(topic.questions.filter((q) => q.difficulty === 'easy').length).toBeGreaterThanOrEqual(12);
      expect(topic.questions.filter((q) => q.difficulty === 'medium').length).toBeGreaterThanOrEqual(14);
      expect(topic.questions.filter((q) => q.difficulty === 'hard').length).toBeGreaterThanOrEqual(10);

      const topicDist: Record<0 | 1 | 2 | 3, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
      for (const q of topic.questions) {
        expect(q.subject).toBe(spec.subject);
        expect(q.grade).toBeDefined();
        expect(spec.allowedGrades as readonly number[]).toContain(q.grade);
        expect(typeof q.explanation).toBe('string');
        const trimmedExp = (q.explanation ?? '').trim();
        expect(trimmedExp.length).toBeGreaterThanOrEqual(10);
        expect(trimmedExp.length).toBeLessThanOrEqual(500);
        topicDist[q.correctIndex]++;
      }

      const minTopicShare = Math.floor(topic.questions.length * 0.15); // >= 6/40
      expect(topicDist[0]).toBeGreaterThanOrEqual(minTopicShare);
      expect(topicDist[1]).toBeGreaterThanOrEqual(minTopicShare);
      expect(topicDist[2]).toBeGreaterThanOrEqual(minTopicShare);
      expect(topicDist[3]).toBeGreaterThanOrEqual(minTopicShare);
    }
  });

  it('ensures all questions have 4 distinct, non-empty options', () => {
    for (const topic of QUIZ_SEED_TOPICS) {
      for (const q of topic.questions) {
        expect(q.options.length).toBe(4);
        const trimmedOptions = q.options.map((opt: string) => opt.trim());
        for (const opt of trimmedOptions) {
          expect(opt.length).toBeGreaterThan(0);
        }
        const uniqueOptions = new Set(trimmedOptions);
        expect(uniqueOptions.size).toBe(4);
      }
    }
  });

  it('ensures all question texts are globally unique across all topics', () => {
    const allQuestions: string[] = [];
    for (const topic of QUIZ_SEED_TOPICS) {
      for (const q of topic.questions) {
        allQuestions.push(q.question.trim().toLowerCase());
      }
    }

    const uniqueQuestions = new Set(allQuestions);
    expect(uniqueQuestions.size).toBe(allQuestions.length);
  });

  it('ensures correctIndex distribution is balanced (each 0, 1, 2, 3 has >= 15% share)', () => {
    const allQuestions = QUIZ_SEED_TOPICS.flatMap((t) => t.questions);
    const total = allQuestions.length;
    const distribution: Record<0 | 1 | 2 | 3, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };

    for (const q of allQuestions) {
      expect([0, 1, 2, 3]).toContain(q.correctIndex);
      distribution[q.correctIndex]++;
    }

    const minRequiredShare = Math.floor(total * 0.15); // >= 15%
    expect(distribution[0]).toBeGreaterThanOrEqual(minRequiredShare);
    expect(distribution[1]).toBeGreaterThanOrEqual(minRequiredShare);
    expect(distribution[2]).toBeGreaterThanOrEqual(minRequiredShare);
    expect(distribution[3]).toBeGreaterThanOrEqual(minRequiredShare);
  });

  it('ensures every question conforms to createQuizQuestionSchema', () => {
    const fakeTopicId = new mongoose.Types.ObjectId().toString();

    for (const topic of QUIZ_SEED_TOPICS) {
      for (const q of topic.questions) {
        const parseResult = createQuizQuestionSchema.safeParse({
          topic: fakeTopicId,
          question: q.question,
          options: q.options,
          correctIndex: q.correctIndex,
          difficulty: q.difficulty,
          ...(q.grade !== undefined ? { grade: q.grade } : {}),
          ...(q.subject !== undefined ? { subject: q.subject } : {}),
          ...(q.explanation !== undefined ? { explanation: q.explanation } : {}),
        });

        if (!parseResult.success) {
          throw new Error(
            `Question failed validation: "${q.question}" in topic "${topic.name}": ${JSON.stringify(
              parseResult.error.format()
            )}`
          );
        }
        expect(parseResult.success).toBe(true);
      }
    }
  });
});
