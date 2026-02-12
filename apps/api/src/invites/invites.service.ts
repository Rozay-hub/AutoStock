import { Injectable, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { InviteCodeEntity } from '../entities';

@Injectable()
export class InvitesService {
  constructor(
    @InjectRepository(InviteCodeEntity)
    private readonly inviteRepo: Repository<InviteCodeEntity>,
  ) {}

  async generate(businessId: string): Promise<{ code: string; expires_at: string }> {
    const code = uuidv4().replace(/-/g, '').substring(0, 8).toUpperCase();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

    const invite = this.inviteRepo.create({
      id: uuidv4(),
      business_id: businessId,
      code,
      expires_at: expiresAt,
    });

    await this.inviteRepo.save(invite);

    return {
      code: invite.code,
      expires_at: expiresAt.toISOString(),
    };
  }

  async validate(code: string): Promise<{ valid: boolean; business_id?: string }> {
    const invite = await this.inviteRepo.findOne({
      where: { code: code.toUpperCase() },
    });

    if (!invite || invite.used_by) {
      return { valid: false };
    }

    if (invite.expires_at && new Date(invite.expires_at) < new Date()) {
      return { valid: false };
    }

    return { valid: true, business_id: invite.business_id };
  }
}
