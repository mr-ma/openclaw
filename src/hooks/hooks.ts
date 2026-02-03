export * from "./internal-hooks.js";

export type HookEventType = import("./internal-hooks.js").InternalHookEventType;
export type HookEvent = import("./internal-hooks.js").InternalHookEvent;
export type HookHandler = import("./internal-hooks.js").InternalHookHandler;
export type MessageHookResult = import("./internal-hooks.js").MessageHookResult;
export type MessageReceivedContext = import("./internal-hooks.js").MessageReceivedContext;
export type MessageHookHandler = import("./internal-hooks.js").MessageHookHandler;

export {
  registerInternalHook as registerHook,
  unregisterInternalHook as unregisterHook,
  clearInternalHooks as clearHooks,
  getRegisteredEventKeys as getRegisteredHookEventKeys,
  triggerInternalHook as triggerHook,
  createInternalHookEvent as createHookEvent,
  // Message hook exports
  registerMessageHook,
  unregisterMessageHook,
  triggerMessageReceivedHook,
  hasMessageHooks,
} from "./internal-hooks.js";
