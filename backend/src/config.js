import 'dotenv/config';

const isTest = process.env.NODE_ENV === 'test';
export const config = {
  port: Number(process.env.PORT || 4000),
  databaseUrl: process.env.DATABASE_URL || 'postgres://iha:iha@localhost:5432/iha_tms',
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '12h',
  corsOrigin: (process.env.CORS_ORIGIN || 'http://localhost:5173').split(','),
  uploadDir: process.env.UPLOAD_DIR || './uploads',
  isTest,
};
if (!config.jwtSecret || config.jwtSecret.length < 16) {
  if (config.isTest) config.jwtSecret = 'test-secret-test-secret';
  else throw new Error('JWT_SECRET must be set (min 16 chars) — see .env.example');
}
