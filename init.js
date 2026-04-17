const pool = require('./pool');
const bcrypt = require('bcryptjs');

const SCHEMA = `
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(100) NOT NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(20) DEFAULT 'student' CHECK (role IN ('admin', 'student')),
  is_active BOOLEAN DEFAULT true,
  last_login TIMESTAMP,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS subjects (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) UNIQUE NOT NULL,
  description TEXT,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS questions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  text TEXT NOT NULL,
  image_data TEXT,
  subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
  difficulty VARCHAR(10) DEFAULT 'medium' CHECK (difficulty IN ('easy', 'medium', 'hard')),
  explanation TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS question_options (
  id SERIAL PRIMARY KEY,
  question_id UUID REFERENCES questions(id) ON DELETE CASCADE,
  option_index INTEGER NOT NULL,
  option_text TEXT NOT NULL,
  is_correct BOOLEAN DEFAULT false
);

CREATE TABLE IF NOT EXISTS exams (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  title VARCHAR(255) NOT NULL,
  description TEXT,
  type VARCHAR(20) DEFAULT 'exam' CHECK (type IN ('exam', 'quiz', 'practice')),
  subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
  passing_score INTEGER DEFAULT 60,
  duration_minutes INTEGER DEFAULT 0,
  max_attempts INTEGER DEFAULT 0,
  shuffle_questions BOOLEAN DEFAULT true,
  show_results BOOLEAN DEFAULT true,
  is_active BOOLEAN DEFAULT true,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS exam_questions (
  exam_id UUID REFERENCES exams(id) ON DELETE CASCADE,
  question_id UUID REFERENCES questions(id) ON DELETE CASCADE,
  order_index INTEGER DEFAULT 0,
  PRIMARY KEY (exam_id, question_id)
);

CREATE TABLE IF NOT EXISTS attempts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  exam_id UUID REFERENCES exams(id) ON DELETE CASCADE,
  score INTEGER,
  total_questions INTEGER,
  correct_count INTEGER,
  passed BOOLEAN,
  time_spent_seconds INTEGER DEFAULT 0,
  submitted_at TIMESTAMP DEFAULT NOW(),
  started_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS attempt_answers (
  id SERIAL PRIMARY KEY,
  attempt_id UUID REFERENCES attempts(id) ON DELETE CASCADE,
  question_id UUID REFERENCES questions(id) ON DELETE CASCADE,
  selected_option INTEGER,
  is_correct BOOLEAN DEFAULT false,
  is_flagged BOOLEAN DEFAULT false
);

CREATE TABLE IF NOT EXISTS settings (
  key VARCHAR(100) PRIMARY KEY,
  value TEXT,
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_questions_subject ON questions(subject_id);
CREATE INDEX IF NOT EXISTS idx_attempts_user ON attempts(user_id);
CREATE INDEX IF NOT EXISTS idx_attempts_exam ON attempts(exam_id);
CREATE INDEX IF NOT EXISTS idx_attempt_answers_attempt ON attempt_answers(attempt_id);
CREATE INDEX IF NOT EXISTS idx_exam_questions_exam ON exam_questions(exam_id);

INSERT INTO settings (key, value) VALUES
  ('platform_name', 'ExamPro'),
  ('email_notify', 'false'),
  ('admin_email', ''),
  ('allow_registration', 'true')
ON CONFLICT (key) DO NOTHING;
`;

async function seedDemoData(client) {
  // Check if already seeded
  const check = await client.query("SELECT COUNT(*) FROM users");
  if (parseInt(check.rows[0].count) > 0) return;

  console.log('🌱 Seeding demo data...');

  // Subjects
  await client.query(`
    INSERT INTO subjects (name) VALUES
      ('Mathematics'), ('Physics'), ('Chemistry'),
      ('Computer Science'), ('History'), ('Biology'), ('General Knowledge')
    ON CONFLICT (name) DO NOTHING
  `);

  // Admin + student (password: "password")
  const hash = await bcrypt.hash('password', 10);
  const adminRes = await client.query(`
    INSERT INTO users (name, email, password_hash, role) VALUES
      ('Admin User', 'admin@exam.com', $1, 'admin'),
      ('Ahmed Student', 'student@exam.com', $1, 'student')
    ON CONFLICT (email) DO NOTHING
    RETURNING id, email
  `, [hash]);

  const adminUser = adminRes.rows.find(r => r.email === 'admin@exam.com');
  if (!adminUser) {
    // Already seeded
    return;
  }
  const adminId = adminUser.id;

  // Get subject IDs
  const subjRes = await client.query('SELECT id, name FROM subjects');
  const subj = {};
  subjRes.rows.forEach(r => subj[r.name] = r.id);

  // Sample questions
  const questions = [
    { text: 'What is the value of π (pi) to two decimal places?', opts: ['3.14','3.16','3.12','3.18'], correct: 0, subj: 'Mathematics', diff: 'easy', expl: 'Pi (π) ≈ 3.14159, so to 2 decimal places it is 3.14.' },
    { text: 'Which of the following is NOT a prime number?', opts: ['7','11','15','13'], correct: 2, subj: 'Mathematics', diff: 'easy', expl: '15 = 3 × 5, so it is composite, not prime.' },
    { text: 'What is the chemical formula for water?', opts: ['CO₂','H₂O','NaCl','O₂'], correct: 1, subj: 'Chemistry', diff: 'easy', expl: 'Water = 2 hydrogen + 1 oxygen = H₂O.' },
    { text: "What is Newton's Second Law of Motion?", opts: ['F = ma','E = mc²','PV = nRT','v = d/t'], correct: 0, subj: 'Physics', diff: 'medium', expl: 'F = ma — Force equals mass times acceleration.' },
    { text: 'Which planet is the largest in our solar system?', opts: ['Saturn','Neptune','Jupiter','Uranus'], correct: 2, subj: 'General Knowledge', diff: 'easy', expl: 'Jupiter is the largest planet.' },
    { text: 'In which year did World War II end?', opts: ['1943','1944','1945','1946'], correct: 2, subj: 'History', diff: 'easy', expl: 'WWII ended in 1945.' },
    { text: 'What is the derivative of sin(x)?', opts: ['cos(x)','-cos(x)','sin(x)','-sin(x)'], correct: 0, subj: 'Mathematics', diff: 'medium', expl: 'd/dx[sin(x)] = cos(x)' },
    { text: 'Which data structure uses LIFO ordering?', opts: ['Queue','Tree','Stack','Heap'], correct: 2, subj: 'Computer Science', diff: 'medium', expl: 'Stack uses Last In, First Out (LIFO).' },
    { text: 'What is the powerhouse of the cell?', opts: ['Nucleus','Ribosome','Mitochondria','Golgi body'], correct: 2, subj: 'Biology', diff: 'easy', expl: 'Mitochondria produce ATP energy for the cell.' },
    { text: 'What is the time complexity of binary search?', opts: ['O(n)','O(n²)','O(log n)','O(1)'], correct: 2, subj: 'Computer Science', diff: 'medium', expl: 'Binary search halves the search space each step = O(log n).' },
    { text: 'What is the speed of light in vacuum?', opts: ['3×10⁸ m/s','3×10⁶ m/s','3×10¹⁰ m/s','3×10⁴ m/s'], correct: 0, subj: 'Physics', diff: 'easy', expl: 'c ≈ 3×10⁸ metres per second.' },
    { text: 'Which element has the atomic number 1?', opts: ['Helium','Oxygen','Carbon','Hydrogen'], correct: 3, subj: 'Chemistry', diff: 'easy', expl: 'Hydrogen (H) has atomic number 1.' },
  ];

  const qIds = [];
  for (const q of questions) {
    const qRes = await client.query(
      `INSERT INTO questions (text, subject_id, difficulty, explanation, created_by)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [q.text, subj[q.subj], q.diff, q.expl, adminId]
    );
    const qId = qRes.rows[0].id;
    qIds.push(qId);
    for (let i = 0; i < q.opts.length; i++) {
      await client.query(
        'INSERT INTO question_options (question_id, option_index, option_text, is_correct) VALUES ($1,$2,$3,$4)',
        [qId, i, q.opts[i], i === q.correct]
      );
    }
  }

  // Sample exams
  const mathQs = [qIds[0], qIds[1], qIds[6]];
  const scienceQs = [qIds[2], qIds[3], qIds[4], qIds[8], qIds[10], qIds[11]];
  const csQs = [qIds[7], qIds[9]];
  const allQs = qIds;

  const exams = [
    { title: 'Mathematics Quiz', type: 'quiz', subj: 'Mathematics', pass: 60, dur: 10, maxAtt: 0, qs: mathQs },
    { title: 'Science Exam', type: 'exam', subj: 'Science', pass: 70, dur: 20, maxAtt: 3, qs: scienceQs },
    { title: 'Computer Science Test', type: 'quiz', subj: 'Computer Science', pass: 60, dur: 15, maxAtt: 0, qs: csQs },
    { title: 'Full Knowledge Practice', type: 'practice', subj: 'Mixed', pass: 50, dur: 0, maxAtt: 0, qs: allQs },
  ];

  for (const ex of exams) {
    const exRes = await client.query(
      `INSERT INTO exams (title, type, subject_id, passing_score, duration_minutes, max_attempts, created_by, shuffle_questions, show_results)
       VALUES ($1,$2,$3,$4,$5,$6,$7,true,true) RETURNING id`,
      [ex.title, ex.type, subj[ex.subj] || null, ex.pass, ex.dur, ex.maxAtt, adminId]
    );
    const exId = exRes.rows[0].id;
    for (let i = 0; i < ex.qs.length; i++) {
      await client.query(
        'INSERT INTO exam_questions (exam_id, question_id, order_index) VALUES ($1,$2,$3)',
        [exId, ex.qs[i], i]
      );
    }
  }

  console.log('✅ Demo data seeded! 12 questions, 4 exams, 2 users.');
}

async function initDB() {
  const client = await pool.connect();
  try {
    console.log('📦 Initializing database schema...');
    await client.query(SCHEMA);
    console.log('✅ Schema ready');
    await seedDemoData(client);
  } catch (err) {
    console.error('❌ DB init error:', err.message);
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { initDB };
