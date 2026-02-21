import { Controller, Post, Body, UseGuards, Request } from '@nestjs/common';
import { SyncService } from './sync.service';
import { SyncRequestDto } from './sync.dto';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';

@Controller('sync')
@UseGuards(JwtAuthGuard)
export class SyncController {
  constructor(private readonly syncService: SyncService) {}

  @Post()
  async sync(@Body() dto: SyncRequestDto, @Request() req: any) {
    return this.syncService.sync(
      dto.business_id,
      dto.device_id,
      dto.cursor,
      dto.events,
      req.user.business_id,
      req.user.id,
      req.user.role,
    );
  }
}
