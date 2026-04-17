const router = require('express').Router();
const pool   = require('../db/pool');
const { auth, adminOnly } = require('../middleware/auth');

// ─────────────────────────────────────────────────────────────────────────────
// IMPORTANT: Static named routes (/stats, /settings) MUST be declared
// BEFORE wildcard routes (/:id) or Express will match the name as an ID.
// ─────────────────────────────────────────────────────────────────────────────

// GET /api/users/stats  (admin)
router.get('/stats', auth, adminOnly, async (req, res) => {
  try {
    const [users, questions, exams, attempts, passRate] = await Promise.all([
      pool.query(`SELECT COUNT(*) FROM users WHERE role='student'`),
      pool.query(`SELECT COUNT(*) FROM questions`),
      pool.query(`SELECT COUNT(*) FROM exams WHERE is_active=true`),
      pool.query(`SELECT COUNT(*) FROM attempts`),
      pool.query(`SELECT ROUND(AVG(CASE WHEN passed THEN 100 ELSE 0 END)) AS rate FROM attempts`),
    ]);
    res.json({
      total_students:  parseInt(users.rows[0].count),
      total_questions: parseInt(questions.rows[0].count),
      total_exams:     parseInt(exams.rows[0].count),
      total_attempts:  parseInt(attempts.rows[0].count),
      pass_rate:       parseInt(passRate.rows[0].rate) || 0,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch stats' });
  }
});

// GET /api/users/settings  (admin)
router.get('/settings', auth, adminOnly, async (req, res) => {
  try {
    const result = await pool.query('SELECT key, value FROM settings ORDER BY key');
    const settings = {};
    result.rows.forEach(r => { settings[r.key] = r.value; });
    res.json({ settings });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch settings' });
  }
});

// PUT /api/users/settings  (admin)
router.put('/settings', auth, adminOnly, async (req, res) => {
  const { settings } = req.body;
  if (!settings || typeof settings !== 'object') {
    return res.status(400).json({ error: 'settings object required' });
  }
  try {
    for (const [key, value] of Object.entries(settings)) {
      await pool.query(
        `INSERT INTO settings (key, value, updated_at) VALUES ($1,$2,NOW())
         ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=NOW()`,
        [key, String(value)]
      );
    }
    res.json({ message: 'Settings saved' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to save settings' });
  }
});

// GET /api/users  (admin — list all users)
router.get('/', auth, adminOnly, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT u.id, u.name, u.email, u.role, u.is_active, u.last_login, u.created_at,
             COUNT(a.id) AS attempt_count
      FROM users u
      LEFT JOIN attempts a ON a.user_id = u.id
      GROUP BY u.id
      ORDER BY u.created_at DESC
    `);
    res.json({ users: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// PUT /api/users/:id/role  (admin)
router.put('/:id/role', auth, adminOnly, async (req, res) => {
  const { role } = req.body;
  if (!['admin', 'student'].includes(role)) {
    return res.status(400).json({ error: 'Invalid role' });
  }
  try {
    const result = await pool.query(
      'UPDATE users SET role=$1 WHERE id=$2 RETURNING id',
      [role, req.params.id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'User not found' });
    res.json({ message: 'Role updated' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update role' });
  }
});

// PUT /api/users/:id/status  (admin — activate / deactivate)
router.put('/:id/status', auth, adminOnly, async (req, res) => {
  const { is_active } = req.body;
  try {
    await pool.query('UPDATE users SET is_active=$1 WHERE id=$2', [is_active, req.params.id]);
    res.json({ message: 'Status updated' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update status' });
  }
});

// DELETE /api/users/:id  (admin)
router.delete('/:id', auth, adminOnly, async (req, res) => {
  if (req.params.id === req.user.id) {
    return res.status(400).json({ error: 'Cannot delete your own account' });
  }
  try {
    await pool.query('DELETE FROM users WHERE id=$1', [req.params.id]);
    res.json({ message: 'User deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

module.exports = router;
