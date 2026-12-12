const { spawn } = require('node:child_process');
const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');

function managedPi(agentDir) {
  const root = path.join(agentDir, 'install');
  const marker = path.join(root, 'current-version');
  if (!existsSync(marker)) throw new Error('Die verwaltete Pi-Installation fehlt. Installiere Pi zuerst mit dem offiziellen Windows-Installer von pi.dev.');
  const version = readFileSync(marker, 'utf8').trim();
  if (!/^[\w.+-]+$/.test(version) || ['.', '..'].includes(version)) throw new Error('Ungültige Pi-Version.');
  const pkg = path.join(root, 'releases', version, 'node_modules', '@earendil-works', 'pi-coding-agent');
  const { bin } = JSON.parse(readFileSync(path.join(pkg, 'package.json'), 'utf8'));
  const cli = path.resolve(pkg, typeof bin === 'string' ? bin : bin.pi);
  if (path.relative(pkg, cli).startsWith('..') || !existsSync(cli)) throw new Error('Pi-CLI nicht gefunden.');
  return { cli, root, packageDir: pkg, version };
}

class Rpc {
  constructor(executable, args, options, onEvent, onExit) {
    this.pending = new Map();
    this.next = 0;
    this.stderr = '';
    this.child = spawn(executable, args, { ...options, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let buffer = '';
    this.child.stdout.setEncoding('utf8').on('data', chunk => {
      let start = 0;
      for (let end; (end = chunk.indexOf('\n', start)) !== -1; start = end + 1) {
        const line = buffer + chunk.slice(start, end);
        buffer = '';
        let event;
        try { event = JSON.parse(line); } catch { continue; }
        if (event?.type === 'response') {
          const job = this.pending.get(event.id);
          if (!job) continue;
          this.pending.delete(event.id);
          clearTimeout(job.timer);
          if (event.success) job.resolve(event.data);
          else job.reject(new Error(event.error || 'Pi hat den Befehl abgelehnt.'));
        } else if (event?.type && !this.stopping) onEvent(event);
      }
      buffer += chunk.slice(start);
    });
    this.child.stderr.setEncoding('utf8').on('data', text => { this.stderr = (this.stderr + text).slice(-3000); });
    // EPIPE is also reported via the per-write callback or the process close event.
    this.child.stdin.on('error', () => {});
    this.closed = new Promise(resolve => {
      let failure;
      this.child.on('error', error => { failure = error.message; });
      this.child.once('close', (code, signal) => {
        this.ended = true;
        const reason = failure || this.stderr.trim() || `Pi wurde beendet (${signal || code}).`;
        for (const job of this.pending.values()) {
          clearTimeout(job.timer);
          job.reject(new Error(reason));
        }
        this.pending.clear();
        resolve();
        if (!this.stopping) onExit?.(reason);
      });
    });
  }
  write(record, callback) {
    if (this.ended || this.child.stdin.destroyed || this.child.stdin.writableEnded) {
      callback?.(new Error('Keine Verbindung zu Pi.'));
      return;
    }
    this.child.stdin.write(JSON.stringify(record) + '\n', callback);
  }
  request(type, data = {}, timeout = 30000) {
    const id = String(++this.next);
    return new Promise((resolve, reject) => {
      const fail = error => {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(error);
      };
      const timer = setTimeout(() => fail(new Error(`Keine Antwort von Pi (${type}).`)), timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.write({ ...data, id, type }, error => { if (error) fail(error); });
    });
  }
  stop() {
    if (this.stopping || this.ended) return this.closed;
    this.stopping = true;
    this.write({ type: 'clear_queue' });
    this.write({ type: 'abort' });
    this.child.stdin.end();
    const fallback = setTimeout(() => this.child.kill(), 3500);
    return this.closed.finally(() => clearTimeout(fallback));
  }
}

module.exports = { Rpc, managedPi };
