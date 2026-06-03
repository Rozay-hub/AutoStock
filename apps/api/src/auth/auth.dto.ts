import { IsString, IsNotEmpty, IsOptional, MinLength } from 'class-validator';

export class LoginDto {
  @IsString()
  @IsNotEmpty()
  email_or_phone!: string;

  @IsString()
  @IsNotEmpty()
  password!: string;

  @IsString()
  @IsNotEmpty()
  device_id!: string;

  @IsString()
  @IsOptional()
  device_name?: string;
}

export class RefreshDto {
  @IsString()
  @IsNotEmpty()
  refresh_token!: string;

  @IsString()
  @IsNotEmpty()
  device_id!: string;
}

export class RegisterDto {
  @IsString()
  @IsNotEmpty()
  full_name!: string;

  @IsString()
  @IsOptional()
  email?: string;

  @IsString()
  @IsOptional()
  phone?: string;

  @IsString()
  @MinLength(6)
  password!: string;

  @IsString()
  @IsNotEmpty()
  invite_code!: string;

  @IsString()
  @IsNotEmpty()
  device_id!: string;
}

export class OwnerRegisterDto {
  @IsString()
  @IsNotEmpty()
  business_name!: string;

  @IsString()
  @IsNotEmpty()
  full_name!: string;

  @IsString()
  @IsOptional()
  email?: string;

  @IsString()
  @IsOptional()
  phone?: string;

  @IsString()
  @MinLength(6)
  password!: string;

  @IsString()
  @IsNotEmpty()
  device_id!: string;

  @IsString()
  @IsOptional()
  device_name?: string;
}

export class ForgotPasswordDto {
  @IsString()
  @IsNotEmpty()
  email_or_phone!: string;
}

export class ResetPasswordDto {
  @IsString()
  @IsNotEmpty()
  token!: string;

  @IsString()
  @MinLength(6)
  new_password!: string;
}

export class AdminResetEmployeePasswordDto {
  @IsString()
  @IsNotEmpty()
  user_id!: string;

  @IsString()
  @MinLength(6)
  new_password!: string;
}

export class RevokeDeviceDto {
  @IsString()
  @IsNotEmpty()
  device_id!: string;

  @IsString()
  @IsOptional()
  reason?: string;

  @IsString()
  @IsOptional()
  requester_device_id?: string;
}
