import { Controller, Get, Query } from '@nestjs/common';

import {
  getInventoryOverviewResponse,
  getStockAttentionReportReponse,
  InventoryTrend,
  ProcurementTrend,
  PurchaseOverviewResponse,
  ReportDashboardMetrics,
  type ReportQuery,
  ReportsService,
} from './reports.service';

import { UserRole } from '../../common/enum/user_role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { ApiResponse } from '../../common/utils/response.utils';
import { UserRolePermissions } from '../../auth/decorators/role_permission.decorator';
import { UserPermission } from '../../common/enum/user_permission.enum';

@Controller('reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  /**
   * Dashboard
   * GET /reports/dashboard
   */
  @Roles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MANAGER])
  @UserRolePermissions([UserPermission.REPORT_VIEW])
  @Get('dashboard')
  getDashboardMetrics(
    @CurrentUser() { businessId, storeId }: AuthenticatedUser,
  ): Promise<ApiResponse<ReportDashboardMetrics>> {
    return this.reportsService.getDashboardMetrics(businessId, storeId);
  }

  /**
   * Inventory overview
   * GET /reports/inventory/overview
   */
  @Roles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MANAGER])
  @UserRolePermissions([UserPermission.REPORT_VIEW])
  @Get('inventory/overview')
  getInventoryOverview(
    @CurrentUser() { businessId }: AuthenticatedUser,
    @Query() query: ReportQuery,
  ): Promise<ApiResponse<getInventoryOverviewResponse>> {
    return this.reportsService.getInventoryOverview(businessId, query);
  }

  /**
   * Low-stock and out-of-stock products
   * GET /reports/inventory/stock-attention
   */
  @Roles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MANAGER])
  @UserRolePermissions([UserPermission.REPORT_VIEW])
  @Get('inventory/stock-attention')
  getStockAttentionReport(
    @CurrentUser() { businessId }: AuthenticatedUser,
    @Query() query: ReportQuery,
  ): Promise<ApiResponse<getStockAttentionReportReponse>> {
    return this.reportsService.getStockAttentionReport(businessId, query);
  }

  /**
   * Detailed stock movement history
   * GET /reports/inventory/stock-movements
   */
  @Roles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MANAGER])
  @UserRolePermissions([UserPermission.REPORT_VIEW])
  @Get('inventory/stock-movements')
  getStockMovementReport(
    @CurrentUser() { businessId }: AuthenticatedUser,
    @Query() query: ReportQuery,
  ) {
    return this.reportsService.getStockMovementReport(businessId, query);
  }

  /**
   * Purchase order overview
   * GET /reports/procurement/overview
   */
  @Roles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MANAGER])
  @UserRolePermissions([UserPermission.REPORT_VIEW])
  @Get('procurement/overview')
  getPurchaseOrderOverview(
    @CurrentUser() { businessId }: AuthenticatedUser,
    @Query() query: ReportQuery,
  ): Promise<ApiResponse<PurchaseOverviewResponse>> {
    return this.reportsService.getPurchaseOrderOverview(businessId, query);
  }

  /**
   * Inventory trends
   * GET /reports/analytics/inventory-trends
   */
  @Roles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MANAGER])
  @UserRolePermissions([UserPermission.REPORT_VIEW])
  @Get('analytics/inventory-trends')
  getInventoryTrends(
    @CurrentUser() { businessId }: AuthenticatedUser,
    @Query() query: ReportQuery,
  ): Promise<ApiResponse<InventoryTrend>> {
    return this.reportsService.getInventoryTrends(businessId, query);
  }

  /**
   * Procurement trends
   * GET /reports/analytics/procurement-trends
   */
  @Roles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MANAGER])
  @UserRolePermissions([UserPermission.REPORT_VIEW])
  @Get('analytics/procurement-trends')
  getProcurementTrends(
    @CurrentUser() { businessId }: AuthenticatedUser,
    @Query() query: ReportQuery,
  ): Promise<ApiResponse<ProcurementTrend>> {
    return this.reportsService.getProcurementTrends(businessId, query);
  }
}
