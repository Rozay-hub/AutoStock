import {
  IsString,
  IsNotEmpty,
  IsArray,
  ValidateNested,
  IsNumber,
  IsOptional,
  IsInt,
  Min,
  Max,
  IsBoolean,
  registerDecorator,
  ValidationOptions,
  ValidationArguments,
} from 'class-validator';
import { Type } from 'class-transformer';

function IsValidJSON(validationOptions?: ValidationOptions) {
  return function (object: Object, propertyName: string) {
    registerDecorator({
      name: 'isValidJSON',
      target: object.constructor,
      propertyName: propertyName,
      options: validationOptions,
      validator: {
        validate(value: any, args: ValidationArguments) {
          if (typeof value !== 'string') return false;
          try {
            JSON.parse(value);
            return true;
          } catch {
            return false;
          }
        },
        defaultMessage(args: ValidationArguments) {
          return `${args.property} must be valid JSON`;
        },
      },
    });
  };
}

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
  @IsValidJSON({ message: 'payload_json must be valid JSON' })
  payload_json!: string;

  @IsString()
  @IsNotEmpty()
  created_at!: string;

  @IsString()
  @IsOptional()
  correlation_id?: string;
}

export class SyncEventsRequestDto {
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

export class SyncChangesQueryDto {
  @IsString()
  @IsOptional()
  cursor?: string;

  @IsString()
  @IsOptional()
  device_id?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  @IsOptional()
  limit?: number;

  @IsString()
  @IsOptional()
  include_self?: string;
}

export class SyncRequestDto extends SyncEventsRequestDto {
  @IsString()
  @IsOptional()
  cursor?: string;

  @IsBoolean()
  @IsOptional()
  include_self?: boolean;
}
