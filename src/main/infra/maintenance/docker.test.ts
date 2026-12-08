import { describe, expect, it } from 'vitest';
import { ExecError, type Exec } from '../github/exec';
import { DockerJanitor } from './docker';

const df = [
  '{"Active":"3","Reclaimable":"50.33GB (96%)","Size":"52.01GB","TotalCount":"62","Type":"Images"}',
  '{"Active":"1","Reclaimable":"0B","Size":"12kB","TotalCount":"4","Type":"Containers"}',
].join('\n');

describe('DockerJanitor', () => {
  it('reads docker system df', async () => {
    const exec: Exec = async () => ({ stdout: df, stderr: '' });
    expect(await new DockerJanitor(exec).usage()).toEqual({
      available: true,
      rows: [
        { type: 'Images', total: 62, active: 3, size: '52.01GB', reclaimable: '50.33GB (96%)' },
        { type: 'Containers', total: 4, active: 1, size: '12kB', reclaimable: '0B' },
      ],
    });
  });

  it('says so when Docker is missing or not running', async () => {
    const missing: Exec = async () => {
      throw new ExecError('spawn docker ENOENT', 'ENOENT', '');
    };
    const stopped: Exec = async () => {
      throw new ExecError('Cannot connect to the Docker daemon at unix:///var/run/docker.sock.', 1, '');
    };
    expect(await new DockerJanitor(missing).usage()).toEqual({ available: false, reason: 'Docker is not installed.' });
    expect(await new DockerJanitor(stopped).usage()).toEqual({
      available: false,
      reason: 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock.',
    });
  });

  it('removes every image no container uses, and returns what Docker says it reclaimed', async () => {
    const calls: string[] = [];
    const exec: Exec = async (file, args) => {
      calls.push(`${file} ${args.join(' ')}`);
      return { stdout: 'Deleted Images:\nuntagged: x\n\nTotal reclaimed space: 1.2GB\n', stderr: '' };
    };
    expect(await new DockerJanitor(exec).pruneImages()).toBe('1.2GB');
    expect(calls).toEqual(['docker image prune --all --force']);
  });
});
