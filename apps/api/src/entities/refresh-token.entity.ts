import { Entity, PrimaryColumn, Column, CreateDateColumn, Index, ManyToOne, JoinColumn } from 'typeorm';
import { UserEntity } from './user.entity';

@Entity('refresh_tokens')
export class RefreshTokenEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column('uuid')
  user_id!: string;

  @Column('varchar', { length: 255 })
  token_hash!: string;

  // First 16 chars of the plain token — used for fast pre-filter before bcrypt compare
  @Index()
  @Column('varchar', { length: 16, nullable: true })
  token_prefix!: string | null;

  @Index()
  @Column('varchar', { length: 255 })
  device_id!: string;

  @Column({ type: 'timestamptz' })
  expires_at!: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: UserEntity;
}
