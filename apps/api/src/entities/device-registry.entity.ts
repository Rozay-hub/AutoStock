import { Entity, PrimaryColumn, Column, CreateDateColumn, ManyToOne, JoinColumn } from 'typeorm';
import { BusinessEntity } from './business.entity';
import { UserEntity } from './user.entity';

@Entity('device_registry')
export class DeviceRegistryEntity {
  @PrimaryColumn('varchar', { length: 255 })
  device_id!: string;

  @Column('uuid')
  business_id!: string;

  @Column('uuid')
  user_id!: string;

  @Column('varchar', { length: 255, nullable: true })
  device_name!: string | null;

  @Column('boolean', { default: false })
  is_revoked!: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  revoked_at!: Date | null;

  @Column('uuid', { nullable: true })
  revoked_by!: string | null;

  @Column({ type: 'timestamptz', default: () => 'NOW()' })
  last_seen_at!: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @ManyToOne(() => BusinessEntity)
  @JoinColumn({ name: 'business_id' })
  business!: BusinessEntity;

  @ManyToOne(() => UserEntity)
  @JoinColumn({ name: 'user_id' })
  user!: UserEntity;
}
