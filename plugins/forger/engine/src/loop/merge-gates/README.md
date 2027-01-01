# merge-gates

What `merge` holds a pull request to: the recorded verdict, the required checks, the ticket's merge mode, the owner's send-back and the guard files.

## Files

- `gates.ts` - `mergeGates` builds the options `mergePr` takes. It reads the code host, the tracker, the config and the events.

Three callers use the same options, so they cannot differ:

- the `merge` command;
- the engine, when it finishes an open pull request;
- `replay --refusals`.

## Entry point

`index.ts`.

## May import

The rest of `loop`, `config`, `ports`.
