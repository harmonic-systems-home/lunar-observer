# Online editing

Hand-entered records are edited on the public site after signing in with **Edit** (top right) and the password.
Nothing needs the Mac.

| What | Where on the site |
|---|---|
| Mark features on an image, confirm them, remove a marker | Journal → image → **Mark features**, then click the image |
| Record the imaging observation of the marked features | the button under the markers |
| Link requirements; review evidence (captured, insufficient, verified, submitted, accepted) | under the observation |
| Sky, seeing, transparency, notes | each session |
| Remove a session from the site (duplicate, defective), or restore it | each session |
| Log a visual session (eye, binoculars, eyepiece) with what you saw | **Log a visual session** at the top of the journal |

## How it fits together

```
site (password) ──POST /edit──▶ Worker ──checks with site/rules.js──▶ commit edits.json (private repo lunar-observer-data)
site ◀──GET /edits── Worker                                            (every edit is a commit, with who and when)
Mac: lunar-observer import/export ── reads edits.json: keeps removed sessions off; snapshots it to site/data/edits.json
```

- `site/rules.js` is the only implementation of the rules: the browser checks an edit before sending it, and the
  Worker checks it again before committing. The rules are the same as Phase 2's (markers inside the image, catalogued
  names matched, imaging only where it counts, nothing counts while the requirement's asked-for evidence is missing,
  insufficient needs a reason, submitted evidence stays). Tests: `node --test tests/js/*.test.mjs`.
- Progress, requirement states and labels are computed in the browser from the catalogue and the edits, so an edit
  shows immediately. If the Worker can't be reached, the site uses the last snapshot (`site/data/edits.json`).
- Removing a session hides it at once. The next time the Mac exports, its image files are deleted from the site;
  restoring brings them back on the following export.
- After the password is entered, the site asks whether to remember it on this device (local storage) or only in this tab
  (Cancel, for a shared device). **Edit** / **Done editing**, in the header or in the photo viewer, turns editing on and off
  without asking again; **sign out** (beside "Editing as" in the gallery) forgets it, and so does a refused password.
- Linking a photo's observation offers only the imaging paths.

## Status

Deployed 2026-12-16: https://lunar-observer-edits.popperbiz.workers.dev. The token and the password are in
1Password (item "GitHub Personal Access Token", username LUNAR_OBSERVER_DATA_WRITER, fields credential and
web-edit-password) and in the login Keychain through family-computing's `secrets-sync`.

## One-time setup (Rick)

1. Fine-grained token: github.com → Settings → Developer settings → Fine-grained tokens → Generate.
   Resource owner `harmonic-systems-home`; Repository access **Only** `lunar-observer-data`;
   Permissions: **Contents → Read and write** (nothing else). Copy it.
2. From `worker/` in this repo:
   ```
   npx wrangler@4.30.0 login           # 4.30 runs on this Mac's Node 22.11; newer needs 22.19+
   npx wrangler@4.30.0 deploy
   npx wrangler@4.30.0 secret put GH_TOKEN          # paste the token
   npx wrangler@4.30.0 secret put EDIT_PASSPHRASE   # choose the editing password
   ```
3. Check: `curl https://lunar-observer-edits.popperbiz.workers.dev/edits` returns the document.

Redeploy after changing `site/rules.js` or `worker/worker.js` (the Worker bundles rules.js):
```
export CLOUDFLARE_ACCOUNT_ID=<account id: Cloudflare dashboard, Workers> \
  CLOUDFLARE_API_TOKEN=$(security find-generic-password -a "$USER" -s env/bridge-craftwork/CLOUDFLARE_API_TOKEN -w)
npx -y wrangler@4.30.0 deploy
```

Rotate the token yearly with `secret put GH_TOKEN`. To change the password, `secret put EDIT_PASSPHRASE`.
