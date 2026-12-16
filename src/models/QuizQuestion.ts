import mongoose, { Document, Schema } from 'mongoose';
import type { QuizSubject } from '../shared/quiz';

const QUIZ_SUBJECTS: QuizSubject[] = [
  'english',
  'history',
  'geography',
  'civics',
  'literature',
  'social',
  'general',
];

export interface IQuizQuestion extends Document {
  topic: mongoose.Types.ObjectId;
  question: string;
  options: string[];        // luôn 4 phần tử
  correctIndex: number;     // 0 | 1 | 2 | 3
  difficulty: 'easy' | 'medium' | 'hard';
  grade?: number;
  subject?: QuizSubject;
  explanation?: string;
  createdAt: Date;
  updatedAt: Date;
}

const QuizQuestionSchema = new Schema<IQuizQuestion>(
  {
    topic:        { type: Schema.Types.ObjectId, ref: 'QuizTopic', required: true },
    question:     { type: String, required: true, trim: true },
    options:      { type: [String], required: true, validate: (v: string[]) => v.length === 4 },
    correctIndex: { type: Number, required: true, min: 0, max: 3 },
    difficulty:   { type: String, enum: ['easy', 'medium', 'hard'], default: 'medium' },
    grade:        { type: Number, min: 6, max: 12 },
    subject:      { type: String, enum: QUIZ_SUBJECTS },
    explanation:  { type: String, trim: true, maxlength: 500 },
  },
  { timestamps: true }
);

QuizQuestionSchema.index({ topic: 1 });
QuizQuestionSchema.index({ topic: 1, difficulty: 1 });
QuizQuestionSchema.index({ topic: 1, grade: 1 });
QuizQuestionSchema.index({ topic: 1, question: 1 }, { unique: true });

export const QuizQuestion = mongoose.model<IQuizQuestion>('QuizQuestion', QuizQuestionSchema);
