import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, ManyToOne, JoinColumn, Index } from 'typeorm';
import { BusinessEntity } from './business.entity';

@Entity('event_log')
@Index('idx_event_log_business_seq', ['business_id', 'server_seq'])
@Index('idx_event_log_device_seq', ['device_id', 'seq'])
export class EventLogEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column('uuid', { unique: true })
  event_id!: string;

  @Column('uuid')
  business_id!: string;

  @Column('varchar', { length: 255 })
  device_id!: string;

  @Column('int')
  seq!: number;

  @Column('varchar', { length: 50 })
  event_type!: string;

  @Column('jsonb')
  payload_json!: object;

  @Column({ type: 'bigint', generated: 'increment' })
  server_seq!: string; // bigint comes as string from pg

  @Column({ type: 'timestamptz' })
  created_at!: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  received_at!: Date;

  @ManyToOne(() => BusinessEntity)
  @JoinColumn({ name: 'business_id' })
  business!: BusinessEntity;
}
