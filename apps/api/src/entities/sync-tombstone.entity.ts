import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

@Entity('sync_tombstones')
@Index('idx_sync_tombstones_business_domain_seq', ['business_id', 'domain', 'server_seq'])
@Index('idx_sync_tombstones_business_entity', ['business_id', 'entity_type', 'entity_id'])
export class SyncTombstoneEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column('uuid')
  business_id!: string;

  @Column('varchar', { length: 64 })
  domain!: string;

  @Column('varchar', { length: 64 })
  entity_type!: string;

  @Column('varchar', { length: 128 })
  entity_id!: string;

  @Column({ type: 'timestamptz' })
  deleted_at!: Date;

  @Column({ type: 'bigint' })
  server_seq!: string;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;
}
