import crypto from "node:crypto";
import path from "node:path";
import { execFileSync } from "node:child_process";

const POSTGRES_IMAGE = process.env.E2E_PG_IMAGE || "postgres:17-alpine";

function execCmd(cmd, args, options = {}) {
  return execFileSync(cmd, args, {
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    ...options
  });
}

function randomSecret(bytes = 18) {
  return crypto.randomBytes(bytes).toString("hex");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Starts an isolated ephemeral PostgreSQL 17 container, provisions tp_owner / tp_app / tp_readonly
 * via infra/postgres/init-roles.sql, and runs EF Core migrations strictly as tp_owner.
 */
export async function startEphemeralPostgres(repoRoot) {
  const runTag = crypto.randomBytes(4).toString("hex");
  const containerName = `tp-e2e-pg-${runTag}`;
  const dbName = "teapremium_e2e";
  const superPassword = randomSecret();
  const ownerPassword = randomSecret();
  const appPassword = randomSecret();
  const readonlyPassword = randomSecret();
  const pgHost = process.env.E2E_PG_HOST || process.env.TESTCONTAINERS_HOST_OVERRIDE || "127.0.0.1";

  let started = false;
  const stop = () => {
    if (!started) return;
    started = false;
    try {
      execCmd("docker", ["rm", "-f", containerName]);
    } catch {
      // Best-effort cleanup; container may already be gone.
    }
  };

  try {
    execCmd("docker", [
      "run",
      "-d",
      "--rm",
      "--name",
      containerName,
      "--label",
      "org.tra-hien.e2e=true",
      "-p",
      "5432",
      "-e",
      `POSTGRES_PASSWORD=${superPassword}`,
      POSTGRES_IMAGE,
      "-c",
      "fsync=off",
      "-c",
      "synchronous_commit=off",
      "-c",
      "full_page_writes=off",
      "-c",
      "max_connections=200"
    ]);
    started = true;

    // Resolve the dynamically mapped host port.
    const portOutput = execCmd("docker", ["port", containerName, "5432/tcp"]).trim();
    const firstLine = portOutput.split(/\r?\n/)[0] || "";
    const portMatch = firstLine.match(/:(\d+)$/);
    if (!portMatch) {
      throw new Error(`Could not determine mapped PostgreSQL port from: '${portOutput}'`);
    }
    const pgPort = Number(portMatch[1]);

    // Wait over TCP: while the image initializes, a temporary server answers on the Unix socket only and is
    // then shut down, so a socket check can report "ready" just before the server disappears.
    const readyDeadline = Date.now() + 30_000;
    let ready = false;
    while (Date.now() < readyDeadline) {
      try {
        execCmd("docker", ["exec", containerName, "pg_isready", "-h", "127.0.0.1", "-U", "postgres", "-q"]);
        ready = true;
        break;
      } catch {
        await sleep(300);
      }
    }
    if (!ready) {
      throw new Error(`Ephemeral PostgreSQL container ${containerName} did not become ready within 30s.`);
    }

    // Copy infra/postgres SQL scripts into the container (works identically in Docker-out-of-Docker and GHA).
    const initSourceDir = path.join(repoRoot, "infra", "postgres");
    execCmd("docker", ["exec", containerName, "mkdir", "-p", "/tmp/tp-init"]);
    execCmd("docker", ["cp", `${initSourceDir}${path.sep}.`, `${containerName}:/tmp/tp-init/`]);

    // Provision tp_owner, tp_app, tp_readonly using the authoritative repo script.
    execCmd("docker", [
      "exec",
      "-e",
      `PGPASSWORD=${superPassword}`,
      "-e",
      `TP_DATABASE=${dbName}`,
      "-e",
      `TP_OWNER_PASSWORD=${ownerPassword}`,
      "-e",
      `TP_APP_PASSWORD=${appPassword}`,
      "-e",
      `TP_READONLY_PASSWORD=${readonlyPassword}`,
      containerName,
      "psql",
      "-U",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-f",
      "/tmp/tp-init/init-roles.sql"
    ]);

    const ownerConnectionString = `Host=${pgHost};Port=${pgPort};Database=${dbName};Username=tp_owner;Password=${ownerPassword}`;
    const appConnectionString = `Host=${pgHost};Port=${pgPort};Database=${dbName};Username=tp_app;Password=${appPassword}`;

    // Apply all EF Core migrations as tp_owner (grants tp_app and tp_readonly runtime privileges).
    execCmd("dotnet", ["tool", "restore"], { cwd: repoRoot });
    execCmd(
      "dotnet",
      [
        "ef",
        "database",
        "update",
        "--no-build",
        "--context",
        "AppDbContext",
        "--project",
        "backend/src/TeaPremium.Infrastructure",
        "--startup-project",
        "backend/src/TeaPremium.Infrastructure"
      ],
      {
        cwd: repoRoot,
        env: {
          ...process.env,
          ConnectionStrings__Default: ownerConnectionString
        }
      }
    );

    const execPsql = (sql, vars = {}) => {
      const args = [
        "exec",
        "-i",
        "-e",
        `PGPASSWORD=${ownerPassword}`,
        containerName,
        "psql",
        "-U",
        "tp_owner",
        "-d",
        dbName,
        "-v",
        "ON_ERROR_STOP=1",
        "-At"
      ];
      for (const [key, val] of Object.entries(vars)) {
        args.push("-v", `${key}=${String(val)}`);
      }
      return execCmd("docker", args, { input: sql }).trim();
    };

    return {
      containerName,
      dbName,
      pgHost,
      pgPort,
      ownerPassword,
      appPassword,
      ownerConnectionString,
      appConnectionString,
      execPsql,
      stop
    };
  } catch (err) {
    stop();
    throw err;
  }
}
