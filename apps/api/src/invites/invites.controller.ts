import { Controller, Post, Get, Query, UseGuards, Request } from '@nestjs/common';
import { InvitesService } from './invites.service';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { RolesGuard, Roles } from '../guards/roles.guard';

@Controller('invites')
export class InvitesController {
  constructor(private readonly invitesService: InvitesService) {}

  @Post('generate')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('owner')
  async generate(@Request() req: any) {
    return this.invitesService.generate(req.user.business_id);
  }

  @Get('validate')
  async validate(@Query('code') code: string) {
    return this.invitesService.validate(code);
  }
}
