import { once } from 'node:events';

process.send({ event: 'ready' });
await once(process, 'message');
// Windows IPC exercises Node's registered shutdown handler, not POSIX signal delivery.
process.on('message', () => { process.disconnect(); process.emit('SIGTERM'); });
process.argv[2] = 'watchdog';
await import('../../dist/cli.js');
