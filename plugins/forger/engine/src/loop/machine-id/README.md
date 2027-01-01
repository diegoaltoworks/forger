# machine-id

What stands for this machine in the files and texts that leave it. They can be
public, so they hold no host name and no folder of the machine.

## Files

- `id.ts` - the random id. Forger makes it once and keeps it in the engine's own
  folder, in one file for each host name.
- `identity.ts` - who a process is in a lease, and the probe that tells this
  machine's leases from another's. The probe also knows the old form, which
  named the host.
- `paths.ts` - the cleaner for a text: the project folder becomes `.` and the
  home folder `~`.

## Entry point

`index.ts`. Only `id.ts` reads the host name; a test holds the rest to that.

## May import

`../engine-home`, `../halt-label`, `../lease` and `../lock`.
