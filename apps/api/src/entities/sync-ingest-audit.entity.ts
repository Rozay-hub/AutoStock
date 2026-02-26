import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('sync_ingest_audit')
@Index('idx_sync_ingest_audit_business_created', ['business_id', 'created_at'])
@Index('idx_sync_ingest_audit_business_event_type_created', ['business_id', 'event_type', 'created_at'])
@Index('idx_sync_ingest_audit_business_status_created', ['business_id', 'status', 'created_at'])
export class SyncIngestAuditEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column('uuid')
  business_id!: string;

  @Column('varchar', { length: 255 })
  device_id!: string;

  @Column('uuid')
  event_id!: string;

  @Column('varchar', { length: 64 })
  event_type!: string;

  @Column('varchar', { length: 32 })
  status!: 'applied' | 'duplicate' | 'rejected' | 'conflict';

  @Column('varchar', { length: 64, nullable: true })
  error_code!: string | null;

  @Column('text', { nullable: true })
  error_message!: string | null;

  @Column('text', { nullable: true })
  stack_trace!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;
}

