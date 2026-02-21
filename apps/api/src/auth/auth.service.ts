import { Injectable, UnauthorizedException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcryptjs';
import { v4 as uuidv4 } from 'uuid';
import { BusinessEntity, UserEntity, RefreshTokenEntity, DeviceRegistryEntity, EventLogEntity } from '../entities';
import { InviteCodeEntity } from '../entities';

@Injectable()
export class AuthService {
  constructor(
    private readonly jwtService: JwtService,
    @InjectRepository(BusinessEntity) private readonly businessRepo: Repository<BusinessEntity>,
    @InjectRepository(UserEntity) private readonly userRepo: Repository<UserEntity>,
    @InjectRepository(RefreshTokenEntity) private readonly refreshTokenRepo: Repository<RefreshTokenEntity>,
    @InjectRepository(DeviceRegistryEntity) private readonly deviceRepo: Repository<DeviceRegistryEntity>,
    @InjectRepository(EventLogEntity) private readonly eventLogRepo: Repository<EventLogEntity>,
  ) {}

  async login(emailOrPhone: string, password: string, deviceId: string) {
    const user = await this.userRepo.findOne({
      where: [
        { email: emailOrPhone, is_active: true },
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

    return this.generateTokens(user, deviceId);
  }

  async registerOwner(
    businessName: string,
    fullName: string,
    email: string | undefined,
    phone: string | undefined,
    password: string,
    deviceId: string,
  ) {
    if (!email && !phone) {
      throw new BadRequestException('Email or phone is required');
    }

    // Check if email/phone already exists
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

    return this.generateTokens(user, deviceId);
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

    return this.generateTokens(user, deviceId);
  }

  async refresh(refreshToken: string, deviceId: string) {
    const tokenHash = await bcrypt.hash(refreshToken, 10);

    // Find by iterating (bcrypt comparison needed)
    const tokens = await this.refreshTokenRepo.find({
      where: { device_id: deviceId },
    });

    let foundToken: RefreshTokenEntity | null = null;
    for (const t of tokens) {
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

    // Rotate refresh token
    await this.refreshTokenRepo.remove(foundToken);
    return this.generateTokens(user, deviceId);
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

  private async generateTokens(user: UserEntity, deviceId: string) {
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
    } else {
      device = this.deviceRepo.create({
        device_id: deviceId,
        business_id: user.business_id,
        user_id: user.id,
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
      server_time: new Date().toISOString(),
      token_expires_at: expiresAt.toISOString(),
    };
  }
}
