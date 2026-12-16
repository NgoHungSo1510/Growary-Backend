import { ensureQuizV32Indexes } from '../../config/quizIndexes';
import { QuizEvent, QuizTopic, QuizQuestion } from '../../models';

jest.mock('../../models', () => ({
    QuizEvent: {
        collection: {
            indexes: jest.fn(),
            dropIndex: jest.fn(),
        },
        syncIndexes: jest.fn(),
    },
    QuizTopic: {
        syncIndexes: jest.fn(),
    },
    QuizQuestion: {
        syncIndexes: jest.fn(),
    },
}));

describe('ensureQuizV32Indexes', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (QuizEvent.syncIndexes as jest.Mock).mockResolvedValue([]);
        (QuizTopic.syncIndexes as jest.Mock).mockResolvedValue([]);
        (QuizQuestion.syncIndexes as jest.Mock).mockResolvedValue([]);
        (QuizEvent.collection.dropIndex as jest.Mock).mockResolvedValue(undefined);
    });

    it('drops legacy non-unique isWeekly_1_weekStart_1 index and syncs quiz model indexes', async () => {
        (QuizEvent.collection.indexes as jest.Mock).mockResolvedValue([
            { name: '_id_', key: { _id: 1 } },
            { name: 'isWeekly_1_weekStart_1', key: { isWeekly: 1, weekStart: 1 } },
        ]);

        await ensureQuizV32Indexes();

        expect(QuizEvent.collection.dropIndex).toHaveBeenCalledWith('isWeekly_1_weekStart_1');
        expect(QuizEvent.syncIndexes).toHaveBeenCalledTimes(1);
        expect(QuizTopic.syncIndexes).toHaveBeenCalledTimes(1);
        expect(QuizQuestion.syncIndexes).toHaveBeenCalledTimes(1);
    });

    it('drops isWeekly_1_weekStart_1 when unique exists without partialFilterExpression', async () => {
        (QuizEvent.collection.indexes as jest.Mock).mockResolvedValue([
            { name: 'isWeekly_1_weekStart_1', unique: true },
        ]);

        await ensureQuizV32Indexes();

        expect(QuizEvent.collection.dropIndex).toHaveBeenCalledWith('isWeekly_1_weekStart_1');
        expect(QuizEvent.syncIndexes).toHaveBeenCalledTimes(1);
    });

    it('does not drop isWeekly_1_weekStart_1 when unique and partialFilterExpression are already set', async () => {
        (QuizEvent.collection.indexes as jest.Mock).mockResolvedValue([
            {
                name: 'isWeekly_1_weekStart_1',
                unique: true,
                partialFilterExpression: { isWeekly: true, weekStart: { $type: 'string' } },
            },
        ]);

        await ensureQuizV32Indexes();

        expect(QuizEvent.collection.dropIndex).not.toHaveBeenCalled();
        expect(QuizEvent.syncIndexes).toHaveBeenCalledTimes(1);
        expect(QuizTopic.syncIndexes).toHaveBeenCalledTimes(1);
        expect(QuizQuestion.syncIndexes).toHaveBeenCalledTimes(1);
    });

    it('handles NamespaceNotFound (code 26) cleanly and logs non-blocking errors without throwing', async () => {
        const nsErr = Object.assign(new Error('ns does not exist'), { code: 26 });
        (QuizEvent.collection.indexes as jest.Mock).mockRejectedValueOnce(nsErr);

        await ensureQuizV32Indexes();
        expect(QuizEvent.syncIndexes).toHaveBeenCalledTimes(1);

        const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        (QuizEvent.collection.indexes as jest.Mock).mockResolvedValueOnce([]);
        (QuizEvent.syncIndexes as jest.Mock).mockRejectedValueOnce(new Error('E11000 duplicate key'));

        await expect(ensureQuizV32Indexes()).resolves.toBeUndefined();
        expect(errSpy).toHaveBeenCalled();
        errSpy.mockRestore();
    });
});
