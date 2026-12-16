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

export interface IQuizTopic extends Document {
  name: string;
  description: string;
  colorAccent: string;   // hex color cho badge, VD: "#2563EB"
  iconName: string;      // MaterialIcons name, VD: "history-edu"
  isActive: boolean;
  subject?: QuizSubject;
  minGrade?: number;
  createdAt: Date;
  updatedAt: Date;
}

const QuizTopicSchema = new Schema<IQuizTopic>(
  {
    name:         { type: String, required: true, trim: true },
    description:  { type: String, default: '' },
    colorAccent:  { type: String, default: '#2563EB' },
    iconName:     { type: String, default: 'quiz' },
    isActive:     { type: Boolean, default: true },
    subject:      { type: String, enum: QUIZ_SUBJECTS, default: 'general' },
    minGrade:     { type: Number, default: 8, min: 6, max: 12 },
  },
  { timestamps: true }
);

QuizTopicSchema.index({ name: 1 }, { unique: true });

export const QuizTopic = mongoose.model<IQuizTopic>('QuizTopic', QuizTopicSchema);
