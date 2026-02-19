import { Entity, PrimaryColumn, Column, CreateDateColumn, UpdateDateColumn } from 'typeorm';

@Entity('businesses')
export class BusinessEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column('varchar', { length: 255 })
  name!: string;

  @Column('varchar', { length: 255, nullable: true })
  address_street!: string | null;

  @Column('varchar', { length: 255, nullable: true })
  address_city!: string | null;

  @Column('varchar', { length: 255, nullable: true })
  address_state!: string | null;

  @Column('varchar', { length: 50, nullable: true })
  phone!: string | null;

  @Column('varchar', { length: 255, nullable: true })
  email!: string | null;

  @Column('boolean', { default: false })
  allow_oversell!: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at!: Date;
}
