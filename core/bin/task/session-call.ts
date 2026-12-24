// A typed skill call: which skill, which step of the task flow it belongs to, and what the
// text after it says about the task. Pure text work; nothing here reads the file system.

export type SkillCall = {
  skill: string; step: string; phase?: number; target: string | null;
  /** The target is a plain word (`make it shorter`), so it may be text and not a task. */
  plainWord?: boolean;
};

/** The step in a session name for each skill of the task flow; other skills are not part of it. */
const STEPS: Readonly<Record<string, string>> = {
  "create-task": "task",
  "create-research-questions": "questions",
  "iterate-research-questions": "questions",
  "create-research": "research",
  "iterate-research": "research",
  "create-prd": "prd",
  "iterate-prd": "prd",
  "create-design-discussion": "design",
  "iterate-design-discussion": "design",
  "create-tech-design": "tech-design",
  "iterate-tech-design": "tech-design",
  "create-test-plan": "test-plan",
  "create-structure-outline": "outline",
  "iterate-structure-outline": "outline",
  "create-plan": "plan",
  "iterate-plan": "plan",
  "implement-plan": "implement",
  "implement-outline": "implement",
  "iterate-implementation": "implement",
  "run-acceptance": "acceptance",
  "review-artifact-comments": "review",
  "describe-pr": "pr",
};

/** Blocks the IDE adds to a prompt (open file, selection), before or after what the person typed. */
export const IDE_BLOCK = /<(ide_[a-z_]+)>[\s\S]*?<\/\1>/g;

const TASK_PATH = /(?:^|[/\s"'`@(])tasks\/([A-Za-z0-9][A-Za-z0-9-]*)(?=[/\s"'`),:;]|$)/;
const PHASE = /(?:^|\s)(?:--phase[\s=]+|phase\s+|p)(\d+)(?=\s|$|[.,;:])/i;
const TICKET = /^#?(\d+|[A-Z][A-Z0-9]*-[1-9]\d*)$/;

const cleanToken = (token: string) => token.replace(/^[@"'`(]+/, "").replace(/[.,;:)"'`]+$/, "");

/**
 * The skill call at the start of a prompt, after the IDE blocks are removed, or null when the
 * prompt is no call or the skill has no step. A question that only mentions a skill is no call.
 */
export function parsePrompt(prompt: string): SkillCall | null {
  const text = prompt.replace(IDE_BLOCK, "").trim();
  const match = /^\/([a-z][a-z0-9-]*)(?:\s+([\s\S]*))?$/.exec(text);
  if (!match) return null;
  const skill = match[1];
  const step = STEPS[skill];
  if (!step) return null;
  const args = match[2] ?? "";
  const call: SkillCall = { skill, step, target: null };
  let rest = args;
  if (step === "implement") {
    const phase = PHASE.exec(args);
    if (phase) {
      call.phase = Number(phase[1]);
      rest = args.replace(PHASE, " ");
    }
  }
  const path = TASK_PATH.exec(args);
  if (path && skill !== "create-task") {
    call.target = path[1];
    return call;
  }
  const first = rest.trim().split(/\s+/)[0] ?? "";
  const token = cleanToken(first);
  // A new task has no folder yet: only a ticket number names it.
  if (skill === "create-task") call.target = TICKET.test(token) ? token : null;
  else {
    call.target = token || null;
    // Slugs from a ticket have a hyphen, so a mistyped slug still leads to a question.
    if (token && !TICKET.test(token) && !token.includes("-")) call.plainWord = true;
  }
  return call;
}

/** The step as written in a session name: `implement p2` for a phase. */
export const stepLabel = (call: SkillCall) => (call.phase ? `${call.step} p${call.phase}` : call.step);
