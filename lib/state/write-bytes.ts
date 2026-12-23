// Writing bytes without following symlinks.
import { closeSync, constants, fstatSync, ftruncateSync, openSync, readSync, writeSync } from "node:fs";

import { ManagedConflict } from "./errors.ts";

/** Write bytes without following symlinks; verify the expected current bytes first. */
export function writeBytes(path: string, expected: Buffer | null, content: Buffer): void {
  const noFollow = constants.O_NOFOLLOW ?? 0;
  const flags =
    expected === null
      ? constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollow
      : constants.O_RDWR | noFollow;
  const descriptor = openSync(path, flags, 0o644);
  try {
    if (expected !== null) {
      const size = fstatSync(descriptor).size;
      const current = Buffer.alloc(size);
      let offset = 0;
      while (offset < size) {
        const read = readSync(descriptor, current, offset, size - offset, offset);
        if (read === 0) break;
        offset += read;
      }
      if (!current.subarray(0, offset).equals(expected)) {
        throw new ManagedConflict(`file changed immediately before write: ${path}`);
      }
      ftruncateSync(descriptor, 0);
    }
    let written = 0;
    while (written < content.length) {
      written += writeSync(descriptor, content, written, content.length - written, written);
    }
  } finally {
    closeSync(descriptor);
  }
}
