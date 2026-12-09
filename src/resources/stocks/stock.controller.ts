import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

import { StocksService } from './stock.service';

import {
  PaginationMeta,
  StockPaginationQueryDto,
} from '../../common/dto/pagination-query.dto';
import { CreateStockDto } from './dto/create-stock.dto';
import { UpdateStockDto } from './dto/update-stock.dto';
import { UserRole } from '../../common/enum/user_role.enum';
import { UserPermission } from '../../common/enum/user_permission.enum';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { UserRolePermissions } from '../../auth/decorators/role_permission.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { ApiResponse } from '../../common/utils/response.utils';
import { Stock } from './entities/stock.entity';
import { DashboardCard } from '../dashboard/interfaces/initial_interface';

@Controller('stocks')
export class StocksController {
  constructor(private readonly stockService: StocksService) {}

  @Roles([
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.MANAGER,
    UserRole.STOREMAN,
  ])
  @UserRolePermissions([UserPermission.STOCK_CREATE])
  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() payload: CreateStockDto,
  ): Promise<ApiResponse<void>> {
    return this.stockService.create(payload, user);
  }

  /**
   * Get paginated current stock balances.
   *
   * GET /stocks
   *
   * This returns CURRENT inventory balances.
   * It does not return the stock movement ledger.
   */
  @Roles([
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.MANAGER,
    UserRole.STOREMAN,
  ])
  @UserRolePermissions([UserPermission.STOCK_READ])
  @Get()
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query() paginationQuery: StockPaginationQueryDto,
  ): Promise<
    ApiResponse<{
      stocks: Stock[];
      meta: PaginationMeta;
    }>
  > {
    return this.stockService.findAll(user, paginationQuery);
  }

  /**
   * Get a single current stock balance.
   *
   * GET /stocks/:id
   */
  @Roles([
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.MANAGER,
    UserRole.STOREMAN,
  ])
  @UserRolePermissions([UserPermission.STOCK_READ])
  @Get(':id')
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<ApiResponse<Stock>> {
    return this.stockService.findOne(id, user);
  }

  /**
   * Get inventory/warehouse metrics.
   *
   * GET /stocks/metrics
   */
  @Roles([
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.MANAGER,
    UserRole.STOREMAN,
  ])
  @UserRolePermissions([UserPermission.STOCK_READ])
  @Get('metrics')
  getWarehouseMetrics(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<DashboardCard[]> {
    return this.stockService.getWarehouseMetrics(user);
  }

  @Roles([
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.MANAGER,
    UserRole.STOREMAN,
  ])
  @UserRolePermissions([UserPermission.STOCK_ADJUST])
  @Patch('adjustment')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Body() payload: UpdateStockDto,
  ): Promise<ApiResponse<void>> {
    return this.stockService.update(payload, user);
  }
}
