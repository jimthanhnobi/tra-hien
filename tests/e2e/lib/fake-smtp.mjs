import net from "node:net";
import http from "node:http";

/**
 * Decodes RFC 2047 UTF-8 Base64 encoded-words (used by BclSmtpTransport for Subject/From).
 */
function decodeRfc2047(value) {
  if (!value) return "";
  return value.replace(/=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=/gi, (_, b64) => {
    try {
      return Buffer.from(b64, "base64").toString("utf8");
    } catch {
      return _;
    }
  });
}

function parseHeaders(headerBlock) {
  const unfolded = headerBlock.replace(/\r?\n[ \t]+/g, " ");
  const map = new Map();
  for (const line of unfolded.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    map.set(key, val);
  }
  return map;
}

function decodeBody(rawBody, transferEncoding) {
  const enc = (transferEncoding || "").trim().toLowerCase();
  if (enc === "base64") {
    const compact = rawBody.replace(/\s+/g, "");
    try {
      return Buffer.from(compact, "base64").toString("utf8");
    } catch {
      return rawBody;
    }
  }
  return rawBody;
}

function parseMime(rawData) {
  const splitIdx = rawData.indexOf("\r\n\r\n");
  const headerBlock = splitIdx >= 0 ? rawData.slice(0, splitIdx) : rawData;
  const bodyBlock = splitIdx >= 0 ? rawData.slice(splitIdx + 4) : "";
  const headers = parseHeaders(headerBlock);

  const subject = decodeRfc2047(headers.get("subject") || "");
  const fromHeader = decodeRfc2047(headers.get("from") || "");
  const contentType = headers.get("content-type") || "";

  let textBody = "";
  let htmlBody = "";

  const boundaryMatch = contentType.match(/boundary="?([^";]+)"?/i);
  if (boundaryMatch) {
    const boundary = boundaryMatch[1];
    const parts = bodyBlock.split(`--${boundary}`);
    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed || trimmed === "--") continue;
      const cleaned = part.replace(/^\r?\n/, "").replace(/\r?\n$/, "");
      const pIdx = cleaned.indexOf("\r\n\r\n");
      if (pIdx < 0) continue;
      const pHeaders = parseHeaders(cleaned.slice(0, pIdx));
      const pBody = decodeBody(cleaned.slice(pIdx + 4), pHeaders.get("content-transfer-encoding"));
      const pType = (pHeaders.get("content-type") || "").toLowerCase();
      if (pType.includes("text/plain")) {
        textBody = pBody;
      } else if (pType.includes("text/html")) {
        htmlBody = pBody;
      }
    }
  } else {
    const decoded = decodeBody(bodyBlock, headers.get("content-transfer-encoding"));
    if (contentType.toLowerCase().includes("text/html")) {
      htmlBody = decoded;
    } else {
      textBody = decoded;
    }
  }

  return { subject, fromHeader, textBody, htmlBody };
}

function extractAddress(commandArg) {
  const match = commandArg.match(/<([^>]+)>/);
  return (match ? match[1] : commandArg).trim().toLowerCase();
}

/**
 * Zero-dependency loopback SMTP capture server with a local HTTP inspector API.
 */
export async function startFakeSmtpServer() {
  const messages = [];
  const activeSmtpSockets = new Set();
  let seq = 0;

  const smtpServer = net.createServer((socket) => {
    activeSmtpSockets.add(socket);
    socket.on("close", () => activeSmtpSockets.delete(socket));
    socket.setEncoding("utf8");
    let buffer = "";
    let inData = false;
    let dataBuffer = "";
    let mailFrom = "";
    let rcptTo = [];

    const writeLine = (line) => {
      if (!socket.destroyed) {
        socket.write(`${line}\r\n`);
      }
    };

    writeLine("220 teapremium-e2e.local ESMTP Ready");

    socket.on("data", (chunk) => {
      buffer += chunk;

      while (true) {
        if (inData) {
          const endIdx = buffer.indexOf("\r\n.\r\n");
          if (endIdx < 0) {
            // Keep trailing 4 chars in buffer to detect boundary split across chunks.
            if (buffer.length > 4) {
              dataBuffer += buffer.slice(0, buffer.length - 4);
              buffer = buffer.slice(buffer.length - 4);
            }
            return;
          }
          const rawMessage = (dataBuffer + buffer.slice(0, endIdx)).replace(/\r\n\.\./g, "\r\n.");
          buffer = buffer.slice(endIdx + 5);
          dataBuffer = "";
          inData = false;

          const parsed = parseMime(rawMessage);
          messages.push({
            id: ++seq,
            mailFrom,
            rcptTo: [...rcptTo],
            fromHeader: parsed.fromHeader,
            subject: parsed.subject,
            textBody: parsed.textBody,
            htmlBody: parsed.htmlBody,
            receivedAt: new Date().toISOString()
          });
          mailFrom = "";
          rcptTo = [];
          writeLine("250 2.0.0 OK queued");
          continue;
        }

        const lineIdx = buffer.indexOf("\r\n");
        if (lineIdx < 0) return;
        const line = buffer.slice(0, lineIdx);
        buffer = buffer.slice(lineIdx + 2);

        const upper = line.toUpperCase();
        if (upper.startsWith("EHLO ") || upper === "EHLO") {
          writeLine("250-teapremium-e2e.local");
          writeLine("250 SIZE 10485760");
        } else if (upper.startsWith("HELO ") || upper === "HELO") {
          writeLine("250 teapremium-e2e.local");
        } else if (upper.startsWith("MAIL FROM:")) {
          mailFrom = extractAddress(line.slice(10));
          rcptTo = [];
          writeLine("250 2.1.0 OK");
        } else if (upper.startsWith("RCPT TO:")) {
          rcptTo.push(extractAddress(line.slice(8)));
          writeLine("250 2.1.5 OK");
        } else if (upper === "DATA") {
          inData = true;
          dataBuffer = "";
          writeLine("354 End data with <CR><LF>.<CR><LF>");
        } else if (upper === "RSET") {
          mailFrom = "";
          rcptTo = [];
          writeLine("250 OK");
        } else if (upper === "NOOP") {
          writeLine("250 OK");
        } else if (upper === "QUIT") {
          writeLine("221 2.0.0 Bye");
          socket.end();
          return;
        } else {
          writeLine("502 Command not implemented");
        }
      }
    });

    socket.on("error", () => {
      // Ignore client reset after QUIT.
    });
  });

  await new Promise((resolve, reject) => {
    smtpServer.once("error", reject);
    smtpServer.listen(0, "127.0.0.1", resolve);
  });
  const smtpPort = smtpServer.address().port;

  const inspectorServer = http.createServer((req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (req.method === "GET" && url.pathname === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, count: messages.length }));
      return;
    }
    if (req.method === "GET" && url.pathname === "/messages") {
      const toFilter = url.searchParams.get("to")?.trim().toLowerCase();
      const filtered = toFilter
        ? messages.filter((m) => m.rcptTo.includes(toFilter))
        : messages;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ messages: filtered }));
      return;
    }
    if (req.method === "DELETE" && url.pathname === "/messages") {
      messages.length = 0;
      res.writeHead(204);
      res.end();
      return;
    }
    res.writeHead(404);
    res.end("Not Found");
  });

  await new Promise((resolve, reject) => {
    inspectorServer.once("error", reject);
    inspectorServer.listen(0, "127.0.0.1", resolve);
  });
  const inspectorPort = inspectorServer.address().port;

  function closeWithTimeout(closeFn, timeoutMs = 3000) {
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      timer.unref();
      closeFn(done);
    });
  }

  return {
    smtpHost: "127.0.0.1",
    smtpPort,
    inspectorUrl: `http://127.0.0.1:${inspectorPort}`,
    getMessages: () => [...messages],
    clearMessages: () => {
      messages.length = 0;
    },
    close: async () => {
      await Promise.all([
        closeWithTimeout((done) => {
          smtpServer.close(done);
          for (const socket of activeSmtpSockets) {
            socket.destroy();
          }
          activeSmtpSockets.clear();
        }),
        closeWithTimeout((done) => {
          inspectorServer.close(done);
          inspectorServer.closeAllConnections?.();
        })
      ]);
    }
  };
}
