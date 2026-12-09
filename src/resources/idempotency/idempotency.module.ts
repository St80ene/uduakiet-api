import { Module } from '@nestjs/common';
import { IdempotencyService } from './idempotency.service';
import { IdempotencyController } from './idempotency.controller';

@Module({
  controllers: [IdempotencyController],
  providers: [IdempotencyService],
})
export class IdempotencyModule {}
