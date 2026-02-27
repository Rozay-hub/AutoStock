import { Injectable, Logger } from '@nestjs/common';
import { Resend } from 'resend';

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly resend: Resend;
  private readonly fromAddress: string;

  constructor() {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) {
      this.logger.warn('RESEND_API_KEY not set — emails will be logged but not sent');
    }
    this.resend = new Resend(apiKey || 'missing');
    this.fromAddress = process.env.RESEND_FROM || 'AutoStock <noreply@autostock.app>';
  }

  async sendPasswordResetEmail(to: string, resetToken: string): Promise<boolean> {
    const resetUrl = `${process.env.APP_URL || 'https://autostock.app'}/reset-password?token=${resetToken}`;

    if (!process.env.RESEND_API_KEY) {
      this.logger.log(`[DEV] Password reset email for ${to} — token: ${resetToken}`);
      this.logger.log(`[DEV] Reset URL: ${resetUrl}`);
      return true;
    }

    try {
      await this.resend.emails.send({
        from: this.fromAddress,
        to,
        subject: 'Reset your AutoStock password',
        html: `
          <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 32px;">
            <h2 style="color: #1E40AF;">AutoStock Password Reset</h2>
            <p>You requested a password reset for your AutoStock account.</p>
            <p>Click the button below to set a new password. This link expires in 1 hour.</p>
            <a href="${resetUrl}" style="display: inline-block; background: #1E40AF; color: white; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-weight: 600; margin: 16px 0;">
              Reset Password
            </a>
            <p style="color: #6B7280; font-size: 13px; margin-top: 24px;">
              If you didn't request this, you can safely ignore this email.
            </p>
          </div>
        `,
      });
      this.logger.log(`Password reset email sent to ${to}`);
      return true;
    } catch (error) {
      this.logger.error(`Failed to send password reset email to ${to}`, error);
      return false;
    }
  }
}
