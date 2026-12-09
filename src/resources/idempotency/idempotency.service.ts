import { Injectable } from '@nestjs/common';
import { CreateIdempotencyDto } from './dto/create-idempotency.dto';
import { UpdateIdempotencyDto } from './dto/update-idempotency.dto';

@Injectable()
export class IdempotencyService {
  create(createIdempotencyDto: CreateIdempotencyDto) {
    return 'This action adds a new idempotency';
  }

  findAll() {
    return `This action returns all idempotency`;
  }

  findOne(id: number) {
    return `This action returns a #${id} idempotency`;
  }

  update(id: number, updateIdempotencyDto: UpdateIdempotencyDto) {
    return `This action updates a #${id} idempotency`;
  }

  remove(id: number) {
    return `This action removes a #${id} idempotency`;
  }
}
