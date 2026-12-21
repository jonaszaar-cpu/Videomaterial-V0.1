# VideoBoost AI — Backend Server

This is the backend folder to upload to a GitHub repository and deploy as a Render Web Service.

## What it does
- `GET /health` — public health check.
- `POST /api/estimate` — estimates LTX-2.5 480p credits for 1–60 seconds.
- `POST /api/generate` — submits a text-to-video job only after explicit approval.
- `GET /api/status/:projectId` — retrieves the Magic Hour project status.

The first integration uses Magic Hour LTX-2.5 at 480p with audio disabled. It creates short clips (1–60 seconds), not a finished 20-minute film. A future app workflow must create multiple clips and assemble them; that may require substantial credits and a separate video-rendering service.

## Deploy on Render
1. Create a GitHub repository and upload the contents of this folder (server.js, package.json, README.md, .gitignore, .env.example) to its root.
2. In Render choose **New → Web Service**, connect that repository.
3. Runtime: Node. Build command: `npm install`. Start command: `npm start`.
4. Add Environment Variables:
   - `MAGIC_HOUR_API_KEY`: create this in Magic Hour Developer Hub → API Keys.
   - `APP_ACCESS_TOKEN`: create a long random secret token. Use the same token in your iOS app's backend configuration. Do not share it in chat or commit it to GitHub.
5. Deploy. Open `https://YOUR-SERVICE.onrender.com/health`; it should return JSON with `"ok": true`.

## Security
- Never put `MAGIC_HOUR_API_KEY` in the iPhone app or GitHub.
- Never upload `.env` or real keys to GitHub.
- Keep `APP_ACCESS_TOKEN` private. The iOS app needs to send `Authorization: Bearer <APP_ACCESS_TOKEN>` to protected `/api/*` endpoints. For a public production app, replace this shared-token MVP with proper per-user authentication and quotas.
- Generation can consume credits. The server requires `userApproved: true` and `approvedMaxCredits` before it submits a job. Verify your current Magic Hour price and balance first. Do not enable auto-reload or paid plans unless a parent/guardian has reviewed and approved them.

## API examples

Estimate:
```bash
curl -X POST https://YOUR-SERVICE.onrender.com/api/estimate \
  -H 'Authorization: Bearer YOUR_APP_ACCESS_TOKEN' \
  -H 'Content-Type: application/json' \
  -d '{"durationSeconds":5}'
```

Generate (only after reviewing the estimate and explicitly choosing to spend those credits):
```bash
curl -X POST https://YOUR-SERVICE.onrender.com/api/generate \
  -H 'Authorization: Bearer YOUR_APP_ACCESS_TOKEN' \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"A cinematic animated scene of a small robot exploring a glowing forest","durationSeconds":5,"aspectRatio":"16:9","userApproved":true,"approvedMaxCredits":120}'
```

## Notes and limits
- The Magic Hour request and model fields follow its current text-to-video API examples. Provider response fields and project status details can evolve; verify against the account's live API docs if Magic Hour changes its API.
- The credit estimate assumes 24 credits per second for LTX-2.5 480p with audio off. It is an estimate, not a guarantee of the final charge.
- Render free instances can sleep when idle, so the first request after inactivity may take longer.
- This backend has not been connected to a live Magic Hour account or deployed to Render in this environment.
