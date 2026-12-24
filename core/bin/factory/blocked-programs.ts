// Programs that reach logins outside the environment: ssh finds an agent through the socket
// in ~/.ssh/config, keyctl reads the keyring of the user. A folder in front of PATH holds
// stand-ins that fail, so other programs that call them (docker -H ssh://…, rsync, scripts)
// fail too. An absolute path such as /usr/bin/ssh gets past it; the deny list covers that.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BLOCKED = ["ssh", "scp", "sftp", "ssh-add", "keyctl"];

/** Create the folder with a failing stand-in per program. */
export function writeBlockedPrograms(folder: string) {
  mkdirSync(folder);
  for (const name of BLOCKED) {
    writeFileSync(join(folder, name), `#!/bin/sh\necho "${name} is not available in a session without a person" >&2\nexit 1\n`, { mode: 0o755 });
  }
}
