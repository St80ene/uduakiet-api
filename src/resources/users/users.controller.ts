import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseFilePipeBuilder,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';

import { FileInterceptor } from '@nestjs/platform-express';

import { UsersService } from './users.service';
import { ChangeUserRoleDto, CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';

import { UserRole } from '../../common/enum/user_role.enum';

import { User } from './entities/user.entity';

import { ApiResponse } from '../../common/utils/response.utils';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import {
  PaginationMeta,
  UserPaginationQueryDto,
} from '../../common/dto/pagination-query.dto';
import { UserPermission } from '../../common/enum/user_permission.enum';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { UserRolePermissions } from '../../auth/decorators/role_permission.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  /**
   * Create user
   */
  @Roles([UserRole.ADMIN, UserRole.SUPER_ADMIN])
  @UserRolePermissions([UserPermission.USER_CREATE])
  @Post()
  @UseInterceptors(FileInterceptor('profile_image'))
  create(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() createUserDto: CreateUserDto,
    @UploadedFile(
      new ParseFilePipeBuilder()
        .addFileTypeValidator({
          fileType: /(jpg|jpeg|png|webp)$/i,
        })
        .addMaxSizeValidator({
          maxSize: 5 * 1024 * 1024, // 5MB
        })
        .build({
          fileIsRequired: false,
          errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        }),
    )
    file?: Express.Multer.File,
  ): Promise<ApiResponse<User | null>> {
    return this.usersService.create(createUserDto, currentUser, file);
  }

  /**
   * Get users
   */
  @Roles([UserRole.ADMIN, UserRole.SUPER_ADMIN])
  @UserRolePermissions([UserPermission.USER_READ])
  @Get()
  findAll(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Query() query: UserPaginationQueryDto,
  ): Promise<
    ApiResponse<{
      users: User[];
      meta: PaginationMeta;
    }>
  > {
    return this.usersService.findAll(currentUser, query);
  }

  /**
   * Get one user
   */
  @Roles([
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.MANAGER,
    UserRole.CASHIER,
  ])
  @UserRolePermissions([UserPermission.USER_READ])
  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<ApiResponse<User>> {
    return this.usersService.findOne(id);
  }

  /**
   * Update own profile
   */
  @Roles([
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.MANAGER,
    UserRole.CASHIER,
  ])
  @UserRolePermissions([UserPermission.USER_UPDATE])
  @Patch(':id')
  @UseInterceptors(FileInterceptor('profile_image'))
  update(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateUserDto: UpdateUserDto,
    @UploadedFile(
      new ParseFilePipeBuilder()
        .addFileTypeValidator({
          fileType: /(jpg|jpeg|png|webp)$/i,
        })
        .addMaxSizeValidator({
          maxSize: 5 * 1024 * 1024, // 5MB
        })
        .build({
          fileIsRequired: false,
          errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        }),
    )
    file?: Express.Multer.File,
  ): Promise<ApiResponse<User>> {
    return this.usersService.update(id, updateUserDto, currentUser, file);
  }

  /**
   * Change user role
   */
  @Roles([UserRole.ADMIN, UserRole.SUPER_ADMIN])
  @Patch(':id/role')
  changeRole(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeUserRoleDto,
  ): Promise<ApiResponse<void>> {
    return this.usersService.changeRole(id, dto, currentUser);
  }

  /**
   * Deactivate user
   */
  @Roles([UserRole.ADMIN, UserRole.SUPER_ADMIN])
  @UserRolePermissions([UserPermission.USER_UPDATE])
  @Patch(':id/deactivate')
  deactivate(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ApiResponse<void>> {
    return this.usersService.deactivate(id, currentUser);
  }

  /**
   * Activate user
   */
  @Roles([UserRole.ADMIN, UserRole.SUPER_ADMIN])
  @UserRolePermissions([UserPermission.USER_UPDATE])
  @Patch(':id/activate')
  activate(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ApiResponse<void>> {
    return this.usersService.activate(id, currentUser);
  }
}
