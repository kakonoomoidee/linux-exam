const request = require('supertest');
const buildApp = require('../../src/app');
const db = require('../../src/db/connection');
const Session = require('../../src/models/Session');
const Question = require('../../src/models/Question');
const containerService = require('../../src/services/containerService');
const examService = require('../../src/services/examService');
const reviewService = require('../../src/services/reviewService');
const timerService = require('../../src/services/timerService');
const { useTestDb } = require('../helpers/db');
const { createSession, createStudent, createParticipant, createQuestion } = require('../helpers/factory');

useTestDb();
const app = buildApp();

const LEVELS = ['easy', 'easy', 'medium', 'medium', 'hard'];
const STUDENTS = 40;
let session;

beforeEach(async () => {
  for (let v = 0; v <= 9; v++) {
    for (const [i, level] of LEVELS.entries()) {
      await createQuestion({ variant_index: v, order_index: i + 1, level, point: 20,
        story_text: `soal ${v}-${i}`, accepted_patterns: [`^cmd${v}x${i}$`] });
    }
  }
  session = await createSession();
});
afterEach(() => timerService.cancel(session.id));

const addStudent = async (n) => {
  const user = await createStudent({ nim: `202201400${String(n).padStart(2, '0')}` });
  return { user, participant: await createParticipant({ session, user, variant_index: n % 10 }) };
};
const setKeys = async () => (await Session.listParticipants(session.id)).map((p) => [...p.question_ids].sort().join());

test('40 students of one session all get a different set, and a second start keeps it', async () => {
  for (let n = 0; n < STUDENTS; n++) await addStudent(n);
  await examService.startSession(session.id);
  const keys = await setKeys();
  expect(new Set(keys).size).toBe(STUDENTS);

  await examService.startSession(session.id);
  expect(await setKeys()).toEqual(keys);
});

test('student page, live grading, results and review all use the assigned set', async () => {
  const { user, participant } = await addStudent(5);
  await examService.startSession(session.id);

  const page = await request(app).get('/api/me/active-participant').set('Authorization', `Bearer ${user.token}`);
  expect(page.status).toBe(200);
  expect(page.body.questions.map((q) => q.order_index)).toEqual([1, 2, 3, 4, 5]);

  for (const q of page.body.questions) {
    const [v, i] = q.story_text.replace('soal ', '').split('-');
    const res = await request(app).post('/api/cmd-log')
      .send({ session_token: participant.session_token, cmd: `cmd${v}x${i}`, exit_code: 0 });
    expect(res.body.matched).toBe(true);
  }

  const detail = await reviewService.participantDetail(participant.id);
  expect(detail.student).toMatchObject({ finalGrade: 100, maxTotal: 100, isRandomSet: true });
  expect(detail.questions.map((q) => q.question.id)).toEqual(page.body.questions.map((q) => q.id));
  expect((await reviewService.sessionOverview(session.id)).summary.perQuestion).toHaveLength(5);
});

test('a question outside the assigned set does not score', async () => {
  const { participant } = await addStudent(5);
  await examService.startSession(session.id);
  const { question_ids: ids } = await Session.getParticipant(participant.id);
  const other = (await Question.listForUcp(1)).find((q) => !ids.includes(q.id));
  const res = await request(app).post('/api/cmd-log')
    .send({ session_token: participant.session_token, cmd: JSON.parse(other.accepted_patterns)[0].slice(1, -1), exit_code: 0 });
  expect(res.body.matched).toBe(false);
});

test('a student added after the start gets a set when they join', async () => {
  await examService.startSession(session.id);
  const { participant } = await addStudent(7);
  await examService.provisionOne(await Session.getParticipant(participant.id), await Session.findById(session.id));
  expect((await Session.getParticipant(participant.id)).question_ids).toHaveLength(5);
});

test('setup scripts of the assigned questions run, and a failing one does not block the student', async () => {
  const run = jest.spyOn(containerService, 'runSetupScript').mockRejectedValue(new Error('boom'));
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  await db.run("UPDATE questions SET setup_script = 'mkdir -p ~/UCP' WHERE level = 'hard'");
  const { participant } = await addStudent(5);
  await examService.startSession(session.id);
  await examService.provisionOne(await Session.getParticipant(participant.id), await Session.findById(session.id));
  expect(run.mock.calls.map(([, script]) => script)).toEqual(['mkdir -p ~/UCP']);
  expect((await Session.getParticipant(participant.id)).container_status).toBe('active');
  run.mockRestore();
  log.mockRestore();
});

test('older sessions without a stored set keep the NIM packet', async () => {
  const { participant } = await addStudent(3);
  await db.run("UPDATE sessions SET status = 'ended' WHERE id = $1", [session.id]);
  const detail = await reviewService.participantDetail(participant.id);
  expect(detail.questions.map((q) => q.question.story_text)).toEqual(LEVELS.map((_, i) => `soal 3-${i}`));
  expect(detail.student.isRandomSet).toBe(false);
});
