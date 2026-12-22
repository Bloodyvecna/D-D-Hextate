const fs = require("node:fs");
const path = require("node:path");

function loadModPacks(modsDir = __dirname, schemaVersion = 1) {
  const resolvedDir = path.resolve(modsDir);
  if (!fs.existsSync(resolvedDir)) {
    return { packs: [], warnings: [`Mods directory not found: ${modsDir}`] };
  }
  if (!fs.statSync(resolvedDir).isDirectory()) {
    throw new Error(`Mods path is not a directory: ${modsDir}`);
  }

  const packs = [];
  const warnings = [];
  for (const entry of fs.readdirSync(resolvedDir, { withFileTypes: true })
    .filter((item) => item.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))) {
    const manifestPath = path.join(resolvedDir, entry.name, "mod.json");
    if (!fs.existsSync(manifestPath)) {
      warnings.push(`Missing mod manifest: ${manifestPath}`);
      continue;
    }

    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    } catch (error) {
      throw new Error(`Invalid mod manifest ${manifestPath}: ${error.message}`, { cause: error });
    }
    if (manifest.schemaVersion !== schemaVersion) {
      warnings.push(`Unsupported schemaVersion in ${manifestPath}: ${manifest.schemaVersion}`);
      continue;
    }
    if (typeof manifest.packId !== "string" || manifest.packId.trim() === "") {
      throw new Error(`Mod manifest requires a non-empty packId: ${manifestPath}`);
    }
    packs.push({ ...manifest, sourcePath: manifestPath });
  }
  return { packs, warnings };
}

module.exports = { loadModPacks };
