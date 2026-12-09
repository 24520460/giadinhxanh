const fs = require("fs");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");

const ROOT_DIR = path.resolve(__dirname, "..", "..");

/**
 * Đọc biến môi trường từ .env, .env.local và process.env.
 */
function loadEnvConfig() {
  const envVars = {};
  const envFiles = [path.join(ROOT_DIR, ".env"), path.join(ROOT_DIR, ".env.local")];
  let filesLoaded = 0;

  for (const filePath of envFiles) {
    if (fs.existsSync(filePath)) {
      const content = fs.readFileSync(filePath, "utf8");
      content.split(/\r?\n/).forEach((line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) return;
        const eqIdx = trimmed.indexOf("=");
        if (eqIdx === -1) return;
        const key = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        envVars[key] = val;
      });
      filesLoaded++;
    }
  }

  if (filesLoaded === 0) {
    console.warn("[env] Không tìm thấy file .env hoặc .env.local. Sử dụng process.env và giá trị mặc định.");
  }

  const supabaseUrl =
    envVars.NEXT_PUBLIC_SUPABASE_URL ||
    envVars.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    "";
  const supabaseAnonKey =
    envVars.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    envVars.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    "";
  const supabaseServiceKey =
    envVars.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "";
  const authSecret =
    envVars.GDX_AUTH_SECRET ||
    process.env.GDX_AUTH_SECRET ||
    supabaseServiceKey ||
    "gdx-local-auth-secret-2026";
  const port = Number(envVars.PORT || process.env.PORT || 3000);
  const appEnvRaw = (
    envVars.APP_ENV ||
    process.env.APP_ENV ||
    envVars.ENV ||
    envVars.NODE_ENV ||
    process.env.ENV ||
    process.env.NODE_ENV ||
    ""
  )
    .trim()
    .toLowerCase();
  const vercelEnv = (envVars.VERCEL_ENV || process.env.VERCEL_ENV || "").trim().toLowerCase();
  let appEnv = "development";
  if (appEnvRaw === "production" || vercelEnv === "production") {
    appEnv = "production";
  } else if (appEnvRaw === "staging" || appEnvRaw === "preview" || vercelEnv === "preview") {
    appEnv = "staging";
  } else if (appEnvRaw) {
    appEnv = appEnvRaw;
  }

  const sentryDsn = (envVars.SENTRY_DSN || process.env.SENTRY_DSN || "").trim();
  const gaMeasurementId = (envVars.GA_MEASUREMENT_ID || process.env.GA_MEASUREMENT_ID || "").trim();
  const commitSha = (
    envVars.VERCEL_GIT_COMMIT_SHA ||
    process.env.VERCEL_GIT_COMMIT_SHA ||
    envVars.GITHUB_SHA ||
    process.env.GITHUB_SHA ||
    ""
  ).trim();

  return {
    rootDir: ROOT_DIR,
    supabaseUrl: supabaseUrl.trim(),
    supabaseAnonKey: supabaseAnonKey.trim(),
    supabaseServiceKey: supabaseServiceKey.trim(),
    authSecret: authSecret.trim(),
    port,
    env: appEnv,
    appEnv,
    sentryDsn,
    gaMeasurementId,
    commitSha
  };
}

function getAppEnvironment(req, searchParams) {
  if (searchParams) {
    const mode = (searchParams.get("mode") || searchParams.get("env") || "").trim().toLowerCase();
    if (mode === "production") return "production";
    if (mode === "staging") return "staging";
  }
  if (req && req.headers) {
    const headerMode = (req.headers["x-gdx-mode"] || req.headers["x-mode"] || "").trim().toLowerCase();
    if (headerMode === "production") return "production";
    if (headerMode === "staging") return "staging";
  }
  const cfg = loadEnvConfig();
  if (cfg.appEnv === "production") return "production";
  if (cfg.appEnv === "staging") return "staging";
  return "development";
}

function isProductionMode(req, searchParams) {
  return getAppEnvironment(req, searchParams) === "production";
}

function getSupabaseClient() {
  const cfg = loadEnvConfig();
  const activeKey = cfg.supabaseServiceKey || cfg.supabaseAnonKey;
  if (!cfg.supabaseUrl || !activeKey) {
    return { client: null, config: cfg };
  }
  try {
    const client = createClient(cfg.supabaseUrl, activeKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    return { client, config: cfg };
  } catch (err) {
    return { client: null, config: cfg, error: err.message };
  }
}

module.exports = {
  ROOT_DIR,
  loadEnvConfig,
  getAppEnvironment,
  isProductionMode,
  getSupabaseClient
};
