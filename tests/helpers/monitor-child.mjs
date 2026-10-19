import { once } from 'node:events';

process.send({ event: 'ready' });
await once(process, 'message');
// Windows IPC exercises the actual CLI shutdown handler, not POSIX signal delivery.
process.on('message', () => { process.disconnect(); process.emit('SIGTERM'); });
process.argv[2] = 'monitor';
await import('../../dist/cli.js');
