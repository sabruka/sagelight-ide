import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { ignoreBrokenPipes } from './broken-pipe';

function errorWithCode(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`write ${code}`), { code });
}

describe('ignoreBrokenPipes', () => {
  it('swallows EPIPE on every stream', () => {
    const out = new EventEmitter();
    const err = new EventEmitter();
    ignoreBrokenPipes([out, err] as unknown as NodeJS.WritableStream[]);
    expect(() => out.emit('error', errorWithCode('EPIPE'))).not.toThrow();
    expect(() => err.emit('error', errorWithCode('EPIPE'))).not.toThrow();
  });

  it('rethrows any other error', () => {
    const out = new EventEmitter();
    ignoreBrokenPipes([out as unknown as NodeJS.WritableStream]);
    expect(() => out.emit('error', errorWithCode('EACCES'))).toThrow('write EACCES');
  });
});
