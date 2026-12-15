const toolOutputLimit = 16_384;

function toolCaption(name, args) {
  const shorten = value => {
    const text = typeof value === 'string' ? value.replace(/[\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim() : '';
    return text.length > 56 ? `${text.slice(0, 55)}…` : text;
  };
  const file = shorten(typeof args?.path === 'string' ? args.path.split(/[\\/]/).at(-1) : '');
  switch (name) {
    case 'read': return `Liest ${file || 'eine Datei'}`;
    case 'write': return `Schreibt ${file || 'eine Datei'}`;
    case 'edit': return `Bearbeitet ${file || 'eine Datei'}`;
    case 'ls': return file && file !== '.' ? `Listet Inhalt von ${file} auf` : 'Listet Ordnerinhalt auf';
    case 'find': return 'Sucht Dateien';
    case 'grep': {
      const pattern = shorten(args?.pattern);
      return pattern ? `Sucht nach „${pattern}“` : 'Durchsucht Dateien';
    }
    case 'bash': {
      const command = typeof args?.command === 'string' ? args.command.trim() : '';
      if (!command) return 'Führt einen Terminalbefehl aus';
      const first = command.split(/\s+/)[0];
      const rest = shorten(command.slice(first.length).trim());
      const prefix = {
        git: cmd => {
          const sub = cmd.split(/\s+/)[1] || '';
          switch (sub) {
            case 'status': return 'Prüft Git-Status';
            case 'diff': return rest ? `Vergleicht ${rest}` : 'Vergleicht Änderungen';
            case 'log': return 'Zeigt Git-Historie';
            case 'branch': return rest ? `Branch ${rest}` : 'Listet Branches';
            case 'checkout': return rest ? `Wechselt zu ${rest}` : 'Wechselt Branch';
            case 'add': return rest ? `Fügt ${rest} hinzu` : 'Fügt Dateien hinzu';
            case 'commit': return rest ? `Commit: ${rest}` : 'Erstellt Commit';
            case 'push': return 'Pusht Änderungen';
            case 'pull': return 'Holt Änderungen';
            case 'fetch': return 'Holt Remote-Infos';
            case 'merge': return 'Führt Merge aus';
            case 'rebase': return 'Rebaset';
            case 'stash': return 'Stasht Änderungen';
            case 'reset': return 'Setzt zurück';
            case 'show': return rest ? `Zeigt ${rest}` : 'Zeigt Objekt';
            case 'remote': return 'Verwaltet Remotes';
            case 'tag': return 'Verwaltet Tags';
            default: return `git ${sub}${rest ? ` ${rest}` : ''}`;
          }
        },
        npm: cmd => /run test/.test(cmd) ? 'Führt Tests aus' : /run build/.test(cmd) ? 'Erstellt Build' : /run dev|start/.test(cmd) ? 'Startet Dev-Server' : /run lint/.test(cmd) ? 'Prüft Code' : /run format|fmt/.test(cmd) ? 'Formatiert Code' : /install|ci/.test(cmd) ? 'Installiert Pakete' : /update/.test(cmd) ? 'Aktualisiert Pakete' : /audit/.test(cmd) ? 'Prüft Sicherheit' : `npm ${rest || ''}`,
        pnpm: cmd => /run test/.test(cmd) ? 'Führt Tests aus' : /run build/.test(cmd) ? 'Erstellt Build' : /run dev|start/.test(cmd) ? 'Startet Dev-Server' : /run lint/.test(cmd) ? 'Prüft Code' : /install/.test(cmd) ? 'Installiert Pakete' : `pnpm ${rest || ''}`,
        yarn: cmd => /test/.test(cmd) ? 'Führt Tests aus' : /build/.test(cmd) ? 'Erstellt Build' : /dev|start/.test(cmd) ? 'Startet Dev-Server' : /lint/.test(cmd) ? 'Prüft Code' : /install/.test(cmd) ? 'Installiert Pakete' : `yarn ${rest || ''}`,
        node: cmd => /--test/.test(cmd) ? 'Führt Tests aus' : /--inspect/.test(cmd) ? 'Startet Debugger' : `node ${rest || ''}`,
        npx: cmd => `npx ${rest || ''}`,
        python: cmd => `python ${rest || ''}`,
        python3: cmd => `python3 ${rest || ''}`,
        pip: cmd => `pip ${rest || ''}`,
        dotnet: cmd => `dotnet ${rest || ''}`,
        cargo: cmd => `cargo ${rest || ''}`,
        go: cmd => `go ${rest || ''}`,
        make: cmd => `make ${rest || ''}`,
        docker: cmd => `docker ${rest || ''}`,
        curl: cmd => `curl ${rest || ''}`,
        wget: cmd => `wget ${rest || ''}`,
        ssh: cmd => `ssh ${rest || ''}`,
        rsync: cmd => `rsync ${rest || ''}`,
        tar: cmd => `tar ${rest || ''}`,
        unzip: cmd => `unzip ${rest || ''}`,
        grep: cmd => `grep ${rest || ''}`,
        rg: cmd => `ripgrep ${rest || ''}`,
        find: cmd => `find ${rest || ''}`,
        ls: cmd => `ls ${rest || ''}`,
        cat: cmd => `cat ${rest || ''}`,
        head: cmd => `head ${rest || ''}`,
        tail: cmd => `tail ${rest || ''}`,
        mkdir: cmd => `mkdir ${rest || ''}`,
        rm: cmd => `rm ${rest || ''}`,
        cp: cmd => `cp ${rest || ''}`,
        mv: cmd => `mv ${rest || ''}`,
        chmod: cmd => `chmod ${rest || ''}`,
        chown: cmd => `chown ${rest || ''}`,
      };
      const mapped = prefix[first]?.(command);
      return mapped ? mapped : `${first}${rest ? ` ${rest}` : ''}`;
    }
    default: return name ? `Verwendet ${shorten(name)}` : 'Führt ein Werkzeug aus';
  }
}

function toolOutputLength(content) {
  if (typeof content === 'string') return content.length;
  if (!Array.isArray(content)) return 0;
  let length = 0, count = 0;
  for (const block of content) {
    if (block?.type !== 'text' || typeof block.text !== 'string') continue;
    length += (count++ ? 2 : 0) + block.text.length;
    if (length > toolOutputLimit) break;
  }
  return length;
}

function toolOutputFirstLine(content) {
  const text = typeof content === 'string' ? content : Array.isArray(content) ? content.find(block => block?.type === 'text')?.text : '';
  if (typeof text !== 'string') return '';
  const sample = text.slice(0, 512), newline = sample.indexOf('\n');
  return newline >= 0 ? sample.slice(0, newline).replace(/\r$/, '') : text.length <= sample.length ? text : '';
}

function createToolOutput(host) {
  const document = host.ownerDocument;
  const pre = document.createElement('pre');
  pre.hidden = true;
  host.append(pre);
  let disclosure, pendingLarge, latest, frame, revision = 0, renderedRevision = 0, displayedText = '', waiting = false;

  function selectionBlocksChange() {
    // Querying Selection can force layout. A hidden output cannot contain visible selected text.
    if (!pre.isConnected || pre.hidden) return false;
    for (let details = pre.closest('details'); details; details = details.parentElement?.closest('details')) {
      if (!details.open) return false;
    }
    const selection = document.getSelection();
    const range = selection?.rangeCount && !selection.isCollapsed && selection.getRangeAt(0);
    if (!range || !range.intersectsNode(pre)) return false;
    if (!waiting) document.addEventListener('selectionchange', retrySelection, { once: true });
    waiting = true;
    return true;
  }

  function render() {
    if (revision === renderedRevision) return;
    if (disclosure && !pre.isConnected) return;
    if (disclosure) {
      for (let details = disclosure; details; details = details.parentElement?.closest('details')) {
        if (!details.open) return;
      }
    }
    const text = latest?.() || '';
    if (text !== displayedText) {
      if (selectionBlocksChange()) return;
      pre.textContent = displayedText = text;
    }
    pre.hidden = !text;
    renderedRevision = revision;
  }
  function retrySelection() {
    waiting = false;
    if (!pre.isConnected) return;
    if (pendingLarge) set(...pendingLarge);
    else schedule();
  }
  function schedule() {
    if (!disclosure) { render(); return; }
    if (frame !== undefined || !disclosure.open) return;
    frame = requestAnimationFrame(() => { frame = undefined; render(); });
  }
  function set(content, format) {
    pendingLarge = undefined;
    if (!disclosure && toolOutputLength(content) > toolOutputLimit) {
      if (selectionBlocksChange()) { pendingLarge = [content, format]; return true; }
      disclosure = document.createElement('details');
      disclosure.className = 'tool-output-details';
      const heading = document.createElement('summary');
      heading.textContent = 'Große Ausgabe anzeigen';
      pre.replaceWith(disclosure);
      disclosure.append(heading, pre);
      for (let details = disclosure; details; details = details.parentElement?.closest('details')) details.addEventListener('toggle', schedule);
    }
    revision++;
    if (disclosure) {
      latest = () => format(content);
      schedule();
      return true;
    }
    const text = format(content);
    latest = () => text;
    schedule();
    return Boolean(text);
  }
  return { set };
}
