# Contributing

```sh
npm install
npm run dev        # the reader
npm run dev:library   # the bookshelf
npm test
npm run typecheck
npm run steady -w @turner/shelf   # does anything flicker while the pointer is on a book?
npm run hitches -w @turner/library-app   # after a build: does taking a book stutter?
npm run speed -w @turner/library-app     # after a build: how long does everything take that a reader waits for?
```

A build is a folder of static files with relative addresses. Some hosts do not serve `.glb`; for those,
`PACK_MODELS=1 npm run build` puts the 3D models into `.json` files, which take a third more to download.

- Read `docs/ARCHITECTURE.md` first. Packages meet only at the types in `packages/core`.
- Bundle only public-domain, CC0, OFL or permissively licensed assets, and record each one's source, author and licence.
- This is a public repository. Never commit secrets, personal information, or references to private projects, and strip
  metadata from images. The full policy is in `CLAUDE.md`.
