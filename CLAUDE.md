# Turner

Public repository: everything committed here, including commit messages, is published permanently.
See `docs/ARCHITECTURE.md` for the design and `CONTRIBUTING.md` for how to work on it.

## Standing policy: nothing private

This applies to code, comments, docs, fixtures, screenshots, asset metadata, commit messages, branch names, issues and
pull requests.

- No personal information about the maintainer or anyone else: names, email addresses, locations, accounts,
  workspace or database IDs, or home-directory paths. The repository's own URL and credits owed to authors of
  third-party work are the only exceptions.
- Never mention, link to, or copy from the maintainer's other projects, organisations or workspaces. If something
  seems to need such a reference, leave it out and ask.
- No secrets. Configuration comes from environment variables, documented with placeholder values in `.env.example`.
- Examples and fixtures use invented or public-domain data.
- Do not describe prompts, conversations or iteration history. Write for a reader who sees only the repository.
- Strip EXIF and other metadata from images before committing them.

Before every commit, read the staged diff against this list. Stage paths by name rather than with `git add -A`. If something
private has been committed, stop and tell the maintainer: deleting it in a later commit does not remove it from history.
