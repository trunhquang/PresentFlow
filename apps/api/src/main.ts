import { Pool } from 'pg';
import { buildServer } from './server.js';
import { createOidcVerifier, oidcConfig } from './auth/oidc.js';
import { joinSecret, pruneJoinAttempts } from './auth/credentials.js';
import { AuthService } from './auth/service.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required; no implicit demo database.');
const port = Number(process.env.API_PORT ?? '3001');
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid API_PORT');
const verifier=createOidcVerifier(oidcConfig(process.env));
const joinKey=joinSecret(process.env.JOIN_CODE_HMAC_SECRET);
const enableRoomSessions=process.env.ENABLE_ROOM_SESSION_API==='true';
const pool = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 3000, query_timeout: 3000 });
const auth=new AuthService(pool,verifier);
const { app } = buildServer({ pool, auth, joinKey, enableRoomSessions, logger: true });
if(enableRoomSessions){
  const prune=()=>{void pruneJoinAttempts(pool).catch(()=>app.log.warn('Join rate-limit maintenance failed'));};
  prune();
  const timer=setInterval(prune,60*60*1000);timer.unref();
  app.addHook('onClose',async()=>{clearInterval(timer);});
}
app.addHook('onClose', async () => { await pool.end(); });
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => { void app.close().catch(() => { process.exitCode = 1; }); });
}
try {
  await app.listen({ host: process.env.API_HOST ?? '127.0.0.1', port });
} catch (error) {
  app.log.error(error, 'API startup failed');
  await app.close();
  process.exitCode = 1;
}
