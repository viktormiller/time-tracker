import { createHash, randomBytes } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { CatalogError } from './catalog.service';

export const TOKEN_PREFIX = 'vttd_';

/** `vttd_` plus 43 characters of base64url (32 random bytes, no padding). */
export const TOKEN_FORMAT = /^vttd_[A-Za-z0-9_-]{43}$/;

/** A new plain device token. It is shown once and never stored. */
export function generateToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString('base64url');
}

/** The stored form of a device token: SHA-256, lowercase hex. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** A device as the owner's device list shows it. Tokens and hashes never leave the server. */
export interface DeviceView {
  id: string;
  name: string;
  mac_bound: boolean;
  created_at: string;
  last_seen_at: string | null;
  token_active: boolean;
  measurements_only?: true;
}

const withActiveToken = {
  tokens: { where: { revokedAt: null }, select: { id: true }, take: 1 },
} satisfies Prisma.DeviceInclude;

type DeviceWithActiveToken = Prisma.DeviceGetPayload<{ include: typeof withActiveToken }>;

function present(device: DeviceWithActiveToken): DeviceView {
  return {
    id: device.id,
    name: device.name,
    mac_bound: device.macId !== null,
    created_at: device.createdAt.toISOString(),
    last_seen_at: device.lastSeenAt ? device.lastSeenAt.toISOString() : null,
    token_active: device.tokens.length > 0,
    ...(device.measurementsOnly ? { measurements_only: true as const } : {}),
  };
}

function notFound(): CatalogError {
  return new CatalogError(404, 'not_found', 'Device not found');
}

/**
 * Revokes the device's active token and creates a new one in the caller's
 * transaction. The row lock on the device serializes concurrent issues, so a
 * device never ends up with two active tokens.
 */
async function issueTokenIn(tx: Prisma.TransactionClient, deviceId: string): Promise<string> {
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "Device" WHERE "id" = ${deviceId} FOR UPDATE`;
  if (locked.length === 0) throw notFound();

  await tx.deviceToken.updateMany({
    where: { deviceId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  const token = generateToken();
  await tx.deviceToken.create({ data: { deviceId, tokenHash: hashToken(token) } });
  return token;
}

/** Revokes the device's active token and returns a new plain token (once). */
export async function issueToken(prisma: PrismaClient, deviceId: string): Promise<string> {
  return prisma.$transaction((tx) => issueTokenIn(tx, deviceId));
}

export async function listDevices(prisma: PrismaClient): Promise<DeviceView[]> {
  const devices = await prisma.device.findMany({
    include: withActiveToken,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  return devices.map(present);
}

/** Creates a device together with its first token. */
export async function createDevice(
  prisma: PrismaClient,
  name: string,
  measurementsOnly = false
): Promise<{ device: DeviceView; token: string }> {
  return prisma.$transaction(async (tx) => {
    const created = await tx.device.create({ data: { name, measurementsOnly } });
    const token = await issueTokenIn(tx, created.id);
    const device = await tx.device.findUniqueOrThrow({ where: { id: created.id }, include: withActiveToken });
    return { device: present(device), token };
  });
}

export async function renameDevice(prisma: PrismaClient, id: string, name: string): Promise<DeviceView> {
  const { count } = await prisma.device.updateMany({ where: { id }, data: { name } });
  if (count === 0) throw notFound();
  return present(await prisma.device.findUniqueOrThrow({ where: { id }, include: withActiveToken }));
}

/** Revokes the device's active token and keeps the device. Idempotent. */
export async function revokeDevice(prisma: PrismaClient, id: string): Promise<DeviceView> {
  const exists = await prisma.device.findUnique({ where: { id }, select: { id: true } });
  if (!exists) throw notFound();
  await prisma.deviceToken.updateMany({
    where: { deviceId: id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return present(await prisma.device.findUniqueOrThrow({ where: { id }, include: withActiveToken }));
}
