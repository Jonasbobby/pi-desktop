function chatStorageScope({ cwd = null, general, projectId, legacyProjectPath, sessionId = null, temporary } = {}) {
  // A reused path must not inherit the previous project's path-keyed drafts or positions.
  const legacyProject = general ? 'pi-desktop:general' : (legacyProjectPath === undefined ? cwd : legacyProjectPath);
  temporary = temporary === true;
  // The numeric version distinguishes stable references from old path-based keys.
  const legacy = JSON.stringify([legacyProject, sessionId, temporary]);
  return {
    project: projectId ?? legacyProject,
    key: projectId ? JSON.stringify([1, projectId, sessionId, temporary]) : legacy,
    legacyKey: projectId && legacyProject !== null && !temporary ? legacy : undefined,
    temporary,
  };
}

if (typeof module !== 'undefined') module.exports = { chatStorageScope };
