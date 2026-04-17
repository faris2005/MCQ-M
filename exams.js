const router = require('express').Router();
const { body, validationResult } = require('express-validator');
const pool   = require('../db/pool');
const { auth, adminOnly } = require('../middleware/auth');

// Helper: get full exam with questions and options
async function buildExam(examId, sendCorrect = false) {
  const examRes = await pool.query(`
    SELECT e.*, s.name AS subject_name,
           u.name AS creator_name,
           COUNT(eq.question_id) AS question_count
    FROM exams e
    LEFT JOIN subjects s ON s.id = e.subject_id
    LEFT JOIN users    u ON u.id = e.created_by
    LEFT JOIN exam_questions eq ON eq.exam_id = e.id
    WHERE e.id = $1
    GROUP BY e.id, s.name, u.name
  `, [examId]);
  if (!examRes.rows[0]) return null;
  const exam = examRes.rows[0];

  const qRes = await pool.query(`
    SELECT q.id, q.text, q.image_data, q.difficulty, q.explanation,
           s.name AS subject, eq.order_index
    FROM exam_questions eq
    JOIN questions q ON q.id = eq.question_id
    LEFT JOIN subjects s ON s.id = q.subject_id
    WHERE eq.exam_id = $1
    ORDER BY eq.order_index
  `, [examId]);

  const qIds = qRes.rows.map(r => r.id);
  let optMap = {};
  if (qIds.length) {
    const optsRes = await pool.query(
      `SELECT question_id, option_index, option_text, is_correct
       FROM question_options WHERE question_id = ANY($1) ORDER BY option_index`,
      [qIds]
    );
    optsRes.rows.forEach(o => {
      if (!optMap[o.question_id]) optMap[o.question_id] = [];
      optMap[o.question_id].push(o);
    });
  }

  exam.questions = qRes.rows.map(q => ({
    ...q,
    options: (optMap[q.id] || []).map(o => ({
      index:      o.option_index,
      text:       o.option_text,
      ...(sendCorrect ? { is_correct: o.is_correct } : {}),
    })),
    ...(sendCorrect ? { correct: (optMap[q.id] || []).findIndex(o => o.is_correct) } : {}),
  }));

  return exam;
}

// Helper: get or create subject
async function getOrCreateSubject(client, name) {
  if (!name?.trim()) return null;
  const existing = await client.query(`SELECT id FROM subjects WHERE name ILIKE $1`, [name.trim()]);
  if (existing.rows.length) return existing.rows[0].id;
  const created = await client.query(`INSERT INTO subjects (name) VALUES ($1) RETURNING id`, [name.trim()]);
  return created.rows[0].id;
}

// ── GET /api/exams  (list) ─────────────────────────────────────────────────
router.get('/', auth, async (req, res) => {
  try {
    const { type, subject, search } = req.query;
    const where  = ['e.is_active = true'];
    const params = [];
    let   idx    = 1;

    if (type)    { where.push(`e.type = $${idx++}`);               params.push(type); }
    if (subject) { where.push(`s.name ILIKE $${idx++}`);           params.push(`%${subject}%`); }
    if (search)  { where.push(`e.title ILIKE $${idx++}`);          params.push(`%${search}%`); }

    const result = await pool.query(`
      SELECT e.id, e.title, e.description, e.type,
             e.passing_score, e.duration_minutes, e.max_attempts,
             e.shuffle_questions, e.show_results, e.created_at,
             s.name AS subject,
             COUNT(DISTINCT eq.question_id) AS question_count
      FROM exams e
      LEFT JOIN subjects       s  ON s.id  = e.subject_id
      LEFT JOIN exam_questions eq ON eq.exam_id = e.id
      WHERE ${where.join(' AND ')}
      GROUP BY e.id, s.name
      ORDER BY e.created_at DESC
    `, params);

    // Per-exam attempt stats for current user
    const examIds = result.rows.map(r => r.id);
    let attemptMap = {};
    if (examIds.length) {
      const attRes = await pool.query(`
        SELECT exam_id, COUNT(*) AS cnt, MAX(score) AS best_score
        FROM attempts
        WHERE user_id = $1 AND exam_id = ANY($2)
        GROUP BY exam_id
      `, [req.user.id, examIds]);
      attRes.rows.forEach(r => {
        attemptMap[r.exam_id] = { count: parseInt(r.cnt), best: r.best_score };
      });
    }

    res.json({
      exams: result.rows.map(e => ({
        ...e,
        my_attempts: attemptMap[e.id]?.count || 0,
        my_best:     attemptMap[e.id]?.best  ?? null,
      })),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch exams' });
  }
});

// ── GET /api/exams/:id  (student view — correct answers only for practice) ─
router.get('/:id', auth, async (req, res) => {
  try {
    // Check attempt limit first (lightweight)
    const examMeta = await pool.query(
      `SELECT max_attempts, type FROM exams WHERE id=$1 AND is_active=true`, [req.params.id]
    );
    if (!examMeta.rows[0]) return res.status(404).json({ error: 'Exam not found' });
    const { max_attempts, type } = examMeta.rows[0];

    const attCnt = await pool.query(
      `SELECT COUNT(*) FROM attempts WHERE user_id=$1 AND exam_id=$2`,
      [req.user.id, req.params.id]
    );
    if (max_attempts > 0 && parseInt(attCnt.rows[0].count) >= max_attempts) {
      return res.status(403).json({ error: 'Maximum attempts reached for this exam' });
    }

    // Practice mode gets correct answers so client can give instant feedback
    const sendCorrect = (type === 'practice');
    const exam = await buildExam(req.params.id, sendCorrect);
    if (!exam) return res.status(404).json({ error: 'Exam not found' });

    if (exam.shuffle_questions) {
      exam.questions = exam.questions.sort(() => Math.random() - 0.5);
    }

    res.json({ exam, attempt_count: parseInt(attCnt.rows[0].count) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load exam' });
  }
});

// ── GET /api/exams/:id/admin  (admin — always includes correct answers) ────
router.get('/:id/admin', auth, adminOnly, async (req, res) => {
  try {
    const exam = await buildExam(req.params.id, true);
    if (!exam) return res.status(404).json({ error: 'Exam not found' });
    res.json({ exam });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load exam' });
  }
});

// ── POST /api/exams  (admin — create) ─────────────────────────────────────
router.post('/', auth, adminOnly, [
  body('title').trim().notEmpty().withMessage('Title required'),
  body('question_ids').isArray({ min: 1 }).withMessage('Select at least one question'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });

  const {
    title, description = '', type = 'exam', subject,
    passing_score = 60, duration_minutes = 0, max_attempts = 0,
    question_ids, shuffle_questions = true, show_results = true,
  } = req.body;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const subjectId = await getOrCreateSubject(client, subject);

    const examRes = await client.query(
      `INSERT INTO exams
         (title, description, type, subject_id, passing_score, duration_minutes,
          max_attempts, shuffle_questions, show_results, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [title, description, type, subjectId, passing_score, duration_minutes,
       max_attempts, shuffle_questions, show_results, req.user.id]
    );
    const examId = examRes.rows[0].id;

    for (let i = 0; i < question_ids.length; i++) {
      await client.query(
        `INSERT INTO exam_questions (exam_id, question_id, order_index) VALUES ($1,$2,$3)`,
        [examId, question_ids[i], i]
      );
    }

    await client.query('COMMIT');
    res.status(201).json({ exam: { id: examId, title } });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Failed to create exam' });
  } finally {
    client.release();
  }
});

// ── PUT /api/exams/:id  (admin — update) ──────────────────────────────────
router.put('/:id', auth, adminOnly, async (req, res) => {
  const {
    title, description, type, subject,
    passing_score, duration_minutes, max_attempts,
    question_ids, shuffle_questions, show_results, is_active,
  } = req.body;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const subjectId = subject ? await getOrCreateSubject(client, subject) : null;

    await client.query(`
      UPDATE exams SET
        title             = COALESCE($1,  title),
        description       = COALESCE($2,  description),
        type              = COALESCE($3,  type),
        subject_id        = COALESCE($4,  subject_id),
        passing_score     = COALESCE($5,  passing_score),
        duration_minutes  = COALESCE($6,  duration_minutes),
        max_attempts      = COALESCE($7,  max_attempts),
        shuffle_questions = COALESCE($8,  shuffle_questions),
        show_results      = COALESCE($9,  show_results),
        is_active         = COALESCE($10, is_active),
        updated_at        = NOW()
      WHERE id = $11
    `, [title, description, type, subjectId, passing_score, duration_minutes,
        max_attempts, shuffle_questions, show_results, is_active, req.params.id]);

    if (Array.isArray(question_ids) && question_ids.length) {
      await client.query(`DELETE FROM exam_questions WHERE exam_id=$1`, [req.params.id]);
      for (let i = 0; i < question_ids.length; i++) {
        await client.query(
          `INSERT INTO exam_questions (exam_id, question_id, order_index) VALUES ($1,$2,$3)`,
          [req.params.id, question_ids[i], i]
        );
      }
    }

    await client.query('COMMIT');
    res.json({ message: 'Exam updated' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Failed to update exam' });
  } finally {
    client.release();
  }
});

// ── DELETE /api/exams/:id  (admin) ────────────────────────────────────────
router.delete('/:id', auth, adminOnly, async (req, res) => {
  try {
    await pool.query(`DELETE FROM exams WHERE id=$1`, [req.params.id]);
    res.json({ message: 'Exam deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete exam' });
  }
});

module.exports = router;
