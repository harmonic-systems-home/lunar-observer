// Cloudflare Worker: the write path for Lunar Observer's online edits.
//
// Same shape as Justin's Pool: the fine-grained GitHub token (Contents read/write on the PRIVATE
// repo lunar-observer-data only) is a Worker secret and never reaches the browser.
//   GET  /edits  -> { doc, sha }              public: everything in it is shown on the site anyway
//   POST /edit   { op, args, by } + header X-Lunar-Auth: <passphrase>
//                -> { doc, result, sha }      the edit is checked with site/rules.js, then committed
// A rule violation returns 422 with the reason; nothing is written. Concurrent edits retry on the
// newer document (GitHub's sha guard), so two devices can't overwrite each other.
//
// Secrets: GH_TOKEN, EDIT_PASSPHRASE.  Vars (wrangler.toml): OWNER, REPO, FILE_PATH, SITE_URL, ALLOW_ORIGIN

import { applyEdit, emptyDoc, OPS, RuleError } from "../site/rules.js";

const b64encode = (str) => btoa(unescape(encodeURIComponent(str)));
const b64decode = (b64) => decodeURIComponent(escape(atob(b64.replace(/\n/g, ""))));

function cors(env, request) {
  const list = (env.ALLOW_ORIGIN || "*").split(",").map((s) => s.trim()).filter(Boolean);
  const origin = request.headers.get("Origin") || "";
  return {
    "Access-Control-Allow-Origin": list.includes(origin) ? origin : (list[0] || "*"),
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Lunar-Auth",
    "Access-Control-Max-Age": "86400",
  };
}
const reply = (body, status, env, request, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...cors(env, request), ...extra } });

const gh = (env, init = {}) =>
  fetch(`https://api.github.com/repos/${env.OWNER}/${env.REPO}/contents/${env.FILE_PATH || "edits.json"}`, {
    ...init,
    headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: "application/vnd.github+json",
               "User-Agent": "lunar-observer-worker", "X-GitHub-Api-Version": "2022-11-28", ...(init.headers || {}) },
  });

async function readDoc(env) {
  const res = await gh(env);
  if (res.status === 404) return { doc: emptyDoc(), sha: null };
  if (!res.ok) throw new Error(`github ${res.status}`);
  const data = await res.json();
  return { doc: JSON.parse(b64decode(data.content)), sha: data.sha };
}

// The catalogue and journal the rules need, from the public site (cached briefly).
let siteCache = { at: 0, catalog: null, journal: null };
async function siteData(env) {
  if (siteCache.catalog && Date.now() - siteCache.at < 120000) return siteCache;
  const get = async (n) => (await fetch(`${env.SITE_URL}data/${n}.json`, { cf: { cacheTtl: 60 } })).json();
  const [catalog, journal] = await Promise.all([get("catalog"), get("journal")]);
  siteCache = { at: Date.now(), catalog, journal };
  return siteCache;
}

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !b) return false;
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(env, request) });
    try {
      if (url.pathname === "/edits" && request.method === "GET") {
        const { doc, sha } = await readDoc(env);
        return reply({ doc, sha }, 200, env, request, { "Cache-Control": "no-store" });
      }
      if (url.pathname === "/edit" && request.method === "POST") {
        if (!constantTimeEqual(request.headers.get("X-Lunar-Auth") || "", env.EDIT_PASSPHRASE || ""))
          return reply({ error: "wrong password" }, 401, env, request);
        let body;
        try { body = await request.json(); } catch { return reply({ error: "bad body" }, 400, env, request); }
        if (!OPS.includes(body.op)) return reply({ error: `unknown edit ${body.op}` }, 400, env, request);
        const by = String(body.by || "").slice(0, 60) || null;
        const { catalog, journal } = await siteData(env);
        for (let attempt = 0; attempt < 4; attempt++) {
          const { doc, sha } = await readDoc(env);
          let out;
          try {
            out = applyEdit(doc, { op: body.op, args: body.args || {} }, { catalog, journal, by, now: new Date().toISOString() });
          } catch (e) {
            if (e instanceof RuleError) return reply({ error: e.message }, 422, env, request);
            throw e;
          }
          const put = { message: `${body.op}${by ? ` (by ${by})` : ""}`, content: b64encode(JSON.stringify(out.doc, null, 1) + "\n") };
          if (sha) put.sha = sha;
          const res = await gh(env, { method: "PUT", body: JSON.stringify(put) });
          if (res.status === 409 || res.status === 422) continue; // someone else saved first: re-read and re-apply
          if (!res.ok) return reply({ error: "github", status: res.status }, 502, env, request);
          return reply({ doc: out.doc, result: out.result, sha: (await res.json()).content.sha }, 200, env, request);
        }
        return reply({ error: "busy, try again" }, 409, env, request);
      }
      return reply({ error: "not found" }, 404, env, request);
    } catch (e) {
      return reply({ error: String(e.message || e) }, 502, env, request);
    }
  },
};
