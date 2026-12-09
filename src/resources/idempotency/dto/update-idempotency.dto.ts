import { PartialType } from '@nestjs/mapped-types';
import { CreateIdempotencyDto } from './create-idempotency.dto';

export class UpdateIdempotencyDto extends PartialType(CreateIdempotencyDto) {}
