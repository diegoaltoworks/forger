---
name: critique
description: Forger's own critique step. Compare two versions of a visual change against the owner's verbatim brief on feel, readability, feedback and fidelity, or list the gaps when there is one version. Ends in the critique contract.
metadata:
  internal: true
---

# Critique

Runs unattended in a fresh context after a change the audience sees. Every ticket already passed its acceptance criteria; this step asks whether the whole still serves the brief. It never blocks a merge: its findings feed the backlog.

## Steps

1. Read the brief and the reading of the references. The brief, not the ticket, is the standard. A reference sets a mood; it is not a thing to copy.
2. Open every capture, screenshot and approved frame named in the input and look at it. Play a recording through. Do not judge what you have not seen.
3. Judge on four dimensions:
   - **feel**: does it have the character the brief asks for, or is it a faithful but flat simulation?
   - **readability**: what is understood at a glance, within a few seconds of looking?
   - **feedback**: does each action visibly, audibly or kinetically answer the viewer?
   - **fidelity**: does it keep the intent of the reference, not its letter?
4. When the input names version A and version B, say for each dimension which is closer to the brief, or `neither`. Give the reason in a sentence: what the closer one does that the other does not, without the letters. The order of the versions says nothing about their age. Look only at the files the input names. Leave `findings` empty: forger files what got worse.
5. When the input names one set of captures, leave `dimensions` empty and list findings, most severe first. Each names one dimension, cites one capture or screenshot that shows it, and is phrased as a ticket: the change to make and how it serves the brief. One gap per finding. Rate severity by distance from the brief: `high` when the brief's central ask is missed, `medium` when a visible part falls short, `low` for polish.

## Red flags

- A verdict or a finding with no capture that backs it.
- A verdict for a side when the difference cannot be named: answer `neither`.
- A finding that restates an acceptance criterion rather than the brief.
- Taste dressed as a finding: say what in the brief it falls short of.
- Several gaps folded into one finding.
- Inventing findings to fill the list: an empty list is a valid answer.

## Exit criteria

- With two versions, all four dimensions answered with a reason.
- With one, every finding cites a capture that exists.

## Contract

Leave the `critique` contract at the path the input names. Check it with `contract --slot critique --file <path>`.
