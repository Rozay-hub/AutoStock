import { IsIn, IsOptional, IsString } from 'class-validator';

export const SNAPSHOT_DOMAINS = [
  'catalog',
  'customers',
  'sales',
  'payments',
  'inventory',
  'settings',
] as const;

export type SnapshotDomain = (typeof SNAPSHOT_DOMAINS)[number];

export class SnapshotManifestQueryDto {
  @IsOptional()
  @IsString()
  sinceCursor?: string;
}

export class SnapshotDomainQueryDto {
  @IsOptional()
  @IsString()
  sinceCursor?: string;

  @IsOptional()
  @IsString()
  version?: string;
}

export class SnapshotByNameParamDto {
  @IsString()
  @IsIn(SNAPSHOT_DOMAINS as unknown as string[])
  domain!: SnapshotDomain;
}
