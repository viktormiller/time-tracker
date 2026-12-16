import { defineConfig } from 'vitest/config';

// Database tests: run against the throwaway PostgreSQL of docker-compose.test.yml.
// Start them with `npm run test:db`, which starts the container and applies the
// migrations first. All secrets here are test values.
export const TEST_DATABASE_URL = 'postgresql://vtt_test:vtt_test@127.0.0.1:55432/vtt_test';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.db.test.ts'],
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DATABASE_URL,
      JWT_SECRET: 'test-jwt-secret-for-database-tests-only-0123456789',
      SESSION_SECRET: '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff',
      ADMIN_USER: 'admin',
      // bcrypt hash of the test password "test-password"
      ADMIN_PASSWORD_HASH: '$2b$04$vCo0M4qkDV5HpYghnaP6/ufUVSs5fLsTET3JL2nfon.Lx1gyo0ejW',
      FRONTEND_URL: 'http://localhost:5173',
    },
  },
});
