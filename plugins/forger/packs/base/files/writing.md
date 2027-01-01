# Writing tickets and pull requests

This page is for everyone who writes a ticket or a pull request body.
The reader is often on a phone, so give the answer first.

## Order

1. **The answer.** A pull request says what is true after the merge. A ticket says what must change, and what goes wrong until it does.
2. **The reasons.** Give two to four, the most important first.
3. **The detail.** Put paths, numbers, test results and links under the reason they support.

Put the answer on the first line, after the closing reference.
If the reader must decide something, say so near the top and recommend an option.

Weak first line:

> Refactored the guest sync logic and added error handling.

Good first line:

> Guests stay on an event when the service limits requests. Before, one limit answer removed them for good.

## Sentences

- Put one idea in each sentence. Use at most 20 words in a list item and 25 in a paragraph.
- Use the active voice and simple tenses, and name who does the action.
- Use one word for one meaning, and use short, common words.
- Put a condition before the action.

Weak sentence:

> The release should be stopped by whoever is on duty in the event that the check is found to have failed.

Good sentence:

> If the check fails, stop the release.

## Questions to the owner

1. **The answer and your recommendation.** Say what you would do.
2. **The reasons.** Give two to four, the most important first.
3. **The evidence.** Put a link or a path under the reason it supports.

Use a diagram when it shows more than a table would.

## Warnings

`forger pr-body` and `forger check ticket` warn about two things:

- A first line that is a heading or a placeholder.
- A sentence over the limit.

A warning never fails the command. Quoted text, code, tables and list items that are commands are not read.
Quote people, errors and screen text exactly. Keep each caveat the reader needs.
