/**
 * Sauvegarde complète de la base de l'ERP dans un fichier SQL compressé.
 *
 *   node --env-file=.env scripts/sauvegarde-bd.mjs [étiquette] [--detail]
 *
 * Lancée chaque nuit par le cron du serveur (scripts/sauvegarde-nuit.sh).
 * Destination : ~/sauvegardes-cockpit, ou SAUVEGARDES_DIR.
 *
 * En JavaScript parce que l'hébergement ne donne pas mysqldump aux comptes.
 * Restauration, avec n'importe quel client MySQL / MariaDB, ou phpMyAdmin :
 *   gunzip -c fichier.sql.gz | mariadb <base>
 *
 * La lecture se fait dans une seule transaction : la copie est cohérente même
 * si quelqu'un travaille dans l'ERP pendant ce temps.
 *
 * Ménage : un fichier s'efface après 31 jours, MAIS les 30 plus récents
 * restent toujours. Si le cron s'arrête deux mois, la première sauvegarde qui
 * repart n'efface donc pas tout ce qu'il restait.
 */
import { createReadStream, createWriteStream, mkdirSync, readdirSync, renameSync, statSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { createGunzip, createGzip } from "node:zlib";
import mariadb from "mariadb";

const JOURS_GARDES = 31;
const MINIMUM_GARDE = 30;
const LIGNES_PAR_INSERT = 200;
const POIDS_PAR_INSERT = 1_000_000; // les images : loin sous max_allowed_packet
const PREFIXE = "cockpit-";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL est requis");
  process.exit(1);
}
const u = new URL(process.env.DATABASE_URL);
const base = decodeURIComponent(u.pathname.slice(1));
const dossier = process.env.SAUVEGARDES_DIR || path.join(homedir(), "sauvegardes-cockpit");
const etiquette = (process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "manuelle").replace(/[^a-z0-9-]/gi, "");

const p2 = (n) => String(n).padStart(2, "0");
const d = new Date();
const horodatage = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;

mkdirSync(dossier, { recursive: true, mode: 0o700 });
const fichier = path.join(dossier, `${PREFIXE}${horodatage}-${etiquette}.sql.gz`);
const partiel = `${fichier}.partiel`;

let conn;
const bilan = [];
let total = 0;
try {
  conn = await mariadb.createConnection({
    host: u.hostname,
    port: Number(u.port || 3306),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: base,
    connectTimeout: 20_000,
    // Tout reste tel que la base l'écrit : aucune conversion de date, de
    // nombre ou de JSON qui pourrait changer une valeur au passage.
    dateStrings: true,
    bigIntAsNumber: false,
    autoJsonMap: false,
  });

  const gzip = createGzip({ level: 6 });
  const sortie = createWriteStream(partiel, { mode: 0o600 });
  let panne = null;
  const fini = new Promise((resolve, reject) => {
    const rate = (e) => { panne = e; reject(e); };
    sortie.on("finish", resolve);
    sortie.on("error", rate);
    gzip.on("error", rate);
  });
  fini.catch(() => {}); // relu par « await fini » ou par « panne »
  gzip.pipe(sortie);
  const ecrire = async (texte) => {
    if (panne) throw panne;
    if (!gzip.write(texte)) {
      await Promise.race([new Promise((r) => gzip.once("drain", r)), fini]);
    }
  };

  await conn.query("SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ");
  await conn.query("START TRANSACTION WITH CONSISTENT SNAPSHOT");
  const tables = (await conn.query({ sql: "SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'", rowsAsArray: true })).map((l) => l[0]);
  if (!tables.length) throw new Error("aucune table trouvée");

  await ecrire(`-- Sauvegarde de la base ${base}, ${d.toISOString()}\n`);
  await ecrire("SET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS = 0;\nSET UNIQUE_CHECKS = 0;\nSET SQL_MODE = 'NO_AUTO_VALUE_ON_ZERO';\n\n");

  for (const table of tables) {
    const nom = `\`${table.replaceAll("`", "``")}\``;
    const creation = (await conn.query({ sql: `SHOW CREATE TABLE ${nom}`, rowsAsArray: true }))[0][1];
    await ecrire(`DROP TABLE IF EXISTS ${nom};\n${creation};\n\n`);
    let lignes = 0;
    let lot = [];
    let poids = 0;
    const vider = async () => {
      if (!lot.length) return;
      await ecrire(`INSERT INTO ${nom} VALUES\n${lot.join(",\n")};\n`);
      lot = [];
      poids = 0;
    };
    for await (const ligne of conn.queryStream({ sql: `SELECT * FROM ${nom}`, rowsAsArray: true })) {
      const texte = `(${ligne.map((v) => (Buffer.isBuffer(v) ? `x'${v.toString("hex")}'` : conn.escape(v))).join(",")})`;
      lot.push(texte);
      poids += texte.length;
      lignes += 1;
      if (lot.length >= LIGNES_PAR_INSERT || poids > POIDS_PAR_INSERT) await vider();
    }
    await vider();
    await ecrire("\n");
    bilan.push([table, lignes]);
    total += lignes;
  }
  await conn.query("COMMIT");
  const marqueFin = `-- Sauvegarde terminée : ${bilan.length} tables, ${total} lignes`;
  await ecrire(`SET FOREIGN_KEY_CHECKS = 1;\nSET UNIQUE_CHECKS = 1;\n${marqueFin}\n`);
  gzip.end();
  await fini;

  // Le fichier est relu au complet : s'il ne se décompresse pas jusqu'à la
  // dernière ligne, il ne vaut rien et ne prend pas la place d'un bon.
  let queue = "";
  for await (const bloc of createReadStream(partiel).pipe(createGunzip()).setEncoding("utf8")) {
    queue = (queue + bloc).slice(-500);
  }
  if (!queue.trimEnd().endsWith(marqueFin)) throw new Error("le fichier écrit est incomplet");
  renameSync(partiel, fichier);
} catch (erreur) {
  try { unlinkSync(partiel); } catch {}
  console.error(`${new Date().toISOString()} ÉCHEC de la sauvegarde : ${erreur.message}`);
  process.exit(1);
} finally {
  await conn?.end().catch(() => {});
}

// Ménage, seulement après une sauvegarde réussie.
const limite = Date.now() - JOURS_GARDES * 86_400_000;
const effaces = readdirSync(dossier)
  .filter((f) => f.startsWith(PREFIXE) && f.endsWith(".sql.gz"))
  .sort()
  .reverse()
  .slice(MINIMUM_GARDE)
  .filter((f) => statSync(path.join(dossier, f)).mtimeMs < limite);
for (const f of effaces) unlinkSync(path.join(dossier, f));

const mo = (statSync(fichier).size / 1_048_576).toFixed(1);
console.log(`${new Date().toISOString()} sauvegarde faite : ${path.basename(fichier)} (${mo} Mo, ${bilan.length} tables, ${total} lignes)${effaces.length ? `, ${effaces.length} ancienne(s) effacée(s)` : ""}`);
if (process.argv.includes("--detail")) for (const [t, n] of bilan) console.log(`  ${t} : ${n}`);
