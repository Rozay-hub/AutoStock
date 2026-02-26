import { Controller, Post, Body, UseGuards, Request, Get, Query } from '@nestjs/common';
import { SyncService } from './sync.service';
import { SyncChangesQueryDto, SyncEventsRequestDto, SyncRequestDto } from './sync.dto';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';

@Controller('sync')
@UseGuards(JwtAuthGuard)
export class SyncController {
  constructor(private readonly syncService: SyncService) {}

  @Post('events')
  async ingestEvents(@Body() dto: SyncEventsRequestDto, @Request() req: any) {
    return this.syncService.ingestEvents(
      dto.business_id,
      dto.device_id,
      dto.events,
      req.user.business_id,
      req.user.id,
      req.user.role,
    );
  }

  @Get('changes')
  async changes(@Query() query: SyncChangesQueryDto, @Request() req: any) {
    const includeSelf = query.include_self === '1' || query.include_self === 'true';
    return this.syncService.fetchChanges(
      req.user.business_id,
      query.device_id,
      query.cursor,
      query.limit,
      includeSelf,
      req.user.business_id,
      req.user.id,
    );
  }

  @Post()
  async sync(@Body() dto: SyncRequestDto, @Request() req: any) {
    return this.syncService.syncLegacy(
      dto.business_id,
      dto.device_id,
      dto.cursor,
      dto.events,
      req.user.business_id,
      req.user.id,
      req.user.role,
      dto.include_self === true,
    );
  }
}
