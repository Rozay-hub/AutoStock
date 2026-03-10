import { Controller, Get, Query, Header, Res } from '@nestjs/common';
import { Response } from 'express';

@Controller()
export class AppController {
  @Get()
  root() {
    return { status: 'ok' };
  }

  @Get('health')
  health() {
    return { status: 'ok' };
  }

  @Get('reset-password')
  @Header('Content-Type', 'text/html')
  resetPasswordPage(@Query('token') token: string, @Res() res: Response) {
    const safeToken = token ? String(token).replace(/[<>"']/g, '') : '';
    const apiBase = process.env.APP_URL || 'https://autostockapi-production.up.railway.app';

    res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>Reset Password – AutoStock</title>
  <style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#F3F4F6;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px}
    .card{background:#fff;border-radius:12px;padding:40px 32px;max-width:400px;width:100%;box-shadow:0 4px 24px rgba(0,0,0,.08)}
    h1{font-size:22px;font-weight:700;color:#1E40AF;margin-bottom:8px}
    p{font-size:14px;color:#6B7280;margin-bottom:24px}
    label{display:block;font-size:13px;font-weight:600;color:#374151;margin-bottom:6px}
    input{width:100%;padding:10px 14px;border:1.5px solid #D1D5DB;border-radius:8px;font-size:15px;outline:none;transition:border-color .2s}
    input:focus{border-color:#1E40AF}
    .field{margin-bottom:16px}
    button{width:100%;padding:12px;background:#1E40AF;color:#fff;border:none;border-radius:8px;font-size:15px;font-weight:600;cursor:pointer;margin-top:8px;transition:background .2s}
    button:hover{background:#1D3BA6}
    button:disabled{background:#9CA3AF;cursor:not-allowed}
    .msg{margin-top:16px;padding:12px 14px;border-radius:8px;font-size:14px;display:none}
    .msg.success{background:#D1FAE5;color:#065F46;display:block}
    .msg.error{background:#FEE2E2;color:#991B1B;display:block}
    .pw-wrap{position:relative}
    .pw-wrap input{padding-right:44px}
    .pw-toggle{position:absolute;right:12px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;color:#6B7280;font-size:13px;padding:4px;width:auto;margin:0}
  </style>
</head>
<body>
  <div class="card">
    <h1>Reset Password</h1>
    <p>Enter a new password for your AutoStock account.</p>
    ${!safeToken ? '<div class="msg error" style="display:block">Invalid or missing reset token. Please request a new password reset.</div>' : `
    <form id="form">
      <div class="field">
        <label for="pw">New Password</label>
        <div class="pw-wrap">
          <input id="pw" type="password" placeholder="At least 8 characters" minlength="8" required autocomplete="off"/>
          <button type="button" class="pw-toggle" onclick="togglePw('pw',this)">Show</button>
        </div>
      </div>
      <div class="field">
        <label for="pw2">Confirm Password</label>
        <div class="pw-wrap">
          <input id="pw2" type="password" placeholder="Repeat password" minlength="8" required autocomplete="off"/>
          <button type="button" class="pw-toggle" onclick="togglePw('pw2',this)">Show</button>
        </div>
      </div>
      <button id="btn" type="submit">Set New Password</button>
    </form>
    <div id="msg" class="msg"></div>
    <script>
      function togglePw(id, btn) {
        const input = document.getElementById(id);
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.textContent = show ? 'Hide' : 'Show';
      }
      document.getElementById('form').addEventListener('submit', async function(e) {
        e.preventDefault();
        const pw = document.getElementById('pw').value;
        const pw2 = document.getElementById('pw2').value;
        const btn = document.getElementById('btn');
        const msg = document.getElementById('msg');
        msg.className = 'msg';
        msg.textContent = '';
        if (pw !== pw2) {
          msg.className = 'msg error';
          msg.textContent = 'Passwords do not match.';
          return;
        }
        btn.disabled = true;
        btn.textContent = 'Saving...';
        try {
          const res = await fetch('${apiBase}/auth/reset-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: '${safeToken}', new_password: pw }),
          });
          const data = await res.json();
          if (res.ok) {
            document.getElementById('form').style.display = 'none';
            msg.className = 'msg success';
            msg.textContent = 'Password updated! You can now sign in to AutoStock.';
          } else {
            msg.className = 'msg error';
            msg.textContent = data.message || 'Something went wrong. Please try again.';
            btn.disabled = false;
            btn.textContent = 'Set New Password';
          }
        } catch (err) {
          msg.className = 'msg error';
          msg.textContent = 'Network error. Please check your connection.';
          btn.disabled = false;
          btn.textContent = 'Set New Password';
        }
      });
    </script>`}
  </div>
</body>
</html>`);
  }
}
