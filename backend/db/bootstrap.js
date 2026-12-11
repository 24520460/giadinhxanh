const { getSupabaseClient } = require("../config/env");
const { ensureLocalDb, computeWorkerPublicProfiles } = require("./localStore");

const GEO_CACHE_TTL_MS = 10 * 60 * 1000;
const geoCache = new Map();

const BOOTSTRAP_TABLES = [
  "province",
  "ward",
  "users",
  "customer_profiles",
  "business_profiles",
  "worker_profiles",
  "service_categories",
  "services",
  "worker_services",
  "worker_areas",
  "availability_schedules",
  "availability_exceptions",
  "bookings",
  "booking_status_history",
  "reviews",
  "favorites",
  "support_tickets",
  "customer_addresses",
  "ticket_messages",
  "notifications",
  "audit_logs",
  "ai_conversations",
  "ai_messages"
];
const BUSINESS_PAGED_KEYS = {
  users: "user_id",
  worker_profiles: "worker_id",
  business_profiles: "business_id",
  service_categories: "category_id",
  services: "service_id",
  worker_services: "id_pro_ser",
  bookings: "booking_id"
};

function normalizeAssetPath(url) {
  if (!url || typeof url !== "string") return url;
  if (url.startsWith("http://") || url.startsWith("https://") || url.startsWith("/")) {
    return url;
  }
  return "/" + url.replace(/^\.\//, "");
}

async function fetchSupabaseTable(client, tableName, cacheScope = "", pageKey = null) {
  const isProvince = tableName === "province" || tableName === "provinces";
  const isWard = tableName === "ward" || tableName === "wards";
  const isGeo = isProvince || isWard;
  const cacheKey = isGeo ? `${cacheScope}:${isProvince ? "provinces" : "wards"}` : "";

  if (isGeo && cacheScope) {
    const cached = geoCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return { name: tableName, data: cached.data, error: null };
    }
  }

  let target = isProvince ? "provinces" : isWard ? "wards" : tableName;
  let res = await (pageKey
    ? client.from(target).select("*", { count: "exact" })
    : client.from(target).select("*"));
  if (res.error && isProvince) {
    target = "province";
    res = await client.from(target).select("*");
  } else if (res.error && isWard) {
    target = "ward";
    res = await client.from(target).select("*");
  }

  if (res.error) {
    return { name: tableName, data: [], error: res.error };
  }

  let allData = res.data || [];
  if (pageKey && (res.count > allData.length || (res.count == null && allData.length === 1000))) {
    // Restart from the first page with a stable sort before joining the pages.
    const pageSize = allData.length || 1000;
    allData = [];
    for (let from = 0; res.count == null || from < res.count; from += pageSize) {
      const page = await client.from(target).select("*").order(pageKey).range(from, from + pageSize - 1);
      if (page.error) return { name: tableName, data: [], error: page.error };
      allData.push(...(page.data || []));
      if ((page.data || []).length < pageSize) break;
    }
    if (res.count != null && allData.length < res.count) {
      return { name: tableName, data: [], error: { message: "Không thể tải đủ dữ liệu doanh nghiệp." } };
    }
  }
  if (isWard && allData.length === 1000) {
    const pageRequests = [1, 2, 3, 4, 5].map((page) => {
      const from = page * 1000;
      return client.from(target).select("*").range(from, from + 999);
    });
    const pageResults = await Promise.all(pageRequests);
    for (const pageRes of pageResults) {
      if (pageRes.error || !Array.isArray(pageRes.data) || pageRes.data.length === 0) break;
      allData = allData.concat(pageRes.data);
      if (pageRes.data.length < 1000) break;
    }
  }

  if (isGeo && cacheScope && allData.length > 0) {
    geoCache.set(cacheKey, { data: allData, expiresAt: Date.now() + GEO_CACHE_TTL_MS });
  }

  return { name: tableName, data: allData, error: null };
}

function getPublicCatalog(results) {
  const services = results.find((result) => result.name === "services");
  if (!services || services.error) return undefined;

  const categories = results.find((result) => result.name === "service_categories");
  const catalog = {
    service_categories: categories?.error ? [] : (categories?.data || [])
      .filter((category) => category.status === true)
      .map(({ category_id, category_name, name, slug, status }) => ({
        category_id, category_name, name, slug, status,
      })),
    services: services.data.filter((service) => service.is_active === true)
      .map(({ service_id, category_id, title, description, price, pricing_type, estimated_duration, image_url, is_active }) => ({
        service_id, category_id, title, description, price, pricing_type, estimated_duration, image_url, is_active,
      })),
  };
  sanitizeServicesAndCategories(catalog);
  return catalog;
}

function sanitizeServicesAndCategories(remoteDb, { includeAllServices = false, includeAllCategories = false, paginateBusinessData = false } = {}) {
  if (!remoteDb) return;
  if (Array.isArray(remoteDb.service_categories) && !includeAllCategories) {
    remoteDb.service_categories = remoteDb.service_categories.filter((c) => {
      const name = (c.category_name || c.name || "").toLowerCase();
      const slug = (c.slug || "").toLowerCase();
      if (name.includes("repair") || name.includes("sửa") || slug.includes("repair") || name.includes("archived")) {
        return false;
      }
      if (c.status === false) return false;
      return true;
    });
  }
  if (Array.isArray(remoteDb.services)) {
    remoteDb.services = remoteDb.services
      .filter((s) => {
        const t = (s.title || "").toLowerCase();
        return includeAllServices || s.business_id != null || !(t.includes("repair") || t.includes("sửa") || t.includes("appliance"));
      })
      .map((s) => {
        if (paginateBusinessData) return s;
        const t = (s.title || "").toLowerCase();
        let img = s.image_url;
        if (!img) {
          if (t.includes("nấu") || t.includes("cơm")) img = "/assets/cooking-family-meal.jpg";
          else if (t.includes("đầu bếp") || t.includes("tiệc")) img = "/assets/cooking-chef-prep.jpg";
          else if (t.includes("deep") || t.includes("sâu") || t.includes("tổng vệ sinh")) img = "/assets/cleaning-deep.jpg";
          else img = "/assets/cleaning-livingroom.jpg";
        }
        return { ...s, image_url: normalizeAssetPath(img) };
      });
  }
  if (Array.isArray(remoteDb.worker_profiles)) {
    remoteDb.worker_profiles = remoteDb.worker_profiles.map((profile) =>
      profile.avatar_url ? { ...profile, avatar_url: normalizeAssetPath(profile.avatar_url) } : profile
    );
  }
  if (Array.isArray(remoteDb.bookings)) {
    remoteDb.bookings = remoteDb.bookings.map((b) => {
      if (!b.dispatch_type && b.notes && b.notes.includes("[BROADCAST_POOL]") && b.status === "pending") {
        return { ...b, worker_id: null, dispatch_type: "broadcast" };
      }
      return b;
    });
  }
}

async function fetchBootstrapData(isProd = false, options = {}) {
  const { client, config } = getSupabaseClient();

  if (isProd) {
    if (!client) {
      return {
        ok: false,
        mode: "production",
        isProduction: true,
        connected: false,
        error:
          "Production Mode (Zero Mock Data) yêu cầu kết nối Supabase trực tiếp. Vui lòng cấu hình NEXT_PUBLIC_SUPABASE_URL và NEXT_PUBLIC_SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY."
      };
    }

    try {
      const cacheScope = config.supabaseUrl || "default";
      const results = await Promise.all(BOOTSTRAP_TABLES.map((t) =>
        fetchSupabaseTable(client, t, cacheScope, options.paginateBusinessData ? BUSINESS_PAGED_KEYS[t] : null)));
      const hasError = results.find((r) => r.error);
      if (hasError) {
        const missingTables = results.filter((result) => ["PGRST205", "42P01"].includes(result.error?.code));
        return {
          ok: false,
          mode: "production",
          isProduction: true,
          connected: false,
          catalog: getPublicCatalog(results),
          ...(missingTables.length ? { code: "SUPABASE_SCHEMA_MISMATCH", missingTables: missingTables.map((result) => result.name) } : {}),
          error: `Lỗi truy vấn Supabase trong Production Mode: ${hasError.error.message}`
        };
      }

      const remoteDb = {};
      results.forEach((r) => {
        remoteDb[r.name] = r.data || [];
      });
      remoteDb.provinces = remoteDb.province;
      remoteDb.wards = remoteDb.ward;
      sanitizeServicesAndCategories(remoteDb, options);
      remoteDb.session = null;
      remoteDb.worker_public_profiles = computeWorkerPublicProfiles(remoteDb);

      return {
        ok: true,
        mode: "production",
        isProduction: true,
        connected: true,
        supabaseUrl: config.supabaseUrl,
        data: remoteDb
      };
    } catch (err) {
      return {
        ok: false,
        mode: "production",
        isProduction: true,
        connected: false,
        error: `Lỗi kết nối Supabase trong Production Mode: ${err.message}`
      };
    }
  }

  const { local_worker_credentials: _localCredentials, ...localDb } = ensureLocalDb();
  sanitizeServicesAndCategories(localDb, options);
  localDb.worker_public_profiles = computeWorkerPublicProfiles(localDb);
  return {
    ok: true,
    mode: "local_sql_store",
    connected: Boolean(client),
    isProduction: false,
    supabaseUrl: config.supabaseUrl || null,
    data: localDb
  };
}

module.exports = {
  fetchSupabaseTable,
  sanitizeServicesAndCategories,
  fetchBootstrapData
};
