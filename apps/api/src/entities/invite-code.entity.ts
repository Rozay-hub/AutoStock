import { Entity, PrimaryColumn, Column, CreateDateColumn, ManyToOne, JoinColumn } from 'typeorm';
import { BusinessEntity } from './business.entity';
import { UserEntity } from './user.entity';

@Entity('invite_codes')
export class InviteCodeEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column('uuid')
  business_id!: string;

  @Column('varchar', { length: 20, unique: true })
  code!: string;

  @Column('uuid', { nullable: true })
  used_by!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  expires_at!: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @ManyToOne(() => BusinessEntity)
  @JoinColumn({ name: 'business_id' })
  business!: BusinessEntity;

  @ManyToOne(() => UserEntity, { nullable: true })
  @JoinColumn({ name: 'used_by' })
  used_by_user!: UserEntity | null;
}
