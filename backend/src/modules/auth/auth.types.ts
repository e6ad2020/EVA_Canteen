import { fromMinorUnits } from '../../shared/money.js';

export const USER_ROLES = ['student', 'staff', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const PROFILE_PICS = ['pic1', 'pic2', 'pic3'] as const;
export type ProfilePic = (typeof PROFILE_PICS)[number];

export interface AuthUserRecord {
  id: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  profilePic: string;
  balanceMinor: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface AuthUserDto {
  id: string;
  email: string;
  role: UserRole;
  profilePic: string;
  balanceMinor: number;
  balance: number;
  isActive: boolean;
  createdAt: string;
}

export interface AuthTokensDto {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
}

export interface RequestContext {
  ipAddress?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
}

export interface CreateStudentUserInput {
  email: string;
  passwordHash: string;
  profilePic: ProfilePic;
}

export interface CreateRefreshTokenInput {
  userId: string;
  familyId: string;
  tokenHash: string;
  expiresAt: Date;
  userAgent?: string | null;
  ipAddress?: string | null;
}

export interface RotateRefreshTokenInput {
  currentTokenHash: string;
  nextTokenHash: string;
  nextExpiresAt: Date;
  now: Date;
  userAgent?: string | null;
  ipAddress?: string | null;
  requestId?: string | null;
}

export type RefreshRotationOutcome =
  | { status: 'rotated'; user: AuthUserRecord; familyId: string }
  | { status: 'not_found' }
  | { status: 'expired'; userId: string; familyId: string }
  | { status: 'reuse_detected'; userId: string; familyId: string; revokedCount: number }
  | { status: 'user_disabled'; userId: string; familyId: string };

export interface RevokeFamilyResult {
  found: boolean;
  userId?: string;
  familyId?: string;
  revokedCount: number;
}

export interface UpdateUserProfileAndPasswordInput {
  userId: string;
  profilePic?: ProfilePic;
  passwordHash?: string;
  keepTokenHash?: string;
  now: Date;
}

export interface UpdateUserProfileAndPasswordResult {
  user: AuthUserRecord | null;
  revokedSessionsCount: number;
}

export interface AuthRepository {
  findUserByEmail(email: string): Promise<AuthUserRecord | null>;
  findUserById(id: string): Promise<AuthUserRecord | null>;
  createStudentUser(input: CreateStudentUserInput): Promise<AuthUserRecord>;
  createRefreshToken(input: CreateRefreshTokenInput): Promise<void>;
  rotateRefreshToken(input: RotateRefreshTokenInput): Promise<RefreshRotationOutcome>;
  revokeFamilyByTokenHash(tokenHash: string, expectedUserId?: string): Promise<RevokeFamilyResult>;
  revokeAllUserRefreshTokens(userId: string): Promise<number>;
  updateUserProfileAndPassword(
    input: UpdateUserProfileAndPasswordInput,
  ): Promise<UpdateUserProfileAndPasswordResult>;
}

export function toAuthUserDto(record: AuthUserRecord): AuthUserDto {
  return {
    id: record.id,
    email: record.email,
    role: record.role,
    profilePic: record.profilePic,
    balanceMinor: record.balanceMinor,
    balance: fromMinorUnits(record.balanceMinor),
    isActive: record.isActive,
    createdAt: record.createdAt.toISOString(),
  };
}
