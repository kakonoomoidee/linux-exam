/**
 * Random question set per participant. A set has the same shape as the student's
 * NIM packet (same number of questions per level + point), but each slot is drawn
 * from the whole UCP bank, so every student is graded over the same maximum.
 * The set is stored once in session_participants.question_ids; NULL (sessions from
 * before this feature) means the fixed NIM packet.
 */
const { randomInt } = require('node:crypto');
const Question = require('../models/Question');
const Session = require('../models/Session');

const MAX_UNIQUE_ATTEMPTS = 50; // a tiny bank may not have enough distinct sets

function shuffle(items) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const slotOf = (q) => `${q.level}|${q.point}`;
const setKey = (ids) => [...ids].sort((a, b) => a - b).join(',');

/** The bank repeats some questions across packets; one student must not get the same task twice. */
function isSameTask(a, b) {
  const hasPatterns = a.accepted_patterns && a.accepted_patterns !== '[]';
  return a.story_text === b.story_text || (hasPatterns && a.accepted_patterns === b.accepted_patterns);
}

/** Question ids, in display order, for one student. */
function pickQuestionIds(bank, variantIndex) {
  const packet = bank.filter((q) => q.variant_index === variantIndex);
  const openSlots = packet.map(slotOf);
  const picked = [];
  // Drop repeats first, else a question stored twice is drawn twice as often.
  const distinct = shuffle(bank).filter((q, i, all) => !all.slice(0, i).some((other) => isSameTask(q, other)));
  for (const q of distinct) {
    const slot = openSlots.indexOf(slotOf(q));
    if (slot === -1) continue;
    openSlots.splice(slot, 1);
    picked.push(q);
  }
  return shuffle(openSlots.length ? packet : picked).map((q) => q.id);
}

/** Gives every participant without a set a random one, distinct within the session. Idempotent. */
async function assignForSession(session) {
  const [participants, bank] = await Promise.all([
    Session.listParticipants(session.id),
    Question.listForUcp(session.ucp),
  ]);
  const used = new Set(participants.filter((p) => p.question_ids).map((p) => setKey(p.question_ids)));
  for (const p of participants.filter((row) => !row.question_ids)) {
    let ids = pickQuestionIds(bank, p.variant_index);
    if (!ids.length) continue; // no packet in this bank: keep the old fallback
    for (let i = 0; i < MAX_UNIQUE_ATTEMPTS && used.has(setKey(ids)); i++) ids = pickQuestionIds(bank, p.variant_index);
    used.add(setKey(ids));
    await Session.setQuestionIds(p.id, ids);
  }
}

module.exports = { pickQuestionIds, assignForSession };
