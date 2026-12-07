# Home server PDF renderer

The last fallback for resume PDFs. The main Worker tries its own Cloudflare
browser, then the backup account (`BACKUP_RENDER_URL`), then this renderer
(`HOME_RENDER_URL`). It has no daily limit.

It drives the same live app with the same page steps as the Worker
(`worker/render-page.mjs`), renders one resume at a time, and starts a fresh
Chromium per job, so it uses almost no memory between resumes.

## Setup (Docker)

1. Put the Worker's `PDF_API_TOKEN` in a file outside any backed-up folder,
   readable by uid 1000 only, for example `/etc/resume-render/token`.
2. From a clone of this repository:

   ```sh
   cd home-render
   RENDER_TOKEN_PATH=/etc/resume-render/token docker compose up -d --build
   curl -s http://127.0.0.1:8790/health
   ```

3. Publish one path with Tailscale Funnel, for example
   `tailscale funnel --bg --set-path /resume-render http://127.0.0.1:8790`.
   The renderer matches paths by their ending, so the mount path may or may
   not be stripped.
4. Add the GitHub secret `HOME_RENDER_URL` with the public base URL, for example
   `https://<machine>.<tailnet>.ts.net/resume-render`, and re-run the
   "Deploy DeepSeek secure proxy" workflow.

## Automatic updates

`update.sh` pulls `main` and rebuilds the container only when
`home-render/` or `worker/render-page.mjs` changed. Run it from cron every
five minutes, so a push to GitHub reaches the server on its own:

```sh
*/5 * * * * /path/to/resume_customizer/home-render/update.sh >> ~/.local/state/resume-render-update.log 2>&1
```

## Endpoints

- `POST /render` with `Authorization: Bearer <PDF_API_TOKEN>` and JSON
  `{ master, jd, ai, pages, company, jobTitle }` returns the PDF with an
  `X-Resume-Meta` header.
- `GET /health` returns `{ ok, busy, queued, rendered, failed, startedAt }`.

The page may only reach the GitHub Pages app and the DeepSeek proxy Worker.
