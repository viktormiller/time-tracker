import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { loadSecret } from '../utils/secrets';

export const credentialProviders = ['TEMPO', 'TOGGL', 'CLOCKIFY', 'JIRA'] as const;
export type CredentialProvider = typeof credentialProviders[number];
export type ProviderCredential = { token: string; revision: string };

function encryptionKey(): Buffer {
  const file = process.env.PROVIDER_TOKEN_KEY_FILE || path.resolve('secrets/provider_token_key');
  const key = readFileSync(file, 'utf8').trim();
  if (!/^[0-9a-f]{64}$/i.test(key)) throw new Error('Ungültiger Provider-Verschlüsselungsschlüssel.');
  return Buffer.from(key, 'hex');
}

// v1 | 96-bit nonce | 128-bit GCM tag | ciphertext.
// Authenticating the provider name also prevents moving ciphertext between rows.
function seal(provider: CredentialProvider, token: string): Buffer {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), nonce);
  cipher.setAAD(Buffer.from('provider-token:v1:' + provider));
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from([1]), nonce, cipher.getAuthTag(), ciphertext]);
}

export async function getCredential(prisma: PrismaClient, provider: CredentialProvider): Promise<ProviderCredential | undefined> {
  const row = await prisma.providerCredential.findUnique({ where: { provider } });
  if (!row) return undefined;

  const sealed = row.sealed;
  if (sealed[0] !== 1 || sealed.length <= 29) throw new Error('Ungültiges Token-Format.');
  const nonce = sealed.subarray(1, 13);
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), nonce);
  decipher.setAAD(Buffer.from('provider-token:v1:' + provider));
  decipher.setAuthTag(sealed.subarray(13, 29));
  const token = Buffer.concat([decipher.update(sealed.subarray(29)), decipher.final()]).toString('utf8');
  return { token, revision: nonce.toString('hex') };
}

export async function saveCredential(prisma: PrismaClient, provider: CredentialProvider, token: string) {
  const sealed = seal(provider, token);
  await prisma.providerCredential.upsert({
    where: { provider }, create: { provider, sealed }, update: { sealed }
  });
}

export async function importLegacyCredentials(prisma: PrismaClient) {
  for (const provider of credentialProviders) {
    if (await prisma.providerCredential.findUnique({ where: { provider }, select: { provider: true } })) continue;
    const token = loadSecret(provider.toLowerCase() + '_api_token', { required: false })?.trim();
    if (token) {
      // A concurrent startup or settings write always wins over a legacy import.
      await prisma.providerCredential.createMany({ data: [{ provider, sealed: seal(provider, token) }], skipDuplicates: true });
    }
  }
}
