# reference-media (local dev only)

Private AI-generated reference clips (Higgsfield). NOT TS252 footage. Gitignored, outside `public/`,
served only by the Vite dev server at `/reference/*`, never copied into `dist`.

To add a clip to a chapter (dusk | tapper | sap | shop | table | doorway):
1. Drop `<chapter>-landscape.mp4` (16:9) and `<chapter>-portrait.mp4` (9:16) here.
   Optional posters: `<chapter>-poster-landscape.jpg`, `<chapter>-poster-portrait.jpg`
   (use a frame that is visible, not black).
2. Add an entry in `src/config/referenceClips.js` (a commented template is there).
3. Chapters without an entry keep the black "Original footage pending" placeholder.
