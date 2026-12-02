import { Injectable, UnauthorizedException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, ILike } from 'typeorm';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { BusinessEntity, UserEntity, RefreshTokenEntity, DeviceRegistryEntity, EventLogEntity, PasswordResetTokenEntity } from '../entities';
import { InviteCodeEntity } from '../entities';
import { EmailService } from './email.service';

@Injectable()
export class AuthService {
  constructor(
    private readonly jwtService: JwtService,
    @InjectRepository(BusinessEntity) private readonly businessRepo: Repository<BusinessEntity>,
    @InjectRepository(UserEntity) private readonly userRepo: Repository<UserEntity>,
    @InjectRepository(RefreshTokenEntity) private readonly refreshTokenRepo: Repository<RefreshTokenEntity>,
    @InjectRepository(DeviceRegistryEntity) private readonly deviceRepo: Repository<DeviceRegistryEntity>,
    @InjectRepository(EventLogEntity) private readonly eventLogRepo: Repository<EventLogEntity>,
    @InjectRepository(PasswordResetTokenEntity) private readonly resetTokenRepo: Repository<PasswordResetTokenEntity>,
    private readonly emailService: EmailService,
  ) {}

  async login(emailOrPhone: string, password: string, deviceId: string, deviceName?: string) {
    const user = await this.userRepo.findOne({
      where: [
        { email: ILike(emailOrPhone), is_active: true },
        { phone: emailOrPhone, is_active: true },
      ],
    });

    if (!user) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const existingDevice = await this.deviceRepo.findOne({
      where: { device_id: deviceId, business_id: user.business_id },
    });
    if (existingDevice?.is_revoked) {
      throw new UnauthorizedException('This device has been revoked by the business owner');
    }

    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const business = await this.businessRepo.findOne({ where: { id: user.business_id } });

    return this.generateTokens(user, deviceId, deviceName, business?.name);
  }

  async registerOwner(
    businessName: string,
    fullName: string,
    email: string | undefined,
    phone: string | undefined,
    password: string,
    deviceId: string,
    deviceName?: string,
  ) {
    if (!email && !phone) {
      throw new BadRequestException('Email or phone is required');
    }

    if (email) {
      const existing = await this.userRepo.findOne({ where: { email } });
      if (existing) throw new BadRequestException('Email already registered');
    }
    if (phone) {
      const existing = await this.userRepo.findOne({ where: { phone } });
      if (existing) throw new BadRequestException('Phone already registered');
    }

    const businessId = uuidv4();
    const userId = uuidv4();
    const passwordHash = await bcrypt.hash(password, 10);

    const business = this.businessRepo.create({
      id: businessId,
      name: businessName,
    });
    await this.businessRepo.save(business);

    const user = this.userRepo.create({
      id: userId,
      business_id: businessId,
      full_name: fullName,
      email: email || null,
      phone: phone || null,
      password_hash: passwordHash,
      role: 'owner',
      is_active: true,
    });
    await this.userRepo.save(user);

    return this.generateTokens(user, deviceId, deviceName, businessName);
  }

  async registerEmployee(
    fullName: string,
    email: string | undefined,
    phone: string | undefined,
    password: string,
    inviteCode: string,
    deviceId: string,
    inviteCodeRepo: Repository<InviteCodeEntity>,
  ) {
    if (!email && !phone) {
      throw new BadRequestException('Email or phone is required');
    }

    if (email) {
      const existing = await this.userRepo.findOne({ where: { email: ILike(email) } });
      if (existing) throw new BadRequestException('Email already registered');
    }
    if (phone) {
      const existing = await this.userRepo.findOne({ where: { phone } });
      if (existing) throw new BadRequestException('Phone already registered');
    }

    const invite = await inviteCodeRepo.findOne({
      where: { code: inviteCode.toUpperCase() },
    });

    if (!invite) {
      throw new BadRequestException('Invalid invite code');
    }
    if (invite.used_by) {
      throw new BadRequestException('Invite code already used');
    }
    if (invite.expires_at && new Date(invite.expires_at) < new Date()) {
      throw new BadRequestException('Invite code expired');
    }

    const userId = uuidv4();
    const passwordHash = await bcrypt.hash(password, 10);

    const user = this.userRepo.create({
      id: userId,
      business_id: invite.business_id,
      full_name: fullName,
      email: email || null,
      phone: phone || null,
      password_hash: passwordHash,
      role: 'employee',
      is_active: true,
    });
    await this.userRepo.save(user);

    await this.eventLogRepo.save(
      this.eventLogRepo.create({
        event_id: uuidv4(),
        business_id: invite.business_id,
        device_id: deviceId,
        seq: 0,
        event_type: 'USER_CREATED',
        payload_json: {
          user_id: user.id,
          business_id: user.business_id,
          full_name: user.full_name,
          email: user.email,
          phone: user.phone,
          role: user.role,
          is_active: user.is_active,
          created_at: new Date().toISOString(),
        },
        created_at: new Date(),
      }),
    );

    invite.used_by = userId;
    await inviteCodeRepo.save(invite);

    const business = await this.businessRepo.findOne({ where: { id: invite.business_id } });
    return this.generateTokens(user, deviceId, undefined, business?.name);
  }

  async refresh(refreshToken: string, deviceId: string) {
    // O(1) pre-filter: match on token_prefix + device_id before doing bcrypt
    const prefix = refreshToken.substring(0, 16);
    const candidates = await this.refreshTokenRepo.find({
      where: { token_prefix: prefix, device_id: deviceId },
    });

    let foundToken: RefreshTokenEntity | null = null;
    for (const t of candidates) {
      const match = await bcrypt.compare(refreshToken, t.token_hash);
      if (match) {
        foundToken = t;
        break;
      }
    }

    if (!foundToken) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (new Date(foundToken.expires_at) < new Date()) {
      await this.refreshTokenRepo.remove(foundToken);
      throw new UnauthorizedException('Refresh token expired');
    }

    const user = await this.userRepo.findOne({
      where: { id: foundToken.user_id, is_active: true },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    const device = await this.deviceRepo.findOne({
      where: { device_id: deviceId, business_id: user.business_id },
    });
    if (device?.is_revoked) {
      throw new UnauthorizedException('This device has been revoked by the business owner');
    }

    // Rotate the refresh token, but let the old one keep working for 2 minutes. If the
    // device never received this reply (timeout while the server was waking, dropped
    // signal), it can retry with the token it still holds instead of being signed out.
    const graceUntil = new Date(Date.now() + 2 * 60 * 1000);
    if (new Date(foundToken.expires_at) > graceUntil) {
      foundToken.expires_at = graceUntil;
      await this.refreshTokenRepo.save(foundToken);
    }
    const business = await this.businessRepo.findOne({ where: { id: user.business_id } });
    return this.generateTokens(user, deviceId, undefined, business?.name);
  }

  async forgotPassword(emailOrPhone: string) {
    // Always return success to prevent enumeration
    const user = await this.userRepo.findOne({
      where: [
        { email: ILike(emailOrPhone) },
        { phone: emailOrPhone },
      ],
    });

    if (user && user.email) {
      try {
        // Invalidate any existing unused tokens for this user
        await this.resetTokenRepo.update(
          { user_id: user.id, used: false },
          { used: true },
        );

        // Generate a reset token (plain value sent via email, hashes stored in DB)
        const tokenValue = uuidv4() + '-' + uuidv4();
        const tokenHash = await bcrypt.hash(tokenValue, 10);
        const tokenSha256 = crypto.createHash('sha256').update(tokenValue).digest('hex');

        const resetToken = this.resetTokenRepo.create({
          id: uuidv4(),
          user_id: user.id,
          token_hash: tokenHash,
          token_sha256: tokenSha256,
          expires_at: new Date(Date.now() + 60 * 60 * 1000), // 1 hour
          used: false,
        });
        await this.resetTokenRepo.save(resetToken);

        await this.emailService.sendPasswordResetEmail(user.email, tokenValue);
      } catch (err) {
        console.error('[forgotPassword] Error creating reset token:', err);
      }
    }

    return { success: true, message: 'If an account exists, reset instructions have been sent.' };
  }

  async resetPassword(token: string, newPassword: string) {
    // O(1) lookup via SHA-256 hash
    const tokenSha256 = crypto.createHash('sha256').update(token).digest('hex');
    const candidate = await this.resetTokenRepo.findOne({
      where: { token_sha256: tokenSha256, used: false },
    });

    if (!candidate) {
      throw new BadRequestException('Invalid or expired reset token');
    }

    // Second-factor: bcrypt verify (guards against SHA-256 collision)
    const match = await bcrypt.compare(token, candidate.token_hash);
    if (!match) {
      throw new BadRequestException('Invalid or expired reset token');
    }

    if (new Date(candidate.expires_at) < new Date()) {
      candidate.used = true;
      await this.resetTokenRepo.save(candidate);
      throw new BadRequestException('Reset token has expired');
    }

    const user = await this.userRepo.findOne({ where: { id: candidate.user_id } });
    if (!user) {
      throw new BadRequestException('User not found');
    }

    user.password_hash = await bcrypt.hash(newPassword, 10);
    await this.userRepo.save(user);

    candidate.used = true;
    await this.resetTokenRepo.save(candidate);

    return { success: true, message: 'Password has been reset successfully.' };
  }

  async adminResetEmployeePassword(
    ownerUserId: string,
    targetUserId: string,
    newPassword: string,
  ) {
    const owner = await this.userRepo.findOne({ where: { id: ownerUserId, role: 'owner', is_active: true } });
    if (!owner) {
      throw new ForbiddenException('Only active owners can reset employee passwords');
    }

    const target = await this.userRepo.findOne({
      where: { id: targetUserId, business_id: owner.business_id, role: 'employee' },
    });
    if (!target) {
      throw new BadRequestException('Employee not found in your business');
    }

    target.password_hash = await bcrypt.hash(newPassword, 10);
    await this.userRepo.save(target);

    // Invalidate all refresh tokens so the employee must log in again with the new password
    await this.refreshTokenRepo.delete({ user_id: targetUserId });

    return { success: true, message: 'Employee password has been reset.' };
  }

  async getMe(userId: string) {
    const user = await this.userRepo.findOne({ where: { id: userId, is_active: true } });
    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    const business = await this.businessRepo.findOne({ where: { id: user.business_id } });

    return {
      user_profile: {
        id: user.id,
        business_id: user.business_id,
        full_name: user.full_name,
        email: user.email,
        phone: user.phone,
        role: user.role,
      },
      business_name: business?.name || null,
    };
  }

  async listDevices(businessId: string, role: string) {
    if (role !== 'owner') {
      throw new ForbiddenException('Only owners can view registered devices');
    }

    const rows = await this.deviceRepo
      .createQueryBuilder('d')
      .leftJoin(UserEntity, 'u', 'u.id = d.user_id')
      .select([
        'd.device_id AS device_id',
        'd.business_id AS business_id',
        'd.user_id AS user_id',
        'd.device_name AS device_name',
        'd.is_revoked AS is_revoked',
        'd.revoked_at AS revoked_at',
        'd.revoked_by AS revoked_by',
        'd.last_seen_at AS last_seen_at',
        'd.created_at AS created_at',
        'u.full_name AS user_name',
      ])
      .where('d.business_id = :businessId', { businessId })
      .orderBy('d.last_seen_at', 'DESC')
      .getRawMany();

    return rows.map((row) => ({
      device_id: row.device_id,
      business_id: row.business_id,
      user_id: row.user_id,
      user_name: row.user_name || null,
      device_name: row.device_name || null,
      is_revoked: !!row.is_revoked,
      revoked_at: row.revoked_at || null,
      revoked_by: row.revoked_by || null,
      last_seen_at: row.last_seen_at || null,
      created_at: row.created_at || null,
    }));
  }

  async revokeDevice(params: {
    businessId: string;
    role: string;
    revokedByUserId: string;
    targetDeviceId: string;
    reason?: string;
    requesterDeviceId?: string;
  }) {
    if (params.role !== 'owner') {
      throw new ForbiddenException('Only owners can revoke devices');
    }

    const device = await this.deviceRepo.findOne({
      where: { device_id: params.targetDeviceId, business_id: params.businessId },
    });
    if (!device) {
      throw new BadRequestException('Device not found in this business');
    }
    if (device.is_revoked) {
      return {
        success: true,
        already_revoked: true,
        device_id: params.targetDeviceId,
        business_id: params.businessId,
        revoked_by_user_id: params.revokedByUserId,
        revoked_at: device.revoked_at ? device.revoked_at.toISOString() : null,
      };
    }

    const revokedAt = new Date();
    device.is_revoked = true;
    device.revoked_at = revokedAt;
    device.revoked_by = params.revokedByUserId;
    await this.deviceRepo.save(device);

    await this.refreshTokenRepo
      .createQueryBuilder()
      .delete()
      .from(RefreshTokenEntity)
      .where('device_id = :deviceId', { deviceId: params.targetDeviceId })
      .execute();

    await this.eventLogRepo.save(
      this.eventLogRepo.create({
        event_id: uuidv4(),
        business_id: params.businessId,
        device_id: params.requesterDeviceId || params.targetDeviceId,
        seq: 0,
        event_type: 'DEVICE_REVOKED',
        payload_json: {
          business_id: params.businessId,
          device_id: params.targetDeviceId,
          revoked_by_user_id: params.revokedByUserId,
          reason: params.reason || null,
          revoked_at: revokedAt.toISOString(),
        },
        created_at: revokedAt,
      }),
    );

    return {
      success: true,
      device_id: params.targetDeviceId,
      business_id: params.businessId,
      revoked_by_user_id: params.revokedByUserId,
      revoked_at: revokedAt.toISOString(),
    };
  }

  private async generateTokens(user: UserEntity, deviceId: string, deviceName?: string, businessName?: string) {
    const payload = {
      sub: user.id,
      business_id: user.business_id,
      role: user.role,
    };

    const accessToken = this.jwtService.sign(payload);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes

    // Generate refresh token
    const refreshTokenValue = uuidv4() + '-' + uuidv4();
    const refreshTokenHash = await bcrypt.hash(refreshTokenValue, 10);
    const refreshExpires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days

    const refreshToken = this.refreshTokenRepo.create({
      id: uuidv4(),
      user_id: user.id,
      token_hash: refreshTokenHash,
      token_prefix: refreshTokenValue.substring(0, 16),
      device_id: deviceId,
      expires_at: refreshExpires,
    });
    await this.refreshTokenRepo.save(refreshToken);

    // Register/update device
    let device = await this.deviceRepo.findOne({ where: { device_id: deviceId } });
    if (device) {
      device.last_seen_at = new Date();
      device.user_id = user.id;
      device.business_id = user.business_id;
      device.is_revoked = false;
      device.revoked_at = null;
      device.revoked_by = null;
      if (deviceName) {
        device.device_name = deviceName;
      }
    } else {
      device = this.deviceRepo.create({
        device_id: deviceId,
        business_id: user.business_id,
        user_id: user.id,
        device_name: deviceName || null,
        is_revoked: false,
        revoked_at: null,
        revoked_by: null,
      });
    }
    await this.deviceRepo.save(device);

    return {
      access_token: accessToken,
      refresh_token: refreshTokenValue,
      user_profile: {
        id: user.id,
        business_id: user.business_id,
        full_name: user.full_name,
        email: user.email,
        phone: user.phone,
        role: user.role,
      },
      business_name: businessName || null,
      server_time: new Date().toISOString(),
      token_expires_at: expiresAt.toISOString(),
    };
  }
}
