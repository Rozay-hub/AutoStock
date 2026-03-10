import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  async sendPasswordResetEmail(to: string, resetToken: string): Promise<boolean> {
    const apiKey = process.env.SENDGRID_API_KEY;
    const from = process.env.SENDGRID_FROM || 'noreply@autostock.com.ng';
    const resetUrl = `${process.env.APP_URL || 'https://autostockapi-production.up.railway.app'}/reset-password?token=${resetToken}`;

    if (!apiKey) {
      this.logger.log(`[DEV] Reset token for ${to}: ${resetToken}`);
      return true;
    }

    try {
      const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: to }] }],
          from: { email: from, name: 'AutoStock' },
          subject: 'Reset your AutoStock password',
          content: [
            {
              type: 'text/html',
              value: `
                <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px">
                  <h2 style="color:#1E40AF">AutoStock Password Reset</h2>
                  <p>You requested a password reset. Click below to set a new password. Expires in 1 hour.</p>
                  <a href="${resetUrl}" style="display:inline-block;background:#1E40AF;color:white;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600;margin:16px 0">
                    Reset Password
                  </a>
                  <p style="color:#6B7280;font-size:13px;margin-top:24px">If you didn't request this, ignore this email.</p>
                </div>
              `,
            },
          ],
        }),
      });

      if (!res.ok) {
        const err = await res.text();
        this.logger.error(`SendGrid send failed: ${res.status} ${err}`);
        return false;
      }

      this.logger.log(`Password reset email sent to ${to}`);
      return true;
    } catch (error) {
      this.logger.error(`Failed to send email to ${to}`, error);
      return false;
    }
  }
}
