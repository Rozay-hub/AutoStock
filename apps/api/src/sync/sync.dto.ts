import { IsString, IsNotEmpty, IsArray, ValidateNested, IsNumber, IsOptional } from 'class-validator';
import { Type } from 'class-transformer';

export class SyncEventDto {
  @IsString()
  @IsNotEmpty()
  event_id!: string;

  @IsString()
  @IsNotEmpty()
  business_id!: string;

  @IsString()
  @IsNotEmpty()
  device_id!: string;

  @IsNumber()
  seq!: number;

  @IsString()
  @IsNotEmpty()
  event_type!: string;

  @IsString()
  @IsNotEmpty()
  payload_json!: string;

  @IsString()
  @IsNotEmpty()
  created_at!: string;
}

export class SyncRequestDto {
  @IsString()
  @IsNotEmpty()
  business_id!: string;

  @IsString()
  @IsNotEmpty()
  device_id!: string;

  @IsString()
  @IsOptional()
  cursor?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SyncEventDto)
  events!: SyncEventDto[];
}
