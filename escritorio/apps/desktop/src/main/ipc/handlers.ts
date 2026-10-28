// The handler table: one handler per `invoke` method of IPC_CONTRACT (the type makes a missing one a compile error,
// and register.test.ts checks the runtime set against the contract).
import type { IpcContext } from './context.ts';
import type { Handlers } from './handler-types.ts';
import { createControlHandlers } from './handlers-control.ts';
import { createDataHandlers } from './handlers-data.ts';
import { createHostedHandlers } from './handlers-hosted.ts';
import { createSettingsHandlers } from './handlers-settings.ts';

export function createHandlers(ctx: IpcContext): Handlers {
  return {
    ...createDataHandlers(ctx),
    ...createControlHandlers(ctx),
    ...createHostedHandlers(ctx),
    ...createSettingsHandlers(ctx),
  };
}
