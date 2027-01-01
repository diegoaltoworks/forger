# CI

`check ci` enforces the first four opinions. Keep the others by judgement.

## One runtime version

Name one exact version of each runtime.
The version file, the workflows, the install scripts and the images agree with it.
Do not use a floating tag such as `latest` or `lts`.
If a service needs its own version on purpose, add its files to `ignore` in `.forger/ci.json`.

## A cache that refreshes

A cache is saved only when its key is new.
If the key changes only with the lockfile, the first cache saved is never replaced.
Add a part to the key that changes, and add `restore-keys` with the stable prefix.

## Tested once

Do not run the same job on a pull request and again on the push that merges it.
On the push, look up the result of the pull request and reuse it.
For example, give the job an `if` that reads the answer of that lookup.

## Each suite once

On one event, call each test, lint or typecheck script from one job.
To run it on several versions, use a matrix.
If another job needs the result, pass it on.

Never remove a required check to fix either finding.

## One provider

One provider runs the pull request checks.
A second copy that is always red teaches people to ignore red.
Name the provider in `.forger/ci.json`.

## No cut checks

Never weaken or remove a required check to save money.

## An existing repository

With no baseline, each finding is a warning.
Run `check ci --baseline` once to record them. After that, a new finding fails.
Run `check ci --update` to drop the entries that you fixed.
