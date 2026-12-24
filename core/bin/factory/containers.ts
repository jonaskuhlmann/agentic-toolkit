// Removes what a session started with Docker Compose. Containers belong to the Docker
// service, so ending the processes of a session does not end them. Compose labels all it
// creates with the project name, and every session has its own. Not found: docker run
// without Compose, and a project name set with -p.

import { spawn, spawnSync } from "node:child_process";

import { errorMessage } from "../shared/errors.ts";
import { SESSION_VARIABLE } from "./command.ts";

const TIMEOUT_MS = 30_000;

// One script for both ways to run it. Volumes hold only data of this session: external ones
// do not carry the label.
const SCRIPT = `
command -v docker >/dev/null || exit 0
set -e
label="label=com.docker.compose.project=$1"
ids=$(docker ps -aq --filter "$label"); [ -z "$ids" ] || docker rm -f -v $ids
ids=$(docker network ls -q --filter "$label"); [ -z "$ids" ] || docker network rm $ids
ids=$(docker volume ls -q --filter "$label"); [ -z "$ids" ] || docker volume rm $ids
`;

type SessionEnv = Record<string, string>;

/** The environment of the session, so that both talk to the same Docker service. */
function call(env: SessionEnv) {
  const { [SESSION_VARIABLE]: _key, ...rest } = env;
  return { args: ["-c", SCRIPT, "sh", env.COMPOSE_PROJECT_NAME], env: rest };
}

/** Remove containers, networks and volumes of the session; returns the problem, or null. */
export function removeContainers(sessionEnv: SessionEnv): Promise<string | null> {
  const { args, env } = call(sessionEnv);
  return new Promise((done) => {
    let stderr = "";
    const child = spawn("sh", args, { env, stdio: ["ignore", "ignore", "pipe"], timeout: TIMEOUT_MS });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
    child.once("error", (error) => done(errorMessage(error)));
    child.once("exit", (code, signal) => {
      // Not "close": a docker process that hangs would hold the pipe open.
      child.stderr.destroy();
      done(code === 0 ? null : stderr.trim().slice(0, 300) || `ended with ${signal ?? `exit ${code}`}`);
    });
  });
}

/** The same, blocking: for the exit event of the caller. */
export function removeContainersNow(sessionEnv: SessionEnv) {
  const { args, env } = call(sessionEnv);
  spawnSync("sh", args, { env, stdio: "ignore", timeout: TIMEOUT_MS });
}
