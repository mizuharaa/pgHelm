import { once } from 'node:events';
import { createConnection, createServer, type Socket } from 'node:net';
import { Transform } from 'node:stream';

/** Plaintext PostgreSQL only (ssl:false). Use solely for the transaction under test. */
export async function createCommitResponseLossProxy(upstream: { host: string; port: number }) {
  let resolveObserved!: () => void;
  let rejectObserved!: (error: Error) => void;
  const commitObserved = new Promise<void>((resolve, reject) => {
    resolveObserved = resolve;
    rejectObserved = reject;
  });
  // Cleanup can reject before a test starts awaiting the signal; retain that rejection for its caller.
  void commitObserved.catch(() => undefined);
  const sockets = new Set<Socket>();
  let dropped = false;
  const server = createServer((client) => {
    const backend = createConnection(upstream);
    let buffered: Buffer = Buffer.alloc(0);
    const responses = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        buffered = Buffer.concat([buffered, chunk]);
        while (buffered.length >= 5) {
          const length = buffered.readUInt32BE(1);
          // shortcut: bounded synthetic rows only; use a streaming payload parser above 16 MiB.
          if (length < 4 || length > 16 * 1024 * 1024) {
            callback(new Error('Invalid or oversized PostgreSQL frame; this proxy requires ssl:false'));
            return;
          }
          const frameLength = length + 1;
          if (buffered.length < frameLength) break;
          const frame = buffered.subarray(0, frameLength);
          buffered = buffered.subarray(frameLength);
          // Backend CommandComplete: type C, length including itself, NUL-terminated command tag.
          if (!dropped && frame[0] === 0x43 && frame.subarray(5).equals(Buffer.from('COMMIT\0'))) {
            dropped = true;
            resolveObserved();
            client.destroy();
            backend.destroy();
            callback();
            return;
          }
          this.push(frame);
        }
        callback();
      },
    });
    const fail = (error: Error) => {
      rejectObserved(error);
      client.destroy();
      backend.destroy();
    };
    responses.on('error', fail);
    for (const socket of [client, backend]) {
      sockets.add(socket);
      socket.on('error', fail);
      socket.on('close', () => {
        sockets.delete(socket);
        client.destroy();
        backend.destroy();
        responses.destroy();
      });
    }
    client.pipe(backend);
    backend.pipe(responses).pipe(client);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('Proxy did not bind a TCP port');
  let closing: Promise<void> | undefined;
  return {
    port: address.port,
    commitObserved,
    close(): Promise<void> {
      closing ??= new Promise<void>((resolve, reject) => {
        rejectObserved(new Error('Proxy closed before observing COMMIT'));
        server.close((error) => error ? reject(error) : resolve());
        for (const socket of sockets) socket.destroy();
      });
      return closing;
    },
  };
}
