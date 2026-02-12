import { Controller, Post, Body } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuthService } from './auth.service';
import { LoginDto, RefreshDto, RegisterDto, OwnerRegisterDto } from './auth.dto';
import { InviteCodeEntity } from '../entities';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    @InjectRepository(InviteCodeEntity)
    private readonly inviteCodeRepo: Repository<InviteCodeEntity>,
  ) {}

  @Post('login')
  async login(@Body() dto: LoginDto) {
    return this.authService.login(dto.email_or_phone, dto.password, dto.device_id);
  }

  @Post('refresh')
  async refresh(@Body() dto: RefreshDto) {
    return this.authService.refresh(dto.refresh_token, dto.device_id);
  }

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

  @Post('register/owner')
  async registerOwner(@Body() dto: OwnerRegisterDto) {
    return this.authService.registerOwner(
      dto.business_name,
      dto.full_name,
      dto.email,
      dto.phone,
      dto.password,
      dto.device_id,
    );
  }
}
