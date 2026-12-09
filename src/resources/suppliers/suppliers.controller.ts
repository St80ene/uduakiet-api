import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { SuppliersService } from './suppliers.service';
import { CreateSupplierDto } from './dto/create-supplier.dto';
import { UpdateSupplierDto } from './dto/update-supplier.dto';
import { SupplierQueryDto } from './dto/supplier-query.dto';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../../common/enum/user_role.enum';
import { UserPermission } from '../../common/enum/user_permission.enum';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { UserRolePermissions } from '../../auth/decorators/role_permission.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { ApiResponse } from '../../common/utils/response.utils';
import { Supplier } from './entities/supplier.entity';
import { PaginationMeta } from '../../common/dto/pagination-query.dto';
import { DashboardCard } from '../dashboard/interfaces/initial_interface';

@Controller('suppliers')
export class SuppliersController {
  constructor(private readonly suppliersService: SuppliersService) {}

  @Roles([
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.MANAGER,
    UserRole.SUPPLIER,
  ])
  @UserRolePermissions([UserPermission.SUPPLIER_CREATE])
  @Post()
  create(
    @Body() createSupplierDto: CreateSupplierDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ApiResponse<void>> {
    return this.suppliersService.create(createSupplierDto, user.businessId);
  }

  @Roles([
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.MANAGER,
    UserRole.STOREMAN,
  ])
  @UserRolePermissions([UserPermission.SUPPLIER_READ])
  @Get()
  findAll(@Query() query: SupplierQueryDto): Promise<
    ApiResponse<{
      suppliers: Supplier[];
      meta: PaginationMeta;
    }>
  > {
    return this.suppliersService.findAll(query);
  }

  @Roles([UserRole.ADMIN, UserRole.SUPER_ADMIN])
  @UserRolePermissions([UserPermission.SUPPLIER_READ])
  @Get('metrics')
  getSupplierMetrics(): Promise<ApiResponse<DashboardCard[]>> {
    return this.suppliersService.getSupplierMetrics();
  }

  @Roles([
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.MANAGER,
    UserRole.STOREMAN,
  ])
  @UserRolePermissions([UserPermission.SUPPLIER_READ])
  @Get(':id')
  findOne(@Param('id') id: string): Promise<ApiResponse<Supplier>> {
    return this.suppliersService.findOne(id);
  }

  @Roles([
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.MANAGER,
    UserRole.SUPPLIER,
  ])
  @Patch(':id')
  @UserRolePermissions([UserPermission.SUPPLIER_UPDATE])
  update(
    @Param('id') id: string,
    @Body() updateSupplierDto: UpdateSupplierDto,
  ): Promise<ApiResponse<void>> {
    return this.suppliersService.update(id, updateSupplierDto);
  }

  @Roles([UserRole.ADMIN, UserRole.SUPER_ADMIN])
  @UserRolePermissions([UserPermission.SUPPLIER_DELETE])
  @Delete(':id')
  remove(@Param('id') id: string): Promise<ApiResponse<void>> {
    return this.suppliersService.remove(id);
  }
}
