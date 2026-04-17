# ExamPro — MCQ Examination Platform

A full-stack MCQ exam platform with real authentication, PostgreSQL database, timed exams, image questions, email results, and a full admin panel.

---

## 🚀 Deploy to Render (FREE — 10 minutes)

### Step 1 — Push this repo to GitHub

```bash
cd mcqs-prod
git init
git add .
git commit -m "Initial commit"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/YOUR_REPO.git
git push -u origin main
```

---

### Step 2 — Deploy on Render

1. Go to **https://render.com** → Sign up (free) → **New → Blueprint**
2. Connect your GitHub account
3. Select your repo `mcqs` (or whatever you named it)
4. Render will read `render.yaml` automatically
5. Click **Apply** — it creates:
   - A **PostgreSQL database** (free tier)
   - A **Web Service** running Node.js
6. Wait ~3 minutes for first deploy

Your site will be live at: **https://exampro-xxxx.onrender.com**

---

### Step 3 — That's it! ✅

The server automatically:
- Creates all database tables on first boot
- Seeds demo data (2 users, 12 questions, 4 exams)

**Demo Login:**
| Role    | Email              | Password |
|---------|--------------------|----------|
| Admin   | admin@exam.com     | password |
| Student | student@exam.com   | password |

---

## 🔧 Local Development

```bash
# 1. Install PostgreSQL locally, create database:
createdb exampro

# 2. Install dependencies:
cd backend
npm install

# 3. Configure environment:
cp .env.example .env
# Edit .env — set your DB password

# 4. Run:
npm run dev   # or: npm start

# Visit: http://localhost:5000
```

---

## 📧 Enable Email Notifications (Optional)

1. **Gmail:** Enable 2FA → Google Account → Security → App Passwords → Generate one
2. In Render dashboard → Your service → **Environment** → Add:

| Key | Value |
|-----|-------|
| `SMTP_HOST` | `smtp.gmail.com` |
| `SMTP_PORT` | `587` |
| `SMTP_USER` | `your@gmail.com` |
| `SMTP_PASS` | `your-16-char-app-password` |
| `EMAIL_FROM` | `ExamPro <your@gmail.com>` |

3. In the site Admin Panel → Settings → Enable email notifications

---

## 📁 Project Structure

```
mcqs/
├── render.yaml              ← Render deployment config (auto-detected)
├── README.md
├── .gitignore
│
├── backend/
│   ├── server.js            ← Express app entry point
│   ├── package.json
│   ├── .env.example
│   ├── db/
│   │   ├── pool.js          ← PostgreSQL connection (supports DATABASE_URL)
│   │   └── init.js          ← Auto-creates schema + seeds demo data on boot
│   ├── middleware/
│   │   └── auth.js          ← JWT verify + admin guard
│   ├── routes/
│   │   ├── auth.js          ← Register, login, profile
│   │   ├── questions.js     ← CRUD + bulk import
│   │   ├── exams.js         ← CRUD + question picker
│   │   ├── attempts.js      ← Submit, grade, history, wrong answers
│   │   └── users.js         ← Admin: users + settings
│   └── utils/
│       └── email.js         ← HTML result emails
│
└── frontend/
    ├── index.html           ← Login / Register
    ├── css/style.css        ← Dark theme stylesheet
    ├── js/api.js            ← API wrapper + shared utilities
    └── pages/
        ├── dashboard.html   ← Stats + recent results
        ├── exams.html       ← Browse + start exams
        ├── exam-take.html   ← Timer + navigator + submit
        ├── result.html      ← Score + full review
        ├── history.html     ← Past attempts + wrong answers study
        ├── questions.html   ← Admin: question bank
        ├── admin.html       ← Admin: users + settings + stats
        └── settings.html    ← Profile + password change
```

---

## ✨ Features

- **Real Authentication** — JWT, bcrypt passwords, role system (admin/student)
- **Question Bank** — Add/edit/delete with images, difficulty, explanations
- **Exam Modes** — Exam (timed+graded), Quiz (timed+review), Practice (instant feedback)
- **Countdown Timer** — Auto-submits when time runs out; color warnings
- **Question Navigator** — Jump to any question, flag for review
- **Results Page** — Score circle, pass/fail, full answer review
- **Wrong Answers Study** — Review all wrong answers grouped by frequency
- **Import/Export** — Bulk import via JSON or text; export to JSON
- **Email Results** — HTML emails sent after exam via SMTP
- **Admin Panel** — Users, statistics, platform settings
- **Image Questions** — Upload images stored in database

---

## 🛡 Security

- Passwords hashed with **bcrypt** (10 rounds)
- **JWT** tokens — 7 day expiry
- Students **never** receive correct answers from the API
- All admin routes protected by middleware
- Input validation on all endpoints

