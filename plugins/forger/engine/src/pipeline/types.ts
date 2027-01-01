/** The pipeline definition (ADR 0016): stages in order, the slots each runs and the gate after it. */

export interface Condition {
  labels_any?: string[];
  labels_none?: string[];
  /** Globs over the ticket's knock-on paths. */
  paths_any?: string[];
  /** Opinion packs that must all be installed. */
  packs_all?: string[];
}

/** A stage's condition may also ask for a screen, which a flavour's candidate cannot. */
export interface StageCondition extends Condition {
  /** The change touches a screen: the ticket is labelled `ui`, or a path of it is a UI file. */
  screen?: true;
}

export interface StageSlot {
  slot: string;
  contract: string;
  /** Runs only when this event happens in the stage (a red gate, a conflicting rebase). */
  on?: string;
  /** Runs only for the tickets this condition matches. */
  when?: StageCondition;
}

export interface Stage {
  id: string;
  command: string;
  inputs: string[];
  slots: StageSlot[];
  gate: string;
}

export interface Definition {
  version: number;
  stages: Stage[];
}

/** The facts of one ticket a slot's condition reads. */
export interface TicketFacts {
  id: string | null;
  labels: string[];
  paths: string[];
  packs: string[];
  /** A knock-on or changed path is one of the project's UI files. */
  screen?: boolean;
}

export const NO_TICKET: TicketFacts = {id: null, labels: [], paths: [], packs: []};

/** One choice for a slot: a skill by name or a file to follow, used when its conditions hold and it is installed. */
export interface Candidate {
  skill?: string;
  file?: string;
  when?: Condition;
}

/**
 * A named, versioned selection over the pipeline (ADR 0016 section 4): per slot an ordered list of
 * candidates. The built-in step is the implicit last candidate. The collection fields describe the
 * skill collection a flavour maps, so setup can offer it and the worker can be told what not to invoke.
 */
export interface Flavour {
  name: string;
  version: number;
  description: string;
  slots: Record<string, Candidate[]>;
  collection?: string;
  plugin?: string;
  aliases?: string[];
  forbid?: string[];
}
