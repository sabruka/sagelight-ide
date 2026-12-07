/** Body of an IPC handler whose area is not built yet. */
export function notImplemented(channel: string): never {
  throw new Error(`not implemented: ${channel}`);
}
