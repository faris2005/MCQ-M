const nodemailer = require('nodemailer');

async function sendExamResult({
  to, name, examTitle, score, passed, correct, total, date, platformName,
  smtpHost, smtpPort, smtpUser, smtpPass, emailFrom,
}) {
  if (!smtpHost || !smtpUser || !smtpPass) {
    console.log('[Email] SMTP not configured — skipping.');
    return false;
  }
  const transporter = nodemailer.createTransport({
    host: smtpHost, port: parseInt(smtpPort) || 587,
    secure: parseInt(smtpPort) === 465,
    auth: { user: smtpUser, pass: smtpPass },
    tls: { rejectUnauthorized: false },
  });
  const subject = `Your ${examTitle} Results — ${score}% ${passed ? '✓ Passed' : '✗ Failed'}`;
  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>
body{font-family:'Segoe UI',Arial,sans-serif;background:#f4f4f8;margin:0;padding:20px}
.wrap{max-width:540px;margin:0 auto;background:#fff;border-radius:14px;overflow:hidden;box-shadow:0 2px 16px rgba(0,0,0,.1)}
.hdr{background:#6c63ff;padding:28px;text-align:center;color:#fff}
.hdr h1{margin:0;font-size:24px;font-weight:800}
.score-sec{text-align:center;padding:24px;border-bottom:1px solid #eee}
.pct{font-size:56px;font-weight:800;color:${passed?'#22c55e':'#ef4444'}}
.badge{display:inline-block;padding:6px 20px;border-radius:20px;font-weight:700;font-size:14px;margin-top:10px;background:${passed?'#dcfce7':'#fee2e2'};color:${passed?'#15803d':'#b91c1c'}}
.stats{padding:20px 28px}
.row{display:flex;justify-content:space-between;padding:9px 0;border-bottom:1px solid #f0f0f0;font-size:14px}
.lbl{color:#888}.val{font-weight:600;color:#333}
.foot{background:#f9f9fc;padding:12px 28px;font-size:12px;color:#aaa;text-align:center}
</style></head><body><div class="wrap">
<div class="hdr"><h1>${platformName||'ExamPro'}</h1><p style="margin:4px 0 0;opacity:.85">Exam Results</p></div>
<div class="score-sec">
  <p style="color:#888;font-size:14px;margin:0 0 8px">Hi ${name},</p>
  <div class="pct">${score}%</div>
  <div class="badge">${passed?'✓ PASSED':'✗ FAILED'}</div>
</div>
<div class="stats">
  <div class="row"><span class="lbl">Exam</span><span class="val">${examTitle}</span></div>
  <div class="row"><span class="lbl">Correct</span><span class="val">${correct} / ${total}</span></div>
  <div class="row"><span class="lbl">Wrong</span><span class="val">${total-correct}</span></div>
  <div class="row"><span class="lbl">Date</span><span class="val">${new Date(date).toLocaleDateString('en-US',{year:'numeric',month:'long',day:'numeric'})}</span></div>
</div>
<div class="foot">Sent by ${platformName||'ExamPro'} — do not reply.</div>
</div></body></html>`;
  try {
    await transporter.sendMail({ from: emailFrom || smtpUser, to, subject, html });
    console.log('[Email] ✅ Sent to', to);
    return true;
  } catch (err) {
    console.error('[Email] ❌', err.message);
    return false;
  }
}

module.exports = { sendExamResult };
