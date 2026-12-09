import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { AuditLogsService } from './audit_logs.service';
import { AuditLogQueryDto } from './dto/auditlog_query.dto';
import { UserRolePermissions } from '../../../auth/decorators/role_permission.decorator';
import { Roles } from '../../../auth/decorators/roles.decorator';
import { UserPermission } from '../../../common/enum/user_permission.enum';
import { UserRole } from '../../../common/enum/user_role.enum';
import { ApiResponse } from '../../../common/utils/response.utils';
import { PaginationMeta } from '../../../common/dto/pagination-query.dto';
import { AuditLog } from './entities/audit_log.entity';

@Controller('audit-logs')
export class AuditLogsController {
  constructor(private readonly auditLogsService: AuditLogsService) {}

  @Roles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MANAGER])
  @UserRolePermissions([UserPermission.AUDIT_LOG_READ])
  @Get()
  findAll(@Query() query: AuditLogQueryDto): Promise<
    ApiResponse<{
      audit_logs: AuditLog[];
      meta: PaginationMeta;
    }>
  > {
    return this.auditLogsService.findAll(query);
  }

  @Roles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MANAGER])
  @UserRolePermissions([UserPermission.AUDIT_LOG_READ])
  @Get(':id')
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ApiResponse<AuditLog>> {
    return this.auditLogsService.findOne(id);
  }
}
