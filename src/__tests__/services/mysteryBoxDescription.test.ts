import { Types } from 'mongoose';
import { getUserInventoryItems } from '../../services/inventoryItemService';
import { getUserMysteryBoxes } from '../../services/warehouseService';
import { UserInventory } from '../../models';

jest.mock('../../models', () => ({
    UserInventory: {
        findOne: jest.fn(),
    },
    SpecialItem: {},
    SpecialItemConfig: {},
    Voucher: {},
    User: {},
    MysteryBox: {},
}));

jest.mock('../../services/seasonPassHooks', () => ({}));

interface MockPopulateQuery<T> {
    populate: jest.Mock<MockPopulateQuery<T>, unknown[]>;
    then: <TResult1 = T, TResult2 = never>(
        onfulfilled?: ((value: T) => TResult1 | PromiseLike<TResult1>) | null,
        onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) => Promise<TResult1 | TResult2>;
}

function makePopulateQuery<T>(value: T): MockPopulateQuery<T> {
    const query = {} as MockPopulateQuery<T>;
    query.populate = jest.fn().mockReturnValue(query);
    query.then = (onfulfilled, onrejected) => Promise.resolve(value).then(onfulfilled, onrejected);
    return query;
}

describe('MysteryBox description mapping in inventory & warehouse services', () => {
    const userId = new Types.ObjectId().toString();
    const boxId = new Types.ObjectId();

    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('should include MysteryBox.description in getUserInventoryItems response', async () => {
        const expectedDescription = 'Mở ra để nhận mảnh ghép hiếm hoặc Xu thưởng ngẫu nhiên!';
        const lastUpdated = new Date('2026-01-15T10:00:00.000Z');

        (UserInventory.findOne as jest.Mock).mockReturnValue(
            makePopulateQuery({
                user: userId,
                items: [
                    {
                        itemType: 'mystery_box',
                        mysteryBox: {
                            _id: boxId,
                            name: 'Rương Báu Sử Thi',
                            description: expectedDescription,
                            rarity: 'epic',
                            imageUrl: 'https://cdn.example.com/epic-box.png',
                        },
                        quantity: 2,
                        lastUpdated,
                    },
                ],
            })
        );

        const items = await getUserInventoryItems(userId);

        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({
            id: boxId.toString(),
            boxId: boxId.toString(),
            itemType: 'mystery_box',
            displayName: 'Rương Báu Sử Thi',
            description: expectedDescription,
            rarity: 'epic',
            quantity: 2,
            imageUrl: 'https://cdn.example.com/epic-box.png',
        });
    });

    it('should include MysteryBox.description in getUserMysteryBoxes response', async () => {
        const expectedDescription = 'Chứa vật phẩm độc quyền tuần lễ Gacha.';

        (UserInventory.findOne as jest.Mock).mockReturnValue(
            makePopulateQuery({
                user: new Types.ObjectId(userId),
                items: [
                    {
                        itemType: 'mystery_box',
                        mysteryBox: {
                            _id: boxId,
                            name: 'Rương Thần Thoại',
                            description: expectedDescription,
                            rarity: 'legendary',
                            imageUrl: 'https://cdn.example.com/legend-box.png',
                        },
                        quantity: 3,
                    },
                ],
            })
        );

        const boxes = await getUserMysteryBoxes(userId);

        expect(boxes).toHaveLength(1);
        expect(boxes[0]).toMatchObject({
            boxId: boxId.toString(),
            name: 'Rương Thần Thoại',
            description: expectedDescription,
            rarity: 'legend',
            quantity: 3,
            iconUrl: 'https://cdn.example.com/legend-box.png',
        });
    });
});
