const router = require('express').Router();
const pool = require('../db/pool');
const { auth } = require('../middleware/auth');
const { sendExamResult } = require('../utils/email');

// IMPORTANT: /wrong-answers/summary MUST come before /:id
router.get('/wrong-answers/summary', auth, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT q.id, q.text, q.image_data, q.explanation,
             s.name AS subject, q.difficulty,
             COUNT(aa.id)::int AS wrong_count
      FROM attempt_answers aa
      JOIN attempts a ON a.id = aa.attempt_id
      JOIN questions q ON q.id = aa.question_id
      LEFT JOIN subjects s ON s.id = q.subject_id
      WHERE a.user_id = $1 AND aa.is_correct = false
      GROUP BY q.id, q.text, q.image_data, q.explanation, s.name, q.difficulty
      ORDER BY wrong_count DESC
    `, [req.user.id]);

    const questionIds = result.rows.map(r => r.id);
    let optMap = {};
    if (questionIds.length) {
      const optsResult = await pool.query(
        `SELECT question_id, option_index, option_text, is_correct
         FROM question_options WHERE question_id=ANY($1) ORDER BY option_index`,
        [questionIds]
      );
      optsResult.rows.forEach(o => {
        if (!optMap[o.question_id]) optMap[o.question_id] = [];
        optMap[o.question_id].push(o);
      });
    }

    const questions = result.rows.map(q => ({
      ...q,
      options: optMap[q.id] || [],
      correct: (optMap[q.id] || []).findIndex(o => o.is_correct),
    }));

    res.json({ questions });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch wrong answers' });
  }
});

// POST /api/attempts
router.post('/', auth, async (req, res) => {
  const { exam_id, answers, started_at, time_spent_seconds } = req.body;
  if (!exam_id || !answers) return res.status(400).json({ error: 'exam_id and answers required' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const examResult = await client.query('SELECT * FROM exams WHERE id=$1 AND is_active=true', [exam_id]);
    const exam = examResult.rows[0];
    if (!exam) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Exam not found' }); }

    const attCount = await client.query(
      'SELECT COUNT(*) FROM attempts WHERE user_id=$1 AND exam_id=$2',
      [req.user.id, exam_id]
    );
    if (exam.max_attempts > 0 && parseInt(attCount.rows[0].count) >= exam.max_attempts) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Maximum attempts reached' });
    }

    const qResult = await client.query(`
      SELECT q.id, qo.option_index, qo.is_correct
      FROM exam_questions eq
      JOIN questions q ON q.id = eq.question_id
      JOIN question_options qo ON qo.question_id = q.id
      WHERE eq.exam_id = $1
    `, [exam_id]);

    const correctMap = {};
    qResult.rows.forEach(r => { if (r.is_correct) correctMap[r.id] = r.option_index; });
    const questionIds = [...new Set(qResult.rows.map(r => r.id))];

    let correct = 0;
    const attemptResult = await client.query(
      `INSERT INTO attempts (user_id, exam_id, total_questions, started_at, time_spent_seconds)
       VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [req.user.id, exam_id, questionIds.length, started_at || new Date().toISOString(), time_spent_seconds || 0]
    );
    const attemptId = attemptResult.rows[0].id;

    for (const qId of questionIds) {
      const selected = answers[qId] !== undefined ? parseInt(answers[qId]) : null;
      const isCorrect = selected !== null && selected === correctMap[qId];
      if (isCorrect) correct++;
      await client.query(
        'INSERT INTO attempt_answers (attempt_id, question_id, selected_option, is_correct) VALUES ($1,$2,$3,$4)',
        [attemptId, qId, selected, isCorrect]
      );
    }

    const score = questionIds.length ? Math.round((correct / questionIds.length) * 100) : 0;
    const passed = score >= exam.passing_score;

    await client.query(
      'UPDATE attempts SET score=$1, correct_count=$2, passed=$3, submitted_at=NOW() WHERE id=$4',
      [score, correct, passed, attemptId]
    );
    await client.query('COMMIT');

    // Try to send email
    try {
      const emailRow = await pool.query("SELECT value FROM settings WHERE key='email_notify'");
      if (emailRow.rows[0]?.value === 'true') {
        const rows = await pool.query("SELECT key,value FROM settings");
        const s = {}; rows.rows.forEach(r => s[r.key] = r.value);
        sendExamResult({
          to: req.user.email, name: req.user.name,
          examTitle: exam.title, score, passed,
          correct, total: questionIds.length,
          date: new Date().toISOString(),
          platformName: s.platform_name || 'ExamPro'
        });
      }
    } catch (_) {}

    const reviewData = questionIds.map(qId => ({
      question_id: qId,
      selected: answers[qId] !== undefined ? parseInt(answers[qId]) : undefined,
      correct: correctMap[qId],
      is_correct: answers[qId] !== undefined && parseInt(answers[qId]) === correctMap[qId],
    }));

    res.status(201).json({
      attempt: { id: attemptId, score, passed, correct, total: questionIds.length, time_spent_seconds: time_spent_seconds || 0 },
      review: exam.show_results ? reviewData : null,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Failed to submit exam' });
  } finally {
    client.release();
  }
});

// GET /api/attempts
router.get('/', auth, async (req, res) => {
  try {
    const userId = req.user.role === 'admin' && req.query.user_id ? req.query.user_id : req.user.id;
    const result = await pool.query(`
      SELECT a.id, a.score, a.total_questions, a.correct_count, a.passed,
             a.time_spent_seconds, a.submitted_at, a.started_at,
             e.title AS exam_title, e.type AS exam_type, e.passing_score,
             u.name AS user_name
      FROM attempts a
      JOIN exams e ON e.id = a.exam_id
      JOIN users u ON u.id = a.user_id
      WHERE a.user_id = $1
      ORDER BY a.submitted_at DESC
    `, [userId]);
    res.json({ attempts: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch attempts' });
  }
});

// GET /api/attempts/:id
router.get('/:id', auth, async (req, res) => {
  try {
    const attemptResult = await pool.query(`
      SELECT a.*, e.title AS exam_title, e.type AS exam_type, e.passing_score, e.show_results
      FROM attempts a
      JOIN exams e ON e.id = a.exam_id
      WHERE a.id=$1 AND (a.user_id=$2 OR $3='admin')
    `, [req.params.id, req.user.id, req.user.role]);

    if (!attemptResult.rows[0]) return res.status(404).json({ error: 'Attempt not found' });
    const attempt = attemptResult.rows[0];

    const answersResult = await pool.query(`
      SELECT aa.question_id, aa.selected_option, aa.is_correct,
             q.text AS question_text, q.image_data, q.explanation,
             s.name AS subject, q.difficulty
      FROM attempt_answers aa
      JOIN questions q ON q.id = aa.question_id
      LEFT JOIN subjects s ON s.id = q.subject_id
      WHERE aa.attempt_id=$1
    `, [req.params.id]);

    const questionIds = answersResult.rows.map(r => r.question_id);
    let optMap = {};
    if (questionIds.length) {
      const optsResult = await pool.query(
        `SELECT question_id, option_index, option_text, is_correct
         FROM question_options WHERE question_id=ANY($1) ORDER BY option_index`,
        [questionIds]
      );
      optsResult.rows.forEach(o => {
        if (!optMap[o.question_id]) optMap[o.question_id] = [];
        optMap[o.question_id].push(o);
      });
    }

    const answers = answersResult.rows.map(a => ({
      ...a,
      options: optMap[a.question_id] || [],
      correct_option: (optMap[a.question_id] || []).findIndex(o => o.is_correct),
    }));

    res.json({ attempt, answers });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch attempt' });
  }
});

module.exports = router;
