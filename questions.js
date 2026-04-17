const router = require('express').Router();
const { body, validationResult } = require('express-validator');
const pool = require('../db/pool');
const { auth, adminOnly } = require('../middleware/auth');

// Helper: get full question with options
async function getQuestion(id) {
  const q = await pool.query(`
    SELECT q.*, s.name AS subject_name
    FROM questions q
    LEFT JOIN subjects s ON s.id = q.subject_id
    WHERE q.id = $1
  `, [id]);
  if (!q.rows[0]) return null;
  const opts = await pool.query(
    'SELECT option_index, option_text, is_correct FROM question_options WHERE question_id=$1 ORDER BY option_index',
    [id]
  );
  return { ...q.rows[0], options: opts.rows };
}

// GET /api/questions — admin sees all, students see limited (no correct answers)
router.get('/', auth, async (req, res) => {
  try {
    const { subject, difficulty, search, page = 1, limit = 50 } = req.query;
    let where = ['1=1'], params = [];
    let idx = 1;

    if (subject) { where.push(`s.name ILIKE $${idx}`); params.push(`%${subject}%`); idx++; }
    if (difficulty) { where.push(`q.difficulty=$${idx}`); params.push(difficulty); idx++; }
    if (search) { where.push(`q.text ILIKE $${idx}`); params.push(`%${search}%`); idx++; }

    const offset = (parseInt(page) - 1) * parseInt(limit);
    const countResult = await pool.query(`SELECT COUNT(*) FROM questions q LEFT JOIN subjects s ON s.id=q.subject_id WHERE ${where.join(' AND ')}`, params);
    const total = parseInt(countResult.rows[0].count);

    params.push(parseInt(limit), offset);
    const result = await pool.query(`
      SELECT q.id, q.text, q.image_url, q.image_data, q.difficulty, q.explanation,
             s.name AS subject, q.created_at
      FROM questions q
      LEFT JOIN subjects s ON s.id = q.subject_id
      WHERE ${where.join(' AND ')}
      ORDER BY q.created_at DESC
      LIMIT $${idx} OFFSET $${idx+1}
    `, params);

    // Attach options
    const ids = result.rows.map(r => r.id);
    let optMap = {};
    if (ids.length) {
      const optsResult = await pool.query(
        `SELECT question_id, option_index, option_text, is_correct FROM question_options WHERE question_id=ANY($1) ORDER BY option_index`,
        [ids]
      );
      optsResult.rows.forEach(o => {
        if (!optMap[o.question_id]) optMap[o.question_id] = [];
        optMap[o.question_id].push(o);
      });
    }

    const questions = result.rows.map(q => ({
      ...q,
      options: (optMap[q.id] || []).map(o => ({
        index: o.option_index,
        text: o.option_text,
        // Only expose correct answer to admins
        ...(req.user.role === 'admin' ? { is_correct: o.is_correct } : {})
      })),
      // Correct index only for admins and practice answers
      correct: req.user.role === 'admin'
        ? (optMap[q.id] || []).findIndex(o => o.is_correct)
        : undefined
    }));

    res.json({ questions, total, page: parseInt(page), pages: Math.ceil(total / parseInt(limit)) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch questions' });
  }
});

// GET /api/questions/subjects
router.get('/subjects', auth, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM subjects ORDER BY name');
    res.json({ subjects: result.rows });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch subjects' });
  }
});

// GET /api/questions/:id
router.get('/:id', auth, async (req, res) => {
  try {
    const q = await getQuestion(req.params.id);
    if (!q) return res.status(404).json({ error: 'Question not found' });
    res.json({ question: q });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch question' });
  }
});

// POST /api/questions (admin)
router.post('/', auth, adminOnly, [
  body('text').trim().isLength({ min: 5 }).withMessage('Question text too short'),
  body('subject').trim().notEmpty().withMessage('Subject required'),
  body('options').isArray({ min: 2 }).withMessage('At least 2 options required'),
  body('correct').isInt({ min: 0 }).withMessage('Correct answer index required'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });

  const { text, subject, difficulty = 'medium', options, correct, explanation, image_data } = req.body;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Get or create subject
    let subResult = await client.query('SELECT id FROM subjects WHERE name ILIKE $1', [subject]);
    let subjectId;
    if (subResult.rows.length) {
      subjectId = subResult.rows[0].id;
    } else {
      const newSub = await client.query('INSERT INTO subjects (name) VALUES ($1) RETURNING id', [subject]);
      subjectId = newSub.rows[0].id;
    }

    const qResult = await client.query(
      `INSERT INTO questions (text, subject_id, difficulty, explanation, image_data, created_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [text, subjectId, difficulty, explanation || null, image_data || null, req.user.id]
    );
    const questionId = qResult.rows[0].id;

    for (let i = 0; i < options.length; i++) {
      await client.query(
        'INSERT INTO question_options (question_id, option_index, option_text, is_correct) VALUES ($1,$2,$3,$4)',
        [questionId, i, options[i], i === parseInt(correct)]
      );
    }

    await client.query('COMMIT');
    const full = await getQuestion(questionId);
    res.status(201).json({ question: full });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Failed to create question' });
  } finally {
    client.release();
  }
});

// PUT /api/questions/:id (admin)
router.put('/:id', auth, adminOnly, async (req, res) => {
  const { text, subject, difficulty, options, correct, explanation, image_data } = req.body;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    let subjectId = null;
    if (subject) {
      let subResult = await client.query('SELECT id FROM subjects WHERE name ILIKE $1', [subject]);
      if (subResult.rows.length) {
        subjectId = subResult.rows[0].id;
      } else {
        const newSub = await client.query('INSERT INTO subjects (name) VALUES ($1) RETURNING id', [subject]);
        subjectId = newSub.rows[0].id;
      }
    }

    await client.query(
      `UPDATE questions SET text=$1, subject_id=COALESCE($2, subject_id), difficulty=COALESCE($3, difficulty),
       explanation=$4, image_data=COALESCE($5, image_data) WHERE id=$6`,
      [text, subjectId, difficulty, explanation, image_data || null, req.params.id]
    );

    if (options && options.length >= 2) {
      await client.query('DELETE FROM question_options WHERE question_id=$1', [req.params.id]);
      for (let i = 0; i < options.length; i++) {
        await client.query(
          'INSERT INTO question_options (question_id, option_index, option_text, is_correct) VALUES ($1,$2,$3,$4)',
          [req.params.id, i, options[i], i === parseInt(correct)]
        );
      }
    }

    await client.query('COMMIT');
    const full = await getQuestion(req.params.id);
    res.json({ question: full });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Failed to update question' });
  } finally {
    client.release();
  }
});

// DELETE /api/questions/:id (admin)
router.delete('/:id', auth, adminOnly, async (req, res) => {
  try {
    const result = await pool.query('DELETE FROM questions WHERE id=$1 RETURNING id', [req.params.id]);
    if (!result.rows.length) return res.status(404).json({ error: 'Not found' });
    res.json({ message: 'Question deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete' });
  }
});

// POST /api/questions/import (admin - bulk import)
router.post('/import/bulk', auth, adminOnly, async (req, res) => {
  const { questions } = req.body;
  if (!Array.isArray(questions) || !questions.length) {
    return res.status(400).json({ error: 'No questions provided' });
  }
  const client = await pool.connect();
  let imported = 0;
  try {
    await client.query('BEGIN');
    for (const q of questions) {
      if (!q.text || !q.options || q.correct === undefined) continue;
      let subResult = await client.query('SELECT id FROM subjects WHERE name ILIKE $1', [q.subject || 'General']);
      let subjectId;
      if (subResult.rows.length) {
        subjectId = subResult.rows[0].id;
      } else {
        const newSub = await client.query('INSERT INTO subjects (name) VALUES ($1) RETURNING id', [q.subject || 'General']);
        subjectId = newSub.rows[0].id;
      }
      const qResult = await client.query(
        'INSERT INTO questions (text, subject_id, difficulty, explanation, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id',
        [q.text, subjectId, q.difficulty || 'medium', q.explanation || null, req.user.id]
      );
      const qId = qResult.rows[0].id;
      for (let i = 0; i < q.options.length; i++) {
        await client.query(
          'INSERT INTO question_options (question_id, option_index, option_text, is_correct) VALUES ($1,$2,$3,$4)',
          [qId, i, q.options[i], i === parseInt(q.correct)]
        );
      }
      imported++;
    }
    await client.query('COMMIT');
    res.json({ imported, message: `${imported} questions imported` });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Import failed' });
  } finally {
    client.release();
  }
});

module.exports = router;
