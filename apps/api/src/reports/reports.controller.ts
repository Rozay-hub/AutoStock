import { Controller, Get, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { Roles, RolesGuard } from '../guards/roles.guard';
import { ReportsService } from './reports.service';
import {
  CustomerAnalyticsQueryDto,
  ProductPerformanceQueryDto,
  ProfitReportQueryDto,
  RevenueReportQueryDto,
  TurnoverReportQueryDto,
  ValuationReportQueryDto,
} from './reports.dto';

@Controller('reports')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('owner')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('revenue')
  async revenue(@Request() req: any, @Query() query: RevenueReportQueryDto) {
    return this.reportsService.getRevenueReport(req.user.business_id, query);
  }

  @Get('profit')
  async profit(@Request() req: any, @Query() query: ProfitReportQueryDto) {
    return this.reportsService.getProfitReport(req.user.business_id, query);
  }

  @Get('valuation')
  async valuation(@Request() req: any, @Query() query: ValuationReportQueryDto) {
    return this.reportsService.getValuationReport(req.user.business_id, query);
  }

  @Get('turnover')
  async turnover(@Request() req: any, @Query() query: TurnoverReportQueryDto) {
    return this.reportsService.getTurnoverReport(req.user.business_id, query);
  }

  @Get('product-performance')
  async productPerformance(@Request() req: any, @Query() query: ProductPerformanceQueryDto) {
    return this.reportsService.getProductPerformanceReport(req.user.business_id, query);
  }

  @Get('customer-analytics')
  async customerAnalytics(@Request() req: any, @Query() query: CustomerAnalyticsQueryDto) {
    return this.reportsService.getCustomerAnalyticsReport(req.user.business_id, query);
  }
}

