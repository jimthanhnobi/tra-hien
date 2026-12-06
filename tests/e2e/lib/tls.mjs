import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

/**
 * Generates an ephemeral self-signed X.509 certificate + private key inside the provided OS temp
 * directory (never inside the repository) for shop.e2e.local and admin.e2e.local, and returns the
 * PEM material along with its exact SHA-256 SPKI pin for Chromium --ignore-certificate-errors-spki-list.
 */
export function generateEphemeralTlsCert(tempDir) {
  const keyPath = path.join(tempDir, "e2e-tls.key");
  const certPath = path.join(tempDir, "e2e-tls.crt");
  const confPath = path.join(tempDir, "openssl.cnf");

  const opensslConf = [
    "[req]",
    "distinguished_name = req_distinguished_name",
    "x509_extensions = v3_req",
    "prompt = no",
    "[req_distinguished_name]",
    "CN = shop.e2e.local",
    "[v3_req]",
    "basicConstraints = CA:FALSE",
    "keyUsage = digitalSignature, keyEncipherment",
    "extendedKeyUsage = serverAuth",
    "subjectAltName = @alt_names",
    "[alt_names]",
    "DNS.1 = shop.e2e.local",
    "DNS.2 = admin.e2e.local",
    "IP.1 = 127.0.0.1"
  ].join("\n");

  fs.writeFileSync(confPath, opensslConf, "utf8");

  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-sha256",
      "-days",
      "2",
      "-keyout",
      keyPath,
      "-out",
      certPath,
      "-config",
      confPath
    ],
    { stdio: "pipe" }
  );

  const keyPem = fs.readFileSync(keyPath, "utf8");
  const certPem = fs.readFileSync(certPath, "utf8");
  const spkiDer = crypto.createPublicKey(certPem).export({ type: "spki", format: "der" });
  const spkiPin = crypto.createHash("sha256").update(spkiDer).digest("base64");

  return { keyPem, certPem, spkiPin, keyPath, certPath };
}
