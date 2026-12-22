"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_RETENTION_DAYS = 7;
const DEFAULT_MAX_FILE_BYTES = 1024 * 1024;
const DEFAULT_MAX_TOTAL_BYTES = 7 * 1024 * 1024;
const JOURNAL_FILE_RE = /^journal-(\d{4}-\d{2}-\d{2})-(\d+)\.jsonl$/;
const ACTIVE_SESSION_FILE = "active-session.json";
const INSTALLATION_ID_FILE = "installation-id.json";

function localDateKey(nowMs) {
  const date = new Date(nowMs);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

class DiagnosticJournal {
  constructor(directory, options = {}) {
    this.directory = directory;
    this.retentionDays = options.retentionDays || DEFAULT_RETENTION_DAYS;
    this.maxFileBytes = options.maxFileBytes || DEFAULT_MAX_FILE_BYTES;
    this.maxTotalBytes = options.maxTotalBytes || DEFAULT_MAX_TOTAL_BYTES;
    this.now = options.now || (() => Date.now());
  }

  initialize() {
    fs.mkdirSync(this.directory, { recursive: true });
    this.cleanup();
  }

  journalFiles() {
    try {
      return fs
        .readdirSync(this.directory, { withFileTypes: true })
        .filter((entry) => entry.isFile() && JOURNAL_FILE_RE.test(entry.name))
        .map((entry) => {
          const fullPath = path.join(this.directory, entry.name);
          let stat = null;
          try {
            stat = fs.statSync(fullPath);
          } catch {
            return null;
          }
          return { name: entry.name, fullPath, stat };
        })
        .filter(Boolean)
        .sort((left, right) => left.name.localeCompare(right.name));
    } catch {
      return [];
    }
  }

  currentJournalPath(lineBytes) {
    const day = localDateKey(this.now());
    const today = this.journalFiles().filter((file) => file.name.startsWith(`journal-${day}-`));
    const latest = today.at(-1);
    if (latest && latest.stat.size + lineBytes <= this.maxFileBytes) {
      return latest.fullPath;
    }

    const nextIndex = latest ? Number(JOURNAL_FILE_RE.exec(latest.name)[2]) + 1 : 0;
    return path.join(this.directory, `journal-${day}-${nextIndex}.jsonl`);
  }

  append(record) {
    if (!isPlainObject(record)) {
      throw new TypeError("Diagnostic journal record must be an object");
    }
    const line = `${JSON.stringify(record)}\n`;
    const filePath = this.currentJournalPath(Buffer.byteLength(line, "utf8"));
    fs.appendFileSync(filePath, line, { encoding: "utf8", mode: 0o600 });
    this.cleanup();
  }

  cleanup() {
    const cutoff = this.now() - this.retentionDays * 24 * 60 * 60 * 1000;
    let files = this.journalFiles();
    for (const file of files) {
      if (file.stat.mtimeMs < cutoff) {
        try {
          fs.rmSync(file.fullPath, { force: true });
        } catch {
          // Diagnostics retention must never make the client unusable.
        }
      }
    }

    files = this.journalFiles().sort((left, right) => left.stat.mtimeMs - right.stat.mtimeMs);
    let total = files.reduce((sum, file) => sum + file.stat.size, 0);
    for (const file of files) {
      if (total <= this.maxTotalBytes) break;
      try {
        fs.rmSync(file.fullPath, { force: true });
        total -= file.stat.size;
      } catch {
        // Keep the remaining files if an antivirus process temporarily holds one.
      }
    }
  }

  readEvents(limit = 500) {
    const events = [];
    for (const file of this.journalFiles()) {
      let content = "";
      try {
        content = fs.readFileSync(file.fullPath, "utf8");
      } catch {
        continue;
      }
      for (const line of content.split("\n")) {
        if (!line) continue;
        try {
          const record = JSON.parse(line);
          if (record?.kind === "event" && typeof record.errorId === "string") {
            events.push(record);
          }
        } catch {
          // A partially written final JSONL line is ignored after an abnormal exit.
        }
      }
    }
    events.sort((left, right) => Number(left.createdAtMs || 0) - Number(right.createdAtMs || 0));
    return events.slice(-limit);
  }

  readActiveSession() {
    return this.readJson(ACTIVE_SESSION_FILE);
  }

  beginSession(session) {
    this.writeJson(ACTIVE_SESSION_FILE, session);
    this.append({ kind: "session", phase: "started", ...session });
  }

  endSession(session) {
    try {
      this.append({ kind: "session", phase: "ended", ...session });
    } finally {
      try {
        fs.rmSync(path.join(this.directory, ACTIVE_SESSION_FILE), { force: true });
      } catch {
        // A stale marker is converted to an unclean-exit event on the next launch.
      }
    }
  }

  getOrCreateInstallationId() {
    const existing = this.readJson(INSTALLATION_ID_FILE);
    if (typeof existing?.installationId === "string" && /^[0-9a-f-]{36}$/i.test(existing.installationId)) {
      return existing.installationId;
    }
    const installationId = crypto.randomUUID();
    this.writeJson(INSTALLATION_ID_FILE, { installationId, createdAtMs: this.now() });
    return installationId;
  }

  readJson(fileName) {
    try {
      const content = fs.readFileSync(path.join(this.directory, fileName), "utf8");
      const value = JSON.parse(content);
      return isPlainObject(value) ? value : null;
    } catch {
      return null;
    }
  }

  writeJson(fileName, value) {
    const target = path.join(this.directory, fileName);
    const temp = path.join(this.directory, `.${fileName}.${process.pid}.${crypto.randomUUID()}.tmp`);
    fs.writeFileSync(temp, JSON.stringify(value), { encoding: "utf8", mode: 0o600 });
    try {
      fs.rmSync(target, { force: true });
      fs.renameSync(temp, target);
    } finally {
      try {
        fs.rmSync(temp, { force: true });
      } catch {
        // The rename already succeeded or the temp file was never created.
      }
    }
  }
}

module.exports = {
  ACTIVE_SESSION_FILE,
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_TOTAL_BYTES,
  DEFAULT_RETENTION_DAYS,
  DiagnosticJournal,
  INSTALLATION_ID_FILE,
};
