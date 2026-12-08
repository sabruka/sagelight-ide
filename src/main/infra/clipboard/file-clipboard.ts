import { writeFile } from 'node:fs/promises';
import type { Clipboard, ClipboardContent } from '../../domain/ports';

/** Keeps the last copy in a JSON file: end-to-end tests read it, and the owner's clipboard stays untouched. */
export class FileClipboard implements Clipboard {
  constructor(private readonly path: string) {}

  async write(content: ClipboardContent): Promise<void> {
    await writeFile(this.path, JSON.stringify(content));
  }
}
