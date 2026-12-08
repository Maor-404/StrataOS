import {
  readVerifiedGodModeConfig,
  requireOwnerSession,
  SECURITY_HEADERS,
  type AdminEnv,
} from './_auth.ts'

interface AdminContext {
  request: Request
  env: AdminEnv
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export async function onRequest(context: AdminContext): Promise<Response> {
  const { request, env } = context
  const auth = await requireOwnerSession(request, env)
  if (!auth.ok) {
    return auth.response
  }

  const config = await readVerifiedGodModeConfig(request, env)
  const ownerIdEsc = escapeHtml(auth.claims.sub)
  const ownerLoginEsc = escapeHtml(auth.claims.login || 'owner')
  const configJson = JSON.stringify(config).replace(/</g, '\\u003c')

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>StrataOS — Owner God-Mode Console</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100dvh;
      font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: radial-gradient(circle at 50% 20%, #262629 0%, #1F1F1F 55%, #18181B 100%);
      color: #F4F4F5;
      padding: 24px 16px;
    }
    .shell {
      max-width: 920px;
      margin: 0 auto;
      border-radius: 14px;
      background: rgba(39, 39, 42, 0.85);
      backdrop-filter: blur(16px);
      border: 1px solid rgba(255, 255, 255, 0.08);
      padding: 22px;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.55);
    }
    .hdr {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      padding-bottom: 16px;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 6px 12px;
      border-radius: 999px;
      border: 1px solid rgba(56, 189, 248, 0.4);
      background: rgba(56, 189, 248, 0.14);
      color: #38BDF8;
      font-family: ui-monospace, monospace;
      font-size: 12px;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 12px;
      margin-top: 18px;
    }
    .card {
      border-radius: 12px;
      border: 1px solid rgba(255, 255, 255, 0.08);
      background: rgba(24, 24, 27, 0.72);
      padding: 14px;
    }
    .label {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #A1A1AA;
      margin-bottom: 6px;
    }
    .val {
      font-family: ui-monospace, monospace;
      font-size: 14px;
      font-variant-numeric: tabular-nums;
      color: #F4F4F5;
    }
    form { margin-top: 20px; display: grid; gap: 14px; }
    select, input[type="number"], input[type="url"] {
      width: 100%;
      min-height: 44px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: #18181B;
      color: #F4F4F5;
      padding: 8px 12px;
      font-family: ui-monospace, monospace;
      font-size: 13px;
    }
    .check-row {
      display: flex;
      align-items: center;
      gap: 10px;
      min-height: 44px;
      font-size: 13px;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      margin-top: 6px;
    }
    button, a.btn {
      min-height: 44px;
      padding: 0 18px;
      border-radius: 10px;
      font-weight: 600;
      font-size: 13px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      text-decoration: none;
    }
    .primary {
      background: #38BDF8;
      color: #090D16;
      border: none;
    }
    .ghost {
      background: rgba(255, 255, 255, 0.06);
      color: #E4E4E7;
      border: 1px solid rgba(255, 255, 255, 0.12);
    }
    .danger {
      background: rgba(244, 63, 94, 0.16);
      color: #FDA4AF;
      border: 1px solid rgba(244, 63, 94, 0.35);
    }
    #save-status {
      font-family: ui-monospace, monospace;
      font-size: 12px;
      color: #34D399;
      min-height: 18px;
    }
  </style>
</head>
<body>
  <div class="shell">
    <div class="hdr">
      <div>
        <div style="font-size:11px;color:#38BDF8;font-family:ui-monospace,monospace;">STRATAOS // SERVER-GATED OWNER CONSOLE</div>
        <h1 style="margin:4px 0 0;font-size:20px;">God-Mode Runtime & Rootfs Control</h1>
      </div>
      <div class="badge">GitHub ID: ${ownerIdEsc} (@${ownerLoginEsc})</div>
    </div>

    <div class="grid" id="telemetry-grid">
      <div class="card"><div class="label">Cross-Origin Isolation</div><div class="val" id="tel-coi">Checking...</div></div>
      <div class="card"><div class="label">Host Memory & Cores</div><div class="val" id="tel-hw">Checking...</div></div>
      <div class="card"><div class="label">WebGPU Adapter</div><div class="val" id="tel-gpu">Probing...</div></div>
      <div class="card"><div class="label">OPFS Quota / Service Worker</div><div class="val" id="tel-storage">Probing...</div></div>
    </div>

    <form id="godmode-form">
      <div>
        <div class="label">Force Supervisor Tier</div>
        <select id="forcedTier" name="forcedTier">
          <option value="auto">auto (Rust SIMD128 Auto-Detect)</option>
          <option value="Desktop120Hz">Desktop120Hz (Uncapped WebGPU + Ubuntu 26.04)</option>
          <option value="MobileTouch">MobileTouch (Tabbed UI)</option>
          <option value="SchoolSafe">SchoolSafe (Canvas2D + Alpine/BusyBox)</option>
        </select>
      </div>

      <div>
        <div class="label">RAM Override (MiB, 0 = auto)</div>
        <input id="ramOverrideMiB" name="ramOverrideMiB" type="number" min="0" max="4096" step="128" />
      </div>

      <div>
        <div class="label">Rootfs Release Mirror URL (HTTPS)</div>
        <input id="rootfsMirrorUrl" name="rootfsMirrorUrl" type="url" required />
      </div>

      <label class="check-row">
        <input id="forceAlpineFallback" name="forceAlpineFallback" type="checkbox" />
        <span>Force 64-Bit Alpine/BusyBox Instant-Boot Fallback Rootfs</span>
      </label>

      <div class="actions">
        <button class="primary" type="submit">Apply & Persist Signed God-Mode Policy</button>
        <a class="btn ghost" href="/">Return to StrataOS Desktop</a>
        <button class="danger" type="button" id="signout-btn">Lock & Sign Out</button>
      </div>
      <div id="save-status"></div>
    </form>
  </div>

  <script>
    const initialCfg = ${configJson};
    document.getElementById('forcedTier').value = initialCfg.forcedTier;
    document.getElementById('ramOverrideMiB').value = String(initialCfg.ramOverrideMiB || 0);
    document.getElementById('rootfsMirrorUrl').value = initialCfg.rootfsMirrorUrl || '';
    document.getElementById('forceAlpineFallback').checked = Boolean(initialCfg.forceAlpineFallback);

    (async () => {
      document.getElementById('tel-coi').textContent =
        (window.crossOriginIsolated ? 'COI ON • SAB Active' : 'COI OFF');
      document.getElementById('tel-hw').textContent =
        (navigator.deviceMemory || '?') + ' GiB • ' + (navigator.hardwareConcurrency || '?') + ' cores';

      if (navigator.gpu && navigator.gpu.requestAdapter) {
        const ad = await navigator.gpu.requestAdapter().catch(() => null);
        document.getElementById('tel-gpu').textContent = ad
          ? (ad.info?.description || ad.info?.vendor || 'WebGPU Ready')
          : 'Canvas2D Fallback';
      } else {
        document.getElementById('tel-gpu').textContent = 'Canvas2D (No WebGPU)';
      }

      const est = navigator.storage?.estimate ? await navigator.storage.estimate().catch(() => null) : null;
      const usedMb = est && est.usage ? Math.round(est.usage / 1048576) : 0;
      const swState = navigator.serviceWorker?.controller ? 'SW Active' : 'No SW';
      document.getElementById('tel-storage').textContent = usedMb + ' MiB OPFS • ' + swState;
    })();

    document.getElementById('godmode-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const statusEl = document.getElementById('save-status');
      statusEl.textContent = 'Signing configuration...';
      const payload = {
        forcedTier: document.getElementById('forcedTier').value,
        ramOverrideMiB: Number(document.getElementById('ramOverrideMiB').value) || 0,
        rootfsMirrorUrl: document.getElementById('rootfsMirrorUrl').value.trim(),
        forceAlpineFallback: document.getElementById('forceAlpineFallback').checked,
      };
      const res = await fetch('/api/admin/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        statusEl.style.color = '#FDA4AF';
        statusEl.textContent = json.error || 'Failed to save configuration';
        return;
      }
      localStorage.setItem('strataos:godmode:v1', JSON.stringify(json.config));
      statusEl.style.color = '#34D399';
      statusEl.textContent = 'Saved signed HttpOnly config + synced to local Supervisor.';
    });

    document.getElementById('signout-btn').addEventListener('click', async () => {
      await fetch('/api/admin/config', { method: 'DELETE' });
      localStorage.removeItem('strataos:godmode:v1');
      window.location.assign('/');
    });
  </script>
</body>
</html>`

  return new Response(html, {
    status: 200,
    headers: {
      ...SECURITY_HEADERS,
      'Content-Type': 'text/html; charset=utf-8',
    },
  })
}
