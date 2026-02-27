import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from '../guards/jwt.strategy';
import { BusinessEntity, UserEntity, RefreshTokenEntity, DeviceRegistryEntity, InviteCodeEntity, EventLogEntity, PasswordResetTokenEntity } from '../entities';
import { EmailService } from './email.service';

@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.register({
      secret: process.env.JWT_SECRET || 'autostock-jwt-secret-change-in-production',
      signOptions: { expiresIn: '15m' },
    }),
    TypeOrmModule.forFeature([BusinessEntity, UserEntity, RefreshTokenEntity, DeviceRegistryEntity, InviteCodeEntity, EventLogEntity, PasswordResetTokenEntity]),
  ],
  controllers: [AuthController],
  providers: [AuthService, EmailService, JwtStrategy],
  exports: [AuthService, JwtModule],
})
export class AuthModule {}
