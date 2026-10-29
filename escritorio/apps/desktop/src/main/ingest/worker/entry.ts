// Entry of the ingestion worker_thread (built to dist/main/ingest-worker.mjs; tests load this .ts directly, Node 24
// strips the types). The database handle, the redact and the whole ingestion live here, off the main event loop
// (REC-02, SR-047). Talks to the main only through the MessagePort received in `workerData`, validating everything it
// receives (SR-078); the main validates everything this side sends.
import { MessagePort, workerData } from 'node:worker_threads';

import { problem } from '@escritorio/contracts';

import { HEARTBEAT_EVERY_MS } from '../constants.ts';
import { createEngine, type Engine, type EngineHost } from '../engine.ts';
import { createKnownSecretsApplier } from '../known-secrets.ts';
import { MainToWorkerSchema, type WorkerToMain } from '../protocol.ts';

function portOf(data: unknown): MessagePort | null {
  if (typeof data !== 'object' || data === null) return null;
  const port = (data as { port?: unknown }).port;
  return port instanceof MessagePort ? port : null;
}

const port = portOf(workerData);
if (port === null) {
  // Started without the channel: nothing can be reported; exit with a distinct code.
  process.exit(4);
}
const channel: MessagePort = port;

function send(message: WorkerToMain): void {
  try {
    channel.postMessage(message);
  } catch {
    // A message that cannot be cloned is a bug; the watchdog notices a silent worker.
  }
}

const host: EngineHost = {
  ingested: (batch) => {
    send({ t: 'ingested', events: [...batch.events], sessionIds: [...batch.sessionIds] });
  },
  targetsEnded: (targets) => {
    send({
      t: 'ended',
      targets: targets.map((x) => ({ sessionId: x.sessionId, agentId: x.agentId })),
    });
  },
  state: (view) => {
    send({ t: 'state', state: { ...view } });
  },
  warn: (code) => {
    send({ t: 'warn', code });
  },
  busy: (job, ranges) => {
    send({ t: 'busy', job, ranges: ranges.map((r) => ({ ...r })) });
  },
  idle: () => {
    send({ t: 'idle' });
  },
  submitAck: (seq) => {
    send({ t: 'ack', seq });
  },
};

const knownSecrets = createKnownSecretsApplier((code) => {
  send({ t: 'warn', code });
});

let engine: Engine | null = null;
let stopping = false;

const heartbeat = setInterval(() => {
  send({ t: 'heartbeat' });
}, HEARTBEAT_EVERY_MS);

channel.on('message', (raw: unknown) => {
  const parsed = MainToWorkerSchema.safeParse(raw);
  if (!parsed.success) {
    send({ t: 'warn', code: 'worker_message_invalid' });
    return;
  }
  const message = parsed.data;
  switch (message.t) {
    case 'init': {
      if (engine !== null) return;
      // SR-065: the worker's redact registry learns the known secrets before the first line is read.
      knownSecrets.apply(message.secrets);
      engine = createEngine(
        {
          dataDir: message.dataDir,
          // USO-01: present only when the main accepted the hooks folder (the engine checks it again at start).
          ...(message.hooksDir === undefined ? {} : { hooksDir: message.hooksDir }),
          ...(message.packagesDir === undefined ? {} : { packagesDir: message.packagesDir }),
          databasePath: message.databasePath,
          ...(message.migrationsDir === undefined ? {} : { migrationsDir: message.migrationsDir }),
          quarantine: message.quarantine,
        },
        host,
      );
      void engine.start().then(
        () => {
          send({ t: 'ready' });
        },
        () => {
          send({ t: 'warn', code: 'engine_start_failed' });
          send({ t: 'ready' });
        },
      );
      return;
    }
    case 'secrets':
      knownSecrets.apply(message.secrets);
      return;
    case 'submit':
      engine?.submit(message.events, message.origin, message.seq);
      return;
    case 'query': {
      const result =
        engine === null
          ? { ok: false as const, error: problem('HOST_UNAVAILABLE') }
          : engine.query(message.method, message.input);
      send({ t: 'reply', id: message.id, result });
      return;
    }
    case 'stop': {
      if (stopping) return;
      stopping = true;
      const done = (): void => {
        clearInterval(heartbeat);
        send({ t: 'stopped' });
        channel.close();
      };
      if (engine === null) done();
      else void engine.stop().then(done, done);
      return;
    }
  }
});
