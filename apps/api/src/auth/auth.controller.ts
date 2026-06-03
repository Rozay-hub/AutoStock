import { Controller, Post, Body, Get, UseGuards, Request } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuthService } from './auth.service';
import { LoginDto, RefreshDto, RegisterDto, OwnerRegisterDto, RevokeDeviceDto, ForgotPasswordDto, ResetPasswordDto, AdminResetEmployeePasswordDto } from './auth.dto';
import { InviteCodeEntity } from '../entities';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    @InjectRepository(InviteCodeEntity)
    private readonly inviteCodeRepo: Repository<InviteCodeEntity>,
  ) {}

  // 10 login attempts per minute per IP
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('login')
  async login(@Body() dto: LoginDto) {
    return this.authService.login(dto.email_or_phone, dto.password, dto.device_id, dto.device_name);
  }

  // 30 refresh attempts per minute per IP
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post('refresh')
  async refresh(@Body() dto: RefreshDto) {
    return this.authService.refresh(dto.refresh_token, dto.device_id);
  }

  // 5 registrations per minute per IP
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('register')
  async register(@Body() dto: RegisterDto) {
    return this.authService.registerEmployee(
      dto.full_name,
      dto.email,
      dto.phone,
      dto.password,
      dto.invite_code,
      dto.device_id,
      this.inviteCodeRepo,
    );
  }

  // 5 registrations per minute per IP
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('register/owner')
  async registerOwner(@Body() dto: OwnerRegisterDto) {
    return this.authService.registerOwner(
      dto.business_name,
      dto.full_name,
      dto.email,
      dto.phone,
      dto.password,
      dto.device_id,
      dto.device_name,
    );
  }

  // 10 reset requests per 15 minutes per IP
  @Throttle({ default: { limit: 10, ttl: 900000 } })
  @Post('forgot-password')
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto.email_or_phone);
  }

  // 5 attempts per 15 minutes per IP
  @Throttle({ default: { limit: 5, ttl: 900000 } })
  @Post('reset-password')
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto.token, dto.new_password);
  }

  // Owner resets an employee's password (5 attempts per 15 min per IP)
  @Throttle({ default: { limit: 5, ttl: 900000 } })
  @Post('admin-reset-employee-password')
  @UseGuards(JwtAuthGuard)
  async adminResetEmployeePassword(@Request() req: any, @Body() dto: AdminResetEmployeePasswordDto) {
    return this.authService.adminResetEmployeePassword(req.user.id, dto.user_id, dto.new_password);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  async me(@Request() req: any) {
    return this.authService.getMe(req.user.id);
  }

  @Get('devices')
  @UseGuards(JwtAuthGuard)
  async listDevices(@Request() req: any) {
    return this.authService.listDevices(req.user.business_id, req.user.role);
  }

  @Post('devices/revoke')
  @UseGuards(JwtAuthGuard)
  async revokeDevice(@Body() dto: RevokeDeviceDto, @Request() req: any) {
    return this.authService.revokeDevice({
      businessId: req.user.business_id,
      role: req.user.role,
      revokedByUserId: req.user.id,
      targetDeviceId: dto.device_id,
      reason: dto.reason,
      requesterDeviceId: dto.requester_device_id,
    });
  }
}
