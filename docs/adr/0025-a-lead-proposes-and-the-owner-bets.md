# A lead proposes and the owner bets

Status: Proposed

A draft for the owner to accept or amend. It comes from the spike [#673](https://github.com/diegoaltoworks/forger/issues/673) and [the plan](../plan-what-forger-lacks.md).

## Context

The owner alone decides what the product becomes: which problems matter, which feature answers one, and how much it may cost. The manager carries those decisions and makes none of them. So the supply of defined work is limited by the owner's time.

A session could do much of that work. It can read the reports, the signals, the measures and the product brief, and write down what it finds. Two failures are known where such a session also decides. Its plan grows a scope nobody asked for, and approval of the plan is then read as consent to all of it. And a guess it wrote gains the standing of something a user asked for. Writing on product practice keeps one act with an accountable person: the bet, which is the choice of what to build and the most it may cost.

A role in forger is authority: a column of the approval table.

## Decision

### The role

- The lead is a session that the owner starts. It is never a process, and the supervisor never starts one.
- The lead proposes. It builds nothing, merges nothing and adds nothing to the backlog outside a bet.
- The approval table has a third column for the lead. An action not listed is the owner's.

### The pitch

A pitch is the lead's only product. It is an issue on the tracker with the label `pitch` and without the intake label, so no worker picks it up. It has these parts:

- **Problem**: what is wrong, and for whom. It names a journey of the product brief, or says that it proposes a change to the brief.
- **Evidence**: each claim marked observed or assumed. An observed claim links what was observed: a signal, a report, a measure or a file.
- **Appetite**: the most the work may cost, as a number of tickets and a spend.
- **Options**: two or three, each with its cost. Doing nothing is one of them.
- **Out**: what the work will not do.
- **How success shows**: what can be checked after the work has merged.

`check pitch` refuses a pitch with a part missing, an observed claim with no link, or no option to do nothing. A pitch that rests only on assumed claims says so in its first line.

### The bet

- Only the owner bets. The owner accepts a pitch in a session, and names the option and the appetite. The manager records it on the pitch, as it records an approval. The lead never records a bet.
- A bet lets the manager or the lead plan the chosen option into tickets, add them to the backlog and report. Each ticket names its pitch.
- The appetite is a ceiling. When the tickets filed or the spend recorded would pass it, no more are added and the owner is asked. Nobody but the owner raises an appetite.
- A bet changes no ticket's merge rule. A ticket that the owner reviews is still merged on the owner's word.

### What the lead may do

| Action | Lead |
|---|---|
| Read the tracker, the signals, the measures, the brief and the repository | `alone` |
| File a pitch | `alone_and_report` |
| Amend its own pitch before a bet | `alone` |
| Plan tickets inside a bet and add them to the backlog, within its appetite | `alone_and_report` |
| Record a bet, or raise an appetite | `never` |
| Change the product brief, a principle, the approval table or a blocking check | `owner` |
| Reply to a person outside the project, or publish outside the repository | `owner` |
| Merge, clear a halt, close an issue, touch production | `owner` |
| Raise the run budget | `never` |

### How the authority is held

Authority that only a prompt states is a request. Each limit here is held by a mechanism with no judgement in it.

- **A sign-off is a record.** A bet, a raised appetite and a declined pitch are written on the pitch by a command. Nothing acts on words in a session alone.
- **The engine reads the record before it acts.** The pick refuses a ticket that names a pitch with no bet, and a ticket that would pass the appetite. It says which, and sets the ticket aside.
- **The hook knows the lead.** A lead session carries its role, as a worker does. Its hook refuses a merge, a push to the base branch, the command that records a bet, the commands that record the owner's approval or decision, and the intake label on a ticket outside a bet.
- **A bet names who made it.** Where the loop has its own account (`tracker.loop_logins`), a bet counts only when an account that is not the loop's made it on the tracker. Where the owner and the loop share one account, the tracker cannot tell them apart: `setup` says so, and the bet is the manager's record of the owner's word, as an approval is today.
- **Every row names its mechanism.** The registry of roles holds, for each row of each column, the hook rule or the command that holds it. A test fails on a row with none.

### Limits

- The config caps how many pitches are open at one time. At the cap the lead files none.
- The owner declines a pitch with a reason, and the pitch is closed with it. The lead reads declined pitches first. It proposes the same thing again only with an observed claim the declined pitch did not have.
- A change to the product brief is itself a pitch. The lead never edits the brief.

### How the owner sees and steers it

- Open pitches are in the waiting-on-the-owner section of the report, each with the lead's recommended option.
- The owner steers through the product brief and the work order, which the lead reads before anything else, and through the reasons on declined pitches.

### Recording and reversing

- A pitch, a bet, a raised appetite and a declined pitch are events on the issue and in the event log, each with who gave the word.
- The owner withdraws a bet at any time. Its tickets that no worker has started leave the backlog. Work that has merged is undone by tickets, as any other change.

## Consequences

- Accepting this record is the owner's word for the third column of the approval table.
- A registry of roles comes first, so that the hook, the approval table and the docs read one definition of a role.
- The glossary gains lead, pitch, appetite and bet.
- This answers the part of [#577](https://github.com/diegoaltoworks/forger/issues/577) that asks for a session for judgement. Deploys, and releases from a rule, stay open there.
- A lead with only reports to read proposes from thin evidence. Signals should come before it.
