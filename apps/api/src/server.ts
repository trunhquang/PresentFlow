import Fastify from 'fastify';
import { Server as SocketServer, type Socket } from 'socket.io';
import type { Pool } from 'pg';

export interface ServerOptions {
  pool?: Pool;
  // Inject only a verified authentication adapter in later features. Absent => deny.
  authenticateSocket?: (socket: Socket) => Promise<boolean>;
  logger?: boolean;
}

export function buildServer(options: ServerOptions = {}) {
  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 64 * 1024 });
  const io = new SocketServer(app.server, {
    serveClient: false,
    transports: ['websocket'],
    maxHttpBufferSize: 64 * 1024,
  });
  io.use(async (socket, next) => {
    try {
      if (!options.authenticateSocket || !(await options.authenticateSocket(socket))) {
        return next(new Error('UNAUTHORIZED'));
      }
      next();
    } catch {
      next(new Error('UNAUTHORIZED'));
    }
  });
  // Foundation compatibility only. No room subscription, data or command events yet.
  io.on('connection', socket => socket.emit('foundation.connected', { version: 'v1' }));
  app.addHook('preClose', async () => {
    io.disconnectSockets(true);
    io.engine.close();
  });
  app.get('/healthz', {
    schema: { response: { 200: {
      type: 'object', additionalProperties: false,
      required: ['status','service'],
      properties: { status: { type: 'string', const: 'ok' }, service: { type: 'string', const: 'presentflow-api' } }
    } } }
  }, async () => ({ status: 'ok', service: 'presentflow-api' }));
  app.get('/readyz', async (_request, reply) => {
    try {
      if (!options.pool) throw new Error('database not configured');
      await options.pool.query('SELECT 1');
      return { status: 'ready' };
    } catch {
      return reply.code(503).send({ status: 'not_ready' });
    }
  });
  return { app, io };
}
