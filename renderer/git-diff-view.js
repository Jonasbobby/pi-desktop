(function (root) {
  const META_PREFIXES = [
    'diff --git ',
    'index ',
    'old mode ',
    'new mode ',
    'deleted file mode ',
    'new file mode ',
    'copy from ',
    'copy to ',
    'rename from ',
    'rename to ',
    'similarity index ',
    'dissimilarity index ',
    'Binary files ',
    '--- ',
    '+++ ',
    '\\ No newline',
  ];

  function classifyGitDiffLine(line) {
    if (typeof line !== 'string' || !line) return 'context';
    if (META_PREFIXES.some(prefix => line.startsWith(prefix))) return 'meta';
    if (/^@@\s.*@@/.test(line)) return 'hunk';
    if (line[0] === '+') return 'add';
    if (line[0] === '-') return 'del';
    return 'context';
  }

  function renderGitDiffPatch(container, text) {
    if (!container) return;
    container.replaceChildren();
    if (typeof text !== 'string' || !text.length) return;
    const doc = container.ownerDocument;
    const code = doc.createElement('code');
    code.className = 'git-diff-code';
    const fragment = doc.createDocumentFragment();
    const parts = text.split('\n');
    const trailingNewline = text.endsWith('\n');
    const count = trailingNewline ? parts.length - 1 : parts.length;
    for (let i = 0; i < count; i++) {
      const line = parts[i];
      const hasNewline = i < count - 1 || trailingNewline;
      const span = doc.createElement('span');
      span.className = `git-diff-line git-diff-${classifyGitDiffLine(line)}`;
      span.textContent = hasNewline ? `${line}\n` : line;
      fragment.appendChild(span);
    }
    code.appendChild(fragment);
    container.appendChild(code);
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { classifyGitDiffLine, renderGitDiffPatch };
  } else {
    root.classifyGitDiffLine = classifyGitDiffLine;
    root.renderGitDiffPatch = renderGitDiffPatch;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
