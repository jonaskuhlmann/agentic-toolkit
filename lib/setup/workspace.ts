// The workspace root and its repository list.
import type { Out } from "../../core/bin/shared/output.ts";
import type { RepositoryEntry, WorkspaceConfig } from "../../core/bin/workspace/config.ts";
import { expandHome, isWithin, resolveLoose } from "../profiles.ts";
import { RerunError, describeRemoval, removeRepositories } from "../rerun.ts";
import {
  WORKSPACE_CONFIG_PATH,
  defaultRoot,
  documentationEntry,
  mergeRepositories,
  parseRepositoryFlag,
  readWorkspace,
  roleChangePlan,
  selfRepository,
  targetRepository,
} from "../workspace-config.ts";
import type { Preferences } from "../state/preferences.ts";
import type { Ui } from "../ui/index.ts";
import type { SetupArgs } from "./args.ts";
import { CliError } from "./errors.ts";
import { askPrimaryRole, promptRepository, showWorkspaceIntro } from "./prompts.ts";

/** A clone that moves between repos/ and refs/ after the apply. */
export type RoleMove = { name: string; from: string; to: string };

/** The workspace root and repository list a setup works with. */
export type WorkspaceSettings = {
  root: string;
  repositories: RepositoryEntry[];
  indexFile: string | undefined;
  /** The workspace.json found before this setup, if any. */
  previous: WorkspaceConfig | null;
  roleMoves: RoleMove[];
};

/** True when the workspace root is the target itself (root layout). */
export function sameDirectory(left: string, right: string): boolean {
  return resolveLoose(left) === resolveLoose(right);
}

/**
 * Resolve the workspace root (personal) and the repository list (shared workspace.json).
 * The list starts with an existing workspace.json, else the target as own repository;
 * --workspace-repo replaces or adds entries. Interactive first setup asks for more.
 * An existing list without flags is kept without a question.
 */
export async function workspaceSettings(
  root: string,
  preferences: Preferences,
  args: SetupArgs,
  ui: Ui,
  out: Out,
): Promise<WorkspaceSettings> {
  const saved = preferences.worktree_location === "workspace" ? preferences.workspace_root : undefined;
  const given = args.workspaceRoot || saved;
  const proposed = defaultRoot(root);
  const existing = readWorkspace(root);
  // First workspace setup in an existing repository: the introduction and the role
  // question come before the workspace root question (D3).
  let askedRole = args.assumedPrimaryRole;
  if (!existing && !args.nonInteractive && !args.introShown && !args.convert) showWorkspaceIntro(ui);
  if (!existing && !args.primaryRole && askedRole === undefined) askedRole = await askPrimaryRole(existing, args, ui);
  const answer = given || (args.nonInteractive
    ? proposed
    : await ui.input({ message: "workspace root", initial: proposed ?? undefined }));
  if (!answer) throw new CliError("missing required value: workspace root (pass --workspace-root)");
  const workspaceRoot = resolveLoose(expandHome(answer));
  // The workspace root may be the target itself when the target is the Documentation Repo
  // (root layout); any other root inside the target stays an error, also for own repositories.
  const rootLayout = sameDirectory(workspaceRoot, root);
  if (rootLayout) {
    const documentationRole = existing
      ? Boolean(documentationEntry(existing.repositories)) || (Boolean(args.convert) && args.primaryRole === "documentation")
      : (args.primaryRole ?? askedRole) === "documentation";
    if (!documentationRole) {
      throw new CliError("workspace root must be outside the target working tree (the root may be the target itself only for a Documentation Repo)");
    }
  } else if (isWithin(workspaceRoot, root)) {
    throw new CliError("workspace root must be outside the target working tree");
  }
  const listedSelf = existing ? selfRepository(existing.repositories, root, workspaceRoot) : null;
  // The conversion (D8) turns an own Primary Repository into the documentation one; the
  // other direction stays unsupported.
  const converting = Boolean(args.convert) && args.primaryRole === "documentation" && listedSelf?.role === "own";
  if (args.primaryRole && listedSelf && listedSelf.role !== args.primaryRole && !converting) {
    throw new CliError(
      `--primary-role ${args.primaryRole}: ${WORKSPACE_CONFIG_PATH} lists this repository (${listedSelf.name}) as ${listedSelf.role}; ` +
      "setup does not change the role of a listed Primary Repository",
    );
  }
  // Repositories added without a role are source repositories in a documentation workspace (D4).
  const inDocumentationWorkspace = existing && !converting
    ? Boolean(documentationEntry(existing.repositories)) : (args.primaryRole ?? askedRole) === "documentation";
  const additions = [...args.workspaceRepo.map((value) => parseRepositoryFlag(value, undefined, { documentation: inDocumentationWorkspace })), ...(args.addRepositories ?? [])];
  const listedRoot = existing?.repositories ?? [];
  if (converting) additions.push({ ...listedSelf, role: "documentation" });
  const change = args.roleChange;
  if (change) {
    const entry = listedRoot.find((item) => item.name === change.name);
    if (!entry) throw new CliError(`change role: ${change.name} is not listed in ${WORKSPACE_CONFIG_PATH}`);
    additions.push({ ...entry, role: change.role });
  }
  const roleMoves = await planRoleMoves(workspaceRoot, listedRoot, additions, root, args, ui, out);
  const removals = args.removeWorkspaceRepo ?? [];
  let repositories: RepositoryEntry[];
  const indexFile = args.workspaceIndexFile ?? existing?.index_file;
  if (existing && !additions.length && !removals.length) {
    out(`Workspace repositories: keeping ${WORKSPACE_CONFIG_PATH} (${existing.repositories.map((entry) => `${entry.name}: ${entry.role}`).join(", ")})\n`);
    repositories = existing.repositories;
  } else {
    let base = existing ? existing.repositories : [];
    if (removals.length) {
      let removal: ReturnType<typeof removeRepositories>;
      try {
        removal = removeRepositories(base, removals, { root, workspaceRoot });
      } catch (error) {
        if (error instanceof RerunError) throw new CliError(error.message);
        throw error;
      }
      base = removal.repositories;
      out(describeRemoval(removal.removed));
    }
    repositories = mergeRepositories(base, additions);
    if (!selfRepository(repositories, root, workspaceRoot)) {
      const role = args.primaryRole ?? askedRole ?? (await askPrimaryRole(existing, args, ui));
      repositories = mergeRepositories([targetRepository(root, role), ...repositories], []);
    }
    if (!existing && !additions.length && !args.nonInteractive && !args.convert) {
      out(`Workspace repositories so far:\n${repositories.map((entry) => `  ${entry.role}: ${entry.name} ${entry.url} #${entry.branch}\n`).join("")}`);
      const taken = (name: string) => repositories.some((item) => item.name.toLowerCase() === name.toLowerCase());
      const documentationRepo = repositories.some((item) => item.role === "documentation");
      const ask = () => promptRepository(ui, out, taken, { documentation: documentationRepo });
      for (let entry = await ask(); entry; entry = await ask()) {
        repositories = mergeRepositories(repositories, [entry]);
      }
    }
  }
  const self = selfRepository(repositories, root, workspaceRoot);
  if (!self) {
    throw new CliError(`${WORKSPACE_CONFIG_PATH} lists no own repository for this target (${root}); add it with --workspace-repo NAME=URL:own`);
  }
  const documentation = documentationEntry(repositories);
  if (documentation && documentation !== self) {
    throw new CliError(
      `${WORKSPACE_CONFIG_PATH} lists ${documentation.name} as the documentation repository, but this target is ${self.name}; ` +
      "the documentation repository is always the Primary Repository (run setup in its checkout)",
    );
  }
  return { root: workspaceRoot, repositories, indexFile, previous: existing, roleMoves };
}

/**
 * Role changes among the additions (the rerun action "change role" or --workspace-repo
 * NAME=URL:ROLE replacing a listed entry): the clone moves between repos/ and refs/ only
 * when it is clean and has no linked worktrees (D6). The menu action confirmed the move
 * already; otherwise it needs --authorize, or an interactive yes.
 * Resolves to the clones to move after the apply.
 */
async function planRoleMoves(
  workspaceRoot: string,
  listed: RepositoryEntry[],
  additions: RepositoryEntry[],
  root: string,
  args: SetupArgs,
  ui: Ui,
  out: Out,
): Promise<RoleMove[]> {
  const moves: RoleMove[] = [];
  for (const addition of additions) {
    const current = listed.find((entry) => entry.name === addition.name);
    if (!current || current.role === addition.role) continue;
    if (current.role === "documentation" || addition.role === "documentation") continue;
    if (selfRepository([current], root, workspaceRoot)) continue;
    const plan = roleChangePlan(workspaceRoot, current, addition.role);
    if (plan.blocked) throw new CliError(`role of ${current.name} not changed: ${plan.blocked}`);
    if (!plan.move) continue;
    const approved = args.authorize || Boolean(args.roleChange);
    if (!approved) {
      if (args.nonInteractive) {
        throw new CliError(`moving the clone of ${current.name} (${current.role} -> ${addition.role}) needs approval; pass --authorize`);
      }
      ui.box([`move ${plan.move.from}`, `  -> ${plan.move.to}`], { title: `${current.name}: ${current.role} -> ${addition.role}` });
      if (!(await ui.confirm({ message: `Move the clone of ${current.name} to ${addition.role}?` }))) {
        throw new CliError(`role of ${current.name} not changed: the clone move was declined`);
      }
    }
    out(`Role of ${current.name}: ${current.role} -> ${addition.role}; the clone moves after the apply (${plan.move.from} -> ${plan.move.to})\n`);
    moves.push({ name: current.name, ...plan.move });
  }
  return moves;
}
