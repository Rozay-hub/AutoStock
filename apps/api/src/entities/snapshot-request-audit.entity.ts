import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('snapshot_request_audit')
@Index('idx_snapshot_request_audit_business_domain_created', ['business_id', 'domain', 'created_at'])
@Index('idx_snapshot_request_audit_business_status_created', ['business_id', 'status', 'created_at'])
export class SnapshotRequestAuditEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column('uuid')
  business_id!: string;

  @Column('varchar', { length: 32 })
  domain!: string;

  @Column('varchar', { length: 32 })
  status!: 'success' | 'error';

  @Column('varchar', { length: 64, nullable: true })
  since_cursor!: string | null;

  @Column('varchar', { length: 64, nullable: true })
  requested_version!: string | null;

  @Column('varchar', { length: 64, nullable: true })
  resolved_version!: string | null;

  @Column('varchar', { length: 64, nullable: true })
  response_cursor!: string | null;

  @Column('int', { nullable: true })
  row_count!: number | null;

  @Column('varchar', { length: 128, nullable: true })
  checksum!: string | null;

  @Column('int')
  duration_ms!: number;

  @Column('varchar', { length: 64, nullable: true })
  error_type!: string | null;

  @Column('text', { nullable: true })
  error_message!: string | null;

  @Column('text', { nullable: true })
  stack_trace!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;
}

