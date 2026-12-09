/**
 * When the terminal that launched the app goes away, stdout/stderr close and the next console call emits an 'error'
 * (EPIPE) that nothing listens for, so Electron shows an "Uncaught Exception" dialog on every log line. Ignore EPIPE:
 * the logs have nowhere to go. Rethrow anything else so real problems still surface.
 */
export function ignoreBrokenPipes(streams: readonly NodeJS.WritableStream[]): void {
  for (const stream of streams) {
    stream.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EPIPE') return;
      throw error;
    });
  }
}
