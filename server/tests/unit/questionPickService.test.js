const { pickQuestionIds } = require('../../src/services/questionPickService');

const LEVELS = ['easy', 'easy', 'medium', 'medium', 'hard'];
let nextId;
const question = (variant_index, level, over = {}) => {
  const id = nextId++;
  return { id, variant_index, level, point: 20, story_text: `soal ${id}`, accepted_patterns: `["^cmd${id}$"]`, ...over };
};
const fullBank = () => Array.from({ length: 10 }, (_, v) => LEVELS.map((level) => question(v, level))).flat();
const levelsOf = (bank, ids) => ids.map((id) => bank.find((q) => q.id === id).level).sort();

beforeEach(() => {
  nextId = 1;
});

test('keeps the level mix of the NIM packet and draws from other packets too', () => {
  const bank = fullBank();
  const variantsSeen = new Set();
  for (let i = 0; i < 100; i++) {
    const ids = pickQuestionIds(bank, 5);
    expect(new Set(ids).size).toBe(LEVELS.length);
    expect(levelsOf(bank, ids)).toEqual([...LEVELS].sort());
    ids.forEach((id) => variantsSeen.add(bank.find((q) => q.id === id).variant_index));
  }
  expect(variantsSeen.size).toBe(10);
});

test('never gives one student the same task twice, by text or by answer key', () => {
  const bank = [
    question(0, 'easy', { story_text: 'sama' }),
    question(0, 'easy'),
    question(1, 'easy', { story_text: 'sama' }),
    question(1, 'easy', { accepted_patterns: '["^cmd2$"]' }),
  ];
  for (let i = 0; i < 50; i++) {
    const picked = pickQuestionIds(bank, 0).map((id) => bank.find((q) => q.id === id));
    expect(new Set(picked.map((q) => q.story_text)).size).toBe(2);
    expect(new Set(picked.map((q) => q.accepted_patterns)).size).toBe(2);
  }
});

test('state_check questions with an empty pattern list are not treated as the same task', () => {
  const bank = [question(0, 'easy', { accepted_patterns: '[]' }), question(0, 'easy', { accepted_patterns: '[]' })];
  expect(pickQuestionIds(bank, 0)).toHaveLength(2);
});

test('an empty packet gives an empty set', () => {
  expect(pickQuestionIds([question(5, 'easy')], 3)).toEqual([]);
});
