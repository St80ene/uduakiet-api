import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export enum IdempotencyStatus {
  PENDING = 'PENDING',
  COMPLETED = 'COMPLETED',
}

@Entity({ name: 'idempotencies' })
@Index(
  'UQ_idempotencies_endpoint_business_id',
  ['business_id', 'idempotency_key', 'endpoint'], // makes searches fast, thereby making notification delivery fast
  { unique: true },
)
export class Idempotency extends BaseEntity {
  constructor(props?: Partial<Idempotency>) {
    super();
    if (props) {
      Object.assign(this, props);
    }
  }

  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({
    type: 'varchar',
    length: 100,
  })
  business_id!: string;

  @Column({
    type: 'varchar',
    length: 36,
  })
  idempotency_key!: string;

  @Column({
    type: 'varchar',
    length: 100,
    default: IdempotencyStatus.PENDING,
  })
  status!: IdempotencyStatus;

  @Column({
    type: 'varchar',
    length: 250,
  })
  endpoint!: string;

  @Column({
    type: 'varchar',
    length: 250,
  })
  operation!: string;

  @Column({
    type: 'varchar',
    length: 250,
    nullable: false,
  })
  payload_hash!: string;

  @Column({
    type: 'json',
    nullable: true,
  })
  response_body!: Record<string, unknown> | null;

  @Column({
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  http_method!: string;

  @Column({
    type: 'varchar',
    length: 50,
  })
  response_status!: string;

  @CreateDateColumn({
    type: 'datetime',
    default: () => 'CURRENT_TIMESTAMP',
  })
  created_at!: Date;

  @UpdateDateColumn({
    type: 'datetime',
    default: () => 'CURRENT_TIMESTAMP',
    onUpdate: 'CURRENT_TIMESTAMP',
  })
  updated_at!: Date;
}
