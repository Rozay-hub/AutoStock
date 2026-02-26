import {
  Controller,
  ForbiddenException,
  Get,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import {
  SnapshotDomainQueryDto,
  SnapshotManifestQueryDto,
} from './sync-snapshots.dto';
import { SyncSnapshotsService } from './sync-snapshots.service';

@Controller('sync/snapshots')
@UseGuards(JwtAuthGuard)
export class SyncSnapshotsController {
  constructor(private readonly snapshotsService: SyncSnapshotsService) {}

  @Get('manifest')
  async manifest(@Query() query: SnapshotManifestQueryDto, @Request() req: any) {
    return this.snapshotsService.getManifest(
      req.user.business_id,
      query.sinceCursor,
    );
  }

  @Get('catalog')
  async catalog(@Query() query: SnapshotDomainQueryDto, @Request() req: any) {
    return this.snapshotsService.getDomainSnapshot(
      req.user.business_id,
      'catalog',
      query.sinceCursor,
      query.version,
    );
  }

  @Get('customers')
  async customers(@Query() query: SnapshotDomainQueryDto, @Request() req: any) {
    return this.snapshotsService.getDomainSnapshot(
      req.user.business_id,
      'customers',
      query.sinceCursor,
      query.version,
    );
  }

  @Get('sales')
  async sales(@Query() query: SnapshotDomainQueryDto, @Request() req: any) {
    return this.snapshotsService.getDomainSnapshot(
      req.user.business_id,
      'sales',
      query.sinceCursor,
      query.version,
    );
  }

  @Get('payments')
  async payments(@Query() query: SnapshotDomainQueryDto, @Request() req: any) {
    return this.snapshotsService.getDomainSnapshot(
      req.user.business_id,
      'payments',
      query.sinceCursor,
      query.version,
    );
  }

  @Get('inventory')
  async inventory(@Query() query: SnapshotDomainQueryDto, @Request() req: any) {
    return this.snapshotsService.getDomainSnapshot(
      req.user.business_id,
      'inventory',
      query.sinceCursor,
      query.version,
    );
  }

  @Get('settings')
  async settings(@Query() query: SnapshotDomainQueryDto, @Request() req: any) {
    return this.snapshotsService.getDomainSnapshot(
      req.user.business_id,
      'settings',
      query.sinceCursor,
      query.version,
    );
  }
}

@Controller('internal/sync')
@UseGuards(JwtAuthGuard)
export class InternalSyncDiagnosticsController {
  constructor(private readonly snapshotsService: SyncSnapshotsService) {}

  @Get('diagnostics')
  async diagnostics(@Request() req: any) {
    if (req.user.role !== 'owner') {
      throw new ForbiddenException('Only owners can access sync diagnostics');
    }
    return this.snapshotsService.getDiagnostics(req.user.business_id);
  }
}
