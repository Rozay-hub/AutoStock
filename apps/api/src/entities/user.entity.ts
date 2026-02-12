import { Entity, PrimaryColumn, Column, CreateDateColumn, UpdateDateColumn, ManyToOne, JoinColumn } from 'typeorm';
import { BusinessEntity } from './business.entity';

@Entity('users')
export class UserEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column('uuid')
  business_id!: string;

  @Column('varchar', { length: 255 })
  full_name!: string;

  @Column('varchar', { length: 255, nullable: true })
  email!: string | null;

  @Column('varchar', { length: 50, nullable: true })
  phone!: string | null;

  @Column('varchar', { length: 255 })
  password_hash!: string;

  @Column('varchar', { length: 20 })
  role!: 'owner' | 'employee';

  @Column({ default: true })
  is_active!: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at!: Date;

  @ManyToOne(() => BusinessEntity)
  @JoinColumn({ name: 'business_id' })
  business!: BusinessEntity;
}
