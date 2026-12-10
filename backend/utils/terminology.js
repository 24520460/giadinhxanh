function normalizeRole(role) {
  if (role === "provider") return "worker";
  if (role === "company") return "business";
  return role;
}

function migrateLocalTerminology(value, field) {
  if (Array.isArray(value)) return value.map((item) => migrateLocalTerminology(item, field));
  if (value && typeof value === "object") {
    const entries = [];
    for (const [oldField, item] of Object.entries(value)) {
      const newField = oldField.replace(/(^|_)(provider|company)(?=_|$)/g, (_, prefix, role) => prefix + normalizeRole(role));
      if (newField !== oldField && Object.hasOwn(value, newField)) continue;
      entries.push([newField, migrateLocalTerminology(item, newField)]);
    }
    return Object.fromEntries(entries);
  }
  if (["role", "sender_role", "user_role", "actor_role"].includes(field)) return normalizeRole(value);
  if (typeof value === "string") {
    if (field === "avatar_url") return value.replace(/^\/assets\/provider-(ha|lan|mai|tuan)\.jpg$/, "/assets/worker-$1.jpg");
    if (field === "link") return value.replace(/^\/(provider|company)(?=\/|[?#]|$)/, (_, role) => `/${normalizeRole(role)}`);
  }
  return value;
}

module.exports = { migrateLocalTerminology, normalizeRole };
